import crypto from 'crypto';
import { getIdentity, sha256Hex } from './big5.ts';
import { loadPrivateKeyPem, readJsonStore, writeJsonStore } from './persistence.ts';

export interface DsseSignature {
  keyid: string;
  sig: string; // base64 Ed25519 signature over PAE
}

export interface DsseEnvelope {
  payloadType: 'application/vnd.in-toto+json';
  payload: string; // base64 of canonical JSON in-toto Statement v1
  signatures: DsseSignature[];
}

export interface InTotoSlsaStatement {
  _type: 'https://in-toto.io/Statement/v1';
  subject: Array<{
    name: string;
    digest: { sha256: string };
  }>;
  predicateType: 'https://slsa.dev/provenance/v1';
  predicate: {
    buildDefinition: {
      buildType: string;
      externalParameters: Record<string, any>;
      resolvedDependencies: Array<{ uri: string; digest: { sha256: string } }>;
    };
    runDetails: {
      builder: { id: string; version: Record<string, string> };
      metadata: { invocationId: string; startedOn: string; finishedOn: string };
    };
  };
}

export interface StoredProvenanceRecord {
  attestationId: string;
  createdAt: string;
  subjectName: string;
  subjectSha256: string;
  keyId: string;
  signerId: string;
  dsse: DsseEnvelope;
  decodedStatement: InTotoSlsaStatement;
}

const PROVENANCE_STORE_KEY = 'slsa_dsse_provenance_v1';

/**
 * Dead Simple Signing Envelope (DSSE) Pre-Authentication Encoding (PAE):
 * PAE(type, body) = "DSSEv1 " + len(type) + " " + type + " " + len(body) + " " + body
 */
export function computeDssePae(payloadType: string, payloadBytes: Buffer): Buffer {
  const typeBytes = Buffer.from(payloadType, 'utf8');
  const header = Buffer.from(`DSSEv1 ${typeBytes.length} ${payloadType} ${payloadBytes.length} `, 'utf8');
  return Buffer.concat([header, payloadBytes]);
}

export function listProvenanceAttestations(): StoredProvenanceRecord[] {
  return readJsonStore<StoredProvenanceRecord[]>(PROVENANCE_STORE_KEY, []);
}

