import crypto from 'crypto';
import { getDb, withTransaction } from '../sef/persistence.ts';
import { deepRedactObject, redactSensitiveString } from '../sef/observability.ts';
import { appendJobEvidence } from '../durableExecution.ts';
import {
  CHIEF_IDS,
  ChiefActorProfile,
  ChiefId,
  CouncilMessageIntent,
  CouncilMessageRecord,
  CouncilStreamLane
} from './councilTypes.ts';
import { emitCouncilEvent } from './councilPreview.ts';

function intentToLane(intent: CouncilMessageIntent): CouncilStreamLane {
  switch (intent) {
    case 'TASK_ASSIGN':
    case 'REASSIGN':
    case 'RECOVER':
    case 'PROMOTE':
      return 'control';
    case 'PATCH_SUBMIT':
      return 'patch';
    case 'VERIFY_REQUEST':
    case 'VERIFY_RESULT':
      return 'test';
    default:
      return 'debate';
  }
}

interface ChiefBlueprint {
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
}

const DEFAULT_DISALLOWED_PATHS = [
  '.env',
  '.env.*',
  '.data/**',
  '.git/**',
  '*.pem',
  '*.key',
  'src/server/sef/auth.ts',
  'src/server/sef/big5.ts',
  'src/server/sef/persistence.ts',
  'src/server/sef/transport.ts',
  'src/server/sandboxAdapter.ts'
];

export const CHIEF_BLUEPRINTS: Record<ChiefId, ChiefBlueprint> = {
  'root-chief': {
    chiefId: 'root-chief',
    role: 'coordinator-adjudicator',
    displayName: 'Root Chief (Coordinator & Adjudicator)',
    permissionsScope: 'council:assign,council:adjudicate,council:promote,council:inspect',
    allowedIntents: [
      'TASK_ASSIGN',
      'CLARIFY_REQUEST',
      'CLARIFY_RESPONSE',
      'REASSIGN',
      'ROOT_ADJUDICATE',
      'PROMOTE',
      'CHALLENGE'
    ],
    allowedPathGlobs: ['**'],
    disallowedPathGlobs: DEFAULT_DISALLOWED_PATHS,
    canMutateFiles: false,
    canApproveSelf: false,
    canExecuteChecks: false,
    canAdjudicate: true,
    canPromote: true,
    canRollback: false
  },
  'planner-chief': {
    chiefId: 'planner-chief',
    role: 'scope-and-plan',
    displayName: 'Planner Chief (Scope & Execution Plan)',
    permissionsScope: 'council:inspect,council:plan',
    allowedIntents: ['PLAN_PROPOSE', 'CLARIFY_REQUEST', 'CLARIFY_RESPONSE', 'CHALLENGE'],
    allowedPathGlobs: ['src/**', 'test/**', 'docs/**', 'package.json', 'roadmap.md'],
    disallowedPathGlobs: DEFAULT_DISALLOWED_PATHS,
    canMutateFiles: false,
    canApproveSelf: false,
    canExecuteChecks: false,
    canAdjudicate: false,
    canPromote: false,
    canRollback: false
  },
  'builder-chief': {
    chiefId: 'builder-chief',
    role: 'minimal-patch-compiler',
    displayName: 'Builder Chief (Minimal Patch Compiler)',
    permissionsScope: 'council:inspect,council:compile_patch,council:apply_patch',
    allowedIntents: ['PATCH_SUBMIT', 'CLARIFY_REQUEST', 'CLARIFY_RESPONSE'],
    allowedPathGlobs: ['src/**', 'test/**', 'roadmap.md'],
    disallowedPathGlobs: DEFAULT_DISALLOWED_PATHS,
    canMutateFiles: true,
    canApproveSelf: false,
    canExecuteChecks: false,
    canAdjudicate: false,
    canPromote: false,
    canRollback: false
  },
  'auditor-chief': {
    chiefId: 'auditor-chief',
    role: 'independent-security-reviewer',
    displayName: 'Auditor Chief (Independent Challenge & Veto)',
    permissionsScope: 'council:inspect,council:review,council:veto',
    allowedIntents: ['CHALLENGE', 'VETO', 'PRAISE', 'APPROVE', 'CLARIFY_REQUEST'],
    allowedPathGlobs: ['**'],
    disallowedPathGlobs: [],
    canMutateFiles: false,
    canApproveSelf: false,
    canExecuteChecks: false,
    canAdjudicate: false,
    canPromote: false,
    canRollback: false
  },
  'runner-chief': {
    chiefId: 'runner-chief',
    role: 'verification-and-regression',
    displayName: 'Runner Chief (Verification & Regression)',
    permissionsScope: 'council:inspect,council:verify,council:test',
    allowedIntents: ['VERIFY_REQUEST', 'VERIFY_RESULT', 'CHALLENGE', 'PRAISE'],
    allowedPathGlobs: ['src/**', 'test/**', 'package.json', 'tsconfig.json'],
    disallowedPathGlobs: ['.env', '.data/**', '.git/**'],
    canMutateFiles: false,
    canApproveSelf: false,
    canExecuteChecks: true,
    canAdjudicate: false,
    canPromote: false,
    canRollback: false
  },
  'recovery-chief': {
    chiefId: 'recovery-chief',
    role: 'lease-checkpoint-rollback',
    displayName: 'Recovery Chief (Leases, Checkpoints & Rollback)',
    permissionsScope: 'council:recover,council:resume,council:rollback,council:reclaim,council:reassign',
    allowedIntents: ['RECOVER', 'REASSIGN', 'CHALLENGE', 'CLARIFY_RESPONSE'],
    allowedPathGlobs: ['src/**', 'test/**', 'roadmap.md'],
    disallowedPathGlobs: DEFAULT_DISALLOWED_PATHS,
    canMutateFiles: true,
    canApproveSelf: false,
    canExecuteChecks: false,
    canAdjudicate: false,
    canPromote: false,
    canRollback: true
  }
};

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function isValidChiefId(val: unknown): val is ChiefId {
  return typeof val === 'string' && (CHIEF_IDS as readonly string[]).includes(val);
}

