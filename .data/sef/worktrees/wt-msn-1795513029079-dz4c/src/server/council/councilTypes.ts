export const CHIEF_IDS = [
  'root-chief',
  'planner-chief',
  'builder-chief',
  'auditor-chief',
  'runner-chief',
  'recovery-chief'
] as const;

export type ChiefId = (typeof CHIEF_IDS)[number];

export const COUNCIL_TASK_STATES = [
  'queued',
  'leased',
  'planning',
  'patching',
  'reviewing',
  'verifying',
  'blocked',
  'waiting_for_input',
  'completed',
  'failed',
  'cancelled',
  'resumed'
] as const;

export type CouncilTaskState = (typeof COUNCIL_TASK_STATES)[number];

export const COUNCIL_ALLOWED_TRANSITIONS: Record<CouncilTaskState, CouncilTaskState[]> = {
  queued: ['leased', 'planning', 'blocked', 'failed', 'cancelled'],
  leased: ['planning', 'patching', 'resumed', 'blocked', 'failed', 'cancelled'],
  planning: ['patching', 'reviewing', 'blocked', 'waiting_for_input', 'failed', 'cancelled', 'resumed'],
  patching: ['reviewing', 'blocked', 'waiting_for_input', 'failed', 'cancelled', 'resumed'],
  reviewing: ['verifying', 'patching', 'blocked', 'waiting_for_input', 'failed', 'cancelled', 'resumed'],
  verifying: ['completed', 'waiting_for_input', 'blocked', 'failed', 'cancelled', 'resumed'],
  blocked: ['queued', 'leased', 'planning', 'patching', 'resumed', 'failed', 'cancelled'],
  waiting_for_input: ['reviewing', 'verifying', 'completed', 'blocked', 'failed', 'cancelled', 'resumed'],
  resumed: ['leased', 'planning', 'patching', 'reviewing', 'verifying', 'blocked', 'failed', 'cancelled'],
  failed: ['queued', 'leased', 'resumed', 'cancelled'],
  completed: [],
  cancelled: []
};

export const COUNCIL_MESSAGE_INTENTS = [
  'TASK_ASSIGN',
  'PLAN_PROPOSE',
  'PATCH_SUBMIT',
  'CHALLENGE',
  'VETO',
  'CLARIFY_REQUEST',
  'CLARIFY_RESPONSE',
  'PRAISE',
  'APPROVE',
  'VERIFY_REQUEST',
  'VERIFY_RESULT',
  'REASSIGN',
  'RECOVER',
  'ROOT_ADJUDICATE',
  'PROMOTE'
] as const;

export type CouncilMessageIntent = (typeof COUNCIL_MESSAGE_INTENTS)[number];

export interface ChiefActorProfile {
  chiefId: ChiefId;
  role: string;
  displayName: string;
  permissionsScope: string;
  allowedIntents: CouncilMessageIntent[];
  allowedPathGlobs: string[];
  disallowedPathGlobs: string[];
  canMutateFiles: boolean;
  canApproveSelf: boolean;
  canExecuteChecks: boolean;
  canAdjudicate: boolean;
  canPromote: boolean;
  canRollback: boolean;
  status: 'idle' | 'active' | 'blocked' | 'recovering';
  currentTaskId: string | null;
  lastActiveAt: string | null;
  pid: number;
  incarnationId: string;
  inboxUnreadCount?: number;
  outboxCount?: number;
}

export interface CouncilMessageRecord {
  messageId: string;
  seq: number;
  taskId: string;
  senderChief: ChiefId;
  recipientChief: ChiefId | 'all-chiefs';
  intent: CouncilMessageIntent;
  constraints: string[];
  requiredEvidence: string[];
  stateSnapshot: Record<string, any>;
  leaseTimeoutMs: number;
  timestamp: string;
  outcome: string | null;
  objection: string | null;
  payloadSha256: string;
  replyToMessageId: string | null;
  ackedBy: ChiefId[];
}

export type PatchOperationKind = 'create' | 'replace_file' | 'replace_exact' | 'append';

export interface PatchOperation {
  op: PatchOperationKind;
  file: string;
  content?: string;
  search?: string;
  replace?: string;
}

export interface PatchPlanInput {
  targetFiles: string[];
  operations: PatchOperation[];
  reason: string;
  expectedEffect: string;
  rollbackNotes: string;
  validationSteps: string[];
  verifierAssignment?: ChiefId;
  maxChangedLines?: number;
  runTypecheck?: boolean;
}

export interface PatchFileDiffSummary {
  file: string;
  op: PatchOperationKind;
  existedBefore: boolean;
  beforeSha256: string | null;
  afterSha256: string;
  linesAdded: number;
  linesRemoved: number;
  unifiedDiff: string;
}

export interface PatchRollbackSnapshot {
  file: string;
  existedBefore: boolean;
  beforeSha256: string | null;
  afterSha256: string;
  originalContent: string | null;
}

export interface PatchReviewDecision {
  reviewId: string;
  reviewerChief: ChiefId;
  decision: 'APPROVE' | 'VETO' | 'CHALLENGE' | 'COMMENT';
  contradictions: string[];
  objection: string | null;
  praises: string[];
  evidenceSummary: string;
  reviewedAt: string;
}

