import crypto from 'crypto';
import {
  Big5Envelope,
  CryptoIdentity,
  DurableMessageRecord,
  ExternalSideEffectOutcome,
  IdentityKind,
  MissionLease
} from './types.ts';
import {
  getDb,
  loadPrivateKeyPem,
  storePrivateKeyPem,
  withTransaction
} from './persistence.ts';
import { recordOtelEvent } from './observability.ts';

export const DEFAULT_TENANT = 'super-collective-default';

export function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map(item => canonicalizeJson(item)).join(',') + ']';
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return '{' + keys.map(k => `${JSON.stringify(k)}:${canonicalizeJson(obj[k])}`).join(',') + '}';
}

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function listIdentities(tenant?: string): CryptoIdentity[] {
  const db = getDb();
  const rows = tenant
    ? (db.prepare('SELECT data_json FROM identities WHERE tenant = ?').all(tenant) as Array<{ data_json: string }>)
    : (db.prepare('SELECT data_json FROM identities').all() as Array<{ data_json: string }>);
  return rows.map(r => JSON.parse(r.data_json) as CryptoIdentity);
}

export function getIdentity(id: string): CryptoIdentity | null {
  const db = getDb();
  const row = db.prepare('SELECT data_json FROM identities WHERE id = ?').get(id) as
    | { data_json: string }
    | undefined;
  return row ? (JSON.parse(row.data_json) as CryptoIdentity) : null;
}

/**
 * Enroll a new cryptographic Ed25519 identity inside SQLite WAL transaction.
 */
