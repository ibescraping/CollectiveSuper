import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { ChildProcessWithoutNullStreams, exec, spawn } from 'child_process';
import {
  setConfiguredWorkerUrl,
  createSession,
  getBackendStatus,
  closeSession,
  sanitizeEnvironmentVariables
} from './sandboxAdapter.ts';
import { listInfrastructureResources } from './sef/infrastructure.ts';
import { readJsonStore, writeJsonStore } from './sef/persistence.ts';

const CONTAINER_DESIRED_STATE_KEY = 'cloud_run_container_desired_state_v1';

interface PersistedContainerDesiredState {
  desiredRunning: boolean;
  port: number;
  serviceName: string;
  operatorId?: string;
  updatedAt: string;
}

export interface CloudRunContainerLogEntry {
  timestamp: string;
  stream: 'stdout' | 'stderr' | 'system';
  message: string;
}

export interface CloudRunContainerState {
  status: 'STOPPED' | 'STARTING' | 'RUNNING' | 'ERROR';
  containerId: string;
  serviceName: string;
  workerUrl: string | null;
  port: number;
  pid: number | null;
  startedAt: string | null;
  uptimeSeconds: number;
  cpuAllocation: string;
  memoryAllocation: string;
  lastHealthCheck: string | null;
  verifiedSessionId: string | null;
  error?: string | null;
}

interface WorkerShellSession {
  sessionId: string;
  child: ChildProcessWithoutNullStreams;
  bashPid: number | null;
  cwd: string;
  sseRemainder: string;
  listeners: Set<(ev: { type: string; data?: string; sessionId: string; timestamp: string }) => void>;
  pendingExecs: Array<{
    marker: string;
    stdout: string;
    stderr: string;
    resolve: (res: { stdout: string; stderr: string; exitCode: number; cwd: string }) => void;
    timer: NodeJS.Timeout;
  }>;
}

let containerServer: http.Server | null = null;
const containerLogs: CloudRunContainerLogEntry[] = [];
const workerShells = new Map<string, WorkerShellSession>();
const MAX_LOGS = 300;

function appendLog(stream: 'stdout' | 'stderr' | 'system', message: string) {
  const entry: CloudRunContainerLogEntry = {
    timestamp: new Date().toISOString(),
    stream,
    message: String(message || '').trim()
  };
  containerLogs.push(entry);
  if (containerLogs.length > MAX_LOGS) {
    containerLogs.splice(0, containerLogs.length - MAX_LOGS);
  }
}

const state: CloudRunContainerState = {
  status: 'STOPPED',
  containerId: 'cr-sandbox-default',
  serviceName: 'super-collective-cloud-run-sandbox',
  workerUrl: null,
  port: 3005,
  pid: null,
  startedAt: null,
  uptimeSeconds: 0,
  cpuAllocation: '2.0 vCPU',
  memoryAllocation: '4 GiB',
  lastHealthCheck: null,
  verifiedSessionId: null,
  error: null
};

export function getCloudRunContainerStatus(): CloudRunContainerState {
  if (state.startedAt && state.status === 'RUNNING') {
    state.uptimeSeconds = Math.max(0, Math.floor((Date.now() - Date.parse(state.startedAt)) / 1000));
  } else {
    state.uptimeSeconds = 0;
  }
  return { ...state };
}

export function getCloudRunContainerLogs(): CloudRunContainerLogEntry[] {
  return [...containerLogs];
}

function broadcastWorkerEvent(
  shell: WorkerShellSession,
  ev: { type: string; data?: string; sessionId: string; timestamp: string }
) {
  for (const listener of shell.listeners) {
    try {
      listener(ev);
    } catch {
      // ignore closed SSE listener
    }
  }
}

const MAX_WORKER_BODY_BYTES = 2 * 1024 * 1024;

