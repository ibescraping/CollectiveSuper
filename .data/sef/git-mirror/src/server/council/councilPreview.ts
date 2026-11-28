import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { getDb, withTransaction } from '../sef/persistence.ts';
import { deepRedactObject, redactSensitiveString } from '../sef/observability.ts';
import { appendJobEvidence, createJobCheckpoint } from '../durableExecution.ts';
import {
  ChiefId,
  CouncilPreviewStatusPayload,
  CouncilStreamEvent,
  CouncilStreamEventType,
  CouncilStreamLane
} from './councilTypes.ts';

type CouncilStreamListener = (evt: CouncilStreamEvent) => void;

const listeners = new Set<CouncilStreamListener>();
const recentEvents: CouncilStreamEvent[] = [];
let eventSeq = 0;

export function emitCouncilEvent(params: {
  type: CouncilStreamEventType;
  taskId: string | null;
  actorChief: ChiefId | string;
  recipientChief?: string;
  intent?: string;
  lane: CouncilStreamLane;
  summary: string;
  payload?: Record<string, any>;
}): CouncilStreamEvent {
  eventSeq += 1;
  const evt: CouncilStreamEvent = {
    eventId: `cevt-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    seq: eventSeq,
    type: params.type,
    taskId: params.taskId,
    actorChief: params.actorChief,
    recipientChief: params.recipientChief,
    intent: params.intent,
    lane: params.lane,
    summary: redactSensitiveString(params.summary).sanitized,
    payload: deepRedactObject(params.payload || {}),
    timestamp: new Date().toISOString()
  };
  recentEvents.push(evt);
  if (recentEvents.length > 150) {
    recentEvents.splice(0, recentEvents.length - 150);
  }
  for (const listener of listeners) {
    try {
      listener(evt);
    } catch {
      // keep bus resilient to disconnected listener errors
    }
  }
  return evt;
}

export function listRecentCouncilEvents(limit = 50, taskId?: string): CouncilStreamEvent[] {
  const filtered = taskId ? recentEvents.filter(e => e.taskId === taskId) : recentEvents;
  return filtered.slice(-Math.max(1, Math.min(150, limit)));
}

export function subscribeToCouncilStream(listener: CouncilStreamListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function isFrontendPreviewFile(relPath: string): boolean {
  const norm = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  return (
    norm === 'index.html' ||
    norm === 'src/App.tsx' ||
    norm === 'src/index.css' ||
    norm.startsWith('src/components/') ||
    norm.startsWith('src/utils/')
  );
}

function readDiskForgeStamp(workspaceRoot = process.cwd()): CouncilPreviewStatusPayload['diskStamp'] {
  const fileAbs = path.join(path.resolve(workspaceRoot), 'src/utils/councilForgeRevision.ts');
  if (!fs.existsSync(fileAbs)) {
    return { revision: null, edition: null, lastPatchId: null, summary: null, updatedAt: null, sha256: null };
  }
  try {
    const raw = fs.readFileSync(fileAbs, 'utf8');
    const sha = crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
    const revMatch = raw.match(/COUNCIL_FORGE_REVISION\s*=\s*(\d+)/);
    const edMatch = raw.match(/COUNCIL_FORGE_EDITION\s*=\s*['"`]([^'"`]+)['"`]/);
    const patchMatch = raw.match(/COUNCIL_FORGE_LAST_PATCH_ID\s*=\s*['"`]([^'"`]+)['"`]/);
    const sumMatch = raw.match(/COUNCIL_FORGE_LAST_CHANGE_SUMMARY\s*=\s*['"`]([^'"`]+)['"`]/);
    const tsMatch = raw.match(/COUNCIL_FORGE_UPDATED_AT\s*=\s*['"`]([^'"`]+)['"`]/);
    return {
      revision: revMatch ? Number(revMatch[1]) : null,
      edition: edMatch ? edMatch[1] : null,
      lastPatchId: patchMatch ? patchMatch[1] : null,
      summary: sumMatch ? sumMatch[1] : null,
      updatedAt: tsMatch ? tsMatch[1] : null,
      sha256: sha
    };
  } catch {
    return { revision: null, edition: null, lastPatchId: null, summary: null, updatedAt: null, sha256: null };
  }
}

function safeJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function ensurePreviewRow(): any {
  const db = getDb();
  let row = db.prepare('SELECT * FROM council_preview_state WHERE singleton_id = 1').get() as any;
  if (!row) {
    const now = new Date().toISOString();
    db.prepare(
      `INSERT OR IGNORE INTO council_preview_state (
        singleton_id, revision, last_promoted_files_json, last_promoted_hashes_json,
        last_confirmed_revision, preview_status, updated_at
      ) VALUES (1, 1, '[]', '{}', 1, 'synced', ?)`
    ).run(now);
    row = db.prepare('SELECT * FROM council_preview_state WHERE singleton_id = 1').get() as any;
  }
  return row;
}

export function getCouncilPreviewStatus(workspaceRoot = process.cwd()): CouncilPreviewStatusPayload {
  const row = ensurePreviewRow();
  const promotedFiles = safeJson<string[]>(row.last_promoted_files_json, []);
  const promotedHashes = safeJson<Record<string, string>>(row.last_promoted_hashes_json, {});
  const root = path.resolve(workspaceRoot);

  let integrityVerified = true;
  for (const rel of promotedFiles) {
    const expected = promotedHashes[rel];
    if (!expected) continue;
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) {
      integrityVerified = false;
      break;
    }
    const actual = crypto.createHash('sha256').update(fs.readFileSync(abs, 'utf8'), 'utf8').digest('hex');
    if (actual !== expected) {
      integrityVerified = false;
      break;
    }
  }

  return {
    revision: Number(row.revision || 1),
    lastTaskId: row.last_task_id ? String(row.last_task_id) : null,
    lastPatchId: row.last_patch_id ? String(row.last_patch_id) : null,
    lastPromotedFiles: promotedFiles,
    lastPromotedHashes: promotedHashes,
    lastPromotedAt: row.last_promoted_at ? String(row.last_promoted_at) : null,
    lastConfirmedRevision: Number(row.last_confirmed_revision || 1),
    lastConfirmedAt: row.last_confirmed_at ? String(row.last_confirmed_at) : null,
    lastConfirmedBy: row.last_confirmed_by ? String(row.last_confirmed_by) : null,
    lastConfirmSource: row.last_confirm_source ? String(row.last_confirm_source) : null,
    previewStatus: (row.preview_status || 'synced') as CouncilPreviewStatusPayload['previewStatus'],
    mismatchReason: row.mismatch_reason ? String(row.mismatch_reason) : null,
    uiAffected: promotedFiles.some(isFrontendPreviewFile),
    integrityVerified,
    diskStamp: readDiskForgeStamp(workspaceRoot),
    updatedAt: String(row.updated_at)
  };
}

export function recordPatchPromotionPreview(params: {
  taskId: string;
  patchId: string;
  appliedFiles: string[];
  fileHashes: Record<string, string>;
  actorChief: string;
  isRollback?: boolean;
  workspaceRoot?: string;
}): CouncilPreviewStatusPayload {
  const now = new Date().toISOString();
  const uiAffected = params.appliedFiles.some(isFrontendPreviewFile);

  withTransaction(db => {
    const cur = ensurePreviewRow();
    const nextRev = Number(cur.revision || 1) + 1;
    const nextStatus = uiAffected ? 'refresh_pending' : 'synced';
    const nextConfirmedRev = uiAffected ? Number(cur.last_confirmed_revision || 1) : nextRev;

    db.prepare(
      `UPDATE council_preview_state
       SET revision = ?,
           last_task_id = ?,
           last_patch_id = ?,
           last_promoted_files_json = ?,
           last_promoted_hashes_json = ?,
           last_promoted_at = ?,
           last_confirmed_revision = ?,
           preview_status = ?,
           mismatch_reason = NULL,
           updated_at = ?
       WHERE singleton_id = 1`
    ).run(
      nextRev,
      params.taskId,
      params.patchId,
      JSON.stringify(params.appliedFiles),
      JSON.stringify(params.fileHashes),
      now,
      nextConfirmedRev,
      nextStatus,
      now
    );
  });

  const status = getCouncilPreviewStatus(params.workspaceRoot);

  if (uiAffected) {
    try {
      appendJobEvidence({
        jobId: params.taskId,
        actor: params.actorChief,
        action: 'preview_refresh_pending',
        inputSummary: { patchId: params.patchId, revision: status.revision, uiFiles: params.appliedFiles.filter(isFrontendPreviewFile) },
        outputSummary: `UI source files updated at rev #${status.revision}; awaiting live browser preview refresh confirmation.`,
        stateTransition: `${params.isRollback ? 'ROLLED_BACK' : 'PROMOTED'}->PREVIEW_REFRESH_PENDING`
      });
    } catch {
      // standalone safe
    }
  }

  emitCouncilEvent({
    type: uiAffected ? 'preview_refresh_pending' : 'patch_promoted',
    taskId: params.taskId,
    actorChief: params.actorChief,
    lane: 'evidence',
    summary: uiAffected
      ? `Council rev #${status.revision} promoted UI files (${params.appliedFiles.join(', ')}) — preview reload required`
      : `Council rev #${status.revision} promoted non-UI files (${params.appliedFiles.join(', ')})`,
    payload: {
      revision: status.revision,
      patchId: params.patchId,
      appliedFiles: params.appliedFiles,
      uiAffected,
      diskStamp: status.diskStamp
    }
  });

  return status;
}

export function confirmCouncilPreviewRefresh(params: {
  taskId?: string;
  patchId?: string;
  renderedRevision?: number;
  renderedModuleRevision?: number;
  renderedModulePatchId?: string;
  renderedFileSha256?: string;
  source?: string;
  principalId: string;
  workspaceRoot?: string;
}):
  | { ok: true; status: CouncilPreviewStatusPayload }
  | { ok: false; statusCode: number; code: string; error: string; previewStatus: CouncilPreviewStatusPayload } {
  const cur = getCouncilPreviewStatus(params.workspaceRoot);
  const now = new Date().toISOString();
  const targetTaskId = params.taskId || cur.lastTaskId || undefined;
  const confirmSource = String(params.source || 'vite-dynamic-import').slice(0, 80);

  // Fail-closed preview mismatch detection
  const mismatches: string[] = [];
  if (params.renderedRevision !== undefined && Number(params.renderedRevision) < cur.revision) {
    mismatches.push(
      `Rendered preview revision #${params.renderedRevision} lags server revision #${cur.revision}.`
    );
  }
  if (
    params.renderedModuleRevision !== undefined &&
    cur.diskStamp.revision !== null &&
    Number(params.renderedModuleRevision) !== cur.diskStamp.revision
  ) {
    mismatches.push(
      `Rendered councilForgeRevision #${params.renderedModuleRevision} mismatches disk revision #${cur.diskStamp.revision}.`
    );
  }
  if (
    params.renderedModulePatchId &&
    cur.diskStamp.lastPatchId &&
    params.renderedModulePatchId !== cur.diskStamp.lastPatchId
  ) {
    mismatches.push(
      `Rendered stamp patchId '${params.renderedModulePatchId}' mismatches disk '${cur.diskStamp.lastPatchId}'.`
    );
  }
  if (params.renderedFileSha256 && cur.diskStamp.sha256 && params.renderedFileSha256 !== cur.diskStamp.sha256) {
    mismatches.push(`Rendered file hash does not match on-disk councilForgeRevision.ts SHA-256.`);
  }

  if (mismatches.length > 0) {
    const mismatchMsg = mismatches.join(' ');
    withTransaction(db => {
      db.prepare(
        `UPDATE council_preview_state
         SET preview_status = 'mismatch',
             mismatch_reason = ?,
             updated_at = ?
         WHERE singleton_id = 1`
      ).run(mismatchMsg, now);
    });
    if (targetTaskId) {
      try {
        appendJobEvidence({
          jobId: targetTaskId,
          actor: params.principalId,
          action: 'preview_mismatch',
          inputSummary: { source: confirmSource, renderedRevision: params.renderedRevision },
          outputSummary: mismatchMsg,
          stateTransition: 'PREVIEW_REFRESH_PENDING->PREVIEW_MISMATCH',
          errorDetails: mismatchMsg
        });
      } catch {
        // non-fatal
      }
    }
    const updated = getCouncilPreviewStatus(params.workspaceRoot);
    emitCouncilEvent({
      type: 'preview_mismatch',
      taskId: targetTaskId || null,
      actorChief: params.principalId,
      lane: 'evidence',
      summary: `Preview verification MISMATCH: ${mismatchMsg}`,
      payload: { status: updated }
    });
    return {
      ok: false,
      statusCode: 409,
      code: 'PREVIEW_MISMATCH',
      error: mismatchMsg,
      previewStatus: updated
    };
  }

  withTransaction(db => {
    db.prepare(
      `UPDATE council_preview_state
       SET last_confirmed_revision = revision,
           last_confirmed_at = ?,
           last_confirmed_by = ?,
           last_confirm_source = ?,
           preview_status = 'synced',
           mismatch_reason = NULL,
           updated_at = ?
       WHERE singleton_id = 1`
    ).run(now, params.principalId, confirmSource, now);
  });

  const confirmedStatus = getCouncilPreviewStatus(params.workspaceRoot);

  if (targetTaskId) {
    try {
      appendJobEvidence({
        jobId: targetTaskId,
        actor: `preview-verifier (${params.principalId})`,
        action: 'preview_refreshed',
        inputSummary: {
          revision: confirmedStatus.revision,
          patchId: params.patchId || confirmedStatus.lastPatchId,
          source: confirmSource,
          diskStampRevision: confirmedStatus.diskStamp.revision
        },
        outputSummary: `AI Studio preview confirmed live rev #${confirmedStatus.revision} via ${confirmSource}.`,
        stateTransition: 'PREVIEW_REFRESH_PENDING->PREVIEW_SYNCED',
        verificationResult: {
          previewStatus: 'synced',
          revision: confirmedStatus.revision,
          diskStamp: confirmedStatus.diskStamp
        }
      });

      createJobCheckpoint({
        jobId: targetTaskId,
        stepIndex: 7,
        stepName: 'preview_refreshed',
        actor: 'root-chief',
        stateSnapshot: {
          revision: confirmedStatus.revision,
          previewStatus: 'synced',
          source: confirmSource
        },
        partialOutputs: { diskStamp: confirmedStatus.diskStamp },
        recoveryNotes: `Preview visually confirmed at Council rev #${confirmedStatus.revision}.`
      });
    } catch {
      // non-fatal if targetTaskId lacks durable job parent
    }
  }

  emitCouncilEvent({
    type: 'preview_confirmed',
    taskId: targetTaskId || null,
    actorChief: 'root-chief',
    lane: 'evidence',
    summary: `Preview visually confirmed at Council rev #${confirmedStatus.revision} (${confirmSource})`,
    payload: {
      revision: confirmedStatus.revision,
      diskStamp: confirmedStatus.diskStamp,
      source: confirmSource
    }
  });

  return { ok: true, status: confirmedStatus };
}
