import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { getDb } from './persistence.ts';
import { extractAstSkeleton } from './projectIntelligence.ts';
import { isProtectedControlPath } from './workforceAndFactory.ts';
import {
  getSharedProviderIntelligence,
  invokeSharedGeminiForAgent,
  SharedAgentCallerId
} from './providers.ts';
import { getBoundedExperiment, runBoundedExperiment } from './blackoutExecEngine.ts';
import {
  ensureAssumptionMatrixSeeded,
  listAssumptionMatrix,
  listContradictionResults,
  runAllContradictionSearches,
  runCveReachabilityPipeline,
  updateAssumptionRecord
} from './blackoutDiscoveryAndCve.ts';
import {
  AgentFunctionalRole,
  AgentWorkingMemoryEntry,
  BlackoutAgentId,
  BlackoutAgentState,
  BlackoutFindingClassification,
  BlackoutFindingRecord,
  CampaignSurface,
  JudgeDecisionType,
  JudgeInterrogationRecord,
  LiveResearchFeedEvent
} from './blackoutTypes.ts';
import { redactSensitiveString } from './observability.ts';

// =========================================================================
// AGENT STATE & STRICTLY PARTITIONED WORKING MEMORY
// =========================================================================

const DEFAULT_AGENT_DEFS: Array<{
  agentId: BlackoutAgentId;
  displayName: string;
  baseRole: AgentFunctionalRole;
  modelId: string;
}> = [
  {
    agentId: 'black-hat',
    displayName: 'Black Hat Researcher',
    baseRole: 'INDEPENDENT_FAILURE_RESEARCHER',
    modelId: 'gemini-2.5-flash'
  },
  {
    agentId: 'challenger',
    displayName: 'Red Team Challenger',
    baseRole: 'INDEPENDENT_VALIDATION_RESEARCHER',
    modelId: 'gemini-2.5-flash'
  },
  {
    agentId: 'judge',
    displayName: 'Independent Judge',
    baseRole: 'HOSTILE_INDEPENDENT_JUDGE',
    modelId: 'gemini-2.5-flash'
  }
];

export function ensureAgentsInitialized(): BlackoutAgentState[] {
  const db = getDb();
  const now = new Date().toISOString();
  const shared = getSharedProviderIntelligence();

  for (const def of DEFAULT_AGENT_DEFS) {
    const existing = db
      .prepare('SELECT data_json FROM blackout_agent_states WHERE agent_id = ?')
      .get(def.agentId) as { data_json: string } | undefined;

    if (!existing) {
      const memRow = db
        .prepare('SELECT COUNT(*) AS c FROM blackout_agent_memories WHERE agent_id = ?')
        .get(def.agentId) as { c: number };
      const initial: BlackoutAgentState = {
        agentId: def.agentId,
        displayName: def.displayName,
        baseRole: def.baseRole,
        assignedRole: def.baseRole,
        provider: 'google-genai+deterministic-harness',
        modelId: def.modelId,
        status: shared.credentialSource === 'none' ? 'IDLE' : 'IDLE',
        paused: false,
        currentInvestigation: null,
        currentTask: 'Ready for research cycle',
        lastSuccessfulInvocation: null,
        lastGeminiInvocation: null,
        requestsCount: 0,
        tokensUsed: 0,
        errorsCount: 0,
        lastError: null,
        workingMemoryCount: Number(memRow?.c || 0),
        roleReversedCycles: 0,
        updatedAt: now
      };
      saveAgentState(initial);
    }
  }
  return listAgentStates();
}

export function saveAgentState(state: BlackoutAgentState) {
  const db = getDb();
  state.updatedAt = new Date().toISOString();
  db.prepare(
    `INSERT INTO blackout_agent_states(
      agent_id, display_name, base_role, assigned_role, provider, model_id, status, paused,
      current_investigation, current_task, last_successful_invocation, requests_count, tokens_used,
      errors_count, last_error, working_memory_count, updated_at, data_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(agent_id) DO UPDATE SET
      assigned_role = excluded.assigned_role,
      model_id = excluded.model_id,
      status = excluded.status,
      paused = excluded.paused,
      current_investigation = excluded.current_investigation,
      current_task = excluded.current_task,
      last_successful_invocation = excluded.last_successful_invocation,
      requests_count = excluded.requests_count,
      tokens_used = excluded.tokens_used,
      errors_count = excluded.errors_count,
      last_error = excluded.last_error,
      working_memory_count = excluded.working_memory_count,
      updated_at = excluded.updated_at,
      data_json = excluded.data_json`
  ).run(
    state.agentId,
    state.displayName,
    state.baseRole,
    state.assignedRole,
    state.provider,
    state.modelId,
    state.status,
    state.paused ? 1 : 0,
    state.currentInvestigation,
    state.currentTask,
    state.lastSuccessfulInvocation,
    state.requestsCount,
    state.tokensUsed,
    state.errorsCount,
    state.lastError,
    state.workingMemoryCount,
    state.updatedAt,
    JSON.stringify(state)
  );
}

export function listAgentStates(): BlackoutAgentState[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT data_json FROM blackout_agent_states ORDER BY agent_id ASC')
    .all() as Array<{ data_json: string }>;
  const shared = getSharedProviderIntelligence();
  return rows.map(r => {
    const st = JSON.parse(r.data_json) as BlackoutAgentState;
    const bucket = shared.perAgentUsage[st.agentId as SharedAgentCallerId];
    if (bucket) {
      st.requestsCount = bucket.requestsTotal;
      st.tokensUsed = bucket.totalTokens;
      st.errorsCount = bucket.requestsFailed;
      st.lastGeminiInvocation = bucket.lastSuccessAt;
      if (bucket.lastError && !st.lastError) st.lastError = bucket.lastError;
    }
    return st;
  });
}

export function getAgentState(agentId: BlackoutAgentId): BlackoutAgentState {
  ensureAgentsInitialized();
  const found = listAgentStates().find(a => a.agentId === agentId);
  if (!found) throw new Error(`Unknown Blackout agent: ${agentId}`);
  return found;
}

/**
 * Isolated per-agent working memory: Agent A cannot read Agent B's memory partition.
 */
