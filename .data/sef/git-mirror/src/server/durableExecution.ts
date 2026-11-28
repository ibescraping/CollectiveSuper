import crypto from 'crypto';
import { getDb, withTransaction } from './sef/persistence.ts';
import { deepRedactObject, redactSensitiveString } from './sef/observability.ts';

export type DurableJobSource = 'chief-engineer' | 'manual-stream' | 'worker-action';

export type DurableJobStatus =
  | 'queued'
  | 'leased'
  | 'running'
  | 'paused'
  | 'waiting_for_approval'
  | 'retrying'
  | 'stale'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type LeaseStatus = 'unleased' | 'active' | 'expired' | 'released';

export const TYPED_FAILURE_CATEGORIES = [
  'VALIDATION_FAILURE',
  'PERMISSION_FAILURE',
  'PROVIDER_FAILURE',
  'TIMEOUT',
  'LEASE_CONFLICT',
  'STALE_CHECKPOINT',
  'RETRY_EXHAUSTED',
  'EXTERNAL_DEPENDENCY_UNAVAILABLE',
  'UNKNOWN_RUNTIME_ERROR'
] as const;

export type TypedFailureCategory = (typeof TYPED_FAILURE_CATEGORIES)[number];

export interface VerificationGateChecks {
  workFinished: boolean;
  validationPassed: boolean;
  evidenceStored: boolean;
  finalResultWritten: boolean;
}

export interface VerificationGateResult {
  passed: boolean;
  checks: VerificationGateChecks;
  failedChecks: string[];
  evidenceCountAtCheck: number;
  notes?: string;
  checkedAt: string;
  checkedBy: string;
}

export interface JobCheckpointRecord {
  checkpointId: string;
  jobId: string;
  sessionId: string | null;
  stepIndex: number;
  stepName: string;
  valid: boolean;
  stateSnapshot: Record<string, any>;
  partialOutputs: Record<string, any>;
  recoveryNotes: string;
  createdAt: string;
}

export interface JobEvidenceEntry {
  evidenceId: string;
  seq: number;
  jobId: string;
  sessionId: string | null;
  actor: string;
  action: string;
  timestamp: string;
  inputSummary: string;
  outputSummary: string;
  checkpointId: string | null;
  stateTransition: string;
  errorDetails: string | null;
  verificationResult: Record<string, any> | null;
  payloadSha256: string;
}

export interface DurableJobRecord {
  jobId: string;
  sessionId: string | null;
  source: DurableJobSource;
  owner: string;
  target: string;
  title: string;
  status: DurableJobStatus;
  retryCount: number;
  maxRetries: number;
  leaseHolder: string | null;
  fencingToken: number;
  leaseAcquiredAt: string | null;
  leaseExpiresAt: string | null;
  heartbeatAt: string | null;
  leaseStatus: LeaseStatus;
  latestCheckpointId: string | null;
  failureCategory: TypedFailureCategory | null;
  failureMessage: string | null;
  resumable: boolean;
  nonResumableReason: string | null;
  verified: boolean;
  verification: VerificationGateResult | null;
  finalResult: any | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
  metadata: Record<string, any>;
  evidenceCount?: number;
  latestCheckpoint?: JobCheckpointRecord | null;
}

export interface DurableJobCounts {
  total: number;
  active: number;
  queued: number;
  leased: number;
  running: number;
  paused: number;
  waitingForApproval: number;
  retrying: number;
  stale: number;
  completed: number;
  failed: number;
  cancelled: number;
  resumable: number;
}

const DEFAULT_LEASE_TTL_MS = 30 * 60 * 1000;
const DEFAULT_MISSED_HEARTBEAT_TTL_MS = 30 * 60 * 1000;

