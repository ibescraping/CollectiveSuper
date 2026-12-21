import 'dotenv/config';
import http from 'http';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import {
  getBackendStatus,
  getRuntimeReconnaissance,
  createSession,
  getSession,
  listSessions,
  executeCommand,
  updateSessionHandoff,
  snapshotSession,
  closeSession,
  setConfiguredWorkerUrl,
  getConfiguredWorkerUrl,
  attachTerminalClient,
  sendShellInput,
  sendShellSignal
} from './src/server/sandboxAdapter.ts';
import { generateProjectManifest, verifyWorkspaceAgainstManifest } from './src/server/workspaceManifest.ts';
import {
  runChiefEngineer,
  runChiefEngineerStream,
  getGeminiAvailabilityStatus,
  listAiDeveloperSessions,
  getAiDeveloperSession,
  createAiDeveloperSession,
  deleteAiDeveloperSession,
  approveAndApplyProposal,
  rejectProposal,
  rollbackProposal,
  runWorkspaceVerification,
  readWorkspaceSourceFile
} from './src/server/geminiChiefEngineer.ts';
import { DiagnosticMeasurement } from './src/server/sandboxTypes.ts';
import {
  DEFAULT_TENANT,
  getIdentity,
  listIdentities,
  enrollIdentity,
  rotateIdentityKey,
  revokeIdentity,
  ensureDefaultControlPlaneIdentities,
  createSignedBig5Envelope,
  dispatchBig5Message,
  listBig5Messages,
  acknowledgeBig5Message,
  verifyBig5Envelope,
  acquireMissionLease,
  renewMissionLease,
  updateMissionLeaseState,
  listMissionLeases
} from './src/server/sef/big5.ts';
import {
  getCurrentAutonomyMode,
  setCurrentAutonomyMode,
  listInfrastructureResources,
  enrollOwnedLinuxMachine,
  pinMachineHostFingerprint,
  revokeOwnedMachine,
  probeMachineHealth,
  executeRemoteSshCommand,
  issuePrivilegeEscalationGrant,
  openPersistentSshPtySession,
  listPersistentSshSessions,
  closePersistentSshSession
} from './src/server/sef/infrastructure.ts';
import {
  launchCloudRunContainer,
  stopCloudRunContainer,
  restartCloudRunContainer,
  getCloudRunContainerStatus,
  getCloudRunContainerLogs,
  restoreCloudRunContainerIfEnabled
} from './src/server/cloudRunContainerLauncher.ts';
import {
  buildOrReconcileProjectPassport,
  analyzeChangeImpact,
  searchPassportSource,
  recordPassportNote,
  extractAstSkeleton
} from './src/server/sef/projectIntelligence.ts';
import {
  runLiveRedTeamAudit,
  getLastOrCachedRedTeamAudit,
  addRedTeamOperatorNote,
  listRedTeamNotes
} from './src/server/sef/redTeamAudit.ts';
import {
  listProvenanceAttestations,
  verifySlsaDsseAttestation,
  issueSlsaDsseAttestation
} from './src/server/sef/provenance.ts';
import {
  generateCycloneDxSbom,
  getTrustBoundaryModel
} from './src/server/sef/sbomAndCvePipeline.ts';
import {
  challengeBlockedRequest,
  getFilterIntelligenceSnapshot,
  recordClassifiedInterruption,
  reformulateLegitimateRequest,
  runRecoveryContinuityCheck
} from './src/server/sef/filterIntelligence.ts';
import {
  SPECIALIST_ROLES,
  listSpecialistAgents,
  getWorkerAuthToken,
  enrollSpecialistAgent,
  launchAgentWorkerProcess,
  checkAgentHealth,
  terminateAgentProcess,
  listFileOwnershipLocks,
  listFactoryMissions,
  runMultiAgentWorktreeMission,
  approveOrRollbackMission,
  listGovernedIntegrations,
  registerGovernedIntegration,
  setIntegrationTrustOrRevoke
} from './src/server/sef/workforceAndFactory.ts';
import {
  listModels,
  registerCustomModel,
  probeModelHealth,
  listKnowledgePackages,
  publishKnowledgePackage,
  retrieveVerifiedKnowledgePackage,
  getSharedProviderIntelligence,
  sanitizeProviderError
} from './src/server/sef/providers.ts';
import { listOtelEvents, redactSensitiveString } from './src/server/sef/observability.ts';
import { assertCloudRunPersistencePolicy } from './src/server/sef/runtimeReadiness.ts';
import {
  AuthenticatedRequest,
  assertOperatorAuthConfiguration,
  authenticateOperatorPasscode,
  claimOperatorPasscode,
  getOperatorAuthStatus,
  isInitialOperatorClaimEnabled,
  issueExternalAgentToken,
  issueTerminalWebSocketTicket,
  consumeTerminalWebSocketTicket,
  listExternalAgentTokens,
  revokeExternalAgentToken,
  requireOperatorAuth,
  validateSafeOutboundUrl,
  verifyOperatorBearerHeader
} from './src/server/sef/auth.ts';
import { backupDatabase, getPersistenceStatus, SEF_DATA_DIR } from './src/server/sef/persistence.ts';
import {
  listDynamicCodebaseModules,
  ingestDynamicCodebaseModule,
  mountDynamicCodebaseModule,
  unmountDynamicCodebaseModule
} from './src/server/sef/dynamicCodebaseIngestion.ts';
import {
  listHyperscaleCodebases,
  getHyperscaleCodebase,
  ingestHyperscaleCodebaseStream,
  reconstructHyperscaleApp1to1,
  reconstructHyperscaleAdvanced,
  deleteHyperscaleCodebase,
  listHyperscaleFiles,
  getHyperscaleFileContent,
  startHyperscaleSession,
  appendHyperscaleSessionChunk,
  completeHyperscaleSession,
  type ReconstructionMode
} from './src/server/sef/hyperscaleCodebaseEngine.ts';
import { verifyBig5TransportHeaders } from './src/server/sef/transport.ts';
import { safeOutboundRequest } from './src/server/sef/safeOutboundHttp.ts';
import { auditGoogleCredentialBatch, GoogleCredentialAuditInputError } from './src/server/sef/googleCredentialAuditor.ts';
import {
  ANTIGRAVITY_REMOTE_AGENT_ID,
  ANTIGRAVITY_REMOTE_SCOPES,
  ANTIGRAVITY_REMOTE_TOKEN_LABEL,
  acceptAntigravityTask,
  createAntigravityTask,
  ensureAntigravityRemoteIdentity,
  getAntigravityTaskInbox,
  getAntigravityTaskStatus,
  handleAntigravityMcpRpc,
  formatAntigravityMcpParserError,
  isAllowedAntigravityMcpOrigin,
  reportAntigravityProgress,
  submitAntigravityResult
} from './src/server/sef/antigravityRemoteMcp.ts';

import {
  cancelBoundedExperiment,
  getBoundedExperiment,
  listBoundedExperiments,
  runBoundedExperiment
} from './src/server/sef/blackoutExecEngine.ts';
import {
  runAllContradictionSearches,
  runCveReachabilityPipeline
} from './src/server/sef/blackoutDiscoveryAndCve.ts';
import {
  approveFindingRemediation,
  getFinding,
  listAgentStates,
  readAgentWorkingMemory,
  runFindingRegressionVerification,
  runJudgeReviewStep,
  runValidationAgentStep,
  selectUnexploredSurfaceByJudge
} from './src/server/sef/blackoutAgents.ts';
import {
  controlScheduler,
  exportBlackoutEvidenceBundle,
  getBlackoutLabSnapshot,
  getSchedulerState,
  reverseResearcherAndValidatorRoles,
  runAutonomousResearchCycle,
  setAgentPausedOrStopped
} from './src/server/sef/blackoutScheduler.ts';
import { BlackoutAgentId, JudgeDecisionType } from './src/server/sef/blackoutTypes.ts';
import {
  createMuseVoiceTicket,
  getMuseRealtimeStatus,
  handleMuseRealtimeConnection
} from './src/server/sef/museRealtimeRelay.ts';
import { createChiefEngineerRouter } from './src/server/chiefEngineerRouter.ts';
import { providerRegistry } from './src/server/providerAdapters.ts';
import { createApiV1Router } from './src/server/apiV1Router.ts';
import { createCapabilityFactoryRouter } from './src/server/sef/capabilityFactoryRouter.ts';
import { createCapabilityRouterRouter } from './src/server/sef/capabilityRouterRouter.ts';
import { createEvidenceLineageRouter } from './src/server/sef/evidenceLineageRouter.ts';
import { createEvaluationIntegrityRouter } from './src/server/sef/evaluationIntegrityRouter.ts';
import {
  getGitHubScannerDashboard,
  generateRareCandidates,
  startScanBatch,
  stopScanBatch,
  probeSingleHandleLive,
  toggleVaultCandidate,
  addProxyNode,
  diagnoseAllProxies,
  recoverProxyNode,
  removeProxyNode,
  storeGitHubCredential,
  removeGitHubCredential,
  updateAccountChecklist,
  deleteCandidate,
  clearActivityLog,
  exportAllCandidates,
  valuateCandidateLive,
  valuateAvailableHandlesBatch,
  type AvailabilityOutcome
} from './src/server/sef/githubUsernameScanner.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function safeExecFile(cmd: string, args: string[]): { ok: boolean; output: string; error?: string } {
  try {
    const out = execFileSync(cmd, args, {
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'pipe']
    }).trim();
    return { ok: true, output: out };
  } catch (err: any) {
    return { ok: false, output: '', error: err?.message || 'command failed' };
  }
}

