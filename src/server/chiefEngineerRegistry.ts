export type ChiefEngineerWorkerState =
  | 'inactive'
  | 'starting'
  | 'idle'
  | 'leased'
  | 'working'
  | 'waiting_for_approval'
  | 'paused'
  | 'retrying'
  | 'completed'
  | 'failed'
  | 'stopped';

export const CHIEF_ENGINEER_STATES: ReadonlyArray<{
  state: ChiefEngineerWorkerState;
  label: string;
  description: string;
  terminal: boolean;
  active: boolean;
}> = [
  { state: 'inactive', label: 'Inactive', description: 'Worker session created, runtime not yet initialized.', terminal: false, active: false },
  { state: 'starting', label: 'Starting', description: 'Initializing worker context, lease bindings, and workspace passport.', terminal: false, active: true },
  { state: 'idle', label: 'Idle', description: 'Worker ready and awaiting controller lease or task assignment.', terminal: false, active: false },
  { state: 'leased', label: 'Leased', description: 'Controller holds an active fenced lease and is preparing task dispatch.', terminal: false, active: true },
  { state: 'working', label: 'Working', description: 'Executing authorized engineering task under active controller oversight.', terminal: false, active: true },
  { state: 'waiting_for_approval', label: 'Waiting for Approval', description: 'Paused at a risky action boundary awaiting explicit controller/operator approval or rejection.', terminal: false, active: true },
  { state: 'paused', label: 'Paused', description: 'Execution suspended cleanly by controller or operator with resumable checkpoint.', terminal: false, active: false },
  { state: 'retrying', label: 'Retrying', description: 'Recovering from a transient failure and preparing retry attempt under policy.', terminal: false, active: true },
  { state: 'completed', label: 'Completed', description: 'Current task completed with structured result contract and persisted artifacts.', terminal: false, active: false },
  { state: 'failed', label: 'Failed', description: 'Task terminated with error; eligible for retry, replay, or reset to idle.', terminal: false, active: false },
  { state: 'stopped', label: 'Stopped', description: 'Worker halted by controller/operator and lease released.', terminal: true, active: false }
];

export const ALLOWED_STATE_TRANSITIONS: Record<ChiefEngineerWorkerState, ReadonlyArray<ChiefEngineerWorkerState>> = {
  inactive: ['starting', 'stopped'],
  starting: ['idle', 'leased', 'failed', 'stopped'],
  idle: ['leased', 'paused', 'stopped'],
  leased: ['working', 'idle', 'paused', 'failed', 'stopped'],
  working: ['waiting_for_approval', 'paused', 'retrying', 'completed', 'failed', 'stopped'],
  waiting_for_approval: ['working', 'paused', 'failed', 'stopped'],
  paused: ['idle', 'leased', 'working', 'stopped'],
  retrying: ['working', 'waiting_for_approval', 'paused', 'failed', 'stopped'],
  completed: ['idle', 'leased', 'paused', 'stopped'],
  failed: ['retrying', 'idle', 'leased', 'paused', 'stopped'],
  stopped: ['starting']
};

export type ApprovalBoundaryCategory =
  | 'file_edit_out_of_scope'
  | 'file_deletion'
  | 'shell_command'
  | 'network_access'
  | 'tool_expansion'
  | 'permission_escalation'
  | 'destructive_operation'
  | 'scope_change'
  | 'provider_change'
  | 'code_proposal_apply';