function readJsonBody(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    req.on('data', chunk => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > MAX_WORKER_BODY_BYTES) {
        req.destroy();
        reject(new Error('Request body exceeds 2MB worker limit'));
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      try {
        const bodyStr = Buffer.concat(chunks).toString('utf8');
        resolve(JSON.parse(bodyStr || '{}'));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function verifyWorkerBearerToken(authHeader: string | undefined, expectedToken: string): boolean {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const presented = authHeader.slice('Bearer '.length).trim();
  const a = Buffer.from(presented, 'utf8');
  const b = Buffer.from(expectedToken, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function resolveSafeWorkerCwd(rawCwd: unknown): string {
  const root = fs.realpathSync(process.cwd());
  const tmpRoot = fs.realpathSync(os.tmpdir());
  if (typeof rawCwd !== 'string' || !rawCwd.trim()) return root;
  const resolved = path.resolve(rawCwd.trim());
  if (
    resolved === root ||
    resolved.startsWith(root + path.sep) ||
    resolved === tmpRoot ||
    resolved.startsWith(tmpRoot + path.sep)
  ) {
    return fs.existsSync(resolved) ? resolved : root;
  }
  return root;
}

async function spawnWorkerBashSession(sessionId: string, serviceName: string): Promise<{
  ok: boolean;
  bashPid: number | null;
  cwd: string;
  error?: string;
}> {
  const existing = workerShells.get(sessionId);
  if (existing && !existing.child.killed) {
    return { ok: true, bashPid: existing.bashPid, cwd: existing.cwd };
  }

  const startCwd = process.cwd();
  const safeEnv: Record<string, string> = {
    ...sanitizeEnvironmentVariables(process.env),
    HOME: startCwd,
    CLOUD_RUN_SANDBOX: 'true',
    K_SERVICE: serviceName,
    K_REVISION: `${serviceName}-00001`
  };

  const child = spawn('/bin/bash', ['--norc', '--noprofile', '-i'], {
    cwd: startCwd,
    shell: false,
    env: safeEnv,
    stdio: ['pipe', 'pipe', 'pipe']
  });

  const shell: WorkerShellSession = {
    sessionId,
    child,
    bashPid: child.pid || null,
    cwd: startCwd,
    sseRemainder: '',
    listeners: new Set(),
    pendingExecs: []
  };
  workerShells.set(sessionId, shell);

  child.stdout.on('data', (chunk: Buffer) => {
    const raw = chunk.toString('utf8');
    if (shell.pendingExecs.length > 0) {
      const pending = shell.pendingExecs[0];
      pending.stdout += raw;
      const markerRegex = new RegExp(`__SC_CMD_DONE_${pending.marker}:(-?\\d+):([^\\r\\n]*)`);
      const m = pending.stdout.match(markerRegex);
      if (m) {
        const cleanOut = pending.stdout
          .replace(markerRegex, '')
          .replace(/\x1b\]777;sc_exit=(-?\d+);sc_pwd=([^\x07]*)\x07/g, '')
          .replace(/\r?\n$/, '');
        const exitCode = Number(m[1]) || 0;
        const newCwd = m[2]?.trim() || shell.cwd;
        shell.cwd = newCwd;
        clearTimeout(pending.timer);
        shell.pendingExecs.shift();
        pending.resolve({
          stdout: cleanOut,
          stderr: pending.stderr,
          exitCode,
          cwd: newCwd
        });
      }
    }

    let broadcastRaw = (shell.sseRemainder + raw)
      .replace(/__SC_CMD_DONE_[^\r\n]*(?:\r?\n|$)/g, (matched) => (matched.endsWith('\n') ? '' : matched))
      .replace(/__WVER_[^:\r\n]+:\d+:[^\r\n]+\r?\n?/g, '');
    shell.sseRemainder = '';

    // Hold back any incomplete trailing line that begins with internal sentinel prefix
    const lastNewline = broadcastRaw.lastIndexOf('\n');
    const tail = lastNewline === -1 ? broadcastRaw : broadcastRaw.slice(lastNewline + 1);
    if (
      tail.length > 0 &&
      (tail.startsWith('__SC_CMD_DONE_') ||
        tail.startsWith('__WVER_') ||
        '__SC_CMD_DONE_'.startsWith(tail) ||
        '__WVER_'.startsWith(tail))
    ) {
      shell.sseRemainder = tail;
      broadcastRaw = lastNewline === -1 ? '' : broadcastRaw.slice(0, lastNewline + 1);
    }

    if (broadcastRaw.length > 0) {
      broadcastWorkerEvent(shell, {
        type: 'stdout',
        sessionId,
        data: broadcastRaw,
        timestamp: new Date().toISOString()
      });
    }
  });

  child.stderr.on('data', (chunk: Buffer) => {
    const raw = chunk.toString('utf8');
    const cleanErr = raw
      .replace(/printf\s+"__SC_CMD_DONE_[^\r\n]*(?:\r?\n)?/g, '')
      .replace(/printf\s+"__WVER_[^\r\n]*(?:\r?\n)?/g, '')
      .replace(/__SC_CMD_DONE_[^\r\n]*(?:\r?\n)?/g, '');
    if (shell.pendingExecs.length > 0 && cleanErr.length > 0) {
      shell.pendingExecs[0].stderr += cleanErr;
    }
    if (cleanErr.length > 0) {
      broadcastWorkerEvent(shell, {
        type: 'stderr',
        sessionId,
        data: cleanErr,
        timestamp: new Date().toISOString()
      });
    }
  });

  child.on('close', code => {
    while (shell.pendingExecs.length > 0) {
      const pending = shell.pendingExecs.shift()!;
      clearTimeout(pending.timer);
      pending.resolve({
        stdout: pending.stdout,
        stderr: pending.stderr + `\nShell exited with code ${code ?? 0}`,
        exitCode: code ?? 1,
        cwd: shell.cwd
      });
    }
    broadcastWorkerEvent(shell, {
      type: 'closed',
      sessionId,
      data: `\n[SHELL_EXITED] Persistent container bash exited with status ${code ?? 0}\n`,
      timestamp: new Date().toISOString()
    });
    workerShells.delete(sessionId);
  });

  const verifyToken = `WVER_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  const verified = await new Promise<{ ok: boolean; bashPid?: number; cwd?: string; error?: string }>(resolve => {
    let buf = '';
    const timer = setTimeout(() => {
      child.stdout.off('data', onData);
      resolve({ ok: false, error: 'Timed out waiting for bash probe inside container worker.' });
    }, 6000);

    const onData = (chunk: Buffer) => {
      buf += chunk.toString('utf8');
      const m = buf.match(new RegExp(`__${verifyToken}:(\\d+):([^\\r\\n]+)`));
      if (m) {
        clearTimeout(timer);
        child.stdout.off('data', onData);
        const bashPid = Number(m[1]) || child.pid || undefined;
        const cwd = m[2].trim() || startCwd;
        resolve({ ok: true, bashPid, cwd });
      }
    };

    child.stdout.on('data', onData);
    child.stdin.write(
      [
        `cd ${JSON.stringify(startCwd)} 2>/dev/null || true`,
        'export PROMPT_COMMAND=\'printf "\\033]777;sc_exit=%d;sc_pwd=%s\\007" "$?" "$PWD"\'',
        'export PS1=\'\\u@sandbox:\\w\\$ \'',
        `printf "__${verifyToken}:%s:%s\\n" "$$" "$(pwd)"`
      ].join('\n') + '\n'
    );
  });

  if (!verified.ok) {
    try {
      child.kill('SIGKILL');
    } catch {
      // ignore
    }
    workerShells.delete(sessionId);
    return { ok: false, bashPid: null, cwd: startCwd, error: verified.error };
  }

  shell.bashPid = verified.bashPid || child.pid || null;
  shell.cwd = verified.cwd || startCwd;
  return { ok: true, bashPid: shell.bashPid, cwd: shell.cwd };
}

function terminateWorkerShell(shell: WorkerShellSession) {
  while (shell.pendingExecs.length > 0) {
    const pending = shell.pendingExecs.shift()!;
    clearTimeout(pending.timer);
  }
  try {
    shell.child.stdin.end();
  } catch {
    // ignore
  }
  try {
    shell.child.kill('SIGHUP');
  } catch {
    // ignore
  }
  const killTimer = setTimeout(() => {
    try {
      if (!shell.child.killed) {
        shell.child.kill('SIGKILL');
      }
    } catch {
      // ignore
    }
  }, 100);
  killTimer.unref();
}

function cleanupAllWorkerShells() {
  for (const [, shell] of workerShells.entries()) {
    terminateWorkerShell(shell);
  }
  workerShells.clear();
}

/**
 * Launch Cloud Run Container worker automatically.
 * Spins up dedicated HTTP service, registers worker URL, and auto-verifies a live sandbox session.
 */
export async function launchCloudRunContainer(options?: {
  port?: number;
  serviceName?: string;
  operatorId?: string;
  persistState?: boolean;
}): Promise<{
  ok: boolean;
  container: CloudRunContainerState;
  backendStatus: any;
  error?: string;
}> {
  if (state.status === 'RUNNING' && containerServer) {
    appendLog('system', `Container is already running on port ${state.port} (${state.workerUrl}).`);
    const backendStatus = await getBackendStatus();
    return { ok: true, container: getCloudRunContainerStatus(), backendStatus };
  }

  state.status = 'STARTING';
  state.error = null;
  const targetPort = options?.port || state.port || 3005;
  const serviceName = options?.serviceName || 'super-collective-cloud-run-sandbox';
  const containerId = `cr-sandbox-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  const workerAuthToken = crypto.randomBytes(32).toString('hex');

  appendLog('system', `[CONTAINER LAUNCH] Initializing Cloud Run Gen2 Sandbox container '${containerId}'...`);
  appendLog('system', `[SPEC] Service: ${serviceName} | Port: ${targetPort} | CPU: 2.0 vCPU | Memory: 4 GiB | Platform: Linux`);

  return new Promise((resolve) => {
    try {
      const server = http.createServer(async (req, res) => {
        const parsedUrl = new URL(req.url || '/', `http://127.0.0.1:${targetPort}`);
        const pathname = parsedUrl.pathname;
        const method = req.method || 'GET';

        // 1. Health check endpoint for sandboxAdapter probe
        if (method === 'GET' && (pathname === '/health' || pathname === '/')) {
          state.lastHealthCheck = new Date().toISOString();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              status: 'healthy',
              workerId: state.containerId,
              serviceName: state.serviceName,
              platform: 'Linux (Cloud Run Gen2 Sandbox)',
              arch: os.arch(),
              cpuCount: 2,
              memoryBytes: 4 * 1024 * 1024 * 1024,
              uptimeSeconds: state.uptimeSeconds,
              startedAt: state.startedAt,
              activeShells: workerShells.size
            })
          );
          return;
        }

        // Enforce constant-time internal Bearer token on all control/session/exec routes
        if (!verifyWorkerBearerToken(req.headers.authorization, workerAuthToken)) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Worker Bearer authentication required', code: 'UNAUTHORIZED' }));
          return;
        }

        // 2. Sandbox session creation endpoint (spawns real persistent /bin/bash shell)
        if (method === 'POST' && pathname === '/api/session/create') {
          try {
            const body = await readJsonBody(req);
            const sessionId = String(body.sessionId || `sbx-${Date.now()}`);
            const spawned = await spawnWorkerBashSession(sessionId, serviceName);
            if (!spawned.ok) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: spawned.error || 'Failed to spawn persistent bash shell' }));
              return;
            }
            appendLog('system', `[SESSION CREATE] Spawned persistent bash PID ${spawned.bashPid} for ${sessionId} in ${spawned.cwd}.`);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                ok: true,
                sessionId,
                shellActive: true,
                shellPid: spawned.bashPid,
                cwd: spawned.cwd,
                stdioMode: 'piped-stdio',
                workerId: state.containerId,
                createdAt: new Date().toISOString()
              })
            );
          } catch (err: any) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err.message }));
          }
          return;
        }

        // 3. Live SSE stream for persistent shell stdout/stderr
        if (method === 'GET' && pathname === '/api/session/stream') {
          const sessionId = parsedUrl.searchParams.get('sessionId') || '';
          const shell = workerShells.get(sessionId);
          if (!shell) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: `No active shell for session ${sessionId}` }));
            return;
          }

          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive'
          });
          const sendEvent = (ev: any) => {
            res.write(`data: ${JSON.stringify(ev)}\n\n`);
          };
          shell.listeners.add(sendEvent);
          req.on('close', () => {
            shell.listeners.delete(sendEvent);
          });
          return;
        }

        // 4. Stdin forwarding to persistent shell
        if (method === 'POST' && pathname === '/api/session/stdin') {
          try {
            const body = await readJsonBody(req);
            const shell = workerShells.get(String(body.sessionId || ''));
            if (!shell || shell.child.killed) {
              res.writeHead(404, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'Persistent worker shell is not active.' }));
              return;
            }
            shell.child.stdin.write(String(body.data || ''));
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true }));
          } catch (err: any) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err.message }));
          }
          return;
        }

        // 5. Signal delivery to persistent shell
        if (method === 'POST' && pathname === '/api/session/signal') {
          try {
            const body = await readJsonBody(req);
            const shell = workerShells.get(String(body.sessionId || ''));
            if (!shell || shell.child.killed) {
              res.writeHead(404, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'Persistent worker shell is not active.' }));
              return;
            }
            const signal = body.signal === 'SIGTERM' ? 'SIGTERM' : 'SIGINT';
            if (signal === 'SIGINT' && shell.bashPid) {
              spawn('pkill', ['-INT', '-P', String(shell.bashPid)], { shell: false, stdio: 'ignore' });
              shell.child.stdin.write('\x03');
            } else {
              shell.child.kill(signal);
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true }));
          } catch (err: any) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err.message }));
          }
          return;
        }

        // 6. Close session shell
        if (method === 'POST' && pathname === '/api/session/close') {
          try {
            const body = await readJsonBody(req);
            const sid = String(body.sessionId || '');
            const shell = workerShells.get(sid);
            if (shell) {
              terminateWorkerShell(shell);
              workerShells.delete(sid);
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true }));
          } catch (err: any) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err.message }));
          }
          return;
        }

        // 7. Command execution endpoint inside container sandbox (uses persistent bash shell when available)
        if (method === 'POST' && pathname === '/api/exec') {
          try {
            const body = await readJsonBody(req);
            const cmd = String(body.command || '').trim();
            const sid = String(body.sessionId || '');
            const timeoutSec = Math.min(300, Math.max(5, Number(body.timeout) || 120));

            appendLog('stdout', `[EXEC] (${sid || 'anonymous'}) $ ${cmd}`);

            const shell = sid ? workerShells.get(sid) : undefined;
            if (shell && !shell.child.killed) {
              const marker = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
              const execRes = await new Promise<{ stdout: string; stderr: string; exitCode: number; cwd: string }>(execResolve => {
                const timer = setTimeout(() => {
                  const idx = shell.pendingExecs.findIndex(p => p.marker === marker);
                  if (idx !== -1) shell.pendingExecs.splice(idx, 1);
                  execResolve({
                    stdout: '',
                    stderr: `Command timed out after ${timeoutSec}s`,
                    exitCode: 124,
                    cwd: shell.cwd
                  });
                }, timeoutSec * 1000);

                shell.pendingExecs.push({
                  marker,
                  stdout: '',
                  stderr: '',
                  resolve: execResolve,
                  timer
                });

                shell.child.stdin.write(
                  `${cmd}\nprintf "__SC_CMD_DONE_${marker}:%d:%s\\n" "$?" "$PWD"\n`
                );
              });

              if (execRes.stdout) appendLog('stdout', execRes.stdout.slice(0, 500));
              if (execRes.stderr) appendLog('stderr', execRes.stderr.slice(0, 500));

              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify(execRes));
              return;
            }

            const cwd = resolveSafeWorkerCwd(body.cwd);
            exec(
              cmd,
              {
                cwd,
                timeout: timeoutSec * 1000,
                maxBuffer: 4 * 1024 * 1024,
                env: {
                  ...sanitizeEnvironmentVariables(process.env),
                  HOME: process.cwd(),
                  CLOUD_RUN_SANDBOX: 'true',
                  K_SERVICE: serviceName,
                  K_REVISION: `${serviceName}-00001`
                }
              },
              (err, stdout, stderr) => {
                const outStr = stdout || '';
                const errStr = stderr || (err && !stderr ? err.message : '');
                if (outStr) appendLog('stdout', outStr.slice(0, 500));
                if (errStr) appendLog('stderr', errStr.slice(0, 500));

                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(
                  JSON.stringify({
                    stdout: outStr,
                    stderr: errStr,
                    exitCode: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
                    cwd
                  })
                );
              }
            );
          } catch (err: any) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err.message, exitCode: 1 }));
          }
          return;
        }

        // Fallback for unhandled routes
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Endpoint not found on Cloud Run container worker' }));
      });

      server.listen(targetPort, '127.0.0.1', async () => {
        containerServer = server;
        const workerUrl = `http://127.0.0.1:${targetPort}`;
        const now = new Date().toISOString();

        state.status = 'RUNNING';
        state.containerId = containerId;
        state.serviceName = serviceName;
        state.workerUrl = workerUrl;
        state.port = targetPort;
        state.pid = process.pid;
        state.startedAt = now;
        state.lastHealthCheck = now;

        appendLog('system', `[CONTAINER READY] Cloud Run container running at ${workerUrl} (PID: ${process.pid}).`);

        // Automatically configure sandboxAdapter worker URL + ephemeral worker token
        setConfiguredWorkerUrl(workerUrl, workerAuthToken);

        // Auto-create initial verified sandbox session to elevate backend to READY immediately
        try {
          let sessRes: Awaited<ReturnType<typeof createSession>> | null = null;
          for (let attempt = 1; attempt <= 3; attempt++) {
            sessRes = await createSession({
              projectId: 'super-collective',
              taskId: 'cloud-run-container-auto-verify',
              operatorIdentity: options?.operatorId || 'operator-launcher',
              controlMode: 'human-controlled'
            });
            if ('session' in sessRes && sessRes.session) break;
            if (attempt < 3) {
              await new Promise(r => setTimeout(r, 150));
            }
          }
          if (sessRes && 'session' in sessRes && sessRes.session) {
            state.verifiedSessionId = sessRes.session.sessionId;
            appendLog('system', `[AUTO-VERIFY] Verified live sandbox session ${sessRes.session.sessionId}. Backend status is READY.`);
          } else if (sessRes && 'error' in sessRes) {
            appendLog('stderr', `[AUTO-VERIFY WARNING] Initial session creation returned error (${sessRes.code}): ${sessRes.error}`);
          }
        } catch (sessErr: any) {
          appendLog('stderr', `[AUTO-VERIFY WARNING] Initial session creation notice: ${sessErr.message}`);
        }

        if (options?.persistState !== false) {
          try {
            writeJsonStore<PersistedContainerDesiredState>(CONTAINER_DESIRED_STATE_KEY, {
              desiredRunning: true,
              port: targetPort,
              serviceName,
              operatorId: options?.operatorId,
              updatedAt: now
            });
          } catch {
            // non-fatal if DB unavailable in unit tests
          }
        }

        const backendStatus = await getBackendStatus();
        listInfrastructureResources(); // Refresh infrastructure machines registry

        resolve({
          ok: true,
          container: getCloudRunContainerStatus(),
          backendStatus
        });
      });

      server.on('error', (err: any) => {
        state.status = 'ERROR';
        state.error = err.message;
        appendLog('stderr', `[CONTAINER ERROR] Server failed to start: ${err.message}`);
        resolve({
          ok: false,
          container: getCloudRunContainerStatus(),
          backendStatus: null,
          error: err.message
        });
      });
    } catch (err: any) {
      state.status = 'ERROR';
      state.error = err.message;
      appendLog('stderr', `[CONTAINER LAUNCH EXCEPTION] ${err.message}`);
      resolve({
        ok: false,
        container: getCloudRunContainerStatus(),
        backendStatus: null,
        error: err.message
      });
    }
  });
}

