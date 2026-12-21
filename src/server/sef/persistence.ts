import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { createRequire } from 'module';
import { PersistenceStatus } from './types.ts';

const require = createRequire(import.meta.url);
// Suppress experimental warning noise only if needed while using Node's native built-in SQLite WAL engine
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

export const SEF_DATA_DIR = path.resolve(process.cwd(), '.data', 'sef');
export const SEF_KEYS_DIR = path.join(SEF_DATA_DIR, 'keys');
export const SEF_WORKTREES_DIR = path.join(SEF_DATA_DIR, 'worktrees');
export const SEF_ARTIFACTS_DIR = path.join(SEF_DATA_DIR, 'artifacts');
export const SEF_DB_PATH = path.join(SEF_DATA_DIR, 'sef-control-plane.db');

let dbInstance: InstanceType<typeof DatabaseSync> | null = null;

export function ensureSefDirs() {
  for (const dir of [SEF_DATA_DIR, SEF_KEYS_DIR, SEF_WORKTREES_DIR, SEF_ARTIFACTS_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
  try {
    fs.chmodSync(SEF_KEYS_DIR, 0o700);
  } catch {
    // ignore chmod restrictions in virtualized filesystems
  }
}

/**
 * Derive AES-256-GCM key for encrypting Ed25519 private keys at rest.
 * Reads SEF_KEY_ENCRYPTION_SECRET when configured; otherwise binds to a 0600 wrapping key outside wrapped PEM records.
 */
function getPrivateKeyWrapKey(): Buffer {
  ensureSefDirs();
  const envSecret = process.env.SEF_KEY_ENCRYPTION_SECRET?.trim();
  if (envSecret) {
    return crypto.scryptSync(envSecret, 'sef-key-wrap-v1', 32);
  }
  const wrapPath = path.join(SEF_KEYS_DIR, '.wrap-key');
  if (fs.existsSync(wrapPath)) {
    const hex = fs.readFileSync(wrapPath, 'utf8').trim();
    if (/^[0-9a-f]{64}$/i.test(hex)) {
      return Buffer.from(hex, 'hex');
    }
  }
  const fresh = crypto.randomBytes(32);
  fs.writeFileSync(wrapPath, fresh.toString('hex'), { encoding: 'utf8', mode: 0o600 });
  return fresh;
}

let shutdownHooksRegistered = false;

function openAndVerifySqliteDb(): InstanceType<typeof DatabaseSync> {
  const db = new DatabaseSync(SEF_DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = FULL;');
  db.exec('PRAGMA wal_autocheckpoint = 100;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  try {
    const chk = db.prepare('PRAGMA integrity_check(1);').get() as { integrity_check?: string } | undefined;
    if (chk?.integrity_check && chk.integrity_check !== 'ok') {
      try { db.close(); } catch {}
      throw new Error(`database disk image is malformed: ${chk.integrity_check}`);
    }
  } catch (err: any) {
    try { db.close(); } catch {}
    throw err;
  }
  return db;
}

function selfHealMalformedDatabase(): InstanceType<typeof DatabaseSync> {
  const stamp = Date.now().toString(36);
  const qMain = `${SEF_DB_PATH}.quarantine-${stamp}`;
  const walPath = `${SEF_DB_PATH}-wal`;
  const shmPath = `${SEF_DB_PATH}-shm`;

  if (fs.existsSync(SEF_DB_PATH)) {
    try {
      const srcDb = new DatabaseSync(SEF_DB_PATH);
      const repPath = `${SEF_DB_PATH}.repaired-${stamp}`;
      if (fs.existsSync(repPath)) fs.unlinkSync(repPath);
      const dstDb = new DatabaseSync(repPath);
      dstDb.exec('PRAGMA journal_mode = WAL;');
      dstDb.exec('PRAGMA foreign_keys = OFF;');

      const tables = (srcDb.prepare("SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() || []) as any[];
      for (const t of tables) {
        try {
          dstDb.exec(t.sql);
          const rows = srcDb.prepare(`SELECT * FROM ${t.name}`).all() as any[];
          if (rows.length > 0) {
            const cols = Object.keys(rows[0]);
            const placeholders = cols.map(() => '?').join(', ');
            const stmt = dstDb.prepare(`INSERT OR IGNORE INTO ${t.name} (${cols.join(', ')}) VALUES (${placeholders})`);
            for (const r of rows) stmt.run(...cols.map(c => r[c]));
          }
        } catch {
          // If table has corrupt pages, attempt key-by-key salvage for kv_store
          if (t.name === 'kv_store') {
            try {
              const keys = (srcDb.prepare('SELECT store_key FROM kv_store').all() || []) as any[];
              const insert = dstDb.prepare('INSERT OR IGNORE INTO kv_store (store_key, value_json, updated_at) VALUES (?, ?, ?)');
              for (const k of keys) {
                try {
                  const row = srcDb.prepare('SELECT * FROM kv_store WHERE store_key = ?').get(k.store_key) as any;
                  if (row) insert.run(row.store_key, row.value_json, row.updated_at);
                } catch {}
              }
            } catch {}
          }
        }
      }

      const triggersAndIndexes = (srcDb.prepare("SELECT sql FROM sqlite_master WHERE type IN ('index', 'trigger') AND sql IS NOT NULL").all() || []) as any[];
      for (const ti of triggersAndIndexes) {
        try { dstDb.exec(ti.sql); } catch {}
      }

      srcDb.close();
      dstDb.close();

      if (fs.existsSync(walPath)) fs.unlinkSync(walPath);
      if (fs.existsSync(shmPath)) fs.unlinkSync(shmPath);
      fs.renameSync(SEF_DB_PATH, qMain);
      fs.renameSync(repPath, SEF_DB_PATH);
      return openAndVerifySqliteDb();
    } catch {
      // Fallback: quarantine and start fresh
      if (fs.existsSync(walPath)) try { fs.renameSync(walPath, `${walPath}.quarantine-${stamp}`); } catch {}
      if (fs.existsSync(shmPath)) try { fs.renameSync(shmPath, `${shmPath}.quarantine-${stamp}`); } catch {}
      try { fs.renameSync(SEF_DB_PATH, qMain); } catch {}
      return openAndVerifySqliteDb();
    }
  }
  return openAndVerifySqliteDb();
}

function registerDbShutdownHooks(): void {
  if (shutdownHooksRegistered) return;
  shutdownHooksRegistered = true;
  const closeSafely = () => {
    if (!dbInstance) return;
    try {
      dbInstance.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      dbInstance.close();
    } catch {
      // ignore close errors on exit
    } finally {
      dbInstance = null;
    }
  };
  process.once('SIGTERM', closeSafely);
  process.once('SIGINT', closeSafely);
  process.once('beforeExit', closeSafely);
}

export function getDb(): InstanceType<typeof DatabaseSync> {
  if (dbInstance) return dbInstance;
  ensureSefDirs();

  let db: InstanceType<typeof DatabaseSync>;
  try {
    db = openAndVerifySqliteDb();
  } catch (err: any) {
    const msg = String(err?.message || err || '');
    if (msg.includes('file is not a database') || msg.includes('malformed') || err?.errcode === 11 || err?.errcode === 26) {
      db = selfHealMalformedDatabase();
    } else {
      throw err;
    }
  }

  applyMigrations(db);
  migrateLegacyJsonIfPresent(db);
  dbInstance = db;
  registerDbShutdownHooks();
  return db;
}

function applyMigrations(db: InstanceType<typeof DatabaseSync>) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL,
      description TEXT NOT NULL
    );
  `);

  const currentRow = db.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations').get() as { v: number };
  const currentVersion = Number(currentRow?.v || 0);

  if (currentVersion < 1) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS kv_store (
        store_key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS identities (
        id TEXT PRIMARY KEY,
        tenant TEXT NOT NULL,
        kind TEXT NOT NULL,
        key_id TEXT NOT NULL,
        public_key_pem TEXT NOT NULL,
        fingerprint TEXT NOT NULL UNIQUE,
        revoked INTEGER NOT NULL DEFAULT 0,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_identities_tenant ON identities(tenant);

      CREATE TABLE IF NOT EXISTS big5_messages (
        message_id TEXT PRIMARY KEY,
        box TEXT NOT NULL,
        tenant TEXT NOT NULL,
        sender_id TEXT NOT NULL,
        recipient_id TEXT NOT NULL,
        sequence INTEGER NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        envelope_json TEXT NOT NULL,
        verified INTEGER NOT NULL,
        acknowledged_at TEXT,
        created_at TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_big5_verified_sender_seq
        ON big5_messages(sender_id, sequence)
        WHERE box = 'inbox' AND verified = 1;
      CREATE INDEX IF NOT EXISTS idx_big5_box_recipient ON big5_messages(box, recipient_id);
      CREATE INDEX IF NOT EXISTS idx_big5_tenant ON big5_messages(tenant);

      CREATE TABLE IF NOT EXISTS big5_sender_sequences (
        sender_id TEXT PRIMARY KEY,
        last_sequence INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS fencing_counter (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        value INTEGER NOT NULL DEFAULT 0
      );
      INSERT OR IGNORE INTO fencing_counter(id, value) VALUES (1, 0);

      CREATE TABLE IF NOT EXISTS mission_leases (
        lease_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        mission_id TEXT NOT NULL,
        tenant TEXT NOT NULL,
        holder_agent_id TEXT NOT NULL,
        fencing_token INTEGER NOT NULL UNIQUE,
        status TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        external_outcome TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_leases_task_status ON mission_leases(task_id, status);

      CREATE TABLE IF NOT EXISTS file_locks (
        relative_path TEXT NOT NULL,
        worktree_scope TEXT NOT NULL,
        owner_agent_id TEXT NOT NULL,
        mission_id TEXT NOT NULL,
        data_json TEXT NOT NULL,
        PRIMARY KEY (relative_path, worktree_scope)
      );

      CREATE TABLE IF NOT EXISTS knowledge_packages (
        package_id TEXT PRIMARY KEY,
        content_sha256 TEXT NOT NULL UNIQUE,
        trusted INTEGER NOT NULL,
        verification_status TEXT NOT NULL,
        data_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
    db.prepare('INSERT INTO schema_migrations(version, applied_at, description) VALUES (?, ?, ?)').run(
      1,
      new Date().toISOString(),
      'Initial WAL relational schema with unique idempotency, sequence watermarks, fencing counters, tenant indexes, and verified knowledge packages'
    );
  }

  if (currentVersion < 2) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS blackout_agent_states (
        agent_id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        base_role TEXT NOT NULL,
        assigned_role TEXT NOT NULL,
        provider TEXT NOT NULL,
        model_id TEXT NOT NULL,
        status TEXT NOT NULL,
        paused INTEGER NOT NULL DEFAULT 0,
        current_investigation TEXT,
        current_task TEXT,
        last_successful_invocation TEXT,
        requests_count INTEGER NOT NULL DEFAULT 0,
        tokens_used INTEGER NOT NULL DEFAULT 0,
        errors_count INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        working_memory_count INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        data_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS blackout_agent_memories (
        memory_id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        cycle_id TEXT,
        kind TEXT NOT NULL,
        investigation_id TEXT,
        content_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_blackout_memories_agent ON blackout_agent_memories(agent_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS blackout_findings (
        finding_id TEXT PRIMARY KEY,
        classification TEXT NOT NULL,
        severity TEXT NOT NULL,
        reproduction_status TEXT NOT NULL,
        judge_decision TEXT NOT NULL,
        rejected INTEGER NOT NULL DEFAULT 0,
        discovered_by TEXT NOT NULL,
        validated_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_blackout_findings_class ON blackout_findings(classification, rejected);

      CREATE TABLE IF NOT EXISTS blackout_assumptions (
        assumption_id TEXT PRIMARY KEY,
        component TEXT NOT NULL,
        surface TEXT NOT NULL,
        research_status TEXT NOT NULL,
        failure_status TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        data_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS blackout_contradictions (
        contradiction_id TEXT PRIMARY KEY,
        axis TEXT NOT NULL,
        contradiction_found INTEGER NOT NULL DEFAULT 0,
        checked_at TEXT NOT NULL,
        data_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS blackout_executions (
        exec_id TEXT PRIMARY KEY,
        scope TEXT NOT NULL,
        requested_by TEXT NOT NULL,
        status TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_blackout_exec_started ON blackout_executions(started_at DESC);

      CREATE TABLE IF NOT EXISTS blackout_feed (
        event_id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        finding_id TEXT,
        created_at TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_blackout_feed_created ON blackout_feed(created_at DESC);

      CREATE TABLE IF NOT EXISTS blackout_cve_intel (
        intel_id TEXT PRIMARY KEY,
        cve_id TEXT NOT NULL,
        package_name TEXT NOT NULL,
        reachability TEXT NOT NULL,
        checked_at TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
    `);
    db.prepare('INSERT INTO schema_migrations(version, applied_at, description) VALUES (?, ?, ?)').run(
      2,
      new Date().toISOString(),
      'Project Blackout 3-agent laboratory schema: isolated agent memories, findings ledger, assumptions, contradictions, bounded executions, research feed, CVE intel'
    );
  }

  if (currentVersion < 3) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS chief_engineer_sessions (
        session_id TEXT PRIMARY KEY,
        worker_id TEXT NOT NULL,
        ai_developer_session_id TEXT,
        state TEXT NOT NULL,
        lease_holder TEXT,
        fencing_token INTEGER NOT NULL DEFAULT 0,
        safe_mode INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ce_sessions_state ON chief_engineer_sessions(state, updated_at DESC);

      CREATE TABLE IF NOT EXISTS chief_engineer_audit_logs (
        audit_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        target TEXT NOT NULL,
        result TEXT NOT NULL,
        trace_id TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ce_audit_session_ts ON chief_engineer_audit_logs(session_id, timestamp DESC);
    `);
    db.prepare('INSERT INTO schema_migrations(version, applied_at, description) VALUES (?, ?, ?)').run(
      3,
      new Date().toISOString(),
      'Chief Engineer controlled worker sessions, leases, task contracts, approvals, logs, artifacts, replay history, and audit trail'
    );
  }

  if (currentVersion < 4) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS project_brain_adrs (
        adr_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        status TEXT NOT NULL,
        decision_date TEXT NOT NULL,
        context TEXT NOT NULL,
        decision TEXT NOT NULL,
        consequences TEXT NOT NULL,
        author TEXT NOT NULL,
        tags TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_brain_adrs_status ON project_brain_adrs(status, updated_at DESC);

      CREATE TABLE IF NOT EXISTS project_brain_tasks (
        task_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        status TEXT NOT NULL,
        priority TEXT NOT NULL,
        assignee TEXT NOT NULL,
        due_date TEXT,
        tags TEXT NOT NULL,
        evidence_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_brain_tasks_status ON project_brain_tasks(status, priority);

      CREATE TABLE IF NOT EXISTS project_brain_artifacts (
        artifact_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        tags TEXT NOT NULL,
        storage_path TEXT,
        created_at TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_brain_artifacts_kind ON project_brain_artifacts(kind, created_at DESC);

      CREATE TABLE IF NOT EXISTS project_brain_defects (
        defect_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        severity TEXT NOT NULL,
        status TEXT NOT NULL,
        reproduction_steps TEXT NOT NULL,
        affected_component TEXT NOT NULL,
        remediation_notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_brain_defects_status ON project_brain_defects(status, severity);

      CREATE TABLE IF NOT EXISTS project_brain_patterns (
        pattern_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        description TEXT NOT NULL,
        code_example TEXT NOT NULL,
        trade_offs TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_brain_patterns_cat ON project_brain_patterns(category);

      CREATE TABLE IF NOT EXISTS project_brain_evidence (
        evidence_id TEXT PRIMARY KEY,
        suite_name TEXT NOT NULL,
        run_id TEXT NOT NULL,
        passed INTEGER NOT NULL,
        duration_ms INTEGER NOT NULL,
        git_sha TEXT NOT NULL,
        manifest_hash TEXT NOT NULL,
        signer_id TEXT NOT NULL,
        details_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_brain_evidence_suite ON project_brain_evidence(suite_name, created_at DESC);

      CREATE TABLE IF NOT EXISTS benchmark_runs (
        run_id TEXT PRIMARY KEY,
        benchmark_id TEXT NOT NULL,
        suite_name TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        score REAL NOT NULL,
        duration_ms INTEGER NOT NULL,
        metrics_json TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_bench_runs ON benchmark_runs(benchmark_id, created_at DESC);
    `);
    db.prepare('INSERT INTO schema_migrations(version, applied_at, description) VALUES (?, ?, ?)').run(
      4,
      new Date().toISOString(),
      'Project Brain repository (ADRs, tasks, artifacts, defects, patterns, test evidence) and Benchmark Evaluation Lab execution engine'
    );
  }

  if (currentVersion < 5) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS durable_jobs (
        job_id TEXT PRIMARY KEY,
        session_id TEXT,
        source TEXT NOT NULL,
        owner TEXT NOT NULL,
        target TEXT NOT NULL,
        title TEXT NOT NULL,
        status TEXT NOT NULL,
        retry_count INTEGER NOT NULL DEFAULT 0,
        max_retries INTEGER NOT NULL DEFAULT 1,
        lease_holder TEXT,
        fencing_token INTEGER NOT NULL DEFAULT 0,
        lease_acquired_at TEXT,
        lease_expires_at TEXT,
        heartbeat_at TEXT,
        lease_status TEXT NOT NULL DEFAULT 'unleased',
        latest_checkpoint_id TEXT,
        failure_category TEXT,
        failure_message TEXT,
        resumable INTEGER NOT NULL DEFAULT 0,
        non_resumable_reason TEXT,
        verified INTEGER NOT NULL DEFAULT 0,
        verification_json TEXT,
        final_result_json TEXT,
        created_at TEXT NOT NULL,
        started_at TEXT,
        completed_at TEXT,
        updated_at TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_durable_jobs_status ON durable_jobs(status, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_durable_jobs_session ON durable_jobs(session_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_durable_jobs_lease ON durable_jobs(lease_status, lease_expires_at);

      CREATE TABLE IF NOT EXISTS job_checkpoints (
        checkpoint_id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL,
        session_id TEXT,
        step_index INTEGER NOT NULL,
        step_name TEXT NOT NULL,
        valid INTEGER NOT NULL DEFAULT 1,
        state_snapshot_json TEXT NOT NULL,
        partial_outputs_json TEXT NOT NULL,
        recovery_notes TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_job_checkpoints_job ON job_checkpoints(job_id, step_index DESC, created_at DESC);

      CREATE TABLE IF NOT EXISTS job_evidence_ledger (
        evidence_id TEXT PRIMARY KEY,
        seq INTEGER NOT NULL,
        job_id TEXT NOT NULL,
        session_id TEXT,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        input_summary TEXT NOT NULL,
        output_summary TEXT NOT NULL,
        checkpoint_id TEXT,
        state_transition TEXT NOT NULL,
        error_details TEXT,
        verification_result_json TEXT,
        payload_sha256 TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_job_evidence_job_seq ON job_evidence_ledger(job_id, seq ASC);
      CREATE INDEX IF NOT EXISTS idx_job_evidence_ts ON job_evidence_ledger(timestamp DESC);
      CREATE INDEX IF NOT EXISTS idx_job_evidence_actor ON job_evidence_ledger(actor, timestamp DESC);

      CREATE TRIGGER IF NOT EXISTS trg_job_evidence_no_update
      BEFORE UPDATE ON job_evidence_ledger
      BEGIN
        SELECT RAISE(ABORT, 'job_evidence_ledger is append-only');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_job_evidence_no_delete
      BEFORE DELETE ON job_evidence_ledger
      BEGIN
        SELECT RAISE(ABORT, 'job_evidence_ledger is append-only');
      END;
    `);
    db.prepare('INSERT INTO schema_migrations(version, applied_at, description) VALUES (?, ?, ?)').run(
      5,
      new Date().toISOString(),
      'Durable Execution, Recovery, Checkpoints, Fenced Leases, Verification Gate, and Append-Only Evidence Ledger'
    );
  }

  if (currentVersion < 6) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS council_chiefs (
        chief_id TEXT PRIMARY KEY,
        role TEXT NOT NULL,
        display_name TEXT NOT NULL,
        permissions_scope TEXT NOT NULL,
        allowed_actions_json TEXT NOT NULL,
        allowed_path_globs_json TEXT NOT NULL,
        disallowed_path_globs_json TEXT NOT NULL,
        status TEXT NOT NULL,
        current_task_id TEXT,
        last_active_at TEXT,
        pid INTEGER,
        incarnation_id TEXT,
        data_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS council_tasks (
        task_id TEXT PRIMARY KEY,
        goal TEXT NOT NULL,
        target_scope TEXT NOT NULL,
        owner_chief TEXT NOT NULL,
        last_actor_chief TEXT NOT NULL,
        state TEXT NOT NULL,
        lease_holder TEXT,
        fencing_token INTEGER NOT NULL DEFAULT 0,
        lease_expires_at TEXT,
        current_patch_id TEXT,
        high_risk INTEGER NOT NULL DEFAULT 0,
        verification_status TEXT NOT NULL DEFAULT 'pending',
        checkpoint_step INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        completed_at TEXT,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_council_tasks_state ON council_tasks(state, updated_at DESC);

      CREATE TABLE IF NOT EXISTS council_messages (
        message_id TEXT PRIMARY KEY,
        seq INTEGER NOT NULL,
        task_id TEXT NOT NULL,
        sender_chief TEXT NOT NULL,
        recipient_chief TEXT NOT NULL,
        intent TEXT NOT NULL,
        constraints_json TEXT NOT NULL,
        required_evidence_json TEXT NOT NULL,
        state_snapshot_json TEXT NOT NULL,
        lease_timeout_ms INTEGER NOT NULL,
        timestamp TEXT NOT NULL,
        outcome TEXT,
        objection TEXT,
        payload_sha256 TEXT NOT NULL,
        reply_to_message_id TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_council_messages_task ON council_messages(task_id, seq ASC);
      CREATE INDEX IF NOT EXISTS idx_council_messages_recipient ON council_messages(recipient_chief, timestamp DESC);
      CREATE INDEX IF NOT EXISTS idx_council_messages_sender ON council_messages(sender_chief, timestamp DESC);

      CREATE TRIGGER IF NOT EXISTS trg_council_messages_no_update
      BEFORE UPDATE ON council_messages
      BEGIN
        SELECT RAISE(ABORT, 'council_messages is append-only');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_council_messages_no_delete
      BEFORE DELETE ON council_messages
      BEGIN
        SELECT RAISE(ABORT, 'council_messages is append-only');
      END;

      CREATE TABLE IF NOT EXISTS council_message_acks (
        message_id TEXT NOT NULL,
        chief_id TEXT NOT NULL,
        acked_at TEXT NOT NULL,
        PRIMARY KEY (message_id, chief_id)
      );

      CREATE TABLE IF NOT EXISTS council_patches (
        patch_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        compiler_chief TEXT NOT NULL,
        author_chief TEXT NOT NULL,
        status TEXT NOT NULL,
        high_risk INTEGER NOT NULL DEFAULT 0,
        reason TEXT NOT NULL,
        expected_effect TEXT NOT NULL,
        rollback_notes TEXT NOT NULL,
        validation_steps_json TEXT NOT NULL,
        verifier_chief TEXT NOT NULL,
        target_files_json TEXT NOT NULL,
        operations_json TEXT NOT NULL,
        diff_summary_json TEXT NOT NULL,
        review_decisions_json TEXT NOT NULL,
        rollback_snapshots_json TEXT NOT NULL,
        verification_output_json TEXT,
        promoted_at TEXT,
        rolled_back_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_council_patches_task ON council_patches(task_id, created_at DESC);
    `);
    db.prepare('INSERT INTO schema_migrations(version, applied_at, description) VALUES (?, ?, ?)').run(
      6,
      new Date().toISOString(),
      'Chief Engineer Council Mode: 6-Chief actors, task state machine, append-only message bus, acknowledgements, and Patch Compiler records'
    );
  }

  if (currentVersion < 7) {
    const nowV7 = new Date().toISOString();
    db.exec(`
      CREATE TABLE IF NOT EXISTS council_preview_state (
        singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
        revision INTEGER NOT NULL DEFAULT 1,
        last_task_id TEXT,
        last_patch_id TEXT,
        last_promoted_files_json TEXT NOT NULL DEFAULT '[]',
        last_promoted_hashes_json TEXT NOT NULL DEFAULT '{}',
        last_promoted_at TEXT,
        last_confirmed_revision INTEGER NOT NULL DEFAULT 1,
        last_confirmed_at TEXT,
        last_confirmed_by TEXT,
        last_confirm_source TEXT,
        preview_status TEXT NOT NULL DEFAULT 'synced',
        mismatch_reason TEXT,
        updated_at TEXT NOT NULL
      );
      INSERT OR IGNORE INTO council_preview_state (
        singleton_id, revision, last_promoted_files_json, last_promoted_hashes_json,
        last_confirmed_revision, preview_status, updated_at
      ) VALUES (1, 1, '[]', '{}', 1, 'synced', '${nowV7}');
    `);
    db.prepare('INSERT INTO schema_migrations(version, applied_at, description) VALUES (?, ?, ?)').run(
      7,
      nowV7,
      'Council Forge Live Preview Visibility: council_preview_state revision & confirmation tracking'
    );
  }

  if (currentVersion < 8) {
    const nowV8 = new Date().toISOString();
    db.exec(`
      CREATE TABLE IF NOT EXISTS capability_requests (
        request_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        objective TEXT NOT NULL,
        reason TEXT NOT NULL,
        source TEXT NOT NULL,
        priority TEXT NOT NULL,
        dependencies_json TEXT NOT NULL DEFAULT '[]',
        required_interfaces_json TEXT NOT NULL DEFAULT '[]',
        expected_outputs_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_cap_requests_status ON capability_requests(status, updated_at DESC);

      CREATE TABLE IF NOT EXISTS capability_specs (
        spec_id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL,
        purpose TEXT NOT NULL,
        inputs_json TEXT NOT NULL DEFAULT '[]',
        outputs_json TEXT NOT NULL DEFAULT '[]',
        permissions_json TEXT NOT NULL DEFAULT '[]',
        dependencies_json TEXT NOT NULL DEFAULT '[]',
        required_tools_json TEXT NOT NULL DEFAULT '[]',
        validation_requirements_json TEXT NOT NULL DEFAULT '[]',
        registration_requirements_json TEXT NOT NULL DEFAULT '{}',
        lifecycle_state TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_cap_specs_state ON capability_specs(lifecycle_state, updated_at DESC);

      CREATE TABLE IF NOT EXISTS capability_evidence (
        evidence_id TEXT PRIMARY KEY,
        seq INTEGER NOT NULL,
        capability_id TEXT NOT NULL,
        action TEXT NOT NULL,
        actor TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        details_json TEXT NOT NULL,
        payload_sha256 TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_cap_evidence_cap ON capability_evidence(capability_id, seq ASC);
    `);
    db.prepare('INSERT INTO schema_migrations(version, applied_at, description) VALUES (?, ?, ?)').run(
      8,
      nowV8,
      'Capability Factory subsystem: requests, specifications, lifecycle states, and append-only evidence trail'
    );
  }

  if (currentVersion < 9) {
    const nowV9 = new Date().toISOString();
    db.exec(`
      CREATE TABLE IF NOT EXISTS capability_routes (
        route_id TEXT PRIMARY KEY,
        mission_id TEXT NOT NULL,
        objective TEXT NOT NULL,
        selected_capabilities_json TEXT NOT NULL DEFAULT '[]',
        skipped_alternatives_json TEXT NOT NULL DEFAULT '[]',
        missing_capabilities_json TEXT NOT NULL DEFAULT '[]',
        routing_score REAL NOT NULL DEFAULT 100.0,
        created_at TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_cap_routes_mission ON capability_routes(mission_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS compiled_workflows (
        workflow_id TEXT PRIMARY KEY,
        route_id TEXT NOT NULL,
        mission_id TEXT NOT NULL,
        execution_graph_json TEXT NOT NULL DEFAULT '{}',
        dependency_order_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'compiled',
        verification_status TEXT NOT NULL DEFAULT 'pending',
        rollback_path_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_compiled_workflows_mission ON compiled_workflows(mission_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS workflow_evidence (
        evidence_id TEXT PRIMARY KEY,
        seq INTEGER NOT NULL,
        workflow_id TEXT NOT NULL,
        action TEXT NOT NULL,
        actor TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        details_json TEXT NOT NULL,
        payload_sha256 TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_workflow_evidence_wf ON workflow_evidence(workflow_id, seq ASC);
    `);
    db.prepare('INSERT INTO schema_migrations(version, applied_at, description) VALUES (?, ?, ?)').run(
      9,
      nowV9,
      'Capability Router and Workflow Compiler subsystem: capability routing, dependency-aware compilation graphs, and workflow evidence'
    );
  }

  if (currentVersion < 10) {
    const nowV10 = new Date().toISOString();
    db.exec(`
      CREATE TABLE IF NOT EXISTS global_evidence_ledger (
        evidence_id TEXT PRIMARY KEY,
        seq INTEGER NOT NULL,
        timestamp TEXT NOT NULL,
        actor TEXT NOT NULL,
        source_component TEXT NOT NULL,
        target_object TEXT NOT NULL,
        action TEXT NOT NULL,
        before_state TEXT,
        after_state TEXT,
        decision TEXT,
        result TEXT NOT NULL,
        failure_reason TEXT,
        mission_id TEXT,
        capability_id TEXT,
        workflow_id TEXT,
        payload_sha256 TEXT NOT NULL,
        details_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_gel_mission ON global_evidence_ledger(mission_id, timestamp DESC);
      CREATE INDEX IF NOT EXISTS idx_gel_capability ON global_evidence_ledger(capability_id, timestamp DESC);
      CREATE INDEX IF NOT EXISTS idx_gel_workflow ON global_evidence_ledger(workflow_id, timestamp DESC);
      CREATE INDEX IF NOT EXISTS idx_gel_actor ON global_evidence_ledger(actor, timestamp DESC);

      CREATE TRIGGER IF NOT EXISTS trg_gel_no_update
      BEFORE UPDATE ON global_evidence_ledger
      BEGIN
        SELECT RAISE(ABORT, 'global_evidence_ledger is strictly append-only');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_gel_no_delete
      BEFORE DELETE ON global_evidence_ledger
      BEGIN
        SELECT RAISE(ABORT, 'global_evidence_ledger is strictly append-only');
      END;

      CREATE TABLE IF NOT EXISTS lineage_nodes (
        item_id TEXT PRIMARY KEY,
        item_type TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        parent_ids_json TEXT NOT NULL DEFAULT '[]',
        child_ids_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL,
        evidence_refs_json TEXT NOT NULL DEFAULT '[]',
        compatibility_notes TEXT,
        rollback_ref TEXT,
        retirement_reason TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_lineage_type_status ON lineage_nodes(item_type, status);

      CREATE TABLE IF NOT EXISTS adaptive_memory_lessons (
        lesson_id TEXT PRIMARY KEY,
        category TEXT NOT NULL,
        procedure_summary TEXT NOT NULL,
        outcome TEXT NOT NULL,
        context_json TEXT NOT NULL DEFAULT '{}',
        useful_repairs_json TEXT NOT NULL DEFAULT '[]',
        routing_outcomes_json TEXT NOT NULL DEFAULT '[]',
        usefulness_score REAL NOT NULL DEFAULT 100.0,
        status TEXT NOT NULL DEFAULT 'retained',
        usage_count INTEGER NOT NULL DEFAULT 1,
        last_used_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_memory_lessons_cat_status ON adaptive_memory_lessons(category, status);
    `);
    db.prepare('INSERT INTO schema_migrations(version, applied_at, description) VALUES (?, ?, ?)').run(
      10,
      nowV10,
      'Evidence Ledger, Lineage Graph, and Adaptive Memory subsystem'
    );
  }

  if (currentVersion < 11) {
    const nowV11 = new Date().toISOString();
    db.exec(`
      CREATE TABLE IF NOT EXISTS evaluation_benchmarks (
        benchmark_id TEXT PRIMARY KEY,
        benchmark_name TEXT NOT NULL,
        purpose TEXT NOT NULL,
        target_type TEXT NOT NULL,
        target_id TEXT,
        inputs_json TEXT NOT NULL DEFAULT '{}',
        expected_outcomes_json TEXT NOT NULL DEFAULT '[]',
        baseline_behavior_json TEXT NOT NULL DEFAULT '{}',
        negative_controls_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'active',
        version INTEGER NOT NULL DEFAULT 1,
        evidence_refs_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        data_json TEXT NOT NULL DEFAULT '{}'
      );
      CREATE INDEX IF NOT EXISTS idx_eval_bench_target ON evaluation_benchmarks(target_type, status);

      CREATE TABLE IF NOT EXISTS evaluation_baselines (
        baseline_id TEXT PRIMARY KEY,
        benchmark_id TEXT NOT NULL,
        target_id TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        is_frozen INTEGER NOT NULL DEFAULT 0,
        frozen_at TEXT,
        frozen_by TEXT,
        metrics_json TEXT NOT NULL DEFAULT '{}',
        expected_state_json TEXT NOT NULL DEFAULT '{}',
        negative_control_results_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        data_json TEXT NOT NULL DEFAULT '{}'
      );
      CREATE INDEX IF NOT EXISTS idx_eval_baseline_bench ON evaluation_baselines(benchmark_id, target_id, is_frozen);

      CREATE TRIGGER IF NOT EXISTS trg_baseline_frozen_immutability
      BEFORE UPDATE ON evaluation_baselines
      FOR EACH ROW
      WHEN OLD.is_frozen = 1 AND (NEW.metrics_json != OLD.metrics_json OR NEW.expected_state_json != OLD.expected_state_json)
      BEGIN
        SELECT RAISE(ABORT, 'Frozen evaluation baselines are immutable');
      END;

      CREATE TABLE IF NOT EXISTS evaluation_runs (
        evaluation_id TEXT PRIMARY KEY,
        benchmark_id TEXT NOT NULL,
        baseline_id TEXT,
        target_type TEXT NOT NULL,
        target_id TEXT NOT NULL,
        candidate_version TEXT,
        status TEXT NOT NULL,
        composite_score REAL NOT NULL DEFAULT 0.0,
        scores_json TEXT NOT NULL DEFAULT '{}',
        negative_controls_passed INTEGER NOT NULL DEFAULT 0,
        negative_controls_summary_json TEXT NOT NULL DEFAULT '[]',
        state_changes_verified INTEGER NOT NULL DEFAULT 0,
        state_diff_json TEXT NOT NULL DEFAULT '{}',
        regression_detected INTEGER NOT NULL DEFAULT 0,
        regression_details_json TEXT NOT NULL DEFAULT '{}',
        invalidation_reason TEXT,
        evidence_ref TEXT,
        evaluated_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        data_json TEXT NOT NULL DEFAULT '{}'
      );
      CREATE INDEX IF NOT EXISTS idx_eval_runs_bench_target ON evaluation_runs(benchmark_id, target_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_eval_runs_regression ON evaluation_runs(regression_detected, created_at DESC);

      CREATE TABLE IF NOT EXISTS evaluation_benchmark_proposals (
        proposal_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        purpose TEXT NOT NULL,
        target_type TEXT NOT NULL,
        target_id TEXT,
        source_trigger TEXT NOT NULL,
        inputs_json TEXT NOT NULL DEFAULT '{}',
        expected_outcomes_json TEXT NOT NULL DEFAULT '[]',
        negative_controls_json TEXT NOT NULL DEFAULT '[]',
        confidence_score REAL NOT NULL DEFAULT 80.0,
        status TEXT NOT NULL DEFAULT 'proposed',
        decision_reason TEXT,
        decided_by TEXT,
        decided_at TEXT,
        created_at TEXT NOT NULL,
        data_json TEXT NOT NULL DEFAULT '{}'
      );
      CREATE INDEX IF NOT EXISTS idx_eval_proposals_status ON evaluation_benchmark_proposals(status, target_type);
    `);
    db.prepare('INSERT INTO schema_migrations(version, applied_at, description) VALUES (?, ?, ?)').run(
      11,
      nowV11,
      'Evaluation Integrity and Adaptive Benchmarking subsystem: benchmarks, frozen baselines, evaluation runs, negative controls, and adaptive proposals'
    );
  }

  if (currentVersion < 12) {
    const nowV12 = new Date().toISOString();
    db.exec(`
      CREATE TABLE IF NOT EXISTS provider_usage_events (
        provider TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        correlation_id TEXT NOT NULL,
        outcome TEXT NOT NULL CHECK (outcome IN ('success', 'failure')),
        prompt_tokens INTEGER NOT NULL DEFAULT 0 CHECK (prompt_tokens >= 0),
        candidates_tokens INTEGER NOT NULL DEFAULT 0 CHECK (candidates_tokens >= 0),
        total_tokens INTEGER NOT NULL DEFAULT 0 CHECK (total_tokens >= 0),
        error_code TEXT,
        created_at TEXT NOT NULL,
        PRIMARY KEY (provider, agent_id, correlation_id)
      );
      CREATE INDEX IF NOT EXISTS idx_provider_usage_events_created
        ON provider_usage_events(created_at DESC);
    `);
    db.prepare('INSERT INTO schema_migrations(version, applied_at, description) VALUES (?, ?, ?)').run(
      12,
      nowV12,
      'Idempotent, append-only provider usage ledger keyed by provider, agent, and correlation ID'
    );
  }
}

function migrateLegacyJsonIfPresent(db: InstanceType<typeof DatabaseSync>) {
  const alreadyMigrated = db
    .prepare("SELECT value_json FROM kv_store WHERE store_key = '__legacy_json_migrated__'")
    .get() as { value_json: string } | undefined;
  if (alreadyMigrated) return;

  const kvFiles = [
    'autonomy-mode.json',
    'machines.json',
    'workforce-agents.json',
    'factory-missions.json',
    'model-registry.json',
    'governed-integrations.json',
    'observability-traces.json',
    'privilege-audit.json',
    'project-passport.json'
  ];

  const now = new Date().toISOString();
  const upsertKv = db.prepare(
    'INSERT OR IGNORE INTO kv_store(store_key, value_json, updated_at) VALUES (?, ?, ?)'
  );
  for (const fname of kvFiles) {
    const fullPath = path.join(SEF_DATA_DIR, fname);
    if (fs.existsSync(fullPath)) {
      try {
        const raw = fs.readFileSync(fullPath, 'utf8');
        JSON.parse(raw);
        upsertKv.run(fname, raw, now);
      } catch {
        // skip invalid legacy file
      }
    }
  }

  // Re-encrypt any legacy unencrypted .pem private keys on disk
  if (fs.existsSync(SEF_KEYS_DIR)) {
    for (const entry of fs.readdirSync(SEF_KEYS_DIR)) {
      if (!entry.endsWith('.pem')) continue;
      const p = path.join(SEF_KEYS_DIR, entry);
      const raw = fs.readFileSync(p, 'utf8');
      if (raw.includes('BEGIN PRIVATE KEY')) {
        const keyId = entry.replace(/\.pem$/, '');
        storePrivateKeyPem(keyId, raw);
      }
    }
  }

  upsertKv.run('__legacy_json_migrated__', 'true', now);
}

/**
 * Execute work inside a serialized SQLite BEGIN IMMEDIATE transaction for concurrent-write protection.
 */
export function withTransaction<T>(fn: (db: InstanceType<typeof DatabaseSync>) => T): T {
  const db = getDb();
  let retries = 5;
  while (true) {
    try {
      db.exec('BEGIN IMMEDIATE;');
      break;
    } catch (err: any) {
      if (retries > 0 && /BUSY|LOCKED/i.test(String(err?.message))) {
        retries -= 1;
        continue;
      }
      throw err;
    }
  }
  try {
    const res = fn(db);
    db.exec('COMMIT;');
    return res;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore rollback error if already aborted
    }
    throw err;
  }
}

export function readJsonStore<T>(storeKey: string, fallback: T): T {
  const db = getDb();
  const row = db.prepare('SELECT value_json FROM kv_store WHERE store_key = ?').get(storeKey) as
    | { value_json: string }
    | undefined;
  if (!row) return fallback;
  try {
    return JSON.parse(row.value_json) as T;
  } catch {
    return fallback;
  }
}

export function writeJsonStore<T>(storeKey: string, data: T): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO kv_store(store_key, value_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(store_key) DO UPDATE SET
       value_json = excluded.value_json,
       updated_at = excluded.updated_at`
  ).run(storeKey, JSON.stringify(data), new Date().toISOString());
}

interface EncryptedKeyEnvelope {
  format: 'SEF_ENC_ED25519_V1';
  alg: 'aes-256-gcm';
  keyId: string;
  iv: string;
  tag: string;
  ciphertext: string;
}

/**
 * Encrypt Ed25519 private key with AES-256-GCM at rest before writing to .data/sef/keys/.
 */
export function storePrivateKeyPem(keyId: string, privateKeyPem: string): void {
  ensureSefDirs();
  const safeName = keyId.replace(/[^a-zA-Z0-9._-]/g, '_');
  const keyPath = path.join(SEF_KEYS_DIR, `${safeName}.pem`);
  const wrapKey = getPrivateKeyWrapKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', wrapKey, iv);
  cipher.setAAD(Buffer.from(keyId, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(privateKeyPem, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  const envelope: EncryptedKeyEnvelope = {
    format: 'SEF_ENC_ED25519_V1',
    alg: 'aes-256-gcm',
    keyId,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64')
  };

  fs.writeFileSync(keyPath, JSON.stringify(envelope, null, 2), { encoding: 'utf8', mode: 0o600 });
}

export function loadPrivateKeyPem(keyId: string): string | null {
  ensureSefDirs();
  const safeName = keyId.replace(/[^a-zA-Z0-9._-]/g, '_');
  const keyPath = path.join(SEF_KEYS_DIR, `${safeName}.pem`);
  if (!fs.existsSync(keyPath)) return null;
  const raw = fs.readFileSync(keyPath, 'utf8');

  if (raw.includes('BEGIN PRIVATE KEY')) {
    // Transparent migration for pre-encryption key
    storePrivateKeyPem(keyId, raw);
    return raw;
  }

  const envelope = JSON.parse(raw) as EncryptedKeyEnvelope;
  if (envelope.format !== 'SEF_ENC_ED25519_V1' || envelope.keyId !== keyId) {
    throw new Error(`Invalid encrypted key envelope or keyId mismatch for ${keyId}`);
  }
  const wrapKey = getPrivateKeyWrapKey();
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    wrapKey,
    Buffer.from(envelope.iv, 'base64')
  );
  decipher.setAAD(Buffer.from(keyId, 'utf8'));
  decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
    decipher.final()
  ]);
  return decrypted.toString('utf8');
}

export function isPrivateKeyEncryptedOnDisk(keyId: string): boolean {
  const safeName = keyId.replace(/[^a-zA-Z0-9._-]/g, '_');
  const keyPath = path.join(SEF_KEYS_DIR, `${safeName}.pem`);
  if (!fs.existsSync(keyPath)) return false;
  const raw = fs.readFileSync(keyPath, 'utf8');
  return !raw.includes('BEGIN PRIVATE KEY') && raw.includes('SEF_ENC_ED25519_V1');
}

export function deletePrivateKeyPem(keyId: string): void {
  const safeName = keyId.replace(/[^a-zA-Z0-9._-]/g, '_');
  const keyPath = path.join(SEF_KEYS_DIR, `${safeName}.pem`);
  if (fs.existsSync(keyPath)) {
    fs.unlinkSync(keyPath);
  }
}

export function backupDatabase(backupFilePath: string): { ok: true; path: string; bytes: number } {
  const db = getDb();
  const resolved = path.resolve(backupFilePath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  // Ensure consistent snapshot by vacuuming into target file safely
  const escaped = resolved.replace(/'/g, "''");
  if (fs.existsSync(resolved)) fs.unlinkSync(resolved);
  db.exec(`VACUUM INTO '${escaped}';`);
  const stat = fs.statSync(resolved);
  return { ok: true, path: resolved, bytes: stat.size };
}

export function getPersistenceStatus(): PersistenceStatus {
  const db = getDb();
  const walRow = db.prepare('PRAGMA journal_mode;').get() as { journal_mode: string };
  const verRow = db.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations').get() as { v: number };
  const hasCloudSqlDsn = Boolean(process.env.DATABASE_URL?.trim());
  return {
    backend: 'sqlite-wal',
    dbPath: SEF_DB_PATH,
    walMode: String(walRow?.journal_mode || 'unknown'),
    multiInstanceSharedStorageReady: false,
    multiInstanceBlocker: hasCloudSqlDsn
      ? 'DATABASE_URL detected, but Cloud SQL Postgres adapter provisioning is not enabled in local controller runtime.'
      : 'Single-controller SQLite WAL active (.data/sef/sef-control-plane.db). Multi-instance Cloud Run requires shared Cloud SQL PostgreSQL provisioning.',
    schemaVersion: Number(verRow?.v || 0),
    privateKeyEncryption: 'aes-256-gcm'
  };
}
