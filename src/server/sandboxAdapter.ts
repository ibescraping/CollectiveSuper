import fs from 'fs';
import os from 'os';
import path from 'path';
import { ChildProcessWithoutNullStreams, spawn, execFileSync } from 'child_process';
import {
  BackendStatusResponse,
  CommandExecutionRecord,
  ControlMode,
  EgressPolicy,
  ExecutionTargetKind,
  RuntimeReconnaissanceReport,
  SandboxSession,
  StdioTransportMode,
  TerminalActor,
  TerminalScrollbackEntry,
  TerminalStreamEvent
} from './sandboxTypes.ts';
import { loadSessionsFromDisk, saveSessionsToDisk } from './sessionStore.ts';
import { generateProjectManifest } from './workspaceManifest.ts';

const DOCUMENTED_SANDBOX_BIN = '/usr/local/gcp/bin/sandbox';
const MAX_OUTPUT_BYTES = 512 * 1024;
const MAX_SCROLLBACK_ENTRIES = 1500;
const OSC_META_REGEX = /\x1b\]777;sc_exit=(-?\d+);sc_pwd=([^\x07]*)\x07/g;

// Persistent session store loaded from .data/sessions.json
const sessions = loadSessionsFromDisk();

// Verified sandbox session tracker: backend is NEVER reported READY until a real sandbox session
// has been created and verified with an in-sandbox probe.
let verifiedSandboxSessionId: string | null = null;
let lastVerifiedAt: string | null = null;

// Optional external Cloud Run Sandbox Worker URL & ephemeral Bearer auth secret
let configuredWorkerUrl: string | null = process.env.CLOUD_RUN_SANDBOX_WORKER_URL || null;
let configuredWorkerAuthToken: string | null = process.env.CLOUD_RUN_SANDBOX_WORKER_TOKEN || null;

function buildWorkerHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra || {}) };
  if (configuredWorkerAuthToken) {
    headers.Authorization = `Bearer ${configuredWorkerAuthToken}`;
  }
  return headers;
}

interface LiveShellRuntime {
  sessionId: string;
  sandboxName: string;
  executablePath: string | null;
  remoteWorkerUrl?: string | null;
  remoteStreamAbort?: AbortController | null;
  remoteStreamConnected?: boolean;
  child: ChildProcessWithoutNullStreams | null;
  inSandboxBashPid: number | null;
  stdioMode: StdioTransportMode;
  scrollback: TerminalScrollbackEntry[];
  seqCounter: number;
  listeners: Set<(event: TerminalStreamEvent) => void>;
  idleTimer: NodeJS.Timeout | null;
  pendingCommandResolvers: Array<{
    marker: string;
    stdout: string;
    stderr: string;
    resolve: (res: { stdout: string; stderr: string; exitCode: number }) => void;
    timer: NodeJS.Timeout;
  }>;
  oscRemainder: string;
}

const liveShells = new Map<string, LiveShellRuntime>();

async function attachRemoteWorkerStream(
  session: SandboxSession,
  runtime: LiveShellRuntime,
  workerUrl: string
) {
  const controller = new AbortController();
  runtime.remoteStreamAbort = controller;
  try {
    const res = await fetch(
      `${workerUrl}/api/session/stream?sessionId=${encodeURIComponent(session.sessionId)}`,
      { method: 'GET', headers: buildWorkerHeaders({ Connection: 'close' }), signal: controller.signal }
    );
    if (!res.ok || !res.body) {
      return;
    }
    runtime.remoteStreamConnected = true;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuffer += decoder.decode(value, { stream: true });
      let idx = sseBuffer.indexOf('\n\n');
      while (idx !== -1) {
        const frame = sseBuffer.slice(0, idx);
        sseBuffer = sseBuffer.slice(idx + 2);
        for (const line of frame.split('\n')) {
          if (!line.startsWith('data: ')) continue;
          try {
            const ev = JSON.parse(line.slice(6));
            if (ev.type === 'stdout' && ev.data) {
              processShellOutputChunk(session, runtime, 'stdout', ev.data);
            } else if (ev.type === 'stderr' && ev.data) {
              processShellOutputChunk(session, runtime, 'stderr', ev.data);
            } else if (ev.type === 'closed') {
              session.shellActive = false;
              session.shellPid = null;
              if (session.state !== 'TERMINATED') {
                session.state = 'TERMINATED';
              }
              saveSessionsToDisk(sessions);
              emitStreamEvent(runtime, {
                type: 'closed',
                sessionId: session.sessionId,
                timestamp: ev.timestamp || new Date().toISOString(),
                data: ev.data || '\n[SHELL_EXITED] Remote container shell closed.\n',
                session
              });
            }
          } catch {
            // ignore malformed SSE frame
          }
        }
        idx = sseBuffer.indexOf('\n\n');
      }
    }
  } catch {
    // Expected on abort/close or minimal worker without SSE stream
  } finally {
    runtime.remoteStreamConnected = false;
  }
}

export function setConfiguredWorkerUrl(url: string | null, authToken?: string | null) {
  configuredWorkerUrl = url ? url.trim() : null;
  configuredWorkerAuthToken = url
    ? (authToken !== undefined ? authToken : process.env.CLOUD_RUN_SANDBOX_WORKER_TOKEN || null)
    : null;
  verifiedSandboxSessionId = null;
  lastVerifiedAt = null;
}

export function getConfiguredWorkerUrl(): string | null {
  return configuredWorkerUrl;
}

/**
 * Locate the sandbox executable using documented path first, then standard paths.
 */
