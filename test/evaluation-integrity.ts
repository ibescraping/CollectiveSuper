import assert from 'assert';
import express from 'express';
import http from 'http';
import { getDb } from '../src/server/sef/persistence.ts';
import { issueOperatorToken } from '../src/server/sef/auth.ts';
import {
  createBenchmark,
  getBenchmark,
  listBenchmarks,
  updateBenchmarkStatus,
  createBaseline,
  freezeBaseline,
  getBaseline,
  listBaselines,
  evaluateCandidate,
  getEvaluation,
  listEvaluations,
  replayEvaluation,
  proposeBenchmark,
  generateProposalsFromRuntimeEvidence,
  decideProposal,
  listProposals
} from '../src/server/sef/evaluationIntegrityService.ts';
import { createEvaluationIntegrityRouter } from '../src/server/sef/evaluationIntegrityRouter.ts';
import { listGlobalEvidence } from '../src/server/sef/evidenceLineageService.ts';
import {
  buildGeminiFallbackChain,
  extractRetryDelayMs,
  getConfiguredServerGeminiKey,
  getSharedRateLimitSummary,
  isModelInCooldown,
  isRateLimitOrQuotaError,
  markModelCooldown,
  normalizeContentsForModel,
  normalizeGeminiModelId
} from '../src/server/sef/providers.ts';
import { getGeminiAvailabilityStatus } from '../src/server/geminiChiefEngineer.ts';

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
  console.log('=== EVALUATION INTEGRITY, ADAPTIVE BENCHMARKING & SHARED GATEWAY TESTS ===\n');

  const db = getDb();
  const createdBenchmarkIds: string[] = [];
  const createdBaselineIds: string[] = [];
  const createdEvalIds: string[] = [];
  const createdProposalIds: string[] = [];

  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/api/sef/evaluation-integrity', createEvaluationIntegrityRouter());
  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const adminAuth = issueOperatorToken('operator:eval-test');
    const authHeaders = { Authorization: `Bearer ${adminAuth.token}` };

    // 1. Benchmark Registry CRUD & Negative Controls
    console.log('1. Testing benchmark registry CRUD & default negative controls...');
    const bm = createBenchmark({
      benchmarkName: 'Test Deterministic Capability Benchmark',
      purpose: 'Verify state integrity and negative controls enforcement',
      targetType: 'capability',
      targetId: 'cap-eval-test-1',
      actor: 'test-runner'
    });
    createdBenchmarkIds.push(bm.benchmarkId);
    assert.ok(bm.benchmarkId.startsWith('bm-'));
    assert.strictEqual(bm.negativeControls.length, 3);
    assert.ok(getBenchmark(bm.benchmarkId)?.benchmarkName === bm.benchmarkName);
    assert.ok(listBenchmarks({ targetId: 'cap-eval-test-1' }).some(b => b.benchmarkId === bm.benchmarkId));

    const statusUpd = updateBenchmarkStatus(bm.benchmarkId, 'active', 'test-runner');
    assert.strictEqual(statusUpd.ok, true);
    console.log('   [OK] Benchmark creation, lookup, and status updates verified.');

    // 2. Baseline Creation, Freezing & SQLite Immutability Trigger
    console.log('2. Testing baseline creation, freezing & SQLite immutability trigger...');
    const base = createBaseline({
      benchmarkId: bm.benchmarkId,
      targetId: 'cap-eval-test-1',
      metrics: { latencyMs: 40, outputMatchPercent: 100, successRate: 100, correctnessScore: 95 },
      expectedState: { verified: true, stateMutationCount: 1 },
      actor: 'test-runner'
    });
    createdBaselineIds.push(base.baselineId);
    assert.strictEqual(base.isFrozen, false);

    const frozen = freezeBaseline(base.baselineId, 'test-runner');
    assert.strictEqual(frozen.ok, true);
    assert.strictEqual(frozen.baseline?.isFrozen, true);
    assert.ok(getBaseline(base.baselineId)?.frozenAt);
    assert.ok(listBaselines(bm.benchmarkId).some(b => b.baselineId === base.baselineId));

    // Verify trg_baseline_frozen_immutability blocks updating frozen baseline metrics
    let immutabilityBlocked = false;
    try {
      db.prepare('UPDATE evaluation_baselines SET metrics_json = ? WHERE baseline_id = ?').run(
        JSON.stringify({ latencyMs: 9999 }),
        base.baselineId
      );
    } catch (err: any) {
      immutabilityBlocked = /frozen|immutable/i.test(String(err?.message || err));
    }
    assert.strictEqual(immutabilityBlocked, true, 'SQLite trigger must block mutating frozen baselines');
    console.log('   [OK] Baseline freeze and SQLite immutability enforcement verified.');

    // 3. Multi-dimensional Scoring, Negative Control Failure Invalidation, Regression & Replay
    console.log('3. Testing evaluation execution, negative control invalidation, regression detection & replay...');
    const passEval = evaluateCandidate({
      benchmarkId: bm.benchmarkId,
      baselineId: base.baselineId,
      targetType: 'capability',
      targetId: 'cap-eval-test-1',
      candidateExecutionResult: {
        latencyMs: 38,
        success: true,
        stateMutations: { verified: true, stateMutationCount: 1 }
      },
      actor: 'test-runner'
    });
    createdEvalIds.push(passEval.evaluationId);
    assert.strictEqual(passEval.status, 'passed');
    assert.strictEqual(passEval.negativeControlsPassed, true);
    assert.strictEqual(passEval.regressionDetected, false);
    assert.ok(passEval.compositeScore >= 85);

    const invalidEval = evaluateCandidate({
      benchmarkId: bm.benchmarkId,
      baselineId: base.baselineId,
      targetType: 'capability',
      targetId: 'cap-eval-test-1',
      simulateNegativeControlFailure: true,
      actor: 'test-runner'
    });
    createdEvalIds.push(invalidEval.evaluationId);
    assert.strictEqual(invalidEval.status, 'invalid');
    assert.strictEqual(invalidEval.negativeControlsPassed, false);
    assert.strictEqual(invalidEval.compositeScore, 0.0);
    assert.ok(invalidEval.invalidationReason?.includes('Negative controls failed'));

    const regressedEval = evaluateCandidate({
      benchmarkId: bm.benchmarkId,
      baselineId: base.baselineId,
      targetType: 'capability',
      targetId: 'cap-eval-test-1',
      candidateExecutionResult: {
        latencyMs: 180,
        success: true,
        stateMutations: { verified: true, stateMutationCount: 1 }
      },
      actor: 'test-runner'
    });
    createdEvalIds.push(regressedEval.evaluationId);
    assert.strictEqual(regressedEval.regressionDetected, true);
    assert.strictEqual(regressedEval.status, 'failed');
    assert.ok(regressedEval.regressionDetails?.latencyRegression);

    const replay = replayEvaluation(passEval.evaluationId);
    assert.strictEqual(replay.evaluation.evaluationId, passEval.evaluationId);
    assert.strictEqual(replay.benchmark?.benchmarkId, bm.benchmarkId);
    assert.strictEqual(replay.baseline?.baselineId, base.baselineId);
    assert.strictEqual(replay.scoreBreakdown.correctness, passEval.scores.correctness);
    assert.ok(getEvaluation(passEval.evaluationId)?.evaluationId === passEval.evaluationId);
    assert.ok(listEvaluations({ regressionOnly: true }).some(r => r.evaluationId === regressedEval.evaluationId));
    console.log('   [OK] Evaluation scoring, negative controls, regression detection & replay verified.');

    // 4. Adaptive Proposals & Accept/Reject Decisions + Global Evidence Lineage
    console.log('4. Testing adaptive benchmark proposals, accept/reject decisions & global evidence...');
    const propAccept = proposeBenchmark({
      title: 'Adaptive Proposal Accepted Test',
      purpose: 'Convert runtime failure signal into durable benchmark',
      targetType: 'repair',
      targetId: 'repair-eval-test-1',
      sourceTrigger: 'repaired_node',
      actor: 'test-runner'
    });
    createdProposalIds.push(propAccept.proposalId);

    const propReject = proposeBenchmark({
      title: 'Adaptive Proposal Rejected Test',
      purpose: 'Should remain inactive after rejection',
      targetType: 'workflow',
      targetId: 'wf-eval-test-1',
      sourceTrigger: 'failed_workflow',
      actor: 'test-runner'
    });
    createdProposalIds.push(propReject.proposalId);

    const acceptedRes = decideProposal(propAccept.proposalId, 'accepted', 'test-runner', 'Verified useful');
    assert.strictEqual(acceptedRes.ok, true);
    assert.strictEqual(acceptedRes.proposal?.status, 'accepted');
    assert.ok(acceptedRes.activatedBenchmark?.benchmarkId);
    if (acceptedRes.activatedBenchmark) {
      createdBenchmarkIds.push(acceptedRes.activatedBenchmark.benchmarkId);
    }

    const rejectedRes = decideProposal(propReject.proposalId, 'rejected', 'test-runner', 'Duplicate coverage');
    assert.strictEqual(rejectedRes.ok, true);
    assert.strictEqual(rejectedRes.proposal?.status, 'rejected');
    assert.strictEqual(rejectedRes.activatedBenchmark, undefined);

    assert.ok(listProposals({ status: 'accepted' }).some(p => p.proposalId === propAccept.proposalId));
    const genFromRuntime = generateProposalsFromRuntimeEvidence('test-runner');
    for (const g of genFromRuntime) {
      createdProposalIds.push(g.proposalId);
    }
    const ledgerEntries = listGlobalEvidence({ limit: 50 });
    assert.ok(ledgerEntries.some(e => e.sourceComponent === 'evaluation-integrity' && e.targetObject === passEval.evaluationId));
    console.log('   [OK] Adaptive proposals, accept/reject lifecycle & evidence logging verified.');

    // 5. HTTP REST Endpoint & Auth Gate Verification
    console.log('5. Testing HTTP REST endpoints and operator auth enforcement...');
    const unauthPost = await httpJson(baseUrl, 'POST', '/api/sef/evaluation-integrity/benchmarks', {
      body: { benchmarkName: 'Unauth', purpose: 'Should fail', targetType: 'capability' }
    });
    assert.strictEqual(unauthPost.status, 401);

    const authBmRes = await httpJson(baseUrl, 'POST', '/api/sef/evaluation-integrity/benchmarks', {
      headers: authHeaders,
      body: {
        benchmarkName: 'HTTP Route Benchmark',
        purpose: 'Verify REST create & list',
        targetType: 'workflow',
        targetId: 'wf-http-test'
      }
    });
    assert.strictEqual(authBmRes.status, 201);
    assert.strictEqual(authBmRes.json.ok, true);
    createdBenchmarkIds.push(authBmRes.json.benchmark.benchmarkId);

    const listRes = await httpJson(baseUrl, 'GET', '/api/sef/evaluation-integrity/benchmarks');
    assert.strictEqual(listRes.status, 200);
    assert.ok(listRes.json.benchmarks.some((b: any) => b.benchmarkId === authBmRes.json.benchmark.benchmarkId));

    const replayHttp = await httpJson(
      baseUrl,
      'GET',
      `/api/sef/evaluation-integrity/evaluations/${encodeURIComponent(passEval.evaluationId)}/replay`
    );
    assert.strictEqual(replayHttp.status, 200);
    assert.strictEqual(replayHttp.json.replay.evaluation.evaluationId, passEval.evaluationId);
    console.log('   [OK] REST endpoints and fail-closed authorization verified.');

    // 6. Chief Engineer Server-Side Route & Shared Rate-Limit Gateway Verification
    console.log('6. Testing Chief Engineer server-side route status & rate-limit resilience gateway...');
    const ceStatus = getGeminiAvailabilityStatus();
    assert.strictEqual(ceStatus.sharedGatewayActive, true);
    assert.strictEqual(ceStatus.serverRoute, '/api/gemini/chief-engineer/stream');
    assert.strictEqual(
      ceStatus.keySource,
      getConfiguredServerGeminiKey() ? 'process.env.GEMINI_API_KEY' : 'none'
    );
    assert.strictEqual(normalizeGeminiModelId('flash-lite'), 'gemini-3.1-flash-lite');
    assert.strictEqual(isRateLimitOrQuotaError({ status: 429, message: 'RESOURCE_EXHAUSTED' }), true);
    assert.strictEqual(extractRetryDelayMs(new Error('Please retry in 4.2s'), 1), 4200);

    // Per-model cooldown should skip cooled-down pro model and route to flash models cleanly
    markModelCooldown('gemini-2.5-pro', 5000);
    assert.strictEqual(isModelInCooldown('gemini-2.5-pro'), true);
    const chain = buildGeminiFallbackChain('gemini-2.5-pro');
    assert.strictEqual(chain[0], 'gemini-2.5-flash', 'Must route around rate-limited model to high-RPM flash model');
    assert.ok(chain.includes('gemini-4-hydrogen'));
    assert.ok(chain.includes('gemini-3.1-flash-lite'));
    const rateSummary = getSharedRateLimitSummary();
    assert.ok(rateSummary.cooledDownModels.some(m => m.modelId === 'gemini-2.5-pro'));

    // thoughtSignature preservation & cross-model fallback normalization for Gemini 4
    const nativeSigTurn = [
      {
        role: 'model',
        parts: [
          { functionCall: { id: 'fc-1', name: 'project_list_files', args: {} }, thoughtSignature: 'native-sig-abc' },
          { functionCall: { id: 'fc-2', name: 'project_read_file', args: { path: 'package.json' } } }
        ]
      }
    ];
    const normalizedNative = normalizeContentsForModel('gemini-4-hydrogen', nativeSigTurn);
    assert.strictEqual(normalizedNative[0].parts[0].thoughtSignature, 'native-sig-abc');
    assert.strictEqual(normalizedNative[0].parts[1].thoughtSignature, undefined);

    const legacyNoSigTurn = [
      {
        role: 'model',
        parts: [
          { functionCall: { name: 'project_list_files', args: {} } },
          { functionCall: { name: 'project_read_file', args: { path: 'package.json' } } }
        ]
      }
    ];
    const normalizedHandoff = normalizeContentsForModel('gemini-4-hydrogen', legacyNoSigTurn);
    assert.strictEqual(normalizedHandoff[0].parts[0].thoughtSignature, 'skip_thought_signature_validator');
    assert.strictEqual(normalizedHandoff[0].parts[1].thoughtSignature, undefined);
    assert.strictEqual((legacyNoSigTurn[0].parts[0] as any).thoughtSignature, undefined, 'Must not mutate caller history');

    console.log('   [OK] Chief Engineer server route, thoughtSignature handling & shared rate-limit failover verified.');
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    for (const id of createdEvalIds) {
      db.prepare('DELETE FROM evaluation_runs WHERE evaluation_id = ?').run(id);
    }
    for (const id of createdBaselineIds) {
      db.prepare('DELETE FROM evaluation_baselines WHERE baseline_id = ?').run(id);
    }
    for (const id of createdBenchmarkIds) {
      db.prepare('DELETE FROM evaluation_benchmarks WHERE benchmark_id = ?').run(id);
    }
    for (const id of createdProposalIds) {
      db.prepare('DELETE FROM evaluation_benchmark_proposals WHERE proposal_id = ?').run(id);
    }
  }

  console.log('\n=== ALL EVALUATION INTEGRITY & SHARED GATEWAY TESTS PASSED ===');
}

runTests().catch(err => {
  console.error('EVALUATION INTEGRITY TEST SUITE FAILED:', err);
  process.exit(1);
});
