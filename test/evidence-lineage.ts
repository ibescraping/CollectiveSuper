import assert from 'node:assert';
import http from 'node:http';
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
  replayMissionTimeline
} from '../src/server/sef/evidenceLineageService.ts';
import { createEvidenceLineageRouter } from '../src/server/sef/evidenceLineageRouter.ts';
import { issueOperatorToken } from '../src/server/sef/auth.ts';
import { getDb } from '../src/server/sef/persistence.ts';

async function httpJson(
  baseUrl: string,
  method: string,
  urlPath: string,
  options?: { headers?: Record<string, string>; body?: any }
): Promise<{ status: number; json: any }> {
  return new Promise((resolve, reject) => {
    const url = new URL(urlPath, baseUrl);
    const bodyStr = options?.body !== undefined ? JSON.stringify(options.body) : null;
    const req = http.request(
      url,
      {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(bodyStr ? { 'Content-Length': Buffer.byteLength(bodyStr) } : {}),
          ...(options?.headers || {})
        }
      },
      res => {
        let data = '';
        res.on('data', chunk => (data += chunk));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode || 0, json: JSON.parse(data) });
          } catch {
            resolve({ status: res.statusCode || 0, json: data });
          }
        });
      }
    );
    req.on('error', reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

async function runEvidenceLineageTestSuite() {
  console.log('=== EVIDENCE, LINEAGE & ADAPTIVE MEMORY VERIFICATION SUITE ===\n');

  const app = express();
  app.use(express.json());
  app.use('/api/sef/evidence-lineage', createEvidenceLineageRouter());

  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as any;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const operatorAuth = issueOperatorToken('operator:evidence-lineage-test');
  const authHeaders = { Authorization: `Bearer ${operatorAuth.token}` };

  const testMissionId = `mission-test-${Date.now().toString(36)}`;

  try {
    // 1. Direct Service: Append-Only Global Evidence Ledger
    console.log('1. Testing Append-Only Global Evidence Ledger & Immutability Triggers...');
    const ev1 = recordGlobalEvidence({
      actor: 'operator:evidence-lineage-test',
      sourceComponent: 'test-runner',
      targetObject: 'cap:test-exec',
      action: 'CONTRACT_EXECUTION_TEST',
      result: 'SUCCESS',
      missionId: testMissionId,
      decision: 'Execution validated against sandbox constraints',
      details: { sampleKey: 'sampleVal', count: 42 }
    });

    assert.ok(ev1.evidenceId.startsWith('ev-glob-'));
    assert.strictEqual(ev1.action, 'CONTRACT_EXECUTION_TEST');
    assert.strictEqual(ev1.result, 'SUCCESS');
    assert.ok(ev1.payloadSha256 && ev1.payloadSha256.length === 64);

    // Verify Immutability: SQLite triggers must reject any UPDATE or DELETE
    const db = getDb();
    let updateThrew = false;
    try {
      db.prepare('UPDATE global_evidence_ledger SET action = ? WHERE evidence_id = ?').run('TAMPERED_ACTION', ev1.evidenceId);
    } catch (err: any) {
      updateThrew = true;
      assert.ok(err.message.includes('append-only') || err.message.includes('immutable'), `Expected immutability error, got: ${err.message}`);
    }
    assert.strictEqual(updateThrew, true, 'Direct UPDATE on global_evidence_ledger must be prohibited by database triggers');

    let deleteThrew = false;
    try {
      db.prepare('DELETE FROM global_evidence_ledger WHERE evidence_id = ?').run(ev1.evidenceId);
    } catch (err: any) {
      deleteThrew = true;
      assert.ok(err.message.includes('append-only') || err.message.includes('immutable'), `Expected immutability error, got: ${err.message}`);
    }
    assert.strictEqual(deleteThrew, true, 'Direct DELETE on global_evidence_ledger must be prohibited by database triggers');

    // 2. Querying Evidence & Filtering
    console.log('2. Testing Querying Evidence & SHA-256 Check...');
    const listed = listGlobalEvidence({ missionId: testMissionId });
    assert.ok(listed.length >= 1);
    assert.strictEqual(listed[0].missionId, testMissionId);

    const fetched = getGlobalEvidence(ev1.evidenceId);
    assert.ok(fetched !== null);
    assert.strictEqual(fetched?.payloadSha256, ev1.payloadSha256);

    // 3. Lineage Graph & Provenance Trail
    console.log('3. Testing Lineage Graph Nodes & Provenance Trail...');
    const reqNode = recordLineageNode({
      itemId: `req-${testMissionId}`,
      itemType: 'request',
      status: 'active',
      evidenceRef: ev1.evidenceId
    });
    assert.strictEqual(reqNode.itemId, `req-${testMissionId}`);
    assert.strictEqual(reqNode.version, 1);

    const capNode = recordLineageNode({
      itemId: `cap-${testMissionId}`,
      itemType: 'capability',
      parentId: reqNode.itemId,
      status: 'active'
    });
    assert.ok(capNode.parentIds.includes(reqNode.itemId));

    const wfNode = recordLineageNode({
      itemId: `wf-${testMissionId}`,
      itemType: 'workflow',
      parentId: capNode.itemId,
      status: 'active'
    });

    const repNode = recordLineageNode({
      itemId: `repair-${testMissionId}`,
      itemType: 'repair',
      parentId: wfNode.itemId,
      status: 'repaired'
    });

    // Check lineage graph
    const graph = listLineageGraph();
    assert.ok(graph.nodes.some(n => n.itemId === reqNode.itemId));
    assert.ok(graph.nodes.some(n => n.itemId === capNode.itemId));
    assert.ok(graph.nodes.some(n => n.itemId === wfNode.itemId));
    assert.ok(graph.nodes.some(n => n.itemId === repNode.itemId));
    assert.ok(graph.edges.some(e => e.from === reqNode.itemId && e.to === capNode.itemId));

    // Check trail traversal from deepest child
    const trail = getLineageTrail(repNode.itemId);
    const trailIds = trail.path.map(n => n.itemId);
    assert.ok(trailIds.includes(repNode.itemId));
    assert.ok(trailIds.includes(wfNode.itemId));
    assert.ok(trailIds.includes(capNode.itemId));
    assert.ok(trailIds.includes(reqNode.itemId));

    // 4. Adaptive Memory: Lessons, Usefulness & Status Transitions
    console.log('4. Testing Adaptive Memory Lessons, Scoring & Status Transitions...');
    const l1 = recordAdaptiveLesson({
      category: 'workflow-repair',
      procedureSummary: 'Localized reroute on retry count > 1 prevents deadlock',
      outcome: 'success',
      usefulnessScore: 92.5,
      actor: 'operator:evidence-lineage-test'
    });
    assert.strictEqual(l1.status, 'retained');
    assert.strictEqual(l1.usefulnessScore, 92.5);

    const l2 = recordAdaptiveLesson({
      category: 'failure-repair',
      procedureSummary: 'Unbounded recursion detected on cyclic graph',
      outcome: 'failure',
      usefulnessScore: 35.0,
      actor: 'operator:evidence-lineage-test'
    });
    assert.strictEqual(l2.status, 'demoted');

    // Update status to quarantined
    const updatedStatus = updateLessonStatus(l1.lessonId, 'quarantined', 'operator:evidence-lineage-test', 'Under review for security regression');
    assert.strictEqual(updatedStatus.ok, true);
    assert.strictEqual(updatedStatus.lesson?.status, 'quarantined');

    // Filter lessons
    const qLessons = listAdaptiveLessons({ status: 'quarantined' });
    assert.ok(qLessons.some(l => l.lessonId === l1.lessonId));

    // 5. Quarantined & Retired Items
    console.log('5. Testing Quarantined & Retired State Items...');
    recordLineageNode({
      itemId: `deprecated-cap-${testMissionId}`,
      itemType: 'capability',
      status: 'deprecated',
      retirementReason: 'Superseded by v2 unified contract',
      rollbackRef: 'v1.0.0-legacy'
    });

    const deprecatedItems = listStatusItems('deprecated');
    assert.ok(deprecatedItems.some(i => i.itemId === `deprecated-cap-${testMissionId}`));
    assert.strictEqual(deprecatedItems.find(i => i.itemId === `deprecated-cap-${testMissionId}`)?.retirementReason, 'Superseded by v2 unified contract');

    // 6. Mission Replay
    console.log('6. Testing Mission Replay Timeline...');
    recordGlobalEvidence({
      actor: 'operator:evidence-lineage-test',
      sourceComponent: 'test-runner',
      targetObject: `step-2-${testMissionId}`,
      action: 'STEP_TWO_EXECUTED',
      result: 'SUCCESS',
      missionId: testMissionId,
      decision: 'Executed step 2 with verified assertions'
    });

    const replay = replayMissionTimeline(testMissionId);
    assert.strictEqual(replay.missionId, testMissionId);
    assert.ok(replay.totalEvents >= 2);
    assert.ok(replay.timeline[0].action === 'CONTRACT_EXECUTION_TEST');
    assert.ok(replay.timeline[1].action === 'STEP_TWO_EXECUTED');

    // 7. REST API Endpoints Verification
    console.log('7. Testing REST API Endpoints (/api/sef/evidence-lineage/*)...');

    // 7.1 POST /evidence
    const apiEvRes = await httpJson(baseUrl, 'POST', '/api/sef/evidence-lineage/evidence', {
      headers: authHeaders,
      body: {
        action: 'API_AUDIT_PROBE',
        targetObject: 'subsystem:kernel',
        result: 'SUCCESS',
        missionId: testMissionId,
        decision: 'API probe passed',
        details: { verifiedByHttp: true }
      }
    });
    assert.strictEqual(apiEvRes.status, 201);
    assert.strictEqual(apiEvRes.json.ok, true);
    assert.ok(apiEvRes.json.evidence.evidenceId.startsWith('ev-glob-'));

    // 7.2 GET /evidence
    const apiListEvRes = await httpJson(baseUrl, 'GET', `/api/sef/evidence-lineage/evidence?missionId=${testMissionId}`);
    assert.strictEqual(apiListEvRes.status, 200);
    assert.ok(apiListEvRes.json.count >= 3);

    // 7.3 GET /evidence/:id
    const apiGetEvRes = await httpJson(baseUrl, 'GET', `/api/sef/evidence-lineage/evidence/${apiEvRes.json.evidence.evidenceId}`);
    assert.strictEqual(apiGetEvRes.status, 200);
    assert.strictEqual(apiGetEvRes.json.evidence.action, 'API_AUDIT_PROBE');

    // 7.4 GET /lineage/graph
    const apiGraphRes = await httpJson(baseUrl, 'GET', '/api/sef/evidence-lineage/lineage/graph');
    assert.strictEqual(apiGraphRes.status, 200);
    assert.ok(apiGraphRes.json.graph.nodes.length >= 4);

    // 7.5 GET /lineage/node/:id
    const apiNodeRes = await httpJson(baseUrl, 'GET', `/api/sef/evidence-lineage/lineage/node/${repNode.itemId}`);
    assert.strictEqual(apiNodeRes.status, 200);
    assert.strictEqual(apiNodeRes.json.node.itemId, repNode.itemId);
    assert.ok(Array.isArray(apiNodeRes.json.trail));

    // 7.6 GET /lessons & POST /lessons
    const apiLessonPostRes = await httpJson(baseUrl, 'POST', '/api/sef/evidence-lineage/lessons', {
      headers: authHeaders,
      body: {
        category: 'api-routing',
        procedureSummary: 'Cached routing paths reduce latency by 60%',
        outcome: 'success',
        usefulnessScore: 88.0
      }
    });
    assert.strictEqual(apiLessonPostRes.status, 201);
    assert.strictEqual(apiLessonPostRes.json.lesson.status, 'retained');

    // 7.7 POST /lessons/:id/status
    const apiLessonStatusRes = await httpJson(
      baseUrl,
      'POST',
      `/api/sef/evidence-lineage/lessons/${apiLessonPostRes.json.lesson.lessonId}/status`,
      {
        headers: authHeaders,
        body: { status: 'demoted', reason: 'Observed stale cache edge case' }
      }
    );
    assert.strictEqual(apiLessonStatusRes.status, 200);
    assert.strictEqual(apiLessonStatusRes.json.lesson.status, 'demoted');

    // 7.8 GET /status-items
    const apiStatusItemsRes = await httpJson(baseUrl, 'GET', '/api/sef/evidence-lineage/status-items?status=deprecated');
    assert.strictEqual(apiStatusItemsRes.status, 200);
    assert.ok(apiStatusItemsRes.json.items.length >= 1);

    // 7.9 GET /replay/:missionId
    const apiReplayRes = await httpJson(baseUrl, 'GET', `/api/sef/evidence-lineage/replay/${testMissionId}`);
    assert.strictEqual(apiReplayRes.status, 200);
    assert.ok(apiReplayRes.json.replay.totalEvents >= 3);

    console.log('\nAll 7 test suites passed successfully with 100% assertions verified.');
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

runEvidenceLineageTestSuite().catch(err => {
  console.error('\nFAILED evidence-lineage test suite:', err);
  process.exit(1);
});
