import express from 'express';
import {
  createCapabilityRequest,
  listCapabilityRequests,
  getCapabilityRequest,
  createCapabilitySpec,
  listCapabilitySpecs,
  getCapabilitySpec,
  updateCapabilityLifecycle,
  validateCapability,
  promoteAndRegisterCapability,
  searchCapabilities,
  listCapabilityEvidence
} from './capabilityFactoryService.ts';
import { verifyOperatorBearerHeader } from './auth.ts';

export function createCapabilityFactoryRouter(): express.Router {
  const router = express.Router();

  // Helper auth check
  const getPrincipal = (req: express.Request) => {
    const authHeader = req.headers.authorization;
    return verifyOperatorBearerHeader(authHeader);
  };

  // Requests
  router.get('/requests', (req, res) => {
    try {
      const requests = listCapabilityRequests();
      res.json({ ok: true, total: requests.length, requests });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  router.post('/requests', (req, res) => {
    const principal = getPrincipal(req);
    if (!principal) {
      return res.status(401).json({ ok: false, error: 'Authorization required' });
    }
    try {
      const body = req.body || {};
      if (!body.title || !body.objective) {
        return res.status(400).json({ ok: false, error: 'title and objective are required' });
      }
      const reqRecord = createCapabilityRequest({
        title: body.title,
        objective: body.objective,
        reason: body.reason || 'Requested via API',
        source: body.source || 'operator-dashboard',
        priority: body.priority,
        dependencies: body.dependencies,
        requiredInterfaces: body.requiredInterfaces,
        expectedOutputs: body.expectedOutputs,
        actor: principal.principalId
      });
      res.status(201).json({ ok: true, request: reqRecord });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Specs & Builder
  router.get('/specs', (_req, res) => {
    try {
      const specs = listCapabilitySpecs();
      res.json({ ok: true, total: specs.length, specs });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  router.post('/specs', (req, res) => {
    const principal = getPrincipal(req);
    if (!principal) {
      return res.status(401).json({ ok: false, error: 'Authorization required' });
    }
    try {
      const body = req.body || {};
      if (!body.requestId || !body.purpose) {
        return res.status(400).json({ ok: false, error: 'requestId and purpose are required' });
      }
      const spec = createCapabilitySpec({
        requestId: body.requestId,
        purpose: body.purpose,
        inputs: body.inputs,
        outputs: body.outputs,
        permissions: body.permissions,
        dependencies: body.dependencies,
        requiredTools: body.requiredTools,
        validationRequirements: body.validationRequirements,
        registrationRequirements: body.registrationRequirements,
        actor: principal.principalId
      });
      res.status(201).json({ ok: true, spec });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  router.get('/specs/:id', (req, res) => {
    try {
      const spec = getCapabilitySpec(req.params.id);
      if (!spec) {
        return res.status(404).json({ ok: false, error: 'Capability spec not found' });
      }
      res.json({ ok: true, spec });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Validation
  router.post('/specs/:id/validate', (req, res) => {
    const principal = getPrincipal(req);
    if (!principal) {
      return res.status(401).json({ ok: false, error: 'Authorization required' });
    }
    try {
      const result = validateCapability(req.params.id, principal.principalId);
      if (!result.ok) {
        return res.status(400).json(result);
      }
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Promotion / Activation
  router.post('/specs/:id/promote', (req, res) => {
    const principal = getPrincipal(req);
    if (!principal) {
      return res.status(401).json({ ok: false, error: 'Authorization required' });
    }
    try {
      const result = promoteAndRegisterCapability(req.params.id, principal.principalId);
      if (!result.ok) {
        return res.status(400).json(result);
      }
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Lifecycle transition
  router.post('/specs/:id/lifecycle', (req, res) => {
    const principal = getPrincipal(req);
    if (!principal) {
      return res.status(401).json({ ok: false, error: 'Authorization required' });
    }
    try {
      const { state, note } = req.body || {};
      if (!state) {
        return res.status(400).json({ ok: false, error: 'state is required' });
      }
      const result = updateCapabilityLifecycle(req.params.id, state, principal.principalId, note);
      if (!result.ok) {
        return res.status(400).json(result);
      }
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Discovery / Search
  router.get('/registry/search', (req, res) => {
    try {
      const capabilities = searchCapabilities({
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
        category: typeof req.query.category === 'string' ? req.query.category : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined
      });
      res.json({ ok: true, total: capabilities.length, capabilities });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Evidence Trail
  router.get('/evidence', (req, res) => {
    try {
      const capabilityId = typeof req.query.capabilityId === 'string' ? req.query.capabilityId : undefined;
      const evidence = listCapabilityEvidence(capabilityId);
      res.json({ ok: true, total: evidence.length, evidence });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  return router;
}
