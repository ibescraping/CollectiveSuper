import assert from 'node:assert/strict';
import { auditGoogleCredentialBatch } from '../src/server/sef/googleCredentialAuditor.ts';

const fakeRequestCalls: Array<{ url: string; options: any }> = [];
const fakeRequest = async (url: string, options: any = {}) => {
  fakeRequestCalls.push({ url, options });
  const key = String(options.headers?.['x-goog-api-key'] || '');
  if (key === 'key-quota-limited-123456789') {
    return {
      ok: true,
      response: {
        status: 429,
        statusText: 'Too Many Requests',
        headers: {},
        url,
        body: Buffer.from(JSON.stringify({
          error: {
            code: 429,
            status: 'RESOURCE_EXHAUSTED',
            message: 'quota exceeded',
            details: [{
              '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
              violations: [{
                quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests',
                quotaId: 'GenerateRequestsPerDayPerModel-FreeTier',
                quotaDimensions: { model: 'models/gemini-test' },
                description: 'Free tier quota exhausted for test model.'
              }]
            }]
          }
        }))
      }
    };
  }
  if (key === 'key-invalid-123456789') {
    return {
      ok: true,
      response: {
        status: 400,
        statusText: 'Bad Request',
        headers: {},
        url,
        body: Buffer.from(JSON.stringify({ error: { code: 400, message: 'API key not valid' } }))
      }
    };
  }
  return {
    ok: true,
    response: {
      status: 200,
      statusText: 'OK',
      headers: {},
      url,
      body: Buffer.from(JSON.stringify({
        models: [
          { name: 'models/gemini-flash-test', displayName: 'Gemini Flash Test', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-pro-test', displayName: 'Gemini Pro Test', supportedGenerationMethods: ['generateContent', 'countTokens'] }
        ]
      }))
    }
  };
};

const policy = {
  bindings: [
    { role: 'roles/aiplatform.user', members: ['serviceAccount:least-privilege@test-project.iam.gserviceaccount.com'] },
    { role: 'roles/run.admin', members: ['serviceAccount:overpowered@test-project.iam.gserviceaccount.com'] },
    { role: 'roles/owner', members: ['user:operator@example.test'] }
  ]
};

const gcloudCalls: string[][] = [];
const fakeGcloud = (args: string[]) => {
  gcloudCalls.push([...args]);
  if (args[0] === 'services' && args[1] === 'api-keys' && args[2] === 'describe') {
    const keyId = args[3];
    if (keyId === 'missing-key-12345678') {
      const error: any = new Error('Not found');
      error.stderr = Buffer.from('NOT_FOUND: API key was not found');
      throw error;
    }
    const serviceAccountEmail = keyId === 'key-auth-12345678'
      ? 'overpowered@test-project.iam.gserviceaccount.com'
      : keyId === 'key-auth-limited-1234567'
        ? 'least-privilege@test-project.iam.gserviceaccount.com'
        : '';
    return JSON.stringify({
      name: 'projects/test-project/locations/global/keys/' + keyId,
      serviceAccountEmail,
      restrictions: {
        apiTargets: [{ service: 'generativelanguage.googleapis.com' }],
        serverKeyRestrictions: { allowedIps: ['203.0.113.5/32'] }
      }
    });
  }
  if (args[0] === 'projects' && args[1] === 'get-iam-policy') {
    return JSON.stringify(policy);
  }
  throw new Error('Unexpected gcloud call');
};

const report = await auditGoogleCredentialBatch({
  baseline: {
    label: 'Standard control',
    apiKey: 'standard-control-key-123456'
  },
  candidates: [
    {
      label: 'Bound with sensitive roles',
      apiKey: 'candidate-auth-key-123456',
      projectId: 'test-project',
      keyId: 'key-auth-12345678'
    },
    {
      label: 'Bound least privilege',
      apiKey: 'candidate-least-key-123456',
      projectId: 'test-project',
      keyId: 'key-auth-limited-1234567'
    },
    {
      label: 'Quota limited',
      apiKey: 'key-quota-limited-123456789'
    },
    {
      label: 'Invalid candidate',
      apiKey: 'key-invalid-123456789'
    }
  ]
}, {
  request: fakeRequest as any,
  runGcloud: fakeGcloud
});

assert.equal(report.candidates.length, 4);
assert.equal(report.baseline?.metadata.status, 'NOT_REQUESTED');
assert.equal(report.baseline?.modelProbe.status, 'REACHABLE');
assert.equal(report.candidates[0].metadata.keyType, 'AUTHORIZATION_KEY');
assert.equal(report.candidates[0].metadata.serviceAccountEmail, 'overpowered@test-project.iam.gserviceaccount.com');
assert.deepEqual(report.candidates[0].iam.highRiskRoles, ['roles/run.admin']);
assert.equal(report.candidates[0].risk.level, 'HIGH');
assert.equal(
  report.comparisons[0].additionalProjectRoles.length,
  0,
  'IAM role deltas are withheld when the baseline service-account IAM evidence was not inspected'
);
assert.equal(report.candidates[1].iam.highRiskRoles.length, 0);
assert.equal(report.candidates[1].risk.level, 'MODERATE');
assert.equal(report.candidates[2].modelProbe.status, 'QUOTA_LIMITED');
assert.equal(report.candidates[2].modelProbe.quotaSignals[0].quotaId, 'GenerateRequestsPerDayPerModel-FreeTier');
assert.equal(report.candidates[3].modelProbe.status, 'INVALID_KEY');
assert.equal(report.summary.authorizationKeysConfirmed, 2);
assert.equal(report.summary.highRiskServiceAccounts, 1);
assert.equal(report.boundaries.inferenceRequestsMade, 0);
assert.equal(report.boundaries.cloudRunResourceOperationsMade, 0);
assert.equal(report.boundaries.iamMutationsMade, 0);
assert.equal(report.boundaries.containerLaunchesMade, 0);
assert.equal(report.boundaries.rawKeysPersisted, false);

for (const call of fakeRequestCalls) {
  assert.equal(call.url, 'https://generativelanguage.googleapis.com/v1beta/models');
  assert.equal(new URL(call.url).search, '');
  assert.ok(call.options.headers['x-goog-api-key']);
}
assert.equal(JSON.stringify(report).includes('standard-control-key-123456'), false);
assert.equal(JSON.stringify(report).includes('candidate-auth-key-123456'), false);
assert.equal(fakeRequestCalls.some(call => call.url.includes('generateContent')), false);
assert.ok(gcloudCalls.every(args => !args.some(value => value.includes('candidate-auth-key-123456'))));
assert.ok(gcloudCalls.some(args => args[0] === 'services' && args[1] === 'api-keys' && args[2] === 'describe'));

await assert.rejects(
  () => auditGoogleCredentialBatch({
    candidates: Array.from({ length: 6 }, (_, index) => ({
      label: 'Candidate ' + (index + 1),
      apiKey: 'too-many-candidate-key-' + index + '-12345'
    }))
  }, { request: fakeRequest as any, runGcloud: fakeGcloud }),
  /between 1 and 5/
);

await assert.rejects(
  () => auditGoogleCredentialBatch({
    candidates: [
      { label: 'Bad resource tuple', apiKey: 'bad-resource-tuple-123456', projectId: 'test-project' }
    ]
  }, { request: fakeRequest as any, runGcloud: fakeGcloud }),
  /provide both/
);

await assert.rejects(
  () => auditGoogleCredentialBatch({
    candidates: [
      { label: 'Duplicate A', apiKey: 'duplicate-key-material-123456' },
      { label: 'Duplicate B', apiKey: 'duplicate-key-material-123456' }
    ]
  }, { request: fakeRequest as any, runGcloud: fakeGcloud }),
  /duplicate key/
);

console.log('[PASS] Google credential auditor verifies Gemini catalogue access, key metadata, direct project IAM role evidence and risk reporting without inference or resource mutations.');