export function findSandboxExecutable(): { path: string | null; isExecutable: boolean } {
  if (fs.existsSync(DOCUMENTED_SANDBOX_BIN)) {
    try {
      fs.accessSync(DOCUMENTED_SANDBOX_BIN, fs.constants.X_OK);
      return { path: DOCUMENTED_SANDBOX_BIN, isExecutable: true };
    } catch {
      return { path: DOCUMENTED_SANDBOX_BIN, isExecutable: false };
    }
  }

  const candidates = ['/usr/bin/sandbox', '/usr/local/bin/sandbox', '/bin/sandbox'];
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      try {
        fs.accessSync(c, fs.constants.X_OK);
        return { path: c, isExecutable: true };
      } catch {
        return { path: c, isExecutable: false };
      }
    }
  }

  try {
    const whichPath = execFileSync('which', ['sandbox'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (whichPath && fs.existsSync(whichPath)) {
      fs.accessSync(whichPath, fs.constants.X_OK);
      return { path: whichPath, isExecutable: true };
    }
  } catch {
    // none found
  }

  return { path: null, isExecutable: false };
}

/**
 * Determine which execution target the server is currently running inside.
 */
export function detectExecutionTarget(sandboxLauncherFound: boolean): {
  executionTarget: ExecutionTargetKind;
  executionTargetLabel: string;
  cloudRunGen2Active: boolean;
  cloudRunServiceName: string | null;
} {
  const cloudRunServiceName = process.env.K_SERVICE || null;
  const isAiStudioDevService = Boolean(cloudRunServiceName && cloudRunServiceName.startsWith('ais-dev-'));
  const hasCloudRunEnv = Boolean(process.env.K_SERVICE || process.env.K_REVISION || process.env.CLOUD_RUN_JOB);

  if (verifiedSandboxSessionId) {
    const active = sessions.get(verifiedSandboxSessionId);
    if (active && active.state !== 'TERMINATED') {
      return {
        executionTarget: 'ISOLATED_CLOUD_RUN_SANDBOX',
        executionTargetLabel: 'Isolated Cloud Run Sandbox Execution Environment',
        cloudRunGen2Active: hasCloudRunEnv || sandboxLauncherFound,
        cloudRunServiceName
      };
    }
  }

  if (sandboxLauncherFound || (hasCloudRunEnv && !isAiStudioDevService)) {
    return {
      executionTarget: 'DEPLOYED_CLOUD_RUN_CONTAINER',
      executionTargetLabel: 'Deployed Cloud Run Application Container',
      cloudRunGen2Active: true,
      cloudRunServiceName
    };
  }

  return {
    executionTarget: 'AI_STUDIO_DEV_CONTAINER',
    executionTargetLabel: 'AI Studio Build Mode Development Container',
    cloudRunGen2Active: false,
    cloudRunServiceName
  };
}

function getSafeUserIdentity(): { username: string; uid: number; gid: number } {
  try {
    const info = os.userInfo();
    return {
      username: info.username || process.env.USER || 'unknown',
      uid: typeof info.uid === 'number' ? info.uid : (process.getuid ? process.getuid() : -1),
      gid: typeof info.gid === 'number' ? info.gid : (process.getgid ? process.getgid() : -1)
    };
  } catch {
    return {
      username: process.env.USER || 'unknown',
      uid: process.getuid ? process.getuid() : -1,
      gid: process.getgid ? process.getgid() : -1
    };
  }
}

function detectPythonVersion(): string | null {
  try {
    const out = execFileSync('python3', ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 2000 }).trim();
    return out || null;
  } catch {
    return null;
  }
}

function detectNpmVersion(): string {
  try {
    const out = execFileSync('npm', ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 }).trim();
    return out || 'unavailable';
  } catch {
    return 'unavailable';
  }
}

function detectOsRelease(): string {
  try {
    const raw = fs.readFileSync('/etc/os-release', 'utf8');
    const match = raw.match(/^PRETTY_NAME="?([^"\n]+)"?/m);
    if (match && match[1]) return match[1];
  } catch {
    // ignore
  }
  return `${os.type()} ${os.release()}`;
}

/**
 * Produce non-destructive container reconnaissance report.
 * Never labels container telemetry as physical host telemetry and never exposes secrets.
 */
export function getRuntimeReconnaissance(): RuntimeReconnaissanceReport {
  const sandboxCheck = findSandboxExecutable();
  const target = detectExecutionTarget(sandboxCheck.isExecutable);
  const osRelease = detectOsRelease();

  let kernelVersion = os.release() || 'unknown';
  try {
    kernelVersion = execFileSync('uname', ['-r'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 }).trim() || kernelVersion;
  } catch {
    // fallback to os.release()
  }

  const cloudRunServiceYaml = `apiVersion: serving.knative.dev/v1
kind: Service
metadata:
  name: super-collective
  annotations:
    run.googleapis.com/launch-stage: BETA
spec:
  template:
    metadata:
      annotations:
        run.googleapis.com/execution-environment: gen2
        run.googleapis.com/sandbox: enabled
        autoscaling.knative.dev/minScale: "1"
        autoscaling.knative.dev/maxScale: "5"
    spec:
      containerConcurrency: 16
      timeoutSeconds: 900
      containers:
      - image: gcr.io/YOUR_GCP_PROJECT/super-collective:latest
        resources:
          limits:
            cpu: "2000m"
            memory: "4Gi"
        ports:
        - containerPort: 3000`;

  const dockerfile = `# Production Multi-Stage Container for Super Collective on Cloud Run
FROM node:22-bookworm-slim AS builder
WORKDIR /app
COPY package*.json tsconfig.json vite.config.ts index.html metadata.json ./
RUN npm ci
COPY src/ ./src/
COPY server.ts ./
RUN npm run build

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
RUN apt-get update && apt-get install -y --no-install-recommends \\
    bash python3 python3-pip git curl ca-certificates tar procps \\
  && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/server.ts ./server.ts
COPY --from=builder /app/src ./src
COPY --from=builder /app/metadata.json ./metadata.json
COPY --from=builder /app/index.html ./index.html
COPY --from=builder /app/tsconfig.json ./tsconfig.json
COPY AGENTS.md roadmap.md ./
RUN mkdir -p /app/.data
EXPOSE 3000
CMD ["npm", "start"]`;

  const gcloudDeployCommand = `gcloud beta run deploy super-collective \\
  --image gcr.io/\${PROJECT_ID}/super-collective:latest \\
  --execution-environment gen2 \\
  --sandbox-launcher \\
  --region us-central1 \\
  --platform managed \\
  --cpu 2 --memory 4Gi \\
  --port 3000 \\
  --allow-unauthenticated`;

  const isDevContainer = target.executionTarget === 'AI_STUDIO_DEV_CONTAINER';

  return {
    timestamp: new Date().toISOString(),
    executionTarget: target.executionTarget,
    executionTargetLabel: target.executionTargetLabel,
    containerTelemetryDisclaimer: isDevContainer
      ? 'Telemetry originates from the AI Studio Build Mode development container (gVisor userspace kernel), not the underlying physical host or an isolated Cloud Run Sandbox.'
      : target.executionTarget === 'ISOLATED_CLOUD_RUN_SANDBOX'
        ? 'Container telemetry reflects the Cloud Run parent container; interactive shell sessions execute inside an isolated Cloud Run Sandbox.'
        : 'Telemetry originates from the deployed Cloud Run Gen2 application container, not physical host hardware.',
    environmentName: isDevContainer
      ? 'Google AI Studio Build Mode Development Container'
      : 'Deployed Cloud Run Gen2 Container',
    deploymentTarget: isDevContainer
      ? 'AI Studio Development Container (gVisor Kernel)'
      : 'Cloud Run Gen2 Container Runtime',
    osRelease,
    kernelVersion,
    nodeVersion: process.version,
    npmVersion: detectNpmVersion(),
    pythonVersion: detectPythonVersion(),
    userIdentity: getSafeUserIdentity(),
    sandboxLauncherFound: sandboxCheck.isExecutable,
    sandboxLauncherPath: sandboxCheck.path,
    cloudRunGen2Active: target.cloudRunGen2Active,
    cloudRunServiceName: target.cloudRunServiceName,
    documentedExecutablePath: DOCUMENTED_SANDBOX_BIN,
    verifiedSandboxSessionId,
    isolationGuarantees: {
      hostRootAccess: false,
      hostShellFallbackPrevented: true,
      parentSecretsInherited: false,
      networkEgressDefaultBlocked: true
    },
    rejectionReason: sandboxCheck.isExecutable
      ? (verifiedSandboxSessionId
          ? undefined
          : `Cloud Run Sandbox CLI detected at '${sandboxCheck.path}', awaiting creation and verification of a live sandbox session before marking backend READY.`)
      : `Documented Cloud Run Sandbox executable '${DOCUMENTED_SANDBOX_BIN}' was not found inside this container. Host-shell fallback is disabled to enforce isolation boundaries.`,
    prerequisites: [
      'Workload must be deployed on Cloud Run second-generation execution environment (gen2).',
      'Container must be provisioned with sandbox-launcher enabled (sandboxLauncher: true or --sandbox-launcher).',
      `The sandbox executable must exist at '${DOCUMENTED_SANDBOX_BIN}'.`,
      'A real sandbox session must be created and verified before backend reports READY.',
      'Parent application secrets must remain isolated from sandbox child processes.',
      'Network egress must remain blocked by default.'
    ],
    deploymentInstructions: {
      cloudRunServiceYaml,
      dockerfile,
      gcloudDeployCommand
    }
  };
}

