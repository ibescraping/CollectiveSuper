import crypto from 'crypto';
import { EventEmitter } from 'events';
import path from 'path';
import { getDb, withTransaction } from './sef/persistence.ts';
import { redactSensitiveString, recordOtelEvent } from './sef/observability.ts';
import {
  ALLOWED_STATE_TRANSITIONS,
  ApprovalBoundaryCategory,
  ChiefEngineerWorkerState
} from './chiefEngineerRegistry.ts';
import {
  acquireJobLease,
  appendJobEvidence,
  cancelDurableJob,
  createJobCheckpoint,
  createOrSyncDurableJob,
  failDurableJob,
  getDurableJob,
  releaseStuckJobLease,
  renewJobHeartbeat,
  verifyAndCompleteJob
} from './durableExecution.ts';

export interface WorkerPermissionProfile {
  safeMode: boolean;
  allowedTools: string[];
  disallowedTools: string[];
  allowedFiles: string[];
  disallowedFiles: string[];
  networkScope: 'disabled' | 'local-only' | 'restricted-allowlist' | 'standard';
  allowDestructive: boolean;
  allowShellCommands: boolean;
  updatedAt: string;
  updatedBy: string;
}

export interface WorkerLease {
  leaseId: string;
  holderPrincipalId: string;
  fencingToken: number;
  acquiredAt: string;
  expiresAt: string;
  lastHeartbeatAt: string;
  active: boolean;
}

export interface ChiefEngineerTaskContract {
  taskId: string;
  title: string;
  instruction: string;
  scope: 'workspace-read' | 'workspace-propose' | 'controlled-execution' | 'full-supervised';
  allowedTools: string[];
  disallowedTools: string[];
  allowedFiles: string[];
  disallowedFiles: string[];
  outputFormat: 'structured-json' | 'markdown' | 'unified-diff';
  timeoutMs: number;
  retryPolicy: {
    maxRetries: number;
    backoffMs: number;
  };
  approvalPolicy: 'ALWAYS_ASK_RISKY' | 'ASK_ALL_MUTATIONS' | 'STRICT_READ_ONLY';
  priority: 'low' | 'normal' | 'high' | 'critical';
  creator: string;
  timestamp: string;
  traceId: string;
  executionMode: 'gemini' | 'tool_plan' | 'auto';
  modelId: string;
  terminalSessionId?: string;
  toolPlan?: Array<{ toolName: string; args: Record<string, any> }>;
}

export interface ChiefEngineerResultContract {
  taskId: string;
  status: 'completed' | 'failed' | 'cancelled' | 'paused' | 'stopped' | 'waiting_for_approval' | 'running';
  summary: string;
  stepsPerformed: Array<{
    stepIndex: number;
    action: string;
    toolName?: string;
    status: string;
    timestamp: string;
  }>;
  filesInspected: string[];
  filesChanged: string[];
  toolsUsed: string[];
  approvalsRequested: string[];
  approvalsGranted: string[];
  approvalsDenied: string[];
  artifactsCreated: string[];
  errors: Array<{ code: string; message: string; timestamp: string }>;
  warnings: string[];
  timestamps: {
    createdAt: string;
    startedAt?: string;
    finishedAt?: string;
    durationMs?: number;
  };
  traceId: string;
  nextRecommendedAction: string;
  reply?: string;
}

export interface ApprovalRequestRecord {
  approvalId: string;
  taskId: string;
  category: ApprovalBoundaryCategory;
  toolName: string;
  target: string;
  reason: string;
  argsSummary: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  requestedBy: string;
  requestedAt: string;
  decidedBy?: string;
  decidedAt?: string;
  decisionNote?: string;
  traceId: string;
}

export interface ClarificationRequestRecord {
  clarificationId: string;
  taskId?: string;
  question: string;
  answer?: string;
  requestedBy: string;
  requestedAt: string;
  answeredBy?: string;
  answeredAt?: string;
  status: 'OPEN' | 'ANSWERED';
}

export interface WorkerLogEntry {
  logId: string;
  level: 'info' | 'warn' | 'error' | 'debug' | 'state' | 'tool' | 'approval';
  message: string;
  taskId?: string;
  state: ChiefEngineerWorkerState;
  traceId: string;
  timestamp: string;
  metadata?: Record<string, any>;
}

export interface WorkerArtifactRecord {
  artifactId: string;
  taskId?: string;
  kind: 'proposal-diff' | 'verification-report' | 'task-result' | 'tool-output' | 'slsa-attestation' | 'export-bundle';
  name: string;
  path?: string;
  sha256?: string;
  createdAt: string;
  summary: string;
  content?: any;
}

export interface WorkerPlanStep {
  index: number;
  title: string;
  toolName?: string;
  target?: string;
  status: 'pending' | 'running' | 'waiting_for_approval' | 'completed' | 'failed' | 'blocked' | 'skipped';
}

export interface WorkerPlan {
  planId: string;
  taskId?: string;
  summary: string;
  steps: WorkerPlanStep[];
  updatedAt: string;
}

export interface WorkerAuditEvent {
  auditId: string;
  sessionId: string;
  actor: string;
  timestamp: string;
  action: string;
  target: string;
  result: 'SUCCESS' | 'DENIED' | 'FAILED' | 'PENDING' | 'INFO';
  error?: string;
  traceId: string;
  details?: Record<string, any>;
}

export interface ChiefEngineerTaskRecord {
  contract: ChiefEngineerTaskContract;
  result: ChiefEngineerResultContract;
  attemptCount: number;
  stateSnapshotBefore?: {
    permissionProfile: WorkerPermissionProfile;
    modelId: string;
    state: ChiefEngineerWorkerState;
  };
}

export interface ReplayExecutionRecord {
  replayId: string;
  sourceTaskId: string;
  replayedTaskId: string;
  triggeredBy: string;
  triggeredAt: string;
  traceId: string;
}

export interface StateTransitionRecord {
  stateId: string;
  from: ChiefEngineerWorkerState;
  to: ChiefEngineerWorkerState;
  actor: string;
  reason: string;
  timestamp: string;
  traceId: string;
}

export interface ChiefEngineerWorkerSession {
  sessionId: string;
  workerId: string;
  aiDeveloperSessionId: string;
  projectId: string;
  title: string;
  modelId: string;
  state: ChiefEngineerWorkerState;
  stateId: string;
  stateSeq: number;
  traceId: string;
  lease: WorkerLease | null;
  heartbeatAt: string;
  currentTaskId: string | null;
  taskQueue: ChiefEngineerTaskContract[];
  tasks: Record<string, ChiefEngineerTaskRecord>;
  taskOrder: string[];
  currentPlan: WorkerPlan | null;
  permissionProfile: WorkerPermissionProfile;
  approvals: ApprovalRequestRecord[];
  clarifications: ClarificationRequestRecord[];
  logs: WorkerLogEntry[];
  artifacts: WorkerArtifactRecord[];
  transitionHistory: StateTransitionRecord[];
  replayHistory: ReplayExecutionRecord[];
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  lastError?: string | null;
}

export type WorkerStreamPacket = {
  eventId: string;
  sessionId: string;
  workerId: string;
  type:
    | 'state_change'
    | 'log'
    | 'task_progress'
    | 'plan_update'
    | 'approval_requested'
    | 'approval_decided'
    | 'artifact'
    | 'error'
    | 'completion'
    | 'permission_change'
    | 'lease_change'
    | 'clarification';
  state: ChiefEngineerWorkerState;
  stateId: string;
  taskId?: string | null;
  traceId: string;
  timestamp: string;
  payload: any;
};

// ============================================================================
// IN-MEMORY RUNTIME COORDINATION (PAUSE/CANCEL/APPROVAL WAITERS & STREAMING)
// ============================================================================

const streamBus = new EventEmitter();
streamBus.setMaxListeners(200);

interface PendingApprovalWaiter {
  approvalId: string;
  sessionId: string;
  resolve: (decision: { approved: boolean; decidedBy: string; note?: string }) => void;
}

interface ActiveTaskControl {
  taskId: string;
  abortController: AbortController;
  cancelled: boolean;
  stopped: boolean;
  paused: boolean;
  resumeResolvers: Array<() => void>;
}

const pendingApprovals = new Map<string, PendingApprovalWaiter>();
const activeTaskControls = new Map<string, ActiveTaskControl>();
let queueDrainCallback: ((sessionId: string, actor: string) => void) | null = null;

export function registerQueueDrainHandler(fn: (sessionId: string, actor: string) => void): void {
  queueDrainCallback = fn;
}

const MAX_LOGS_PER_SESSION = 300;
const MAX_ARTIFACTS_PER_SESSION = 150;
const MAX_TRANSITIONS_PER_SESSION = 200;

const READ_ONLY_TOOLS = new Set([
  'project_list_files',
  'project_read_file',
  'project_ast_skeleton',
  'project_search_source',
  'project_passport_summary',
  'project_change_impact',
  'red_team_cve_audit',
  'terminal_backend_status',
  'terminal_workspace_manifest',
  'terminal_session_status',
  'project_run_typescript_lint',
  'project_run_build',
  'git_status_and_diff',
  'package_list_dependencies',
  'project_search_todos',
  'project_code_metrics',
  'project_list_directory_tree',
  'project_analyze_security_rules',
  'project_run_linter_fix',
  'project_search_regex',
  'project_git_blame_file',
  'project_list_git_branches',
  'project_analyze_bundle_size',
  'project_check_unused_exports',
  'project_extract_function_signature',
  'project_audit_env_vars',
  'project_search_dependencies_vulnerabilities',
  'project_list_api_endpoints',
  'project_get_file_history',
  'project_format_code_check',
  'project_validate_json_schema',
  'project_search_api_payloads',
  'project_check_memory_usage',
  'project_list_database_schemas',
  'project_analyze_error_logs',
  'project_verify_file_integrity',
  'project_get_git_commit_details',
  'project_check_port_status',
  'project_optimize_imports',
  'project_generate_unit_test_scaffold',
  'project_check_circular_dependencies',
  'project_profile_execution_speed',
  'project_generate_architecture_diagram',
  'project_run_comprehensive_audit',
  'project_inspect_git_diff_summary',
  'project_simulate_load_test',
  'cloud_run_container_status',
  'project_find_duplicate_code',
  'project_generate_patch_file',
  'project_inspect_call_graph',
  'unified_registry_parity_audit'
]);

const CONDITIONAL_READ_ONLY_ACTIONS: Record<string, ReadonlySet<string>> = {
  capability_factory_search_or_create: new Set(['search', 'list_requests', 'list_specs']),
  capability_router_route_and_compile: new Set(['list_workflows', 'list_missing']),
  evidence_lineage_inspect: new Set(['list_evidence', 'lineage_graph', 'lineage_trail', 'list_lessons', 'list_status_items']),
  evaluation_integrity_inspect_or_run: new Set(['list_benchmarks', 'list_baselines', 'list_evaluations', 'list_proposals']),
  project_brain_query_or_record: new Set(['summary', 'list_adrs', 'list_defects', 'list_tasks', 'list_evidence'])
};