export const APPROVAL_BOUNDARIES: ReadonlyArray<{
  category: ApprovalBoundaryCategory;
  label: string;
  description: string;
  triggers: string[];
}> = [
  {
    category: 'file_edit_out_of_scope',
    label: 'Out-of-Scope File Edit',
    description: 'Any proposed write or modification targeting a path outside allowedFiles.',
    triggers: ['propose_code_change', 'propose_surgical_edit', 'mission_create_and_run', 'project_refactor_symbol']
  },
  {
    category: 'file_deletion',
    label: 'File Deletion / Removal',
    description: 'Deleting workspace files or rolling back newly created files.',
    triggers: ['project_rollback_proposal', 'terminal_command_execute']
  },
  {
    category: 'shell_command',
    label: 'Shell / Sandbox Command Execution',
    description: 'Executing commands or opening terminal/unit test processes.',
    triggers: ['terminal_command_execute', 'terminal_session_create', 'project_run_unit_tests', 'project_run_tests']
  },
  {
    category: 'network_access',
    label: 'External Network Access',
    description: 'Live OSV advisory HTTP lookups, external endpoints, or Cloud Run container networking.',
    triggers: ['query_cve_reachability', 'cloud_run_launch_container']
  },
  {
    category: 'tool_expansion',
    label: 'Tool Scope Expansion',
    description: 'Adding new tools or removing disallowedTools restrictions on an active session.',
    triggers: ['permissions.tools']
  },
  {
    category: 'permission_escalation',
    label: 'Permission / Safe-Mode Escalation',
    description: 'Disabling safeMode or enabling allowDestructive / allowShellCommands.',
    triggers: ['permissions.safeMode', 'permissions.escalate']
  },
  {
    category: 'destructive_operation',
    label: 'Direct Workspace Mutation / Refactor',
    description: 'Direct symbol refactoring, rollback, or multi-worker write missions.',
    triggers: ['project_refactor_symbol', 'project_rollback_proposal', 'mission_create_and_run', 'cloud_run_stop_container']
  },
  {
    category: 'scope_change',
    label: 'File or Network Scope Expansion',
    description: 'Widening allowedFiles or networkScope beyond initial session constraints.',
    triggers: ['permissions.files', 'permissions.network']
  },
  {
    category: 'provider_change',
    label: 'Inference Provider / Model Change',
    description: 'Changing underlying modelId or provider routing mid-session.',
    triggers: ['session.model_change']
  },
  {
    category: 'code_proposal_apply',
    label: 'Code Proposal Application',
    description: 'Applying a staged unified diff proposal to workspace source files.',
    triggers: ['approve_proposal']
  }
];

export const PERMISSION_SCOPES: ReadonlyArray<{
  scope: string;
  description: string;
  operations: string[];
}> = [
  {
    scope: 'chief-engineer:read',
    description: 'Inspect worker state, queue, logs, artifacts, plan, permissions, approvals, and audit trail.',
    operations: ['sessions.list', 'session.state', 'session.task', 'session.queue', 'session.logs', 'session.artifacts', 'session.plan', 'session.permissions', 'session.audit', 'session.stream', 'session.export', 'registry.get']
  },
  {
    scope: 'chief-engineer:control',
    description: 'Create/delete sessions, acquire/renew leases, assign tasks, pause, resume, stop, cancel, retry, replay, and clarify.',
    operations: ['session.create', 'session.auth', 'session.lease', 'session.heartbeat', 'session.task.assign', 'session.pause', 'session.resume', 'session.stop', 'session.cancel', 'session.retry', 'session.replay', 'session.clarify', 'session.import', 'session.delete']
  },
  {
    scope: 'chief-engineer:approve',
    description: 'Approve or reject pending risky action boundaries and proposals.',
    operations: ['session.approve', 'session.reject']
  },
  {
    scope: 'chief-engineer:admin',
    description: 'Modify permission profiles, safeMode, tool allowlists, file scopes, and network scopes.',
    operations: ['session.safe-mode', 'session.restrict-tools', 'session.restrict-files', 'session.restrict-network']
  }
];

export interface ChiefEngineerControlActionSpec {
  id: string;
  actionName: string;
  label: string;
  category: 'discovery' | 'session' | 'lifecycle' | 'execution' | 'governance' | 'permissions' | 'inspection';
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  v1Path: string;
  description: string;
  requiredScope: 'public:discovery' | 'chief-engineer:read' | 'chief-engineer:control' | 'chief-engineer:approve' | 'chief-engineer:admin';
  uiControlGroup: string;
  uiControlLabel: string;
  validStates?: ChiefEngineerWorkerState[];
  emitsAuditAction?: string;
  requestBodyExample?: Record<string, any>;
}

