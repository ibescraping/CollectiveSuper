import crypto from 'crypto';
import net from 'net';
import type { Request, Response, NextFunction } from 'express';
import { readJsonStore, withTransaction, writeJsonStore } from './persistence.ts';

const CLAIM_STORE_KEY = 'operator_auth_claim_v1';
const IN_MEMORY_SESSION_FALLBACK = crypto.randomBytes(32).toString('hex');

interface OperatorClaimRecord {
  salt: string;
  hash: string;
  claimedAt: string;
  principalId: string;
}

export interface AuthenticatedPrincipal {
  principalId: string;
  role: 'operator-admin';
  tenant: string;
  issuedAt: number;
  expiresAt: number;
}

export interface AuthenticatedRequest extends Request {
  authPrincipal?: AuthenticatedPrincipal;
}

function getSessionSigningSecret(): string {
  const configured = process.env.SEF_SESSION_SECRET?.trim();
  return configured && configured.length >= 16 ? configured : IN_MEMORY_SESSION_FALLBACK;
}

function isPlaceholderEnvPasscode(raw: string | undefined): boolean {
  if (!raw) return true;
  const trimmed = raw.trim();
  return !trimmed || trimmed === 'MY_SEF_OPERATOR_PASSCODE';
}

function hashPasscodeScrypt(passcode: string, saltHex: string): string {
  return crypto.scryptSync(passcode, Buffer.from(saltHex, 'hex'), 64).toString('hex');
}

function constantTimeStrEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function getOperatorAuthStatus(): {
  envPasscodeConfigured: boolean;
  claimed: boolean;
  claimRequired: boolean;
} {
  const envPasscodeConfigured = !isPlaceholderEnvPasscode(process.env.SEF_OPERATOR_PASSCODE);
  const claim = readJsonStore<OperatorClaimRecord | null>(CLAIM_STORE_KEY, null);
  const claimed = Boolean(claim?.hash);
  return {
    envPasscodeConfigured,
    claimed,
    claimRequired: !envPasscodeConfigured && !claimed
  };
}