export function ensureCouncilChiefsInitialized(): ChiefActorProfile[] {
  const now = new Date().toISOString();
  return withTransaction(db => {
    const existing = db.prepare('SELECT chief_id FROM council_chiefs').all() as Array<{ chief_id: string }>;
    const existingSet = new Set(existing.map(r => r.chief_id));
    const insertStmt = db.prepare(
      `INSERT INTO council_chiefs (
        chief_id, role, display_name, permissions_scope,
        allowed_actions_json, allowed_path_globs_json, disallowed_path_globs_json,
        status, current_task_id, last_active_at, pid, incarnation_id, data_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'idle', NULL, ?, ?, ?, ?)`
    );

    for (const chiefId of CHIEF_IDS) {
      if (existingSet.has(chiefId)) continue;
      const bp = CHIEF_BLUEPRINTS[chiefId];
      const meta = {
        canMutateFiles: bp.canMutateFiles,
        canApproveSelf: bp.canApproveSelf,
        canExecuteChecks: bp.canExecuteChecks,
        canAdjudicate: bp.canAdjudicate,
        canPromote: bp.canPromote,
        canRollback: bp.canRollback
      };
      insertStmt.run(
        bp.chiefId,
        bp.role,
        bp.displayName,
        bp.permissionsScope,
        JSON.stringify(bp.allowedIntents),
        JSON.stringify(bp.allowedPathGlobs),
        JSON.stringify(bp.disallowedPathGlobs),
        now,
        process.pid,
        `inc-${chiefId}-${crypto.randomBytes(3).toString('hex')}`,
        JSON.stringify(meta)
      );
    }

    return listCouncilChiefsInDb(db);
  });
}