function sanitizeSummary(raw: any, maxLen = 1200): string {
  const str = typeof raw === 'string' ? raw : JSON.stringify(raw ?? '');
  return redactSensitiveString(str).sanitized.slice(0, maxLen);
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function allocateDurableFencingToken(db: ReturnType<typeof getDb>): number {
  db.prepare('UPDATE fencing_counter SET value = value + 1 WHERE id = 1').run();
  const row = db.prepare('SELECT value FROM fencing_counter WHERE id = 1').get() as { value: number } | undefined;
  return Number(row?.value || 1);
}

function rowToCheckpoint(row: any): JobCheckpointRecord {
  return {
    checkpointId: String(row.checkpoint_id),
    jobId: String(row.job_id),
    sessionId: row.session_id ? String(row.session_id) : null,
    stepIndex: Number(row.step_index),
    stepName: String(row.step_name),
    valid: Number(row.valid) === 1,
    stateSnapshot: safeParseJson<Record<string, any>>(row.state_snapshot_json, {}),
    partialOutputs: safeParseJson<Record<string, any>>(row.partial_outputs_json, {}),
    recoveryNotes: String(row.recovery_notes || ''),
    createdAt: String(row.created_at)
  };
}

function rowToEvidence(row: any): JobEvidenceEntry {
  return {
    evidenceId: String(row.evidence_id),
    seq: Number(row.seq),
    jobId: String(row.job_id),
    sessionId: row.session_id ? String(row.session_id) : null,
    actor: String(row.actor),
    action: String(row.action),
    timestamp: String(row.timestamp),
    inputSummary: String(row.input_summary),
    outputSummary: String(row.output_summary),
    checkpointId: row.checkpoint_id ? String(row.checkpoint_id) : null,
    stateTransition: String(row.state_transition),
    errorDetails: row.error_details ? String(row.error_details) : null,
    verificationResult: safeParseJson<Record<string, any> | null>(row.verification_result_json, null),
    payloadSha256: String(row.payload_sha256)
  };
}

function rowToJob(row: any, extras?: { evidenceCount?: number; latestCheckpoint?: JobCheckpointRecord | null }): DurableJobRecord {
  return {
    jobId: String(row.job_id),
    sessionId: row.session_id ? String(row.session_id) : null,
    source: row.source as DurableJobSource,
    owner: String(row.owner),
    target: String(row.target),
    title: String(row.title),
    status: row.status as DurableJobStatus,
    retryCount: Number(row.retry_count || 0),
    maxRetries: Number(row.max_retries ?? 1),
    leaseHolder: row.lease_holder ? String(row.lease_holder) : null,
    fencingToken: Number(row.fencing_token || 0),
    leaseAcquiredAt: row.lease_acquired_at ? String(row.lease_acquired_at) : null,
    leaseExpiresAt: row.lease_expires_at ? String(row.lease_expires_at) : null,
    heartbeatAt: row.heartbeat_at ? String(row.heartbeat_at) : null,
    leaseStatus: (row.lease_status || 'unleased') as LeaseStatus,
    latestCheckpointId: row.latest_checkpoint_id ? String(row.latest_checkpoint_id) : null,
    failureCategory: row.failure_category ? (row.failure_category as TypedFailureCategory) : null,
    failureMessage: row.failure_message ? String(row.failure_message) : null,
    resumable: Number(row.resumable) === 1,
    nonResumableReason: row.non_resumable_reason ? String(row.non_resumable_reason) : null,
    verified: Number(row.verified) === 1,
    verification: safeParseJson<VerificationGateResult | null>(row.verification_json, null),
    finalResult: safeParseJson<any | null>(row.final_result_json, null),
    createdAt: String(row.created_at),
    startedAt: row.started_at ? String(row.started_at) : null,
    completedAt: row.completed_at ? String(row.completed_at) : null,
    updatedAt: String(row.updated_at),
    metadata: safeParseJson<Record<string, any>>(row.data_json, {}),
    ...(extras?.evidenceCount !== undefined ? { evidenceCount: extras.evidenceCount } : {}),
    ...(extras?.latestCheckpoint !== undefined ? { latestCheckpoint: extras.latestCheckpoint } : {})
  };
}

/**
 * Deterministic mapping from error codes / messages to typed failure taxonomy.
 */
export function classifyTypedFailure(codeOrError?: string | null, message?: string | null): TypedFailureCategory {
  const combined = `${String(codeOrError || '')} ${String(message || '')}`.toLowerCase();

  if (/stale_checkpoint|checkpoint.*invalid|invalid.*checkpoint|corrupt.*checkpoint/.test(combined)) {
    return 'STALE_CHECKPOINT';
  }
  if (/retry_exhausted|retry_budget_exhausted|max.*retries|exceeded retrypolicy/.test(combined)) {
    return 'RETRY_EXHAUSTED';
  }
  if (/lease_conflict|stale_fencing_token|lease_holder_mismatch|lease_required|active lease held|cannot acquire lease/.test(combined)) {
    return 'LEASE_CONFLICT';
  }
  if (/timeout|timed out|exceeded timeoutms|deadline exceeded|etimedout|abort.*timeout/.test(combined)) {
    return 'TIMEOUT';
  }
  if (/permission|forbidden|unauthorized|safe_mode|strict_read_only|scope_denied|approval.*rejected|path_containment|self_modification_security_gate|denied/.test(combined)) {
    return 'PERMISSION_FAILURE';
  }
  if (/gemini_key_missing|gemini_api_error|quota|rate limit|model.*not found|provider_failure|http_429|http_503|429|model.*unavailable/.test(combined)) {
    return 'PROVIDER_FAILURE';
  }
  if (/backend_unavailable|econnrefused|enotfound|network.*unavailable|dependency unavailable|sandbox.*unavailable|ssh.*unavailable|docker.*unavailable/.test(combined)) {
    return 'EXTERNAL_DEPENDENCY_UNAVAILABLE';
  }
  if (/validation|invalid_|missing_|required|schema|bad request|malformed/.test(combined)) {
    return 'VALIDATION_FAILURE';
  }
  return 'UNKNOWN_RUNTIME_ERROR';
}

function appendEvidenceInDb(
  db: ReturnType<typeof getDb>,
  params: {
    jobId: string;
    sessionId?: string | null;
    actor: string;
    action: string;
    inputSummary: any;
    outputSummary: any;
    checkpointId?: string | null;
    stateTransition: string;
    errorDetails?: string | null;
    verificationResult?: Record<string, any> | null;
    timestamp?: string;
  }
): JobEvidenceEntry {
  const seqRow = db
    .prepare('SELECT COALESCE(MAX(seq), 0) AS maxSeq FROM job_evidence_ledger WHERE job_id = ?')
    .get(params.jobId) as { maxSeq: number } | undefined;
  const seq = Number(seqRow?.maxSeq || 0) + 1;
  const ts = params.timestamp || new Date().toISOString();
  const evidenceId = `ev-${Date.now().toString(36)}-${seq}-${crypto.randomBytes(3).toString('hex')}`;
  const inputSummary = sanitizeSummary(params.inputSummary, 1000);
  const outputSummary = sanitizeSummary(params.outputSummary, 1500);
  const errorDetails = params.errorDetails ? sanitizeSummary(params.errorDetails, 1000) : null;
  const cleanVerification = params.verificationResult ? deepRedactObject(params.verificationResult) : null;

  const digestSource = JSON.stringify({
    evidenceId,
    seq,
    jobId: params.jobId,
    sessionId: params.sessionId || null,
    actor: params.actor,
    action: params.action,
    timestamp: ts,
    inputSummary,
    outputSummary,
    checkpointId: params.checkpointId || null,
    stateTransition: params.stateTransition,
    errorDetails,
    verificationResult: cleanVerification
  });
  const payloadSha256 = crypto.createHash('sha256').update(digestSource).digest('hex');

  db.prepare(
    `INSERT INTO job_evidence_ledger (
      evidence_id, seq, job_id, session_id, actor, action, timestamp,
      input_summary, output_summary, checkpoint_id, state_transition,
      error_details, verification_result_json, payload_sha256
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    evidenceId,
    seq,
    params.jobId,
    params.sessionId || null,
    params.actor,
    params.action,
    ts,
    inputSummary,
    outputSummary,
    params.checkpointId || null,
    params.stateTransition,
    errorDetails,
    cleanVerification ? JSON.stringify(cleanVerification) : null,
    payloadSha256
  );

  return {
    evidenceId,
    seq,
    jobId: params.jobId,
    sessionId: params.sessionId || null,
    actor: params.actor,
    action: params.action,
    timestamp: ts,
    inputSummary,
    outputSummary,
    checkpointId: params.checkpointId || null,
    stateTransition: params.stateTransition,
    errorDetails,
    verificationResult: cleanVerification,
    payloadSha256
  };
}

export function appendJobEvidence(params: {
  jobId: string;
  sessionId?: string | null;
  actor: string;
  action: string;
  inputSummary: any;
  outputSummary: any;
  checkpointId?: string | null;
  stateTransition: string;
  errorDetails?: string | null;
  verificationResult?: Record<string, any> | null;
}): JobEvidenceEntry {
  return withTransaction(db => appendEvidenceInDb(db, params));
}

export function createOrSyncDurableJob(params: {
  jobId: string;
  sessionId?: string | null;
  source: DurableJobSource;
  owner: string;
  target: string;
  title: string;
  status?: DurableJobStatus;
  maxRetries?: number;
  metadata?: Record<string, any>;
  actor?: string;
  skipInitialEvidence?: boolean;
}): DurableJobRecord {
  const now = new Date().toISOString();
  const actor = params.actor || params.owner;
  const cleanMeta = deepRedactObject(params.metadata || {});
  return withTransaction(db => {
    const existing = db.prepare('SELECT * FROM durable_jobs WHERE job_id = ?').get(params.jobId) as any;
    if (!existing) {
      const initialStatus: DurableJobStatus = params.status || 'queued';
      const resumable = ['queued', 'paused', 'stale'].includes(initialStatus) ? 1 : 0;
      const startedAt = ['running', 'leased'].includes(initialStatus) ? now : null;
      db.prepare(
        `INSERT INTO durable_jobs (
          job_id, session_id, source, owner, target, title, status,
          retry_count, max_retries, lease_holder, fencing_token,
          lease_acquired_at, lease_expires_at, heartbeat_at, lease_status,
          latest_checkpoint_id, failure_category, failure_message,
          resumable, non_resumable_reason, verified, verification_json,
          final_result_json, created_at, started_at, completed_at, updated_at, data_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, NULL, 0, NULL, NULL, ?, 'unleased', NULL, NULL, NULL, ?, NULL, 0, NULL, NULL, ?, ?, NULL, ?, ?)`
      ).run(
        params.jobId,
        params.sessionId || null,
        params.source,
        params.owner,
        params.target,
        params.title,
        initialStatus,
        Math.max(0, Number(params.maxRetries ?? 1)),
        now,
        resumable,
        now,
        startedAt,
        now,
        JSON.stringify(cleanMeta)
      );

      if (!params.skipInitialEvidence) {
        appendEvidenceInDb(db, {
          jobId: params.jobId,
          sessionId: params.sessionId || null,
          actor,
          action: 'job_created',
          inputSummary: { source: params.source, target: params.target, title: params.title },
          outputSummary: `Durable job initialized in status='${initialStatus}'`,
          stateTransition: `new->${initialStatus}`
        });
      }
    } else {
      const nextStatus = params.status || (existing.status as DurableJobStatus);
      const prevStatus = String(existing.status);
      const mergedMeta = {
        ...safeParseJson<Record<string, any>>(existing.data_json, {}),
        ...cleanMeta
      };
      const startedAt = existing.started_at || (['running', 'leased'].includes(nextStatus) ? now : null);
      const resumable =
        ['completed', 'cancelled'].includes(nextStatus)
          ? 0
          : ['queued', 'paused', 'stale', 'waiting_for_approval'].includes(nextStatus)
            ? 1
            : Number(existing.resumable);
      db.prepare(
        `UPDATE durable_jobs
         SET session_id = COALESCE(?, session_id),
             target = ?,
             title = ?,
             status = ?,
             max_retries = ?,
             resumable = ?,
             started_at = COALESCE(started_at, ?),
             updated_at = ?,
             data_json = ?
         WHERE job_id = ?`
      ).run(
        params.sessionId || null,
        params.target,
        params.title,
        nextStatus,
        params.maxRetries ?? existing.max_retries,
        resumable,
        startedAt,
        now,
        JSON.stringify(mergedMeta),
        params.jobId
      );
      if (prevStatus !== nextStatus && !params.skipInitialEvidence) {
        appendEvidenceInDb(db, {
          jobId: params.jobId,
          sessionId: params.sessionId || existing.session_id || null,
          actor,
          action: 'job_state_synced',
          inputSummary: { source: params.source, target: params.target },
          outputSummary: `Job state updated from '${prevStatus}' to '${nextStatus}'`,
          checkpointId: existing.latest_checkpoint_id || null,
          stateTransition: `${prevStatus}->${nextStatus}`
        });
      }
    }

    const row = db.prepare('SELECT * FROM durable_jobs WHERE job_id = ?').get(params.jobId) as any;
    const evRow = db.prepare('SELECT COUNT(*) AS c FROM job_evidence_ledger WHERE job_id = ?').get(params.jobId) as { c: number };
    return rowToJob(row, { evidenceCount: Number(evRow?.c || 0) });
  });
}

export function getDurableJob(jobId: string): DurableJobRecord | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM durable_jobs WHERE job_id = ?').get(jobId) as any;
  if (!row) return null;
  const evRow = db.prepare('SELECT COUNT(*) AS c FROM job_evidence_ledger WHERE job_id = ?').get(jobId) as { c: number };
  const cpRow = row.latest_checkpoint_id
    ? (db.prepare('SELECT * FROM job_checkpoints WHERE checkpoint_id = ?').get(row.latest_checkpoint_id) as any)
    : (db.prepare('SELECT * FROM job_checkpoints WHERE job_id = ? ORDER BY step_index DESC, created_at DESC LIMIT 1').get(jobId) as any);
  return rowToJob(row, {
    evidenceCount: Number(evRow?.c || 0),
    latestCheckpoint: cpRow ? rowToCheckpoint(cpRow) : null
  });
}

export function listJobCheckpoints(jobId: string): JobCheckpointRecord[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM job_checkpoints WHERE job_id = ? ORDER BY step_index ASC, created_at ASC')
    .all(jobId) as any[];
  return rows.map(rowToCheckpoint);
}

export function getLatestValidCheckpoint(jobId: string): JobCheckpointRecord | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM job_checkpoints WHERE job_id = ? AND valid = 1 ORDER BY step_index DESC, created_at DESC LIMIT 1')
    .get(jobId) as any;
  return row ? rowToCheckpoint(row) : null;
}

export function createJobCheckpoint(params: {
  jobId: string;
  sessionId?: string | null;
  stepIndex: number;
  stepName: string;
  stateSnapshot?: Record<string, any>;
  partialOutputs?: Record<string, any>;
  recoveryNotes?: string;
  actor: string;
  valid?: boolean;
}): JobCheckpointRecord {
  const now = new Date().toISOString();
  const checkpointId = `chk-${Date.now().toString(36)}-${params.stepIndex}-${crypto.randomBytes(3).toString('hex')}`;
  const isValid = params.valid !== false;
  const cleanSnapshot = deepRedactObject(params.stateSnapshot || {});
  const cleanPartial = deepRedactObject(params.partialOutputs || {});
  const cleanNotes = sanitizeSummary(params.recoveryNotes || `Checkpoint after step ${params.stepIndex}: ${params.stepName}`, 500);

  return withTransaction(db => {
    const jobRow = db.prepare('SELECT * FROM durable_jobs WHERE job_id = ?').get(params.jobId) as any;
    const effectiveSessionId = params.sessionId ?? jobRow?.session_id ?? null;

    db.prepare(
      `INSERT INTO job_checkpoints (
        checkpoint_id, job_id, session_id, step_index, step_name, valid,
        state_snapshot_json, partial_outputs_json, recovery_notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      checkpointId,
      params.jobId,
      effectiveSessionId,
      params.stepIndex,
      params.stepName,
      isValid ? 1 : 0,
      JSON.stringify(cleanSnapshot),
      JSON.stringify(cleanPartial),
      cleanNotes,
      now
    );

    if (jobRow) {
      db.prepare(
        `UPDATE durable_jobs
         SET latest_checkpoint_id = ?,
             resumable = CASE WHEN status IN ('completed', 'cancelled') THEN 0 ELSE ? END,
             non_resumable_reason = CASE WHEN ? = 1 AND status NOT IN ('completed', 'cancelled') THEN NULL ELSE non_resumable_reason END,
             updated_at = ?
         WHERE job_id = ?`
      ).run(checkpointId, isValid ? 1 : 0, isValid ? 1 : 0, now, params.jobId);
    }

    appendEvidenceInDb(db, {
      jobId: params.jobId,
      sessionId: effectiveSessionId,
      actor: params.actor,
      action: 'checkpoint_created',
      inputSummary: { stepIndex: params.stepIndex, stepName: params.stepName, valid: isValid },
      outputSummary: cleanNotes,
      checkpointId,
      stateTransition: `${jobRow?.status || 'running'}->${jobRow?.status || 'running'}`
    });

    const row = db.prepare('SELECT * FROM job_checkpoints WHERE checkpoint_id = ?').get(checkpointId) as any;
    return rowToCheckpoint(row);
  });
}