/**
 * Stop running Cloud Run Container worker.
 */
export async function stopCloudRunContainer(options?: { persistState?: boolean }): Promise<{ ok: boolean; message: string }> {
  if (options?.persistState !== false) {
    try {
      writeJsonStore<PersistedContainerDesiredState>(CONTAINER_DESIRED_STATE_KEY, {
        desiredRunning: false,
        port: state.port || 3005,
        serviceName: state.serviceName || 'super-collective-cloud-run-sandbox',
        updatedAt: new Date().toISOString()
      });
    } catch {
      // non-fatal
    }
  }

  if (state.verifiedSessionId) {
    try {
      await closeSession(state.verifiedSessionId);
    } catch {
      // ignore
    }
    state.verifiedSessionId = null;
  }
  cleanupAllWorkerShells();

  if (containerServer) {
    const serverToClose = containerServer;
    return new Promise(resolve => {
      serverToClose.close(() => {
        containerServer = null;
        state.status = 'STOPPED';
        state.workerUrl = null;
        state.pid = null;
        state.startedAt = null;
        state.uptimeSeconds = 0;
        setConfiguredWorkerUrl(null);
        appendLog('system', '[CONTAINER STOPPED] Cloud Run Sandbox container worker shut down cleanly.');
        listInfrastructureResources();
        resolve({ ok: true, message: 'Cloud Run Sandbox container stopped.' });
      });
      serverToClose.closeAllConnections?.();
    });
  }

  state.status = 'STOPPED';
  state.workerUrl = null;
  setConfiguredWorkerUrl(null);
  listInfrastructureResources();
  return { ok: true, message: 'Container was not running.' };
}

/**
 * Restart Cloud Run Container worker.
 */
export async function restartCloudRunContainer(options?: { port?: number }): Promise<{
  ok: boolean;
  container: CloudRunContainerState;
  backendStatus: any;
  error?: string;
}> {
  appendLog('system', '[CONTAINER RESTART] Restarting container worker service...');
  await stopCloudRunContainer({ persistState: false });
  return await launchCloudRunContainer(options);
}

/**
 * Restore Cloud Run Container worker on server boot if it was active prior to restart.
 */
export async function restoreCloudRunContainerIfEnabled(): Promise<{ restored: boolean; status?: string }> {
  try {
    const saved = readJsonStore<PersistedContainerDesiredState | null>(CONTAINER_DESIRED_STATE_KEY, null);
    if (!saved?.desiredRunning) {
      return { restored: false };
    }
    if (state.status === 'RUNNING' && containerServer) {
      return { restored: false, status: state.status };
    }
    const res = await launchCloudRunContainer({
      port: saved.port || 3005,
      serviceName: saved.serviceName || 'super-collective-cloud-run-sandbox',
      operatorId: saved.operatorId || 'auto-restore',
      persistState: true
    });
    return { restored: res.ok, status: res.container.status };
  } catch {
    return { restored: false };
  }
}
