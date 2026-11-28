export type BlackoutAgentId = 'black-hat' | 'challenger' | 'judge';

export type AgentFunctionalRole =
  | 'INDEPENDENT_FAILURE_RESEARCHER'
  | 'INDEPENDENT_VALIDATION_RESEARCHER'
  | 'HOSTILE_INDEPENDENT_JUDGE';

export type BlackoutFindingClassification =
  | 'HYPOTHESIS'
  | 'SUSPECTED'
  | 'REPRODUCED'
  | 'CONFIRMED'
  | 'REMEDIATED'
  | 'REGRESSION VERIFIED'
  | 'REOPENED';

export type JudgeDecisionType =
  | 'PENDING'
  | 'ACCEPTED_CONFIRMED'
  | 'REJECTED'
  | 'DOWNGRADED'
  | 'NEEDS_REPRODUCTION'
  | 'REOPENED'
  | 'REGRESSION_APPROVED';

export type CampaignSurface =
  | 'FILESYSTEM_TRUST'
  | 'PROCESS_EXECUTION'
  | 'AUTHORIZATION'
  | 'MODEL_TO_TOOL'
  | 'EXTERNAL_INPUT'
  | 'PERSISTENCE'
  | 'CONTEXT_ASSEMBLY'
  | 'EXECUTION_LIFECYCLE';

export type ExperimentScope =
  | 'READ_INSPECTION'
  | 'ISOLATED_FIXTURE_PROBE'
  | 'LOOPBACK_AUTH_PROBE'
  | 'DEPENDENCY_CHECK'
  | 'REGRESSION_CHECK';

export interface BlackoutAgentState {
  agentId: BlackoutAgentId;
  displayName: string;
  baseRole: AgentFunctionalRole;
  assignedRole: AgentFunctionalRole;
  provider: 'google-genai+deterministic-harness';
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

export interface AgentWorkingMemoryEntry {
  memoryId: string;
  agentId: BlackoutAgentId;
  cycleId: string | null;
  kind: 'HYPOTHESIS_NOTE' | 'INDEPENDENT_VALIDATION' | 'JUDGE_INTERROGATION' | 'CONTRADICTION_LEAD' | 'UNEXPLORED_AREA';
  investigationId: string | null;
  summary: string;
  details: Record<string, any>;
  createdAt: string;
}

export interface SourceReferenceEvidence {
  file: string;
  line: number | null;
  symbol: string;
  snippet: string;
}

export interface JudgeInterrogationRecord {
  question: string;
  assessment: string;
  satisfied: boolean;
}

export interface BlackoutFindingRecord {
  findingId: string;
  title: string;
  surface: CampaignSurface;
  component: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  classification: BlackoutFindingClassification;
  /** Part VII mandatory fields */
  claim: string;
  evidence: string[];
  sourceRefs: SourceReferenceEvidence[];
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
  /** Agent separation & adversarial review records */
  discoveredByAgent: BlackoutAgentId;
  validatedByAgent: BlackoutAgentId | null;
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
    decision: JudgeDecisionType;
    reviewedAt: string | null;
    rationale: string;
    sharedBlindSpotCheck: string;
    interrogation: JudgeInterrogationRecord[];
    rejectedReason: string | null;
    reopenedHistory: Array<{ timestamp: string; reason: string }>;
  };
  rejected: boolean;
  llmEnhancedSummary: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AssumptionAttackRecord {
  assumptionId: string;
  component: string;
  surface: CampaignSurface;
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

export interface ContradictionSearchResult {
  contradictionId: string;
  axisNumber: number;
  axis:
    | 'DOCS_VS_SOURCE'
    | 'SOURCE_VS_RUNTIME'
    | 'FRONTEND_VS_BACKEND'
    | 'AUTH_CLAIMS_VS_HTTP'
    | 'TOOL_DESC_VS_PERMISSIONS'
    | 'TESTS_VS_EXECUTION'
    | 'MANIFEST_VS_INSTALLED'
    | 'SEC_CONFIG_VS_RUNTIME'
    | 'ERROR_HANDLING_VS_RECOVERY'
    | 'PERSISTENCE_VS_RESTART';
  title: string;
  documentedOrClaimed: string;
  observedActual: string;
  contradictionFound: boolean;
  severity: 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';
  sourceFiles: string[];
  evidenceDetails: string;
  checkedAt: string;
}

export interface BoundedExperimentRecord {
  execId: string;
  scope: ExperimentScope;
  requestedBy: BlackoutAgentId | 'operator';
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

export interface LiveResearchFeedEvent {
  eventId: string;
  eventType:
    | 'HYPOTHESIS'
    | 'INVESTIGATION'
    | 'EXPERIMENT'
    | 'REPRODUCTION'
    | 'DISAGREEMENT'
    | 'JUDGE_CHALLENGE'
    | 'REJECTED'
    | 'CONFIRMED'
    | 'REMEDIATION'
    | 'REGRESSION'
    | 'ROLE_REVERSAL'
    | 'PROVIDER_EVENT';
  agentId: BlackoutAgentId | 'scheduler' | 'operator';
  findingId: string | null;
  title: string;
  detail: string;
  createdAt: string;
}

export interface CveIntelItem {
  intelId: string;
  cveId: string;
  advisorySource: 'OSV_LIVE' | 'NVD_GHSA_CURATED' | 'LOCAL_LOCKFILE_AUDIT';
  affectedComponent: string;
  installedVersion: string;
  declaredRange: string;
  fixedVersion: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  cvssScore: number | null;
  reachability: 'REACHABLE' | 'MITIGATED_BY_FLOOR' | 'NOT_REACHABLE_IN_RUNTIME' | 'ARCHITECTURAL_EXPOSURE' | 'CONFIG_DEPENDENT';
  exploitabilityPrerequisites: string[];
  evidence: string;
  reproductionStatus: string;
  patchAvailability: string;
  remediationStatus: string;
  advisoryUrl: string;
  checkedAt: string;
}

export interface SbomDiffSummary {
  capturedAt: string;
  previousCapturedAt: string | null;
  totalComponents: number;
  addedPackages: string[];
  removedPackages: string[];
  versionChanged: Array<{ name: string; from: string; to: string }>;
  lockfileMismatchCount: number;
}

export interface SchedulerState {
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
  unexploredCampaignBias: CampaignSurface | null;
  timerActiveInProcess: boolean;
  healthStatus: 'HEALTHY' | 'PAUSED_BY_OPERATOR' | 'WAITING_PROVIDER_QUOTA' | 'STOPPED';
  updatedAt: string;
}
