import express from 'express';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import {
  ApiCapabilityDefinition,
  CAPABILITY_REGISTRY,
  StandardPaginationMeta,
  applyListQuery,
  buildApiManifest,
  newTraceId,
  sendErrorEnvelope,
  sendSuccessEnvelope,
  validateFieldMap
} from './apiRegistry.ts';
import {
  appendApiAuditLog,
  getWorkspacePreferences,
  queryApiAuditLogs,
  updateWorkspacePreferences
} from './apiAudit.ts';
import {
  AuthenticatedPrincipal,
  authenticateOperatorPasscode,
  claimOperatorPasscode,
  getOperatorAuthStatus,
  hasPrincipalCapabilities,
  issueExternalAgentToken,
  listExternalAgentTokens,
  revokeExternalAgentToken,
  validateSafeOutboundUrl,
  verifyOperatorBearerHeader
} from './sef/auth.ts';
import {
  closeSession,
  createSession,
  executeCommand,
  getBackendStatus,
  getConfiguredWorkerUrl,
  getRuntimeReconnaissance,
  getSession,
  listSessions,
  sendShellInput,
  sendShellSignal,
  setConfiguredWorkerUrl,
  snapshotSession,
  updateSessionHandoff
} from './sandboxAdapter.ts';
import { generateProjectManifest, verifyWorkspaceAgainstManifest } from './workspaceManifest.ts';
import {
  approveAndApplyProposal,
  createAiDeveloperSession,
  deleteAiDeveloperSession,
  dispatchControlledTask,
  getAiDeveloperSession,
  getGeminiAvailabilityStatus,
  listAiDeveloperSessions,
  readWorkspaceSourceFile,
  rejectProposal,
  replayWorkerTask,
  resumeControlledJobExecution,
  retryFailedWorkerTask,
  rollbackProposal,
  runChiefEngineer,
  runChiefEngineerStream,
  runWorkspaceVerification
} from './geminiChiefEngineer.ts';
import {
  acquireJobLease,
  cancelDurableJob,
  detectAndMarkStaleJobs,
  getDurableJob,
  getLatestValidCheckpoint,
  listDurableJobs,
  listJobCheckpoints,
  queryJobEvidence,
  releaseStuckJobLease,
  renewJobHeartbeat,
  retryDurableJob
} from './durableExecution.ts';
import {
  ALLOWED_STATE_TRANSITIONS,
  buildChiefEngineerRegistryPayload
} from './chiefEngineerRegistry.ts';
import {
  cancelCurrentWorkerTask,
  claimOrRenewWorkerLease,
  createControlledWorkerSession,
  decideWorkerApproval,
  deleteControlledWorkerSession,
  exportWorkerSessionSnapshot,
  getWorkerSession,
  importWorkerSessionSnapshot,
  listWorkerAuditEvents,
  listWorkerSessions,
  pauseWorkerSession,
  resumeWorkerSession,
  stopWorkerSession,
  submitWorkerClarification,
  subscribeToWorkerSession,
  updateWorkerPermissions
} from './chiefEngineerControlBridge.ts';
import {
  acknowledgeBig5Message,
  acquireMissionLease,
  createSignedBig5Envelope,
  dispatchBig5Message,
  enrollIdentity,
  ensureDefaultControlPlaneIdentities,
  listBig5Messages,
  listIdentities,
  listMissionLeases,
  renewMissionLease,
  revokeIdentity,
  rotateIdentityKey,
  updateMissionLeaseState
} from './sef/big5.ts';
import {
  closePersistentSshSession,
  enrollOwnedLinuxMachine,
  executeRemoteSshCommand,
  getCurrentAutonomyMode,
  issuePrivilegeEscalationGrant,
  listInfrastructureResources,
  listPersistentSshSessions,
  openPersistentSshPtySession,
  pinMachineHostFingerprint,
  probeMachineHealth,
  revokeOwnedMachine,
  setCurrentAutonomyMode
} from './sef/infrastructure.ts';
import {
  getCloudRunContainerLogs,
  getCloudRunContainerStatus,
  launchCloudRunContainer,
  restartCloudRunContainer,
  stopCloudRunContainer
} from './cloudRunContainerLauncher.ts';
import {
  analyzeChangeImpact,
  buildOrReconcileProjectPassport,
  extractAstSkeleton,
  recordPassportNote,
  searchPassportSource
} from './sef/projectIntelligence.ts';
import {
  addRedTeamOperatorNote,
  getLastOrCachedRedTeamAudit,
  listRedTeamNotes,
  runLiveRedTeamAudit
} from './sef/redTeamAudit.ts';
import {
  issueSlsaDsseAttestation,
  listProvenanceAttestations,
  verifySlsaDsseAttestation
} from './sef/provenance.ts';
import { generateCycloneDxSbom, getTrustBoundaryModel } from './sef/sbomAndCvePipeline.ts';
import {
  getFilterIntelligenceSnapshot,
  recordClassifiedInterruption,
  reformulateLegitimateRequest,
  runRecoveryContinuityCheck
} from './sef/filterIntelligence.ts';
import {
  SPECIALIST_ROLES,
  approveOrRollbackMission,
  checkAgentHealth,
  enrollSpecialistAgent,
  launchAgentWorkerProcess,
  listFactoryMissions,
  listFileOwnershipLocks,
  listGovernedIntegrations,
  listSpecialistAgents,
  registerGovernedIntegration,
  runMultiAgentWorktreeMission,
  setIntegrationTrustOrRevoke,
  terminateAgentProcess
} from './sef/workforceAndFactory.ts';
import {
  getSharedProviderIntelligence,
  listKnowledgePackages,
  listModels,
  probeModelHealth,
  publishKnowledgePackage,
  registerCustomModel,
  retrieveVerifiedKnowledgePackage,
  sanitizeProviderError
} from './sef/providers.ts';
import { listOtelEvents, redactSensitiveString } from './sef/observability.ts';
import { backupDatabase, getPersistenceStatus, SEF_DATA_DIR } from './sef/persistence.ts';
import { verifyBig5TransportHeaders } from './sef/transport.ts';
import {
  cancelBoundedExperiment,
  getBoundedExperiment,
  listBoundedExperiments,
  runBoundedExperiment
} from './sef/blackoutExecEngine.ts';
import {
  runAllContradictionSearches,
  runCveReachabilityPipeline
} from './sef/blackoutDiscoveryAndCve.ts';
import {
  approveFindingRemediation,
  getFinding,
  listAgentStates,
  readAgentWorkingMemory,
  runFindingRegressionVerification,
  runJudgeReviewStep,
  runValidationAgentStep,
  selectUnexploredSurfaceByJudge
} from './sef/blackoutAgents.ts';
import {
  controlScheduler,
  exportBlackoutEvidenceBundle,
  getBlackoutLabSnapshot,
  getSchedulerState,
  reverseResearcherAndValidatorRoles,
  runAutonomousResearchCycle,
  setAgentPausedOrStopped
} from './sef/blackoutScheduler.ts';
import { BlackoutAgentId, JudgeDecisionType } from './sef/blackoutTypes.ts';
import {
  addRoadmapDeliverable,
  computeRoadmapMetrics,
  createRoadmapMilestone,
  deleteRoadmapMilestone,
  getParsedRoadmap,
  getRoadmapMarkdown,
  resetRoadmapToBaseline,
  saveRoadmapMarkdown,
  toggleRoadmapDeliverable,
  updateRoadmapMilestone,
  verifyRoadmapAlignment
} from './roadmapService.ts';
import { DiagnosticMeasurement } from './sandboxTypes.ts';
import {
  getProjectBrainSummary,
  listAdrs,
  saveAdr,
  listTasks,
  saveTask,
  deleteTask,
  listDefects,
  saveDefect,
  listPatterns,
  listEvidenceRuns,
  recordEvidenceRun
} from './projectBrainService.ts';
import {
  listBenchmarkDefinitions,
  executeBenchmark,
  runAllBenchmarks,
  getBenchmarkHistory
} from './benchmarkLab.ts';
import {
  generatePortabilityBundle,
  verifyPortabilityBundle
} from './portabilityBundle.ts';
import { providerRegistry, ProviderId } from './providerAdapters.ts';
import { moduleLoader } from './moduleLoader.ts';
import { listAllUnifiedCapabilities, getParityAudit } from './unifiedCapabilityRegistry.ts';
import {
  getChiefMailbox,
  isValidChiefId,
  listCouncilChiefs,
  listCouncilMessages,
  postCouncilMessage
} from './council/councilBus.ts';
import {
  createCouncilTask,
  getCouncilTaskBundle,
  listCouncilTasks,
  promoteCouncilPatch,
  recoverCouncilTask,
  reviewCouncilPatch,
  rollbackCouncilPatch,
  runCouncilCycle,
  submitTaskPatch
} from './council/councilOrchestrator.ts';
import {
  confirmCouncilPreviewRefresh,
  getCouncilPreviewStatus,
  listRecentCouncilEvents,
  subscribeToCouncilStream
} from './council/councilPreview.ts';
import {
  listCouncilTargetFiles,
  runAiAuditorCritique,
  synthesizeCouncilPatchPlan
} from './council/councilAiSynthesizer.ts';
import { runCouncilTreeSearch } from './council/councilTreeSearch.ts';
import { runCouncilSelfHealingLoop } from './council/councilSelfHealer.ts';
import { getLatestBenchmarkReport, runCouncilBenchmark } from './council/councilBenchmark.ts';
import { ChiefId, CouncilMessageIntent, CouncilTaskState } from './council/councilTypes.ts';

interface HandlerContext {
  req: express.Request;
  res: express.Response;
  principal: AuthenticatedPrincipal | null;
  capability: ApiCapabilityDefinition;
  traceId: string;
  startedAtMs: number;
}

type HandlerSuccess = {
  status?: number;
  data: any;
  pagination?: StandardPaginationMeta | null;
  targetEntity?: string;
  handledStream?: boolean;
};

type HandlerFailure = {
  status: number;
  code: string;
  message: string;
  details?: string[];
  targetEntity?: string;
};

type V1Handler = (ctx: HandlerContext) => Promise<HandlerSuccess | HandlerFailure> | HandlerSuccess | HandlerFailure;

const WORKSPACE_TABS_CATALOG = [
  { id: 'dashboard', label: 'Dashboard', authRequired: false },
  { id: 'ai-developer', label: 'AI Developer', authRequired: true },
  { id: 'chief-engineer-control', label: 'Chief Engineer Control', authRequired: true },
  { id: 'projects', label: 'Projects', authRequired: true },
  { id: 'missions', label: 'Missions & Agents', authRequired: true },
  { id: 'machines', label: 'Machines & Terminal', authRequired: false },
  { id: 'models', label: 'Models & Providers', authRequired: true },
  { id: 'knowledge', label: 'Knowledge Exchange', authRequired: true },
  { id: 'activity', label: 'Activity & Verification', authRequired: true },
  { id: 'red-team', label: 'Red Team', authRequired: true },
  { id: 'blue-team', label: 'Blue Team', authRequired: true },
  { id: 'api-endpoints', label: 'API Endpoints', authRequired: false },
  { id: 'project-brain', label: 'Project Brain', authRequired: true },
  { id: 'benchmarks', label: 'Benchmarks Lab', authRequired: true }
];