export function isToolInvocationReadOnly(toolName: string, args: Record<string, any> = {}): boolean {
  if (READ_ONLY_TOOLS.has(toolName)) return true;
  const allowedActions = CONDITIONAL_READ_ONLY_ACTIONS[toolName];
  if (!allowedActions) return false;
  const action = String(args?.action || '').trim();
  return allowedActions.has(action);
}

const SHELL_TOOLS = new Set([
  'terminal_session_create',
  'terminal_command_execute',
  'terminal_session_snapshot',
  'terminal_session_close',
  'project_run_tests',
  'project_run_unit_tests'
]);

const DESTRUCTIVE_OR_DIRECT_WRITE_TOOLS = new Set([
  'project_refactor_symbol',
  'project_rollback_proposal',
  'mission_create_and_run',
  'cloud_run_launch_container',
  'cloud_run_stop_container',
  'run_blackout_cycle'
]);

const NETWORK_TOOLS = new Set([
  'cloud_run_launch_container',
  'query_cve_reachability'
]);

function nextTraceId(prefix = 'ce-tr'): string {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
}

function nextStateId(session: ChiefEngineerWorkerSession): string {
  session.stateSeq = (session.stateSeq || 0) + 1;
  return `st-${session.stateSeq.toString().padStart(4, '0')}-${crypto.randomBytes(2).toString('hex')}`;
}

function defaultPermissionProfile(actor: string, safeMode = false): WorkerPermissionProfile {
  return {
    safeMode,
    allowedTools: ['*'],
    disallowedTools: [],
    allowedFiles: ['*'],
    disallowedFiles: ['.env', '.env.*', '.data/**', '.git/**'],
    networkScope: safeMode ? 'disabled' : 'standard',
    allowDestructive: !safeMode,
    allowShellCommands: !safeMode,
    updatedAt: new Date().toISOString(),
    updatedBy: actor
  };
}

