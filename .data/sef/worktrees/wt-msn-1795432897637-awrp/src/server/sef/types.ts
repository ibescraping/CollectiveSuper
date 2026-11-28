export type AutonomyMode = 'NORMAL' | 'DEVELOPER' | 'EXTREME_EXPERIMENTAL';

export interface AutonomyPermissions {
  mode: AutonomyMode;
  canInspectAndDiagnose: boolean;
  canInstallDepsInSandbox: boolean;
  canEditAssignedWorkspace: boolean;
  canRunBuildsAndTests: boolean;
  canDelegateBoundedTasks: boolean;
  canAutoFixOrdinaryTestFailures: boolean;
  canRunParallelAdversarialReview: boolean;
  requiresApprovalForProduction: boolean;
  requiresApprovalForPrivilegeEscalation: boolean;
  securityControlsLockedOn: true;
  description: string;
}

export type InfrastructureTargetType =
  | 'AI_STUDIO_DEV'
  | 'CLOUD_RUN_APP'
  | 'CLOUD_RUN_SANDBOX'
  | 'GCE_LINUX_VM'
  | 'ENROLLED_LINUX_HOST';

export type HealthState = 'UNKNOWN' | 'HEALTHY' | 'DEGRADED' | 'UNREACHABLE' | 'REVOKED';

export interface MachineResource {
  resourceId: string;
  targetType: InfrastructureTargetType;
  provider: string;
  project: string;
  machineIdentityId: string;
  runtimeIncarnationId: string;
  operatingSystem: string;
  availability: 'ONLINE' | 'PROVISIONING_REQUIRED' | 'OFFLINE' | 'REVOKED';
  cpuCores: number;
  memoryBytes: number;
  storageBytes: number;
  networkCapabilities: {
    egressDefaultBlocked: boolean;
    sshPortReachable: boolean;
    websocketSupported: boolean;
    notes: string;
  };
  authStatus: 'ENROLLED_VERIFIED' | 'UNAUTHENTICATED' | 'KEY_ENROLLED_PENDING_HOST' | 'REVOKED';
  adminCapable: boolean;
  assignedWorkloads: string[];
  healthHistory: Array<{
    timestamp: string;
    state: HealthState;
    detail: string;
  }>;
  costAndUsage: {
    estimatedHourlyUsd: number | null;
    cpuLoad1m: number;
    memoryUsedBytes: number;
    source: string;
  };
  sshEndpoint?: {
    host: string;
    port: number;
    operatorUsername: string;
    workerUsername: string;
    keyId: string;
    hostFingerprintSha256?: string;
    hostKeyVerifiedBy?: string;
    hostKeyVerifiedAt?: string;
    osLogin?: {
      enabled: boolean;
      gcpProject?: string;
      gcpZone?: string;
      instanceName?: string;
      iapTunnelRequired?: boolean;
    };
  };
  enrolledAt: string;
  revokedAt?: string | null;
}

export type IdentityKind = 'operator' | 'agent' | 'machine';

export interface CryptoIdentity {
  id: string;
  tenant: string;
  kind: IdentityKind;
  label: string;
  keyId: string;
  retiredKeyIds?: string[];
  algorithm: 'Ed25519';
  publicKeyPem: string;
  publicKeyFingerprintSha256: string;
  machineIdentityId: string;
  runtimeIncarnationId: string;
  capabilities: string[];
  enrolledAt: string;
  enrollmentHistory: Array<{
    timestamp: string;
    action: 'ENROLLED' | 'ROTATED' | 'REVOKED';
    actor: string;
    note: string;
  }>;
  revoked: boolean;
  revokedAt: string | null;
  revocationReason: string | null;
}

export interface Big5Envelope<T = Record<string, any>> {
  protocolVersion: 'BIG5/1.0';
  tenant: string;
  senderId: string;
  recipientId: string;
  machineIdentity: string;
  runtimeIncarnationId: string;
  messageType:
    | 'CAPABILITY_ANNOUNCE'
    | 'TASK_OFFER'
    | 'TASK_ACCEPT'
    | 'LEASE_ACQUIRE'
    | 'LEASE_RENEW'
    | 'PROGRESS_REPORT'
    | 'RESULT_SUBMIT'
    | 'ARTIFACT_TRANSFER'
    | 'HEARTBEAT'
    | 'REVIEW_SUBMIT'
    | 'ACK';
  sequence: number;
  correlationId: string;
  idempotencyKey: string;
  expiresAt: string;
  capabilityAuthorization: string;
  payloadDigest: string;
  payload: T;
  signature: string;
  keyId: string;
  issuedAt: string;
  llmTokensUsed: 0;
}

