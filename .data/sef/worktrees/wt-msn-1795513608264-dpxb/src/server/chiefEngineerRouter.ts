import express from 'express';
import {
  ALLOWED_STATE_TRANSITIONS,
  buildChiefEngineerRegistryPayload
} from './chiefEngineerRegistry.ts';
import {
  cancelCurrentWorkerTask,
  claimOrRenewWorkerLease,
  createControlledWorkerSession,
  decideWorkerApproval,
  deleteControlledWorkerSession,
  exportWorkerSessionSnapshot,
  getWorkerSession,
  importWorkerSessionSnapshot,
  listWorkerAuditEvents,
  listWorkerSessions,
  pauseWorkerSession,
  resumeWorkerSession,
  stopWorkerSession,
  submitWorkerClarification,
  subscribeToWorkerSession,
  updateWorkerPermissions
} from './chiefEngineerControlBridge.ts';
import {
  dispatchControlledTask,
  replayWorkerTask,
  retryFailedWorkerTask
} from './geminiChiefEngineer.ts';
import {
  AuthenticatedPrincipal,
  hasPrincipalCapabilities,
  verifyOperatorBearerHeader
} from './sef/auth.ts';
import { sanitizeProviderError } from './sef/providers.ts';

function statusForErrorCode(code: string): number {
  switch (code) {
    case 'SESSION_NOT_FOUND':
    case 'TASK_NOT_FOUND':
    case 'APPROVAL_NOT_FOUND':
    case 'CLARIFICATION_NOT_FOUND':
      return 404;
    case 'VALIDATION_ERROR':
    case 'MISSING_QUESTION':
    case 'INVALID_SNAPSHOT':
      return 400;
    case 'LEASE_CONFLICT':
    case 'LEASE_REQUIRED_OR_EXPIRED':
    case 'LEASE_HOLDER_MISMATCH':
    case 'STALE_FENCING_TOKEN':
    case 'INVALID_STATE_TRANSITION':
    case 'NO_CANCELLABLE_TASK':
    case 'APPROVAL_ALREADY_DECIDED':
    case 'WORKER_STOPPED':
    case 'RETRY_BUDGET_EXHAUSTED':
      return 409;
    default:
      return 400;
  }
}

function authorizeScope(
  req: express.Request,
  res: express.Response,
  requiredScope: 'chief-engineer:read' | 'chief-engineer:control' | 'chief-engineer:approve' | 'chief-engineer:admin'
): AuthenticatedPrincipal | null {
  const principal = verifyOperatorBearerHeader(req.headers.authorization);
  if (!principal) {
    res.status(401).json({
      ok: false,
      code: 'UNAUTHORIZED',
      error: 'Authentication required. Supply a valid Authorization: Bearer token.'
    });
    return null;
  }
  if (!hasPrincipalCapabilities(principal, [requiredScope])) {
    res.status(403).json({
      ok: false,
      code: 'FORBIDDEN',
      error: `Forbidden: requires scope '${requiredScope}'.`
    });
    return null;
  }
  return principal;
}

