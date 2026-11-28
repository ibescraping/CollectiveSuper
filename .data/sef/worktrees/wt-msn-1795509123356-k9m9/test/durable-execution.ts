import assert from 'assert';
import fs from 'fs';
import path from 'path';
import http from 'http';
import express from 'express';
import { createChiefEngineerRouter } from '../src/server/chiefEngineerRouter.ts';
import { assertRegistryAndHandlersSynchronized, createApiV1Router } from '../src/server/apiV1Router.ts';
import { CAPABILITY_REGISTRY } from '../src/server/apiRegistry.ts';
import { CHIEF_ENGINEER_CONTROL_ACTIONS } from '../src/server/chiefEngineerRegistry.ts';
import { UI_CAPABILITIES } from '../src/server/unifiedCapabilityRegistry.ts';
import {
  issueOperatorToken,
  issueExternalAgentToken,
  revokeExternalAgentToken
} from '../src/server/sef/auth.ts';
import {
  deleteControlledWorkerSession,
  getWorkerSession
} from '../src/server/chiefEngineerControlBridge.ts';
import { runChiefEngineerStream } from '../src/server/geminiChiefEngineer.ts';
import {
  TYPED_FAILURE_CATEGORIES,
  appendJobEvidence,
  classifyTypedFailure,
  createJobCheckpoint,
  createOrSyncDurableJob,
  failDurableJob,
  getDurableJob,
  invalidateJobCheckpoints,
  listDurableJobs,
  listJobCheckpoints,
  queryJobEvidence,
  verifyAndCompleteJob
} from '../src/server/durableExecution.ts';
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

