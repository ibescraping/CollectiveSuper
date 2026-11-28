import crypto from 'crypto';
import {
  Big5Envelope,
  CryptoIdentity,
  DurableMessageRecord,
  ExternalSideEffectOutcome,
  IdentityKind,
  MissionLease
} from './types.ts';
import { loadPrivateKeyPem, readJsonStore, storePrivateKeyPem, writeJsonStore } from './persistence.ts';
import { recordOtelEvent } from './observability.ts';

const IDENTITIES_FILE = 'identities.json';
const BUS_FILE = 'big5-bus.json';
const LEASES_FILE = 'leases.json';
const SEQUENCES_FILE = 'big5-sequences.json';

interface BusState {
  messages: DurableMessageRecord[];
  seenIdempotencyKeys: Record<string, string>;
  lastSenderSequence: Record<string, number>;
  lastFencingToken: number;
}

function loadBusState(): BusState {
  return readJsonStore<BusState>(BUS_FILE, {
    messages: [],
    seenIdempotencyKeys: {},
    lastSenderSequence: {},
    lastFencingToken: 0
  });
}

function saveBusState(state: BusState) {
  if (state.messages.length > 2000) {
    state.messages = state.messages.slice(-2000);
  }
  writeJsonStore(BUS_FILE, state);
}

/**
 * Deterministic canonical JSON serialization (sorted keys recursively).
 */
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

export function listIdentities(): CryptoIdentity[] {
  return readJsonStore<CryptoIdentity[]>(IDENTITIES_FILE, []);
}

export function getIdentity(id: string): CryptoIdentity | null {
  return listIdentities().find(i => i.id === id) || null;
}

/**
 * Enroll a new cryptographic Ed25519 identity.
 * Never uses hostname or Linux boot ID as cryptographic identity.
 * Rejects duplicate IDs or duplicate public keys.
 */
export function enrollIdentity(params: {
  id: string;
  kind: IdentityKind;
  label: string;
  machineIdentityId: string;
  runtimeIncarnationId: string;
  capabilities: string[];
  actor?: string;
}): { ok: true; identity: CryptoIdentity } | { ok: false; code: string; error: string } {
  const identities = listIdentities();
  if (identities.some(i => i.id === params.id)) {
    return {
      ok: false,
      code: 'DUPLICATE_IDENTITY',
      error: `Cryptographic identity '${params.id}' is already enrolled.`
    };
  }

  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const fingerprint = sha256Hex(publicKeyPem);
  const keyId = `ed25519-${fingerprint.slice(0, 16)}`;

  if (identities.some(i => i.publicKeyFingerprintSha256 === fingerprint)) {
    return {
      ok: false,
      code: 'DUPLICATE_KEY',
      error: 'Duplicate Ed25519 public key detected.'
    };
  }

  storePrivateKeyPem(keyId, privateKeyPem);

  const now = new Date().toISOString();
  const identity: CryptoIdentity = {
    id: params.id,
    kind: params.kind,
    label: params.label,
    keyId,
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
        note: `Enrolled ${params.kind} Ed25519 key ${keyId}`
      }
    ],
    revoked: false,
    revokedAt: null,
    revocationReason: null
  };

  identities.push(identity);
  writeJsonStore(IDENTITIES_FILE, identities);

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
    attributes: { identityId: params.id, kind: params.kind, keyId }
  });

  return { ok: true, identity };
}

/**
 * Ensure default operator and control-plane machine identities exist (real Ed25519 keys on disk).
 */