export function invalidateJobCheckpoints(
  jobId: string,
  reason: string,
  actor: string
): { ok: boolean; invalidatedCount: number } {
  const now = new Date().toISOString();
  const cleanReason = sanitizeSummary(reason, 400);
  return withTransaction(db => {
    const res = db.prepare('UPDATE job_checkpoints SET valid = 0 WHERE job_id = ?').run(jobId);
    const jobRow = db.prepare('SELECT * FROM durable_jobs WHERE job_id = ?').get(jobId) as any;
    if (jobRow) {
      db.prepare(
        `UPDATE durable_jobs
         SET resumable = 0,
             non_resumable_reason = ?,
             failure_category = COALESCE(failure_category, 'STALE_CHECKPOINT'),
             updated_at = ?
         WHERE job_id = ?`
      ).run(cleanReason, now, jobId);

      appendEvidenceInDb(db, {
        jobId,
        sessionId: jobRow.session_id || null,
        actor,
        action: 'checkpoints_invalidated',
        inputSummary: { jobId },
        outputSummary: `Invalidated ${Number(res.changes || 0)} checkpoint(s): ${cleanReason}`,
        checkpointId: jobRow.latest_checkpoint_id || null,
        stateTransition: `${jobRow.status}->${jobRow.status}`,
        errorDetails: cleanReason
      });
    }
    return { ok: true, invalidatedCount: Number(res.changes || 0) };
  });
}

export function acquireJobLease(params: {
  jobId: string;
  holderPrincipalId: string;
  ttlMs?: number;
  expectedFencingToken?: number;
  forceTakeover?: boolean;
}):
  | { ok: true; job: DurableJobRecord; fencingToken: number }
  | { ok: false; status: number; code: string; failureCategory: TypedFailureCategory; error: string } {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const ttlMs = Math.min(24 * 60 * 60 * 1000, Math.max(100, Number(params.ttlMs) || DEFAULT_LEASE_TTL_MS));
  const expiresAtIso = new Date(nowMs + ttlMs).toISOString();

  return withTransaction(db => {
    const row = db.prepare('SELECT * FROM durable_jobs WHERE job_id = ?').get(params.jobId) as any;
    if (!row) {
      return {
        ok: false,
        status: 404,
        code: 'JOB_NOT_FOUND',
        failureCategory: 'VALIDATION_FAILURE',
        error: `Durable job '${params.jobId}' not found.`
      };
    }

    if (row.status === 'completed' || row.status === 'cancelled') {
      return {
        ok: false,
        status: 409,
        code: 'JOB_TERMINAL',
        failureCategory: 'VALIDATION_FAILURE',
        error: `Cannot acquire lease for terminal job in '${row.status}' state.`
      };
    }

    const leaseExpiresMs = row.lease_expires_at ? Date.parse(String(row.lease_expires_at)) : 0;
    const isUnexpiredActive = row.lease_status === 'active' && leaseExpiresMs > nowMs;

    if (
      isUnexpiredActive &&
      row.lease_holder &&
      row.lease_holder !== params.holderPrincipalId &&
      !params.forceTakeover
    ) {
      const errMsg = `Double-execution prevented: active lease held by '${row.lease_holder}' until ${row.lease_expires_at} (fencingToken=${row.fencing_token}).`;
      appendEvidenceInDb(db, {
        jobId: params.jobId,
        sessionId: row.session_id || null,
        actor: params.holderPrincipalId,
        action: 'lease_conflict',
        inputSummary: { requestedBy: params.holderPrincipalId, forceTakeover: Boolean(params.forceTakeover) },
        outputSummary: 'Lease acquisition rejected due to active unexpired lease',
        stateTransition: `${row.status}->${row.status}`,
        errorDetails: errMsg
      });
      return {
        ok: false,
        status: 409,
        code: 'LEASE_CONFLICT',
        failureCategory: 'LEASE_CONFLICT',
        error: errMsg
      };
    }

    if (
      typeof params.expectedFencingToken === 'number' &&
      Number(row.fencing_token || 0) > 0 &&
      params.expectedFencingToken < Number(row.fencing_token)
    ) {
      const errMsg = `Stale fencing token ${params.expectedFencingToken} < current ${row.fencing_token}.`;
      appendEvidenceInDb(db, {
        jobId: params.jobId,
        sessionId: row.session_id || null,
        actor: params.holderPrincipalId,
        action: 'lease_conflict',
        inputSummary: { expectedFencingToken: params.expectedFencingToken, currentToken: row.fencing_token },
        outputSummary: 'Lease rejected due to stale fencing token',
        stateTransition: `${row.status}->${row.status}`,
        errorDetails: errMsg
      });
      return {
        ok: false,
        status: 409,
        code: 'LEASE_CONFLICT',
        failureCategory: 'LEASE_CONFLICT',
        error: errMsg
      };
    }

    const isSameHolderRenewal =
      isUnexpiredActive && row.lease_holder === params.holderPrincipalId && !params.forceTakeover;
    const fencingToken = isSameHolderRenewal
      ? Number(row.fencing_token)
      : allocateDurableFencingToken(db);

    const prevStatus = String(row.status) as DurableJobStatus;
    const nextStatus: DurableJobStatus =
      prevStatus === 'queued' || prevStatus === 'stale' ? 'leased' : prevStatus;

    db.prepare(
      `UPDATE durable_jobs
       SET lease_holder = ?,
           fencing_token = ?,
           lease_acquired_at = ?,
           lease_expires_at = ?,
           heartbeat_at = ?,
           lease_status = 'active',
           status = ?,
           started_at = COALESCE(started_at, ?),
           updated_at = ?
       WHERE job_id = ?`
    ).run(
      params.holderPrincipalId,
      fencingToken,
      isSameHolderRenewal && row.lease_acquired_at ? row.lease_acquired_at : nowIso,
      expiresAtIso,
      nowIso,
      nextStatus,
      nowIso,
      nowIso,
      params.jobId
    );

    appendEvidenceInDb(db, {
      jobId: params.jobId,
      sessionId: row.session_id || null,
      actor: params.holderPrincipalId,
      action: isSameHolderRenewal ? 'lease_renewed' : 'lease_acquired',
      inputSummary: { holderPrincipalId: params.holderPrincipalId, ttlMs, forceTakeover: Boolean(params.forceTakeover) },
      outputSummary: `Lease ${isSameHolderRenewal ? 'renewed' : 'acquired'} (fencingToken=#${fencingToken}, expiresAt=${expiresAtIso})`,
      checkpointId: row.latest_checkpoint_id || null,
      stateTransition: `${prevStatus}->${nextStatus}`
    });

    const updated = db.prepare('SELECT * FROM durable_jobs WHERE job_id = ?').get(params.jobId) as any;
    const evRow = db.prepare('SELECT COUNT(*) AS c FROM job_evidence_ledger WHERE job_id = ?').get(params.jobId) as { c: number };
    return { ok: true, job: rowToJob(updated, { evidenceCount: Number(evRow?.c || 0) }), fencingToken };
  });
}