export function createChiefEngineerRouter(): express.Router {
  const router = express.Router();

  // -------------------------------------------------------------------------
  // Public Discovery Registry (single source of truth for states & controls)
  // -------------------------------------------------------------------------
  router.get('/registry', (_req, res) => {
    res.json({
      ok: true,
      ...buildChiefEngineerRegistryPayload()
    });
  });

  // -------------------------------------------------------------------------
  // Session Collection, Creation & Import (static paths before :id)
  // -------------------------------------------------------------------------
  router.get('/sessions', (req, res) => {
    if (!authorizeScope(req, res, 'chief-engineer:read')) return;
    const sessions = listWorkerSessions();
    res.json({
      ok: true,
      total: sessions.length,
      sessions
    });
  });

  router.post('/session', (req, res) => {
    const principal = authorizeScope(req, res, 'chief-engineer:control');
    if (!principal) return;
    try {
      const body = req.body || {};
      const session = createControlledWorkerSession({
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
        aiDeveloperSessionId: typeof body.aiDeveloperSessionId === 'string' ? body.aiDeveloperSessionId : undefined,
        projectId: typeof body.projectId === 'string' ? body.projectId : undefined,
        title: typeof body.title === 'string' ? body.title : undefined,
        modelId: typeof body.modelId === 'string' ? body.modelId : undefined,
        createdBy: principal.principalId,
        acquireLease: body.acquireLease !== false,
        safeMode: Boolean(body.safeMode),
        permissionProfile: typeof body.permissionProfile === 'object' && body.permissionProfile ? body.permissionProfile : undefined
      });
      res.status(201).json({ ok: true, session });
    } catch (err: any) {
      res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', error: sanitizeProviderError(err?.message || 'Failed to create worker session') });
    }
  });

  router.post('/session/import', (req, res) => {
    const principal = authorizeScope(req, res, 'chief-engineer:control');
    if (!principal) return;
    const body = req.body || {};
    const snapshot = body.snapshot ?? body;
    const result = importWorkerSessionSnapshot({
      snapshot,
      actor: principal.principalId,
      newSessionId: typeof body.newSessionId === 'string' ? body.newSessionId : undefined
    });
    if (!result.ok) {
      return res.status(statusForErrorCode(result.code)).json(result);
    }
    res.status(201).json(result);
  });

  // -------------------------------------------------------------------------
  // Auth, Fenced Lease & Heartbeat
  // -------------------------------------------------------------------------
  router.post('/session/:id/auth', (req, res) => {
    const principal = authorizeScope(req, res, 'chief-engineer:control');
    if (!principal) return;
    const body = req.body || {};
    const result = claimOrRenewWorkerLease({
      sessionId: req.params.id,
      principalId: principal.principalId,
      ttlMs: body.ttlMs !== undefined ? Number(body.ttlMs) : undefined,
      fencingToken: body.fencingToken !== undefined ? Number(body.fencingToken) : undefined,
      forceTakeover: Boolean(body.forceTakeover)
    });
    if (!result.ok) {
      return res.status(statusForErrorCode(result.code)).json(result);
    }
    res.json(result);
  });

  router.post('/session/:id/heartbeat', (req, res) => {
    const principal = authorizeScope(req, res, 'chief-engineer:control');
    if (!principal) return;
    const body = req.body || {};
    const result = claimOrRenewWorkerLease({
      sessionId: req.params.id,
      principalId: principal.principalId,
      ttlMs: body.ttlMs !== undefined ? Number(body.ttlMs) : undefined,
      fencingToken: body.fencingToken !== undefined ? Number(body.fencingToken) : undefined
    });
    if (!result.ok) {
      return res.status(statusForErrorCode(result.code)).json(result);
    }
    res.json(result);
  });

  // -------------------------------------------------------------------------
  // State, Task, Queue, Logs, Artifacts, Plan, Permissions, Audit, Export
  // -------------------------------------------------------------------------
  router.get('/session/:id/state', (req, res) => {
    if (!authorizeScope(req, res, 'chief-engineer:read')) return;
    const session = getWorkerSession(req.params.id);
    if (!session) {
      return res.status(404).json({ ok: false, code: 'SESSION_NOT_FOUND', error: `Worker session '${req.params.id}' not found.` });
    }
    res.json({
      ok: true,
      session,
      workerId: session.workerId,
      state: session.state,
      stateId: session.stateId,
      allowedNextStates: ALLOWED_STATE_TRANSITIONS[session.state] || [],
      lease: session.lease,
      currentTaskId: session.currentTaskId,
      queueLength: session.taskQueue.length,
      pendingApprovals: session.approvals.filter(a => a.status === 'PENDING'),
      openClarifications: session.clarifications.filter(c => c.status === 'OPEN')
    });
  });

  router.get('/session/:id/task', (req, res) => {
    if (!authorizeScope(req, res, 'chief-engineer:read')) return;
    const session = getWorkerSession(req.params.id);
    if (!session) {
      return res.status(404).json({ ok: false, code: 'SESSION_NOT_FOUND', error: `Worker session '${req.params.id}' not found.` });
    }
    const targetTaskId = typeof req.query.taskId === 'string' && req.query.taskId
      ? req.query.taskId
      : session.currentTaskId || session.taskOrder[0] || null;
    res.json({
      ok: true,
      currentTaskId: session.currentTaskId,
      selectedTaskId: targetTaskId,
      task: targetTaskId ? session.tasks[targetTaskId] || null : null,
      taskOrder: session.taskOrder,
      tasks: session.tasks
    });
  });

  router.get('/session/:id/queue', (req, res) => {
    if (!authorizeScope(req, res, 'chief-engineer:read')) return;
    const session = getWorkerSession(req.params.id);
    if (!session) {
      return res.status(404).json({ ok: false, code: 'SESSION_NOT_FOUND', error: `Worker session '${req.params.id}' not found.` });
    }
    res.json({
      ok: true,
      currentTaskId: session.currentTaskId,
      queue: session.taskQueue,
      taskOrder: session.taskOrder,
      tasks: session.tasks,
      replayHistory: session.replayHistory
    });
  });

  router.get('/session/:id/logs', (req, res) => {
    if (!authorizeScope(req, res, 'chief-engineer:read')) return;
    const session = getWorkerSession(req.params.id);
    if (!session) {
      return res.status(404).json({ ok: false, code: 'SESSION_NOT_FOUND', error: `Worker session '${req.params.id}' not found.` });
    }
    let logs = session.logs.slice();
    if (typeof req.query.level === 'string' && req.query.level) {
      logs = logs.filter(l => l.level === req.query.level);
    }
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 200));
    res.json({
      ok: true,
      total: logs.length,
      logs: logs.slice(-limit)
    });
  });

  router.get('/session/:id/artifacts', (req, res) => {
    if (!authorizeScope(req, res, 'chief-engineer:read')) return;
    const session = getWorkerSession(req.params.id);
    if (!session) {
      return res.status(404).json({ ok: false, code: 'SESSION_NOT_FOUND', error: `Worker session '${req.params.id}' not found.` });
    }
    let artifacts = session.artifacts.slice();
    if (typeof req.query.taskId === 'string' && req.query.taskId) {
      artifacts = artifacts.filter(a => a.taskId === req.query.taskId);
    }
    if (typeof req.query.kind === 'string' && req.query.kind) {
      artifacts = artifacts.filter(a => a.kind === req.query.kind);
    }
    res.json({
      ok: true,
      total: artifacts.length,
      artifacts
    });
  });

  router.get('/session/:id/plan', (req, res) => {
    if (!authorizeScope(req, res, 'chief-engineer:read')) return;
    const session = getWorkerSession(req.params.id);
    if (!session) {
      return res.status(404).json({ ok: false, code: 'SESSION_NOT_FOUND', error: `Worker session '${req.params.id}' not found.` });
    }
    res.json({
      ok: true,
      plan: session.currentPlan
    });
  });

  router.get('/session/:id/permissions', (req, res) => {
    if (!authorizeScope(req, res, 'chief-engineer:read')) return;
    const session = getWorkerSession(req.params.id);
    if (!session) {
      return res.status(404).json({ ok: false, code: 'SESSION_NOT_FOUND', error: `Worker session '${req.params.id}' not found.` });
    }
    res.json({
      ok: true,
      permissionProfile: session.permissionProfile
    });
  });

  router.get('/session/:id/audit', (req, res) => {
    if (!authorizeScope(req, res, 'chief-engineer:read')) return;
    const session = getWorkerSession(req.params.id);
    if (!session) {
      return res.status(404).json({ ok: false, code: 'SESSION_NOT_FOUND', error: `Worker session '${req.params.id}' not found.` });
    }
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 150));
    const audit = listWorkerAuditEvents(req.params.id, limit);
    res.json({
      ok: true,
      total: audit.length,
      audit
    });
  });

  router.get('/session/:id/export', (req, res) => {
    const principal = authorizeScope(req, res, 'chief-engineer:read');
    if (!principal) return;
    const result = exportWorkerSessionSnapshot(req.params.id, principal.principalId);
    if (!result.ok) {
      return res.status(statusForErrorCode(result.code)).json(result);
    }
    res.json({ ok: true, ...result.bundle });
  });

  // -------------------------------------------------------------------------
  // Real-Time Server-Sent Events Stream (State, Logs, Approvals, Artifacts)
  // -------------------------------------------------------------------------
  router.get('/session/:id/stream', (req, res) => {
    if (!authorizeScope(req, res, 'chief-engineer:read')) return;
    const session = getWorkerSession(req.params.id);
    if (!session) {
      return res.status(404).json({ ok: false, code: 'SESSION_NOT_FOUND', error: `Worker session '${req.params.id}' not found.` });
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const writeEvent = (eventName: string, data: any) => {
      if (!res.writableEnded) {
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    writeEvent('connected', {
      sessionId: session.sessionId,
      workerId: session.workerId,
      state: session.state,
      stateId: session.stateId,
      lease: session.lease,
      currentTaskId: session.currentTaskId,
      permissionProfile: session.permissionProfile,
      pendingApprovals: session.approvals.filter(a => a.status === 'PENDING'),
      recentLogs: session.logs.slice(-30)
    });

    const unsubscribe = subscribeToWorkerSession(req.params.id, packet => {
      writeEvent(packet.type, packet);
    });

    const keepaliveTimer = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 15000);
    keepaliveTimer.unref?.();

    req.on('close', () => {
      clearInterval(keepaliveTimer);
      unsubscribe();
      if (!res.writableEnded) {
        res.end();
      }
    });
  });

  // -------------------------------------------------------------------------
  // Task Assignment, Lifecycle Control, Retry & Replay
  // -------------------------------------------------------------------------
  router.post('/session/:id/task', async (req, res) => {
    const principal = authorizeScope(req, res, 'chief-engineer:control');
    if (!principal) return;
    try {
      const body = req.body || {};
      const result = await dispatchControlledTask({
        sessionId: req.params.id,
        input: body,
        actor: principal.principalId,
        fencingToken: body.fencingToken !== undefined ? Number(body.fencingToken) : undefined,
        waitForCompletion: Boolean(body.waitForCompletion),
        queueOnly: Boolean(body.queueOnly)
      });
      if (!result.ok) {
        return res.status(statusForErrorCode(result.code)).json(result);
      }
      res.status(result.queued ? 202 : 200).json(result);
    } catch (err: any) {
      res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', error: sanitizeProviderError(err?.message || 'Task dispatch failed') });
    }
  });

  router.post('/session/:id/pause', (req, res) => {
    const principal = authorizeScope(req, res, 'chief-engineer:control');
    if (!principal) return;
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim() : 'Paused by controller';
    const result = pauseWorkerSession(req.params.id, principal.principalId, reason);
    if (!result.ok) {
      return res.status(statusForErrorCode(result.code)).json(result);
    }
    res.json(result);
  });

  router.post('/session/:id/resume', (req, res) => {
    const principal = authorizeScope(req, res, 'chief-engineer:control');
    if (!principal) return;
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim() : 'Resumed by controller';
    const result = resumeWorkerSession(req.params.id, principal.principalId, reason);
    if (!result.ok) {
      return res.status(statusForErrorCode(result.code)).json(result);
    }
    res.json(result);
  });

  router.post('/session/:id/stop', (req, res) => {
    const principal = authorizeScope(req, res, 'chief-engineer:control');
    if (!principal) return;
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim() : 'Stopped by controller';
    const result = stopWorkerSession(req.params.id, principal.principalId, reason);
    if (!result.ok) {
      return res.status(statusForErrorCode(result.code)).json(result);
    }
    res.json(result);
  });

  router.post('/session/:id/cancel', (req, res) => {
    const principal = authorizeScope(req, res, 'chief-engineer:control');
    if (!principal) return;
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim() : 'Cancelled by controller';
    const result = cancelCurrentWorkerTask(req.params.id, principal.principalId, reason);
    if (!result.ok) {
      return res.status(statusForErrorCode(result.code)).json(result);
    }
    res.json(result);
  });

  router.post('/session/:id/retry', async (req, res) => {
    const principal = authorizeScope(req, res, 'chief-engineer:control');
    if (!principal) return;
    try {
      const result = await retryFailedWorkerTask({
        sessionId: req.params.id,
        taskId: typeof req.body?.taskId === 'string' ? req.body.taskId : undefined,
        actor: principal.principalId,
        waitForCompletion: Boolean(req.body?.waitForCompletion)
      });
      if (!result.ok) {
        return res.status(statusForErrorCode(result.code)).json(result);
      }
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', error: sanitizeProviderError(err?.message || 'Retry failed') });
    }
  });

  router.post('/session/:id/replay', async (req, res) => {
    const principal = authorizeScope(req, res, 'chief-engineer:control');
    if (!principal) return;
    const taskId = typeof req.body?.taskId === 'string' ? req.body.taskId.trim() : '';
    if (!taskId) {
      return res.status(400).json({ ok: false, code: 'VALIDATION_ERROR', error: 'taskId is required for replay.' });
    }
    try {
      const result = await replayWorkerTask({
        sessionId: req.params.id,
        taskId,
        actor: principal.principalId,
        waitForCompletion: Boolean(req.body?.waitForCompletion)
      });
      if (!result.ok) {
        return res.status(statusForErrorCode(result.code)).json(result);
      }
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', error: sanitizeProviderError(err?.message || 'Replay failed') });
    }
  });

  // -------------------------------------------------------------------------
  // Approval Boundary Decisions & Clarifications
  // -------------------------------------------------------------------------
  router.post('/session/:id/approve', (req, res) => {
    const principal = authorizeScope(req, res, 'chief-engineer:approve');
    if (!principal) return;
    const result = decideWorkerApproval({
      sessionId: req.params.id,
      approvalId: typeof req.body?.approvalId === 'string' ? req.body.approvalId : undefined,
      approved: true,
      actor: principal.principalId,
      note: typeof req.body?.note === 'string' ? req.body.note : undefined
    });
    if (!result.ok) {
      return res.status(statusForErrorCode(result.code)).json(result);
    }
    res.json(result);
  });

  router.post('/session/:id/reject', (req, res) => {
    const principal = authorizeScope(req, res, 'chief-engineer:approve');
    if (!principal) return;
    const note = typeof req.body?.reason === 'string' && req.body.reason.trim()
      ? req.body.reason.trim()
      : typeof req.body?.note === 'string'
        ? req.body.note
        : undefined;
    const result = decideWorkerApproval({
      sessionId: req.params.id,
      approvalId: typeof req.body?.approvalId === 'string' ? req.body.approvalId : undefined,
      approved: false,
      actor: principal.principalId,
      note
    });
    if (!result.ok) {
      return res.status(statusForErrorCode(result.code)).json(result);
    }
    res.json(result);
  });

  router.post('/session/:id/clarify', (req, res) => {
    const principal = authorizeScope(req, res, 'chief-engineer:control');
    if (!principal) return;
    const result = submitWorkerClarification({
      sessionId: req.params.id,
      actor: principal.principalId,
      question: typeof req.body?.question === 'string' ? req.body.question : undefined,
      clarificationId: typeof req.body?.clarificationId === 'string' ? req.body.clarificationId : undefined,
      answer: typeof req.body?.answer === 'string' ? req.body.answer : undefined
    });
    if (!result.ok) {
      return res.status(statusForErrorCode(result.code)).json(result);
    }
    res.json(result);
  });

  // -------------------------------------------------------------------------
  // Permissions, Safe Mode & Scope Restrictions
  // -------------------------------------------------------------------------
  router.post('/session/:id/safe-mode', (req, res) => {
    const principal = authorizeScope(req, res, 'chief-engineer:admin');
    if (!principal) return;
    if (typeof req.body?.enabled !== 'boolean') {
      return res.status(400).json({ ok: false, code: 'VALIDATION_ERROR', error: 'boolean field enabled is required.' });
    }
    const result = updateWorkerPermissions({
      sessionId: req.params.id,
      actor: principal.principalId,
      mode: 'safe_mode',
      payload: req.body
    });
    if (!result.ok) {
      return res.status(statusForErrorCode(result.code)).json(result);
    }
    res.json(result);
  });

  router.post('/session/:id/permissions/tools', (req, res) => {
    const principal = authorizeScope(req, res, 'chief-engineer:admin');
    if (!principal) return;
    const result = updateWorkerPermissions({
      sessionId: req.params.id,
      actor: principal.principalId,
      mode: 'tools',
      payload: req.body || {}
    });
    if (!result.ok) {
      return res.status(statusForErrorCode(result.code)).json(result);
    }
    res.json(result);
  });

  router.post('/session/:id/permissions/files', (req, res) => {
    const principal = authorizeScope(req, res, 'chief-engineer:admin');
    if (!principal) return;
    const result = updateWorkerPermissions({
      sessionId: req.params.id,
      actor: principal.principalId,
      mode: 'files',
      payload: req.body || {}
    });
    if (!result.ok) {
      return res.status(statusForErrorCode(result.code)).json(result);
    }
    res.json(result);
  });

  router.post('/session/:id/permissions/network', (req, res) => {
    const principal = authorizeScope(req, res, 'chief-engineer:admin');
    if (!principal) return;
    const result = updateWorkerPermissions({
      sessionId: req.params.id,
      actor: principal.principalId,
      mode: 'network',
      payload: req.body || {}
    });
    if (!result.ok) {
      return res.status(statusForErrorCode(result.code)).json(result);
    }
    res.json(result);
  });

  // -------------------------------------------------------------------------
  // Session Deletion
  // -------------------------------------------------------------------------
  router.delete('/session/:id', (req, res) => {
    const principal = authorizeScope(req, res, 'chief-engineer:control');
    if (!principal) return;
    const result = deleteControlledWorkerSession(req.params.id, principal.principalId);
    if (!result.ok) {
      return res.status(404).json({ ok: false, code: 'SESSION_NOT_FOUND', error: result.error });
    }
    res.json(result);
  });

  // JSON 404 for unknown /api/chief-engineer/* paths
  router.use((req, res) => {
    res.status(404).json({
      ok: false,
      code: 'ROUTE_NOT_FOUND',
      error: `No Chief Engineer control endpoint matches ${req.method} ${req.originalUrl}`
    });
  });

  return router;
}
