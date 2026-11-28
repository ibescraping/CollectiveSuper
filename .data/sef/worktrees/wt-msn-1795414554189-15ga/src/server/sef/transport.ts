import crypto from 'crypto';
import { Big5Envelope, CryptoIdentity } from './types.ts';
import { getIdentity, sha256Hex } from './big5.ts';
import { loadPrivateKeyPem } from './persistence.ts';

const MAX_TRANSPORT_CLOCK_SKEW_MS = 120_000;

export interface Big5TransportHeaders {
  'x-big5-sender': string;
  'x-big5-keyid': string;
  'x-big5-timestamp': string;
  'x-big5-transport-sig': string;
}

export function createBig5TransportHeaders(params: {
  senderId: string;
  method: string;
  path: string;
  rawBody: string;
}): { ok: true; headers: Big5TransportHeaders } | { ok: false; code: string; error: string } {
  const identity = getIdentity(params.senderId);
  if (!identity || identity.revoked) {
    return {
      ok: false,
      code: 'INVALID_OR_REVOKED_SENDER',
      error: `Cannot sign transport request for missing or revoked identity '${params.senderId}'.`
    };
  }
  const privKey = loadPrivateKeyPem(identity.keyId);
  if (!privKey) {
    return {
      ok: false,
      code: 'MISSING_PRIVATE_KEY',
      error: `Private key missing for keyId '${identity.keyId}'.`
    };
  }

  const ts = String(Date.now());
  const bodyDigest = sha256Hex(params.rawBody);
  const canonical = `${params.method.toUpperCase()}\n${params.path}\n${ts}\n${bodyDigest}`;
  const sig = crypto.sign(null, Buffer.from(canonical, 'utf8'), privKey).toString('base64');

  return {
    ok: true,
    headers: {
      'x-big5-sender': identity.id,
      'x-big5-keyid': identity.keyId,
      'x-big5-timestamp': ts,
      'x-big5-transport-sig': sig
    }
  };
}

export function verifyBig5TransportHeaders(params: {
  method: string;
  path: string;
  rawBody: string;
  headers: Record<string, string | string[] | undefined>;
}): { valid: true; sender: CryptoIdentity } | { valid: false; code: string; error: string } {
  const getHeader = (name: string) => {
    const val = params.headers[name] ?? params.headers[name.toLowerCase()];
    return Array.isArray(val) ? val[0] : val;
  };

  const senderId = getHeader('x-big5-sender');
  const keyId = getHeader('x-big5-keyid');
  const tsStr = getHeader('x-big5-timestamp');
  const sigB64 = getHeader('x-big5-transport-sig');

  if (!senderId || !keyId || !tsStr || !sigB64) {
    return {
      valid: false,
      code: 'MISSING_TRANSPORT_AUTH',
      error: 'Authenticated BIG5 transport requires X-BIG5-Sender, X-BIG5-KeyId, X-BIG5-Timestamp, and X-BIG5-Transport-Sig headers.'
    };
  }

  const ts = Number(tsStr);
  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > MAX_TRANSPORT_CLOCK_SKEW_MS) {
    return {
      valid: false,
      code: 'TRANSPORT_TIMESTAMP_EXPIRED',
      error: 'Transport request timestamp expired or invalid.'
    };
  }

  const identity = getIdentity(senderId);
  if (!identity) {
    return { valid: false, code: 'UNKNOWN_TRANSPORT_SENDER', error: `Unknown sender '${senderId}'.` };
  }
  if (identity.revoked) {
    return { valid: false, code: 'REVOKED_IDENTITY', error: `Identity '${senderId}' has been revoked.` };
  }
  if (identity.retiredKeyIds?.includes(keyId)) {
    return { valid: false, code: 'KEY_RETIRED', error: `Transport keyId '${keyId}' is retired.` };
  }
  if (identity.keyId !== keyId) {
    return { valid: false, code: 'KEY_MISMATCH', error: `Transport keyId '${keyId}' mismatch.` };
  }

  const bodyDigest = sha256Hex(params.rawBody);
  const canonical = `${params.method.toUpperCase()}\n${params.path}\n${tsStr}\n${bodyDigest}`;
  let verified = false;
  try {
    verified = crypto.verify(
      null,
      Buffer.from(canonical, 'utf8'),
      identity.publicKeyPem,
      Buffer.from(sigB64, 'base64')
    );
  } catch {
    verified = false;
  }

  if (!verified) {
    return { valid: false, code: 'INVALID_TRANSPORT_SIGNATURE', error: 'Ed25519 transport signature invalid.' };
  }

  return { valid: true, sender: identity };
}