export const CHIEF_ENGINEER_CONTROL_ACTIONS: ReadonlyArray<ChiefEngineerControlActionSpec> = [
  {
    id: 'ce.registry',
    actionName: 'Get Capability Registry',
    label: 'Registry',
    category: 'discovery',
    method: 'GET',
    path: '/api/chief-engineer/registry',
    v1Path: '/api/v1/chief-engineer/registry',
    description: 'Returns the single-source-of-truth state machine, transitions, approval boundaries, permission scopes, UI controls, and API routes.',
    requiredScope: 'public:discovery',
    uiControlGroup: 'discovery',
    uiControlLabel: 'Inspect Registry'
  },
  {
    id: 'ce.sessions.list',
    actionName: 'List Controlled Worker Sessions',
    label: 'List Sessions',
    category: 'session',
    method: 'GET',
    path: '/api/chief-engineer/sessions',
    v1Path: '/api/v1/chief-engineer/sessions',
    description: 'List all persistent Chief Engineer controlled worker sessions with current states, lease holders, and task counters.',
    requiredScope: 'chief-engineer:read',
    uiControlGroup: 'sessions',
    uiControlLabel: 'Refresh Sessions'
  },
  {
    id: 'ce.session.create',
    actionName: 'Create Worker Session',
    label: 'Create Session',
    category: 'session',
    method: 'POST',
    path: '/api/chief-engineer/session',
    v1Path: '/api/v1/chief-engineer/session',
    description: 'Create and initialize a new lease-managed Chief Engineer worker session (starting -> idle, or leased if acquireLease=true).',
    requiredScope: 'chief-engineer:control',
    uiControlGroup: 'sessions',
    uiControlLabel: '+ New Controlled Session',
    emitsAuditAction: 'session_create',
    requestBodyExample: {
      title: 'Supervised Engineering Session',
      modelId: 'gemini-3.8-flash',
      acquireLease: true,
      safeMode: false
    }
  },
  {
    id: 'ce.session.import',
    actionName: 'Import Prior Session State',
    label: 'Import State',
    category: 'session',
    method: 'POST',
    path: '/api/chief-engineer/session/import',
    v1Path: '/api/v1/chief-engineer/session/import',
    description: 'Import a previously exported Chief Engineer worker session snapshot with full history, permission profile, and replay state.',
    requiredScope: 'chief-engineer:control',
    uiControlGroup: 'sessions',
    uiControlLabel: 'Import Session',
    emitsAuditAction: 'import',
    requestBodyExample: {
      snapshot: { sessionId: 'cew-imported', workerId: 'worker:chief-engineer:cew-imported' }
    }
  },
  {
    id: 'ce.session.auth',
    actionName: 'Authenticate & Claim Lease',
    label: 'Acquire / Verify Lease',
    category: 'session',
    method: 'POST',
    path: '/api/chief-engineer/session/:id/auth',
    v1Path: '/api/v1/chief-engineer/session/:id/auth',
    description: 'Authenticate controller principal against the worker session and acquire or renew a fenced lease.',
    requiredScope: 'chief-engineer:control',
    uiControlGroup: 'lease',
    uiControlLabel: 'Claim / Renew Lease',
    emitsAuditAction: 'session_auth',
    requestBodyExample: { ttlMs: 300000, forceTakeover: false }
  },
  {
    id: 'ce.session.heartbeat',
    actionName: 'Renew Worker Lease Heartbeat',
    label: 'Heartbeat',
    category: 'session',
    method: 'POST',
    path: '/api/chief-engineer/session/:id/heartbeat',
    v1Path: '/api/v1/chief-engineer/session/:id/heartbeat',
    description: 'Extend the active fenced lease TTL and record worker health heartbeat.',
    requiredScope: 'chief-engineer:control',
    uiControlGroup: 'lease',
    uiControlLabel: 'Send Heartbeat',
    emitsAuditAction: 'lease_renew'
  },
  {
    id: 'ce.session.state',
    actionName: 'Inspect Worker State',
    label: 'Get State',
    category: 'inspection',
    method: 'GET',
    path: '/api/chief-engineer/session/:id/state',
    v1Path: '/api/v1/chief-engineer/session/:id/state',
    description: 'Inspect complete worker session state, lease, stateId, transition history, active task, queue summary, approvals, and metrics.',
    requiredScope: 'chief-engineer:read',
    uiControlGroup: 'overview',
    uiControlLabel: 'Refresh State'
  },
  {
    id: 'ce.session.task.get',
    actionName: 'Inspect Current Task & Result',
    label: 'Current Task',
    category: 'inspection',
    method: 'GET',
    path: '/api/chief-engineer/session/:id/task',
    v1Path: '/api/v1/chief-engineer/session/:id/task',
    description: 'Inspect the current/last task contract and structured TaskResultContract.',
    requiredScope: 'chief-engineer:read',
    uiControlGroup: 'task',
    uiControlLabel: 'Inspect Task'
  },
  {
    id: 'ce.session.queue',
    actionName: 'Inspect Task Queue & History',
    label: 'Inspect Queue',
    category: 'inspection',
    method: 'GET',
    path: '/api/chief-engineer/session/:id/queue',
    v1Path: '/api/v1/chief-engineer/session/:id/queue',
    description: 'Inspect queued task contracts and prior task execution records.',
    requiredScope: 'chief-engineer:read',
    uiControlGroup: 'queue',
    uiControlLabel: 'Inspect Queue'
  },
  {
    id: 'ce.session.logs',
    actionName: 'Inspect Worker Logs',
    label: 'Inspect Logs',
    category: 'inspection',
    method: 'GET',
    path: '/api/chief-engineer/session/:id/logs',
    v1Path: '/api/v1/chief-engineer/session/:id/logs',
    description: 'Retrieve structured, redacted worker execution logs.',
    requiredScope: 'chief-engineer:read',
    uiControlGroup: 'logs',
    uiControlLabel: 'Inspect Logs'
  },
  {
    id: 'ce.session.artifacts',
    actionName: 'Inspect Worker Artifacts',
    label: 'Inspect Artifacts',
    category: 'inspection',
    method: 'GET',
    path: '/api/chief-engineer/session/:id/artifacts',
    v1Path: '/api/v1/chief-engineer/session/:id/artifacts',
    description: 'Retrieve generated diffs, verification reports, SLSA attestations, and task output artifacts.',
    requiredScope: 'chief-engineer:read',
    uiControlGroup: 'artifacts',
    uiControlLabel: 'Inspect Artifacts'
  },
  {
    id: 'ce.session.plan',
    actionName: 'Inspect Current Execution Plan',
    label: 'Inspect Plan',
    category: 'inspection',
    method: 'GET',
    path: '/api/chief-engineer/session/:id/plan',
    v1Path: '/api/v1/chief-engineer/session/:id/plan',
    description: 'Inspect the current multi-step execution plan and step statuses.',
    requiredScope: 'chief-engineer:read',
    uiControlGroup: 'plan',
    uiControlLabel: 'Inspect Plan'
  },
  {
    id: 'ce.session.permissions',
    actionName: 'Inspect Permission Profile',
    label: 'Inspect Permissions',
    category: 'inspection',
    method: 'GET',
    path: '/api/chief-engineer/session/:id/permissions',
    v1Path: '/api/v1/chief-engineer/session/:id/permissions',
    description: 'Inspect safeMode, allowed/disallowed tools, file scope, network scope, and destructive/shell permissions.',
    requiredScope: 'chief-engineer:read',
    uiControlGroup: 'permissions',
    uiControlLabel: 'Inspect Permissions'
  },
  {
    id: 'ce.session.audit',
    actionName: 'Inspect Worker Audit Trail',
    label: 'Audit Trail',
    category: 'inspection',
    method: 'GET',
    path: '/api/chief-engineer/session/:id/audit',
    v1Path: '/api/v1/chief-engineer/session/:id/audit',
    description: 'Inspect immutable SQLite-persisted audit records for all session transitions, auth, approvals, tools, and file accesses.',
    requiredScope: 'chief-engineer:read',
    uiControlGroup: 'audit',
    uiControlLabel: 'Inspect Audit Trail'
  },
  {
    id: 'ce.session.stream',
    actionName: 'Subscribe to Live SSE Stream',
    label: 'Live Stream',
    category: 'inspection',
    method: 'GET',
    path: '/api/chief-engineer/session/:id/stream',
    v1Path: '/api/v1/chief-engineer/session/:id/stream',
    description: 'Real-time Server-Sent Events stream emitting state changes, logs, task progress, approvals, artifacts, errors, and completions.',
    requiredScope: 'chief-engineer:read',
    uiControlGroup: 'logs',
    uiControlLabel: 'Live Stream'
  },
  {
    id: 'ce.session.export',
    actionName: 'Export Session History & Replay Snapshot',
    label: 'Export Session',
    category: 'inspection',
    method: 'GET',
    path: '/api/chief-engineer/session/:id/export',
    v1Path: '/api/v1/chief-engineer/session/:id/export',
    description: 'Export complete redacted session history, tasks, results, approvals, logs, artifacts, and replay payload.',
    requiredScope: 'chief-engineer:read',
    uiControlGroup: 'sessions',
    uiControlLabel: 'Export History',
    emitsAuditAction: 'export'
  },
  {
    id: 'ce.session.task.assign',
    actionName: 'Assign Task to Controlled Worker',
    label: 'Assign Task',
    category: 'execution',
    method: 'POST',
    path: '/api/chief-engineer/session/:id/task',
    v1Path: '/api/v1/chief-engineer/session/:id/task',
    description: 'Validate strict TaskContract, enforce lease & permissions, queue or start execution immediately under controller oversight.',
    requiredScope: 'chief-engineer:control',
    uiControlGroup: 'execution',
    uiControlLabel: 'Assign Task',
    validStates: ['idle', 'leased', 'completed', 'failed', 'paused'],
    emitsAuditAction: 'task_assign',
    requestBodyExample: {
      title: 'Inspect API Registry & Run Typecheck',
      instruction: 'Verify TypeScript compilation and summarize any issues.',
      scope: 'workspace-read',
      approvalPolicy: 'ALWAYS_ASK_RISKY',
      executionMode: 'tool_plan',
      toolPlan: [
        { toolName: 'project_verify_file_integrity', args: { path: 'package.json' } },
        { toolName: 'project_run_typescript_lint', args: {} }
      ]
    }
  },
  {
    id: 'ce.session.pause',
    actionName: 'Pause Worker Execution',
    label: 'Pause',
    category: 'lifecycle',
    method: 'POST',
    path: '/api/chief-engineer/session/:id/pause',
    v1Path: '/api/v1/chief-engineer/session/:id/pause',
    description: 'Transition worker cleanly into paused state while preserving checkpointed task and queue state.',
    requiredScope: 'chief-engineer:control',
    uiControlGroup: 'lifecycle',
    uiControlLabel: 'Pause',
    validStates: ['idle', 'leased', 'working', 'waiting_for_approval', 'retrying', 'completed', 'failed'],
    emitsAuditAction: 'pause'
  },
  {
    id: 'ce.session.resume',
    actionName: 'Resume Worker Execution',
    label: 'Resume',
    category: 'lifecycle',
    method: 'POST',
    path: '/api/chief-engineer/session/:id/resume',
    v1Path: '/api/v1/chief-engineer/session/:id/resume',
    description: 'Resume a paused or stopped worker session cleanly, restoring its active execution checkpoint or queued task.',
    requiredScope: 'chief-engineer:control',
    uiControlGroup: 'lifecycle',
    uiControlLabel: 'Resume',
    validStates: ['paused', 'stopped'],
    emitsAuditAction: 'resume'
  },
  {
    id: 'ce.session.stop',
    actionName: 'Stop Worker & Release Lease',
    label: 'Stop',
    category: 'lifecycle',
    method: 'POST',
    path: '/api/chief-engineer/session/:id/stop',
    v1Path: '/api/v1/chief-engineer/session/:id/stop',
    description: 'Abort any running execution, reject pending approvals, release active lease, and transition to stopped state.',
    requiredScope: 'chief-engineer:control',
    uiControlGroup: 'lifecycle',
    uiControlLabel: 'Stop',
    validStates: ['inactive', 'starting', 'idle', 'leased', 'working', 'waiting_for_approval', 'paused', 'retrying', 'completed', 'failed'],
    emitsAuditAction: 'stop'
  },
  {
    id: 'ce.session.cancel',
    actionName: 'Cancel Current Task',
    label: 'Cancel Task',
    category: 'lifecycle',
    method: 'POST',
    path: '/api/chief-engineer/session/:id/cancel',
    v1Path: '/api/v1/chief-engineer/session/:id/cancel',
    description: 'Cancel the currently executing or waiting task, record cancellation result, and return worker to idle.',
    requiredScope: 'chief-engineer:control',
    uiControlGroup: 'lifecycle',
    uiControlLabel: 'Cancel Task',
    validStates: ['leased', 'working', 'waiting_for_approval', 'paused', 'retrying'],
    emitsAuditAction: 'cancel'
  },
  {
    id: 'ce.session.retry',
    actionName: 'Retry Failed Task',
    label: 'Retry',
    category: 'execution',
    method: 'POST',
    path: '/api/chief-engineer/session/:id/retry',
    v1Path: '/api/v1/chief-engineer/session/:id/retry',
    description: 'Transition from failed -> retrying -> working and re-execute the failed task within retry policy.',
    requiredScope: 'chief-engineer:control',
    uiControlGroup: 'lifecycle',
    uiControlLabel: 'Retry Failed Task',
    validStates: ['failed'],
    emitsAuditAction: 'retry'
  },
  {
    id: 'ce.session.replay',
    actionName: 'Replay Prior Task Snapshot',
    label: 'Replay Task',
    category: 'execution',
    method: 'POST',
    path: '/api/chief-engineer/session/:id/replay',
    v1Path: '/api/v1/chief-engineer/session/:id/replay',
    description: 'Replay a prior task using its original inputs, permission profile, tool scope, file scope, and pre-task snapshot.',
    requiredScope: 'chief-engineer:control',
    uiControlGroup: 'history',
    uiControlLabel: 'Replay',
    validStates: ['idle', 'leased', 'completed', 'failed'],
    emitsAuditAction: 'replay',
    requestBodyExample: { taskId: 'task-...' }
  },
  {
    id: 'ce.session.approve',
    actionName: 'Approve Pending Risky Action',
    label: 'Approve',
    category: 'governance',
    method: 'POST',
    path: '/api/chief-engineer/session/:id/approve',
    v1Path: '/api/v1/chief-engineer/session/:id/approve',
    description: 'Approve a pending risky action or code proposal and resume worker execution across the boundary.',
    requiredScope: 'chief-engineer:approve',
    uiControlGroup: 'approvals',
    uiControlLabel: 'Approve Action',
    emitsAuditAction: 'approval_decision',
    requestBodyExample: { approvalId: 'appr-...', note: 'Approved after review' }
  },
  {
    id: 'ce.session.reject',
    actionName: 'Reject Pending Risky Action',
    label: 'Reject',
    category: 'governance',
    method: 'POST',
    path: '/api/chief-engineer/session/:id/reject',
    v1Path: '/api/v1/chief-engineer/session/:id/reject',
    description: 'Reject a pending risky action or proposal cleanly, blocking execution and notifying the worker.',
    requiredScope: 'chief-engineer:approve',
    uiControlGroup: 'approvals',
    uiControlLabel: 'Reject Action',
    emitsAuditAction: 'approval_decision',
    requestBodyExample: { approvalId: 'appr-...', reason: 'Out of approved scope' }
  },
  {
    id: 'ce.session.clarify',
    actionName: 'Request / Answer Clarification',
    label: 'Clarify',
    category: 'governance',
    method: 'POST',
    path: '/api/chief-engineer/session/:id/clarify',
    v1Path: '/api/v1/chief-engineer/session/:id/clarify',
    description: 'Submit a clarification prompt or controller answer associated with the active session/task.',
    requiredScope: 'chief-engineer:control',
    uiControlGroup: 'governance',
    uiControlLabel: 'Request Clarification',
    emitsAuditAction: 'clarification',
    requestBodyExample: { question: 'Confirm whether to edit package.json dependencies.' }
  },
  {
    id: 'ce.session.safe_mode',
    actionName: 'Toggle Safe Mode',
    label: 'Force Safe Mode',
    category: 'permissions',
    method: 'POST',
    path: '/api/chief-engineer/session/:id/safe-mode',
    v1Path: '/api/v1/chief-engineer/session/:id/safe-mode',
    description: 'Force read-only safe mode (blocks mutations, shell commands, deletions, container launches, and external writes).',
    requiredScope: 'chief-engineer:admin',
    uiControlGroup: 'permissions',
    uiControlLabel: 'Force Safe Mode',
    emitsAuditAction: 'safe_mode_change',
    requestBodyExample: { enabled: true, reason: 'Enforcing read-only inspection' }
  },
  {
    id: 'ce.session.restrict_tools',
    actionName: 'Restrict Allowed / Disallowed Tools',
    label: 'Restrict Tools',
    category: 'permissions',
    method: 'POST',
    path: '/api/chief-engineer/session/:id/permissions/tools',
    v1Path: '/api/v1/chief-engineer/session/:id/permissions/tools',
    description: 'Set explicit allowedTools and disallowedTools policy on the worker session.',
    requiredScope: 'chief-engineer:admin',
    uiControlGroup: 'permissions',
    uiControlLabel: 'Update Tool Policy',
    emitsAuditAction: 'permission_update',
    requestBodyExample: {
      allowedTools: ['project_list_files', 'project_read_file', 'project_run_typescript_lint'],
      disallowedTools: ['project_refactor_symbol', 'terminal_command_execute']
    }
  },
  {
    id: 'ce.session.restrict_files',
    actionName: 'Restrict File Scope',
    label: 'Restrict File Scope',
    category: 'permissions',
    method: 'POST',
    path: '/api/chief-engineer/session/:id/permissions/files',
    v1Path: '/api/v1/chief-engineer/session/:id/permissions/files',
    description: 'Restrict allowedFiles and disallowedFiles path patterns enforced on every file inspection and mutation.',
    requiredScope: 'chief-engineer:admin',
    uiControlGroup: 'permissions',
    uiControlLabel: 'Update File Scope',
    emitsAuditAction: 'permission_update',
    requestBodyExample: {
      allowedFiles: ['src/**'],
      disallowedFiles: ['.env*', '.data/**', 'src/server/sef/**']
    }
  },
  {
    id: 'ce.session.restrict_network',
    actionName: 'Restrict Network Scope',
    label: 'Restrict Network Scope',
    category: 'permissions',
    method: 'POST',
    path: '/api/chief-engineer/session/:id/permissions/network',
    v1Path: '/api/v1/chief-engineer/session/:id/permissions/network',
    description: 'Restrict worker outbound network policy (disabled, local-only, restricted-allowlist, or standard).',
    requiredScope: 'chief-engineer:admin',
    uiControlGroup: 'permissions',
    uiControlLabel: 'Update Network Scope',
    emitsAuditAction: 'permission_update',
    requestBodyExample: {
      networkScope: 'disabled',
      allowShellCommands: false,
      allowDestructive: false
    }
  },
  {
    id: 'ce.session.delete',
    actionName: 'Delete Worker Session',
    label: 'Delete Session',
    category: 'session',
    method: 'DELETE',
    path: '/api/chief-engineer/session/:id',
    v1Path: '/api/v1/chief-engineer/session/:id',
    description: 'Stop worker if active, release lease, and delete session record.',
    requiredScope: 'chief-engineer:control',
    uiControlGroup: 'sessions',
    uiControlLabel: 'Delete Session',
    emitsAuditAction: 'session_delete'
  }
];