function listCouncilChiefsInDb(db: ReturnType<typeof getDb>): ChiefActorProfile[] {
  const rows = db.prepare('SELECT * FROM council_chiefs ORDER BY chief_id ASC').all() as any[];
  const ordered = rows.slice().sort(
    (a, b) => CHIEF_IDS.indexOf(a.chief_id as ChiefId) - CHIEF_IDS.indexOf(b.chief_id as ChiefId)
  );
  const unreadStmt = db.prepare(
    `SELECT COUNT(*) AS c FROM council_messages m
     WHERE (m.recipient_chief = ? OR m.recipient_chief = 'all-chiefs')
       AND m.sender_chief != ?
       AND NOT EXISTS (
         SELECT 1 FROM council_message_acks a
         WHERE a.message_id = m.message_id AND a.chief_id = ?
       )`
  );
  const outboxStmt = db.prepare('SELECT COUNT(*) AS c FROM council_messages WHERE sender_chief = ?');

  return ordered.map(r => {
    const bp = CHIEF_BLUEPRINTS[r.chief_id as ChiefId];
    const meta = safeParseJson<Record<string, any>>(r.data_json, {});
    const unread = unreadStmt.get(r.chief_id, r.chief_id, r.chief_id) as { c: number } | undefined;
    const outbox = outboxStmt.get(r.chief_id) as { c: number } | undefined;
    return {
      chiefId: r.chief_id as ChiefId,
      role: String(r.role),
      displayName: String(r.display_name),
      permissionsScope: String(r.permissions_scope),
      allowedIntents: safeParseJson<CouncilMessageIntent[]>(r.allowed_actions_json, bp?.allowedIntents || []),
      allowedPathGlobs: safeParseJson<string[]>(r.allowed_path_globs_json, []),
      disallowedPathGlobs: safeParseJson<string[]>(r.disallowed_path_globs_json, []),
      canMutateFiles: Boolean(meta.canMutateFiles),
      canApproveSelf: Boolean(meta.canApproveSelf),
      canExecuteChecks: Boolean(meta.canExecuteChecks),
      canAdjudicate: Boolean(meta.canAdjudicate),
      canPromote: Boolean(meta.canPromote),
      canRollback: Boolean(meta.canRollback),
      status: (r.status || 'idle') as ChiefActorProfile['status'],
      currentTaskId: r.current_task_id ? String(r.current_task_id) : null,
      lastActiveAt: r.last_active_at ? String(r.last_active_at) : null,
      pid: Number(r.pid || process.pid),
      incarnationId: String(r.incarnation_id || ''),
      inboxUnreadCount: Number(unread?.c || 0),
      outboxCount: Number(outbox?.c || 0)
    };
  });
}

export function listCouncilChiefs(): ChiefActorProfile[] {
  return ensureCouncilChiefsInitialized();
}

export function updateChiefActivity(
  chiefId: ChiefId,
  updates: { status?: ChiefActorProfile['status']; currentTaskId?: string | null }
): void {
  ensureCouncilChiefsInitialized();
  const now = new Date().toISOString();
  const db = getDb();
  db.prepare(
    `UPDATE council_chiefs
     SET status = COALESCE(?, status),
         current_task_id = ?,
         last_active_at = ?
     WHERE chief_id = ?`
  ).run(
    updates.status ?? null,
    updates.currentTaskId === undefined ? null : updates.currentTaskId,
    now,
    chiefId
  );
}

/**
 * Enforce Chief identity & capability boundary before appending any message to the durable bus.
 * - Rejects unknown chiefs
 * - Rejects impersonation (authenticatedChiefId !== senderChief)
 * - Rejects self-review / self-approval (e.g. senderChief === recipientChief on APPROVE/VETO)
 * - Rejects intents outside the sender chief's scoped role
 */
