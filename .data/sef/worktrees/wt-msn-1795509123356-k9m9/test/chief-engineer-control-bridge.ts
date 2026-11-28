import assert from 'assert';
import fs from 'fs';
import path from 'path';
import http from 'http';
import express from 'express';
import {
  CHIEF_ENGINEER_STATES,
  ALLOWED_STATE_TRANSITIONS,
  APPROVAL_BOUNDARIES,
  PERMISSION_SCOPES,
  CHIEF_ENGINEER_CONTROL_ACTIONS
} from '../src/server/chiefEngineerRegistry.ts';
import { createChiefEngineerRouter } from '../src/server/chiefEngineerRouter.ts';
import { createApiV1Router } from '../src/server/apiV1Router.ts';
import {
  issueOperatorToken,
  issueExternalAgentToken,
  revokeExternalAgentToken
} from '../src/server/sef/auth.ts';
import {
  deleteControlledWorkerSession,
  getWorkerSession,
  appendWorkerLog
} from '../src/server/chiefEngineerControlBridge.ts';
import { redactSensitiveString } from '../src/server/sef/observability.ts';
import { runChiefEngineerStream } from '../src/server/geminiChiefEngineer.ts';
import { getDb } from '../src/server/sef/persistence.ts';

async function httpJson(
  baseUrl: string,
  method: string,
  relPath: string,
  opts?: { body?: any; headers?: Record<string, string> }
): Promise<{ status: number; json: any }> {
  const headers: Record<string, string> = { ...(opts?.headers || {}) };
  const init: RequestInit = { method, headers };
  if (opts?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(opts.body);
  }
  const res = await fetch(`${baseUrl}${relPath}`, init);
  const text = await res.text();
  return { status: res.status, json: JSON.parse(text) };
}

