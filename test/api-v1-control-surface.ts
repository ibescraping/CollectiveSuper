import assert from 'assert';
import fs from 'fs';
import path from 'path';
import http from 'http';
import express from 'express';
import {
  CAPABILITY_REGISTRY,
  buildApiManifest
} from '../src/server/apiRegistry.ts';
import {
  assertRegistryAndHandlersSynchronized,
  createApiV1Router,
  listMountedApiV1Routes
} from '../src/server/apiV1Router.ts';
import { issueOperatorToken, revokeExternalAgentToken } from '../src/server/sef/auth.ts';
import { getWorkspacePreferences, updateWorkspacePreferences } from '../src/server/apiAudit.ts';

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

function assertStandardEnvelope(body: any, expectedSuccess: boolean) {
  assert.strictEqual(typeof body, 'object');
  assert.strictEqual(body.success, expectedSuccess);
  assert.ok('data' in body);
  assert.ok('error' in body);
  assert.ok(body.meta && body.meta.version === 'v1');
  assert.ok(typeof body.meta.capabilityId === 'string');
  assert.ok(typeof body.meta.durationMs === 'number');
  assert.ok('pagination' in body);
  assert.ok(body.permissions && Array.isArray(body.permissions.required) && Array.isArray(body.permissions.granted));
  assert.ok(typeof body.traceId === 'string' && body.traceId.length >= 16);
  assert.ok(typeof body.timestamp === 'string' && !Number.isNaN(Date.parse(body.timestamp)));
  if (!expectedSuccess) {
    assert.ok(body.error && typeof body.error.code === 'string' && typeof body.error.message === 'string');
  } else {
    assert.strictEqual(body.error, null);
  }
}