export function validateChiefMessageAuthority(params: {
  senderChief: ChiefId;
  recipientChief: ChiefId | 'all-chiefs';
  intent: CouncilMessageIntent;
  authenticatedChiefId?: ChiefId;
}): { ok: true } | { ok: false; status: number; code: string; error: string } {
  if (!isValidChiefId(params.senderChief)) {
    return {
      ok: false,
      status: 400,
      code: 'UNKNOWN_CHIEF_IDENTITY',
      error: `Unknown senderChief '${String(params.senderChief)}'.`
    };
  }
  if (params.recipientChief !== 'all-chiefs' && !isValidChiefId(params.recipientChief)) {
    return {
      ok: false,
      status: 400,
      code: 'UNKNOWN_RECIPIENT_CHIEF',
      error: `Unknown recipientChief '${String(params.recipientChief)}'.`
    };
  }
  if (params.authenticatedChiefId && params.authenticatedChiefId !== params.senderChief) {
    return {
      ok: false,
      status: 403,
      code: 'IDENTITY_IMPERSONATION_BLOCKED',
      error: `Identity mismatch: acting chief '${params.authenticatedChiefId}' cannot impersonate '${params.senderChief}'.`
    };
  }

  const bp = CHIEF_BLUEPRINTS[params.senderChief];
  if (!bp.allowedIntents.includes(params.intent)) {
    return {
      ok: false,
      status: 403,
      code: 'CHIEF_SCOPE_DENIED',
      error: `Chief '${params.senderChief}' (${bp.role}) is not authorized to emit intent '${params.intent}'.`
    };
  }

  if (
    params.senderChief === params.recipientChief &&
    ['APPROVE', 'VETO', 'CHALLENGE', 'VERIFY_RESULT', 'PATCH_SUBMIT'].includes(params.intent)
  ) {
    return {
      ok: false,
      status: 403,
      code: 'SELF_REVIEW_PROHIBITED',
      error: `Chief '${params.senderChief}' cannot address '${params.intent}' to itself.`
    };
  }

  return { ok: true };
}