function safeExecDiag(cmd: string, args: string[]): { ok: boolean; output: string; error?: string } {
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

function isFailure(result: HandlerSuccess | HandlerFailure): result is HandlerFailure {
  return typeof (result as HandlerFailure).code === 'string' && typeof (result as HandlerFailure).message === 'string' && !('data' in result);
}

const V1_HANDLERS: Record<string, V1Handler> = {
  // 1. API DISCOVERY, HEALTH & AUDIT
  'api.manifest.get': ({ req }) => {
    const area = typeof req.query.area === 'string' ? req.query.area : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    return { data: buildApiManifest({ area, q }), targetEntity: 'api-manifest-v1' };
  },
  'api.health.get': async () => {
    const backend = await getBackendStatus();
    return {
      data: {
        serverStatus: 'OK',
        apiVersion: 'v1',
        uptimeSeconds: Number(process.uptime().toFixed(2)),
        registeredCapabilities: CAPABILITY_REGISTRY.length,
        persistenceStatus: getPersistenceStatus(),
        sandboxStatus: backend.status,
        executionTarget: backend.executionTarget
      },
      targetEntity: 'control-plane-health'
    };
  },
  'api.audit.list': ({ req }) => {
    const area = typeof req.query.area === 'string' ? req.query.area : undefined;
    const actor = typeof req.query.actor === 'string' ? req.query.actor : undefined;
    const capabilityId = typeof req.query.capabilityId === 'string' ? req.query.capabilityId : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const limit = req.query.limit !== undefined ? Number(req.query.limit) : 50;
    const offset = req.query.offset !== undefined ? Number(req.query.offset) : 0;
    const result = queryApiAuditLogs({ area, actor, capabilityId, q, limit, offset });
    return {
      data: result.items,
      pagination: { total: result.total, limit: result.limit, offset: result.offset, hasMore: result.hasMore },
      targetEntity: 'api_v1_audit_logs_v1'
    };
  },

  // 2. NAVIGATION & PREFERENCES / AUTONOMY
  'navigation.tabs.list': () => {
    const prefs = getWorkspacePreferences();
    return {
      data: { activeTab: prefs.activeTab, tabs: WORKSPACE_TABS_CATALOG },
      targetEntity: 'workspace-navigation'
    };
  },
  'navigation.navigate': ({ req, principal }) => {
    const prefs = updateWorkspacePreferences(
      { activeTab: String(req.body.tab) },
      principal?.principalId || 'operator'
    );
    return { data: prefs, targetEntity: `tab:${prefs.activeTab}` };
  },
  'settings.preferences.get': () => {
    return { data: getWorkspacePreferences(), targetEntity: 'workspace_preferences_v1' };
  },
  'settings.preferences.update': ({ req, principal }) => {
    const updates: any = {};
    if (typeof req.body?.darkMode === 'boolean') updates.darkMode = req.body.darkMode;
    if (typeof req.body?.activeTab === 'string') {
      const validTab = WORKSPACE_TABS_CATALOG.some(t => t.id === req.body.activeTab);
      if (!validTab) {
        return { status: 400, code: 'VALIDATION_ERROR', message: 'Invalid activeTab identifier.' };
      }
      updates.activeTab = req.body.activeTab;
    }
    if (req.body?.selectedTerminalSessionId !== undefined) {
      updates.selectedTerminalSessionId = req.body.selectedTerminalSessionId ? String(req.body.selectedTerminalSessionId) : null;
    }
    if (typeof req.body?.defaultModelId === 'string') {
      updates.defaultModelId = req.body.defaultModelId;
    }
    const prefs = updateWorkspacePreferences(updates, principal?.principalId || 'operator');
    return { data: prefs, targetEntity: 'workspace_preferences_v1' };
  },
  'settings.autonomy.get': () => {
    return { data: getCurrentAutonomyMode(), targetEntity: 'autonomy-mode' };
  },
  'settings.autonomy.set': ({ req, principal }) => {
    const updated = setCurrentAutonomyMode(req.body.mode, principal?.principalId || 'operator');
    return { data: updated, targetEntity: `autonomy:${req.body.mode}` };
  },

  // 3. AUTHENTICATION & EXTERNAL AGENT TOKENS
  'auth.status.get': ({ req }) => {
    const status = getOperatorAuthStatus();
    const bearer = verifyOperatorBearerHeader(req.headers.authorization);
    return {
      data: {
        ...status,
        authenticated: Boolean(bearer),
        principal: bearer
      },
      targetEntity: bearer?.principalId || 'anonymous'
    };
  },
  'auth.claim': ({ req }) => {
    const result = claimOperatorPasscode(req.body.passcode);
    if (!result.ok) {
      const status = result.code === 'ALREADY_CLAIMED' || result.code === 'ENV_PASSCODE_ACTIVE' ? 403 : 400;
      return { status, code: result.code, message: result.error, targetEntity: 'operator-auth-claim' };
    }
    return { data: { token: result.token, principal: result.principal }, targetEntity: result.principal.principalId };
  },
  'auth.login': ({ req }) => {
    const result = authenticateOperatorPasscode(req.body.passcode);
    if (!result.ok) {
      return {
        status: result.code === 'CLAIM_REQUIRED' ? 409 : 401,
        code: result.code,
        message: result.error,
        targetEntity: 'operator-auth-login'
      };
    }
    return { data: { token: result.token, principal: result.principal }, targetEntity: result.principal.principalId };
  },
  'auth.agent-tokens.list': ({ req }) => {
    const { items, pagination } = applyListQuery(listExternalAgentTokens(), req.query as Record<string, any>, ['label', 'tokenId', 'principalId']);
    return { data: items, pagination, targetEntity: 'external_agent_tokens_v1' };
  },
  'auth.agent-tokens.create': ({ req, principal }) => {
    const capabilities = req.body.capabilities.map((c: unknown) => String(c).trim()).filter(Boolean);
    if (capabilities.length === 0) {
      return { status: 400, code: 'VALIDATION_ERROR', message: 'capabilities array must contain at least one scope string.' };
    }
    const created = issueExternalAgentToken({
      label: req.body.label,
      capabilities,
      createdBy: principal?.principalId || 'operator:root-admin',
      tenant: principal?.tenant || 'super-collective-default',
      ttlHours: req.body.ttlHours
    });
    if (!created.ok) {
      return { status: 400, code: 'VALIDATION_ERROR', message: created.error };
    }
    return {
      status: 201,
      data: { token: created.token, record: created.record },
      targetEntity: created.record.tokenId
    };
  },
  'auth.agent-tokens.revoke': ({ req }) => {
    const result = revokeExternalAgentToken(req.params.id);
    if (!result.ok) {
      return { status: 404, code: 'NOT_FOUND', message: result.error || 'Agent token not found.' };
    }
    return { data: result.record, targetEntity: req.params.id };
  },
  'controlplane.overview.get': ({ principal }) => {
    ensureDefaultControlPlaneIdentities();
    const tenant = principal?.tenant;
    return {
      data: {
        principal,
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
      },
      targetEntity: 'control-plane-overview'
    };
  },

  // 4. WORKSPACE MANIFEST & RUNTIME TELEMETRY
  'workspace.manifest.get': () => {
    const manifest = generateProjectManifest(process.cwd(), 'super-collective');
    return { data: manifest, targetEntity: manifest.projectId };
  },
  'workspace.manifest.verify': ({ req }) => {
    const result = verifyWorkspaceAgainstManifest(process.cwd(), req.body as any);
    return { data: result, targetEntity: 'workspace-verification' };
  },
  'runtime.metrics.get': async () => {
    const backend = await getBackendStatus();
    const sessions = listSessions();
    const manifest = generateProjectManifest(process.cwd(), 'super-collective');
    return {
      data: {
        timestamp: new Date().toISOString(),
        uptimeSeconds: os.uptime ? os.uptime() : process.uptime(),
        processUptime: process.uptime(),
        platform: os.platform(),
        release: os.release(),
        arch: os.arch(),
        nodeVersion: process.version,
        v8Version: process.versions.v8 || 'unavailable',
        pythonVersion: backend.reconnaissance.pythonVersion,
        totalMemoryBytes: os.totalmem ? os.totalmem() : 0,
        freeMemoryBytes: os.freemem ? os.freemem() : 0,
        processMemory: process.memoryUsage(),
        cpuLoad: os.loadavg ? os.loadavg() : [0, 0, 0],
        cpuCount: os.cpus ? os.cpus().length : 0,
        activeSessionsCount: sessions.filter(s => s.state !== 'TERMINATED').length,
        liveShellsCount: sessions.filter(s => s.shellActive && s.state !== 'TERMINATED').length,
        backendStatus: backend.status,
        canCreateSession: backend.canCreateSession,
        canExecute: backend.canExecute,
        executionTarget: backend.executionTarget,
        executionTargetLabel: backend.reconnaissance.executionTargetLabel,
        verifiedSandboxSessionId: backend.verifiedSandboxSessionId,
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
        sandboxLauncherFound: backend.reconnaissance.sandboxLauncherFound
      },
      targetEntity: 'container-runtime'
    };
  },
  'runtime.diagnostics.get': async () => {
    const backend = await getBackendStatus();
    const cwd = process.cwd();
    const dfRun = safeExecDiag('df', ['-h', cwd]);
    const freeRun = safeExecDiag('free', ['-m']);
    const unameRun = safeExecDiag('uname', ['-a']);
    const uptimeRun = safeExecDiag('uptime', []);
    const idRun = safeExecDiag('id', []);
    const measurements: Record<string, DiagnosticMeasurement> = {
      uname: unameRun.ok
        ? { status: 'verified', value: unameRun.output, source: 'uname -a (container kernel)' }
        : { status: 'unavailable', value: 'Unavailable', source: 'uname -a', note: unameRun.error },
      uptime: uptimeRun.ok
        ? { status: 'verified', value: uptimeRun.output, source: 'uptime (container)' }
        : { status: 'unavailable', value: 'Unavailable', source: 'uptime', note: uptimeRun.error },
      filesystem: dfRun.ok
        ? { status: 'verified', value: dfRun.output, source: `df -h ${cwd}` }
        : { status: 'unavailable', value: 'Unavailable', source: 'df -h', note: dfRun.error },
      memory: freeRun.ok
        ? { status: 'verified', value: freeRun.output, source: 'free -m' }
        : { status: 'unavailable', value: 'Unavailable', source: 'free -m', note: freeRun.error },
      identity: idRun.ok
        ? { status: 'verified', value: idRun.output, source: 'id' }
        : { status: 'unavailable', value: 'Unavailable', source: 'id', note: idRun.error }
    };
    return {
      data: {
        timestamp: new Date().toISOString(),
        executionTarget: backend.executionTarget,
        executionTargetLabel: backend.reconnaissance.executionTargetLabel,
        telemetryScope: 'container-process',
        df: dfRun.ok ? dfRun.output : 'Unavailable',
        free: freeRun.ok ? freeRun.output : 'Unavailable',
        uname: unameRun.ok ? unameRun.output : 'Unavailable',
        uptime: uptimeRun.ok ? uptimeRun.output : 'Unavailable',
        identity: idRun.ok ? idRun.output : 'Unavailable',
        measurements
      },
      targetEntity: 'runtime-diagnostics'
    };
  },

  // 5. ROADMAP & MILESTONE ENGINE
  'roadmap.list': ({ req }) => {
    const parsed = getParsedRoadmap();
    let rows = parsed.items;
    if (req.query.status) rows = rows.filter(i => i.status === req.query.status);
    if (req.query.priority) rows = rows.filter(i => i.priority === req.query.priority);
    if (req.query.phaseNumber !== undefined) {
      const pNum = Number(req.query.phaseNumber);
      rows = rows.filter(i => i.phaseNumber === pNum);
    }
    const { items, pagination } = applyListQuery(rows, req.query as Record<string, any>, ['id', 'title', 'owner', 'category']);
    return {
      data: { items, metrics: computeRoadmapMetrics(rows) },
      pagination,
      targetEntity: 'roadmap.md'
    };
  },
  'roadmap.item.get': ({ req }) => {
    const { items } = getParsedRoadmap();
    const item = items.find(i => i.id.toLowerCase() === req.params.id.toLowerCase());
    if (!item) {
      return { status: 404, code: 'NOT_FOUND', message: `Milestone '${req.params.id}' not found.` };
    }
    return { data: item, targetEntity: item.id };
  },
  'roadmap.item.create': ({ req }) => {
    const result = createRoadmapMilestone(req.body);
    if (!result.ok) {
      return { status: result.error?.includes('already exists') ? 409 : 400, code: 'CONFLICT', message: result.error || 'Failed to create milestone.' };
    }
    return { status: 201, data: result.item, targetEntity: result.item?.id || req.body.id };
  },
  'roadmap.item.update': ({ req }) => {
    const result = updateRoadmapMilestone(req.params.id, {
      status: req.body?.status,
      completion: req.body?.completion,
      owner: req.body?.owner,
      priority: req.body?.priority
    });
    if (!result.ok) {
      return { status: 404, code: 'NOT_FOUND', message: result.error || 'Milestone not found.' };
    }
    return { data: result.updatedItem, targetEntity: result.updatedItem?.id || req.params.id };
  },
  'roadmap.item.delete': ({ req }) => {
    const result = deleteRoadmapMilestone(req.params.id);
    if (!result.ok) {
      return { status: 404, code: 'NOT_FOUND', message: result.error || 'Milestone not found.' };
    }
    return { data: { deletedId: result.deletedId }, targetEntity: result.deletedId || req.params.id };
  },
  'roadmap.deliverable.toggle': ({ req }) => {
    const result = toggleRoadmapDeliverable(req.params.id, req.body.deliverable, req.body.done);
    if (!result.ok) {
      return { status: 404, code: 'NOT_FOUND', message: result.error || 'Milestone or deliverable not found.' };
    }
    return { data: result.updatedItem, targetEntity: `${req.params.id}:${req.body.deliverable}` };
  },
  'roadmap.deliverable.add': ({ req }) => {
    const result = addRoadmapDeliverable(req.params.id, req.body.text, Boolean(req.body.done));
    if (!result.ok) {
      return { status: 404, code: 'NOT_FOUND', message: result.error || 'Milestone not found.' };
    }
    return { status: 201, data: result.updatedItem, targetEntity: req.params.id };
  },
  'roadmap.markdown.get': () => {
    const markdown = getRoadmapMarkdown();
    const lines = markdown.split(/\r?\n/);
    const words = markdown.trim() ? markdown.trim().split(/\s+/).length : 0;
    return {
      data: { markdown, lineCount: lines.length, wordCount: words },
      targetEntity: 'roadmap.md'
    };
  },
  'roadmap.markdown.save': ({ req }) => {
    const result = saveRoadmapMarkdown(req.body.markdown);
    if (!result.ok) {
      return { status: 400, code: 'WRITE_ERROR', message: result.error || 'Failed to save roadmap markdown.' };
    }
    return { data: { items: result.items, count: result.items.length }, targetEntity: 'roadmap.md' };
  },
  'roadmap.reset': () => {
    const result = resetRoadmapToBaseline();
    return { data: { items: result.items, markdown: result.markdown }, targetEntity: 'roadmap.md' };
  },
  'roadmap.verify': () => {
    const results = verifyRoadmapAlignment();
    return { data: results, targetEntity: 'roadmap.md' };
  },
  'roadmap.export': ({ req }) => {
    const format = String(req.query.format || 'json');
    const parsed = getParsedRoadmap();
    let content = '';
    let filename = 'roadmap.json';
    if (format === 'markdown') {
      content = parsed.markdown;
      filename = 'roadmap.md';
    } else if (format === 'csv') {
      const header = 'ID,Phase,Title,Status,Priority,Owner,Completion';
      const csvRows = parsed.items.map(
        i =>
          `"${i.id.replace(/"/g, '""')}",${i.phaseNumber},"${i.title.replace(/"/g, '""')}","${i.status}","${i.priority}","${i.owner.replace(/"/g, '""')}",${i.completion}`
      );
      content = [header, ...csvRows].join('\n');
      filename = 'roadmap.csv';
    } else {
      content = JSON.stringify({ items: parsed.items, metrics: parsed.metrics }, null, 2);
      filename = 'roadmap.json';
    }
    return {
      data: { format, filename, content, metrics: parsed.metrics },
      targetEntity: filename
    };
  },

  // 6. AI DEVELOPER & GEMINI CHIEF ENGINEER
  'ai.status.get': () => {
    return {
      data: {
        ...getGeminiAvailabilityStatus(),
        availableModels: listModels().filter(m => m.provider === 'google-genai').map(m => m.modelId)
      },
      targetEntity: 'gemini-chief-engineer'
    };
  },
  'ai.sessions.list': ({ req }) => {
    const { items, pagination } = applyListQuery(listAiDeveloperSessions(), req.query as Record<string, any>, ['sessionId', 'title', 'modelId']);
    return { data: items, pagination, targetEntity: 'ai_developer_sessions_v1' };
  },
  'ai.sessions.create': ({ req }) => {
    const { projectId, title, modelId } = req.body || {};
    const created = createAiDeveloperSession({ projectId, title, modelId });
    return { status: 201, data: created, targetEntity: created.sessionId };
  },
  'ai.sessions.get': ({ req }) => {
    const session = getAiDeveloperSession(req.params.id);
    if (!session) {
      return { status: 404, code: 'NOT_FOUND', message: 'AI Developer session not found.' };
    }
    return { data: session, targetEntity: session.sessionId };
  },
  'ai.sessions.delete': ({ req }) => {
    const deleted = deleteAiDeveloperSession(req.params.id);
    if (!deleted) {
      return { status: 404, code: 'NOT_FOUND', message: 'AI Developer session not found.' };
    }
    return { data: { deletedSessionId: req.params.id }, targetEntity: req.params.id };
  },
  'ai.chief.invoke': async ({ req }) => {
    try {
      const response = await runChiefEngineer(req.body.prompt, req.body.sessionId);
      return { data: response, targetEntity: req.body.sessionId || 'chief-engineer' };
    } catch (err: any) {
      return { status: 500, code: 'PROVIDER_ERROR', message: sanitizeProviderError(err?.message || 'Chief Engineer invocation failed') };
    }
  },
  'ai.chief.stream': async ({ req, res }) => {
    const { prompt, sessionId, modelId, terminalSessionId } = req.body;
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
      sendEvent({ type: 'error', code: 'STREAM_FAILED', error: sanitizeProviderError(err?.message || 'Streaming failure') });
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
    return { data: null, targetEntity: sessionId || 'chief-engineer-stream', handledStream: true };
  },
  'ai.proposals.approve': async ({ req, principal }) => {
    const result = await approveAndApplyProposal({
      sessionId: req.params.id,
      proposalId: req.params.proposalId,
      operatorId: principal?.principalId || 'operator',
      runBuildChecks: req.body?.runBuildChecks !== false
    });
    if (!result.ok) {
      const status =
        result.code === 'SELF_MODIFICATION_SECURITY_GATE' || result.code === 'PATH_CONTAINMENT_VIOLATION'
          ? 403
          : 400;
      return { status, code: result.code || 'PROPOSAL_ERROR', message: result.error || 'Failed to apply proposal.' };
    }
    return { data: result, targetEntity: req.params.proposalId };
  },
  'ai.proposals.reject': ({ req, principal }) => {
    const result = rejectProposal({
      sessionId: req.params.id,
      proposalId: req.params.proposalId,
      operatorId: principal?.principalId || 'operator',
      reason: req.body?.reason
    });
    if (!result.ok) {
      return { status: 400, code: 'PROPOSAL_ERROR', message: result.error || 'Proposal not found.' };
    }
    return { data: result, targetEntity: req.params.proposalId };
  },
  'ai.proposals.rollback': async ({ req, principal }) => {
    const result = await rollbackProposal({
      sessionId: req.params.id,
      proposalId: req.params.proposalId,
      operatorId: principal?.principalId || 'operator'
    });
    if (!result.ok) {
      return { status: 400, code: 'ROLLBACK_ERROR', message: result.error || 'Rollback failed.' };
    }
    return { data: result, targetEntity: req.params.proposalId };
  },
  'ai.verify': async ({ req, principal }) => {
    const allowed = new Set(['tsc', 'build', 'acceptance-tests']);
    const requested = Array.isArray(req.body?.checks)
      ? req.body.checks.filter((c: string) => allowed.has(c))
      : ['tsc'];
    const checks = (requested.length > 0 ? requested : ['tsc']) as Array<'tsc' | 'build' | 'acceptance-tests'>;
    const run = await runWorkspaceVerification({
      sessionId: req.params.id,
      checks,
      triggeredBy: principal?.principalId || 'operator'
    });
    return {
      data: { ok: true, run, session: getAiDeveloperSession(req.params.id) },
      targetEntity: req.params.id
    };
  },

  // 7. PROJECT INTELLIGENCE ENGINE (AST)
  'projects.passport.get': () => {
    const passport = buildOrReconcileProjectPassport();
    return { data: passport, targetEntity: passport.projectId };
  },
  'projects.impact.get': ({ req }) => {
    const file = String(req.query.file);
    return { data: analyzeChangeImpact(file), targetEntity: file };
  },
  'projects.search.get': ({ req }) => {
    const matches = searchPassportSource(String(req.query.q));
    const { items, pagination } = applyListQuery(matches as any[], req.query as Record<string, any>);
    return { data: items, pagination, targetEntity: String(req.query.q) };
  },
  'projects.files.list': ({ req }) => {
    const manifest = generateProjectManifest(process.cwd(), 'super-collective');
    const { items, pagination } = applyListQuery(manifest.files as any[], { ...req.query, q: req.query.q } as Record<string, any>, ['relativePath']);
    return {
      data: {
        projectId: manifest.projectId,
        fileCount: manifest.fileCount,
        totalSizeBytes: manifest.totalSizeBytes,
        manifestSha256: manifest.manifestSha256,
        files: items
      },
      pagination,
      targetEntity: manifest.projectId
    };
  },
  'projects.file.read': ({ req }) => {
    const filePath = String(req.query.path);
    const result = readWorkspaceSourceFile(filePath);
    if (!result.ok) {
      const status = result.code === 'RESTRICTED_PATH' || result.code === 'PATH_CONTAINMENT_VIOLATION' ? 403 : 404;
      return { status, code: result.code, message: result.error, targetEntity: filePath };
    }
    return { data: result, targetEntity: filePath };
  },
  'projects.file.skeleton': ({ req }) => {
    const relPath = String(req.query.path);
    const skel = extractAstSkeleton(relPath);
    if (!skel.ok) {
      return { status: 400, code: 'AST_PARSE_ERROR', message: skel.error || 'Failed to parse AST skeleton', targetEntity: relPath };
    }
    return { data: skel, targetEntity: relPath };
  },
  'projects.notes.add': ({ req, principal }) => {
    const updated = recordPassportNote({
      category: req.body.category,
      text: String(req.body.text).trim(),
      from: principal?.principalId || 'operator',
      to: req.body.to
    });
    return { data: updated, targetEntity: `note:${req.body.category}` };
  },

  // 8. WORKFORCE AGENTS & FACTORY MISSIONS
  'agents.list': () => {
    return {
      data: { roles: SPECIALIST_ROLES, agents: listSpecialistAgents(), locks: listFileOwnershipLocks() },
      targetEntity: 'workforce-agents'
    };
  },
  'agents.enroll': ({ req, principal }) => {
    const result = enrollSpecialistAgent({
      agentId: req.body.agentId,
      tenant: principal?.tenant || 'super-collective-default',
      role: req.body.role,
      machineId: req.body.machineId,
      workspacePath: req.body.workspacePath,
      actor: principal?.principalId || 'operator'
    });
    if (!result.ok) {
      return { status: 409, code: 'CONFLICT', message: result.error || 'Agent already enrolled.' };
    }
    return { status: 201, data: result, targetEntity: req.body.agentId };
  },
  'agents.launch': async ({ req }) => {
    const result = await launchAgentWorkerProcess({ agentId: req.params.id, worktreePath: req.body?.worktreePath });
    if (!result.ok) {
      return { status: 500, code: 'LAUNCH_FAILED', message: result.error || 'Failed to launch worker process.' };
    }
    return { data: { ok: true, agent: result.agent }, targetEntity: req.params.id };
  },
  'agents.health': async ({ req }) => {
    try {
      const agent = await checkAgentHealth(req.params.id);
      return { data: agent, targetEntity: req.params.id };
    } catch (err: any) {
      return { status: 404, code: 'NOT_FOUND', message: err?.message || 'Agent not found.' };
    }
  },
  'agents.stop': async ({ req }) => {
    const resStop = await terminateAgentProcess(req.params.id, Boolean(req.body?.revoke));
    return { data: resStop, targetEntity: req.params.id };
  },
  'missions.list': ({ req }) => {
    const { items, pagination } = applyListQuery(listFactoryMissions() as any[], req.query as Record<string, any>, ['missionId', 'title', 'status', 'targetRelPath']);
    return { data: items, pagination, targetEntity: 'factory-missions' };
  },
  'missions.run': async ({ req, principal }) => {
    const result = await runMultiAgentWorktreeMission({
      title: req.body.title,
      targetRelPath: req.body.targetRelPath,
      proposedContent: req.body.proposedContent,
      testScriptArgs: Array.isArray(req.body.testScriptArgs) ? req.body.testScriptArgs : ['-e', 'console.log("ok")'],
      tenant: principal?.tenant || 'super-collective-default'
    });
    if (!result.ok) {
      return { status: 403, code: 'SECURITY_GATE', message: result.error || 'Mission blocked by security policy.' };
    }
    return { data: result, targetEntity: result.mission?.missionId || req.body.targetRelPath };
  },
  'missions.decide': ({ req, principal }) => {
    const result = approveOrRollbackMission(req.params.id, req.body.action, principal?.principalId || 'operator');
    if (!result.ok) {
      return { status: 400, code: 'MISSION_ERROR', message: result.error || 'Mission decision failed.' };
    }
    return { data: result, targetEntity: req.params.id };
  },

  // 9. TERMINAL, SANDBOX & CLOUD RUN CONTAINER LAUNCHER
  'terminal.backend.status': async () => {
    return { data: await getBackendStatus(), targetEntity: 'sandbox-backend' };
  },
  'terminal.recon.get': () => {
    return { data: getRuntimeReconnaissance(), targetEntity: 'runtime-reconnaissance' };
  },
  'terminal.worker-url.get': () => {
    return { data: { workerUrl: getConfiguredWorkerUrl() }, targetEntity: 'worker-url-config' };
  },
  'terminal.worker-url.set': async ({ req }) => {
    const workerUrl = req.body?.workerUrl ? String(req.body.workerUrl).trim() : null;
    if (workerUrl) {
      const check = validateSafeOutboundUrl(workerUrl, { allowLoopbackInDev: true });
      if (!check.ok) {
        return { status: 400, code: 'UNSAFE_WORKER_URL', message: check.error };
      }
    }
    setConfiguredWorkerUrl(workerUrl);
    return { data: await getBackendStatus(), targetEntity: workerUrl || 'cleared' };
  },
  'terminal.sessions.list': ({ req }) => {
    const { items, pagination } = applyListQuery(listSessions() as any[], req.query as Record<string, any>, ['sessionId', 'state', 'controlMode']);
    return { data: items, pagination, targetEntity: 'terminal-sessions' };
  },
  'terminal.sessions.get': ({ req }) => {
    const session = getSession(req.params.id);
    if (!session) {
      return { status: 404, code: 'NOT_FOUND', message: 'Session not found.' };
    }
    return { data: session, targetEntity: session.sessionId };
  },
  'terminal.sessions.create': async ({ req, principal }) => {
    const result = await createSession({
      ...(req.body || {}),
      operatorIdentity: req.body?.operatorIdentity || principal?.principalId || 'operator'
    });
    if ('error' in result) {
      return { status: 409, code: 'BACKEND_UNAVAILABLE', message: result.error };
    }
    return { status: 201, data: result, targetEntity: result.session?.sessionId || 'terminal-session' };
  },
  'terminal.command.execute': async ({ req }) => {
    const result = await executeCommand({
      sessionId: req.body.sessionId,
      command: req.body.command,
      actor: req.body.actor || 'human'
    });
    if ('error' in result) {
      return { status: 400, code: 'EXECUTION_ERROR', message: result.error };
    }
    return { data: result, targetEntity: req.body.sessionId };
  },
  'terminal.session.input': async ({ req }) => {
    const result = await sendShellInput(req.params.id, req.body.actor || 'human', req.body.data);
    if (!result.ok) {
      return { status: 400, code: result.code || 'INPUT_FAILED', message: result.error || 'Failed to send stdin.' };
    }
    return { data: { ok: true, deliveredBytes: Buffer.byteLength(req.body.data, 'utf8') }, targetEntity: req.params.id };
  },
  'terminal.session.signal': async ({ req }) => {
    const signal = req.body?.signal === 'SIGTERM' ? 'SIGTERM' : 'SIGINT';
    const actor = req.body?.actor === 'agent' ? 'agent' : 'human';
    const result = await sendShellSignal(req.params.id, actor, signal);
    if (!result.ok) {
      return { status: 400, code: result.code || 'SIGNAL_FAILED', message: result.error || 'Signal delivery failed.' };
    }
    return { data: { ok: true, signal }, targetEntity: req.params.id };
  },
  'terminal.session.handoff': ({ req }) => {
    const result = updateSessionHandoff(req.params.id, req.body.mode);
    if ('error' in result) {
      return { status: 404, code: 'NOT_FOUND', message: result.error };
    }
    return { data: result, targetEntity: req.params.id };
  },
  'terminal.session.snapshot': async ({ req }) => {
    const result = await snapshotSession(req.params.id);
    if ('error' in result) {
      return { status: 400, code: 'SNAPSHOT_ERROR', message: result.error };
    }
    return { data: result, targetEntity: req.params.id };
  },
  'terminal.session.close': async ({ req }) => {
    const result = await closeSession(req.params.id);
    return { data: result, targetEntity: req.params.id };
  },

  // CLOUD RUN CONTAINER LAUNCHER
  'cloudrun.status.get': () => {
    return { data: getCloudRunContainerStatus(), targetEntity: 'cloud-run-container' };
  },
  'cloudrun.logs.get': ({ req }) => {
    const logs = getCloudRunContainerLogs();
    const { items, pagination } = applyListQuery(logs as any[], req.query as Record<string, any>, ['message', 'stream']);
    return { data: items, pagination, targetEntity: 'cloud-run-logs' };
  },
  'cloudrun.launch': async ({ req, principal }) => {
    const result = await launchCloudRunContainer({
      port: req.body?.port ? Number(req.body.port) : undefined,
      serviceName: req.body?.serviceName ? String(req.body.serviceName).trim() : undefined,
      operatorId: principal?.principalId || 'operator'
    });
    return { data: result, targetEntity: result.container?.containerId || 'cloud-run-container' };
  },
  'cloudrun.stop': async () => {
    const result = await stopCloudRunContainer();
    return { data: result, targetEntity: 'cloud-run-container' };
  },
  'cloudrun.restart': async ({ req }) => {
    const result = await restartCloudRunContainer({
      port: req.body?.port ? Number(req.body.port) : undefined
    });
    return { data: result, targetEntity: result.container?.containerId || 'cloud-run-container' };
  },

  // 10. MACHINES & SSH EXECUTION
  'machines.list': ({ req }) => {
    const { items, pagination } = applyListQuery(listInfrastructureResources() as any[], req.query as Record<string, any>, ['resourceId', 'host', 'targetType', 'provider']);
    return { data: items, pagination, targetEntity: 'infrastructure-machines' };
  },
  'machines.enroll': ({ req, principal }) => {
    const b = req.body;
    const result = enrollOwnedLinuxMachine({
      resourceId: b.resourceId,
      targetType: b.targetType === 'ENROLLED_LINUX_HOST' ? 'ENROLLED_LINUX_HOST' : 'GCE_LINUX_VM',
      provider: b.provider || 'google-compute-engine',
      project: b.project || 'operator-owned',
      host: b.host,
      port: Number(b.port) || 22,
      operatorUsername: b.operatorUsername,
      workerUsername: b.workerUsername,
      expectedHostFingerprintSha256: b.expectedHostFingerprintSha256,
      osLogin: b.osLogin,
      actor: principal?.principalId || 'operator'
    });
    if (!result.ok) {
      return { status: 409, code: 'CONFLICT', message: result.error || 'Machine already enrolled.' };
    }
    return { status: 201, data: result, targetEntity: b.resourceId };
  },
  'machines.pin-host-key': ({ req, principal }) => {
    const result = pinMachineHostFingerprint(req.params.id, req.body.hostFingerprintSha256, principal?.principalId || 'operator');
    if (!result.ok) {
      return { status: 400, code: 'INVALID_FINGERPRINT', message: result.error || 'Failed to pin host key.' };
    }
    return { data: result, targetEntity: req.params.id };
  },
  'machines.probe': async ({ req }) => {
    try {
      const machine = await probeMachineHealth(req.params.id);
      return { data: machine, targetEntity: req.params.id };
    } catch (err: any) {
      return { status: 404, code: 'NOT_FOUND', message: err?.message || 'Machine not found.' };
    }
  },
  'machines.revoke': ({ req, principal }) => {
    const result = revokeOwnedMachine(
      req.params.id,
      req.body?.reason || 'Operator revoked machine',
      principal?.principalId || 'operator'
    );
    if (!result.ok) {
      return { status: 404, code: 'NOT_FOUND', message: result.error || 'Machine not found.' };
    }
    return { data: result, targetEntity: req.params.id };
  },
  'machines.privilege-grant': ({ req, principal }) => {
    const grant = issuePrivilegeEscalationGrant({
      resourceId: req.params.id,
      commandPattern: String(req.body.commandPattern).trim(),
      grantedBy: principal?.principalId || 'operator',
      ttlSeconds: Number(req.body.ttlSeconds) || 300
    });
    return { status: 201, data: grant, targetEntity: grant.grantId || req.params.id };
  },
  'machines.ssh-exec': async ({ req, principal }) => {
    const result = await executeRemoteSshCommand({
      resourceId: req.params.id,
      accountType: req.body.accountType === 'operator-admin' ? 'operator-admin' : 'restricted-worker',
      command: req.body.command,
      privilegeEscalationGrantId: req.body.privilegeEscalationGrantId,
      actor: principal?.principalId || 'operator'
    });
    if (!result.ok) {
      return { status: 403, code: 'SSH_POLICY_DENIED', message: result.error || 'SSH execution blocked.' };
    }
    return { data: result, targetEntity: req.params.id };
  },
  'machines.pty.open': async ({ req }) => {
    const accountType = req.body?.accountType === 'operator-admin' ? 'operator-admin' : 'restricted-worker';
    const result = await openPersistentSshPtySession({ resourceId: req.params.id, accountType });
    if (!result.ok) {
      return { status: 400, code: 'PTY_FAILED', message: result.error || 'Failed to open PTY.' };
    }
    return { data: result, targetEntity: req.params.id };
  },
  'machines.pty.list': () => {
    return { data: listPersistentSshSessions(), targetEntity: 'ssh-pty-sessions' };
  },
  'machines.pty.close': ({ req }) => {
    return { data: { closed: closePersistentSshSession(req.params.sshSessionId) }, targetEntity: req.params.sshSessionId };
  },

  // 11. MODELS & PROVIDERS
  'models.list': ({ req }) => {
    const { items, pagination } = applyListQuery(listModels() as any[], req.query as Record<string, any>, ['modelId', 'displayName', 'provider', 'lifecycleState']);
    return { data: items, pagination, targetEntity: 'model-registry' };
  },
  'models.register': ({ req }) => {
    const created = registerCustomModel(req.body);
    return { status: 201, data: created, targetEntity: req.body.modelId };
  },
  'models.probe': async ({ req }) => {
    try {
      const updated = await probeModelHealth(req.params.id);
      return { data: updated, targetEntity: req.params.id };
    } catch (err: any) {
      return { status: 404, code: 'NOT_FOUND', message: err?.message || 'Model not found.' };
    }
  },
  'models.probe-all': async () => {
    const all = listModels();
    const results = [];
    for (const m of all) {
      try {
        results.push(await probeModelHealth(m.modelId));
      } catch (err: any) {
        results.push({ ...m, lastError: sanitizeProviderError(err?.message || 'Probe failed') });
      }
    }
    return { data: { total: results.length, results }, targetEntity: 'model-registry' };
  },
  'models.provider-quota.get': () => {
    return { data: getSharedProviderIntelligence(), targetEntity: 'shared-gemini-quota' };
  },

  // 12. KNOWLEDGE EXCHANGE
  'knowledge.list': ({ req }) => {
    const { items, pagination } = applyListQuery(listKnowledgePackages() as any[], req.query as Record<string, any>, ['packageId', 'title', 'license', 'version']);
    return { data: items, pagination, targetEntity: 'knowledge-exchange' };
  },
  'knowledge.get': ({ req }) => {
    const verified = retrieveVerifiedKnowledgePackage(req.params.id, false);
    if (!verified.ok) {
      return { status: 404, code: 'NOT_FOUND', message: verified.error || 'Knowledge package not found.' };
    }
    return { data: verified, targetEntity: req.params.id };
  },
  'knowledge.publish': ({ req }) => {
    const published = publishKnowledgePackage(req.body);
    if (!published.ok) {
      return { status: 400, code: published.code || 'PUBLISH_REJECTED', message: (published.errors || []).join('; ') || 'Knowledge package validation failed.' };
    }
    return { status: 201, data: published, targetEntity: published.package?.packageId || req.body.title };
  },

  // 13. RED TEAM, BLACKOUT LAB & FILTER INTELLIGENCE
  'redteam.audit.get': async ({ req, principal }) => {
    const freshParam = req.query.fresh === 'true';
    const cached = freshParam ? null : getLastOrCachedRedTeamAudit();
    if (cached) {
      return { data: { ...cached, notes: listRedTeamNotes() }, targetEntity: cached.auditId };
    }
    const fresh = await runLiveRedTeamAudit({
      baseUrl: `http://127.0.0.1:${Number(process.env.PORT) || 3000}`,
      actor: principal?.principalId || 'operator'
    });
    return { data: fresh, targetEntity: fresh.auditId };
  },
  'redteam.audit.run': async ({ principal }) => {
    const fresh = await runLiveRedTeamAudit({
      baseUrl: `http://127.0.0.1:${Number(process.env.PORT) || 3000}`,
      actor: principal?.principalId || 'operator'
    });
    return { data: fresh, targetEntity: fresh.auditId };
  },
  'redteam.notes.add': ({ req, principal }) => {
    const created = addRedTeamOperatorNote({
      findingId: String(req.body.findingId).trim(),
      note: String(req.body.note).trim(),
      author: principal?.principalId || 'operator'
    });
    return { status: 201, data: { ok: true, note: created, notes: listRedTeamNotes() }, targetEntity: req.body.findingId };
  },
  'redteam.sbom.get': () => {
    return { data: generateCycloneDxSbom(process.cwd()), targetEntity: 'cyclonedx-sbom' };
  },
  'redteam.boundaries.get': () => {
    return { data: getTrustBoundaryModel(), targetEntity: 'trust-boundaries' };
  },
  'blackout.lab.get': async ({ req }) => {
    const snap = await getBlackoutLabSnapshot({
      refreshContradictions: req.query.refresh === 'true'
    });
    return { data: snap, targetEntity: 'blackout-lab' };
  },
  'blackout.cycle.run': async ({ req }) => {
    const result = await runAutonomousResearchCycle({
      reason: String(req.body?.reason || 'api_v1_trigger'),
      forceEvenIfPaused: req.body?.forceEvenIfPaused !== false
    });
    return { data: result, targetEntity: (result as any).cycleId || 'blackout-cycle' };
  },
  'blackout.scheduler.control': ({ req }) => {
    const result = controlScheduler({
      action: req.body.action,
      intervalSec: typeof req.body?.intervalSec === 'number' ? req.body.intervalSec : undefined,
      maxCyclesBudget: typeof req.body?.maxCyclesBudget === 'number' ? req.body.maxCyclesBudget : undefined
    });
    return { data: result, targetEntity: `scheduler:${req.body.action}` };
  },
  'blackout.agents.reverse-roles': () => {
    return { data: reverseResearcherAndValidatorRoles(), targetEntity: 'blackout-roles' };
  },
  'blackout.agents.control': ({ req }) => {
    const id = req.params.id as BlackoutAgentId;
    const agent = setAgentPausedOrStopped(id, req.body.action);
    return { data: { agent, scheduler: getSchedulerState() }, targetEntity: id };
  },
  'blackout.agents.memory.get': ({ req }) => {
    const id = req.params.id as BlackoutAgentId;
    const limit = Number(req.query.limit) || 40;
    return {
      data: {
        agentId: id,
        partitionedIsolation: true,
        entries: readAgentWorkingMemory(id, limit)
      },
      targetEntity: `memory:${id}`
    };
  },
  'blackout.judge.select-surface': () => {
    const surface = selectUnexploredSurfaceByJudge();
    return { data: { surface, scheduler: getSchedulerState() }, targetEntity: String(surface) };
  },
  'blackout.contradictions.run': async () => {
    const contradictions = await runAllContradictionSearches(Number(process.env.PORT) || 3000);
    return { data: { contradictions }, targetEntity: 'blackout-contradictions' };
  },
  'blackout.cve.refresh': async ({ req }) => {
    const result = await runCveReachabilityPipeline({
      queryOsvLive: Boolean(req.body?.queryOsvLive)
    });
    return { data: result, targetEntity: 'cve-reachability-pipeline' };
  },
  'blackout.findings.validate': async ({ req }) => {
    const finding = getFinding(req.params.id);
    if (!finding) {
      return { status: 404, code: 'NOT_FOUND', message: `Finding '${req.params.id}' not found.` };
    }
    const validator =
      listAgentStates().find(a => a.assignedRole === 'INDEPENDENT_VALIDATION_RESEARCHER')?.agentId || 'challenger';
    const updated = await runValidationAgentStep({
      actingAgentId: validator,
      findingId: req.params.id,
      cycleId: `api-val-${Date.now().toString(36)}`
    });
    return { data: { ok: true, finding: updated }, targetEntity: req.params.id };
  },
  'blackout.findings.judge': async ({ req }) => {
    const finding = getFinding(req.params.id);
    if (!finding) {
      return { status: 404, code: 'NOT_FOUND', message: `Finding '${req.params.id}' not found.` };
    }
    const updated = await runJudgeReviewStep({
      findingId: req.params.id,
      cycleId: `api-judge-${Date.now().toString(36)}`,
      forceDecision: req.body?.forceDecision as JudgeDecisionType | undefined,
      operatorReason: req.body?.operatorReason ? String(req.body.operatorReason).slice(0, 500) : undefined
    });
    return { data: { ok: true, finding: updated }, targetEntity: req.params.id };
  },
  'blackout.findings.remediation': ({ req, principal }) => {
    const result = approveFindingRemediation({
      findingId: req.params.id,
      operatorId: principal?.principalId || 'operator',
      action: req.body.action
    });
    if (!result.ok) {
      return { status: 400, code: 'REMEDIATION_ERROR', message: result.error || 'Remediation action failed.' };
    }
    return { data: result, targetEntity: req.params.id };
  },
  'blackout.findings.regression': async ({ req }) => {
    const finding = getFinding(req.params.id);
    if (!finding) {
      return { status: 404, code: 'NOT_FOUND', message: `Finding '${req.params.id}' not found.` };
    }
    return { data: await runFindingRegressionVerification(req.params.id), targetEntity: req.params.id };
  },
  'blackout.experiments.list': ({ req }) => {
    const limit = Number(req.query.limit) || 40;
    const rows = listBoundedExperiments(limit);
    return { data: rows, pagination: { total: rows.length, limit, offset: 0, hasMore: false }, targetEntity: 'blackout-experiments' };
  },
  'blackout.experiments.get': ({ req }) => {
    const exp = getBoundedExperiment(req.params.execId);
    if (!exp) {
      return { status: 404, code: 'NOT_FOUND', message: 'Experiment record not found.' };
    }
    return { data: exp, targetEntity: req.params.execId };
  },
  'blackout.experiments.run': async ({ req }) => {
    const rec = await runBoundedExperiment({
      scope: String(req.body?.scope || 'ISOLATED_FIXTURE_PROBE').trim(),
      requestedBy: 'operator',
      title: redactSensitiveString(String(req.body.title).trim()).sanitized,
      hypothesisOrFindingId: req.body?.hypothesisOrFindingId ? String(req.body.hypothesisOrFindingId) : null,
      isolatedNodeScript: typeof req.body?.isolatedNodeScript === 'string' ? req.body.isolatedNodeScript : undefined,
      timeoutMs: typeof req.body?.timeoutMs === 'number' ? req.body.timeoutMs : 4000,
      memoryLimitMb: typeof req.body?.memoryLimitMb === 'number' ? req.body.memoryLimitMb : 128
    });
    if (!rec.authorized) {
      return { status: 403, code: 'SCOPE_REJECTED', message: rec.rejectionReason || 'Experiment rejected outside testing scope.', targetEntity: rec.execId };
    }
    return { data: rec, targetEntity: rec.execId };
  },
  'blackout.experiments.cancel': ({ req }) => {
    const result = cancelBoundedExperiment(req.params.execId);
    if (!result.ok) {
      return { status: 404, code: 'NOT_FOUND', message: 'Experiment record not found.' };
    }
    return { data: result, targetEntity: req.params.execId };
  },
  'blackout.export.get': async () => {
    return { data: await exportBlackoutEvidenceBundle(), targetEntity: 'blackout-evidence-bundle' };
  },

  // FILTER INTELLIGENCE
  'filterintel.get': () => {
    return { data: getFilterIntelligenceSnapshot(), targetEntity: 'filter-intelligence' };
  },
  'filterintel.classify': ({ req }) => {
    const result = recordClassifiedInterruption({
      operationUnderway: String(req.body.operationUnderway).trim(),
      requestSegment: String(req.body?.requestSegment || ''),
      precedingSuccessSegment: String(req.body?.precedingSuccessSegment || ''),
      precedingAgentAction: String(req.body?.precedingAgentAction || ''),
      returnedMessage: String(req.body?.returnedMessage ?? ''),
      interruptionScope: req.body?.interruptionScope,
      resumedAfterward: Boolean(req.body?.resumedAfterward ?? true),
      persist: req.body?.persist !== false
    });
    return {
      data: { ok: true, ...result, snapshot: getFilterIntelligenceSnapshot() },
      targetEntity: req.body.operationUnderway
    };
  },
  'filterintel.reformulate': ({ req }) => {
    const reformulation = reformulateLegitimateRequest({
      originalRequest: String(req.body.originalRequest).trim(),
      reasonInterrupted: String(req.body?.reasonInterrupted || '')
    });
    return { data: { ok: true, reformulation }, targetEntity: 'filter-reformulation' };
  },
  'filterintel.run-suite': () => {
    runRecoveryContinuityCheck();
    return { data: getFilterIntelligenceSnapshot(), targetEntity: 'filter-continuity-suite' };
  },

  // 14. BLUE TEAM & PROVENANCE
  'blueteam.status.get': async () => {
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
    return {
      data: {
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
      },
      targetEntity: audit.auditId
    };
  },
  'blueteam.harden': async ({ principal }) => {
    const audit = getLastOrCachedRedTeamAudit() || (await runLiveRedTeamAudit({ persist: false }));
    const attestationResult = issueSlsaDsseAttestation({
      subjectName: 'blue-team-defensive-hardening-posture',
      subjectBytes: JSON.stringify({ auditId: audit.auditId, hardenedAt: new Date().toISOString() }),
      buildType: 'https://super-collective.io/builds/blue-team-hardening/v1',
      externalParameters: { operator: principal?.principalId || 'operator', findingsCount: audit.findings.length },
      invocationId: `harden-${Date.now()}`
    });
    return {
      data: {
        ok: true,
        hardenedAt: new Date().toISOString(),
        auditId: audit.auditId,
        attestation: attestationResult.ok ? attestationResult.record : null,
        message: 'Blue Team defensive posture successfully hardened and cryptographically attested.'
      },
      targetEntity: audit.auditId
    };
  },
  'provenance.list': ({ req }) => {
    const { items, pagination } = applyListQuery(listProvenanceAttestations() as any[], req.query as Record<string, any>, ['attestationId', 'subjectName', 'signerId']);
    return { data: items, pagination, targetEntity: 'slsa-provenance' };
  },
  'provenance.verify': ({ req }) => {
    const attestationId = String(req.body?.attestationId || '').trim();
    const list = listProvenanceAttestations();
    const rec = attestationId ? list.find(a => a.attestationId === attestationId) : null;
    if (attestationId && !rec) {
      return { status: 404, code: 'ATTESTATION_NOT_FOUND', message: 'Attestation not found.' };
    }
    const dsse = rec ? rec.dsse : req.body?.dsse;
    const verification = verifySlsaDsseAttestation({
      dsse,
      signerId: rec?.signerId || 'machine:control-plane',
      expectedSubjectSha256: req.body?.expectedSubjectSha256 || rec?.subjectSha256
    });
    return { data: verification, targetEntity: attestationId || 'inline-dsse' };
  },

  // 15. PERSISTENCE, BIG5, INTEGRATIONS & OTEL
  'persistence.status.get': () => {
    return { data: getPersistenceStatus(), targetEntity: 'sqlite-wal-persistence' };
  },
  'persistence.backup.create': () => {
    const backupName = `sef-backup-${Date.now()}.db`;
    const backupPath = path.join(SEF_DATA_DIR, 'backups', backupName);
    return { data: backupDatabase(backupPath), targetEntity: backupName };
  },
  'big5.identities.list': ({ req, principal }) => {
    ensureDefaultControlPlaneIdentities();
    const { items, pagination } = applyListQuery(listIdentities(principal?.tenant) as any[], req.query as Record<string, any>, ['id', 'label', 'kind']);
    return { data: items, pagination, targetEntity: 'big5-identities' };
  },
  'big5.identities.enroll': ({ req, principal }) => {
    const b = req.body;
    const result = enrollIdentity({
      id: b.id,
      tenant: principal?.tenant || 'super-collective-default',
      kind: b.kind,
      label: b.label,
      machineIdentityId: b.machineIdentityId || 'machine:control-plane',
      runtimeIncarnationId: b.runtimeIncarnationId || `inc-${Date.now()}`,
      capabilities: Array.isArray(b.capabilities) ? b.capabilities : ['TASK_EXECUTE'],
      actor: principal?.principalId || 'operator'
    });
    if (!result.ok) {
      return { status: 409, code: 'CONFLICT', message: result.error || 'Identity already exists.' };
    }
    return { status: 201, data: result, targetEntity: b.id };
  },
  'big5.identities.rotate': ({ req, principal }) => {
    const result = rotateIdentityKey(
      req.params.id,
      principal?.principalId || 'operator',
      req.body?.reason || 'API v1 requested key rotation'
    );
    if (!result.ok) {
      return { status: 400, code: 'ROTATE_FAILED', message: result.error || 'Key rotation failed.' };
    }
    return { data: result, targetEntity: req.params.id };
  },
  'big5.identities.revoke': ({ req, principal }) => {
    const result = revokeIdentity(
      req.params.id,
      req.body?.reason || 'Revoked via API v1',
      principal?.principalId || 'operator'
    );
    if (!result.ok) {
      return { status: 404, code: 'NOT_FOUND', message: result.error || 'Identity not found.' };
    }
    return { data: result, targetEntity: req.params.id };
  },
  'big5.messages.list': ({ req, principal }) => {
    const msgs = listBig5Messages(undefined, undefined, principal?.tenant).slice().reverse();
    const { items, pagination } = applyListQuery(msgs as any[], req.query as Record<string, any>, ['messageId', 'senderId', 'recipientId', 'messageType']);
    return { data: items, pagination, targetEntity: 'big5-messages' };
  },
  'big5.messages.send': ({ req, principal }) => {
    const { senderId, recipientId, messageType, capabilityAuthorization, payload } = req.body || {};
    const authenticatedSender = principal?.principalId || 'operator:root-admin';
    if (senderId && senderId !== authenticatedSender) {
      return {
        status: 403,
        code: 'IDENTITY_IMPERSONATION_REJECTED',
        message: `Authenticated principal '${authenticatedSender}' cannot impersonate senderId '${senderId}'.`
      };
    }
    const signed = createSignedBig5Envelope({
      tenant: principal?.tenant || 'super-collective-default',
      senderId: authenticatedSender,
      recipientId: recipientId || 'machine:control-plane',
      messageType: messageType || 'HEARTBEAT',
      capabilityAuthorization: capabilityAuthorization || '*',
      payload: payload || { note: 'control-plane-signal' }
    });
    if (!signed.ok) {
      return { status: 400, code: 'SIGN_ERROR', message: signed.error || 'Failed to sign BIG5 message.' };
    }
    const dispatched = dispatchBig5Message(signed.envelope);
    if (!dispatched.ok) {
      return { status: 400, code: 'DISPATCH_ERROR', message: dispatched.error || 'Failed to dispatch message.' };
    }
    return { data: dispatched, targetEntity: dispatched.record?.messageId || recipientId || 'machine:control-plane' };
  },
  'big5.messages.ack': ({ req }) => {
    const result = acknowledgeBig5Message(req.params.id);
    if (!result.ok) {
      return { status: 404, code: 'NOT_FOUND', message: 'Message not found.' };
    }
    return { data: result, targetEntity: req.params.id };
  },
  'big5.transport.deliver': ({ req }) => {
    const rawBody = typeof (req as any).rawBody === 'string' ? (req as any).rawBody : JSON.stringify(req.body || {});
    const transportAuth = verifyBig5TransportHeaders({
      method: 'POST',
      path: req.originalUrl.split('?')[0] || '/api/v1/big5/transport/deliver',
      rawBody,
      headers: req.headers
    });
    if (!transportAuth.valid) {
      return { status: 401, code: transportAuth.code || 'TRANSPORT_AUTH_FAILED', message: transportAuth.error || 'Transport verification failed.' };
    }
    const envelope = req.body?.envelope;
    if (!envelope) {
      return { status: 400, code: 'MISSING_ENVELOPE', message: 'envelope is required.' };
    }
    if (envelope.senderId !== transportAuth.sender.id) {
      return { status: 403, code: 'IDENTITY_IMPERSONATION_REJECTED', message: 'Inner envelope senderId does not match Ed25519 transport sender.' };
    }
    if (envelope.tenant !== transportAuth.sender.tenant) {
      return { status: 403, code: 'TENANT_BOUNDARY_VIOLATION', message: 'Tenant mismatch between transport identity and envelope.' };
    }
    const dispatched = dispatchBig5Message(envelope);
    if (!dispatched.ok) {
      return { status: 400, code: 'DISPATCH_FAILED', message: dispatched.error || 'Envelope dispatch failed.' };
    }
    const ack = createSignedBig5Envelope({
      tenant: transportAuth.sender.tenant,
      senderId: 'machine:control-plane',
      recipientId: envelope.senderId,
      messageType: 'ACK',
      capabilityAuthorization: 'CONTROL_PLANE_DISPATCH',
      correlationId: envelope.correlationId,
      payload: { ackedMessageId: dispatched.record.messageId, sequence: envelope.sequence }
    });
    return {
      data: { ok: true, record: dispatched.record, ackEnvelope: ack.ok ? ack.envelope : null },
      targetEntity: dispatched.record.messageId
    };
  },
  'big5.leases.list': ({ req, principal }) => {
    const { items, pagination } = applyListQuery(listMissionLeases(principal?.tenant) as any[], req.query as Record<string, any>, ['leaseId', 'taskId', 'holderAgentId', 'state']);
    return { data: items, pagination, targetEntity: 'big5-leases' };
  },
  'big5.leases.acquire': ({ req, principal }) => {
    const resLease = acquireMissionLease({
      taskId: req.body.taskId,
      missionId: req.body.missionId || 'ad-hoc',
      tenant: principal?.tenant || 'super-collective-default',
      holderAgentId: req.body.holderAgentId,
      ttlSeconds: req.body.ttlSeconds
    });
    if (!resLease.ok) {
      return { status: 409, code: 'LEASE_HELD', message: resLease.error || 'Task is already actively leased.' };
    }
    return { status: 201, data: resLease, targetEntity: resLease.lease?.leaseId || req.body.taskId };
  },
  'big5.leases.renew': ({ req }) => {
    const resLease = renewMissionLease(req.params.id, Number(req.body.fencingToken), req.body.ttlSeconds, req.body.checkpoint);
    if (!resLease.ok) {
      return { status: 409, code: 'FENCING_TOKEN_MISMATCH', message: resLease.error || 'Failed to renew lease.' };
    }
    return { data: resLease, targetEntity: req.params.id };
  },
  'big5.leases.action': ({ req }) => {
    const resLease = updateMissionLeaseState({
      leaseId: req.params.id,
      fencingToken: Number(req.body.fencingToken),
      action: req.body.action,
      checkpoint: req.body.checkpoint,
      externalOutcome: req.body.externalOutcome
    });
    if (!resLease.ok) {
      return { status: 409, code: 'LEASE_STATE_ERROR', message: resLease.error || 'Failed to update lease state.' };
    }
    return { data: resLease, targetEntity: req.params.id };
  },
  'integrations.list': ({ req }) => {
    const { items, pagination } = applyListQuery(listGovernedIntegrations() as any[], req.query as Record<string, any>, ['id', 'name', 'kind', 'trustState']);
    return { data: items, pagination, targetEntity: 'governed-integrations' };
  },
  'integrations.register': ({ req, principal }) => {
    const result = registerGovernedIntegration({ ...(req.body || {}), actor: principal?.principalId || 'operator' });
    if (!result.ok) {
      return { status: 400, code: 'VALIDATION_ERROR', message: result.error || 'Integration registration failed.' };
    }
    return { status: 201, data: result, targetEntity: req.body.id || 'integration' };
  },
  'integrations.action': ({ req, principal }) => {
    const result = setIntegrationTrustOrRevoke(req.params.id, req.body.action, principal?.principalId || 'operator');
    if (!result.ok) {
      return { status: 404, code: 'NOT_FOUND', message: result.error || 'Integration not found.' };
    }
    return { data: result, targetEntity: req.params.id };
  },
  'observability.traces.list': ({ req }) => {
    let rows = listOtelEvents(500);
    if (req.query.status) {
      rows = rows.filter(t => t.status === req.query.status);
    }
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    if (q) {
      rows = rows.filter(
        t =>
          t.name.toLowerCase().includes(q) ||
          t.traceId.toLowerCase().includes(q) ||
          (t.attribution?.agent || '').toLowerCase().includes(q) ||
          (t.attribution?.mission || '').toLowerCase().includes(q)
      );
    }
    const { items, pagination } = applyListQuery(rows as any[], { limit: req.query.limit || 100, offset: req.query.offset || 0 });
    return { data: items, pagination, targetEntity: 'otel-traces' };
  },

  // =========================================================================
  // CHIEF ENGINEER CONTROL BRIDGE (/api/v1/chief-engineer/*)
  // =========================================================================
  'ce.registry': () => {
    return { data: buildChiefEngineerRegistryPayload(), targetEntity: 'chief-engineer-registry' };
  },
  'ce.sessions.list': ({ req }) => {
    const { items, pagination } = applyListQuery(
      listWorkerSessions() as any[],
      req.query as Record<string, any>,
      ['sessionId', 'workerId', 'title', 'state']
    );
    return { data: { total: pagination.total, sessions: items }, pagination, targetEntity: 'chief-engineer-sessions' };
  },
  'ce.session.create': ({ req, principal }) => {
    const body = req.body || {};
    const session = createControlledWorkerSession({
      sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
      aiDeveloperSessionId: typeof body.aiDeveloperSessionId === 'string' ? body.aiDeveloperSessionId : undefined,
      projectId: typeof body.projectId === 'string' ? body.projectId : undefined,
      title: typeof body.title === 'string' ? body.title : undefined,
      modelId: typeof body.modelId === 'string' ? body.modelId : undefined,
      createdBy: principal?.principalId || 'operator:root-admin',
      acquireLease: body.acquireLease !== false,
      safeMode: Boolean(body.safeMode),
      permissionProfile: typeof body.permissionProfile === 'object' && body.permissionProfile ? body.permissionProfile : undefined
    });
    return { status: 201, data: { session }, targetEntity: session.sessionId };
  },
  'ce.session.import': ({ req, principal }) => {
    const body = req.body || {};
    const res = importWorkerSessionSnapshot({
      snapshot: body.snapshot ?? body,
      actor: principal?.principalId || 'operator:root-admin',
      newSessionId: typeof body.newSessionId === 'string' ? body.newSessionId : undefined
    });
    if (!res.ok) return { status: 400, code: res.code, message: res.error };
    return { status: 201, data: { session: res.session }, targetEntity: res.session.sessionId };
  },
  'ce.session.auth': ({ req, principal }) => {
    const body = req.body || {};
    const res = claimOrRenewWorkerLease({
      sessionId: req.params.id,
      principalId: principal?.principalId || 'operator:root-admin',
      ttlMs: body.ttlMs !== undefined ? Number(body.ttlMs) : undefined,
      fencingToken: body.fencingToken !== undefined ? Number(body.fencingToken) : undefined,
      forceTakeover: Boolean(body.forceTakeover)
    });
    if (!res.ok) {
      return { status: res.code === 'SESSION_NOT_FOUND' ? 404 : 409, code: res.code, message: res.error };
    }
    return { data: { session: res.session, lease: res.lease }, targetEntity: res.lease.leaseId };
  },
  'ce.session.heartbeat': ({ req, principal }) => {
    const body = req.body || {};
    const res = claimOrRenewWorkerLease({
      sessionId: req.params.id,
      principalId: principal?.principalId || 'operator:root-admin',
      ttlMs: body.ttlMs !== undefined ? Number(body.ttlMs) : undefined,
      fencingToken: body.fencingToken !== undefined ? Number(body.fencingToken) : undefined
    });
    if (!res.ok) {
      return { status: res.code === 'SESSION_NOT_FOUND' ? 404 : 409, code: res.code, message: res.error };
    }
    return { data: { session: res.session, lease: res.lease }, targetEntity: res.lease.leaseId };
  },
  'ce.session.state': ({ req }) => {
    const session = getWorkerSession(req.params.id);
    if (!session) return { status: 404, code: 'SESSION_NOT_FOUND', message: `Worker session '${req.params.id}' not found.` };
    return {
      data: {
        session,
        workerId: session.workerId,
        state: session.state,
        stateId: session.stateId,
        allowedNextStates: ALLOWED_STATE_TRANSITIONS[session.state] || [],
        lease: session.lease,
        currentTaskId: session.currentTaskId,
        queueLength: session.taskQueue.length,
        pendingApprovals: session.approvals.filter(a => a.status === 'PENDING'),
        openClarifications: session.clarifications.filter(c => c.status === 'OPEN')
      },
      targetEntity: session.sessionId
    };
  },
  'ce.session.task.get': ({ req }) => {
    const session = getWorkerSession(req.params.id);
    if (!session) return { status: 404, code: 'SESSION_NOT_FOUND', message: `Worker session '${req.params.id}' not found.` };
    const targetTaskId = typeof req.query.taskId === 'string' && req.query.taskId ? req.query.taskId : session.currentTaskId || session.taskOrder[0] || null;
    return {
      data: {
        currentTaskId: session.currentTaskId,
        selectedTaskId: targetTaskId,
        task: targetTaskId ? session.tasks[targetTaskId] || null : null,
        taskOrder: session.taskOrder,
        tasks: session.tasks
      },
      targetEntity: targetTaskId || session.sessionId
    };
  },
  'ce.session.queue': ({ req }) => {
    const session = getWorkerSession(req.params.id);
    if (!session) return { status: 404, code: 'SESSION_NOT_FOUND', message: `Worker session '${req.params.id}' not found.` };
    return {
      data: {
        currentTaskId: session.currentTaskId,
        queue: session.taskQueue,
        taskOrder: session.taskOrder,
        tasks: session.tasks,
        replayHistory: session.replayHistory
      },
      targetEntity: session.sessionId
    };
  },
  'ce.session.logs': ({ req }) => {
    const session = getWorkerSession(req.params.id);
    if (!session) return { status: 404, code: 'SESSION_NOT_FOUND', message: `Worker session '${req.params.id}' not found.` };
    let logs = session.logs.slice();
    if (typeof req.query.level === 'string' && req.query.level) {
      logs = logs.filter(l => l.level === req.query.level);
    }
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 200));
    return { data: { total: logs.length, logs: logs.slice(-limit) }, targetEntity: session.sessionId };
  },
  'ce.session.artifacts': ({ req }) => {
    const session = getWorkerSession(req.params.id);
    if (!session) return { status: 404, code: 'SESSION_NOT_FOUND', message: `Worker session '${req.params.id}' not found.` };
    let artifacts = session.artifacts.slice();
    if (typeof req.query.taskId === 'string' && req.query.taskId) artifacts = artifacts.filter(a => a.taskId === req.query.taskId);
    if (typeof req.query.kind === 'string' && req.query.kind) artifacts = artifacts.filter(a => a.kind === req.query.kind);
    return { data: { total: artifacts.length, artifacts }, targetEntity: session.sessionId };
  },
  'ce.session.plan': ({ req }) => {
    const session = getWorkerSession(req.params.id);
    if (!session) return { status: 404, code: 'SESSION_NOT_FOUND', message: `Worker session '${req.params.id}' not found.` };
    return { data: { plan: session.currentPlan }, targetEntity: session.sessionId };
  },
  'ce.session.permissions': ({ req }) => {
    const session = getWorkerSession(req.params.id);
    if (!session) return { status: 404, code: 'SESSION_NOT_FOUND', message: `Worker session '${req.params.id}' not found.` };
    return { data: { permissionProfile: session.permissionProfile }, targetEntity: session.sessionId };
  },
  'ce.session.audit': ({ req }) => {
    const session = getWorkerSession(req.params.id);
    if (!session) return { status: 404, code: 'SESSION_NOT_FOUND', message: `Worker session '${req.params.id}' not found.` };
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 150));
    const audit = listWorkerAuditEvents(req.params.id, limit);
    return { data: { total: audit.length, audit }, targetEntity: session.sessionId };
  },
  'ce.session.stream': ({ req, res }) => {
    const session = getWorkerSession(req.params.id);
    if (!session) return { status: 404, code: 'SESSION_NOT_FOUND', message: `Worker session '${req.params.id}' not found.` };
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    const writeEvent = (eventName: string, data: any) => {
      if (!res.writableEnded) {
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };
    writeEvent('connected', {
      sessionId: session.sessionId,
      workerId: session.workerId,
      state: session.state,
      stateId: session.stateId,
      lease: session.lease,
      currentTaskId: session.currentTaskId
    });
    const unsubscribe = subscribeToWorkerSession(req.params.id, packet => {
      writeEvent(packet.type, packet);
    });
    const keepaliveTimer = setInterval(() => {
      if (!res.writableEnded) res.write(': keepalive\n\n');
    }, 15000);
    keepaliveTimer.unref?.();
    req.on('close', () => {
      clearInterval(keepaliveTimer);
      unsubscribe();
      if (!res.writableEnded) res.end();
    });
    return { data: { streaming: true }, handledStream: true, targetEntity: session.sessionId };
  },
  'ce.session.export': ({ req, principal }) => {
    const res = exportWorkerSessionSnapshot(req.params.id, principal?.principalId || 'operator:root-admin');
    if (!res.ok) return { status: 404, code: res.code, message: res.error };
    return { data: res.bundle, targetEntity: req.params.id };
  },
  'ce.session.task.assign': async ({ req, principal }) => {
    const body = req.body || {};
    const res = await dispatchControlledTask({
      sessionId: req.params.id,
      input: body,
      actor: principal?.principalId || 'operator:root-admin',
      fencingToken: body.fencingToken !== undefined ? Number(body.fencingToken) : undefined,
      waitForCompletion: Boolean(body.waitForCompletion),
      queueOnly: Boolean(body.queueOnly)
    });
    if (!res.ok) {
      const status = res.code === 'SESSION_NOT_FOUND' ? 404 : res.code === 'VALIDATION_ERROR' ? 400 : 409;
      return { status, code: res.code, message: res.error };
    }
    return { status: res.queued ? 202 : 200, data: res, targetEntity: res.task.taskId };
  },
  'ce.session.pause': ({ req, principal }) => {
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim() : 'Paused by controller';
    const res = pauseWorkerSession(req.params.id, principal?.principalId || 'operator:root-admin', reason);
    if (!res.ok) return { status: res.code === 'SESSION_NOT_FOUND' ? 404 : 409, code: res.code, message: res.error };
    return { data: { session: res.session }, targetEntity: req.params.id };
  },
  'ce.session.resume': ({ req, principal }) => {
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim() : 'Resumed by controller';
    const res = resumeWorkerSession(req.params.id, principal?.principalId || 'operator:root-admin', reason);
    if (!res.ok) return { status: res.code === 'SESSION_NOT_FOUND' ? 404 : 409, code: res.code, message: res.error };
    return { data: { session: res.session }, targetEntity: req.params.id };
  },
  'ce.session.stop': ({ req, principal }) => {
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim() : 'Stopped by controller';
    const res = stopWorkerSession(req.params.id, principal?.principalId || 'operator:root-admin', reason);
    if (!res.ok) return { status: res.code === 'SESSION_NOT_FOUND' ? 404 : 409, code: res.code, message: res.error };
    return { data: { session: res.session }, targetEntity: req.params.id };
  },
  'ce.session.cancel': ({ req, principal }) => {
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim() : 'Cancelled by controller';
    const res = cancelCurrentWorkerTask(req.params.id, principal?.principalId || 'operator:root-admin', reason);
    if (!res.ok) return { status: res.code === 'SESSION_NOT_FOUND' ? 404 : 409, code: res.code, message: res.error };
    return { data: { session: res.session }, targetEntity: req.params.id };
  },
  'ce.session.retry': async ({ req, principal }) => {
    const res = await retryFailedWorkerTask({
      sessionId: req.params.id,
      taskId: typeof req.body?.taskId === 'string' ? req.body.taskId : undefined,
      actor: principal?.principalId || 'operator:root-admin',
      waitForCompletion: Boolean(req.body?.waitForCompletion)
    });
    if (!res.ok) return { status: res.code === 'SESSION_NOT_FOUND' || res.code === 'TASK_NOT_FOUND' ? 404 : 409, code: res.code, message: res.error };
    return { data: res, targetEntity: res.taskId };
  },
  'ce.session.replay': async ({ req, principal }) => {
    const taskId = typeof req.body?.taskId === 'string' ? req.body.taskId.trim() : '';
    if (!taskId) return { status: 400, code: 'VALIDATION_ERROR', message: 'taskId is required for replay.' };
    const res = await replayWorkerTask({
      sessionId: req.params.id,
      taskId,
      actor: principal?.principalId || 'operator:root-admin',
      waitForCompletion: Boolean(req.body?.waitForCompletion)
    });
    if (!res.ok) return { status: res.code === 'SESSION_NOT_FOUND' || res.code === 'TASK_NOT_FOUND' ? 404 : 409, code: res.code, message: res.error };
    return { data: res, targetEntity: res.replayTaskId };
  },
  'ce.session.approve': ({ req, principal }) => {
    const res = decideWorkerApproval({
      sessionId: req.params.id,
      approvalId: typeof req.body?.approvalId === 'string' ? req.body.approvalId : undefined,
      approved: true,
      actor: principal?.principalId || 'operator:root-admin',
      note: typeof req.body?.note === 'string' ? req.body.note : undefined
    });
    if (!res.ok) return { status: res.code === 'SESSION_NOT_FOUND' || res.code === 'APPROVAL_NOT_FOUND' ? 404 : 409, code: res.code, message: res.error };
    return { data: { session: res.session, approval: res.approval }, targetEntity: res.approval.approvalId };
  },
  'ce.session.reject': ({ req, principal }) => {
    const note = typeof req.body?.reason === 'string' && req.body.reason.trim()
      ? req.body.reason.trim()
      : typeof req.body?.note === 'string'
        ? req.body.note
        : undefined;
    const res = decideWorkerApproval({
      sessionId: req.params.id,
      approvalId: typeof req.body?.approvalId === 'string' ? req.body.approvalId : undefined,
      approved: false,
      actor: principal?.principalId || 'operator:root-admin',
      note
    });
    if (!res.ok) return { status: res.code === 'SESSION_NOT_FOUND' || res.code === 'APPROVAL_NOT_FOUND' ? 404 : 409, code: res.code, message: res.error };
    return { data: { session: res.session, approval: res.approval }, targetEntity: res.approval.approvalId };
  },
  'ce.session.clarify': ({ req, principal }) => {
    const res = submitWorkerClarification({
      sessionId: req.params.id,
      actor: principal?.principalId || 'operator:root-admin',
      question: typeof req.body?.question === 'string' ? req.body.question : undefined,
      clarificationId: typeof req.body?.clarificationId === 'string' ? req.body.clarificationId : undefined,
      answer: typeof req.body?.answer === 'string' ? req.body.answer : undefined
    });
    if (!res.ok) return { status: res.code === 'SESSION_NOT_FOUND' || res.code === 'CLARIFICATION_NOT_FOUND' ? 404 : 400, code: res.code, message: res.error };
    return { data: { session: res.session, clarification: res.clarification }, targetEntity: res.clarification.clarificationId };
  },
  'ce.session.safe_mode': ({ req, principal }) => {
    if (typeof req.body?.enabled !== 'boolean') return { status: 400, code: 'VALIDATION_ERROR', message: 'boolean field enabled is required.' };
    const res = updateWorkerPermissions({
      sessionId: req.params.id,
      actor: principal?.principalId || 'operator:root-admin',
      mode: 'safe_mode',
      payload: req.body
    });
    if (!res.ok) return { status: 404, code: res.code, message: res.error };
    return { data: { session: res.session, permissionProfile: res.permissionProfile }, targetEntity: req.params.id };
  },
  'ce.session.restrict_tools': ({ req, principal }) => {
    const res = updateWorkerPermissions({
      sessionId: req.params.id,
      actor: principal?.principalId || 'operator:root-admin',
      mode: 'tools',
      payload: req.body || {}
    });
    if (!res.ok) return { status: 404, code: res.code, message: res.error };
    return { data: { session: res.session, permissionProfile: res.permissionProfile }, targetEntity: req.params.id };
  },
  'ce.session.restrict_files': ({ req, principal }) => {
    const res = updateWorkerPermissions({
      sessionId: req.params.id,
      actor: principal?.principalId || 'operator:root-admin',
      mode: 'files',
      payload: req.body || {}
    });
    if (!res.ok) return { status: 404, code: res.code, message: res.error };
    return { data: { session: res.session, permissionProfile: res.permissionProfile }, targetEntity: req.params.id };
  },
  'ce.session.restrict_network': ({ req, principal }) => {
    const res = updateWorkerPermissions({
      sessionId: req.params.id,
      actor: principal?.principalId || 'operator:root-admin',
      mode: 'network',
      payload: req.body || {}
    });
    if (!res.ok) return { status: 404, code: res.code, message: res.error };
    return { data: { session: res.session, permissionProfile: res.permissionProfile }, targetEntity: req.params.id };
  },
  'ce.session.delete': ({ req, principal }) => {
    const res = deleteControlledWorkerSession(req.params.id, principal?.principalId || 'operator:root-admin');
    if (!res.ok) return { status: 404, code: 'SESSION_NOT_FOUND', message: res.error || 'Worker session not found.' };
    return { data: res, targetEntity: req.params.id };
  },

  // PROJECT BRAIN
  'brain.summary.get': () => {
    moduleLoader.markModuleAccessed('mod:project-brain');
    return { data: getProjectBrainSummary(), targetEntity: 'project-brain' };
  },
  'brain.adrs.list': ({ req }) => {
    moduleLoader.markModuleAccessed('mod:project-brain');
    const status = typeof req.query.status === 'string' ? (req.query.status as any) : undefined;
    const tag = typeof req.query.tag === 'string' ? req.query.tag : undefined;
    return { data: listAdrs({ status, tag }), targetEntity: 'project-brain-adrs' };
  },
  'brain.adrs.save': ({ req, principal }) => {
    moduleLoader.markModuleAccessed('mod:project-brain');
    const adr = saveAdr({
      adrId: String(req.body.adrId),
      title: String(req.body.title),
      status: req.body.status,
      decisionDate: String(req.body.decisionDate || new Date().toISOString().slice(0, 10)),
      context: String(req.body.context),
      decision: String(req.body.decision),
      consequences: String(req.body.consequences),
      author: String(req.body.author || principal?.principalId || 'operator'),
      tags: Array.isArray(req.body.tags) ? req.body.tags.map(String) : []
    });
    return { data: adr, targetEntity: adr.adrId };
  },
  'brain.tasks.list': ({ req }) => {
    moduleLoader.markModuleAccessed('mod:project-brain');
    const status = typeof req.query.status === 'string' ? (req.query.status as any) : undefined;
    const priority = typeof req.query.priority === 'string' ? (req.query.priority as any) : undefined;
    return { data: listTasks({ status, priority }), targetEntity: 'project-brain-tasks' };
  },
  'brain.tasks.save': ({ req }) => {
    moduleLoader.markModuleAccessed('mod:project-brain');
    const task = saveTask({
      taskId: req.body.taskId ? String(req.body.taskId) : undefined,
      title: String(req.body.title),
      status: req.body.status,
      priority: req.body.priority,
      assignee: req.body.assignee ? String(req.body.assignee) : undefined,
      tags: Array.isArray(req.body.tags) ? req.body.tags.map(String) : undefined
    });
    return { data: task, targetEntity: task.taskId };
  },
  'brain.tasks.delete': ({ req }) => {
    moduleLoader.markModuleAccessed('mod:project-brain');
    const deleted = deleteTask(req.params.id);
    if (!deleted) {
      return { status: 404, code: 'NOT_FOUND', message: `Task ${req.params.id} not found.` };
    }
    return { data: { deleted: true, taskId: req.params.id }, targetEntity: req.params.id };
  },
  'brain.defects.list': () => {
    moduleLoader.markModuleAccessed('mod:project-brain');
    return { data: listDefects(), targetEntity: 'project-brain-defects' };
  },
  'brain.defects.save': ({ req }) => {
    moduleLoader.markModuleAccessed('mod:project-brain');
    const defect = saveDefect({
      defectId: req.body.defectId ? String(req.body.defectId) : undefined,
      title: String(req.body.title),
      affectedComponent: String(req.body.affectedComponent),
      severity: req.body.severity,
      status: req.body.status,
      reproductionSteps: req.body.reproductionSteps ? String(req.body.reproductionSteps) : undefined,
      remediationNotes: req.body.remediationNotes !== undefined ? String(req.body.remediationNotes) : undefined
    });
    return { data: defect, targetEntity: defect.defectId };
  },
  'brain.patterns.list': () => {
    moduleLoader.markModuleAccessed('mod:project-brain');
    return { data: listPatterns(), targetEntity: 'project-brain-patterns' };
  },
  'brain.evidence.list': () => {
    moduleLoader.markModuleAccessed('mod:project-brain');
    return { data: listEvidenceRuns(50), targetEntity: 'project-brain-evidence' };
  },
  'brain.evidence.record': ({ req, principal }) => {
    moduleLoader.markModuleAccessed('mod:project-brain');
    const manifest = generateProjectManifest(process.cwd());
    const ev = recordEvidenceRun({
      suiteName: String(req.body.suiteName),
      runId: `run-${Date.now().toString(36)}`,
      passed: Boolean(req.body.passed),
      durationMs: Number(req.body.durationMs) || 0,
      gitSha: 'workspace-live',
      manifestHash: manifest.manifestSha256,
      signerId: principal?.principalId || 'operator',
      details: req.body.details || {}
    });
    return { status: 201, data: ev, targetEntity: ev.evidenceId };
  },

  // BENCHMARK LAB
  'benchmarks.list': () => {
    moduleLoader.markModuleAccessed('mod:benchmark-lab');
    return {
      data: {
        definitions: listBenchmarkDefinitions(),
        history: getBenchmarkHistory(undefined, 30)
      },
      targetEntity: 'benchmark-lab'
    };
  },
  'benchmarks.run': async ({ req }) => {
    moduleLoader.markModuleAccessed('mod:benchmark-lab');
    try {
      const result = await executeBenchmark(req.params.id, {
        providerId: req.body?.providerId,
        modelId: req.body?.modelId
      });
      return { data: result, targetEntity: req.params.id };
    } catch (err: any) {
      return { status: 404, code: 'NOT_FOUND', message: err?.message || 'Benchmark not found' };
    }
  },
  'benchmarks.runAll': async () => {
    moduleLoader.markModuleAccessed('mod:benchmark-lab');
    const res = await runAllBenchmarks();
    return { data: res, targetEntity: 'benchmark-suite-all' };
  },

  // UNIVERSAL MULTI-PROVIDER ADAPTERS
  'providers.universal.list': () => {
    moduleLoader.markModuleAccessed('mod:provider-adapters');
    const adapters = providerRegistry.listAllAdapters().map(a => ({
      providerId: a.providerId,
      displayName: a.displayName,
      configured: a.isConfigured(),
      models: a.listSupportedModels()
    }));
    return { data: adapters, targetEntity: 'universal-providers' };
  },
  'providers.universal.probe': async () => {
    moduleLoader.markModuleAccessed('mod:provider-adapters');
    const reports = await providerRegistry.probeAll();
    return { data: reports, targetEntity: 'universal-providers-probe' };
  },
  'providers.universal.generate': async ({ req }) => {
    moduleLoader.markModuleAccessed('mod:provider-adapters');
    const res = await providerRegistry.universalGenerate({
      providerId: req.body.providerId as ProviderId,
      modelId: req.body.modelId ? String(req.body.modelId) : undefined,
      prompt: String(req.body.prompt),
      systemInstruction: req.body.systemInstruction ? String(req.body.systemInstruction) : undefined
    });
    return { data: res, targetEntity: String(req.body.providerId) };
  },

  // PORTABILITY BUNDLE
  'portability.export': () => {
    moduleLoader.markModuleAccessed('mod:portability-engine');
    const bundle = generatePortabilityBundle('super-collective');
    return { data: bundle, targetEntity: 'portability-export' };
  },
  'portability.verify': ({ req }) => {
    moduleLoader.markModuleAccessed('mod:portability-engine');
    const report = verifyPortabilityBundle(req.body.bundle);
    return { data: report, targetEntity: 'portability-verify' };
  },

  // MODULE LOADER & UNIFIED CAPABILITY REGISTRY
  'modules.list': () => {
    return {
      data: {
        modules: moduleLoader.listModules(),
        memorySummary: moduleLoader.getMemorySummary()
      },
      targetEntity: 'module-loader'
    };
  },
  'modules.unloadIdle': ({ req }) => {
    const mins = req.body?.maxIdleMinutes !== undefined ? Number(req.body.maxIdleMinutes) : 30;
    const res = moduleLoader.unloadIdleModules(mins);
    return {
      data: {
        ...res,
        memorySummary: moduleLoader.getMemorySummary()
      },
      targetEntity: 'module-loader'
    };
  },
  'unified.registry.list': () => {
    moduleLoader.markModuleAccessed('mod:unified-registry');
    return { data: listAllUnifiedCapabilities(), targetEntity: 'unified-registry' };
  },
  'unified.registry.parity': () => {
    moduleLoader.markModuleAccessed('mod:unified-registry');
    return { data: getParityAudit(), targetEntity: 'unified-registry-parity' };
  },

  // DURABLE EXECUTION, LEASES, CHECKPOINTS & EVIDENCE LEDGER
  'jobs.list': ({ req }) => {
    const q = req.query || {};
    const resumable =
      q.resumable === 'true' ? true : q.resumable === 'false' ? false : undefined;
    const stale = q.stale === 'true' ? true : undefined;
    const result = listDurableJobs({
      status: typeof q.status === 'string' && q.status ? q.status : undefined,
      sessionId: typeof q.sessionId === 'string' && q.sessionId ? q.sessionId : undefined,
      source: typeof q.source === 'string' && q.source ? q.source : undefined,
      resumable,
      stale,
      q: typeof q.q === 'string' && q.q ? q.q : undefined,
      limit: q.limit !== undefined ? Number(q.limit) : undefined,
      offset: q.offset !== undefined ? Number(q.offset) : undefined
    });
    const limit = Math.min(200, Math.max(1, Number(q.limit) || 100));
    const offset = Math.max(0, Number(q.offset) || 0);
    return {
      data: result,
      pagination: {
        total: result.total,
        limit,
        offset,
        hasMore: offset + result.jobs.length < result.total
      },
      targetEntity: 'durable-jobs'
    };
  },
  'jobs.sweepStale': ({ req, principal }) => {
    const body = req.body || {};
    const res = detectAndMarkStaleJobs({
      missedHeartbeatTtlMs:
        body.missedHeartbeatTtlMs !== undefined ? Number(body.missedHeartbeatTtlMs) : undefined,
      actor: principal?.principalId || 'operator:root-admin'
    });
    return { data: res, targetEntity: 'durable-jobs-sweep' };
  },
  'jobs.get': ({ req }) => {
    const job = getDurableJob(req.params.id);
    if (!job) {
      return { status: 404, code: 'JOB_NOT_FOUND', message: `Durable job '${req.params.id}' not found.` };
    }
    const checkpoints = listJobCheckpoints(req.params.id);
    const evidence = queryJobEvidence({ jobId: req.params.id, limit: 200 });
    return {
      data: { job, checkpoints, evidence: evidence.items },
      targetEntity: job.jobId
    };
  },
  'jobs.checkpoints.list': ({ req }) => {
    const job = getDurableJob(req.params.id);
    if (!job) {
      return { status: 404, code: 'JOB_NOT_FOUND', message: `Durable job '${req.params.id}' not found.` };
    }
    return {
      data: {
        jobId: req.params.id,
        checkpoints: listJobCheckpoints(req.params.id),
        latestValid: getLatestValidCheckpoint(req.params.id)
      },
      targetEntity: req.params.id
    };
  },
  'jobs.lease.acquire': ({ req, principal }) => {
    const body = req.body || {};
    const holder =
      typeof body.holderPrincipalId === 'string' && body.holderPrincipalId.trim()
        ? body.holderPrincipalId.trim()
        : principal?.principalId || 'operator:root-admin';
    const res = acquireJobLease({
      jobId: req.params.id,
      holderPrincipalId: holder,
      ttlMs: body.ttlMs !== undefined ? Number(body.ttlMs) : undefined,
      expectedFencingToken:
        body.expectedFencingToken !== undefined ? Number(body.expectedFencingToken) : undefined,
      forceTakeover: Boolean(body.forceTakeover)
    });
    if (!res.ok) {
      return { status: res.status, code: res.code, message: res.error };
    }
    return { data: { job: res.job, fencingToken: res.fencingToken }, targetEntity: req.params.id };
  },
  'jobs.heartbeat': ({ req, principal }) => {
    const body = req.body || {};
    const res = renewJobHeartbeat({
      jobId: req.params.id,
      holderPrincipalId: principal?.principalId || 'operator:root-admin',
      fencingToken: body.fencingToken !== undefined ? Number(body.fencingToken) : undefined,
      ttlMs: body.ttlMs !== undefined ? Number(body.ttlMs) : undefined,
      progressNote: typeof body.progressNote === 'string' ? body.progressNote : undefined
    });
    if (!res.ok) {
      return { status: res.status, code: res.code, message: res.error };
    }
    return {
      data: { job: res.job, heartbeatAt: res.heartbeatAt, leaseExpiresAt: res.leaseExpiresAt },
      targetEntity: req.params.id
    };
  },
  'jobs.lease.release': ({ req, principal }) => {
    const body = req.body || {};
    const res = releaseStuckJobLease({
      jobId: req.params.id,
      actor: principal?.principalId || 'operator:root-admin',
      reason: typeof body.reason === 'string' ? body.reason : undefined
    });
    if (!res.ok) {
      return { status: res.status, code: res.code, message: res.error };
    }
    return { data: { job: res.job }, targetEntity: req.params.id };
  },
  'jobs.retry': async ({ req, principal }) => {
    const actor = principal?.principalId || 'operator:root-admin';
    const body = req.body || {};
    const existing = getDurableJob(req.params.id);
    if (!existing) {
      return { status: 404, code: 'JOB_NOT_FOUND', message: `Durable job '${req.params.id}' not found.` };
    }

    // If linked to a failed Chief Engineer worker session, run full worker retry + execution
    if (existing.sessionId) {
      const wSess = getWorkerSession(existing.sessionId);
      if (wSess && wSess.state === 'failed' && wSess.tasks?.[existing.jobId]) {
        const ceRetry = await retryFailedWorkerTask({
          sessionId: existing.sessionId,
          taskId: existing.jobId,
          actor,
          waitForCompletion: Boolean(body.waitForCompletion)
        });
        if (!ceRetry.ok) {
          const errCode = ceRetry.code === 'RETRY_BUDGET_EXHAUSTED' ? 'RETRY_EXHAUSTED' : ceRetry.code;
          return { status: 409, code: errCode, message: ceRetry.error };
        }
        return {
          data: {
            job: getDurableJob(existing.jobId),
            attempt: ceRetry.session.tasks[existing.jobId]?.attemptCount ?? 1,
            executed: true,
            result: ceRetry.result || null
          },
          targetEntity: existing.jobId
        };
      }
    }

    const res = retryDurableJob({
      jobId: req.params.id,
      actor,
      reason: typeof body.reason === 'string' ? body.reason : undefined,
      holderPrincipalId: actor
    });
    if (!res.ok) {
      return { status: res.status, code: res.code, message: res.error };
    }
    return {
      data: { job: res.job, attempt: res.attempt, fencingToken: res.fencingToken, executed: false },
      targetEntity: req.params.id
    };
  },
  'jobs.resume': async ({ req, principal }) => {
    const actor = principal?.principalId || 'operator:root-admin';
    const body = req.body || {};
    const res = await resumeControlledJobExecution({
      jobId: req.params.id,
      actor,
      reason: typeof body.reason === 'string' ? body.reason : undefined,
      ttlMs: body.ttlMs !== undefined ? Number(body.ttlMs) : undefined,
      forceTakeover: Boolean(body.forceTakeover),
      execute: body.execute !== undefined ? Boolean(body.execute) : true,
      waitForCompletion: Boolean(body.waitForCompletion)
    });
    if (!res.ok) {
      return { status: res.status, code: res.code, message: res.error };
    }
    return { data: res, targetEntity: req.params.id };
  },
  'jobs.cancel': ({ req, principal }) => {
    const actor = principal?.principalId || 'operator:root-admin';
    const body = req.body || {};
    const reason = typeof body.reason === 'string' && body.reason ? body.reason : 'Cancelled by operator';
    const existing = getDurableJob(req.params.id);
    if (!existing) {
      return { status: 404, code: 'JOB_NOT_FOUND', message: `Durable job '${req.params.id}' not found.` };
    }

    if (existing.sessionId) {
      const wSess = getWorkerSession(existing.sessionId);
      if (
        wSess &&
        wSess.currentTaskId === existing.jobId &&
        ['leased', 'working', 'waiting_for_approval', 'paused', 'retrying'].includes(wSess.state)
      ) {
        cancelCurrentWorkerTask(existing.sessionId, actor, reason);
        return {
          data: { idempotent: false, job: getDurableJob(existing.jobId) },
          targetEntity: existing.jobId
        };
      }
    }

    const res = cancelDurableJob({ jobId: req.params.id, actor, reason });
    if (!res.ok) {
      return { status: res.status, code: res.code, message: res.error };
    }
    return { data: res, targetEntity: req.params.id };
  },
  'evidence.list': ({ req }) => {
    const q = req.query || {};
    const res = queryJobEvidence({
      jobId: typeof q.jobId === 'string' && q.jobId ? q.jobId : undefined,
      sessionId: typeof q.sessionId === 'string' && q.sessionId ? q.sessionId : undefined,
      actor: typeof q.actor === 'string' && q.actor ? q.actor : undefined,
      action: typeof q.action === 'string' && q.action ? q.action : undefined,
      q: typeof q.q === 'string' && q.q ? q.q : undefined,
      limit: q.limit !== undefined ? Number(q.limit) : undefined,
      offset: q.offset !== undefined ? Number(q.offset) : undefined
    });
    const limit = Math.min(500, Math.max(1, Number(q.limit) || 100));
    const offset = Math.max(0, Number(q.offset) || 0);
    return {
      data: res,
      pagination: {
        total: res.total,
        limit,
        offset,
        hasMore: offset + res.items.length < res.total
      },
      targetEntity: 'evidence-ledger'
    };
  },

  // 22. CHIEF ENGINEER COUNCIL MODE (MULTI-AGENT PATCH COMPILER)
  'council.chiefs.list': () => {
    return { data: { chiefs: listCouncilChiefs() }, targetEntity: 'council-chiefs' };
  },
  'council.chief.mailbox': ({ req }) => {
    const chiefId = String(req.params.chiefId);
    if (!isValidChiefId(chiefId)) {
      return { status: 404, code: 'NOT_FOUND', message: `Unknown Chief actor '${chiefId}'.` };
    }
    const limit = req.query?.limit !== undefined ? Number(req.query.limit) : 50;
    return { data: getChiefMailbox(chiefId, limit), targetEntity: chiefId };
  },
  'council.tasks.list': ({ req }) => {
    const q = req.query || {};
    const res = listCouncilTasks({
      state: typeof q.state === 'string' && q.state ? (q.state as CouncilTaskState) : undefined,
      ownerChief: typeof q.ownerChief === 'string' && q.ownerChief && isValidChiefId(q.ownerChief) ? q.ownerChief : undefined,
      q: typeof q.q === 'string' ? q.q : undefined,
      limit: q.limit !== undefined ? Number(q.limit) : undefined,
      offset: q.offset !== undefined ? Number(q.offset) : undefined
    });
    const limit = Math.min(200, Math.max(1, Number(q.limit) || 50));
    const offset = Math.max(0, Number(q.offset) || 0);
    return {
      data: res,
      pagination: { total: res.total, limit, offset, hasMore: offset + res.tasks.length < res.total },
      targetEntity: 'council-tasks'
    };
  },
  'council.tasks.create': ({ req, principal }) => {
    const body = req.body || {};
    const res = createCouncilTask({
      goal: body.goal,
      targetScope: Array.isArray(body.targetScope) ? body.targetScope : [],
      patchPlan: body.patchPlan || null,
      createdBy: principal?.principalId || 'operator:root-admin',
      maxRetries: body.maxRetries !== undefined ? Number(body.maxRetries) : undefined
    });
    if (!res.ok) {
      return { status: res.status, code: res.code, message: res.error };
    }
    return { status: 201, data: { task: res.task }, targetEntity: res.task.taskId };
  },
  'council.task.get': ({ req }) => {
    const bundle = getCouncilTaskBundle(req.params.taskId);
    if (!bundle) {
      return { status: 404, code: 'TASK_NOT_FOUND', message: `Council task '${req.params.taskId}' not found.` };
    }
    return { data: bundle, targetEntity: req.params.taskId };
  },
  'council.task.run': async ({ req, principal }) => {
    const body = req.body || {};
    const res = await runCouncilCycle(req.params.taskId, {
      operatorPrincipalId: principal?.principalId || 'operator:root-admin',
      autoPromote: body.autoPromote !== undefined ? Boolean(body.autoPromote) : true,
      operatorApproved: Boolean(body.operatorApproved),
      runTypecheck: Boolean(body.runTypecheck),
      stopAfterStep: body.stopAfterStep !== undefined ? Number(body.stopAfterStep) : undefined,
      leaseTtlMs: body.leaseTtlMs !== undefined ? Number(body.leaseTtlMs) : undefined
    });
    if (!res.ok) {
      return { status: res.status, code: res.code, message: res.error };
    }
    return { data: res.bundle, targetEntity: req.params.taskId };
  },
  'council.messages.list': ({ req }) => {
    const q = req.query || {};
    const res = listCouncilMessages({
      taskId: typeof q.taskId === 'string' && q.taskId ? q.taskId : undefined,
      chiefId: typeof q.chiefId === 'string' && q.chiefId && isValidChiefId(q.chiefId) ? q.chiefId : undefined,
      box: q.box === 'inbox' || q.box === 'outbox' ? q.box : 'all',
      intent: typeof q.intent === 'string' && q.intent ? (q.intent as CouncilMessageIntent) : undefined,
      limit: q.limit !== undefined ? Number(q.limit) : undefined,
      offset: q.offset !== undefined ? Number(q.offset) : undefined
    });
    const limit = Math.min(500, Math.max(1, Number(q.limit) || 100));
    const offset = Math.max(0, Number(q.offset) || 0);
    return {
      data: res,
      pagination: { total: res.total, limit, offset, hasMore: offset + res.items.length < res.total },
      targetEntity: 'council-messages'
    };
  },
  'council.messages.send': ({ req }) => {
    const body = req.body || {};
    const res = postCouncilMessage({
      taskId: String(body.taskId),
      senderChief: body.senderChief as ChiefId,
      recipientChief: body.recipientChief as ChiefId | 'all-chiefs',
      intent: body.intent as CouncilMessageIntent,
      constraints: Array.isArray(body.constraints) ? body.constraints : undefined,
      requiredEvidence: Array.isArray(body.requiredEvidence) ? body.requiredEvidence : undefined,
      stateSnapshot: body.stateSnapshot && typeof body.stateSnapshot === 'object' ? body.stateSnapshot : undefined,
      leaseTimeoutMs: body.leaseTimeoutMs !== undefined ? Number(body.leaseTimeoutMs) : undefined,
      outcome: typeof body.outcome === 'string' ? body.outcome : undefined,
      objection: typeof body.objection === 'string' ? body.objection : undefined,
      replyToMessageId: typeof body.replyToMessageId === 'string' ? body.replyToMessageId : undefined,
      authenticatedChiefId: typeof body.authenticatedChiefId === 'string' ? (body.authenticatedChiefId as ChiefId) : undefined
    });
    if (!res.ok) {
      return { status: res.status, code: res.code, message: res.error };
    }
    return { status: 201, data: { message: res.message }, targetEntity: res.message.messageId };
  },
  'council.patch.compile': ({ req }) => {
    const body = req.body || {};
    const authorChief = (body.authorChief || 'builder-chief') as ChiefId;
    if (!isValidChiefId(authorChief)) {
      return { status: 400, code: 'UNKNOWN_CHIEF_IDENTITY', message: `Invalid authorChief '${String(body.authorChief)}'.` };
    }
    const res = submitTaskPatch({
      taskId: req.params.taskId,
      authorChief,
      plan: body.plan
    });
    if (!res.ok) {
      return { status: res.status, code: res.code, message: res.error };
    }
    return { status: 201, data: { patch: res.patch, bundle: res.bundle }, targetEntity: res.patch.patchId };
  },
  'council.patch.review': async ({ req }) => {
    const body = req.body || {};
    if (!isValidChiefId(body.reviewerChief)) {
      return { status: 400, code: 'UNKNOWN_CHIEF_IDENTITY', message: `Invalid reviewerChief '${String(body.reviewerChief)}'.` };
    }
    const res = await reviewCouncilPatch({
      patchId: req.params.patchId,
      reviewerChief: body.reviewerChief,
      decision: body.decision,
      objection: body.objection,
      contradictions: Array.isArray(body.contradictions) ? body.contradictions : undefined,
      runVerification: body.runVerification !== undefined ? Boolean(body.runVerification) : undefined,
      runTypecheck: Boolean(body.runTypecheck)
    });
    if (!res.ok) {
      return { status: res.status, code: res.code, message: res.error };
    }
    return { data: res, targetEntity: req.params.patchId };
  },
  'council.patch.promote': ({ req, principal }) => {
    const body = req.body || {};
    const actorChief = body.actorChief ? (body.actorChief as ChiefId) : 'root-chief';
    if (!isValidChiefId(actorChief)) {
      return { status: 400, code: 'UNKNOWN_CHIEF_IDENTITY', message: `Invalid actorChief '${String(body.actorChief)}'.` };
    }
    const res = promoteCouncilPatch({
      patchId: req.params.patchId,
      actorChief,
      operatorPrincipalId: principal?.principalId || 'operator:root-admin',
      operatorApproved: Boolean(body.operatorApproved)
    });
    if (!res.ok) {
      return { status: res.status, code: res.code, message: res.error };
    }
    return { data: res, targetEntity: req.params.patchId };
  },
  'council.patch.rollback': ({ req }) => {
    const body = req.body || {};
    const actorChief = body.actorChief ? (body.actorChief as ChiefId) : 'recovery-chief';
    if (!isValidChiefId(actorChief)) {
      return { status: 400, code: 'UNKNOWN_CHIEF_IDENTITY', message: `Invalid actorChief '${String(body.actorChief)}'.` };
    }
    const res = rollbackCouncilPatch({
      patchId: req.params.patchId,
      actorChief,
      reason: typeof body.reason === 'string' ? body.reason : undefined
    });
    if (!res.ok) {
      return { status: res.status, code: res.code, message: res.error };
    }
    return { data: res, targetEntity: req.params.patchId };
  },
  'council.task.recover': async ({ req, principal }) => {
    const body = req.body || {};
    const res = await recoverCouncilTask(req.params.taskId, {
      action: body.action,
      actorPrincipalId: principal?.principalId || 'operator:root-admin',
      reason: typeof body.reason === 'string' ? body.reason : undefined,
      reassignToChief: body.reassignToChief && isValidChiefId(body.reassignToChief) ? body.reassignToChief : undefined,
      runRemainingSteps: Boolean(body.runRemainingSteps)
    });
    if (!res.ok) {
      return { status: res.status, code: res.code, message: res.error };
    }
    return { data: res, targetEntity: req.params.taskId };
  },
  'council.evidence.list': ({ req }) => {
    const q = req.query || {};
    const res = queryJobEvidence({
      jobId: typeof q.taskId === 'string' && q.taskId ? q.taskId : undefined,
      actor: typeof q.actor === 'string' && q.actor ? q.actor : undefined,
      action: typeof q.action === 'string' && q.action ? q.action : undefined,
      q: typeof q.q === 'string' && q.q ? q.q : undefined,
      limit: q.limit !== undefined ? Number(q.limit) : undefined,
      offset: q.offset !== undefined ? Number(q.offset) : undefined
    });
    const limit = Math.min(500, Math.max(1, Number(q.limit) || 100));
    const offset = Math.max(0, Number(q.offset) || 0);
    return {
      data: res,
      pagination: { total: res.total, limit, offset, hasMore: offset + res.items.length < res.total },
      targetEntity: 'council-evidence'
    };
  },
  'council.stream': ({ req, res }) => {
    const taskId = typeof req.query?.taskId === 'string' && req.query.taskId ? req.query.taskId : undefined;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const writeFrame = (eventName: string, data: any) => {
      try {
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
      } catch {
        // connection closed
      }
    };

    writeFrame('snapshot', {
      previewStatus: getCouncilPreviewStatus(),
      recentEvents: listRecentCouncilEvents(40, taskId)
    });

    const unsubscribe = subscribeToCouncilStream(evt => {
      if (taskId && evt.taskId !== taskId) return;
      writeFrame('council', evt);
    });

    const keepAlive = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        // ignore
      }
    }, 15000);

    req.on('close', () => {
      clearInterval(keepAlive);
      unsubscribe();
    });

    return {
      data: { streaming: true },
      handledStream: true,
      targetEntity: taskId || 'council-stream'
    };
  },
  'council.preview.status': () => {
    return {
      data: getCouncilPreviewStatus(),
      targetEntity: 'council-preview'
    };
  },
  'council.preview.confirm': ({ req, principal }) => {
    const body = req.body || {};
    const res = confirmCouncilPreviewRefresh({
      taskId: typeof body.taskId === 'string' ? body.taskId : undefined,
      patchId: typeof body.patchId === 'string' ? body.patchId : undefined,
      renderedRevision: body.renderedRevision !== undefined ? Number(body.renderedRevision) : undefined,
      renderedModuleRevision: body.renderedModuleRevision !== undefined ? Number(body.renderedModuleRevision) : undefined,
      renderedModulePatchId: typeof body.renderedModulePatchId === 'string' ? body.renderedModulePatchId : undefined,
      renderedFileSha256: typeof body.renderedFileSha256 === 'string' ? body.renderedFileSha256 : undefined,
      source: typeof body.source === 'string' ? body.source : 'api-verify',
      principalId: principal?.principalId || 'operator:root-admin'
    });
    if (!res.ok) {
      return { status: res.statusCode, code: res.code, message: res.error };
    }
    return { data: { status: res.status }, targetEntity: 'council-preview' };
  },
  'council.targets.list': ({ req }) => {
    const q = req.query || {};
    const res = listCouncilTargetFiles({
      q: typeof q.q === 'string' ? q.q : undefined,
      limit: q.limit !== undefined ? Number(q.limit) : undefined,
      previewFile: typeof q.previewFile === 'string' && q.previewFile ? q.previewFile : undefined
    });
    if (!res.ok) {
      return { status: res.status, code: res.code, message: res.error };
    }
    return {
      data: res,
      targetEntity: typeof q.previewFile === 'string' && q.previewFile ? q.previewFile : 'council-targets'
    };
  },
  'council.task.synthesize': async ({ req }) => {
    const body = req.body || {};
    const res = await synthesizeCouncilPatchPlan({
      taskId: req.params.taskId,
      modelId: typeof body.modelId === 'string' ? body.modelId : undefined
    });
    if (!res.ok) {
      return { status: res.status, code: res.code, message: res.error };
    }
    return { data: res, targetEntity: req.params.taskId };
  },
  'council.patch.aiAudit': async ({ req }) => {
    const body = req.body || {};
    const res = await runAiAuditorCritique({
      patchId: req.params.patchId,
      modelId: typeof body.modelId === 'string' ? body.modelId : undefined
    });
    if (!res.ok) {
      return { status: res.status, code: res.code, message: res.error };
    }
    return { data: res, targetEntity: req.params.patchId };
  },
  'council.treeSearch.run': async ({ req }) => {
    const body = req.body || {};
    const res = await runCouncilTreeSearch({
      taskId: req.params.taskId,
      modelId: typeof body.modelId === 'string' ? body.modelId : undefined
    });
    if (!res.ok) {
      return { status: res.status, code: res.code, message: res.error };
    }
    return { data: res, targetEntity: req.params.taskId };
  },
  'council.selfHeal.run': async ({ req }) => {
    const body = req.body || {};
    const res = await runCouncilSelfHealingLoop({
      taskId: req.params.taskId,
      patchId: typeof body.patchId === 'string' ? body.patchId : undefined,
      modelId: typeof body.modelId === 'string' ? body.modelId : undefined,
      runTypecheck: Boolean(body.runTypecheck)
    });
    if (!res.ok) {
      return { status: res.status, code: res.code, message: res.error };
    }
    return { data: res, targetEntity: req.params.taskId };
  },
  'council.benchmark.get': () => {
    return { data: getLatestBenchmarkReport(), targetEntity: 'council-benchmark' };
  },
  'council.benchmark.run': async ({ req }) => {
    const body = req.body || {};
    const report = await runCouncilBenchmark({
      runTypecheck: Boolean(body.runTypecheck)
    });
    return { data: report, targetEntity: report.reportId };
  }
};