function emitStreamPacket(
  session: ChiefEngineerWorkerSession,
  type: WorkerStreamPacket['type'],
  payload: any,
  traceId?: string
): WorkerStreamPacket {
  const packet: WorkerStreamPacket = {
    eventId: `cev-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    sessionId: session.sessionId,
    workerId: session.workerId,
    type,
    state: session.state,
    stateId: session.stateId,
    taskId: session.currentTaskId,
    traceId: traceId || session.traceId,
    timestamp: new Date().toISOString(),
    payload
  };
  streamBus.emit(`session:${session.sessionId}`, packet);
  streamBus.emit('all', packet);
  return packet;
}

export function subscribeToWorkerSession(
  sessionId: string,
  listener: (packet: WorkerStreamPacket) => void
): () => void {
  const channel = sessionId === '*' ? 'all' : `session:${sessionId}`;
  streamBus.on(channel, listener);
  return () => {
    streamBus.off(channel, listener);
  };
}

function saveWorkerSession(session: ChiefEngineerWorkerSession): void {
  session.updatedAt = new Date().toISOString();
  const db = getDb();
  db.prepare(
    `INSERT INTO chief_engineer_sessions (
      session_id, worker_id, ai_developer_session_id, state, lease_holder, fencing_token, safe_mode, created_at, updated_at, data_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(session_id) DO UPDATE SET
      worker_id = excluded.worker_id,
      ai_developer_session_id = excluded.ai_developer_session_id,
      state = excluded.state,
      lease_holder = excluded.lease_holder,
      fencing_token = excluded.fencing_token,
      safe_mode = excluded.safe_mode,
      updated_at = excluded.updated_at,
      data_json = excluded.data_json`
  ).run(
    session.sessionId,
    session.workerId,
    session.aiDeveloperSessionId || null,
    session.state,
    session.lease?.active ? session.lease.holderPrincipalId : null,
    session.lease?.fencingToken || 0,
    session.permissionProfile.safeMode ? 1 : 0,
    session.createdAt,
    session.updatedAt,
    JSON.stringify(session)
  );
}

export function appendWorkerAuditEvent(params: {
  sessionId: string;
  actor: string;
  action: string;
  target: string;
  result: WorkerAuditEvent['result'];
  error?: string;
  traceId?: string;
  details?: Record<string, any>;
}): WorkerAuditEvent {
  const safeError = params.error ? redactSensitiveString(params.error).sanitized : undefined;
  const detailsStr = params.details ? redactSensitiveString(JSON.stringify(params.details)).sanitized : undefined;
  let safeDetails: Record<string, any> | undefined;
  if (detailsStr) {
    try {
      safeDetails = JSON.parse(detailsStr);
    } catch {
      safeDetails = { summary: detailsStr };
    }
  }

  const entry: WorkerAuditEvent = {
    auditId: `ceaud-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    sessionId: params.sessionId,
    actor: params.actor,
    timestamp: new Date().toISOString(),
    action: params.action,
    target: params.target,
    result: params.result,
    error: safeError,
    traceId: params.traceId || nextTraceId('ce-aud'),
    details: safeDetails
  };

  const db = getDb();
  db.prepare(
    `INSERT INTO chief_engineer_audit_logs (
      audit_id, session_id, actor, action, target, result, trace_id, timestamp, data_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entry.auditId,
    entry.sessionId,
    entry.actor,
    entry.action,
    entry.target,
    entry.result,
    entry.traceId,
    entry.timestamp,
    JSON.stringify(entry)
  );

  recordOtelEvent({
    name: `chief_engineer.${params.action}`,
    status: params.result === 'FAILED' || params.result === 'DENIED' ? 'ERROR' : 'OK',
    attribution: {
      operator: params.actor,
      agent: `worker:chief-engineer:${params.sessionId}`,
      machine: 'machine:control-plane',
      runtimeIncarnation: `inc-${process.pid}`,
      mission: params.sessionId,
      workspace: process.cwd(),
      permissionGrant: params.action
    },
    attributes: {
      target: params.target,
      result: params.result,
      error: safeError || '',
      traceId: entry.traceId
    }
  });

  return entry;
}

export function listWorkerAuditEvents(sessionId: string, limit = 100): WorkerAuditEvent[] {
  const db = getDb();
  const safeLimit = Math.min(500, Math.max(1, Number(limit) || 100));
  const rows = db
    .prepare(
      `SELECT data_json FROM chief_engineer_audit_logs
       WHERE session_id = ?
       ORDER BY timestamp DESC
       LIMIT ?`
    )
    .all(sessionId, safeLimit) as Array<{ data_json: string }>;
  return rows.map(r => JSON.parse(r.data_json) as WorkerAuditEvent);
}

export function appendWorkerLog(
  session: ChiefEngineerWorkerSession,
  params: {
    level: WorkerLogEntry['level'];
    message: string;
    taskId?: string;
    traceId?: string;
    metadata?: Record<string, any>;
  }
): WorkerLogEntry {
  const live = getWorkerSession(session.sessionId) || session;
  const cleanMessage = redactSensitiveString(params.message).sanitized;
  let cleanMeta: Record<string, any> | undefined;
  if (params.metadata) {
    try {
      cleanMeta = JSON.parse(redactSensitiveString(JSON.stringify(params.metadata)).sanitized);
    } catch {
      cleanMeta = undefined;
    }
  }
  const entry: WorkerLogEntry = {
    logId: `celog-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    level: params.level,
    message: cleanMessage,
    taskId: params.taskId || live.currentTaskId || undefined,
    state: live.state,
    traceId: params.traceId || live.traceId,
    timestamp: new Date().toISOString(),
    metadata: cleanMeta
  };
  live.logs.push(entry);
  if (live.logs.length > MAX_LOGS_PER_SESSION) {
    live.logs = live.logs.slice(-MAX_LOGS_PER_SESSION);
  }
  saveWorkerSession(live);
  emitStreamPacket(live, 'log', entry, entry.traceId);
  return entry;
}

export function appendWorkerArtifact(
  session: ChiefEngineerWorkerSession,
  artifact: Omit<WorkerArtifactRecord, 'artifactId' | 'createdAt'>
): WorkerArtifactRecord {
  const live = getWorkerSession(session.sessionId) || session;
  const full: WorkerArtifactRecord = {
    artifactId: `ceart-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    createdAt: new Date().toISOString(),
    ...artifact
  };
  live.artifacts.unshift(full);
  if (live.artifacts.length > MAX_ARTIFACTS_PER_SESSION) {
    live.artifacts = live.artifacts.slice(0, MAX_ARTIFACTS_PER_SESSION);
  }
  if (full.taskId && live.tasks[full.taskId] && !live.tasks[full.taskId].result.artifactsCreated.includes(full.artifactId)) {
    live.tasks[full.taskId].result.artifactsCreated.push(full.artifactId);
  }
  saveWorkerSession(live);
  emitStreamPacket(live, 'artifact', full, live.traceId);
  return full;
}

export function getWorkerSession(sessionId: string): ChiefEngineerWorkerSession | null {
  const db = getDb();
  const row = db
    .prepare('SELECT data_json FROM chief_engineer_sessions WHERE session_id = ?')
    .get(sessionId) as { data_json: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.data_json) as ChiefEngineerWorkerSession;
  } catch {
    return null;
  }
}

export function getWorkerSessionByAiDevId(aiDeveloperSessionId: string): ChiefEngineerWorkerSession | null {
  const db = getDb();
  const row = db
    .prepare('SELECT data_json FROM chief_engineer_sessions WHERE ai_developer_session_id = ? OR session_id = ?')
    .get(aiDeveloperSessionId, aiDeveloperSessionId) as { data_json: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.data_json) as ChiefEngineerWorkerSession;
  } catch {
    return null;
  }
}

export function listWorkerSessions(): ChiefEngineerWorkerSession[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT data_json FROM chief_engineer_sessions ORDER BY updated_at DESC')
    .all() as Array<{ data_json: string }>;
  const out: ChiefEngineerWorkerSession[] = [];
  for (const r of rows) {
    try {
      out.push(JSON.parse(r.data_json) as ChiefEngineerWorkerSession);
    } catch {
      // skip invalid record
    }
  }
  return out;
}

export function transitionWorkerState(
  session: ChiefEngineerWorkerSession,
  toState: ChiefEngineerWorkerState,
  actor: string,
  reason: string,
  traceId?: string
): { ok: true; session: ChiefEngineerWorkerSession; transition: StateTransitionRecord } | { ok: false; code: string; error: string } {
  const from = session.state;
  const allowed = ALLOWED_STATE_TRANSITIONS[from] || [];
  if (from !== toState && !allowed.includes(toState)) {
    appendWorkerAuditEvent({
      sessionId: session.sessionId,
      actor,
      action: 'state_change',
      target: `${from}->${toState}`,
      result: 'DENIED',
      error: `Invalid state transition from '${from}' to '${toState}'.`,
      traceId: traceId || session.traceId
    });
    return {
      ok: false,
      code: 'INVALID_STATE_TRANSITION',
      error: `Invalid state transition from '${from}' to '${toState}'. Allowed next states: [${allowed.join(', ')}].`
    };
  }

  const prev = session.state;
  session.state = toState;
  session.stateId = nextStateId(session);
  session.heartbeatAt = new Date().toISOString();
  const transition: StateTransitionRecord = {
    stateId: session.stateId,
    from: prev,
    to: toState,
    actor,
    reason,
    timestamp: new Date().toISOString(),
    traceId: traceId || session.traceId
  };
  session.transitionHistory.unshift(transition);
  if (session.transitionHistory.length > MAX_TRANSITIONS_PER_SESSION) {
    session.transitionHistory = session.transitionHistory.slice(0, MAX_TRANSITIONS_PER_SESSION);
  }
  saveWorkerSession(session);
  appendWorkerAuditEvent({
    sessionId: session.sessionId,
    actor,
    action: 'state_change',
    target: `${prev}->${toState}`,
    result: 'SUCCESS',
    traceId: transition.traceId,
    details: { reason, stateId: session.stateId }
  });
  emitStreamPacket(session, 'state_change', transition, transition.traceId);
  return { ok: true, session, transition };
}

function allocateNextFencingToken(): number {
  return withTransaction(db => {
    db.prepare('UPDATE fencing_counter SET value = value + 1 WHERE id = 1').run();
    const row = db.prepare('SELECT value FROM fencing_counter WHERE id = 1').get() as { value: number };
    return Number(row?.value || 1);
  });
}

export function createControlledWorkerSession(params: {
  sessionId?: string;
  aiDeveloperSessionId?: string;
  projectId?: string;
  title?: string;
  modelId?: string;
  createdBy: string;
  acquireLease?: boolean;
  safeMode?: boolean;
  permissionProfile?: Partial<WorkerPermissionProfile>;
}): ChiefEngineerWorkerSession {
  const now = new Date().toISOString();
  const sessionId = params.sessionId?.trim() || `cew-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const workerId = `worker:chief-engineer:${sessionId}`;
  const traceId = nextTraceId('ce-sess');

  const basePerm = defaultPermissionProfile(params.createdBy, Boolean(params.safeMode));
  const mergedPerm: WorkerPermissionProfile = {
    ...basePerm,
    ...(params.permissionProfile || {}),
    safeMode: Boolean(params.safeMode ?? params.permissionProfile?.safeMode ?? false),
    updatedAt: now,
    updatedBy: params.createdBy
  };

  const session: ChiefEngineerWorkerSession = {
    sessionId,
    workerId,
    aiDeveloperSessionId: params.aiDeveloperSessionId || sessionId,
    projectId: params.projectId?.trim() || 'super-collective',
    title: params.title?.trim() || `Chief Engineer Worker (${sessionId})`,
    modelId: params.modelId?.trim() || 'gemini-3.8-flash',
    state: 'inactive',
    stateId: 'st-0000-init',
    stateSeq: 0,
    traceId,
    lease: null,
    heartbeatAt: now,
    currentTaskId: null,
    taskQueue: [],
    tasks: {},
    taskOrder: [],
    currentPlan: null,
    permissionProfile: mergedPerm,
    approvals: [],
    clarifications: [],
    logs: [],
    artifacts: [],
    transitionHistory: [],
    replayHistory: [],
    createdAt: now,
    updatedAt: now,
    createdBy: params.createdBy,
    lastError: null
  };

  saveWorkerSession(session);
  appendWorkerAuditEvent({
    sessionId,
    actor: params.createdBy,
    action: 'session_create',
    target: workerId,
    result: 'SUCCESS',
    traceId
  });

  // Deterministic lifecycle initialization: inactive -> starting -> idle (or leased)
  transitionWorkerState(session, 'starting', params.createdBy, 'Initializing managed Chief Engineer worker', traceId);
  transitionWorkerState(session, 'idle', params.createdBy, 'Worker runtime ready for controller lease', traceId);

  if (params.acquireLease !== false) {
    claimOrRenewWorkerLease({
      sessionId,
      principalId: params.createdBy,
      ttlMs: 30 * 60 * 1000
    });
  }

  return getWorkerSession(sessionId)!;
}

export function ensureControlledWorkerForAiDevSession(params: {
  aiDeveloperSessionId: string;
  projectId?: string;
  title?: string;
  modelId?: string;
  actor: string;
}): ChiefEngineerWorkerSession {
  const existing = getWorkerSessionByAiDevId(params.aiDeveloperSessionId);
  if (existing) {
    if (existing.state === 'stopped') {
      transitionWorkerState(existing, 'starting', params.actor, 'Restarting stopped worker for manual interaction');
      transitionWorkerState(existing, 'idle', params.actor, 'Worker ready for task assignment');
    }
    if (!existing.lease || !existing.lease.active || Date.parse(existing.lease.expiresAt) < Date.now()) {
      claimOrRenewWorkerLease({
        sessionId: existing.sessionId,
        principalId: params.actor,
        forceTakeover: true
      });
    }
    return getWorkerSession(existing.sessionId)!;
  }

  return createControlledWorkerSession({
    sessionId: params.aiDeveloperSessionId,
    aiDeveloperSessionId: params.aiDeveloperSessionId,
    projectId: params.projectId,
    title: params.title,
    modelId: params.modelId,
    createdBy: params.actor,
    acquireLease: true,
    safeMode: false
  });
}

export function claimOrRenewWorkerLease(params: {
  sessionId: string;
  principalId: string;
  ttlMs?: number;
  fencingToken?: number;
  forceTakeover?: boolean;
}): { ok: true; session: ChiefEngineerWorkerSession; lease: WorkerLease } | { ok: false; code: string; error: string } {
  const session = getWorkerSession(params.sessionId);
  if (!session) return { ok: false, code: 'SESSION_NOT_FOUND', error: `Worker session '${params.sessionId}' not found.` };
  if (session.state === 'stopped') {
    return { ok: false, code: 'WORKER_STOPPED', error: 'Cannot acquire lease while worker is stopped. Resume worker first.' };
  }

  const nowMs = Date.now();
  const ttlMs = Math.min(24 * 60 * 60 * 1000, Math.max(5000, Number(params.ttlMs) || 30 * 60 * 1000));
  const currentLease = session.lease;
  const leaseActive = Boolean(currentLease?.active && Date.parse(currentLease.expiresAt) > nowMs);

  if (
    leaseActive &&
    currentLease &&
    currentLease.holderPrincipalId !== params.principalId &&
    !params.forceTakeover
  ) {
    appendWorkerAuditEvent({
      sessionId: session.sessionId,
      actor: params.principalId,
      action: 'lease_acquire',
      target: session.workerId,
      result: 'DENIED',
      error: `Lease currently held by ${currentLease.holderPrincipalId}`
    });
    return {
      ok: false,
      code: 'LEASE_CONFLICT',
      error: `Active lease held by '${currentLease.holderPrincipalId}' until ${currentLease.expiresAt}.`
    };
  }

  if (
    typeof params.fencingToken === 'number' &&
    currentLease &&
    params.fencingToken < currentLease.fencingToken
  ) {
    return {
      ok: false,
      code: 'STALE_FENCING_TOKEN',
      error: `Provided fencingToken (${params.fencingToken}) is older than current (${currentLease.fencingToken}).`
    };
  }

  const isRenewal = Boolean(leaseActive && currentLease && currentLease.holderPrincipalId === params.principalId);
  const fencingToken = isRenewal && currentLease ? currentLease.fencingToken : allocateNextFencingToken();
  const lease: WorkerLease = {
    leaseId: isRenewal && currentLease ? currentLease.leaseId : `lease-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    holderPrincipalId: params.principalId,
    fencingToken,
    acquiredAt: isRenewal && currentLease ? currentLease.acquiredAt : new Date(nowMs).toISOString(),
    expiresAt: new Date(nowMs + ttlMs).toISOString(),
    lastHeartbeatAt: new Date(nowMs).toISOString(),
    active: true
  };

  session.lease = lease;
  session.heartbeatAt = lease.lastHeartbeatAt;
  saveWorkerSession(session);

  if (session.state === 'idle') {
    transitionWorkerState(session, 'leased', params.principalId, `Lease ${lease.leaseId} acquired (token=${fencingToken})`);
  }

  if (session.currentTaskId) {
    const activeJob = getDurableJob(session.currentTaskId);
    if (activeJob && !['completed', 'cancelled'].includes(activeJob.status)) {
      if (isRenewal && activeJob.leaseStatus === 'active') {
        renewJobHeartbeat({
          jobId: session.currentTaskId,
          holderPrincipalId: params.principalId,
          ttlMs,
          progressNote: `Worker lease renewed (token=${fencingToken})`
        });
      } else {
        acquireJobLease({
          jobId: session.currentTaskId,
          holderPrincipalId: params.principalId,
          ttlMs,
          forceTakeover: Boolean(params.forceTakeover)
        });
      }
    }
  }

  appendWorkerAuditEvent({
    sessionId: session.sessionId,
    actor: params.principalId,
    action: isRenewal ? 'lease_renew' : 'lease_acquire',
    target: lease.leaseId,
    result: 'SUCCESS',
    details: { fencingToken, expiresAt: lease.expiresAt }
  });
  emitStreamPacket(session, 'lease_change', lease);
  return { ok: true, session: getWorkerSession(session.sessionId)!, lease };
}

export function verifySessionLeaseAccess(
  session: ChiefEngineerWorkerSession,
  actor: string,
  fencingToken?: number,
  options?: { allowAutoAcquireForOperator?: boolean }
): { ok: true } | { ok: false; code: string; error: string } {
  const lease = session.lease;
  const nowMs = Date.now();
  const isExpired = !lease || !lease.active || Date.parse(lease.expiresAt) <= nowMs;

  if (isExpired) {
    if (options?.allowAutoAcquireForOperator) {
      const claim = claimOrRenewWorkerLease({ sessionId: session.sessionId, principalId: actor });
      return claim.ok ? { ok: true } : claim;
    }
    return {
      ok: false,
      code: 'LEASE_REQUIRED_OR_EXPIRED',
      error: 'Active controller lease is required before operating this worker session.'
    };
  }

  if (typeof fencingToken === 'number' && fencingToken < lease.fencingToken) {
    return {
      ok: false,
      code: 'STALE_FENCING_TOKEN',
      error: `Stale fencing token ${fencingToken}; current lease token is ${lease.fencingToken}.`
    };
  }

  if (lease.holderPrincipalId !== actor && !actor.startsWith('operator:')) {
    return {
      ok: false,
      code: 'LEASE_HOLDER_MISMATCH',
      error: `Lease belongs to '${lease.holderPrincipalId}', cannot operate from '${actor}' without lease takeover.`
    };
  }

  return { ok: true };
}

// ============================================================================
// PERMISSION & SCOPE ENFORCEMENT
// ============================================================================

function matchFilePattern(relPath: string, pattern: string): boolean {
  const cleanPath = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const cleanPat = pattern.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleanPat || cleanPat === '*' || cleanPat === '**') return true;
  if (cleanPat.endsWith('/**')) {
    const prefix = cleanPat.slice(0, -3);
    return cleanPath === prefix || cleanPath.startsWith(prefix + '/');
  }
  if (cleanPat.endsWith('/*')) {
    const prefix = cleanPat.slice(0, -2);
    return cleanPath.startsWith(prefix + '/') && !cleanPath.slice(prefix.length + 1).includes('/');
  }
  const escaped = cleanPat
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '.*')
    .replace(/\*/g, '[^/]*');
  return new RegExp(`^${escaped}$`).test(cleanPath);
}

function normalizeAndContainPath(relPath: string): { ok: true; relPath: string } | { ok: false; code: string; error: string } {
  const normalized = path.posix.normalize(String(relPath || '').replace(/\\/g, '/')).replace(/^\/+/, '');
  if (!normalized || normalized === '.' || normalized.startsWith('..') || path.posix.isAbsolute(normalized)) {
    return { ok: false, code: 'PATH_CONTAINMENT_VIOLATION', error: `Path '${relPath}' escapes workspace containment.` };
  }
  const full = path.resolve(process.cwd(), normalized);
  const root = path.resolve(process.cwd());
  if (!full.startsWith(root + path.sep)) {
    return { ok: false, code: 'PATH_CONTAINMENT_VIOLATION', error: `Resolved path '${relPath}' escapes workspace root.` };
  }
  return { ok: true, relPath: normalized };
}

export function extractToolTargetPath(toolName: string, args: Record<string, any>): string | null {
  if (typeof args?.targetRelPath === 'string' && args.targetRelPath.trim()) return args.targetRelPath.trim();
  if (typeof args?.path === 'string' && args.path.trim()) return args.path.trim();
  if (typeof args?.file === 'string' && args.file.trim()) return args.file.trim();
  if (toolName === 'project_rollback_proposal' && typeof args?.proposalId === 'string') return `proposal:${args.proposalId}`;
  return null;
}

export function evaluateToolAndScopePermission(params: {
  session: ChiefEngineerWorkerSession;
  task?: ChiefEngineerTaskContract | null;
  toolName: string;
  args: Record<string, any>;
}): {
  allowed: boolean;
  code?: string;
  error?: string;
  requiresApproval: boolean;
  approvalCategory?: ApprovalBoundaryCategory;
  approvalReason?: string;
  targetDescription: string;
} {
  const { session, task, toolName, args } = params;
  const perm = session.permissionProfile;
  const targetPath = extractToolTargetPath(toolName, args);
  const targetDescription = targetPath || toolName;

  const isReadOnlyCall = isToolInvocationReadOnly(toolName, args);

  // 1. Safe Mode check: block all mutation/shell/network-write tools
  if (perm.safeMode && !isReadOnlyCall) {
    return {
      allowed: false,
      code: 'SAFE_MODE_RESTRICTION',
      error: `Tool '${toolName}' is blocked while safeMode is active (read-only inspection enforced).`,
      requiresApproval: false,
      targetDescription
    };
  }

  if (task?.approvalPolicy === 'STRICT_READ_ONLY' && !isReadOnlyCall) {
    return {
      allowed: false,
      code: 'STRICT_READ_ONLY_VIOLATION',
      error: `Task policy STRICT_READ_ONLY forbids non-read tool '${toolName}'.`,
      requiresApproval: false,
      targetDescription
    };
  }

  // 2. Session & Task disallowedTools / allowedTools
  if (perm.disallowedTools.includes(toolName) || perm.disallowedTools.includes('*')) {
    return {
      allowed: false,
      code: 'TOOL_SCOPE_DENIED',
      error: `Tool '${toolName}' is explicitly disallowed by session permission policy.`,
      requiresApproval: false,
      targetDescription
    };
  }
  if (task?.disallowedTools?.includes(toolName)) {
    return {
      allowed: false,
      code: 'TOOL_SCOPE_DENIED',
      error: `Tool '${toolName}' is disallowed by current task contract.`,
      requiresApproval: false,
      targetDescription
    };
  }
  if (!perm.allowedTools.includes('*') && !perm.allowedTools.includes(toolName)) {
    return {
      allowed: false,
      code: 'TOOL_SCOPE_DENIED',
      error: `Tool '${toolName}' is outside session allowedTools [${perm.allowedTools.join(', ')}].`,
      requiresApproval: false,
      targetDescription
    };
  }
  if (task && !task.allowedTools.includes('*') && !task.allowedTools.includes(toolName)) {
    return {
      allowed: false,
      code: 'TOOL_SCOPE_DENIED',
      error: `Tool '${toolName}' is outside task allowedTools [${task.allowedTools.join(', ')}].`,
      requiresApproval: false,
      targetDescription
    };
  }

  // 3. Shell & Destructive checks
  if (SHELL_TOOLS.has(toolName) && !perm.allowShellCommands) {
    return {
      allowed: false,
      code: 'SHELL_SCOPE_DENIED',
      error: `Shell execution tool '${toolName}' denied because allowShellCommands=false.`,
      requiresApproval: false,
      targetDescription
    };
  }
  if (DESTRUCTIVE_OR_DIRECT_WRITE_TOOLS.has(toolName) && !perm.allowDestructive) {
    return {
      allowed: false,
      code: 'DESTRUCTIVE_SCOPE_DENIED',
      error: `Destructive/mutation tool '${toolName}' denied because allowDestructive=false.`,
      requiresApproval: false,
      targetDescription
    };
  }

  // 4. Network Scope checks
  const usesExternalNetwork =
    (toolName === 'query_cve_reachability' && Boolean(args?.queryOsvLive)) ||
    toolName === 'cloud_run_launch_container';
  if (usesExternalNetwork && perm.networkScope === 'disabled') {
    return {
      allowed: false,
      code: 'NETWORK_SCOPE_DENIED',
      error: `Network operation via '${toolName}' denied because networkScope='disabled'.`,
      requiresApproval: false,
      targetDescription
    };
  }

  // 5. File Scope checks
  let outOfTaskFileScope = false;
  if (targetPath && !targetPath.startsWith('proposal:')) {
    const contained = normalizeAndContainPath(targetPath);
    if (!contained.ok) {
      return {
        allowed: false,
        code: contained.code,
        error: contained.error,
        requiresApproval: false,
        targetDescription: targetPath
      };
    }
    const cleanTarget = contained.relPath;
    for (const dis of perm.disallowedFiles) {
      if (matchFilePattern(cleanTarget, dis)) {
        return {
          allowed: false,
          code: 'FILE_SCOPE_DENIED',
          error: `File '${cleanTarget}' matches session disallowedFiles pattern '${dis}'.`,
          requiresApproval: false,
          targetDescription: cleanTarget
        };
      }
    }
    if (!perm.allowedFiles.includes('*')) {
      const matched = perm.allowedFiles.some(pat => matchFilePattern(cleanTarget, pat));
      if (!matched) {
        return {
          allowed: false,
          code: 'FILE_SCOPE_DENIED',
          error: `File '${cleanTarget}' is outside session allowedFiles [${perm.allowedFiles.join(', ')}].`,
          requiresApproval: false,
          targetDescription: cleanTarget
        };
      }
    }
    if (task) {
      for (const tDis of task.disallowedFiles) {
        if (matchFilePattern(cleanTarget, tDis)) {
          return {
            allowed: false,
            code: 'FILE_SCOPE_DENIED',
            error: `File '${cleanTarget}' matches task disallowedFiles pattern '${tDis}'.`,
            requiresApproval: false,
            targetDescription: cleanTarget
          };
        }
      }
      if (!task.allowedFiles.includes('*')) {
        const matchedTask = task.allowedFiles.some(pat => matchFilePattern(cleanTarget, pat));
        if (!matchedTask) {
          // Reading is blocked fail-closed; mutation outside narrower task scope either blocks or triggers explicit approval if policy requires
          if (isReadOnlyCall) {
            return {
              allowed: false,
              code: 'FILE_SCOPE_DENIED',
              error: `File '${cleanTarget}' is outside task allowedFiles [${task.allowedFiles.join(', ')}].`,
              requiresApproval: false,
              targetDescription: cleanTarget
            };
          }
          outOfTaskFileScope = true;
        }
      }
    }
  }

  // 6. Risky Approval Boundary classification
  const policy = task?.approvalPolicy || 'ALWAYS_ASK_RISKY';
  if (outOfTaskFileScope) {
    return {
      allowed: true,
      requiresApproval: true,
      approvalCategory: 'file_edit_out_of_scope',
      approvalReason: `File modification targeting '${targetDescription}' outside task allowedFiles requires controller approval.`,
      targetDescription
    };
  }
  if (SHELL_TOOLS.has(toolName)) {
    const cmdStr = String(args?.command || '');
    const isDelete = /\b(rm|rmdir|unlink|shred)\b/i.test(cmdStr);
    return {
      allowed: true,
      requiresApproval: true,
      approvalCategory: isDelete ? 'file_deletion' : 'shell_command',
      approvalReason: isDelete
        ? `Potential file deletion command (${cmdStr || toolName}) requires controller approval.`
        : `Shell/sandbox execution via '${toolName}' requires controller approval.`,
      targetDescription
    };
  }
  if (usesExternalNetwork) {
    return {
      allowed: true,
      requiresApproval: true,
      approvalCategory: 'network_access',
      approvalReason: `Outbound network action via '${toolName}' requires controller approval.`,
      targetDescription
    };
  }
  if (toolName === 'project_rollback_proposal') {
    return {
      allowed: true,
      requiresApproval: true,
      approvalCategory: 'file_deletion',
      approvalReason: `Proposal rollback may modify or delete workspace files and requires controller approval.`,
      targetDescription
    };
  }
  if (DESTRUCTIVE_OR_DIRECT_WRITE_TOOLS.has(toolName)) {
    return {
      allowed: true,
      requiresApproval: true,
      approvalCategory: 'destructive_operation',
      approvalReason: `Direct workspace/runtime operation '${toolName}' requires controller approval.`,
      targetDescription
    };
  }
  if ((toolName === 'propose_code_change' || toolName === 'propose_surgical_edit') && policy === 'ASK_ALL_MUTATIONS') {
    return {
      allowed: true,
      requiresApproval: true,
      approvalCategory: 'code_proposal_apply',
      approvalReason: `Task approvalPolicy=ASK_ALL_MUTATIONS requires approval before staging diff for '${targetDescription}'.`,
      targetDescription
    };
  }

  return {
    allowed: true,
    requiresApproval: false,
    targetDescription
  };
}

// ============================================================================
// APPROVAL BOUNDARY QUEUE & ASYNC WAITERS
// ============================================================================

export async function requestAndAwaitApproval(params: {
  sessionId: string;
  taskId: string;
  category: ApprovalBoundaryCategory;
  toolName: string;
  target: string;
  reason: string;
  args: Record<string, any>;
  requestedBy: string;
  traceId: string;
}): Promise<{ approved: boolean; approval: ApprovalRequestRecord }> {
  const session = getWorkerSession(params.sessionId);
  if (!session) throw new Error(`Worker session '${params.sessionId}' not found.`);

  const cleanArgsSummary = redactSensitiveString(JSON.stringify(params.args || {})).sanitized.slice(0, 600);
  const approval: ApprovalRequestRecord = {
    approvalId: `appr-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    taskId: params.taskId,
    category: params.category,
    toolName: params.toolName,
    target: params.target,
    reason: params.reason,
    argsSummary: cleanArgsSummary,
    status: 'PENDING',
    requestedBy: params.requestedBy,
    requestedAt: new Date().toISOString(),
    traceId: params.traceId
  };

  session.approvals.unshift(approval);
  const taskRec = session.tasks[params.taskId];
  if (taskRec) {
    taskRec.result.approvalsRequested.push(approval.approvalId);
    taskRec.result.status = 'waiting_for_approval';
  }
  saveWorkerSession(session);

  if (session.state !== 'waiting_for_approval') {
    transitionWorkerState(session, 'waiting_for_approval', params.requestedBy, params.reason, params.traceId);
  }

  const jobForApproval = getDurableJob(params.taskId);
  if (jobForApproval) {
    createOrSyncDurableJob({
      jobId: params.taskId,
      sessionId: session.sessionId,
      source: jobForApproval.source,
      owner: jobForApproval.owner,
      target: jobForApproval.target,
      title: jobForApproval.title,
      status: 'waiting_for_approval',
      actor: params.requestedBy
    });
    createJobCheckpoint({
      jobId: params.taskId,
      sessionId: session.sessionId,
      stepIndex: Math.max(0, taskRec?.result.stepsPerformed.length || 0),
      stepName: `approval_boundary:${params.toolName}`,
      stateSnapshot: { state: 'waiting_for_approval', approvalId: approval.approvalId, category: params.category },
      partialOutputs: { stepsPerformed: taskRec?.result.stepsPerformed || [] },
      recoveryNotes: `Paused at approval boundary '${params.category}' for tool '${params.toolName}'`,
      actor: params.requestedBy
    });
    appendJobEvidence({
      jobId: params.taskId,
      sessionId: session.sessionId,
      actor: params.requestedBy,
      action: 'approval_requested',
      inputSummary: { approvalId: approval.approvalId, category: params.category, toolName: params.toolName, target: params.target },
      outputSummary: params.reason,
      checkpointId: getDurableJob(params.taskId)?.latestCheckpointId || null,
      stateTransition: 'running->waiting_for_approval'
    });
  }

  appendWorkerAuditEvent({
    sessionId: session.sessionId,
    actor: params.requestedBy,
    action: 'approval_request',
    target: `${approval.approvalId}:${params.toolName}`,
    result: 'PENDING',
    traceId: params.traceId,
    details: { category: params.category, target: params.target, reason: params.reason }
  });
  appendWorkerLog(session, {
    level: 'approval',
    message: `Paused at approval boundary [${params.category}] for ${params.toolName} (${params.target}): ${params.reason}`,
    taskId: params.taskId,
    traceId: params.traceId,
    metadata: { approvalId: approval.approvalId }
  });
  emitStreamPacket(session, 'approval_requested', approval, params.traceId);

  const decision = await new Promise<{ approved: boolean; decidedBy: string; note?: string }>(resolve => {
    pendingApprovals.set(approval.approvalId, {
      approvalId: approval.approvalId,
      sessionId: session.sessionId,
      resolve
    });
  });

  const refreshed = getWorkerSession(params.sessionId)!;
  const updatedApproval = refreshed.approvals.find(a => a.approvalId === approval.approvalId) || approval;
  if (refreshed.state === 'waiting_for_approval' && decision.approved) {
    transitionWorkerState(
      refreshed,
      'working',
      decision.decidedBy,
      `Approval ${approval.approvalId} granted; resuming task ${params.taskId}`,
      params.traceId
    );
  }
  const jobAfterDecision = getDurableJob(params.taskId);
  if (jobAfterDecision && !['completed', 'cancelled'].includes(jobAfterDecision.status)) {
    if (decision.approved) {
      createOrSyncDurableJob({
        jobId: params.taskId,
        sessionId: session.sessionId,
        source: jobAfterDecision.source,
        owner: jobAfterDecision.owner,
        target: jobAfterDecision.target,
        title: jobAfterDecision.title,
        status: 'running',
        actor: decision.decidedBy
      });
    }
    appendJobEvidence({
      jobId: params.taskId,
      sessionId: session.sessionId,
      actor: decision.decidedBy,
      action: 'approval_decided',
      inputSummary: { approvalId: approval.approvalId, approved: decision.approved },
      outputSummary: decision.note || (decision.approved ? 'Approved' : 'Rejected'),
      checkpointId: jobAfterDecision.latestCheckpointId || null,
      stateTransition: decision.approved ? 'waiting_for_approval->running' : 'waiting_for_approval->failed',
      errorDetails: decision.approved ? null : (decision.note || 'Approval rejected by controller')
    });
  }
  return { approved: decision.approved, approval: updatedApproval };
}

export function decideWorkerApproval(params: {
  sessionId: string;
  approvalId?: string;
  approved: boolean;
  actor: string;
  note?: string;
}): { ok: true; session: ChiefEngineerWorkerSession; approval: ApprovalRequestRecord } | { ok: false; code: string; error: string } {
  const session = getWorkerSession(params.sessionId);
  if (!session) return { ok: false, code: 'SESSION_NOT_FOUND', error: `Worker session '${params.sessionId}' not found.` };

  const targetApproval = params.approvalId
    ? session.approvals.find(a => a.approvalId === params.approvalId)
    : session.approvals.find(a => a.status === 'PENDING');

  if (!targetApproval) {
    return {
      ok: false,
      code: 'APPROVAL_NOT_FOUND',
      error: params.approvalId ? `Approval '${params.approvalId}' not found.` : 'No pending approval found in session.'
    };
  }
  if (targetApproval.status !== 'PENDING') {
    return {
      ok: false,
      code: 'APPROVAL_ALREADY_DECIDED',
      error: `Approval '${targetApproval.approvalId}' is already ${targetApproval.status}.`
    };
  }

  targetApproval.status = params.approved ? 'APPROVED' : 'REJECTED';
  targetApproval.decidedBy = params.actor;
  targetApproval.decidedAt = new Date().toISOString();
  targetApproval.decisionNote = params.note || (params.approved ? 'Approved by controller' : 'Rejected by controller');

  const taskRec = session.tasks[targetApproval.taskId];
  if (taskRec) {
    if (params.approved) taskRec.result.approvalsGranted.push(targetApproval.approvalId);
    else taskRec.result.approvalsDenied.push(targetApproval.approvalId);
  }

  saveWorkerSession(session);
  appendWorkerAuditEvent({
    sessionId: session.sessionId,
    actor: params.actor,
    action: 'approval_decision',
    target: `${targetApproval.approvalId}:${targetApproval.toolName}`,
    result: params.approved ? 'SUCCESS' : 'DENIED',
    traceId: targetApproval.traceId,
    details: { approved: params.approved, note: targetApproval.decisionNote }
  });
  appendWorkerLog(session, {
    level: 'approval',
    message: `Approval ${targetApproval.approvalId} ${params.approved ? 'APPROVED' : 'REJECTED'} by ${params.actor}`,
    taskId: targetApproval.taskId,
    traceId: targetApproval.traceId
  });
  emitStreamPacket(session, 'approval_decided', targetApproval, targetApproval.traceId);

  const waiter = pendingApprovals.get(targetApproval.approvalId);
  if (waiter) {
    pendingApprovals.delete(targetApproval.approvalId);
    waiter.resolve({ approved: params.approved, decidedBy: params.actor, note: targetApproval.decisionNote });
  } else if (session.state === 'waiting_for_approval') {
    transitionWorkerState(
      session,
      params.approved ? 'working' : 'failed',
      params.actor,
      params.approved ? `Approval ${targetApproval.approvalId} granted` : `Approval ${targetApproval.approvalId} rejected`,
      targetApproval.traceId
    );
  }

  return { ok: true, session: getWorkerSession(session.sessionId)!, approval: targetApproval };
}

// ============================================================================
// TASK CONTRACT CREATION, LIFECYCLE CONTROLS, PERMISSIONS, REPLAY, EXPORT/IMPORT
// ============================================================================

export function buildStrictTaskContract(params: {
  session: ChiefEngineerWorkerSession;
  input: Record<string, any>;
  creator: string;
}): ChiefEngineerTaskContract {
  const traceId = String(params.input.traceId || nextTraceId('ce-task'));
  const scope = (['workspace-read', 'workspace-propose', 'controlled-execution', 'full-supervised'].includes(params.input.scope)
    ? params.input.scope
    : 'controlled-execution') as ChiefEngineerTaskContract['scope'];

  const allowedTools = Array.isArray(params.input.allowedTools) && params.input.allowedTools.length > 0
    ? params.input.allowedTools.map(String)
    : [...params.session.permissionProfile.allowedTools];
  const disallowedTools = Array.isArray(params.input.disallowedTools)
    ? params.input.disallowedTools.map(String)
    : [...params.session.permissionProfile.disallowedTools];
  const allowedFiles = Array.isArray(params.input.allowedFiles) && params.input.allowedFiles.length > 0
    ? params.input.allowedFiles.map(String)
    : [...params.session.permissionProfile.allowedFiles];
  const disallowedFiles = Array.isArray(params.input.disallowedFiles) && params.input.disallowedFiles.length > 0
    ? params.input.disallowedFiles.map(String)
    : [...params.session.permissionProfile.disallowedFiles];

  const hasToolPlan = Array.isArray(params.input.toolPlan) && params.input.toolPlan.length > 0;
  const executionMode = (['gemini', 'tool_plan', 'auto'].includes(params.input.executionMode)
    ? params.input.executionMode
    : hasToolPlan ? 'tool_plan' : 'gemini') as ChiefEngineerTaskContract['executionMode'];

  return {
    taskId: String(params.input.taskId || `task-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`),
    title: String(params.input.title || String(params.input.instruction || params.input.prompt || 'Chief Engineer Task').slice(0, 72)),
    instruction: String(params.input.instruction || params.input.prompt || '').trim(),
    scope,
    allowedTools,
    disallowedTools,
    allowedFiles,
    disallowedFiles,
    outputFormat: (['structured-json', 'markdown', 'unified-diff'].includes(params.input.outputFormat)
      ? params.input.outputFormat
      : 'structured-json') as ChiefEngineerTaskContract['outputFormat'],
    timeoutMs: Math.min(600000, Math.max(1000, Number(params.input.timeoutMs) || 120000)),
    retryPolicy: {
      maxRetries: Math.min(5, Math.max(0, Number(params.input.retryPolicy?.maxRetries ?? 1))),
      backoffMs: Math.min(30000, Math.max(100, Number(params.input.retryPolicy?.backoffMs ?? 500)))
    },
    approvalPolicy: (['ALWAYS_ASK_RISKY', 'ASK_ALL_MUTATIONS', 'STRICT_READ_ONLY'].includes(params.input.approvalPolicy)
      ? params.input.approvalPolicy
      : params.session.permissionProfile.safeMode ? 'STRICT_READ_ONLY' : 'ALWAYS_ASK_RISKY') as ChiefEngineerTaskContract['approvalPolicy'],
    priority: (['low', 'normal', 'high', 'critical'].includes(params.input.priority)
      ? params.input.priority
      : 'normal') as ChiefEngineerTaskContract['priority'],
    creator: params.creator,
    timestamp: new Date().toISOString(),
    traceId,
    executionMode,
    modelId: String(params.input.modelId || params.session.modelId || 'gemini-3.8-flash'),
    terminalSessionId: params.input.terminalSessionId ? String(params.input.terminalSessionId) : undefined,
    toolPlan: hasToolPlan
      ? params.input.toolPlan.map((s: any) => ({
          toolName: String(s.toolName || s.name || ''),
          args: typeof s.args === 'object' && s.args ? s.args : {}
        }))
      : undefined
  };
}

export function createInitialResultContract(contract: ChiefEngineerTaskContract): ChiefEngineerResultContract {
  return {
    taskId: contract.taskId,
    status: 'running',
    summary: 'Task initialized and awaiting execution step.',
    stepsPerformed: [],
    filesInspected: [],
    filesChanged: [],
    toolsUsed: [],
    approvalsRequested: [],
    approvalsGranted: [],
    approvalsDenied: [],
    artifactsCreated: [],
    errors: [],
    warnings: [],
    timestamps: {
      createdAt: contract.timestamp,
      startedAt: new Date().toISOString()
    },
    traceId: contract.traceId,
    nextRecommendedAction: 'Await completion or inspect live logs.'
  };
}

export function registerTaskExecutionControl(taskId: string): ActiveTaskControl {
  const existing = activeTaskControls.get(taskId);
  if (existing) return existing;
  const ctrl: ActiveTaskControl = {
    taskId,
    abortController: new AbortController(),
    cancelled: false,
    stopped: false,
    paused: false,
    resumeResolvers: []
  };
  activeTaskControls.set(taskId, ctrl);
  return ctrl;
}

export function unregisterTaskExecutionControl(taskId: string): void {
  activeTaskControls.delete(taskId);
}

export async function waitIfPausedOrAborted(sessionId: string, taskId: string): Promise<'continue' | 'cancelled' | 'stopped'> {
  const ctrl = activeTaskControls.get(taskId);
  if (!ctrl) return 'continue';
  if (ctrl.stopped) return 'stopped';
  if (ctrl.cancelled) return 'cancelled';

  const latest = getWorkerSession(sessionId);
  if (latest?.state === 'paused' || ctrl.paused) {
    ctrl.paused = true;
    await new Promise<void>(resolve => {
      ctrl.resumeResolvers.push(resolve);
    });
  }
  if (ctrl.stopped) return 'stopped';
  if (ctrl.cancelled) return 'cancelled';
  return 'continue';
}

export function getTaskControlSignal(taskId: string): AbortSignal | undefined {
  return activeTaskControls.get(taskId)?.abortController.signal;
}

export function enqueueOrPrepareTask(params: {
  sessionId: string;
  contract: ChiefEngineerTaskContract;
  actor: string;
  queueOnly?: boolean;
}): { ok: true; session: ChiefEngineerWorkerSession; queued: boolean } | { ok: false; code: string; error: string } {
  const session = getWorkerSession(params.sessionId);
  if (!session) return { ok: false, code: 'SESSION_NOT_FOUND', error: `Worker session '${params.sessionId}' not found.` };

  if (session.state === 'stopped') {
    return { ok: false, code: 'INVALID_STATE_TRANSITION', error: 'Worker is stopped. Resume worker before assigning tasks.' };
  }

  const busy = session.state === 'working' || session.state === 'waiting_for_approval' || session.state === 'retrying';
  if (busy || params.queueOnly || session.state === 'paused') {
    session.taskQueue.push(params.contract);
    session.tasks[params.contract.taskId] = {
      contract: params.contract,
      result: {
        ...createInitialResultContract(params.contract),
        status: 'paused',
        summary: 'Task queued awaiting active worker availability.'
      },
      attemptCount: 0,
      stateSnapshotBefore: {
        permissionProfile: { ...session.permissionProfile },
        modelId: session.modelId,
        state: session.state
      }
    };
    session.taskOrder.unshift(params.contract.taskId);
    saveWorkerSession(session);
    createOrSyncDurableJob({
      jobId: params.contract.taskId,
      sessionId: session.sessionId,
      source: 'chief-engineer',
      owner: params.actor,
      target: params.contract.scope,
      title: params.contract.title,
      status: 'queued',
      maxRetries: params.contract.retryPolicy.maxRetries,
      metadata: {
        executionMode: params.contract.executionMode,
        modelId: params.contract.modelId,
        approvalPolicy: params.contract.approvalPolicy,
        toolPlan: params.contract.toolPlan,
        instruction: params.contract.instruction
      },
      actor: params.actor
    });
    appendWorkerAuditEvent({
      sessionId: session.sessionId,
      actor: params.actor,
      action: 'task_assign',
      target: params.contract.taskId,
      result: 'PENDING',
      traceId: params.contract.traceId,
      details: { queued: true, title: params.contract.title }
    });
    appendWorkerLog(session, {
      level: 'info',
      message: `Task queued: ${params.contract.title} (${params.contract.taskId})`,
      taskId: params.contract.taskId,
      traceId: params.contract.traceId
    });
    return { ok: true, session: getWorkerSession(session.sessionId)!, queued: true };
  }

  // Transition idle/completed/failed -> leased -> working
  if (session.state === 'idle' || session.state === 'completed' || session.state === 'failed') {
    const trLeased = transitionWorkerState(session, 'leased', params.actor, `Preparing task ${params.contract.taskId}`, params.contract.traceId);
    if (!trLeased.ok) return trLeased;
  }

  const fresh = getWorkerSession(params.sessionId)!;
  fresh.currentTaskId = params.contract.taskId;
  fresh.tasks[params.contract.taskId] = {
    contract: params.contract,
    result: createInitialResultContract(params.contract),
    attemptCount: 1,
    stateSnapshotBefore: {
      permissionProfile: { ...fresh.permissionProfile },
      modelId: fresh.modelId,
      state: fresh.state
    }
  };
  if (!fresh.taskOrder.includes(params.contract.taskId)) {
    fresh.taskOrder.unshift(params.contract.taskId);
  }

  const planSteps: WorkerPlanStep[] = params.contract.toolPlan?.length
    ? params.contract.toolPlan.map((step, idx) => ({
        index: idx + 1,
        title: `Execute ${step.toolName}`,
        toolName: step.toolName,
        target: extractToolTargetPath(step.toolName, step.args) || undefined,
        status: 'pending'
      }))
    : [
        {
          index: 1,
          title: 'Analyze context & gather workspace evidence',
          status: 'pending'
        },
        {
          index: 2,
          title: 'Execute authorized reasoning & tools',
          status: 'pending'
        },
        {
          index: 3,
          title: 'Persist result contract & verification artifacts',
          status: 'pending'
        }
      ];

  fresh.currentPlan = {
    planId: `plan-${Date.now().toString(36)}`,
    taskId: params.contract.taskId,
    summary: params.contract.title,
    steps: planSteps,
    updatedAt: new Date().toISOString()
  };
  saveWorkerSession(fresh);

  const trWork = transitionWorkerState(fresh, 'working', params.actor, `Executing task ${params.contract.taskId}`, params.contract.traceId);
  if (!trWork.ok) return trWork;

  // Bind durable job with explicit fenced lease + running status
  createOrSyncDurableJob({
    jobId: params.contract.taskId,
    sessionId: fresh.sessionId,
    source: 'chief-engineer',
    owner: params.actor,
    target: params.contract.scope,
    title: params.contract.title,
    status: 'queued',
    maxRetries: params.contract.retryPolicy.maxRetries,
    metadata: {
      executionMode: params.contract.executionMode,
      modelId: params.contract.modelId,
      approvalPolicy: params.contract.approvalPolicy,
      toolPlan: params.contract.toolPlan,
      instruction: params.contract.instruction
    },
    actor: params.actor
  });
  acquireJobLease({
    jobId: params.contract.taskId,
    holderPrincipalId: params.actor,
    ttlMs: Math.max(params.contract.timeoutMs * 2, 30 * 60 * 1000),
    forceTakeover: true
  });
  createOrSyncDurableJob({
    jobId: params.contract.taskId,
    sessionId: fresh.sessionId,
    source: 'chief-engineer',
    owner: params.actor,
    target: params.contract.scope,
    title: params.contract.title,
    status: 'running',
    actor: params.actor
  });

  appendWorkerAuditEvent({
    sessionId: fresh.sessionId,
    actor: params.actor,
    action: 'task_assign',
    target: params.contract.taskId,
    result: 'SUCCESS',
    traceId: params.contract.traceId,
    details: { title: params.contract.title, executionMode: params.contract.executionMode }
  });
  appendWorkerLog(trWork.session, {
    level: 'info',
    message: `Started task ${params.contract.taskId}: ${params.contract.title}`,
    taskId: params.contract.taskId,
    traceId: params.contract.traceId
  });
  emitStreamPacket(trWork.session, 'plan_update', trWork.session.currentPlan, params.contract.traceId);
  emitStreamPacket(trWork.session, 'task_progress', { taskId: params.contract.taskId, status: 'started', progress: 0 }, params.contract.traceId);

  return { ok: true, session: getWorkerSession(params.sessionId)!, queued: false };
}

export function pauseWorkerSession(sessionId: string, actor: string, reason = 'Paused by controller'): { ok: true; session: ChiefEngineerWorkerSession } | { ok: false; code: string; error: string } {
  const session = getWorkerSession(sessionId);
  if (!session) return { ok: false, code: 'SESSION_NOT_FOUND', error: `Worker session '${sessionId}' not found.` };

  const tr = transitionWorkerState(session, 'paused', actor, reason);
  if (!tr.ok) return tr;

  if (session.currentTaskId && activeTaskControls.has(session.currentTaskId)) {
    activeTaskControls.get(session.currentTaskId)!.paused = true;
  }
  if (session.currentTaskId) {
    const job = getDurableJob(session.currentTaskId);
    if (job && !['completed', 'cancelled'].includes(job.status)) {
      const taskRec = session.tasks[session.currentTaskId];
      createOrSyncDurableJob({
        jobId: session.currentTaskId,
        sessionId,
        source: job.source,
        owner: job.owner,
        target: job.target,
        title: job.title,
        status: 'paused',
        actor
      });
      createJobCheckpoint({
        jobId: session.currentTaskId,
        sessionId,
        stepIndex: taskRec?.result.stepsPerformed.length || 0,
        stepName: 'worker_paused',
        stateSnapshot: { state: 'paused', currentPlan: session.currentPlan },
        partialOutputs: { stepsPerformed: taskRec?.result.stepsPerformed || [] },
        recoveryNotes: `Worker paused by ${actor}: ${reason}`,
        actor
      });
    }
  }
  appendWorkerAuditEvent({ sessionId, actor, action: 'pause', target: session.workerId, result: 'SUCCESS', traceId: session.traceId, details: { reason } });
  appendWorkerLog(tr.session, { level: 'state', message: `Worker paused by ${actor}: ${reason}` });
  return { ok: true, session: getWorkerSession(sessionId)! };
}

export function resumeWorkerSession(sessionId: string, actor: string, reason = 'Resumed by controller'): { ok: true; session: ChiefEngineerWorkerSession } | { ok: false; code: string; error: string } {
  const session = getWorkerSession(sessionId);
  if (!session) return { ok: false, code: 'SESSION_NOT_FOUND', error: `Worker session '${sessionId}' not found.` };

  if (session.state === 'stopped') {
    const tr1 = transitionWorkerState(session, 'starting', actor, `Restarting worker: ${reason}`);
    if (!tr1.ok) return tr1;
    const tr2 = transitionWorkerState(tr1.session, 'idle', actor, 'Worker restarted and ready');
    if (!tr2.ok) return tr2;
    appendWorkerAuditEvent({ sessionId, actor, action: 'resume', target: session.workerId, result: 'SUCCESS', traceId: session.traceId, details: { from: 'stopped' } });
    return { ok: true, session: getWorkerSession(sessionId)! };
  }

  if (session.state !== 'paused') {
    return {
      ok: false,
      code: 'INVALID_STATE_TRANSITION',
      error: `Cannot resume worker from state '${session.state}'. Expected 'paused' or 'stopped'.`
    };
  }

  const hasActiveRunningTask = Boolean(session.currentTaskId && activeTaskControls.has(session.currentTaskId));
  const nextState: ChiefEngineerWorkerState = hasActiveRunningTask ? 'working' : 'idle';
  const tr = transitionWorkerState(session, nextState, actor, reason);
  if (!tr.ok) return tr;

  if (session.currentTaskId && activeTaskControls.has(session.currentTaskId)) {
    const ctrl = activeTaskControls.get(session.currentTaskId)!;
    ctrl.paused = false;
    const resolvers = ctrl.resumeResolvers.splice(0, ctrl.resumeResolvers.length);
    resolvers.forEach(r => r());

    const job = getDurableJob(session.currentTaskId);
    if (job && !['completed', 'cancelled'].includes(job.status)) {
      createOrSyncDurableJob({
        jobId: session.currentTaskId,
        sessionId,
        source: job.source,
        owner: job.owner,
        target: job.target,
        title: job.title,
        status: 'running',
        actor
      });
    }
  }

  appendWorkerAuditEvent({ sessionId, actor, action: 'resume', target: session.workerId, result: 'SUCCESS', traceId: session.traceId, details: { to: nextState } });
  appendWorkerLog(tr.session, { level: 'state', message: `Worker resumed by ${actor} -> ${nextState}` });
  if (nextState === 'idle' && tr.session.taskQueue.length > 0 && queueDrainCallback) {
    queueDrainCallback(sessionId, actor);
  }
  return { ok: true, session: getWorkerSession(sessionId)! };
}

export function cancelCurrentWorkerTask(sessionId: string, actor: string, reason = 'Cancelled by controller'): { ok: true; session: ChiefEngineerWorkerSession } | { ok: false; code: string; error: string } {
  const session = getWorkerSession(sessionId);
  if (!session) return { ok: false, code: 'SESSION_NOT_FOUND', error: `Worker session '${sessionId}' not found.` };

  if (!['leased', 'working', 'waiting_for_approval', 'paused', 'retrying'].includes(session.state)) {
    return {
      ok: false,
      code: 'NO_CANCELLABLE_TASK',
      error: `Cannot cancel task while worker is in '${session.state}' state.`
    };
  }

  const activeTaskId = session.currentTaskId;
  if (activeTaskId) {
    const ctrl = activeTaskControls.get(activeTaskId);
    if (ctrl) {
      ctrl.cancelled = true;
      ctrl.paused = false;
      ctrl.abortController.abort(reason);
      ctrl.resumeResolvers.splice(0).forEach(r => r());
    }
    const tRec = session.tasks[activeTaskId];
    if (tRec) {
      tRec.result.status = 'cancelled';
      tRec.result.summary = `Task cancelled by ${actor}: ${reason}`;
      tRec.result.timestamps.finishedAt = new Date().toISOString();
      tRec.result.nextRecommendedAction = 'Assign a new task or replay the cancelled task.';
    }
    cancelDurableJob({ jobId: activeTaskId, actor, reason });
  }

  // Cancel any pending approvals for this session
  for (const appr of session.approvals) {
    if (appr.status === 'PENDING') {
      appr.status = 'CANCELLED';
      appr.decidedBy = actor;
      appr.decidedAt = new Date().toISOString();
      appr.decisionNote = reason;
      const waiter = pendingApprovals.get(appr.approvalId);
      if (waiter) {
        pendingApprovals.delete(appr.approvalId);
        waiter.resolve({ approved: false, decidedBy: actor, note: reason });
      }
    }
  }

  saveWorkerSession(session);
  // Normalize back to idle via allowed transitions
  if (session.state === 'waiting_for_approval') {
    transitionWorkerState(session, 'failed', actor, `Cancelled while waiting_for_approval: ${reason}`);
  } else if (session.state === 'working' || session.state === 'retrying') {
    transitionWorkerState(session, 'failed', actor, `Task cancelled: ${reason}`);
  }
  const latest = getWorkerSession(sessionId)!;
  if (latest.state !== 'idle') {
    transitionWorkerState(latest, 'idle', actor, `Returned to idle after cancelling ${activeTaskId || 'task'}`);
  }

  const finalSess = getWorkerSession(sessionId)!;
  finalSess.currentTaskId = null;
  saveWorkerSession(finalSess);

  appendWorkerAuditEvent({ sessionId, actor, action: 'cancel', target: activeTaskId || session.workerId, result: 'SUCCESS', traceId: session.traceId, details: { reason } });
  appendWorkerLog(finalSess, { level: 'warn', message: `Task ${activeTaskId || ''} cancelled by ${actor}: ${reason}` });
  return { ok: true, session: getWorkerSession(sessionId)! };
}

export function stopWorkerSession(sessionId: string, actor: string, reason = 'Stopped by controller'): { ok: true; session: ChiefEngineerWorkerSession } | { ok: false; code: string; error: string } {
  const session = getWorkerSession(sessionId);
  if (!session) return { ok: false, code: 'SESSION_NOT_FOUND', error: `Worker session '${sessionId}' not found.` };

  if (session.currentTaskId) {
    const ctrl = activeTaskControls.get(session.currentTaskId);
    if (ctrl) {
      ctrl.stopped = true;
      ctrl.paused = false;
      ctrl.abortController.abort(reason);
      ctrl.resumeResolvers.splice(0).forEach(r => r());
    }
    const rec = session.tasks[session.currentTaskId];
    if (rec && rec.result.status === 'running') {
      rec.result.status = 'stopped';
      rec.result.summary = `Worker stopped during execution: ${reason}`;
      rec.result.timestamps.finishedAt = new Date().toISOString();
    }
    const job = getDurableJob(session.currentTaskId);
    if (job && !['completed', 'cancelled', 'failed'].includes(job.status)) {
      releaseStuckJobLease({ jobId: session.currentTaskId, actor, reason: `Worker stopped: ${reason}` });
    }
  }

  for (const appr of session.approvals) {
    if (appr.status === 'PENDING') {
      appr.status = 'CANCELLED';
      appr.decidedBy = actor;
      appr.decidedAt = new Date().toISOString();
      appr.decisionNote = `Worker stopped: ${reason}`;
      const waiter = pendingApprovals.get(appr.approvalId);
      if (waiter) {
        pendingApprovals.delete(appr.approvalId);
        waiter.resolve({ approved: false, decidedBy: actor, note: reason });
      }
    }
  }

  if (session.lease) {
    session.lease.active = false;
  }
  saveWorkerSession(session);

  if (session.state !== 'stopped') {
    const tr = transitionWorkerState(session, 'stopped', actor, reason);
    if (!tr.ok) return tr;
  }

  const updated = getWorkerSession(sessionId)!;
  appendWorkerAuditEvent({ sessionId, actor, action: 'stop', target: updated.workerId, result: 'SUCCESS', traceId: updated.traceId, details: { reason } });
  appendWorkerLog(updated, { level: 'state', message: `Worker stopped and lease released by ${actor}: ${reason}` });
  return { ok: true, session: updated };
}

export function updateWorkerPermissions(params: {
  sessionId: string;
  actor: string;
  mode: 'safe_mode' | 'tools' | 'files' | 'network';
  payload: Record<string, any>;
}): { ok: true; session: ChiefEngineerWorkerSession; permissionProfile: WorkerPermissionProfile } | { ok: false; code: string; error: string } {
  const session = getWorkerSession(params.sessionId);
  if (!session) return { ok: false, code: 'SESSION_NOT_FOUND', error: `Worker session '${params.sessionId}' not found.` };

  const p = session.permissionProfile;
  if (params.mode === 'safe_mode') {
    const enabled = Boolean(params.payload.enabled);
    p.safeMode = enabled;
    if (enabled) {
      p.allowDestructive = false;
      p.allowShellCommands = false;
      p.networkScope = 'disabled';
    } else {
      if (typeof params.payload.allowDestructive === 'boolean') p.allowDestructive = params.payload.allowDestructive;
      if (typeof params.payload.allowShellCommands === 'boolean') p.allowShellCommands = params.payload.allowShellCommands;
      if (params.payload.networkScope) p.networkScope = params.payload.networkScope;
    }
  } else if (params.mode === 'tools') {
    if (Array.isArray(params.payload.allowedTools)) {
      p.allowedTools = params.payload.allowedTools.map(String).filter(Boolean);
      if (p.allowedTools.length === 0) p.allowedTools = ['*'];
    }
    if (Array.isArray(params.payload.disallowedTools)) {
      p.disallowedTools = params.payload.disallowedTools.map(String).filter(Boolean);
    }
  } else if (params.mode === 'files') {
    if (Array.isArray(params.payload.allowedFiles)) {
      p.allowedFiles = params.payload.allowedFiles.map(String).filter(Boolean);
      if (p.allowedFiles.length === 0) p.allowedFiles = ['*'];
    }
    if (Array.isArray(params.payload.disallowedFiles)) {
      const mandatory = ['.env', '.env.*', '.data/**', '.git/**'];
      p.disallowedFiles = Array.from(new Set([...mandatory, ...params.payload.disallowedFiles.map(String).filter(Boolean)]));
    }
  } else if (params.mode === 'network') {
    if (['disabled', 'local-only', 'restricted-allowlist', 'standard'].includes(params.payload.networkScope)) {
      p.networkScope = params.payload.networkScope;
    }
    if (typeof params.payload.allowShellCommands === 'boolean') p.allowShellCommands = params.payload.allowShellCommands;
    if (typeof params.payload.allowDestructive === 'boolean') p.allowDestructive = params.payload.allowDestructive;
  }

  p.updatedAt = new Date().toISOString();
  p.updatedBy = params.actor;
  saveWorkerSession(session);

  const actionName = params.mode === 'safe_mode' ? 'safe_mode_change' : 'permission_update';
  appendWorkerAuditEvent({
    sessionId: session.sessionId,
    actor: params.actor,
    action: actionName,
    target: params.mode,
    result: 'SUCCESS',
    traceId: session.traceId,
    details: { permissionProfile: p }
  });
  appendWorkerLog(session, {
    level: 'warn',
    message: `Permission update (${params.mode}) applied by ${params.actor}`,
    metadata: { permissionProfile: p }
  });
  emitStreamPacket(session, 'permission_change', p, session.traceId);

  return { ok: true, session: getWorkerSession(session.sessionId)!, permissionProfile: p };
}

export function submitWorkerClarification(params: {
  sessionId: string;
  actor: string;
  question?: string;
  clarificationId?: string;
  answer?: string;
}): { ok: true; session: ChiefEngineerWorkerSession; clarification: ClarificationRequestRecord } | { ok: false; code: string; error: string } {
  const session = getWorkerSession(params.sessionId);
  if (!session) return { ok: false, code: 'SESSION_NOT_FOUND', error: `Worker session '${params.sessionId}' not found.` };

  let rec: ClarificationRequestRecord | undefined;
  if (params.clarificationId && params.answer) {
    rec = session.clarifications.find(c => c.clarificationId === params.clarificationId);
    if (!rec) return { ok: false, code: 'CLARIFICATION_NOT_FOUND', error: `Clarification '${params.clarificationId}' not found.` };
    rec.answer = params.answer.trim();
    rec.answeredBy = params.actor;
    rec.answeredAt = new Date().toISOString();
    rec.status = 'ANSWERED';
  } else {
    const q = String(params.question || '').trim();
    if (!q) return { ok: false, code: 'MISSING_QUESTION', error: 'question is required to request clarification.' };
    rec = {
      clarificationId: `clar-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
      taskId: session.currentTaskId || undefined,
      question: q,
      requestedBy: params.actor,
      requestedAt: new Date().toISOString(),
      status: params.answer ? 'ANSWERED' : 'OPEN',
      answer: params.answer ? String(params.answer).trim() : undefined,
      answeredBy: params.answer ? params.actor : undefined,
      answeredAt: params.answer ? new Date().toISOString() : undefined
    };
    session.clarifications.unshift(rec);
  }

  saveWorkerSession(session);
  appendWorkerAuditEvent({
    sessionId: session.sessionId,
    actor: params.actor,
    action: 'clarification',
    target: rec.clarificationId,
    result: 'SUCCESS',
    traceId: session.traceId,
    details: { status: rec.status }
  });
  appendWorkerLog(session, {
    level: 'info',
    message: `Clarification ${rec.clarificationId} (${rec.status}): ${rec.question}`
  });
  emitStreamPacket(session, 'clarification', rec, session.traceId);
  return { ok: true, session: getWorkerSession(session.sessionId)!, clarification: rec };
}

export function exportWorkerSessionSnapshot(sessionId: string, actor: string): { ok: true; bundle: any } | { ok: false; code: string; error: string } {
  const session = getWorkerSession(sessionId);
  if (!session) return { ok: false, code: 'SESSION_NOT_FOUND', error: `Worker session '${sessionId}' not found.` };

  const auditTrail = listWorkerAuditEvents(sessionId, 500);
  const bundle = {
    exportVersion: '1.0.0',
    exportedAt: new Date().toISOString(),
    exportedBy: actor,
    session: JSON.parse(redactSensitiveString(JSON.stringify(session)).sanitized),
    auditTrail
  };

  appendWorkerAuditEvent({
    sessionId,
    actor,
    action: 'export',
    target: session.workerId,
    result: 'SUCCESS',
    traceId: session.traceId
  });
  return { ok: true, bundle };
}

export function importWorkerSessionSnapshot(params: {
  snapshot: any;
  actor: string;
  newSessionId?: string;
}): { ok: true; session: ChiefEngineerWorkerSession } | { ok: false; code: string; error: string } {
  const rawSess = params.snapshot?.session || params.snapshot;
  if (!rawSess || typeof rawSess !== 'object' || !rawSess.workerId) {
    return { ok: false, code: 'INVALID_SNAPSHOT', error: 'Invalid session snapshot payload.' };
  }

  const now = new Date().toISOString();
  const targetId = params.newSessionId?.trim() || (getWorkerSession(rawSess.sessionId) ? `cew-imp-${Date.now().toString(36)}` : String(rawSess.sessionId));
  const imported: ChiefEngineerWorkerSession = {
    ...rawSess,
    sessionId: targetId,
    workerId: `worker:chief-engineer:${targetId}`,
    aiDeveloperSessionId: rawSess.aiDeveloperSessionId || targetId,
    state: rawSess.state === 'working' || rawSess.state === 'waiting_for_approval' ? 'paused' : rawSess.state || 'idle',
    lease: null,
    heartbeatAt: now,
    updatedAt: now
  };
  saveWorkerSession(imported);

  const importedAudit: WorkerAuditEvent[] = Array.isArray(params.snapshot?.auditTrail) ? params.snapshot.auditTrail : [];
  for (const ev of importedAudit.slice(0, 50)) {
    appendWorkerAuditEvent({
      sessionId: imported.sessionId,
      actor: ev.actor || params.actor,
      action: `imported.${ev.action || 'event'}`,
      target: ev.target || imported.workerId,
      result: ev.result || 'INFO',
      traceId: ev.traceId
    });
  }
  appendWorkerAuditEvent({
    sessionId: imported.sessionId,
    actor: params.actor,
    action: 'import',
    target: imported.workerId,
    result: 'SUCCESS',
    traceId: imported.traceId,
    details: { sourceSessionId: rawSess.sessionId }
  });
  return { ok: true, session: getWorkerSession(imported.sessionId)! };
}

export function deleteControlledWorkerSession(sessionId: string, actor: string): { ok: boolean; error?: string } {
  const session = getWorkerSession(sessionId);
  if (!session) return { ok: false, error: `Worker session '${sessionId}' not found.` };

  if (session.state !== 'stopped') {
    stopWorkerSession(sessionId, actor, 'Session deleted by controller');
  }

  const db = getDb();
  db.prepare('DELETE FROM chief_engineer_sessions WHERE session_id = ?').run(sessionId);
  appendWorkerAuditEvent({
    sessionId,
    actor,
    action: 'session_delete',
    target: session.workerId,
    result: 'SUCCESS',
    traceId: session.traceId
  });
  return { ok: true };
}

export function persistCompletedTaskOutcome(params: {
  sessionId: string;
  taskId: string;
  finalState: 'completed' | 'failed';
  result: ChiefEngineerResultContract;
  actor: string;
}): ChiefEngineerWorkerSession {
  const session = getWorkerSession(params.sessionId)!;
  let effectiveFinalState: 'completed' | 'failed' = params.finalState;
  const effectiveResult: ChiefEngineerResultContract = { ...params.result };

  // Enforce explicit verification gate before marking any durable job completed
  const existingJob = getDurableJob(params.taskId);
  if (effectiveFinalState === 'completed') {
    if (!existingJob) {
      createOrSyncDurableJob({
        jobId: params.taskId,
        sessionId: params.sessionId,
        source: 'chief-engineer',
        owner: params.actor,
        target: session.tasks[params.taskId]?.contract.scope || 'controlled-execution',
        title: session.tasks[params.taskId]?.contract.title || params.taskId,
        status: 'running',
        actor: params.actor
      });
    }
    const verGate = verifyAndCompleteJob({
      jobId: params.taskId,
      actor: params.actor,
      workFinished: true,
      validationPassed: effectiveResult.errors.length === 0,
      validationNotes: effectiveResult.summary,
      finalResult: effectiveResult
    });
    if (!verGate.ok) {
      effectiveFinalState = 'failed';
      effectiveResult.status = 'failed';
      effectiveResult.summary = verGate.error;
      effectiveResult.errors = [
        ...effectiveResult.errors,
        { code: verGate.code, message: verGate.error, timestamp: new Date().toISOString() }
      ];
    }
  } else {
    if (!existingJob) {
      createOrSyncDurableJob({
        jobId: params.taskId,
        sessionId: params.sessionId,
        source: 'chief-engineer',
        owner: params.actor,
        target: session.tasks[params.taskId]?.contract.scope || 'controlled-execution',
        title: session.tasks[params.taskId]?.contract.title || params.taskId,
        status: 'running',
        actor: params.actor
      });
    }
    failDurableJob({
      jobId: params.taskId,
      actor: params.actor,
      code: effectiveResult.errors?.[0]?.code || 'TASK_FAILED',
      message: effectiveResult.summary,
      finalResult: effectiveResult
    });
  }

  if (session.tasks[params.taskId]) {
    session.tasks[params.taskId].result = effectiveResult;
  }
  session.lastError = effectiveFinalState === 'failed' ? effectiveResult.summary : null;
  if (session.currentPlan && session.currentPlan.taskId === params.taskId) {
    session.currentPlan.updatedAt = new Date().toISOString();
  }
  saveWorkerSession(session);

  if (session.state === 'waiting_for_approval' || session.state === 'working' || session.state === 'retrying' || session.state === 'leased') {
    transitionWorkerState(session, effectiveFinalState, params.actor, effectiveResult.summary, effectiveResult.traceId);
  }

  const refreshed = getWorkerSession(params.sessionId)!;
  const art = appendWorkerArtifact(refreshed, {
    taskId: params.taskId,
    kind: 'task-result',
    name: `task-result-${params.taskId}.json`,
    sha256: crypto.createHash('sha256').update(JSON.stringify(effectiveResult)).digest('hex'),
    summary: effectiveResult.summary,
    content: effectiveResult
  });
  if (refreshed.tasks[params.taskId]) {
    refreshed.tasks[params.taskId].result.artifactsCreated.push(art.artifactId);
    saveWorkerSession(refreshed);
  }

  appendWorkerAuditEvent({
    sessionId: params.sessionId,
    actor: params.actor,
    action: effectiveFinalState === 'completed' ? 'completion' : 'failure',
    target: params.taskId,
    result: effectiveFinalState === 'completed' ? 'SUCCESS' : 'FAILED',
    error: effectiveFinalState === 'failed' ? effectiveResult.summary : undefined,
    traceId: effectiveResult.traceId
  });
  emitStreamPacket(refreshed, effectiveFinalState === 'completed' ? 'completion' : 'error', {
    taskId: params.taskId,
    result: refreshed.tasks[params.taskId]?.result
  }, effectiveResult.traceId);

  return getWorkerSession(params.sessionId)!;
}

export function updateTaskExecutionProgress(params: {
  sessionId: string;
  taskId: string;
  updater: (session: ChiefEngineerWorkerSession, rec: ChiefEngineerTaskRecord) => void;
}): ChiefEngineerWorkerSession | null {
  const session = getWorkerSession(params.sessionId);
  if (!session) return null;
  const rec = session.tasks[params.taskId];
  if (!rec) return null;
  params.updater(session, rec);
  saveWorkerSession(session);
  emitStreamPacket(session, 'task_progress', {
    taskId: params.taskId,
    stepsPerformed: rec.result.stepsPerformed.length,
    toolsUsed: rec.result.toolsUsed,
    plan: session.currentPlan
  }, rec.contract.traceId);
  return session;
}

export function persistWorkerSessionUpdate(session: ChiefEngineerWorkerSession): void {
  saveWorkerSession(session);
}

export function shiftQueuedWorkerTask(sessionId: string): ChiefEngineerTaskContract | null {
  const session = getWorkerSession(sessionId);
  if (!session || session.taskQueue.length === 0) return null;
  const next = session.taskQueue.shift() || null;
  saveWorkerSession(session);
  return next;
}