export function ensureDefaultControlPlaneIdentities(): { operator: CryptoIdentity; machine: CryptoIdentity } {
  const existingOp = getIdentity('operator:root-admin');
  const existingMach = getIdentity('machine:control-plane');

  const op =
    existingOp ||
    (() => {
      const res = enrollIdentity({
        id: 'operator:root-admin',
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
  const identities = listIdentities();
  const idx = identities.findIndex(i => i.id === id);
  if (idx === -1) return { ok: false, error: `Identity not found: ${id}` };

  const now = new Date().toISOString();
  identities[idx].revoked = true;
  identities[idx].revokedAt = now;
  identities[idx].revocationReason = reason;
  identities[idx].enrollmentHistory.push({
    timestamp: now,
    action: 'REVOKED',
    actor,
    note: reason
  });

  writeJsonStore(IDENTITIES_FILE, identities);

  recordOtelEvent({
    name: 'big5.identity.revoked',
    status: 'OK',
    attribution: {
      operator: actor,
      agent: identities[idx].kind === 'agent' ? id : 'none',
      machine: identities[idx].machineIdentityId,
      runtimeIncarnation: identities[idx].runtimeIncarnationId,
      mission: 'identity-governance',
      workspace: process.cwd(),
      permissionGrant: 'OPERATOR_REVOKE'
    },
    attributes: { identityId: id, reason }
  });

  return { ok: true, identity: identities[idx] };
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

function nextSequenceForSender(senderId: string): number {
  const seqMap = readJsonStore<Record<string, number>>(SEQUENCES_FILE, {});
  const next = (seqMap[senderId] || 0) + 1;
  seqMap[senderId] = next;
  writeJsonStore(SEQUENCES_FILE, seqMap);
  return next;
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

  const privateKeyPem = loadPrivateKeyPem(sender.keyId);
  if (!privateKeyPem) {
    return { ok: false, code: 'MISSING_PRIVATE_KEY', error: `Private key not found for keyId ${sender.keyId}` };
  }

  const now = Date.now();
  const payloadCanonical = canonicalizeJson(params.payload);
  const payloadDigest = sha256Hex(payloadCanonical);

  const unsigned: Omit<Big5Envelope<T>, 'signature'> = {
    protocolVersion: 'BIG5/1.0',
    tenant: params.tenant || 'super-collective-default',
    senderId: params.senderId,
    recipientId: params.recipientId,
    machineIdentity: sender.machineIdentityId,
    runtimeIncarnationId: sender.runtimeIncarnationId,
    messageType: params.messageType,
    sequence: nextSequenceForSender(params.senderId),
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
 * Rejects malformed, expired, altered, unauthorized, replayed, or revoked envelopes.
 */
export function verifyBig5Envelope(
  envelope: Big5Envelope,
  options?: { checkReplay?: boolean }
): { valid: true; sender: CryptoIdentity } | { valid: false; code: string; error: string } {
  if (
    !envelope ||
    envelope.protocolVersion !== 'BIG5/1.0' ||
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
  if (sender.keyId !== envelope.keyId) {
    return { valid: false, code: 'KEY_MISMATCH', error: 'Envelope keyId does not match enrolled identity key.' };
  }

  const machine = getIdentity(envelope.machineIdentity);
  if (machine && machine.revoked) {
    return { valid: false, code: 'REVOKED_MACHINE', error: `Machine '${envelope.machineIdentity}' is revoked.` };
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
    const bus = loadBusState();
    if (bus.seenIdempotencyKeys[envelope.idempotencyKey]) {
      return { valid: false, code: 'REPLAY_IDEMPOTENCY', error: 'Duplicate idempotencyKey detected (replay rejected).' };
    }
    const lastSeq = bus.lastSenderSequence[envelope.senderId] || 0;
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
 * Dispatch a signed BIG5 message into durable Outbox -> Inbox exchange (zero LLM tokens).
 */
export function dispatchBig5Message(
  envelope: Big5Envelope
): { ok: true; record: DurableMessageRecord } | { ok: false; code: string; error: string } {
  const bus = loadBusState();
  const verification = verifyBig5Envelope(envelope, { checkReplay: true });
  const now = new Date().toISOString();
  const messageId = `msg-${envelope.correlationId}-${envelope.sequence}`;

  if (!verification.valid) {
    const dlqRecord: DurableMessageRecord = {
      messageId,
      box: 'dead_letter',
      envelope,
      verified: false,
      verificationError: `${verification.code}: ${verification.error}`,
      deliveryReceipts: [{ timestamp: now, receiverId: envelope.recipientId, status: 'REJECTED' }],
      acknowledgedAt: null,
      retryCount: 0,
      deadLetterReason: verification.error
    };
    bus.messages.push(dlqRecord);
    saveBusState(bus);

    recordOtelEvent({
      name: 'big5.message.rejected',
      status: 'ERROR',
      attribution: {
        operator: 'control-plane',
        agent: envelope.senderId,
        machine: envelope.machineIdentity,
        runtimeIncarnation: envelope.runtimeIncarnationId,
        mission: envelope.correlationId,
        workspace: process.cwd(),
        permissionGrant: envelope.capabilityAuthorization
      },
      attributes: { code: verification.code, messageType: envelope.messageType, llmTokensUsed: 0 }
    });

    return { ok: false, code: verification.code, error: verification.error };
  }

  // Record outbox + inbox atomically with idempotency & sequence watermarks
  bus.seenIdempotencyKeys[envelope.idempotencyKey] = now;
  bus.lastSenderSequence[envelope.senderId] = envelope.sequence;

  const outboxRecord: DurableMessageRecord = {
    messageId: `${messageId}-out`,
    box: 'outbox',
    envelope,
    verified: true,
    deliveryReceipts: [{ timestamp: now, receiverId: envelope.recipientId, status: 'DELIVERED' }],
    acknowledgedAt: null,
    retryCount: 0
  };

  const inboxRecord: DurableMessageRecord = {
    messageId,
    box: 'inbox',
    envelope,
    verified: true,
    deliveryReceipts: [{ timestamp: now, receiverId: envelope.recipientId, status: 'DELIVERED' }],
    acknowledgedAt: null,
    retryCount: 0
  };

  bus.messages.push(outboxRecord, inboxRecord);
  saveBusState(bus);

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
      recipientId: envelope.recipientId,
      messageType: envelope.messageType,
      sequence: envelope.sequence,
      llmTokensUsed: 0
    }
  });

  return { ok: true, record: inboxRecord };
}

export function acknowledgeBig5Message(messageId: string): { ok: boolean; record?: DurableMessageRecord } {
  const bus = loadBusState();
  const rec = bus.messages.find(m => m.messageId === messageId);
  if (!rec) return { ok: false };
  rec.acknowledgedAt = new Date().toISOString();
  saveBusState(bus);
  return { ok: true, record: rec };
}

export function listBig5Messages(box?: 'inbox' | 'outbox' | 'dead_letter', recipientId?: string): DurableMessageRecord[] {
  const bus = loadBusState();
  return bus.messages.filter(m => {
    if (box && m.box !== box) return false;
    if (recipientId && m.envelope.recipientId !== recipientId) return false;
    return true;
  });
}

// =========================================================================
// MISSION LEASES (Fencing tokens, renewal, cancellation, checkpoints, recovery)
// =========================================================================

function loadLeases(): MissionLease[] {
  return readJsonStore<MissionLease[]>(LEASES_FILE, []);
}

function saveLeases(leases: MissionLease[]) {
  writeJsonStore(LEASES_FILE, leases);
}

export function acquireMissionLease(params: {
  taskId: string;
  missionId: string;
  holderAgentId: string;
  ttlSeconds?: number;
}): { ok: true; lease: MissionLease } | { ok: false; code: string; error: string } {
  const agent = getIdentity(params.holderAgentId);
  if (!agent || agent.revoked) {
    return { ok: false, code: 'INVALID_OR_REVOKED_AGENT', error: 'Agent identity is not enrolled or is revoked.' };
  }

  const leases = loadLeases();
  const nowMs = Date.now();

  // Auto-expire stale active leases
  for (const l of leases) {
    if ((l.status === 'ACTIVE' || l.status === 'RENEWED') && Date.parse(l.expiresAt) <= nowMs) {
      l.status = 'EXPIRED';
      l.externalOutcome = 'OUTCOME_UNKNOWN';
    }
  }

  const existingActive = leases.find(
    l => l.taskId === params.taskId && (l.status === 'ACTIVE' || l.status === 'RENEWED')
  );
  if (existingActive) {
    return {
      ok: false,
      code: 'TASK_ALREADY_LEASED',
      error: `Task '${params.taskId}' is actively leased by '${existingActive.holderAgentId}' (fencingToken=${existingActive.fencingToken}).`
    };
  }

  const bus = loadBusState();
  const fencingToken = ++bus.lastFencingToken;
  saveBusState(bus);

  const nowIso = new Date(nowMs).toISOString();
  const lease: MissionLease = {
    leaseId: `lease-${crypto.randomUUID().slice(0, 10)}`,
    taskId: params.taskId,
    missionId: params.missionId,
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

  leases.push(lease);
  saveLeases(leases);
  return { ok: true, lease };
}

export function renewMissionLease(
  leaseId: string,
  fencingToken: number,
  ttlSeconds: number = 120,
  checkpoint?: Record<string, any>
): { ok: true; lease: MissionLease } | { ok: false; code: string; error: string } {
  const leases = loadLeases();
  const lease = leases.find(l => l.leaseId === leaseId);
  if (!lease) return { ok: false, code: 'LEASE_NOT_FOUND', error: 'Lease not found.' };
  if (lease.fencingToken !== fencingToken) {
    return { ok: false, code: 'FENCING_TOKEN_STALE', error: `Stale fencing token ${fencingToken} != ${lease.fencingToken}.` };
  }
  if (lease.status === 'CANCELLED' || lease.status === 'COMPLETED' || lease.status === 'YIELDED') {
    return { ok: false, code: 'LEASE_CLOSED', error: `Lease is already ${lease.status}.` };
  }
  if (Date.parse(lease.expiresAt) <= Date.now()) {
    lease.status = 'EXPIRED';
    saveLeases(leases);
    return { ok: false, code: 'LEASE_EXPIRED', error: 'Lease expired before renewal.' };
  }

  lease.status = 'RENEWED';
  lease.renewCount += 1;
  lease.lastHeartbeatAt = new Date().toISOString();
  lease.expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
  if (checkpoint) lease.checkpoint = checkpoint;
  saveLeases(leases);
  return { ok: true, lease };
}

export function updateMissionLeaseState(params: {
  leaseId: string;
  fencingToken: number;
  action: 'YIELD' | 'CANCEL' | 'COMPLETE' | 'MARK_OUTCOME_UNKNOWN';
  checkpoint?: Record<string, any>;
  externalOutcome?: ExternalSideEffectOutcome;
}): { ok: true; lease: MissionLease } | { ok: false; code: string; error: string } {
  const leases = loadLeases();
  const lease = leases.find(l => l.leaseId === params.leaseId);
  if (!lease) return { ok: false, code: 'LEASE_NOT_FOUND', error: 'Lease not found.' };
  if (lease.fencingToken !== params.fencingToken) {
    return { ok: false, code: 'FENCING_TOKEN_STALE', error: 'Fencing token mismatch; write rejected.' };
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

  saveLeases(leases);
  return { ok: true, lease };
}

export function listMissionLeases(): MissionLease[] {
  return loadLeases();
}
