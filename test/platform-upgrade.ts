import assert from 'assert';
import fs from 'fs';
import path from 'path';
import http from 'http';
import express from 'express';
import { createApiV1Router } from '../src/server/apiV1Router.ts';
import {
  issueOperatorToken,
  issueExternalAgentToken,
  revokeExternalAgentToken
} from '../src/server/sef/auth.ts';
import { getDb } from '../src/server/sef/persistence.ts';
import { moduleLoader } from '../src/server/moduleLoader.ts';
import { normalizeGeminiModelId } from '../src/server/sef/providers.ts';
import { UI_CAPABILITIES, getParityAudit } from '../src/server/unifiedCapabilityRegistry.ts';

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
  console.log('=== PLATFORM UPGRADE REGRESSION & PARITY TESTS ===\n');

  const root = process.cwd();
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/v1', createApiV1Router());

  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as any;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const mintedTokenIds: string[] = [];
  const createdAdrIds: string[] = [];
  const createdTaskIds: string[] = [];
  const createdDefectIds: string[] = [];
  const createdEvidenceIds: string[] = [];
  const createdBenchmarkRunIds: string[] = [];

  try {
    const adminAuth = issueOperatorToken('operator:platform-upgrade-test');
    const adminHeaders = { Authorization: `Bearer ${adminAuth.token}` };

    const scopedReadTok = issueExternalAgentToken({
      label: 'platform-upgrade-readonly',
      capabilities: ['brain:read', 'benchmarks:read', 'models:read'],
      createdBy: 'test-runner'
    });
    assert.ok(scopedReadTok.ok);
    mintedTokenIds.push(scopedReadTok.record.tokenId);
    const readHeaders = { Authorization: `Bearer ${scopedReadTok.token}` };

    // 1. Unified Capability Registry & Cross-Layer Parity
    console.log('1. Testing Unified Capability Registry & 100% UI-to-API Parity...');
    const regRes = await httpJson(baseUrl, 'GET', '/api/v1/unified-registry');
    assert.strictEqual(regRes.status, 200);
    assert.strictEqual(regRes.json.success, true);
    assert.ok(Array.isArray(regRes.json.data) && regRes.json.data.length >= 100);

    const parityRes = await httpJson(baseUrl, 'GET', '/api/v1/unified-registry/parity');
    assert.strictEqual(parityRes.status, 200);
    assert.strictEqual(parityRes.json.data.uiCoverage.missingApiBacking.length, 0);
    assert.strictEqual(
      parityRes.json.data.uiCoverage.withApiBacking,
      UI_CAPABILITIES.length
    );
    const directParity = getParityAudit();
    assert.strictEqual(directParity.uiCoverage.totalUiViews, 18);
    assert.ok(directParity.byKind['worker-action'] >= 31);

    // Verify lazy UI wiring and navigation parity in frontend files
    const topBarSrc = fs.readFileSync(path.join(root, 'src/components/TerminalTopBar.tsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
    const apiViewSrc = fs.readFileSync(path.join(root, 'src/components/ApiEndpointsView.tsx'), 'utf8');
    const modelsViewSrc = fs.readFileSync(path.join(root, 'src/components/ModelsProvidersView.tsx'), 'utf8');
    assert.ok(topBarSrc.includes("'project-brain'") && topBarSrc.includes("'benchmarks'"));
    assert.ok(appSrc.includes('useLazyModule') && appSrc.includes('prefetchModule'));
    assert.ok(appSrc.includes("'project-brain'") && appSrc.includes("'benchmarks'"));
    assert.ok(apiViewSrc.includes('/api/v1/unified-registry/parity') && apiViewSrc.includes('/api/v1/modules/unload-idle'));
    assert.ok(modelsViewSrc.includes('/api/v1/providers/universal/probe') && modelsViewSrc.includes('/api/v1/providers/universal/generate'));

    // 2. Module Loader Lifecycle & Lazy Idle Reclamation
    console.log('2. Testing Lightweight Module Loader lifecycle & idle unloading...');
    const modInitRes = await httpJson(baseUrl, 'GET', '/api/v1/modules');
    assert.strictEqual(modInitRes.status, 200);
    assert.ok(modInitRes.json.data.memorySummary.totalRegisteredModules >= 7);

    // Access project-brain so mod:project-brain transitions to ACTIVE
    const summaryRes = await httpJson(baseUrl, 'GET', '/api/v1/brain/summary', { headers: adminHeaders });
    assert.strictEqual(summaryRes.status, 200);
    const brainMod = moduleLoader.getModule('mod:project-brain');
    assert.strictEqual(brainMod?.state, 'ACTIVE');

    // Backdate lastAccessedAt slightly or wait 5ms + unload with maxIdleMinutes=0
    await new Promise(r => setTimeout(r, 10));
    const unloadRes = await httpJson(baseUrl, 'POST', '/api/v1/modules/unload-idle', {
      headers: adminHeaders,
      body: { maxIdleMinutes: 0 }
    });
    assert.strictEqual(unloadRes.status, 200);
    assert.ok(unloadRes.json.data.unloaded.includes('mod:project-brain'));
    assert.strictEqual(moduleLoader.getModule('mod:project-brain')?.state, 'IDLE');

    // 3. Project Brain SQLite Persistence (ADRs, Tasks, Defects, Patterns, Evidence)
    console.log('3. Testing Project Brain CRUD & SQLite persistence...');
    const testAdrId = `ADR-TEST-${Date.now().toString(36)}`;
    createdAdrIds.push(testAdrId);
    const saveAdrRes = await httpJson(baseUrl, 'POST', '/api/v1/brain/adrs', {
      headers: adminHeaders,
      body: {
        adrId: testAdrId,
        title: 'Regression Test ADR',
        status: 'ACCEPTED',
        context: 'Automated upgrade verification',
        decision: 'Persist ADRs in SQLite',
        consequences: 'Full durability across restarts',
        tags: ['test', 'sqlite']
      }
    });
    assert.strictEqual(saveAdrRes.status, 200);
    assert.strictEqual(saveAdrRes.json.data.adrId, testAdrId);

    const listAdrRes = await httpJson(baseUrl, 'GET', '/api/v1/brain/adrs?status=ACCEPTED', { headers: adminHeaders });
    assert.strictEqual(listAdrRes.status, 200);
    assert.ok(listAdrRes.json.data.some((a: any) => a.adrId === testAdrId));

    const saveTaskRes = await httpJson(baseUrl, 'POST', '/api/v1/brain/tasks', {
      headers: adminHeaders,
      body: { title: 'Platform Test Task', status: 'IN_PROGRESS', priority: 'HIGH' }
    });
    assert.strictEqual(saveTaskRes.status, 200);
    const taskId = saveTaskRes.json.data.taskId as string;
    createdTaskIds.push(taskId);

    const delTaskRes = await httpJson(baseUrl, 'DELETE', `/api/v1/brain/tasks/${taskId}`, { headers: adminHeaders });
    assert.strictEqual(delTaskRes.status, 200);
    assert.strictEqual(delTaskRes.json.data.deleted, true);

    const delMissingTaskRes = await httpJson(baseUrl, 'DELETE', `/api/v1/brain/tasks/${taskId}`, { headers: adminHeaders });
    assert.strictEqual(delMissingTaskRes.status, 404);

    const saveDefectRes = await httpJson(baseUrl, 'POST', '/api/v1/brain/defects', {
      headers: adminHeaders,
      body: {
        title: 'Test Defect Record',
        affectedComponent: 'src/server/benchmarkLab.ts',
        severity: 'MEDIUM',
        status: 'OPEN',
        reproductionSteps: 'Run suite'
      }
    });
    assert.strictEqual(saveDefectRes.status, 200);
    createdDefectIds.push(saveDefectRes.json.data.defectId);

    const patternsRes = await httpJson(baseUrl, 'GET', '/api/v1/brain/patterns', { headers: adminHeaders });
    assert.strictEqual(patternsRes.status, 200);
    assert.ok(patternsRes.json.data.length >= 3);

    const evRes = await httpJson(baseUrl, 'POST', '/api/v1/brain/evidence', {
      headers: adminHeaders,
      body: { suiteName: 'platform-upgrade-test', passed: true, durationMs: 120 }
    });
    assert.strictEqual(evRes.status, 201);
    createdEvidenceIds.push(evRes.json.data.evidenceId);

    // 4. Universal Multi-Provider Adapters & Model Normalization
    console.log('4. Testing Universal Provider Adapters & model normalization...');
    assert.strictEqual(normalizeGeminiModelId('models/gemini-argon'), 'gemini-4-carbon');
    assert.strictEqual(normalizeGeminiModelId('gemini-3.8-flash'), 'gemini-2.5-flash');
    assert.strictEqual(normalizeGeminiModelId('gemini-3.5-pro'), 'gemini-2.5-pro');

    const uniListRes = await httpJson(baseUrl, 'GET', '/api/v1/providers/universal', { headers: adminHeaders });
    assert.strictEqual(uniListRes.status, 200);
    assert.ok(uniListRes.json.data.length >= 5);

    const probeAllRes = await httpJson(baseUrl, 'POST', '/api/v1/providers/universal/probe', { headers: adminHeaders });
    assert.strictEqual(probeAllRes.status, 200);
    const browserProbe = probeAllRes.json.data.find((p: any) => p.providerId === 'browser-tool');
    assert.strictEqual(browserProbe?.status, 'operational');

    const detGenRes = await httpJson(baseUrl, 'POST', '/api/v1/providers/universal/generate', {
      headers: adminHeaders,
      body: { providerId: 'browser-tool', prompt: 'Inspect control plane health' }
    });
    assert.strictEqual(detGenRes.status, 200);
    assert.strictEqual(detGenRes.json.data.ok, true);
    assert.ok(detGenRes.json.data.text.includes('DETERMINISTIC_ENGINE_RESULT'));

    // Without OPENAI_API_KEY, adapter must honestly report failure rather than fake success
    if (!process.env.OPENAI_API_KEY) {
      const openaiGenRes = await httpJson(baseUrl, 'POST', '/api/v1/providers/universal/generate', {
        headers: adminHeaders,
        body: { providerId: 'openai-compatible', prompt: 'Hello' }
      });
      assert.strictEqual(openaiGenRes.status, 200);
      assert.strictEqual(openaiGenRes.json.data.ok, false);
      assert.ok(String(openaiGenRes.json.data.error).includes('OPENAI_API_KEY'));
    }

    // 5. Benchmark & Evaluation Lab Execution
    console.log('5. Testing Benchmark & Evaluation Lab execution & scoring...');
    const benchListRes = await httpJson(baseUrl, 'GET', '/api/v1/benchmarks', { headers: adminHeaders });
    assert.strictEqual(benchListRes.status, 200);
    assert.strictEqual(benchListRes.json.data.definitions.length, 5);

    const singleBenchRes = await httpJson(baseUrl, 'POST', '/api/v1/benchmarks/BENCH-001/run', {
      headers: adminHeaders,
      body: {}
    });
    assert.strictEqual(singleBenchRes.status, 200);
    assert.strictEqual(singleBenchRes.json.data.status, 'PASSED');
    assert.ok(singleBenchRes.json.data.score >= 80);
    createdBenchmarkRunIds.push(singleBenchRes.json.data.runId);

    const runAllRes = await httpJson(baseUrl, 'POST', '/api/v1/benchmarks/run-all', {
      headers: adminHeaders,
      body: {}
    });
    assert.strictEqual(runAllRes.status, 200);
    assert.strictEqual(runAllRes.json.data.allPassed, true);
    assert.strictEqual(runAllRes.json.data.results.length, 5);
    for (const r of runAllRes.json.data.results) {
      createdBenchmarkRunIds.push(r.runId);
    }

    // 6. Cryptographic Portability Export & Zero-Execution Verification (including Tamper Detection)
    console.log('6. Testing Portability Bundle Export & Tamper Detection...');
    const exportRes = await httpJson(baseUrl, 'GET', '/api/v1/portability/export', { headers: adminHeaders });
    assert.strictEqual(exportRes.status, 200);
    const bundle = exportRes.json.data;
    assert.ok(bundle && bundle.payload && bundle.payloadSha256 && bundle.dsseAttestation);

    const verifyValidRes = await httpJson(baseUrl, 'POST', '/api/v1/portability/verify', {
      headers: adminHeaders,
      body: { bundle }
    });
    assert.strictEqual(verifyValidRes.status, 200);
    assert.strictEqual(verifyValidRes.json.data.valid, true);
    assert.strictEqual(verifyValidRes.json.data.signatureValid, true);
    assert.strictEqual(verifyValidRes.json.data.payloadIntegrityValid, true);
    assert.strictEqual(verifyValidRes.json.data.manifestSha256Matches, true);

    // Tamper payload and verify cryptographic detection catches it
    const tamperedBundle = structuredClone(bundle);
    tamperedBundle.payload.projectId = 'tampered-project';
    const verifyTamperedRes = await httpJson(baseUrl, 'POST', '/api/v1/portability/verify', {
      headers: adminHeaders,
      body: { bundle: tamperedBundle }
    });
    assert.strictEqual(verifyTamperedRes.status, 200);
    assert.strictEqual(verifyTamperedRes.json.data.valid, false);
    assert.strictEqual(verifyTamperedRes.json.data.payloadIntegrityValid, false);

    // 7. Scoped RBAC & Unauthenticated Enforcement
    console.log('7. Testing fail-closed auth & scoped RBAC boundaries on new endpoints...');
    const unauthBrain = await httpJson(baseUrl, 'GET', '/api/v1/brain/summary');
    assert.strictEqual(unauthBrain.status, 401);

    const readAllowedBrain = await httpJson(baseUrl, 'GET', '/api/v1/brain/summary', { headers: readHeaders });
    assert.strictEqual(readAllowedBrain.status, 200);

    const forbiddenBrainWrite = await httpJson(baseUrl, 'POST', '/api/v1/brain/tasks', {
      headers: readHeaders,
      body: { title: 'Should Fail' }
    });
    assert.strictEqual(forbiddenBrainWrite.status, 403);

    const forbiddenBenchExec = await httpJson(baseUrl, 'POST', '/api/v1/benchmarks/BENCH-001/run', {
      headers: readHeaders,
      body: {}
    });
    assert.strictEqual(forbiddenBenchExec.status, 403);

    const forbiddenPortabilityVerify = await httpJson(baseUrl, 'POST', '/api/v1/portability/verify', {
      headers: readHeaders,
      body: { bundle }
    });
    assert.strictEqual(forbiddenPortabilityVerify.status, 403);

    console.log('\nALL PLATFORM UPGRADE REGRESSION & PARITY TESTS PASSED!');
  } finally {
    // Cleanup temporary test artifacts and close server cleanly
    try {
      const db = getDb();
      for (const id of createdAdrIds) db.prepare('DELETE FROM project_brain_adrs WHERE adrId = ?').run(id);
      for (const id of createdTaskIds) db.prepare('DELETE FROM project_brain_tasks WHERE taskId = ?').run(id);
      for (const id of createdDefectIds) db.prepare('DELETE FROM project_brain_defects WHERE defectId = ?').run(id);
      for (const id of createdEvidenceIds) db.prepare('DELETE FROM project_brain_evidence WHERE evidenceId = ?').run(id);
      for (const id of createdBenchmarkRunIds) db.prepare('DELETE FROM benchmark_runs WHERE runId = ?').run(id);
    } catch {
      // non-fatal cleanup
    }
    for (const tid of mintedTokenIds) {
      revokeExternalAgentToken(tid);
    }
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

runTests().catch(err => {
  console.error('TEST FAILURE:', err);
  process.exit(1);
});