export function claimOperatorPasscode(
  passcode: string
): { ok: true; token: string; principal: AuthenticatedPrincipal } | { ok: false; code: string; error: string } {
  const trimmed = typeof passcode === 'string' ? passcode.trim() : '';
  if (trimmed.length < 8) {
    return {
      ok: false,
      code: 'WEAK_PASSCODE',
      error: 'Operator passcode must be at least 8 characters.'
    };
  }

  if (!isPlaceholderEnvPasscode(process.env.SEF_OPERATOR_PASSCODE)) {
    return {
      ok: false,
      code: 'ENV_PASSCODE_ACTIVE',
      error: 'SEF_OPERATOR_PASSCODE is configured on the server; sign in with the configured passcode.'
    };
  }

  const res = withTransaction(() => {
    const existing = readJsonStore<OperatorClaimRecord | null>(CLAIM_STORE_KEY, null);
    if (existing?.hash) {
      return {
        ok: false as const,
        code: 'ALREADY_CLAIMED',
        error: 'Operator administrator passcode has already been claimed.'
      };
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = hashPasscodeScrypt(trimmed, salt);
    const record: OperatorClaimRecord = {
      salt,
      hash,
      claimedAt: new Date().toISOString(),
      principalId: 'operator:root-admin'
    };
    writeJsonStore(CLAIM_STORE_KEY, record);
    return { ok: true as const };
  });

  if (!res.ok) return res;
  const issued = issueOperatorToken('operator:root-admin');
  return { ok: true, token: issued.token, principal: issued.principal };
}

export function authenticateOperatorPasscode(
  passcode: string
): { ok: true; token: string; principal: AuthenticatedPrincipal } | { ok: false; code: string; error: string } {
  const trimmed = typeof passcode === 'string' ? passcode.trim() : '';
  if (!trimmed) {
    return { ok: false, code: 'MISSING_PASSCODE', error: 'Passcode is required.' };
  }

  const envPasscode = process.env.SEF_OPERATOR_PASSCODE?.trim();
  if (!isPlaceholderEnvPasscode(envPasscode) && envPasscode) {
    // Compare SHA-256 digests in constant time so length never leaks
    const digestInput = crypto.createHash('sha256').update(trimmed).digest('hex');
    const digestExpected = crypto.createHash('sha256').update(envPasscode).digest('hex');
    if (!constantTimeStrEqual(digestInput, digestExpected)) {
      return { ok: false, code: 'INVALID_CREDENTIALS', error: 'Invalid operator passcode.' };
    }
    const issued = issueOperatorToken('operator:root-admin');
    return { ok: true, token: issued.token, principal: issued.principal };
  }

  const claim = readJsonStore<OperatorClaimRecord | null>(CLAIM_STORE_KEY, null);
  if (!claim?.hash || !claim?.salt) {
    return {
      ok: false,
      code: 'CLAIM_REQUIRED',
      error: 'No operator passcode configured or claimed yet. Claim the initial passcode first.'
    };
  }

  const candidateHash = hashPasscodeScrypt(trimmed, claim.salt);
  if (!constantTimeStrEqual(candidateHash, claim.hash)) {
    return { ok: false, code: 'INVALID_CREDENTIALS', error: 'Invalid operator passcode.' };
  }

  const issued = issueOperatorToken(claim.principalId || 'operator:root-admin');
  return { ok: true, token: issued.token, principal: issued.principal };
}

export function issueOperatorToken(
  principalId: string = 'operator:root-admin',
  tenant: string = 'super-collective-default',
  ttlMs: number = 12 * 60 * 60 * 1000
): { token: string; principal: AuthenticatedPrincipal } {
  const now = Date.now();
  const principal: AuthenticatedPrincipal = {
    principalId,
    role: 'operator-admin',
    tenant,
    issuedAt: now,
    expiresAt: now + ttlMs
  };
  const payloadB64 = Buffer.from(JSON.stringify(principal), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSigningSecret())
    .update(payloadB64)
    .digest('base64url');
  return { token: `${payloadB64}.${sig}`, principal };
}

export function verifyOperatorBearerHeader(authHeader: string | undefined): AuthenticatedPrincipal | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSigningSecret())
    .update(payloadB64)
    .digest('base64url');

  if (!constantTimeStrEqual(sigB64, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as AuthenticatedPrincipal;
    if (!parsed.principalId || parsed.role !== 'operator-admin' || typeof parsed.expiresAt !== 'number') {
      return null;
    }
    if (Date.now() > parsed.expiresAt) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function requireOperatorAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const principal = verifyOperatorBearerHeader(req.headers.authorization);
  if (!principal) {
    return res.status(401).json({
      error: 'Authentication required. Supply a valid Authorization: Bearer operator token.',
      code: 'UNAUTHORIZED'
    });
  }
  req.authPrincipal = principal;
  next();
}

/**
 * Validate outbound worker / integration URLs against SSRF (blocks metadata IPs and non-HTTP schemes).
 */
export function validateSafeOutboundUrl(
  rawUrl: string,
  options?: { allowLoopbackInDev?: boolean }
): { ok: true; url: URL } | { ok: false; error: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: 'Invalid URL syntax.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: `Unsupported URL protocol: ${parsed.protocol}` };
  }

  const host = parsed.hostname.toLowerCase();
  if (host === 'metadata.google.internal' || host === '169.254.169.254' || host.startsWith('169.254.')) {
    return { ok: false, error: 'Cloud link-local metadata endpoints are strictly blocked.' };
  }

  if (net.isIPv4(host)) {
    const [a, b] = host.split('.').map(Number);
    const isLoopback = a === 127;
    const isPrivate = a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a === 0;
    if (isPrivate) {
      return { ok: false, error: 'Private RFC1918 addresses are blocked for unverified external URLs.' };
    }
    if (isLoopback && !options?.allowLoopbackInDev) {
      return { ok: false, error: 'Loopback target blocked.' };
    }
  } else if ((host === 'localhost' || host === '::1') && !options?.allowLoopbackInDev) {
    return { ok: false, error: 'Loopback hostname blocked.' };
  }

  return { ok: true, url: parsed };
}
