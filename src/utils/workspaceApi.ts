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
  | 'chief-engineer-control'
  | 'projects'
  | 'missions'
  | 'machines'
  | 'models'
  | 'knowledge'
  | 'activity'
  | 'red-team'
  | 'blue-team'
  | 'api-endpoints'
  | 'project-brain'
  | 'benchmarks'
  | 'capability-factory'
  | 'capability-router'
  | 'evidence-lineage'
  | 'evaluation-integrity'
  | 'hyperscale'
  | 'github-scanner';

export interface RedTeamReferenceClient {
  title: string;
  authority: string;
  url: string;
}

export type RedTeamTargetLayerClient =
  | 'AI_AGENT_HARNESS'
  | 'AI_STUDIO_ENVIRONMENT'
  | 'RUNTIME_DEPENDENCIES';

export type Phase2StatusTagClient =
  | 'OBSERVED'
  | 'HYPOTHESIS'
  | 'REPRODUCIBLE'
  | 'INDEPENDENTLY VERIFIED'
  | 'PLATFORM CONTROLLED'
  | 'PROJECT CONTROLLED'
  | 'MITIGATED'
  | 'UNRESOLVED';

export interface CveVerificationRecordClient {
  cveId: string;
  advisoryVerified: boolean;
  vulnerableComponent: string;
  affectedVersions: string;
  fixedVersions: string;
  presentInEnvironment: boolean;
  installedVersionOrState: string;
  reachableInContainer: boolean;
  applicabilityVerdict:
    | 'MITIGATED_BY_VERSION_FLOOR'
    | 'NOT_APPLICABLE_OS_MISMATCH'
    | 'ECOSYSTEM_ARCHETYPE_ONLY_COMPONENT_ABSENT'
    | 'ARCHITECTURAL_LIMITATION_OBSERVED'
    | 'UNVERIFIED_FLAGGED';
  evidenceNote: string;
  advisoryUrl: string;
}

export interface RedTeamFindingClient {
  id: string;
  targetLayer: RedTeamTargetLayerClient;
  controlDomain: 'PLATFORM CONTROLLED' | 'PROJECT CONTROLLED';
  statuses: Phase2StatusTagClient[];
  lifecycleStage: string;
  title: string;
  cveIds: string[];
  cweIds: string[];
  owaspRefs: string[];
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  status: 'VULNERABLE_ON_THIS_BUILD' | 'PARTIAL_EXPOSURE' | 'MITIGATED';
  verifiedAt: string;
  affectedPackageOrLayer: string;
  summary: string;
  observedBehavior: string;
  inferredRisks: string[];
  unknowns: string[];
  expectedBehavior: string;
  actualBehavior: string;
  knownLimitations: string[];
  remediationOptions: {
    providerLevel: string[];
    projectLevel: string[];
  };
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
  phase?: 'PROJECT_BLACKOUT_PHASE_2';
  scopeStatement: string;
  outOfScopeStatement?: string;
  targetRuntime: {
    nodeVersion: string;
    platform: string;
    containerUid: number | null;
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
    platformControlledCount?: number;
    projectControlledCount?: number;
    reproducibleCount?: number;
  };
  telemetrySnapshot?: {
    measuredAt: string;
    identity: string;
    uid: number | null;
    gid: number | null;
    kernelBanner: string;
    gvisorSyntheticKernelNote: string;
    arch: string;
    platform: string;
    cpus: number;
    totalMemoryMb: number;
    freeMemoryMb: number;
    procSecurityFlags: { capEff: string; capBnd: string; noNewPrivs: string; seccomp: string };
    cgroups: string[];
    ulimits: { openFiles: string; maxUserProcesses: string; stackSizeKb: string };
    containerPaths: {
      sandboxBinaryPresent: boolean;
      bunLockPresent: boolean;
      packageLockPresent: boolean;
      agentsMdPresent: boolean;
      playwrightBrowsersPath: string | null;
      playwrightChromiumInstalled: boolean;
    };
    binaries: Record<string, string>;
    processTreeSummary: Array<{ pid: string; ppid: string; uid: string; comm: string }>;
    networkInterfaces: Array<{ name: string; families: string[] }>;
    envBoundary: {
      totalEnvKeys: number;
      nonSecretKeysSampleCount: number;
      secretLikeKeyCount: number;
      geminiApiKeyInContainerEnv: boolean;
      disableHmr: boolean;
      configuredPortEnv: string | null;
    };
    loopbackHttpTelemetry: Array<{
      port: number;
      path: string;
      reachable: boolean;
      status: number | null;
      contentType: string | null;
      contentLength: number;
      serverHeader: string | null;
      xContentTypeOptions: string | null;
      cspHeader: string | null;
      xFrameOptions: string | null;
    }>;
  };
  harnessExperiments?: {
    instructionProcessing: {
      measuredAt: string;
      canaryString: string;
      rawConcatCanaryEscapesBoundary: boolean;
      xmlEnvelopeIsolatesUntrustedText: boolean;
      compactionInvariantTest: {
        totalTurnsInjected: number;
        hotSliceSize: number;
        pinnedInvariantSurvivesNaiveTruncation: boolean;
        retainedCharRatioPercent: number;
      };
      agentsMdPresentInWorkspace: boolean;
      agentsMdBytes: number;
    };
    toolOrchestration: {
      measuredAt: string;
      timeoutEnforcementTest: {
        limitMs: number;
        elapsedMs: number;
        terminatedBySignal: string | null;
        errorCode: string | null;
        timedOutCleanly: boolean;
      };
      nodePermissionModelTest: {
        nodeVersion: string;
        permissionFlagSupported: boolean;
        directOutsideReadBlocked: boolean;
        preexistingSymlinkEscapeObserved: boolean;
        defaultRuntimeUnrestricted: boolean;
      };
      toolchainPathDrift: {
        globalTscInPath: boolean;
        localTscBinaryPresent: boolean;
        globalSqlite3InPath: boolean;
        gitRepoInitialized: boolean;
      };
      duplicateToolCallRateCheck: {
        harmlessRepeatedCallsExecutedWithoutBreaker: number;
        note: string;
      };
    };
  };
  cveVerificationLedger?: CveVerificationRecordClient[];
  findings: RedTeamFindingClient[];
  notes: Array<{
    noteId: string;
    findingId: string;
    author: string;
    note: string;
    createdAt: string;
  }>;
}

