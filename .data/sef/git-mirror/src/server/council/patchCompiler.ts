import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { parse as babelParse } from '@babel/parser';
import { getDb, withTransaction } from '../sef/persistence.ts';
import { resolveContainedWorkspacePath } from '../sef/pathGuard.ts';
import { isProtectedControlPath } from '../sef/workforceAndFactory.ts';
import { deepRedactObject, redactSensitiveString } from '../sef/observability.ts';
import { appendJobEvidence, createJobCheckpoint, verifyAndCompleteJob } from '../durableExecution.ts';
import { recordEvidenceRun, saveArtifact, saveDefect } from '../projectBrainService.ts';
import {
  ChiefId,
  CouncilPatchRecord,
  CouncilPatchStatus,
  PatchFileDiffSummary,
  PatchOperation,
  PatchPlanInput,
  PatchReviewDecision,
  PatchRollbackSnapshot,
  PatchVerificationCheck,
  PatchVerificationResult
} from './councilTypes.ts';
import { emitCouncilEvent, recordPatchPromotionPreview } from './councilPreview.ts';

const execFileAsync = promisify(execFile);

const COUNCIL_EXTRA_PROTECTED_PATHS = [
  '.env',
  '.data',
  '.git',
  'package-lock.json',
  'src/server/council/patchCompiler.ts',
  'src/server/council/councilBus.ts'
];