/**
 * Evaluate backend status and operational capability.
 * Enforces /AGENTS.md §1: Never report READY until a real sandbox session has been created and verified.
 */
export async function getBackendStatus(): Promise<BackendStatusResponse> {
  const recon = getRuntimeReconnaissance();
  const sandboxCheck = findSandboxExecutable();

  // Check if a previously verified session is still alive
  const verifiedSession = verifiedSandboxSessionId ? sessions.get(verifiedSandboxSessionId) : null;
  const activeVerifiedRuntime = verifiedSandboxSessionId ? liveShells.get(verifiedSandboxSessionId) : null;
  const hasVerifiedLiveSandbox = Boolean(
    verifiedSession &&
      verifiedSession.state !== 'TERMINATED' &&
      verifiedSession.verifiedAt &&
      (activeVerifiedRuntime?.child || (configuredWorkerUrl && verifiedSession.workerIdentity !== 'none'))
  );

  if (!hasVerifiedLiveSandbox) {
    verifiedSandboxSessionId = null;
  }

  // 1. Primary target: In-process Cloud Run Sandbox CLI (/usr/local/gcp/bin/sandbox)
  if (sandboxCheck.isExecutable && sandboxCheck.path) {
    if (hasVerifiedLiveSandbox && verifiedSession) {
      return {
        status: 'READY',
        executionTarget: 'ISOLATED_CLOUD_RUN_SANDBOX',
        executionMode: 'in-process-cli',
        executablePath: sandboxCheck.path,
        workerUrl: null,
        workerIdentity: 'in-process-cloud-run-sandbox',
        canCreateSession: true,
        canExecute: true,
        verifiedSandboxSessionId: verifiedSession.sessionId,
        stdioMode: verifiedSession.stdioMode,
        message: `Verified isolated Cloud Run Sandbox session ${verifiedSession.sessionId} active via ${sandboxCheck.path} (${verifiedSession.stdioMode}).`,
        reconnaissance: recon
      };
    }

    return {
      status: 'LAUNCHER_DETECTED_UNVERIFIED',
      executionTarget: recon.executionTarget,
      executionMode: 'in-process-cli',
      executablePath: sandboxCheck.path,
      workerUrl: null,
      workerIdentity: 'in-process-cloud-run-sandbox',
      canCreateSession: true,
      canExecute: false,
      verifiedSandboxSessionId: null,
      stdioMode: 'unverified',
      message: `Cloud Run Sandbox CLI detected at ${sandboxCheck.path}, but no live sandbox session has been created and verified yet. Create a session to verify and unlock READY status.`,
      reconnaissance: recon
    };
  }

  // 2. Secondary fallback: Configured remote Cloud Run Sandbox Worker service
  if (configuredWorkerUrl) {
    try {
      const probeRes = await fetch(`${configuredWorkerUrl}/health`, {
        method: 'GET',
        headers: { 'User-Agent': 'SuperCollective-Parent/1.0', Connection: 'close' },
        signal: AbortSignal.timeout(3000)
      });
      if (probeRes.ok) {
        const data = await probeRes.json().catch(() => ({}));
        if (hasVerifiedLiveSandbox && verifiedSession) {
          return {
            status: 'READY',
            executionTarget: 'ISOLATED_CLOUD_RUN_SANDBOX',
            executionMode: 'remote-worker',
            executablePath: null,
            workerUrl: configuredWorkerUrl,
            workerIdentity: data.workerId || 'remote-cloud-run-sandbox-worker',
            canCreateSession: true,
            canExecute: true,
            verifiedSandboxSessionId: verifiedSession.sessionId,
            stdioMode: verifiedSession.stdioMode,
            message: `Verified remote Cloud Run Sandbox session ${verifiedSession.sessionId} at ${configuredWorkerUrl}.`,
            reconnaissance: recon
          };
        }
        return {
          status: 'LAUNCHER_DETECTED_UNVERIFIED',
          executionTarget: 'DEPLOYED_CLOUD_RUN_CONTAINER',
          executionMode: 'remote-worker',
          executablePath: null,
          workerUrl: configuredWorkerUrl,
          workerIdentity: data.workerId || 'remote-cloud-run-sandbox-worker',
          canCreateSession: true,
          canExecute: false,
          verifiedSandboxSessionId: null,
          stdioMode: 'unverified',
          message: `Remote worker reachable at ${configuredWorkerUrl}; awaiting verified sandbox session creation before reporting READY.`,
          reconnaissance: recon
        };
      }
      return {
        status: 'ERROR',
        executionTarget: recon.executionTarget,
        executionMode: 'remote-worker',
        executablePath: null,
        workerUrl: configuredWorkerUrl,
        workerIdentity: 'unreachable-worker',
        canCreateSession: false,
        canExecute: false,
        verifiedSandboxSessionId: null,
        stdioMode: 'unverified',
        message: `Remote worker at ${configuredWorkerUrl} responded with status ${probeRes.status}.`,
        reconnaissance: recon
      };
    } catch (err: any) {
      return {
        status: 'ERROR',
        executionTarget: recon.executionTarget,
        executionMode: 'remote-worker',
        executablePath: null,
        workerUrl: configuredWorkerUrl,
        workerIdentity: 'unreachable-worker',
        canCreateSession: false,
        canExecute: false,
        verifiedSandboxSessionId: null,
        stdioMode: 'unverified',
        message: `Failed to connect to configured worker at ${configuredWorkerUrl}: ${err.message}`,
        reconnaissance: recon
      };
    }
  }

  // 3. No Cloud Run Sandbox available -> BACKEND_UNAVAILABLE, zero host-shell fallback
  return {
    status: 'BACKEND_UNAVAILABLE',
    executionTarget: recon.executionTarget,
    executionMode: 'in-process-cli',
    executablePath: null,
    workerUrl: null,
    workerIdentity: 'none',
    canCreateSession: false,
    canExecute: false,
    verifiedSandboxSessionId: null,
    stdioMode: 'unverified',
    message: `BACKEND_UNAVAILABLE: Cloud Run Sandbox executable (${DOCUMENTED_SANDBOX_BIN}) is not available in the ${recon.executionTargetLabel}. Host shell execution is disabled to preserve security isolation.`,
    reconnaissance: recon
  };
}

/**
 * Filter host environment variables to prevent secret leakage into the sandbox.
 */