/**
 * Send an authenticated signed BIG5 envelope over HTTP network transport to a remote runtime.
 */
export async function deliverSignedEnvelopeOverNetwork(params: {
  targetBaseUrl: string;
  routePath?: string;
  senderId: string;
  envelope: Big5Envelope;
  timeoutMs?: number;
}): Promise<{ ok: true; status: number; response: any } | { ok: false; code: string; error: string }> {
  const routePath = params.routePath || '/big5/deliver';
  const rawBody = JSON.stringify({ envelope: params.envelope });
  const hdrs = createBig5TransportHeaders({
    senderId: params.senderId,
    method: 'POST',
    path: routePath,
    rawBody
  });
  if (!hdrs.ok) return hdrs;

  const targetUrl = `${params.targetBaseUrl.replace(/\/+$/, '')}${routePath}`;
  try {
    const res = await fetch(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...hdrs.headers
      },
      body: rawBody,
      signal: AbortSignal.timeout(params.timeoutMs || 5000)
    });
    const text = await res.text();
    let parsed: any = {};
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { raw: text };
    }
    if (!res.ok) {
      return {
        ok: false,
        code: parsed?.code || `HTTP_${res.status}`,
        error: parsed?.error || `Transport endpoint returned HTTP ${res.status}`
      };
    }
    return { ok: true, status: res.status, response: parsed };
  } catch (err: any) {
    return {
      ok: false,
      code: 'TRANSPORT_UNREACHABLE',
      error: `Failed to reach peer BIG5 runtime at ${targetUrl}: ${err.message}`
    };
  }
}

/**
 * Fetch an artifact from a remote worker runtime using authenticated BIG5 transport headers and verify its SHA-256 digest.
 */
export async function fetchVerifiedArtifactOverNetwork(params: {
  targetBaseUrl: string;
  artifactPath: string;
  expectedSha256: string;
  requesterId: string;
}): Promise<{ ok: true; bytes: Buffer; sha256: string } | { ok: false; code: string; error: string }> {
  const routePath = `/artifacts/${encodeURIComponent(params.artifactPath)}`;
  const hdrs = createBig5TransportHeaders({
    senderId: params.requesterId,
    method: 'GET',
    path: routePath,
    rawBody: ''
  });
  if (!hdrs.ok) return hdrs;

  const url = `${params.targetBaseUrl.replace(/\/+$/, '')}${routePath}`;
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { ...hdrs.headers },
      signal: AbortSignal.timeout(5000)
    });
    if (!res.ok) {
      return { ok: false, code: `HTTP_${res.status}`, error: `Artifact fetch returned HTTP ${res.status}` };
    }
    const arrayBuf = await res.arrayBuffer();
    const bytes = Buffer.from(arrayBuf);
    const actualSha256 = sha256Hex(bytes);
    if (actualSha256 !== params.expectedSha256) {
      return {
        ok: false,
        code: 'ARTIFACT_HASH_MISMATCH',
        error: `Artifact integrity mismatch: expected ${params.expectedSha256}, got ${actualSha256}`
      };
    }
    return { ok: true, bytes, sha256: actualSha256 };
  } catch (err: any) {
    return { ok: false, code: 'ARTIFACT_FETCH_ERROR', error: err.message };
  }
}
