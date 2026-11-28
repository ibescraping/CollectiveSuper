/**
 * Project Brain Service
 * Authoritative persistent knowledge, architecture decisions (ADRs), tasks,
 * artifacts, known defects, reusable patterns, and release/test evidence.
 */

import crypto from 'crypto';
import { getDb } from './sef/persistence.ts';

export type AdrStatus = 'PROPOSED' | 'ACCEPTED' | 'SUPERSEDED' | 'REJECTED';
export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'REVIEW' | 'DONE' | 'BLOCKED';
export type TaskPriority = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
export type ArtifactKind = 'SPEC' | 'EVIDENCE' | 'ATTESTATION' | 'REPORT' | 'CONFIG' | 'LOG';
export type DefectSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
export type DefectStatus = 'OPEN' | 'INVESTIGATING' | 'REPRODUCED' | 'FIXED' | 'WONT_FIX';
export type PatternCategory = 'SECURITY' | 'PERFORMANCE' | 'ARCHITECTURE' | 'RELIABILITY';

export interface ArchitectureDecisionRecord {
  adrId: string;
  title: string;
  status: AdrStatus;
  decisionDate: string;
  context: string;
  decision: string;
  consequences: string;
  author: string;
  tags: string[];
  updatedAt: string;
}

export interface BrainTask {
  taskId: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  assignee: string;
  dueDate: string | null;
  tags: string[];
  evidence: Array<{ kind: string; ref: string; verifiedAt: string }>;
  createdAt: string;
  updatedAt: string;
}

export interface BrainArtifact {
  artifactId: string;
  name: string;
  kind: ArtifactKind;
  contentHash: string;
  mimeType: string;
  sizeBytes: number;
  tags: string[];
  storagePath: string | null;
  createdAt: string;
  metadata?: Record<string, any>;
}

