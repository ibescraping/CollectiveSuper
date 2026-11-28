import crypto from 'crypto';
import { getDb, withTransaction } from '../sef/persistence.ts';
import { deepRedactObject, redactSensitiveString } from '../sef/observability.ts';
import { readWorkspaceSourceFile } from '../geminiChiefEngineer.ts';
import { extractAstSkeleton } from '../sef/projectIntelligence.ts';
import {
  acquireJobLease,
  appendJobEvidence,
  cancelDurableJob,
  createJobCheckpoint,
  createOrSyncDurableJob,
  detectAndMarkStaleJobs,
  DurableJobStatus,
  failDurableJob,
  getDurableJob,
  queryJobEvidence,
  releaseStuckJobLease,
  renewJobHeartbeat,
  resumeDurableJob,
  retryDurableJob
} from '../durableExecution.ts';
import {
  ChiefId,
  COUNCIL_ALLOWED_TRANSITIONS,
  CouncilPatchRecord,
  CouncilPlan,
  CouncilStateTransition,
  CouncilTaskRecord,
  CouncilTaskState,
  DebateSummary,
  PatchPlanInput
} from './councilTypes.ts';
import {
  ensureCouncilChiefsInitialized,
  listCouncilMessages,
  postCouncilMessage,
  updateChiefActivity
} from './councilBus.ts';
import {
  applyAndPromotePatch,
  auditPatch,
  compilePatchPlan,
  getCouncilPatch,
  listPatchesForTask,
  rollbackPatch,
  verifyPatch
} from './patchCompiler.ts';
import { emitCouncilEvent, getCouncilPreviewStatus } from './councilPreview.ts';

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function rowToTask(row: any): CouncilTaskRecord {
  const data = safeParseJson<Record<string, any>>(row.data_json, {});
  return {
    taskId: String(row.task_id),
    goal: String(row.goal),
    targetScope: safeParseJson<string[]>(row.target_scope, []),
    ownerChief: row.owner_chief as ChiefId,
    lastActorChief: row.last_actor_chief as ChiefId,
    state: row.state as CouncilTaskState,
    leaseHolder: row.lease_holder ? String(row.lease_holder) : null,
    fencingToken: Number(row.fencing_token || 0),
    leaseExpiresAt: row.lease_expires_at ? String(row.lease_expires_at) : null,
    currentPatchId: row.current_patch_id ? String(row.current_patch_id) : null,
    highRisk: Number(row.high_risk) === 1,
    verificationStatus: (row.verification_status || 'pending') as CouncilTaskRecord['verificationStatus'],
    checkpointStep: Number(row.checkpoint_step || 0),
    plan: data.plan || null,
    patchPlanInput: data.patchPlanInput || null,
    debate: data.debate || {
      status: 'pending',
      agreementScore: 0,
      bestArgumentFor: 'Pending Builder & Auditor evidence.',
      bestArgumentAgainst: 'Pending adversarial audit.',
      contradictions: [],
      recommendation: 'CONTINUE',
      evidenceRefs: [],
      decidedBy: null,
      decidedAt: null
    },
    contradictions: Array.isArray(data.contradictions) ? data.contradictions : [],
    stateTransitions: Array.isArray(data.stateTransitions) ? data.stateTransitions : [],
    evidenceRefs: Array.isArray(data.evidenceRefs) ? data.evidenceRefs : [],
    failureReason: data.failureReason || null,
    failureCategory: data.failureCategory || null,
    recoveryCount: Number(data.recoveryCount || 0),
    createdBy: String(data.createdBy || 'operator'),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    completedAt: row.completed_at ? String(row.completed_at) : null
  };
}

function mapCouncilStateToDurableStatus(state: CouncilTaskState): DurableJobStatus {
  switch (state) {
    case 'queued':
      return 'queued';
    case 'leased':
      return 'leased';
    case 'planning':
    case 'patching':
    case 'reviewing':
    case 'verifying':
    case 'resumed':
      return 'running';
    case 'waiting_for_input':
      return 'waiting_for_approval';
    case 'blocked':
      return 'paused';
    case 'completed':
      return 'completed';
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
  }
}

function persistTaskUpdate(
  taskId: string,
  updater: (cur: CouncilTaskRecord) => {
    state?: CouncilTaskState;
    ownerChief?: ChiefId;
    lastActorChief?: ChiefId;
    leaseHolder?: string | null;
    fencingToken?: number;
    leaseExpiresAt?: string | null;
    currentPatchId?: string | null;
    highRisk?: boolean;
    verificationStatus?: CouncilTaskRecord['verificationStatus'];
    checkpointStep?: number;
    completedAt?: string | null;
    plan?: CouncilPlan | null;
    patchPlanInput?: PatchPlanInput | null;
    debate?: DebateSummary;
    contradictions?: string[];
    transition?: CouncilStateTransition;
    addEvidenceRefs?: string[];
    failureReason?: string | null;
    failureCategory?: string | null;
    recoveryCount?: number;
  }
): CouncilTaskRecord {
  const now = new Date().toISOString();
  return withTransaction(db => {
    const row = db.prepare('SELECT * FROM council_tasks WHERE task_id = ?').get(taskId) as any;
    if (!row) {
      throw new Error(`Council task '${taskId}' not found.`);
    }
    const cur = rowToTask(row);
    const patch = updater(cur);

    const nextState = patch.state ?? cur.state;
    const transitions = patch.transition
      ? [...cur.stateTransitions, patch.transition]
      : cur.stateTransitions;
    const evidenceRefs = patch.addEvidenceRefs
      ? Array.from(new Set([...cur.evidenceRefs, ...patch.addEvidenceRefs]))
      : cur.evidenceRefs;

    const nextData = {
      plan: patch.plan !== undefined ? patch.plan : cur.plan,
      patchPlanInput: patch.patchPlanInput !== undefined ? patch.patchPlanInput : cur.patchPlanInput,
      debate: patch.debate !== undefined ? patch.debate : cur.debate,
      contradictions: patch.contradictions !== undefined ? patch.contradictions : cur.contradictions,
      stateTransitions: transitions,
      evidenceRefs,
      failureReason: patch.failureReason !== undefined ? patch.failureReason : cur.failureReason,
      failureCategory: patch.failureCategory !== undefined ? patch.failureCategory : cur.failureCategory,
      recoveryCount: patch.recoveryCount !== undefined ? patch.recoveryCount : cur.recoveryCount,
      createdBy: cur.createdBy
    };

    db.prepare(
      `UPDATE council_tasks
       SET owner_chief = ?,
           last_actor_chief = ?,
           state = ?,
           lease_holder = ?,
           fencing_token = ?,
           lease_expires_at = ?,
           current_patch_id = ?,
           high_risk = ?,
           verification_status = ?,
           checkpoint_step = ?,
           completed_at = ?,
           updated_at = ?,
           data_json = ?
       WHERE task_id = ?`
    ).run(
      patch.ownerChief ?? cur.ownerChief,
      patch.lastActorChief ?? cur.lastActorChief,
      nextState,
      patch.leaseHolder !== undefined ? patch.leaseHolder : cur.leaseHolder,
      patch.fencingToken !== undefined ? patch.fencingToken : cur.fencingToken,
      patch.leaseExpiresAt !== undefined ? patch.leaseExpiresAt : cur.leaseExpiresAt,
      patch.currentPatchId !== undefined ? patch.currentPatchId : cur.currentPatchId,
      (patch.highRisk !== undefined ? patch.highRisk : cur.highRisk) ? 1 : 0,
      patch.verificationStatus ?? cur.verificationStatus,
      patch.checkpointStep !== undefined ? patch.checkpointStep : cur.checkpointStep,
      patch.completedAt !== undefined ? patch.completedAt : cur.completedAt,
      now,
      JSON.stringify(deepRedactObject(nextData)),
      taskId
    );

    const updatedRow = db.prepare('SELECT * FROM council_tasks WHERE task_id = ?').get(taskId) as any;
    return rowToTask(updatedRow);
  });
}