export function renewJobHeartbeat(params: {
  jobId: string;
  holderPrincipalId: string;
  fencingToken?: number;
  ttlMs?: number;
  progressNote?: string;
}):
  | { ok: true; job: DurableJobRecord; heartbeatAt: string; leaseExpiresAt: string }
  | { ok: false; status: number; code: string; failureCategory: TypedFailureCategory; error: string } {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const ttlMs = Math.min(24 * 60 * 60 * 1000, Math.max(100, Number(params.ttlMs) || DEFAULT_LEASE_TTL_MS));
  const nextExpiresIso = new Date(nowMs + ttlMs).toISOString();

  return withTransaction(db => {
    const row = db.prepare('SELECT * FROM durable_jobs WHERE job_id = ?').get(params.jobId) as any;
    if (!row) {
      return {
        ok: false,
        status: 404,
        code: 'JOB_NOT_FOUND',
        failureCategory: 'VALIDATION_FAILURE',
        error: `Durable job '${params.jobId}' not found.`
      };
    }

    const expMs = row.lease_expires_at ? Date.parse(String(row.lease_expires_at)) : 0;
    if (row.lease_status !== 'active' || expMs <= nowMs) {
      return {
        ok: false,
        status: 409,
        code: 'LEASE_CONFLICT',
        failureCategory: 'LEASE_CONFLICT',
        error: `Cannot heartbeat job '${params.jobId}': lease is ${row.lease_status} or expired.`
      };
    }

    if (typeof params.fencingToken === 'number' && params.fencingToken !== Number(row.fencing_token)) {
      return {
        ok: false,
        status: 409,
        code: 'LEASE_CONFLICT',
        failureCategory: 'LEASE_CONFLICT',
        error: `Stale fencing token ${params.fencingToken}; current lease token is ${row.fencing_token}.`
      };
    }

    if (
      row.lease_holder &&
      row.lease_holder !== params.holderPrincipalId &&
      !params.holderPrincipalId.startsWith('operator:')
    ) {
      return {
        ok: false,
        status: 409,
        code: 'LEASE_CONFLICT',
        failureCategory: 'LEASE_CONFLICT',
        error: `Lease belongs to '${row.lease_holder}', not '${params.holderPrincipalId}'.`
      };
    }

    db.prepare(
      `UPDATE durable_jobs
       SET heartbeat_at = ?,
           lease_expires_at = ?,
           updated_at = ?
       WHERE job_id = ?`
    ).run(nowIso, nextExpiresIso, nowIso, params.jobId);

    if (params.progressNote) {
      appendEvidenceInDb(db, {
        jobId: params.jobId,
        sessionId: row.session_id || null,
        actor: params.holderPrincipalId,
        action: 'job_heartbeat',
        inputSummary: { fencingToken: row.fencing_token, ttlMs },
        outputSummary: sanitizeSummary(params.progressNote, 400),
        checkpointId: row.latest_checkpoint_id || null,
        stateTransition: `${row.status}->${row.status}`
      });
    }

    const updated = db.prepare('SELECT * FROM durable_jobs WHERE job_id = ?').get(params.jobId) as any;
    const evRow = db.prepare('SELECT COUNT(*) AS c FROM job_evidence_ledger WHERE job_id = ?').get(params.jobId) as { c: number };
    return {
      ok: true,
      job: rowToJob(updated, { evidenceCount: Number(evRow?.c || 0) }),
      heartbeatAt: nowIso,
      leaseExpiresAt: nextExpiresIso
    };
  });
}

export function releaseStuckJobLease(params: {
  jobId: string;
  actor: string;
  reason?: string;
}):
  | { ok: true; job: DurableJobRecord }
  | { ok: false; status: number; code: string; failureCategory: TypedFailureCategory; error: string } {
  const nowIso = new Date().toISOString();
  const reason = sanitizeSummary(params.reason || 'Stuck lease explicitly released by operator', 400);

  return withTransaction(db => {
    const row = db.prepare('SELECT * FROM durable_jobs WHERE job_id = ?').get(params.jobId) as any;
    if (!row) {
      return {
        ok: false,
        status: 404,
        code: 'JOB_NOT_FOUND',
        failureCategory: 'VALIDATION_FAILURE',
        error: `Durable job '${params.jobId}' not found.`
      };
    }

    const prevStatus = String(row.status) as DurableJobStatus;
    const shouldMarkStale = ['leased', 'running', 'retrying', 'waiting_for_approval', 'paused'].includes(prevStatus);
    const nextStatus: DurableJobStatus = shouldMarkStale ? 'stale' : prevStatus;

    // Check checkpoint validity to determine resumable state
    const totalCheckpoints = db
      .prepare('SELECT COUNT(*) AS c FROM job_checkpoints WHERE job_id = ?')
      .get(params.jobId) as { c: number };
    const validCheckpoints = db
      .prepare('SELECT COUNT(*) AS c FROM job_checkpoints WHERE job_id = ? AND valid = 1')
      .get(params.jobId) as { c: number };

    const hasInvalidOnly = Number(totalCheckpoints?.c || 0) > 0 && Number(validCheckpoints?.c || 0) === 0;
    const retryExhausted = Number(row.retry_count || 0) > Number(row.max_retries ?? 1) || row.failure_category === 'RETRY_EXHAUSTED';
    const isTerminal = nextStatus === 'completed' || nextStatus === 'cancelled';
    const canResume = !isTerminal && !hasInvalidOnly && !retryExhausted;
    const nonResumableReason = isTerminal
      ? `Job is in terminal '${nextStatus}' state.`
      : hasInvalidOnly
        ? 'Existing checkpoints are invalidated/stale.'
        : retryExhausted
          ? 'Retry budget exhausted.'
          : null;

    db.prepare(
      `UPDATE durable_jobs
       SET lease_status = 'released',
           lease_holder = NULL,
           status = ?,
           resumable = ?,
           non_resumable_reason = ?,
           updated_at = ?
       WHERE job_id = ?`
    ).run(nextStatus, canResume ? 1 : 0, nonResumableReason, nowIso, params.jobId);

    appendEvidenceInDb(db, {
      jobId: params.jobId,
      sessionId: row.session_id || null,
      actor: params.actor,
      action: 'lease_released',
      inputSummary: { previousHolder: row.lease_holder, previousToken: row.fencing_token, reason },
      outputSummary: `Lease released; job state ${prevStatus}->${nextStatus} (resumable=${canResume})`,
      checkpointId: row.latest_checkpoint_id || null,
      stateTransition: `${prevStatus}->${nextStatus}`
    });

    const updated = db.prepare('SELECT * FROM durable_jobs WHERE job_id = ?').get(params.jobId) as any;
    const evRow = db.prepare('SELECT COUNT(*) AS c FROM job_evidence_ledger WHERE job_id = ?').get(params.jobId) as { c: number };
    return { ok: true, job: rowToJob(updated, { evidenceCount: Number(evRow?.c || 0) }) };
  });
}

