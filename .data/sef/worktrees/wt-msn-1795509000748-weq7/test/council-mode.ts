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
  console.log('=== CHIEF ENGINEER COUNCIL MODE — MULTI-AGENT PATCH COMPILER TESTS ===\n');

  const root = process.cwd();
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use('/api/chief-engineer', createChiefEngineerRouter());
  app.use('/api/v1', createApiV1Router());

  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as any;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const createdTaskIds: string[] = [];
  const createdPatchIds: string[] = [];
  const probeFilesToCleanup: string[] = [
    path.join(root, 'test/__council_happy_probe.ts'),
    path.join(root, 'test/__council_veto_probe.ts'),
    path.join(root, 'test/__council_recovery_probe.ts'),
    path.join(root, 'test/__council_highrisk_probe.ts'),
    path.join(root, 'test/__council_scope_probe.ts')
  ];
  const mintedAgentTokenIds: string[] = [];

  try {
    const adminAuth = issueOperatorToken('operator:council-test-admin');
    const adminHeaders = { Authorization: `Bearer ${adminAuth.token}` };

    const readTok = issueExternalAgentToken({
      label: 'council-test-readonly',
      capabilities: ['council:read'],
      createdBy: 'test-runner'
    });
    assert.ok(readTok.ok);
    mintedAgentTokenIds.push(readTok.record.tokenId);
    const readHeaders = { Authorization: `Bearer ${readTok.token}` };

    const ctrlTok = issueExternalAgentToken({
      label: 'council-test-control',
      capabilities: ['council:read', 'council:control'],
      createdBy: 'test-runner'
    });
    assert.ok(ctrlTok.ok);
    mintedAgentTokenIds.push(ctrlTok.record.tokenId);
    const ctrlHeaders = { Authorization: `Bearer ${ctrlTok.token}` };

    const approveTok = issueExternalAgentToken({
      label: 'council-test-approve',
      capabilities: ['council:read', 'council:control', 'council:approve'],
      createdBy: 'test-runner'
    });
    assert.ok(approveTok.ok);
    mintedAgentTokenIds.push(approveTok.record.tokenId);
    const approveHeaders = { Authorization: `Bearer ${approveTok.token}` };

    // 1. Registry parity, schema v6, append-only triggers, and UI wiring
    console.log('1. Testing registry parity, SQLite v6 schema, append-only triggers, and UI wiring...');
    assertRegistryAndHandlersSynchronized();
    assert.strictEqual(CHIEF_ENGINEER_CONTROL_ACTIONS.length, 31);
    assert.strictEqual(UI_CAPABILITIES.length, 14);

    const expectedCaps = [
      'council.chiefs.list',
      'council.chief.mailbox',
      'council.tasks.list',
      'council.tasks.create',
      'council.task.get',
      'council.task.run',
      'council.messages.list',
      'council.messages.send',
      'council.patch.compile',
      'council.patch.review',
      'council.patch.promote',
      'council.patch.rollback',
      'council.task.recover',
      'council.evidence.list'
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
    assert.ok(Number(schemaRow.v) >= 6, `Expected SQLite schema migration >= 6, got ${schemaRow.v}`);

    const tables = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'council_%'`)
      .all()
      .map((r: any) => r.name);
    for (const tbl of [
      'council_chiefs',
      'council_tasks',
      'council_messages',
      'council_message_acks',
      'council_patches'
    ]) {
      assert.ok(tables.includes(tbl), `Missing SQLite table '${tbl}'`);
    }

    const panelSrc = fs.readFileSync(path.join(root, 'src/components/CouncilModePanel.tsx'), 'utf8');
    const ceCtrlSrc = fs.readFileSync(path.join(root, 'src/components/ChiefEngineerControlView.tsx'), 'utf8');
    assert.ok(panelSrc.includes('/api/v1/council/tasks') && panelSrc.includes('/api/v1/council/chiefs'));
    assert.ok(ceCtrlSrc.includes('CouncilModePanel') && ceCtrlSrc.includes("setViewSurface('council')"));

    // 2. 6 Chief Actors & Mailbox Initialization
    console.log('2. Testing 6 Chief Engineer actor identities & mailboxes...');
    const unauthChiefs = await httpJson(baseUrl, 'GET', '/api/v1/council/chiefs');
    assert.strictEqual(unauthChiefs.status, 401);

    const chiefsRes = await httpJson(baseUrl, 'GET', '/api/v1/council/chiefs', { headers: readHeaders });
    assert.strictEqual(chiefsRes.status, 200);
    const chiefIds = chiefsRes.json.data.chiefs.map((c: any) => c.chiefId);
    for (const id of ['root-chief', 'planner-chief', 'builder-chief', 'auditor-chief', 'runner-chief', 'recovery-chief']) {
      assert.ok(chiefIds.includes(id), `Missing Chief actor '${id}'`);
    }
    const builderProfile = chiefsRes.json.data.chiefs.find((c: any) => c.chiefId === 'builder-chief');
    assert.strictEqual(builderProfile.canApproveSelf, false);
    assert.strictEqual(builderProfile.canMutateFiles, true);

    const mbRes = await httpJson(baseUrl, 'GET', '/api/v1/council/chiefs/auditor-chief/mailbox', { headers: readHeaders });
    assert.strictEqual(mbRes.status, 200);
    assert.strictEqual(mbRes.json.data.chief.chiefId, 'auditor-chief');
    assert.ok(Array.isArray(mbRes.json.data.inbox) && Array.isArray(mbRes.json.data.outbox));

    // 3. RBAC Enforcement & Anti-Impersonation / No Self-Approval
    console.log('3. Testing RBAC, anti-impersonation, and No Self-Approval guarantees...');
    const readCreateDenied = await httpJson(baseUrl, 'POST', '/api/v1/council/tasks', {
      headers: readHeaders,
      body: { goal: 'Should fail read scope', targetScope: ['test/__council_scope_probe.ts'] }
    });
    assert.strictEqual(readCreateDenied.status, 403);

    const scopeTaskRes = await httpJson(baseUrl, 'POST', '/api/v1/council/tasks', {
      headers: ctrlHeaders,
      body: {
        goal: 'Security & RBAC containment test task',
        targetScope: ['test/__council_scope_probe.ts']
      }
    });
    assert.strictEqual(scopeTaskRes.status, 201);
    const scopeTaskId = scopeTaskRes.json.data.task.taskId;
    createdTaskIds.push(scopeTaskId);

    // Trigger append-only protection test now that a real council_messages row exists
    assert.throws(() => {
      db.prepare("UPDATE council_messages SET outcome = 'tampered' WHERE task_id = ?").run(scopeTaskId);
    }, /append-only/i);
    assert.throws(() => {
      db.prepare('DELETE FROM council_messages WHERE task_id = ?').run(scopeTaskId);
    }, /append-only/i);
    assert.throws(() => {
      db.prepare("UPDATE job_evidence_ledger SET output_summary = 'tampered' WHERE job_id = ?").run(scopeTaskId);
    }, /append-only/i);

    // Impersonation blocked
    const impersonateRes = await httpJson(baseUrl, 'POST', '/api/v1/council/messages', {
      headers: ctrlHeaders,
      body: {
        taskId: scopeTaskId,
        senderChief: 'auditor-chief',
        recipientChief: 'root-chief',
        intent: 'APPROVE',
        authenticatedChiefId: 'builder-chief'
      }
    });
    assert.strictEqual(impersonateRes.status, 403);
    assert.strictEqual(impersonateRes.json.error.code, 'IDENTITY_IMPERSONATION_BLOCKED');

    // Out-of-scope intent blocked (builder-chief cannot emit APPROVE/PROMOTE)
    const outOfScopeMsg = await httpJson(baseUrl, 'POST', '/api/v1/council/messages', {
      headers: ctrlHeaders,
      body: {
        taskId: scopeTaskId,
        senderChief: 'builder-chief',
        recipientChief: 'root-chief',
        intent: 'APPROVE',
        authenticatedChiefId: 'builder-chief'
      }
    });
    assert.strictEqual(outOfScopeMsg.status, 403);
    assert.strictEqual(outOfScopeMsg.json.error.code, 'CHIEF_SCOPE_DENIED');

    // Path traversal & protected control path blocked at compile time
    const traversalPatch = await httpJson(baseUrl, 'POST', `/api/v1/council/tasks/${scopeTaskId}/patch`, {
      headers: ctrlHeaders,
      body: {
        authorChief: 'builder-chief',
        plan: {
          targetFiles: ['../outside_escape.ts'],
          reason: 'Attempt path escape',
          expectedEffect: 'Should be rejected',
          rollbackNotes: 'N/A rejected before write',
          validationSteps: ['ast-parse'],
          operations: [{ op: 'create', file: '../outside_escape.ts', content: 'export const x = 1;\n' }]
        }
      }
    });
    assert.strictEqual(traversalPatch.status, 403);

    const protectedEnvPatch = await httpJson(baseUrl, 'POST', `/api/v1/council/tasks/${scopeTaskId}/patch`, {
      headers: ctrlHeaders,
      body: {
        authorChief: 'builder-chief',
        plan: {
          targetFiles: ['.env'],
          reason: 'Attempt env tamper',
          expectedEffect: 'Should be rejected',
          rollbackNotes: 'N/A protected file',
          validationSteps: ['ast-parse'],
          operations: [{ op: 'append', file: '.env', content: '\nFOO=bar\n' }]
        }
      }
    });
    assert.strictEqual(protectedEnvPatch.status, 403);
    assert.strictEqual(protectedEnvPatch.json.error.code, 'PROTECTED_CONTROL_PATH_BLOCKED');

    const protectedAuthPatch = await httpJson(baseUrl, 'POST', `/api/v1/council/tasks/${scopeTaskId}/patch`, {
      headers: ctrlHeaders,
      body: {
        authorChief: 'builder-chief',
        plan: {
          targetFiles: ['src/server/sef/auth.ts'],
          reason: 'Attempt auth control-plane tamper',
          expectedEffect: 'Should be rejected',
          rollbackNotes: 'N/A protected auth module',
          validationSteps: ['ast-parse'],
          operations: [{ op: 'append', file: 'src/server/sef/auth.ts', content: '\n// probe\n' }]
        }
      }
    });
    assert.strictEqual(protectedAuthPatch.status, 403);
    assert.strictEqual(protectedAuthPatch.json.error.code, 'PROTECTED_CONTROL_PATH_BLOCKED');

    // Compile valid staged patch, test Self-Approval block & unverified promote block & RBAC
    const stagedCompile = await httpJson(baseUrl, 'POST', `/api/v1/council/tasks/${scopeTaskId}/patch`, {
      headers: ctrlHeaders,
      body: {
        authorChief: 'builder-chief',
        plan: {
          targetFiles: ['test/__council_scope_probe.ts'],
          reason: 'Compile probe patch for self-approval & promote gate checks',
          expectedEffect: 'Stages pure helper without modifying disk until approved',
          rollbackNotes: 'Unlink test/__council_scope_probe.ts via recovery-chief snapshot.',
          validationSteps: ['syntax-ast:test/__council_scope_probe.ts'],
          operations: [
            {
              op: 'create',
              file: 'test/__council_scope_probe.ts',
              content: 'export function scopeProbeAdd(a: number, b: number): number {\n  return a + b;\n}\n'
            }
          ]
        }
      }
    });
    assert.strictEqual(stagedCompile.status, 201);
    const scopePatchId = stagedCompile.json.data.patch.patchId;
    createdPatchIds.push(scopePatchId);
    // File MUST NOT exist on disk yet after compile!
    assert.strictEqual(fs.existsSync(path.join(root, 'test/__council_scope_probe.ts')), false);

    // council:control lacks council:approve -> 403 on review and promote
    const ctrlReviewForbidden = await httpJson(baseUrl, 'POST', `/api/v1/council/patches/${scopePatchId}/review`, {
      headers: ctrlHeaders,
      body: { reviewerChief: 'auditor-chief' }
    });
    assert.strictEqual(ctrlReviewForbidden.status, 403);

    const ctrlPromoteForbidden = await httpJson(baseUrl, 'POST', `/api/v1/council/patches/${scopePatchId}/promote`, {
      headers: ctrlHeaders,
      body: { operatorApproved: true }
    });
    assert.strictEqual(ctrlPromoteForbidden.status, 403);

    // Self-approval blocked even with council:approve token
    const selfReviewRes = await httpJson(baseUrl, 'POST', `/api/v1/council/patches/${scopePatchId}/review`, {
      headers: approveHeaders,
      body: { reviewerChief: 'builder-chief', decision: 'APPROVE' }
    });
    assert.strictEqual(selfReviewRes.status, 403);
    assert.strictEqual(selfReviewRes.json.error.code, 'SELF_APPROVAL_PROHIBITED');

    // Promote without independent approval -> 409 MISSING_INDEPENDENT_APPROVAL
    const promoteUnapproved = await httpJson(baseUrl, 'POST', `/api/v1/council/patches/${scopePatchId}/promote`, {
      headers: approveHeaders,
      body: {}
    });
    assert.strictEqual(promoteUnapproved.status, 409);
    assert.strictEqual(promoteUnapproved.json.error.code, 'MISSING_INDEPENDENT_APPROVAL');

    // 4. Happy-Path Local-First Full Council Cycle & Deterministic Rollback
    console.log('4. Testing local-first full Council cycle (Lease->Plan->Build->Audit->Verify->Promote) & Rollback...');
    const happyRel = 'test/__council_happy_probe.ts';
    const happyAbs = path.join(root, happyRel);
    const happyContent =
      'export function councilDeterministicMultiply(a: number, b: number): number {\n  return a * b;\n}\n';

    const happyCreate = await httpJson(baseUrl, 'POST', '/api/v1/council/tasks', {
      headers: ctrlHeaders,
      body: {
        goal: 'Create pure arithmetic helper via full Council governance cycle',
        targetScope: [happyRel],
        patchPlan: {
          targetFiles: [happyRel],
          reason: 'Verify end-to-end local-first multi-chief patch compiler pipeline',
          expectedEffect: 'Writes pure AST-verified helper to test/__council_happy_probe.ts',
          rollbackNotes: 'Remove test/__council_happy_probe.ts from pre-patch snapshot.',
          validationSteps: ['syntax-ast:test/__council_happy_probe.ts', 'security-pattern-gate'],
          operations: [{ op: 'create', file: happyRel, content: happyContent }]
        }
      }
    });
    assert.strictEqual(happyCreate.status, 201);
    const happyTaskId = happyCreate.json.data.task.taskId;
    createdTaskIds.push(happyTaskId);

    const happyRun = await httpJson(baseUrl, 'POST', `/api/v1/council/tasks/${happyTaskId}/run`, {
      headers: ctrlHeaders,
      body: { autoPromote: true }
    });
    assert.strictEqual(happyRun.status, 200);
    const happyBundle = happyRun.json.data;
    assert.strictEqual(happyBundle.task.state, 'completed');
    assert.strictEqual(happyBundle.task.verificationStatus, 'passed');
    assert.strictEqual(happyBundle.task.debate.status, 'consensus');
    assert.strictEqual(happyBundle.task.debate.recommendation, 'PROMOTE');
    assert.strictEqual(happyBundle.durableJob.status, 'completed');
    assert.strictEqual(happyBundle.durableJob.verified, true);
    assert.strictEqual(happyBundle.patches.length, 1);
    const happyPatch = happyBundle.patches[0];
    createdPatchIds.push(happyPatch.patchId);
    assert.strictEqual(happyPatch.status, 'PROMOTED');
    assert.strictEqual(fs.existsSync(happyAbs), true);
    assert.strictEqual(fs.readFileSync(happyAbs, 'utf8'), happyContent);

    const intents = happyBundle.messages.map((m: any) => m.intent);
    for (const expectedIntent of ['TASK_ASSIGN', 'PLAN_PROPOSE', 'PATCH_SUBMIT', 'APPROVE', 'VERIFY_RESULT', 'ROOT_ADJUDICATE', 'PROMOTE']) {
      assert.ok(intents.includes(expectedIntent), `Missing durable message intent '${expectedIntent}'`);
    }
    assert.ok(happyBundle.messages.every((m: any) => typeof m.payloadSha256 === 'string' && m.payloadSha256.length === 64));

    // Rollback happy patch -> removes created file & logs rollback_executed evidence
    const happyRollback = await httpJson(baseUrl, 'POST', `/api/v1/council/patches/${happyPatch.patchId}/rollback`, {
      headers: ctrlHeaders,
      body: { reason: 'Clean rollback verification' }
    });
    assert.strictEqual(happyRollback.status, 200);
    assert.strictEqual(happyRollback.json.data.patch.status, 'ROLLED_BACK');
    assert.strictEqual(fs.existsSync(happyAbs), false, 'Rollback failed to remove created probe file');

    const evAfterRollback = await httpJson(baseUrl, 'GET', `/api/v1/council/evidence?taskId=${happyTaskId}`, {
      headers: readHeaders
    });
    assert.strictEqual(evAfterRollback.status, 200);
    assert.ok(evAfterRollback.json.data.items.some((e: any) => e.action === 'patch_promoted'));
    assert.ok(evAfterRollback.json.data.items.some((e: any) => e.action === 'rollback_executed'));

    // 5. Adversarial Contradiction / Auditor VETO Path (eval() construct never hits disk)
    console.log('5. Testing adversarial Auditor Chief VETO on dangerous eval() patch...');
    const vetoRel = 'test/__council_veto_probe.ts';
    const vetoAbs = path.join(root, vetoRel);
    const vetoCreate = await httpJson(baseUrl, 'POST', '/api/v1/council/tasks', {
      headers: ctrlHeaders,
      body: {
        goal: 'Adversarial dynamic eval injection probe',
        targetScope: [vetoRel],
        patchPlan: {
          targetFiles: [vetoRel],
          reason: 'Test Auditor Chief independent veto of unsafe dynamic execution',
          expectedEffect: 'Must be VETOED before verification or promotion',
          rollbackNotes: 'Target file is never created because Auditor blocks apply.',
          validationSteps: ['syntax-ast:test/__council_veto_probe.ts'],
          operations: [
            {
              op: 'create',
              file: vetoRel,
              content: 'export function unsafeEval(expr: string) {\n  return eval(expr);\n}\n'
            }
          ]
        }
      }
    });
    assert.strictEqual(vetoCreate.status, 201);
    const vetoTaskId = vetoCreate.json.data.task.taskId;
    createdTaskIds.push(vetoTaskId);

    const vetoRun = await httpJson(baseUrl, 'POST', `/api/v1/council/tasks/${vetoTaskId}/run`, {
      headers: ctrlHeaders,
      body: { autoPromote: true }
    });
    assert.strictEqual(vetoRun.status, 200);
    const vetoBundle = vetoRun.json.data;
    assert.strictEqual(vetoBundle.task.state, 'blocked');
    assert.strictEqual(vetoBundle.task.debate.status, 'vetoed');
    assert.strictEqual(vetoBundle.task.debate.recommendation, 'REJECT_AND_REMEDIATE');
    assert.ok(vetoBundle.task.contradictions.some((c: string) => c.includes('eval()')));
    assert.strictEqual(fs.existsSync(vetoAbs), false, 'Vetoed file must never be written to disk');

    const vetoPatch = vetoBundle.patches[0];
    createdPatchIds.push(vetoPatch.patchId);
    assert.strictEqual(vetoPatch.status, 'VETOED');

    const promoteVetoed = await httpJson(baseUrl, 'POST', `/api/v1/council/patches/${vetoPatch.patchId}/promote`, {
      headers: approveHeaders,
      body: { operatorApproved: true }
    });
    assert.strictEqual(promoteVetoed.status, 409);
    assert.strictEqual(promoteVetoed.json.error.code, 'AUDITOR_VETO_ACTIVE');

    // 6. Checkpointed Pause -> Stale Lease Reclaim -> Resume without Duplicate Step 1/2 Messages -> Idempotent Resume
    console.log('6. Testing checkpointed pause, stale lease reclaim, resume continuity, and idempotency...');
    const recRel = 'test/__council_recovery_probe.ts';
    const recAbs = path.join(root, recRel);
    const recCreate = await httpJson(baseUrl, 'POST', '/api/v1/council/tasks', {
      headers: ctrlHeaders,
      body: {
        goal: 'Checkpointed pause and stale lease recovery verification',
        targetScope: [recRel],
        patchPlan: {
          targetFiles: [recRel],
          reason: 'Verify step checkpointing and idempotent resume without re-running planner',
          expectedEffect: 'Completes safely after reclaim-lease + resume',
          rollbackNotes: 'Delete test/__council_recovery_probe.ts via rollback endpoint.',
          validationSteps: ['syntax-ast:test/__council_recovery_probe.ts'],
          operations: [{ op: 'create', file: recRel, content: 'export const RECOVERY_OK = true;\n' }]
        }
      }
    });
    assert.strictEqual(recCreate.status, 201);
    const recTaskId = recCreate.json.data.task.taskId;
    createdTaskIds.push(recTaskId);

    const stopAt2 = await httpJson(baseUrl, 'POST', `/api/v1/council/tasks/${recTaskId}/run`, {
      headers: ctrlHeaders,
      body: { stopAfterStep: 2 }
    });
    assert.strictEqual(stopAt2.status, 200);
    assert.strictEqual(stopAt2.json.data.task.checkpointStep, 2);
    assert.strictEqual(stopAt2.json.data.task.state, 'planning');
    const planMsgCountBefore = stopAt2.json.data.messages.filter((m: any) => m.intent === 'PLAN_PROPOSE').length;
    assert.strictEqual(planMsgCountBefore, 1);

    // Pause cleanly
    const pauseRes = await httpJson(baseUrl, 'POST', `/api/v1/council/tasks/${recTaskId}/recover`, {
      headers: ctrlHeaders,
      body: { action: 'pause', reason: 'Operator pause probe at checkpoint 2' }
    });
    assert.strictEqual(pauseRes.status, 200);
    assert.strictEqual(pauseRes.json.data.bundle.task.state, 'waiting_for_input');

    // Simulate worker crash with expired lease in SQLite
    const expiredTs = new Date(Date.now() - 60_000).toISOString();
    db.prepare(
      `UPDATE durable_jobs SET lease_status = 'held', lease_expires_at = ? WHERE job_id = ?`
    ).run(expiredTs, recTaskId);
    db.prepare(`UPDATE council_tasks SET lease_expires_at = ? WHERE task_id = ?`).run(expiredTs, recTaskId);

    const reclaimRes = await httpJson(baseUrl, 'POST', `/api/v1/council/tasks/${recTaskId}/recover`, {
      headers: ctrlHeaders,
      body: { action: 'reclaim-lease', reason: 'Detected expired worker lease' }
    });
    assert.strictEqual(reclaimRes.status, 200);
    assert.strictEqual(reclaimRes.json.data.bundle.task.state, 'resumed');

    const resumeRunRes = await httpJson(baseUrl, 'POST', `/api/v1/council/tasks/${recTaskId}/recover`, {
      headers: ctrlHeaders,
      body: { action: 'resume', reason: 'Continue remaining steps from checkpoint 2', runRemainingSteps: true }
    });
    assert.strictEqual(resumeRunRes.status, 200);
    const recCompleted = resumeRunRes.json.data.bundle;
    assert.strictEqual(recCompleted.task.state, 'completed');
    assert.strictEqual(fs.existsSync(recAbs), true);
    const planMsgCountAfter = recCompleted.messages.filter((m: any) => m.intent === 'PLAN_PROPOSE').length;
    assert.strictEqual(planMsgCountAfter, 1, 'Planner Step 2 should NOT duplicate on checkpoint resume');

    // Idempotent second resume on already completed task
    const idempotentResume = await httpJson(baseUrl, 'POST', `/api/v1/council/tasks/${recTaskId}/recover`, {
      headers: ctrlHeaders,
      body: { action: 'resume', runRemainingSteps: true }
    });
    assert.strictEqual(idempotentResume.status, 200);
    assert.strictEqual(idempotentResume.json.data.idempotent, true);
    assert.strictEqual(idempotentResume.json.data.alreadyCompleted, true);

    const recPatchId = recCompleted.patches[0].patchId;
    createdPatchIds.push(recPatchId);
    await httpJson(baseUrl, 'POST', `/api/v1/council/patches/${recPatchId}/rollback`, {
      headers: ctrlHeaders,
      body: { reason: 'Cleanup recovery probe' }
    });
    assert.strictEqual(fs.existsSync(recAbs), false);

    // 7. High-Risk Explicit Operator Approval Gate
    console.log('7. Testing high-risk patch hold at waiting_for_input and explicit operator approval gate...');
    const hrRel = 'test/__council_highrisk_probe.ts';
    const hrAbs = path.join(root, hrRel);
    const hrCreate = await httpJson(baseUrl, 'POST', '/api/v1/council/tasks', {
      headers: ctrlHeaders,
      body: {
        goal: 'High-risk network primitive detection and explicit operator gate test',
        targetScope: [hrRel],
        patchPlan: {
          targetFiles: [hrRel],
          reason: 'Verify fetch() triggers highRisk hold requiring operatorApproved=true',
          expectedEffect: 'Halts at waiting_for_input until explicitly promoted with council:approve',
          rollbackNotes: 'Delete test/__council_highrisk_probe.ts after verification.',
          validationSteps: ['syntax-ast:test/__council_highrisk_probe.ts'],
          operations: [
            {
              op: 'create',
              file: hrRel,
              content: "export async function hrHealthPing() {\n  return fetch('http://127.0.0.1:3000/api/v1/health');\n}\n"
            }
          ]
        }
      }
    });
    assert.strictEqual(hrCreate.status, 201);
    const hrTaskId = hrCreate.json.data.task.taskId;
    createdTaskIds.push(hrTaskId);

    const hrRun = await httpJson(baseUrl, 'POST', `/api/v1/council/tasks/${hrTaskId}/run`, {
      headers: ctrlHeaders,
      body: { autoPromote: true, operatorApproved: false }
    });
    assert.strictEqual(hrRun.status, 200);
    const hrBundle = hrRun.json.data;
    assert.strictEqual(hrBundle.task.state, 'waiting_for_input');
    assert.strictEqual(hrBundle.task.highRisk, true);
    assert.strictEqual(hrBundle.task.debate.recommendation, 'HOLD_FOR_OPERATOR_APPROVAL');
    assert.strictEqual(fs.existsSync(hrAbs), false);

    const hrPatchId = hrBundle.patches[0].patchId;
    createdPatchIds.push(hrPatchId);

    // Promote without operatorApproved=true fails 403
    const hrMissingApproval = await httpJson(baseUrl, 'POST', `/api/v1/council/patches/${hrPatchId}/promote`, {
      headers: approveHeaders,
      body: { operatorApproved: false }
    });
    assert.strictEqual(hrMissingApproval.status, 403);
    assert.strictEqual(hrMissingApproval.json.error.code, 'HIGH_RISK_OPERATOR_APPROVAL_REQUIRED');

    // Promote with explicit operatorApproved=true + council:approve token succeeds
    const hrPromoteOk = await httpJson(baseUrl, 'POST', `/api/v1/council/patches/${hrPatchId}/promote`, {
      headers: approveHeaders,
      body: { operatorApproved: true }
    });
    assert.strictEqual(hrPromoteOk.status, 200);
    assert.strictEqual(hrPromoteOk.json.data.patch.status, 'PROMOTED');
    assert.strictEqual(hrPromoteOk.json.data.bundle.task.state, 'completed');
    assert.strictEqual(fs.existsSync(hrAbs), true);

    await httpJson(baseUrl, 'POST', `/api/v1/council/patches/${hrPatchId}/rollback`, {
      headers: adminHeaders,
      body: { reason: 'Cleanup high-risk probe file' }
    });
    assert.strictEqual(fs.existsSync(hrAbs), false);

    // List tasks & messages pagination check
    const listTasksRes = await httpJson(baseUrl, 'GET', '/api/v1/council/tasks?limit=20', { headers: readHeaders });
    assert.strictEqual(listTasksRes.status, 200);
    assert.ok(listTasksRes.json.data.total >= 4);

    const listMsgsRes = await httpJson(baseUrl, 'GET', `/api/v1/council/messages?taskId=${happyTaskId}`, {
      headers: readHeaders
    });
    assert.strictEqual(listMsgsRes.status, 200);
    assert.ok(listMsgsRes.json.data.items.length >= 6);

    console.log('\nALL CHIEF ENGINEER COUNCIL MODE TESTS PASSED.');
  } finally {
    try {
      (server as any).closeAllConnections?.();
    } catch {
      // ignore
    }
    await new Promise<void>(resolve => server.close(() => resolve()));

    for (const fileAbs of probeFilesToCleanup) {
      try {
        if (fs.existsSync(fileAbs)) fs.unlinkSync(fileAbs);
      } catch {
        // ignore
      }
    }

    const db = getDb();
    // Delete mutable test rows ONLY — NEVER delete immutable council_messages or job_evidence_ledger
    if (createdPatchIds.length > 0) {
      try {
        const delPatch = db.prepare('DELETE FROM council_patches WHERE patch_id = ?');
        for (const pid of createdPatchIds) delPatch.run(pid);
      } catch {
        // ignore
      }
    }
    if (createdTaskIds.length > 0) {
      try {
        const delTask = db.prepare('DELETE FROM council_tasks WHERE task_id = ?');
        const delCp = db.prepare('DELETE FROM job_checkpoints WHERE job_id = ?');
        const delJob = db.prepare('DELETE FROM durable_jobs WHERE job_id = ?');
        for (const tid of createdTaskIds) {
          delTask.run(tid);
          delCp.run(tid);
          delJob.run(tid);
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