export function postCouncilMessage(params: {
  taskId: string;
  senderChief: ChiefId;
  recipientChief: ChiefId | 'all-chiefs';
  intent: CouncilMessageIntent;
  constraints?: string[];
  requiredEvidence?: string[];
  stateSnapshot?: Record<string, any>;
  leaseTimeoutMs?: number;
  outcome?: string | null;
  objection?: string | null;
  replyToMessageId?: string | null;
  authenticatedChiefId?: ChiefId;
  mirrorToEvidenceLedger?: boolean;
}):
  | { ok: true; message: CouncilMessageRecord }
  | { ok: false; status: number; code: string; error: string } {
  ensureCouncilChiefsInitialized();

  const authCheck = validateChiefMessageAuthority({
    senderChief: params.senderChief,
    recipientChief: params.recipientChief,
    intent: params.intent,
    authenticatedChiefId: params.authenticatedChiefId
  });
  if (!authCheck.ok) {
    return authCheck;
  }

  const now = new Date().toISOString();
  const cleanConstraints = (params.constraints || []).map(c => redactSensitiveString(String(c)).sanitized.slice(0, 500));
  const cleanEvidenceReq = (params.requiredEvidence || []).map(e => redactSensitiveString(String(e)).sanitized.slice(0, 500));
  const cleanSnapshot = deepRedactObject(params.stateSnapshot || {});
  const cleanOutcome = params.outcome ? redactSensitiveString(String(params.outcome)).sanitized.slice(0, 1500) : null;
  const cleanObjection = params.objection ? redactSensitiveString(String(params.objection)).sanitized.slice(0, 1500) : null;
  const leaseTimeoutMs = Math.max(1000, Math.min(3600000, Number(params.leaseTimeoutMs) || 300000));

  const record = withTransaction(db => {
    const seqRow = db
      .prepare('SELECT COALESCE(MAX(seq), 0) AS maxSeq FROM council_messages WHERE task_id = ?')
      .get(params.taskId) as { maxSeq: number } | undefined;
    const seq = Number(seqRow?.maxSeq || 0) + 1;
    const messageId = `cmsg-${Date.now().toString(36)}-${seq}-${crypto.randomBytes(3).toString('hex')}`;

    const digestPayload = JSON.stringify({
      messageId,
      seq,
      taskId: params.taskId,
      senderChief: params.senderChief,
      recipientChief: params.recipientChief,
      intent: params.intent,
      constraints: cleanConstraints,
      requiredEvidence: cleanEvidenceReq,
      stateSnapshot: cleanSnapshot,
      leaseTimeoutMs,
      timestamp: now,
      outcome: cleanOutcome,
      objection: cleanObjection,
      replyToMessageId: params.replyToMessageId || null
    });
    const payloadSha256 = crypto.createHash('sha256').update(digestPayload).digest('hex');

    db.prepare(
      `INSERT INTO council_messages (
        message_id, seq, task_id, sender_chief, recipient_chief, intent,
        constraints_json, required_evidence_json, state_snapshot_json,
        lease_timeout_ms, timestamp, outcome, objection, payload_sha256, reply_to_message_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      messageId,
      seq,
      params.taskId,
      params.senderChief,
      params.recipientChief,
      params.intent,
      JSON.stringify(cleanConstraints),
      JSON.stringify(cleanEvidenceReq),
      JSON.stringify(cleanSnapshot),
      leaseTimeoutMs,
      now,
      cleanOutcome,
      cleanObjection,
      payloadSha256,
      params.replyToMessageId || null
    );

    db.prepare('UPDATE council_chiefs SET last_active_at = ? WHERE chief_id = ?').run(now, params.senderChief);

    return {
      messageId,
      seq,
      taskId: params.taskId,
      senderChief: params.senderChief,
      recipientChief: params.recipientChief,
      intent: params.intent,
      constraints: cleanConstraints,
      requiredEvidence: cleanEvidenceReq,
      stateSnapshot: cleanSnapshot,
      leaseTimeoutMs,
      timestamp: now,
      outcome: cleanOutcome,
      objection: cleanObjection,
      payloadSha256,
      replyToMessageId: params.replyToMessageId || null,
      ackedBy: [] as ChiefId[]
    };
  });

  if (params.mirrorToEvidenceLedger !== false) {
    try {
      const db = getDb();
      const jobExists = db.prepare('SELECT job_id FROM durable_jobs WHERE job_id = ?').get(params.taskId);
      if (jobExists) {
        appendJobEvidence({
          jobId: params.taskId,
          actor: params.senderChief,
          action: `council_msg:${params.intent}`,
          inputSummary: {
            messageId: record.messageId,
            to: params.recipientChief,
            constraints: cleanConstraints.slice(0, 4)
          },
          outputSummary: cleanOutcome || cleanObjection || `Dispatched ${params.intent} -> ${params.recipientChief}`,
          stateTransition: `msg:${params.intent}`,
          errorDetails: params.intent === 'VETO' ? cleanObjection : null
        });
      }
    } catch {
      // ignore if parent durable job has not yet been inserted
    }
  }

  emitCouncilEvent({
    type: 'council_message',
    taskId: record.taskId,
    actorChief: record.senderChief,
    recipientChief: record.recipientChief,
    intent: record.intent,
    lane: intentToLane(record.intent),
    summary: `[#${record.seq}] ${record.senderChief} -> ${record.recipientChief} (${record.intent}): ${record.objection || record.outcome || record.taskId}`,
    payload: {
      messageId: record.messageId,
      seq: record.seq,
      payloadSha256: record.payloadSha256,
      outcome: record.outcome,
      objection: record.objection,
      stateSnapshot: record.stateSnapshot
    }
  });

  return { ok: true, message: record };
}

export function acknowledgeCouncilMessage(messageId: string, chiefId: ChiefId): boolean {
  if (!isValidChiefId(chiefId)) return false;
  const db = getDb();
  const row = db.prepare('SELECT message_id FROM council_messages WHERE message_id = ?').get(messageId);
  if (!row) return false;
  db.prepare(
    `INSERT OR IGNORE INTO council_message_acks (message_id, chief_id, acked_at) VALUES (?, ?, ?)`
  ).run(messageId, chiefId, new Date().toISOString());
  return true;
}

function hydrateMessageRows(rows: any[]): CouncilMessageRecord[] {
  const db = getDb();
  const ackStmt = db.prepare('SELECT chief_id FROM council_message_acks WHERE message_id = ? ORDER BY acked_at ASC');
  return rows.map(r => {
    const ackRows = ackStmt.all(r.message_id) as Array<{ chief_id: string }>;
    return {
      messageId: String(r.message_id),
      seq: Number(r.seq),
      taskId: String(r.task_id),
      senderChief: r.sender_chief as ChiefId,
      recipientChief: r.recipient_chief as ChiefId | 'all-chiefs',
      intent: r.intent as CouncilMessageIntent,
      constraints: safeParseJson<string[]>(r.constraints_json, []),
      requiredEvidence: safeParseJson<string[]>(r.required_evidence_json, []),
      stateSnapshot: safeParseJson<Record<string, any>>(r.state_snapshot_json, {}),
      leaseTimeoutMs: Number(r.lease_timeout_ms),
      timestamp: String(r.timestamp),
      outcome: r.outcome ? String(r.outcome) : null,
      objection: r.objection ? String(r.objection) : null,
      payloadSha256: String(r.payload_sha256),
      replyToMessageId: r.reply_to_message_id ? String(r.reply_to_message_id) : null,
      ackedBy: ackRows.map(a => a.chief_id as ChiefId)
    };
  });
}

export function listCouncilMessages(filter?: {
  taskId?: string;
  chiefId?: ChiefId;
  box?: 'inbox' | 'outbox' | 'all';
  intent?: CouncilMessageIntent;
  limit?: number;
  offset?: number;
}): { items: CouncilMessageRecord[]; total: number } {
  ensureCouncilChiefsInitialized();
  const db = getDb();
  const where: string[] = [];
  const params: any[] = [];

  if (filter?.taskId) {
    where.push('task_id = ?');
    params.push(filter.taskId);
  }
  if (filter?.intent) {
    where.push('intent = ?');
    params.push(filter.intent);
  }
  if (filter?.chiefId) {
    if (filter.box === 'inbox') {
      where.push("(recipient_chief = ? OR recipient_chief = 'all-chiefs')");
      params.push(filter.chiefId);
    } else if (filter.box === 'outbox') {
      where.push('sender_chief = ?');
      params.push(filter.chiefId);
    } else {
      where.push("(sender_chief = ? OR recipient_chief = ? OR recipient_chief = 'all-chiefs')");
      params.push(filter.chiefId, filter.chiefId);
    }
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const orderSql = filter?.taskId ? 'ORDER BY seq ASC' : 'ORDER BY timestamp DESC, seq DESC';
  const rows = db.prepare(`SELECT * FROM council_messages ${whereSql} ${orderSql}`).all(...params) as any[];
  const total = rows.length;
  const limit = Math.min(500, Math.max(1, Number(filter?.limit) || 100));
  const offset = Math.max(0, Number(filter?.offset) || 0);
  const sliced = rows.slice(offset, offset + limit);
  return {
    items: hydrateMessageRows(sliced),
    total
  };
}

export function getChiefMailbox(chiefId: ChiefId, limit = 50): {
  chief: ChiefActorProfile | null;
  inbox: CouncilMessageRecord[];
  outbox: CouncilMessageRecord[];
} {
  const chiefs = ensureCouncilChiefsInitialized();
  const chief = chiefs.find(c => c.chiefId === chiefId) || null;
  if (!chief) {
    return { chief: null, inbox: [], outbox: [] };
  }
  const inbox = listCouncilMessages({ chiefId, box: 'inbox', limit }).items;
  const outbox = listCouncilMessages({ chiefId, box: 'outbox', limit }).items;
  return { chief, inbox, outbox };
}