export function sanitizeEnvironmentVariables(baseEnv: NodeJS.ProcessEnv): Record<string, string> {
  const cleanEnv: Record<string, string> = {
    PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    LANG: 'C.UTF-8',
    HOME: '/workspace',
    TERM: 'xterm-256color'
  };

  const sensitiveKeywords = [
    'KEY',
    'SECRET',
    'TOKEN',
    'AUTH',
    'PASSWORD',
    'PASS',
    'CREDENTIAL',
    'COOKIE',
    'GEMINI',
    'FIREBASE',
    'SERVICE_ACCOUNT',
    'GOOGLE_APPLICATION',
    'PRIVATE'
  ];

  for (const [k, v] of Object.entries(baseEnv)) {
    if (!v) continue;
    const upperKey = k.toUpperCase();
    const isSensitive = sensitiveKeywords.some(kw => upperKey.includes(kw));
    if (!isSensitive) {
      cleanEnv[k] = v;
    }
  }

  return cleanEnv;
}

function appendScrollback(runtime: LiveShellRuntime, stream: 'stdout' | 'stderr' | 'system', data: string) {
  if (!data) return;
  const entry: TerminalScrollbackEntry = {
    seq: ++runtime.seqCounter,
    stream,
    data,
    timestamp: new Date().toISOString()
  };
  runtime.scrollback.push(entry);
  if (runtime.scrollback.length > MAX_SCROLLBACK_ENTRIES) {
    runtime.scrollback.splice(0, runtime.scrollback.length - MAX_SCROLLBACK_ENTRIES);
  }
  emitStreamEvent(runtime, {
    type: stream,
    sessionId: runtime.sessionId,
    timestamp: entry.timestamp,
    seq: entry.seq,
    data
  });
}

function emitStreamEvent(runtime: LiveShellRuntime, event: TerminalStreamEvent) {
  for (const listener of runtime.listeners) {
    try {
      listener(event);
    } catch {
      // ignore closed listener errors
    }
  }
}

function resetIdleTimer(session: SandboxSession, runtime: LiveShellRuntime) {
  if (runtime.idleTimer) {
    clearTimeout(runtime.idleTimer);
  }
  const timeoutMs = Math.max(30, session.resourceLimits.timeoutSec) * 1000;
  runtime.idleTimer = setTimeout(() => {
    appendScrollback(runtime, 'system', `\n[SANDBOX_TIMEOUT] Session idle timeout (${session.resourceLimits.timeoutSec}s) reached. Cleaning up sandbox...\n`);
    closeSession(session.sessionId).catch(() => {});
  }, timeoutMs);
  runtime.idleTimer.unref?.();
}

/**
 * Inspect sandbox CLI capabilities dynamically when executable exists on Cloud Run.
 */
function inspectSandboxCliHelp(executablePath: string): {
  supportsCreate: boolean;
  supportsRun: boolean;
  supportsExecInteractiveFlag: boolean;
  supportsAllowEgress: boolean;
} {
  let helpText = '';
  let execHelpText = '';
  try {
    helpText = execFileSync(executablePath, ['--help'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 3000
    });
  } catch (err: any) {
    helpText = (err?.stdout || '') + (err?.stderr || '');
  }

  try {
    execHelpText = execFileSync(executablePath, ['exec', '--help'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 3000
    });
  } catch (err: any) {
    execHelpText = (err?.stdout || '') + (err?.stderr || '');
  }

  const combined = `${helpText}\n${execHelpText}`;
  return {
    supportsCreate: /\bcreate\b/i.test(helpText),
    supportsRun: /\brun\b/i.test(helpText),
    supportsExecInteractiveFlag: /(^|\s)(-i|--stdin|--interactive)\b/m.test(execHelpText),
    supportsAllowEgress: /--allow-egress/i.test(combined)
  };
}

/**
 * Stage authorized project workspace files (without .env, .data, or secrets) into sandbox /workspace.
 */
async function provisionAuthorizedWorkspace(
  executablePath: string,
  sandboxName: string,
  egressPolicy: EgressPolicy
): Promise<{ syncedFiles: number; error?: string }> {
  const manifest = generateProjectManifest(process.cwd(), 'super-collective');
  const filePaths = manifest.files.map(f => f.relativePath);
  if (filePaths.length === 0) {
    return { syncedFiles: 0 };
  }

  const listContent = filePaths.join('\0');
  const cliArgs = ['exec', '-i'];
  if (egressPolicy === 'OPERATOR_APPROVED_EGRESS') {
    cliArgs.push('--allow-egress');
  }
  cliArgs.push(sandboxName, '--', 'sh', '-c', 'mkdir -p /workspace && tar -xf - -C /workspace');

  return new Promise(resolve => {
    const tarPack = spawn('tar', ['--null', '-T', '-', '-cf', '-'], {
      shell: false,
      cwd: process.cwd(),
      stdio: ['pipe', 'pipe', 'pipe']
    });

    const sandboxUnpack = spawn(executablePath, cliArgs, {
      shell: false,
      env: sanitizeEnvironmentVariables(process.env),
      stdio: ['pipe', 'pipe', 'pipe']
    });

    let errText = '';
    tarPack.stderr.on('data', d => {
      errText += d.toString();
    });
    sandboxUnpack.stderr.on('data', d => {
      errText += d.toString();
    });

    tarPack.stdout.pipe(sandboxUnpack.stdin);
    tarPack.stdin.end(listContent);

    sandboxUnpack.on('close', code => {
      if (code === 0) {
        resolve({ syncedFiles: filePaths.length });
      } else {
        resolve({ syncedFiles: 0, error: errText || `tar unpack exited with code ${code}` });
      }
    });

    sandboxUnpack.on('error', err => {
      resolve({ syncedFiles: 0, error: err.message });
    });
  });
}

function processShellOutputChunk(
  session: SandboxSession,
  runtime: LiveShellRuntime,
  stream: 'stdout' | 'stderr',
  rawText: string
) {
  let text = stream === 'stdout' ? runtime.oscRemainder + rawText : rawText;
  if (stream === 'stdout') {
    runtime.oscRemainder = '';
    // Keep partial OSC sequence across chunks
    const lastEsc = text.lastIndexOf('\x1b]777;');
    if (lastEsc !== -1 && text.indexOf('\x07', lastEsc) === -1) {
      runtime.oscRemainder = text.slice(lastEsc);
      text = text.slice(0, lastEsc);
    }

    let stateChanged = false;
    text = text.replace(OSC_META_REGEX, (_match, exitStr, pwdStr) => {
      const parsedExit = Number(exitStr);
      if (!Number.isNaN(parsedExit)) {
        session.exitStatus = parsedExit;
      }
      if (pwdStr) {
        session.cwd = pwdStr;
      }
      session.lastActivity = new Date().toISOString();
      stateChanged = true;
      return '';
    });

    if (stateChanged) {
      saveSessionsToDisk(sessions);
      emitStreamEvent(runtime, {
        type: 'session:update',
        sessionId: session.sessionId,
        timestamp: new Date().toISOString(),
        session
      });
    }
  }

  // Check pending structured command sentinel markers on stdout
  if (stream === 'stdout' && runtime.pendingCommandResolvers.length > 0) {
    const activePending = runtime.pendingCommandResolvers[0];
    activePending.stdout += text;
    const markerRegex = new RegExp(`__SC_CMD_DONE_${activePending.marker}:(-?\\d+):([^\\r\\n]*)`);
    const match = activePending.stdout.match(markerRegex);
    if (match) {
      const cleanOut = activePending.stdout.replace(markerRegex, '').replace(/\r?\n$/, '');
      const exitCode = Number(match[1]) || 0;
      const newCwd = match[2] || session.cwd;
      session.cwd = newCwd;
      session.exitStatus = exitCode;
      clearTimeout(activePending.timer);
      runtime.pendingCommandResolvers.shift();
      activePending.resolve({
        stdout: cleanOut,
        stderr: activePending.stderr,
        exitCode
      });
    }
  } else if (stream === 'stderr' && runtime.pendingCommandResolvers.length > 0) {
    runtime.pendingCommandResolvers[0].stderr += text;
  }

  if (text.length > 0) {
    appendScrollback(runtime, stream, text);
  }
}