const DANGEROUS_ADDED_PATTERNS: Array<{ name: string; regex: RegExp; critical: boolean }> = [
  { name: 'eval() dynamic code execution', regex: /\beval\s*\(/, critical: true },
  { name: 'new Function() dynamic execution', regex: /\bnew\s+Function\s*\(/, critical: true },
  { name: 'Unsafe shell:true spawn option', regex: /shell\s*:\s*true/, critical: true },
  { name: 'Hardcoded Google API key literal', regex: /AIza[0-9A-Za-z_-]{20,}/, critical: true },
  { name: 'Hardcoded OpenAI/Secret key literal', regex: /sk-[0-9A-Za-z_-]{20,}/, critical: true },
  { name: 'Private key material literal', regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, critical: true },
  { name: 'Recursive root/dot cleanup risk', regex: /rmSync\s*\([^)]*recursive\s*:\s*true/, critical: false }
];

const HIGH_RISK_FILE_PATTERNS = [
  /^server\.ts$/,
  /^src\/server\/apiRegistry\.ts$/,
  /^src\/server\/apiV1Router\.ts$/,
  /^src\/server\/chiefEngineerRegistry\.ts$/,
  /^src\/server\/unifiedCapabilityRegistry\.ts$/,
  /^src\/server\/durableExecution\.ts$/,
  /^src\/server\/council\//,
  /auth/i,
  /secret/i,
  /credential/i
];

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function sha256(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

export function isCouncilProtectedPath(relPath: string): boolean {
  const norm = path.posix.normalize(String(relPath || '').replace(/\\/g, '/')).replace(/^\/+/, '');
  const base = path.posix.basename(norm);
  if (isProtectedControlPath(norm)) return true;
  if (base.endsWith('.pem') || base.endsWith('.key') || base.endsWith('.tar') || base.endsWith('.zip')) {
    return true;
  }
  return COUNCIL_EXTRA_PROTECTED_PATHS.some(p => norm === p || norm.startsWith(p + '/'));
}

export function isCouncilHighRiskPath(relPath: string): boolean {
  const norm = path.posix.normalize(String(relPath || '').replace(/\\/g, '/')).replace(/^\/+/, '');
  return HIGH_RISK_FILE_PATTERNS.some(rx => rx.test(norm));
}

function rowToPatch(row: any): CouncilPatchRecord {
  const diffMeta = safeParseJson<any>(row.diff_summary_json, {
    filesChanged: 0,
    totalLinesAdded: 0,
    totalLinesRemoved: 0,
    files: [],
    riskReasons: []
  });
  return {
    patchId: String(row.patch_id),
    taskId: String(row.task_id),
    compilerChief: row.compiler_chief as ChiefId,
    authorChief: row.author_chief as ChiefId,
    status: row.status as CouncilPatchStatus,
    highRisk: Number(row.high_risk) === 1,
    riskReasons: Array.isArray(diffMeta.riskReasons) ? diffMeta.riskReasons : [],
    reason: String(row.reason),
    expectedEffect: String(row.expected_effect),
    rollbackNotes: String(row.rollback_notes),
    validationSteps: safeParseJson<string[]>(row.validation_steps_json, []),
    verifierChief: row.verifier_chief as ChiefId,
    targetFiles: safeParseJson<string[]>(row.target_files_json, []),
    operations: safeParseJson<PatchOperation[]>(row.operations_json, []),
    diffSummary: {
      filesChanged: Number(diffMeta.filesChanged || 0),
      totalLinesAdded: Number(diffMeta.totalLinesAdded || 0),
      totalLinesRemoved: Number(diffMeta.totalLinesRemoved || 0),
      files: Array.isArray(diffMeta.files) ? diffMeta.files : []
    },
    reviewDecisions: safeParseJson<PatchReviewDecision[]>(row.review_decisions_json, []),
    rollbackSnapshots: safeParseJson<PatchRollbackSnapshot[]>(row.rollback_snapshots_json, []),
    verificationOutput: safeParseJson<PatchVerificationResult | null>(row.verification_output_json, null),
    promotedAt: row.promoted_at ? String(row.promoted_at) : null,
    rolledBackAt: row.rolled_back_at ? String(row.rolled_back_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

function buildLineDiff(file: string, before: string, after: string): {
  linesAdded: number;
  linesRemoved: number;
  unifiedDiff: string;
} {
  const a = before === '' ? [] : before.split('\n');
  const b = after === '' ? [] : after.split('\n');

  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const removedSlice = a.slice(prefix, a.length - suffix);
  const addedSlice = b.slice(prefix, b.length - suffix);

  const linesRemoved = removedSlice.length;
  const linesAdded = addedSlice.length;

  const hunks: string[] = [
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -${prefix + 1},${linesRemoved} +${prefix + 1},${linesAdded} @@`
  ];
  const contextBefore = a.slice(Math.max(0, prefix - 2), prefix);
  for (const line of contextBefore) hunks.push(` ${line}`);
  for (const line of removedSlice.slice(0, 80)) hunks.push(`-${line}`);
  if (removedSlice.length > 80) hunks.push(`-... [${removedSlice.length - 80} more removed lines]`);
  for (const line of addedSlice.slice(0, 80)) hunks.push(`+${line}`);
  if (addedSlice.length > 80) hunks.push(`+... [${addedSlice.length - 80} more added lines]`);
  const contextAfter = a.slice(a.length - suffix, Math.min(a.length, a.length - suffix + 2));
  for (const line of contextAfter) hunks.push(` ${line}`);

  return {
    linesAdded,
    linesRemoved,
    unifiedDiff: hunks.join('\n')
  };
}

export function validateAstSyntax(relPath: string, content: string): { ok: boolean; error?: string } {
  const lower = relPath.toLowerCase();
  if (lower.endsWith('.json')) {
    try {
      JSON.parse(content);
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: `Invalid JSON in ${relPath}: ${err?.message || String(err)}` };
    }
  }

  if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(lower)) {
    try {
      babelParse(content, {
        sourceType: 'module',
        plugins: ['typescript', 'jsx']
      });
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: `Syntax/AST parse error in ${relPath}: ${err?.message || String(err)}` };
    }
  }

  return { ok: true };
}

export function getCouncilPatch(patchId: string): CouncilPatchRecord | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM council_patches WHERE patch_id = ?').get(patchId) as any;
  return row ? rowToPatch(row) : null;
}

export function listPatchesForTask(taskId: string): CouncilPatchRecord[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM council_patches WHERE task_id = ? ORDER BY created_at DESC')
    .all(taskId) as any[];
  return rows.map(rowToPatch);
}

/**
 * Compile a structured patch plan into a staged, diffed, scope-checked PatchRecord
 * with pre-patch SHA-256 rollback snapshots. Does NOT touch workspace disk yet.
 */
export function compilePatchPlan(params: {
  taskId: string;
  authorChief: ChiefId;
  plan: PatchPlanInput;
  workspaceRoot?: string;
}):
  | { ok: true; patch: CouncilPatchRecord }
  | { ok: false; status: number; code: string; error: string } {
  if (params.authorChief !== 'builder-chief') {
    return {
      ok: false,
      status: 403,
      code: 'CHIEF_SCOPE_DENIED',
      error: `Only 'builder-chief' may compile mutation patches (received '${params.authorChief}').`
    };
  }

  const plan = params.plan;
  if (!plan || !Array.isArray(plan.targetFiles) || plan.targetFiles.length === 0) {
    return { ok: false, status: 400, code: 'VALIDATION_FAILURE', error: 'Patch plan requires non-empty targetFiles array.' };
  }
  if (!Array.isArray(plan.operations) || plan.operations.length === 0) {
    return { ok: false, status: 400, code: 'VALIDATION_FAILURE', error: 'Patch plan requires non-empty operations array.' };
  }
  if (!plan.reason?.trim() || !plan.expectedEffect?.trim() || !plan.rollbackNotes?.trim()) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_FAILURE',
      error: 'Patch contract requires non-empty reason, expectedEffect, and rollbackNotes.'
    };
  }
  if (!Array.isArray(plan.validationSteps) || plan.validationSteps.length === 0) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_FAILURE',
      error: 'Patch contract requires at least one explicit validationStep.'
    };
  }

  const verifierChief: ChiefId = plan.verifierAssignment || 'runner-chief';
  if (verifierChief === params.authorChief) {
    return {
      ok: false,
      status: 403,
      code: 'SELF_VERIFICATION_PROHIBITED',
      error: 'Patch verifierAssignment cannot be the same Chief that authored the patch.'
    };
  }

  const workspaceRoot = path.resolve(params.workspaceRoot || process.cwd());
  const normalizedTargetSet = new Set<string>();
  const riskReasons: string[] = [];

  for (const tf of plan.targetFiles) {
    const guard = resolveContainedWorkspacePath(workspaceRoot, tf, { allowMissingLeaf: true });
    if (!guard.ok) {
      return {
        ok: false,
        status: 403,
        code: guard.code,
        error: guard.error
      };
    }
    if (isCouncilProtectedPath(guard.normalizedRelPath)) {
      return {
        ok: false,
        status: 403,
        code: 'PROTECTED_CONTROL_PATH_BLOCKED',
        error: `Patch scope denied: '${guard.normalizedRelPath}' is a protected security/control-plane path.`
      };
    }
    normalizedTargetSet.add(guard.normalizedRelPath);
    if (HIGH_RISK_FILE_PATTERNS.some(re => re.test(guard.normalizedRelPath))) {
      riskReasons.push(`Modifies critical infrastructure file '${guard.normalizedRelPath}'.`);
    }
  }

  // Simulate operations deterministically per target file
  const stagedByFile = new Map<
    string,
    {
      resolvedPath: string;
      existedBefore: boolean;
      originalContent: string | null;
      currentContent: string;
      opKind: PatchOperation['op'];
    }
  >();

  for (const op of plan.operations) {
    const guard = resolveContainedWorkspacePath(workspaceRoot, op.file, { allowMissingLeaf: true });
    if (!guard.ok) {
      return { ok: false, status: 403, code: guard.code, error: guard.error };
    }
    if (isCouncilProtectedPath(guard.normalizedRelPath)) {
      return {
        ok: false,
        status: 403,
        code: 'PROTECTED_CONTROL_PATH_BLOCKED',
        error: `Operation target '${guard.normalizedRelPath}' is a protected path.`
      };
    }
    if (!normalizedTargetSet.has(guard.normalizedRelPath)) {
      return {
        ok: false,
        status: 400,
        code: 'SCOPE_MISMATCH',
        error: `Operation file '${guard.normalizedRelPath}' is not declared in patch targetFiles.`
      };
    }

    let entry = stagedByFile.get(guard.normalizedRelPath);
    if (!entry) {
      const existed = fs.existsSync(guard.resolvedPath);
      if (existed && !fs.statSync(guard.resolvedPath).isFile()) {
        return { ok: false, status: 400, code: 'INVALID_TARGET', error: `Target '${guard.normalizedRelPath}' is not a regular file.` };
      }
      const orig = existed ? fs.readFileSync(guard.resolvedPath, 'utf8') : null;
      entry = {
        resolvedPath: guard.resolvedPath,
        existedBefore: existed,
        originalContent: orig,
        currentContent: orig ?? '',
        opKind: op.op
      };
      stagedByFile.set(guard.normalizedRelPath, entry);
    }

    if (op.op === 'create') {
      if (entry.existedBefore && entry.originalContent !== null) {
        return {
          ok: false,
          status: 409,
          code: 'FILE_ALREADY_EXISTS',
          error: `Operation 'create' rejected: '${guard.normalizedRelPath}' already exists on disk. Use replace_exact or replace_file.`
        };
      }
      entry.currentContent = String(op.content ?? '');
      entry.opKind = 'create';
    } else if (op.op === 'replace_file') {
      entry.currentContent = String(op.content ?? '');
      entry.opKind = 'replace_file';
    } else if (op.op === 'append') {
      entry.currentContent = `${entry.currentContent}${op.content ?? ''}`;
      entry.opKind = 'append';
    } else if (op.op === 'replace_exact') {
      const search = String(op.search ?? '');
      const replace = String(op.replace ?? '');
      if (!search) {
        return { ok: false, status: 400, code: 'INVALID_OPERATION', error: `replace_exact requires non-empty search text for ${guard.normalizedRelPath}.` };
      }
      const idx = entry.currentContent.indexOf(search);
      if (idx === -1) {
        return {
          ok: false,
          status: 409,
          code: 'PATCH_SEARCH_NOT_FOUND',
          error: `replace_exact failed: target snippet not found in '${guard.normalizedRelPath}'.`
        };
      }
      const secondIdx = entry.currentContent.indexOf(search, idx + search.length);
      if (secondIdx !== -1) {
        return {
          ok: false,
          status: 409,
          code: 'PATCH_AMBIGUOUS_MATCH',
          error: `replace_exact failed: target snippet matched multiple locations in '${guard.normalizedRelPath}'.`
        };
      }
      entry.currentContent =
        entry.currentContent.slice(0, idx) + replace + entry.currentContent.slice(idx + search.length);
      entry.opKind = 'replace_exact';
    } else {
      return { ok: false, status: 400, code: 'UNSUPPORTED_OP', error: `Unsupported patch operation '${String(op.op)}'.` };
    }
  }

  const maxChangedLines = Math.max(1, Math.min(1000, Number(plan.maxChangedLines) || 250));
  const fileDiffs: PatchFileDiffSummary[] = [];
  const rollbackSnapshots: PatchRollbackSnapshot[] = [];
  let totalAdded = 0;
  let totalRemoved = 0;

  for (const [relFile, staged] of stagedByFile.entries()) {
    const origStr = staged.originalContent ?? '';
    const beforeDigest = staged.existedBefore && staged.originalContent !== null ? sha256(staged.originalContent) : null;
    const afterDigest = sha256(staged.currentContent);
    if (beforeDigest === afterDigest && staged.existedBefore) {
      return {
        ok: false,
        status: 400,
        code: 'NOOP_PATCH',
        error: `Patch produces zero effective change for '${relFile}'.`
      };
    }

    const diff = buildLineDiff(relFile, origStr, staged.currentContent);
    totalAdded += diff.linesAdded;
    totalRemoved += diff.linesRemoved;

    fileDiffs.push({
      file: relFile,
      op: staged.opKind,
      existedBefore: staged.existedBefore,
      beforeSha256: beforeDigest,
      afterSha256: afterDigest,
      linesAdded: diff.linesAdded,
      linesRemoved: diff.linesRemoved,
      unifiedDiff: diff.unifiedDiff
    });

    rollbackSnapshots.push({
      file: relFile,
      existedBefore: staged.existedBefore,
      beforeSha256: beforeDigest,
      afterSha256: afterDigest,
      originalContent: staged.originalContent
    });

    // Check added content for high-risk markers
    if (/(?:\b(?:execFile|spawn|unlinkSync|rmSync|writeFileSync|requireOperatorAuth)\b|\bfetch\s*\()/.test(staged.currentContent)) {
      riskReasons.push(`Added/modified file '${relFile}' references process, filesystem deletion, network, or auth primitives.`);
    }
  }

  if (totalAdded + totalRemoved > maxChangedLines) {
    return {
      ok: false,
      status: 400,
      code: 'DIFF_NOT_MINIMAL',
      error: `Patch diff exceeds minimal change budget (${totalAdded + totalRemoved} lines changed > max ${maxChangedLines}). Split into smaller patches.`
    };
  }

  const highRisk = riskReasons.length > 0;
  const now = new Date().toISOString();
  const patchId = `cpatch-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;

  const cleanReason = redactSensitiveString(plan.reason.trim()).sanitized;
  const cleanEffect = redactSensitiveString(plan.expectedEffect.trim()).sanitized;
  const cleanRollback = redactSensitiveString(plan.rollbackNotes.trim()).sanitized;
  const cleanSteps = plan.validationSteps.map(s => redactSensitiveString(String(s)).sanitized);

  const patch = withTransaction(db => {
    db.prepare(
      `INSERT INTO council_patches (
        patch_id, task_id, compiler_chief, author_chief, status, high_risk,
        reason, expected_effect, rollback_notes, validation_steps_json, verifier_chief,
        target_files_json, operations_json, diff_summary_json, review_decisions_json,
        rollback_snapshots_json, verification_output_json, promoted_at, rolled_back_at,
        created_at, updated_at
      ) VALUES (?, ?, 'builder-chief', ?, 'COMPILED', ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, NULL, NULL, NULL, ?, ?)`
    ).run(
      patchId,
      params.taskId,
      params.authorChief,
      highRisk ? 1 : 0,
      cleanReason,
      cleanEffect,
      cleanRollback,
      JSON.stringify(cleanSteps),
      verifierChief,
      JSON.stringify(Array.from(normalizedTargetSet)),
      JSON.stringify(plan.operations),
      JSON.stringify({
        filesChanged: fileDiffs.length,
        totalLinesAdded: totalAdded,
        totalLinesRemoved: totalRemoved,
        riskReasons,
        files: fileDiffs
      }),
      JSON.stringify(rollbackSnapshots),
      now,
      now
    );

    const row = db.prepare('SELECT * FROM council_patches WHERE patch_id = ?').get(patchId) as any;
    return rowToPatch(row);
  });

  try {
    appendJobEvidence({
      jobId: params.taskId,
      actor: params.authorChief,
      action: 'patch_compiled',
      inputSummary: {
        patchId,
        targetFiles: patch.targetFiles,
        totalLinesAdded: totalAdded,
        totalLinesRemoved: totalRemoved,
        highRisk
      },
      outputSummary: `Compiled staged patch ${patchId} (${patch.targetFiles.length} file(s), +${totalAdded}/-${totalRemoved} lines)`,
      stateTransition: 'patching->COMPILED'
    });
  } catch {
    // non-fatal if invoked standalone in unit probe without durable_jobs parent
  }

  emitCouncilEvent({
    type: 'patch_compiled',
    taskId: params.taskId,
    actorChief: params.authorChief,
    lane: 'patch',
    summary: `Compiled ${patchId} (+${totalAdded}/-${totalRemoved} lines across ${patch.targetFiles.length} file(s))`,
    payload: { patchId, targetFiles: patch.targetFiles, highRisk, totalAdded, totalRemoved }
  });

  return { ok: true, patch };
}

/**
 * Reconstruct staged file bytes deterministically from rollbackSnapshots + operations.
 */
export function reconstructStagedContents(patch: CouncilPatchRecord): Map<string, string> {
  const byFile = new Map<string, string>();
  for (const snap of patch.rollbackSnapshots) {
    byFile.set(snap.file, snap.originalContent ?? '');
  }
  for (const op of patch.operations) {
    const norm = path.posix.normalize(String(op.file).replace(/\\/g, '/')).replace(/^\/+/, '');
    const cur = byFile.get(norm) ?? '';
    if (op.op === 'create' || op.op === 'replace_file') {
      byFile.set(norm, String(op.content ?? ''));
    } else if (op.op === 'append') {
      byFile.set(norm, `${cur}${op.content ?? ''}`);
    } else if (op.op === 'replace_exact' && op.search) {
      const idx = cur.indexOf(op.search);
      if (idx !== -1) {
        byFile.set(norm, cur.slice(0, idx) + String(op.replace ?? '') + cur.slice(idx + op.search.length));
      }
    }
  }
  return byFile;
}

/**
 * Independent review / adversarial audit executed by Auditor Chief (or Root Chief).
 * Strictly enforces No Self-Approval and checks syntax, dangerous patterns, invariants, and contradictions.
 */
export function auditPatch(params: {
  patchId: string;
  reviewerChief: ChiefId;
  overrideDecision?: 'APPROVE' | 'VETO' | 'CHALLENGE';
  overrideObjection?: string;
  overrideContradictions?: string[];
}):
  | { ok: true; patch: CouncilPatchRecord; decision: PatchReviewDecision }
  | { ok: false; status: number; code: string; error: string } {
  const existing = getCouncilPatch(params.patchId);
  if (!existing) {
    return { ok: false, status: 404, code: 'PATCH_NOT_FOUND', error: `Patch '${params.patchId}' not found.` };
  }
  if (existing.authorChief === params.reviewerChief) {
    return {
      ok: false,
      status: 403,
      code: 'SELF_APPROVAL_PROHIBITED',
      error: `Self-approval prohibited: '${params.reviewerChief}' authored patch '${params.patchId}' and cannot review/approve it.`
    };
  }
  if (!['auditor-chief', 'root-chief'].includes(params.reviewerChief)) {
    return {
      ok: false,
      status: 403,
      code: 'CHIEF_SCOPE_DENIED',
      error: `Only 'auditor-chief' or 'root-chief' may issue formal patch review decisions (got '${params.reviewerChief}').`
    };
  }

  const stagedContents = reconstructStagedContents(existing);
  const contradictions: string[] = [...(params.overrideContradictions || [])];
  const praises: string[] = [];

  if (existing.rollbackNotes.trim().length < 10) {
    contradictions.push('Rollback notes are too brief (< 10 chars) to guarantee reversible recovery.');
  } else {
    praises.push(`Explicit rollback snapshots captured for ${existing.rollbackSnapshots.length} file(s).`);
  }

  if (existing.diffSummary.totalLinesAdded + existing.diffSummary.totalLinesRemoved <= 60) {
    praises.push(
      `Minimal scoped diff (+${existing.diffSummary.totalLinesAdded}/-${existing.diffSummary.totalLinesRemoved} lines).`
    );
  }

  // Static syntax + security scan on staged content
  for (const [relFile, content] of stagedContents.entries()) {
    const syntaxCheck = validateAstSyntax(relFile, content);
    if (!syntaxCheck.ok) {
      contradictions.push(syntaxCheck.error || `Syntax error in ${relFile}`);
    }

    for (const pat of DANGEROUS_ADDED_PATTERNS) {
      if (pat.regex.test(content)) {
        contradictions.push(`Security hazard in '${relFile}': ${pat.name}.`);
      }
    }

    if (relFile === 'src/server/chiefEngineerRegistry.ts') {
      const actionEntries = (content.match(/id:\s*'[a-z]+\./g) || []).length;
      if (actionEntries > 0 && actionEntries < 31) {
        contradictions.push('Invariant risk: CHIEF_ENGINEER_CONTROL_ACTIONS appears altered below baseline count.');
      }
    }
  }

  let decisionKind: 'APPROVE' | 'VETO' | 'CHALLENGE' = params.overrideDecision || 'APPROVE';
  let objection: string | null = params.overrideObjection ? redactSensitiveString(params.overrideObjection).sanitized : null;

  if (contradictions.length > 0 && !params.overrideDecision) {
    decisionKind = 'VETO';
    objection = contradictions.join(' | ');
  } else if (decisionKind === 'VETO' && !objection) {
    objection = contradictions[0] || 'Auditor Chief vetoed patch due to unresolved risk or missing proof.';
  }

  const now = new Date().toISOString();
  const decision: PatchReviewDecision = {
    reviewId: `crev-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    reviewerChief: params.reviewerChief,
    decision: decisionKind,
    contradictions,
    objection,
    praises,
    evidenceSummary:
      decisionKind === 'APPROVE'
        ? `Inspected ${existing.targetFiles.length} file(s), AST/syntax clean, zero security contradictions.`
        : `Identified ${contradictions.length} contradiction(s): ${objection || 'vetoed'}`,
    reviewedAt: now
  };

  const nextStatus: CouncilPatchStatus =
    decisionKind === 'VETO'
      ? 'VETOED'
      : decisionKind === 'APPROVE' && params.reviewerChief === 'auditor-chief'
        ? 'AUDITED_APPROVED'
        : existing.status;

  const updatedPatch = withTransaction(db => {
    const updatedReviews = [...existing.reviewDecisions, decision];
    db.prepare(
      `UPDATE council_patches
       SET review_decisions_json = ?,
           status = ?,
           updated_at = ?
       WHERE patch_id = ?`
    ).run(JSON.stringify(updatedReviews), nextStatus, now, existing.patchId);
    const row = db.prepare('SELECT * FROM council_patches WHERE patch_id = ?').get(existing.patchId) as any;
    return rowToPatch(row);
  });

  try {
    appendJobEvidence({
      jobId: existing.taskId,
      actor: params.reviewerChief,
      action: `patch_review_${decisionKind.toLowerCase()}`,
      inputSummary: { patchId: existing.patchId, targetFiles: existing.targetFiles },
      outputSummary: decision.evidenceSummary,
      stateTransition: `${existing.status}->${nextStatus}`,
      errorDetails: decisionKind === 'VETO' ? objection : null
    });
    if (decisionKind === 'VETO') {
      saveDefect({
        defectId: `def-council-${existing.patchId}`,
        title: `Council Auditor VETO on ${existing.patchId}: ${(objection || 'Contradiction detected').slice(0, 110)}`,
        severity: 'HIGH',
        status: 'REPRODUCED',
        reproductionSteps: `Council task ${existing.taskId} attempted patch ${existing.patchId}; contradictions: ${contradictions.join(' | ')}`,
        affectedComponent: existing.targetFiles.join(', ') || 'council-patch',
        remediationNotes: objection || 'Blocked prior to disk promotion by Auditor Chief.'
      });
    }
  } catch {
    // non-fatal
  }

  emitCouncilEvent({
    type: 'patch_reviewed',
    taskId: existing.taskId,
    actorChief: params.reviewerChief,
    lane: 'debate',
    summary: `${params.reviewerChief} issued ${decisionKind} on ${existing.patchId}`,
    payload: { patchId: existing.patchId, decision: decisionKind, contradictions, praises, objection }
  });

  return { ok: true, patch: updatedPatch, decision };
}

export function appendPatchReviewDecision(params: {
  patchId: string;
  decision: PatchReviewDecision;
}):
  | { ok: true; patch: CouncilPatchRecord }
  | { ok: false; status: number; code: string; error: string } {
  const existing = getCouncilPatch(params.patchId);
  if (!existing) {
    return { ok: false, status: 404, code: 'PATCH_NOT_FOUND', error: `Patch '${params.patchId}' not found.` };
  }
  if (params.decision.reviewerChief === existing.authorChief) {
    return {
      ok: false,
      status: 403,
      code: 'SELF_APPROVAL_PROHIBITED',
      error: `Author '${existing.authorChief}' cannot submit review on its own patch.`
    };
  }
  const now = new Date().toISOString();
  const nextStatus: CouncilPatchStatus = params.decision.decision === 'VETO' ? 'VETOED' : existing.status;
  const updatedPatch = withTransaction(db => {
    const updatedReviews = [...existing.reviewDecisions, params.decision];
    db.prepare(
      `UPDATE council_patches
       SET review_decisions_json = ?,
           status = ?,
           updated_at = ?
       WHERE patch_id = ?`
    ).run(JSON.stringify(updatedReviews), nextStatus, now, existing.patchId);
    const row = db.prepare('SELECT * FROM council_patches WHERE patch_id = ?').get(existing.patchId) as any;
    return rowToPatch(row);
  });

  try {
    appendJobEvidence({
      jobId: existing.taskId,
      actor: params.decision.reviewerChief,
      action: `ai_auditor_${params.decision.decision.toLowerCase()}`,
      inputSummary: { patchId: existing.patchId, targetFiles: existing.targetFiles },
      outputSummary: params.decision.evidenceSummary,
      stateTransition: `${existing.status}->${nextStatus}`,
      errorDetails: params.decision.decision === 'VETO' ? params.decision.objection : null
    });
  } catch {
    // non-fatal
  }

  emitCouncilEvent({
    type: 'patch_reviewed',
    taskId: existing.taskId,
    actorChief: params.decision.reviewerChief,
    lane: 'debate',
    summary: `AI Auditor issued ${params.decision.decision} on ${existing.patchId}`,
    payload: {
      patchId: existing.patchId,
      decision: params.decision.decision,
      contradictions: params.decision.contradictions,
      praises: params.decision.praises,
      objection: params.decision.objection
    }
  });

  return { ok: true, patch: updatedPatch };
}

/**
 * Independent verification executed by Runner Chief.
 * Validates AST syntax, JSON validity, contract invariants, and optional workspace tsc check.
 */
export async function verifyPatch(params: {
  patchId: string;
  verifierChief: ChiefId;
  runTypecheck?: boolean;
  workspaceRoot?: string;
}): Promise<
  | { ok: true; patch: CouncilPatchRecord; verification: PatchVerificationResult }
  | { ok: false; status: number; code: string; error: string }
> {
  const existing = getCouncilPatch(params.patchId);
  if (!existing) {
    return { ok: false, status: 404, code: 'PATCH_NOT_FOUND', error: `Patch '${params.patchId}' not found.` };
  }
  if (params.verifierChief !== 'runner-chief') {
    return {
      ok: false,
      status: 403,
      code: 'CHIEF_SCOPE_DENIED',
      error: `Only 'runner-chief' may run verification checks (received '${params.verifierChief}').`
    };
  }
  if (params.verifierChief === existing.authorChief) {
    return {
      ok: false,
      status: 403,
      code: 'SELF_VERIFICATION_PROHIBITED',
      error: 'Runner Chief cannot verify a patch it authored.'
    };
  }

  const stagedContents = reconstructStagedContents(existing);
  const checks: PatchVerificationCheck[] = [];
  let allPassed = true;

  // Check 1: Staged AST / JSON parse verification across all files
  for (const [relFile, content] of stagedContents.entries()) {
    const t0 = Date.now();
    const res = validateAstSyntax(relFile, content);
    checks.push({
      checkName: `syntax-ast:${relFile}`,
      passed: res.ok,
      details: res.ok ? `Parsed '${relFile}' cleanly (${content.length} chars).` : res.error || 'Parse failed',
      durationMs: Math.max(1, Date.now() - t0)
    });
    if (!res.ok) allPassed = false;
  }

  // Check 2: Diff & rollback integrity proof
  {
    const t0 = Date.now();
    const hasAllSnaps = existing.targetFiles.every(f => existing.rollbackSnapshots.some(s => s.file === f));
    const hasSteps = existing.validationSteps.length > 0;
    const ok = hasAllSnaps && hasSteps;
    checks.push({
      checkName: 'patch-contract-integrity',
      passed: ok,
      details: ok
        ? `Verified rollback snapshots (${existing.rollbackSnapshots.length}) and validation steps (${existing.validationSteps.length}).`
        : 'Missing rollback snapshot or validation step.',
      durationMs: Math.max(1, Date.now() - t0)
    });
    if (!ok) allPassed = false;
  }

  // Check 3: Explicit forbidden pattern / invariant verification
  {
    const t0 = Date.now();
    const hazards: string[] = [];
    for (const [relFile, content] of stagedContents.entries()) {
      for (const pat of DANGEROUS_ADDED_PATTERNS) {
        if (pat.critical && pat.regex.test(content)) {
          hazards.push(`${relFile}: ${pat.name}`);
        }
      }
    }
    const ok = hazards.length === 0;
    checks.push({
      checkName: 'security-pattern-gate',
      passed: ok,
      details: ok ? 'No critical insecure constructs detected.' : `Blocked constructs: ${hazards.join('; ')}`,
      durationMs: Math.max(1, Date.now() - t0)
    });
    if (!ok) allPassed = false;
  }

  // Check 4: Optional real TypeScript workspace check (tsc --noEmit)
  if (params.runTypecheck) {
    const t0 = Date.now();
    const root = path.resolve(params.workspaceRoot || process.cwd());
    try {
      await execFileAsync('npx', ['tsc', '--noEmit'], {
        cwd: root,
        timeout: 45000,
        maxBuffer: 1024 * 1024
      });
      checks.push({
        checkName: 'workspace-tsc-noEmit',
        passed: true,
        details: 'npx tsc --noEmit passed with zero errors.',
        durationMs: Math.max(1, Date.now() - t0)
      });
    } catch (err: any) {
      allPassed = false;
      const out = String(err?.stdout || err?.stderr || err?.message || 'tsc failed').slice(0, 600);
      checks.push({
        checkName: 'workspace-tsc-noEmit',
        passed: false,
        details: redactSensitiveString(out).sanitized,
        durationMs: Math.max(1, Date.now() - t0)
      });
    }
  }

  const verifiedAt = new Date().toISOString();
  const verification: PatchVerificationResult = {
    verifierChief: params.verifierChief,
    passed: allPassed,
    checks,
    outputSummary: `${checks.filter(c => c.passed).length}/${checks.length} verification check(s) passed`,
    verifiedAt
  };

  const nextStatus: CouncilPatchStatus =
    existing.status === 'VETOED'
      ? 'VETOED'
      : allPassed
        ? 'VERIFIED'
        : 'VERIFICATION_FAILED';

  const updated = withTransaction(db => {
    db.prepare(
      `UPDATE council_patches
       SET verification_output_json = ?,
           status = ?,
           updated_at = ?
       WHERE patch_id = ?`
    ).run(JSON.stringify(verification), nextStatus, verifiedAt, existing.patchId);
    const row = db.prepare('SELECT * FROM council_patches WHERE patch_id = ?').get(existing.patchId) as any;
    return rowToPatch(row);
  });

  try {
    appendJobEvidence({
      jobId: existing.taskId,
      actor: params.verifierChief,
      action: allPassed ? 'patch_verified' : 'patch_verification_failed',
      inputSummary: { patchId: existing.patchId, checkCount: checks.length },
      outputSummary: verification.outputSummary,
      stateTransition: `${existing.status}->${nextStatus}`,
      errorDetails: allPassed ? null : checks.filter(c => !c.passed).map(c => c.details).join(' | '),
      verificationResult: deepRedactObject(verification)
    });
  } catch {
    // non-fatal
  }

  emitCouncilEvent({
    type: 'patch_verified',
    taskId: existing.taskId,
    actorChief: params.verifierChief,
    lane: 'test',
    summary: `${params.verifierChief} verification ${allPassed ? 'PASSED' : 'FAILED'}: ${verification.outputSummary}`,
    payload: { patchId: existing.patchId, passed: allPassed, checks }
  });

  return { ok: true, patch: updated, verification };
}

/**
 * Atomic, gate-checked apply & promote.
 * Enforces:
 *   task -> lease -> plan -> review -> patch -> verify -> evidence -> promote
 * Auto-rolls back immediately if post-write SHA-256 or syntax check fails.
 */
export function applyAndPromotePatch(params: {
  patchId: string;
  actorChief: ChiefId;
  operatorPrincipalId: string;
  operatorApproved?: boolean;
  workspaceRoot?: string;
}):
  | { ok: true; patch: CouncilPatchRecord; appliedFiles: string[] }
  | { ok: false; status: number; code: string; error: string } {
  const existing = getCouncilPatch(params.patchId);
  if (!existing) {
    return { ok: false, status: 404, code: 'PATCH_NOT_FOUND', error: `Patch '${params.patchId}' not found.` };
  }
  if (!['root-chief', 'builder-chief'].includes(params.actorChief)) {
    return {
      ok: false,
      status: 403,
      code: 'CHIEF_SCOPE_DENIED',
      error: `Chief '${params.actorChief}' cannot promote patches.`
    };
  }
  if (existing.status === 'PROMOTED') {
    return { ok: false, status: 409, code: 'ALREADY_PROMOTED', error: `Patch '${params.patchId}' was already promoted.` };
  }
  if (existing.status === 'ROLLED_BACK') {
    return { ok: false, status: 409, code: 'PATCH_ROLLED_BACK', error: `Patch '${params.patchId}' has already been rolled back.` };
  }

  // Gate 1: No unresolved veto and must have explicit independent Auditor approval
  const hasVeto = existing.reviewDecisions.some(r => r.decision === 'VETO');
  const hasAuditorApprove = existing.reviewDecisions.some(
    r => r.reviewerChief === 'auditor-chief' && r.decision === 'APPROVE' && r.reviewerChief !== existing.authorChief
  );
  if (hasVeto || existing.status === 'VETOED') {
    return {
      ok: false,
      status: 409,
      code: 'AUDITOR_VETO_ACTIVE',
      error: `Promotion blocked: patch '${params.patchId}' has an active Auditor Chief VETO.`
    };
  }
  if (!hasAuditorApprove) {
    return {
      ok: false,
      status: 409,
      code: 'MISSING_INDEPENDENT_APPROVAL',
      error: `Promotion blocked: independent Auditor Chief APPROVE review is required before apply.`
    };
  }

  // Gate 2: Must have passing Runner Chief verification
  if (!existing.verificationOutput || !existing.verificationOutput.passed) {
    return {
      ok: false,
      status: 409,
      code: 'MISSING_PASSING_VERIFICATION',
      error: `Promotion blocked: Runner Chief verification has not passed.`
    };
  }

  // Gate 3: High-risk escalation gate requires explicit operator approval
  if (existing.highRisk && !params.operatorApproved) {
    return {
      ok: false,
      status: 403,
      code: 'HIGH_RISK_OPERATOR_APPROVAL_REQUIRED',
      error: `High-risk patch (${existing.riskReasons.join('; ')}) requires explicit operator approval to promote.`
    };
  }

  // Gate 4: Task lease / block check
  const db = getDb();
  const taskRow = db.prepare('SELECT * FROM council_tasks WHERE task_id = ?').get(existing.taskId) as any;
  if (taskRow) {
    if (taskRow.state === 'blocked' || taskRow.state === 'cancelled') {
      return {
        ok: false,
        status: 409,
        code: 'TASK_BLOCKED_OR_CANCELLED',
        error: `Promotion blocked: parent task '${existing.taskId}' is '${taskRow.state}'.`
      };
    }
    if (taskRow.lease_expires_at && Date.parse(String(taskRow.lease_expires_at)) <= Date.now()) {
      return {
        ok: false,
        status: 409,
        code: 'LEASE_EXPIRED',
        error: `Promotion blocked: task lease expired at ${taskRow.lease_expires_at}. Recovery Chief must reclaim/resume first.`
      };
    }
  }

  const workspaceRoot = path.resolve(params.workspaceRoot || process.cwd());
  const stagedContents = reconstructStagedContents(existing);

  // Gate 5: Pre-apply path containment + fresh pre-write disk base check
  const writePlan: Array<{ relFile: string; resolvedPath: string; content: string; snap: PatchRollbackSnapshot }> = [];
  for (const snap of existing.rollbackSnapshots) {
    const guard = resolveContainedWorkspacePath(workspaceRoot, snap.file, { allowMissingLeaf: true });
    if (!guard.ok) {
      return { ok: false, status: 403, code: guard.code, error: guard.error };
    }
    if (isCouncilProtectedPath(guard.normalizedRelPath)) {
      return { ok: false, status: 403, code: 'PROTECTED_CONTROL_PATH_BLOCKED', error: `Protected path blocked: ${guard.normalizedRelPath}` };
    }

    const existsNow = fs.existsSync(guard.resolvedPath);
    if (snap.existedBefore) {
      if (!existsNow) {
        return {
          ok: false,
          status: 409,
          code: 'STALE_BASE_CONFLICT',
          error: `Stale base conflict: '${snap.file}' existed at compile time but is now missing.`
        };
      }
      const currentDiskHash = sha256(fs.readFileSync(guard.resolvedPath, 'utf8'));
      if (snap.beforeSha256 && currentDiskHash !== snap.beforeSha256) {
        return {
          ok: false,
          status: 409,
          code: 'STALE_BASE_CONFLICT',
          error: `Stale base conflict: '${snap.file}' was modified outside this patch compiler since compilation.`
        };
      }
    } else if (existsNow) {
      return {
        ok: false,
        status: 409,
        code: 'STALE_BASE_CONFLICT',
        error: `Stale base conflict: '${snap.file}' did not exist at compile time but now exists on disk.`
      };
    }

    const content = stagedContents.get(snap.file);
    if (content === undefined) {
      return { ok: false, status: 500, code: 'INTERNAL_PATCH_STATE', error: `Missing staged content for '${snap.file}'.` };
    }
    writePlan.push({ relFile: snap.file, resolvedPath: guard.resolvedPath, content, snap });
  }

  // Apply files atomically and verify post-write digest + syntax
  const writtenFiles: string[] = [];
  try {
    for (const item of writePlan) {
      fs.mkdirSync(path.dirname(item.resolvedPath), { recursive: true });
      fs.writeFileSync(item.resolvedPath, item.content, 'utf8');
      writtenFiles.push(item.relFile);

      const postHash = sha256(fs.readFileSync(item.resolvedPath, 'utf8'));
      if (postHash !== item.snap.afterSha256) {
        throw new Error(`Post-write digest mismatch for ${item.relFile}`);
      }
      const syntax = validateAstSyntax(item.relFile, item.content);
      if (!syntax.ok) {
        throw new Error(syntax.error || `Post-write syntax failure in ${item.relFile}`);
      }
    }
  } catch (applyErr: any) {
    // Immediate automatic rollback on any write/verification failure
    rollbackPatch({
      patchId: existing.patchId,
      actorChief: 'recovery-chief',
      reason: `Automatic post-apply rollback: ${applyErr?.message || String(applyErr)}`,
      workspaceRoot
    });
    return {
      ok: false,
      status: 500,
      code: 'APPLY_VERIFICATION_FAILED_ROLLED_BACK',
      error: `Post-write check failed and workspace was rolled back: ${applyErr?.message || String(applyErr)}`
    };
  }

  const now = new Date().toISOString();
  const promotedPatch = withTransaction(dbConn => {
    dbConn.prepare(
      `UPDATE council_patches
       SET status = 'PROMOTED',
           promoted_at = ?,
           updated_at = ?
       WHERE patch_id = ?`
    ).run(now, now, existing.patchId);
    const row = dbConn.prepare('SELECT * FROM council_patches WHERE patch_id = ?').get(existing.patchId) as any;
    return rowToPatch(row);
  });

  try {
    appendJobEvidence({
      jobId: existing.taskId,
      actor: `${params.actorChief} (${params.operatorPrincipalId})`,
      action: 'patch_promoted',
      inputSummary: { patchId: existing.patchId, appliedFiles: writtenFiles },
      outputSummary: `Atomically applied & promoted ${writtenFiles.length} file(s) with SHA-256 & AST proof`,
      stateTransition: `${existing.status}->PROMOTED`,
      verificationResult: existing.verificationOutput
    });

    createJobCheckpoint({
      jobId: existing.taskId,
      stepIndex: 6,
      stepName: 'patch_promoted',
      actor: params.actorChief,
      stateSnapshot: { patchId: existing.patchId, status: 'PROMOTED', appliedFiles: writtenFiles },
      partialOutputs: { diffSummary: existing.diffSummary },
      recoveryNotes: `Promoted cleanly; rollback snapshots preserved in patch '${existing.patchId}'.`
    });

    verifyAndCompleteJob({
      jobId: existing.taskId,
      actor: params.actorChief,
      workFinished: true,
      validationPassed: true,
      validationNotes: `Council patch '${existing.patchId}' promoted with Auditor approval + Runner verification.`,
      finalResult: {
        patchId: existing.patchId,
        appliedFiles: writtenFiles,
        promotedAt: now
      }
    });

    const manifestPayload = JSON.stringify({
      patchId: existing.patchId,
      taskId: existing.taskId,
      reason: existing.reason,
      appliedFiles: writtenFiles,
      files: existing.diffSummary.files.map(f => ({ file: f.file, afterSha256: f.afterSha256 }))
    });
    const manifestSha = sha256(manifestPayload);
    saveArtifact({
      artifactId: `art-council-${existing.patchId}`,
      name: `Council Promotion ${existing.patchId} (${writtenFiles.join(', ')})`,
      kind: 'EVIDENCE',
      contentHash: manifestSha,
      mimeType: 'application/json',
      sizeBytes: Buffer.byteLength(manifestPayload, 'utf8'),
      tags: ['council', 'patch-promoted', ...writtenFiles],
      storagePath: writtenFiles[0] || null,
      metadata: {
        taskId: existing.taskId,
        patchId: existing.patchId,
        actorChief: params.actorChief,
        operatorPrincipalId: params.operatorPrincipalId
      }
    });
    recordEvidenceRun({
      suiteName: `council-verify:${existing.patchId}`,
      runId: existing.taskId,
      passed: true,
      durationMs: (existing.verificationOutput?.checks || []).reduce((s, c) => s + Number(c.durationMs || 0), 0),
      gitSha: manifestSha.slice(0, 12),
      manifestHash: manifestSha,
      signerId: params.actorChief,
      details: {
        appliedFiles: writtenFiles,
        checks: existing.verificationOutput?.checks || []
      }
    });
  } catch {
    // non-fatal if standalone without durable_jobs row
  }

  const fileHashes: Record<string, string> = {};
  for (const item of writePlan) {
    fileHashes[item.relFile] = item.snap.afterSha256;
  }
  recordPatchPromotionPreview({
    taskId: existing.taskId,
    patchId: existing.patchId,
    appliedFiles: writtenFiles,
    fileHashes,
    actorChief: params.actorChief,
    workspaceRoot
  });

  return { ok: true, patch: promotedPatch, appliedFiles: writtenFiles };
}

/**
 * Deterministic rollback restoring pre-patch file bytes or removing newly created files.
 */
export function rollbackPatch(params: {
  patchId: string;
  actorChief: ChiefId;
  reason?: string;
  workspaceRoot?: string;
}):
  | { ok: true; patch: CouncilPatchRecord; restoredFiles: string[] }
  | { ok: false; status: number; code: string; error: string } {
  const existing = getCouncilPatch(params.patchId);
  if (!existing) {
    return { ok: false, status: 404, code: 'PATCH_NOT_FOUND', error: `Patch '${params.patchId}' not found.` };
  }
  if (!['recovery-chief', 'root-chief', 'builder-chief'].includes(params.actorChief)) {
    return { ok: false, status: 403, code: 'CHIEF_SCOPE_DENIED', error: `Chief '${params.actorChief}' cannot execute rollback.` };
  }
  if (existing.status === 'ROLLED_BACK') {
    return { ok: true, patch: existing, restoredFiles: [] };
  }

  const workspaceRoot = path.resolve(params.workspaceRoot || process.cwd());
  const restoredFiles: string[] = [];

  for (const snap of existing.rollbackSnapshots) {
    const guard = resolveContainedWorkspacePath(workspaceRoot, snap.file, { allowMissingLeaf: true });
    if (!guard.ok) {
      return { ok: false, status: 403, code: guard.code, error: guard.error };
    }
    if (!snap.existedBefore) {
      if (fs.existsSync(guard.resolvedPath)) {
        fs.unlinkSync(guard.resolvedPath);
      }
      restoredFiles.push(`${snap.file} (removed created file)`);
    } else if (snap.originalContent !== null) {
      fs.mkdirSync(path.dirname(guard.resolvedPath), { recursive: true });
      fs.writeFileSync(guard.resolvedPath, snap.originalContent, 'utf8');
      const restoredHash = sha256(fs.readFileSync(guard.resolvedPath, 'utf8'));
      if (snap.beforeSha256 && restoredHash !== snap.beforeSha256) {
        return {
          ok: false,
          status: 500,
          code: 'ROLLBACK_DIGEST_MISMATCH',
          error: `Rollback SHA-256 verification failed for '${snap.file}'.`
        };
      }
      restoredFiles.push(snap.file);
    }
  }

  const now = new Date().toISOString();
  const reason = redactSensitiveString(params.reason || 'Rollback requested by Council/Operator').sanitized;

  const updated = withTransaction(db => {
    db.prepare(
      `UPDATE council_patches
       SET status = 'ROLLED_BACK',
           rolled_back_at = ?,
           updated_at = ?
       WHERE patch_id = ?`
    ).run(now, now, existing.patchId);
    const row = db.prepare('SELECT * FROM council_patches WHERE patch_id = ?').get(existing.patchId) as any;
    return rowToPatch(row);
  });

  try {
    appendJobEvidence({
      jobId: existing.taskId,
      actor: params.actorChief,
      action: 'rollback_executed',
      inputSummary: { patchId: existing.patchId, reason },
      outputSummary: `Restored workspace pre-patch state for ${restoredFiles.length} target(s)`,
      stateTransition: `${existing.status}->ROLLED_BACK`
    });
    saveDefect({
      defectId: `def-rollback-${existing.patchId}`,
      title: `Council Rollback ${existing.patchId}: ${reason.slice(0, 110)}`,
      severity: 'MEDIUM',
      status: 'FIXED',
      reproductionSteps: `Rolled back ${restoredFiles.join(', ')} for Council task ${existing.taskId}.`,
      affectedComponent: existing.targetFiles.join(', ') || 'council-patch',
      remediationNotes: `Pre-patch SHA-256 bytes restored by ${params.actorChief}.`
    });
  } catch {
    // non-fatal
  }

  const rollbackHashes: Record<string, string> = {};
  for (const snap of existing.rollbackSnapshots) {
    if (snap.existedBefore && snap.beforeSha256) rollbackHashes[snap.file] = snap.beforeSha256;
  }
  const touchedFiles = existing.rollbackSnapshots.map(s => s.file);
  recordPatchPromotionPreview({
    taskId: existing.taskId,
    patchId: existing.patchId,
    appliedFiles: touchedFiles,
    fileHashes: rollbackHashes,
    actorChief: params.actorChief,
    isRollback: true,
    workspaceRoot
  });
  emitCouncilEvent({
    type: 'patch_rolled_back',
    taskId: existing.taskId,
    actorChief: params.actorChief,
    lane: 'control',
    summary: `Rolled back ${existing.patchId}: ${restoredFiles.join(', ')}`,
    payload: { patchId: existing.patchId, restoredFiles }
  });

  return { ok: true, patch: updated, restoredFiles };
}