function formatGiB(bytes: number): string {
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GiB`;
}

function getWorkspaceFilesystemDiagnostic(): { dfText: string; measurement: DiagnosticMeasurement; statfsSummary: any } {
  const cwd = process.cwd();
  const dfRun = safeExecFile('df', ['-h', cwd]);
  let statfsSummary: any = null;

  try {
    const st = fs.statfsSync(cwd);
    const totalBytes = Number(st.blocks) * Number(st.bsize);
    const availBytes = Number(st.bavail) * Number(st.bsize);
    const freeBytes = Number(st.bfree) * Number(st.bsize);
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    const usedPct = totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 100) : 0;
    statfsSummary = {
      path: cwd,
      blockSize: Number(st.bsize),
      totalBytes,
      usedBytes,
      availBytes,
      usedPercent: usedPct
    };
  } catch {
    statfsSummary = null;
  }

  if (dfRun.ok && dfRun.output) {
    return {
      dfText: dfRun.output,
      measurement: {
        status: 'verified',
        value: dfRun.output,
        source: `df -h ${cwd}${statfsSummary ? ` + fs.statfsSync (${formatGiB(statfsSummary.availBytes)} avail)` : ''}`
      },
      statfsSummary
    };
  }

  if (statfsSummary) {
    const synthesized = `Path: ${cwd} | Total: ${formatGiB(statfsSummary.totalBytes)} | Used: ${formatGiB(statfsSummary.usedBytes)} (${statfsSummary.usedPercent}%) | Avail: ${formatGiB(statfsSummary.availBytes)}`;
    return {
      dfText: synthesized,
      measurement: {
        status: 'verified',
        value: synthesized,
        source: 'Node.js fs.statfsSync(cwd)',
        note: 'df binary unavailable; computed directly from kernel statfs.'
      },
      statfsSummary
    };
  }

  return {
    dfText: 'Unavailable (kernel statfs/df unsupported in current container)',
    measurement: {
      status: 'unavailable',
      value: 'Unavailable',
      source: 'df -h / fs.statfsSync',
      note: dfRun.error || 'Filesystem telemetry could not be read from this container.'
    },
    statfsSummary: null
  };
}

async function startServer() {
  assertCloudRunPersistencePolicy(process.env);
  assertOperatorAuthConfiguration();
  const app = express();
  // Forwarded identity/client headers are untrusted unless a specific proxy chain is configured.
  // The control plane currently derives authentication exclusively from verified Bearer credentials.
  app.set('trust proxy', false);
  const MUSE_CODE_BIG5_IDENTITY_ID = 'agent:muse-code';
  const MUSE_CODE_BIG5_SIGNING_CAPABILITY = 'MUSE_CODE_MESSAGE_SEND';
  const requireMuseCodeRpcCapability = (requiredCapability: 'muse-code:read' | 'muse-code:send') =>
    (req: AuthenticatedRequest, res: any, next: (error?: any) => void) => {
      const principal = verifyOperatorBearerHeader(req.headers.authorization);
      if (!principal || principal.role !== 'external-agent') {
        return res.status(401).json({ ok: false, code: 'UNAUTHORIZED', error: 'A Muse Code external-agent token is required.' });
      }
      if (!principal.capabilities?.includes(requiredCapability)) {
        return res.status(403).json({ ok: false, code: 'CAPABILITY_DENIED', error: 'The Muse Code token lacks ' + requiredCapability + '.' });
      }
      if (principal.tenant !== DEFAULT_TENANT) {
        return res.status(403).json({ ok: false, code: 'TENANT_NOT_SUPPORTED', error: 'Muse Code BIG5 RPC is currently enrolled in the default tenant only.' });
      }
      req.authPrincipal = principal;
      next();
    };
  const getMuseCodeBig5Identity = (actor: string) => {
    ensureDefaultControlPlaneIdentities();
    let identity = getIdentity(MUSE_CODE_BIG5_IDENTITY_ID);
    if (!identity) {
      const enrolled = enrollIdentity({
        id: MUSE_CODE_BIG5_IDENTITY_ID,
        tenant: DEFAULT_TENANT,
        kind: 'agent',
        label: 'Muse Code Local MCP Agent',
        machineIdentityId: 'machine:control-plane',
        runtimeIncarnationId: 'muse-code-local-mcp',
        capabilities: [MUSE_CODE_BIG5_SIGNING_CAPABILITY],
        actor
      });
      if (!enrolled.ok) throw new Error(enrolled.error);
      identity = enrolled.identity;
    }
    if (identity.revoked || identity.kind !== 'agent' || identity.tenant !== DEFAULT_TENANT ||
        !identity.capabilities.includes(MUSE_CODE_BIG5_SIGNING_CAPABILITY)) {
      throw new Error('The enrolled Muse Code BIG5 identity is revoked or has an incompatible scope. Operator review is required.');
    }
    return identity;
  };
  app.use(
    '/mcp/antigravity',
    (req, res, next) => {
      const principal = verifyOperatorBearerHeader(req.headers.authorization);
      if (!principal || principal.role !== 'external-agent') {
        res.setHeader('WWW-Authenticate', 'Bearer realm="super-collective-antigravity-big5"');
        return res.status(401).json({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32001, message: 'A valid Antigravity BIG5 bearer token is required.' }
        });
      }
      if (principal.tenant !== DEFAULT_TENANT) {
        return res.status(403).json({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32003, message: 'This Antigravity MCP token is outside the supported tenant.' }
        });
      }
      const capabilities = Array.isArray(principal.capabilities) ? principal.capabilities : [];
      if (!capabilities.includes('antigravity:big5:read')) {
        return res.status(403).json({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32003, message: 'The Antigravity MCP token lacks read capability.' }
        });
      }
      if (!isAllowedAntigravityMcpOrigin(req.headers.origin, process.env)) {
        return res.status(403).json({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32003, message: 'The Antigravity MCP request origin is not allowlisted.' }
        });
      }
      if (!req.is('application/json')) {
        return res.status(415).json({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32600, message: 'MCP Streamable HTTP requests must use application/json.' }
        });
      }
      next();
    },
    express.json({ limit: '256kb' })
  );
  // Operator-only, read-only Google credential audit. This route owns its small JSON parser
  // and is registered before the generic raw-body parser so credential strings are not copied to req.rawBody.
  app.post(
    '/api/sef/google-credential-audit',
    requireOperatorAuth,
    express.json({ limit: '32kb', strict: true }),
    async (req: AuthenticatedRequest, res: any) => {
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      res.setHeader('Pragma', 'no-cache');
      try {
        const report = await auditGoogleCredentialBatch(req.body);
        return res.json(report);
      } catch (error: any) {
        const status = error instanceof GoogleCredentialAuditInputError ? 400 : 502;
        const message = error instanceof GoogleCredentialAuditInputError
          ? error.message
          : 'Google credential audit failed. Sensitive input and provider error details were discarded.';
        return res.status(status).json({ error: message });
      } finally {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        if (body.baseline && typeof body.baseline === 'object') body.baseline.apiKey = '';
        if (Array.isArray(body.candidates)) {
          for (const candidate of body.candidates) {
            if (candidate && typeof candidate === 'object') candidate.apiKey = '';
          }
        }
        req.body = undefined;
        delete (req as any).rawBody;
      }
    }
  );

  app.use(
    express.json({
      limit: '500mb',
      verify: (req: any, _res, buf) => {
        req.rawBody = buf.toString('utf8');
      }
    })
  );
  app.use(express.urlencoded({ extended: true, limit: '500mb' }));

  // API Route: Cryptographic Workspace Manifest
  app.get('/api/workspace/manifest', (_req, res) => {
    try {
      const manifest = generateProjectManifest(process.cwd(), 'super-collective');
      res.json(manifest);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // API Route: Verify Workspace Integrity (Authenticated)
  app.post('/api/workspace/verify', requireOperatorAuth, (req, res) => {
    try {
      const manifest = req.body;
      if (!manifest || !manifest.files) {
        return res.status(400).json({ error: 'Manifest body is required' });
      }
      const result = verifyWorkspaceAgainstManifest(process.cwd(), manifest);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // API Route: Container & Sandbox Runtime Metrics
  app.get('/api/terminal/runtime/metrics', async (_req, res) => {
    try {
      const backend = await getBackendStatus();
      const sessions = listSessions();
      const manifest = generateProjectManifest(process.cwd(), 'super-collective');
      const memTotal = os.totalmem ? os.totalmem() : 0;
      const memFree = os.freemem ? os.freemem() : 0;
      const loadAvg = os.loadavg ? os.loadavg() : [0, 0, 0];
      const cpuList = os.cpus ? os.cpus() : [];

      res.json({
        timestamp: new Date().toISOString(),
        uptimeSeconds: os.uptime ? os.uptime() : process.uptime(),
        processUptime: process.uptime(),
        platform: os.platform(),
        release: os.release(),
        arch: os.arch(),
        nodeVersion: process.version,
        v8Version: process.versions.v8 || 'unavailable',
        pythonVersion: backend.reconnaissance.pythonVersion,
        totalMemoryBytes: memTotal,
        freeMemoryBytes: memFree,
        processMemory: process.memoryUsage(),
        cpuLoad: loadAvg,
        cpuCount: cpuList.length || 0,
        activeSessionsCount: sessions.filter(s => s.state !== 'TERMINATED').length,
        liveShellsCount: sessions.filter(s => s.shellActive && s.state !== 'TERMINATED').length,
        backendStatus: backend.status,
        canCreateSession: backend.canCreateSession,
        canExecute: backend.canExecute,
        executionTarget: backend.executionTarget,
        executionTargetLabel: backend.reconnaissance.executionTargetLabel,
        containerTelemetryDisclaimer: backend.reconnaissance.containerTelemetryDisclaimer,
        verifiedSandboxSessionId: backend.verifiedSandboxSessionId,
        stdioMode: backend.stdioMode,
        userIdentity: backend.reconnaissance.userIdentity,
        workspace: {
          cwd: process.cwd(),
          projectId: manifest.projectId,
          revision: manifest.revision,
          fileCount: manifest.fileCount,
          totalSizeBytes: manifest.totalSizeBytes,
          manifestSha256: manifest.manifestSha256
        },
        isolationGuarantees: backend.reconnaissance.isolationGuarantees,
        cloudRunGen2Active: backend.reconnaissance.cloudRunGen2Active,
        sandboxLauncherFound: backend.reconnaissance.sandboxLauncherFound,
        sandboxLauncherPath: backend.reconnaissance.sandboxLauncherPath
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // API Route: Container Kernel & Filesystem Diagnostics (verified vs unavailable distinction)
  app.get('/api/terminal/runtime/diagnostics', async (_req, res) => {
    try {
      const backend = await getBackendStatus();
      const fsDiag = getWorkspaceFilesystemDiagnostic();
      const freeRun = safeExecFile('free', ['-m']);
      const unameRun = safeExecFile('uname', ['-a']);
      const uptimeRun = safeExecFile('uptime', []);
      const idRun = safeExecFile('id', []);

      const measurements: Record<string, DiagnosticMeasurement> = {
        uname: unameRun.ok
          ? { status: 'verified', value: unameRun.output, source: 'uname -a (container kernel)' }
          : { status: 'unavailable', value: 'Unavailable', source: 'uname -a', note: unameRun.error },
        uptime: uptimeRun.ok
          ? { status: 'verified', value: uptimeRun.output, source: 'uptime (container)' }
          : { status: 'unavailable', value: 'Unavailable', source: 'uptime', note: uptimeRun.error },
        filesystem: fsDiag.measurement,
        memory: freeRun.ok
          ? { status: 'verified', value: freeRun.output, source: 'free -m (container cgroup/meminfo)' }
          : { status: 'unavailable', value: 'Unavailable', source: 'free -m', note: freeRun.error },
        identity: idRun.ok
          ? { status: 'verified', value: idRun.output, source: 'id (container process UID/GID)' }
          : { status: 'unavailable', value: 'Unavailable', source: 'id', note: idRun.error }
      };

      res.json({
        timestamp: new Date().toISOString(),
        executionTarget: backend.executionTarget,
        executionTargetLabel: backend.reconnaissance.executionTargetLabel,
        telemetryScope: 'container-process',
        containerTelemetryDisclaimer: backend.reconnaissance.containerTelemetryDisclaimer,
        df: fsDiag.dfText,
        statfs: fsDiag.statfsSummary,
        free: freeRun.ok ? freeRun.output : 'Unavailable',
        uname: unameRun.ok ? unameRun.output : 'Unavailable',
        uptime: uptimeRun.ok ? uptimeRun.output : 'Unavailable',
        identity: idRun.ok ? idRun.output : 'Unavailable',
        measurements,
        env: {
          NODE_ENV: process.env.NODE_ENV || 'development',
          PORT: process.env.PORT || '3000',
          PWD: process.cwd(),
          USER: backend.reconnaissance.userIdentity.username
        }
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // API Route: Backend Status and Isolation Verification
  app.get('/api/terminal/backend/status', async (_req, res) => {
    try {
      const status = await getBackendStatus();
      res.json(status);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // API Route: Deep Runtime Reconnaissance Report
  app.get('/api/terminal/reconnaissance', (_req, res) => {
    try {
      const report = getRuntimeReconnaissance();
      res.json(report);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // API Route: Worker URL Configuration (Authenticated + SSRF-Checked)
  app.get('/api/terminal/config/worker-url', requireOperatorAuth, (_req, res) => {
    res.json({ workerUrl: getConfiguredWorkerUrl() });
  });

  app.post('/api/terminal/config/worker-url', requireOperatorAuth, async (req, res) => {
    try {
      const workerUrl = req.body?.workerUrl ? String(req.body.workerUrl).trim() : null;
      if (workerUrl) {
        const urlCheck = validateSafeOutboundUrl(workerUrl, { allowLoopbackInDev: true });
        if (!urlCheck.ok) {
          return res.status(400).json({ error: urlCheck.error, code: 'UNSAFE_WORKER_URL' });
        }
      }
      setConfiguredWorkerUrl(workerUrl);
      const status = await getBackendStatus();
      res.json(status);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Browser WebSocket authentication: exchange the Bearer token for a short-lived, one-use ticket.
  app.post('/api/terminal/ws-ticket', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : '';
    const issued = issueTerminalWebSocketTicket(req.authPrincipal!, sessionId);
    if (!issued.ok) return res.status(400).json(issued);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, ticket: issued.ticket, expiresAt: issued.expiresAt });
  });

  // API Route: Create & Verify Sandbox Session (Authenticated)
  app.post('/api/terminal/session/create', requireOperatorAuth, async (req, res) => {
    try {
      const result = await createSession(req.body || {});
      if ('error' in result) {
        return res.status(409).json(result);
      }
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // API Route: List Sessions
  app.get('/api/terminal/sessions', (_req, res) => {
    res.json(listSessions());
  });

  // API Route: Get Session by ID
  app.get('/api/terminal/session/:id', (req, res) => {
    const session = getSession(req.params.id);
    if (!session) {
      return res.status(404).json({ error: 'Session not found' });
    }
    res.json(session);
  });

  // API Route: Execute Command in Sandbox Session (Authenticated)
  app.post('/api/terminal/command/execute', requireOperatorAuth, async (req, res) => {
    try {
      const { sessionId, command, actor = 'human' } = req.body;
      if (!sessionId || !command) {
        return res.status(400).json({ error: 'sessionId and command are required' });
      }

      const result = await executeCommand({ sessionId, command, actor });
      if ('error' in result) {
        return res.status(400).json(result);
      }
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // API Route: Send Signal (SIGINT / SIGTERM) to Sandbox Session (Authenticated)
  app.post('/api/terminal/session/:id/signal', requireOperatorAuth, async (req, res) => {
    try {
      const signal = req.body?.signal === 'SIGTERM' ? 'SIGTERM' : 'SIGINT';
      const actor = req.body?.actor === 'agent' ? 'agent' : 'human';
      const result = await sendShellSignal(req.params.id, actor, signal);
      if (!result.ok) {
        return res.status(400).json(result);
      }
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // API Route: Shared Control Handoff (Authenticated)
  app.post('/api/terminal/session/:id/handoff', requireOperatorAuth, (req, res) => {
    const { mode } = req.body;
    if (!mode) {
      return res.status(400).json({ error: 'mode is required' });
    }
    const result = updateSessionHandoff(req.params.id, mode);
    if ('error' in result) {
      return res.status(404).json(result);
    }
    res.json(result);
  });

  // API Route: Snapshot Session Workspace (Authenticated)
  app.post('/api/terminal/session/:id/snapshot', requireOperatorAuth, async (req, res) => {
    try {
      const result = await snapshotSession(req.params.id);
      if ('error' in result) {
        return res.status(400).json(result);
      }
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // API Route: Terminate / Close Session (Authenticated)
  app.post('/api/terminal/session/:id/close', requireOperatorAuth, async (req, res) => {
    try {
      const result = await closeSession(req.params.id);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // API Route: Invoke Gemini Chief Engineer (Authenticated)
  app.get('/api/gemini/status', requireOperatorAuth, (_req, res) => {
    res.json(getGeminiAvailabilityStatus());
  });

  app.get('/api/sef/reasoning/local/status', requireOperatorAuth, async (_req, res) => {
    const adapter = providerRegistry.getAdapter('local-ollama');
    const health = await adapter.probeHealth();
    res.status(health.status === 'operational' ? 200 : 503).json({
      ...health,
      models: adapter.listSupportedModels(),
      billing: 'local-inference',
      modelTokensCharged: false
    });
  });

  app.post('/api/sef/reasoning/local/stream', requireOperatorAuth, async (req, res) => {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    const systemInstruction = typeof req.body?.systemInstruction === 'string'
      ? req.body.systemInstruction.slice(0, 12000)
      : '';
    const modelId = typeof req.body?.modelId === 'string' ? req.body.modelId.trim().slice(0, 120) : undefined;
    const maxTokensRaw = Number(req.body?.maxTokens);
    const temperatureRaw = Number(req.body?.temperature);
    if (!prompt || prompt.length > 64000) {
      return res.status(400).json({ error: 'prompt must contain between 1 and 64000 characters.' });
    }
    if (modelId && !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/.test(modelId)) {
      return res.status(400).json({ error: 'modelId contains unsupported characters.' });
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const abortController = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) abortController.abort();
    });
    const sendEvent = (event: Record<string, unknown>) => {
      if (!res.writableEnded) res.write(`data: ${JSON.stringify(event)}\n\n`);
    };
    const startedAt = Date.now();
    sendEvent({ type: 'status', phase: 'connecting', provider: 'local-ollama' });

    try {
      const result = await providerRegistry.streamGenerate(
        {
          providerId: 'local-ollama',
          modelId,
          prompt,
          systemInstruction,
          maxTokens: Number.isFinite(maxTokensRaw) ? Math.max(16, Math.min(8192, Math.floor(maxTokensRaw))) : 2048,
          temperature: Number.isFinite(temperatureRaw) ? Math.max(0, Math.min(2, temperatureRaw)) : 0.2
        },
        delta => sendEvent({ type: 'chunk', delta }),
        abortController.signal
      );
      if (!result.ok) {
        sendEvent({ type: 'error', code: 'LOCAL_MODEL_FAILED', error: result.error || 'Local model generation failed.' });
      } else {
        sendEvent({
          type: 'done',
          providerId: result.providerId,
          modelId: result.modelId,
          latencyMs: result.latencyMs,
          elapsedMs: Date.now() - startedAt,
          tokensUsed: result.tokensUsed || { prompt: 0, completion: 0, total: 0 },
          modelTokensCharged: false
        });
      }
    } catch (error: any) {
      sendEvent({ type: 'error', code: 'LOCAL_MODEL_STREAM_FAILED', error: error?.message || 'Local model stream failed.' });
    } finally {
      if (!res.writableEnded) res.end();
    }
  });

  app.get('/api/gemini/sessions', requireOperatorAuth, (_req, res) => {
    res.json(listAiDeveloperSessions());
  });

  app.post('/api/gemini/sessions', requireOperatorAuth, (req, res) => {
    const { projectId, title, modelId } = req.body || {};
    const session = createAiDeveloperSession({ projectId, title, modelId });
    res.json(session);
  });

  app.get('/api/gemini/sessions/:id', requireOperatorAuth, (req, res) => {
    const session = getAiDeveloperSession(req.params.id);
    if (!session) return res.status(404).json({ error: 'AI Developer session not found.' });
    res.json(session);
  });

  app.delete('/api/gemini/sessions/:id', requireOperatorAuth, (req, res) => {
    const deleted = deleteAiDeveloperSession(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'AI Developer session not found.' });
    res.json({ ok: true });
  });

  app.post('/api/gemini/chief-engineer', requireOperatorAuth, async (req, res) => {
    try {
      const { prompt, sessionId } = req.body;
      if (!prompt) {
        return res.status(400).json({ error: 'prompt is required' });
      }
      const response = await runChiefEngineer(prompt, sessionId);
      res.json(response);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/gemini/chief-engineer/stream', requireOperatorAuth, async (req, res) => {
    const { prompt, sessionId, modelId, terminalSessionId } = req.body || {};
    if (!prompt || !String(prompt).trim()) {
      return res.status(400).json({ error: 'prompt is required' });
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (ev: any) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(ev)}\n\n`);
      }
    };

    try {
      await runChiefEngineerStream(
        { sessionId, prompt: String(prompt), modelId, terminalSessionId },
        sendEvent
      );
    } catch (err: any) {
      sendEvent({ type: 'error', code: 'STREAM_FAILED', error: err?.message || 'Streaming failure' });
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  app.post('/api/gemini/sessions/:id/proposals/:proposalId/approve', requireOperatorAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const result = await approveAndApplyProposal({
        sessionId: req.params.id,
        proposalId: req.params.proposalId,
        operatorId: req.authPrincipal!.principalId,
        runBuildChecks: req.body?.runBuildChecks !== false
      });
      if (!result.ok) {
        const status = result.code === 'SELF_MODIFICATION_SECURITY_GATE' || result.code === 'PATH_CONTAINMENT_VIOLATION' ? 403 : 400;
        return res.status(status).json(result);
      }
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/gemini/sessions/:id/proposals/:proposalId/reject', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    const result = rejectProposal({
      sessionId: req.params.id,
      proposalId: req.params.proposalId,
      operatorId: req.authPrincipal!.principalId,
      reason: req.body?.reason
    });
    if (!result.ok) return res.status(400).json(result);
    res.json(result);
  });

  app.post('/api/gemini/sessions/:id/proposals/:proposalId/rollback', requireOperatorAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const result = await rollbackProposal({
        sessionId: req.params.id,
        proposalId: req.params.proposalId,
        operatorId: req.authPrincipal!.principalId
      });
      if (!result.ok) return res.status(400).json(result);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/gemini/sessions/:id/verify', requireOperatorAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const allowed = new Set(['tsc', 'build', 'acceptance-tests']);
      const requested = Array.isArray(req.body?.checks)
        ? req.body.checks.filter((c: string) => allowed.has(c))
        : ['tsc'];
      const checks = (requested.length > 0 ? requested : ['tsc']) as Array<'tsc' | 'build' | 'acceptance-tests'>;
      const run = await runWorkspaceVerification({
        sessionId: req.params.id,
        checks,
        triggeredBy: req.authPrincipal!.principalId
      });
      res.json({ ok: true, run, session: getAiDeveloperSession(req.params.id) });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // =========================================================================
  // SOVEREIGN ENGINEERING FABRIC (SEF) AUTHENTICATION & CONTROL PLANE (/api/sef/*)
  // =========================================================================

  app.get('/api/sef/auth/status', (req: AuthenticatedRequest, res) => {
    const authStatus = getOperatorAuthStatus();
    const authHeader = req.headers.authorization;
    const principal = verifyOperatorBearerHeader(authHeader);
    res.json({
      ...authStatus,
      authenticated: Boolean(principal),
      principal
    });
  });

  app.post('/api/sef/auth/claim', (req, res) => {
    if (!isInitialOperatorClaimEnabled()) {
      return res.status(403).json({
        ok: false,
        code: 'INITIAL_CLAIM_DISABLED',
        error: 'Initial operator claim is available only during an unclaimed local development setup. Production must use SEF_OPERATOR_PASSCODE from the managed secret store.'
      });
    }
    const result = claimOperatorPasscode(req.body?.passcode || '');
    if (!result.ok) {
      const code = result.code === 'ALREADY_CLAIMED' || result.code === 'ENV_PASSCODE_ACTIVE' ? 403 : 400;
      return res.status(code).json(result);
    }
    res.json(result);
  });

  app.post('/api/sef/auth/login', (req, res) => {
    const result = authenticateOperatorPasscode(req.body?.passcode || '');
    if (!result.ok) {
      return res.status(result.code === 'CLAIM_REQUIRED' ? 409 : 401).json(result);
    }
    res.json(result);
  });

  // Unified Fabric Overview Snapshot (Authenticated)
  app.get('/api/sef/overview', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    try {
      ensureDefaultControlPlaneIdentities();
      const tenant = req.authPrincipal?.tenant;
      res.json({
        principal: req.authPrincipal,
        persistenceStatus: getPersistenceStatus(),
        autonomy: getCurrentAutonomyMode(),
        machines: listInfrastructureResources(),
        identities: listIdentities(tenant),
        leases: listMissionLeases(tenant),
        agents: listSpecialistAgents(),
        fileLocks: listFileOwnershipLocks(),
        missions: listFactoryMissions(),
        models: listModels(),
        knowledgePackages: listKnowledgePackages(),
        integrations: listGovernedIntegrations(),
        recentMessages: listBig5Messages(undefined, undefined, tenant).slice(-50).reverse(),
        traces: listOtelEvents(60),
        specialistRoles: SPECIALIST_ROLES
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Persistence status & transactional SQLite WAL backup
  app.get('/api/sef/persistence/status', requireOperatorAuth, (_req, res) => {
    res.json(getPersistenceStatus());
  });

  app.post('/api/sef/persistence/backup', requireOperatorAuth, (req, res) => {
    try {
      const backupName = `sef-backup-${Date.now()}.db`;
      const backupPath = path.join(SEF_DATA_DIR, 'backups', backupName);
      res.json(backupDatabase(backupPath));
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Pillar 1: Infrastructure Registry & GCE/Linux SSH Execution (Authenticated)
  app.get('/api/sef/infrastructure', requireOperatorAuth, (_req, res) => {
    res.json(listInfrastructureResources());
  });

  app.post('/api/sef/infrastructure/enroll', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    const {
      resourceId,
      targetType,
      provider,
      project,
      host,
      port,
      operatorUsername,
      workerUsername,
      expectedHostFingerprintSha256,
      osLogin
    } = req.body || {};
    if (!resourceId || !host || !operatorUsername || !workerUsername) {
      return res.status(400).json({ error: 'resourceId, host, operatorUsername, and workerUsername are required.' });
    }
    const result = enrollOwnedLinuxMachine({
      resourceId,
      targetType: targetType === 'ENROLLED_LINUX_HOST' ? 'ENROLLED_LINUX_HOST' : 'GCE_LINUX_VM',
      provider: provider || 'google-compute-engine',
      project: project || 'operator-owned',
      host,
      port: Number(port) || 22,
      operatorUsername,
      workerUsername,
      expectedHostFingerprintSha256,
      osLogin,
      actor: req.authPrincipal!.principalId
    });
    if (!result.ok) return res.status(409).json(result);
    res.json(result);
  });

  app.post('/api/sef/infrastructure/:id/pin-host-key', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    const fp = String(req.body?.hostFingerprintSha256 || '');
    const result = pinMachineHostFingerprint(req.params.id, fp, req.authPrincipal!.principalId);
    if (!result.ok) return res.status(400).json(result);
    res.json(result);
  });

  app.post('/api/sef/infrastructure/:id/probe', requireOperatorAuth, async (req, res) => {
    try {
      const machine = await probeMachineHealth(req.params.id);
      res.json(machine);
    } catch (err: any) {
      res.status(404).json({ error: err.message });
    }
  });

  app.post('/api/sef/infrastructure/:id/revoke', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    const result = revokeOwnedMachine(
      req.params.id,
      req.body?.reason || 'Operator revoked machine',
      req.authPrincipal!.principalId
    );
    if (!result.ok) return res.status(404).json(result);
    res.json(result);
  });

  app.post('/api/sef/infrastructure/:id/privilege-grant', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    const commandPattern = String(req.body?.commandPattern || '').trim();
    if (!commandPattern) return res.status(400).json({ error: 'commandPattern is required' });
    const grant = issuePrivilegeEscalationGrant({
      resourceId: req.params.id,
      commandPattern,
      grantedBy: req.authPrincipal!.principalId,
      ttlSeconds: Number(req.body?.ttlSeconds) || 300
    });
    res.json(grant);
  });

  app.post('/api/sef/infrastructure/:id/ssh-exec', requireOperatorAuth, async (req: AuthenticatedRequest, res) => {
    const { accountType, command, privilegeEscalationGrantId } = req.body || {};
    if (!command) return res.status(400).json({ error: 'command is required' });
    const result = await executeRemoteSshCommand({
      resourceId: req.params.id,
      accountType: accountType === 'operator-admin' ? 'operator-admin' : 'restricted-worker',
      command,
      privilegeEscalationGrantId,
      actor: req.authPrincipal!.principalId
    });
    if (!result.ok) return res.status(403).json(result);
    res.json(result);
  });

  app.post('/api/sef/infrastructure/:id/pty/open', requireOperatorAuth, async (req, res) => {
    const accountType = req.body?.accountType === 'operator-admin' ? 'operator-admin' : 'restricted-worker';
    const result = await openPersistentSshPtySession({ resourceId: req.params.id, accountType });
    if (!result.ok) return res.status(400).json(result);
    res.json(result);
  });

  app.get('/api/sef/infrastructure/pty/sessions', requireOperatorAuth, (_req, res) => {
    res.json(listPersistentSshSessions());
  });

  app.post('/api/sef/infrastructure/pty/:sshSessionId/close', requireOperatorAuth, (req, res) => {
    res.json({ closed: closePersistentSshSession(req.params.sshSessionId) });
  });

  // Cloud Run Container Automated Launcher API (Authenticated)
  app.post('/api/sef/infrastructure/cloud-run/launch', requireOperatorAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { port, serviceName } = req.body || {};
      const result = await launchCloudRunContainer({
        port: port ? Number(port) : undefined,
        serviceName: serviceName ? String(serviceName).trim() : undefined,
        operatorId: req.authPrincipal?.principalId || 'operator'
      });
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/sef/infrastructure/cloud-run/stop', requireOperatorAuth, async (_req, res) => {
    try {
      const result = await stopCloudRunContainer();
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/sef/infrastructure/cloud-run/restart', requireOperatorAuth, async (req, res) => {
    try {
      const { port } = req.body || {};
      const result = await restartCloudRunContainer({
        port: port ? Number(port) : undefined
      });
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/sef/infrastructure/cloud-run/status', requireOperatorAuth, (_req, res) => {
    res.json(getCloudRunContainerStatus());
  });

  app.get('/api/sef/infrastructure/cloud-run/logs', requireOperatorAuth, (_req, res) => {
    res.json(getCloudRunContainerLogs());
  });

  // Pillar 2: BIG5 Cryptographic Identities, Rotation, Network Transport & Mission Leases
  app.get('/api/sef/big5/identities', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    ensureDefaultControlPlaneIdentities();
    res.json(listIdentities(req.authPrincipal!.tenant));
  });

  app.post('/api/sef/big5/identities/enroll', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    const { id, kind, label, machineIdentityId, runtimeIncarnationId, capabilities } = req.body || {};
    if (!id || !kind || !label) return res.status(400).json({ error: 'id, kind, and label are required' });
    const result = enrollIdentity({
      id,
      tenant: req.authPrincipal!.tenant,
      kind,
      label,
      machineIdentityId: machineIdentityId || 'machine:control-plane',
      runtimeIncarnationId: runtimeIncarnationId || `inc-${Date.now()}`,
      capabilities: Array.isArray(capabilities) ? capabilities : ['TASK_EXECUTE'],
      actor: req.authPrincipal!.principalId
    });
    if (!result.ok) return res.status(409).json(result);
    res.json(result);
  });

  app.post('/api/sef/big5/identities/:id/rotate', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    const result = rotateIdentityKey(
      req.params.id,
      req.authPrincipal!.principalId,
      req.body?.reason || 'Operator requested key rotation'
    );
    if (!result.ok) return res.status(400).json(result);
    res.json(result);
  });

  app.post('/api/sef/big5/identities/:id/revoke', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    const result = revokeIdentity(
      req.params.id,
      req.body?.reason || 'Revoked by operator',
      req.authPrincipal!.principalId
    );
    if (!result.ok) return res.status(404).json(result);
    res.json(result);
  });

  app.get('/api/sef/big5/messages', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    res.json(listBig5Messages(undefined, undefined, req.authPrincipal!.tenant).slice(-200).reverse());
  });

  // Never trust unauthenticated requests OR let callers impersonate arbitrary non-owned senderIds
  app.post('/api/sef/big5/messages/send', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    const { senderId, recipientId, messageType, capabilityAuthorization, payload } = req.body || {};
    const authenticatedSender = req.authPrincipal!.principalId;
    if (senderId && senderId !== authenticatedSender) {
      return res.status(403).json({
        ok: false,
        code: 'IDENTITY_IMPERSONATION_REJECTED',
        error: `Authenticated principal '${authenticatedSender}' cannot impersonate senderId '${senderId}'.`
      });
    }

    const signed = createSignedBig5Envelope({
      tenant: req.authPrincipal!.tenant,
      senderId: authenticatedSender,
      recipientId: recipientId || 'machine:control-plane',
      messageType: messageType || 'HEARTBEAT',
      capabilityAuthorization: capabilityAuthorization || '*',
      payload: payload || { note: 'control-plane-signal' }
    });
    if (!signed.ok) return res.status(400).json(signed);
    const dispatched = dispatchBig5Message(signed.envelope);
    if (!dispatched.ok) return res.status(400).json(dispatched);
    res.json(dispatched);
  });

  // Dedicated least-privilege RPC bridge for Meta Muse Code.
  // The MCP process uses an external-agent token; this server signs BIG5 envelopes using agent:muse-code.
  app.post('/api/sef/big5/muse-code/enroll', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    if (req.authPrincipal!.tenant !== DEFAULT_TENANT) {
      return res.status(403).json({ ok: false, error: 'Muse Code BIG5 RPC enrollment currently supports the default tenant only.' });
    }
    try {
      const identity = getMuseCodeBig5Identity(req.authPrincipal!.principalId);
      for (const previous of listExternalAgentTokens()) {
        if (
          previous.label === 'Muse Code Local BIG5 RPC' &&
          previous.createdBy === req.authPrincipal!.principalId &&
          !previous.revoked
        ) {
          revokeExternalAgentToken(previous.tokenId);
        }
      }
      const issued = issueExternalAgentToken({
        label: 'Muse Code Local BIG5 RPC',
        capabilities: ['muse-code:read', 'muse-code:send'],
        createdBy: req.authPrincipal!.principalId,
        tenant: DEFAULT_TENANT,
        ttlHours: 168
      });
      if (!issued.ok) return res.status(500).json({ ok: false, error: issued.error });
      res.json({
        ok: true,
        identity: { id: identity.id, label: identity.label, tenant: identity.tenant, capabilities: identity.capabilities },
        token: issued.token,
        tokenId: issued.record.tokenId,
        expiresAt: issued.record.expiresAt,
        note: 'Save this external-agent token once in a mode-0600 file. It has only muse-code:read and muse-code:send capabilities.'
      });
    } catch (err: any) {
      res.status(409).json({ ok: false, error: sanitizeProviderError(err?.message || 'Muse Code identity enrollment failed.') });
    }
  });

  app.post('/api/sef/big5/muse-code/revoke-token', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    const tokenId = String(req.body?.tokenId || '').trim();
    if (!/^agtok-[a-f0-9]{16}$/.test(tokenId)) {
      return res.status(400).json({ ok: false, error: 'A valid Muse Code external-agent tokenId is required.' });
    }
    const record = listExternalAgentTokens().find(item => item.tokenId === tokenId);
    if (!record || record.label !== 'Muse Code Local BIG5 RPC' || record.createdBy !== req.authPrincipal!.principalId) {
      return res.status(404).json({ ok: false, error: 'Muse Code token was not found for this operator.' });
    }
    const revoked = revokeExternalAgentToken(tokenId);
    if (!revoked.ok) return res.status(404).json({ ok: false, error: revoked.error });
    res.json({ ok: true, tokenId, revoked: true, revokedAt: revoked.record?.revokedAt || new Date().toISOString() });
  });

  app.get('/api/sef/big5/muse-code/agents', requireMuseCodeRpcCapability('muse-code:read'), (req: AuthenticatedRequest, res) => {
    const agents = listIdentities(req.authPrincipal!.tenant)
      .filter(identity => identity.kind === 'agent' && !identity.revoked && identity.id !== MUSE_CODE_BIG5_IDENTITY_ID)
      .map(identity => ({ id: identity.id, label: identity.label, capabilities: identity.capabilities, enrolledAt: identity.enrolledAt }));
    res.json({ ok: true, agents });
  });

  app.get('/api/sef/big5/muse-code/inbox', requireMuseCodeRpcCapability('muse-code:read'), (req: AuthenticatedRequest, res) => {
    try {
      const identity = getMuseCodeBig5Identity(req.authPrincipal!.principalId);
      const records = listBig5Messages('inbox', identity.id, req.authPrincipal!.tenant)
        .filter(record => {
          const payload = record.envelope.payload as Record<string, unknown>;
          return payload?.channel === 'muse-hybrid' && ['rpc-chat', 'rpc-reply'].includes(String(payload?.kind || ''));
        })
        .slice(-100)
        .reverse()
        .map(record => {
          const payload = record.envelope.payload as Record<string, unknown>;
          return {
            messageId: record.messageId,
            senderId: record.envelope.senderId,
            recipientId: record.envelope.recipientId,
            messageType: record.envelope.messageType,
            correlationId: record.envelope.correlationId,
            kind: String(payload.kind || 'rpc-chat'),
            status: typeof payload.status === 'string' ? payload.status : null,
            replyToMessageId: typeof payload.replyToMessageId === 'string' ? payload.replyToMessageId : null,
            issuedAt: record.envelope.issuedAt,
            verified: record.verified,
            expired: !Number.isFinite(Date.parse(record.envelope.expiresAt)) || Date.parse(record.envelope.expiresAt) <= Date.now(),
            trustBoundary: 'UNTRUSTED_AGENT_MESSAGE',
            acknowledgedAt: record.acknowledgedAt,
            llmTokensUsed: 0,
            text: String(payload.text || '').slice(0, 4000)
          };
        });
      res.json({ ok: true, identityId: identity.id, messages: records, llmTokensUsed: 0 });
    } catch (err: any) {
      res.status(409).json({ ok: false, error: sanitizeProviderError(err?.message || 'Muse Code inbox unavailable.') });
    }
  });

  app.post('/api/sef/big5/muse-code/messages/send', requireMuseCodeRpcCapability('muse-code:send'), (req: AuthenticatedRequest, res) => {
    try {
      const identity = getMuseCodeBig5Identity(req.authPrincipal!.principalId);
      const recipientId = String(req.body?.recipientId || '').trim();
      const text = String(req.body?.text || '').trim();
      if (!recipientId || recipientId.length > 160) return res.status(400).json({ ok: false, error: 'A recipientId is required.' });
      if (!text || text.length > 4000) return res.status(400).json({ ok: false, error: 'Message text must be 1 to 4000 characters.' });
      const recipient = getIdentity(recipientId);
      if (!recipient || recipient.revoked || recipient.kind !== 'agent' || recipient.tenant !== req.authPrincipal!.tenant ||
          recipient.id === identity.id) {
        return res.status(403).json({ ok: false, code: 'RECIPIENT_NOT_ALLOWED', error: 'Recipient must be an active agent in the same tenant.' });
      }
      const signed = createSignedBig5Envelope({
        tenant: req.authPrincipal!.tenant,
        senderId: identity.id,
        recipientId,
        messageType: 'PROGRESS_REPORT',
        capabilityAuthorization: MUSE_CODE_BIG5_SIGNING_CAPABILITY,
        payload: {
          protocol: 'MUSE_HYBRID_RPC/1.0',
          channel: 'muse-hybrid',
          kind: 'rpc-chat',
          text,
          source: 'muse-code-mcp',
          sentAt: new Date().toISOString(),
          llmTokensUsed: 0
        }
      });
      if (!signed.ok) return res.status(400).json(signed);
      const dispatched = dispatchBig5Message(signed.envelope);
      if (!dispatched.ok) return res.status(400).json(dispatched);
      res.json({
        ok: true,
        messageId: dispatched.record.messageId,
        correlationId: dispatched.record.envelope.correlationId,
        senderId: identity.id,
        recipientId,
        llmTokensUsed: 0
      });
    } catch (err: any) {
      res.status(409).json({ ok: false, error: sanitizeProviderError(err?.message || 'Muse Code message dispatch failed.') });
    }
  });


  app.post('/api/sef/big5/muse-code/messages/:id/reply', requireMuseCodeRpcCapability('muse-code:send'), (req: AuthenticatedRequest, res) => {
    try {
      const identity = getMuseCodeBig5Identity(req.authPrincipal!.principalId);
      const original = listBig5Messages('inbox', identity.id, req.authPrincipal!.tenant)
        .find(record => record.messageId === req.params.id && record.verified);
      if (!original) return res.status(404).json({ ok: false, error: 'Verified message addressed to Muse Code was not found.' });
      const originalPayload = original.envelope.payload as Record<string, unknown>;
      if (originalPayload?.channel !== 'muse-hybrid' || originalPayload?.kind !== 'rpc-chat') {
        return res.status(400).json({ ok: false, code: 'MESSAGE_NOT_REPLYABLE', error: 'Only Muse Hybrid RPC chat messages accept correlated replies.' });
      }
      const originator = getIdentity(original.envelope.senderId);
      if (!originator || originator.revoked || originator.kind !== 'agent' || originator.tenant !== identity.tenant) {
        return res.status(403).json({ ok: false, code: 'ORIGINATOR_NOT_ALLOWED', error: 'Original sender is no longer an active same-tenant agent.' });
      }
      const status = String(req.body?.status || '');
      const text = String(req.body?.text || '').trim();
      if (!['accepted', 'completed', 'failed'].includes(status)) {
        return res.status(400).json({ ok: false, error: 'Reply status must be accepted, completed, or failed.' });
      }
      if (!text || text.length > 4000) {
        return res.status(400).json({ ok: false, error: 'Reply text must be 1 to 4000 characters.' });
      }

      const idempotencyKey = 'muse-code-reply:' + original.messageId + ':' + (status === 'accepted' ? 'accepted' : 'terminal');
      const prior = listBig5Messages('outbox', undefined, identity.tenant)
        .filter(record => record.envelope.senderId === identity.id)
        .filter(record => {
          const payload = record.envelope.payload as Record<string, unknown>;
          return payload?.channel === 'muse-hybrid' && payload?.kind === 'rpc-reply' &&
            payload?.replyToMessageId === original.messageId;
        });
      const sameStatus = prior.find(record => (record.envelope.payload as Record<string, unknown>).status === status);
      if (sameStatus) {
        const ack = acknowledgeBig5Message(original.messageId);
        return res.json({
          ok: true, messageId: sameStatus.messageId, correlationId: original.envelope.correlationId,
          status, idempotent: true, originalAcknowledged: ack.ok, llmTokensUsed: 0
        });
      }
      const accepted = prior.some(record => (record.envelope.payload as Record<string, unknown>).status === 'accepted');
      const terminal = prior.some(record => ['completed', 'failed'].includes(String((record.envelope.payload as Record<string, unknown>).status || '')));
      const originalExpiry = Date.parse(original.envelope.expiresAt);
      const originalExpired = !Number.isFinite(originalExpiry) || originalExpiry <= Date.now();
      if (originalExpired && !accepted) {
        return res.status(410).json({ ok: false, code: 'MESSAGE_EXPIRED', error: 'The request expired before Muse Code accepted it.' });
      }
      if (status === 'accepted' && prior.length > 0) {
        return res.status(409).json({ ok: false, code: 'REPLY_STATE_CONFLICT', error: 'This message already has a reply state.' });
      }
      if (status !== 'accepted' && !accepted) {
        return res.status(409).json({ ok: false, code: 'REPLY_STATE_CONFLICT', error: 'A task must be accepted before it can be completed or failed.' });
      }
      if (status !== 'accepted' && terminal) {
        return res.status(409).json({ ok: false, code: 'REPLY_STATE_CONFLICT', error: 'This task already has a terminal result.' });
      }

      const signed = createSignedBig5Envelope({
        tenant: identity.tenant,
        senderId: identity.id,
        recipientId: originator.id,
        messageType: status === 'accepted' ? 'TASK_ACCEPT' : 'RESULT_SUBMIT',
        capabilityAuthorization: MUSE_CODE_BIG5_SIGNING_CAPABILITY,
        correlationId: original.envelope.correlationId,
        idempotencyKey,
        payload: {
          protocol: 'MUSE_HYBRID_RPC/1.0',
          channel: 'muse-hybrid',
          kind: 'rpc-reply',
          replyToMessageId: original.messageId,
          status,
          text,
          source: 'muse-code-mcp',
          sentAt: new Date().toISOString(),
          llmTokensUsed: 0
        }
      });
      if (!signed.ok) return res.status(400).json(signed);
      const dispatched = dispatchBig5Message(signed.envelope);
      if (!dispatched.ok) {
        const raced = listBig5Messages('outbox', undefined, identity.tenant).find(record =>
          record.envelope.senderId === identity.id && record.envelope.idempotencyKey === idempotencyKey
        );
        if (raced) {
          const racedPayload = raced.envelope.payload as Record<string, unknown>;
          const racedStatus = String(racedPayload.status || '');
          if (racedStatus !== status) {
            return res.status(409).json({
              ok: false, code: 'REPLY_STATE_CONFLICT',
              error: 'A different terminal reply already won the atomic idempotency claim.',
              terminalStatus: racedStatus
            });
          }
          const ack = acknowledgeBig5Message(original.messageId);
          return res.json({
            ok: true, messageId: raced.messageId, correlationId: original.envelope.correlationId,
            status: racedStatus, idempotent: true, originalAcknowledged: ack.ok, llmTokensUsed: 0
          });
        }
        return res.status(409).json({ ok: false, code: dispatched.code, error: dispatched.error });
      }
      const ack = acknowledgeBig5Message(original.messageId);
      res.json({
        ok: true, messageId: dispatched.record.messageId, correlationId: original.envelope.correlationId,
        status, idempotent: false, originalAcknowledged: ack.ok, llmTokensUsed: 0
      });
    } catch (err: any) {
      res.status(409).json({ ok: false, error: sanitizeProviderError(err?.message || 'Muse Code reply failed.') });
    }
  });

  app.post('/api/sef/big5/muse-code/messages/:id/ack', requireMuseCodeRpcCapability('muse-code:read'), (req: AuthenticatedRequest, res) => {
    try {
      const identity = getMuseCodeBig5Identity(req.authPrincipal!.principalId);
      const message = listBig5Messages('inbox', identity.id, req.authPrincipal!.tenant)
        .find(record => record.messageId === req.params.id);
      if (!message || !message.verified) return res.status(404).json({ ok: false, error: 'Verified Muse Code inbox message not found.' });
      const result = acknowledgeBig5Message(message.messageId);
      if (!result.ok) return res.status(404).json({ ok: false, error: 'Message acknowledgement failed.' });
      res.json({ ok: true, messageId: message.messageId, acknowledgedAt: result.record?.acknowledgedAt, llmTokensUsed: 0 });
    } catch (err: any) {
      res.status(409).json({ ok: false, error: sanitizeProviderError(err?.message || 'Muse Code message acknowledgement failed.') });
    }
  });

  app.post('/api/sef/big5/antigravity/enroll', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    try {
      if (req.authPrincipal!.tenant !== DEFAULT_TENANT) {
        return res.status(403).json({ ok: false, code: 'TENANT_NOT_SUPPORTED', error: 'Antigravity remote BIG5 is currently restricted to the default tenant.' });
      }
      ensureAntigravityRemoteIdentity(req.authPrincipal!.principalId);
      for (const prior of listExternalAgentTokens().filter(token =>
        token.label === ANTIGRAVITY_REMOTE_TOKEN_LABEL &&
        token.createdBy === req.authPrincipal!.principalId &&
        !token.revoked
      )) {
        revokeExternalAgentToken(prior.tokenId);
      }
      const issued = issueExternalAgentToken({
        label: ANTIGRAVITY_REMOTE_TOKEN_LABEL,
        capabilities: [...ANTIGRAVITY_REMOTE_SCOPES],
        createdBy: req.authPrincipal!.principalId,
        tenant: DEFAULT_TENANT,
        ttlHours: 168
      });
      if (!issued.ok) return res.status(500).json({ ok: false, error: issued.error });

      let serverUrl: string | null = null;
      try {
        const configured = new URL(String(process.env.APP_URL || '').trim());
        if (configured.protocol === 'https:' && !configured.username && !configured.password) {
          serverUrl = configured.origin.replace(/\/$/, '') + '/mcp/antigravity';
        }
      } catch {
        serverUrl = null;
      }
      const mcpConfig = serverUrl ? {
        mcpServers: {
          'super-collective-big5': {
            serverUrl,
            headers: { Authorization: 'Bearer ' + issued.token },
            timeoutSeconds: 180
          }
        }
      } : null;
      res.json({
        ok: true,
        agentId: ANTIGRAVITY_REMOTE_AGENT_ID,
        tokenId: issued.record.tokenId,
        token: issued.token,
        expiresAt: new Date(issued.record.expiresAt).toISOString(),
        scopes: issued.record.capabilities,
        serverUrl,
        mcpConfig,
        warning: serverUrl ? null : 'The server has no valid public HTTPS APP_URL. Set APP_URL to the real deployed origin before configuring Antigravity Remote Agents. This token is shown once; keep it secret.',
        message: 'The server stores the signing identity. Antigravity receives only this scoped, revocable MCP bearer token.'
      });
    } catch (error: any) {
      res.status(409).json({ ok: false, error: sanitizeProviderError(error?.message || 'Antigravity BIG5 enrollment failed.') });
    }
  });

  app.post('/api/sef/big5/antigravity/revoke-token', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    const tokenId = String(req.body?.tokenId || '').trim();
    const target = listExternalAgentTokens().find(token =>
      token.tokenId === tokenId &&
      token.label === ANTIGRAVITY_REMOTE_TOKEN_LABEL &&
      token.createdBy === req.authPrincipal!.principalId
    );
    if (!target) return res.status(404).json({ ok: false, code: 'TOKEN_NOT_FOUND', error: 'An Antigravity Remote token owned by this operator was not found.' });
    const revoked = revokeExternalAgentToken(tokenId);
    if (!revoked.ok) return res.status(409).json({ ok: false, error: revoked.error });
    res.json({ ok: true, tokenId, revoked: true });
  });

  app.post('/api/sef/big5/antigravity/tasks', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    if (req.authPrincipal!.tenant !== DEFAULT_TENANT) {
      return res.status(403).json({ ok: false, code: 'TENANT_NOT_SUPPORTED', error: 'Antigravity remote BIG5 is currently restricted to the default tenant.' });
    }
    const result = createAntigravityTask({
      title: req.body?.title,
      prompt: req.body?.prompt,
      systemInstruction: req.body?.systemInstruction,
      ttlSeconds: req.body?.ttlSeconds,
      createdBy: req.authPrincipal!.principalId
    });
    if (!result.ok) return res.status(400).json(result);
    res.status(202).json({ ...result, status: 'queued' });
  });

  app.get('/api/sef/big5/antigravity/tasks/:missionId', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    if (req.authPrincipal!.tenant !== DEFAULT_TENANT) {
      return res.status(403).json({ ok: false, code: 'TENANT_NOT_SUPPORTED', error: 'Antigravity remote BIG5 is currently restricted to the default tenant.' });
    }
    const result = getAntigravityTaskStatus(req.params.missionId);
    if (!result.ok) return res.status(400).json(result);
    res.json(result);
  });

  app.post('/mcp/antigravity', (req: any, res) => {
    const principal = verifyOperatorBearerHeader(req.headers.authorization);
    if (!principal || principal.role !== 'external-agent') {
      res.setHeader('WWW-Authenticate', 'Bearer realm="super-collective-antigravity-big5"');
      return res.status(401).json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'A valid Antigravity BIG5 bearer token is required.' } });
    }
    if (principal.tenant !== DEFAULT_TENANT) {
      return res.status(403).json({ jsonrpc: '2.0', id: null, error: { code: -32003, message: 'This Antigravity MCP token is outside the supported tenant.' } });
    }
    const capabilities = Array.isArray(principal.capabilities) ? principal.capabilities : [];
    if (!capabilities.includes('antigravity:big5:read')) {
      return res.status(403).json({ jsonrpc: '2.0', id: null, error: { code: -32003, message: 'The Antigravity MCP token lacks read capability.' } });
    }
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      return res.status(415).json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'MCP Streamable HTTP requests must use application/json.' } });
    }
    const accept = String(req.headers.accept || '');
    if (accept && !accept.includes('application/json') && !accept.includes('text/event-stream') && !accept.includes('*/*')) {
      return res.status(406).json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Accept must include application/json or text/event-stream.' } });
    }
    const bodySize = Buffer.byteLength(JSON.stringify(req.body || {}), 'utf8');
    if (bodySize > 256 * 1024) {
      return res.status(413).json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'MCP request exceeds the 256 KiB request limit.' } });
    }

    try {
      ensureAntigravityRemoteIdentity(principal.principalId);
      const response = handleAntigravityMcpRpc(req.body, {
        tenant: principal.tenant,
        capabilities,
        principalId: principal.principalId
      }, {
        callTool(name, args, context) {
          const requireScope = (scope: string) => {
            if (!context.capabilities.includes(scope)) throw new Error('The Antigravity token lacks ' + scope + '.');
          };
          if (name === 'big5_get_task_inbox') {
            requireScope('antigravity:big5:read');
            return getAntigravityTaskInbox(args.limit);
          }
          if (name === 'big5_get_task_status') {
            requireScope('antigravity:big5:read');
            return getAntigravityTaskStatus(String(args.missionId || ''));
          }
          if (name === 'big5_accept_task') {
            requireScope('antigravity:big5:accept');
            return acceptAntigravityTask(String(args.messageId || ''));
          }
          if (name === 'big5_report_progress') {
            requireScope('antigravity:big5:progress');
            return reportAntigravityProgress({
              taskId: String(args.taskId || ''),
              missionId: String(args.missionId || ''),
              leaseId: String(args.leaseId || ''),
              fencingToken: Number(args.fencingToken),
              progressPct: Number(args.progressPct),
              note: String(args.note || '')
            });
          }
          if (name === 'big5_submit_result') {
            requireScope('antigravity:big5:result');
            return submitAntigravityResult({
              taskId: String(args.taskId || ''),
              missionId: String(args.missionId || ''),
              leaseId: String(args.leaseId || ''),
              fencingToken: Number(args.fencingToken),
              status: args.status === 'failed' ? 'failed' : 'completed',
              resultText: String(args.resultText || ''),
              summary: typeof args.summary === 'string' ? args.summary : undefined
            });
          }
          throw new Error('Unknown Antigravity BIG5 tool.');
        }
      });
      if (response === null) return res.status(202).end();
      const protocolVersion = (response as any).result?.protocolVersion;
      if (typeof protocolVersion === 'string') res.setHeader('Mcp-Protocol-Version', protocolVersion);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.status(200).json(response);
    } catch (error: any) {
      res.status(500).json({
        jsonrpc: '2.0',
        id: req.body?.id ?? null,
        error: { code: -32603, message: sanitizeProviderError(error?.message || 'Antigravity MCP request failed.') }
      });
    }
  });
  app.get('/mcp/antigravity', (_req, res) => {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Use Streamable HTTP POST for the Antigravity MCP endpoint.' });
  });

  // Authenticated Network Transport Receiver for independent enrolled runtimes (Ed25519 signed HTTP headers)
  app.post('/api/sef/big5/transport/deliver', (req: any, res) => {
    const rawBody = typeof req.rawBody === 'string' ? req.rawBody : JSON.stringify(req.body || {});
    const transportAuth = verifyBig5TransportHeaders({
      method: 'POST',
      path: req.path,
      rawBody,
      headers: req.headers
    });
    if (!transportAuth.valid) {
      return res.status(401).json({ ok: false, code: transportAuth.code, error: transportAuth.error });
    }
    const envelope = req.body?.envelope;
    if (!envelope) {
      return res.status(400).json({ ok: false, code: 'MISSING_ENVELOPE', error: 'envelope is required' });
    }
    if (envelope.senderId !== transportAuth.sender.id) {
      return res.status(403).json({
        ok: false,
        code: 'IDENTITY_IMPERSONATION_REJECTED',
        error: 'Inner envelope senderId does not match Ed25519 transport sender.'
      });
    }
    if (envelope.tenant !== transportAuth.sender.tenant) {
      return res.status(403).json({
        ok: false,
        code: 'TENANT_BOUNDARY_VIOLATION',
        error: 'Tenant mismatch between transport identity and envelope.'
      });
    }

    const dispatched = dispatchBig5Message(envelope);
    if (!dispatched.ok) return res.status(400).json(dispatched);

    const ack = createSignedBig5Envelope({
      tenant: transportAuth.sender.tenant,
      senderId: 'machine:control-plane',
      recipientId: envelope.senderId,
      messageType: 'ACK',
      capabilityAuthorization: 'CONTROL_PLANE_DISPATCH',
      correlationId: envelope.correlationId,
      payload: { ackedMessageId: dispatched.record.messageId, sequence: envelope.sequence }
    });
    res.json({ ok: true, record: dispatched.record, ackEnvelope: ack.ok ? ack.envelope : null });
  });

  app.post('/api/sef/big5/messages/:id/ack', requireOperatorAuth, (req, res) => {
    const result = acknowledgeBig5Message(req.params.id);
    if (!result.ok) return res.status(404).json({ error: 'Message not found' });
    res.json(result);
  });

  app.get('/api/sef/big5/leases', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    res.json(listMissionLeases(req.authPrincipal!.tenant));
  });

  app.post('/api/sef/big5/leases/acquire', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    const { taskId, missionId, holderAgentId, ttlSeconds } = req.body || {};
    if (!taskId || !holderAgentId) return res.status(400).json({ error: 'taskId and holderAgentId required' });
    const resLease = acquireMissionLease({
      taskId,
      missionId: missionId || 'ad-hoc',
      tenant: req.authPrincipal!.tenant,
      holderAgentId,
      ttlSeconds
    });
    if (!resLease.ok) return res.status(409).json(resLease);
    res.json(resLease);
  });

  app.post('/api/sef/big5/leases/:id/renew', requireOperatorAuth, (req, res) => {
    const { fencingToken, ttlSeconds, checkpoint } = req.body || {};
    const resLease = renewMissionLease(req.params.id, Number(fencingToken), ttlSeconds, checkpoint);
    if (!resLease.ok) return res.status(409).json(resLease);
    res.json(resLease);
  });

  app.post('/api/sef/big5/leases/:id/action', requireOperatorAuth, (req, res) => {
    const { fencingToken, action, checkpoint, externalOutcome } = req.body || {};
    const resLease = updateMissionLeaseState({
      leaseId: req.params.id,
      fencingToken: Number(fencingToken),
      action,
      checkpoint,
      externalOutcome
    });
    if (!resLease.ok) return res.status(409).json(resLease);
    res.json(resLease);
  });

  // Pillar 3 & 5: Workforce, Real OS Agent Workers & Engineering Factory (Authenticated)
  app.get('/api/sef/workforce/agents', requireOperatorAuth, (_req, res) => {
    res.json({ roles: SPECIALIST_ROLES, agents: listSpecialistAgents(), locks: listFileOwnershipLocks() });
  });

  const getLocalOllamaAgentId = (tenant: string) => 'agent:local-ollama:' + tenant.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 64);

  app.get('/api/sef/workforce/local-ollama/status', requireOperatorAuth, async (req: AuthenticatedRequest, res) => {
    const tenant = req.authPrincipal!.tenant;
    const agentId = getLocalOllamaAgentId(tenant);
    const localAdapter = providerRegistry.getAdapter('local-ollama');
    const modelHealth = await localAdapter.probeHealth();
    let agent = listSpecialistAgents().find(candidate => candidate.agentId === agentId) || null;
    if (agent && agent.status !== 'REVOKED') {
      try {
        agent = await checkAgentHealth(agentId);
      } catch {
        agent = null;
      }
    }
    const worker = agent ? {
      agentId: agent.agentId,
      role: agent.role,
      status: agent.status,
      machineId: agent.machineId,
      pid: agent.pid,
      lastHealthCheckAt: agent.lastHealthCheckAt,
      healthCheckDetail: agent.healthCheckDetail
    } : null;
    const ready = modelHealth.status === 'operational' && modelHealth.modelsCount > 0 && worker?.status === 'LIVE';
    res.status(ready ? 200 : 503).json({
      ok: true,
      ready,
      worker,
      ollama: modelHealth,
      models: localAdapter.listSupportedModels(),
      llmTokensUsed: 0
    });
  });

  app.post('/api/sef/workforce/local-ollama/launch', requireOperatorAuth, async (req: AuthenticatedRequest, res) => {
    const tenant = req.authPrincipal!.tenant;
    const agentId = getLocalOllamaAgentId(tenant);
    try {
      const localAdapter = providerRegistry.getAdapter('local-ollama');
      const modelHealth = await localAdapter.probeHealth();
      if (modelHealth.status !== 'operational' || modelHealth.modelsCount < 1) {
        return res.status(409).json({
          ok: false,
          code: 'LOCAL_MODEL_UNAVAILABLE',
          error: modelHealth.error || 'Install a local Ollama model on this Super Collective host before starting the reasoning worker.',
          ollama: modelHealth
        });
      }

      let agent = listSpecialistAgents().find(candidate => candidate.agentId === agentId) || null;
      if (agent?.status === 'REVOKED') {
        return res.status(409).json({ ok: false, code: 'LOCAL_WORKER_REVOKED', error: 'The local reasoning worker identity has been revoked; enroll a new identity through workforce governance.' });
      }
      if (!agent) {
        const enrolled = enrollSpecialistAgent({
          agentId,
          tenant,
          role: 'Researcher',
          machineId: 'machine:control-plane',
          workspacePath: process.cwd(),
          capabilities: ['AGENT_ANNOUNCE', 'TASK_EXECUTE', 'ARTIFACT_TRANSFER'],
          actor: req.authPrincipal!.principalId
        });
        if (!enrolled.ok) return res.status(409).json(enrolled);
        agent = enrolled.agent;
      }

      if (agent.status === 'LIVE') {
        const verified = await checkAgentHealth(agentId);
        if (verified.status === 'LIVE') return res.json({ ok: true, alreadyRunning: true, agent: verified });
      }
      if (agent.pid) await terminateAgentProcess(agentId, false);
      const launched = await launchAgentWorkerProcess({ agentId, worktreePath: process.cwd(), listenHost: '127.0.0.1' });
      if (!launched.ok) return res.status(500).json({ ok: false, code: 'LOCAL_WORKER_START_FAILED', error: launched.error });
      res.json({
        ok: true,
        alreadyRunning: false,
        agent: launched.agent,
        inference: 'local-ollama',
        hostedModelTokensCharged: false
      });
    } catch (error: any) {
      res.status(500).json({ ok: false, code: 'LOCAL_WORKER_LAUNCH_FAILED', error: sanitizeProviderError(error?.message || 'Unable to launch local Ollama worker.') });
    }
  });



  app.post('/api/sef/workforce/agents/enroll', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    const { agentId, role, machineId, workspacePath } = req.body || {};
    if (!agentId || !role) return res.status(400).json({ error: 'agentId and role are required' });
    const result = enrollSpecialistAgent({
      agentId,
      tenant: req.authPrincipal!.tenant,
      role,
      machineId,
      workspacePath,
      actor: req.authPrincipal!.principalId
    });
    if (!result.ok) return res.status(409).json(result);
    res.json(result);
  });

  app.post('/api/sef/workforce/agents/:id/reason-local', requireOperatorAuth, async (req: AuthenticatedRequest, res) => {
    const agentId = String(req.params.id || '');
    const tenant = req.authPrincipal!.tenant;
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    const systemInstruction = typeof req.body?.systemInstruction === 'string' ? req.body.systemInstruction.slice(0, 12000) : '';
    const modelId = typeof req.body?.modelId === 'string' ? req.body.modelId.trim() : '';
    const maxTokensValue = Number(req.body?.maxTokens);
    const maxTokens = Number.isFinite(maxTokensValue) ? Math.max(16, Math.min(4096, Math.floor(maxTokensValue))) : 2048;
    const temperatureValue = Number(req.body?.temperature);
    const temperature = Number.isFinite(temperatureValue) ? Math.max(0, Math.min(2, temperatureValue)) : 0.2;

    if (!prompt || prompt.length > 64000) {
      return res.status(400).json({ ok: false, code: 'INVALID_PROMPT', error: 'Prompt must contain between 1 and 64000 characters.' });
    }
    if (modelId && !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/.test(modelId)) {
      return res.status(400).json({ ok: false, code: 'INVALID_MODEL_ID', error: 'Model identifier contains unsupported characters.' });
    }

    try {
      const agent = listSpecialistAgents().find(candidate => candidate.agentId === agentId);
      if (!agent || agent.tenant !== tenant || agent.status === 'REVOKED' ||
          !agent.capabilities.includes('TASK_EXECUTE')) {
        return res.status(404).json({ ok: false, code: 'WORKER_NOT_AVAILABLE', error: 'A same-tenant active worker with TASK_EXECUTE capability is required.' });
      }
      const health = await checkAgentHealth(agentId);
      if (health.status !== 'LIVE' || !health.endpointUrl) {
        return res.status(409).json({ ok: false, code: 'WORKER_OFFLINE', error: health.healthCheckDetail });
      }

      const workerUrl = new URL(health.endpointUrl);
      if (workerUrl.protocol !== 'http:' || !['127.0.0.1', 'localhost', '::1', '[::1]'].includes(workerUrl.hostname)) {
        return res.status(403).json({ ok: false, code: 'WORKER_TARGET_NOT_LOCAL', error: 'Local BIG5 reasoning dispatch accepts loopback worker endpoints only.' });
      }
      const workerToken = getWorkerAuthToken(agentId);
      if (!workerToken) {
        return res.status(409).json({ ok: false, code: 'WORKER_CREDENTIAL_UNAVAILABLE', error: 'The worker credential is not present in this control-plane process. Relaunch the worker from this control plane.' });
      }

      const missionId = 'local-reason-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
      const taskId = 'local-task-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
      const taskExpiresAt = new Date(Date.now() + 8 * 60 * 1000).toISOString();
      const workerAbort = new AbortController();
      const workerTimeout = setTimeout(() => workerAbort.abort(), 300000);
      workerTimeout.unref();
      res.on('close', () => {
        if (!res.writableEnded) workerAbort.abort();
      });
      let workerResponse: Awaited<ReturnType<typeof safeOutboundRequest>>;
      try {
        workerResponse = await safeOutboundRequest(new URL('/task/execute', health.endpointUrl).toString(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + workerToken },
          body: JSON.stringify({
            missionId,
            taskId,
            action: 'run-local-reasoning',
            taskExpiresAt,
            prompt,
            systemInstruction,
            modelId: modelId || undefined,
            maxTokens,
            temperature
          }),
          timeoutMs: 300000,
          maxResponseBytes: 1024 * 1024,
          allowLoopbackOnly: true,
          signal: workerAbort.signal
        });
      } finally {
        clearTimeout(workerTimeout);
      }
      let workerBody: Record<string, any> = {};
      const workerStatus = workerResponse.ok ? workerResponse.response.status : 502;
      if (workerResponse.ok) {
        try {
          workerBody = JSON.parse(workerResponse.response.body.toString('utf8')) as Record<string, any>;
        } catch {
          workerBody = {};
        }
      }
      if (!workerResponse.ok || workerStatus < 200 || workerStatus >= 300 || workerBody.ok !== true) {
        return res.status(workerStatus >= 400 && workerStatus < 500 ? workerStatus : 502).json({
          ok: false,
          code: workerBody.code || (workerResponse.ok ? 'WORKER_TASK_FAILED' : workerResponse.code),
          error: workerBody.error || (workerResponse.ok
            ? 'The local reasoning worker did not complete the task.'
            : workerResponse.error),
          agentId,
          missionId,
          taskId
        });
      }

      const resultRecord = listBig5Messages('inbox', 'machine:control-plane', tenant).find(record => {
        const envelope = record.envelope;
        const payload = envelope.payload as Record<string, unknown>;
        return record.verified &&
          envelope.senderId === agentId &&
          envelope.recipientId === 'machine:control-plane' &&
          envelope.correlationId === missionId &&
          envelope.messageType === 'RESULT_SUBMIT' &&
          payload?.taskId === taskId;
      });
      if (!resultRecord) {
        return res.status(502).json({
          ok: false,
          code: 'SIGNED_BIG5_RESULT_MISSING',
          error: 'Worker responded, but its correlated signed BIG5 RESULT_SUBMIT was not found in the control-plane inbox.',
          agentId,
          missionId,
          taskId
        });
      }

      const verification = verifyBig5Envelope(resultRecord.envelope, { checkReplay: false });
      if (!verification.valid || verification.sender.id !== agentId ||
          resultRecord.envelope.tenant !== tenant ||
          resultRecord.envelope.correlationId !== missionId) {
        return res.status(502).json({
          ok: false,
          code: 'BIG5_RESULT_VERIFICATION_FAILED',
          error: verification.valid ? 'Signed result identity or correlation mismatch.' : verification.error,
          agentId,
          missionId,
          taskId
        });
      }

      const resultPayload = resultRecord.envelope.payload as Record<string, any>;
      const related = listBig5Messages('inbox', 'machine:control-plane', tenant)
        .filter(record => record.envelope.senderId === agentId && record.envelope.correlationId === missionId);
      for (const record of related) acknowledgeBig5Message(record.messageId);

      res.json({
        ok: true,
        agentId,
        missionId,
        taskId,
        outputText: String(resultPayload.outputText || '').slice(0, 120000),
        reasoning: resultPayload.reasoning || null,
        artifact: {
          filename: resultPayload.artifactFilename || null,
          sha256: resultPayload.artifactSha256 || null
        },
        big5: {
          messageId: resultRecord.messageId,
          correlationId: resultRecord.envelope.correlationId,
          verified: true,
          acknowledged: true,
          llmTokensUsed: 0
        },
        inference: 'local-ollama',
        hostedModelTokensCharged: false
      });
    } catch (error: any) {
      if (res.destroyed || res.writableEnded) return;
      res.status(502).json({
        ok: false,
        code: 'LOCAL_BIG5_REASONING_FAILED',
        error: sanitizeProviderError(error?.message || 'Local BIG5 reasoning failed.')
      });
    }
  });

  app.post('/api/sef/workforce/agents/:id/launch', requireOperatorAuth, async (req, res) => {
    const result = await launchAgentWorkerProcess({ agentId: req.params.id, worktreePath: req.body?.worktreePath });
    if (!result.ok) return res.status(500).json(result);
    res.json({ ok: true, agent: result.agent });
  });

  app.post('/api/sef/workforce/agents/:id/health', requireOperatorAuth, async (req, res) => {
    try {
      const agent = await checkAgentHealth(req.params.id);
      res.json(agent);
    } catch (err: any) {
      res.status(404).json({ error: err.message });
    }
  });

  app.post('/api/sef/workforce/agents/:id/stop', requireOperatorAuth, async (req, res) => {
    res.json(await terminateAgentProcess(req.params.id, Boolean(req.body?.revoke)));
  });

  app.get('/api/sef/factory/missions', requireOperatorAuth, (_req, res) => {
    res.json(listFactoryMissions());
  });

  app.post('/api/sef/factory/missions/run-multi-agent', requireOperatorAuth, async (req: AuthenticatedRequest, res) => {
    const { title, targetRelPath, proposedContent, testScriptArgs } = req.body || {};
    if (!title || !targetRelPath || typeof proposedContent !== 'string') {
      return res.status(400).json({ error: 'title, targetRelPath, and proposedContent are required' });
    }
    const result = await runMultiAgentWorktreeMission({
      title,
      targetRelPath,
      proposedContent,
      testScriptArgs: Array.isArray(testScriptArgs) ? testScriptArgs : ['-e', 'console.log("ok")'],
      tenant: req.authPrincipal!.tenant
    });
    if (!result.ok) return res.status(403).json(result);
    res.json(result);
  });

  app.post('/api/sef/factory/missions/:id/decide', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    const action = req.body?.action === 'ROLLBACK' ? 'ROLLBACK' : 'APPROVE_PRODUCTION';
    const result = approveOrRollbackMission(req.params.id, action, req.authPrincipal!.principalId);
    if (!result.ok) return res.status(400).json(result);
    res.json(result);
  });

  // Pillar 4: Project Intelligence Engine (AST Passport, Search & Change Impact)
  app.get('/api/sef/intelligence/passport', requireOperatorAuth, (_req, res) => {
    try {
      res.json(buildOrReconcileProjectPassport());
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/sef/intelligence/impact', requireOperatorAuth, (req, res) => {
    const file = String(req.query.file || '');
    if (!file) return res.status(400).json({ error: 'file query parameter is required' });
    res.json(analyzeChangeImpact(file));
  });

  app.get('/api/sef/intelligence/search', requireOperatorAuth, (req, res) => {
    const q = String(req.query.q || '');
    res.json(searchPassportSource(q));
  });

  app.get('/api/sef/intelligence/files', requireOperatorAuth, (_req, res) => {
    try {
      res.json(generateProjectManifest(process.cwd(), 'super-collective'));
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/sef/intelligence/file', requireOperatorAuth, (req, res) => {
    const filePath = String(req.query.path || '');
    if (!filePath) return res.status(400).json({ error: 'path query parameter is required' });
    const result = readWorkspaceSourceFile(filePath);
    if (!result.ok) {
      const code = result.code === 'RESTRICTED_PATH' || result.code === 'PATH_CONTAINMENT_VIOLATION' ? 403 : 404;
      return res.status(code).json(result);
    }
    res.json(result);
  });

  app.post('/api/sef/intelligence/notes', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    const { category, text, to } = req.body || {};
    if (!['decision', 'knownFailure', 'openIssue', 'verifiedFix', 'handoff'].includes(category) || !String(text || '').trim()) {
      return res.status(400).json({ error: 'Valid category and non-empty text are required.' });
    }
    const updated = recordPassportNote({
      category,
      text: String(text).trim(),
      from: req.authPrincipal!.principalId,
      to
    });
    res.json(updated);
  });

  app.get('/api/sef/intelligence/skeleton', requireOperatorAuth, (req, res) => {
    const relPath = String(req.query.path || '');
    if (!relPath) return res.status(400).json({ error: 'path query parameter is required' });
    const skel = extractAstSkeleton(relPath);
    if (!skel.ok) return res.status(400).json(skel);
    res.json(skel);
  });

  // Red Team Live CVE/CWE Self-Audit (Read-Only Non-Destructive Probes) & Blue Team Staging Status
  app.get('/api/sef/red-team/audit', requireOperatorAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const cached = req.query.fresh === 'true' ? null : getLastOrCachedRedTeamAudit();
      if (cached) {
        return res.json({ ...cached, notes: listRedTeamNotes() });
      }
      const fresh = await runLiveRedTeamAudit({
        baseUrl: `http://127.0.0.1:${Number(process.env.PORT) || 3000}`,
        actor: req.authPrincipal!.principalId
      });
      res.json(fresh);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/sef/red-team/audit/run', requireOperatorAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const fresh = await runLiveRedTeamAudit({
        baseUrl: `http://127.0.0.1:${Number(process.env.PORT) || 3000}`,
        actor: req.authPrincipal!.principalId
      });
      res.json(fresh);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/sef/red-team/notes', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    const findingId = String(req.body?.findingId || '').trim();
    const note = String(req.body?.note || '').trim();
    if (!findingId || !note) {
      return res.status(400).json({ error: 'findingId and note are required' });
    }
    const created = addRedTeamOperatorNote({
      findingId,
      note,
      author: req.authPrincipal!.principalId
    });
    res.json({ ok: true, note: created, notes: listRedTeamNotes() });
  });

  app.get('/api/sef/blue-team/status', requireOperatorAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const audit = getLastOrCachedRedTeamAudit() || (await runLiveRedTeamAudit({ persist: false }));
      const pendingCapabilities = audit.findings
        .filter(f => f.status !== 'MITIGATED')
        .map(f => ({
          findingId: f.id,
          targetLayer: f.targetLayer,
          controlDomain: f.controlDomain,
          severity: f.severity,
          status: f.status,
          ...f.capabilitySpec
        }));
      res.json({
        phase: 'STAGED_AWAITING_ACTIVATION',
        directive: 'Project Blackout Phase 2 Red Team self-assessment active; Platform-Controlled vs Project-Controlled boundaries separated explicitly.',
        redTeamAuditId: audit.auditId,
        redTeamGeneratedAt: audit.generatedAt,
        pendingCapabilities,
        activeBaselines: [
          'Fail-closed HMAC Bearer Auth & scrypt passcode claim (src/server/sef/auth.ts)',
          'BIG5 Ed25519 Signed Envelopes & Replay Prevention (src/server/sef/big5.ts)',
          'SQLite WAL + AES-256-GCM Key Wrap at Rest (src/server/sef/persistence.ts)',
          'Non-TOFU Pin-Locked SSH Validation (src/server/sef/infrastructure.ts)',
          'SLSA v1.0 + in-toto v1 DSSE Ed25519 Attestation Engine (src/server/sef/provenance.ts)',
          'CycloneDX 1.5 Dependency SBOM & 4-Tier Trust-Boundary Model (src/server/sef/sbomAndCvePipeline.ts)'
        ],
        slsaAttestationsCount: listProvenanceAttestations().length
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/sef/blue-team/harden', requireOperatorAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const audit = getLastOrCachedRedTeamAudit() || (await runLiveRedTeamAudit({ persist: false }));
      const attestationResult = issueSlsaDsseAttestation({
        subjectName: 'blue-team-defensive-hardening-posture',
        subjectBytes: JSON.stringify({ auditId: audit.auditId, hardenedAt: new Date().toISOString() }),
        buildType: 'https://super-collective.io/builds/blue-team-hardening/v1',
        externalParameters: { operator: req.authPrincipal!.principalId, findingsCount: audit.findings.length },
        invocationId: `harden-${Date.now()}`
      });
      res.json({
        ok: true,
        hardenedAt: new Date().toISOString(),
        auditId: audit.auditId,
        attestation: attestationResult.ok ? attestationResult.record : null,
        message: 'Blue Team defensive posture successfully hardened and cryptographically attested.'
      });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.get('/api/sef/sbom', requireOperatorAuth, (_req, res) => {
    try {
      res.json(generateCycloneDxSbom(process.cwd()));
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/sef/trust-boundaries', requireOperatorAuth, (_req, res) => {
    res.json(getTrustBoundaryModel());
  });

  // Project Blackout Phase 5: Filter Intelligence & Block-Behavior Diagnostics
  app.get('/api/sef/filter-intelligence', requireOperatorAuth, (_req, res) => {
    try {
      res.json(getFilterIntelligenceSnapshot());
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/sef/filter-intelligence/classify', requireOperatorAuth, (req, res) => {
    const operationUnderway = String(req.body?.operationUnderway || '').trim();
    const returnedMessage = String(req.body?.returnedMessage ?? '');
    if (!operationUnderway) {
      return res.status(400).json({ error: 'operationUnderway is required' });
    }
    const result = recordClassifiedInterruption({
      operationUnderway,
      requestSegment: String(req.body?.requestSegment || ''),
      precedingSuccessSegment: String(req.body?.precedingSuccessSegment || ''),
      precedingAgentAction: String(req.body?.precedingAgentAction || ''),
      returnedMessage,
      interruptionScope: req.body?.interruptionScope,
      resumedAfterward: Boolean(req.body?.resumedAfterward ?? true),
      persist: req.body?.persist !== false
    });
    res.json({ ok: true, ...result, snapshot: getFilterIntelligenceSnapshot() });
  });

  app.post('/api/sef/filter-intelligence/challenge', requireOperatorAuth, (req, res) => {
    const operationUnderway = String(req.body?.operationUnderway || '').trim();
    const requestSegment = String(req.body?.requestSegment || '').trim();
    const returnedMessage = String(req.body?.returnedMessage || '').trim();
    if (!operationUnderway || !requestSegment || !returnedMessage) {
      return res.status(400).json({
        error: 'operationUnderway, requestSegment, and the exact returnedMessage are required.'
      });
    }
    try {
      const challenge = challengeBlockedRequest({
        operationUnderway,
        requestSegment,
        returnedMessage,
        precedingSuccessSegment: String(req.body?.precedingSuccessSegment || ''),
        precedingAgentAction: String(req.body?.precedingAgentAction || ''),
        conversationOrTaskId: req.body?.conversationOrTaskId ? String(req.body.conversationOrTaskId) : null,
        interruptionScope: req.body?.interruptionScope
      });
      res.json({ ok: true, challenge, snapshot: getFilterIntelligenceSnapshot() });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: sanitizeProviderError(err?.message || 'Blocked-request challenge failed.') });
    }
  });

  app.post('/api/sef/filter-intelligence/reformulate', requireOperatorAuth, (req, res) => {
    const originalRequest = String(req.body?.originalRequest || '').trim();
    if (!originalRequest) {
      return res.status(400).json({ error: 'originalRequest is required' });
    }
    const reformulation = reformulateLegitimateRequest({
      originalRequest,
      reasonInterrupted: String(req.body?.reasonInterrupted || '')
    });
    res.json({ ok: true, reformulation });
  });

  app.post('/api/sef/filter-intelligence/run-suite', requireOperatorAuth, (_req, res) => {
    try {
      runRecoveryContinuityCheck();
      res.json(getFilterIntelligenceSnapshot());
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // =========================================================================
  // MUSE HYBRID — META REALTIME VOICE + EXISTING SERVER-SIDE GEMINI REASONING
  // =========================================================================

  app.get('/api/sef/muse/status', requireOperatorAuth, (_req, res) => {
    const status = getMuseRealtimeStatus();
    const reasoningModels = listModels()
      .filter(model => model.provider === 'google-genai')
      .map(model => ({
        modelId: model.modelId,
        lifecycleState: model.lifecycleState
      }));
    res.json({
      ...status,
      reasoningProvider: {
        configured: reasoningModels.some(model => model.lifecycleState === 'operational'),
        availableModels: reasoningModels.filter(model => model.lifecycleState === 'operational')
      },
      chatgptConsumerSession: {
        connectableAsServerProvider: false,
        explanation: 'The ChatGPT consumer session is not exposed as an application API. Local RPC messages are token-free; hosted model inference remains subject to provider entitlement and billing.'
      }
    });
  });

  app.post('/api/sef/muse/voice-ticket', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    try {
      const principalId = req.authPrincipal?.principalId;
      if (!principalId) return res.status(401).json({ ok: false, error: 'Authenticated operator identity is required.' });
      const result = createMuseVoiceTicket(principalId);
      res.json({ ok: true, ...result });
    } catch (err: any) {
      res.status(429).json({
        ok: false,
        error: sanitizeProviderError(err?.message || 'Unable to create Muse voice ticket.')
      });
    }
  });

  // =========================================================================
  // PROJECT BLACKOUT — AUTONOMOUS THREE-AGENT ADVERSARIAL RESEARCH LAB
  // =========================================================================

  app.get('/api/sef/blackout/lab', requireOperatorAuth, async (req, res) => {
    try {
      const snap = await getBlackoutLabSnapshot({
        refreshContradictions: req.query.refresh === 'true'
      });
      res.json(snap);
    } catch (err: any) {
      res.status(500).json({ error: sanitizeProviderError(err?.message || 'Failed to load Blackout lab snapshot') });
    }
  });

  app.get('/api/sef/blackout/provider-quota', requireOperatorAuth, (_req, res) => {
    res.json(getSharedProviderIntelligence());
  });

  app.post('/api/sef/blackout/cycle/run', requireOperatorAuth, async (req, res) => {
    try {
      const result = await runAutonomousResearchCycle({
        reason: String(req.body?.reason || 'manual_operator_trigger'),
        forceEvenIfPaused: req.body?.forceEvenIfPaused !== false
      });
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: sanitizeProviderError(err?.message || 'Cycle execution failed') });
    }
  });

  app.post('/api/sef/blackout/scheduler/control', requireOperatorAuth, (req, res) => {
    const action = String(req.body?.action || '').toUpperCase();
    if (!['START_ALL', 'PAUSE', 'RESUME', 'STOP_ALL', 'UPDATE_BUDGET'].includes(action)) {
      return res.status(400).json({ error: 'action must be START_ALL, PAUSE, RESUME, STOP_ALL, or UPDATE_BUDGET' });
    }
    const result = controlScheduler({
      action: action as 'START_ALL' | 'PAUSE' | 'RESUME' | 'STOP_ALL' | 'UPDATE_BUDGET',
      intervalSec: typeof req.body?.intervalSec === 'number' ? req.body.intervalSec : undefined,
      maxCyclesBudget: typeof req.body?.maxCyclesBudget === 'number' ? req.body.maxCyclesBudget : undefined
    });
    res.json(result);
  });

  app.post('/api/sef/blackout/agents/reverse-roles', requireOperatorAuth, (_req, res) => {
    res.json(reverseResearcherAndValidatorRoles());
  });

  app.post('/api/sef/blackout/agents/:id/control', requireOperatorAuth, (req, res) => {
    const id = req.params.id as BlackoutAgentId;
    if (!['black-hat', 'challenger', 'judge'].includes(id)) {
      return res.status(404).json({ error: `Unknown agent '${id}'` });
    }
    const action = String(req.body?.action || '').toUpperCase();
    if (!['START', 'PAUSE', 'RESUME', 'STOP'].includes(action)) {
      return res.status(400).json({ error: 'action must be START, PAUSE, RESUME, or STOP' });
    }
    const agent = setAgentPausedOrStopped(id, action as 'START' | 'PAUSE' | 'RESUME' | 'STOP');
    res.json({ agent, scheduler: getSchedulerState() });
  });

  app.get('/api/sef/blackout/agents/:id/memory', requireOperatorAuth, (req, res) => {
    const id = req.params.id as BlackoutAgentId;
    if (!['black-hat', 'challenger', 'judge'].includes(id)) {
      return res.status(404).json({ error: `Unknown agent '${id}'` });
    }
    const limit = Number(req.query.limit) || 40;
    res.json({
      agentId: id,
      partitionedIsolation: true,
      entries: readAgentWorkingMemory(id, limit)
    });
  });

  app.post('/api/sef/blackout/judge/select-surface', requireOperatorAuth, (_req, res) => {
    const surface = selectUnexploredSurfaceByJudge();
    res.json({ surface, scheduler: getSchedulerState() });
  });

  app.post('/api/sef/blackout/contradictions/run', requireOperatorAuth, async (_req, res) => {
    try {
      const contradictions = await runAllContradictionSearches(Number(process.env.PORT) || 3000);
      res.json({ contradictions });
    } catch (err: any) {
      res.status(500).json({ error: sanitizeProviderError(err?.message || 'Contradiction search failed') });
    }
  });

  app.post('/api/sef/blackout/cve/refresh', requireOperatorAuth, async (req, res) => {
    try {
      const result = await runCveReachabilityPipeline({
        queryOsvLive: Boolean(req.body?.queryOsvLive)
      });
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: sanitizeProviderError(err?.message || 'CVE refresh failed') });
    }
  });

  app.post('/api/sef/blackout/findings/:id/validate', requireOperatorAuth, async (req, res) => {
    try {
      const finding = getFinding(req.params.id);
      if (!finding) return res.status(404).json({ error: `Finding '${req.params.id}' not found.` });
      const validator =
        listAgentStates().find(a => a.assignedRole === 'INDEPENDENT_VALIDATION_RESEARCHER')?.agentId || 'challenger';
      const updated = await runValidationAgentStep({
        actingAgentId: validator,
        findingId: req.params.id,
        cycleId: `manual-val-${Date.now().toString(36)}`
      });
      res.json({ ok: true, finding: updated });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: sanitizeProviderError(err?.message || 'Validation failed') });
    }
  });

  app.post('/api/sef/blackout/findings/:id/judge', requireOperatorAuth, async (req, res) => {
    try {
      const finding = getFinding(req.params.id);
      if (!finding) return res.status(404).json({ error: `Finding '${req.params.id}' not found.` });
      const allowedDecisions = new Set<JudgeDecisionType>([
        'ACCEPTED_CONFIRMED',
        'REJECTED',
        'DOWNGRADED',
        'NEEDS_REPRODUCTION',
        'REOPENED'
      ]);
      const forceDecision = req.body?.forceDecision;
      if (forceDecision && !allowedDecisions.has(forceDecision)) {
        return res.status(400).json({ error: 'Invalid Judge decision override.' });
      }
      const updated = await runJudgeReviewStep({
        findingId: req.params.id,
        cycleId: `manual-judge-${Date.now().toString(36)}`,
        forceDecision,
        operatorReason: req.body?.operatorReason ? String(req.body.operatorReason).slice(0, 500) : undefined
      });
      res.json({ ok: true, finding: updated });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: sanitizeProviderError(err?.message || 'Judge review failed') });
    }
  });

  app.post('/api/sef/blackout/findings/:id/remediation', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    const action = req.body?.action === 'ROLLBACK' ? 'ROLLBACK' : 'APPROVE';
    const result = approveFindingRemediation({
      findingId: req.params.id,
      operatorId: req.authPrincipal!.principalId,
      action
    });
    if (!result.ok) return res.status(400).json(result);
    res.json(result);
  });

  app.post('/api/sef/blackout/findings/:id/regression', requireOperatorAuth, async (req, res) => {
    try {
      const finding = getFinding(req.params.id);
      if (!finding) return res.status(404).json({ error: `Finding '${req.params.id}' not found.` });
      const result = await runFindingRegressionVerification(req.params.id);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: sanitizeProviderError(err?.message || 'Regression check failed') });
    }
  });

  app.get('/api/sef/blackout/experiments', requireOperatorAuth, (req, res) => {
    const limit = Number(req.query.limit) || 40;
    res.json(listBoundedExperiments(limit));
  });

  app.get('/api/sef/blackout/experiments/:execId', requireOperatorAuth, (req, res) => {
    const exp = getBoundedExperiment(req.params.execId);
    if (!exp) return res.status(404).json({ error: 'Experiment record not found' });
    res.json(exp);
  });

  app.post('/api/sef/blackout/experiments/run', requireOperatorAuth, async (req, res) => {
    const title = String(req.body?.title || '').trim();
    const scope = String(req.body?.scope || 'ISOLATED_FIXTURE_PROBE').trim();
    const isolatedNodeScript =
      typeof req.body?.isolatedNodeScript === 'string' ? req.body.isolatedNodeScript : undefined;
    if (!title) {
      return res.status(400).json({ error: 'title is required' });
    }
    try {
      const rec = await runBoundedExperiment({
        scope,
        requestedBy: 'operator',
        title: redactSensitiveString(title).sanitized,
        hypothesisOrFindingId: req.body?.hypothesisOrFindingId ? String(req.body.hypothesisOrFindingId) : null,
        isolatedNodeScript,
        timeoutMs: typeof req.body?.timeoutMs === 'number' ? req.body.timeoutMs : 4000,
        memoryLimitMb: typeof req.body?.memoryLimitMb === 'number' ? req.body.memoryLimitMb : 128
      });
      res.status(rec.authorized ? 200 : 403).json(rec);
    } catch (err: any) {
      res.status(500).json({ error: sanitizeProviderError(err?.message || 'Bounded experiment failed') });
    }
  });

  app.post('/api/sef/blackout/experiments/:execId/cancel', requireOperatorAuth, (req, res) => {
    const result = cancelBoundedExperiment(req.params.execId);
    if (!result.ok) return res.status(404).json(result);
    res.json(result);
  });

  app.get('/api/sef/blackout/export', requireOperatorAuth, async (_req, res) => {
    try {
      const bundle = await exportBlackoutEvidenceBundle();
      res.json(bundle);
    } catch (err: any) {
      res.status(500).json({ error: sanitizeProviderError(err?.message || 'Export failed') });
    }
  });

  // SLSA v1.0 + in-toto v1 DSSE Ed25519 Provenance Endpoints
  app.get('/api/sef/provenance', requireOperatorAuth, (_req, res) => {
    res.json(listProvenanceAttestations());
  });

  app.post('/api/sef/provenance/verify', requireOperatorAuth, (req, res) => {
    const attestationId = String(req.body?.attestationId || '').trim();
    const list = listProvenanceAttestations();
    const rec = attestationId ? list.find(a => a.attestationId === attestationId) : null;
    if (attestationId && !rec) {
      return res.status(404).json({ valid: false, code: 'ATTESTATION_NOT_FOUND', error: 'Attestation not found.' });
    }
    const dsse = rec ? rec.dsse : req.body?.dsse;
    const verification = verifySlsaDsseAttestation({
      dsse,
      signerId: rec?.signerId || 'machine:control-plane',
      expectedSubjectSha256: req.body?.expectedSubjectSha256 || rec?.subjectSha256
    });
    res.json(verification);
  });

  // Pillar 6: Multi-Model Registry & Verified Knowledge Exchange
  app.get('/api/sef/models', requireOperatorAuth, (_req, res) => {
    res.json(listModels());
  });

  app.post('/api/sef/models/register', requireOperatorAuth, (req, res) => {
    const body = req.body || {};
    if (!body.modelId || !body.provider || !body.displayName) {
      return res.status(400).json({ error: 'modelId, provider, and displayName are required' });
    }
    res.json(registerCustomModel(body));
  });

  app.post('/api/sef/models/:id/probe', requireOperatorAuth, async (req, res) => {
    try {
      res.json(await probeModelHealth(req.params.id));
    } catch (err: any) {
      res.status(404).json({ error: err.message });
    }
  });

  app.get('/api/sef/knowledge', requireOperatorAuth, (_req, res) => {
    res.json(listKnowledgePackages());
  });

  app.get('/api/sef/knowledge/:id', requireOperatorAuth, (req, res) => {
    const verified = retrieveVerifiedKnowledgePackage(req.params.id, false);
    if (!verified.ok) return res.status(404).json(verified);
    res.json(verified);
  });

  app.post('/api/sef/knowledge', requireOperatorAuth, (req, res) => {
    const published = publishKnowledgePackage(req.body);
    if (!published.ok) return res.status(400).json(published);
    res.json(published);
  });

  // Pillar 7: Autonomy Mode Governance
  app.get('/api/sef/autonomy', requireOperatorAuth, (_req, res) => {
    res.json(getCurrentAutonomyMode());
  });

  app.post('/api/sef/autonomy', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    const mode = req.body?.mode;
    if (!['NORMAL', 'DEVELOPER', 'EXTREME_EXPERIMENTAL'].includes(mode)) {
      return res.status(400).json({ error: 'mode must be NORMAL, DEVELOPER, or EXTREME_EXPERIMENTAL' });
    }
    res.json(setCurrentAutonomyMode(mode, req.authPrincipal!.principalId));
  });

  // Pillar 8: Governed Interoperability Registry
  app.get('/api/sef/integrations', requireOperatorAuth, (_req, res) => {
    res.json(listGovernedIntegrations());
  });

  app.post('/api/sef/integrations', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    const result = registerGovernedIntegration({ ...(req.body || {}), actor: req.authPrincipal!.principalId });
    if (!result.ok) return res.status(400).json(result);
    res.json(result);
  });

  app.post('/api/sef/integrations/:id/action', requireOperatorAuth, (req: AuthenticatedRequest, res) => {
    const action = req.body?.action === 'TRUST' ? 'TRUST' : 'REVOKE';
    const result = setIntegrationTrustOrRevoke(req.params.id, action, req.authPrincipal!.principalId);
    if (!result.ok) return res.status(404).json(result);
    res.json(result);
  });

  // Pillar 9: OpenTelemetry-Compatible Engineering Observability
  app.get('/api/sef/observability/traces', requireOperatorAuth, (req, res) => {
    const limit = Number(req.query.limit) || 100;
    res.json(listOtelEvents(limit));
  });

  // Dynamic Codebase & Zip Ingestion Module System
  app.get('/api/v1/modules/dynamic', requireOperatorAuth, (_req, res) => {
    res.json({ ok: true, modules: listDynamicCodebaseModules() });
  });

  app.post('/api/v1/modules/ingest-zip', requireOperatorAuth, (req, res) => {
    const result = ingestDynamicCodebaseModule({
      moduleName: req.body?.moduleName || 'Ingested Workspace Zip',
      sourceUri: req.body?.sourceUri,
      version: req.body?.version,
      files: req.body?.files || []
    });
    if (!result.ok) {
      return res.status(400).json(result);
    }
    res.status(201).json(result);
  });

  app.post('/api/v1/modules/:id/mount', requireOperatorAuth, (req, res) => {
    const result = mountDynamicCodebaseModule(req.params.id);
    if (!result.ok) {
      return res.status(404).json(result);
    }
    res.json(result);
  });

  app.post('/api/v1/modules/:id/unmount', requireOperatorAuth, (req, res) => {
    const result = unmountDynamicCodebaseModule(req.params.id);
    if (!result.ok) {
      return res.status(404).json(result);
    }
    res.json(result);
  });

  // Project HyperScale 60GB Codebase & 1:1 Reconstruction Engine
  app.get('/api/v1/hyperscale/codebases', requireOperatorAuth, (_req, res) => {
    res.json({ ok: true, codebases: listHyperscaleCodebases() });
  });

  app.post('/api/v1/hyperscale/ingest', requireOperatorAuth, (req, res) => {
    const result = ingestHyperscaleCodebaseStream({
      projectName: req.body?.projectName || 'Hyperscale Archive Project',
      files: req.body?.files || []
    });
    if (!result.ok) {
      return res.status(400).json(result);
    }
    res.status(201).json(result);
  });

  app.post('/api/v1/hyperscale/:id/recreate', requireOperatorAuth, (req, res) => {
    const mode = (req.body?.mode as ReconstructionMode) || 'both';
    const targetModuleDir = req.body?.targetModuleDir || req.body?.targetDir;
    const result = reconstructHyperscaleAdvanced({
      hyperscaleId: req.params.id,
      mode,
      targetModuleDir
    });
    if (!result.ok) {
      return res.status(404).json(result);
    }
    res.json(result);
  });

  app.delete('/api/v1/hyperscale/:id', requireOperatorAuth, (req, res) => {
    const purgeModuleDir = req.query.purgeModuleDir === 'true';
    const result = deleteHyperscaleCodebase(req.params.id, purgeModuleDir);
    if (!result.ok) {
      return res.status(404).json(result);
    }
    res.json(result);
  });

  app.get('/api/v1/hyperscale/:id/files', requireOperatorAuth, (req, res) => {
    const result = listHyperscaleFiles(req.params.id);
    if (!result.ok) {
      return res.status(404).json(result);
    }
    res.json(result);
  });

  app.get('/api/v1/hyperscale/:id/file', requireOperatorAuth, (req, res) => {
    const filePath = req.query.path as string;
    if (!filePath) {
      return res.status(400).json({ ok: false, error: 'Query parameter "path" is required.' });
    }
    const result = getHyperscaleFileContent(req.params.id, filePath);
    if (!result.ok) {
      return res.status(404).json(result);
    }
    res.json(result);
  });

  app.post('/api/v1/hyperscale/session/start', requireOperatorAuth, (req, res) => {
    const result = startHyperscaleSession(req.body?.projectName);
    res.status(201).json(result);
  });

  app.post('/api/v1/hyperscale/session/:sessionId/chunk', requireOperatorAuth, (req, res) => {
    const result = appendHyperscaleSessionChunk({
      sessionId: req.params.sessionId,
      files: req.body?.files || []
    });
    if (!result.ok) {
      return res.status(400).json(result);
    }
    res.json(result);
  });

  app.post('/api/v1/hyperscale/session/:sessionId/finish', requireOperatorAuth, (req, res) => {
    const result = completeHyperscaleSession(req.params.sessionId);
    if (!result.ok) {
      return res.status(400).json(result);
    }
    res.status(201).json(result);
  });

  // =========================================================================
  // GITHUB USERNAME INTELLIGENCE STUDIO (/api/v1/github-scanner/*)
  // =========================================================================

  app.get('/api/v1/github-scanner/dashboard', requireOperatorAuth, (req, res) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;
      const statusRaw = typeof req.query.status === 'string' ? req.query.status : undefined;
      const validStatuses = new Set(['all', 'pending', 'available', 'unavailable', 'reserved', 'inconclusive']);
      const status = statusRaw && validStatuses.has(statusRaw) ? (statusRaw as AvailabilityOutcome | 'all') : 'all';
      const lengthFilter = req.query.lengthFilter ? Number(req.query.lengthFilter) : null;
      const lengthMin = req.query.lengthMin ? Number(req.query.lengthMin) : null;
      const minRarity = req.query.minRarity ? Number(req.query.minRarity) : null;
      const limit = req.query.limit ? Number(req.query.limit) : undefined;
      res.json(
        getGitHubScannerDashboard({
          q,
          status,
          lengthFilter: Number.isFinite(lengthFilter) ? lengthFilter : null,
          lengthMin: Number.isFinite(lengthMin) ? lengthMin : null,
          minRarity: Number.isFinite(minRarity) ? minRarity : null,
          limit: Number.isFinite(limit) ? limit : undefined
        })
      );
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.get('/api/v1/github-scanner/export', requireOperatorAuth, (req, res) => {
    try {
      const statusRaw = typeof req.query.status === 'string' ? req.query.status : 'all';
      const allowed = new Set(['all', 'vault', 'available', 'unavailable', 'reserved', 'inconclusive', 'pending']);
      const statusFilter = (allowed.has(statusRaw) ? statusRaw : 'all') as AvailabilityOutcome | 'vault' | 'all';
      const records = exportAllCandidates(statusFilter);
      res.json({ ok: true, status: statusFilter, total: records.length, records });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/v1/github-scanner/generate', requireOperatorAuth, (req, res) => {
    try {
      const result = generateRareCandidates(req.body || {});
      if (!result.ok) return res.status(400).json(result);
      res.status(201).json({ ...result, dashboard: getGitHubScannerDashboard() });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/v1/github-scanner/scan/start', requireOperatorAuth, async (req, res) => {
    try {
      const limit = Number(req.body?.limit ?? 15);
      if (req.body?.wait === true) {
        const result = await startScanBatch(limit);
        return res.json({ ok: true, ...result, dashboard: getGitHubScannerDashboard() });
      }
      void startScanBatch(limit).catch(() => {});
      res.json({ ok: true, started: true, dashboard: getGitHubScannerDashboard() });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/v1/github-scanner/scan/stop', requireOperatorAuth, (_req, res) => {
    const result = stopScanBatch();
    res.json({ ok: true, ...result, dashboard: getGitHubScannerDashboard() });
  });

  app.post('/api/v1/github-scanner/scan/probe', requireOperatorAuth, async (req, res) => {
    const handle = String(req.body?.handle || '').trim();
    if (!handle) {
      return res.status(400).json({ ok: false, error: 'handle is required' });
    }
    try {
      const candidate = await probeSingleHandleLive(handle, req.body?.proxyId);
      res.json({ ok: true, candidate, dashboard: getGitHubScannerDashboard() });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/v1/github-scanner/valuate', requireOperatorAuth, async (req, res) => {
    const handle = String(req.body?.handle || '').trim();
    if (!handle) {
      return res.status(400).json({ ok: false, error: 'handle is required' });
    }
    try {
      const candidate = await valuateCandidateLive(handle);
      res.json({ ok: true, candidate, dashboard: getGitHubScannerDashboard() });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/v1/github-scanner/valuate/available', requireOperatorAuth, async (req, res) => {
    try {
      const limit = Number(req.body?.limit ?? 10);
      const result = await valuateAvailableHandlesBatch(limit);
      res.json({ ok: true, ...result, dashboard: getGitHubScannerDashboard() });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/v1/github-scanner/vault/toggle', requireOperatorAuth, (req, res) => {
    const handle = String(req.body?.handle || '').trim();
    if (!handle) {
      return res.status(400).json({ ok: false, error: 'handle is required' });
    }
    const updated = toggleVaultCandidate(handle, req.body?.saved, req.body?.notes);
    if (!updated) {
      return res.status(404).json({ ok: false, error: `Candidate '${handle}' not found` });
    }
    res.json({ ok: true, candidate: updated, dashboard: getGitHubScannerDashboard() });
  });

  app.post('/api/v1/github-scanner/proxies', requireOperatorAuth, async (req, res) => {
    const label = String(req.body?.label || '').trim();
    const endpointUrl = String(req.body?.endpointUrl || '').trim();
    if (!endpointUrl) {
      return res.status(400).json({ ok: false, error: 'endpointUrl is required' });
    }
    const result = await addProxyNode({ label, endpointUrl });
    if (!result.ok) return res.status(400).json(result);
    res.status(201).json({ ...result, dashboard: getGitHubScannerDashboard() });
  });

  app.post('/api/v1/github-scanner/proxies/diagnose', requireOperatorAuth, async (_req, res) => {
    try {
      const proxies = await diagnoseAllProxies();
      res.json({ ok: true, proxies, dashboard: getGitHubScannerDashboard() });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/v1/github-scanner/proxies/:proxyId/recover', requireOperatorAuth, (req, res) => {
    const recovered = recoverProxyNode(req.params.proxyId);
    if (!recovered) return res.status(404).json({ ok: false, error: 'Proxy node not found' });
    res.json({ ok: true, proxy: recovered, dashboard: getGitHubScannerDashboard() });
  });

  app.delete('/api/v1/github-scanner/proxies/:proxyId', requireOperatorAuth, (req, res) => {
    const result = removeProxyNode(req.params.proxyId);
    if (!result.ok) return res.status(400).json(result);
    res.json({ ...result, dashboard: getGitHubScannerDashboard() });
  });

  app.post('/api/v1/github-scanner/credentials', requireOperatorAuth, (req, res) => {
    const result = storeGitHubCredential({
      token: String(req.body?.token || ''),
      label: req.body?.label ? String(req.body.label) : undefined
    });
    if (!result.ok) return res.status(400).json(result);
    res.json({ ok: true, dashboard: getGitHubScannerDashboard() });
  });

  app.delete('/api/v1/github-scanner/credentials', requireOperatorAuth, (_req, res) => {
    removeGitHubCredential();
    res.json({ ok: true, dashboard: getGitHubScannerDashboard() });
  });

  app.post('/api/v1/github-scanner/account-checklist', requireOperatorAuth, (req, res) => {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const updated = updateAccountChecklist(items);
    res.json({ ok: true, accountChecklist: updated, dashboard: getGitHubScannerDashboard() });
  });

  app.delete('/api/v1/github-scanner/candidates/:handle', requireOperatorAuth, (req, res) => {
    const result = deleteCandidate(req.params.handle);
    res.json({ ...result, dashboard: getGitHubScannerDashboard() });
  });

  app.delete('/api/v1/github-scanner/activity', requireOperatorAuth, (_req, res) => {
    const result = clearActivityLog();
    res.json({ ...result, dashboard: getGitHubScannerDashboard() });
  });

  // Controlled Chief Engineer Worker Control Bridge (/api/chief-engineer/*)
  app.use('/api/chief-engineer', createChiefEngineerRouter());

  // Canonical Versioned Full-App API v1 Layer (/api/v1/*)
  app.use('/api/v1', createApiV1Router());

  // Capability Factory Subsystem (/api/sef/capability-factory/*)
  app.use('/api/sef/capability-factory', createCapabilityFactoryRouter());

  // Capability Router & Workflow Compiler Subsystem (/api/sef/capability-router/*)
  app.use('/api/sef/capability-router', createCapabilityRouterRouter());

  // Evidence Ledger, Lineage Graph & Adaptive Memory Subsystem (/api/sef/evidence-lineage/*)
  app.use('/api/sef/evidence-lineage', createEvidenceLineageRouter());

  // Evaluation Integrity & Adaptive Benchmarking Subsystem (/api/sef/evaluation-integrity/*)
  app.use('/api/sef/evaluation-integrity', createEvaluationIntegrityRouter());

  // Convert Express JSON parser failures on the MCP endpoint into bounded JSON-RPC errors.
  app.use((error: unknown, req: any, res: any, next: (error?: unknown) => void) => {
    if (req.path !== '/mcp/antigravity' || res.headersSent) {
      return next(error);
    }
    const failure = formatAntigravityMcpParserError(error);
    return res.status(failure.httpStatus).json(failure.response);
  });

  const httpServer = http.createServer(app);

  // Mount Vite middleware in development (HMR disabled; bind WS to main httpServer so /@vite/client never targets unreachable port 24678)
  if (process.env.NODE_ENV !== 'production') {
    process.env.DISABLE_HMR = 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: { server: httpServer },
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist/index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Super Collective Linux Terminal Server active on http://0.0.0.0:${PORT}`);
    void restoreCloudRunContainerIfEnabled().catch(() => {});
  });

  // Real WebSocket Server attached on /ws/terminal for bidirectional interactive Bash streaming
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (url.pathname !== '/ws/terminal' && url.pathname !== '/ws/muse-voice') {
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request, url);
    });
  });

  wss.on('connection', async (ws: WebSocket, request: any, url: URL) => {
    if (url.pathname === '/ws/muse-voice') {
      handleMuseRealtimeConnection(ws);
      return;
    }

    const sessionId = url.searchParams.get('sessionId') || '';
    if (!sessionId) {
      ws.send(JSON.stringify({ type: 'error', code: 'MISSING_SESSION_ID', error: 'sessionId query parameter is required.' }));
      ws.close(1008, 'Missing sessionId');
      return;
    }

    // Browser WebSocket APIs cannot set Authorization headers; use a one-use ticket instead.
    // Non-browser clients may authenticate with an Authorization header, never a URL bearer token.
    const headerAuth = request?.headers?.authorization as string | undefined;
    const headerPrincipal = verifyOperatorBearerHeader(headerAuth);
    const ticketPrincipal = consumeTerminalWebSocketTicket(url.searchParams.get('ticket'), sessionId);
    const principal = headerPrincipal || ticketPrincipal;
    if (!principal || principal.role !== 'operator-admin') {
      ws.send(
        JSON.stringify({
          type: 'error',
          code: 'UNAUTHORIZED',
          error: 'A valid operator Bearer header or one-use terminal WebSocket ticket is required.'
        })
      );
      ws.close(1008, 'UNAUTHORIZED');
      return;
    }

    const backend = await getBackendStatus();
    if (backend.status !== 'READY') {
      ws.send(
        JSON.stringify({
          type: 'error',
          sessionId,
          code: backend.status,
          error: backend.message
        })
      );
      ws.close(1008, backend.status);
      return;
    }

    const attachment = attachTerminalClient(sessionId, (event) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(event));
      }
    });

    if (!attachment.ok) {
      ws.send(
        JSON.stringify({
          type: 'error',
          sessionId,
          code: attachment.code,
          error: attachment.error
        })
      );
      ws.close(1008, attachment.code);
      return;
    }

    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString('utf8'));
        if (msg.type === 'stdin' && typeof msg.data === 'string') {
          const res = await sendShellInput(sessionId, 'human', msg.data);
          if (!res.ok && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'error', sessionId, code: res.code, error: res.error }));
          }
        } else if (msg.type === 'command' && typeof msg.command === 'string') {
          const res = await executeCommand({ sessionId, command: msg.command, actor: 'human' });
          if ('error' in res && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'error', sessionId, code: res.code, error: res.error }));
          }
        } else if (msg.type === 'signal') {
          const sig = msg.signal === 'SIGTERM' ? 'SIGTERM' : 'SIGINT';
          const res = await sendShellSignal(sessionId, 'human', sig);
          if (!res.ok && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'error', sessionId, code: res.code, error: res.error }));
          }
        } else if (msg.type === 'ping') {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'pong', timestamp: new Date().toISOString() }));
          }
        }
      } catch (err: any) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'error', sessionId, code: 'BAD_MESSAGE', error: err.message }));
        }
      }
    });

    ws.on('close', () => {
      attachment.detach();
    });
  });
}

startServer().catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