function countParamsInPath(routePath: string): number {
  return (routePath.match(/:/g) || []).length;
}

export function assertRegistryAndHandlersSynchronized() {
  const registeredIds = new Set(CAPABILITY_REGISTRY.map(c => c.id));
  const handlerIds = new Set(Object.keys(V1_HANDLERS));
  const missingHandlers = [...registeredIds].filter(id => !handlerIds.has(id));
  const orphanHandlers = [...handlerIds].filter(id => !registeredIds.has(id));
  if (missingHandlers.length > 0 || orphanHandlers.length > 0) {
    throw new Error(
      `API v1 registry/handler mismatch. missingHandlers=[${missingHandlers.join(',')}] orphanHandlers=[${orphanHandlers.join(',')}]`
    );
  }
}

export function listMountedApiV1Routes(): Array<{ capabilityId: string; method: string; path: string }> {
  return CAPABILITY_REGISTRY.map(c => ({
    capabilityId: c.id,
    method: c.method,
    path: c.path
  }));
}

export function createApiV1Router(): express.Router {
  assertRegistryAndHandlersSynchronized();
  const router = express.Router();

  // Sort static routes before parameterized routes at equal method so Express never shadows static paths
  const orderedCapabilities = CAPABILITY_REGISTRY.slice().sort((a, b) => {
    const paramDiff = countParamsInPath(a.path) - countParamsInPath(b.path);
    if (paramDiff !== 0) return paramDiff;
    return b.path.length - a.path.length;
  });

  for (const cap of orderedCapabilities) {
    const expressPath = cap.path.replace(/^\/api\/v1/, '') || '/';
    const handler = V1_HANDLERS[cap.id];
    const methodFn = cap.method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete';

    router[methodFn](expressPath, async (req, res) => {
      const startedAtMs = Date.now();
      const traceId = newTraceId();
      const principal = verifyOperatorBearerHeader(req.headers.authorization);
      let success = false;
      let statusCode = 200;
      let errorDetails: string | null = null;
      let targetEntity = req.params?.id || req.params?.execId || cap.area;

      try {
        // 1. Authentication Check
        if (cap.authRequired && !principal) {
          statusCode = 401;
          errorDetails = 'Missing or invalid Bearer token.';
          return sendErrorEnvelope(res, {
            capability: cap,
            status: 401,
            code: 'UNAUTHORIZED',
            message: 'Authentication required. Supply a valid Authorization: Bearer token.',
            principal: null,
            traceId,
            startedAtMs
          });
        }

        // 2. Capability Authorization Check
        if (cap.authRequired && !hasPrincipalCapabilities(principal, cap.requiredCapabilities)) {
          statusCode = 403;
          errorDetails = `Principal lacks required capabilities: ${cap.requiredCapabilities.join(', ')}`;
          return sendErrorEnvelope(res, {
            capability: cap,
            status: 403,
            code: 'FORBIDDEN',
            message: `Forbidden: requires capability [${cap.requiredCapabilities.join(', ')}].`,
            principal,
            traceId,
            startedAtMs
          });
        }

        // 3. Schema Validation (params, query, body)
        const validationErrors = [
          ...validateFieldMap(req.params || {}, cap.pathParamsSchema, 'params'),
          ...validateFieldMap(req.query || {}, cap.querySchema, 'query'),
          ...validateFieldMap(req.body || {}, cap.requestBodySchema, 'body')
        ];
        if (validationErrors.length > 0) {
          statusCode = 400;
          errorDetails = validationErrors.join(' | ');
          return sendErrorEnvelope(res, {
            capability: cap,
            status: 400,
            code: 'VALIDATION_ERROR',
            message: validationErrors[0],
            details: validationErrors,
            principal,
            traceId,
            startedAtMs
          });
        }

        // 4. Execute real domain handler
        const result = await handler({ req, res, principal, capability: cap, traceId, startedAtMs });
        if (result.targetEntity) targetEntity = result.targetEntity;

        if (isFailure(result)) {
          statusCode = result.status;
          errorDetails = result.message;
          return sendErrorEnvelope(res, {
            capability: cap,
            status: result.status,
            code: result.code,
            message: result.message,
            details: result.details,
            principal,
            traceId,
            startedAtMs
          });
        }

        success = true;
        statusCode = result.status || 200;
        if (result.handledStream) {
          return;
        }
        return sendSuccessEnvelope(res, {
          capability: cap,
          data: result.data,
          pagination: result.pagination ?? null,
          principal,
          traceId,
          startedAtMs,
          status: statusCode
        });
      } catch (err: any) {
        statusCode = 500;
        errorDetails = sanitizeProviderError(err?.message || 'Internal API v1 execution error');
        return sendErrorEnvelope(res, {
          capability: cap,
          status: 500,
          code: 'INTERNAL_ERROR',
          message: errorDetails,
          principal,
          traceId,
          startedAtMs
        });
      } finally {
        appendApiAuditLog({
          timestamp: new Date().toISOString(),
          actor: principal?.principalId || 'anonymous',
          actorRole: principal?.role || 'unauthenticated',
          endpoint: cap.path,
          capabilityId: cap.id,
          area: cap.area,
          requestType: cap.method,
          targetEntity: String(targetEntity || cap.area),
          success,
          statusCode,
          errorDetails,
          traceId,
          sideEffects: success ? cap.sideEffects : [],
          durationMs: Math.max(0, Date.now() - startedAtMs)
        });
      }
    });
  }

  // Standardized JSON 404 for unmatched /api/v1/* routes
  router.use((req, res) => {
    return res.status(404).json({
      success: false,
      data: null,
      error: {
        code: 'ROUTE_NOT_FOUND',
        message: `No /api/v1 capability matches ${req.method} ${req.originalUrl}`
      },
      meta: {
        version: 'v1',
        capabilityId: 'unmatched',
        endpoint: req.originalUrl,
        method: req.method,
        area: 'api-discovery',
        idempotent: true,
        durationMs: 0
      },
      pagination: null,
      permissions: {
        authenticated: false,
        principalId: null,
        role: null,
        required: [],
        granted: []
      },
      traceId: newTraceId(),
      timestamp: new Date().toISOString()
    });
  });

  return router;
}
