import crypto from 'crypto';
import net from 'net';
import type { Request, Response, NextFunction } from 'express';
import { readJsonStore, withTransaction, writeJsonStore } from './persistence.ts';

const CLAIM_STORE_KEY = 'operator_auth_claim_v1';
const AGENT_TOKENS_STORE_KEY = 'external_agent_tokens_v1';
const IN_MEMORY_SESSION_FALLBACK = crypto.randomBytes(32).toString('hex');
const SESSION_TOKEN_AUDIENCE = 'super-collective-control-plane';

interface OperatorClaimRecord {
  salt: string;
  hash: string;
  claimedAt: string;
  principalId: string;
}

export interface ExternalAgentTokenRecord {
  tokenId: string;
  label: string;
  principalId: string;
  capabilities: string[];
  tenant?: string;
  createdBy: string;
  createdAt: string;
  expiresAt: number;
  revoked: boolean;
  revokedAt?: string;
}

export interface AuthenticatedPrincipal {
  audience: string;
  principalId: string;
  role: 'operator-admin' | 'external-agent';
  capabilities?: string[];
  tokenId?: string;
  tenant: string;
  issuedAt: number;
  expiresAt: number;
}

export interface AuthenticatedRequest extends Request {
  authPrincipal?: AuthenticatedPrincipal;
}

function hasConfiguredSessionSigningSecret(): boolean {
  const configured = process.env.SEF_SESSION_SECRET?.trim();
  return Boolean(configured && Buffer.byteLength(configured, 'utf8') >= 32);
}

export function assertOperatorAuthConfiguration(): void {
  if (process.env.NODE_ENV !== 'production') return;
  const missing: string[] = [];
  if (!hasConfiguredSessionSigningSecret()) {
    missing.push('SEF_SESSION_SECRET (at least 32 bytes)');
  }
  if (!hasConfiguredOperatorPasscode()) {
    missing.push('SEF_OPERATOR_PASSCODE (at least 16 bytes)');
  }
  if (missing.length > 0) {
    throw new Error('Production operator authentication is misconfigured. Set ' + missing.join(' and ') + ' using a managed secret store.');
  }
}

function getSessionSigningSecret(): string {
  const configured = process.env.SEF_SESSION_SECRET?.trim();
  if (configured && Buffer.byteLength(configured, 'utf8') >= 32) return configured;
  assertOperatorAuthConfiguration();
  return IN_MEMORY_SESSION_FALLBACK;
}

function isPlaceholderEnvPasscode(raw: string | undefined): boolean {
  if (!raw) return true;
  const trimmed = raw.trim();
  return !trimmed || trimmed === 'MY_SEF_OPERATOR_PASSCODE';
}

function hasConfiguredOperatorPasscode(): boolean {
  const passcode = process.env.SEF_OPERATOR_PASSCODE?.trim();
  return Boolean(passcode && !isPlaceholderEnvPasscode(passcode) && Buffer.byteLength(passcode, 'utf8') >= 16);
}