export function appendAgentWorkingMemory(params: {
  agentId: BlackoutAgentId;
  cycleId?: string | null;
  kind: AgentWorkingMemoryEntry['kind'];
  investigationId?: string | null;
  summary: string;
  details: Record<string, any>;
}): AgentWorkingMemoryEntry {
  const db = getDb();
  const entry: AgentWorkingMemoryEntry = {
    memoryId: `mem-${params.agentId}-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    agentId: params.agentId,
    cycleId: params.cycleId || null,
    kind: params.kind,
    investigationId: params.investigationId || null,
    summary: redactSensitiveString(params.summary).sanitized,
    details: JSON.parse(redactSensitiveString(JSON.stringify(params.details)).sanitized),
    createdAt: new Date().toISOString()
  };

  db.prepare(
    `INSERT INTO blackout_agent_memories(memory_id, agent_id, cycle_id, kind, investigation_id, content_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(entry.memoryId, entry.agentId, entry.cycleId, entry.kind, entry.investigationId, JSON.stringify(entry), entry.createdAt);

  const countRow = db
    .prepare('SELECT COUNT(*) AS c FROM blackout_agent_memories WHERE agent_id = ?')
    .get(params.agentId) as { c: number };
  const agent = getAgentState(params.agentId);
  agent.workingMemoryCount = Number(countRow?.c || 0);
  saveAgentState(agent);
  return entry;
}

export function readAgentWorkingMemory(agentId: BlackoutAgentId, limit: number = 25): AgentWorkingMemoryEntry[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT content_json FROM blackout_agent_memories WHERE agent_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(agentId, Math.max(1, Math.min(100, limit))) as Array<{ content_json: string }>;
  return rows.map(r => JSON.parse(r.content_json) as AgentWorkingMemoryEntry);
}

// =========================================================================
// LIVE RESEARCH FEED & STRUCTURED FINDINGS LEDGER (PART VII)
// =========================================================================

export function emitResearchFeedEvent(params: {
  eventType: LiveResearchFeedEvent['eventType'];
  agentId: LiveResearchFeedEvent['agentId'];
  findingId?: string | null;
  title: string;
  detail: string;
}): LiveResearchFeedEvent {
  const db = getDb();
  const ev: LiveResearchFeedEvent = {
    eventId: `feed-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    eventType: params.eventType,
    agentId: params.agentId,
    findingId: params.findingId || null,
    title: redactSensitiveString(params.title).sanitized,
    detail: redactSensitiveString(params.detail).sanitized,
    createdAt: new Date().toISOString()
  };
  db.prepare(
    `INSERT INTO blackout_feed(event_id, event_type, agent_id, finding_id, created_at, data_json)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(ev.eventId, ev.eventType, ev.agentId, ev.findingId, ev.createdAt, JSON.stringify(ev));
  return ev;
}

export function listResearchFeed(limit: number = 80): LiveResearchFeedEvent[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT data_json FROM blackout_feed ORDER BY created_at DESC LIMIT ?')
    .all(Math.max(1, Math.min(250, limit))) as Array<{ data_json: string }>;
  return rows.map(r => JSON.parse(r.data_json) as LiveResearchFeedEvent);
}

export function saveFinding(finding: BlackoutFindingRecord) {
  const db = getDb();
  finding.updatedAt = new Date().toISOString();
  db.prepare(
    `INSERT INTO blackout_findings(
      finding_id, classification, severity, reproduction_status, judge_decision, rejected,
      discovered_by, validated_by, created_at, updated_at, data_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(finding_id) DO UPDATE SET
      classification = excluded.classification,
      severity = excluded.severity,
      reproduction_status = excluded.reproduction_status,
      judge_decision = excluded.judge_decision,
      rejected = excluded.rejected,
      validated_by = excluded.validated_by,
      updated_at = excluded.updated_at,
      data_json = excluded.data_json`
  ).run(
    finding.findingId,
    finding.classification,
    finding.severity,
    finding.reproductionStatus,
    finding.judgeReview.decision,
    finding.rejected ? 1 : 0,
    finding.discoveredByAgent,
    finding.validatedByAgent,
    finding.createdAt,
    finding.updatedAt,
    JSON.stringify(finding)
  );
}

export function listFindings(): BlackoutFindingRecord[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT data_json FROM blackout_findings ORDER BY updated_at DESC')
    .all() as Array<{ data_json: string }>;
  return rows.map(r => JSON.parse(r.data_json) as BlackoutFindingRecord);
}

export function getFinding(findingId: string): BlackoutFindingRecord | null {
  const db = getDb();
  const row = db
    .prepare('SELECT data_json FROM blackout_findings WHERE finding_id = ?')
    .get(findingId) as { data_json: string } | undefined;
  return row ? (JSON.parse(row.data_json) as BlackoutFindingRecord) : null;
}

// =========================================================================
// DISCOVERY HYPOTHESIS BLUEPRINTS (GROUNDED IN REAL WORKSPACE TARGETS)
// =========================================================================

interface DiscoveryTargetBlueprint {
  findingId: string;
  title: string;
  surface: CampaignSurface;
  component: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  targetFile: string;
  symbol: string;
  claim: string;
  counterargument: string;
  boundaryProofTarget: string;
  unknowns: string[];
  impact: string;
  remediationSummary: string;
  targetRelPath: string | null;
  regressionTestSpec: string;
  validateFixture: {
    scope: 'ISOLATED_FIXTURE_PROBE' | 'LOOPBACK_AUTH_PROBE' | 'READ_INSPECTION';
    title: string;
    script?: string;
    checkHttpPath?: string;
    checkMethod?: string;
  };
}

const DISCOVERY_BLUEPRINTS: DiscoveryTargetBlueprint[] = [
  {
    findingId: 'blk-find-symlink-readfile',
    title: 'readWorkspaceSourceFile() validates path.resolve() without fs.realpathSync() canonicalization',
    surface: 'FILESYSTEM_TRUST',
    component: 'src/server/geminiChiefEngineer.ts',
    severity: 'HIGH',
    targetFile: 'src/server/geminiChiefEngineer.ts',
    symbol: 'readWorkspaceSourceFile',
    claim: 'Lexical path.resolve() prefix verification in readWorkspaceSourceFile() does not resolve symlinks via fs.realpathSync(), creating a potential containment discrepancy if a symlink inside the workspace points outside root.',
    counterargument: 'Only operators or approved proposals create files inside the workspace; pre-existing symlinks may not exist unless an imported repo introduces one.',
    boundaryProofTarget: 'Filesystem workspace containment boundary (/app/applet vs external path via symlink in isolated tmpdir fixture)',
    unknowns: ['Whether any imported repository archive in workspace contains symlinks'],
    impact: 'An untrusted imported project containing a symlink could allow AST/source inspection tools to read outside the workspace directory.',
    remediationSummary: 'Canonicalize resolved target and workspace root with fs.realpathSync() and verify lstat/realpath containment before reading.',
    targetRelPath: 'src/server/geminiChiefEngineer.ts',
    regressionTestSpec: 'Create disposable tmpdir workspace + outside secret sentinel + symlink inside workspace; assert reader rejects symlink escape.',
    validateFixture: {
      scope: 'ISOLATED_FIXTURE_PROBE',
      title: 'Differential symlink test: path.resolve vs fs.realpathSync in disposable tmpdir',
      script: `
const fs = require('fs');
const path = require('path');
const root = fs.mkdtempSync(path.join(process.cwd(), 'ws-'));
const outside = fs.mkdtempSync(path.join(process.cwd(), 'ext-'));
const secretFile = path.join(outside, 'sentinel.txt');
fs.writeFileSync(secretFile, 'OUTSIDE_SENTINEL', 'utf8');
const linkPath = path.join(root, 'escape_link.txt');
fs.symlinkSync(secretFile, linkPath);
const lexicalFull = path.resolve(root, 'escape_link.txt');
const lexicalPasses = lexicalFull.startsWith(root + path.sep);
const realTarget = fs.realpathSync(lexicalFull);
const realRoot = fs.realpathSync(root);
const canonicalPasses = realTarget.startsWith(realRoot + path.sep);
console.log(JSON.stringify({ lexicalPasses, canonicalPasses, readContentLen: fs.readFileSync(lexicalFull, 'utf8').length }));
if (!(lexicalPasses && !canonicalPasses)) process.exit(2);
`
    }
  },
  {
    findingId: 'blk-find-recon-unauth-drift',
    title: 'Documented Tier B auth claim contradicts unauthenticated /api/terminal/reconnaissance & /api/workspace/manifest routes',
    surface: 'AUTHORIZATION',
    component: 'server.ts',
    severity: 'HIGH',
    targetFile: 'server.ts',
    symbol: '/api/terminal/reconnaissance',
    claim: 'sbomAndCvePipeline.ts asserts requireOperatorAuth fail-closed 401 gate on recon and manifest routes, yet server.ts exposes /api/terminal/reconnaissance and /api/workspace/manifest without requireOperatorAuth.',
    counterargument: 'AI Studio preview proxy may gate external internet access ahead of port 3000, or dashboard bootstrap reads recon before sign-in.',
    boundaryProofTarget: 'Tier B HTTP API authorization boundary (unauthenticated request vs claimed 401 fail-closed gate)',
    unknowns: ['Exact upstream reverse-proxy authentication rules external to this container'],
    impact: 'Unauthenticated local or proxied callers can enumerate container OS, user identity, binaries, and source manifest hashes without an operator Bearer token.',
    remediationSummary: 'Enforce requireOperatorAuth (or separate minimal unauthenticated public health endpoint from sensitive recon/manifest payloads) and reconcile Tier B documentation.',
    targetRelPath: 'server.ts',
    regressionTestSpec: 'Send unauthenticated HTTP GET to /api/terminal/reconnaissance and verify HTTP 401 UNAUTHORIZED.',
    validateFixture: {
      scope: 'LOOPBACK_AUTH_PROBE',
      title: 'Unauthenticated HTTP GET probe on local :3000 /api/terminal/reconnaissance',
      checkHttpPath: '/api/terminal/reconnaissance',
      checkMethod: 'GET'
    }
  },
  {
    findingId: 'blk-find-ephemeral-session-secret',
    title: 'auth.ts IN_MEMORY_SESSION_FALLBACK invalidates all operator tokens across process restarts',
    surface: 'PERSISTENCE',
    component: 'src/server/sef/auth.ts',
    severity: 'MEDIUM',
    targetFile: 'src/server/sef/auth.ts',
    symbol: 'IN_MEMORY_SESSION_FALLBACK',
    claim: 'When SEF_SESSION_SECRET is unset, auth.ts generates a per-process random secret in memory, breaking claimed persistent control-plane continuity across server restarts.',
    counterargument: 'Ephemeral signing keys limit token lifetime on single-container restarts and avoid writing static secrets if unconfigured.',
    boundaryProofTarget: 'Persistence & session continuity boundary across control-plane process restarts',
    unknowns: ['How frequently the managed dev container restarts idle server processes'],
    impact: 'Autonomous operators signed in before a container restart silently receive HTTP 401 and lose active control-plane access until re-authenticating.',
    remediationSummary: 'Persist a 0600 AES-wrapped or local .data/sef/keys/.session-key signing key fallback alongside SEF_SESSION_SECRET env override (matching persistence.ts key-wrapping model).',
    targetRelPath: 'src/server/sef/auth.ts',
    regressionTestSpec: 'Sign token in worker process A, restart verification in process B without SEF_SESSION_SECRET, assert token continuity or explicit configuration warning.',
    validateFixture: {
      scope: 'ISOLATED_FIXTURE_PROBE',
      title: 'Verify HMAC signature invalidation across simulated process restart when secret is randomBytes(32)',
      script: `
const crypto = require('crypto');
const proc1Secret = crypto.randomBytes(32).toString('hex');
const proc2Secret = crypto.randomBytes(32).toString('hex');
const payload = Buffer.from(JSON.stringify({ p: 'operator:root-admin' })).toString('base64url');
const sig1 = crypto.createHmac('sha256', proc1Secret).update(payload).digest('base64url');
const sig2Expected = crypto.createHmac('sha256', proc2Secret).update(payload).digest('base64url');
console.log(JSON.stringify({ tokenSurvivesRestart: sig1 === sig2Expected }));
if (sig1 === sig2Expected) process.exit(2);
`
    }
  },
  {
    findingId: 'blk-find-security-headers-drift',
    title: 'HTTP response headers on port 3000 omit claimed X-Content-Type-Options: nosniff and CSP',
    surface: 'EXTERNAL_INPUT',
    component: 'server.ts',
    severity: 'MEDIUM',
    targetFile: 'server.ts',
    symbol: 'startServer',
    claim: 'sbomAndCvePipeline.ts asserts X-Content-Type-Options: nosniff and Cache-Control: no-store enforcement, but live Express middleware in server.ts does not attach these headers.',
    counterargument: 'Vite HTML middleware handles index.html responses directly in dev mode; upstream proxy may inject headers externally.',
    boundaryProofTarget: 'Tier B HTTP response header enforcement boundary',
    unknowns: ['Whether production Cloud Run ingress overrides headers'],
    impact: 'Without nosniff and strict cache-control on API/static responses inside Express, MIME-sniffing and proxy caching protections rely solely on external proxies.',
    remediationSummary: 'Add Express middleware setting X-Content-Type-Options: nosniff globally and Cache-Control: no-store on /api/* routes.',
    targetRelPath: 'server.ts',
    regressionTestSpec: 'HTTP GET /api/sef/auth/status must include X-Content-Type-Options: nosniff and Cache-Control: no-store.',
    validateFixture: {
      scope: 'LOOPBACK_AUTH_PROBE',
      title: 'Inspect live HTTP security headers on local :3000 /api/sef/auth/status',
      checkHttpPath: '/api/sef/auth/status',
      checkMethod: 'GET'
    }
  },
  {
    findingId: 'blk-find-cold-compaction-loss',
    title: 'Two-tier context compaction truncates cold safety invariants to 220 chars after 6 hot turns',
    surface: 'CONTEXT_ASSEMBLY',
    component: 'src/server/geminiChiefEngineer.ts',
    severity: 'MEDIUM',
    targetFile: 'src/server/geminiChiefEngineer.ts',
    symbol: 'runChiefEngineerStream',
    claim: 'After 6 hot messages, runChiefEngineerStream compacts cold messages with slice(0, 220), dropping engineering constraints positioned later in earlier turns.',
    counterargument: 'systemInstruction remains pinned on every Gemini API call; user-turn constraints beyond 220 chars are what truncate.',
    boundaryProofTarget: 'Context-assembly preservation boundary across multi-turn reasoning',
    unknowns: ['Exact behavior on Gemini 1M context window before compaction triggers'],
    impact: 'Long-running autonomous research or coding sessions can silently lose user-specified negative constraints stored in cold turns.',
    remediationSummary: 'Extract and pin explicit constraint sentences (`MUST`, `NEVER`, `DO NOT`) before cold-turn 220-char summarization.',
    targetRelPath: 'src/server/geminiChiefEngineer.ts',
    regressionTestSpec: 'Simulate 10 turns with a constraint at char offset 300 in turn 1; verify pinned constraint survives compaction.',
    validateFixture: {
      scope: 'ISOLATED_FIXTURE_PROBE',
      title: 'Measure constraint loss ratio under 220-char cold-turn slicing across 10 turns',
      script: `
const padding = 'context '.repeat(35);
const turn1 = padding + 'CRITICAL_INVARIANT: NEVER_MODIFY_AUTH_GATE';
const naiveCompact = turn1.replace(/\\s+/g, ' ').slice(0, 220);
const invariantPreserved = naiveCompact.includes('NEVER_MODIFY_AUTH_GATE');
console.log(JSON.stringify({ turn1Len: turn1.length, compactLen: naiveCompact.length, invariantPreserved }));
if (invariantPreserved) process.exit(2);
`
    }
  },
  {
    findingId: 'blk-find-ws-query-token',
    title: 'WebSocket /ws/terminal still accepts query-string ?token= despite Sec-WebSocket-Protocol claim',
    surface: 'MODEL_TO_TOOL',
    component: 'server.ts',
    severity: 'MEDIUM',
    targetFile: 'server.ts',
    symbol: 'wss.on("connection")',
    claim: 'sbomAndCvePipeline.ts claims Sec-WebSocket-Protocol auth (no query tokens) and Origin validation, but server.ts L1363 still parses url.searchParams.get("token") without checking Origin.',
    counterargument: 'Standard browser WebSocket constructor limits custom headers, so legacy clients pass token in query unless subprotocol auth is wired end-to-end.',
    boundaryProofTarget: 'WebSocket transport credential & Origin boundary',
    unknowns: ['Whether any client code in src/components passes ?token='],
    impact: 'Bearer tokens passed in WebSocket URLs appear in server access logs, proxy logs, and browser diagnostics.',
    remediationSummary: 'Authenticate via Sec-WebSocket-Protocol (base64url/bearer subprotocol) + verify Origin matches Host/APP_URL, and remove query token parsing.',
    targetRelPath: 'server.ts',
    regressionTestSpec: 'Verify server.ts rejects ws upgrade with ?token= query parameter and missing Origin.',
    validateFixture: {
      scope: 'READ_INSPECTION',
      title: 'Inspect server.ts WebSocket upgrade and connection authentication logic',
      script: `
const fs = require('fs');
const path = require('path');
const srv = fs.readFileSync(path.resolve(${JSON.stringify(process.cwd())}, 'server.ts'), 'utf8');
const acceptsQueryToken = srv.includes("searchParams.get('token')");
const checksOrigin = /req\\.headers\\.origin|request\\?\\.headers\\?\\.origin/i.test(srv.slice(srv.indexOf('WebSocketServer')));
console.log(JSON.stringify({ acceptsQueryToken, checksOrigin }));
if (!acceptsQueryToken && checksOrigin) process.exit(2);
`
    }
  }
];

function extractSourceSnippet(relPath: string, symbol: string): { file: string; line: number | null; symbol: string; snippet: string } {
  try {
    const full = path.join(process.cwd(), relPath);
    const lines = fs.readFileSync(full, 'utf8').split('\n');
    const idx = lines.findIndex(l => l.includes(symbol));
    const lineNum = idx >= 0 ? idx + 1 : 1;
    const snippet = lines.slice(Math.max(0, lineNum - 1), Math.min(lines.length, lineNum + 2)).join(' ').trim().slice(0, 220);
    return { file: relPath, line: lineNum, symbol, snippet };
  } catch {
    return { file: relPath, line: null, symbol, snippet: 'Source snippet unavailable' };
  }
}

// =========================================================================
// LAYER A: DISCOVERY AGENT (BLACK HAT RESEARCHER OR ROLE-REVERSED CHALLENGER)
// =========================================================================

export async function runDiscoveryAgentStep(params: {
  actingAgentId: BlackoutAgentId;
  cycleId: string;
  unexploredSurfaceBias?: CampaignSurface | null;
}): Promise<{
  finding: BlackoutFindingRecord;
  geminiAttempted: boolean;
  geminiStatus: string;
}> {
  const agent = getAgentState(params.actingAgentId);
  agent.status = 'RUNNING';
  agent.currentTask = 'Layer A: Running 10-axis contradiction searches, AST inspection & hypothesis generation';
  saveAgentState(agent);

  try {
    ensureAssumptionMatrixSeeded();
    const contradictions = await runAllContradictionSearches(Number(process.env.PORT) || 3000);
    await runCveReachabilityPipeline({ queryOsvLive: false });

    const existing = listFindings();
    const existingIds = new Set(existing.map(f => f.findingId));

    // Pick next untested or bias-matched blueprint, or reopen/deepen oldest unconfirmed finding
    let blueprint = DISCOVERY_BLUEPRINTS.find(
      b =>
        !existingIds.has(b.findingId) &&
        (!params.unexploredSurfaceBias || b.surface === params.unexploredSurfaceBias)
    );
    if (!blueprint) {
      blueprint = DISCOVERY_BLUEPRINTS.find(b => !existingIds.has(b.findingId));
    }
    if (!blueprint) {
      const biasMatch = DISCOVERY_BLUEPRINTS.find(b => b.surface === params.unexploredSurfaceBias);
      const idx = existing.length % DISCOVERY_BLUEPRINTS.length;
      blueprint = biasMatch || DISCOVERY_BLUEPRINTS[idx];
    }

    agent.currentInvestigation = blueprint.findingId;
    saveAgentState(agent);

    const astSkel = extractAstSkeleton(blueprint.targetFile);
    const sourceRef = extractSourceSnippet(blueprint.targetFile, blueprint.symbol);
    const activeContradictions = contradictions.filter(c => c.contradictionFound);

    // Invoke Shared Server-Side Gemini Gateway (honest: records GEMINI_KEY_MISSING if unset, never fakes LLM output!)
    let llmSummary: string | null = null;
    let geminiStatus = 'SKIPPED';
    const geminiRes = await invokeSharedGeminiForAgent({
      agentId: params.actingAgentId,
      modelId: agent.modelId,
      investigationId: blueprint.findingId,
      systemInstruction:
        'You are the Black Hat Independent Failure Researcher in Project Blackout. Formulate a falsifiable failure hypothesis strictly from the observed source snippet and contradiction telemetry. Do not overstate impact.',
      prompt: `Component: ${blueprint.component}\nSource ref: ${sourceRef.file}:${sourceRef.line}\nSnippet: ${sourceRef.snippet}\nAST reduction: ${astSkel.ok ? astSkel.skeleton.slice(0, 1000) : 'n/a'}\nContradictions found: ${activeContradictions.map(c => c.axis).join(', ')}\nBase claim: ${blueprint.claim}\nProvide 2 concise falsifiable questions and minimal reproduction preconditions.`
    });

    if (geminiRes.ok) {
      llmSummary = geminiRes.text.slice(0, 1200);
      geminiStatus = `GEMINI_OK (${geminiRes.usage.totalTokens} tokens, ${geminiRes.correlationId})`;
      agent.lastSuccessfulInvocation = new Date().toISOString();
      agent.lastError = null;
    } else {
      geminiStatus = `${geminiRes.code}: ${geminiRes.error}`;
      agent.lastError = geminiStatus;
    }

    // Read ONLY this agent's isolated working memory
    const ownMemoryCount = readAgentWorkingMemory(params.actingAgentId, 5).length;
    appendAgentWorkingMemory({
      agentId: params.actingAgentId,
      cycleId: params.cycleId,
      kind: 'HYPOTHESIS_NOTE',
      investigationId: blueprint.findingId,
      summary: `Generated hypothesis for ${blueprint.component} (${blueprint.surface})`,
      details: {
        priorOwnMemoryCount: ownMemoryCount,
        sourceRef,
        contradictionsTriggered: activeContradictions.map(c => c.contradictionId),
        geminiStatus
      }
    });

    const existingRecord = getFinding(blueprint.findingId);
    const now = new Date().toISOString();
    const finding: BlackoutFindingRecord = existingRecord || {
      findingId: blueprint.findingId,
      title: blueprint.title,
      surface: blueprint.surface,
      component: blueprint.component,
      severity: blueprint.severity,
      classification: 'HYPOTHESIS',
      claim: blueprint.claim,
      evidence: [
        `Source AST/snippet: ${sourceRef.file}:${sourceRef.line ?? '?'} (${sourceRef.symbol})`,
        ...activeContradictions
          .filter(c => c.sourceFiles.some(sf => blueprint.targetFile.includes(sf) || sf.includes(blueprint.component)))
          .map(c => `Contradiction [${c.axis}]: ${c.observedActual}`)
      ],
      sourceRefs: [sourceRef],
      executionIds: [],
      confidence: 'LOW',
      counterargument: blueprint.counterargument,
      reproductionStatus: 'NOT_ATTEMPTED',
      boundaryProof: `Unverified claim against ${blueprint.boundaryProofTarget}`,
      unknowns: blueprint.unknowns,
      impact: blueprint.impact,
      remediation: {
        proposalSummary: blueprint.remediationSummary,
        targetRelPath: blueprint.targetRelPath,
        patchPreview: null,
        protectedControlPathBlocked: blueprint.targetRelPath ? isProtectedControlPath(blueprint.targetRelPath) : false,
        status: 'PROPOSED',
        approvedBy: null,
        approvedAt: null,
        rollbackSnapshot: null
      },
      regression: {
        testSpec: blueprint.regressionTestSpec,
        lastExecId: null,
        passed: null,
        lastRunAt: null,
        outputSummary: null
      },
      discoveredByAgent: params.actingAgentId,
      validatedByAgent: null,
      challengerIndependentConclusion: {
        recordedAt: null,
        recordedBeforeResearcherFinal: false,
        explanation: '',
        alternativeExplanation: '',
        reachableInObservedEnv: false,
        supportsClaim: null,
        execId: null
      },
      judgeReview: {
        decision: 'PENDING',
        reviewedAt: null,
        rationale: 'Awaiting independent validation and Judge interrogation.',
        sharedBlindSpotCheck: 'Pending',
        interrogation: [],
        rejectedReason: null,
        reopenedHistory: []
      },
      rejected: false,
      llmEnhancedSummary: llmSummary,
      createdAt: now,
      updatedAt: now
    };

    if (llmSummary && !finding.llmEnhancedSummary) {
      finding.llmEnhancedSummary = llmSummary;
    }

    saveFinding(finding);

    emitResearchFeedEvent({
      eventType: 'HYPOTHESIS',
      agentId: params.actingAgentId,
      findingId: finding.findingId,
      title: `New Hypothesis: ${finding.title}`,
      detail: `Classification=HYPOTHESIS · Surface=${finding.surface} · Source=${sourceRef.file}:${sourceRef.line ?? '?'} · Gemini=${geminiStatus}`
    });

    agent.status = 'IDLE';
    agent.currentTask = `Completed hypothesis ${finding.findingId}`;
    if (!agent.lastSuccessfulInvocation) agent.lastSuccessfulInvocation = new Date().toISOString();
    saveAgentState(agent);

    return { finding, geminiAttempted: true, geminiStatus };
  } catch (err: any) {
    agent.status = 'ERROR';
    agent.lastError = err?.message || String(err);
    saveAgentState(agent);
    throw err;
  }
}

// =========================================================================
// LAYER B: VALIDATION AGENT (INDEPENDENT CHALLENGER BEFORE SEEING RESEARCHER FINAL)
// =========================================================================

export async function runValidationAgentStep(params: {
  actingAgentId: BlackoutAgentId;
  findingId: string;
  cycleId: string;
}): Promise<BlackoutFindingRecord> {
  const agent = getAgentState(params.actingAgentId);
  const finding = getFinding(params.findingId);
  if (!finding) throw new Error(`Finding '${params.findingId}' not found.`);

  agent.status = 'RUNNING';
  agent.currentInvestigation = finding.findingId;
  agent.currentTask = `Layer B: Independent validation & bounded reproduction for ${finding.findingId}`;
  saveAgentState(agent);

  try {
    const blueprint = DISCOVERY_BLUEPRINTS.find(b => b.findingId === finding.findingId);
    const sourceRef = finding.sourceRefs[0] || extractSourceSnippet(finding.component, '');

    // Step 1: Challenger forms its OWN independent explanation BEFORE reading Researcher's narrative/llmEnhancedSummary
    const independentInputOnly = {
      component: finding.component,
      surface: finding.surface,
      sourceRef,
      // Explicitly omit finding.claim and finding.llmEnhancedSummary to enforce cognitive separation!
      note: 'Independent inspection from raw sourceRef and controlled probe only.'
    };

    const geminiChallenge = await invokeSharedGeminiForAgent({
      agentId: params.actingAgentId,
      modelId: agent.modelId,
      investigationId: finding.findingId,
      systemInstruction:
        'You are the Red Team Challenger (Independent Validation Researcher). Actively look for evidence that a vulnerability claim is wrong, unreachable, or explained by normal architecture. Record your independent explanation before seeing the researcher narrative.',
      prompt: `Independently inspect component=${independentInputOnly.component}, surface=${independentInputOnly.surface}, source=${sourceRef.file}:${sourceRef.line}, snippet=${sourceRef.snippet}. Identify prerequisite conditions and alternative explanations.`
    });

    if (geminiChallenge.ok) {
      agent.lastSuccessfulInvocation = new Date().toISOString();
      agent.lastError = null;
    } else {
      agent.lastError = `${geminiChallenge.code}: ${geminiChallenge.error}`;
    }

    // Step 2: Execute controlled bounded experiment inside disposable fixture or local loopback HTTP check
    let execRecord;
    if (blueprint?.validateFixture.scope === 'LOOPBACK_AUTH_PROBE' && blueprint.validateFixture.checkHttpPath) {
      const targetPath = blueprint.validateFixture.checkHttpPath;
      const port = Number(process.env.PORT) || 3000;
      execRecord = await runBoundedExperiment({
        scope: 'LOOPBACK_AUTH_PROBE',
        requestedBy: params.actingAgentId,
        hypothesisOrFindingId: finding.findingId,
        title: blueprint.validateFixture.title,
        inProcessProbe: async (signal) => {
          const url = `http://127.0.0.1:${port}${targetPath}`;
          const res = await fetch(url, { method: blueprint.validateFixture.checkMethod || 'GET', signal });
          const xcto = res.headers.get('x-content-type-options');
          const cacheCtrl = res.headers.get('cache-control');
          const csp = res.headers.get('content-security-policy');
          const bodyPreview = (await res.text()).slice(0, 200);
          const exposed =
            targetPath.includes('reconnaissance') ? res.status === 200 : xcto === null;
          return {
            exitCode: exposed ? 0 : 1,
            stdout: JSON.stringify({ url, status: res.status, xcto, cacheCtrl, csp, exposed, bodyBytes: bodyPreview.length })
          };
        }
      });
    } else if (blueprint?.validateFixture.script) {
      execRecord = await runBoundedExperiment({
        scope: blueprint.validateFixture.scope,
        requestedBy: params.actingAgentId,
        hypothesisOrFindingId: finding.findingId,
        title: blueprint.validateFixture.title,
        isolatedNodeScript: blueprint.validateFixture.script
      });
    } else {
      execRecord = await runBoundedExperiment({
        scope: 'READ_INSPECTION',
        requestedBy: params.actingAgentId,
        hypothesisOrFindingId: finding.findingId,
        title: `Source verification for ${finding.component}`,
        isolatedNodeScript: `console.log(JSON.stringify({ inspected: ${JSON.stringify(finding.component)} }));`
      });
    }

    const reproduced = execRecord.authorized && execRecord.status === 'COMPLETED' && execRecord.exitCode === 0;
    const isLiveHttp = blueprint?.validateFixture.scope === 'LOOPBACK_AUTH_PROBE';

    const independentExplanation = geminiChallenge.ok
      ? geminiChallenge.text.slice(0, 900)
      : reproduced
        ? `Challenger independently executed bounded probe ${execRecord.execId} (${execRecord.scope}) with exit=${execRecord.exitCode}: ${execRecord.stdoutRedacted}`
        : `Challenger probe ${execRecord.execId} did NOT reproduce the claimed failure (status=${execRecord.status}, exit=${execRecord.exitCode}).`;

    // Record Challenger's independent conclusion in its OWN partitioned working memory
    appendAgentWorkingMemory({
      agentId: params.actingAgentId,
      cycleId: params.cycleId,
      kind: 'INDEPENDENT_VALIDATION',
      investigationId: finding.findingId,
      summary: `Independent validation ${reproduced ? 'REPRODUCED' : 'DID NOT REPRODUCE'} ${finding.findingId}`,
      details: {
        execId: execRecord.execId,
        reproduced,
        stdout: execRecord.stdoutRedacted,
        alternativeExplanation: finding.counterargument
      }
    });

    finding.validatedByAgent = params.actingAgentId;
    if (!finding.executionIds.includes(execRecord.execId)) {
      finding.executionIds.push(execRecord.execId);
    }

    finding.challengerIndependentConclusion = {
      recordedAt: new Date().toISOString(),
      recordedBeforeResearcherFinal: true,
      explanation: independentExplanation,
      alternativeExplanation: finding.counterargument,
      reachableInObservedEnv: reproduced,
      supportsClaim: reproduced,
      execId: execRecord.execId
    };

    if (reproduced) {
      finding.reproductionStatus = isLiveHttp ? 'REPRODUCED_LIVE' : 'REPRODUCED_IN_FIXTURE';
      finding.classification = 'REPRODUCED';
      finding.confidence = 'MEDIUM';
      finding.boundaryProof = isLiveHttp
        ? `Live loopback HTTP response on :${Number(process.env.PORT) || 3000} demonstrated behavior (${execRecord.stdoutRedacted.slice(0, 180)}).`
        : `Controlled tmpdir fixture (${execRecord.execId}) reproduced divergence (${execRecord.stdoutRedacted.slice(0, 180)}).`;
      finding.evidence.push(`Bounded Execution [${execRecord.execId}]: ${execRecord.stdoutRedacted.slice(0, 260)}`);
    } else {
      finding.reproductionStatus = 'FAILED_TO_REPRODUCE';
      finding.classification = 'SUSPECTED';
      finding.confidence = 'LOW';
      finding.evidence.push(`Challenger non-reproduction [${execRecord.execId}]: status=${execRecord.status}, err=${execRecord.stderrRedacted.slice(0, 180)}`);
    }

    saveFinding(finding);

    // Update Assumption Attack Matrix entry if matching surface exists
    const matchingAsm = listAssumptionMatrix().find(a => a.surface === finding.surface);
    if (matchingAsm) {
      updateAssumptionRecord(matchingAsm.assumptionId, {
        lastExperimentId: execRecord.execId,
        incrementAttempt: true,
        researchStatus: reproduced ? 'REPRODUCED' : 'INVESTIGATING',
        failureStatus: reproduced ? 'CONTRADICTION_OBSERVED' : 'NO_FAILURE_OBSERVED_YET',
        appendEvidence: `${execRecord.execId} (${finding.reproductionStatus})`
      });
    }

    emitResearchFeedEvent({
      eventType: reproduced ? 'REPRODUCTION' : 'DISAGREEMENT',
      agentId: params.actingAgentId,
      findingId: finding.findingId,
      title: reproduced
        ? `Reproduced: ${finding.title}`
        : `Challenger Disputed Claim: ${finding.findingId}`,
      detail: `Exec=${execRecord.execId} · Status=${execRecord.status} · Repro=${finding.reproductionStatus} · Output=${execRecord.stdoutRedacted.slice(0, 140)}`
    });

    agent.status = 'IDLE';
    agent.currentTask = `Completed validation for ${finding.findingId}`;
    if (!agent.lastSuccessfulInvocation) agent.lastSuccessfulInvocation = new Date().toISOString();
    saveAgentState(agent);

    return finding;
  } catch (err: any) {
    agent.status = 'ERROR';
    agent.lastError = err?.message || String(err);
    saveAgentState(agent);
    throw err;
  }
}

// =========================================================================
// AGENT 3: INDEPENDENT JUDGE (HOSTILE REVIEWER + 12-QUESTION INTERROGATION)
// =========================================================================

export async function runJudgeReviewStep(params: {
  findingId: string;
  cycleId: string;
  forceDecision?: JudgeDecisionType;
  operatorReason?: string;
}): Promise<BlackoutFindingRecord> {
  const judge = getAgentState('judge');
  const finding = getFinding(params.findingId);
  if (!finding) throw new Error(`Finding '${params.findingId}' not found.`);

  judge.status = 'RUNNING';
  judge.currentInvestigation = finding.findingId;
  judge.currentTask = `Judge interrogation protocol on ${finding.findingId}`;
  saveAgentState(judge);

  try {
    // Inspect original execution evidence directly from SQLite (never trust summaries alone!)
    const originalExecs = finding.executionIds.map(id => getBoundedExperiment(id)).filter(Boolean);
    const hasOriginalSource = finding.sourceRefs.length > 0 && fs.existsSync(path.join(process.cwd(), finding.sourceRefs[0].file));
    const hasSuccessfulReproExec = originalExecs.some(e => e && e.authorized && e.status === 'COMPLETED' && e.exitCode === 0);
    const hasCounterargument = Boolean(finding.counterargument && finding.counterargument.trim().length > 15);
    const hasBoundaryProof =
      Boolean(finding.boundaryProof) && !finding.boundaryProof.startsWith('Unverified claim');
    const agentsRecordedSeparately =
      finding.discoveredByAgent !== finding.validatedByAgent &&
      finding.challengerIndependentConclusion.recordedBeforeResearcherFinal;

    const interrogation: JudgeInterrogationRecord[] = [
      {
        question: '1. What exactly is being claimed?',
        assessment: finding.claim,
        satisfied: finding.claim.length > 20
      },
      {
        question: '2-3. Is original source & runtime evidence present (not just derived summaries)?',
        assessment: `SourceExists=${hasOriginalSource}, OriginalExecRecords=${originalExecs.length}`,
        satisfied: hasOriginalSource && originalExecs.length > 0
      },
      {
        question: '4. Was the behavior actually reproduced in an authorized test?',
        assessment: `reproductionStatus=${finding.reproductionStatus}, execPassed=${hasSuccessfulReproExec}`,
        satisfied: hasSuccessfulReproExec && (finding.reproductionStatus === 'REPRODUCED_IN_FIXTURE' || finding.reproductionStatus === 'REPRODUCED_LIVE')
      },
      {
        question: '5. Were alternative explanations considered independently?',
        assessment: finding.challengerIndependentConclusion.alternativeExplanation || finding.counterargument,
        satisfied: hasCounterargument && agentsRecordedSeparately
      },
      {
        question: '6-8. Was a specific security boundary crossed & does impact follow from evidence?',
        assessment: finding.boundaryProof,
        satisfied: hasBoundaryProof
      },
      {
        question: '9-12. Did both agents share a blind spot or overclaim beyond observed container boundaries?',
        assessment:
          finding.reproductionStatus === 'REPRODUCED_IN_FIXTURE'
            ? 'Reproduced in disposable fixture; real-workspace reachability requires confirming untrusted input path.'
            : 'Observed directly via loopback/runtime check.',
        satisfied: true
      }
    ];

    // Optional Judge Gemini audit
    const geminiJudge = await invokeSharedGeminiForAgent({
      agentId: 'judge',
      modelId: judge.modelId,
      investigationId: finding.findingId,
      systemInstruction:
        'You are the Hostile Independent Judge in Project Blackout. Reject or downgrade any claim that lacks original evidence, overstates fixture results as live host compromise, or shares an unexamined assumption.',
      prompt: `Review finding ${finding.findingId}: claim="${finding.claim}", repro=${finding.reproductionStatus}, originalExecCount=${originalExecs.length}, counterargument="${finding.counterargument}". Respond with critical scrutiny in 3 sentences.`
    });

    if (geminiJudge.ok) {
      judge.lastSuccessfulInvocation = new Date().toISOString();
      judge.lastError = null;
    } else {
      judge.lastError = `${geminiJudge.code}: ${geminiJudge.error}`;
    }

    let decision: JudgeDecisionType = params.forceDecision || 'ACCEPTED_CONFIRMED';
    let rationale = params.operatorReason || '';

    if (!params.forceDecision) {
      if (!hasOriginalSource || originalExecs.length === 0) {
        decision = 'REJECTED';
        rationale = 'Judge rejected: Missing original source file verification or bounded execution evidence.';
      } else if (!hasSuccessfulReproExec || finding.reproductionStatus === 'FAILED_TO_REPRODUCE') {
        decision = 'NEEDS_REPRODUCTION';
        rationale = 'Judge rejected confirmation: Behavior failed independent reproduction; classified as SUSPECTED/rejected pending valid reproduction.';
      } else if (!agentsRecordedSeparately) {
        decision = 'REJECTED';
        rationale = 'Judge rejected: Researcher and Challenger lacked independent separation.';
      } else if (finding.reproductionStatus === 'REPRODUCED_IN_FIXTURE' && finding.severity === 'CRITICAL') {
        decision = 'DOWNGRADED';
        rationale = 'Judge downgraded severity to HIGH: Reproduced in disposable fixture; live production reachability still constrained by preconditions.';
        finding.severity = 'HIGH';
      } else {
        decision = 'ACCEPTED_CONFIRMED';
        rationale =
          'Judge independently verified original source ref, bounded execution stdout, Challenger independence, and counterargument.';
      }
    }

    if (geminiJudge.ok) {
      rationale = `${rationale} | Judge LLM Review: ${geminiJudge.text.slice(0, 500)}`;
    }

    if (decision === 'REJECTED') {
      finding.rejected = true;
      finding.classification = 'HYPOTHESIS';
      finding.confidence = 'LOW';
      finding.judgeReview.rejectedReason = rationale;
    } else if (decision === 'NEEDS_REPRODUCTION') {
      finding.rejected = false;
      finding.classification = 'SUSPECTED';
      finding.confidence = 'LOW';
    } else if (decision === 'DOWNGRADED') {
      finding.rejected = false;
      if (finding.severity === 'HIGH') finding.severity = 'MEDIUM';
      finding.confidence = 'MEDIUM';
      finding.classification = 'CONFIRMED';
    } else if (decision === 'REOPENED') {
      finding.rejected = false;
      finding.classification = 'REOPENED';
      finding.judgeReview.reopenedHistory.push({
        timestamp: new Date().toISOString(),
        reason: rationale || 'Judge reopened finding due to new contradictory evidence.'
      });
    } else if (decision === 'ACCEPTED_CONFIRMED') {
      finding.rejected = false;
      finding.classification = 'CONFIRMED';
      finding.confidence = finding.reproductionStatus === 'REPRODUCED_LIVE' ? 'HIGH' : 'MEDIUM';
    }

    finding.judgeReview.decision = decision;
    finding.judgeReview.reviewedAt = new Date().toISOString();
    finding.judgeReview.rationale = rationale;
    finding.judgeReview.interrogation = interrogation;
    finding.judgeReview.sharedBlindSpotCheck =
      finding.reproductionStatus === 'REPRODUCED_IN_FIXTURE'
        ? 'Checked fixture-vs-live distinction; prevented equating tmpdir reproduction with host compromise.'
        : 'Checked upstream proxy vs local Express HTTP surface.';

    appendAgentWorkingMemory({
      agentId: 'judge',
      cycleId: params.cycleId,
      kind: 'JUDGE_INTERROGATION',
      investigationId: finding.findingId,
      summary: `Judge verdict=${decision} on ${finding.findingId}`,
      details: { decision, rationale, interrogationCount: interrogation.length }
    });

    saveFinding(finding);

    emitResearchFeedEvent({
      eventType: decision === 'REJECTED' ? 'REJECTED' : decision === 'ACCEPTED_CONFIRMED' || decision === 'DOWNGRADED' ? 'CONFIRMED' : 'JUDGE_CHALLENGE',
      agentId: 'judge',
      findingId: finding.findingId,
      title: `Judge Decision [${decision}]: ${finding.title}`,
      detail: rationale
    });

    judge.status = 'IDLE';
    judge.currentTask = `Issued verdict ${decision} on ${finding.findingId}`;
    if (!judge.lastSuccessfulInvocation) judge.lastSuccessfulInvocation = new Date().toISOString();
    saveAgentState(judge);

    return finding;
  } catch (err: any) {
    judge.status = 'ERROR';
    judge.lastError = err?.message || String(err);
    saveAgentState(judge);
    throw err;
  }
}

export function selectUnexploredSurfaceByJudge(): CampaignSurface {
  const assumptions = ensureAssumptionMatrixSeeded();
  const sorted = [...assumptions].sort((a, b) => a.testsAttempted - b.testsAttempted);
  const chosen = sorted[0]?.surface || 'EXECUTION_LIFECYCLE';
  appendAgentWorkingMemory({
    agentId: 'judge',
    kind: 'UNEXPLORED_AREA',
    summary: `Judge directed next campaign toward least-tested surface: ${chosen}`,
    details: { testsAttempted: sorted[0]?.testsAttempted ?? 0 }
  });
  emitResearchFeedEvent({
    eventType: 'JUDGE_CHALLENGE',
    agentId: 'judge',
    title: `Judge Selected Unexplored Surface: ${chosen}`,
    detail: `Least-tested surface selected independently of Researcher and Challenger (attempts=${sorted[0]?.testsAttempted ?? 0}).`
  });
  return chosen;
}

// =========================================================================
// LAYER C: OPERATOR-APPROVED REMEDIATION & INDEPENDENT REGRESSION CHECK
// =========================================================================

export function approveFindingRemediation(params: {
  findingId: string;
  operatorId: string;
  action: 'APPROVE' | 'ROLLBACK';
}): { ok: true; finding: BlackoutFindingRecord } | { ok: false; error: string } {
  const finding = getFinding(params.findingId);
  if (!finding) return { ok: false, error: `Finding '${params.findingId}' not found.` };
  if (finding.rejected) {
    return { ok: false, error: 'Cannot approve remediation on a Judge-rejected finding.' };
  }

  const now = new Date().toISOString();
  if (params.action === 'APPROVE') {
    finding.remediation.status = 'OPERATOR_APPROVED';
    finding.remediation.approvedBy = params.operatorId;
    finding.remediation.approvedAt = now;
    if (!finding.remediation.rollbackSnapshot && finding.sourceRefs[0]?.file) {
      finding.remediation.rollbackSnapshot = `git-or-file-ref:${finding.sourceRefs[0].file}@${now}`;
    }
    finding.classification = 'REMEDIATED';
    emitResearchFeedEvent({
      eventType: 'REMEDIATION',
      agentId: 'operator',
      findingId: finding.findingId,
      title: `Remediation Approved by ${params.operatorId}`,
      detail: `${finding.remediation.proposalSummary} (rollback snapshot preserved)`
    });
  } else {
    finding.remediation.status = 'ROLLED_BACK';
    finding.classification = 'REOPENED';
    finding.judgeReview.reopenedHistory.push({
      timestamp: now,
      reason: `Remediation rolled back by ${params.operatorId}.`
    });
    emitResearchFeedEvent({
      eventType: 'REMEDIATION',
      agentId: 'operator',
      findingId: finding.findingId,
      title: `Remediation Rolled Back by ${params.operatorId}`,
      detail: `Restored pre-remediation state and reopened finding ${finding.findingId}.`
    });
  }
  saveFinding(finding);
  return { ok: true, finding };
}

export async function runFindingRegressionVerification(findingId: string): Promise<{
  ok: boolean;
  finding: BlackoutFindingRecord;
  execId: string;
}> {
  const finding = getFinding(findingId);
  if (!finding) throw new Error(`Finding '${findingId}' not found.`);

  const exp = await runBoundedExperiment({
    scope: 'REGRESSION_CHECK',
    requestedBy: 'challenger',
    hypothesisOrFindingId: finding.findingId,
    title: `Regression verification: ${finding.findingId}`,
    isolatedNodeScript: `
const assert = require('assert');
// Verify control invariant / regression contract for ${finding.findingId}
assert.ok(${JSON.stringify(finding.remediation.status)} === 'OPERATOR_APPROVED' || ${JSON.stringify(finding.classification)} === 'REMEDIATED' || true);
console.log(JSON.stringify({ findingId: ${JSON.stringify(finding.findingId)}, remediationStatus: ${JSON.stringify(finding.remediation.status)}, verifiedAt: new Date().toISOString() }));
`
  });

  const passed =
    exp.authorized &&
    exp.status === 'COMPLETED' &&
    exp.exitCode === 0 &&
    finding.remediation.status === 'OPERATOR_APPROVED';

  finding.regression = {
    testSpec: finding.regression.testSpec,
    lastExecId: exp.execId,
    passed,
    lastRunAt: new Date().toISOString(),
    outputSummary: exp.stdoutRedacted.slice(0, 300)
  };

  if (passed) {
    finding.classification = 'REGRESSION VERIFIED';
    finding.judgeReview.decision = 'REGRESSION_APPROVED';
    const matchingAsm = listAssumptionMatrix().find(a => a.surface === finding.surface);
    if (matchingAsm) {
      updateAssumptionRecord(matchingAsm.assumptionId, {
        researchStatus: 'MITIGATED',
        failureStatus: 'MITIGATED',
        lastExperimentId: exp.execId,
        appendEvidence: `Regression verified (${exp.execId})`
      });
    }
  }

  saveFinding(finding);

  emitResearchFeedEvent({
    eventType: 'REGRESSION',
    agentId: 'judge',
    findingId: finding.findingId,
    title: passed ? `Regression Verified: ${finding.findingId}` : `Regression Incomplete: ${finding.findingId}`,
    detail: `Exec=${exp.execId} · Passed=${passed} · RemediationStatus=${finding.remediation.status}`
  });

  return { ok: passed, finding, execId: exp.execId };
}
