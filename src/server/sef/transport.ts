import crypto from 'crypto';
import { Big5Envelope, CryptoIdentity } from './types.ts';
import { getIdentity, sha256Hex } from './big5.ts';
import { loadPrivateKeyPem } from './persistence.ts';
import { safeOutboundRequest } from './safeOutboundHttp.ts';
import { validateSafeOutboundUrl } from './auth.ts';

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

function buildSafePeerUrl(
  targetBaseUrl: string,
  routePath: string
): { ok: true; url: string } | { ok: false; code: string; error: string } {
  const hasControl = Array.from(routePath || '').some(character => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127;
  });
  if (
    typeof routePath !== 'string' ||
    !routePath.startsWith('/') ||
    routePath.startsWith('//') ||
    routePath.includes(String.fromCharCode(92)) ||
    routePath.includes('?') ||
    routePath.includes('#') ||
    hasControl ||
    routePath.length > 2048
  ) {
    return { ok: false, code: 'INVALID_TRANSPORT_PATH', error: 'Transport route path must be a bounded absolute path without authority, query, or fragment syntax.' };
  }

  const checked = validateSafeOutboundUrl(targetBaseUrl);
  if (!checked.ok) return { ok: false, code: 'UNSAFE_TRANSPORT_TARGET', error: checked.error };
  if (checked.url.search || checked.url.hash) {
    return { ok: false, code: 'INVALID_TRANSPORT_BASE_URL', error: 'Transport base URL cannot contain a query or fragment.' };
  }

  let basePath = checked.url.pathname;
  while (basePath.endsWith('/')) basePath = basePath.slice(0, -1);
  const combined = checked.url.origin + basePath + routePath;
  const finalCheck = validateSafeOutboundUrl(combined);
  if (!finalCheck.ok || finalCheck.url.origin !== checked.url.origin) {
    return { ok: false, code: 'UNSAFE_TRANSPORT_TARGET', error: finalCheck.ok ? 'Transport route changed the target origin.' : finalCheck.error };
  }
  return { ok: true, url: finalCheck.url.toString() };
}

function parseTransportJson(bytes: Buffer): any {
  const text = bytes.toString('utf8');
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text.slice(0, 2048) };
  }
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
  const target = buildSafePeerUrl(params.targetBaseUrl, routePath);
  if (!target.ok) return target;

  const rawBody = JSON.stringify({ envelope: params.envelope });
  const hdrs = createBig5TransportHeaders({
    senderId: params.senderId,
    method: 'POST',
    path: routePath,
    rawBody
  });
  if (!hdrs.ok) return hdrs;

  const result = await safeOutboundRequest(target.url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...hdrs.headers
    },
    body: rawBody,
    timeoutMs: params.timeoutMs || 5000,
    maxResponseBytes: 1024 * 1024
  });
  if (!result.ok) return result;

  const parsed = parseTransportJson(result.response.body);
  if (result.response.status < 200 || result.response.status >= 300) {
    return {
      ok: false,
      code: parsed?.code || `HTTP_${result.response.status}`,
      error: parsed?.error || `Transport endpoint returned HTTP ${result.response.status}`
    };
  }
  return { ok: true, status: result.response.status, response: parsed };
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
  if (typeof params.artifactPath !== 'string' || !params.artifactPath.trim() || params.artifactPath.length > 1024) {
    return { ok: false, code: 'INVALID_ARTIFACT_PATH', error: 'A bounded artifact path is required.' };
  }
  if (!/^[a-f0-9]{64}$/i.test(params.expectedSha256)) {
    return { ok: false, code: 'INVALID_ARTIFACT_DIGEST', error: 'Expected SHA-256 must be exactly 64 hexadecimal characters.' };
  }

  const routePath = `/artifacts/${encodeURIComponent(params.artifactPath)}`;
  const target = buildSafePeerUrl(params.targetBaseUrl, routePath);
  if (!target.ok) return target;

  const hdrs = createBig5TransportHeaders({
    senderId: params.requesterId,
    method: 'GET',
    path: routePath,
    rawBody: ''
  });
  if (!hdrs.ok) return hdrs;

  const result = await safeOutboundRequest(target.url, {
    method: 'GET',
    headers: { ...hdrs.headers },
    timeoutMs: 5000,
    maxResponseBytes: 50 * 1024 * 1024
  });
  if (!result.ok) return result;
  if (result.response.status < 200 || result.response.status >= 300) {
    return {
      ok: false,
      code: `HTTP_${result.response.status}`,
      error: `Artifact fetch returned HTTP ${result.response.status}`
    };
  }

  const bytes = result.response.body;
  const actualSha256 = sha256Hex(bytes);
  if (actualSha256.toLowerCase() !== params.expectedSha256.toLowerCase()) {
    return {
      ok: false,
      code: 'ARTIFACT_HASH_MISMATCH',
      error: `Artifact integrity mismatch: expected ${params.expectedSha256}, got ${actualSha256}`
    };
  }
  return { ok: true, bytes, sha256: actualSha256 };
}
