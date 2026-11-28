import express from 'express';
import {
  routeCapabilitiesForMission,
  compileWorkflow,
  getCompiledWorkflow,
  executeWorkflowStep,
  executeFullWorkflow,
  repairWorkflowNode,
  listCompiledWorkflows,
  listWorkflowEvidence,
  listMissingCapabilities
} from './capabilityRouterService.ts';
import { verifyOperatorBearerHeader } from './auth.ts';
import { getDb } from './persistence.ts';

export function createCapabilityRouterRouter(): express.Router {
  const router = express.Router();

  const getPrincipal = (req: express.Request) => {
    const authHeader = req.headers.authorization;
    return verifyOperatorBearerHeader(authHeader);
  };

  // Route capabilities for mission
  router.post('/route', (req, res) => {
    const principal = getPrincipal(req);
    if (!principal) {
      return res.status(401).json({ ok: false, error: 'Authorization required' });
    }
    try {
      const body = req.body || {};
      if (!body.missionId || !body.objective) {
        return res.status(400).json({ ok: false, error: 'missionId and objective are required' });
      }
      const routed = routeCapabilitiesForMission({
        missionId: body.missionId,
        objective: body.objective,
        requiredInterfaces: body.requiredInterfaces,
        actor: principal.principalId
      });
      res.status(201).json({ ok: true, route: routed });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Compile workflow from route
  router.post('/compile', (req, res) => {
    const principal = getPrincipal(req);
    if (!principal) {
      return res.status(401).json({ ok: false, error: 'Authorization required' });
    }
    try {
      const body = req.body || {};
      if (!body.routeId) {
        return res.status(400).json({ ok: false, error: 'routeId is required' });
      }
      const wf = compileWorkflow(body.routeId, principal.principalId);
      res.status(201).json({ ok: true, workflow: wf });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Execute step or full workflow
  router.post('/workflow/:id/execute', (req, res) => {
    const principal = getPrincipal(req);
    if (!principal) {
      return res.status(401).json({ ok: false, error: 'Authorization required' });
    }
    try {
      const { nodeId, simulateFailure, runFull } = req.body || {};
      if (nodeId) {
        const stepRes = executeWorkflowStep(req.params.id, nodeId, principal.principalId, Boolean(simulateFailure));
        return res.json(stepRes);
      }
      if (runFull) {
        const fullRes = executeFullWorkflow(req.params.id, principal.principalId);
        return res.json(fullRes);
      }
      // If neither specified, execute first uncompleted node
      const wf = getCompiledWorkflow(req.params.id);
      if (!wf) return res.status(404).json({ ok: false, error: 'Workflow not found' });
      const nextNodeId = wf.dependencyOrder.find(id => wf.executionGraph.nodes[id]?.status !== 'completed');
      if (!nextNodeId) {
        return res.json({ ok: true, workflow: wf, message: 'All nodes already completed' });
      }
      const result = executeWorkflowStep(req.params.id, nextNodeId, principal.principalId, Boolean(simulateFailure));
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Repair failed node via isolated subgraph reroute
  router.post('/workflow/:id/repair', (req, res) => {
    const principal = getPrincipal(req);
    if (!principal) {
      return res.status(401).json({ ok: false, error: 'Authorization required' });
    }
    try {
      const { nodeId } = req.body || {};
      if (!nodeId) {
        return res.status(400).json({ ok: false, error: 'nodeId is required' });
      }
      const result = repairWorkflowNode(req.params.id, nodeId, principal.principalId);
      if (!result.ok) {
        return res.status(400).json(result);
      }
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // List all compiled workflows
  router.get('/workflows', (req, res) => {
    try {
      const missionId = typeof req.query.missionId === 'string' ? req.query.missionId : undefined;
      const workflows = listCompiledWorkflows(missionId);
      res.json({ ok: true, total: workflows.length, workflows });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Inspect specific compiled workflow
  router.get('/workflow/:id', (req, res) => {
    try {
      const wf = getCompiledWorkflow(req.params.id);
      if (!wf) {
        return res.status(404).json({ ok: false, error: 'Workflow not found' });
      }
      res.json({ ok: true, workflow: wf });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Missing capabilities discovered by router
  router.get('/missing-capabilities', (_req, res) => {
    try {
      const missing = listMissingCapabilities();
      res.json({ ok: true, total: missing.length, missingCapabilities: missing });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Inspect routes
  router.get('/routes', (_req, res) => {
    try {
      const db = getDb();
      const rows = db.prepare('SELECT * FROM capability_routes ORDER BY created_at DESC LIMIT 50').all() as any[];
      const routes = rows.map(r => ({
        routeId: r.route_id,
        missionId: r.mission_id,
        objective: r.objective,
        selectedCapabilities: JSON.parse(r.selected_capabilities_json || '[]'),
        skippedAlternatives: JSON.parse(r.skipped_alternatives_json || '[]'),
        missingCapabilities: JSON.parse(r.missing_capabilities_json || '[]'),
        routingScore: r.routing_score,
        createdAt: r.created_at
      }));
      res.json({ ok: true, total: routes.length, routes });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Evidence trail
  router.get('/evidence', (req, res) => {
    try {
      const workflowId = typeof req.query.workflowId === 'string' ? req.query.workflowId : undefined;
      const evidence = listWorkflowEvidence(workflowId);
      res.json({ ok: true, total: evidence.length, evidence });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  return router;
}