export interface PatchVerificationCheck {
  checkName: string;
  passed: boolean;
  details: string;
  durationMs: number;
}

export interface PatchVerificationResult {
  verifierChief: ChiefId;
  passed: boolean;
  checks: PatchVerificationCheck[];
  outputSummary: string;
  verifiedAt: string;
}

export type CouncilPatchStatus =
  | 'COMPILED'
  | 'AUDITED_APPROVED'
  | 'VETOED'
  | 'VERIFIED'
  | 'VERIFICATION_FAILED'
  | 'PROMOTED'
  | 'ROLLED_BACK';

export interface CouncilPatchRecord {
  patchId: string;
  taskId: string;
  compilerChief: ChiefId;
  authorChief: ChiefId;
  status: CouncilPatchStatus;
  highRisk: boolean;
  riskReasons: string[];
  reason: string;
  expectedEffect: string;
  rollbackNotes: string;
  validationSteps: string[];
  verifierChief: ChiefId;
  targetFiles: string[];
  operations: PatchOperation[];
  diffSummary: {
    filesChanged: number;
    totalLinesAdded: number;
    totalLinesRemoved: number;
    files: PatchFileDiffSummary[];
  };
  reviewDecisions: PatchReviewDecision[];
  rollbackSnapshots: PatchRollbackSnapshot[];
  verificationOutput: PatchVerificationResult | null;
  promotedAt: string | null;
  rolledBackAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CouncilPlan {
  planId: string;
  plannedBy: ChiefId;
  summary: string;
  targetFiles: string[];
  steps: Array<{
    step: number;
    actor: ChiefId;
    title: string;
    status: 'pending' | 'completed' | 'blocked' | 'skipped';
  }>;
  constraints: string[];
  assumedInvariants: string[];
  riskIndicators: string[];
  createdAt: string;
}

export interface DebateSummary {
  status: 'pending' | 'consensus' | 'vetoed' | 'failed_verification' | 'waiting_for_operator';
  agreementScore: number;
  bestArgumentFor: string;
  bestArgumentAgainst: string;
  contradictions: string[];
  recommendation: 'PROMOTE' | 'HOLD_FOR_OPERATOR_APPROVAL' | 'REJECT_AND_REMEDIATE' | 'ROLLBACK_REQUIRED' | 'CONTINUE';
  evidenceRefs: string[];
  decidedBy: ChiefId | null;
  decidedAt: string | null;
}

export interface CouncilStateTransition {
  from: CouncilTaskState | 'new';
  to: CouncilTaskState;
  actor: ChiefId | string;
  reason: string;
  timestamp: string;
}

export interface CouncilTaskRecord {
  taskId: string;
  goal: string;
  targetScope: string[];
  ownerChief: ChiefId;
  lastActorChief: ChiefId;
  state: CouncilTaskState;
  leaseHolder: string | null;
  fencingToken: number;
  leaseExpiresAt: string | null;
  currentPatchId: string | null;
  highRisk: boolean;
  verificationStatus: 'pending' | 'passed' | 'failed';
  checkpointStep: number;
  plan: CouncilPlan | null;
  patchPlanInput: PatchPlanInput | null;
  debate: DebateSummary;
  contradictions: string[];
  stateTransitions: CouncilStateTransition[];
  evidenceRefs: string[];
  failureReason: string | null;
  failureCategory: string | null;
  recoveryCount: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export type CouncilStreamLane = 'control' | 'debate' | 'patch' | 'test' | 'evidence';

export type CouncilStreamEventType =
  | 'task_created'
  | 'task_state'
  | 'lease_acquired'
  | 'council_message'
  | 'patch_compiled'
  | 'patch_reviewed'
  | 'patch_verified'
  | 'patch_promoted'
  | 'patch_rolled_back'
  | 'task_recovered'
  | 'preview_refresh_pending'
  | 'preview_confirmed'
  | 'preview_mismatch';

export interface CouncilStreamEvent {
  eventId: string;
  seq: number;
  type: CouncilStreamEventType;
  taskId: string | null;
  actorChief: ChiefId | string;
  recipientChief?: string;
  intent?: string;
  lane: CouncilStreamLane;
  summary: string;
  payload: Record<string, any>;
  timestamp: string;
}

export interface CouncilPreviewStatusPayload {
  revision: number;
  lastTaskId: string | null;
  lastPatchId: string | null;
  lastPromotedFiles: string[];
  lastPromotedHashes: Record<string, string>;
  lastPromotedAt: string | null;
  lastConfirmedRevision: number;
  lastConfirmedAt: string | null;
  lastConfirmedBy: string | null;
  lastConfirmSource: string | null;
  previewStatus: 'synced' | 'refresh_pending' | 'mismatch';
  mismatchReason: string | null;
  uiAffected: boolean;
  integrityVerified: boolean;
  diskStamp: {
    revision: number | null;
    edition: string | null;
    lastPatchId: string | null;
    summary: string | null;
    updatedAt: string | null;
    sha256: string | null;
  };
  updatedAt: string;
}

