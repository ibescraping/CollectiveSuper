import assert from 'assert';
import http from 'http';
import express from 'express';
import { createCapabilityRouterRouter } from '../src/server/sef/capabilityRouterRouter.ts';
import { issueOperatorToken } from '../src/server/sef/auth.ts';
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
  console.log('=== CAPABILITY ROUTER + WORKFLOW COMPILER DEEP TESTS ===\n');

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/sef/capability-router', createCapabilityRouterRouter());

  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as any;
  const baseUrl = `http://127.0.0.1:${addr.port}/api/sef/capability-router`;

  const adminAuth = issueOperatorToken('operator:router-test');
  const adminHeaders = { Authorization: `Bearer ${adminAuth.token}` };

  const createdWorkflowIds: string[] = [];
  const createdRouteIds: string[] = [];

  try {
    // 1. Route Capabilities for Mission with Compatibility Filtering & Gap Detection
    console.log('1. Testing Capability Routing with compatibility checks & gap detection...');
    const routeRes = await httpJson(baseUrl, 'POST', '/route', {
      headers: adminHeaders,
      body: {
        missionId: 'mission-test-01',
        objective: 'Execute high-throughput telemetry export and security scan',
        requiredInterfaces: ['ui:dashboard', 'NonExistentSIEMClient']
      }
    });
    assert.strictEqual(routeRes.status, 201);
    assert.strictEqual(routeRes.json.ok, true);
    const route = routeRes.json.route;
    const routeId = route.routeId;
    createdRouteIds.push(routeId);

    assert.ok(route.selectedCapabilities.length > 0);
    assert.ok(route.missingCapabilities.includes('NonExistentSIEMClient'));
    assert.strictEqual(route.compatibilityChecks.permissionsValid, true);
    assert.strictEqual(route.compatibilityChecks.lifecycleValid, true);
    assert.strictEqual(route.compatibilityChecks.bundleOptimized, true);

    // Verify missing capabilities query endpoint
    const missingRes = await httpJson(baseUrl, 'GET', '/missing-capabilities', { headers: adminHeaders });
    assert.strictEqual(missingRes.status, 200);
    assert.ok(missingRes.json.missingCapabilities.includes('NonExistentSIEMClient'));

    // 2. Compile Dependency-Aware Execution Graph
    console.log('2. Testing Dependency-Aware Workflow Compilation...');
    const compileRes = await httpJson(baseUrl, 'POST', '/compile', {
      headers: adminHeaders,
      body: { routeId }
    });
    assert.strictEqual(compileRes.status, 201);
    assert.strictEqual(compileRes.json.ok, true);
    const workflowId = compileRes.json.workflow.workflowId;
    createdWorkflowIds.push(workflowId);

    const wfGetRes = await httpJson(baseUrl, 'GET', `/workflow/${workflowId}`, { headers: adminHeaders });
    assert.strictEqual(wfGetRes.status, 200);
    assert.strictEqual(wfGetRes.json.workflow.status, 'compiled');
    assert.strictEqual(wfGetRes.json.workflow.verificationStatus, 'pending');
    assert.ok(wfGetRes.json.workflow.dependencyOrder.length > 0);
    assert.strictEqual(wfGetRes.json.workflow.rollbackPath.length, wfGetRes.json.workflow.dependencyOrder.length);

    // 3. Step Execution
    console.log('3. Testing Step-by-Step Workflow Execution...');
    const firstNodeId = wfGetRes.json.workflow.dependencyOrder[0];
    const stepRes = await httpJson(baseUrl, 'POST', `/workflow/${workflowId}/execute`, {
      headers: adminHeaders,
      body: { nodeId: firstNodeId, simulateFailure: false }
    });
    assert.strictEqual(stepRes.status, 200);
    assert.strictEqual(stepRes.json.ok, true);
    assert.strictEqual(stepRes.json.workflow.executionGraph.nodes[firstNodeId].status, 'completed');

    // 4. Simulated Failure on Subsequent Node
    if (wfGetRes.json.workflow.dependencyOrder.length > 1) {
      console.log('4. Testing Simulated Failure & Isolated Checkpoint Preservation...');
      const secondNodeId = wfGetRes.json.workflow.dependencyOrder[1];
      const failRes = await httpJson(baseUrl, 'POST', `/workflow/${workflowId}/execute`, {
        headers: adminHeaders,
        body: { nodeId: secondNodeId, simulateFailure: true }
      });
      assert.strictEqual(failRes.status, 200);
      assert.strictEqual(failRes.json.ok, false);
      assert.strictEqual(failRes.json.workflow.status, 'failed');
      assert.strictEqual(failRes.json.workflow.executionGraph.nodes[secondNodeId].status, 'failed');
      // Verify first node was preserved as completed (checkpoint preserved)
      assert.strictEqual(failRes.json.workflow.executionGraph.nodes[firstNodeId].status, 'completed');

      // 5. Local Subgraph Repair without restarting mission
      console.log('5. Testing Local Subgraph Repair without full restart...');
      const repairRes = await httpJson(baseUrl, 'POST', `/workflow/${workflowId}/repair`, {
        headers: adminHeaders,
        body: { nodeId: secondNodeId }
      });
      assert.strictEqual(repairRes.status, 200);
      assert.strictEqual(repairRes.json.ok, true);
      assert.strictEqual(repairRes.json.workflow.status, 'repaired');
      assert.strictEqual(repairRes.json.workflow.executionGraph.nodes[secondNodeId].status, 'repaired');
      assert.strictEqual(repairRes.json.workflow.executionGraph.nodes[secondNodeId].retryCount, 1);
    }

    // 6. Full Workflow Run & Verification
    console.log('6. Testing Full Workflow Run & Final Verification...');
    const runFullRes = await httpJson(baseUrl, 'POST', `/workflow/${workflowId}/execute`, {
      headers: adminHeaders,
      body: { runFull: true }
    });
    assert.strictEqual(runFullRes.status, 200);
    assert.strictEqual(runFullRes.json.ok, true);
    assert.strictEqual(runFullRes.json.workflow.status, 'verified');
    assert.strictEqual(runFullRes.json.workflow.verificationStatus, 'passed');

    // 7. Workflow Evidence Trail
    console.log('7. Testing Append-Only Workflow Evidence Trail...');
    const evRes = await httpJson(baseUrl, 'GET', '/evidence', { headers: adminHeaders });
    assert.strictEqual(evRes.status, 200);
    assert.ok(evRes.json.evidence.length >= 3);

    console.log('\nALL CAPABILITY ROUTER + WORKFLOW COMPILER DEEP TESTS PASSED!');
  } finally {
    try {
      const db = getDb();
      for (const id of createdWorkflowIds) {
        db.prepare('DELETE FROM compiled_workflows WHERE workflow_id = ?').run(id);
        db.prepare('DELETE FROM workflow_evidence WHERE workflow_id = ?').run(id);
      }
      for (const id of createdRouteIds) {
        db.prepare('DELETE FROM capability_routes WHERE route_id = ?').run(id);
      }
    } catch {
      // non-fatal
    }
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

runTests().catch(err => {
  console.error('CAPABILITY ROUTER TEST FAILURE:', err);
  process.exit(1);
});