export function detectAndMarkStaleJobs(options?: {
  nowMs?: number;
  missedHeartbeatTtlMs?: number;
  actor?: string;
}): { sweptCount: number; markedJobIds: string[]; jobs: DurableJobRecord[] } {
  const nowMs = options?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const missedTtl = options?.missedHeartbeatTtlMs ?? DEFAULT_MISSED_HEARTBEAT_TTL_MS;
  const actor = options?.actor || 'system:stale-lease-sweeper';

  return withTransaction(db => {
    const candidates = db
      .prepare(
        `SELECT * FROM durable_jobs
         WHERE status IN ('leased', 'running', 'retrying', 'waiting_for_approval')
            OR lease_status = 'active'`
      )
      .all() as any[];

    const markedJobIds: string[] = [];
    const markedJobs: DurableJobRecord[] = [];

    for (const row of candidates) {
      if (row.status === 'completed' || row.status === 'cancelled') continue;

      const leaseExpMs = row.lease_expires_at ? Date.parse(String(row.lease_expires_at)) : 0;
      const hbMs = row.heartbeat_at ? Date.parse(String(row.heartbeat_at)) : 0;
      const leaseExpired = Boolean(row.lease_expires_at) && leaseExpMs <= nowMs;
      const heartbeatMissed = Boolean(row.heartbeat_at) && nowMs - hbMs > missedTtl;

      if (!leaseExpired && !heartbeatMissed) continue;

      const totalCp = db
        .prepare('SELECT COUNT(*) AS c FROM job_checkpoints WHERE job_id = ?')
        .get(row.job_id) as { c: number };
      const validCp = db
        .prepare('SELECT COUNT(*) AS c FROM job_checkpoints WHERE job_id = ? AND valid = 1')
        .get(row.job_id) as { c: number };

      const hasInvalidOnly = Number(totalCp?.c || 0) > 0 && Number(validCp?.c || 0) === 0;
      const retryExhausted = Number(row.retry_count || 0) > Number(row.max_retries ?? 1) || row.failure_category === 'RETRY_EXHAUSTED';
      const canResume = !hasInvalidOnly && !retryExhausted;
      const nonResumableReason = hasInvalidOnly
        ? 'Checkpoints invalidated prior to stale recovery.'
        : retryExhausted
          ? 'Retry budget exhausted prior to stale recovery.'
          : null;

      const prevStatus = String(row.status);
      const staleReason = leaseExpired
        ? `Lease expired at ${row.lease_expires_at}`
        : `Missed heartbeat beyond ${missedTtl}ms (last heartbeat ${row.heartbeat_at})`;

      db.prepare(
        `UPDATE durable_jobs
         SET lease_status = 'expired',
             status = 'stale',
             resumable = ?,
             non_resumable_reason = ?,
             failure_category = COALESCE(failure_category, 'TIMEOUT'),
             failure_message = COALESCE(failure_message, ?),
             updated_at = ?
         WHERE job_id = ?`
      ).run(canResume ? 1 : 0, nonResumableReason, staleReason, nowIso, row.job_id);

      appendEvidenceInDb(db, {
        jobId: String(row.job_id),
        sessionId: row.session_id || null,
        actor,
        action: 'stale_lease_detected',
        inputSummary: {
          leaseHolder: row.lease_holder,
          leaseExpiresAt: row.lease_expires_at,
          heartbeatAt: row.heartbeat_at
        },
        outputSummary: `${staleReason}; marked stale (resumable=${canResume})`,
        checkpointId: row.latest_checkpoint_id || null,
        stateTransition: `${prevStatus}->stale`,
        errorDetails: staleReason
      });

      const refreshed = db.prepare('SELECT * FROM durable_jobs WHERE job_id = ?').get(row.job_id) as any;
      markedJobIds.push(String(row.job_id));
      markedJobs.push(rowToJob(refreshed));
    }

    return { sweptCount: markedJobIds.length, markedJobIds, jobs: markedJobs };
  });
}

export function failDurableJob(params: {
  jobId: string;
  actor: string;
  code?: string;
  message: string;
  failureCategory?: TypedFailureCategory;
  finalResult?: any;
  allowRetry?: boolean;
}): DurableJobRecord | null {
  const nowIso = new Date().toISOString();
  const cleanMsg = sanitizeSummary(params.message || 'Unknown failure', 1000);
  const category = params.failureCategory || classifyTypedFailure(params.code, cleanMsg);

  return withTransaction(db => {
    const row = db.prepare('SELECT * FROM durable_jobs WHERE job_id = ?').get(params.jobId) as any;
    if (!row) return null;

    const prevStatus = String(row.status);
    const totalCp = db
      .prepare('SELECT COUNT(*) AS c FROM job_checkpoints WHERE job_id = ?')
      .get(params.jobId) as { c: number };
    const validCp = db
      .prepare('SELECT COUNT(*) AS c FROM job_checkpoints WHERE job_id = ? AND valid = 1')
      .get(params.jobId) as { c: number };
    const hasValidCp = Number(validCp?.c || 0) > 0;
    const hasInvalidOnly = Number(totalCp?.c || 0) > 0 && !hasValidCp;

    const retryBudgetRemaining = Number(row.retry_count || 0) <= Number(row.max_retries ?? 1);
    const canRetryOrResume =
      params.allowRetry !== false &&
      category !== 'RETRY_EXHAUSTED' &&
      category !== 'STALE_CHECKPOINT' &&
      !hasInvalidOnly &&
      (hasValidCp || retryBudgetRemaining);

    const nonResumableReason = canRetryOrResume
      ? null
      : category === 'RETRY_EXHAUSTED' || !retryBudgetRemaining
        ? 'Retry budget exhausted.'
        : category === 'STALE_CHECKPOINT' || hasInvalidOnly
          ? 'Latest checkpoint invalidated/stale.'
          : 'Explicitly marked non-resumable.';

    const cleanResult = params.finalResult !== undefined ? deepRedactObject(params.finalResult) : null;

    db.prepare(
      `UPDATE durable_jobs
       SET status = 'failed',
           lease_status = CASE WHEN lease_status = 'active' THEN 'released' ELSE lease_status END,
           failure_category = ?,
           failure_message = ?,
           resumable = ?,
           non_resumable_reason = ?,
           verified = 0,
           final_result_json = COALESCE(?, final_result_json),
           updated_at = ?
       WHERE job_id = ?`
    ).run(
      category,
      cleanMsg,
      canRetryOrResume ? 1 : 0,
      nonResumableReason,
      cleanResult ? JSON.stringify(cleanResult) : null,
      nowIso,
      params.jobId
    );

    appendEvidenceInDb(db, {
      jobId: params.jobId,
      sessionId: row.session_id || null,
      actor: params.actor,
      action: 'job_failed',
      inputSummary: { code: params.code || null, category },
      outputSummary: cleanMsg,
      checkpointId: row.latest_checkpoint_id || null,
      stateTransition: `${prevStatus}->failed`,
      errorDetails: `[${category}] ${cleanMsg}`
    });

    const updated = db.prepare('SELECT * FROM durable_jobs WHERE job_id = ?').get(params.jobId) as any;
    const evRow = db.prepare('SELECT COUNT(*) AS c FROM job_evidence_ledger WHERE job_id = ?').get(params.jobId) as { c: number };
    return rowToJob(updated, { evidenceCount: Number(evRow?.c || 0) });
  });
}

/**
 * Explicit 4-part verification gate required BEFORE any job transitions to 'completed'.
 * Checks:
 *  1) workFinished === true
 *  2) validationPassed === true
 *  3) non-empty evidence already stored in job_evidence_ledger for jobId
 *  4) non-empty finalResult written
 * If any check fails, job remains incomplete ('failed', verified = false).
 */