export interface DurableMessageRecord {
  messageId: string;
  box: 'inbox' | 'outbox' | 'dead_letter';
  tenant: string;
  envelope: Big5Envelope;
  verified: boolean;
  verificationError?: string;
  deliveryReceipts: Array<{ timestamp: string; receiverId: string; status: 'DELIVERED' | 'REJECTED' }>;
  acknowledgedAt: string | null;
  retryCount: number;
  deadLetterReason?: string;
}

export type ExternalSideEffectOutcome = 'COMMITTED' | 'ROLLED_BACK' | 'OUTCOME_UNKNOWN';

export interface MissionLease {
  leaseId: string;
  taskId: string;
  missionId: string;
  tenant: string;
  holderAgentId: string;
  machineIdentityId: string;
  runtimeIncarnationId: string;
  fencingToken: number;
  status: 'ACTIVE' | 'RENEWED' | 'YIELDED' | 'CANCELLED' | 'EXPIRED' | 'COMPLETED' | 'OUTCOME_UNKNOWN';
  acquiredAt: string;
  expiresAt: string;
  renewCount: number;
  checkpoint: Record<string, any> | null;
  lastHeartbeatAt: string;
  externalOutcome: ExternalSideEffectOutcome;
}

export type SpecialistRole =
  | 'Chief Engineer'
  | 'Software Architect'
  | 'Researcher'
  | 'Backend Engineer'
  | 'Frontend Engineer'
  | 'Infrastructure Engineer'
  | 'Security Engineer'
  | 'QA Engineer'
  | 'Independent Code Reviewer'
  | 'Integration Engineer'
  | 'Release Engineer'
  | 'Documentation and Knowledge Curator';

export interface AgentRuntimeRecord {
  agentId: string;
  tenant: string;
  identityId: string;
  role: SpecialistRole;
  machineId: string;
  runtimeIncarnationId: string;
  workspacePath: string;
  pid: number | null;
  endpointUrl: string | null;
  capabilities: string[];
  status: 'REGISTERED_OFFLINE' | 'LIVE' | 'UNHEALTHY' | 'REVOKED';
  lastHealthCheckAt: string | null;
  healthCheckDetail: string;
  activeLeaseId: string | null;
}

export interface FileOwnershipLock {
  relativePath: string;
  worktreeScope: string;
  ownerAgentId: string;
  missionId: string;
  worktreePath: string;
  lockedAt: string;
}

export interface ProjectPassport {
  projectId: string;
  generatedAt: string;
  workspaceRoot: string;
  sourceRevision: string;
  manifestSha256: string;
  fileHashes: Record<string, string>;
  architectureSummary: {
    runtime: string;
    frontendFramework: string;
    backendFramework: string;
    entryPoints: string[];
  };
  dependencies: {
    runtime: Record<string, string>;
    dev: Record<string, string>;
  };
  apiRoutes: Array<{
    method: string;
    path: string;
    file: string;
    line: number;
  }>;
  databaseSchemas: Array<{
    name: string;
    sourceFile: string;
    kind: string;
  }>;
  tsSymbols: Array<{
    file: string;
    functions: string[];
    components: string[];
    classes: string[];
    exports: string[];
    imports: string[];
    calls: string[];
  }>;
  pythonSymbols: Array<{
    file: string;
    functions: string[];
    classes: string[];
    imports: string[];
    calls: string[];
  }>;
  dependencyGraph: Record<string, string[]>;
  callGraphEdges: Array<{ callerFile: string; symbol: string }>;
  tests: string[];
  deploymentConfig: string[];
  decisions: string[];
  knownFailures: string[];
  openIssues: string[];
  verifiedFixes: string[];
  agentHandoffs: Array<{ timestamp: string; from: string; to: string; summary: string }>;
}

