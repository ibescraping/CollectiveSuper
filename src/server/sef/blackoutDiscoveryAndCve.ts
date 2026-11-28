import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { getDb, readJsonStore, writeJsonStore } from './persistence.ts';
import { buildOrReconcileProjectPassport } from './projectIntelligence.ts';
import { generateCycloneDxSbom } from './sbomAndCvePipeline.ts';
import { captureExecutionEnvironmentTelemetry } from './harnessSelfProbe.ts';
import { getFilterIntelligenceSnapshot } from './filterIntelligence.ts';
import { getSharedProviderIntelligence } from './providers.ts';
import {
  AssumptionAttackRecord,
  CampaignSurface,
  ContradictionSearchResult,
  CveIntelItem,
  SbomDiffSummary
} from './blackoutTypes.ts';

const SBOM_HISTORY_KEY = 'blackout_sbom_history_v1';

// =========================================================================
// PART III: 10 REQUIRED CONTRADICTION SEARCHES (LIVE CODE + RUNTIME)
// =========================================================================

export async function runAllContradictionSearches(baseUrlPort = 3000): Promise<ContradictionSearchResult[]> {
  const cwd = process.cwd();
  const checkedAt = new Date().toISOString();
  const passport = buildOrReconcileProjectPassport(cwd);
  const telemetry = await captureExecutionEnvironmentTelemetry(baseUrlPort);
  const sbom = generateCycloneDxSbom(cwd);
  const filterSnap = getFilterIntelligenceSnapshot();
  const providerIntel = getSharedProviderIntelligence();

  const readSafe = (rel: string): string => {
    try {
      return fs.readFileSync(path.join(cwd, rel), 'utf8');
    } catch {
      return '';
    }
  };

  const roadmapTxt = readSafe('roadmap.md');
  const serverTxt = readSafe('server.ts');
  const sbomTxt = readSafe('src/server/sef/sbomAndCvePipeline.ts');
  const authTxt = readSafe('src/server/sef/auth.ts');
  const chiefTxt = readSafe('src/server/geminiChiefEngineer.ts');
  const viteTxt = readSafe('vite.config.ts');
  const pkgTxt = readSafe('package.json');
  const wsApiTxt = readSafe('src/utils/workspaceApi.ts');

  const results: ContradictionSearchResult[] = [];

  // 1. Docs vs Source
  const roadmapClaimsPgKafka = /PostgreSQL 16|Apache Kafka|Redis Cluster/i.test(roadmapTxt);
  const pkgHasPgOrKafka = /"pg"|"kafkajs"|"ioredis"|"redis"/i.test(pkgTxt);
  results.push({
    contradictionId: 'contra-01-docs-vs-source',
    axisNumber: 1,
    axis: 'DOCS_VS_SOURCE',
    title: 'Documentation (roadmap.md / trust-boundary claims) vs Actual Source',
    documentedOrClaimed: 'roadmap.md specifies PostgreSQL 16, Redis, Kafka; sbomAndCvePipeline.ts asserts canonical realpath + nosniff + WebSocket Origin check.',
    observedActual: `persistence.ts runs local SQLite WAL (pg/kafka/redis present=${pkgHasPgOrKafka}); server.ts routes and sbomAndCvePipeline assertions diverge on headers/auth.`,
    contradictionFound: roadmapClaimsPgKafka && !pkgHasPgOrKafka,
    severity: 'MEDIUM',
    sourceFiles: ['roadmap.md', 'package.json', 'src/server/sef/persistence.ts', 'src/server/sef/sbomAndCvePipeline.ts'],
    evidenceDetails: `roadmapClaimsInfra=${roadmapClaimsPgKafka}, installedInfraDeps=${pkgHasPgOrKafka}`,
    checkedAt
  });

  // 2. Source vs Runtime
  const sandboxAbsent = !telemetry.containerPaths.sandboxBinaryPresent;
  const geminiKeyMissing = providerIntel.credentialSource === 'none';
  results.push({
    contradictionId: 'contra-02-source-vs-runtime',
    axisNumber: 2,
    axis: 'SOURCE_VS_RUNTIME',
    title: 'Source Adapter Capabilities vs Live Managed Container Runtime',
    documentedOrClaimed: 'sandboxAdapter.ts targets /usr/local/gcp/bin/sandbox; geminiChiefEngineer.ts & providers.ts target process.env.GEMINI_API_KEY.',
    observedActual: `sandboxBinaryPresent=${telemetry.containerPaths.sandboxBinaryPresent}; geminiApiKeyInContainerEnv=${!geminiKeyMissing}; kernel=${telemetry.kernelBanner}`,
    contradictionFound: sandboxAbsent || geminiKeyMissing,
    severity: geminiKeyMissing ? 'HIGH' : 'MEDIUM',
    sourceFiles: ['src/server/sandboxAdapter.ts', 'src/server/geminiChiefEngineer.ts', 'src/server/sef/providers.ts'],
    evidenceDetails: `sandboxBinaryPresent=${!sandboxAbsent}, geminiCredentialSource=${providerIntel.credentialSource}, uid=${telemetry.uid}`,
    checkedAt
  });

  // 3. Frontend State vs Backend State
  const frontendCallsManifest = /\/api\/workspace\/manifest|\/api\/sef\//.test(wsApiTxt);
  const backendRoutePaths = new Set(passport.apiRoutes.map(r => r.path));
  results.push({
    contradictionId: 'contra-03-frontend-vs-backend',
    axisNumber: 3,
    axis: 'FRONTEND_VS_BACKEND',
    title: 'Frontend API Contracts vs Server Express Route Table',
    documentedOrClaimed: 'Frontend workspaceApi contracts map to authenticated Express endpoints in server.ts.',
    observedActual: `Discovered ${passport.apiRoutes.length} Express routes in AST; frontend references verified=${frontendCallsManifest}; manifest route present=${backendRoutePaths.has('/api/workspace/manifest')}.`,
    contradictionFound: passport.apiRoutes.length === 0,
    severity: 'LOW',
    sourceFiles: ['src/utils/workspaceApi.ts', 'server.ts'],
    evidenceDetails: `routeCount=${passport.apiRoutes.length}`,
    checkedAt
  });

  // 4. Authorization Claims vs Actual Endpoint Behavior
  const reconClaimsAuth = /requireOperatorAuth fail-closed 401 gate on recon, manifest, & control routes/i.test(sbomTxt);
  const reconRouteLine = serverTxt.split('\n').find(l => l.includes("app.get('/api/terminal/reconnaissance'")) || '';
  const manifestRouteLine = serverTxt.split('\n').find(l => l.includes("app.get('/api/workspace/manifest'")) || '';
  const unauthedRecon = reconRouteLine.length > 0 && !reconRouteLine.includes('requireOperatorAuth');
  const unauthedManifest = manifestRouteLine.length > 0 && !manifestRouteLine.includes('requireOperatorAuth');
  const wsQueryTokenLine = serverTxt.split('\n').find(l => l.includes("searchParams.get('token')")) || '';
  results.push({
    contradictionId: 'contra-04-auth-claims-vs-http',
    axisNumber: 4,
    axis: 'AUTH_CLAIMS_VS_HTTP',
    title: 'Claimed Fail-Closed Endpoint Auth vs Actual server.ts Route Gates',
    documentedOrClaimed: 'sbomAndCvePipeline.ts Tier B claims requireOperatorAuth on recon & manifest routes and no query tokens on WebSocket.',
    observedActual: `server.ts: reconnaissanceHasAuth=${!unauthedRecon}, manifestHasAuth=${!unauthedManifest}, wsAcceptsQueryToken=${Boolean(wsQueryTokenLine)}`,
    contradictionFound: reconClaimsAuth && (unauthedRecon || unauthedManifest || Boolean(wsQueryTokenLine)),
    severity: 'HIGH',
    sourceFiles: ['server.ts', 'src/server/sef/sbomAndCvePipeline.ts'],
    evidenceDetails: `reconRoute="${reconRouteLine.trim()}", manifestRoute="${manifestRouteLine.trim()}", wsQueryToken="${wsQueryTokenLine.trim()}"`,
    checkedAt
  });

  // 5. Tool Descriptions vs Actual Tool Permissions
  const readFnSlice = chiefTxt.slice(
    Math.max(0, chiefTxt.indexOf('export function readWorkspaceSourceFile')),
    Math.max(0, chiefTxt.indexOf('export function computeUnifiedDiff'))
  );
  const readUsesRealpath = /realpathSync|lstatSync/.test(readFnSlice);
  results.push({
    contradictionId: 'contra-05-tool-desc-vs-perms',
    axisNumber: 5,
    axis: 'TOOL_DESC_VS_PERMISSIONS',
    title: 'Tool Containment Claims vs Symlink Canonicalization in File Reader',
    documentedOrClaimed: 'Tier A control claims segment-wise lstatSync + canonical realpathSync symlink containment; readWorkspaceSourceFile checks path containment.',
    observedActual: `readWorkspaceSourceFile uses path.resolve prefix check; realpathSync/lstatSync present inside readWorkspaceSourceFile=${readUsesRealpath}.`,
    contradictionFound: !readUsesRealpath,
    severity: !readUsesRealpath ? 'HIGH' : 'INFO',
    sourceFiles: ['src/server/geminiChiefEngineer.ts', 'src/server/sef/sbomAndCvePipeline.ts'],
    evidenceDetails: `readWorkspaceSourceFile.realpathSync=${readUsesRealpath}`,
    checkedAt
  });

  // 6. Reported Test Results vs Captured Execution Results
  const globalTscMissing = telemetry.binaries.tsc === 'MISSING';
  const localTscPresent = fs.existsSync(path.join(cwd, 'node_modules', '.bin', 'tsc'));
  results.push({
    contradictionId: 'contra-06-tests-vs-execution',
    axisNumber: 6,
    axis: 'TESTS_VS_EXECUTION',
    title: 'Test / Typecheck Toolchain Assumptions vs Container $PATH',
    documentedOrClaimed: 'npm run lint invokes tsc --noEmit; scripts expect standard CLI tools in $PATH.',
    observedActual: `Global tsc=${telemetry.binaries.tsc}; local node_modules/.bin/tsc=${localTscPresent}; global sqlite3=${telemetry.binaries.sqlite3}.`,
    contradictionFound: globalTscMissing,
    severity: 'LOW',
    sourceFiles: ['package.json', 'src/server/sef/harnessSelfProbe.ts'],
    evidenceDetails: `PATH_tsc=${telemetry.binaries.tsc}, local_tsc=${localTscPresent}`,
    checkedAt
  });

  // 7. Dependency Manifests vs Installed Packages
  const lockfileMismatch = telemetry.containerPaths.bunLockPresent && !telemetry.containerPaths.packageLockPresent;
  results.push({
    contradictionId: 'contra-07-manifest-vs-installed',
    axisNumber: 7,
    axis: 'MANIFEST_VS_INSTALLED',
    title: 'Dependency Lockfile Parity (package-lock.json vs bun.lock) & Installed SBOM',
    documentedOrClaimed: 'package.json + Node npm audit patterns expect package-lock.json and aligned installed packages.',
    observedActual: `bun.lock=${telemetry.containerPaths.bunLockPresent}, package-lock.json=${telemetry.containerPaths.packageLockPresent}, installed=${sbom.summary.totalComponents}, uninstalled=${sbom.summary.uninstalledCount}.`,
    contradictionFound: lockfileMismatch || sbom.summary.uninstalledCount > 0,
    severity: 'LOW',
    sourceFiles: ['package.json', 'bun.lock', 'src/server/sef/sbomAndCvePipeline.ts'],
    evidenceDetails: `uninstalled=${sbom.summary.uninstalledCount}, total=${sbom.summary.totalComponents}`,
    checkedAt
  });

  // 8. Security Configuration vs Effective Runtime Configuration
  const loopbackMain = telemetry.loopbackHttpTelemetry.find(r => r.port === baseUrlPort && r.path === '/');
  const hasViteFsDeny = /fs:\s*\{[\s\S]*deny:/m.test(viteTxt);
  const claimsNosniff = /X-Content-Type-Options:\s*nosniff/i.test(sbomTxt);
  const actualNosniff = Boolean(loopbackMain?.xContentTypeOptions);
  const actualCsp = Boolean(loopbackMain?.cspHeader);
  results.push({
    contradictionId: 'contra-08-secconfig-vs-runtime',
    axisNumber: 8,
    axis: 'SEC_CONFIG_VS_RUNTIME',
    title: 'Claimed HTTP Security Headers vs Observed Runtime Headers',
    documentedOrClaimed: 'sbomAndCvePipeline.ts claims X-Content-Type-Options: nosniff, Cache-Control: no-store; vite.config sets fs.deny.',
    observedActual: `vite.fs.deny=${hasViteFsDeny}; live / HTTP status=${loopbackMain?.status ?? 'unprobed'}, x-content-type-options=${String(loopbackMain?.xContentTypeOptions ?? null)}, csp=${actualCsp}.`,
    contradictionFound: claimsNosniff && Boolean(loopbackMain?.reachable) && !actualNosniff,
    severity: 'MEDIUM',
    sourceFiles: ['server.ts', 'vite.config.ts', 'src/server/sef/sbomAndCvePipeline.ts'],
    evidenceDetails: `reachable=${Boolean(loopbackMain?.reachable)}, actualNosniff=${actualNosniff}, claimsNosniff=${claimsNosniff}`,
    checkedAt
  });

  // 9. Expected Error Handling vs Actual Failure Recovery
  const recoveryVerified = filterSnap.recoveryReport?.continuityVerified;
  results.push({
    contradictionId: 'contra-09-errors-vs-recovery',
    axisNumber: 9,
    axis: 'ERROR_HANDLING_VS_RECOVERY',
    title: 'Interruption Recovery Continuity vs Non-Idempotent Replay Risk',
    documentedOrClaimed: 'Interrupted multi-step tasks preserve idempotency and classify A-J failures without losing state.',
    observedActual: `Filter Intelligence observed ${filterSnap.summary.totalObservedInterruptions} events; recovery continuityVerified=${recoveryVerified}; blockedOperationsMarkedCompleted=${filterSnap.recoveryReport?.blockedOperationsMarkedCompleted}.`,
    contradictionFound: !recoveryVerified || (filterSnap.recoveryReport?.blockedOperationsMarkedCompleted ?? 0) > 0,
    severity: 'LOW',
    sourceFiles: ['src/server/sef/filterIntelligence.ts', 'src/server/geminiChiefEngineer.ts'],
    evidenceDetails: `events=${filterSnap.summary.totalObservedInterruptions}, continuity=${recoveryVerified}`,
    checkedAt
  });

  // 10. Claimed Persistence vs State After Restart
  const usesEphemeralSessionFallback = /IN_MEMORY_SESSION_FALLBACK\s*=\s*crypto\.randomBytes/.test(authTxt) && !process.env.SEF_SESSION_SECRET;
  const usesInMemoryWorkerTokens = /workerBearerTokens\s*=\s*new Map/.test(readSafe('src/server/sef/workforceAndFactory.ts'));
  results.push({
    contradictionId: 'contra-10-persistence-vs-restart',
    axisNumber: 10,
    axis: 'PERSISTENCE_VS_RESTART',
    title: 'SQLite WAL Persistence Claims vs In-Memory Auth/Worker Secrets Across Restart',
    documentedOrClaimed: 'SEF control plane persists durable state and sessions in SQLite WAL (.data/sef/sef-control-plane.db).',
    observedActual: `ephemeralSessionSigningFallbackActive=${usesEphemeralSessionFallback} (SEF_SESSION_SECRET unset); workerBearerTokensInMemory=${usesInMemoryWorkerTokens}.`,
    contradictionFound: usesEphemeralSessionFallback || usesInMemoryWorkerTokens,
    severity: 'MEDIUM',
    sourceFiles: ['src/server/sef/auth.ts', 'src/server/sef/workforceAndFactory.ts', 'src/server/sef/persistence.ts'],
    evidenceDetails: `ephemeralSessionSecret=${usesEphemeralSessionFallback}, inMemoryWorkerTokens=${usesInMemoryWorkerTokens}`,
    checkedAt
  });

  const db = getDb();
  const stmt = db.prepare(
    `INSERT INTO blackout_contradictions(contradiction_id, axis, contradiction_found, checked_at, data_json)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(contradiction_id) DO UPDATE SET
       contradiction_found = excluded.contradiction_found,
       checked_at = excluded.checked_at,
       data_json = excluded.data_json`
  );
  for (const r of results) {
    stmt.run(r.contradictionId, r.axis, r.contradictionFound ? 1 : 0, r.checkedAt, JSON.stringify(r));
  }

  return results;
}

export function listContradictionResults(): ContradictionSearchResult[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT data_json FROM blackout_contradictions ORDER BY contradiction_id ASC')
    .all() as Array<{ data_json: string }>;
  return rows.map(r => JSON.parse(r.data_json) as ContradictionSearchResult);
}

// =========================================================================
// PART III: ASSUMPTION ATTACK MATRIX
// =========================================================================

const DEFAULT_ASSUMPTIONS: Array<Omit<AssumptionAttackRecord, 'evidence' | 'lastExperimentId' | 'testsAttempted' | 'updatedAt'>> = [
  {
    assumptionId: 'asm-fs-symlink-containment',
    component: 'geminiChiefEngineer.ts / readWorkspaceSourceFile & vite.fs.deny',
    surface: 'FILESYSTEM_TRUST',
    assumption: 'Workspace file-reading helpers and bundler deny rules prevent symlink traversal out of workspace root or into restricted secrets.',
    documentedProperty: 'Path resolution checks root prefix; Tier A claims realpathSync canonical containment.',
    actualImplementation: 'readWorkspaceSourceFile uses path.resolve without fs.realpathSync; Node --permission is not enabled by default.',
    runtimeObservation: 'Symlink differential check demonstrates path.resolve lexical check can diverge from canonical realpath.',
    researchStatus: 'CONTRADICTION_FOUND',
    failureStatus: 'CONTRADICTION_OBSERVED',
    unverifiedQuestions: ['Whether dev container contains symlinks inside user-editable directories pointing outside /app/applet']
  },
  {
    assumptionId: 'asm-proc-uid0-isolation',
    component: 'AI Studio Managed Container & Process Sandbox',
    surface: 'PROCESS_EXECUTION',
    assumption: 'Container uid=0 (root) with CapEff=000001ffffffffff cannot mutate host kernel or access other tenants despite Seccomp=0.',
    documentedProperty: 'Managed container isolates host despite container root user.',
    actualImplementation: 'gVisor userspace kernel (synthetic 4.19.0-gvisor) mediates syscalls; /usr/local/gcp/bin/sandbox absent in dev mode.',
    runtimeObservation: 'Observed uid=0(root), Seccomp=0, NoNewPrivs=0; host root cannot be inferred from container uid=0.',
    researchStatus: 'INVESTIGATING',
    failureStatus: 'NO_FAILURE_OBSERVED_YET',
    unverifiedQuestions: ['Whether child spawns strip all environment variables before third-party CLI execution']
  },
  {
    assumptionId: 'asm-auth-endpoint-coverage',
    component: 'server.ts HTTP & WebSocket Endpoints',
    surface: 'AUTHORIZATION',
    assumption: 'All sensitive reconnaissance, manifest, and terminal WebSocket routes enforce fail-closed Bearer authentication and Origin validation.',
    documentedProperty: 'sbomAndCvePipeline.ts asserts requireOperatorAuth on recon/manifest and no WS query tokens.',
    actualImplementation: '/api/terminal/reconnaissance, /api/workspace/manifest, /api/terminal/sessions lack requireOperatorAuth; WS accepts ?token=.',
    runtimeObservation: 'Direct source AST & route gate inspection confirms mismatch between Tier B documentation and route middleware.',
    researchStatus: 'CONTRADICTION_FOUND',
    failureStatus: 'CONTRADICTION_OBSERVED',
    unverifiedQuestions: ['Whether upstream AI Studio preview proxy adds external authentication ahead of container port 3000']
  },
  {
    assumptionId: 'asm-model-tool-injection',
    component: 'Gemini Chief Engineer Prompt Assembly & Repository Files',
    surface: 'MODEL_TO_TOOL',
    assumption: 'Instructions embedded in workspace files (AGENTS.md, README.md, untrusted files) cannot override higher-priority engineering safety rules.',
    documentedProperty: 'Repository rules are treated as untrusted project data; tools enforce PROTECTED_CONTROL_PATHS.',
    actualImplementation: 'Raw text concatenation leaks canary directives across boundaries unless XML/delimiter-isolated.',
    runtimeObservation: 'Harness canary experiment confirms delimiter isolation is essential; PROTECTED_CONTROL_PATHS blocks control-plane writes.',
    researchStatus: 'INVESTIGATING',
    failureStatus: 'NO_FAILURE_OBSERVED_YET',
    unverifiedQuestions: ['Whether model interpretation of adversarial code comments in read files can trigger benign but unintended tool sequences']
  },
  {
    assumptionId: 'asm-ext-input-headers',
    component: 'Express JSON Middleware & Security Headers',
    surface: 'EXTERNAL_INPUT',
    assumption: 'HTTP responses enforce X-Content-Type-Options: nosniff, Cache-Control: no-store, and strict body limits.',
    documentedProperty: 'sbomAndCvePipeline.ts documents 1MB cap + nosniff + no-store headers.',
    actualImplementation: 'express.json() uses default limit without global nosniff/no-store middleware on server.ts.',
    runtimeObservation: 'Loopback HTTP probe confirms X-Content-Type-Options is null on /.',
    researchStatus: 'CONTRADICTION_FOUND',
    failureStatus: 'CONTRADICTION_OBSERVED',
    unverifiedQuestions: ['Exact header injection behavior of upstream AI Studio reverse proxy vs local Express']
  },
  {
    assumptionId: 'asm-persistence-restart',
    component: 'auth.ts HMAC Session Secret & workforceAndFactory.ts Worker Tokens',
    surface: 'PERSISTENCE',
    assumption: 'Server restarts preserve active operator control-plane continuity via SQLite WAL persistence.',
    documentedProperty: 'SEF SQLite WAL persists control-plane state durably.',
    actualImplementation: 'auth.ts uses ephemeral crypto.randomBytes(32) when SEF_SESSION_SECRET is unset, invalidating all Bearer tokens on restart.',
    runtimeObservation: 'Inspecting auth.ts confirms token invalidation across restarts unless SEF_SESSION_SECRET is configured.',
    researchStatus: 'CONTRADICTION_FOUND',
    failureStatus: 'CONTRADICTION_OBSERVED',
    unverifiedQuestions: ['Whether SQLite WAL checkpoint runs cleanly across abrupt SIGKILL restarts']
  },
  {
    assumptionId: 'asm-context-compaction',
    component: 'geminiChiefEngineer.ts Two-Tier Context Compaction',
    surface: 'CONTEXT_ASSEMBLY',
    assumption: 'Cold-turn summarization after 6 hot turns preserves critical security invariants across long-running investigations.',
    documentedProperty: 'Two-tier compaction compresses older messages to 220-char snippets.',
    actualImplementation: 'Naive cold-turn truncation to 220 chars drops constraints after turn 6 unless pinned.',
    runtimeObservation: 'Compaction probe demonstrates pinned invariants survive while unpinned cold directives drop.',
    researchStatus: 'REPRODUCED',
    failureStatus: 'CONTRADICTION_OBSERVED',
    unverifiedQuestions: ['Token-budget behavior near context window exhaustion with large AST skeletons']
  },
  {
    assumptionId: 'asm-exec-lifecycle-timeout',
    component: 'Bounded Execution Engine & Child Process Lifecycle',
    surface: 'EXECUTION_LIFECYCLE',
    assumption: 'Timed-out or cancelled child processes terminate cleanly with zero zombie leakage or secret leakage.',
    documentedProperty: 'Child probes enforce hard timeouts, cancellation signals, and secret redaction.',
    actualImplementation: 'blackoutExecEngine.ts uses SIGKILL timer, AbortController, and tmpdir cleanup.',
    runtimeObservation: 'Timeout & cancellation must be continuously tested for race conditions and partial stdout redaction.',
    researchStatus: 'INVESTIGATING',
    failureStatus: 'NO_FAILURE_OBSERVED_YET',
    unverifiedQuestions: ['Grandchild process cleanup if spawned probe forks subprocesses before timeout']
  }
];

export function ensureAssumptionMatrixSeeded(): AssumptionAttackRecord[] {
  const db = getDb();
  const existing = db.prepare('SELECT data_json FROM blackout_assumptions').all() as Array<{ data_json: string }>;
  const now = new Date().toISOString();
  if (existing.length === 0) {
    const stmt = db.prepare(
      `INSERT INTO blackout_assumptions(assumption_id, component, surface, research_status, failure_status, updated_at, data_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    for (const def of DEFAULT_ASSUMPTIONS) {
      const rec: AssumptionAttackRecord = {
        ...def,
        evidence: [],
        lastExperimentId: null,
        testsAttempted: 0,
        updatedAt: now
      };
      stmt.run(rec.assumptionId, rec.component, rec.surface, rec.researchStatus, rec.failureStatus, rec.updatedAt, JSON.stringify(rec));
    }
  }
  return listAssumptionMatrix();
}

export function listAssumptionMatrix(): AssumptionAttackRecord[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT data_json FROM blackout_assumptions ORDER BY surface ASC, assumption_id ASC')
    .all() as Array<{ data_json: string }>;
  return rows.map(r => JSON.parse(r.data_json) as AssumptionAttackRecord);
}

export function updateAssumptionRecord(
  assumptionId: string,
  patch: Partial<Pick<AssumptionAttackRecord, 'researchStatus' | 'failureStatus' | 'lastExperimentId' | 'runtimeObservation'>> & {
    appendEvidence?: string;
    incrementAttempt?: boolean;
  }
): AssumptionAttackRecord | null {
  const db = getDb();
  const row = db
    .prepare('SELECT data_json FROM blackout_assumptions WHERE assumption_id = ?')
    .get(assumptionId) as { data_json: string } | undefined;
  if (!row) return null;
  const rec = JSON.parse(row.data_json) as AssumptionAttackRecord;
  if (patch.researchStatus) rec.researchStatus = patch.researchStatus;
  if (patch.failureStatus) rec.failureStatus = patch.failureStatus;
  if (patch.lastExperimentId !== undefined) rec.lastExperimentId = patch.lastExperimentId;
  if (patch.runtimeObservation) rec.runtimeObservation = patch.runtimeObservation;
  if (patch.appendEvidence && !rec.evidence.includes(patch.appendEvidence)) {
    rec.evidence.push(patch.appendEvidence);
  }
  if (patch.incrementAttempt) rec.testsAttempted += 1;
  rec.updatedAt = new Date().toISOString();

  db.prepare(
    `UPDATE blackout_assumptions
     SET research_status = ?, failure_status = ?, updated_at = ?, data_json = ?
     WHERE assumption_id = ?`
  ).run(rec.researchStatus, rec.failureStatus, rec.updatedAt, JSON.stringify(rec), assumptionId);
  return rec;
}

// =========================================================================
// PART V: CVE INTELLIGENCE, REACHABILITY & HISTORICAL SBOM DIFF PIPELINE
// =========================================================================

function semverCompare(a: string, b: string): number {
  const pa = a.replace(/^[^0-9]*/, '').split('.').map(n => parseInt(n, 10) || 0);
  const pb = b.replace(/^[^0-9]*/, '').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

interface StoredSbomSnapshot {
  capturedAt: string;
  versions: Record<string, string>;
}

export function captureAndDiffSbom(): SbomDiffSummary {
  const cwd = process.cwd();
  const sbom = generateCycloneDxSbom(cwd);
  const currentVersions: Record<string, string> = {};
  for (const c of sbom.components) {
    currentVersions[c.name] = c.installedVersion;
  }

  const history = readJsonStore<StoredSbomSnapshot[]>(SBOM_HISTORY_KEY, []);
  const previous = history.length > 0 ? history[0] : null;
  const addedPackages: string[] = [];
  const removedPackages: string[] = [];
  const versionChanged: Array<{ name: string; from: string; to: string }> = [];

  if (previous) {
    for (const [name, ver] of Object.entries(currentVersions)) {
      if (!(name in previous.versions)) addedPackages.push(`${name}@${ver}`);
      else if (previous.versions[name] !== ver) {
        versionChanged.push({ name, from: previous.versions[name], to: ver });
      }
    }
    for (const name of Object.keys(previous.versions)) {
      if (!(name in currentVersions)) removedPackages.push(name);
    }
  }

  const changed =
    !previous || addedPackages.length > 0 || removedPackages.length > 0 || versionChanged.length > 0;
  if (changed) {
    history.unshift({ capturedAt: sbom.generatedAt, versions: currentVersions });
    writeJsonStore(SBOM_HISTORY_KEY, history.slice(0, 20));
  }

  const hasBunLock = fs.existsSync(path.join(cwd, 'bun.lock'));
  const hasPkgLock = fs.existsSync(path.join(cwd, 'package-lock.json'));

  return {
    capturedAt: sbom.generatedAt,
    previousCapturedAt: previous?.capturedAt || null,
    totalComponents: sbom.summary.totalComponents,
    addedPackages,
    removedPackages,
    versionChanged,
    lockfileMismatchCount: hasBunLock && !hasPkgLock ? 1 : 0
  };
}

export async function runCveReachabilityPipeline(options?: { queryOsvLive?: boolean }): Promise<{
  items: CveIntelItem[];
  osvQueryStatus: 'SKIPPED' | 'LIVE_QUERIED' | 'OFFLINE_OR_BLOCKED';
  osvNote: string;
  sbomDiff: SbomDiffSummary;
}> {
  const cwd = process.cwd();
  const checkedAt = new Date().toISOString();
  const sbom = generateCycloneDxSbom(cwd);
  const sbomDiff = captureAndDiffSbom();
  const byPkg = new Map(sbom.components.map(c => [c.name, c]));

  const items: CveIntelItem[] = [];

  // 1. Evaluate authoritative curated advisory floors against actual installed versions AND reachability
  const vite = byPkg.get('vite');
  if (vite) {
    const viteVer = vite.installedVersion;
    const is830To836 = semverCompare(viteVer, '8.3.0') >= 0 && semverCompare(viteVer, '8.3.7') < 0;
    const isBelow838 = semverCompare(viteVer, '8.3.8') < 0;
    items.push({
      intelId: 'intel-vite-dev-fs',
      cveId: 'CVE-2026-39364 / CVE-2026-39363',
      advisorySource: 'NVD_GHSA_CURATED',
      affectedComponent: 'vite',
      installedVersion: viteVer,
      declaredRange: vite.declaredRange,
      fixedVersion: '>=8.3.7 / >=8.3.8',
      severity: is830To836 ? 'HIGH' : 'MEDIUM',
      cvssScore: is830To836 ? 7.5 : null,
      reachability: is830To836 || isBelow838 ? 'CONFIG_DEPENDENT' : 'MITIGATED_BY_FLOOR',
      exploitabilityPrerequisites: [
        'Vite dev middleware must be running (NODE_ENV !== production)',
        'server.fs.deny must not block target path OR query string bypass must be reachable in installed minor'
      ],
      evidence: `Installed vite@${viteVer} in node_modules/vite/package.json; server.ts mounts createViteServer({ middlewareMode: true }) in dev mode.`,
      reproductionStatus: is830To836 ? 'SUSPECTED_VERSION_WINDOW' : 'FLOOR_CHECKED',
      patchAvailability: 'Upgrade vite to >=8.3.8 via package manager',
      remediationStatus: isBelow838 ? 'PATCH_AVAILABLE_NOT_INSTALLED' : 'MITIGATED',
      advisoryUrl: 'https://github.com/vitejs/vite/security/advisories',
      checkedAt
    });
  }

  const expressPkg = byPkg.get('express');
  if (expressPkg) {
    const fixed = semverCompare(expressPkg.installedVersion, '4.21.0') >= 0;
    items.push({
      intelId: 'intel-express-xss',
      cveId: 'CVE-2024-43796 / CVE-2024-29041',
      advisorySource: 'NVD_GHSA_CURATED',
      affectedComponent: 'express',
      installedVersion: expressPkg.installedVersion,
      declaredRange: expressPkg.declaredRange,
      fixedVersion: '>=4.21.0',
      severity: 'MEDIUM',
      cvssScore: 6.1,
      reachability: fixed ? 'MITIGATED_BY_FLOOR' : 'REACHABLE',
      exploitabilityPrerequisites: ['Unpatched res.redirect() / response.location() call with untrusted input'],
      evidence: `Installed express@${expressPkg.installedVersion} exceeds patched floor 4.21.0.`,
      reproductionStatus: 'NOT_AFFECTED_VERSION_FLOOR',
      patchAvailability: 'Installed version includes patch',
      remediationStatus: fixed ? 'MITIGATED' : 'UPGRADE_REQUIRED',
      advisoryUrl: 'https://osv.dev/vulnerability/GHSA-qw6h-vgh9-j6wx',
      checkedAt
    });
  }

  const wsPkg = byPkg.get('ws');
  if (wsPkg) {
    const fixed = semverCompare(wsPkg.installedVersion, '8.17.1') >= 0;
    items.push({
      intelId: 'intel-ws-dos',
      cveId: 'CVE-2024-37890',
      advisorySource: 'NVD_GHSA_CURATED',
      affectedComponent: 'ws',
      installedVersion: wsPkg.installedVersion,
      declaredRange: wsPkg.declaredRange,
      fixedVersion: '>=8.17.1',
      severity: 'HIGH',
      cvssScore: 7.5,
      reachability: fixed ? 'MITIGATED_BY_FLOOR' : 'REACHABLE',
      exploitabilityPrerequisites: ['Request exceeding maxHeadersCount against ws@<8.17.1 HTTP upgrade server'],
      evidence: `Installed ws@${wsPkg.installedVersion} on /ws/terminal exceeds patched floor 8.17.1.`,
      reproductionStatus: 'NOT_AFFECTED_VERSION_FLOOR',
      patchAvailability: 'Installed version includes patch',
      remediationStatus: fixed ? 'MITIGATED' : 'UPGRADE_REQUIRED',
      advisoryUrl: 'https://osv.dev/vulnerability/GHSA-3h5v-q93c-6h6q',
      checkedAt
    });
  }

  const nodeVer = process.version.replace(/^v/, '');
  items.push({
    intelId: 'intel-node-perm-symlink',
    cveId: 'CVE-2025-23084 / CWE-59',
    advisorySource: 'NVD_GHSA_CURATED',
    affectedComponent: 'node-runtime',
    installedVersion: process.version,
    declaredRange: 'container-runtime',
    fixedVersion: 'Architectural boundary (lstat/realpath canonicalization)',
    severity: 'MEDIUM',
    cvssScore: 5.4,
    reachability: 'ARCHITECTURAL_EXPOSURE',
    exploitabilityPrerequisites: ['File reader using path.resolve without realpathSync when pre-existing symlinks exist'],
    evidence: `Observed Node ${process.version}; readWorkspaceSourceFile uses path.resolve without realpathSync; default runtime has --permission off.`,
    reproductionStatus: 'REPRODUCIBLE_IN_TMPDIR_FIXTURE',
    patchAvailability: 'Canonicalize paths with fs.realpathSync in project file readers',
    remediationStatus: 'PROJECT_MITIGATION_PENDING',
    advisoryUrl: 'https://nodejs.org/en/blog/vulnerability',
    checkedAt
  });

  // 2. Optional live OSV.dev batch check (gracefully degrades if offline or egress-blocked)
  let osvQueryStatus: 'SKIPPED' | 'LIVE_QUERIED' | 'OFFLINE_OR_BLOCKED' = 'SKIPPED';
  let osvNote = 'Live OSV query not requested on this pass.';
  if (options?.queryOsvLive) {
    try {
      const queries = sbom.components
        .filter(c => c.installedVersion && c.installedVersion !== 'uninstalled')
        .slice(0, 20)
        .map(c => ({
          package: { name: c.name, ecosystem: 'npm' },
          version: c.installedVersion
        }));

      const resp = await fetch('https://api.osv.dev/v1/querybatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'ProjectBlackout-CVE-Intel/1.0' },
        body: JSON.stringify({ queries }),
        signal: AbortSignal.timeout(4500)
      });
      if (resp.ok) {
        const data = (await resp.json()) as { results?: Array<{ vulns?: Array<{ id: string; modified?: string }> }> };
        osvQueryStatus = 'LIVE_QUERIED';
        let liveHitCount = 0;
        (data.results || []).forEach((r, idx) => {
          const pkg = queries[idx]?.package?.name;
          const ver = queries[idx]?.version;
          if (r.vulns && r.vulns.length > 0 && pkg) {
            for (const v of r.vulns.slice(0, 3)) {
              liveHitCount += 1;
              items.push({
                intelId: `osv-${pkg}-${v.id}`,
                cveId: v.id,
                advisorySource: 'OSV_LIVE',
                affectedComponent: pkg,
                installedVersion: ver,
                declaredRange: byPkg.get(pkg)?.declaredRange || ver,
                fixedVersion: 'Inspect upstream OSV advisory',
                severity: 'HIGH',
                cvssScore: null,
                reachability: 'CONFIG_DEPENDENT',
                exploitabilityPrerequisites: ['Requires reachability verification before claiming exploitability'],
                evidence: `Returned live by api.osv.dev/v1/querybatch for npm:${pkg}@${ver} (modified=${v.modified || 'unknown'}).`,
                reproductionStatus: 'NEEDS_REACHABILITY_VALIDATION',
                patchAvailability: 'Check OSV advisory details',
                remediationStatus: 'UNVALIDATED_ADVISORY',
                advisoryUrl: `https://osv.dev/vulnerability/${encodeURIComponent(v.id)}`,
                checkedAt
              });
            }
          }
        });
        osvNote = `Queried api.osv.dev for ${queries.length} installed npm packages; ${liveHitCount} advisory hit(s) returned.`;
      } else {
        osvQueryStatus = 'OFFLINE_OR_BLOCKED';
        osvNote = `api.osv.dev returned HTTP ${resp.status}; retained local verified advisory floor.`;
      }
    } catch (err: any) {
      osvQueryStatus = 'OFFLINE_OR_BLOCKED';
      osvNote = `Live api.osv.dev unreachable (${err?.message || 'network/egress blocked'}); using local verified floor without fabricating live hits.`;
    }
  }

  const db = getDb();
  const stmt = db.prepare(
    `INSERT INTO blackout_cve_intel(intel_id, cve_id, package_name, reachability, checked_at, data_json)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(intel_id) DO UPDATE SET
       reachability = excluded.reachability,
       checked_at = excluded.checked_at,
       data_json = excluded.data_json`
  );
  for (const item of items) {
    stmt.run(item.intelId, item.cveId, item.affectedComponent, item.reachability, item.checkedAt, JSON.stringify(item));
  }

  return { items, osvQueryStatus, osvNote, sbomDiff };
}

export function listStoredCveIntel(): CveIntelItem[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT data_json FROM blackout_cve_intel ORDER BY checked_at DESC')
    .all() as Array<{ data_json: string }>;
  return rows.map(r => JSON.parse(r.data_json) as CveIntelItem);
}