export function enrollIdentity(params: {
  id: string;
  tenant?: string;
  kind: IdentityKind;
  label: string;
  machineIdentityId: string;
  runtimeIncarnationId: string;
  capabilities: string[];
  actor?: string;
}): { ok: true; identity: CryptoIdentity } | { ok: false; code: string; error: string } {
  const tenant = params.tenant || DEFAULT_TENANT;
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const fingerprint = sha256Hex(publicKeyPem);
  const keyId = `ed25519-${fingerprint.slice(0, 16)}`;

  const now = new Date().toISOString();
  const identity: CryptoIdentity = {
    id: params.id,
    tenant,
    kind: params.kind,
    label: params.label,
    keyId,
    retiredKeyIds: [],
    algorithm: 'Ed25519',
    publicKeyPem,
    publicKeyFingerprintSha256: fingerprint,
    machineIdentityId: params.machineIdentityId,
    runtimeIncarnationId: params.runtimeIncarnationId,
    capabilities: params.capabilities,
    enrolledAt: now,
    enrollmentHistory: [
      {
        timestamp: now,
        action: 'ENROLLED',
        actor: params.actor || 'operator',
        note: `Enrolled ${params.kind} Ed25519 key ${keyId} in tenant ${tenant}`
      }
    ],
    revoked: false,
    revokedAt: null,
    revocationReason: null
  };

  try {
    const result = withTransaction(db => {
      const dupId = db.prepare('SELECT id FROM identities WHERE id = ?').get(params.id);
      if (dupId) {
        return {
          ok: false as const,
          code: 'DUPLICATE_IDENTITY',
          error: `Cryptographic identity '${params.id}' is already enrolled.`
        };
      }
      const dupFp = db.prepare('SELECT id FROM identities WHERE fingerprint = ?').get(fingerprint);
      if (dupFp) {
        return {
          ok: false as const,
          code: 'DUPLICATE_KEY',
          error: 'Duplicate Ed25519 public key detected.'
        };
      }

      storePrivateKeyPem(keyId, privateKeyPem);
      db.prepare(
        `INSERT INTO identities(id, tenant, kind, key_id, public_key_pem, fingerprint, revoked, data_json)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
      ).run(
        identity.id,
        identity.tenant,
        identity.kind,
        identity.keyId,
        identity.publicKeyPem,
        identity.publicKeyFingerprintSha256,
        JSON.stringify(identity)
      );
      return { ok: true as const, identity };
    });

    if (result.ok) {
      recordOtelEvent({
        name: 'big5.identity.enrolled',
        attribution: {
          operator: params.actor || 'operator',
          agent: params.kind === 'agent' ? params.id : 'none',
          machine: params.machineIdentityId,
          runtimeIncarnation: params.runtimeIncarnationId,
          mission: 'identity-governance',
          workspace: process.cwd(),
          permissionGrant: 'OPERATOR_ENROLL'
        },
        attributes: { identityId: params.id, tenant, kind: params.kind, keyId }
      });
    }
    return result;
  } catch (err: any) {
    return { ok: false, code: 'ENROLL_CONFLICT', error: err.message };
  }
}

/**
 * Rotate Ed25519 signing key for an active identity and retire its previous keyId immediately.
 */
export function rotateIdentityKey(
  id: string,
  actor: string = 'operator:root-admin',
  reason: string = 'Scheduled or operator-initiated cryptographic key rotation'
): { ok: true; identity: CryptoIdentity; retiredKeyId: string } | { ok: false; code: string; error: string } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const fingerprint = sha256Hex(publicKeyPem);
  const newKeyId = `ed25519-${fingerprint.slice(0, 16)}`;

  const res = withTransaction(db => {
    const row = db.prepare('SELECT data_json FROM identities WHERE id = ?').get(id) as
      | { data_json: string }
      | undefined;
    if (!row) {
      return { ok: false as const, code: 'IDENTITY_NOT_FOUND', error: `Identity not found: ${id}` };
    }
    const identity = JSON.parse(row.data_json) as CryptoIdentity;
    if (identity.revoked) {
      return { ok: false as const, code: 'REVOKED_IDENTITY', error: `Cannot rotate key for revoked identity ${id}` };
    }

    const retiredKeyId = identity.keyId;
    identity.retiredKeyIds = Array.from(new Set([...(identity.retiredKeyIds || []), retiredKeyId]));
    identity.keyId = newKeyId;
    identity.publicKeyPem = publicKeyPem;
    identity.publicKeyFingerprintSha256 = fingerprint;
    identity.enrollmentHistory.push({
      timestamp: new Date().toISOString(),
      action: 'ROTATED',
      actor,
      note: `Rotated key ${retiredKeyId} -> ${newKeyId}: ${reason}`
    });

    storePrivateKeyPem(newKeyId, privateKeyPem);

    db.prepare(
      `UPDATE identities
       SET key_id = ?, public_key_pem = ?, fingerprint = ?, data_json = ?
       WHERE id = ?`
    ).run(identity.keyId, identity.publicKeyPem, identity.publicKeyFingerprintSha256, JSON.stringify(identity), id);

    return { ok: true as const, identity, retiredKeyId };
  });

  if (res.ok) {
    recordOtelEvent({
      name: 'big5.identity.key_rotated',
      attribution: {
        operator: actor,
        agent: res.identity.kind === 'agent' ? id : 'none',
        machine: res.identity.machineIdentityId,
        runtimeIncarnation: res.identity.runtimeIncarnationId,
        mission: 'identity-governance',
        workspace: process.cwd(),
        permissionGrant: 'OPERATOR_ROTATE_KEY'
      },
      attributes: { identityId: id, retiredKeyId: res.retiredKeyId, newKeyId: res.identity.keyId }
    });
  }
  return res;
}

export function ensureDefaultControlPlaneIdentities(): { operator: CryptoIdentity; machine: CryptoIdentity } {
  const existingOp = getIdentity('operator:root-admin');
  const existingMach = getIdentity('machine:control-plane');

  const op =
    existingOp ||
    (() => {
      const res = enrollIdentity({
        id: 'operator:root-admin',
        tenant: DEFAULT_TENANT,
        kind: 'operator',
        label: 'Sovereign Control Plane Operator',
        machineIdentityId: 'machine:control-plane',
        runtimeIncarnationId: `inc-${process.pid}`,
        capabilities: ['*'],
        actor: 'system-bootstrap'
      });
      if (!res.ok) throw new Error(res.error);
      return res.identity;
    })();

  const mach =
    existingMach ||
    (() => {
      const res = enrollIdentity({
        id: 'machine:control-plane',
        tenant: DEFAULT_TENANT,
        kind: 'machine',
        label: 'Super Collective Control Plane Runtime',
        machineIdentityId: 'machine:control-plane',
        runtimeIncarnationId: `inc-${process.pid}`,
        capabilities: ['CONTROL_PLANE_DISPATCH', 'WORKSPACE_MANIFEST'],
        actor: 'system-bootstrap'
      });
      if (!res.ok) throw new Error(res.error);
      return res.identity;
    })();

  return { operator: op, machine: mach };
}

export function revokeIdentity(
  id: string,
  reason: string,
  actor: string = 'operator'
): { ok: true; identity: CryptoIdentity } | { ok: false; error: string } {
  const res = withTransaction(db => {
    const row = db.prepare('SELECT data_json FROM identities WHERE id = ?').get(id) as
      | { data_json: string }
      | undefined;
    if (!row) return { ok: false as const, error: `Identity not found: ${id}` };

    const identity = JSON.parse(row.data_json) as CryptoIdentity;
    const now = new Date().toISOString();
    identity.revoked = true;
    identity.revokedAt = now;
    identity.revocationReason = reason;
    identity.enrollmentHistory.push({
      timestamp: now,
      action: 'REVOKED',
      actor,
      note: reason
    });

    db.prepare('UPDATE identities SET revoked = 1, data_json = ? WHERE id = ?').run(JSON.stringify(identity), id);
    return { ok: true as const, identity };
  });

  if (res.ok) {
    recordOtelEvent({
      name: 'big5.identity.revoked',
      status: 'OK',
      attribution: {
        operator: actor,
        agent: res.identity.kind === 'agent' ? id : 'none',
        machine: res.identity.machineIdentityId,
        runtimeIncarnation: res.identity.runtimeIncarnationId,
        mission: 'identity-governance',
        workspace: process.cwd(),
        permissionGrant: 'OPERATOR_REVOKE'
      },
      attributes: { identityId: id, reason }
    });
  }

  return res;
}

function envelopeSigningBody<T>(env: Omit<Big5Envelope<T>, 'signature'>): string {
  return canonicalizeJson({
    protocolVersion: env.protocolVersion,
    tenant: env.tenant,
    senderId: env.senderId,
    recipientId: env.recipientId,
    machineIdentity: env.machineIdentity,
    runtimeIncarnationId: env.runtimeIncarnationId,
    messageType: env.messageType,
    sequence: env.sequence,
    correlationId: env.correlationId,
    idempotencyKey: env.idempotencyKey,
    expiresAt: env.expiresAt,
    capabilityAuthorization: env.capabilityAuthorization,
    payloadDigest: env.payloadDigest,
    keyId: env.keyId,
    issuedAt: env.issuedAt
  });
}

function nextSequenceForSenderAtomic(senderId: string): number {
  return withTransaction(db => {
    db.prepare(
      `INSERT INTO big5_sender_sequences(sender_id, last_sequence)
       VALUES (?, 1)
       ON CONFLICT(sender_id) DO UPDATE SET last_sequence = last_sequence + 1`
    ).run(senderId);
    const row = db
      .prepare('SELECT last_sequence FROM big5_sender_sequences WHERE sender_id = ?')
      .get(senderId) as { last_sequence: number };
    return Number(row.last_sequence);
  });
}

/**
 * Build and cryptographically sign a canonicalized BIG5 message envelope (zero LLM tokens).
 */
export function createSignedBig5Envelope<T extends Record<string, any>>(params: {
  tenant?: string;
  senderId: string;
  recipientId: string;
  messageType: Big5Envelope['messageType'];
  capabilityAuthorization: string;
  payload: T;
  correlationId?: string;
  idempotencyKey?: string;
  ttlSeconds?: number;
}): { ok: true; envelope: Big5Envelope<T> } | { ok: false; code: string; error: string } {
  const sender = getIdentity(params.senderId);
  if (!sender) {
    return { ok: false, code: 'UNKNOWN_SENDER', error: `Sender identity '${params.senderId}' is not enrolled.` };
  }
  if (sender.revoked) {
    return { ok: false, code: 'REVOKED_SENDER', error: `Sender identity '${params.senderId}' is revoked.` };
  }

  const envelopeTenant = params.tenant || sender.tenant || DEFAULT_TENANT;
  if (sender.tenant && sender.tenant !== envelopeTenant) {
    return {
      ok: false,
      code: 'TENANT_BOUNDARY_VIOLATION',
      error: `Sender '${params.senderId}' belongs to tenant '${sender.tenant}', not '${envelopeTenant}'.`
    };
  }

  const recipient = getIdentity(params.recipientId);
  if (recipient && recipient.tenant && recipient.tenant !== envelopeTenant) {
    return {
      ok: false,
      code: 'TENANT_BOUNDARY_VIOLATION',
      error: `Cross-tenant message rejected (${envelopeTenant} -> ${recipient.tenant}).`
    };
  }

  const privateKeyPem = loadPrivateKeyPem(sender.keyId);
  if (!privateKeyPem) {
    return { ok: false, code: 'MISSING_PRIVATE_KEY', error: `Private key not found for keyId ${sender.keyId}` };
  }

  const now = Date.now();
  const payloadCanonical = canonicalizeJson(params.payload);
  const payloadDigest = sha256Hex(payloadCanonical);

  const unsigned: Omit<Big5Envelope<T>, 'signature'> = {
    protocolVersion: 'BIG5/1.0',
    tenant: envelopeTenant,
    senderId: params.senderId,
    recipientId: params.recipientId,
    machineIdentity: sender.machineIdentityId,
    runtimeIncarnationId: sender.runtimeIncarnationId,
    messageType: params.messageType,
    sequence: nextSequenceForSenderAtomic(params.senderId),
    correlationId: params.correlationId || `corr-${crypto.randomUUID().slice(0, 12)}`,
    idempotencyKey: params.idempotencyKey || `idem-${crypto.randomUUID()}`,
    expiresAt: new Date(now + (params.ttlSeconds ?? 300) * 1000).toISOString(),
    capabilityAuthorization: params.capabilityAuthorization,
    payloadDigest,
    payload: params.payload,
    keyId: sender.keyId,
    issuedAt: new Date(now).toISOString(),
    llmTokensUsed: 0
  };

  const signingBytes = Buffer.from(envelopeSigningBody(unsigned), 'utf8');
  const signature = crypto.sign(null, signingBytes, privateKeyPem).toString('base64');

  return {
    ok: true,
    envelope: {
      ...unsigned,
      signature
    }
  };
}

/**
 * Verify a BIG5 envelope strictly:
 * Rejects malformed, expired, cross-tenant, retired-key, altered, unauthorized, replayed, or revoked envelopes.
 */
export function verifyBig5Envelope(
  envelope: Big5Envelope,
  options?: { checkReplay?: boolean }
): { valid: true; sender: CryptoIdentity } | { valid: false; code: string; error: string } {
  if (
    !envelope ||
    envelope.protocolVersion !== 'BIG5/1.0' ||
    !envelope.tenant ||
    !envelope.senderId ||
    !envelope.recipientId ||
    !envelope.signature ||
    !envelope.payloadDigest ||
    typeof envelope.sequence !== 'number'
  ) {
    return { valid: false, code: 'MALFORMED_ENVELOPE', error: 'Malformed BIG5 envelope.' };
  }

  const exp = Date.parse(envelope.expiresAt);
  if (Number.isNaN(exp) || exp <= Date.now()) {
    return { valid: false, code: 'EXPIRED_MESSAGE', error: 'Envelope has expired.' };
  }

  const sender = getIdentity(envelope.senderId);
  if (!sender) {
    return { valid: false, code: 'UNKNOWN_SENDER', error: `Unenrolled sender '${envelope.senderId}'.` };
  }
  if (sender.revoked) {
    return { valid: false, code: 'REVOKED_IDENTITY', error: `Sender '${envelope.senderId}' has been revoked.` };
  }
  if (sender.retiredKeyIds?.includes(envelope.keyId)) {
    return { valid: false, code: 'KEY_RETIRED', error: `Signing key '${envelope.keyId}' was rotated and retired.` };
  }
  if (sender.keyId !== envelope.keyId) {
    return { valid: false, code: 'KEY_MISMATCH', error: 'Envelope keyId does not match active enrolled identity key.' };
  }

  // Strict tenant boundary checks
  if (sender.tenant && sender.tenant !== envelope.tenant) {
    return { valid: false, code: 'TENANT_BOUNDARY_VIOLATION', error: 'Sender tenant mismatch.' };
  }
  const recipient = getIdentity(envelope.recipientId);
  if (recipient && recipient.tenant && recipient.tenant !== envelope.tenant) {
    return { valid: false, code: 'TENANT_BOUNDARY_VIOLATION', error: 'Cross-tenant recipient mismatch.' };
  }

  const machine = getIdentity(envelope.machineIdentity);
  if (machine && machine.revoked) {
    return { valid: false, code: 'REVOKED_MACHINE', error: `Machine '${envelope.machineIdentity}' is revoked.` };
  }
  if (machine && machine.tenant && machine.tenant !== envelope.tenant) {
    return { valid: false, code: 'TENANT_BOUNDARY_VIOLATION', error: 'Machine tenant mismatch.' };
  }

  const hasCapability =
    sender.capabilities.includes('*') ||
    sender.capabilities.includes(envelope.capabilityAuthorization);
  if (!hasCapability) {
    return {
      valid: false,
      code: 'UNAUTHORIZED_CAPABILITY',
      error: `Sender lacks capability '${envelope.capabilityAuthorization}'.`
    };
  }

  const expectedDigest = sha256Hex(canonicalizeJson(envelope.payload));
  if (expectedDigest !== envelope.payloadDigest) {
    return { valid: false, code: 'ALTERED_PAYLOAD', error: 'Payload SHA-256 digest mismatch.' };
  }

  const signingBytes = Buffer.from(envelopeSigningBody(envelope), 'utf8');
  let sigOk = false;
  try {
    sigOk = crypto.verify(
      null,
      signingBytes,
      sender.publicKeyPem,
      Buffer.from(envelope.signature, 'base64')
    );
  } catch {
    sigOk = false;
  }

  if (!sigOk) {
    return { valid: false, code: 'INVALID_SIGNATURE', error: 'Ed25519 signature verification failed.' };
  }

  if (options?.checkReplay !== false) {
    const db = getDb();
    const seen = db
      .prepare('SELECT message_id FROM big5_messages WHERE idempotency_key = ? AND verified = 1')
      .get(envelope.idempotencyKey);
    if (seen) {
      return { valid: false, code: 'REPLAY_IDEMPOTENCY', error: 'Duplicate idempotencyKey detected (replay rejected).' };
    }
    const maxSeqRow = db
      .prepare("SELECT COALESCE(MAX(sequence), 0) AS maxSeq FROM big5_messages WHERE sender_id = ? AND verified = 1 AND box = 'inbox'")
      .get(envelope.senderId) as { maxSeq: number };
    const lastSeq = Number(maxSeqRow?.maxSeq || 0);
    if (envelope.sequence <= lastSeq) {
      return {
        valid: false,
        code: 'REPLAY_SEQUENCE',
        error: `Stale sequence ${envelope.sequence} <= ${lastSeq} (replay rejected).`
      };
    }
  }

  return { valid: true, sender };
}

/**
 * Transactionally dispatch a signed BIG5 message into durable Outbox -> Inbox exchange (zero LLM tokens).
 */
export function dispatchBig5Message(
  envelope: Big5Envelope
): { ok: true; record: DurableMessageRecord } | { ok: false; code: string; error: string } {
  const now = new Date().toISOString();
  const baseMsgId = `msg-${envelope.correlationId}-${envelope.sequence}`;

  const txResult = withTransaction(db => {
    const verification = verifyBig5Envelope(envelope, { checkReplay: true });
    if (!verification.valid) {
      const dlqId = `dlq-${crypto.randomUUID().slice(0, 10)}`;
      const dlqRecord: DurableMessageRecord = {
        messageId: dlqId,
        box: 'dead_letter',
        tenant: envelope.tenant || DEFAULT_TENANT,
        envelope,
        verified: false,
        verificationError: `${verification.code}: ${verification.error}`,
        deliveryReceipts: [{ timestamp: now, receiverId: envelope.recipientId, status: 'REJECTED' }],
        acknowledgedAt: null,
        retryCount: 0,
        deadLetterReason: verification.error
      };
      db.prepare(
        `INSERT INTO big5_messages(message_id, box, tenant, sender_id, recipient_id, sequence, idempotency_key, envelope_json, verified, acknowledged_at, created_at, data_json)
         VALUES (?, 'dead_letter', ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)`
      ).run(
        dlqId,
        dlqRecord.tenant,
        envelope.senderId || 'unknown',
        envelope.recipientId || 'unknown',
        typeof envelope.sequence === 'number' ? envelope.sequence : 0,
        `${envelope.idempotencyKey || 'noidem'}:dlq:${dlqId}`,
        JSON.stringify(envelope),
        now,
        JSON.stringify(dlqRecord)
      );

      return { ok: false as const, code: verification.code, error: verification.error };
    }

    const outboxId = `${baseMsgId}-out-${crypto.randomUUID().slice(0, 6)}`;
    const outboxRecord: DurableMessageRecord = {
      messageId: outboxId,
      box: 'outbox',
      tenant: envelope.tenant,
      envelope,
      verified: true,
      deliveryReceipts: [{ timestamp: now, receiverId: envelope.recipientId, status: 'DELIVERED' }],
      acknowledgedAt: null,
      retryCount: 0
    };

    const inboxRecord: DurableMessageRecord = {
      messageId: baseMsgId,
      box: 'inbox',
      tenant: envelope.tenant,
      envelope,
      verified: true,
      deliveryReceipts: [{ timestamp: now, receiverId: envelope.recipientId, status: 'DELIVERED' }],
      acknowledgedAt: null,
      retryCount: 0
    };

    const insertStmt = db.prepare(
      `INSERT INTO big5_messages(message_id, box, tenant, sender_id, recipient_id, sequence, idempotency_key, envelope_json, verified, acknowledged_at, created_at, data_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, ?, ?)`
    );

    try {
      insertStmt.run(
        outboxId,
        'outbox',
        envelope.tenant,
        envelope.senderId,
        envelope.recipientId,
        envelope.sequence,
        `${envelope.idempotencyKey}:out`,
        JSON.stringify(envelope),
        now,
        JSON.stringify(outboxRecord)
      );
      insertStmt.run(
        baseMsgId,
        'inbox',
        envelope.tenant,
        envelope.senderId,
        envelope.recipientId,
        envelope.sequence,
        envelope.idempotencyKey,
        JSON.stringify(envelope),
        now,
        JSON.stringify(inboxRecord)
      );
    } catch (err: any) {
      return {
        ok: false as const,
        code: 'REPLAY_CONSTRAINT_CONFLICT',
        error: `Transactional constraint blocked duplicate delivery: ${err.message}`
      };
    }

    return { ok: true as const, record: inboxRecord };
  });

  if (!txResult.ok) {
    recordOtelEvent({
      name: 'big5.message.rejected',
      status: 'ERROR',
      attribution: {
        operator: 'control-plane',
        agent: envelope.senderId || 'unknown',
        machine: envelope.machineIdentity || 'unknown',
        runtimeIncarnation: envelope.runtimeIncarnationId || 'unknown',
        mission: envelope.correlationId || 'unknown',
        workspace: process.cwd(),
        permissionGrant: envelope.capabilityAuthorization || 'NONE'
      },
      attributes: { code: txResult.code, messageType: envelope.messageType, llmTokensUsed: 0 }
    });
    return txResult;
  }

  recordOtelEvent({
    name: 'big5.message.dispatched',
    kind: 'PRODUCER',
    attribution: {
      operator: 'control-plane',
      agent: envelope.senderId,
      machine: envelope.machineIdentity,
      runtimeIncarnation: envelope.runtimeIncarnationId,
      mission: envelope.correlationId,
      workspace: process.cwd(),
      permissionGrant: envelope.capabilityAuthorization
    },
    attributes: {
      tenant: envelope.tenant,
      recipientId: envelope.recipientId,
      messageType: envelope.messageType,
      sequence: envelope.sequence,
      llmTokensUsed: 0
    }
  });

  return txResult;
}

export function acknowledgeBig5Message(messageId: string): { ok: boolean; record?: DurableMessageRecord } {
  return withTransaction(db => {
    const row = db.prepare('SELECT data_json FROM big5_messages WHERE message_id = ?').get(messageId) as
      | { data_json: string }
      | undefined;
    if (!row) return { ok: false };
    const rec = JSON.parse(row.data_json) as DurableMessageRecord;
    const now = new Date().toISOString();
    rec.acknowledgedAt = now;
    db.prepare('UPDATE big5_messages SET acknowledged_at = ?, data_json = ? WHERE message_id = ?').run(
      now,
      JSON.stringify(rec),
      messageId
    );
    return { ok: true, record: rec };
  });
}

export function listBig5Messages(
  box?: 'inbox' | 'outbox' | 'dead_letter',
  recipientId?: string,
  tenant?: string
): DurableMessageRecord[] {
  const db = getDb();
  const clauses: string[] = [];
  const params: Array<string> = [];
  if (box) {
    clauses.push('box = ?');
    params.push(box);
  }
  if (recipientId) {
    clauses.push('recipient_id = ?');
    params.push(recipientId);
  }
  if (tenant) {
    clauses.push('tenant = ?');
    params.push(tenant);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(`SELECT data_json FROM big5_messages ${where} ORDER BY rowid ASC`)
    .all(...params) as Array<{ data_json: string }>;
  return rows.map(r => JSON.parse(r.data_json) as DurableMessageRecord);
}

// =========================================================================
// TRANSACTIONAL MISSION LEASES (Atomic BEGIN IMMEDIATE acquisition + monotonic fencing)
// =========================================================================

export function acquireMissionLease(params: {
  taskId: string;
  missionId: string;
  holderAgentId: string;
  tenant?: string;
  ttlSeconds?: number;
}): { ok: true; lease: MissionLease } | { ok: false; code: string; error: string } {
  const agent = getIdentity(params.holderAgentId);
  if (!agent || agent.revoked) {
    return { ok: false, code: 'INVALID_OR_REVOKED_AGENT', error: 'Agent identity is not enrolled or is revoked.' };
  }

  const leaseTenant = params.tenant || agent.tenant || DEFAULT_TENANT;
  if (agent.tenant && agent.tenant !== leaseTenant) {
    return { ok: false, code: 'TENANT_BOUNDARY_VIOLATION', error: 'Cross-tenant lease acquisition denied.' };
  }

  return withTransaction(db => {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    // Auto-expire stale active leases atomically
    const activeForTask = db
      .prepare("SELECT lease_id, expires_at, data_json FROM mission_leases WHERE task_id = ? AND status IN ('ACTIVE', 'RENEWED')")
      .all(params.taskId) as Array<{ lease_id: string; expires_at: string; data_json: string }>;

    for (const row of activeForTask) {
      if (Date.parse(row.expires_at) <= nowMs) {
        const expired = JSON.parse(row.data_json) as MissionLease;
        expired.status = 'EXPIRED';
        expired.externalOutcome = 'OUTCOME_UNKNOWN';
        db.prepare("UPDATE mission_leases SET status = 'EXPIRED', external_outcome = 'OUTCOME_UNKNOWN', data_json = ? WHERE lease_id = ?").run(
          JSON.stringify(expired),
          row.lease_id
        );
      } else {
        const existingActive = JSON.parse(row.data_json) as MissionLease;
        return {
          ok: false as const,
          code: 'TASK_ALREADY_LEASED',
          error: `Task '${params.taskId}' is actively leased by '${existingActive.holderAgentId}' (fencingToken=${existingActive.fencingToken}).`
        };
      }
    }

    // Atomically increment monotonic fencing counter
    db.prepare('UPDATE fencing_counter SET value = value + 1 WHERE id = 1').run();
    const fcRow = db.prepare('SELECT value FROM fencing_counter WHERE id = 1').get() as { value: number };
    const fencingToken = Number(fcRow.value);

    const lease: MissionLease = {
      leaseId: `lease-${crypto.randomUUID().slice(0, 10)}`,
      taskId: params.taskId,
      missionId: params.missionId,
      tenant: leaseTenant,
      holderAgentId: params.holderAgentId,
      machineIdentityId: agent.machineIdentityId,
      runtimeIncarnationId: agent.runtimeIncarnationId,
      fencingToken,
      status: 'ACTIVE',
      acquiredAt: nowIso,
      expiresAt: new Date(nowMs + (params.ttlSeconds ?? 120) * 1000).toISOString(),
      renewCount: 0,
      checkpoint: null,
      lastHeartbeatAt: nowIso,
      externalOutcome: 'OUTCOME_UNKNOWN'
    };

    db.prepare(
      `INSERT INTO mission_leases(lease_id, task_id, mission_id, tenant, holder_agent_id, fencing_token, status, expires_at, external_outcome, data_json)
       VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, 'OUTCOME_UNKNOWN', ?)`
    ).run(
      lease.leaseId,
      lease.taskId,
      lease.missionId,
      lease.tenant,
      lease.holderAgentId,
      lease.fencingToken,
      lease.expiresAt,
      JSON.stringify(lease)
    );

    return { ok: true as const, lease };
  });
}

export function renewMissionLease(
  leaseId: string,
  fencingToken: number,
  ttlSeconds: number = 120,
  checkpoint?: Record<string, any>
): { ok: true; lease: MissionLease } | { ok: false; code: string; error: string } {
  return withTransaction(db => {
    const row = db.prepare('SELECT data_json FROM mission_leases WHERE lease_id = ?').get(leaseId) as
      | { data_json: string }
      | undefined;
    if (!row) return { ok: false as const, code: 'LEASE_NOT_FOUND', error: 'Lease not found.' };
    const lease = JSON.parse(row.data_json) as MissionLease;

    if (lease.fencingToken !== fencingToken) {
      return { ok: false as const, code: 'FENCING_TOKEN_STALE', error: `Stale fencing token ${fencingToken} != ${lease.fencingToken}.` };
    }
    if (lease.status === 'CANCELLED' || lease.status === 'COMPLETED' || lease.status === 'YIELDED') {
      return { ok: false as const, code: 'LEASE_CLOSED', error: `Lease is already ${lease.status}.` };
    }
    if (Date.parse(lease.expiresAt) <= Date.now()) {
      lease.status = 'EXPIRED';
      db.prepare("UPDATE mission_leases SET status = 'EXPIRED', data_json = ? WHERE lease_id = ?").run(
        JSON.stringify(lease),
        leaseId
      );
      return { ok: false as const, code: 'LEASE_EXPIRED', error: 'Lease expired before renewal.' };
    }

    lease.status = 'RENEWED';
    lease.renewCount += 1;
    lease.lastHeartbeatAt = new Date().toISOString();
    lease.expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
    if (checkpoint) lease.checkpoint = checkpoint;

    db.prepare('UPDATE mission_leases SET status = ?, expires_at = ?, data_json = ? WHERE lease_id = ?').run(
      lease.status,
      lease.expiresAt,
      JSON.stringify(lease),
      leaseId
    );
    return { ok: true as const, lease };
  });
}

export function updateMissionLeaseState(params: {
  leaseId: string;
  fencingToken: number;
  action: 'YIELD' | 'CANCEL' | 'COMPLETE' | 'MARK_OUTCOME_UNKNOWN';
  checkpoint?: Record<string, any>;
  externalOutcome?: ExternalSideEffectOutcome;
}): { ok: true; lease: MissionLease } | { ok: false; code: string; error: string } {
  return withTransaction(db => {
    const row = db.prepare('SELECT data_json FROM mission_leases WHERE lease_id = ?').get(params.leaseId) as
      | { data_json: string }
      | undefined;
    if (!row) return { ok: false as const, code: 'LEASE_NOT_FOUND', error: 'Lease not found.' };
    const lease = JSON.parse(row.data_json) as MissionLease;

    if (lease.fencingToken !== params.fencingToken) {
      return { ok: false as const, code: 'FENCING_TOKEN_STALE', error: 'Fencing token mismatch; write rejected.' };
    }

    if (params.checkpoint) lease.checkpoint = params.checkpoint;
    lease.lastHeartbeatAt = new Date().toISOString();

    if (params.action === 'YIELD') lease.status = 'YIELDED';
    else if (params.action === 'CANCEL') lease.status = 'CANCELLED';
    else if (params.action === 'COMPLETE') {
      lease.status = 'COMPLETED';
      lease.externalOutcome = params.externalOutcome || 'COMMITTED';
    } else if (params.action === 'MARK_OUTCOME_UNKNOWN') {
      lease.status = 'OUTCOME_UNKNOWN';
      lease.externalOutcome = 'OUTCOME_UNKNOWN';
    }

    db.prepare('UPDATE mission_leases SET status = ?, external_outcome = ?, data_json = ? WHERE lease_id = ?').run(
      lease.status,
      lease.externalOutcome,
      JSON.stringify(lease),
      params.leaseId
    );

    return { ok: true as const, lease };
  });
}

export function listMissionLeases(tenant?: string): MissionLease[] {
  const db = getDb();
  const rows = tenant
    ? (db.prepare('SELECT data_json FROM mission_leases WHERE tenant = ? ORDER BY rowid ASC').all(tenant) as Array<{ data_json: string }>)
    : (db.prepare('SELECT data_json FROM mission_leases ORDER BY rowid ASC').all() as Array<{ data_json: string }>);
  return rows.map(r => JSON.parse(r.data_json) as MissionLease);
}