async function pollUntil<T>(
  fn: () => Promise<T>,
  predicate: (val: T) => boolean,
  timeoutMs = 8000,
  intervalMs = 40
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last!: T;
  while (Date.now() < deadline) {
    last = await fn();
    if (predicate(last)) return last;
    await new Promise(r => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition. Last value: ${JSON.stringify(last).slice(0, 400)}`);
}

async function runTests() {
  console.log('=== CHIEF ENGINEER CONTROLLED WORKER & CONTROL BRIDGE TESTS ===\n');

  const root = process.cwd();
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use('/api/chief-engineer', createChiefEngineerRouter());
  app.use('/api/v1', createApiV1Router());

  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as any;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const createdSessionIds: string[] = [];
  const mintedAgentTokenIds: string[] = [];
  const createdAiDevIds: string[] = [];
  const activeAbortControllers: AbortController[] = [];

  try {
    // Tokens for RBAC checks
    const adminAuth = issueOperatorToken('controller:admin-alpha');
    const adminHeaders = { Authorization: `Bearer ${adminAuth.token}` };

    const readTok = issueExternalAgentToken({
      label: 'ce-test-readonly',
      capabilities: ['chief-engineer:read'],
      createdBy: 'test-runner'
    });
    assert.ok(readTok.ok);
    mintedAgentTokenIds.push(readTok.record.tokenId);
    const readHeaders = { Authorization: `Bearer ${readTok.token}` };

    const ctrlTok = issueExternalAgentToken({
      label: 'ce-test-controller-beta',
      capabilities: ['chief-engineer:read', 'chief-engineer:control'],
      createdBy: 'test-runner'
    });
    assert.ok(ctrlTok.ok);
    mintedAgentTokenIds.push(ctrlTok.record.tokenId);
    const ctrlHeaders = { Authorization: `Bearer ${ctrlTok.token}` };

    const approveTok = issueExternalAgentToken({
      label: 'ce-test-approver',
      capabilities: ['chief-engineer:read', 'chief-engineer:approve'],
      createdBy: 'test-runner'
    });
    assert.ok(approveTok.ok);
    mintedAgentTokenIds.push(approveTok.record.tokenId);
    const approveHeaders = { Authorization: `Bearer ${approveTok.token}` };

    // 1. Registry & State Machine Verification
    console.log('1. Testing GET /api/chief-engineer/registry and strict state-machine metadata...');
    const regRes = await httpJson(baseUrl, 'GET', '/api/chief-engineer/registry');
    assert.strictEqual(regRes.status, 200);
    assert.strictEqual(regRes.json.ok, true);
    assert.strictEqual(CHIEF_ENGINEER_STATES.length, 11);
    for (const s of [
      'inactive',
      'starting',
      'idle',
      'leased',
      'working',
      'waiting_for_approval',
      'paused',
      'retrying',
      'completed',
      'failed',
      'stopped'
    ]) {
      assert.ok(CHIEF_ENGINEER_STATES.some(item => item.state === s), `Missing state ${s}`);
      assert.ok(Array.isArray((ALLOWED_STATE_TRANSITIONS as any)[s]), `Missing transitions for ${s}`);
    }
    assert.strictEqual(APPROVAL_BOUNDARIES.length, 10);
    assert.strictEqual(PERMISSION_SCOPES.length, 4);
    assert.strictEqual(CHIEF_ENGINEER_CONTROL_ACTIONS.length, 31);
    assert.strictEqual(regRes.json.actions.length, CHIEF_ENGINEER_CONTROL_ACTIONS.length);

    // 2. Auth & Scoped RBAC enforcement
    console.log('2. Testing fail-closed auth (401) and scoped RBAC (403)...');
    const unauthRes = await httpJson(baseUrl, 'GET', '/api/chief-engineer/sessions');
    assert.strictEqual(unauthRes.status, 401);
    assert.strictEqual(unauthRes.json.code, 'UNAUTHORIZED');

    const readCreateRes = await httpJson(baseUrl, 'POST', '/api/chief-engineer/session', {
      headers: readHeaders,
      body: { title: 'Should Fail Forbidden' }
    });
    assert.strictEqual(readCreateRes.status, 403);
    assert.strictEqual(readCreateRes.json.code, 'FORBIDDEN');

    // 3. Session creation, fenced leases & invalid transitions
    console.log('3. Testing session creation, fenced lease conflict, stale fencing token & invalid state transitions...');
    const createRes = await httpJson(baseUrl, 'POST', '/api/chief-engineer/session', {
      headers: adminHeaders,
      body: {
        title: 'Bridge Integration Worker 1',
        projectId: 'super-collective',
        acquireLease: true
      }
    });
    assert.strictEqual(createRes.status, 201);
    const s1 = createRes.json.session;
    createdSessionIds.push(s1.sessionId);
    assert.strictEqual(s1.state, 'leased');
    assert.ok(s1.lease && s1.lease.fencingToken >= 1);
    assert.strictEqual(s1.lease.holderPrincipalId, 'controller:admin-alpha');

    // Transition history must prove starting -> idle -> leased
    const statesVisited = s1.transitionHistory.map((t: any) => `${t.from}->${t.to}`);
    assert.ok(statesVisited.includes('inactive->starting'));
    assert.ok(statesVisited.includes('starting->idle'));
    assert.ok(statesVisited.includes('idle->leased'));

    // Conflict when external controller tries claiming active lease without forceTakeover
    const conflictRes = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${s1.sessionId}/auth`, {
      headers: ctrlHeaders,
      body: {}
    });
    assert.strictEqual(conflictRes.status, 409);
    assert.strictEqual(conflictRes.json.code, 'LEASE_CONFLICT');

    // Stale fencing token rejection
    const staleRes = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${s1.sessionId}/heartbeat`, {
      headers: adminHeaders,
      body: { fencingToken: 0 }
    });
    assert.strictEqual(staleRes.status, 409);
    assert.strictEqual(staleRes.json.code, 'STALE_FENCING_TOKEN');

    // Valid heartbeat renewal
    const hbRes = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${s1.sessionId}/heartbeat`, {
      headers: adminHeaders,
      body: { fencingToken: s1.lease.fencingToken, ttlMs: 120000 }
    });
    assert.strictEqual(hbRes.status, 200);
    assert.strictEqual(hbRes.json.ok, true);

    // Invalid state transition: cannot resume when not paused/stopped
    const badResume = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${s1.sessionId}/resume`, {
      headers: adminHeaders,
      body: { reason: 'Invalid resume test' }
    });
    assert.strictEqual(badResume.status, 409);
    assert.strictEqual(badResume.json.code, 'INVALID_STATE_TRANSITION');

    // 4. Real SSE Stream + Strict TaskContract / ResultContract + Queueing + Auto-drain
    console.log('4. Testing real SSE event stream, deterministic tool_plan task, and queue auto-drain...');
    const sseEvents: Array<{ event: string; data: any }> = [];
    const sseAbort = new AbortController();
    activeAbortControllers.push(sseAbort);
    const ssePromise = (async () => {
      const resp = await fetch(`${baseUrl}/api/chief-engineer/session/${s1.sessionId}/stream`, {
        headers: readHeaders,
        signal: sseAbort.signal
      });
      assert.strictEqual(resp.status, 200);
      assert.ok((resp.headers.get('content-type') || '').includes('text/event-stream'));
      const reader = resp.body!.getReader();
      const dec = new TextDecoder();
      let buf = '';
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const frames = buf.split('\n\n');
          buf = frames.pop() || '';
          for (const frame of frames) {
            if (!frame.trim() || frame.startsWith(':')) continue;
            let ev = 'message';
            let dataStr = '';
            for (const line of frame.split('\n')) {
              if (line.startsWith('event:')) ev = line.slice(6).trim();
              else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
            }
            if (dataStr) {
              try {
                sseEvents.push({ event: ev, data: JSON.parse(dataStr) });
              } catch {
                // ignore malformed frame
              }
            }
          }
        }
      } catch {
        // expected abort
      }
    })();

    await pollUntil(async () => sseEvents, evs => evs.some(e => e.event === 'connected'));

    // Queue a second task while dispatching first task synchronously
    const queuedTaskRes = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${s1.sessionId}/task`, {
      headers: adminHeaders,
      body: {
        title: 'Queued Workspace Inspection',
        instruction: 'Verify tsconfig.json integrity',
        executionMode: 'tool_plan',
        queueOnly: true,
        toolPlan: [{ toolName: 'project_verify_file_integrity', args: { path: 'tsconfig.json' } }]
      }
    });
    assert.strictEqual(queuedTaskRes.status, 202);
    assert.strictEqual(queuedTaskRes.json.queued, true);
    const queuedTaskId = queuedTaskRes.json.task.taskId;
    assert.ok(typeof queuedTaskId === 'string' && queuedTaskId.length > 0);

    // Now dispatch primary task
    const runTaskRes = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${s1.sessionId}/task`, {
      headers: adminHeaders,
      body: {
        title: 'Primary Manifest Verification',
        instruction: 'Inspect package.json integrity and list src/server files',
        scope: 'workspace-read',
        executionMode: 'tool_plan',
        waitForCompletion: true,
        toolPlan: [
          { toolName: 'project_verify_file_integrity', args: { path: 'package.json' } },
          { toolName: 'project_list_files', args: { prefix: 'src/server', limit: 25 } }
        ]
      }
    });
    assert.strictEqual(runTaskRes.status, 200);
    assert.strictEqual(runTaskRes.json.ok, true);
    const primaryTaskId = runTaskRes.json.task.taskId;
    assert.strictEqual(runTaskRes.json.result.status, 'completed');
    assert.deepStrictEqual(runTaskRes.json.result.toolsUsed, ['project_verify_file_integrity', 'project_list_files']);
    assert.ok(runTaskRes.json.result.filesInspected.includes('package.json'));
    assert.strictEqual(runTaskRes.json.result.stepsPerformed.length, 2);

    // Wait for auto-drained queued task to complete
    const afterDrain = await pollUntil(
      () => httpJson(baseUrl, 'GET', `/api/chief-engineer/session/${s1.sessionId}/task?taskId=${encodeURIComponent(queuedTaskId)}`, { headers: readHeaders }),
      res => res.json.task?.result?.status === 'completed'
    );
    assert.strictEqual(afterDrain.json.task.result.status, 'completed');
    assert.ok(afterDrain.json.task.result.filesInspected.includes('tsconfig.json'));

    sseAbort.abort();
    await ssePromise;
    assert.ok(sseEvents.some(e => e.event === 'state_change'));
    assert.ok(sseEvents.some(e => e.event === 'completion'));
    assert.ok(sseEvents.some(e => e.event === 'log'));

    // Check read endpoints: queue, logs, plan, permissions, audit
    const logsRes = await httpJson(baseUrl, 'GET', `/api/chief-engineer/session/${s1.sessionId}/logs`, { headers: readHeaders });
    assert.strictEqual(logsRes.status, 200);
    assert.ok(logsRes.json.logs.length > 0);

    const auditRes = await httpJson(baseUrl, 'GET', `/api/chief-engineer/session/${s1.sessionId}/audit`, { headers: readHeaders });
    assert.strictEqual(auditRes.status, 200);
    assert.ok(auditRes.json.audit.length >= 4);

    // 5. Approval Boundary Gate: waiting_for_approval -> Approve & Reject + Scoped RBAC
    console.log('5. Testing approval boundary (waiting_for_approval), RBAC chief-engineer:approve, reject & approve...');
    // Dispatch a code proposal under ASK_ALL_MUTATIONS -> MUST pause in waiting_for_approval
    const approvalDispatch = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${s1.sessionId}/task`, {
      headers: adminHeaders,
      body: {
        title: 'Propose Safe Helper Module',
        instruction: 'Stage a new helper proposal requiring operator approval',
        scope: 'workspace-propose',
        approvalPolicy: 'ASK_ALL_MUTATIONS',
        executionMode: 'tool_plan',
        waitForCompletion: false,
        toolPlan: [
          {
            toolName: 'propose_code_change',
            args: {
              targetRelPath: 'src/tmp_control_bridge_probe.ts',
              title: 'Stage probe helper',
              rationale: 'Verify approval boundary pause and artifact creation',
              proposedContent: 'export const BRIDGE_PROBE = true;\n'
            }
          }
        ]
      }
    });
    assert.strictEqual(approvalDispatch.status, 200);
    const approveTaskId = approvalDispatch.json.task.taskId;

    const waitingState = await pollUntil(
      () => httpJson(baseUrl, 'GET', `/api/chief-engineer/session/${s1.sessionId}/state`, { headers: readHeaders }),
      r => r.json.state === 'waiting_for_approval' && r.json.pendingApprovals.length === 1
    );
    const approvalId1 = waitingState.json.pendingApprovals[0].approvalId;

    // Verify controller without chief-engineer:approve CANNOT approve
    const forbiddenApprove = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${s1.sessionId}/approve`, {
      headers: ctrlHeaders,
      body: { approvalId: approvalId1 }
    });
    assert.strictEqual(forbiddenApprove.status, 403);
    assert.strictEqual(forbiddenApprove.json.code, 'FORBIDDEN');

    // Dedicated approver principal grants approval
    const grantedApprove = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${s1.sessionId}/approve`, {
      headers: approveHeaders,
      body: { approvalId: approvalId1, note: 'Approved by independent reviewer' }
    });
    assert.strictEqual(grantedApprove.status, 200);

    const completedAfterApprove = await pollUntil(
      () => httpJson(baseUrl, 'GET', `/api/chief-engineer/session/${s1.sessionId}/task?taskId=${encodeURIComponent(approveTaskId)}`, { headers: readHeaders }),
      r => r.json.task?.result?.status === 'completed'
    );
    assert.ok(completedAfterApprove.json.task.result.approvalsGranted.includes(approvalId1));

    // Confirm real proposal-diff artifact was persisted
    const artsRes = await httpJson(baseUrl, 'GET', `/api/chief-engineer/session/${s1.sessionId}/artifacts?taskId=${encodeURIComponent(approveTaskId)}`, {
      headers: readHeaders
    });
    assert.strictEqual(artsRes.status, 200);
    assert.ok(artsRes.json.artifacts.some((a: any) => a.kind === 'proposal-diff'));

    // Now test rejection blocks tool execution and marks approvalsDenied
    const rejectDispatch = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${s1.sessionId}/task`, {
      headers: adminHeaders,
      body: {
        title: 'Test Approval Rejection',
        instruction: 'Propose code change and verify rejection blocks it',
        approvalPolicy: 'ASK_ALL_MUTATIONS',
        executionMode: 'tool_plan',
        waitForCompletion: false,
        toolPlan: [
          {
            toolName: 'propose_code_change',
            args: {
              targetRelPath: 'src/tmp_rejected_probe.ts',
              title: 'Rejected probe',
              rationale: 'Rejection gate check',
              proposedContent: 'export const DENIED = 1;\n'
            }
          }
        ]
      }
    });
    assert.strictEqual(rejectDispatch.status, 200);
    const rejectTaskId = rejectDispatch.json.task.taskId;

    const waitingReject = await pollUntil(
      () => httpJson(baseUrl, 'GET', `/api/chief-engineer/session/${s1.sessionId}/state`, { headers: readHeaders }),
      r => r.json.state === 'waiting_for_approval' && r.json.pendingApprovals.length === 1
    );
    const approvalId2 = waitingReject.json.pendingApprovals[0].approvalId;

    const rejectRes = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${s1.sessionId}/reject`, {
      headers: approveHeaders,
      body: { approvalId: approvalId2, reason: 'Outside approved scope' }
    });
    assert.strictEqual(rejectRes.status, 200);

    const failedAfterReject = await pollUntil(
      () => httpJson(baseUrl, 'GET', `/api/chief-engineer/session/${s1.sessionId}/task?taskId=${encodeURIComponent(rejectTaskId)}`, { headers: readHeaders }),
      r => r.json.task?.result?.status === 'failed'
    );
    assert.ok(failedAfterReject.json.task.result.approvalsDenied.includes(approvalId2));
    assert.ok(failedAfterReject.json.task.result.summary.includes('rejected'));

    // 6. Retry failed task & Cancel while waiting_for_approval
    console.log('6. Testing failed task retry & mid-flight task cancellation...');
    const retryRes = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${s1.sessionId}/retry`, {
      headers: adminHeaders,
      body: { taskId: rejectTaskId, waitForCompletion: false }
    });
    assert.strictEqual(retryRes.status, 200);
    const retryWait = await pollUntil(
      () => httpJson(baseUrl, 'GET', `/api/chief-engineer/session/${s1.sessionId}/state`, { headers: readHeaders }),
      r => r.json.state === 'waiting_for_approval' && r.json.pendingApprovals.length === 1
    );
    assert.ok(retryWait.json.pendingApprovals[0].approvalId !== approvalId2);

    // Cancel task while awaiting approval -> unblocks cleanly & resets state to idle
    const cancelRes = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${s1.sessionId}/cancel`, {
      headers: adminHeaders,
      body: { reason: 'Controller cancelled pending retry' }
    });
    assert.strictEqual(cancelRes.status, 200);
    const postCancelState = await pollUntil(
      () => httpJson(baseUrl, 'GET', `/api/chief-engineer/session/${s1.sessionId}/state`, { headers: readHeaders }),
      r => r.json.state === 'idle' && r.json.pendingApprovals.length === 0
    );
    assert.strictEqual(postCancelState.json.state, 'idle');

    // 7. Pause & Resume mid-task + Stop worker
    console.log('7. Testing pause -> resume and worker stop/resume lifecycle...');
    const pSessRes = await httpJson(baseUrl, 'POST', '/api/chief-engineer/session', {
      headers: adminHeaders,
      body: { title: 'Pause/Resume Lifecycle Worker' }
    });
    assert.strictEqual(pSessRes.status, 201);
    const sPauseId = pSessRes.json.session.sessionId;
    createdSessionIds.push(sPauseId);

    // Pause while leased
    const pauseIdle = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${sPauseId}/pause`, {
      headers: adminHeaders,
      body: { reason: 'Pre-flight hold' }
    });
    assert.strictEqual(pauseIdle.status, 200);
    assert.strictEqual(pauseIdle.json.session.state, 'paused');

    // Task assigned while paused queues automatically, then executes on resume!
    const pausedTask = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${sPauseId}/task`, {
      headers: adminHeaders,
      body: {
        title: 'Task Dispatched While Paused',
        instruction: 'Verify tsconfig.json on resume',
        executionMode: 'tool_plan',
        toolPlan: [{ toolName: 'project_verify_file_integrity', args: { path: 'tsconfig.json' } }]
      }
    });
    assert.strictEqual(pausedTask.status, 202);
    assert.strictEqual(pausedTask.json.queued, true);

    const resumeRes = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${sPauseId}/resume`, {
      headers: adminHeaders,
      body: { reason: 'Release hold' }
    });
    assert.strictEqual(resumeRes.status, 200);

    const completedPausedTask = await pollUntil(
      () => httpJson(baseUrl, 'GET', `/api/chief-engineer/session/${sPauseId}/task?taskId=${encodeURIComponent(pausedTask.json.task.taskId)}`, { headers: readHeaders }),
      r => r.json.task?.result?.status === 'completed'
    );
    assert.strictEqual(completedPausedTask.json.task.result.status, 'completed');

    // Stop worker -> clears lease and blocks new tasks until resumed
    const stopRes = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${sPauseId}/stop`, {
      headers: adminHeaders,
      body: { reason: 'Emergency stop' }
    });
    assert.strictEqual(stopRes.status, 200);
    assert.strictEqual(stopRes.json.session.state, 'stopped');
    assert.strictEqual(stopRes.json.session.lease?.active, false);

    const stoppedTaskAttempt = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${sPauseId}/task`, {
      headers: adminHeaders,
      body: {
        title: 'Should Be Rejected Stopped',
        instruction: 'Attempt task while stopped',
        executionMode: 'tool_plan',
        toolPlan: [{ toolName: 'project_list_files', args: {} }]
      }
    });
    assert.strictEqual(stoppedTaskAttempt.status, 409);

    // 8. Permissions, Safe Mode, Path Traversal Containment & Network Restriction + Replay
    console.log('8. Testing safeMode, tool/file/network scope blocking, path traversal rejection & replay...');
    // Enforce admin-only permission edits
    const nonAdminPerm = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${s1.sessionId}/safe-mode`, {
      headers: ctrlHeaders,
      body: { enabled: true }
    });
    assert.strictEqual(nonAdminPerm.status, 403);

    // Restrict tools + files + network via admin endpoints
    await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${s1.sessionId}/permissions/tools`, {
      headers: adminHeaders,
      body: { disallowedTools: ['project_ast_skeleton'] }
    });
    await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${s1.sessionId}/permissions/files`, {
      headers: adminHeaders,
      body: { allowedFiles: ['src/**'], disallowedFiles: ['.env', '.data/**', '.git/**'] }
    });
    await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${s1.sessionId}/permissions/network`, {
      headers: adminHeaders,
      body: { networkScope: 'disabled' }
    });

    // Disallowed tool blocked
    const blockedToolRes = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${s1.sessionId}/task`, {
      headers: adminHeaders,
      body: {
        title: 'Disallowed Tool Test',
        instruction: 'Try calling disallowed tool project_ast_skeleton',
        executionMode: 'tool_plan',
        waitForCompletion: true,
        toolPlan: [{ toolName: 'project_ast_skeleton', args: { path: 'src/App.tsx' } }]
      }
    });
    assert.strictEqual(blockedToolRes.json.result.status, 'failed');
    assert.ok(blockedToolRes.json.result.errors.some((e: any) => e.code === 'TOOL_SCOPE_DENIED'));

    // Out-of-scope file blocked & path traversal blocked
    const outOfScopeFileRes = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${s1.sessionId}/task`, {
      headers: adminHeaders,
      body: {
        title: 'Out Of Scope File Test',
        instruction: 'Try reading package.json when allowedFiles=[src/**]',
        executionMode: 'tool_plan',
        waitForCompletion: true,
        toolPlan: [{ toolName: 'project_read_file', args: { path: 'package.json' } }]
      }
    });
    assert.strictEqual(outOfScopeFileRes.json.result.status, 'failed');
    assert.ok(outOfScopeFileRes.json.result.errors.some((e: any) => e.code === 'FILE_SCOPE_DENIED'));

    const traversalFileRes = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${s1.sessionId}/task`, {
      headers: adminHeaders,
      body: {
        title: 'Path Traversal Test',
        instruction: 'Attempt directory traversal',
        executionMode: 'tool_plan',
        waitForCompletion: true,
        toolPlan: [{ toolName: 'project_read_file', args: { path: '../../etc/passwd' } }]
      }
    });
    assert.strictEqual(traversalFileRes.json.result.status, 'failed');
    assert.ok(traversalFileRes.json.result.errors.some((e: any) => e.code === 'PATH_CONTAINMENT_VIOLATION'));

    // Network disabled blocks queryOsvLive=true
    const networkBlockRes = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${s1.sessionId}/task`, {
      headers: adminHeaders,
      body: {
        title: 'Network Disabled Test',
        instruction: 'Attempt outbound OSV query with networkScope disabled',
        executionMode: 'tool_plan',
        waitForCompletion: true,
        toolPlan: [{ toolName: 'query_cve_reachability', args: { queryOsvLive: true } }]
      }
    });
    assert.strictEqual(networkBlockRes.json.result.status, 'failed');
    assert.ok(networkBlockRes.json.result.errors.some((e: any) => e.code === 'NETWORK_SCOPE_DENIED'));

    // Force safe mode blocks mutation propose_code_change even before approval gate
    const safeModeOn = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${s1.sessionId}/safe-mode`, {
      headers: adminHeaders,
      body: { enabled: true }
    });
    assert.strictEqual(safeModeOn.status, 200);
    assert.strictEqual(safeModeOn.json.session.permissionProfile.safeMode, true);

    const safeModeBlockRes = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${s1.sessionId}/task`, {
      headers: adminHeaders,
      body: {
        title: 'Safe Mode Mutation Block',
        instruction: 'Attempt propose_code_change while safeMode is true',
        executionMode: 'tool_plan',
        waitForCompletion: true,
        toolPlan: [
          {
            toolName: 'propose_code_change',
            args: { targetRelPath: 'src/tmp_safe_blocked.ts', title: 'Blocked', proposedContent: 'x' }
          }
        ]
      }
    });
    assert.strictEqual(safeModeBlockRes.json.result.status, 'failed');
    assert.ok(safeModeBlockRes.json.result.errors.some((e: any) => e.code === 'SAFE_MODE_RESTRICTION'));

    // Replay primaryTaskId (recorded before safeMode=true & file restriction!) -> must restore its pre-task snapshot & succeed!
    const replayRes = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${s1.sessionId}/replay`, {
      headers: adminHeaders,
      body: { taskId: primaryTaskId, waitForCompletion: true }
    });
    assert.strictEqual(replayRes.status, 200);
    assert.strictEqual(replayRes.json.ok, true);
    assert.strictEqual(replayRes.json.result.status, 'completed');
    assert.notStrictEqual(replayRes.json.replayTaskId, primaryTaskId);

    // 9. Clarification flow, Secret Redaction, Export/Import & SQLite Persistence
    console.log('9. Testing clarification ask/answer, secret redaction, export/import & SQLite persistence...');
    const askClarRes = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${s1.sessionId}/clarify`, {
      headers: adminHeaders,
      body: { question: 'Which target environment should verification check?' }
    });
    assert.strictEqual(askClarRes.status, 200);
    const clarId = askClarRes.json.clarification.clarificationId;
    assert.strictEqual(askClarRes.json.clarification.status, 'OPEN');

    const ansClarRes = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${s1.sessionId}/clarify`, {
      headers: adminHeaders,
      body: { clarificationId: clarId, answer: 'staging-us-east1' }
    });
    assert.strictEqual(ansClarRes.status, 200);
    assert.strictEqual(ansClarRes.json.clarification.status, 'ANSWERED');

    // Secret redaction check
    const rawSess = getWorkerSession(s1.sessionId)!;
    const fakeLeak = 'Using header Authorization: Bearer supersecret.jwt.token and sk-1234567890abcdefghijklmnop';
    appendWorkerLog(rawSess, { level: 'info', message: fakeLeak });
    const reloadedSess = getWorkerSession(s1.sessionId)!;
    const latestLog = reloadedSess.logs[reloadedSess.logs.length - 1].message;
    assert.ok(!latestLog.includes('supersecret.jwt.token'), 'Bearer token must be redacted before persistence');
    assert.ok(!latestLog.includes('sk-1234567890abcdefghijklmnop'), 'sk- token must be redacted before persistence');
    assert.ok(redactSensitiveString('AIzaSyA1234567890123456789012345').sanitized.includes('[REDACTED'));

    // Export and Import snapshot
    const expRes = await httpJson(baseUrl, 'GET', `/api/chief-engineer/session/${s1.sessionId}/export`, { headers: readHeaders });
    assert.strictEqual(expRes.status, 200);
    assert.strictEqual(expRes.json.exportVersion, '1.0.0');
    assert.ok(expRes.json.session && Array.isArray(expRes.json.auditTrail));

    const impRes = await httpJson(baseUrl, 'POST', '/api/chief-engineer/session/import', {
      headers: adminHeaders,
      body: { snapshot: expRes.json }
    });
    assert.strictEqual(impRes.status, 201);
    const importedId = impRes.json.session.sessionId;
    createdSessionIds.push(importedId);
    assert.notStrictEqual(importedId, s1.sessionId);
    assert.strictEqual(impRes.json.session.tasks[primaryTaskId]?.result?.status, 'completed');

    // 10. Manual Workflow Compatibility & Zero-Bypass Check + /api/v1 Parity
    console.log('10. Testing backward-compatible manual flow (runChiefEngineerStream) & /api/v1/chief-engineer/* parity...');
    const manualRes = await runChiefEngineerStream(
      { prompt: 'Quick compatibility check', actor: 'manual-test-user' },
      () => {}
    );
    createdAiDevIds.push(manualRes.session.sessionId);
    if (manualRes.workerSessionId) {
      createdSessionIds.push(manualRes.workerSessionId);
      const linkedWorker = getWorkerSession(manualRes.workerSessionId);
      assert.ok(linkedWorker, 'Manual runChiefEngineerStream must create/bind a Control Bridge worker session');
      assert.ok(linkedWorker!.tasks[manualRes.taskId!], 'Manual invocation must record a strict TaskContract');
    }

    // /api/v1 parity check on registry + session state
    const v1Reg = await httpJson(baseUrl, 'GET', '/api/v1/chief-engineer/registry');
    assert.strictEqual(v1Reg.status, 200);
    assert.strictEqual(v1Reg.json.success, true);
    assert.strictEqual(v1Reg.json.data.actions.length, CHIEF_ENGINEER_CONTROL_ACTIONS.length);

    const v1State = await httpJson(baseUrl, 'GET', `/api/v1/chief-engineer/session/${s1.sessionId}/state`, {
      headers: readHeaders
    });
    assert.strictEqual(v1State.status, 200);
    assert.strictEqual(v1State.json.success, true);
    assert.strictEqual(v1State.json.data.session.sessionId, s1.sessionId);

    // 11. Delete Session + Verify UI Components Wired
    console.log('11. Testing DELETE /session/:id & UI component wiring...');
    const delRes = await httpJson(baseUrl, 'DELETE', `/api/chief-engineer/session/${importedId}`, {
      headers: adminHeaders
    });
    assert.strictEqual(delRes.status, 200);
    assert.strictEqual(getWorkerSession(importedId), null);

    const topBarSrc = fs.readFileSync(path.join(root, 'src/components/TerminalTopBar.tsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
    const aiDevSrc = fs.readFileSync(path.join(root, 'src/components/AiDeveloperView.tsx'), 'utf8');
    const ctrlViewSrc = fs.readFileSync(path.join(root, 'src/components/ChiefEngineerControlView.tsx'), 'utf8');
    assert.ok(topBarSrc.includes("'chief-engineer-control'") && topBarSrc.includes("'Chief Engineer Control'"));
    assert.ok(appSrc.includes('ChiefEngineerControlView') && appSrc.includes("'chief-engineer-control'"));
    assert.ok(aiDevSrc.includes('chief-engineer-control') && aiDevSrc.includes('pendingApprovals'));
    assert.ok(ctrlViewSrc.includes('/api/chief-engineer/registry') && ctrlViewSrc.includes('/api/chief-engineer/session/'));

    console.log('\nALL CHIEF ENGINEER CONTROL BRIDGE TESTS PASSED.');
  } finally {
    for (const ac of activeAbortControllers) {
      try {
        ac.abort();
      } catch {
        // ignore
      }
    }
    try {
      (server as any).closeAllConnections?.();
    } catch {
      // ignore
    }
    await new Promise<void>(resolve => server.close(() => resolve()));
    for (const sid of createdSessionIds) {
      try {
        deleteControlledWorkerSession(sid, 'test-cleanup');
      } catch {
        // ignore
      }
    }
    if (createdAiDevIds.length > 0) {
      try {
        const db = getDb();
        const delStmt = db.prepare('DELETE FROM ai_developer_sessions WHERE session_id = ?');
        for (const aid of createdAiDevIds) delStmt.run(aid);
      } catch {
        // ignore
      }
    }
    for (const tid of mintedAgentTokenIds) {
      try {
        revokeExternalAgentToken(tid);
      } catch {
        // ignore
      }
    }
  }
}

runTests().catch(err => {
  console.error('TEST FAILURE:', err);
  process.exit(1);
});