export function isInitialOperatorClaimEnabled(): boolean {
  if (process.env.NODE_ENV === 'production' || !isPlaceholderEnvPasscode(process.env.SEF_OPERATOR_PASSCODE)) {
    return false;
  }
  const claim = readJsonStore<OperatorClaimRecord | null>(CLAIM_STORE_KEY, null);
  return !claim?.hash;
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
  sessionSigningSecretConfigured: boolean;
  claimEnabled: boolean;
  claimed: boolean;
  claimRequired: boolean;
} {
  const envPasscodeConfigured = hasConfiguredOperatorPasscode();
  const sessionSigningSecretConfigured = hasConfiguredSessionSigningSecret();
  const claimEnabled = isInitialOperatorClaimEnabled();
  const claim = readJsonStore<OperatorClaimRecord | null>(CLAIM_STORE_KEY, null);
  const claimed = Boolean(claim?.hash);
  return {
    envPasscodeConfigured,
    sessionSigningSecretConfigured,
    claimEnabled,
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
    audience: SESSION_TOKEN_AUDIENCE,
    principalId,
    role: 'operator-admin',
    capabilities: ['*'],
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

export function issueExternalAgentToken(params: {
  label: string;
  capabilities: string[];
  createdBy: string;
  tenant?: string;
  ttlHours?: number;
}): { ok: true; token: string; record: ExternalAgentTokenRecord } | { ok: false; error: string } {
  const label = String(params.label || '').trim();
  if (!label || label.length > 80) {
    return { ok: false, error: 'label must be 1 to 80 characters.' };
  }
  const rawCapabilities = Array.isArray(params.capabilities) ? params.capabilities : [];
  if (rawCapabilities.length === 0 || rawCapabilities.length > 32 ||
      rawCapabilities.some(scope =>
        typeof scope !== 'string' ||
        scope.length > 96 ||
        !/^[a-z][a-z0-9-]*(?::[a-z][a-z0-9-]*){1,3}$/.test(scope)
      )) {
    return { ok: false, error: 'Capabilities must contain 1 to 32 explicit, valid named scopes.' };
  }
  const capabilities = Array.from(new Set(rawCapabilities));
  const createdBy = typeof params.createdBy === 'string' ? params.createdBy.trim() : '';
  const tenant = typeof params.tenant === 'string' && params.tenant.trim()
    ? params.tenant.trim()
    : 'super-collective-default';
  if (!createdBy || createdBy.length > 160 || tenant.length > 128) {
    return { ok: false, error: 'createdBy and tenant must be valid bounded identifiers.' };
  }
  const requestedTtl = params.ttlHours === undefined ? 24 : Number(params.ttlHours);
  if (!Number.isFinite(requestedTtl)) {
    return { ok: false, error: 'ttlHours must be a finite number between 1 and 720.' };
  }
  const ttlHours = Math.min(720, Math.max(1, requestedTtl));
  const now = Date.now();
  const expiresAt = now + ttlHours * 60 * 60 * 1000;
  const tokenId = `agtok-${crypto.randomBytes(8).toString('hex')}`;
  const principalId = `external-agent:${tokenId}`;

  const record: ExternalAgentTokenRecord = {
    tokenId,
    label,
    principalId,
    capabilities,
    tenant,
    createdBy,
    createdAt: new Date(now).toISOString(),
    expiresAt,
    revoked: false
  };

  withTransaction(() => {
    const list = readJsonStore<ExternalAgentTokenRecord[]>(AGENT_TOKENS_STORE_KEY, []);
    list.push(record);
    writeJsonStore(AGENT_TOKENS_STORE_KEY, list);
  });

  const principal: AuthenticatedPrincipal = {
    audience: SESSION_TOKEN_AUDIENCE,
    principalId,
    role: 'external-agent',
    capabilities,
    tokenId,
    tenant,
    issuedAt: now,
    expiresAt
  };
  const payloadB64 = Buffer.from(JSON.stringify(principal), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSigningSecret())
    .update(payloadB64)
    .digest('base64url');
  return { ok: true, token: `${payloadB64}.${sig}`, record };
}

export function listExternalAgentTokens(): ExternalAgentTokenRecord[] {
  return readJsonStore<ExternalAgentTokenRecord[]>(AGENT_TOKENS_STORE_KEY, []).slice().reverse();
}

export function revokeExternalAgentToken(tokenId: string): { ok: boolean; record?: ExternalAgentTokenRecord; error?: string } {
  let updated: ExternalAgentTokenRecord | undefined;
  withTransaction(() => {
    const list = readJsonStore<ExternalAgentTokenRecord[]>(AGENT_TOKENS_STORE_KEY, []);
    const target = list.find(t => t.tokenId === tokenId);
    if (target) {
      target.revoked = true;
      target.revokedAt = new Date().toISOString();
      updated = target;
      writeJsonStore(AGENT_TOKENS_STORE_KEY, list);
    }
  });
  if (!updated) return { ok: false, error: `Agent token '${tokenId}' not found.` };
  return { ok: true, record: updated };
}


const TERMINAL_WS_TICKET_TTL_MS = 30_000;
const TERMINAL_WS_TICKET_MAX_ENTRIES = 4096;

interface TerminalWebSocketTicketRecord {
  principal: AuthenticatedPrincipal;
  sessionId: string;
  expiresAt: number;
}

const terminalWebSocketTickets = new Map<string, TerminalWebSocketTicketRecord>();

function hashTerminalWebSocketTicket(ticket: string): string {
  return crypto.createHash('sha256').update(ticket, 'utf8').digest('hex');
}

function pruneTerminalWebSocketTickets(now: number): void {
  for (const [hash, record] of terminalWebSocketTickets) {
    if (record.expiresAt <= now || record.principal.expiresAt <= now) {
      terminalWebSocketTickets.delete(hash);
    }
  }
  while (terminalWebSocketTickets.size >= TERMINAL_WS_TICKET_MAX_ENTRIES) {
    const oldest = terminalWebSocketTickets.keys().next();
    if (oldest.done) break;
    terminalWebSocketTickets.delete(oldest.value);
  }
}

/**
 * Mint a short-lived, one-use browser WebSocket ticket. Long-lived bearer credentials
 * stay in the Authorization header and are never placed in the WebSocket URL.
 */
export function issueTerminalWebSocketTicket(
  principal: AuthenticatedPrincipal,
  sessionId: string,
  now: number = Date.now()
): { ok: true; ticket: string; expiresAt: number } | { ok: false; code: string; error: string } {
  const cleanSessionId = typeof sessionId === 'string' ? sessionId.trim() : '';
  if (principal.role !== 'operator-admin' || !principal.principalId ||
      !Number.isFinite(principal.expiresAt) || principal.expiresAt <= now) {
    return { ok: false, code: 'OPERATOR_AUTH_REQUIRED', error: 'A valid operator-admin principal is required.' };
  }
  if (!cleanSessionId || cleanSessionId.length > 160) {
    return { ok: false, code: 'INVALID_SESSION_ID', error: 'A sessionId between 1 and 160 characters is required.' };
  }

  pruneTerminalWebSocketTickets(now);
  const ticket = crypto.randomBytes(32).toString('base64url');
  const expiresAt = Math.min(now + TERMINAL_WS_TICKET_TTL_MS, principal.expiresAt);
  terminalWebSocketTickets.set(hashTerminalWebSocketTicket(ticket), {
    principal: { ...principal },
    sessionId: cleanSessionId,
    expiresAt
  });
  return { ok: true, ticket, expiresAt };
}

/**
 * Consume a WebSocket ticket exactly once. A mismatch consumes the ticket too,
 * preventing an attacker from probing a ticket against several session IDs.
 */
export function consumeTerminalWebSocketTicket(
  ticket: string | null | undefined,
  sessionId: string,
  now: number = Date.now()
): AuthenticatedPrincipal | null {
  if (typeof ticket !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(ticket) ||
      typeof sessionId !== 'string' || !sessionId) return null;

  const hash = hashTerminalWebSocketTicket(ticket);
  const record = terminalWebSocketTickets.get(hash);
  if (!record) return null;
  terminalWebSocketTickets.delete(hash);

  if (record.expiresAt <= now ||
      record.principal.expiresAt <= now ||
      record.sessionId !== sessionId) {
    return null;
  }
  return { ...record.principal };
}

export function getPrincipalCapabilities(principal: AuthenticatedPrincipal | null | undefined): string[] {
  if (!principal) return ['public:discovery'];
  if (principal.role === 'operator-admin') return ['*'];
  return Array.isArray(principal.capabilities) ? principal.capabilities : [];
}

export function hasPrincipalCapabilities(
  principal: AuthenticatedPrincipal | null | undefined,
  requiredCapabilities: string[]
): boolean {
  if (requiredCapabilities.length === 0 || requiredCapabilities.includes('public:discovery')) {
    return true;
  }
  if (!principal) return false;
  const granted = getPrincipalCapabilities(principal);
  if (granted.includes('*')) return true;
  return requiredCapabilities.every(reqCap => {
    if (granted.includes(reqCap)) return true;
    const prefix = reqCap.split(':')[0];
    return granted.includes(`${prefix}:*`);
  });
}

export function verifyOperatorBearerHeader(
  authHeader: string | undefined,
  options: { nowMs?: number } = {}
): AuthenticatedPrincipal | null {
  if (typeof authHeader !== 'string' || authHeader.length > 12_000) return null;
  const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(authHeader);
  if (!match) return null;

  const token = match[1];
  const [payloadB64, sigB64] = token.split('.');
  if (!payloadB64 || !sigB64 || payloadB64.length > 10_000 || sigB64.length > 128) return null;

  try {
    const expectedSig = crypto
      .createHmac('sha256', getSessionSigningSecret())
      .update(payloadB64)
      .digest('base64url');
    if (!constantTimeStrEqual(sigB64, expectedSig)) return null;

    const decoded = Buffer.from(payloadB64, 'base64url').toString('utf8');
    const parsed = JSON.parse(decoded) as AuthenticatedPrincipal;
    const now = Number.isFinite(options.nowMs) ? Number(options.nowMs) : Date.now();

    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.audience !== SESSION_TOKEN_AUDIENCE ||
      typeof parsed.principalId !== 'string' ||
      !parsed.principalId.trim() ||
      parsed.principalId.length > 160 ||
      (parsed.role !== 'operator-admin' && parsed.role !== 'external-agent') ||
      typeof parsed.tenant !== 'string' ||
      !parsed.tenant.trim() ||
      parsed.tenant.length > 128 ||
      !Number.isFinite(parsed.issuedAt) ||
      !Number.isFinite(parsed.expiresAt) ||
      parsed.expiresAt <= parsed.issuedAt ||
      parsed.issuedAt > now + 60_000 ||
      parsed.expiresAt <= now
    ) {
      return null;
    }

    if (parsed.role === 'external-agent') {
      if (
        typeof parsed.tokenId !== 'string' ||
        !/^agtok-[a-f0-9]{16}$/.test(parsed.tokenId) ||
        !Array.isArray(parsed.capabilities) ||
        parsed.capabilities.length === 0 ||
        parsed.capabilities.some(scope => typeof scope !== 'string')
      ) return null;

      const list = readJsonStore<ExternalAgentTokenRecord[]>(AGENT_TOKENS_STORE_KEY, []);
      const record = list.find(item => item.tokenId === parsed.tokenId);
      if (
        !record ||
        record.revoked ||
        record.expiresAt <= now ||
        record.principalId !== parsed.principalId ||
        record.expiresAt !== parsed.expiresAt ||
        (record.tenant !== undefined && record.tenant !== parsed.tenant) ||
        Date.parse(record.createdAt) !== parsed.issuedAt
      ) return null;

      const storedCapabilities = Array.isArray(record.capabilities) ? [...record.capabilities].sort() : [];
      const tokenCapabilities = [...parsed.capabilities].sort();
      if (JSON.stringify(storedCapabilities) !== JSON.stringify(tokenCapabilities)) return null;

      if (parsed.expiresAt - parsed.issuedAt > 720 * 60 * 60 * 1000) return null;
    }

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
  if (principal.role !== 'operator-admin') {
    return res.status(403).json({
      error: 'Operator administrator role required for this endpoint.',
      code: 'FORBIDDEN'
    });
  }
  req.authPrincipal = principal;
  next();
}

function parseIpv4Quad(ip: string): [number, number, number, number] | null {
  if (!net.isIPv4(ip)) return null;
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return [parts[0], parts[1], parts[2], parts[3]];
}

function classifyIpv4(octets: [number, number, number, number]): 'metadata' | 'loopback' | 'private' | 'public' {
  const [a, b] = octets;
  if (a === 169 && b === 254) return 'metadata';
  if (a === 127) return 'loopback';
  if (
    a === 0 ||
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 192 && b === 0) ||
    (a === 192 && b === 88 && octets[2] === 99) ||
    (a === 198 && b === 51 && octets[2] === 100) ||
    (a === 203 && b === 0 && octets[2] === 113) ||
    a >= 224
  ) {
    return 'private';
  }
  return 'public';
}

function expandIpv6Words(rawIp: string): number[] | null {
  let addr = rawIp.toLowerCase();
  const zoneIdx = addr.indexOf('%');
  if (zoneIdx !== -1) addr = addr.slice(0, zoneIdx);

  // Convert trailing dotted-quad (e.g., ::ffff:127.0.0.1) to two 16-bit hex words
  const lastColon = addr.lastIndexOf(':');
  if (lastColon !== -1 && addr.slice(lastColon + 1).includes('.')) {
    const quad = parseIpv4Quad(addr.slice(lastColon + 1));
    if (!quad) return null;
    const hi = ((quad[0] << 8) | quad[1]).toString(16);
    const lo = ((quad[2] << 8) | quad[3]).toString(16);
    addr = `${addr.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const doubleColonParts = addr.split('::');
  if (doubleColonParts.length > 2) return null;

  const parseGroups = (seg: string): number[] | null => {
    if (!seg) return [];
    const groups = seg.split(':');
    const nums: number[] = [];
    for (const g of groups) {
      if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
      nums.push(parseInt(g, 16));
    }
    return nums;
  };

  if (doubleColonParts.length === 1) {
    const words = parseGroups(doubleColonParts[0]);
    return words && words.length === 8 ? words : null;
  }

  const left = parseGroups(doubleColonParts[0]);
  const right = parseGroups(doubleColonParts[1]);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array(missing).fill(0), ...right];
}

function classifyIpv6(ip: string): 'metadata' | 'loopback' | 'private' | 'public' | 'invalid' {
  const words = expandIpv6Words(ip);
  if (!words) return 'invalid';

  const allZeroPrefix = words.slice(0, 7).every(w => w === 0);
  if (allZeroPrefix && words[7] === 0) return 'private'; // :: unspecified
  if (allZeroPrefix && words[7] === 1) return 'loopback'; // ::1 loopback

  // IPv4-mapped (::ffff:a.b.c.d) or IPv4-compatible (::a.b.c.d)
  const isV4Mapped = words.slice(0, 5).every(w => w === 0) && words[5] === 0xffff;
  const isV4Compat = words.slice(0, 6).every(w => w === 0) && (words[6] !== 0 || words[7] > 1);
  if (isV4Mapped || isV4Compat) {
    const v4: [number, number, number, number] = [
      (words[6] >> 8) & 0xff,
      words[6] & 0xff,
      (words[7] >> 8) & 0xff,
      words[7] & 0xff
    ];
    return classifyIpv4(v4);
  }

  // Only global-unicast 2000::/3 addresses are accepted for external requests.
  if ((words[0] & 0xe000) !== 0x2000) return 'private';
  // IANA special-purpose / transition / documentation ranges.
  if (words[0] === 0x2001 && words[1] <= 0x01ff) return 'private'; // 2001::/23
  if (words[0] === 0x2001 && words[1] === 0x0db8) return 'private'; // 2001:db8::/32
  if (words[0] === 0x2002) return 'private'; // 6to4 transition
  if (words[0] === 0x3fff && (words[1] & 0xf000) === 0) return 'private'; // 3fff::/20

  return 'public';
}

/**
 * Validate outbound worker / integration URLs against internal network access (blocks metadata IPs,
 * IPv4/IPv6 loopback/private/link-local ranges, internal hostnames, credentials, and non-HTTP schemes).
 */
export function validateSafeOutboundUrl(
  rawUrl: string,
  options?: { allowLoopbackInDev?: boolean; allowLoopbackOnly?: boolean }
): { ok: true; url: URL } | { ok: false; error: string } {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl.length > 8192 ||
      /[\\\\\u0000-\u001f\u007f]/.test(rawUrl)) {
    return { ok: false, error: 'Outbound URL is empty, oversized, or contains prohibited control characters.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: 'Invalid URL syntax.' };
  }

  const allowLoopbackInDev = options?.allowLoopbackInDev === true && process.env.NODE_ENV !== 'production';
  const allowLoopbackOnly = options?.allowLoopbackOnly === true;

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: `Unsupported URL protocol: ${parsed.protocol}` };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Embedded credentials are prohibited in outbound URLs.' };
  }

  const cleanHost = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  const bareHost = cleanHost.replace(/^\[|\]$/g, '');
  if (!bareHost) {
    return { ok: false, error: 'URL hostname is required.' };
  }

  if (
    bareHost === 'metadata.google.internal' ||
    bareHost === 'metadata.goog' ||
    bareHost.endsWith('.internal') ||
    bareHost.endsWith('.local')
  ) {
    return { ok: false, error: 'Internal and cloud metadata endpoints are strictly blocked.' };
  }

  const ipv4Quad = parseIpv4Quad(bareHost);
  if (ipv4Quad) {
    const cls = classifyIpv4(ipv4Quad);
    if (cls === 'metadata') {
      return { ok: false, error: 'Cloud link-local metadata endpoints are strictly blocked.' };
    }
    if (cls === 'private') {
      return { ok: false, error: 'Private or reserved IPv4 addresses are blocked for external URLs.' };
    }
    if (cls === 'loopback' && !allowLoopbackInDev && !allowLoopbackOnly) {
      return { ok: false, error: 'Loopback target blocked.' };
    }
    return { ok: true, url: parsed };
  }

  if (net.isIPv6(bareHost)) {
    const cls = classifyIpv6(bareHost);
    if (cls === 'invalid') {
      return { ok: false, error: 'Invalid IPv6 host address.' };
    }
    if (cls === 'metadata') {
      return { ok: false, error: 'IPv6 link-local metadata endpoints are strictly blocked.' };
    }
    if (cls === 'private') {
      return { ok: false, error: 'Private or reserved IPv6 addresses are blocked for external URLs.' };
    }
    if (cls === 'loopback' && !allowLoopbackInDev && !allowLoopbackOnly) {
      return { ok: false, error: 'IPv6 loopback target blocked.' };
    }
    return { ok: true, url: parsed };
  }

  if (
    (bareHost === 'localhost' || bareHost.endsWith('.localhost')) &&
    !allowLoopbackInDev && !allowLoopbackOnly
  ) {
    return { ok: false, error: 'Loopback hostname blocked.' };
  }

  return { ok: true, url: parsed };
}