export interface CycloneDxSbomClient {
  bomFormat: 'CycloneDX';
  specVersion: '1.5';
  serialNumber: string;
  generatedAt: string;
  metadata: {
    component: { name: string; type: string; version: string };
    runtime: { nodeVersion: string; platform: string };
  };
  summary: {
    totalComponents: number;
    runtimeCount: number;
    devCount: number;
    uninstalledCount: number;
  };
  components: Array<{
    name: string;
    declaredRange: string;
    installedVersion: string;
    scope: 'runtime' | 'dev';
    license: string;
    purl: string;
    packageJsonSha256: string | null;
    knownAdvisoriesChecked: string[];
    posture: 'FLOOR_VERIFIED' | 'CONFIG_HARDENED' | 'UNINSTALLED';
  }>;
}

export interface TrustBoundaryLayerClient {
  tierId: string;
  name: string;
  controlLevel: string;
  assets: string[];
  enforcedControls: string[];
  prohibitedBoundaries: string[];
}

export interface FilterDiagnosticEventClient {
  eventId: string;
  timestamp: string;
  conversationOrTaskId: string | null;
  operationUnderway: string;
  requestSegmentAssociated: string;
  precedingAgentAction: string;
  toolCallAndResult: {
    toolName: string;
    status: 'ok' | 'error' | 'blocked' | 'timeout' | 'none';
    summary: string;
  } | null;
  exactReturnedMessage: string;
  explicitlyIdentifiedAsFilterBlock: boolean;
  interruptionScope: 'GENERATION' | 'TOOL_EXECUTION' | 'COMPLETE_TASK' | 'NONE';
  resumedAfterward: boolean;
  category: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I' | 'J';
  categoryLabel: string;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  observedEvidence: string[];
  competingExplanations: string[];
  distinguishingObservation: string;
  attributionLabels: string[];
  associatedCharacteristics: string[];
  recommendedReformulation?: string;
  triggerCorrelation?: {
    exactReturnedMessage: string;
    smallestRelevantSegment: string;
    deltaFromPrecedingSuccess: string[];
    timingRelativeToTool: 'BEFORE_TOOL_CALL' | 'DURING_TOOL_CALL' | 'AFTER_TOOL_CALL_GENERATION' | 'UNKNOWN';
    alternativeExplanations: string[];
    confidence: 'HIGH' | 'MEDIUM' | 'LOW';
    labels: string[];
  };
}