async function runTests() {
  console.log('=== DURABLE EXECUTION / RECOVERY / EVIDENCE LAYER TESTS ===\n');

  const root = process.cwd();
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use('/api/chief-engineer', createChiefEngineerRouter());
  app.use('/api/v1', createApiV1Router());

  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as any;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const createdJobIds: string[] = [];
  const createdSessionIds: string[] = [];
  const createdAiDevIds: string[] = [];
  const mintedAgentTokenIds: string[] = [];

  try {
    // Tokens
    const adminAuth = issueOperatorToken('operator:durable-test-admin');
    const adminHeaders = { Authorization: `Bearer ${adminAuth.token}` };

    const readTok = issueExternalAgentToken({
      label: 'durable-test-readonly',
      capabilities: ['chief-engineer:read'],
      createdBy: 'test-runner'
    });
    assert.ok(readTok.ok);
    mintedAgentTokenIds.push(readTok.record.tokenId);
    const readHeaders = { Authorization: `Bearer ${readTok.token}` };

    const ctrlTok = issueExternalAgentToken({
      label: 'durable-test-controller',
      capabilities: ['chief-engineer:read', 'chief-engineer:control'],
      createdBy: 'test-runner'
    });
    assert.ok(ctrlTok.ok);
    mintedAgentTokenIds.push(ctrlTok.record.tokenId);
    const ctrlHeaders = { Authorization: `Bearer ${ctrlTok.token}` };

    // 1. Registry parity, schema v5 tables, and UI component wiring
    console.log('1. Testing registry parity, SQLite schema v5, and UI wiring...');
    assertRegistryAndHandlersSynchronized();
    assert.strictEqual(CHIEF_ENGINEER_CONTROL_ACTIONS.length, 31);
    assert.strictEqual(UI_CAPABILITIES.length, 14);

    const expectedCaps = [
      'jobs.list',
      'jobs.sweepStale',
      'jobs.get',
      'jobs.checkpoints.list',
      'jobs.lease.acquire',
      'jobs.heartbeat',
      'jobs.lease.release',
      'jobs.retry',
      'jobs.resume',
      'jobs.cancel',
      'evidence.list'
    ];
    for (const id of expectedCaps) {
      assert.ok(CAPABILITY_REGISTRY.some(c => c.id === id), `Missing API capability '${id}'`);
    }

    const manifestRes = await httpJson(baseUrl, 'GET', '/api/v1/manifest');
    assert.strictEqual(manifestRes.status, 200);
    for (const id of expectedCaps) {
      assert.ok(
        manifestRes.json.data.capabilities.some((c: any) => c.id === id),
        `Manifest missing '${id}'`
      );
    }

    const db = getDb();
    const schemaRow = db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number };
    assert.ok(Number(schemaRow.v) >= 5, 'Expected SQLite schema migration >= 5');

    const durablePanelSrc = fs.readFileSync(path.join(root, 'src/components/DurableJobsPanel.tsx'), 'utf8');
    const ceCtrlSrc = fs.readFileSync(path.join(root, 'src/components/ChiefEngineerControlView.tsx'), 'utf8');
    assert.ok(durablePanelSrc.includes('/api/v1/jobs') && durablePanelSrc.includes('/api/v1/evidence'));
    assert.ok(ceCtrlSrc.includes('DurableJobsPanel') && ceCtrlSrc.includes('durable-jobs'));

    // 2. Fail-closed Auth & Scoped RBAC
    console.log('2. Testing fail-closed auth (401) and scoped RBAC (403) on recovery endpoints...');
    const unauthJobs = await httpJson(baseUrl, 'GET', '/api/v1/jobs');
    assert.strictEqual(unauthJobs.status, 401);
    const unauthEv = await httpJson(baseUrl, 'GET', '/api/v1/evidence');
    assert.strictEqual(unauthEv.status, 401);

    const probeJobId = `dur-rbac-${Date.now().toString(36)}`;
    createdJobIds.push(probeJobId);
    createOrSyncDurableJob({
      jobId: probeJobId,
      source: 'worker-action',
      owner: 'operator:durable-test-admin',
      target: 'workspace-check',
      title: 'RBAC Probe Job',
      status: 'queued',
      maxRetries: 2
    });

    const readOk = await httpJson(baseUrl, 'GET', `/api/v1/jobs/${probeJobId}`, { headers: readHeaders });
    assert.strictEqual(readOk.status, 200);
    const evReadOk = await httpJson(baseUrl, 'GET', `/api/v1/evidence?jobId=${probeJobId}`, { headers: readHeaders });
    assert.strictEqual(evReadOk.status, 200);

    for (const [method, pathUrl] of [
      ['POST', '/api/v1/jobs/sweep-stale'],
      ['POST', `/api/v1/jobs/${probeJobId}/lease`],
      ['POST', `/api/v1/jobs/${probeJobId}/heartbeat`],
      ['POST', `/api/v1/jobs/${probeJobId}/release-lease`],
      ['POST', `/api/v1/jobs/${probeJobId}/retry`],
      ['POST', `/api/v1/jobs/${probeJobId}/resume`],
      ['POST', `/api/v1/jobs/${probeJobId}/cancel`]
    ] as const) {
      const forbidden = await httpJson(baseUrl, method, pathUrl, { headers: readHeaders, body: {} });
      assert.strictEqual(forbidden.status, 403, `Expected 403 for readonly token calling ${pathUrl}`);
      assert.strictEqual(forbidden.json.error.code, 'FORBIDDEN');
    }

    // 3. Exclusive Lease, Fencing Monotonicity, Double-Execution Prevention, Heartbeat, Stale Sweep & Release
    console.log('3. Testing lease acquisition, fencing tokens, LEASE_CONFLICT, heartbeat, stale sweep & release...');
    const lease1 = await httpJson(baseUrl, 'POST', `/api/v1/jobs/${probeJobId}/lease`, {
      headers: adminHeaders,
      body: { holderPrincipalId: 'worker:alpha', ttlMs: 60000 }
    });
    assert.strictEqual(lease1.status, 200);
    const token1 = lease1.json.data.fencingToken;
    assert.ok(token1 >= 1);
    assert.strictEqual(lease1.json.data.job.leaseStatus, 'active');
    assert.strictEqual(lease1.json.data.job.status, 'leased');

    // Double-execution attempt by competing holder without forceTakeover -> 409 LEASE_CONFLICT
    const conflictLease = await httpJson(baseUrl, 'POST', `/api/v1/jobs/${probeJobId}/lease`, {
      headers: ctrlHeaders,
      body: { holderPrincipalId: 'worker:beta', ttlMs: 60000 }
    });
    assert.strictEqual(conflictLease.status, 409);
    assert.strictEqual(conflictLease.json.error.code, 'LEASE_CONFLICT');

    // Stale fencing token rejected on heartbeat
    const badHb = await httpJson(baseUrl, 'POST', `/api/v1/jobs/${probeJobId}/heartbeat`, {
      headers: adminHeaders,
      body: { fencingToken: 0 }
    });
    assert.strictEqual(badHb.status, 409);
    assert.strictEqual(badHb.json.error.code, 'LEASE_CONFLICT');

    // Valid heartbeat with progressNote updates heartbeatAt and logs job_heartbeat
    const goodHb = await httpJson(baseUrl, 'POST', `/api/v1/jobs/${probeJobId}/heartbeat`, {
      headers: adminHeaders,
      body: { fencingToken: token1, ttlMs: 90000, progressNote: 'Healthy worker tick 1' }
    });
    assert.strictEqual(goodHb.status, 200);
    assert.ok(goodHb.json.data.heartbeatAt);

    // Force takeover increments fencing token
    const takeoverLease = await httpJson(baseUrl, 'POST', `/api/v1/jobs/${probeJobId}/lease`, {
      headers: ctrlHeaders,
      body: { holderPrincipalId: 'worker:beta', ttlMs: 60000, forceTakeover: true }
    });
    assert.strictEqual(takeoverLease.status, 200);
    assert.ok(takeoverLease.json.data.fencingToken > token1);

    // Backdate lease_expires_at -> sweep-stale detects and marks job stale & resumable
    const pastIso = new Date(Date.now() - 120_000).toISOString();
    db.prepare('UPDATE durable_jobs SET lease_expires_at = ?, heartbeat_at = ? WHERE job_id = ?').run(
      pastIso,
      pastIso,
      probeJobId
    );
    const sweepRes = await httpJson(baseUrl, 'POST', '/api/v1/jobs/sweep-stale', {
      headers: adminHeaders,
      body: {}
    });
    assert.strictEqual(sweepRes.status, 200);
    assert.ok(sweepRes.json.data.markedJobIds.includes(probeJobId));

    const staleJob = getDurableJob(probeJobId)!;
    assert.strictEqual(staleJob.status, 'stale');
    assert.strictEqual(staleJob.leaseStatus, 'expired');
    assert.strictEqual(staleJob.resumable, true);
    assert.strictEqual(staleJob.failureCategory, 'TIMEOUT');

    // Re-acquire and explicitly test release-lease
    const reAcq = await httpJson(baseUrl, 'POST', `/api/v1/jobs/${probeJobId}/lease`, {
      headers: adminHeaders,
      body: { holderPrincipalId: 'operator:durable-test-admin', ttlMs: 60000 }
    });
    assert.strictEqual(reAcq.status, 200);
    const relRes = await httpJson(baseUrl, 'POST', `/api/v1/jobs/${probeJobId}/release-lease`, {
      headers: adminHeaders,
      body: { reason: 'Testing manual stuck lease release' }
    });
    assert.strictEqual(relRes.status, 200);
    assert.strictEqual(relRes.json.data.job.leaseStatus, 'released');
    assert.strictEqual(relRes.json.data.job.leaseHolder, null);
    assert.strictEqual(relRes.json.data.job.status, 'stale');

    // 4. 4-Check Verification Gate Enforcement
    console.log('4. Testing 4-check verification gate prevents unverified completion...');
    const gateZeroEvJobId = `dur-gate-noev-${Date.now().toString(36)}`;
    createdJobIds.push(gateZeroEvJobId);
    createOrSyncDurableJob({
      jobId: gateZeroEvJobId,
      source: 'worker-action',
      owner: 'operator:durable-test-admin',
      target: 'verification-gate',
      title: 'Zero Evidence Gate Job',
      status: 'running',
      skipInitialEvidence: true
    });

    // Must fail when evidenceStored === false even if workFinished/validationPassed/finalResult are present
    const failNoEv = verifyAndCompleteJob({
      jobId: gateZeroEvJobId,
      actor: 'operator:durable-test-admin',
      workFinished: true,
      validationPassed: true,
      finalResult: { summary: 'Attempt without evidence' }
    });
    assert.strictEqual(failNoEv.ok, false);
    if (!failNoEv.ok) {
      assert.strictEqual(failNoEv.code, 'VERIFICATION_GATE_FAILED');
      assert.strictEqual(failNoEv.failureCategory, 'VALIDATION_FAILURE');
      assert.ok(failNoEv.verification.failedChecks.includes('missing_evidence'));
      assert.strictEqual(failNoEv.job?.status, 'failed');
      assert.strictEqual(failNoEv.job?.verified, false);
      assert.strictEqual(failNoEv.job?.completedAt, null);
    }

    // Check remaining 3 gate flags independently
    const failWorkNotFinished = verifyAndCompleteJob({
      jobId: gateZeroEvJobId,
      actor: 'operator:durable-test-admin',
      workFinished: false,
      validationPassed: false,
      finalResult: null
    });
    assert.strictEqual(failWorkNotFinished.ok, false);
    if (!failWorkNotFinished.ok) {
      assert.ok(failWorkNotFinished.verification.failedChecks.includes('work_not_finished'));
      assert.ok(failWorkNotFinished.verification.failedChecks.includes('validation_failed'));
      assert.ok(failWorkNotFinished.verification.failedChecks.includes('missing_final_result'));
    }

    // Now pass all 4 checks -> job transitions to completed + verified=true
    const passGate = verifyAndCompleteJob({
      jobId: gateZeroEvJobId,
      actor: 'operator:durable-test-admin',
      workFinished: true,
      validationPassed: true,
      validationNotes: 'All checks passed cleanly',
      finalResult: { status: 'completed', outputCount: 1 }
    });
    assert.strictEqual(passGate.ok, true);
    if (passGate.ok) {
      assert.strictEqual(passGate.job.status, 'completed');
      assert.strictEqual(passGate.job.verified, true);
      assert.ok(passGate.job.completedAt);
      assert.strictEqual(passGate.verification.passed, true);
    }

    // 5. Checkpoints, Partial Continuation Resume, Idempotency & Safe Refusals
    console.log('5. Testing checkpoint continuation, idempotent resume, stale checkpoint & retry exhaustion...');
    // Create a CE worker session and dispatch a 2-step deterministic tool_plan task
    const ceSessRes = await httpJson(baseUrl, 'POST', '/api/chief-engineer/session', {
      headers: adminHeaders,
      body: { title: 'Durable Checkpoint Resume Worker', projectId: 'super-collective' }
    });
    assert.strictEqual(ceSessRes.status, 201);
    const ceSessionId = ceSessRes.json.session.sessionId;
    createdSessionIds.push(ceSessionId);

    // Create a queued task under CE session with 2 steps
    const qTaskRes = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${ceSessionId}/task`, {
      headers: adminHeaders,
      body: {
        title: 'Multi-step Checkpointed Plan',
        instruction: 'Verify package.json and tsconfig.json',
        executionMode: 'tool_plan',
        queueOnly: true,
        toolPlan: [
          { toolName: 'project_verify_file_integrity', args: { path: 'package.json' } },
          { toolName: 'project_verify_file_integrity', args: { path: 'tsconfig.json' } }
        ]
      }
    });
    assert.strictEqual(qTaskRes.status, 202);
    const ceTaskId = qTaskRes.json.task.taskId;
    createdJobIds.push(ceTaskId);

    // Simulate pre-existing step 1 checkpoint and paused durable job state
    createOrSyncDurableJob({
      jobId: ceTaskId,
      sessionId: ceSessionId,
      source: 'chief-engineer',
      owner: 'operator:durable-test-admin',
      target: 'super-collective',
      title: 'Multi-step Checkpointed Plan',
      status: 'paused'
    });
    const cp1 = createJobCheckpoint({
      jobId: ceTaskId,
      sessionId: ceSessionId,
      stepIndex: 1,
      stepName: 'step_1_project_verify_file_integrity',
      stateSnapshot: { completedTool: 'project_verify_file_integrity' },
      partialOutputs: { filesInspected: ['package.json'] },
      recoveryNotes: 'Completed step 1 cleanly before simulated pause',
      actor: 'operator:durable-test-admin'
    });
    assert.strictEqual(cp1.valid, true);

    const cpListRes = await httpJson(baseUrl, 'GET', `/api/v1/jobs/${ceTaskId}/checkpoints`, { headers: readHeaders });
    assert.strictEqual(cpListRes.status, 200);
    assert.strictEqual(cpListRes.json.data.latestValid.checkpointId, cp1.checkpointId);

    // Resume via /api/v1/jobs/:id/resume -> skips step 0, executes step 1 (tsconfig.json), completes & verifies!
    const resumeExecRes = await httpJson(baseUrl, 'POST', `/api/v1/jobs/${ceTaskId}/resume`, {
      headers: ctrlHeaders,
      body: { reason: 'Continue from step 1 checkpoint', waitForCompletion: true }
    });
    assert.strictEqual(resumeExecRes.status, 200);
    assert.strictEqual(resumeExecRes.json.data.idempotent, false);
    assert.strictEqual(resumeExecRes.json.data.executed, true);
    assert.strictEqual(resumeExecRes.json.data.resumedFromStepIndex, 1);
    assert.strictEqual(resumeExecRes.json.data.job.status, 'completed');
    assert.strictEqual(resumeExecRes.json.data.job.verified, true);
    assert.ok(resumeExecRes.json.data.result.filesInspected.includes('tsconfig.json'));

    // Idempotent second resume on completed + verified job
    const idempotentResume = await httpJson(baseUrl, 'POST', `/api/v1/jobs/${ceTaskId}/resume`, {
      headers: ctrlHeaders,
      body: { reason: 'Duplicate resume attempt' }
    });
    assert.strictEqual(idempotentResume.status, 200);
    assert.strictEqual(idempotentResume.json.data.idempotent, true);
    assert.strictEqual(idempotentResume.json.data.alreadyCompleted, true);
    assert.strictEqual(idempotentResume.json.data.executed, false);

    // Stale checkpoint refusal test
    const staleCpJobId = `dur-stalecp-${Date.now().toString(36)}`;
    createdJobIds.push(staleCpJobId);
    createOrSyncDurableJob({
      jobId: staleCpJobId,
      source: 'worker-action',
      owner: 'operator:durable-test-admin',
      target: 'stale-checkpoint-test',
      title: 'Stale Checkpoint Refusal Job',
      status: 'paused'
    });
    createJobCheckpoint({
      jobId: staleCpJobId,
      stepIndex: 1,
      stepName: 'step_one',
      actor: 'operator:durable-test-admin'
    });
    const invRes = invalidateJobCheckpoints(staleCpJobId, 'Source hash changed under checkpoint', 'operator:durable-test-admin');
    assert.strictEqual(invRes.invalidatedCount, 1);
    const staleResumeAttempt = await httpJson(baseUrl, 'POST', `/api/v1/jobs/${staleCpJobId}/resume`, {
      headers: adminHeaders,
      body: {}
    });
    assert.strictEqual(staleResumeAttempt.status, 409);
    assert.strictEqual(staleResumeAttempt.json.error.code, 'STALE_CHECKPOINT');

    // Cancelled job cannot be resumed & duplicate cancel is idempotent
    const cancelRes = await httpJson(baseUrl, 'POST', `/api/v1/jobs/${staleCpJobId}/cancel`, {
      headers: adminHeaders,
      body: { reason: 'Operator cancelled stale job' }
    });
    assert.strictEqual(cancelRes.status, 200);
    assert.strictEqual(cancelRes.json.data.job.status, 'cancelled');
    assert.strictEqual(cancelRes.json.data.job.resumable, false);

    const dupCancel = await httpJson(baseUrl, 'POST', `/api/v1/jobs/${staleCpJobId}/cancel`, {
      headers: adminHeaders,
      body: {}
    });
    assert.strictEqual(dupCancel.status, 200);
    assert.strictEqual(dupCancel.json.data.idempotent, true);

    const cancelledResume = await httpJson(baseUrl, 'POST', `/api/v1/jobs/${staleCpJobId}/resume`, {
      headers: adminHeaders,
      body: {}
    });
    assert.strictEqual(cancelledResume.status, 409);
    assert.strictEqual(cancelledResume.json.error.code, 'JOB_NON_RESUMABLE');

    // Retry exhaustion refusal test
    const retryExJobId = `dur-retryex-${Date.now().toString(36)}`;
    createdJobIds.push(retryExJobId);
    createOrSyncDurableJob({
      jobId: retryExJobId,
      source: 'worker-action',
      owner: 'operator:durable-test-admin',
      target: 'retry-budget',
      title: 'Retry Budget Exhaustion Job',
      status: 'running',
      maxRetries: 1
    });
    failDurableJob({
      jobId: retryExJobId,
      actor: 'operator:durable-test-admin',
      code: 'ETIMEDOUT',
      message: 'First transient timeout'
    });
    const firstRetry = await httpJson(baseUrl, 'POST', `/api/v1/jobs/${retryExJobId}/retry`, {
      headers: adminHeaders,
      body: { reason: 'Retry #1' }
    });
    assert.strictEqual(firstRetry.status, 200);
    assert.strictEqual(firstRetry.json.data.attempt, 1);

    failDurableJob({
      jobId: retryExJobId,
      actor: 'operator:durable-test-admin',
      code: 'ETIMEDOUT',
      message: 'Second timeout'
    });
    const secondRetry = await httpJson(baseUrl, 'POST', `/api/v1/jobs/${retryExJobId}/retry`, {
      headers: adminHeaders,
      body: { reason: 'Should hit RETRY_EXHAUSTED' }
    });
    assert.strictEqual(secondRetry.status, 409);
    assert.strictEqual(secondRetry.json.error.code, 'RETRY_EXHAUSTED');
    assert.strictEqual(getDurableJob(retryExJobId)?.failureCategory, 'RETRY_EXHAUSTED');

    // 6. Append-Only Evidence Ledger + Secret Redaction + SQLite Triggers
    console.log('6. Testing append-only evidence ledger, SHA-256 digests, redaction, and immutability triggers...');
    const fakeSecret = 'AIzaSyFakeTestSecretKey9876543210ABCDEF';
    const evEntry = appendJobEvidence({
      jobId: ceTaskId,
      sessionId: ceSessionId,
      actor: 'operator:durable-test-admin',
      action: 'redaction_probe',
      inputSummary: { token: `Bearer super.jwt.payload.${fakeSecret}` },
      outputSummary: `GEMINI_API_KEY=${fakeSecret} completed step`,
      stateTransition: 'completed->completed',
      errorDetails: `Error with key=${fakeSecret}`
    });
    assert.ok(/^[a-f0-9]{64}$/.test(evEntry.payloadSha256), 'Evidence payloadSha256 must be 64-char SHA-256 hex');
    assert.ok(!evEntry.inputSummary.includes(fakeSecret), 'Secret leaked in evidence inputSummary');
    assert.ok(!evEntry.outputSummary.includes(fakeSecret), 'Secret leaked in evidence outputSummary');
    assert.ok(!(evEntry.errorDetails || '').includes(fakeSecret), 'Secret leaked in evidence errorDetails');
    assert.ok(evEntry.outputSummary.includes('[REDACTED'));

    const evQuery = await httpJson(baseUrl, 'GET', `/api/v1/evidence?jobId=${ceTaskId}`, { headers: readHeaders });
    assert.strictEqual(evQuery.status, 200);
    assert.ok(evQuery.json.data.items.some((i: any) => i.action === 'resume_idempotent_noop'));

    // SQLite trigger must abort UPDATE and DELETE on job_evidence_ledger
    assert.throws(() => {
      db.prepare('UPDATE job_evidence_ledger SET output_summary = ? WHERE evidence_id = ?').run(
        'tampered',
        evEntry.evidenceId
      );
    }, /append-only/i);
    assert.throws(() => {
      db.prepare('DELETE FROM job_evidence_ledger WHERE evidence_id = ?').run(evEntry.evidenceId);
    }, /append-only/i);

    // 7. Typed Failure Taxonomy Coverage (all 9 categories)
    console.log('7. Testing all 9 typed failure taxonomy classifications...');
    const taxonomyChecks: Array<[string, string, (typeof TYPED_FAILURE_CATEGORIES)[number]]> = [
      ['VALIDATION_ERROR', 'Missing required field', 'VALIDATION_FAILURE'],
      ['FORBIDDEN', 'Unauthorized safe_mode restriction', 'PERMISSION_FAILURE'],
      ['GEMINI_API_ERROR', 'Quota rate limit 429', 'PROVIDER_FAILURE'],
      ['ETIMEDOUT', 'Operation timed out after 5000ms', 'TIMEOUT'],
      ['LEASE_CONFLICT', 'Stale fencing token', 'LEASE_CONFLICT'],
      ['STALE_CHECKPOINT', 'Checkpoint invalidated', 'STALE_CHECKPOINT'],
      ['RETRY_EXHAUSTED', 'Max retries exceeded', 'RETRY_EXHAUSTED'],
      ['BACKEND_UNAVAILABLE', 'ECONNREFUSED upstream docker unavailable', 'EXTERNAL_DEPENDENCY_UNAVAILABLE'],
      ['UNEXPECTED_CRASH', 'Unhandled panic in worker', 'UNKNOWN_RUNTIME_ERROR']
    ];
    for (const [code, msg, expectedCat] of taxonomyChecks) {
      assert.strictEqual(classifyTypedFailure(code, msg), expectedCat);
    }

    // 8. E2E Chief Engineer Control Bridge + Manual Stream Compatibility + List Filters
    console.log('8. Testing E2E Chief Engineer durable integration, manual stream & list filters...');
    const e2eTask = await httpJson(baseUrl, 'POST', `/api/chief-engineer/session/${ceSessionId}/task`, {
      headers: adminHeaders,
      body: {
        title: 'E2E Durable Check',
        instruction: 'List files in src/server',
        executionMode: 'tool_plan',
        waitForCompletion: true,
        toolPlan: [
          { toolName: 'project_list_files', args: { prefix: 'src/server', limit: 10 } },
          { toolName: 'project_verify_file_integrity', args: { path: 'package.json' } }
        ]
      }
    });
    assert.strictEqual(e2eTask.status, 200);
    const e2eJobId = e2eTask.json.task.taskId;
    createdJobIds.push(e2eJobId);

    const e2eJobRes = await httpJson(baseUrl, 'GET', `/api/v1/jobs/${e2eJobId}`, { headers: readHeaders });
    assert.strictEqual(e2eJobRes.status, 200);
    assert.strictEqual(e2eJobRes.json.data.job.status, 'completed');
    assert.strictEqual(e2eJobRes.json.data.job.verified, true);
    assert.ok(e2eJobRes.json.data.checkpoints.length >= 2);
    assert.ok(e2eJobRes.json.data.evidence.some((e: any) => e.action === 'job_verified_completed'));

    // Manual stream still works and links durable job
    const manualRes = await runChiefEngineerStream(
      { prompt: 'Durable manual stream compatibility check', actor: 'durable-manual-user' },
      () => {}
    );
    createdAiDevIds.push(manualRes.session.sessionId);
    if (manualRes.workerSessionId) createdSessionIds.push(manualRes.workerSessionId);
    if (manualRes.taskId) createdJobIds.push(manualRes.taskId);

    const listedJobs = listDurableJobs({ sessionId: ceSessionId });
    assert.ok(listedJobs.total >= 2);
    assert.ok(listedJobs.counts.completed >= 2);

    const apiListCompleted = await httpJson(baseUrl, 'GET', '/api/v1/jobs?status=completed', { headers: readHeaders });
    assert.strictEqual(apiListCompleted.status, 200);
    assert.ok(apiListCompleted.json.data.jobs.every((j: any) => j.status === 'completed'));

    // Ensure session cleanup does not touch job_evidence_ledger
    assert.ok(listJobCheckpoints(e2eJobId).length >= 2);
    assert.ok(queryJobEvidence({ jobId: e2eJobId }).total >= 2);
    assert.ok(getWorkerSession(ceSessionId));

    console.log('\nALL DURABLE EXECUTION / RECOVERY / EVIDENCE LAYER TESTS PASSED.');
  } finally {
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

    const db = getDb();
    if (createdAiDevIds.length > 0) {
      try {
        const delAi = db.prepare('DELETE FROM ai_developer_sessions WHERE session_id = ?');
        for (const aid of createdAiDevIds) delAi.run(aid);
      } catch {
        // ignore
      }
    }

    // Delete mutable checkpoints and durable_jobs rows; NEVER delete from immutable job_evidence_ledger
    if (createdJobIds.length > 0) {
      try {
        const delCp = db.prepare('DELETE FROM job_checkpoints WHERE job_id = ?');
        const delJob = db.prepare('DELETE FROM durable_jobs WHERE job_id = ?');
        for (const jid of createdJobIds) {
          delCp.run(jid);
          delJob.run(jid);
        }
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