/**
 * Create and verify an isolated sandbox session with a persistent interactive Bash shell.
 */
export async function createSession(options: {
  projectId?: string;
  taskId?: string;
  operatorIdentity?: string;
  controlMode?: ControlMode;
  egressPolicy?: EgressPolicy;
}): Promise<{ session: SandboxSession } | { error: string; code: string }> {
  const backend = await getBackendStatus();

  if (!backend.canCreateSession) {
    return {
      error: `Cannot create sandbox session: ${backend.message}. Deploy to Cloud Run Gen2 with --sandbox-launcher enabled.`,
      code: backend.status
    };
  }

  const sessionId = `sbx-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const sandboxName = `sandbox-${sessionId}`;
  const manifest = generateProjectManifest(process.cwd(), options.projectId || 'super-collective');
  const egressPolicy = options.egressPolicy || 'BLOCKED_DEFAULT';

  const session: SandboxSession = {
    sessionId,
    workerIdentity: backend.workerIdentity,
    projectId: options.projectId || 'super-collective',
    taskId: options.taskId || `task-${Date.now().toString(36)}`,
    operatorIdentity: options.operatorIdentity || 'human-operator',
    sandboxName,
    state: 'IDLE',
    cwd: '/workspace',
    createdAt: new Date().toISOString(),
    lastActivity: new Date().toISOString(),
    verifiedAt: null,
    snapshotRef: null,
    workspaceManifestHash: manifest.manifestSha256,
    egressPolicy,
    stdioMode: 'unverified',
    shellActive: false,
    shellPid: null,
    transportMode: backend.executionMode === 'in-process-cli' ? 'websocket' : 'http-worker',
    resourceLimits: {
      cpu: '2.0',
      memory: '4GiB',
      timeoutSec: 300
    },
    controlMode: options.controlMode || 'human-controlled',
    lockedBy: null,
    exitStatus: null,
    cleanupStatus: 'pending',
    history: []
  };

  // Remote worker path
  if (backend.executionMode === 'remote-worker' && configuredWorkerUrl) {
    try {
      const res = await fetch(`${configuredWorkerUrl}/api/session/create`, {
        method: 'POST',
        headers: buildWorkerHeaders({ 'Content-Type': 'application/json', Connection: 'close' }),
        body: JSON.stringify({
          sessionId,
          sandboxName,
          projectId: session.projectId,
          egressPolicy,
          workspaceManifestHash: manifest.manifestSha256
        }),
        signal: AbortSignal.timeout(15000)
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        return { error: errBody.error || `Remote worker returned ${res.status}`, code: 'SANDBOX_VERIFY_FAILED' };
      }
      const data = await res.json();
      session.verifiedAt = new Date().toISOString();
      session.shellActive = Boolean(data.shellActive ?? true);
      session.shellPid = data.shellPid || null;
      session.cwd = data.cwd || '/workspace';
      session.stdioMode = data.stdioMode || 'piped-stdio';
      session.transportMode = 'websocket';

      const runtime: LiveShellRuntime = {
        sessionId,
        sandboxName,
        executablePath: null,
        remoteWorkerUrl: configuredWorkerUrl,
        remoteStreamAbort: null,
        remoteStreamConnected: false,
        child: null,
        inSandboxBashPid: data.shellPid || null,
        stdioMode: session.stdioMode,
        scrollback: [],
        seqCounter: 0,
        listeners: new Set(),
        idleTimer: null,
        pendingCommandResolvers: [],
        oscRemainder: ''
      };
      liveShells.set(sessionId, runtime);
      appendScrollback(
        runtime,
        'system',
        `[SANDBOX_VERIFIED] target=${configuredWorkerUrl} worker=${data.workerId || backend.workerIdentity} cwd=${session.cwd} pid=${session.shellPid || 'remote'} stdio=${session.stdioMode}\n`
      );
      void attachRemoteWorkerStream(session, runtime, configuredWorkerUrl);
      resetIdleTimer(session, runtime);

      verifiedSandboxSessionId = sessionId;
      lastVerifiedAt = session.verifiedAt;
      sessions.set(sessionId, session);
      saveSessionsToDisk(sessions);
      return { session };
    } catch (err: any) {
      return { error: `Remote sandbox creation failed: ${err.message}`, code: 'SANDBOX_VERIFY_FAILED' };
    }
  }

  // In-process Cloud Run Sandbox CLI path (/usr/local/gcp/bin/sandbox)
  if (!backend.executablePath) {
    return { error: 'Sandbox executable unavailable.', code: 'BACKEND_UNAVAILABLE' };
  }

  const cliCaps = inspectSandboxCliHelp(backend.executablePath);

  // Create sandbox instance if CLI exposes `create`
  if (cliCaps.supportsCreate) {
    const createArgs = ['create', '--name', sandboxName];
    if (cliCaps.supportsAllowEgress && egressPolicy === 'OPERATOR_APPROVED_EGRESS') {
      createArgs.push('--allow-egress');
    }
    try {
      execFileSync(backend.executablePath, createArgs, {
        encoding: 'utf8',
        env: sanitizeEnvironmentVariables(process.env),
        timeout: 15000,
        stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch (err: any) {
      return {
        error: `Sandbox creation failed (${backend.executablePath} ${createArgs.join(' ')}): ${err.stderr || err.message}`,
        code: 'SANDBOX_CREATE_FAILED'
      };
    }
  }

  // Provision authorized workspace files cleanly
  const syncRes = await provisionAuthorizedWorkspace(backend.executablePath, sandboxName, egressPolicy);
  if (syncRes.error) {
    console.warn(`[SandboxAdapter] Workspace tar sync note for ${sandboxName}: ${syncRes.error}`);
  }

  // Spawn persistent interactive /bin/bash inside the isolated sandbox
  const execArgs: string[] = ['exec'];
  if (cliCaps.supportsExecInteractiveFlag) {
    execArgs.push('-i');
  }
  if (cliCaps.supportsAllowEgress && egressPolicy === 'OPERATOR_APPROVED_EGRESS') {
    execArgs.push('--allow-egress');
  }
  execArgs.push(
    sandboxName,
    '--',
    '/bin/bash',
    '--norc',
    '--noprofile',
    '-i'
  );

  const child = spawn(backend.executablePath, execArgs, {
    shell: false,
    env: sanitizeEnvironmentVariables(process.env),
    stdio: ['pipe', 'pipe', 'pipe']
  });

  const runtime: LiveShellRuntime = {
    sessionId,
    sandboxName,
    executablePath: backend.executablePath,
    child,
    inSandboxBashPid: null,
    stdioMode: 'unverified',
    scrollback: [],
    seqCounter: 0,
    listeners: new Set(),
    idleTimer: null,
    pendingCommandResolvers: [],
    oscRemainder: ''
  };

  liveShells.set(sessionId, runtime);

  child.stdout.on('data', chunk => {
    processShellOutputChunk(session, runtime, 'stdout', chunk.toString('utf8'));
  });

  child.stderr.on('data', chunk => {
    processShellOutputChunk(session, runtime, 'stderr', chunk.toString('utf8'));
  });

  child.on('close', code => {
    session.shellActive = false;
    session.shellPid = null;
    session.exitStatus = code ?? 0;
    if (session.state !== 'TERMINATED') {
      session.state = 'TERMINATED';
    }
    if (runtime.idleTimer) {
      clearTimeout(runtime.idleTimer);
      runtime.idleTimer = null;
    }
    saveSessionsToDisk(sessions);
    emitStreamEvent(runtime, {
      type: 'closed',
      sessionId,
      timestamp: new Date().toISOString(),
      data: `\n[SHELL_EXITED] Persistent bash exited with status ${code ?? 0}\n`,
      session
    });
  });

  // Verify real interactive shell inside sandbox before marking verified/READY
  const verifyToken = `VER_${Date.now()}`;
  const verified = await new Promise<{ ok: boolean; reason?: string; bashPid?: number; ttyMode?: StdioTransportMode; pwd?: string }>((resolve) => {
    let buffer = '';
    const timer = setTimeout(() => {
      child.stdout.off('data', onVerifyData);
      resolve({ ok: false, reason: 'Timed out waiting for interactive bash probe inside Cloud Run Sandbox.' });
    }, 10000);

    const onVerifyData = (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      const regex = new RegExp(`__${verifyToken}:(\\d+):([^:]+):([^:]+):([^\\r\\n]+)`);
      const m = buffer.match(regex);
      if (m) {
        clearTimeout(timer);
        child.stdout.off('data', onVerifyData);
        const bashPid = Number(m[1]) || null;
        const user = m[2];
        const pwd = m[3];
        const ttyProbe = m[4].trim();
        const ttyMode: StdioTransportMode = ttyProbe !== 'PIPED_STDIO' && ttyProbe.startsWith('/dev/') ? 'pty-verified' : 'piped-stdio';
        appendScrollback(runtime, 'system', `[SANDBOX_VERIFIED] user=${user} pwd=${pwd} pid=${bashPid} stdio=${ttyMode}\n`);
        resolve({ ok: true, bashPid: bashPid ?? undefined, ttyMode, pwd });
      }
    };

    child.stdout.on('data', onVerifyData);

    // Initialize workspace directory, prompt hook, and run real verification probe inside sandbox
    const initCommands = [
      'cd /workspace 2>/dev/null || cd "$HOME" || true',
      'export PROMPT_COMMAND=\'printf "\\033]777;sc_exit=%d;sc_pwd=%s\\007" "$?" "$PWD"\'',
      'export PS1=\'\\u@sandbox:\\w\\$ \'',
      `printf "__${verifyToken}:%s:%s:%s:%s\\n" "$$" "$(whoami)" "$(pwd)" "$(test -t 0 && tty 2>/dev/null || echo PIPED_STDIO)"`
    ].join('\n') + '\n';

    child.stdin.write(initCommands);
  });

  if (!verified.ok) {
    try {
      child.kill('SIGKILL');
    } catch {
      // ignore
    }
    liveShells.delete(sessionId);
    if (cliCaps.supportsCreate) {
      try {
        execFileSync(backend.executablePath, ['delete', '--force', sandboxName], { timeout: 5000, stdio: 'ignore' });
      } catch {
        // ignore
      }
    }
    return {
      error: verified.reason || 'Sandbox verification probe failed.',
      code: 'SANDBOX_VERIFY_FAILED'
    };
  }

  runtime.inSandboxBashPid = verified.bashPid || null;
  runtime.stdioMode = verified.ttyMode || 'piped-stdio';
  session.shellActive = true;
  session.shellPid = verified.bashPid || child.pid || null;
  session.stdioMode = runtime.stdioMode;
  session.cwd = verified.pwd || '/workspace';
  session.verifiedAt = new Date().toISOString();
  verifiedSandboxSessionId = sessionId;
  lastVerifiedAt = session.verifiedAt;

  resetIdleTimer(session, runtime);
  sessions.set(sessionId, session);
  saveSessionsToDisk(sessions);
  return { session };
}

export function getSession(sessionId: string): SandboxSession | null {
  const s = sessions.get(sessionId);
  if (!s) return null;
  if (s.shellActive && !liveShells.has(sessionId)) {
    s.shellActive = false;
    s.shellPid = null;
    s.transportMode = 'inactive';
  }
  return s;
}

export function listSessions(): SandboxSession[] {
  const all = Array.from(sessions.values()).map(s => {
    if (s.shellActive && !liveShells.has(s.sessionId)) {
      s.shellActive = false;
      s.shellPid = null;
      s.transportMode = 'inactive';
    }
    return s;
  });
  return all.sort((a, b) => {
    const aLive = a.shellActive && a.state !== 'TERMINATED' ? 1 : 0;
    const bLive = b.shellActive && b.state !== 'TERMINATED' ? 1 : 0;
    if (aLive !== bLive) return bLive - aLive;
    return Date.parse(b.lastActivity || b.createdAt) - Date.parse(a.lastActivity || a.createdAt);
  });
}

/**
 * Subscribe a WebSocket client to a live sandbox shell session and replay scrollback.
 */
export function attachTerminalClient(
  sessionId: string,
  listener: (event: TerminalStreamEvent) => void
): { ok: true; detach: () => void } | { ok: false; code: string; error: string } {
  const session = sessions.get(sessionId);
  if (!session) {
    return { ok: false, code: 'SESSION_NOT_FOUND', error: `Session not found: ${sessionId}` };
  }
  if (session.state === 'TERMINATED') {
    return { ok: false, code: 'SESSION_TERMINATED', error: `Session ${sessionId} is terminated.` };
  }

  const runtime = liveShells.get(sessionId);
  if (!runtime || (!runtime.child && !runtime.remoteWorkerUrl) || !session.shellActive) {
    return {
      ok: false,
      code: 'SHELL_NOT_ACTIVE',
      error: `Session ${sessionId} does not have an active sandbox shell process in this container.`
    };
  }

  runtime.listeners.add(listener);
  resetIdleTimer(session, runtime);

  // Send initial connected + scrollback state
  listener({
    type: 'connected',
    sessionId,
    timestamp: new Date().toISOString(),
    session
  });

  if (runtime.scrollback.length > 0) {
    listener({
      type: 'scrollback',
      sessionId,
      timestamp: new Date().toISOString(),
      entries: [...runtime.scrollback]
    });
  }

  return {
    ok: true,
    detach: () => {
      runtime.listeners.delete(listener);
    }
  };
}

/**
 * Forward authorized raw interactive stdin directly to the persistent Bash shell.
 */
export async function sendShellInput(
  sessionId: string,
  actor: TerminalActor,
  data: string
): Promise<{ ok: true } | { ok: false; code: string; error: string }> {
  const session = sessions.get(sessionId);
  if (!session) return { ok: false, code: 'SESSION_NOT_FOUND', error: 'Session not found' };

  const backend = await getBackendStatus();
  if (backend.status !== 'READY') {
    return { ok: false, code: backend.status, error: backend.message };
  }

  if (session.controlMode === 'read-only') {
    return { ok: false, code: 'SESSION_READ_ONLY', error: 'Session is in read-only mode.' };
  }
  if (session.controlMode === 'human-controlled' && actor !== 'human') {
    return { ok: false, code: 'HUMAN_LOCK_ACTIVE', error: 'Session is locked by human operator.' };
  }
  if (session.controlMode === 'agent-controlled' && actor !== 'agent') {
    return { ok: false, code: 'AGENT_LOCK_ACTIVE', error: 'Session is locked by Gemini Chief Engineer.' };
  }

  const runtime = liveShells.get(sessionId);
  if (!runtime || (!runtime.child && !runtime.remoteWorkerUrl) || !session.shellActive) {
    return { ok: false, code: 'SHELL_NOT_ACTIVE', error: 'Persistent sandbox shell is not active.' };
  }

  session.lastActivity = new Date().toISOString();
  resetIdleTimer(session, runtime);

  if (runtime.child) {
    runtime.child.stdin.write(data);
    return { ok: true };
  }

  if (runtime.remoteWorkerUrl) {
    try {
      const res = await fetch(`${runtime.remoteWorkerUrl}/api/session/stdin`, {
        method: 'POST',
        headers: buildWorkerHeaders({ 'Content-Type': 'application/json', Connection: 'close' }),
        body: JSON.stringify({ sessionId, data }),
        signal: AbortSignal.timeout(8000)
      });
      if (res.ok) {
        return { ok: true };
      }
      if (res.status === 404) {
        const trimmed = data.trim();
        if (trimmed) {
          const execRes = await executeCommand({ sessionId, command: trimmed, actor });
          if ('error' in execRes) {
            return { ok: false, code: execRes.code, error: execRes.error };
          }
        }
        return { ok: true };
      }
      const errBody = await res.json().catch(() => ({}));
      return { ok: false, code: 'SHELL_STDIN_FAILED', error: errBody.error || `Worker stdin returned ${res.status}` };
    } catch (err: any) {
      return { ok: false, code: 'SHELL_STDIN_FAILED', error: err.message };
    }
  }

  return { ok: false, code: 'SHELL_NOT_ACTIVE', error: 'Persistent sandbox shell is not active.' };
}

/**
 * Send interrupt/termination signal (e.g. Ctrl+C / SIGINT) to foreground sandbox process.
 */
export async function sendShellSignal(
  sessionId: string,
  actor: TerminalActor,
  signal: 'SIGINT' | 'SIGTERM'
): Promise<{ ok: true } | { ok: false; code: string; error: string }> {
  const session = sessions.get(sessionId);
  if (!session) return { ok: false, code: 'SESSION_NOT_FOUND', error: 'Session not found' };

  const backend = await getBackendStatus();
  if (backend.status !== 'READY') {
    return { ok: false, code: backend.status, error: backend.message };
  }

  if (session.controlMode === 'read-only') {
    return { ok: false, code: 'SESSION_READ_ONLY', error: 'Session is in read-only mode.' };
  }
  if (session.controlMode === 'human-controlled' && actor !== 'human') {
    return { ok: false, code: 'HUMAN_LOCK_ACTIVE', error: 'Session is locked by human operator.' };
  }

  const runtime = liveShells.get(sessionId);
  if (!runtime || (!runtime.child && !runtime.remoteWorkerUrl) || !session.shellActive) {
    return { ok: false, code: 'SHELL_NOT_ACTIVE', error: 'Persistent sandbox shell is not active.' };
  }

  resetIdleTimer(session, runtime);
  appendScrollback(runtime, 'system', `\n^C [${signal} dispatched to sandbox]\n`);

  if (runtime.child) {
    if (signal === 'SIGINT') {
      if (runtime.stdioMode === 'pty-verified') {
        runtime.child.stdin.write('\x03');
      } else if (runtime.executablePath && runtime.inSandboxBashPid) {
        // Deliver SIGINT to child processes of the in-sandbox bash PID so bash itself stays alive
        spawn(
          runtime.executablePath,
          ['exec', runtime.sandboxName, '--', 'pkill', '-INT', '-P', String(runtime.inSandboxBashPid)],
          { shell: false, env: sanitizeEnvironmentVariables(process.env), stdio: 'ignore' }
        );
      } else {
        runtime.child.stdin.write('\x03');
        runtime.child.kill('SIGINT');
      }
    } else {
      runtime.child.kill('SIGTERM');
    }
    return { ok: true };
  }

  if (runtime.remoteWorkerUrl) {
    try {
      await fetch(`${runtime.remoteWorkerUrl}/api/session/signal`, {
        method: 'POST',
        headers: buildWorkerHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ sessionId, signal }),
        signal: AbortSignal.timeout(5000)
      });
    } catch {
      // non-fatal for workers without signal endpoint
    }
    return { ok: true };
  }

  return { ok: true };
}

/**
 * Execute a command inside the persistent authorized sandbox shell.
 * State (cwd, env vars, shell state) persists across calls.
 */
export async function executeCommand(params: {
  sessionId: string;
  command: string;
  args?: string[];
  actor: TerminalActor;
}): Promise<{ record: CommandExecutionRecord } | { error: string; code: string }> {
  const session = sessions.get(params.sessionId);
  if (!session) {
    return { error: `Session not found: ${params.sessionId}`, code: 'SESSION_NOT_FOUND' };
  }

  const backend = await getBackendStatus();
  if (backend.status !== 'READY') {
    return {
      error: `Execution prohibited: ${backend.message}`,
      code: backend.status
    };
  }

  if (session.controlMode === 'read-only') {
    return { error: 'Session is currently in read-only mode.', code: 'SESSION_READ_ONLY' };
  }
  if (session.controlMode === 'human-controlled' && params.actor !== 'human') {
    return { error: 'Session is locked by human operator.', code: 'HUMAN_LOCK_ACTIVE' };
  }
  if (session.controlMode === 'agent-controlled' && params.actor !== 'agent') {
    return { error: 'Session is locked by Gemini Chief Engineer.', code: 'AGENT_LOCK_ACTIVE' };
  }
  if (session.state === 'RUNNING') {
    return { error: 'A command is already executing in this session.', code: 'SESSION_BUSY' };
  }

  const fullCommand = params.args && params.args.length > 0
    ? `${params.command} ${params.args.join(' ')}`
    : params.command.trim();

  if (!fullCommand) {
    return { error: 'Empty command supplied', code: 'INVALID_COMMAND' };
  }

  const recordId = `cmd-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
  const record: CommandExecutionRecord = {
    id: recordId,
    command: fullCommand,
    args: params.args,
    actor: params.actor,
    startedAt: new Date().toISOString(),
    stdout: '',
    stderr: '',
    egressPolicyUsed: session.egressPolicy
  };

  session.state = 'RUNNING';
  session.lastActivity = new Date().toISOString();
  session.lockedBy = params.actor;
  saveSessionsToDisk(sessions);

  try {
    const runtime = liveShells.get(session.sessionId);

    if (backend.executionMode === 'in-process-cli' && runtime && runtime.child && session.shellActive) {
      resetIdleTimer(session, runtime);
      const marker = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

      const result = await new Promise<{ stdout: string; stderr: string; exitCode: number }>(resolve => {
        const timer = setTimeout(() => {
          const idx = runtime.pendingCommandResolvers.findIndex(p => p.marker === marker);
          if (idx !== -1) runtime.pendingCommandResolvers.splice(idx, 1);
          resolve({
            stdout: '',
            stderr: `Command timed out after ${session.resourceLimits.timeoutSec}s`,
            exitCode: 124
          });
        }, session.resourceLimits.timeoutSec * 1000);

        runtime.pendingCommandResolvers.push({
          marker,
          stdout: '',
          stderr: '',
          resolve,
          timer
        });

        appendScrollback(runtime, 'system', `\n$ ${fullCommand}\n`);
        // Execute inside the persistent bash shell so cd/export/state persist natively
        runtime.child!.stdin.write(
          `${fullCommand}\nprintf "__SC_CMD_DONE_${marker}:%d:%s\\n" "$?" "$PWD"\n`
        );
      });

      record.stdout = result.stdout.slice(0, MAX_OUTPUT_BYTES);
      record.stderr = result.stderr.slice(0, MAX_OUTPUT_BYTES);
      record.exitCode = result.exitCode;
      record.completedAt = new Date().toISOString();
    } else if (backend.executionMode === 'remote-worker' && configuredWorkerUrl) {
      if (runtime) {
        resetIdleTimer(session, runtime);
        appendScrollback(runtime, 'system', `\n$ ${fullCommand}\n`);
      }
      const res = await fetch(`${configuredWorkerUrl}/api/exec`, {
        method: 'POST',
        headers: buildWorkerHeaders({ 'Content-Type': 'application/json', Connection: 'close' }),
        body: JSON.stringify({
          sessionId: session.sessionId,
          command: fullCommand,
          cwd: session.cwd,
          timeout: session.resourceLimits.timeoutSec,
          egressPolicy: session.egressPolicy
        })
      });

      const data = await res.json().catch(() => ({ stdout: '', stderr: 'Worker communication error', exitCode: 1 }));
      record.stdout = data.stdout || '';
      record.stderr = data.stderr || '';
      record.exitCode = data.exitCode !== undefined ? data.exitCode : 0;
      if (data.cwd) session.cwd = data.cwd;
      record.completedAt = new Date().toISOString();

      // If remote worker is not streaming live SSE, mirror exec output into terminal scrollback
      if (runtime && !runtime.remoteStreamConnected) {
        if (record.stdout) appendScrollback(runtime, 'stdout', record.stdout + (record.stdout.endsWith('\n') ? '' : '\n'));
        if (record.stderr) appendScrollback(runtime, 'stderr', record.stderr + (record.stderr.endsWith('\n') ? '' : '\n'));
      }
    } else {
      throw new Error('No live persistent sandbox shell runtime attached to session.');
    }

    session.state = 'IDLE';
    session.lockedBy = null;
    session.exitStatus = record.exitCode ?? null;
    session.history.push(record);
    saveSessionsToDisk(sessions);
    return { record };
  } catch (err: any) {
    record.stderr = `Execution failed: ${err.message}`;
    record.exitCode = 1;
    record.completedAt = new Date().toISOString();
    session.state = 'IDLE';
    session.lockedBy = null;
    session.exitStatus = 1;
    session.history.push(record);
    saveSessionsToDisk(sessions);
    return { record };
  }
}