export function verifyAndCompleteJob(params: {
  jobId: string;
  actor: string;
  workFinished: boolean;
  validationPassed: boolean;
  validationNotes?: string;
  finalResult: any;
}):
  | { ok: true; job: DurableJobRecord; verification: VerificationGateResult }
  | { ok: false; code: string; failureCategory: TypedFailureCategory; job: DurableJobRecord | null; verification: VerificationGateResult; error: string } {
  const nowIso = new Date().toISOString();

  return withTransaction(db => {
    const row = db.prepare('SELECT * FROM durable_jobs WHERE job_id = ?').get(params.jobId) as any;
    if (!row) {
      const emptyVerification: VerificationGateResult = {
        passed: false,
        checks: { workFinished: false, validationPassed: false, evidenceStored: false, finalResultWritten: false },
        failedChecks: ['job_exists'],
        evidenceCountAtCheck: 0,
        checkedAt: nowIso,
        checkedBy: params.actor
      };
      return {
        ok: false,
        code: 'JOB_NOT_FOUND',
        failureCategory: 'VALIDATION_FAILURE',
        job: null,
        verification: emptyVerification,
        error: `Durable job '${params.jobId}' not found.`
      };
    }

    const evRow = db.prepare('SELECT COUNT(*) AS c FROM job_evidence_ledger WHERE job_id = ?').get(params.jobId) as { c: number };
    const evidenceCount = Number(evRow?.c || 0);

    const hasFinalResult =
      params.finalResult !== undefined &&
      params.finalResult !== null &&
      (typeof params.finalResult !== 'string' || params.finalResult.trim().length > 0) &&
      (typeof params.finalResult !== 'object' || Array.isArray(params.finalResult)
        ? Array.isArray(params.finalResult)
          ? params.finalResult.length > 0
          : true
        : Object.keys(params.finalResult).length > 0);

    const checks: VerificationGateChecks = {
      workFinished: params.workFinished === true,
      validationPassed: params.validationPassed === true,
      evidenceStored: evidenceCount > 0,
      finalResultWritten: hasFinalResult
    };

    const failedChecks: string[] = [];
    if (!checks.workFinished) failedChecks.push('work_not_finished');
    if (!checks.validationPassed) failedChecks.push('validation_failed');
    if (!checks.evidenceStored) failedChecks.push('missing_evidence');
    if (!checks.finalResultWritten) failedChecks.push('missing_final_result');

    const passed = failedChecks.length === 0;
    const verification: VerificationGateResult = {
      passed,
      checks,
      failedChecks,
      evidenceCountAtCheck: evidenceCount,
      notes: params.validationNotes,
      checkedAt: nowIso,
      checkedBy: params.actor
    };

    const prevStatus = String(row.status);
    const cleanResult = hasFinalResult ? deepRedactObject(params.finalResult) : null;

    if (!passed) {
      const errMsg = `Completion verification gate blocked completion: failed checks [${failedChecks.join(', ')}].${params.validationNotes ? ` ${params.validationNotes}` : ''}`;
      db.prepare(
        `UPDATE durable_jobs
         SET status = 'failed',
             verified = 0,
             verification_json = ?,
             final_result_json = COALESCE(?, final_result_json),
             failure_category = 'VALIDATION_FAILURE',
             failure_message = ?,
             resumable = CASE WHEN retry_count <= max_retries THEN 1 ELSE 0 END,
             lease_status = CASE WHEN lease_status = 'active' THEN 'released' ELSE lease_status END,
             updated_at = ?
         WHERE job_id = ?`
      ).run(
        JSON.stringify(verification),
        cleanResult ? JSON.stringify(cleanResult) : null,
        errMsg,
        nowIso,
        params.jobId
      );

      appendEvidenceInDb(db, {
        jobId: params.jobId,
        sessionId: row.session_id || null,
        actor: params.actor,
        action: 'verification_failed',
        inputSummary: { checks },
        outputSummary: errMsg,
        checkpointId: row.latest_checkpoint_id || null,
        stateTransition: `${prevStatus}->failed`,
        errorDetails: errMsg,
        verificationResult: verification
      });

      const updated = db.prepare('SELECT * FROM durable_jobs WHERE job_id = ?').get(params.jobId) as any;
      const newEvRow = db.prepare('SELECT COUNT(*) AS c FROM job_evidence_ledger WHERE job_id = ?').get(params.jobId) as { c: number };
      return {
        ok: false,
        code: 'VERIFICATION_GATE_FAILED',
        failureCategory: 'VALIDATION_FAILURE',
        job: rowToJob(updated, { evidenceCount: Number(newEvRow?.c || 0) }),
        verification,
        error: errMsg
      };
    }

    appendEvidenceInDb(db, {
      jobId: params.jobId,
      sessionId: row.session_id || null,
      actor: params.actor,
      action: 'job_verified_completed',
      inputSummary: { checks, evidenceCountAtCheck: evidenceCount },
      outputSummary: params.validationNotes || 'All 4 verification gate checks passed; job marked completed and verified.',
      checkpointId: row.latest_checkpoint_id || null,
      stateTransition: `${prevStatus}->completed`,
      verificationResult: verification
    });

    db.prepare(
      `UPDATE durable_jobs
       SET status = 'completed',
           verified = 1,
           verification_json = ?,
           final_result_json = ?,
           failure_category = NULL,
           failure_message = NULL,
           resumable = 0,
           non_resumable_reason = 'Job already completed and verified.',
           lease_status = CASE WHEN lease_status = 'active' THEN 'released' ELSE lease_status END,
           completed_at = ?,
           updated_at = ?
       WHERE job_id = ?`
    ).run(
      JSON.stringify(verification),
      JSON.stringify(cleanResult),
      nowIso,
      nowIso,
      params.jobId
    );

    const updated = db.prepare('SELECT * FROM durable_jobs WHERE job_id = ?').get(params.jobId) as any;
    const newEvRow = db.prepare('SELECT COUNT(*) AS c FROM job_evidence_ledger WHERE job_id = ?').get(params.jobId) as { c: number };
    return {
      ok: true,
      job: rowToJob(updated, { evidenceCount: Number(newEvRow?.c || 0) }),
      verification
    };
  });
}