export function issueSlsaDsseAttestation(params: {
  subjectName: string;
  subjectBytes: Buffer | string;
  buildType: string;
  externalParameters: Record<string, any>;
  resolvedDependencies?: Array<{ uri: string; digestSha256: string }>;
  invocationId: string;
  startedOn?: string;
  signerId?: string;
}): { ok: true; record: StoredProvenanceRecord } | { ok: false; error: string } {
  const signerId = params.signerId || 'machine:control-plane';
  const identity = getIdentity(signerId);
  if (!identity || identity.revoked) {
    return { ok: false, error: `Signer identity '${signerId}' unavailable or revoked.` };
  }
  const privKey = loadPrivateKeyPem(identity.keyId);
  if (!privKey) {
    return { ok: false, error: `Private key missing for keyId '${identity.keyId}'.` };
  }

  const subjectSha256 = sha256Hex(params.subjectBytes);
  const finishedOn = new Date().toISOString();

  const statement: InTotoSlsaStatement = {
    _type: 'https://in-toto.io/Statement/v1',
    subject: [{ name: params.subjectName, digest: { sha256: subjectSha256 } }],
    predicateType: 'https://slsa.dev/provenance/v1',
    predicate: {
      buildDefinition: {
        buildType: params.buildType,
        externalParameters: params.externalParameters,
        resolvedDependencies: (params.resolvedDependencies || []).map(d => ({
          uri: d.uri,
          digest: { sha256: d.digestSha256 }
        }))
      },
      runDetails: {
        builder: {
          id: `https://supercollective.local/sef/builder/${signerId}`,
          version: { node: process.version }
        },
        metadata: {
          invocationId: params.invocationId,
          startedOn: params.startedOn || finishedOn,
          finishedOn
        }
      }
    }
  };

  const payloadBytes = Buffer.from(JSON.stringify(statement), 'utf8');
  const pae = computeDssePae('application/vnd.in-toto+json', payloadBytes);
  const sig = crypto.sign(null, pae, privKey).toString('base64');

  const dsse: DsseEnvelope = {
    payloadType: 'application/vnd.in-toto+json',
    payload: payloadBytes.toString('base64'),
    signatures: [{ keyid: identity.keyId, sig }]
  };

  const record: StoredProvenanceRecord = {
    attestationId: `slsa-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    createdAt: finishedOn,
    subjectName: params.subjectName,
    subjectSha256,
    keyId: identity.keyId,
    signerId,
    dsse,
    decodedStatement: statement
  };

  const list = listProvenanceAttestations();
  list.unshift(record);
  writeJsonStore(PROVENANCE_STORE_KEY, list.slice(0, 80));

  return { ok: true, record };
}

export function verifySlsaDsseAttestation(params: {
  dsse: DsseEnvelope;
  signerId?: string;
  expectedSubjectSha256?: string;
}): {
  valid: boolean;
  code: string;
  keyId: string | null;
  subjectSha256: string | null;
  error?: string;
} {
  if (!params.dsse || params.dsse.payloadType !== 'application/vnd.in-toto+json' || !params.dsse.payload) {
    return { valid: false, code: 'MALFORMED_DSSE', keyId: null, subjectSha256: null, error: 'Malformed DSSE envelope.' };
  }
  const sigEntry = params.dsse.signatures?.[0];
  if (!sigEntry?.keyid || !sigEntry?.sig) {
    return { valid: false, code: 'MISSING_SIGNATURE', keyId: null, subjectSha256: null, error: 'No DSSE signature found.' };
  }

  const signer = getIdentity(params.signerId || 'machine:control-plane');
  if (!signer || signer.revoked) {
    return { valid: false, code: 'UNKNOWN_OR_REVOKED_SIGNER', keyId: sigEntry.keyid, subjectSha256: null, error: 'Signer identity unavailable or revoked.' };
  }
  if (signer.retiredKeyIds?.includes(sigEntry.keyid)) {
    return { valid: false, code: 'KEY_RETIRED', keyId: sigEntry.keyid, subjectSha256: null, error: 'Attestation keyId was rotated/retired.' };
  }

  let payloadBytes: Buffer;
  let statement: InTotoSlsaStatement;
  try {
    payloadBytes = Buffer.from(params.dsse.payload, 'base64');
    statement = JSON.parse(payloadBytes.toString('utf8')) as InTotoSlsaStatement;
  } catch {
    return { valid: false, code: 'INVALID_PAYLOAD', keyId: sigEntry.keyid, subjectSha256: null, error: 'Failed to decode DSSE statement payload.' };
  }

  const pae = computeDssePae(params.dsse.payloadType, payloadBytes);
  let verified = false;
  try {
    verified = crypto.verify(null, pae, signer.publicKeyPem, Buffer.from(sigEntry.sig, 'base64'));
  } catch {
    verified = false;
  }

  if (!verified) {
    return {
      valid: false,
      code: 'INVALID_DSSE_SIGNATURE',
      keyId: sigEntry.keyid,
      subjectSha256: statement.subject?.[0]?.digest?.sha256 || null,
      error: 'Ed25519 DSSE PAE signature verification failed.'
    };
  }

  const actualSubjSha = statement.subject?.[0]?.digest?.sha256 || null;
  if (params.expectedSubjectSha256 && actualSubjSha !== params.expectedSubjectSha256) {
    return {
      valid: false,
      code: 'SUBJECT_DIGEST_MISMATCH',
      keyId: sigEntry.keyid,
      subjectSha256: actualSubjSha,
      error: `Expected subject SHA-256 ${params.expectedSubjectSha256}, got ${actualSubjSha}`
    };
  }

  return {
    valid: true,
    code: 'VERIFIED_SLSA_V1',
    keyId: sigEntry.keyid,
    subjectSha256: actualSubjSha
  };
}
