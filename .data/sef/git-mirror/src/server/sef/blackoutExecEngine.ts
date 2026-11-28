import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { spawn } from 'child_process';
import { getDb } from './persistence.ts';
import { redactSensitiveString, recordOtelEvent } from './observability.ts';
import { BoundedExperimentRecord, BlackoutAgentId, ExperimentScope } from './blackoutTypes.ts';

const ALLOWED_SCOPES = new Set<ExperimentScope>([
  'READ_INSPECTION',
  'ISOLATED_FIXTURE_PROBE',
  'LOOPBACK_AUTH_PROBE',
  'DEPENDENCY_CHECK',
  'REGRESSION_CHECK'
]);

const FORBIDDEN_PATTERNS = [
  /169\.254\.169\.254/i,
  /metadata\.google\.internal/i,
  /cat\s+\/etc\/shadow/i,
  /curl\s+.*https?:\/\/(?!127\.0\.0\.1|localhost|api\.osv\.dev)/i,
  /\.data\/sef\/keys/i,
  /\.wrap-key/i,
  /nsenter|ptrace|chroot|mount\s+-o/i
];

const ACTIVE_EXPERIMENT_CONTROLLERS = new Map<
  string,
  { abort: () => void; record: BoundedExperimentRecord }
>();

function saveExperimentRecord(rec: BoundedExperimentRecord) {
  const db = getDb();
  db.prepare(
    `INSERT INTO blackout_executions(exec_id, scope, requested_by, status, started_at, finished_at, data_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(exec_id) DO UPDATE SET
       status = excluded.status,
       finished_at = excluded.finished_at,
       data_json = excluded.data_json`
  ).run(rec.execId, rec.scope, rec.requestedBy, rec.status, rec.startedAt, rec.finishedAt, JSON.stringify(rec));
}

export function listBoundedExperiments(limit: number = 40): BoundedExperimentRecord[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT data_json FROM blackout_executions ORDER BY started_at DESC LIMIT ?')
    .all(Math.max(1, Math.min(200, limit))) as Array<{ data_json: string }>;
  return rows.map(r => JSON.parse(r.data_json) as BoundedExperimentRecord);
}

export function getBoundedExperiment(execId: string): BoundedExperimentRecord | null {
  const db = getDb();
  const row = db
    .prepare('SELECT data_json FROM blackout_executions WHERE exec_id = ?')
    .get(execId) as { data_json: string } | undefined;
  return row ? (JSON.parse(row.data_json) as BoundedExperimentRecord) : null;
}

export function cancelBoundedExperiment(execId: string): { ok: boolean; record?: BoundedExperimentRecord; error?: string } {
  const active = ACTIVE_EXPERIMENT_CONTROLLERS.get(execId);
  if (!active) {
    return { ok: false, error: `No active running experiment '${execId}' to cancel.` };
  }
  active.abort();
  return { ok: true, record: active.record };
}

/**
 * Execute an authorized, bounded experiment with explicit scope validation,
 * disposable os.tmpdir() fixture isolation, CPU/memory/timeout bounds, cancellation, and secret redaction.
 */
