import crypto from 'crypto';
import { getDb, withTransaction } from './persistence.ts';

export type LineageItemType = 'capability' | 'workflow' | 'request' | 'repair' | 'lesson';
export type LineageStatus = 'active' | 'deprecated' | 'quarantined' | 'retired' | 'promoted' | 'failed' | 'repaired';
export type LessonStatus = 'retained' | 'quarantined' | 'demoted';

export interface GlobalEvidenceRecord {
  evidenceId: string;
  seq: number;
  timestamp: string;
  actor: string;
  sourceComponent: string;
  targetObject: string;
  action: string;
  beforeState?: string;
  afterState?: string;
  decision?: string;
  result: string;
  failureReason?: string;
  missionId?: string;
  capabilityId?: string;
  workflowId?: string;
  payloadSha256: string;
  details: any;
}

export interface LineageNodeRecord {
  itemId: string;
  itemType: LineageItemType;
  version: number;
  parentIds: string[];
  childIds: string[];
  status: LineageStatus;
  evidenceRefs: string[];
  compatibilityNotes?: string;
  rollbackRef?: string;
  retirementReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdaptiveLessonRecord {
  lessonId: string;
  category: string;
  procedureSummary: string;
  outcome: 'success' | 'failure';
  context: any;
  usefulRepairs: string[];
  routingOutcomes: string[];
  usefulnessScore: number;
  status: LessonStatus;
  usageCount: number;
  lastUsedAt: string;
  createdAt: string;
  updatedAt: string;
}

function computeSha256(data: any): string {
  return crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex');
}

export function recordGlobalEvidence(input: {
  actor: string;
  sourceComponent: string;
  targetObject: string;
  action: string;
  beforeState?: string;
  afterState?: string;
  decision?: string;
  result: string;
  failureReason?: string;
  missionId?: string;
  capabilityId?: string;
  workflowId?: string;
  details?: any;
}): GlobalEvidenceRecord {
  return withTransaction(db => {
    const seqRow = db
      .prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM global_evidence_ledger')
      .get() as { max_seq: number };
    const seq = Number(seqRow?.max_seq || 0) + 1;
    const evidenceId = `ev-glob-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`;
    const timestamp = new Date().toISOString();
    const details = input.details || {};
    const payloadSha256 = computeSha256({
      evidenceId,
      seq,
      timestamp,
      actor: input.actor,
      sourceComponent: input.sourceComponent,
      targetObject: input.targetObject,
      action: input.action,
      result: input.result,
      details
    });

    db.prepare(`
      INSERT INTO global_evidence_ledger (
        evidence_id, seq, timestamp, actor, source_component, target_object,
        action, before_state, after_state, decision, result, failure_reason,
        mission_id, capability_id, workflow_id, payload_sha256, details_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      evidenceId,
      seq,
      timestamp,
      input.actor,
      input.sourceComponent,
      input.targetObject,
      input.action,
      input.beforeState || null,
      input.afterState || null,
      input.decision || null,
      input.result,
      input.failureReason || null,
      input.missionId || null,
      input.capabilityId || null,
      input.workflowId || null,
      payloadSha256,
      JSON.stringify(details)
    );

    return {
      evidenceId,
      seq,
      timestamp,
      actor: input.actor,
      sourceComponent: input.sourceComponent,
      targetObject: input.targetObject,
      action: input.action,
      beforeState: input.beforeState,
      afterState: input.afterState,
      decision: input.decision,
      result: input.result,
      failureReason: input.failureReason,
      missionId: input.missionId,
      capabilityId: input.capabilityId,
      workflowId: input.workflowId,
      payloadSha256,
      details
    };
  });
}

export function listGlobalEvidence(filter?: {
  missionId?: string;
  capabilityId?: string;
  workflowId?: string;
  actor?: string;
  result?: string;
  action?: string;
  limit?: number;
}): GlobalEvidenceRecord[] {
  const db = getDb();
  let sql = 'SELECT * FROM global_evidence_ledger WHERE 1=1';
  const params: any[] = [];

  if (filter?.missionId) {
    sql += ' AND mission_id = ?';
    params.push(filter.missionId);
  }
  if (filter?.capabilityId) {
    sql += ' AND capability_id = ?';
    params.push(filter.capabilityId);
  }
  if (filter?.workflowId) {
    sql += ' AND workflow_id = ?';
    params.push(filter.workflowId);
  }
  if (filter?.actor) {
    sql += ' AND actor = ?';
    params.push(filter.actor);
  }
  if (filter?.result) {
    sql += ' AND result = ?';
    params.push(filter.result);
  }
  if (filter?.action) {
    sql += ' AND action = ?';
    params.push(filter.action);
  }

  sql += ' ORDER BY seq DESC LIMIT ?';
  params.push(filter?.limit || 200);

  const rows = db.prepare(sql).all(...params) as any[];
  return rows.map(r => ({
    evidenceId: r.evidence_id,
    seq: r.seq,
    timestamp: r.timestamp,
    actor: r.actor,
    sourceComponent: r.source_component,
    targetObject: r.target_object,
    action: r.action,
    beforeState: r.before_state || undefined,
    afterState: r.after_state || undefined,
    decision: r.decision || undefined,
    result: r.result,
    failureReason: r.failure_reason || undefined,
    missionId: r.mission_id || undefined,
    capabilityId: r.capability_id || undefined,
    workflowId: r.workflow_id || undefined,
    payloadSha256: r.payload_sha256,
    details: JSON.parse(r.details_json || '{}')
  }));
}

export function getGlobalEvidence(evidenceId: string): GlobalEvidenceRecord | null {
  const db = getDb();
  const r = db.prepare('SELECT * FROM global_evidence_ledger WHERE evidence_id = ?').get(evidenceId) as any;
  if (!r) return null;
  return {
    evidenceId: r.evidence_id,
    seq: r.seq,
    timestamp: r.timestamp,
    actor: r.actor,
    sourceComponent: r.source_component,
    targetObject: r.target_object,
    action: r.action,
    beforeState: r.before_state || undefined,
    afterState: r.after_state || undefined,
    decision: r.decision || undefined,
    result: r.result,
    failureReason: r.failure_reason || undefined,
    missionId: r.mission_id || undefined,
    capabilityId: r.capability_id || undefined,
    workflowId: r.workflow_id || undefined,
    payloadSha256: r.payload_sha256,
    details: JSON.parse(r.details_json || '{}')
  };
}

export function recordLineageNode(input: {
  itemId: string;
  itemType: LineageItemType;
  parentId?: string;
  status: LineageStatus;
  evidenceRef?: string;
  compatibilityNotes?: string;
  rollbackRef?: string;
  retirementReason?: string;
}): LineageNodeRecord {
  return withTransaction(db => {
    const existing = db.prepare('SELECT * FROM lineage_nodes WHERE item_id = ?').get(input.itemId) as any;
    const now = new Date().toISOString();

    if (existing) {
      const parentIds: string[] = JSON.parse(existing.parent_ids_json || '[]');
      if (input.parentId && !parentIds.includes(input.parentId)) {
        parentIds.push(input.parentId);
      }
      const evidenceRefs: string[] = JSON.parse(existing.evidence_refs_json || '[]');
      if (input.evidenceRef && !evidenceRefs.includes(input.evidenceRef)) {
        evidenceRefs.push(input.evidenceRef);
      }
      const newVersion = Number(existing.version || 1) + 1;

      db.prepare(`
        UPDATE lineage_nodes SET
          version = ?, parent_ids_json = ?, status = ?,
          evidence_refs_json = ?, compatibility_notes = COALESCE(?, compatibility_notes),
          rollback_ref = COALESCE(?, rollback_ref), retirement_reason = COALESCE(?, retirement_reason),
          updated_at = ?
        WHERE item_id = ?
      `).run(
        newVersion,
        JSON.stringify(parentIds),
        input.status,
        JSON.stringify(evidenceRefs),
        input.compatibilityNotes || null,
        input.rollbackRef || null,
        input.retirementReason || null,
        now,
        input.itemId
      );

      // If parentId provided, link childId on parent
      if (input.parentId) {
        const parentRow = db.prepare('SELECT child_ids_json FROM lineage_nodes WHERE item_id = ?').get(input.parentId) as any;
        if (parentRow) {
          const children: string[] = JSON.parse(parentRow.child_ids_json || '[]');
          if (!children.includes(input.itemId)) {
            children.push(input.itemId);
            db.prepare('UPDATE lineage_nodes SET child_ids_json = ?, updated_at = ? WHERE item_id = ?').run(
              JSON.stringify(children),
              now,
              input.parentId
            );
          }
        }
      }

      return {
        itemId: input.itemId,
        itemType: existing.item_type,
        version: newVersion,
        parentIds,
        childIds: JSON.parse(existing.child_ids_json || '[]'),
        status: input.status,
        evidenceRefs,
        compatibilityNotes: input.compatibilityNotes || existing.compatibility_notes || undefined,
        rollbackRef: input.rollbackRef || existing.rollback_ref || undefined,
        retirementReason: input.retirementReason || existing.retirement_reason || undefined,
        createdAt: existing.created_at,
        updatedAt: now
      };
    } else {
      const parentIds = input.parentId ? [input.parentId] : [];
      const evidenceRefs = input.evidenceRef ? [input.evidenceRef] : [];

      db.prepare(`
        INSERT INTO lineage_nodes (
          item_id, item_type, version, parent_ids_json, child_ids_json,
          status, evidence_refs_json, compatibility_notes, rollback_ref,
          retirement_reason, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        input.itemId,
        input.itemType,
        1,
        JSON.stringify(parentIds),
        JSON.stringify([]),
        input.status,
        JSON.stringify(evidenceRefs),
        input.compatibilityNotes || null,
        input.rollbackRef || null,
        input.retirementReason || null,
        now,
        now
      );

      if (input.parentId) {
        const parentRow = db.prepare('SELECT child_ids_json FROM lineage_nodes WHERE item_id = ?').get(input.parentId) as any;
        if (parentRow) {
          const children: string[] = JSON.parse(parentRow.child_ids_json || '[]');
          if (!children.includes(input.itemId)) {
            children.push(input.itemId);
            db.prepare('UPDATE lineage_nodes SET child_ids_json = ?, updated_at = ? WHERE item_id = ?').run(
              JSON.stringify(children),
              now,
              input.parentId
            );
          }
        }
      }

      return {
        itemId: input.itemId,
        itemType: input.itemType,
        version: 1,
        parentIds,
        childIds: [],
        status: input.status,
        evidenceRefs,
        compatibilityNotes: input.compatibilityNotes,
        rollbackRef: input.rollbackRef,
        retirementReason: input.retirementReason,
        createdAt: now,
        updatedAt: now
      };
    }
  });
}

export function getLineageNode(itemId: string): LineageNodeRecord | null {
  const db = getDb();
  const r = db.prepare('SELECT * FROM lineage_nodes WHERE item_id = ?').get(itemId) as any;
  if (!r) return null;
  return {
    itemId: r.item_id,
    itemType: r.item_type,
    version: r.version,
    parentIds: JSON.parse(r.parent_ids_json || '[]'),
    childIds: JSON.parse(r.child_ids_json || '[]'),
    status: r.status,
    evidenceRefs: JSON.parse(r.evidence_refs_json || '[]'),
    compatibilityNotes: r.compatibility_notes || undefined,
    rollbackRef: r.rollback_ref || undefined,
    retirementReason: r.retirement_reason || undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}

export function listLineageGraph(): { nodes: LineageNodeRecord[]; edges: Array<{ from: string; to: string }> } {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM lineage_nodes ORDER BY updated_at DESC LIMIT 200').all() as any[];
  const nodes: LineageNodeRecord[] = rows.map(r => ({
    itemId: r.item_id,
    itemType: r.item_type,
    version: r.version,
    parentIds: JSON.parse(r.parent_ids_json || '[]'),
    childIds: JSON.parse(r.child_ids_json || '[]'),
    status: r.status,
    evidenceRefs: JSON.parse(r.evidence_refs_json || '[]'),
    compatibilityNotes: r.compatibility_notes || undefined,
    rollbackRef: r.rollback_ref || undefined,
    retirementReason: r.retirement_reason || undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  }));

  const edges: Array<{ from: string; to: string }> = [];
  for (const n of nodes) {
    for (const p of n.parentIds) {
      edges.push({ from: p, to: n.itemId });
    }
  }

  return { nodes, edges };
}

export function getLineageTrail(itemId: string): { path: LineageNodeRecord[] } {
  const visited = new Set<string>();
  const path: LineageNodeRecord[] = [];

  const traverse = (id: string) => {
    if (visited.has(id)) return;
    visited.add(id);
    const node = getLineageNode(id);
    if (!node) return;
    path.push(node);
    for (const pid of node.parentIds) {
      traverse(pid);
    }
    for (const cid of node.childIds) {
      traverse(cid);
    }
  };

  traverse(itemId);
  return { path };
}

export function recordAdaptiveLesson(input: {
  category: string;
  procedureSummary: string;
  outcome: 'success' | 'failure';
  context?: any;
  usefulRepairs?: string[];
  routingOutcomes?: string[];
  usefulnessScore?: number;
  actor: string;
}): AdaptiveLessonRecord {
  const lessonId = `les-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`;
  const now = new Date().toISOString();
  const usefulRepairs = input.usefulRepairs || [];
  const routingOutcomes = input.routingOutcomes || [];
  const usefulnessScore = input.usefulnessScore !== undefined ? input.usefulnessScore : input.outcome === 'success' ? 100.0 : 60.0;
  const status: LessonStatus = usefulnessScore >= 50.0 ? 'retained' : 'demoted';

  withTransaction(db => {
    db.prepare(`
      INSERT INTO adaptive_memory_lessons (
        lesson_id, category, procedure_summary, outcome, context_json,
        useful_repairs_json, routing_outcomes_json, usefulness_score,
        status, usage_count, last_used_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      lessonId,
      input.category,
      input.procedureSummary,
      input.outcome,
      JSON.stringify(input.context || {}),
      JSON.stringify(usefulRepairs),
      JSON.stringify(routingOutcomes),
      usefulnessScore,
      status,
      1,
      now,
      now,
      now
    );
  });

  recordGlobalEvidence({
    actor: input.actor,
    sourceComponent: 'adaptive-memory',
    targetObject: lessonId,
    action: 'LESSON_RECORDED',
    result: 'SUCCESS',
    decision: `Recorded ${input.outcome} lesson in category ${input.category}`,
    details: { procedureSummary: input.procedureSummary, usefulnessScore, status }
  });

  return {
    lessonId,
    category: input.category,
    procedureSummary: input.procedureSummary,
    outcome: input.outcome,
    context: input.context || {},
    usefulRepairs,
    routingOutcomes,
    usefulnessScore,
    status,
    usageCount: 1,
    lastUsedAt: now,
    createdAt: now,
    updatedAt: now
  };
}

export function listAdaptiveLessons(filter?: {
  category?: string;
  status?: LessonStatus;
  outcome?: 'success' | 'failure';
}): AdaptiveLessonRecord[] {
  const db = getDb();
  let sql = 'SELECT * FROM adaptive_memory_lessons WHERE 1=1';
  const params: any[] = [];

  if (filter?.category) {
    sql += ' AND category = ?';
    params.push(filter.category);
  }
  if (filter?.status) {
    sql += ' AND status = ?';
    params.push(filter.status);
  }
  if (filter?.outcome) {
    sql += ' AND outcome = ?';
    params.push(filter.outcome);
  }

  sql += ' ORDER BY usefulness_score DESC, usage_count DESC';
  const rows = db.prepare(sql).all(...params) as any[];
  return rows.map(r => ({
    lessonId: r.lesson_id,
    category: r.category,
    procedureSummary: r.procedure_summary,
    outcome: r.outcome,
    context: JSON.parse(r.context_json || '{}'),
    usefulRepairs: JSON.parse(r.useful_repairs_json || '[]'),
    routingOutcomes: JSON.parse(r.routing_outcomes_json || '[]'),
    usefulnessScore: r.usefulness_score,
    status: r.status,
    usageCount: r.usage_count,
    lastUsedAt: r.last_used_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  }));
}

export function updateLessonStatus(
  lessonId: string,
  newStatus: LessonStatus,
  actor: string,
  reason?: string
): { ok: boolean; lesson?: AdaptiveLessonRecord; error?: string } {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM adaptive_memory_lessons WHERE lesson_id = ?').get(lessonId) as any;
  if (!existing) {
    return { ok: false, error: 'Lesson not found' };
  }

  const now = new Date().toISOString();
  withTransaction(dbInst => {
    dbInst.prepare('UPDATE adaptive_memory_lessons SET status = ?, updated_at = ? WHERE lesson_id = ?').run(
      newStatus,
      now,
      lessonId
    );
  });

  recordGlobalEvidence({
    actor,
    sourceComponent: 'adaptive-memory',
    targetObject: lessonId,
    action: `LESSON_STATUS_${newStatus.toUpperCase()}`,
    beforeState: existing.status,
    afterState: newStatus,
    decision: reason || `Updated lesson status to ${newStatus}`,
    result: 'SUCCESS',
    details: { lessonId, newStatus, reason }
  });

  const updated = db.prepare('SELECT * FROM adaptive_memory_lessons WHERE lesson_id = ?').get(lessonId) as any;
  return {
    ok: true,
    lesson: {
      lessonId: updated.lesson_id,
      category: updated.category,
      procedureSummary: updated.procedure_summary,
      outcome: updated.outcome,
      context: JSON.parse(updated.context_json || '{}'),
      usefulRepairs: JSON.parse(updated.useful_repairs_json || '[]'),
      routingOutcomes: JSON.parse(updated.routing_outcomes_json || '[]'),
      usefulnessScore: updated.usefulness_score,
      status: updated.status,
      usageCount: updated.usage_count,
      lastUsedAt: updated.last_used_at,
      createdAt: updated.created_at,
      updatedAt: updated.updated_at
    }
  };
}

export function listStatusItems(status: 'deprecated' | 'quarantined' | 'retired'): LineageNodeRecord[] {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM lineage_nodes WHERE status = ? ORDER BY updated_at DESC').all(status) as any[];
  return rows.map(r => ({
    itemId: r.item_id,
    itemType: r.item_type,
    version: r.version,
    parentIds: JSON.parse(r.parent_ids_json || '[]'),
    childIds: JSON.parse(r.child_ids_json || '[]'),
    status: r.status,
    evidenceRefs: JSON.parse(r.evidence_refs_json || '[]'),
    compatibilityNotes: r.compatibility_notes || undefined,
    rollbackRef: r.rollback_ref || undefined,
    retirementReason: r.retirement_reason || undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  }));
}

export function replayMissionTimeline(missionId: string): {
  missionId: string;
  totalEvents: number;
  timeline: GlobalEvidenceRecord[];
  lineagePath: LineageNodeRecord[];
} {
  const timeline = listGlobalEvidence({ missionId, limit: 1000 }).reverse();
  const lineage = listLineageGraph();
  const relatedLineage = lineage.nodes.filter(
    n => n.itemId.includes(missionId) || timeline.some(ev => ev.evidenceId && n.evidenceRefs.includes(ev.evidenceId))
  );

  return {
    missionId,
    totalEvents: timeline.length,
    timeline,
    lineagePath: relatedLineage
  };
}