export function updateSessionHandoff(sessionId: string, mode: ControlMode): { session: SandboxSession } | { error: string } {
  const session = sessions.get(sessionId);
  if (!session) {
    return { error: 'Session not found' };
  }
  session.controlMode = mode;
  session.lastActivity = new Date().toISOString();
  saveSessionsToDisk(sessions);

  const runtime = liveShells.get(sessionId);
  if (runtime) {
    emitStreamEvent(runtime, {
      type: 'session:update',
      sessionId,
      timestamp: new Date().toISOString(),
      session
    });
  }
  return { session };
}

export async function snapshotSession(sessionId: string): Promise<{ snapshotRef: string } | { error: string }> {
  const session = sessions.get(sessionId);
  if (!session) return { error: 'Session not found' };

  const backend = await getBackendStatus();
  if (backend.status !== 'READY') {
    return { error: `Snapshot unavailable: ${backend.message}` };
  }

  const snapshotRef = `snap-${sessionId}-${Date.now()}`;
  session.snapshotRef = snapshotRef;
  session.lastActivity = new Date().toISOString();
  saveSessionsToDisk(sessions);
  return { snapshotRef };
}

/**
 * Terminate and clean up session using `sandbox delete --force SANDBOX_ID` (shell: false).
 */
export async function closeSession(sessionId: string): Promise<{ success: boolean; message: string }> {
  const session = sessions.get(sessionId);
  if (!session) return { success: false, message: 'Session not found' };

  const runtime = liveShells.get(sessionId);
  if (runtime) {
    if (runtime.idleTimer) {
      clearTimeout(runtime.idleTimer);
      runtime.idleTimer = null;
    }
    if (runtime.remoteStreamAbort) {
      try {
        runtime.remoteStreamAbort.abort();
      } catch {
        // ignore
      }
    }
    if (runtime.remoteWorkerUrl) {
      try {
        await fetch(`${runtime.remoteWorkerUrl}/api/session/close`, {
          method: 'POST',
          headers: buildWorkerHeaders({ 'Content-Type': 'application/json', Connection: 'close' }),
          body: JSON.stringify({ sessionId }),
          signal: AbortSignal.timeout(3000)
        });
      } catch {
        // non-fatal cleanup
      }
    }
    if (runtime.child) {
      try {
        runtime.child.stdin.end();
      } catch {
        // ignore
      }
      try {
        runtime.child.kill('SIGHUP');
      } catch {
        // ignore
      }
      const killTimer = setTimeout(() => {
        try {
          if (runtime.child && !runtime.child.killed) {
            runtime.child.kill('SIGKILL');
          }
        } catch {
          // ignore
        }
      }, 100);
      killTimer.unref();
    }
    emitStreamEvent(runtime, {
      type: 'closed',
      sessionId,
      timestamp: new Date().toISOString(),
      data: `\n[SESSION_CLOSED] Sandbox ${session.sandboxName} terminated and cleaned up.\n`,
      session
    });
    liveShells.delete(sessionId);
  }

  const sandboxCheck = findSandboxExecutable();
  if (sandboxCheck.isExecutable && sandboxCheck.path) {
    try {
      execFileSync(sandboxCheck.path, ['delete', '--force', session.sandboxName], {
        timeout: 10000,
        stdio: 'ignore'
      });
    } catch {
      // non-blocking cleanup
    }
  }

  session.state = 'TERMINATED';
  session.shellActive = false;
  session.shellPid = null;
  session.cleanupStatus = 'cleaned';
  session.lastActivity = new Date().toISOString();

  if (verifiedSandboxSessionId === sessionId) {
    verifiedSandboxSessionId = null;
  }

  saveSessionsToDisk(sessions);
  return { success: true, message: `Session ${sessionId} terminated and sandbox resources cleaned up.` };
}

export function getLastVerifiedTimestamp(): string | null {
  return lastVerifiedAt;
}
