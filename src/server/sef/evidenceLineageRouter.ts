import express from 'express';
import {
  recordGlobalEvidence,
  listGlobalEvidence,
  getGlobalEvidence,
  recordLineageNode,
  getLineageNode,
  listLineageGraph,
  getLineageTrail,
  recordAdaptiveLesson,
  listAdaptiveLessons,
  updateLessonStatus,
  listStatusItems,
  replayMissionTimeline,
  LessonStatus,
  LineageItemType,
  LineageStatus
} from './evidenceLineageService.ts';
import { verifyOperatorBearerHeader } from './auth.ts';

export function createEvidenceLineageRouter(): express.Router {
  const router = express.Router();

  const getPrincipal = (req: express.Request) => {
    const authHeader = req.headers.authorization;
    return verifyOperatorBearerHeader(authHeader);
  };

  // Record Global Evidence (Append-only)
  router.post('/evidence', (req, res) => {
    const principal = getPrincipal(req);
    if (!principal) {
      return res.status(401).json({ ok: false, error: 'Authorization required' });
    }
    try {
      const body = req.body || {};
      if (!body.action || !body.targetObject || !body.result) {
        return res.status(400).json({ ok: false, error: 'action, targetObject, and result are required' });
      }

      const rec = recordGlobalEvidence({
        actor: principal.principalId,
        sourceComponent: body.sourceComponent || 'operator-api',
        targetObject: body.targetObject,
        action: body.action,
        beforeState: body.beforeState,
        afterState: body.afterState,
        decision: body.decision,
        result: body.result,
        failureReason: body.failureReason,
        missionId: body.missionId,
        capabilityId: body.capabilityId,
        workflowId: body.workflowId,
        details: body.details
      });

      res.status(201).json({ ok: true, evidence: rec });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // List Global Evidence Ledger
  router.get('/evidence', (req, res) => {
    try {
      const filter = {
        missionId: req.query.missionId as string | undefined,
        capabilityId: req.query.capabilityId as string | undefined,
        workflowId: req.query.workflowId as string | undefined,
        actor: req.query.actor as string | undefined,
        result: req.query.result as string | undefined,
        action: req.query.action as string | undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined
      };
      const items = listGlobalEvidence(filter);
      res.json({ ok: true, count: items.length, evidence: items });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Get specific Evidence Record
  router.get('/evidence/:id', (req, res) => {
    try {
      const rec = getGlobalEvidence(req.params.id);
      if (!rec) {
        return res.status(404).json({ ok: false, error: 'Evidence record not found' });
      }
      res.json({ ok: true, evidence: rec });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Get Lineage Graph
  router.get('/lineage/graph', (_req, res) => {
    try {
      const graph = listLineageGraph();
      res.json({ ok: true, graph });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Get Lineage Node and Trail
  router.get('/lineage/node/:id', (req, res) => {
    try {
      const node = getLineageNode(req.params.id);
      if (!node) {
        return res.status(404).json({ ok: false, error: 'Lineage node not found' });
      }
      const trail = getLineageTrail(req.params.id);
      res.json({ ok: true, node, trail: trail.path });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Record / Update Lineage Node
  router.post('/lineage/node', (req, res) => {
    const principal = getPrincipal(req);
    if (!principal) {
      return res.status(401).json({ ok: false, error: 'Authorization required' });
    }
    try {
      const body = req.body || {};
      if (!body.itemId || !body.itemType || !body.status) {
        return res.status(400).json({ ok: false, error: 'itemId, itemType, and status are required' });
      }

      const node = recordLineageNode({
        itemId: body.itemId,
        itemType: body.itemType as LineageItemType,
        parentId: body.parentId,
        status: body.status as LineageStatus,
        evidenceRef: body.evidenceRef,
        compatibilityNotes: body.compatibilityNotes,
        rollbackRef: body.rollbackRef,
        retirementReason: body.retirementReason
      });

      res.status(201).json({ ok: true, node });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // List Adaptive Lessons
  router.get('/lessons', (req, res) => {
    try {
      const filter = {
        category: req.query.category as string | undefined,
        status: req.query.status as LessonStatus | undefined,
        outcome: req.query.outcome as 'success' | 'failure' | undefined
      };
      const lessons = listAdaptiveLessons(filter);
      res.json({ ok: true, count: lessons.length, lessons });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Record Adaptive Lesson
  router.post('/lessons', (req, res) => {
    const principal = getPrincipal(req);
    if (!principal) {
      return res.status(401).json({ ok: false, error: 'Authorization required' });
    }
    try {
      const body = req.body || {};
      if (!body.category || !body.procedureSummary || !body.outcome) {
        return res.status(400).json({ ok: false, error: 'category, procedureSummary, and outcome are required' });
      }

      const lesson = recordAdaptiveLesson({
        category: body.category,
        procedureSummary: body.procedureSummary,
        outcome: body.outcome,
        context: body.context,
        usefulRepairs: body.usefulRepairs,
        routingOutcomes: body.routingOutcomes,
        usefulnessScore: body.usefulnessScore,
        actor: principal.principalId
      });

      res.status(201).json({ ok: true, lesson });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Update Lesson Status (retain, quarantine, demote)
  router.post('/lessons/:id/status', (req, res) => {
    const principal = getPrincipal(req);
    if (!principal) {
      return res.status(401).json({ ok: false, error: 'Authorization required' });
    }
    try {
      const body = req.body || {};
      if (!body.status || !['retained', 'quarantined', 'demoted'].includes(body.status)) {
        return res.status(400).json({ ok: false, error: 'Valid status (retained, quarantined, demoted) is required' });
      }

      const result = updateLessonStatus(req.params.id, body.status as LessonStatus, principal.principalId, body.reason);
      if (!result.ok) {
        return res.status(404).json(result);
      }
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // List Deprecated, Quarantined, or Retired Status Items
  router.get('/status-items', (req, res) => {
    try {
      const status = (req.query.status as string) || 'quarantined';
      if (!['deprecated', 'quarantined', 'retired'].includes(status)) {
        return res.status(400).json({ ok: false, error: 'status must be deprecated, quarantined, or retired' });
      }
      const items = listStatusItems(status as 'deprecated' | 'quarantined' | 'retired');
      res.json({ ok: true, count: items.length, status, items });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Replay Mission Timeline
  router.get('/replay/:missionId', (req, res) => {
    try {
      const replay = replayMissionTimeline(req.params.missionId);
      res.json({ ok: true, replay });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  return router;
}
