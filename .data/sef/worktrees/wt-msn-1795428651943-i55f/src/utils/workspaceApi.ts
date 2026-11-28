import {
  AgentRuntimeRecord,
  AutonomyPermissions,
  CryptoIdentity,
  DurableMessageRecord,
  FactoryMission,
  FileOwnershipLock,
  GovernedIntegration,
  KnowledgePackage,
  MachineResource,
  MissionLease,
  ModelRegistryEntry,
  OtelTraceEvent,
  PersistenceStatus
} from '../server/sef/types';
import { getOperatorAuthHeaders, setOperatorToken } from './operatorSession';

export type WorkspaceTab =
  | 'dashboard'
  | 'ai-developer'
  | 'projects'
  | 'missions'
  | 'machines'
  | 'models'
  | 'knowledge'
  | 'activity'
  | 'red-team'
  | 'blue-team';

export interface RedTeamReferenceClient {
  title: string;
  authority: string;
  url: string;
}

export interface RedTeamFindingClient {
  id: string;
  title: string;
  cveIds: string[];
  cweIds: string[];
  owaspRefs: string[];
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  status: 'VULNERABLE_ON_THIS_BUILD' | 'PARTIAL_EXPOSURE' | 'MITIGATED';
  verifiedAt: string;
  affectedPackageOrLayer: string;
  summary: string;
  liveProof: {
    method: string;
    measuredAt: string;
    observedResult: string;
    evidenceDetails: Record<string, any>;
  };
  reproductionSpec: {
    affectedFiles: Array<{ file: string; line: number | null; symbol: string; snippet: string }>;
    preconditions: string[];
    triggerMechanics: string[];
    observableOracle: string;
  };
  capabilitySpec: {
    capabilityId: string;
    capabilityName: string;
    priority: 'P0' | 'P1' | 'P2';
    targetFiles: string[];
    requiredInvariants: string[];
    blueTeamPrimitives: string[];
    acceptanceTestOracle: string;
  };
  references: RedTeamReferenceClient[];
}

export interface RedTeamAuditReportClient {
  auditId: string;
  generatedAt: string;
  targetRuntime: {
    nodeVersion: string;
    platform: string;
    packages: Record<string, string>;
  };
  summary: {
    totalChecked: number;
    vulnerableCount: number;
    partialCount: number;
    mitigatedCount: number;
    criticalCount: number;
    highCount: number;
    mediumCount: number;
  };
  findings: RedTeamFindingClient[];
  notes: Array<{
    noteId: string;
    findingId: string;
    author: string;
    note: string;
    createdAt: string;
  }>;
}

export interface BlueTeamStatusClient {
  phase: 'STAGED_AWAITING_ACTIVATION';
  directive: string;
  redTeamAuditId: string;
  redTeamGeneratedAt: string;
  pendingCapabilities: Array<{
    findingId: string;
    severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
    status: string;
    capabilityId: string;
    capabilityName: string;
    priority: 'P0' | 'P1' | 'P2';
    targetFiles: string[];
    requiredInvariants: string[];
    blueTeamPrimitives: string[];
    acceptanceTestOracle: string;
  }>;
  activeBaselines: string[];
  slsaAttestationsCount: number;
}

export interface OperatorAuthStatus {
  authenticated: boolean;
  claimRequired: boolean;
  envPasscodeConfigured: boolean;
  principal?: {
    principalId: string;
    role: string;
    tenant: string;
    issuedAt: number;
    expiresAt: number;
  } | null;
}

export interface OverviewPayload {
  principal?: { principalId: string; tenant: string };
  persistenceStatus?: PersistenceStatus;
  autonomy: AutonomyPermissions;
  machines: MachineResource[];
  identities: CryptoIdentity[];
  leases: MissionLease[];
  agents: AgentRuntimeRecord[];
  fileLocks?: FileOwnershipLock[];
  missions: FactoryMission[];
  models: ModelRegistryEntry[];
  knowledgePackages?: KnowledgePackage[];
  integrations?: GovernedIntegration[];
  recentMessages: DurableMessageRecord[];
  traces: OtelTraceEvent[];
  specialistRoles: string[];
}

export interface GeminiStatusPayload {
  configured: boolean;
  keySource: 'process.env.GEMINI_API_KEY' | 'none';
  defaultModel: string;
}

export interface AiToolInvocationClient {
  id: string;
  name: string;
  args: Record<string, any>;
  result: any;
  status: 'ok' | 'error' | 'blocked';
  timestamp: string;
}

export interface ProposedCodeChangeClient {
  proposalId: string;
  sessionId: string;
  projectId: string;
  targetRelPath: string;
  title: string;
  rationale: string;
  originalContent: string;
  proposedContent: string;
  unifiedDiff: string;
  lineStats: { added: number; removed: number };
  status: 'PENDING_APPROVAL' | 'APPROVED_APPLIED' | 'REJECTED' | 'FAILED' | 'ROLLED_BACK';
  fileExistedBefore: boolean;
  rollbackContent: string | null;
  missionId?: string | null;
  releaseManifestSha256?: string | null;
  workerPids?: number[];
  testEvidence?: string | null;
  buildCheckOutput?: string | null;
  artifactPath?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  reviewNote?: string | null;
  createdAt: string;
}

export interface VerificationRunClient {
  runId: string;
  timestamp: string;
  triggeredBy: string;
  proposalId?: string;
  overallOk: boolean;
  checks: Array<{
    check: 'tsc' | 'build' | 'acceptance-tests';
    ok: boolean;
    exitCode: number;
    durationMs: number;
    output: string;
  }>;
  artifactPath: string | null;
  artifactSha256: string | null;
}

export interface AiDeveloperMessageClient {
  id: string;
  role: 'user' | 'assistant' | 'error';
  content: string;
  modelId?: string;
  timestamp: string;
  toolInvocations?: AiToolInvocationClient[];
  proposalIds?: string[];
  usage?: {
    promptTokens?: number;
    candidatesTokens?: number;
    totalTokens?: number;
  };
  errorCode?: string;
}

export interface AiDeveloperSessionClient {
  sessionId: string;
  projectId: string;
  title: string;
  modelId: string;
  createdAt: string;
  updatedAt: string;
  messages: AiDeveloperMessageClient[];
  toolInvocations: AiToolInvocationClient[];
  proposedChanges: ProposedCodeChangeClient[];
  verificationRuns: VerificationRunClient[];
}

export async function apiAuthFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers || {});
  const authHeaders = getOperatorAuthHeaders();
  for (const [k, v] of Object.entries(authHeaders)) {
    headers.set(k, v);
  }
  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    setOperatorToken(null);
  }
  return res;
}

export function formatBytesCompact(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(val >= 10 || idx === 0 ? 0 : 1)} ${units[idx]}`;
}