function transitionCouncilTask(params: {
  taskId: string;
  to: CouncilTaskState;
  actor: ChiefId;
  reason: string;
  ownerChief?: ChiefId;
  checkpointStep?: number;
  extra?: Partial<{
    currentPatchId: string | null;
    highRisk: boolean;
    verificationStatus: CouncilTaskRecord['verificationStatus'];
    completedAt: string | null;
    plan: CouncilPlan | null;
    debate: DebateSummary;
    contradictions: string[];
    failureReason: string | null;
    failureCategory: string | null;
  }>;
}): { ok: true; task: CouncilTaskRecord } | { ok: false; status: number; code: string; error: string } {
  const existing = getCouncilTask(params.taskId);
  if (!existing) {
    return { ok: false, status: 404, code: 'TASK_NOT_FOUND', error: `Council task '${params.taskId}' not found.` };
  }
  if (existing.state !== params.to) {
    const allowed = COUNCIL_ALLOWED_TRANSITIONS[existing.state] || [];
    if (!allowed.includes(params.to)) {
      return {
        ok: false,
        status: 409,
        code: 'INVALID_STATE_TRANSITION',
        error: `Council task cannot transition '${existing.state}' -> '${params.to}'.`
      };
    }
  }

  const ts = new Date().toISOString();
  const updated = persistTaskUpdate(params.taskId, cur => ({
    state: params.to,
    ownerChief: params.ownerChief ?? cur.ownerChief,
    lastActorChief: params.actor,
    checkpointStep: params.checkpointStep ?? cur.checkpointStep,
    ...params.extra,
    transition: {
      from: cur.state,
      to: params.to,
      actor: params.actor,
      reason: redactSensitiveString(params.reason).sanitized,
      timestamp: ts
    }
  }));

  createOrSyncDurableJob({
    jobId: params.taskId,
    source: 'worker-action',
    owner: updated.ownerChief,
    target: updated.targetScope.join(', ') || 'council-workspace',
    title: updated.goal,
    status: mapCouncilStateToDurableStatus(params.to),
    actor: params.actor,
    skipInitialEvidence: true,
    metadata: { councilMode: true, lastActorChief: params.actor, checkpointStep: updated.checkpointStep }
  });

  emitCouncilEvent({
    type: 'task_state',
    taskId: params.taskId,
    actorChief: params.actor,
    lane: 'control',
    summary: `State ${existing.state} -> ${params.to} (owner: ${updated.ownerChief})`,
    payload: { from: existing.state, to: params.to, ownerChief: updated.ownerChief, checkpointStep: updated.checkpointStep }
  });

  return { ok: true, task: updated };
}

export function getCouncilTask(taskId: string): CouncilTaskRecord | null {
  ensureCouncilChiefsInitialized();
  const db = getDb();
  const row = db.prepare('SELECT * FROM council_tasks WHERE task_id = ?').get(taskId) as any;
  return row ? rowToTask(row) : null;
}

export function attachSynthesizedPatchPlan(
  taskId: string,
  patchPlanInput: PatchPlanInput,
  evidenceRef?: string
): CouncilTaskRecord | null {
  const existing = getCouncilTask(taskId);
  if (!existing) return null;
  const resetToPlanning = existing.state === 'waiting_for_input';
  return persistTaskUpdate(taskId, () => ({
    patchPlanInput,
    lastActorChief: 'planner-chief',
    ...(resetToPlanning
      ? {
          state: 'planning' as CouncilTaskState,
          ownerChief: 'builder-chief' as ChiefId,
          failureReason: null,
          failureCategory: null,
          transition: {
            from: 'waiting_for_input',
            to: 'planning',
            actor: 'planner-chief',
            reason: 'Attached grounded PatchPlanInput from AI Chief synthesizer',
            timestamp: new Date().toISOString()
          }
        }
      : {}),
    ...(evidenceRef ? { addEvidenceRefs: [evidenceRef] } : {})
  }));
}

export function getCouncilTaskBundle(taskId: string): {
  task: CouncilTaskRecord;
  durableJob: ReturnType<typeof getDurableJob>;
  patches: CouncilPatchRecord[];
  messages: ReturnType<typeof listCouncilMessages>['items'];
  evidence: ReturnType<typeof queryJobEvidence>['items'];
  previewStatus: ReturnType<typeof getCouncilPreviewStatus>;
} | null {
  const task = getCouncilTask(taskId);
  if (!task) return null;
  return {
    task,
    durableJob: getDurableJob(taskId),
    patches: listPatchesForTask(taskId),
    messages: listCouncilMessages({ taskId, limit: 200 }).items,
    evidence: queryJobEvidence({ jobId: taskId, limit: 200 }).items,
    previewStatus: getCouncilPreviewStatus()
  };
}

export function listCouncilTasks(filter?: {
  state?: CouncilTaskState;
  ownerChief?: ChiefId;
  q?: string;
  limit?: number;
  offset?: number;
}): { tasks: CouncilTaskRecord[]; total: number; stateCounts: Record<string, number> } {
  ensureCouncilChiefsInitialized();
  const db = getDb();
  const rows = db.prepare('SELECT * FROM council_tasks ORDER BY updated_at DESC, created_at DESC').all() as any[];
  const all = rows.map(rowToTask);

  const stateCounts: Record<string, number> = {};
  for (const t of all) {
    stateCounts[t.state] = (stateCounts[t.state] || 0) + 1;
  }

  let filtered = all;
  if (filter?.state) {
    filtered = filtered.filter(t => t.state === filter.state);
  }
  if (filter?.ownerChief) {
    filtered = filtered.filter(t => t.ownerChief === filter.ownerChief);
  }
  if (filter?.q && filter.q.trim()) {
    const q = filter.q.trim().toLowerCase();
    filtered = filtered.filter(
      t =>
        t.taskId.toLowerCase().includes(q) ||
        t.goal.toLowerCase().includes(q) ||
        t.targetScope.some(s => s.toLowerCase().includes(q)) ||
        t.ownerChief.toLowerCase().includes(q)
    );
  }

  const total = filtered.length;
  const limit = Math.min(200, Math.max(1, Number(filter?.limit) || 50));
  const offset = Math.max(0, Number(filter?.offset) || 0);
  return {
    tasks: filtered.slice(offset, offset + limit),
    total,
    stateCounts
  };
}

