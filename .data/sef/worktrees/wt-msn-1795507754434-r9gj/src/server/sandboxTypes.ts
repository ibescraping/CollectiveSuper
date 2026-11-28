export type BackendStatus =
  | 'BACKEND_UNAVAILABLE'
  | 'LAUNCHER_DETECTED_UNVERIFIED'
  | 'PROBING'
  | 'READY'
  | 'ERROR';

export type ExecutionTargetKind =
  | 'AI_STUDIO_DEV_CONTAINER'
  | 'DEPLOYED_CLOUD_RUN_CONTAINER'
  | 'ISOLATED_CLOUD_RUN_SANDBOX';

export type SessionState =
  | 'IDLE'
  | 'RUNNING'
  | 'TERMINATED'
  | 'BLOCKED'
  | 'INTERRUPTED_BY_RECYCLING';

export type TerminalActor = 'human' | 'agent';

export type ControlMode = 'human-controlled' | 'agent-controlled' | 'read-only';

export type EgressPolicy = 'BLOCKED_DEFAULT' | 'CONTROLLED_REGISTRY_PROXY' | 'OPERATOR_APPROVED_EGRESS';

export type SandboxExecutionMode = 'in-process-cli' | 'remote-worker';

export type StdioTransportMode = 'unverified' | 'piped-stdio' | 'pty-verified';

export interface CommandExecutionRecord {
  id: string;
  command: string;
  args?: string[];
  actor: TerminalActor;
  startedAt: string;
  completedAt?: string;
  exitCode?: number;
  stdout: string;
  stderr: string;
  error?: string;
  interrupted?: boolean;
  egressPolicyUsed?: EgressPolicy;
  sandboxCliArgs?: string[];
}

export interface TerminalScrollbackEntry {
  seq: number;
  stream: 'stdout' | 'stderr' | 'system';
  data: string;
  timestamp: string;
}

export interface TerminalStreamEvent {
  type:
    | 'connected'
    | 'scrollback'
    | 'stdout'
    | 'stderr'
    | 'system'
    | 'session:update'
    | 'error'
    | 'closed';
  sessionId: string;
  timestamp: string;
  data?: string;
  seq?: number;
  entries?: TerminalScrollbackEntry[];
  session?: SandboxSession;
  error?: string;
  code?: string;
}

export interface WorkspaceManifestFile {
  relativePath: string;
  sizeBytes: number;
  sha256: string;
}

export interface WorkspaceManifest {
  projectId: string;
  revision: string;
  generatedAt: string;
  manifestSha256: string;
  fileCount: number;
  totalSizeBytes: number;
  files: WorkspaceManifestFile[];
}

export interface SandboxSession {
  sessionId: string;
  workerIdentity: string;
  projectId: string;
  taskId: string;
  operatorIdentity: string;
  sandboxName: string;
  state: SessionState;
  cwd: string;
  createdAt: string;
  lastActivity: string;
  verifiedAt: string | null;
  snapshotRef: string | null;
  workspaceManifestHash: string | null;
  egressPolicy: EgressPolicy;
  stdioMode: StdioTransportMode;
  shellActive: boolean;
  shellPid: number | null;
  transportMode: 'websocket' | 'http-worker' | 'inactive';
  resourceLimits: {
    cpu: string;
    memory: string;
    timeoutSec: number;
  };
  controlMode: ControlMode;
  lockedBy: TerminalActor | null;
  exitStatus: number | null;
  cleanupStatus: 'pending' | 'cleaned' | 'preserved';
  history: CommandExecutionRecord[];
}

export interface DiagnosticMeasurement {
  status: 'verified' | 'unavailable';
  value: string;
  source: string;
  note?: string;
}

export interface RuntimeReconnaissanceReport {
  timestamp: string;
  executionTarget: ExecutionTargetKind;
  executionTargetLabel: string;
  containerTelemetryDisclaimer: string;
  environmentName: string;
  deploymentTarget: string;
  osRelease: string;
  kernelVersion: string;
  nodeVersion: string;
  npmVersion: string;
  pythonVersion: string | null;
  userIdentity: {
    username: string;
    uid: number;
    gid: number;
  };
  sandboxLauncherFound: boolean;
  sandboxLauncherPath: string | null;
  cloudRunGen2Active: boolean;
  cloudRunServiceName: string | null;
  documentedExecutablePath: string;
  verifiedSandboxSessionId: string | null;
  isolationGuarantees: {
    hostRootAccess: boolean;
    hostShellFallbackPrevented: boolean;
    parentSecretsInherited: boolean;
    networkEgressDefaultBlocked: boolean;
  };
  rejectionReason?: string;
  prerequisites: string[];
  deploymentInstructions: {
    cloudRunServiceYaml: string;
    dockerfile: string;
    gcloudDeployCommand: string;
  };
}

export interface BackendStatusResponse {
  status: BackendStatus;
  executionTarget: ExecutionTargetKind;
  executionMode: SandboxExecutionMode;
  executablePath: string | null;
  workerUrl: string | null;
  workerIdentity: string;
  canCreateSession: boolean;
  canExecute: boolean;
  verifiedSandboxSessionId: string | null;
  stdioMode: StdioTransportMode;
  message: string;
  reconnaissance: RuntimeReconnaissanceReport;
}
