import assert from 'assert';
import http from 'http';
import express from 'express';
import { createCapabilityFactoryRouter } from '../src/server/sef/capabilityFactoryRouter.ts';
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
  console.log('=== CAPABILITY FACTORY SUBSYSTEM TESTS ===\n');

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/sef/capability-factory', createCapabilityFactoryRouter());

  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as any;
  const baseUrl = `http://127.0.0.1:${addr.port}/api/sef/capability-factory`;

  const adminAuth = issueOperatorToken('operator:factory-test');
  const adminHeaders = { Authorization: `Bearer ${adminAuth.token}` };

  const createdRequestIds: string[] = [];
  const createdSpecIds: string[] = [];

  try {
    // 1. Create Capability Request
    console.log('1. Testing Capability Request creation...');
    const reqRes = await httpJson(baseUrl, 'POST', '/requests', {
      headers: adminHeaders,
      body: {
        title: 'Custom Webhook Exporter',
        objective: 'Export security events via webhook to external SIEM.',
        reason: 'Compliance requirement',
        priority: 'high',
        requiredInterfaces: ['WebhookClient'],
        expectedOutputs: ['DeliveryStatus']
      }
    });
    assert.strictEqual(reqRes.status, 201);
    assert.strictEqual(reqRes.json.ok, true);
    const reqId = reqRes.json.request.requestId;
    createdRequestIds.push(reqId);

    // List requests
    const listReqRes = await httpJson(baseUrl, 'GET', '/requests', { headers: adminHeaders });
    assert.strictEqual(listReqRes.status, 200);
    assert.ok(listReqRes.json.requests.some((r: any) => r.requestId === reqId));

    // 2. Create Capability Specification
    console.log('2. Testing Capability Specification handling & builder...');
    const specRes = await httpJson(baseUrl, 'POST', '/specs', {
      headers: adminHeaders,
      body: {
        requestId: reqId,
        purpose: 'Custom Webhook Exporter',
        inputs: ['eventJson', 'endpointUrl'],
        outputs: ['success', 'statusCode'],
        permissions: ['observability:read'],
        registrationRequirements: { targetRegistry: 'ui-capabilities', routePath: '/api/v1/webhook/export', method: 'POST' }
      }
    });
    assert.strictEqual(specRes.status, 201);
    assert.strictEqual(specRes.json.ok, true);
    const specId = specRes.json.spec.specId;
    createdSpecIds.push(specId);

    // Inspect spec
    const getSpecRes = await httpJson(baseUrl, 'GET', `/specs/${specId}`, { headers: adminHeaders });
    assert.strictEqual(getSpecRes.status, 200);
    assert.strictEqual(getSpecRes.json.spec.lifecycleState, 'draft');

    // 3. Validation Pipeline
    console.log('3. Testing Capability Validation & Promotion...');
    const valRes = await httpJson(baseUrl, 'POST', `/specs/${specId}/validate`, {
      headers: adminHeaders,
      body: {}
    });
    assert.strictEqual(valRes.status, 200);
    assert.strictEqual(valRes.json.passed, true);

    const getValidatedSpecRes = await httpJson(baseUrl, 'GET', `/specs/${specId}`, { headers: adminHeaders });
    assert.strictEqual(getValidatedSpecRes.json.spec.lifecycleState, 'approved');

    // 4. Promote and Register into Unified Registry
    const promoteRes = await httpJson(baseUrl, 'POST', `/specs/${specId}/promote`, {
      headers: adminHeaders,
      body: {}
    });
    assert.strictEqual(promoteRes.status, 200);
    assert.strictEqual(promoteRes.json.ok, true);
    assert.ok(promoteRes.json.capabilityId);

    // 5. Discovery & Search
    console.log('4. Testing Discovery & Search registry...');
    const searchRes = await httpJson(baseUrl, 'GET', '/registry/search?q=Webhook', { headers: adminHeaders });
    assert.strictEqual(searchRes.status, 200);
    assert.ok(searchRes.json.capabilities.length >= 1);

    // 6. Evidence Trail
    console.log('5. Testing Append-Only Evidence Trail...');
    const evRes = await httpJson(baseUrl, 'GET', '/evidence', { headers: adminHeaders });
    assert.strictEqual(evRes.status, 200);
    assert.ok(evRes.json.evidence.length >= 3);

    console.log('\nALL CAPABILITY FACTORY TESTS PASSED!');
  } finally {
    try {
      const db = getDb();
      for (const id of createdSpecIds) db.prepare('DELETE FROM capability_specs WHERE spec_id = ?').run(id);
      for (const id of createdRequestIds) db.prepare('DELETE FROM capability_requests WHERE request_id = ?').run(id);
      for (const id of createdSpecIds) db.prepare('DELETE FROM capability_evidence WHERE capability_id = ?').run(id);
    } catch {
      // non-fatal cleanup
    }
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

runTests().catch(err => {
  console.error('CAPABILITY FACTORY TEST FAILURE:', err);
  process.exit(1);
});
