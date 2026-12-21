import assert from 'assert';
import http from 'http';
import express from 'express';
import { issueOperatorToken } from '../src/server/sef/auth.ts';
import {
  classifyGeminiCredentialError,
  consumeGeminiCredentialInspectorBudget,
  createGeminiCredentialInspectorRouter,
  requireGeminiCredentialInspectorJson,
  evaluateCarbonProbeResponse,
  fingerprintGeminiCredential,
  GEMINI_CARBON_EXPECTED_MARKER,
  GEMINI_CARBON_MODEL_ID
} from '../src/server/sef/geminiCredentialInspector.ts';
import { normalizeGeminiModelId } from '../src/server/sef/providers.ts';

async function httpJson(
  baseUrl: string,
  method: string,
  relPath: string,
  opts?: { body?: unknown; headers?: Record<string, string> }
): Promise<{ status: number; json: any; headers: Headers }> {
  const headers: Record<string, string> = { ...(opts?.headers || {}) };
  const init: RequestInit = { method, headers };
  if (opts?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(opts.body);
  }
  const response = await fetch(`${baseUrl}${relPath}`, init);
  const text = await response.text();
  return {
    status: response.status,
    json: text ? JSON.parse(text) : {},
    headers: response.headers
  };
}

async function runTests(): Promise<void> {
  console.log('=== GEMINI CARBON CREDENTIAL INSPECTOR TESTS ===\n');

  // Provider failures are categorized without treating a generic 429 as paid access.
  const invalid = classifyGeminiCredentialError({ status: 401, message: 'API key not valid' });
  assert.strictEqual(invalid.state, 'INVALID_CREDENTIAL');

  const billingBlocked = classifyGeminiCredentialError({
    status: 403,
    message: 'Billing account disabled for this project'
  });
  assert.strictEqual(billingBlocked.state, 'BILLING_BLOCKED');

  const modelRestricted = classifyGeminiCredentialError({
    status: 403,
    message: 'Permission denied for requested model'
  });
  assert.strictEqual(modelRestricted.state, 'MODEL_RESTRICTED');

  const modelRestrictedFromGateway = classifyGeminiCredentialError(
    '403 PERMISSION_DENIED: access denied for requested model'
  );
  assert.strictEqual(modelRestrictedFromGateway.state, 'MODEL_RESTRICTED');

  const freeTierQuota = classifyGeminiCredentialError({
    status: 429,
    message: 'RESOURCE_EXHAUSTED quotaMetric=generate_content_free_tier_requests'
  });
  assert.strictEqual(freeTierQuota.state, 'FREE_TIER_QUOTA');

  const paidQuota = classifyGeminiCredentialError({
    status: 429,
    message: 'RESOURCE_EXHAUSTED prepaid balance depleted; daily billing quota exceeded'
  });
  assert.strictEqual(paidQuota.state, 'PAID_QUOTA_EXHAUSTED');

  const rateLimited = classifyGeminiCredentialError({
    status: 429,
    message: 'Too many requests; retry after provider cooldown'
  });
  assert.strictEqual(rateLimited.state, 'RATE_LIMITED');

  const unavailable = classifyGeminiCredentialError({
    status: 503,
    message: 'Service unavailable'
  });
  assert.strictEqual(unavailable.state, 'PROVIDER_UNAVAILABLE');

  const missingModel = classifyGeminiCredentialError({
    status: 404,
    message: 'Model not found'
  });
  assert.strictEqual(missingModel.state, 'MODEL_NOT_DISCOVERED');
  const budgetActor = 'credential-inspector-budget-regression-test';
  for (let index = 0; index < 5; index++) {
    assert.strictEqual(consumeGeminiCredentialInspectorBudget(budgetActor, 'inspect').allowed, true);
  }
  const inspectBudgetBlocked = consumeGeminiCredentialInspectorBudget(budgetActor, 'inspect');
  assert.strictEqual(inspectBudgetBlocked.allowed, false);
  assert.ok(inspectBudgetBlocked.retryAfterSeconds > 0);

  for (let index = 0; index < 2; index++) {
    assert.strictEqual(consumeGeminiCredentialInspectorBudget(budgetActor, 'paid-probe').allowed, true);
  }
  const paidBudgetBlocked = consumeGeminiCredentialInspectorBudget(budgetActor, 'paid-probe');
  assert.strictEqual(paidBudgetBlocked.allowed, false);
  assert.ok(paidBudgetBlocked.retryAfterSeconds > 0);
  console.log('   [OK] Per-operator metadata and paid-probe request budgets enforced.');

  console.log('   [OK] Authentication, billing, quota, rate-limit, outage and model failures classified.');

  // Fingerprints are stable, short, and never equal the supplied credential.
  const credential = 'synthetic-test-credential-value-never-sent-to-google';
  const fingerprint = fingerprintGeminiCredential(credential);
  assert.strictEqual(fingerprint.length, 16);
  assert.match(fingerprint, /^[a-f0-9]{16}$/);
  assert.strictEqual(fingerprintGeminiCredential(credential), fingerprint);
  assert.notStrictEqual(fingerprint, credential);
  console.log('   [OK] Credential fingerprinting is deterministic and does not return input.');

  // Paid success requires both the exact marker and an actual Carbon modelVersion.
  const successfulProbe = evaluateCarbonProbeResponse({
    text: GEMINI_CARBON_EXPECTED_MARKER,
    modelVersion: `${GEMINI_CARBON_MODEL_ID}-001`,
    responseId: 'response-synthetic-001',
    candidates: [{ finishReason: 'STOP' }],
    usageMetadata: {
      promptTokenCount: 9,
      candidatesTokenCount: 2,
      totalTokenCount: 11,
      thoughtsTokenCount: 0
    }
  });
  assert.strictEqual(successfulProbe.state, 'PAID_MODEL_SUCCESS');
  assert.strictEqual(successfulProbe.markerMatched, true);
  assert.strictEqual(successfulProbe.modelVersionMatches, true);
  assert.strictEqual(successfulProbe.usage?.totalTokens, 11);

  const wrongMarker = evaluateCarbonProbeResponse({
    text: 'SOMETHING_ELSE',
    modelVersion: `${GEMINI_CARBON_MODEL_ID}-001`,
    candidates: [{ finishReason: 'STOP' }]
  });
  assert.strictEqual(wrongMarker.state, 'INFERENCE_FAILED');
  assert.strictEqual(wrongMarker.markerMatched, false);

  const wrongModel = evaluateCarbonProbeResponse({
    text: GEMINI_CARBON_EXPECTED_MARKER,
    modelVersion: 'gemini-2.5-flash',
    candidates: [{ finishReason: 'STOP' }]
  });
  assert.strictEqual(wrongModel.state, 'MODEL_VERSION_MISMATCH');
  assert.strictEqual(wrongModel.modelVersionMatches, false);
  assert.strictEqual(normalizeGeminiModelId('gemini-4-argon'), GEMINI_CARBON_MODEL_ID);
  assert.strictEqual(normalizeGeminiModelId('gemini-argon'), GEMINI_CARBON_MODEL_ID);
  console.log('   [OK] Paid access requires exact marker, Carbon modelVersion and a completed response.');
  console.log('   [OK] Deprecated Argon identifiers normalize to Carbon.');

  // Route guards and input bounds are tested with synthetic request bodies only.
  const app = express();
  app.use('/api/gemini/credential-inspector', requireGeminiCredentialInspectorJson);
  app.use('/api/gemini/credential-inspector', express.json({ limit: '16kb' }));
  app.use(express.json({ limit: '16kb' }));
  app.use('/api/gemini/credential-inspector', createGeminiCredentialInspectorRouter());

  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}/api/gemini/credential-inspector`;
  const operator = issueOperatorToken('operator:gemini-inspector-test');
  const authHeaders = { Authorization: `Bearer ${operator.token}` };

  try {
    const unauthorized = await httpJson(baseUrl, 'POST', '/inspect', {
      body: { candidates: [] }
    });
    assert.strictEqual(unauthorized.status, 401);
    assert.strictEqual(unauthorized.headers.get('cache-control'), 'no-store, max-age=0');

    const wrongContentTypeResponse = await fetch(`${baseUrl}/inspect`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'candidates=%5B%5D'
    });
    await wrongContentTypeResponse.text();
    assert.strictEqual(wrongContentTypeResponse.status, 415);
    assert.strictEqual(wrongContentTypeResponse.headers.get('cache-control'), 'no-store, max-age=0');

    const tooMany = await httpJson(baseUrl, 'POST', '/inspect', {
      headers: authHeaders,
      body: { candidates: Array.from({ length: 6 }, (_, index) => ({ key: `synthetic-credential-${index}` })) }
    });
    assert.strictEqual(tooMany.status, 400);
    assert.strictEqual(tooMany.headers.get('cache-control'), 'no-store, max-age=0');

    const noConsent = await httpJson(baseUrl, 'POST', '/paid-probe', {
      headers: authHeaders,
      body: {
        source: 'system',
        expectedFingerprint: fingerprint,
        confirmBillable: false
      }
    });
    assert.strictEqual(noConsent.status, 400);

    const invalidFingerprint = await httpJson(baseUrl, 'POST', '/paid-probe', {
      headers: authHeaders,
      body: {
        source: 'system',
        expectedFingerprint: 'invalid',
        confirmBillable: true
      }
    });
    assert.strictEqual(invalidFingerprint.status, 400);

    console.log('   [OK] Auth, five-candidate limit, no-store responses and explicit billable consent enforced.');
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }

  console.log('\n=== ALL GEMINI CREDENTIAL INSPECTOR TESTS PASSED ===');
}

runTests().catch(error => {
  console.error('Gemini credential inspector tests failed:', error);
  process.exitCode = 1;
});