export type FactoryStage =
  | 'DISCOVER'
  | 'UNDERSTAND'
  | 'PLAN'
  | 'DELEGATE'
  | 'IMPLEMENT'
  | 'INTEGRATE'
  | 'BUILD'
  | 'TEST'
  | 'BROWSER_QA'
  | 'SECURITY_REVIEW'
  | 'INDEPENDENT_VERIFICATION'
  | 'PACKAGE'
  | 'DELIVER';

export type AppDeliveryState =
  | 'PROPOSED'
  | 'IMPLEMENTED'
  | 'BUILT'
  | 'TESTED'
  | 'RUNTIME_VERIFIED'
  | 'DEPLOYED'
  | 'PRODUCTION_APPROVED';

export interface FactoryMission {
  missionId: string;
  tenant: string;
  title: string;
  stage: FactoryStage;
  appState: AppDeliveryState;
  autonomyMode: AutonomyMode;
  assignedAgents: string[];
  worktreePath: string | null;
  manifestSha256: string | null;
  testEvidence: string | null;
  reviewSignoff: { reviewerAgentId: string; approved: boolean; notes: string; timestamp: string } | null;
  operatorApproved: boolean;
  rollbackRef: string | null;
  createdAt: string;
  updatedAt: string;
  history: Array<{ timestamp: string; stage: FactoryStage; appState: AppDeliveryState; actor: string; note: string }>;
}

export type ModelLifecycleState =
  | 'discovered'
  | 'supported'
  | 'configured'
  | 'authenticated'
  | 'available'
  | 'tested'
  | 'operational';

export interface ModelRegistryEntry {
  modelId: string;
  provider: 'google-genai' | 'openai-compatible-local' | 'anthropic-compatible' | 'deterministic-big5';
  displayName: string;
  lifecycleState: ModelLifecycleState;
  modalities: string[];
  contextWindow: number;
  supportsTools: boolean;
  supportsStreaming: boolean;
  costPer1MTokensUsd: number | null;
  rateLimitRpm: number | null;
  reliabilityScore: number;
  lastHealthCheckAt: string | null;
  lastError: string | null;
  endpointUrl?: string;
}

export interface KnowledgePackage {
  packageId: string;
  title: string;
  version: string;
  provenance: string;
  sourceReferences: string[];
  sourceFileHashes: Record<string, string>;
  authoringRuntime: string;
  license: string;
  testEvidence: string;
  reproducibilityInstructions: string;
  securityReviewStatus: 'PASSED' | 'PENDING' | 'FAILED';
  compatibility: string[];
  qualityScore: number;
  contentSha256: string;
  artifactPath: string;
  verificationStatus: 'VERIFIED' | 'FAILED_VERIFICATION';
  trusted: boolean;
  createdAt: string;
}

export interface GovernedIntegration {
  integrationId: string;
  kind: 'MCP' | 'A2A' | 'PROVIDER_ADAPTER' | 'AUTHENTICATED_API' | 'WEBHOOK' | 'BROWSER_WORKER' | 'LOCAL_WORKER' | 'REMOTE_LINUX_WORKER';
  name: string;
  endpoint: string;
  version: string;
  authType: 'ED25519' | 'BEARER_ENV' | 'SSH_KEY' | 'NONE_UNTRUSTED';
  permissions: string[];
  toolScopes: string[];
  resourceLimits: { timeoutMs: number; maxPayloadBytes: number };
  schemaValidated: boolean;
  trusted: boolean;
  revoked: boolean;
  lastHealthCheckAt: string | null;
  healthStatus: HealthState;
  auditHistory: Array<{ timestamp: string; actor: string; action: string; detail: string }>;
}

export interface OtelTraceEvent {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  timestamp: string;
  name: string;
  kind: 'INTERNAL' | 'SERVER' | 'CLIENT' | 'PRODUCER' | 'CONSUMER';
  status: 'OK' | 'ERROR';
  attribution: {
    operator: string;
    agent: string;
    machine: string;
    runtimeIncarnation: string;
    mission: string;
    workspace: string;
    permissionGrant: string;
  };
  attributes: Record<string, string | number | boolean>;
  redactedFields: string[];
}

export interface PersistenceStatus {
  backend: 'sqlite-wal';
  dbPath: string;
  walMode: string;
  multiInstanceSharedStorageReady: boolean;
  multiInstanceBlocker: string | null;
  schemaVersion: number;
  privateKeyEncryption: 'aes-256-gcm';
}