export function buildChiefEngineerRegistryPayload() {
  return {
    schemaVersion: '1.0.0',
    workerType: 'chief-engineer-controlled-worker',
    baseNamespace: '/api/chief-engineer',
    v1Namespace: '/api/v1/chief-engineer',
    states: CHIEF_ENGINEER_STATES,
    allowedTransitions: ALLOWED_STATE_TRANSITIONS,
    approvalBoundaries: APPROVAL_BOUNDARIES,
    permissionScopes: PERMISSION_SCOPES,
    actions: CHIEF_ENGINEER_CONTROL_ACTIONS,
    uiPanels: [
      { id: 'overview', title: 'Session Status & Lease', group: 'overview' },
      { id: 'lifecycle', title: 'Lifecycle Controls', group: 'lifecycle' },
      { id: 'execution', title: 'Task Assignment & Plan', group: 'execution' },
      { id: 'approvals', title: 'Approval Boundary Queue', group: 'approvals' },
      { id: 'permissions', title: 'Permissions & Scope Controls', group: 'permissions' },
      { id: 'logs', title: 'Live Log & Event Stream', group: 'logs' },
      { id: 'artifacts', title: 'Artifacts & Structured Results', group: 'artifacts' },
      { id: 'history', title: 'Task Queue, History & Replay', group: 'history' },
      { id: 'audit', title: 'Immutable Audit Trail', group: 'audit' }
    ]
  };
}