export function createCouncilTask(params: {
  goal: string;
  targetScope: string[];
  patchPlan?: PatchPlanInput | null;
  createdBy?: string;
  maxRetries?: number;
}): { ok: true; task: CouncilTaskRecord } | { ok: false; status: number; code: string; error: string } {
  ensureCouncilChiefsInitialized();
  const goal = String(params.goal || '').trim();
  if (goal.length < 3) {
    return { ok: false, status: 400, code: 'VALIDATION_FAILURE', error: 'Council task goal must be at least 3 characters.' };
  }
  const targetScope = Array.isArray(params.targetScope)
    ? params.targetScope.map(s => String(s).trim()).filter(Boolean)
    : [];
  if (targetScope.length === 0) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_FAILURE',
      error: 'Council task requires at least one targetScope workspace path.'
    };
  }

  const now = new Date().toISOString();
  const taskId = `ctask-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const createdBy = params.createdBy || 'operator';

  const initialDebate: DebateSummary = {
    status: 'pending',
    agreementScore: 0,
    bestArgumentFor: 'Task created; awaiting Planner & Builder proposals.',
    bestArgumentAgainst: 'Unverified until Auditor challenge & Runner verification complete.',
    contradictions: [],
    recommendation: 'CONTINUE',
    evidenceRefs: [],
    decidedBy: null,
    decidedAt: null
  };

  const initialTransition: CouncilStateTransition = {
    from: 'new',
    to: 'queued',
    actor: 'root-chief',
    reason: 'Council task queued and mirrored to durable execution ledger',
    timestamp: now
  };

  // Mirror 1:1 into durable_jobs first so evidence FK/queries exist immediately
  createOrSyncDurableJob({
    jobId: taskId,
    source: 'worker-action',
    owner: 'root-chief',
    target: targetScope.join(', '),
    title: goal,
    status: 'queued',
    maxRetries: params.maxRetries ?? 2,
    actor: createdBy,
    metadata: { councilMode: true, targetScope }
  });

  withTransaction(db => {
    db.prepare(
      `INSERT INTO council_tasks (
        task_id, goal, target_scope, owner_chief, last_actor_chief, state,
        lease_holder, fencing_token, lease_expires_at, current_patch_id,
        high_risk, verification_status, checkpoint_step, created_at, updated_at, completed_at, data_json
      ) VALUES (?, ?, ?, 'root-chief', 'root-chief', 'queued', NULL, 0, NULL, NULL, 0, 'pending', 0, ?, ?, NULL, ?)`
    ).run(
      taskId,
      redactSensitiveString(goal).sanitized,
      JSON.stringify(targetScope),
      now,
      now,
      JSON.stringify(
        deepRedactObject({
          plan: null,
          patchPlanInput: params.patchPlan || null,
          debate: initialDebate,
          contradictions: [],
          stateTransitions: [initialTransition],
          evidenceRefs: [],
          failureReason: null,
          failureCategory: null,
          recoveryCount: 0,
          createdBy
        })
      )
    );
  });

  createJobCheckpoint({
    jobId: taskId,
    stepIndex: 0,
    stepName: 'council_queued',
    actor: 'root-chief',
    stateSnapshot: { state: 'queued', ownerChief: 'root-chief', targetScope },
    partialOutputs: {},
    recoveryNotes: 'Initial task queued prior to lease & planning.'
  });

  const assignMsg = postCouncilMessage({
    taskId,
    senderChief: 'root-chief',
    recipientChief: 'planner-chief',
    intent: 'TASK_ASSIGN',
    constraints: ['Inspect targetScope before planning', 'Verify path containment', 'Define rollback & validation steps'],
    requiredEvidence: ['target file inventory or missing status', 'ordered 6-chief step plan'],
    stateSnapshot: { state: 'queued', targetScope },
    outcome: `Assigned task '${goal}' to Planner Chief for scope & architecture planning.`
  });

  if (assignMsg.ok) {
    persistTaskUpdate(taskId, () => ({ addEvidenceRefs: [assignMsg.message.messageId] }));
  }

  emitCouncilEvent({
    type: 'task_created',
    taskId,
    actorChief: 'root-chief',
    lane: 'control',
    summary: `Queued Council task '${goal}' (${targetScope.join(', ')})`,
    payload: { goal, targetScope, createdBy }
  });

  return { ok: true, task: getCouncilTask(taskId)! };
}

/**
 * Step-checkpointed deterministic local-first multi-chief execution cycle:
 * Step 1: Acquire fenced lease (`leased`)
 * Step 2: Planner Chief inspects real workspace targets & proposes execution plan (`planning`)
 * Step 3: Builder Chief compiles minimal scoped patch with rollback snapshots (`patching`)
 * Step 4: Auditor Chief independently challenges/audits for contradictions & hazards (`reviewing`)
 * Step 5: Runner Chief independently verifies syntax/AST/contracts/optional tsc (`verifying`)
 * Step 6: Root Chief adjudicates evidence-only debate & promotes or holds cleanly (`completed` | `waiting_for_input` | `blocked` | `failed`)
 */
export async function runCouncilCycle(
  taskId: string,
  options?: {
    operatorPrincipalId?: string;
    autoPromote?: boolean;
    operatorApproved?: boolean;
    runTypecheck?: boolean;
    stopAfterStep?: number;
    leaseTtlMs?: number;
    workspaceRoot?: string;
  }
): Promise<
  | { ok: true; bundle: NonNullable<ReturnType<typeof getCouncilTaskBundle>> }
  | { ok: false; status: number; code: string; error: string; bundle?: ReturnType<typeof getCouncilTaskBundle> }
> {
  ensureCouncilChiefsInitialized();
  const initialTask = getCouncilTask(taskId);
  if (!initialTask) {
    return { ok: false, status: 404, code: 'TASK_NOT_FOUND', error: `Council task '${taskId}' not found.` };
  }
  if (initialTask.state === 'completed') {
    return { ok: true, bundle: getCouncilTaskBundle(taskId)! };
  }
  if (initialTask.state === 'cancelled') {
    return {
      ok: false,
      status: 409,
      code: 'TASK_CANCELLED',
      error: 'Cancelled Council task cannot execute.',
      bundle: getCouncilTaskBundle(taskId)
    };
  }
  if (initialTask.state === 'blocked' || initialTask.state === 'failed') {
    return {
      ok: false,
      status: 409,
      code: 'TASK_REQUIRES_RECOVERY',
      error: `Council task is '${initialTask.state}'. Remediate patch or run recovery retry/resume before running.`,
      bundle: getCouncilTaskBundle(taskId)
    };
  }

  const operatorId = options?.operatorPrincipalId || 'operator:root-admin';
  const leaseHolder = `council-coordinator:${operatorId}`;
  const workspaceRoot = options?.workspaceRoot || process.cwd();
  let task = initialTask;

  // STEP 1: Fenced Lease Acquisition
  if (task.checkpointStep < 1 || !task.leaseHolder || task.state === 'queued' || task.state === 'resumed') {
    const leaseRes = acquireJobLease({
      jobId: taskId,
      holderPrincipalId: leaseHolder,
      ttlMs: options?.leaseTtlMs ?? 5 * 60 * 1000,
      forceTakeover: task.state === 'resumed'
    });
    if (!leaseRes.ok) {
      return {
        ok: false,
        status: leaseRes.status,
        code: leaseRes.code,
        error: leaseRes.error,
        bundle: getCouncilTaskBundle(taskId)
      };
    }

    task = persistTaskUpdate(taskId, cur => ({
      state: 'leased',
      ownerChief: 'root-chief',
      lastActorChief: 'root-chief',
      leaseHolder: leaseRes.job.leaseHolder,
      fencingToken: leaseRes.fencingToken,
      leaseExpiresAt: leaseRes.job.leaseExpiresAt,
      checkpointStep: Math.max(cur.checkpointStep, 1),
      transition: {
        from: cur.state,
        to: 'leased',
        actor: 'root-chief',
        reason: `Fenced lease #${leaseRes.fencingToken} acquired`,
        timestamp: new Date().toISOString()
      }
    }));

    createJobCheckpoint({
      jobId: taskId,
      stepIndex: 1,
      stepName: 'lease_acquired',
      actor: 'root-chief',
      stateSnapshot: { state: 'leased', fencingToken: leaseRes.fencingToken },
      partialOutputs: {},
      recoveryNotes: 'Fenced execution lease acquired cleanly.'
    });

    emitCouncilEvent({
      type: 'lease_acquired',
      taskId,
      actorChief: 'root-chief',
      lane: 'control',
      summary: `Acquired fenced lease #${leaseRes.fencingToken} (${leaseHolder})`,
      payload: { fencingToken: leaseRes.fencingToken, leaseHolder }
    });

    if (options?.stopAfterStep === 1) {
      return { ok: true, bundle: getCouncilTaskBundle(taskId)! };
    }
  }

  // STEP 2: Planner Chief Turn
  if (task.checkpointStep < 2 || !task.plan) {
    updateChiefActivity('planner-chief', { status: 'active', currentTaskId: taskId });
    renewJobHeartbeat({ jobId: taskId, holderPrincipalId: leaseHolder, progressNote: 'Planner Chief analyzing scope' });

    const targetDetails: string[] = [];
    const riskIndicators: string[] = [];
    for (const relPath of task.targetScope) {
      const readRes = readWorkspaceSourceFile(relPath, { maxChars: 4000 });
      if (readRes.ok) {
        const skel = /\.(ts|tsx|js|jsx)$/.test(relPath) ? extractAstSkeleton(relPath) : null;
        targetDetails.push(
          `${relPath}: existing (${readRes.lineCount} lines${skel?.ok ? `, exports parsed` : ''})`
        );
      } else if (readRes.code === 'FILE_NOT_FOUND') {
        targetDetails.push(`${relPath}: new target file to create`);
      } else {
        riskIndicators.push(`${relPath}: ${readRes.error}`);
      }
    }

    const plan: CouncilPlan = {
      planId: `cplan-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
      plannedBy: 'planner-chief',
      summary: `Scoped 6-chief governance plan covering ${task.targetScope.join(', ')} (${targetDetails.join('; ')})`,
      targetFiles: task.targetScope,
      steps: [
        { step: 1, actor: 'root-chief', title: 'Acquire fenced lease', status: 'completed' },
        { step: 2, actor: 'planner-chief', title: 'Inspect targets & lock scope constraints', status: 'completed' },
        { step: 3, actor: 'builder-chief', title: 'Compile minimal patch & capture rollback snapshot', status: 'pending' },
        { step: 4, actor: 'auditor-chief', title: 'Independent adversarial audit & contradiction check', status: 'pending' },
        { step: 5, actor: 'runner-chief', title: 'Run deterministic AST/contract/build verification', status: 'pending' },
        { step: 6, actor: 'root-chief', title: 'Evidence adjudication & gated promotion', status: 'pending' }
      ],
      constraints: [
        'Path containment enforced via pathGuard',
        'Builder cannot self-approve patch',
        'Pre-patch rollback SHA-256 snapshot required',
        'Verification proof mandatory before promotion'
      ],
      assumedInvariants: [
        'Target files parse cleanly without syntax errors',
        'Existing registry length & API v1 handler parity remain intact'
      ],
      riskIndicators,
      createdAt: new Date().toISOString()
    };

    const planMsg = postCouncilMessage({
      taskId,
      senderChief: 'planner-chief',
      recipientChief: 'builder-chief',
      intent: 'PLAN_PROPOSE',
      constraints: plan.constraints,
      requiredEvidence: ['minimal diff', 'rollbackNotes', 'validationSteps'],
      stateSnapshot: { planId: plan.planId, targetDetails },
      outcome: plan.summary
    });

    const tr2 = transitionCouncilTask({
      taskId,
      to: 'planning',
      actor: 'planner-chief',
      ownerChief: 'builder-chief',
      checkpointStep: 2,
      reason: 'Planner Chief finalized scoped execution plan',
      extra: { plan }
    });
    updateChiefActivity('planner-chief', { status: 'idle', currentTaskId: null });
    if (!tr2.ok) return { ...tr2, bundle: getCouncilTaskBundle(taskId) };
    task = persistTaskUpdate(taskId, () => ({
      addEvidenceRefs: planMsg.ok ? [planMsg.message.messageId] : []
    }));

    createJobCheckpoint({
      jobId: taskId,
      stepIndex: 2,
      stepName: 'planner_completed',
      actor: 'planner-chief',
      stateSnapshot: { state: 'planning', planId: plan.planId },
      partialOutputs: { targetDetails },
      recoveryNotes: 'Execution plan locked; ready for Builder Chief patch compilation.'
    });

    if (options?.stopAfterStep === 2) {
      return { ok: true, bundle: getCouncilTaskBundle(taskId)! };
    }
  }

  // STEP 3: Builder Chief Turn (Compile staged patch ONLY — never mutates disk here)
  let patch: CouncilPatchRecord | null = task.currentPatchId ? getCouncilPatch(task.currentPatchId) : null;
  if (task.checkpointStep < 3 || !patch || patch.status === 'ROLLED_BACK') {
    updateChiefActivity('builder-chief', { status: 'active', currentTaskId: taskId });
    renewJobHeartbeat({ jobId: taskId, holderPrincipalId: leaseHolder, progressNote: 'Builder Chief compiling staged patch' });

    if (!task.patchPlanInput) {
      const noPlanMsg = 'Builder Chief halted: no structured patchPlan was supplied with this task. Ad hoc disk edits are prohibited.';
      postCouncilMessage({
        taskId,
        senderChief: 'builder-chief',
        recipientChief: 'root-chief',
        intent: 'CLARIFY_REQUEST',
        objection: noPlanMsg,
        stateSnapshot: { state: 'waiting_for_input' }
      });
      transitionCouncilTask({
        taskId,
        to: 'waiting_for_input',
        actor: 'builder-chief',
        ownerChief: 'root-chief',
        reason: noPlanMsg,
        extra: { failureReason: noPlanMsg, failureCategory: 'VALIDATION_FAILURE' }
      });
      updateChiefActivity('builder-chief', { status: 'idle', currentTaskId: null });
      return {
        ok: false,
        status: 400,
        code: 'MISSING_PATCH_PLAN',
        error: noPlanMsg,
        bundle: getCouncilTaskBundle(taskId)
      };
    }

    const compiled = compilePatchPlan({
      taskId,
      authorChief: 'builder-chief',
      plan: task.patchPlanInput,
      workspaceRoot
    });

    if (!compiled.ok) {
      postCouncilMessage({
        taskId,
        senderChief: 'builder-chief',
        recipientChief: 'root-chief',
        intent: 'CLARIFY_REQUEST',
        objection: compiled.error,
        stateSnapshot: { code: compiled.code }
      });
      transitionCouncilTask({
        taskId,
        to: 'blocked',
        actor: 'builder-chief',
        ownerChief: 'recovery-chief',
        reason: `Patch compilation blocked: ${compiled.error}`,
        extra: { failureReason: compiled.error, failureCategory: compiled.code }
      });
      updateChiefActivity('builder-chief', { status: 'blocked', currentTaskId: taskId });
      return {
        ok: false,
        status: compiled.status,
        code: compiled.code,
        error: compiled.error,
        bundle: getCouncilTaskBundle(taskId)
      };
    }

    patch = compiled.patch;
    const submitMsg = postCouncilMessage({
      taskId,
      senderChief: 'builder-chief',
      recipientChief: 'auditor-chief',
      intent: 'PATCH_SUBMIT',
      constraints: ['Inspect diff minimality', 'Check syntax & security invariants', 'Verify no self-approval'],
      requiredEvidence: ['independent AST audit', 'contradiction check'],
      stateSnapshot: {
        patchId: patch.patchId,
        filesChanged: patch.diffSummary.filesChanged,
        linesAdded: patch.diffSummary.totalLinesAdded,
        linesRemoved: patch.diffSummary.totalLinesRemoved,
        highRisk: patch.highRisk
      },
      outcome: `Compiled patch ${patch.patchId}: ${patch.reason}`
    });

    const updatedPlan = task.plan
      ? {
          ...task.plan,
          steps: task.plan.steps.map(s => (s.step === 3 ? { ...s, status: 'completed' as const } : s))
        }
      : null;

    const tr3 = transitionCouncilTask({
      taskId,
      to: 'patching',
      actor: 'builder-chief',
      ownerChief: 'auditor-chief',
      checkpointStep: 3,
      reason: `Compiled staged patch ${patch.patchId}`,
      extra: {
        currentPatchId: patch.patchId,
        highRisk: patch.highRisk,
        plan: updatedPlan
      }
    });
    updateChiefActivity('builder-chief', { status: 'idle', currentTaskId: null });
    if (!tr3.ok) return { ...tr3, bundle: getCouncilTaskBundle(taskId) };
    task = persistTaskUpdate(taskId, () => ({
      addEvidenceRefs: [patch!.patchId, ...(submitMsg.ok ? [submitMsg.message.messageId] : [])]
    }));

    createJobCheckpoint({
      jobId: taskId,
      stepIndex: 3,
      stepName: 'patch_compiled',
      actor: 'builder-chief',
      stateSnapshot: { state: 'patching', patchId: patch.patchId },
      partialOutputs: { diffSummary: patch.diffSummary },
      recoveryNotes: `Patch ${patch.patchId} compiled cleanly and awaits independent Auditor review.`
    });

    if (options?.stopAfterStep === 3) {
      return { ok: true, bundle: getCouncilTaskBundle(taskId)! };
    }
  }

  // STEP 4: Auditor Chief Independent Adversarial Review Turn
  if (task.checkpointStep < 4 || patch.status === 'COMPILED') {
    updateChiefActivity('auditor-chief', { status: 'active', currentTaskId: taskId });
    renewJobHeartbeat({ jobId: taskId, holderPrincipalId: leaseHolder, progressNote: 'Auditor Chief inspecting patch' });

    const auditRes = auditPatch({
      patchId: patch.patchId,
      reviewerChief: 'auditor-chief'
    });
    if (!auditRes.ok) {
      updateChiefActivity('auditor-chief', { status: 'idle', currentTaskId: null });
      return { ...auditRes, bundle: getCouncilTaskBundle(taskId) };
    }
    patch = auditRes.patch;
    const rev = auditRes.decision;

    // Emit durable PRAISE/CHALLENGE or VETO + APPROVE messages so dialogue is inspectable
    if (rev.praises.length > 0) {
      postCouncilMessage({
        taskId,
        senderChief: 'auditor-chief',
        recipientChief: 'builder-chief',
        intent: 'PRAISE',
        outcome: rev.praises.join(' | '),
        stateSnapshot: { patchId: patch.patchId }
      });
    }

    if (rev.decision === 'VETO') {
      const vetoMsg = postCouncilMessage({
        taskId,
        senderChief: 'auditor-chief',
        recipientChief: 'root-chief',
        intent: 'VETO',
        objection: rev.objection || 'Contradiction detected during audit',
        constraints: ['Do NOT promote', 'Remediate patch or discard'],
        stateSnapshot: { patchId: patch.patchId, contradictions: rev.contradictions }
      });

      const blockedDebate: DebateSummary = {
        status: 'vetoed',
        agreementScore: 0.25,
        bestArgumentFor: `Builder Chief proposed scoped patch '${patch.reason}' targeting ${patch.targetFiles.join(', ')}.`,
        bestArgumentAgainst: `Auditor Chief VETOED: ${rev.objection}`,
        contradictions: rev.contradictions,
        recommendation: 'REJECT_AND_REMEDIATE',
        evidenceRefs: Array.from(new Set([...task.evidenceRefs, rev.reviewId, ...(vetoMsg.ok ? [vetoMsg.message.messageId] : [])])),
        decidedBy: 'auditor-chief',
        decidedAt: rev.reviewedAt
      };

      transitionCouncilTask({
        taskId,
        to: 'blocked',
        actor: 'auditor-chief',
        ownerChief: 'recovery-chief',
        checkpointStep: 4,
        reason: `Auditor Chief vetoed patch: ${rev.objection}`,
        extra: {
          debate: blockedDebate,
          contradictions: rev.contradictions,
          failureReason: rev.objection || 'Auditor VETO',
          failureCategory: 'VALIDATION_FAILURE'
        }
      });

      failDurableJob({
        jobId: taskId,
        actor: 'auditor-chief',
        code: 'AUDITOR_VETO',
        message: rev.objection || 'Auditor Chief vetoed patch due to contradictions.',
        failureCategory: 'VALIDATION_FAILURE',
        allowRetry: true
      });

      updateChiefActivity('auditor-chief', { status: 'blocked', currentTaskId: taskId });
      return { ok: true, bundle: getCouncilTaskBundle(taskId)! };
    }

    const approveMsg = postCouncilMessage({
      taskId,
      senderChief: 'auditor-chief',
      recipientChief: 'runner-chief',
      intent: 'APPROVE',
      outcome: rev.evidenceSummary,
      constraints: ['Run full staged verification before any disk promotion'],
      requiredEvidence: ['AST syntax checks', 'security pattern gate', 'contract integrity'],
      stateSnapshot: { patchId: patch.patchId, reviewId: rev.reviewId }
    });

    const updatedPlan = task.plan
      ? {
          ...task.plan,
          steps: task.plan.steps.map(s => (s.step === 4 ? { ...s, status: 'completed' as const } : s))
        }
      : null;

    const tr4 = transitionCouncilTask({
      taskId,
      to: 'reviewing',
      actor: 'auditor-chief',
      ownerChief: 'runner-chief',
      checkpointStep: 4,
      reason: `Auditor Chief approved patch ${patch.patchId}`,
      extra: { plan: updatedPlan }
    });
    updateChiefActivity('auditor-chief', { status: 'idle', currentTaskId: null });
    if (!tr4.ok) return { ...tr4, bundle: getCouncilTaskBundle(taskId) };
    task = persistTaskUpdate(taskId, () => ({
      addEvidenceRefs: [rev.reviewId, ...(approveMsg.ok ? [approveMsg.message.messageId] : [])]
    }));

    createJobCheckpoint({
      jobId: taskId,
      stepIndex: 4,
      stepName: 'auditor_approved',
      actor: 'auditor-chief',
      stateSnapshot: { state: 'reviewing', reviewId: rev.reviewId },
      partialOutputs: { praises: rev.praises },
      recoveryNotes: 'Independent Auditor Chief approval persisted; ready for Runner verification.'
    });

    if (options?.stopAfterStep === 4) {
      return { ok: true, bundle: getCouncilTaskBundle(taskId)! };
    }
  }

  // STEP 5: Runner Chief Verification Turn
  if (task.checkpointStep < 5 || !patch.verificationOutput) {
    updateChiefActivity('runner-chief', { status: 'active', currentTaskId: taskId });
    renewJobHeartbeat({ jobId: taskId, holderPrincipalId: leaseHolder, progressNote: 'Runner Chief verifying patch' });

    const verifyRes = await verifyPatch({
      patchId: patch.patchId,
      verifierChief: 'runner-chief',
      runTypecheck: Boolean(options?.runTypecheck ?? task.patchPlanInput?.runTypecheck),
      workspaceRoot
    });
    if (!verifyRes.ok) {
      updateChiefActivity('runner-chief', { status: 'idle', currentTaskId: null });
      return { ...verifyRes, bundle: getCouncilTaskBundle(taskId) };
    }
    patch = verifyRes.patch;
    const verification = verifyRes.verification;

    const verifyMsg = postCouncilMessage({
      taskId,
      senderChief: 'runner-chief',
      recipientChief: 'root-chief',
      intent: 'VERIFY_RESULT',
      outcome: verification.outputSummary,
      objection: verification.passed ? null : verification.checks.filter(c => !c.passed).map(c => c.details).join(' | '),
      stateSnapshot: { patchId: patch.patchId, passed: verification.passed, checks: verification.checks.length }
    });

    if (!verification.passed) {
      const failText = verification.checks.filter(c => !c.passed).map(c => `${c.checkName}: ${c.details}`).join(' | ');
      const failedDebate: DebateSummary = {
        status: 'failed_verification',
        agreementScore: 0.4,
        bestArgumentFor: 'Auditor found zero policy hazards prior to execution verification.',
        bestArgumentAgainst: `Runner Chief verification FAILED: ${failText}`,
        contradictions: [failText],
        recommendation: 'REJECT_AND_REMEDIATE',
        evidenceRefs: Array.from(new Set([...task.evidenceRefs, ...(verifyMsg.ok ? [verifyMsg.message.messageId] : [])])),
        decidedBy: 'runner-chief',
        decidedAt: verification.verifiedAt
      };

      transitionCouncilTask({
        taskId,
        to: 'failed',
        actor: 'runner-chief',
        ownerChief: 'recovery-chief',
        checkpointStep: 5,
        reason: `Verification failed: ${failText}`,
        extra: {
          verificationStatus: 'failed',
          debate: failedDebate,
          contradictions: [failText],
          failureReason: failText,
          failureCategory: 'VALIDATION_FAILURE'
        }
      });

      failDurableJob({
        jobId: taskId,
        actor: 'runner-chief',
        code: 'VERIFICATION_FAILED',
        message: failText,
        failureCategory: 'VALIDATION_FAILURE',
        allowRetry: true
      });
      updateChiefActivity('runner-chief', { status: 'idle', currentTaskId: null });
      return { ok: true, bundle: getCouncilTaskBundle(taskId)! };
    }

    const updatedPlan = task.plan
      ? {
          ...task.plan,
          steps: task.plan.steps.map(s => (s.step === 5 ? { ...s, status: 'completed' as const } : s))
        }
      : null;

    const tr5 = transitionCouncilTask({
      taskId,
      to: 'verifying',
      actor: 'runner-chief',
      ownerChief: 'root-chief',
      checkpointStep: 5,
      reason: verification.outputSummary,
      extra: { verificationStatus: 'passed', plan: updatedPlan }
    });
    updateChiefActivity('runner-chief', { status: 'idle', currentTaskId: null });
    if (!tr5.ok) return { ...tr5, bundle: getCouncilTaskBundle(taskId) };
    task = persistTaskUpdate(taskId, () => ({
      addEvidenceRefs: verifyMsg.ok ? [verifyMsg.message.messageId] : []
    }));

    createJobCheckpoint({
      jobId: taskId,
      stepIndex: 5,
      stepName: 'runner_verified',
      actor: 'runner-chief',
      stateSnapshot: { state: 'verifying', verificationPassed: true },
      partialOutputs: { outputSummary: verification.outputSummary },
      recoveryNotes: 'Runner Chief verification passed; awaiting Root Chief adjudication & promotion.'
    });

    if (options?.stopAfterStep === 5) {
      return { ok: true, bundle: getCouncilTaskBundle(taskId)! };
    }
  }

  // STEP 6: Root Chief Evidence Adjudication & Gated Promotion
  updateChiefActivity('root-chief', { status: 'active', currentTaskId: taskId });
  const requiresOperatorGate = patch.highRisk && !options?.operatorApproved;
  const latestEvidenceRefs = Array.from(
    new Set([
      ...task.evidenceRefs,
      patch.patchId,
      ...patch.reviewDecisions.map(r => r.reviewId)
    ])
  );

  const debate: DebateSummary = {
    status: requiresOperatorGate ? 'waiting_for_operator' : 'consensus',
    agreementScore: 1,
    bestArgumentFor: `Builder Chief produced minimal scoped diff (+${patch.diffSummary.totalLinesAdded}/-${patch.diffSummary.totalLinesRemoved} lines across ${patch.diffSummary.filesChanged} file(s)); Auditor Chief approved zero security contradictions; Runner Chief verified ${patch.verificationOutput?.checks.length || 0} checks cleanly.`,
    bestArgumentAgainst: patch.highRisk
      ? `High-risk boundary flagged (${patch.riskReasons.join('; ')}). Explicit operator sign-off required before touching workspace.`
      : `Post-apply disk verification remains essential; rollback snapshot retained for deterministic recovery.`,
    contradictions: patch.highRisk ? patch.riskReasons : [],
    recommendation: requiresOperatorGate ? 'HOLD_FOR_OPERATOR_APPROVAL' : 'PROMOTE',
    evidenceRefs: latestEvidenceRefs,
    decidedBy: 'root-chief',
    decidedAt: new Date().toISOString()
  };

  const adjMsg = postCouncilMessage({
    taskId,
    senderChief: 'root-chief',
    recipientChief: 'all-chiefs',
    intent: 'ROOT_ADJUDICATE',
    outcome: `Adjudication complete: ${debate.recommendation}`,
    constraints: patch.highRisk ? ['Hold disk write until explicit operator approval'] : ['Execute atomic promote + post-write verify'],
    stateSnapshot: { patchId: patch.patchId, agreementScore: debate.agreementScore, highRisk: patch.highRisk }
  });

  if (requiresOperatorGate || options?.autoPromote === false) {
    transitionCouncilTask({
      taskId,
      to: 'waiting_for_input',
      actor: 'root-chief',
      ownerChief: 'root-chief',
      checkpointStep: 5,
      reason: requiresOperatorGate
        ? 'High-risk patch held at waiting_for_input for explicit operator approval.'
        : 'Council consensus reached; awaiting explicit promote trigger.',
      extra: {
        debate,
        contradictions: patch.riskReasons
      }
    });
    updateChiefActivity('root-chief', { status: 'idle', currentTaskId: null });
    if (adjMsg.ok) persistTaskUpdate(taskId, () => ({ addEvidenceRefs: [adjMsg.message.messageId] }));
    return { ok: true, bundle: getCouncilTaskBundle(taskId)! };
  }

  const promoteRes = applyAndPromotePatch({
    patchId: patch.patchId,
    actorChief: 'root-chief',
    operatorPrincipalId: operatorId,
    operatorApproved: Boolean(options?.operatorApproved || !patch.highRisk),
    workspaceRoot
  });

  if (!promoteRes.ok) {
    transitionCouncilTask({
      taskId,
      to: 'failed',
      actor: 'root-chief',
      ownerChief: 'recovery-chief',
      reason: promoteRes.error,
      extra: { failureReason: promoteRes.error, failureCategory: promoteRes.code, debate }
    });
    updateChiefActivity('root-chief', { status: 'idle', currentTaskId: null });
    return { ...promoteRes, bundle: getCouncilTaskBundle(taskId) };
  }

  const promMsg = postCouncilMessage({
    taskId,
    senderChief: 'root-chief',
    recipientChief: 'all-chiefs',
    intent: 'PROMOTE',
    outcome: `Promoted patch ${patch.patchId} to workspace (${promoteRes.appliedFiles.join(', ')})`,
    stateSnapshot: { patchId: patch.patchId, appliedFiles: promoteRes.appliedFiles }
  });

  const completedPlan = task.plan
    ? {
        ...task.plan,
        steps: task.plan.steps.map(s => (s.step === 6 ? { ...s, status: 'completed' as const } : s))
      }
    : null;

  const nowDone = new Date().toISOString();
  transitionCouncilTask({
    taskId,
    to: 'completed',
    actor: 'root-chief',
    ownerChief: 'root-chief',
    checkpointStep: 6,
    reason: `Patch ${patch.patchId} applied, verified, and completed.`,
    extra: {
      debate,
      plan: completedPlan,
      completedAt: nowDone,
      failureReason: null,
      failureCategory: null
    }
  });
  if (adjMsg.ok || promMsg.ok) {
    persistTaskUpdate(taskId, () => ({
      addEvidenceRefs: [
        ...(adjMsg.ok ? [adjMsg.message.messageId] : []),
        ...(promMsg.ok ? [promMsg.message.messageId] : [])
      ]
    }));
  }
  updateChiefActivity('root-chief', { status: 'idle', currentTaskId: null });

  return { ok: true, bundle: getCouncilTaskBundle(taskId)! };
}

/**
 * Manual patch compilation endpoint handler wrapped cleanly into the Council task state machine.
 */
export function submitTaskPatch(params: {
  taskId: string;
  authorChief: ChiefId;
  plan: PatchPlanInput;
  workspaceRoot?: string;
}) {
  const task = getCouncilTask(params.taskId);
  if (!task) {
    return { ok: false as const, status: 404, code: 'TASK_NOT_FOUND', error: `Council task '${params.taskId}' not found.` };
  }
  const compiled = compilePatchPlan(params);
  if (!compiled.ok) return compiled;

  postCouncilMessage({
    taskId: params.taskId,
    senderChief: params.authorChief,
    recipientChief: 'auditor-chief',
    intent: 'PATCH_SUBMIT',
    stateSnapshot: { patchId: compiled.patch.patchId, files: compiled.patch.targetFiles },
    outcome: `Submitted patch ${compiled.patch.patchId}`
  });

  const targetState: CouncilTaskState =
    COUNCIL_ALLOWED_TRANSITIONS[task.state]?.includes('patching') ? 'patching' : task.state;

  persistTaskUpdate(params.taskId, cur => ({
    state: targetState,
    lastActorChief: params.authorChief,
    ownerChief: 'auditor-chief',
    currentPatchId: compiled.patch.patchId,
    highRisk: compiled.patch.highRisk,
    checkpointStep: Math.max(cur.checkpointStep, 3),
    addEvidenceRefs: [compiled.patch.patchId]
  }));

  createOrSyncDurableJob({
    jobId: params.taskId,
    source: 'worker-action',
    owner: 'auditor-chief',
    target: compiled.patch.targetFiles.join(', '),
    title: task.goal,
    status: mapCouncilStateToDurableStatus(targetState),
    actor: params.authorChief,
    skipInitialEvidence: true
  });

  return { ok: true as const, patch: compiled.patch, bundle: getCouncilTaskBundle(params.taskId)! };
}

/**
 * Manual review + verification execution by Auditor Chief or Runner Chief on a compiled patch.
 */
export async function reviewCouncilPatch(params: {
  patchId: string;
  reviewerChief: ChiefId;
  decision?: 'APPROVE' | 'VETO' | 'CHALLENGE';
  objection?: string;
  contradictions?: string[];
  runVerification?: boolean;
  runTypecheck?: boolean;
  workspaceRoot?: string;
}) {
  const existing = getCouncilPatch(params.patchId);
  if (!existing) {
    return { ok: false as const, status: 404, code: 'PATCH_NOT_FOUND', error: `Patch '${params.patchId}' not found.` };
  }

  if (params.reviewerChief === 'runner-chief') {
    const ver = await verifyPatch({
      patchId: params.patchId,
      verifierChief: 'runner-chief',
      runTypecheck: params.runTypecheck,
      workspaceRoot: params.workspaceRoot
    });
    if (!ver.ok) return ver;
    postCouncilMessage({
      taskId: existing.taskId,
      senderChief: 'runner-chief',
      recipientChief: 'root-chief',
      intent: 'VERIFY_RESULT',
      outcome: ver.verification.outputSummary,
      objection: ver.verification.passed ? null : 'Verification checks failed'
    });
    persistTaskUpdate(existing.taskId, cur => ({
      verificationStatus: ver.verification.passed ? 'passed' : 'failed',
      checkpointStep: ver.verification.passed ? Math.max(cur.checkpointStep, 5) : cur.checkpointStep
    }));
    return { ok: true as const, patch: ver.patch, verification: ver.verification, bundle: getCouncilTaskBundle(existing.taskId)! };
  }

  const auditRes = auditPatch({
    patchId: params.patchId,
    reviewerChief: params.reviewerChief,
    overrideDecision: params.decision,
    overrideObjection: params.objection,
    overrideContradictions: params.contradictions
  });
  if (!auditRes.ok) return auditRes;

  const rev = auditRes.decision;
  postCouncilMessage({
    taskId: existing.taskId,
    senderChief: params.reviewerChief,
    recipientChief: 'root-chief',
    intent: rev.decision === 'VETO' ? 'VETO' : rev.decision === 'APPROVE' ? 'APPROVE' : 'CHALLENGE',
    outcome: rev.evidenceSummary,
    objection: rev.objection
  });

  if (rev.decision === 'VETO') {
    transitionCouncilTask({
      taskId: existing.taskId,
      to: 'blocked',
      actor: params.reviewerChief,
      ownerChief: 'recovery-chief',
      reason: rev.objection || 'Patch vetoed by reviewer',
      extra: {
        contradictions: rev.contradictions,
        failureReason: rev.objection || 'Vetoed',
        failureCategory: 'VALIDATION_FAILURE'
      }
    });
  } else if (rev.decision === 'APPROVE' && params.runVerification !== false) {
    const ver = await verifyPatch({
      patchId: params.patchId,
      verifierChief: 'runner-chief',
      runTypecheck: params.runTypecheck,
      workspaceRoot: params.workspaceRoot
    });
    if (ver.ok) {
      persistTaskUpdate(existing.taskId, cur => ({
        verificationStatus: ver.verification.passed ? 'passed' : 'failed',
        checkpointStep: ver.verification.passed ? Math.max(cur.checkpointStep, 5) : cur.checkpointStep
      }));
      return {
        ok: true as const,
        patch: ver.patch,
        decision: rev,
        verification: ver.verification,
        bundle: getCouncilTaskBundle(existing.taskId)!
      };
    }
  }

  return { ok: true as const, patch: auditRes.patch, decision: rev, bundle: getCouncilTaskBundle(existing.taskId)! };
}

/**
 * Recovery Chief actions: pause | resume | retry | reclaim-lease | reassign | cancel
 */
export async function recoverCouncilTask(
  taskId: string,
  params: {
    action: 'pause' | 'resume' | 'retry' | 'reclaim-lease' | 'reassign' | 'cancel';
    actorPrincipalId: string;
    reason?: string;
    reassignToChief?: ChiefId;
    runRemainingSteps?: boolean;
    workspaceRoot?: string;
  }
): Promise<
  | { ok: true; idempotent?: boolean; alreadyCompleted?: boolean; bundle: NonNullable<ReturnType<typeof getCouncilTaskBundle>> }
  | { ok: false; status: number; code: string; error: string }
> {
  const task = getCouncilTask(taskId);
  if (!task) {
    return { ok: false, status: 404, code: 'TASK_NOT_FOUND', error: `Council task '${taskId}' not found.` };
  }

  updateChiefActivity('recovery-chief', { status: 'recovering', currentTaskId: taskId });
  const reason = params.reason || `Recovery action '${params.action}' requested by ${params.actorPrincipalId}`;

  try {
    if (params.action === 'pause') {
      if (task.state === 'completed' || task.state === 'cancelled') {
        return { ok: false, status: 409, code: 'TASK_TERMINAL', error: `Cannot pause terminal task in '${task.state}' state.` };
      }
      transitionCouncilTask({
        taskId,
        to: 'waiting_for_input',
        actor: 'recovery-chief',
        ownerChief: 'recovery-chief',
        reason
      });
      createOrSyncDurableJob({
        jobId: taskId,
        source: 'worker-action',
        owner: 'recovery-chief',
        target: task.targetScope.join(', '),
        title: task.goal,
        status: 'paused',
        actor: 'recovery-chief',
        skipInitialEvidence: true
      });
      appendJobEvidence({
        jobId: taskId,
        actor: 'recovery-chief',
        action: 'council_task_paused',
        inputSummary: { reason },
        outputSummary: `Task paused safely at checkpoint step ${task.checkpointStep}`,
        stateTransition: `${task.state}->paused`
      });
      postCouncilMessage({
        taskId,
        senderChief: 'recovery-chief',
        recipientChief: 'root-chief',
        intent: 'RECOVER',
        outcome: `Paused task at checkpoint step ${task.checkpointStep}: ${reason}`,
        stateSnapshot: { checkpointStep: task.checkpointStep }
      });
      return { ok: true, bundle: getCouncilTaskBundle(taskId)! };
    }

    if (params.action === 'reclaim-lease') {
      detectAndMarkStaleJobs({ actor: 'recovery-chief' });
      const rel = releaseStuckJobLease({ jobId: taskId, actor: 'recovery-chief', reason });
      if (!rel.ok) {
        return { ok: false, status: rel.status, code: rel.code, error: rel.error };
      }
      if (!['completed', 'cancelled'].includes(task.state)) {
        persistTaskUpdate(taskId, cur => ({
          state: 'resumed',
          ownerChief: 'recovery-chief',
          lastActorChief: 'recovery-chief',
          leaseHolder: null,
          leaseExpiresAt: null,
          recoveryCount: cur.recoveryCount + 1,
          transition: {
            from: cur.state,
            to: 'resumed',
            actor: 'recovery-chief',
            reason: `Lease reclaimed: ${reason}`,
            timestamp: new Date().toISOString()
          }
        }));
      }
      postCouncilMessage({
        taskId,
        senderChief: 'recovery-chief',
        recipientChief: 'root-chief',
        intent: 'RECOVER',
        outcome: `Reclaimed stale/stuck lease for task ${taskId}: ${reason}`,
        stateSnapshot: { checkpointStep: task.checkpointStep }
      });
      return { ok: true, bundle: getCouncilTaskBundle(taskId)! };
    }

    if (params.action === 'retry') {
      const ret = retryDurableJob({ jobId: taskId, actor: 'recovery-chief', reason, holderPrincipalId: 'recovery-chief' });
      if (!ret.ok) {
        return { ok: false, status: ret.status, code: ret.code, error: ret.error };
      }
      persistTaskUpdate(taskId, cur => ({
        state: 'queued',
        ownerChief: 'root-chief',
        lastActorChief: 'recovery-chief',
        leaseHolder: ret.job.leaseHolder,
        fencingToken: ret.fencingToken,
        leaseExpiresAt: ret.job.leaseExpiresAt,
        failureReason: null,
        failureCategory: null,
        recoveryCount: cur.recoveryCount + 1,
        transition: {
          from: cur.state,
          to: 'queued',
          actor: 'recovery-chief',
          reason: `Scheduled retry attempt #${ret.attempt}`,
          timestamp: new Date().toISOString()
        }
      }));
      postCouncilMessage({
        taskId,
        senderChief: 'recovery-chief',
        recipientChief: 'root-chief',
        intent: 'RECOVER',
        outcome: `Retry attempt #${ret.attempt} initialized (fencingToken=#${ret.fencingToken})`,
        stateSnapshot: { attempt: ret.attempt, checkpointStep: task.checkpointStep }
      });
      return { ok: true, bundle: getCouncilTaskBundle(taskId)! };
    }

    if (params.action === 'reassign') {
      const targetChief = params.reassignToChief || 'builder-chief';
      if (!['planner-chief', 'builder-chief', 'auditor-chief', 'runner-chief', 'root-chief'].includes(targetChief)) {
        return { ok: false, status: 400, code: 'INVALID_CHIEF', error: `Invalid reassignment target '${targetChief}'.` };
      }
      persistTaskUpdate(taskId, cur => ({
        state: cur.state === 'blocked' ? 'resumed' : cur.state,
        ownerChief: targetChief,
        lastActorChief: 'recovery-chief',
        recoveryCount: cur.recoveryCount + 1,
        transition: {
          from: cur.state,
          to: cur.state === 'blocked' ? 'resumed' : cur.state,
          actor: 'recovery-chief',
          reason: `Reassigned ownership to '${targetChief}': ${reason}`,
          timestamp: new Date().toISOString()
        }
      }));
      postCouncilMessage({
        taskId,
        senderChief: 'recovery-chief',
        recipientChief: targetChief,
        intent: 'REASSIGN',
        outcome: `Task reassigned to ${targetChief}: ${reason}`,
        stateSnapshot: { checkpointStep: task.checkpointStep }
      });
      return { ok: true, bundle: getCouncilTaskBundle(taskId)! };
    }

    if (params.action === 'cancel') {
      const can = cancelDurableJob({ jobId: taskId, actor: 'recovery-chief', reason });
      if (!can.ok) {
        return { ok: false, status: can.status, code: can.code, error: can.error };
      }
      if (task.state !== 'cancelled') {
        transitionCouncilTask({
          taskId,
          to: 'cancelled',
          actor: 'recovery-chief',
          ownerChief: 'recovery-chief',
          reason
        });
      }
      return { ok: true, idempotent: can.idempotent, bundle: getCouncilTaskBundle(taskId)! };
    }

    // action === 'resume'
    const res = resumeDurableJob({
      jobId: taskId,
      actor: 'recovery-chief',
      reason,
      holderPrincipalId: `council-coordinator:${params.actorPrincipalId}`,
      forceTakeover: true
    });
    if (!res.ok) {
      return { ok: false, status: res.status, code: res.code, error: res.error };
    }
    if (res.alreadyCompleted) {
      return { ok: true, idempotent: true, alreadyCompleted: true, bundle: getCouncilTaskBundle(taskId)! };
    }

    persistTaskUpdate(taskId, cur => ({
      state: 'resumed',
      ownerChief: 'root-chief',
      lastActorChief: 'recovery-chief',
      leaseHolder: res.job.leaseHolder,
      fencingToken: res.job.fencingToken,
      leaseExpiresAt: res.job.leaseExpiresAt,
      recoveryCount: cur.recoveryCount + 1,
      failureReason: null,
      failureCategory: null,
      transition: {
        from: cur.state,
        to: 'resumed',
        actor: 'recovery-chief',
        reason: `Resumed from checkpoint step ${res.checkpoint?.stepIndex ?? cur.checkpointStep}`,
        timestamp: new Date().toISOString()
      }
    }));

    postCouncilMessage({
      taskId,
      senderChief: 'recovery-chief',
      recipientChief: 'root-chief',
      intent: 'RECOVER',
      outcome: `Resumed from checkpoint step ${res.checkpoint?.stepIndex ?? task.checkpointStep} with lease #${res.job.fencingToken}`,
      stateSnapshot: { checkpointStep: res.checkpoint?.stepIndex ?? task.checkpointStep }
    });

    if (params.runRemainingSteps) {
      const cycleRes = await runCouncilCycle(taskId, {
        operatorPrincipalId: params.actorPrincipalId,
        workspaceRoot: params.workspaceRoot
      });
      if (!cycleRes.ok) {
        return { ok: false, status: cycleRes.status, code: cycleRes.code, error: cycleRes.error };
      }
    }

    return { ok: true, idempotent: false, alreadyCompleted: false, bundle: getCouncilTaskBundle(taskId)! };
  } finally {
    updateChiefActivity('recovery-chief', { status: 'idle', currentTaskId: null });
  }
}

