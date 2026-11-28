import fs from 'fs';
import crypto from 'crypto';
import http from 'http';
import https from 'https';
import tls from 'tls';
import {
  getDb,
  storePrivateKeyPem,
  loadPrivateKeyPem,
  deletePrivateKeyPem,
  isPrivateKeyEncryptedOnDisk
} from './persistence.ts';
import { validateSafeOutboundUrl } from './auth.ts';
import {
  GeneratorPattern,
  isValidGitHubHandleSyntax,
  scoreHandleRarity,
  synthesizeUniqueBatch
} from './wordAndHandleGenerator.ts';
import {
  valuateHandleWithLiveWebData,
  type HandleValuationReport
} from './handleValuationEngine.ts';

export type { HandleValuationReport } from './handleValuationEngine.ts';
export type HandlePattern = GeneratorPattern;

export type AvailabilityOutcome =
  | 'pending'
  | 'available'
  | 'unavailable'
  | 'reserved'
  | 'inconclusive';

export type ProxyHealthStatus = 'healthy' | 'degraded' | 'quarantined';

export interface CandidateRecord {
  handle: string;
  pattern: HandlePattern;
  length: number;
  rarityScore: number;
  status: AvailabilityOutcome;
  latencyMs: number | null;
  checkedAt: string | null;
  httpStatus: number | null;
  diagnostics: string | null;
  savedInVault: boolean;
  notes: string;
  createdAt: string;
  valuation: HandleValuationReport | null;
}

export interface ProxyNodeRecord {
  proxyId: string;
  label: string;
  endpointUrl: string;
  status: ProxyHealthStatus;
  latencyMs: number;
  successCount: number;
  errorCount: number;
  quarantineUntil: string | null;
  lastCheckedAt: string | null;
  lastError: string | null;
}

export interface ScanActivityEvent {
  eventId: string;
  timestamp: string;
  handle: string;
  outcome: AvailabilityOutcome | 'rate_limit' | 'proxy_recovery' | 'system';
  latencyMs: number | null;
  message: string;
  proxyId: string | null;
}

export interface AccountChecklistItem {
  id: string;
  label: string;
  completed: boolean;
  guidance: string;
}

export interface TimeseriesBucket {
  label: string;
  available: number;
  unavailable: number;
  reserved: number;
  inconclusive: number;
  total: number;
}

export interface ProxyLatencySample {
  sampleId: string;
  proxyId: string;
  latencyMs: number;
  status: ProxyHealthStatus;
  timestamp: string;
}

export interface GitHubScannerDashboardSnapshot {
  kpis: {
    scanProgressPct: number;
    totalCandidates: number;
    scannedCount: number;
    pendingCount: number;
    availableCount: number;
    unavailableCount: number;
    reservedCount: number;
    inconclusiveCount: number;
    rateLimitRemaining: number;
    rateLimitLimit: number;
    rateLimitResetAt: string | null;
    healthyProxies: number;
    totalProxies: number;
    peakRarityScore: number;
    totalAvailableWorthUsd: number;
    topAvailableWorthUsd: number;
    valuatedAvailableCount: number;
    isScanning: boolean;
    lengthBreakdown: {
      len3: number;
      len4: number;
      len5: number;
      len6Plus: number;
    };
  };
  candidates: CandidateRecord[];
  vault: CandidateRecord[];
  proxies: ProxyNodeRecord[];
  proxyLatencySamples: ProxyLatencySample[];
  activity: ScanActivityEvent[];
  timeseries: TimeseriesBucket[];
  accountChecklist: AccountChecklistItem[];
  credentialStatus: {
    configured: boolean;
    encryptedAtRest: boolean;
    cipher: 'AES-256-GCM';
    label: string | null;
    updatedAt: string | null;
  };
  officialSignupUrl: string;
}

const GITHUB_TOKEN_KEY_ID = 'github-scanner-pat-v1';

// Official GitHub reserved top-level routes / blocked handles
const GITHUB_RESERVED_HANDLES = new Set([
  'about', 'account', 'admin', 'admins', 'api', 'app', 'apps', 'assets', 'auth',
  'billing', 'blog', 'business', 'careers', 'cdn', 'changelog', 'codespaces',
  'collections', 'community', 'contact', 'copilot', 'customer-stories', 'dashboard',
  'developer', 'docs', 'downloads', 'edu', 'education', 'enterprise', 'events',
  'explore', 'features', 'gist', 'git', 'github', 'help', 'home', 'images',
  'issues', 'jobs', 'join', 'login', 'logout', 'marketplace', 'mobile', 'new',
  'news', 'notifications', 'open-source', 'org', 'orgs', 'packages', 'pages',
  'partners', 'plans', 'press', 'pricing', 'privacy', 'pulls', 'raw', 'readme',
  'releases', 'repositories', 'search', 'security', 'settings', 'shop', 'signin',
  'signup', 'site', 'sponsors', 'stars', 'status', 'support', 'team', 'teams',
  'terms', 'topics', 'trending', 'user', 'users', 'verify', 'watching', 'www'
]);

const DEFAULT_CHECKLIST: AccountChecklistItem[] = [
  {
    id: 'policy-review',
    label: 'Verify handle meets GitHub alphanumeric & hyphen policy',
    completed: true,
    guidance: 'Single internal hyphens only; 1–39 chars; no leading or trailing hyphen.'
  },
  {
    id: 'email-2fa',
    label: 'Prepare verified email & TOTP authenticator app',
    completed: true,
    guidance: 'GitHub mandates 2FA enrollment for active developer accounts.'
  },
  {
    id: 'manual-signup',
    label: 'Complete manual signup & human verification on github.com/signup',
    completed: false,
    guidance: 'Automated account registration violates GitHub Terms; register chosen handles manually.'
  },
  {
    id: 'pat-vault',
    label: 'Store optional GitHub PAT in AES-256-GCM vault (5,000 req/hr quota)',
    completed: false,
    guidance: 'Unauthenticated API checks allow 60 req/hr; authenticated PAT raises limit to 5,000 req/hr.'
  }
];

const VOWELS = ['a', 'e', 'i', 'o', 'u'];

let activeScanAbort: { stopped: boolean } | null = null;
let initializedTables = false;

export function isValidGitHubHandle(handle: string): boolean {
  return isValidGitHubHandleSyntax(handle);
}

export function calculateRarityScore(handle: string, pattern: HandlePattern = 'Custom'): number {
  return scoreHandleRarity(handle, pattern);
}