export interface BrainDefect {
  defectId: string;
  title: string;
  severity: DefectSeverity;
  status: DefectStatus;
  reproductionSteps: string;
  affectedComponent: string;
  remediationNotes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BrainPattern {
  patternId: string;
  title: string;
  category: PatternCategory;
  description: string;
  codeExample: string;
  tradeOffs: string;
  updatedAt: string;
}

export interface BrainEvidence {
  evidenceId: string;
  suiteName: string;
  runId: string;
  passed: boolean;
  durationMs: number;
  gitSha: string;
  manifestHash: string;
  signerId: string;
  details: Record<string, any>;
  createdAt: string;
}

export interface ProjectBrainSummary {
  adrsCount: number;
  adrsAccepted: number;
  tasksCount: number;
  tasksOpen: number;
  tasksDone: number;
  artifactsCount: number;
  defectsCount: number;
  defectsOpen: number;
  patternsCount: number;
  evidenceRunsCount: number;
  lastUpdated: string;
}

// ============================================================================
// INITIAL SEEDING
// ============================================================================

const SEED_ADRS: Omit<ArchitectureDecisionRecord, 'updatedAt'>[] = [
  {
    adrId: 'ADR-001',
    title: 'Fail-Closed Execution Isolation & Runtime Boundary Guard',
    status: 'ACCEPTED',
    decisionDate: '2026-11-20',
    context: 'The Super Collective terminal requires executing user and agent commands without exposing parent credentials or allowing host escaping.',
    decision: 'Enforce fail-closed gate: if /usr/local/gcp/bin/sandbox is missing, prohibit un-isolated execution and mandate worker containers or explicit authorized dev-mode.',
    consequences: 'Parent process credentials remain strictly stripped; execution telemetry is completely reproducible and safe from host injection.',
    author: 'Principal Architect',
    tags: ['security', 'isolation', 'sandbox', 'runtime']
  },
  {
    adrId: 'ADR-002',
    title: 'Native Node SQLite WAL Engine with Scrypt Key Wrapping',
    status: 'ACCEPTED',
    decisionDate: '2026-11-21',
    context: 'Zero-token control plane, lease tracking, and audit persistence require sub-millisecond durable state without running heavy database servers.',
    decision: 'Adopt Node.js native built-in node:sqlite with write-ahead logging (WAL), FULL synchronous mode, and AES-256-GCM private key wrapping.',
    consequences: 'Eliminates external database dependencies; atomic multi-process transaction locking; sub-millisecond state commits.',
    author: 'Platform/Runtime Engineer',
    tags: ['storage', 'sqlite', 'wal', 'encryption']
  },
  {
    adrId: 'ADR-003',
    title: 'Three-Agent Adversarial Research Architecture (Project Blackout)',
    status: 'ACCEPTED',
    decisionDate: '2026-11-22',
    context: 'Compliance scanners suffer from shared blind spots, confirming controls merely because they exist.',
    decision: 'Deploy three independent adversarial AI agents: Black Hat (Failure Discovery), Challenger (Validation & Reproduction), and Judge (Hostile Independent Reviewer).',
    consequences: 'No finding becomes confirmed without evidence and hostile review; working memories are strictly partitioned; roles reverse periodically.',
    author: 'Security Engineer',
    tags: ['ai-agents', 'red-team', 'verification', 'blackout']
  },
  {
    adrId: 'ADR-004',
    title: 'Single Master Capability Registry as Authoritative Source of Truth',
    status: 'ACCEPTED',
    decisionDate: '2026-11-24',
    context: 'API v1, worker action specifications, UI tabs, and test suites must never drift or present phantom features.',
    decision: 'Unify UI, API endpoints, Chief Engineer worker actions, RBAC capabilities, and test bindings into a single master capability registry.',
    consequences: '100% parity between UI and API; zero orphaned or undocumented endpoints; automated verification of full coverage.',
    author: 'Principal Architect',
    tags: ['governance', 'api', 'registry', 'parity']
  }
];

const SEED_PATTERNS: Omit<BrainPattern, 'updatedAt'>[] = [
  {
    patternId: 'PAT-001',
    category: 'SECURITY',
    title: 'In-Memory Bearer Auth with Zero LocalStorage Persistence',
    description: 'Keep authentication tokens exclusively in JavaScript heap memory to prevent XSS exfiltration from browser storage.',
    codeExample: '// In-memory token store with subscriber bus\nlet inMemoryToken: string | null = null;\nexport function setOperatorToken(token: string | null) { inMemoryToken = token; notifySubscribers(); }',
    tradeOffs: 'Page refresh requires re-authentication, but guarantees complete protection against persistent XSS token theft.'
  },
  {
    patternId: 'PAT-002',
    category: 'RELIABILITY',
    title: 'Safe Model Fallback with Normalized Identifiers & 404 Recovery',
    description: 'Intercept un-prefixed or deprecated model names, normalize them to canonical v1beta identifiers, and catch NOT_FOUND errors to fall back gracefully.',
    codeExample: 'try {\n  return await ai.models.generateContent({ model: normModel, contents });\n} catch (err) {\n  if (/404|NOT_FOUND/.test(err.message)) return await ai.models.generateContent({ model: "gemini-2.5-flash", contents });\n  throw err;\n}',
    tradeOffs: 'Slight latency increase on initial fallback attempt, but eliminates catastrophic 404 crashes across varied environments.'
  },
  {
    patternId: 'PAT-003',
    category: 'PERFORMANCE',
    title: 'AST Skeletonization for 90%+ LLM Context Compression',
    description: 'Strip implementation bodies from TypeScript source files while preserving interfaces, exported signatures, and types to minimize prompt token usage.',
    codeExample: 'const ast = parse(code, { sourceType: "module", plugins: ["typescript"] });\n// Traverse and replace FunctionBody with { /* ... */ }\nconst skeleton = generate(ast).code;',
    tradeOffs: 'Loses internal implementation details, but enables passing 50+ files in a single LLM prompt within context limits.'
  }
];

export function ensureBrainSeeded(): void {
  const db = getDb();
  const now = new Date().toISOString();

  // Check if ADRs need seeding
  const adrCount = (db.prepare('SELECT COUNT(*) AS c FROM project_brain_adrs').get() as { c: number })?.c || 0;
  if (adrCount === 0) {
    const insertAdr = db.prepare(`
      INSERT INTO project_brain_adrs (adr_id, title, status, decision_date, context, decision, consequences, author, tags, updated_at, data_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const adr of SEED_ADRS) {
      insertAdr.run(
        adr.adrId,
        adr.title,
        adr.status,
        adr.decisionDate,
        adr.context,
        adr.decision,
        adr.consequences,
        adr.author,
        JSON.stringify(adr.tags),
        now,
        JSON.stringify({ ...adr, updatedAt: now })
      );
    }
  }

  // Check if Patterns need seeding
  const patternCount = (db.prepare('SELECT COUNT(*) AS c FROM project_brain_patterns').get() as { c: number })?.c || 0;
  if (patternCount === 0) {
    const insertPattern = db.prepare(`
      INSERT INTO project_brain_patterns (pattern_id, title, category, description, code_example, trade_offs, updated_at, data_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const p of SEED_PATTERNS) {
      insertPattern.run(
        p.patternId,
        p.title,
        p.category,
        p.description,
        p.codeExample,
        p.tradeOffs,
        now,
        JSON.stringify({ ...p, updatedAt: now })
      );
    }
  }
}

// ============================================================================
// ADR OPERATIONS
// ============================================================================

export function listAdrs(filter?: { status?: AdrStatus; tag?: string }): ArchitectureDecisionRecord[] {
  ensureBrainSeeded();
  const db = getDb();
  let query = 'SELECT data_json FROM project_brain_adrs WHERE 1=1';
  const params: any[] = [];

  if (filter?.status) {
    query += ' AND status = ?';
    params.push(filter.status);
  }
  query += ' ORDER BY adr_id ASC';

  const rows = db.prepare(query).all(...params) as { data_json: string }[];
  const adrs = rows.map(r => JSON.parse(r.data_json) as ArchitectureDecisionRecord);

  if (filter?.tag) {
    return adrs.filter(a => a.tags.some(t => t.toLowerCase().includes(filter.tag!.toLowerCase())));
  }
  return adrs;
}

export function getAdr(adrId: string): ArchitectureDecisionRecord | null {
  ensureBrainSeeded();
  const db = getDb();
  const row = db.prepare('SELECT data_json FROM project_brain_adrs WHERE adr_id = ?').get(adrId) as { data_json: string } | undefined;
  return row ? JSON.parse(row.data_json) : null;
}

export function saveAdr(adr: Omit<ArchitectureDecisionRecord, 'updatedAt'> & { updatedAt?: string }): ArchitectureDecisionRecord {
  ensureBrainSeeded();
  const db = getDb();
  const now = adr.updatedAt || new Date().toISOString();
  const complete: ArchitectureDecisionRecord = { ...adr, updatedAt: now };

  db.prepare(`
    INSERT INTO project_brain_adrs (adr_id, title, status, decision_date, context, decision, consequences, author, tags, updated_at, data_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(adr_id) DO UPDATE SET
      title = excluded.title,
      status = excluded.status,
      decision_date = excluded.decision_date,
      context = excluded.context,
      decision = excluded.decision,
      consequences = excluded.consequences,
      author = excluded.author,
      tags = excluded.tags,
      updated_at = excluded.updated_at,
      data_json = excluded.data_json
  `).run(
    complete.adrId,
    complete.title,
    complete.status,
    complete.decisionDate,
    complete.context,
    complete.decision,
    complete.consequences,
    complete.author,
    JSON.stringify(complete.tags),
    now,
    JSON.stringify(complete)
  );

  return complete;
}

export function deleteAdr(adrId: string): boolean {
  ensureBrainSeeded();
  const db = getDb();
  const res = db.prepare('DELETE FROM project_brain_adrs WHERE adr_id = ?').run(adrId);
  return Number(res.changes) > 0;
}

// ============================================================================
// TASK OPERATIONS
// ============================================================================

export function listTasks(filter?: { status?: TaskStatus; priority?: TaskPriority }): BrainTask[] {
  ensureBrainSeeded();
  const db = getDb();
  let query = 'SELECT data_json FROM project_brain_tasks WHERE 1=1';
  const params: any[] = [];

  if (filter?.status) {
    query += ' AND status = ?';
    params.push(filter.status);
  }
  if (filter?.priority) {
    query += ' AND priority = ?';
    params.push(filter.priority);
  }
  query += ' ORDER BY created_at DESC';

  const rows = db.prepare(query).all(...params) as { data_json: string }[];
  return rows.map(r => JSON.parse(r.data_json) as BrainTask);
}

export function getTask(taskId: string): BrainTask | null {
  ensureBrainSeeded();
  const db = getDb();
  const row = db.prepare('SELECT data_json FROM project_brain_tasks WHERE task_id = ?').get(taskId) as { data_json: string } | undefined;
  return row ? JSON.parse(row.data_json) : null;
}

export function saveTask(taskInput: Partial<BrainTask> & { title: string }): BrainTask {
  ensureBrainSeeded();
  const db = getDb();
  const now = new Date().toISOString();
  const taskId = taskInput.taskId || `task-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  const existing = getTask(taskId);

  const complete: BrainTask = {
    taskId,
    title: taskInput.title,
    status: taskInput.status || existing?.status || 'TODO',
    priority: taskInput.priority || existing?.priority || 'MEDIUM',
    assignee: taskInput.assignee || existing?.assignee || 'unassigned',
    dueDate: taskInput.dueDate !== undefined ? taskInput.dueDate : existing?.dueDate || null,
    tags: taskInput.tags || existing?.tags || [],
    evidence: taskInput.evidence || existing?.evidence || [],
    createdAt: existing?.createdAt || now,
    updatedAt: now
  };

  db.prepare(`
    INSERT INTO project_brain_tasks (task_id, title, status, priority, assignee, due_date, tags, evidence_json, created_at, updated_at, data_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(task_id) DO UPDATE SET
      title = excluded.title,
      status = excluded.status,
      priority = excluded.priority,
      assignee = excluded.assignee,
      due_date = excluded.due_date,
      tags = excluded.tags,
      evidence_json = excluded.evidence_json,
      updated_at = excluded.updated_at,
      data_json = excluded.data_json
  `).run(
    complete.taskId,
    complete.title,
    complete.status,
    complete.priority,
    complete.assignee,
    complete.dueDate,
    JSON.stringify(complete.tags),
    JSON.stringify(complete.evidence),
    complete.createdAt,
    now,
    JSON.stringify(complete)
  );

  return complete;
}

export function deleteTask(taskId: string): boolean {
  ensureBrainSeeded();
  const db = getDb();
  const res = db.prepare('DELETE FROM project_brain_tasks WHERE task_id = ?').run(taskId);
  return Number(res.changes) > 0;
}

// ============================================================================
// ARTIFACT OPERATIONS
// ============================================================================

export function listArtifacts(kind?: ArtifactKind): BrainArtifact[] {
  ensureBrainSeeded();
  const db = getDb();
  let query = 'SELECT data_json FROM project_brain_artifacts';
  const params: any[] = [];
  if (kind) {
    query += ' WHERE kind = ?';
    params.push(kind);
  }
  query += ' ORDER BY created_at DESC';

  const rows = db.prepare(query).all(...params) as { data_json: string }[];
  return rows.map(r => JSON.parse(r.data_json) as BrainArtifact);
}

export function saveArtifact(artifact: Omit<BrainArtifact, 'artifactId' | 'createdAt'> & { artifactId?: string }): BrainArtifact {
  ensureBrainSeeded();
  const db = getDb();
  const now = new Date().toISOString();
  const artifactId = artifact.artifactId || `art-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const complete: BrainArtifact = {
    ...artifact,
    artifactId,
    createdAt: now
  };

  db.prepare(`
    INSERT INTO project_brain_artifacts (artifact_id, name, kind, content_hash, mime_type, size_bytes, tags, storage_path, created_at, data_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(artifact_id) DO UPDATE SET
      name = excluded.name,
      kind = excluded.kind,
      content_hash = excluded.content_hash,
      mime_type = excluded.mime_type,
      size_bytes = excluded.size_bytes,
      tags = excluded.tags,
      storage_path = excluded.storage_path,
      data_json = excluded.data_json
  `).run(
    complete.artifactId,
    complete.name,
    complete.kind,
    complete.contentHash,
    complete.mimeType,
    complete.sizeBytes,
    JSON.stringify(complete.tags),
    complete.storagePath,
    now,
    JSON.stringify(complete)
  );

  return complete;
}

// ============================================================================
// DEFECT OPERATIONS
// ============================================================================

export function listDefects(filter?: { status?: DefectStatus; severity?: DefectSeverity }): BrainDefect[] {
  ensureBrainSeeded();
  const db = getDb();
  let query = 'SELECT data_json FROM project_brain_defects WHERE 1=1';
  const params: any[] = [];

  if (filter?.status) {
    query += ' AND status = ?';
    params.push(filter.status);
  }
  if (filter?.severity) {
    query += ' AND severity = ?';
    params.push(filter.severity);
  }
  query += ' ORDER BY created_at DESC';

  const rows = db.prepare(query).all(...params) as { data_json: string }[];
  return rows.map(r => JSON.parse(r.data_json) as BrainDefect);
}

export function saveDefect(input: Partial<BrainDefect> & { title: string; affectedComponent: string }): BrainDefect {
  ensureBrainSeeded();
  const db = getDb();
  const now = new Date().toISOString();
  const defectId = input.defectId || `def-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  const existing = listDefects().find(d => d.defectId === defectId);

  const complete: BrainDefect = {
    defectId,
    title: input.title,
    severity: input.severity || existing?.severity || 'MEDIUM',
    status: input.status || existing?.status || 'OPEN',
    reproductionSteps: input.reproductionSteps || existing?.reproductionSteps || 'Unspecified reproduction steps',
    affectedComponent: input.affectedComponent,
    remediationNotes: input.remediationNotes !== undefined ? input.remediationNotes : existing?.remediationNotes || null,
    createdAt: existing?.createdAt || now,
    updatedAt: now
  };

  db.prepare(`
    INSERT INTO project_brain_defects (defect_id, title, severity, status, reproduction_steps, affected_component, remediation_notes, created_at, updated_at, data_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(defect_id) DO UPDATE SET
      title = excluded.title,
      severity = excluded.severity,
      status = excluded.status,
      reproduction_steps = excluded.reproduction_steps,
      affected_component = excluded.affected_component,
      remediation_notes = excluded.remediation_notes,
      updated_at = excluded.updated_at,
      data_json = excluded.data_json
  `).run(
    complete.defectId,
    complete.title,
    complete.severity,
    complete.status,
    complete.reproductionSteps,
    complete.affectedComponent,
    complete.remediationNotes,
    complete.createdAt,
    now,
    JSON.stringify(complete)
  );

  return complete;
}

// ============================================================================
// PATTERNS OPERATIONS
// ============================================================================

export function listPatterns(category?: PatternCategory): BrainPattern[] {
  ensureBrainSeeded();
  const db = getDb();
  let query = 'SELECT data_json FROM project_brain_patterns';
  const params: any[] = [];
  if (category) {
    query += ' WHERE category = ?';
    params.push(category);
  }
  query += ' ORDER BY pattern_id ASC';

  const rows = db.prepare(query).all(...params) as { data_json: string }[];
  return rows.map(r => JSON.parse(r.data_json) as BrainPattern);
}

export function savePattern(pattern: Omit<BrainPattern, 'updatedAt'> & { updatedAt?: string }): BrainPattern {
  ensureBrainSeeded();
  const db = getDb();
  const now = pattern.updatedAt || new Date().toISOString();
  const complete: BrainPattern = { ...pattern, updatedAt: now };

  db.prepare(`
    INSERT INTO project_brain_patterns (pattern_id, title, category, description, code_example, trade_offs, updated_at, data_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(pattern_id) DO UPDATE SET
      title = excluded.title,
      category = excluded.category,
      description = excluded.description,
      code_example = excluded.code_example,
      trade_offs = excluded.trade_offs,
      updated_at = excluded.updated_at,
      data_json = excluded.data_json
  `).run(
    complete.patternId,
    complete.title,
    complete.category,
    complete.description,
    complete.codeExample,
    complete.tradeOffs,
    now,
    JSON.stringify(complete)
  );

  return complete;
}

// ============================================================================
// TEST & RELEASE EVIDENCE OPERATIONS
// ============================================================================

export function recordEvidenceRun(evidence: Omit<BrainEvidence, 'evidenceId' | 'createdAt'> & { evidenceId?: string }): BrainEvidence {
  ensureBrainSeeded();
  const db = getDb();
  const now = new Date().toISOString();
  const evidenceId = evidence.evidenceId || `ev-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const complete: BrainEvidence = {
    ...evidence,
    evidenceId,
    createdAt: now
  };

  db.prepare(`
    INSERT INTO project_brain_evidence (evidence_id, suite_name, run_id, passed, duration_ms, git_sha, manifest_hash, signer_id, details_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    complete.evidenceId,
    complete.suiteName,
    complete.runId,
    complete.passed ? 1 : 0,
    complete.durationMs,
    complete.gitSha,
    complete.manifestHash,
    complete.signerId,
    JSON.stringify(complete.details),
    now
  );

  return complete;
}

export function listEvidenceRuns(limit: number = 50): BrainEvidence[] {
  ensureBrainSeeded();
  const db = getDb();
  const rows = db.prepare(`
    SELECT evidence_id, suite_name, run_id, passed, duration_ms, git_sha, manifest_hash, signer_id, details_json, created_at
    FROM project_brain_evidence
    ORDER BY created_at DESC
    LIMIT ?
  `).all(limit) as Array<{
    evidence_id: string;
    suite_name: string;
    run_id: string;
    passed: number;
    duration_ms: number;
    git_sha: string;
    manifest_hash: string;
    signer_id: string;
    details_json: string;
    created_at: string;
  }>;

  return rows.map(r => ({
    evidenceId: r.evidence_id,
    suiteName: r.suite_name,
    runId: r.run_id,
    passed: Boolean(r.passed),
    durationMs: r.duration_ms,
    gitSha: r.git_sha,
    manifestHash: r.manifest_hash,
    signerId: r.signer_id,
    details: JSON.parse(r.details_json || '{}'),
    createdAt: r.created_at
  }));
}

// ============================================================================
// SUMMARY / DASHBOARD INTEL
// ============================================================================

export function getProjectBrainSummary(): ProjectBrainSummary {
  ensureBrainSeeded();
  const db = getDb();

  const adrsCount = (db.prepare('SELECT COUNT(*) AS c FROM project_brain_adrs').get() as any)?.c || 0;
  const adrsAccepted = (db.prepare("SELECT COUNT(*) AS c FROM project_brain_adrs WHERE status = 'ACCEPTED'").get() as any)?.c || 0;

  const tasksCount = (db.prepare('SELECT COUNT(*) AS c FROM project_brain_tasks').get() as any)?.c || 0;
  const tasksOpen = (db.prepare("SELECT COUNT(*) AS c FROM project_brain_tasks WHERE status NOT IN ('DONE')").get() as any)?.c || 0;
  const tasksDone = (db.prepare("SELECT COUNT(*) AS c FROM project_brain_tasks WHERE status = 'DONE'").get() as any)?.c || 0;

  const artifactsCount = (db.prepare('SELECT COUNT(*) AS c FROM project_brain_artifacts').get() as any)?.c || 0;

  const defectsCount = (db.prepare('SELECT COUNT(*) AS c FROM project_brain_defects').get() as any)?.c || 0;
  const defectsOpen = (db.prepare("SELECT COUNT(*) AS c FROM project_brain_defects WHERE status NOT IN ('FIXED', 'WONT_FIX')").get() as any)?.c || 0;

  const patternsCount = (db.prepare('SELECT COUNT(*) AS c FROM project_brain_patterns').get() as any)?.c || 0;
  const evidenceRunsCount = (db.prepare('SELECT COUNT(*) AS c FROM project_brain_evidence').get() as any)?.c || 0;

  return {
    adrsCount,
    adrsAccepted,
    tasksCount,
    tasksOpen,
    tasksDone,
    artifactsCount,
    defectsCount,
    defectsOpen,
    patternsCount,
    evidenceRunsCount,
    lastUpdated: new Date().toISOString()
  };
}