export function resumeDurableJob(params: {
  jobId: string;
  actor: string;
  reason?: string;
  ttlMs?: number;
  holderPrincipalId?: string;
  forceTakeover?: boolean;
}):
  | {
      ok: true;
      idempotent: boolean;
      alreadyCompleted: boolean;
      job: DurableJobRecord;
      checkpoint: JobCheckpointRecord | null;
    }
  | {
      ok: false;
      status: number;
      code: string;
      failureCategory: TypedFailureCategory;
      error: string;
      job?: DurableJobRecord | null;
    } {
  // First sweep stale leases so expired active jobs become cleanly recoverable
  detectAndMarkStaleJobs({ actor: 'system:resume-preflight' });

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const ttlMs = Math.min(24 * 60 * 60 * 1000, Math.max(100, Number(params.ttlMs) || DEFAULT_LEASE_TTL_MS));
  const holder = params.holderPrincipalId || params.actor;
  const cleanReason = sanitizeSummary(params.reason || 'Resumed from latest valid checkpoint', 400);

  return withTransaction(db => {
    const row = db.prepare('SELECT * FROM durable_jobs WHERE job_id = ?').get(params.jobId) as any;
    if (!row) {
      return {
        ok: false,
        status: 404,
        code: 'JOB_NOT_FOUND',
        failureCategory: 'VALIDATION_FAILURE',
        error: `Durable job '${params.jobId}' not found.`
      };
    }

    const validCpRow = db
      .prepare('SELECT * FROM job_checkpoints WHERE job_id = ? AND valid = 1 ORDER BY step_index DESC, created_at DESC LIMIT 1')
      .get(params.jobId) as any;
    const latestValidCheckpoint = validCpRow ? rowToCheckpoint(validCpRow) : null;

    // 1. Idempotent resume if already completed and verified
    if (row.status === 'completed' && Number(row.verified) === 1) {
      appendEvidenceInDb(db, {
        jobId: params.jobId,
        sessionId: row.session_id || null,
        actor: params.actor,
        action: 'resume_idempotent_noop',
        inputSummary: { reason: cleanReason },
        outputSummary: 'Job already completed and verified; idempotent resume returned without re-execution.',
        checkpointId: row.latest_checkpoint_id || latestValidCheckpoint?.checkpointId || null,
        stateTransition: 'completed->completed'
      });
      const evRow = db.prepare('SELECT COUNT(*) AS c FROM job_evidence_ledger WHERE job_id = ?').get(params.jobId) as { c: number };
      return {
        ok: true,
        idempotent: true,
        alreadyCompleted: true,
        job: rowToJob(row, { evidenceCount: Number(evRow?.c || 0), latestCheckpoint: latestValidCheckpoint }),
        checkpoint: latestValidCheckpoint
      };
    }

    // 2. Cancelled jobs cannot be resumed
    if (row.status === 'cancelled') {
      const reasonMsg = row.non_resumable_reason || 'Cancelled jobs are terminal and cannot be resumed.';
      return {
        ok: false,
        status: 409,
        code: 'JOB_NON_RESUMABLE',
        failureCategory: 'VALIDATION_FAILURE',
        error: reasonMsg,
        job: rowToJob(row)
      };
    }

    // 3. Check retry exhaustion if resuming a failed job without valid checkpoint or marked RETRY_EXHAUSTED
    if (row.failure_category === 'RETRY_EXHAUSTED' || Number(row.retry_count || 0) > Number(row.max_retries ?? 1)) {
      const msg = row.non_resumable_reason || 'Retry budget exhausted; job cannot be safely resumed.';
      return {
        ok: false,
        status: 409,
        code: 'RETRY_EXHAUSTED',
        failureCategory: 'RETRY_EXHAUSTED',
        error: msg,
        job: rowToJob(row)
      };
    }

    // 4. Stale/invalidated checkpoint check
    const totalCpRow = db
      .prepare('SELECT COUNT(*) AS c FROM job_checkpoints WHERE job_id = ?')
      .get(params.jobId) as { c: number };
    const totalCpCount = Number(totalCpRow?.c || 0);
    if (totalCpCount > 0 && !latestValidCheckpoint) {
      const errMsg = row.non_resumable_reason || 'All recorded checkpoints for this job are stale or invalidated.';
      db.prepare(
        `UPDATE durable_jobs
         SET resumable = 0,
             non_resumable_reason = ?,
             failure_category = 'STALE_CHECKPOINT',
             failure_message = ?,
             updated_at = ?
         WHERE job_id = ?`
      ).run(errMsg, errMsg, nowIso, params.jobId);

      appendEvidenceInDb(db, {
        jobId: params.jobId,
        sessionId: row.session_id || null,
        actor: params.actor,
        action: 'resume_denied_stale_checkpoint',
        inputSummary: { totalCheckpoints: totalCpCount },
        outputSummary: errMsg,
        stateTransition: `${row.status}->${row.status}`,
        errorDetails: errMsg
      });

      const refreshed = db.prepare('SELECT * FROM durable_jobs WHERE job_id = ?').get(params.jobId) as any;
      return {
        ok: false,
        status: 409,
        code: 'STALE_CHECKPOINT',
        failureCategory: 'STALE_CHECKPOINT',
        error: errMsg,
        job: rowToJob(refreshed)
      };
    }

    // 5. Reject if actively leased & running by another holder without takeover
    const expMs = row.lease_expires_at ? Date.parse(String(row.lease_expires_at)) : 0;
    if (
      row.lease_status === 'active' &&
      expMs > nowMs &&
      ['running', 'leased', 'retrying'].includes(row.status) &&
      row.lease_holder !== holder &&
      !params.forceTakeover
    ) {
      const errMsg = `Job is actively running under unexpired lease held by '${row.lease_holder}' (fencingToken=${row.fencing_token}).`;
      appendEvidenceInDb(db, {
        jobId: params.jobId,
        sessionId: row.session_id || null,
        actor: params.actor,
        action: 'resume_denied_lease_conflict',
        inputSummary: { currentHolder: row.lease_holder, requestedBy: holder },
        outputSummary: errMsg,
        stateTransition: `${row.status}->${row.status}`,
        errorDetails: errMsg
      });
      return {
        ok: false,
        status: 409,
        code: 'LEASE_CONFLICT',
        failureCategory: 'LEASE_CONFLICT',
        error: errMsg,
        job: rowToJob(row)
      };
    }

    // 6. Explicitly marked non-resumable with no valid checkpoint
    if (Number(row.resumable) === 0 && !latestValidCheckpoint && row.status === 'failed') {
      const errMsg = row.non_resumable_reason || 'Job is marked non-resumable.';
      return {
        ok: false,
        status: 409,
        code: 'JOB_NON_RESUMABLE',
        failureCategory: (row.failure_category as TypedFailureCategory) || 'VALIDATION_FAILURE',
        error: errMsg,
        job: rowToJob(row)
      };
    }

    // Acquire fresh fenced lease and transition to running
    const fencingToken = allocateDurableFencingToken(db);
    const expiresAtIso = new Date(nowMs + ttlMs).toISOString();
    const prevStatus = String(row.status);

    db.prepare(
      `UPDATE durable_jobs
       SET status = 'running',
           lease_holder = ?,
           fencing_token = ?,
           lease_acquired_at = ?,
           lease_expires_at = ?,
           heartbeat_at = ?,
           lease_status = 'active',
           failure_category = NULL,
           failure_message = NULL,
           non_resumable_reason = NULL,
           resumable = 1,
           started_at = COALESCE(started_at, ?),
           updated_at = ?
       WHERE job_id = ?`
    ).run(holder, fencingToken, nowIso, expiresAtIso, nowIso, nowIso, nowIso, params.jobId);

    appendEvidenceInDb(db, {
      jobId: params.jobId,
      sessionId: row.session_id || null,
      actor: params.actor,
      action: 'job_resumed',
      inputSummary: {
        reason: cleanReason,
        fromStatus: prevStatus,
        checkpointId: latestValidCheckpoint?.checkpointId || null,
        stepIndex: latestValidCheckpoint?.stepIndex ?? 0
      },
      outputSummary: latestValidCheckpoint
        ? `Resumed from checkpoint ${latestValidCheckpoint.checkpointId} (step ${latestValidCheckpoint.stepIndex}: ${latestValidCheckpoint.stepName}) with fencingToken=#${fencingToken}`
        : `Resumed from initial step with fencingToken=#${fencingToken}`,
      checkpointId: latestValidCheckpoint?.checkpointId || null,
      stateTransition: `${prevStatus}->running`
    });

    const updated = db.prepare('SELECT * FROM durable_jobs WHERE job_id = ?').get(params.jobId) as any;
    const evRow = db.prepare('SELECT COUNT(*) AS c FROM job_evidence_ledger WHERE job_id = ?').get(params.jobId) as { c: number };
    return {
      ok: true,
      idempotent: false,
      alreadyCompleted: false,
      job: rowToJob(updated, { evidenceCount: Number(evRow?.c || 0), latestCheckpoint: latestValidCheckpoint }),
      checkpoint: latestValidCheckpoint
    };
  });
}

export function retryDurableJob(params: {
  jobId: string;
  actor: string;
  reason?: string;
  ttlMs?: number;
  holderPrincipalId?: string;
}):
  | { ok: true; job: DurableJobRecord; attempt: number; fencingToken: number }
  | { ok: false; status: number; code: string; failureCategory: TypedFailureCategory; error: string; job?: DurableJobRecord | null } {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const ttlMs = Math.min(24 * 60 * 60 * 1000, Math.max(100, Number(params.ttlMs) || DEFAULT_LEASE_TTL_MS));
  const holder = params.holderPrincipalId || params.actor;
  const cleanReason = sanitizeSummary(params.reason || 'Retried by controller', 400);

  return withTransaction(db => {
    const row = db.prepare('SELECT * FROM durable_jobs WHERE job_id = ?').get(params.jobId) as any;
    if (!row) {
      return {
        ok: false,
        status: 404,
        code: 'JOB_NOT_FOUND',
        failureCategory: 'VALIDATION_FAILURE',
        error: `Durable job '${params.jobId}' not found.`
      };
    }

    if (!['failed', 'stale', 'paused'].includes(row.status)) {
      return {
        ok: false,
        status: 409,
        code: 'INVALID_STATE_TRANSITION',
        failureCategory: 'VALIDATION_FAILURE',
        error: `Cannot retry job from '${row.status}' state. Expected 'failed', 'stale', or 'paused'.`,
        job: rowToJob(row)
      };
    }

    const currentRetry = Number(row.retry_count || 0);
    const maxRetries = Number(row.max_retries ?? 1);
    if (currentRetry >= maxRetries) {
      const msg = `Retry budget exhausted (${currentRetry}/${maxRetries} retries already consumed).`;
      db.prepare(
        `UPDATE durable_jobs
         SET status = 'failed',
             failure_category = 'RETRY_EXHAUSTED',
             failure_message = ?,
             resumable = 0,
             non_resumable_reason = ?,
             updated_at = ?
         WHERE job_id = ?`
      ).run(msg, msg, nowIso, params.jobId);

      appendEvidenceInDb(db, {
        jobId: params.jobId,
        sessionId: row.session_id || null,
        actor: params.actor,
        action: 'retry_exhausted',
        inputSummary: { retryCount: currentRetry, maxRetries, reason: cleanReason },
        outputSummary: msg,
        checkpointId: row.latest_checkpoint_id || null,
        stateTransition: `${row.status}->failed`,
        errorDetails: msg
      });

      const refreshed = db.prepare('SELECT * FROM durable_jobs WHERE job_id = ?').get(params.jobId) as any;
      return {
        ok: false,
        status: 409,
        code: 'RETRY_EXHAUSTED',
        failureCategory: 'RETRY_EXHAUSTED',
        error: msg,
        job: rowToJob(refreshed)
      };
    }

    const nextRetry = currentRetry + 1;
    const fencingToken = allocateDurableFencingToken(db);
    const expiresAtIso = new Date(nowMs + ttlMs).toISOString();
    const prevStatus = String(row.status);

    db.prepare(
      `UPDATE durable_jobs
       SET status = 'retrying',
           retry_count = ?,
           lease_holder = ?,
           fencing_token = ?,
           lease_acquired_at = ?,
           lease_expires_at = ?,
           heartbeat_at = ?,
           lease_status = 'active',
           failure_category = NULL,
           failure_message = NULL,
           verified = 0,
           completed_at = NULL,
           resumable = 1,
           non_resumable_reason = NULL,
           updated_at = ?
       WHERE job_id = ?`
    ).run(nextRetry, holder, fencingToken, nowIso, expiresAtIso, nowIso, nowIso, params.jobId);

    appendEvidenceInDb(db, {
      jobId: params.jobId,
      sessionId: row.session_id || null,
      actor: params.actor,
      action: 'job_retried',
      inputSummary: { attempt: nextRetry, maxRetries, reason: cleanReason },
      outputSummary: `Retry scheduled (attempt ${nextRetry}/${maxRetries}, fencingToken=#${fencingToken})`,
      checkpointId: row.latest_checkpoint_id || null,
      stateTransition: `${prevStatus}->retrying`
    });

    const updated = db.prepare('SELECT * FROM durable_jobs WHERE job_id = ?').get(params.jobId) as any;
    const evRow = db.prepare('SELECT COUNT(*) AS c FROM job_evidence_ledger WHERE job_id = ?').get(params.jobId) as { c: number };
    return {
      ok: true,
      job: rowToJob(updated, { evidenceCount: Number(evRow?.c || 0) }),
      attempt: nextRetry,
      fencingToken
    };
  });
}