export function promoteCouncilPatch(params: {
  patchId: string;
  actorChief?: ChiefId;
  operatorPrincipalId: string;
  operatorApproved?: boolean;
  workspaceRoot?: string;
}):
  | { ok: true; patch: CouncilPatchRecord; appliedFiles: string[]; bundle: ReturnType<typeof getCouncilTaskBundle> }
  | { ok: false; status: number; code: string; error: string } {
  const actorChief = params.actorChief || 'root-chief';
  const res = applyAndPromotePatch({
    patchId: params.patchId,
    actorChief,
    operatorPrincipalId: params.operatorPrincipalId,
    operatorApproved: params.operatorApproved,
    workspaceRoot: params.workspaceRoot
  });
  if (!res.ok) return res;

  const task = getCouncilTask(res.patch.taskId);
  if (task && task.state !== 'completed') {
    const nowDone = new Date().toISOString();
    const debate: DebateSummary = {
      status: 'consensus',
      agreementScore: 1,
      bestArgumentFor: `Patch ${res.patch.patchId} independently audited by Auditor Chief and verified by Runner Chief (${res.appliedFiles.join(', ')}).`,
      bestArgumentAgainst: res.patch.highRisk
        ? `High-risk gate approved explicitly by operator '${params.operatorPrincipalId}'.`
        : 'Rollback snapshot retained for reversible recovery.',
      contradictions: [],
      recommendation: 'PROMOTE',
      evidenceRefs: Array.from(new Set([...task.evidenceRefs, res.patch.patchId])),
      decidedBy: 'root-chief',
      decidedAt: nowDone
    };
    transitionCouncilTask({
      taskId: task.taskId,
      to: 'completed',
      actor: 'root-chief',
      ownerChief: 'root-chief',
      checkpointStep: 6,
      reason: `Patch ${res.patch.patchId} promoted by ${params.operatorPrincipalId}`,
      extra: {
        debate,
        verificationStatus: 'passed',
        completedAt: nowDone,
        failureReason: null,
        failureCategory: null
      }
    });
  }

  postCouncilMessage({
    taskId: res.patch.taskId,
    senderChief: 'root-chief',
    recipientChief: 'all-chiefs',
    intent: 'PROMOTE',
    outcome: `Promoted patch ${res.patch.patchId}: ${res.appliedFiles.join(', ')}`,
    stateSnapshot: { patchId: res.patch.patchId, appliedFiles: res.appliedFiles }
  });

  return { ok: true, patch: res.patch, appliedFiles: res.appliedFiles, bundle: getCouncilTaskBundle(res.patch.taskId) };
}