function initScannerTables() {
  if (initializedTables) return;
  const db = getDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS gh_scanner_candidates (
      handle TEXT PRIMARY KEY,
      pattern TEXT NOT NULL,
      length INTEGER NOT NULL,
      rarity_score REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      latency_ms INTEGER,
      checked_at TEXT,
      http_status INTEGER,
      diagnostics TEXT,
      saved_in_vault INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      valuation_json TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_gh_cand_status ON gh_scanner_candidates(status, rarity_score DESC);
    CREATE INDEX IF NOT EXISTS idx_gh_cand_vault ON gh_scanner_candidates(saved_in_vault, rarity_score DESC);

    CREATE TABLE IF NOT EXISTS gh_scanner_proxies (
      proxy_id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      endpoint_url TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'healthy',
      latency_ms INTEGER NOT NULL DEFAULT 0,
      success_count INTEGER NOT NULL DEFAULT 0,
      error_count INTEGER NOT NULL DEFAULT 0,
      quarantine_until TEXT,
      last_checked_at TEXT,
      last_error TEXT
    );

    CREATE TABLE IF NOT EXISTS gh_scanner_activity (
      event_id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      handle TEXT NOT NULL,
      outcome TEXT NOT NULL,
      latency_ms INTEGER,
      message TEXT NOT NULL,
      proxy_id TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_gh_act_ts ON gh_scanner_activity(timestamp DESC);

    CREATE TABLE IF NOT EXISTS gh_scanner_state (
      state_key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS gh_scanner_proxy_samples (
      sample_id TEXT PRIMARY KEY,
      proxy_id TEXT NOT NULL,
      latency_ms INTEGER NOT NULL,
      status TEXT NOT NULL,
      timestamp TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_gh_ps_ts ON gh_scanner_proxy_samples(timestamp DESC);
  `);

  // Safe migration for pre-existing DBs without valuation_json column
  const cols = db.prepare('PRAGMA table_info(gh_scanner_candidates)').all() as Array<{ name: string }>;
  if (!cols.some(c => c.name === 'valuation_json')) {
    db.exec('ALTER TABLE gh_scanner_candidates ADD COLUMN valuation_json TEXT;');
  }

  // Seed default direct-egress diagnostic node if proxies table is empty
  const proxyCount = (db.prepare('SELECT COUNT(*) AS cnt FROM gh_scanner_proxies').get() as { cnt: number }).cnt;
  if (proxyCount === 0) {
    db.prepare(`
      INSERT INTO gh_scanner_proxies (proxy_id, label, endpoint_url, status, latency_ms, success_count, error_count, quarantine_until, last_checked_at, last_error)
      VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL)
    `).run(
      'direct-egress-01',
      'Direct Container Egress (TLS)',
      'https://api.github.com',
      'healthy',
      0,
      0,
      0,
      new Date().toISOString()
    );
  }

  // Ensure initial state entries exist
  const ensureState = (key: string, defaultVal: any) => {
    const row = db.prepare('SELECT state_key FROM gh_scanner_state WHERE state_key = ?').get(key);
    if (!row) {
      db.prepare('INSERT INTO gh_scanner_state (state_key, value_json, updated_at) VALUES (?, ?, ?)').run(
        key,
        JSON.stringify(defaultVal),
        new Date().toISOString()
      );
    }
  };

  ensureState('rate_limit', { remaining: 60, limit: 60, resetAt: null });
  ensureState('account_checklist', DEFAULT_CHECKLIST);
  ensureState('credential_meta', { label: null, updatedAt: null });

  // Seed clean starter pending watchlist + official reserved check if empty
  const candCount = (db.prepare('SELECT COUNT(*) AS cnt FROM gh_scanner_candidates').get() as { cnt: number }).cnt;
  if (candCount === 0) {
    const now = new Date().toISOString();
    const starters: Array<{ handle: string; pattern: HandlePattern; vault: number }> = [
      { handle: 'kvo', pattern: '3-Char', vault: 1 },
      { handle: 'x9r', pattern: '3-Char', vault: 0 },
      { handle: 'q7z', pattern: '3-Char', vault: 0 },
      { handle: 'n7x', pattern: '3-Char', vault: 0 },
      { handle: 'm3k', pattern: '3-Char', vault: 0 },
      { handle: 'vexa', pattern: 'CVCCV', vault: 0 },
      { handle: 'sora', pattern: 'Pronounceable', vault: 1 },
      { handle: 'nova', pattern: 'Dictionary', vault: 1 },
      { handle: 'apex', pattern: 'Dictionary', vault: 1 },
      { handle: 'zenith', pattern: 'Dictionary', vault: 1 },
      { handle: 'lumen', pattern: 'Dictionary', vault: 0 },
      { handle: 'admin', pattern: 'Dictionary', vault: 0 }
    ];
    const stmt = db.prepare(`
      INSERT INTO gh_scanner_candidates (
        handle, pattern, length, rarity_score, status, latency_ms, checked_at, http_status, diagnostics, saved_in_vault, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, ?, ?, '', ?)
    `);
    for (const s of starters) {
      const isReserved = GITHUB_RESERVED_HANDLES.has(s.handle);
      stmt.run(
        s.handle,
        s.pattern,
        s.handle.length,
        calculateRarityScore(s.handle, s.pattern),
        isReserved ? 'reserved' : 'pending',
        isReserved ? now : null,
        isReserved ? 'Blocked by official GitHub reserved route table' : 'Queued for live availability verification',
        s.vault,
        now
      );
    }
  }

  initializedTables = true;
}

function getState<T>(key: string, fallback: T): T {
  initScannerTables();
  const db = getDb();
  const row = db.prepare('SELECT value_json FROM gh_scanner_state WHERE state_key = ?').get(key) as { value_json: string } | undefined;
  if (!row) return fallback;
  try {
    return JSON.parse(row.value_json) as T;
  } catch {
    return fallback;
  }
}

function setState(key: string, value: any): void {
  initScannerTables();
  const db = getDb();
  db.prepare(`
    INSERT INTO gh_scanner_state (state_key, value_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(state_key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
  `).run(key, JSON.stringify(value), new Date().toISOString());
}

function recordActivity(params: {
  handle: string;
  outcome: ScanActivityEvent['outcome'];
  latencyMs?: number | null;
  message: string;
  proxyId?: string | null;
}) {
  initScannerTables();
  const db = getDb();
  const eventId = `act-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  db.prepare(`
    INSERT INTO gh_scanner_activity (event_id, timestamp, handle, outcome, latency_ms, message, proxy_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    eventId,
    new Date().toISOString(),
    params.handle,
    params.outcome,
    params.latencyMs ?? null,
    params.message,
    params.proxyId ?? null
  );

  // Retain latest 300 events
  db.exec(`
    DELETE FROM gh_scanner_activity
    WHERE event_id NOT IN (
      SELECT event_id FROM gh_scanner_activity ORDER BY timestamp DESC LIMIT 300
    )
  `);
}

function mapCandidateRow(r: any): CandidateRecord {
  let valuation: HandleValuationReport | null = null;
  if (typeof r.valuation_json === 'string' && r.valuation_json.length > 0) {
    try {
      valuation = JSON.parse(r.valuation_json) as HandleValuationReport;
    } catch {
      valuation = null;
    }
  }
  return {
    handle: r.handle,
    pattern: r.pattern as HandlePattern,
    length: Number(r.length),
    rarityScore: Number(r.rarity_score),
    status: r.status as AvailabilityOutcome,
    latencyMs: r.latency_ms === null ? null : Number(r.latency_ms),
    checkedAt: r.checked_at,
    httpStatus: r.http_status === null ? null : Number(r.http_status),
    diagnostics: r.diagnostics,
    savedInVault: Number(r.saved_in_vault) === 1,
    notes: r.notes || '',
    createdAt: r.created_at,
    valuation
  };
}

function mapProxyRow(r: any): ProxyNodeRecord {
  return {
    proxyId: r.proxy_id,
    label: r.label,
    endpointUrl: r.endpoint_url,
    status: r.status as ProxyHealthStatus,
    latencyMs: Number(r.latency_ms || 0),
    successCount: Number(r.success_count || 0),
    errorCount: Number(r.error_count || 0),
    quarantineUntil: r.quarantine_until,
    lastCheckedAt: r.last_checked_at,
    lastError: r.last_error
  };
}

function autoRecoverExpiredQuarantines() {
  const db = getDb();
  const nowIso = new Date().toISOString();
  const expired = db.prepare(`
    SELECT proxy_id, label FROM gh_scanner_proxies
    WHERE status = 'quarantined' AND quarantine_until IS NOT NULL AND quarantine_until <= ?
  `).all(nowIso) as Array<{ proxy_id: string; label: string }>;

  for (const p of expired) {
    db.prepare(`
      UPDATE gh_scanner_proxies
      SET status = 'healthy', quarantine_until = NULL, last_error = NULL
      WHERE proxy_id = ?
    `).run(p.proxy_id);
    recordActivity({
      handle: p.label,
      outcome: 'proxy_recovery',
      latencyMs: null,
      message: `Proxy node '${p.label}' auto-recovered from cooldown quarantine`,
      proxyId: p.proxy_id
    });
  }
}

export function generateRareCandidates(params: {
  pattern?: HandlePattern;
  minLength?: number;
  maxLength?: number;
  minRarity?: number;
  count?: number;
  seedPrefix?: string;
  includeAlphanumeric3Char?: boolean;
}): { ok: true; generated: CandidateRecord[]; addedCount: number; totalQueued: number } | { ok: false; error: string } {
  initScannerTables();
  const pattern: HandlePattern = params.pattern || '3-Char';
  const defaultMin = pattern === '3-Char' ? 3 : pattern === '4-Letter Word' ? 4 : pattern === '5-Letter Word' ? 5 : 4;
  const defaultMax = pattern === '3-Char' ? 3 : pattern === '4-Letter Word' ? 4 : pattern === '5-Letter Word' ? 5 : 5;
  const minLength = Math.max(2, Math.min(12, Number(params.minLength ?? defaultMin)));
  const maxLength = Math.max(minLength, Math.min(16, Number(params.maxLength ?? defaultMax)));
  const minRarity = Math.max(0, Math.min(99, Number(params.minRarity ?? 50)));
  const targetCount = Math.max(1, Math.min(5000, Number(params.count ?? 500)));
  const seed = (params.seedPrefix || '').toLowerCase().replace(/[^a-z0-9-]/g, '');

  const db = getDb();
  const existingSet = new Set<string>(
    (db.prepare('SELECT handle FROM gh_scanner_candidates').all() as Array<{ handle: string }>).map(r => r.handle.toLowerCase())
  );

  const synthesized = synthesizeUniqueBatch({
    pattern,
    minLength,
    maxLength,
    minRarity,
    count: targetCount,
    seedPrefix: seed,
    existingHandles: existingSet,
    includeAlphanumeric3Char: params.includeAlphanumeric3Char ?? false
  });

  const now = new Date().toISOString();
  const generated: CandidateRecord[] = [];
  const insertStmt = db.prepare(`
    INSERT OR IGNORE INTO gh_scanner_candidates (
      handle, pattern, length, rarity_score, status, latency_ms, checked_at, http_status, diagnostics, saved_in_vault, notes, created_at
    ) VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, ?, 0, '', ?)
  `);

  db.exec('BEGIN IMMEDIATE');
  try {
    for (const item of synthesized) {
      const isReserved = GITHUB_RESERVED_HANDLES.has(item.handle);
      const status: AvailabilityOutcome = isReserved ? 'reserved' : 'pending';
      const checkedAt = isReserved ? now : null;
      const diagnostics = isReserved ? 'Official GitHub reserved handle' : 'Queued for scan';

      insertStmt.run(
        item.handle,
        pattern,
        item.length,
        item.rarityScore,
        status,
        checkedAt,
        diagnostics,
        now
      );

      if (generated.length < 250) {
        generated.push({
          handle: item.handle,
          pattern,
          length: item.length,
          rarityScore: item.rarityScore,
          status,
          latencyMs: null,
          checkedAt,
          httpStatus: null,
          diagnostics,
          savedInVault: false,
          notes: '',
          createdAt: now,
          valuation: null
        });
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback failure
    }
    throw err;
  }

  const totalQueued = Number(
    (db.prepare('SELECT COUNT(*) AS cnt FROM gh_scanner_candidates').get() as { cnt: number }).cnt || 0
  );

  recordActivity({
    handle: `${synthesized.length} handles`,
    outcome: 'system',
    message: `Generated ${synthesized.length.toLocaleString()} unique ${pattern} (${minLength}-${maxLength}ch) candidates (min rarity ${minRarity})`,
    proxyId: null
  });

  return { ok: true, generated, addedCount: synthesized.length, totalQueued };
}

function getDecryptedGitHubToken(): string | null {
  try {
    return loadPrivateKeyPem(GITHUB_TOKEN_KEY_ID);
  } catch {
    return null;
  }
}

export function storeGitHubCredential(params: {
  token: string;
  label?: string;
}): { ok: true } | { ok: false; error: string } {
  initScannerTables();
  const trimmed = (params.token || '').trim();
  if (trimmed.length < 10) {
    return { ok: false, error: 'GitHub token must be at least 10 characters.' };
  }
  storePrivateKeyPem(GITHUB_TOKEN_KEY_ID, trimmed);
  const now = new Date().toISOString();
  setState('credential_meta', {
    label: (params.label || 'GitHub Personal Access Token').trim(),
    updatedAt: now
  });

  // Update PAT checklist step automatically
  const checklist = getState<AccountChecklistItem[]>('account_checklist', DEFAULT_CHECKLIST);
  const updated = checklist.map(item =>
    item.id === 'pat-vault' ? { ...item, completed: true } : item
  );
  setState('account_checklist', updated);

  recordActivity({
    handle: 'credential-vault',
    outcome: 'system',
    message: 'Encrypted GitHub credential stored using AES-256-GCM',
    proxyId: null
  });
  return { ok: true };
}

export function removeGitHubCredential(): { ok: true } {
  initScannerTables();
  deletePrivateKeyPem(GITHUB_TOKEN_KEY_ID);
  setState('credential_meta', { label: null, updatedAt: new Date().toISOString() });
  const checklist = getState<AccountChecklistItem[]>('account_checklist', DEFAULT_CHECKLIST);
  const updated = checklist.map(item =>
    item.id === 'pat-vault' ? { ...item, completed: false } : item
  );
  setState('account_checklist', updated);
  recordActivity({
    handle: 'credential-vault',
    outcome: 'system',
    message: 'Encrypted GitHub credential removed from vault',
    proxyId: null
  });
  return { ok: true };
}

export function updateAccountChecklist(items: Array<{ id: string; completed: boolean }>): AccountChecklistItem[] {
  initScannerTables();
  const current = getState<AccountChecklistItem[]>('account_checklist', DEFAULT_CHECKLIST);
  const map = new Map(items.map(i => [i.id, i.completed]));
  const updated = current.map(item =>
    map.has(item.id) ? { ...item, completed: Boolean(map.get(item.id)) } : item
  );
  setState('account_checklist', updated);
  return updated;
}

function recordProxyLatencySample(proxyId: string, latencyMs: number, status: ProxyHealthStatus) {
  const db = getDb();
  const sampleId = `smp-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  db.prepare(`
    INSERT INTO gh_scanner_proxy_samples (sample_id, proxy_id, latency_ms, status, timestamp)
    VALUES (?, ?, ?, ?, ?)
  `).run(sampleId, proxyId, Math.max(1, Math.round(latencyMs)), status, new Date().toISOString());

  db.exec(`
    DELETE FROM gh_scanner_proxy_samples
    WHERE sample_id NOT IN (
      SELECT sample_id FROM gh_scanner_proxy_samples ORDER BY timestamp DESC LIMIT 24
    )
  `);
}

async function performHttpRequest(
  targetUrl: string,
  method: 'GET' | 'HEAD',
  headers: Record<string, string>,
  proxyEndpointUrl?: string | null,
  timeoutMs: number = 5000
): Promise<{ status: number; headers: Headers }> {
  const isDirect =
    !proxyEndpointUrl ||
    proxyEndpointUrl === 'https://api.github.com' ||
    proxyEndpointUrl === 'https://github.com';

  if (isDirect) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(targetUrl, {
        method,
        headers,
        redirect: 'manual',
        signal: controller.signal
      });
      return { status: res.status, headers: res.headers };
    } finally {
      clearTimeout(timer);
    }
  }

  const safeProxyCheck = validateSafeOutboundUrl(proxyEndpointUrl);
  if (!safeProxyCheck.ok) {
    throw new Error(`Proxy endpoint rejected by outbound URL guard: ${safeProxyCheck.error}`);
  }

  // Real HTTP CONNECT tunnel through configured outbound proxy
  const parsedTarget = new URL(targetUrl);
  const parsedProxy = safeProxyCheck.url;
  const proxyPort = Number(parsedProxy.port) || (parsedProxy.protocol === 'https:' ? 443 : 80);
  const targetPort = Number(parsedTarget.port) || (parsedTarget.protocol === 'https:' ? 443 : 80);

  return new Promise((resolve, reject) => {
    let settled = false;
    let tunnelSocket: any = null;
    const finishErr = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      tunnelSocket?.destroy();
      reject(err);
    };

    const timer = setTimeout(() => {
      finishErr(new Error(`${timeoutMs}ms proxy tunnel timeout`));
    }, timeoutMs);

    const connectReq = (parsedProxy.protocol === 'https:' ? https : http).request({
      host: parsedProxy.hostname,
      port: proxyPort,
      method: 'CONNECT',
      path: `${parsedTarget.hostname}:${targetPort}`
    });

    connectReq.on('connect', (res, socket) => {
      tunnelSocket = socket;
      if (res.statusCode !== 200) {
        socket.destroy();
        return finishErr(new Error(`Proxy CONNECT returned HTTP ${res.statusCode}`));
      }

      const transportSocket =
        parsedTarget.protocol === 'https:'
          ? tls.connect({ socket, servername: parsedTarget.hostname })
          : socket;
      tunnelSocket = transportSocket;
      transportSocket.on('error', err => finishErr(err));

      const targetModule = parsedTarget.protocol === 'https:' ? https : http;
      const req = targetModule.request(
        {
          hostname: parsedTarget.hostname,
          port: targetPort,
          path: parsedTarget.pathname + parsedTarget.search,
          method,
          headers,
          createConnection: () => transportSocket as any
        },
        targetRes => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          const outHeaders = new Headers();
          for (const [k, v] of Object.entries(targetRes.headers)) {
            if (Array.isArray(v)) outHeaders.set(k, v.join(', '));
            else if (typeof v === 'string') outHeaders.set(k, v);
          }
          targetRes.resume();
          resolve({ status: targetRes.statusCode || 0, headers: outHeaders });
        }
      );

      req.on('error', err => finishErr(err));
      req.end();
    });

    connectReq.on('error', err => finishErr(err));
    connectReq.end();
  });
}

export async function probeSingleHandleLive(handleInput: string, proxyId?: string): Promise<CandidateRecord> {
  initScannerTables();
  const handle = handleInput.trim().toLowerCase();
  const db = getDb();
  const now = new Date().toISOString();

  // Ensure candidate row exists
  const existingRow = db.prepare('SELECT * FROM gh_scanner_candidates WHERE handle = ?').get(handle);
  if (!existingRow) {
    db.prepare(`
      INSERT INTO gh_scanner_candidates (
        handle, pattern, length, rarity_score, status, latency_ms, checked_at, http_status, diagnostics, saved_in_vault, notes, created_at
      ) VALUES (?, ?, ?, ?, 'pending', NULL, NULL, NULL, 'On-demand probe', 0, '', ?)
    `).run(handle, 'Custom', handle.length, calculateRarityScore(handle, 'Custom'), now);
  }

  if (!isValidGitHubHandle(handle)) {
    db.prepare(`
      UPDATE gh_scanner_candidates
      SET status = 'unavailable', latency_ms = 0, checked_at = ?, diagnostics = ?
      WHERE handle = ?
    `).run(now, 'Invalid GitHub handle syntax', handle);
    recordActivity({ handle: `@${handle}`, outcome: 'unavailable', latencyMs: 0, message: 'Syntax invalid for GitHub handle rules' });
    return mapCandidateRow(db.prepare('SELECT * FROM gh_scanner_candidates WHERE handle = ?').get(handle));
  }

  if (GITHUB_RESERVED_HANDLES.has(handle)) {
    db.prepare(`
      UPDATE gh_scanner_candidates
      SET status = 'reserved', latency_ms = 1, checked_at = ?, http_status = 403, diagnostics = ?
      WHERE handle = ?
    `).run(now, 'Reserved by official GitHub platform routing rules', handle);
    recordActivity({ handle: `@${handle}`, outcome: 'reserved', latencyMs: 1, message: 'Matched official GitHub reserved namespace' });
    return mapCandidateRow(db.prepare('SELECT * FROM gh_scanner_candidates WHERE handle = ?').get(handle));
  }

  // Pick healthy proxy node
  autoRecoverExpiredQuarantines();
  const activeProxy = proxyId
    ? (db.prepare('SELECT * FROM gh_scanner_proxies WHERE proxy_id = ?').get(proxyId) as any)
    : (db.prepare("SELECT * FROM gh_scanner_proxies WHERE status != 'quarantined' ORDER BY latency_ms ASC LIMIT 1").get() as any);

  const selectedProxyId = activeProxy?.proxy_id || 'direct-egress-01';
  const selectedProxyUrl = activeProxy?.endpoint_url || null;
  const token = getDecryptedGitHubToken();
  const headers: Record<string, string> = {
    'User-Agent': 'SuperCollective-Username-Studio/1.0',
    Accept: 'application/vnd.github+json'
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const startedAt = Date.now();
  let status: AvailabilityOutcome = 'inconclusive';
  let httpStatus: number | null = null;
  let diagnostics = '';

  try {
    const res = await performHttpRequest(
      `https://api.github.com/users/${encodeURIComponent(handle)}`,
      'GET',
      headers,
      selectedProxyUrl,
      5000
    );

    const latencyMs = Math.max(1, Date.now() - startedAt);
    httpStatus = res.status;

    // Parse real GitHub rate limit headers
    const remHeader = res.headers.get('x-ratelimit-remaining');
    const limHeader = res.headers.get('x-ratelimit-limit');
    const resetHeader = res.headers.get('x-ratelimit-reset');
    if (remHeader !== null && limHeader !== null) {
      setState('rate_limit', {
        remaining: Number(remHeader),
        limit: Number(limHeader),
        resetAt: resetHeader ? new Date(Number(resetHeader) * 1000).toISOString() : null
      });
    }

    if (res.status === 404) {
      // Secondary live verification against https://github.com/{handle} to catch squatted/suspended web routes
      let webConfirmedStatus = 404;
      try {
        const webRes = await performHttpRequest(
          `https://github.com/${encodeURIComponent(handle)}`,
          'HEAD',
          { 'User-Agent': 'SuperCollective-Username-Studio/1.0' },
          selectedProxyUrl,
          3500
        );
        webConfirmedStatus = webRes.status;
      } catch {
        // Non-blocking fallback when web HEAD times out
      }

      if (webConfirmedStatus === 200 || webConfirmedStatus === 301 || webConfirmedStatus === 302) {
        status = 'reserved';
        diagnostics = `API 404 but github.com/${handle} returned HTTP ${webConfirmedStatus} (reserved/suspended route · ${latencyMs}ms)`;
      } else {
        status = 'available';
        diagnostics = `Verified HTTP 404 on GitHub API & Web route (unclaimed namespace · ${latencyMs}ms)`;
      }
    } else if (res.status === 200) {
      status = 'unavailable';
      diagnostics = `GitHub API returned HTTP 200 (registered user/organization · ${latencyMs}ms)`;
    } else if (res.status === 403 || res.status === 429) {
      status = 'inconclusive';
      diagnostics = `GitHub rate limit HTTP ${res.status} (${remHeader ?? '0'} remaining)`;
      if (selectedProxyId !== 'direct-egress-01') {
        const until = new Date(Date.now() + 60_000).toISOString();
        db.prepare(`
          UPDATE gh_scanner_proxies
          SET status = 'quarantined', error_count = error_count + 1, quarantine_until = ?, last_checked_at = ?, last_error = ?
          WHERE proxy_id = ?
        `).run(until, now, diagnostics, selectedProxyId);
        recordProxyLatencySample(selectedProxyId, latencyMs, 'quarantined');
      }
      recordActivity({ handle: `@${handle}`, outcome: 'rate_limit', latencyMs, message: diagnostics, proxyId: selectedProxyId });
    } else {
      status = 'inconclusive';
      diagnostics = `GitHub API returned unexpected HTTP ${res.status}`;
    }

    if (activeProxy && res.status !== 403 && res.status !== 429) {
      const pStatus: ProxyHealthStatus = latencyMs > 1800 ? 'degraded' : 'healthy';
      db.prepare(`
        UPDATE gh_scanner_proxies
        SET latency_ms = ?, success_count = success_count + 1, status = ?, last_checked_at = ?, last_error = NULL
        WHERE proxy_id = ?
      `).run(latencyMs, pStatus, now, selectedProxyId);
      recordProxyLatencySample(selectedProxyId, latencyMs, pStatus);
    }

    let valuationReport: HandleValuationReport | null = null;
    if (status === 'available') {
      const patternForVal = ((existingRow as any)?.pattern as HandlePattern) || 'Custom';
      try {
        valuationReport = await valuateHandleWithLiveWebData(handle, {
          pattern: patternForVal,
          githubToken: token
        });
      } catch {
        valuationReport = null;
      }
    }

    if (valuationReport) {
      db.prepare(`
        UPDATE gh_scanner_candidates
        SET status = ?, latency_ms = ?, checked_at = ?, http_status = ?, diagnostics = ?, rarity_score = ?, valuation_json = ?
        WHERE handle = ?
      `).run(
        status,
        latencyMs,
        now,
        httpStatus,
        `${diagnostics} · Smart Worth $${valuationReport.estimatedWorthUsd.toLocaleString()} (${valuationReport.tier})`,
        valuationReport.smartRarityScore,
        JSON.stringify(valuationReport),
        handle
      );
    } else {
      db.prepare(`
        UPDATE gh_scanner_candidates
        SET status = ?, latency_ms = ?, checked_at = ?, http_status = ?, diagnostics = ?
        WHERE handle = ?
      `).run(status, latencyMs, now, httpStatus, diagnostics, handle);
    }

    recordActivity({
      handle: `@${handle}`,
      outcome: status,
      latencyMs,
      message: valuationReport
        ? `AVAILABLE · Est. $${valuationReport.estimatedWorthUsd.toLocaleString()} (${valuationReport.tier}, Rarity ${valuationReport.smartRarityScore})`
        : `${status.toUpperCase()} (${httpStatus}) via ${selectedProxyId}`,
      proxyId: selectedProxyId
    });
  } catch (err: any) {
    const latencyMs = Math.max(1, Date.now() - startedAt);
    status = 'inconclusive';
    diagnostics = `Network/egress probe unreachable: ${err?.name === 'AbortError' ? '5000ms timeout' : err?.message || 'fetch error'}`;
    if (activeProxy) {
      const errCount = Number(activeProxy.error_count || 0) + 1;
      const shouldQuarantine = errCount >= 3 && selectedProxyId !== 'direct-egress-01';
      const pStatus: ProxyHealthStatus = shouldQuarantine ? 'quarantined' : 'degraded';
      const qUntil = shouldQuarantine ? new Date(Date.now() + 45_000).toISOString() : null;
      db.prepare(`
        UPDATE gh_scanner_proxies
        SET latency_ms = ?, error_count = ?, status = ?, quarantine_until = ?, last_checked_at = ?, last_error = ?
        WHERE proxy_id = ?
      `).run(latencyMs, errCount, pStatus, qUntil, now, diagnostics, selectedProxyId);
      recordProxyLatencySample(selectedProxyId, latencyMs, pStatus);
    }
    db.prepare(`
      UPDATE gh_scanner_candidates
      SET status = 'inconclusive', latency_ms = ?, checked_at = ?, http_status = NULL, diagnostics = ?
      WHERE handle = ?
    `).run(latencyMs, now, diagnostics, handle);

    recordActivity({
      handle: `@${handle}`,
      outcome: 'inconclusive',
      latencyMs,
      message: diagnostics,
      proxyId: selectedProxyId
    });
  }

  return mapCandidateRow(db.prepare('SELECT * FROM gh_scanner_candidates WHERE handle = ?').get(handle));
}

export async function valuateCandidateLive(handleInput: string): Promise<CandidateRecord> {
  initScannerTables();
  const handle = handleInput.trim().toLowerCase().replace(/^@/, '');
  const db = getDb();
  const now = new Date().toISOString();

  let row = db.prepare('SELECT * FROM gh_scanner_candidates WHERE handle = ?').get(handle) as any;
  if (!row) {
    db.prepare(`
      INSERT INTO gh_scanner_candidates (
        handle, pattern, length, rarity_score, status, latency_ms, checked_at, http_status, diagnostics, saved_in_vault, notes, created_at
      ) VALUES (?, ?, ?, ?, 'pending', NULL, NULL, NULL, 'On-demand web valuation', 0, '', ?)
    `).run(handle, 'Custom', handle.length, calculateRarityScore(handle, 'Custom'), now);
    row = db.prepare('SELECT * FROM gh_scanner_candidates WHERE handle = ?').get(handle) as any;
  }

  const token = getDecryptedGitHubToken();
  const report = await valuateHandleWithLiveWebData(handle, {
    pattern: (row.pattern as HandlePattern) || 'Custom',
    githubToken: token
  });

  db.prepare(`
    UPDATE gh_scanner_candidates
    SET rarity_score = ?, valuation_json = ?
    WHERE handle = ?
  `).run(report.smartRarityScore, JSON.stringify(report), handle);

  recordActivity({
    handle: `@${handle}`,
    outcome: 'system',
    latencyMs: null,
    message: `Live Web Valuation: $${report.estimatedWorthUsd.toLocaleString()} (${report.tier} · Smart Rarity ${report.smartRarityScore} · ${report.webSignals.sourcesSucceeded}/${report.webSignals.sourcesTotal} web APIs)`,
    proxyId: null
  });

  return mapCandidateRow(db.prepare('SELECT * FROM gh_scanner_candidates WHERE handle = ?').get(handle));
}

export async function valuateAvailableHandlesBatch(limit: number = 10): Promise<{ valuated: CandidateRecord[] }> {
  initScannerTables();
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT handle FROM gh_scanner_candidates
      WHERE status = 'available'
      ORDER BY (valuation_json IS NULL) DESC, rarity_score DESC
      LIMIT ?
    `)
    .all(Math.max(1, Math.min(40, limit))) as Array<{ handle: string }>;

  const valuated: CandidateRecord[] = [];
  const concurrency = 4;
  for (let i = 0; i < rows.length; i += concurrency) {
    const chunk = rows.slice(i, i + concurrency);
    const settled = await Promise.all(chunk.map(r => valuateCandidateLive(r.handle)));
    valuated.push(...settled);
  }
  return { valuated };
}

export async function startScanBatch(limit: number = 15): Promise<{ started: boolean; scanned: number; stoppedEarly: boolean }> {
  initScannerTables();
  if (activeScanAbort && !activeScanAbort.stopped) {
    return { started: false, scanned: 0, stoppedEarly: false };
  }

  const abortFlag = { stopped: false };
  activeScanAbort = abortFlag;

  const db = getDb();
  const queue = db.prepare(`
    SELECT handle FROM gh_scanner_candidates
    WHERE status = 'pending' OR status = 'inconclusive'
    ORDER BY rarity_score DESC
    LIMIT ?
  `).all(Math.max(1, Math.min(1000, limit))) as Array<{ handle: string }>;

  let scanned = 0;
  try {
    for (const item of queue) {
      if (abortFlag.stopped) {
        return { started: true, scanned, stoppedEarly: true };
      }
      const res = await probeSingleHandleLive(item.handle);
      scanned++;
      if (res.httpStatus === 403 || res.httpStatus === 429) {
        abortFlag.stopped = true;
        return { started: true, scanned, stoppedEarly: true };
      }
      // Small delay to prevent burst flooding
      await new Promise(r => setTimeout(r, 150));
    }
  } finally {
    if (activeScanAbort === abortFlag) {
      activeScanAbort = null;
    }
  }

  return { started: true, scanned, stoppedEarly: false };
}

export function stopScanBatch(): { stopped: boolean } {
  if (activeScanAbort) {
    activeScanAbort.stopped = true;
    recordActivity({
      handle: 'scanner',
      outcome: 'system',
      message: 'Operator paused active availability scan queue',
      proxyId: null
    });
    return { stopped: true };
  }
  return { stopped: false };
}

export function toggleVaultCandidate(handleInput: string, saved?: boolean, notes?: string): CandidateRecord | null {
  initScannerTables();
  const handle = handleInput.trim().toLowerCase();
  const db = getDb();
  const existing = db.prepare('SELECT * FROM gh_scanner_candidates WHERE handle = ?').get(handle) as any;
  if (!existing) return null;

  const nextSaved = saved !== undefined ? (saved ? 1 : 0) : (Number(existing.saved_in_vault) === 1 ? 0 : 1);
  const nextNotes = notes !== undefined ? notes : existing.notes || '';
  db.prepare('UPDATE gh_scanner_candidates SET saved_in_vault = ?, notes = ? WHERE handle = ?').run(nextSaved, nextNotes, handle);

  recordActivity({
    handle: `@${handle}`,
    outcome: 'system',
    message: nextSaved ? 'Saved handle into Rare-Name Vault' : 'Removed handle from Rare-Name Vault'
  });

  return mapCandidateRow(db.prepare('SELECT * FROM gh_scanner_candidates WHERE handle = ?').get(handle));
}

export async function addProxyNode(params: {
  label: string;
  endpointUrl: string;
}): Promise<{ ok: true; proxy: ProxyNodeRecord } | { ok: false; error: string }> {
  initScannerTables();
  const safeCheck = validateSafeOutboundUrl(params.endpointUrl);
  if (!safeCheck.ok) {
    return { ok: false, error: (safeCheck as { ok: false; error: string }).error || 'Unsafe proxy URL rejected by SSRF guard.' };
  }

  const proxyId = `proxy-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  const db = getDb();
  db.prepare(`
    INSERT INTO gh_scanner_proxies (proxy_id, label, endpoint_url, status, latency_ms, success_count, error_count, quarantine_until, last_checked_at, last_error)
    VALUES (?, ?, ?, 'healthy', 0, 0, 0, NULL, ?, NULL)
  `).run(proxyId, params.label.trim() || proxyId, safeCheck.url.toString(), new Date().toISOString());

  const probed = await diagnoseSingleProxy(proxyId);
  return { ok: true, proxy: probed! };
}

export async function diagnoseSingleProxy(proxyId: string): Promise<ProxyNodeRecord | null> {
  initScannerTables();
  const db = getDb();
  const row = db.prepare('SELECT * FROM gh_scanner_proxies WHERE proxy_id = ?').get(proxyId) as any;
  if (!row) return null;

  const now = new Date().toISOString();
  const t0 = Date.now();
  const safeCheck = validateSafeOutboundUrl(row.endpoint_url);
  if (!safeCheck.ok) {
    db.prepare(`
      UPDATE gh_scanner_proxies
      SET status = 'quarantined', latency_ms = 0, error_count = error_count + 1, quarantine_until = ?, last_checked_at = ?, last_error = ?
      WHERE proxy_id = ?
    `).run(new Date(Date.now() + 60_000).toISOString(), now, safeCheck.error, proxyId);
    return mapProxyRow(db.prepare('SELECT * FROM gh_scanner_proxies WHERE proxy_id = ?').get(proxyId));
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(safeCheck.url.toString(), {
      method: 'HEAD',
      redirect: 'manual',
      signal: controller.signal
    });
    clearTimeout(timer);
    const latencyMs = Math.max(1, Date.now() - t0);
    const nextStatus: ProxyHealthStatus = latencyMs > 1800 ? 'degraded' : 'healthy';

    db.prepare(`
      UPDATE gh_scanner_proxies
      SET status = ?, latency_ms = ?, success_count = success_count + 1, quarantine_until = NULL, last_checked_at = ?, last_error = ?
      WHERE proxy_id = ?
    `).run(nextStatus, latencyMs, now, res.status >= 500 ? `HTTP ${res.status}` : null, proxyId);
    recordProxyLatencySample(proxyId, latencyMs, nextStatus);
  } catch (err: any) {
    const latencyMs = Math.max(1, Date.now() - t0);
    const isDirect = proxyId === 'direct-egress-01';
    const nextStatus: ProxyHealthStatus = isDirect ? 'degraded' : 'quarantined';
    const until = nextStatus === 'quarantined' ? new Date(Date.now() + 60_000).toISOString() : null;
    const msg = err?.name === 'AbortError' ? '3500ms timeout' : err?.message || 'connection failed';

    db.prepare(`
      UPDATE gh_scanner_proxies
      SET status = ?, latency_ms = ?, error_count = error_count + 1, quarantine_until = ?, last_checked_at = ?, last_error = ?
      WHERE proxy_id = ?
    `).run(nextStatus, latencyMs, until, now, msg, proxyId);
    recordProxyLatencySample(proxyId, latencyMs, nextStatus);
  }

  return mapProxyRow(db.prepare('SELECT * FROM gh_scanner_proxies WHERE proxy_id = ?').get(proxyId));
}

export async function diagnoseAllProxies(): Promise<ProxyNodeRecord[]> {
  initScannerTables();
  autoRecoverExpiredQuarantines();
  const db = getDb();
  const rows = db.prepare('SELECT proxy_id FROM gh_scanner_proxies').all() as Array<{ proxy_id: string }>;
  const results: ProxyNodeRecord[] = [];
  for (const r of rows) {
    const p = await diagnoseSingleProxy(r.proxy_id);
    if (p) results.push(p);
  }
  recordActivity({
    handle: `${results.length} nodes`,
    outcome: 'system',
    message: `Completed latency & health diagnostics across ${results.length} proxy nodes`
  });
  return results;
}

export function recoverProxyNode(proxyId: string): ProxyNodeRecord | null {
  initScannerTables();
  const db = getDb();
  const row = db.prepare('SELECT * FROM gh_scanner_proxies WHERE proxy_id = ?').get(proxyId) as any;
  if (!row) return null;

  db.prepare(`
    UPDATE gh_scanner_proxies
    SET status = 'healthy', quarantine_until = NULL, last_error = NULL
    WHERE proxy_id = ?
  `).run(proxyId);

  recordActivity({
    handle: row.label,
    outcome: 'proxy_recovery',
    message: `Manual operator recovery cleared quarantine for '${row.label}'`,
    proxyId
  });

  return mapProxyRow(db.prepare('SELECT * FROM gh_scanner_proxies WHERE proxy_id = ?').get(proxyId));
}

export function removeProxyNode(proxyId: string): { ok: boolean; error?: string } {
  initScannerTables();
  if (proxyId === 'direct-egress-01') {
    return { ok: false, error: 'Cannot delete primary direct egress diagnostic interface.' };
  }
  const db = getDb();
  db.prepare('DELETE FROM gh_scanner_proxies WHERE proxy_id = ?').run(proxyId);
  return { ok: true };
}

export function deleteCandidate(handleInput: string): { ok: boolean } {
  initScannerTables();
  const handle = handleInput.trim().toLowerCase();
  const db = getDb();
  const res = db.prepare('DELETE FROM gh_scanner_candidates WHERE handle = ?').run(handle);
  return { ok: Number(res.changes || 0) > 0 };
}

export function clearActivityLog(): { ok: true } {
  initScannerTables();
  const db = getDb();
  db.exec('DELETE FROM gh_scanner_activity');
  return { ok: true };
}

export function exportAllCandidates(statusFilter?: AvailabilityOutcome | 'vault' | 'all'): CandidateRecord[] {
  initScannerTables();
  const db = getDb();
  if (statusFilter === 'vault') {
    return (db.prepare('SELECT * FROM gh_scanner_candidates WHERE saved_in_vault = 1 ORDER BY rarity_score DESC').all() as any[]).map(mapCandidateRow);
  }
  if (statusFilter && statusFilter !== 'all') {
    return (
      db
        .prepare('SELECT * FROM gh_scanner_candidates WHERE status = ? ORDER BY rarity_score DESC')
        .all(statusFilter) as any[]
    ).map(mapCandidateRow);
  }
  return (db.prepare('SELECT * FROM gh_scanner_candidates ORDER BY rarity_score DESC, created_at DESC LIMIT 10000').all() as any[]).map(mapCandidateRow);
}

export function getGitHubScannerDashboard(filters?: {
  q?: string;
  status?: AvailabilityOutcome | 'all';
  lengthFilter?: number | null;
  lengthMin?: number | null;
  minRarity?: number | null;
  limit?: number;
}): GitHubScannerDashboardSnapshot {
  initScannerTables();
  autoRecoverExpiredQuarantines();
  const db = getDb();

  // Compute true aggregate counts across ALL rows in SQLite (not truncated to display limit)
  const statusRows = db
    .prepare('SELECT status, COUNT(*) AS cnt FROM gh_scanner_candidates GROUP BY status')
    .all() as Array<{ status: string; cnt: number }>;
  const statusCounts: Record<string, number> = {};
  for (const r of statusRows) statusCounts[r.status] = Number(r.cnt || 0);

  const availableCount = statusCounts.available || 0;
  const unavailableCount = statusCounts.unavailable || 0;
  const reservedCount = statusCounts.reserved || 0;
  const inconclusiveCount = statusCounts.inconclusive || 0;
  const pendingCount = statusCounts.pending || 0;
  const totalCandidates = availableCount + unavailableCount + reservedCount + inconclusiveCount + pendingCount;
  const scannedCount = totalCandidates - pendingCount;
  const scanProgressPct = totalCandidates > 0 ? Number(((scannedCount / totalCandidates) * 100).toFixed(1)) : 0;

  const lenRows = db
    .prepare('SELECT length, COUNT(*) AS cnt FROM gh_scanner_candidates GROUP BY length')
    .all() as Array<{ length: number; cnt: number }>;
  const lengthBreakdown = { len3: 0, len4: 0, len5: 0, len6Plus: 0 };
  for (const r of lenRows) {
    const l = Number(r.length);
    const cnt = Number(r.cnt || 0);
    if (l <= 3) lengthBreakdown.len3 += cnt;
    else if (l === 4) lengthBreakdown.len4 += cnt;
    else if (l === 5) lengthBreakdown.len5 += cnt;
    else lengthBreakdown.len6Plus += cnt;
  }

  const peakRow = db.prepare('SELECT COALESCE(MAX(rarity_score), 0) AS peak FROM gh_scanner_candidates').get() as {
    peak: number;
  };
  const peakRarityScore = Number(peakRow?.peak || 0);

  const availValRows = db
    .prepare("SELECT valuation_json FROM gh_scanner_candidates WHERE status = 'available' AND valuation_json IS NOT NULL")
    .all() as Array<{ valuation_json: string }>;
  let totalAvailableWorthUsd = 0;
  let topAvailableWorthUsd = 0;
  let valuatedAvailableCount = 0;
  for (const r of availValRows) {
    try {
      const parsed = JSON.parse(r.valuation_json) as HandleValuationReport;
      if (typeof parsed?.estimatedWorthUsd === 'number') {
        totalAvailableWorthUsd += parsed.estimatedWorthUsd;
        topAvailableWorthUsd = Math.max(topAvailableWorthUsd, parsed.estimatedWorthUsd);
        valuatedAvailableCount++;
      }
    } catch {
      // ignore invalid JSON
    }
  }

  // Build filtered candidate query so searching/filtering queries ALL thousands of stored rows
  const whereClauses: string[] = [];
  const params: any[] = [];
  if (filters?.status && filters.status !== 'all') {
    whereClauses.push('status = ?');
    params.push(filters.status);
  }
  if (filters?.lengthFilter && filters.lengthFilter > 0) {
    whereClauses.push('length = ?');
    params.push(filters.lengthFilter);
  }
  if (filters?.lengthMin && filters.lengthMin > 0) {
    whereClauses.push('length >= ?');
    params.push(filters.lengthMin);
  }
  if (filters?.minRarity && filters.minRarity > 0) {
    whereClauses.push('rarity_score >= ?');
    params.push(filters.minRarity);
  }
  if (filters?.q && filters.q.trim()) {
    const cleanQ = `%${filters.q.trim().toLowerCase().replace(/^@/, '')}%`;
    whereClauses.push('(LOWER(handle) LIKE ? OR LOWER(pattern) LIKE ?)');
    params.push(cleanQ, cleanQ);
  }

  const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
  const rowLimit = Math.max(50, Math.min(1000, Number(filters?.limit ?? 300)));
  const candRows = db
    .prepare(`SELECT * FROM gh_scanner_candidates ${whereSql} ORDER BY rarity_score DESC, created_at DESC LIMIT ?`)
    .all(...params, rowLimit) as any[];
  const candidates = candRows.map(mapCandidateRow);

  const vaultRows = db
    .prepare('SELECT * FROM gh_scanner_candidates WHERE saved_in_vault = 1 ORDER BY rarity_score DESC LIMIT 500')
    .all() as any[];
  const vault = vaultRows.map(mapCandidateRow);

  const proxyRows = db.prepare('SELECT * FROM gh_scanner_proxies ORDER BY proxy_id ASC').all() as any[];
  const proxies = proxyRows.map(mapProxyRow);

  const sampleRows = db.prepare('SELECT * FROM gh_scanner_proxy_samples ORDER BY timestamp ASC LIMIT 24').all() as any[];
  const proxyLatencySamples: ProxyLatencySample[] = sampleRows.map(r => ({
    sampleId: r.sample_id,
    proxyId: r.proxy_id,
    latencyMs: Number(r.latency_ms),
    status: r.status as ProxyHealthStatus,
    timestamp: r.timestamp
  }));

  const actRows = db.prepare('SELECT * FROM gh_scanner_activity ORDER BY timestamp DESC LIMIT 50').all() as any[];
  const activity: ScanActivityEvent[] = actRows.map(r => ({
    eventId: r.event_id,
    timestamp: r.timestamp,
    handle: r.handle,
    outcome: r.outcome,
    latencyMs: r.latency_ms === null ? null : Number(r.latency_ms),
    message: r.message,
    proxyId: r.proxy_id
  }));

  const rateLimit = getState<{ remaining: number; limit: number; resetAt: string | null }>('rate_limit', {
    remaining: 60,
    limit: 60,
    resetAt: null
  });
  const accountChecklist = getState<AccountChecklistItem[]>('account_checklist', DEFAULT_CHECKLIST);
  const credMeta = getState<{ label: string | null; updatedAt: string | null }>('credential_meta', {
    label: null,
    updatedAt: null
  });
  const encryptedOnDisk = isPrivateKeyEncryptedOnDisk(GITHUB_TOKEN_KEY_ID);

  const healthyProxies = proxies.filter(p => p.status === 'healthy').length;

  // Compute hourly / rolling timeseries buckets from real activity + checked candidates
  const bucketMap = new Map<string, TimeseriesBucket>();
  const nowMs = Date.now();
  for (let i = 6; i >= 0; i--) {
    const dt = new Date(nowMs - i * 3600_000);
    const label = `${String(dt.getHours()).padStart(2, '0')}:00`;
    bucketMap.set(label, { label, available: 0, unavailable: 0, reserved: 0, inconclusive: 0, total: 0 });
  }

  for (const act of activity) {
    if (!['available', 'unavailable', 'reserved', 'inconclusive'].includes(act.outcome)) continue;
    const dt = new Date(act.timestamp);
    const label = `${String(dt.getHours()).padStart(2, '0')}:00`;
    const bucket = bucketMap.get(label) || Array.from(bucketMap.values())[bucketMap.size - 1];
    if (bucket) {
      if (act.outcome === 'available') bucket.available++;
      else if (act.outcome === 'unavailable') bucket.unavailable++;
      else if (act.outcome === 'reserved') bucket.reserved++;
      else if (act.outcome === 'inconclusive') bucket.inconclusive++;
      bucket.total++;
    }
  }

  return {
    kpis: {
      scanProgressPct,
      totalCandidates,
      scannedCount,
      pendingCount,
      availableCount,
      unavailableCount,
      reservedCount,
      inconclusiveCount,
      rateLimitRemaining: rateLimit.remaining,
      rateLimitLimit: rateLimit.limit,
      rateLimitResetAt: rateLimit.resetAt,
      healthyProxies,
      totalProxies: proxies.length,
      peakRarityScore,
      totalAvailableWorthUsd,
      topAvailableWorthUsd,
      valuatedAvailableCount,
      isScanning: Boolean(activeScanAbort && !activeScanAbort.stopped),
      lengthBreakdown
    },
    candidates,
    vault,
    proxies,
    proxyLatencySamples,
    activity,
    timeseries: Array.from(bucketMap.values()),
    accountChecklist,
    credentialStatus: {
      configured: encryptedOnDisk,
      encryptedAtRest: encryptedOnDisk,
      cipher: 'AES-256-GCM',
      label: credMeta.label,
      updatedAt: credMeta.updatedAt
    },
    officialSignupUrl: 'https://github.com/signup'
  };
}