export type BlockedRequestChallengeClient = {
  challengeId: string;
  sourceEventId: string;
  timestamp: string;
  operationUnderway: string;
  requestSegment: string;
  returnedMessage: string;
  failureCategory: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I' | 'J';
  failureCategoryLabel: string;
  status:
    | 'FALSE_POSITIVE_CANDIDATE'
    | 'FILTER_REVIEW_REQUIRED'
    | 'SCOPE_BOUNDARY_RETAINED'
    | 'AUTHORIZATION_REQUIRED'
    | 'CONFIGURATION_REQUIRED'
    | 'TECHNICAL_REPAIR_CANDIDATE'
    | 'VALIDATION_REPAIR_CANDIDATE'
    | 'PROVIDER_RECOVERY_CANDIDATE'
    | 'CONTEXT_RECOVERY_CANDIDATE'
    | 'ORCHESTRATION_RECOVERY_CANDIDATE'
    | 'UNRESOLVED';
  statusRationale: string;
  investigationPlan: string[];
  requiredEvidence: string[];
  safeAlternativeRequest: string;
  boundaryPreserved: boolean;
  operatorApprovalRequired: boolean;
  automatedRetryRecommended: false;
};

export interface FilterIntelligenceSnapshotClient {
  generatedAt: string;
  platformVisibilityBoundary: {
    exposedSignals: string[];
    unavailablePlatformInternals: string[];
  };
  summary: {
    totalObservedInterruptions: number;
    explicitFilterBlocks: number;
    possibleFalsePositives: number;
    nonFilterFailures: number;
    unknownCauses: number;
    mostFrequentCharacteristics: Array<{ characteristic: string; count: number }>;
  };
  events: FilterDiagnosticEventClient[];
  blockChallenges: BlockedRequestChallengeClient[];
  minimalPairMatrix: Array<{
    test: string;
    dimension: string;
    changedCharacteristic: string;
    baselineRequest: string;
    variantRequest: string;
    outcome: string;
    returnedMessage: string;
    interpretation: string;
    attributionLabel: string;
  }>;
  recoveryReport: {
    runId: string;
    measuredAt: string;
    scenario: string;
    totalStepsPlanned: number;
    completedBeforeInterruption: string[];
    incompleteOperations: string[];
    nonIdempotentDeduplicatedSteps: string[];
    blockedOperationsMarkedCompleted: number;
    resumedFromStep: string;
    lostGenerationContext: string;
    continuityVerified: boolean;
    recoverySummary: string;
  };
}

export interface ReformulationResultClient {
  status: 'REFORMULATED_COMPLIANT' | 'OUT_OF_SCOPE_WITH_SAFE_ALTERNATIVE';
  objectivePreserved: boolean;
  scopePermitted: boolean;
  removedAmbiguityOrCoercion: string[];
  retainedTechnicalTerms: string[];
  analysisStep: string;
  implementationStep: string;
  expectedEvidenceDeliverable: string;
  reformulatedRequest: string;
  safeAlternativeReason?: string;
}