export function rollbackCouncilPatch(params: {
  patchId: string;
  actorChief?: ChiefId;
  reason?: string;
  workspaceRoot?: string;
}):
  | { ok: true; patch: CouncilPatchRecord; restoredFiles: string[]; bundle: ReturnType<typeof getCouncilTaskBundle> }
  | { ok: false; status: number; code: string; error: string } {
  const actorChief = params.actorChief || 'recovery-chief';
  const res = rollbackPatch({
    patchId: params.patchId,
    actorChief,
    reason: params.reason,
    workspaceRoot: params.workspaceRoot
  });
  if (!res.ok) return res;

  const task = getCouncilTask(res.patch.taskId);
  if (task) {
    persistTaskUpdate(task.taskId, cur => ({
      lastActorChief: actorChief,
      ownerChief: 'recovery-chief',
      recoveryCount: cur.recoveryCount + 1,
      debate: {
        ...cur.debate,
        recommendation: 'ROLLBACK_REQUIRED',
        bestArgumentAgainst: `Rolled back patch ${res.patch.patchId}: ${params.reason || 'Operator rollback executed.'}`
      }
    }));
  }

  postCouncilMessage({
    taskId: res.patch.taskId,
    senderChief: 'recovery-chief',
    recipientChief: 'root-chief',
    intent: 'RECOVER',
    outcome: `Rolled back patch ${res.patch.patchId}: ${res.restoredFiles.join(', ')}`,
    stateSnapshot: { patchId: res.patch.patchId, restoredFiles: res.restoredFiles }
  });

  return { ok: true, patch: res.patch, restoredFiles: res.restoredFiles, bundle: getCouncilTaskBundle(res.patch.taskId) };
}