async function runTests() {
  console.log('=== API v1 FULL CONTROL SURFACE & ENDPOINTS PAGE TESTS ===\n');

  const root = process.cwd();
  const roadmapPath = path.join(root, 'roadmap.md');
  const roadmapBackup = fs.existsSync(roadmapPath) ? fs.readFileSync(roadmapPath, 'utf8') : null;
  const prevPrefs = getWorkspacePreferences();

  const app = express();
  app.use(
    express.json({
      verify: (req: any, _res, buf) => {
        req.rawBody = buf.toString('utf8');
      }
    })
  );
  app.use('/api/v1', createApiV1Router());

  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as any;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const mintedAgentTokenIds: string[] = [];

  try {
    // 1. Registry completeness, route sync & UI integration check
    console.log('1. Verifying single-source-of-truth registry & server.ts legacy route coverage...');
    assertRegistryAndHandlersSynchronized();
    const mounted = listMountedApiV1Routes();
    assert.strictEqual(mounted.length, CAPABILITY_REGISTRY.length);
    assert.ok(CAPABILITY_REGISTRY.length >= 90, `Expected >= 90 capabilities, got ${CAPABILITY_REGISTRY.length}`);

    const serverSrc = fs.readFileSync(path.join(root, 'server.ts'), 'utf8');
    const serverLegacyPaths = Array.from(
      new Set(
        Array.from(serverSrc.matchAll(/app\.(get|post|put|patch|delete)\(\s*['"](\/api\/(?!v1\/)[^'"]+)['"]/g)).map(
          m => `${m[1].toUpperCase()} ${m[2]}`
        )
      )
    );
    const coveredLegacyPaths = new Set(
      CAPABILITY_REGISTRY.filter(c => c.legacyPath).map(c => `${c.method} ${c.legacyPath}`)
    );
    for (const lp of serverLegacyPaths) {
      assert.ok(coveredLegacyPaths.has(lp), `Missing legacy route mapping in CAPABILITY_REGISTRY for: ${lp}`);
    }

    // Verify UI tab and single-source manifest usage
    const topBarSrc = fs.readFileSync(path.join(root, 'src/components/TerminalTopBar.tsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
    const apiViewSrc = fs.readFileSync(path.join(root, 'src/components/ApiEndpointsView.tsx'), 'utf8');
    assert.ok(topBarSrc.includes("'api-endpoints'") && topBarSrc.includes("'API Endpoints'"));
    assert.ok(appSrc.includes('ApiEndpointsView') && appSrc.includes("'api-endpoints'"));
    assert.ok(apiViewSrc.includes("fetch('/api/v1/manifest')"));
    assert.ok(!apiViewSrc.includes('/api/v1/roadmap/items/') || apiViewSrc.includes('manifest'));

    // 2. Discovery & standardized envelope verification
    console.log('2. Testing GET /api/v1/manifest, /api/v1/health, and 404 envelope...');
    const manRes = await httpJson(baseUrl, 'GET', '/api/v1/manifest');
    assert.strictEqual(manRes.status, 200);
    assertStandardEnvelope(manRes.json, true);
    assert.strictEqual(manRes.json.data.totalCapabilities, CAPABILITY_REGISTRY.length);
    assert.strictEqual(manRes.json.data.capabilities.length, buildApiManifest().capabilities.length);

    const healthRes = await httpJson(baseUrl, 'GET', '/api/v1/health');
    assert.strictEqual(healthRes.status, 200);
    assertStandardEnvelope(healthRes.json, true);
    assert.strictEqual(healthRes.json.data.serverStatus, 'OK');
    assert.strictEqual(healthRes.json.data.registeredCapabilities, CAPABILITY_REGISTRY.length);

    const notFoundRoute = await httpJson(baseUrl, 'GET', '/api/v1/does-not-exist');
    assert.strictEqual(notFoundRoute.status, 404);
    assertStandardEnvelope(notFoundRoute.json, false);
    assert.strictEqual(notFoundRoute.json.error.code, 'ROUTE_NOT_FOUND');

    // 3. Authentication & Scoped External Agent RBAC Enforcement
    console.log('3. Testing 401 unauthorized, 403 capability denial, and token revocation...');
    const unauthRoadmap = await httpJson(baseUrl, 'GET', '/api/v1/roadmap/items');
    assert.strictEqual(unauthRoadmap.status, 401);
    assertStandardEnvelope(unauthRoadmap.json, false);
    assert.strictEqual(unauthRoadmap.json.error.code, 'UNAUTHORIZED');

    const badTokenRoadmap = await httpJson(baseUrl, 'GET', '/api/v1/roadmap/items', {
      headers: { Authorization: 'Bearer invalid.sig' }
    });
    assert.strictEqual(badTokenRoadmap.status, 401);
    assertStandardEnvelope(badTokenRoadmap.json, false);

    const admin = issueOperatorToken('operator:test-admin');
    const adminHeaders = { Authorization: `Bearer ${admin.token}` };

    const mintRes = await httpJson(baseUrl, 'POST', '/api/v1/auth/agent-tokens', {
      headers: adminHeaders,
      body: {
        label: 'Test Read-Only Roadmap Agent',
        capabilities: ['roadmap:read', 'audit:read'],
        ttlHours: 2
      }
    });
    assert.strictEqual(mintRes.status, 201);
    assertStandardEnvelope(mintRes.json, true);
    const agentToken = mintRes.json.data.token as string;
    const agentTokenId = mintRes.json.data.record.tokenId as string;
    mintedAgentTokenIds.push(agentTokenId);
    const agentHeaders = { Authorization: `Bearer ${agentToken}` };

    const agentAllowed = await httpJson(baseUrl, 'GET', '/api/v1/roadmap/items', { headers: agentHeaders });
    assert.strictEqual(agentAllowed.status, 200);
    assertStandardEnvelope(agentAllowed.json, true);

    const agentForbiddenWrite = await httpJson(baseUrl, 'POST', '/api/v1/roadmap/items', {
      headers: agentHeaders,
      body: { id: 'FORB-01', title: 'Should Be Forbidden' }
    });
    assert.strictEqual(agentForbiddenWrite.status, 403);
    assertStandardEnvelope(agentForbiddenWrite.json, false);
    assert.strictEqual(agentForbiddenWrite.json.error.code, 'FORBIDDEN');

    const revokeRes = await httpJson(baseUrl, 'POST', `/api/v1/auth/agent-tokens/${agentTokenId}/revoke`, {
      headers: adminHeaders
    });
    assert.strictEqual(revokeRes.status, 200);
    assert.strictEqual(revokeRes.json.data.revoked, true);

    const postRevokeRes = await httpJson(baseUrl, 'GET', '/api/v1/roadmap/items', { headers: agentHeaders });
    assert.strictEqual(postRevokeRes.status, 401);
    assertStandardEnvelope(postRevokeRes.json, false);

    // 4. Boundary Input Validation Failure Tests
    console.log('4. Testing strict boundary validation (missing fields, types, enums, ranges, query)...');
    const missingBody = await httpJson(baseUrl, 'POST', '/api/v1/roadmap/items', {
      headers: adminHeaders,
      body: { id: 'T1' }
    });
    assert.strictEqual(missingBody.status, 400);
    assertStandardEnvelope(missingBody.json, false);
    assert.strictEqual(missingBody.json.error.code, 'VALIDATION_ERROR');

    const badType = await httpJson(baseUrl, 'PUT', '/api/v1/settings/preferences', {
      headers: adminHeaders,
      body: { darkMode: 'not-a-boolean' }
    });
    assert.strictEqual(badType.status, 400);
    assert.strictEqual(badType.json.error.code, 'VALIDATION_ERROR');

    const badEnum = await httpJson(baseUrl, 'POST', '/api/v1/navigation/navigate', {
      headers: adminHeaders,
      body: { tab: 'non-existent-tab' }
    });
    assert.strictEqual(badEnum.status, 400);
    assert.strictEqual(badEnum.json.error.code, 'VALIDATION_ERROR');

    const outOfRange = await httpJson(baseUrl, 'PATCH', '/api/v1/roadmap/items/AUTH-01', {
      headers: adminHeaders,
      body: { completion: 250 }
    });
    assert.strictEqual(outOfRange.status, 400);
    assert.strictEqual(outOfRange.json.error.code, 'VALIDATION_ERROR');

    const tooShort = await httpJson(baseUrl, 'POST', '/api/v1/roadmap/items', {
      headers: adminHeaders,
      body: { id: 'X', title: 'Valid Title' }
    });
    assert.strictEqual(tooShort.status, 400);

    const badQueryNum = await httpJson(baseUrl, 'GET', '/api/v1/audit-logs?limit=abc', { headers: adminHeaders });
    assert.strictEqual(badQueryNum.status, 400);
    assert.strictEqual(badQueryNum.json.error.code, 'VALIDATION_ERROR');

    const missingQuery = await httpJson(baseUrl, 'GET', '/api/v1/projects/file', { headers: adminHeaders });
    assert.strictEqual(missingQuery.status, 400);

    // 5. Real Roadmap CRUD, Deliverable Toggle, Idempotency & Export
    console.log('5. Testing end-to-end roadmap CRUD, deliverables, export, and verify...');
    const createRm = await httpJson(baseUrl, 'POST', '/api/v1/roadmap/items', {
      headers: adminHeaders,
      body: {
        id: 'API-TEST-99',
        title: 'Automated API v1 Regression Milestone',
        phaseNumber: 2,
        status: 'planned',
        priority: 'high'
      }
    });
    assert.strictEqual(createRm.status, 201);
    assert.strictEqual(createRm.json.data.id, 'API-TEST-99');

    const dupRm = await httpJson(baseUrl, 'POST', '/api/v1/roadmap/items', {
      headers: adminHeaders,
      body: { id: 'API-TEST-99', title: 'Duplicate' }
    });
    assert.strictEqual(dupRm.status, 409);

    const addDeliv = await httpJson(baseUrl, 'POST', '/api/v1/roadmap/items/API-TEST-99/deliverables', {
      headers: adminHeaders,
      body: { text: 'Verify canonical API envelope', done: false }
    });
    assert.strictEqual(addDeliv.status, 201);
    assert.strictEqual(addDeliv.json.data.deliverables.length, 1);

    // Repeated idempotent toggle with done: true
    const toggle1 = await httpJson(baseUrl, 'POST', '/api/v1/roadmap/items/API-TEST-99/deliverables/toggle', {
      headers: adminHeaders,
      body: { deliverable: 'Verify canonical API envelope', done: true }
    });
    assert.strictEqual(toggle1.status, 200);
    assert.strictEqual(toggle1.json.data.completion, 100);

    const toggle2 = await httpJson(baseUrl, 'POST', '/api/v1/roadmap/items/API-TEST-99/deliverables/toggle', {
      headers: adminHeaders,
      body: { deliverable: 'Verify canonical API envelope', done: true }
    });
    assert.strictEqual(toggle2.status, 200);
    assert.strictEqual(toggle2.json.data.completion, 100);

    const searchRm = await httpJson(baseUrl, 'GET', '/api/v1/roadmap/items?q=API-TEST-99&limit=5', {
      headers: adminHeaders
    });
    assert.strictEqual(searchRm.status, 200);
    assert.strictEqual(searchRm.json.data.items.length, 1);
    assert.strictEqual(searchRm.json.pagination.limit, 5);

    const exportCsv = await httpJson(baseUrl, 'GET', '/api/v1/roadmap/export?format=csv', { headers: adminHeaders });
    assert.strictEqual(exportCsv.status, 200);
    assert.ok(exportCsv.json.data.content.includes('API-TEST-99'));

    const delRm = await httpJson(baseUrl, 'DELETE', '/api/v1/roadmap/items/API-TEST-99', { headers: adminHeaders });
    assert.strictEqual(delRm.status, 200);
    assert.strictEqual(delRm.json.data.deletedId, 'API-TEST-99');

    const delAgain = await httpJson(baseUrl, 'DELETE', '/api/v1/roadmap/items/API-TEST-99', { headers: adminHeaders });
    assert.strictEqual(delAgain.status, 404);

    // 6. Navigation, Preferences, Projects Containment, AI Sessions, Cloud Run, & Security subsystems
    console.log('6. Testing navigation, preferences, project containment, Cloud Run launcher, and security endpoints...');
    const navRes = await httpJson(baseUrl, 'POST', '/api/v1/navigation/navigate', {
      headers: adminHeaders,
      body: { tab: 'api-endpoints' }
    });
    assert.strictEqual(navRes.status, 200);
    assert.strictEqual(navRes.json.data.activeTab, 'api-endpoints');

    const tabsRes = await httpJson(baseUrl, 'GET', '/api/v1/navigation/tabs');
    assert.strictEqual(tabsRes.status, 200);
    assert.strictEqual(tabsRes.json.data.activeTab, 'api-endpoints');

    const restrictedEnvRead = await httpJson(baseUrl, 'GET', '/api/v1/projects/file?path=.env', { headers: adminHeaders });
    assert.strictEqual(restrictedEnvRead.status, 403);
    assertStandardEnvelope(restrictedEnvRead.json, false);

    const pkgRead = await httpJson(baseUrl, 'GET', '/api/v1/projects/file?path=package.json', { headers: adminHeaders });
    assert.strictEqual(pkgRead.status, 200);
    assert.strictEqual(pkgRead.json.data.ok, true);

    const crLaunch = await httpJson(baseUrl, 'POST', '/api/v1/cloud-run/launch', {
      headers: adminHeaders,
      body: { port: 3019 }
    });
    assert.strictEqual(crLaunch.status, 200);
    assert.strictEqual(crLaunch.json.data.container.status, 'RUNNING');

    const crStop = await httpJson(baseUrl, 'POST', '/api/v1/cloud-run/stop', { headers: adminHeaders });
    assert.strictEqual(crStop.status, 200);

    const [modelsRes, sbomRes, blueRes, filterRes] = await Promise.all([
      httpJson(baseUrl, 'GET', '/api/v1/models', { headers: adminHeaders }),
      httpJson(baseUrl, 'GET', '/api/v1/red-team/sbom', { headers: adminHeaders }),
      httpJson(baseUrl, 'GET', '/api/v1/blue-team/status', { headers: adminHeaders }),
      httpJson(baseUrl, 'GET', '/api/v1/filter-intelligence', { headers: adminHeaders })
    ]);
    assert.strictEqual(modelsRes.status, 200);
    assert.strictEqual(sbomRes.status, 200);
    assert.strictEqual(blueRes.status, 200);
    assert.strictEqual(filterRes.status, 200);

    // 7. Audit Log Verification
    console.log('7. Testing API v1 audit trail & secret redaction...');
    const auditRes = await httpJson(baseUrl, 'GET', '/api/v1/audit-logs?limit=200', { headers: adminHeaders });
    assert.strictEqual(auditRes.status, 200);
    assertStandardEnvelope(auditRes.json, true);
    const logs: any[] = auditRes.json.data;
    assert.ok(logs.length >= 10, 'Expected at least 10 logged API calls');
    assert.ok(logs.some(l => l.capabilityId === 'roadmap.item.create' && l.success === true));
    assert.ok(logs.some(l => l.capabilityId === 'roadmap.item.create' && l.statusCode === 403));
    assert.ok(!JSON.stringify(logs).includes(admin.token), 'Bearer token must NEVER appear in audit logs');

    console.log('\nPASS: All API v1 Control Surface & Endpoints UI tests succeeded!');
  } finally {
    // Clean up minted test agent tokens
    for (const id of mintedAgentTokenIds) {
      try {
        revokeExternalAgentToken(id);
      } catch {
        // ignore
      }
    }
    // Restore original roadmap.md and preferences
    if (roadmapBackup !== null) {
      fs.writeFileSync(roadmapPath, roadmapBackup, 'utf8');
    }
    updateWorkspacePreferences(
      {
        darkMode: prevPrefs.darkMode,
        activeTab: prevPrefs.activeTab,
        selectedTerminalSessionId: prevPrefs.selectedTerminalSessionId,
        defaultModelId: prevPrefs.defaultModelId
      },
      'test-cleanup'
    );
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

runTests().catch(err => {
  console.error('FAIL:', err);
  process.exit(1);
});