export function cancelDurableJob(params: {
  jobId: string;
  actor: string;
  reason?: string;
}):
  | { ok: true; idempotent: boolean; job: DurableJobRecord }
  | { ok: false; status: number; code: string; failureCategory: TypedFailureCategory; error: string } {
  const nowIso = new Date().toISOString();
  const reason = sanitizeSummary(params.reason || 'Cancelled safely by controller', 400);

  return withTransaction(db => {
    const row = db.prepare('SELECT * FROM durable_jobs WHERE job_id = ?').get(params.jobId) as any;
    if (!row) {
      return {
        ok: false,
        status: 404,
        code: 'JOB_NOT_FOUND',
        failureCategory: 'VALIDATION_FAILURE',
        error: `Durable job '${params.jobId}' not found.`
      };
    }

    if (row.status === 'completed') {
      return {
        ok: false,
        status: 409,
        code: 'JOB_ALREADY_COMPLETED',
        failureCategory: 'VALIDATION_FAILURE',
        error: 'Completed verified job cannot be cancelled.'
      };
    }

    if (row.status === 'cancelled') {
      const evRow = db.prepare('SELECT COUNT(*) AS c FROM job_evidence_ledger WHERE job_id = ?').get(params.jobId) as { c: number };
      return { ok: true, idempotent: true, job: rowToJob(row, { evidenceCount: Number(evRow?.c || 0) }) };
    }

    const prevStatus = String(row.status);
    db.prepare(
      `UPDATE durable_jobs
       SET status = 'cancelled',
           lease_status = CASE WHEN lease_status = 'active' THEN 'released' ELSE lease_status END,
           resumable = 0,
           non_resumable_reason = ?,
           completed_at = COALESCE(completed_at, ?),
           updated_at = ?
       WHERE job_id = ?`
    ).run(`Cancelled by ${params.actor}: ${reason}`, nowIso, nowIso, params.jobId);

    appendEvidenceInDb(db, {
      jobId: params.jobId,
      sessionId: row.session_id || null,
      actor: params.actor,
      action: 'job_cancelled',
      inputSummary: { reason, previousStatus: prevStatus },
      outputSummary: `Job safely cancelled by ${params.actor}: ${reason}`,
      checkpointId: row.latest_checkpoint_id || null,
      stateTransition: `${prevStatus}->cancelled`
    });

    const updated = db.prepare('SELECT * FROM durable_jobs WHERE job_id = ?').get(params.jobId) as any;
    const evRow = db.prepare('SELECT COUNT(*) AS c FROM job_evidence_ledger WHERE job_id = ?').get(params.jobId) as { c: number };
    return {
      ok: true,
      idempotent: false,
      job: rowToJob(updated, { evidenceCount: Number(evRow?.c || 0) })
    };
  });
}

export function listDurableJobs(filter?: {
  status?: string;
  sessionId?: string;
  source?: string;
  resumable?: boolean;
  stale?: boolean;
  q?: string;
  limit?: number;
  offset?: number;
}): { jobs: DurableJobRecord[]; total: number; counts: DurableJobCounts } {
  const db = getDb();
  const allRows = db.prepare('SELECT * FROM durable_jobs ORDER BY updated_at DESC, created_at DESC').all() as any[];

  const counts: DurableJobCounts = {
    total: allRows.length,
    active: 0,
    queued: 0,
    leased: 0,
    running: 0,
    paused: 0,
    waitingForApproval: 0,
    retrying: 0,
    stale: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
    resumable: 0
  };

  for (const r of allRows) {
    if (r.status === 'queued') counts.queued++;
    else if (r.status === 'leased') { counts.leased++; counts.active++; }
    else if (r.status === 'running') { counts.running++; counts.active++; }
    else if (r.status === 'paused') { counts.paused++; counts.active++; }
    else if (r.status === 'waiting_for_approval') { counts.waitingForApproval++; counts.active++; }
    else if (r.status === 'retrying') { counts.retrying++; counts.active++; }
    else if (r.status === 'stale') counts.stale++;
    else if (r.status === 'completed') counts.completed++;
    else if (r.status === 'failed') counts.failed++;
    else if (r.status === 'cancelled') counts.cancelled++;
    if (Number(r.resumable) === 1) counts.resumable++;
  }

  let filtered = allRows;
  if (filter?.status) {
    if (filter.status === 'active') {
      filtered = filtered.filter(r => ['leased', 'running', 'paused', 'waiting_for_approval', 'retrying'].includes(r.status));
    } else {
      filtered = filtered.filter(r => r.status === filter.status);
    }
  }
  if (filter?.sessionId) {
    filtered = filtered.filter(r => r.session_id === filter.sessionId);
  }
  if (filter?.source) {
    filtered = filtered.filter(r => r.source === filter.source);
  }
  if (filter?.resumable !== undefined) {
    const want = filter.resumable ? 1 : 0;
    filtered = filtered.filter(r => Number(r.resumable) === want);
  }
  if (filter?.stale === true) {
    filtered = filtered.filter(r => r.status === 'stale' || r.lease_status === 'expired');
  }
  if (filter?.q && filter.q.trim()) {
    const q = filter.q.trim().toLowerCase();
    filtered = filtered.filter(
      r =>
        String(r.job_id).toLowerCase().includes(q) ||
        String(r.title).toLowerCase().includes(q) ||
        String(r.owner).toLowerCase().includes(q) ||
        String(r.target).toLowerCase().includes(q) ||
        String(r.failure_category || '').toLowerCase().includes(q) ||
        String(r.failure_message || '').toLowerCase().includes(q)
    );
  }

  const total = filtered.length;
  const limit = Math.min(200, Math.max(1, Number(filter?.limit) || 100));
  const offset = Math.max(0, Number(filter?.offset) || 0);
  const sliced = filtered.slice(offset, offset + limit);

  const evCountsStmt = db.prepare('SELECT COUNT(*) AS c FROM job_evidence_ledger WHERE job_id = ?');
  const cpStmt = db.prepare('SELECT * FROM job_checkpoints WHERE checkpoint_id = ?');

  const jobs = sliced.map(row => {
    const evRow = evCountsStmt.get(row.job_id) as { c: number } | undefined;
    const cpRow = row.latest_checkpoint_id ? (cpStmt.get(row.latest_checkpoint_id) as any) : null;
    return rowToJob(row, {
      evidenceCount: Number(evRow?.c || 0),
      latestCheckpoint: cpRow ? rowToCheckpoint(cpRow) : null
    });
  });

  return { jobs, total, counts };
}

export function queryJobEvidence(filter?: {
  jobId?: string;
  sessionId?: string;
  actor?: string;
  action?: string;
  q?: string;
  limit?: number;
  offset?: number;
}): { items: JobEvidenceEntry[]; total: number } {
  const db = getDb();
  const where: string[] = [];
  const params: any[] = [];

  if (filter?.jobId) {
    where.push('job_id = ?');
    params.push(filter.jobId);
  }
  if (filter?.sessionId) {
    where.push('session_id = ?');
    params.push(filter.sessionId);
  }
  if (filter?.actor) {
    where.push('actor = ?');
    params.push(filter.actor);
  }
  if (filter?.action) {
    where.push('action = ?');
    params.push(filter.action);
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const orderSql = filter?.jobId ? 'ORDER BY seq ASC' : 'ORDER BY timestamp DESC, seq DESC';
  const rows = db.prepare(`SELECT * FROM job_evidence_ledger ${whereSql} ${orderSql}`).all(...params) as any[];

  let items = rows.map(rowToEvidence);
  if (filter?.q && filter.q.trim()) {
    const q = filter.q.trim().toLowerCase();
    items = items.filter(
      ev =>
        ev.jobId.toLowerCase().includes(q) ||
        ev.actor.toLowerCase().includes(q) ||
        ev.action.toLowerCase().includes(q) ||
        ev.inputSummary.toLowerCase().includes(q) ||
        ev.outputSummary.toLowerCase().includes(q) ||
        String(ev.errorDetails || '').toLowerCase().includes(q)
    );
  }

  const total = items.length;
  const limit = Math.min(500, Math.max(1, Number(filter?.limit) || 100));
  const offset = Math.max(0, Number(filter?.offset) || 0);
  return {
    items: items.slice(offset, offset + limit),
    total
  };
}