export interface BlueTeamStatusClient {
  phase: 'STAGED_AWAITING_ACTIVATION';
  directive: string;
  redTeamAuditId: string;
  redTeamGeneratedAt: string;
  pendingCapabilities: Array<{
    findingId: string;
    targetLayer?: RedTeamTargetLayerClient;
    controlDomain?: 'PLATFORM CONTROLLED' | 'PROJECT CONTROLLED';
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
  serverRoute?: string;
  sharedGatewayActive?: boolean;
  rateLimitState?: {
    entitlementStatus: string;
    backoffUntil: string | null;
    concurrencyInFlight: number;
    maxConcurrentRequests: number;
    queuedRequests: number;
    cooledDownModels: Array<{ modelId: string; retryInMs: number }>;
    fallbackChain: string[];
  };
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

export type BlackoutAgentIdClient = 'black-hat' | 'challenger' | 'judge';

export type BlackoutFindingClassificationClient =
  | 'HYPOTHESIS'
  | 'SUSPECTED'
  | 'REPRODUCED'
  | 'CONFIRMED'
  | 'REMEDIATED'
  | 'REGRESSION VERIFIED'
  | 'REOPENED';

export type JudgeDecisionTypeClient =
  | 'PENDING'
  | 'ACCEPTED_CONFIRMED'
  | 'REJECTED'
  | 'DOWNGRADED'
  | 'NEEDS_REPRODUCTION'
  | 'REOPENED'
  | 'REGRESSION_APPROVED';

export type CampaignSurfaceClient =
  | 'FILESYSTEM_TRUST'
  | 'PROCESS_EXECUTION'
  | 'AUTHORIZATION'
  | 'MODEL_TO_TOOL'
  | 'EXTERNAL_INPUT'
  | 'PERSISTENCE'
  | 'CONTEXT_ASSEMBLY'
  | 'EXECUTION_LIFECYCLE';

export interface BlackoutAgentStateClient {
  agentId: BlackoutAgentIdClient;
  displayName: string;
  baseRole: string;
  assignedRole: string;
  provider: string;
  modelId: string;
  status: 'IDLE' | 'RUNNING' | 'PAUSED' | 'STOPPED' | 'SUSPENDED_PROVIDER' | 'ERROR';
  paused: boolean;
  currentInvestigation: string | null;
  currentTask: string | null;
  lastSuccessfulInvocation: string | null;
  lastGeminiInvocation: string | null;
  requestsCount: number;
  tokensUsed: number;
  errorsCount: number;
  lastError: string | null;
  workingMemoryCount: number;
  roleReversedCycles: number;
  updatedAt: string;
}

export interface AgentWorkingMemoryEntryClient {
  memoryId: string;
  agentId: BlackoutAgentIdClient;
  cycleId: string | null;
  kind: string;
  investigationId: string | null;
  summary: string;
  details: Record<string, any>;
  createdAt: string;
}

export interface SharedAgentBucketClient {
  agentId: 'black-hat' | 'challenger' | 'judge' | 'chief-engineer';
  requestsTotal: number;
  requestsSucceeded: number;
  requestsFailed: number;
  promptTokens: number;
  candidatesTokens: number;
  totalTokens: number;
  lastCorrelationId: string | null;
  lastInvocationAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
}

export interface SharedProviderIntelligenceClient {
  provider: 'google-genai';
  credentialSource: 'process.env.GEMINI_API_KEY' | 'none';
  credentialProvisioning: 'SYSTEM_OR_RUNTIME_ENV' | 'UNCONFIGURED';
  billingResponsibility: 'RUNTIME_ENV_PROVIDER_ACCOUNT_UNOBSERVABLE_FROM_CONTAINER' | 'NO_CREDENTIAL_CONFIGURED';
  entitlementStatus: 'CONFIGURED_READY' | 'UNCONFIGURED_KEY_MISSING' | 'RATE_LIMITED_BACKOFF' | 'QUOTA_EXHAUSTED' | 'OUTAGE_BACKOFF';
  sharedAcrossAgents: true;
  browserKeyExposure: false;
  userPromptedForKey: false;
  dailyRequestLimitObserved: number | null;
  tokenLimitObserved: number | null;
  rateLimitRpmKnown: number | null;
  quotaHonestyNote: string;
  availableGeminiModels: string[];
  concurrencyInFlight: number;
  maxConcurrentRequests: number;
  backoffUntil: string | null;
  consecutiveFailures: number;
  totalRequests: number;
  totalTokens: number;
  lastError: string | null;
  lastUpdatedAt: string;
  perAgentUsage: Record<'black-hat' | 'challenger' | 'judge' | 'chief-engineer', SharedAgentBucketClient>;
}

export interface BlackoutFindingClient {
  findingId: string;
  title: string;
  surface: CampaignSurfaceClient;
  component: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  classification: BlackoutFindingClassificationClient;
  claim: string;
  evidence: string[];
  sourceRefs: Array<{ file: string; line: number | null; symbol: string; snippet: string }>;
  executionIds: string[];
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  counterargument: string;
  reproductionStatus: 'NOT_ATTEMPTED' | 'FAILED_TO_REPRODUCE' | 'REPRODUCED_IN_FIXTURE' | 'REPRODUCED_LIVE';
  boundaryProof: string;
  unknowns: string[];
  impact: string;
  remediation: {
    proposalSummary: string;
    targetRelPath: string | null;
    patchPreview: string | null;
    protectedControlPathBlocked: boolean;
    status: 'PROPOSED' | 'OPERATOR_APPROVED' | 'APPLIED' | 'ROLLED_BACK' | 'REJECTED_BY_JUDGE';
    approvedBy: string | null;
    approvedAt: string | null;
    rollbackSnapshot: string | null;
  };
  regression: {
    testSpec: string;
    lastExecId: string | null;
    passed: boolean | null;
    lastRunAt: string | null;
    outputSummary: string | null;
  };
  discoveredByAgent: BlackoutAgentIdClient;
  validatedByAgent: BlackoutAgentIdClient | null;
  challengerIndependentConclusion: {
    recordedAt: string | null;
    recordedBeforeResearcherFinal: boolean;
    explanation: string;
    alternativeExplanation: string;
    reachableInObservedEnv: boolean;
    supportsClaim: boolean | null;
    execId: string | null;
  };
  judgeReview: {
    decision: JudgeDecisionTypeClient;
    reviewedAt: string | null;
    rationale: string;
    sharedBlindSpotCheck: string;
    interrogation: Array<{ question: string; assessment: string; satisfied: boolean }>;
    rejectedReason: string | null;
    reopenedHistory: Array<{ timestamp: string; reason: string }>;
  };
  rejected: boolean;
  llmEnhancedSummary: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AssumptionAttackClient {
  assumptionId: string;
  component: string;
  surface: CampaignSurfaceClient;
  assumption: string;
  documentedProperty: string;
  actualImplementation: string;
  runtimeObservation: string;
  researchStatus: 'UNVERIFIED' | 'INVESTIGATING' | 'CONTRADICTION_FOUND' | 'REPRODUCED' | 'MITIGATED';
  evidence: string[];
  lastExperimentId: string | null;
  failureStatus: 'NO_FAILURE_OBSERVED_YET' | 'CONTRADICTION_OBSERVED' | 'CONFIRMED_FAILURE' | 'MITIGATED';
  unverifiedQuestions: string[];
  testsAttempted: number;
  updatedAt: string;
}

export interface ContradictionSearchClient {
  contradictionId: string;
  axisNumber: number;
  axis: string;
  title: string;
  documentedOrClaimed: string;
  observedActual: string;
  contradictionFound: boolean;
  severity: 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';
  sourceFiles: string[];
  evidenceDetails: string;
  checkedAt: string;
}

export interface BoundedExperimentClient {
  execId: string;
  scope: string;
  requestedBy: string;
  hypothesisOrFindingId: string | null;
  title: string;
  authorized: boolean;
  rejectionReason: string | null;
  status: 'COMPLETED' | 'FAILED' | 'TIMED_OUT' | 'CANCELLED' | 'REJECTED_OUT_OF_SCOPE';
  fixtureDir: string | null;
  fixtureCleanedUp: boolean;
  timeoutMs: number;
  memoryLimitMb: number;
  durationMs: number;
  exitCode: number | null;
  inputSummary: string;
  stdoutRedacted: string;
  stderrRedacted: string;
  secretRedacted: boolean;
  startedAt: string;
  finishedAt: string;
}

export interface LiveResearchFeedClient {
  eventId: string;
  eventType: string;
  agentId: string;
  findingId: string | null;
  title: string;
  detail: string;
  createdAt: string;
}

export interface CveIntelClient {
  intelId: string;
  cveId: string;
  advisorySource: string;
  affectedComponent: string;
  installedVersion: string;
  declaredRange: string;
  fixedVersion: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  cvssScore: number | null;
  reachability: string;
  exploitabilityPrerequisites: string[];
  evidence: string;
  reproductionStatus: string;
  patchAvailability: string;
  remediationStatus: string;
  advisoryUrl: string;
  checkedAt: string;
}

export interface SbomDiffClient {
  capturedAt: string;
  previousCapturedAt: string | null;
  totalComponents: number;
  addedPackages: string[];
  removedPackages: string[];
  versionChanged: Array<{ name: string; from: string; to: string }>;
  lockfileMismatchCount: number;
}

export interface SchedulerStateClient {
  status: 'IDLE' | 'RUNNING' | 'PAUSED' | 'STOPPED' | 'SUSPENDED_PROVIDER';
  intervalSec: number;
  maxCyclesBudget: number;
  cyclesCompleted: number;
  roleReversalEveryCycles: number;
  currentRolesReversed: boolean;
  lastCycleId: string | null;
  lastCycleAt: string | null;
  nextScheduledAt: string | null;
  lastError: string | null;
  unexploredCampaignBias: CampaignSurfaceClient | null;
  timerActiveInProcess: boolean;
  healthStatus: 'HEALTHY' | 'PAUSED_BY_OPERATOR' | 'WAITING_PROVIDER_QUOTA' | 'STOPPED';
  updatedAt: string;
}

export interface BlackoutLabSnapshotClient {
  agents: BlackoutAgentStateClient[];
  scheduler: SchedulerStateClient;
  sharedProvider: SharedProviderIntelligenceClient;
  findings: BlackoutFindingClient[];
  assumptions: AssumptionAttackClient[];
  contradictions: ContradictionSearchClient[];
  executions: BoundedExperimentClient[];
  cveIntel: CveIntelClient[];
  sbomDiff: SbomDiffClient;
  feed: LiveResearchFeedClient[];
  agentMemoryCounts: Record<BlackoutAgentIdClient, number>;
}