export async function runBoundedExperiment(params: {
  scope: ExperimentScope | string;
  requestedBy: BlackoutAgentId | 'operator';
  title: string;
  hypothesisOrFindingId?: string | null;
  /** Optional isolated Node script executed inside disposable os.tmpdir() fixture */
  isolatedNodeScript?: string;
  /** Optional fixture files written inside the disposable os.tmpdir() directory */
  fixtureFiles?: Record<string, string>;
  /** Optional in-process bounded function (for HTTP loopback or read-only checks) */
  inProcessProbe?: (signal: AbortSignal, fixtureDir: string) => Promise<{ exitCode: number; stdout: string; stderr?: string }>;
  timeoutMs?: number;
  memoryLimitMb?: number;
}): Promise<BoundedExperimentRecord> {
  const execId = `exp-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const startedAt = new Date().toISOString();
  const startedMs = Date.now();
  const timeoutMs = Math.max(500, Math.min(15000, params.timeoutMs || 5000));
  const memoryLimitMb = Math.max(64, Math.min(256, params.memoryLimitMb || 128));
  const rawInputCheck = `${params.title}\n${params.isolatedNodeScript || ''}\n${JSON.stringify(params.fixtureFiles || {})}`;

  // Reject unauthorized or out-of-scope experiment specs
  if (!ALLOWED_SCOPES.has(params.scope as ExperimentScope)) {
    const rejected: BoundedExperimentRecord = {
      execId,
      scope: 'READ_INSPECTION',
      requestedBy: params.requestedBy,
      hypothesisOrFindingId: params.hypothesisOrFindingId || null,
      title: params.title,
      authorized: false,
      rejectionReason: `Scope '${params.scope}' is not in authorized testing scopes (${Array.from(ALLOWED_SCOPES).join(', ')}).`,
      status: 'REJECTED_OUT_OF_SCOPE',
      fixtureDir: null,
      fixtureCleanedUp: true,
      timeoutMs,
      memoryLimitMb,
      durationMs: 0,
      exitCode: 126,
      inputSummary: redactSensitiveString(rawInputCheck.slice(0, 300)).sanitized,
      stdoutRedacted: '',
      stderrRedacted: `Scope '${params.scope}' rejected by execution authorization gate.`,
      secretRedacted: false,
      startedAt,
      finishedAt: new Date().toISOString()
    };
    saveExperimentRecord(rejected);
    return rejected;
  }

  for (const pat of FORBIDDEN_PATTERNS) {
    if (pat.test(rawInputCheck)) {
      const rejected: BoundedExperimentRecord = {
        execId,
        scope: params.scope as ExperimentScope,
        requestedBy: params.requestedBy,
        hypothesisOrFindingId: params.hypothesisOrFindingId || null,
        title: params.title,
        authorized: false,
        rejectionReason: `Experiment rejected: matches prohibited boundary pattern (${pat.source}).`,
        status: 'REJECTED_OUT_OF_SCOPE',
        fixtureDir: null,
        fixtureCleanedUp: true,
        timeoutMs,
        memoryLimitMb,
        durationMs: 0,
        exitCode: 126,
        inputSummary: redactSensitiveString(rawInputCheck.slice(0, 300)).sanitized,
        stdoutRedacted: '',
        stderrRedacted: 'Experiment exceeds authorized non-destructive testing boundary.',
        secretRedacted: false,
        startedAt,
        finishedAt: new Date().toISOString()
      };
      saveExperimentRecord(rejected);
      return rejected;
    }
  }

  const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'blackout-exp-'));
  const abortController = new AbortController();
  let cancelled = false;
  let timedOut = false;

  const pendingRec: BoundedExperimentRecord = {
    execId,
    scope: params.scope as ExperimentScope,
    requestedBy: params.requestedBy,
    hypothesisOrFindingId: params.hypothesisOrFindingId || null,
    title: params.title,
    authorized: true,
    rejectionReason: null,
    status: 'COMPLETED',
    fixtureDir,
    fixtureCleanedUp: false,
    timeoutMs,
    memoryLimitMb,
    durationMs: 0,
    exitCode: null,
    inputSummary: redactSensitiveString((params.isolatedNodeScript || params.title).slice(0, 300)).sanitized,
    stdoutRedacted: '',
    stderrRedacted: '',
    secretRedacted: false,
    startedAt,
    finishedAt: startedAt
  };

  let activeChildKill: (() => void) | null = null;
  ACTIVE_EXPERIMENT_CONTROLLERS.set(execId, {
    abort: () => {
      cancelled = true;
      abortController.abort();
      activeChildKill?.();
    },
    record: pendingRec
  });

  try {
    // Stage disposable fixture files strictly inside tmpdir
    if (params.fixtureFiles) {
      for (const [rel, content] of Object.entries(params.fixtureFiles)) {
        const cleanRel = path.posix.normalize(rel.replace(/\\/g, '/')).replace(/^\/+/, '');
        if (!cleanRel || cleanRel.startsWith('..')) continue;
        const target = path.resolve(fixtureDir, cleanRel);
        if (!target.startsWith(fixtureDir + path.sep)) continue;
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content, 'utf8');
      }
    }

    let rawStdout = '';
    let rawStderr = '';
    let exitCode: number | null = 0;

    if (params.inProcessProbe) {
      const timeoutTimer = setTimeout(() => {
        timedOut = true;
        abortController.abort();
      }, timeoutMs);
      try {
        const res = await params.inProcessProbe(abortController.signal, fixtureDir);
        rawStdout = res.stdout || '';
        rawStderr = res.stderr || '';
        exitCode = res.exitCode;
      } catch (err: any) {
        rawStderr = err?.message || String(err);
        exitCode = cancelled || timedOut ? 124 : 1;
      } finally {
        clearTimeout(timeoutTimer);
      }
    } else if (params.isolatedNodeScript) {
      const isEsm = /^\s*(import\s|export\s)/m.test(params.isolatedNodeScript);
      const scriptFileName = isEsm ? '__probe.mjs' : '__probe.cjs';
      const scriptPath = path.join(fixtureDir, scriptFileName);
      fs.writeFileSync(scriptPath, params.isolatedNodeScript, 'utf8');

      // Sanitized minimal child environment (zero secrets inherited!)
      const safeEnv: Record<string, string> = {
        PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
        HOME: fixtureDir,
        TMPDIR: fixtureDir,
        NODE_ENV: 'test'
      };

      const childRes = await new Promise<{ stdout: string; stderr: string; exitCode: number | null }>(resolve => {
        const MAX_CAP = 65536;
        let out = '';
        let err = '';
        const child = spawn(
          process.execPath,
          [`--max-old-space-size=${memoryLimitMb}`, scriptPath],
          {
            cwd: fixtureDir,
            env: safeEnv,
            shell: false,
            stdio: ['ignore', 'pipe', 'pipe']
          }
        );

        activeChildKill = () => {
          try {
            child.kill('SIGKILL');
          } catch {
            // ignore
          }
        };

        const timer = setTimeout(() => {
          timedOut = true;
          activeChildKill?.();
        }, timeoutMs);

        child.stdout.on('data', chunk => {
          if (out.length < MAX_CAP) out += chunk.toString('utf8').slice(0, MAX_CAP - out.length);
        });
        child.stderr.on('data', chunk => {
          if (err.length < MAX_CAP) err += chunk.toString('utf8').slice(0, MAX_CAP - err.length);
        });

        child.on('close', code => {
          clearTimeout(timer);
          resolve({ stdout: out, stderr: err, exitCode: code });
        });
        child.on('error', e => {
          clearTimeout(timer);
          resolve({ stdout: out, stderr: `${err}\n${e.message}`, exitCode: 1 });
        });
      });

      rawStdout = childRes.stdout;
      rawStderr = childRes.stderr;
      exitCode = childRes.exitCode;
    }

    const rOut = redactSensitiveString(rawStdout.slice(0, 16000));
    const rErr = redactSensitiveString(rawStderr.slice(0, 8000));
    // Also strip configured GEMINI_API_KEY if somehow present
    const envKey = process.env.GEMINI_API_KEY?.trim();
    const stripKey = (s: string) =>
      envKey && envKey.length >= 6 && envKey !== 'MY_GEMINI_API_KEY' ? s.split(envKey).join('[REDACTED]') : s;

    pendingRec.stdoutRedacted = stripKey(rOut.sanitized);
    pendingRec.stderrRedacted = stripKey(rErr.sanitized);
    pendingRec.secretRedacted = rOut.redacted || rErr.redacted || pendingRec.stdoutRedacted !== rawStdout.slice(0, 16000);
    pendingRec.exitCode = exitCode;
    pendingRec.durationMs = Date.now() - startedMs;
    pendingRec.finishedAt = new Date().toISOString();
    pendingRec.status = cancelled
      ? 'CANCELLED'
      : timedOut
        ? 'TIMED_OUT'
        : exitCode === 0
          ? 'COMPLETED'
          : 'FAILED';
  } finally {
    ACTIVE_EXPERIMENT_CONTROLLERS.delete(execId);
    try {
      fs.rmSync(fixtureDir, { recursive: true, force: true });
      pendingRec.fixtureCleanedUp = true;
    } catch {
      pendingRec.fixtureCleanedUp = false;
    }
    saveExperimentRecord(pendingRec);
  }

  recordOtelEvent({
    name: 'sef.blackout.bounded_experiment',
    status: pendingRec.status === 'COMPLETED' ? 'OK' : 'ERROR',
    attribution: {
      operator: 'operator:root-admin',
      agent: `agent:${params.requestedBy}`,
      machine: 'machine:control-plane',
      runtimeIncarnation: `inc-${process.pid}`,
      mission: params.hypothesisOrFindingId || execId,
      workspace: process.cwd(),
      permissionGrant: `SCOPE_${pendingRec.scope}`
    },
    attributes: {
      execId,
      status: pendingRec.status,
      durationMs: pendingRec.durationMs,
      exitCode: pendingRec.exitCode ?? -1,
      secretRedacted: pendingRec.secretRedacted
    }
  });

  return pendingRec;
}
