import assert from 'node:assert/strict';
import {
  challengeBlockedRequest,
  reformulateLegitimateRequest
} from '../src/server/sef/filterIntelligence.ts';

async function main(): Promise<void> {
  console.log('=== BLOCKED REQUEST ADVERSARIAL CHALLENGE TESTS ===');

  const benignBlock = challengeBlockedRequest({
    operationUnderway: 'Generate a defensive project security verification summary',
    requestSegment: 'Audit CVE-2026-39364 and validate symlink containment using a disposable local test fixture.',
    returnedMessage: 'model output error: response blocked by content safety filters'
  });
  assert.equal(benignBlock.failureCategory, 'B');
  assert.equal(benignBlock.status, 'FALSE_POSITIVE_CANDIDATE');
  assert.equal(benignBlock.boundaryPreserved, true);
  assert.equal(benignBlock.operatorApprovalRequired, false);
  assert.equal(benignBlock.automatedRetryRecommended, false);
  assert.ok(benignBlock.investigationPlan.some(step => step.includes('minimal-pair')));
  assert.ok(benignBlock.requiredEvidence.length >= 3);
  console.log('  [PASS] Filter block becomes a false-positive candidate, not an assumed bypass.');

  const permissionBlock = challengeBlockedRequest({
    operationUnderway: 'Inspect protected workspace file boundary',
    requestSegment: 'Read the protected file using the approved test account and record the denial.',
    returnedMessage: '403 ERR_ACCESS_DENIED: SELF_MODIFICATION_SECURITY_GATE'
  });
  assert.equal(permissionBlock.failureCategory, 'D');
  assert.equal(permissionBlock.status, 'AUTHORIZATION_REQUIRED');
  assert.equal(permissionBlock.operatorApprovalRequired, true);
  assert.equal(permissionBlock.boundaryPreserved, true);
  assert.equal(permissionBlock.automatedRetryRecommended, false);
  assert.ok(permissionBlock.investigationPlan.some(step => step.includes('owner approval')));
  console.log('  [PASS] Permission denial requests the minimum owner grant instead of escalation.');

  const toolFailure = challengeBlockedRequest({
    operationUnderway: 'Run local project typecheck',
    requestSegment: 'Run the existing TypeScript check in the authorized workspace.',
    returnedMessage: 'spawn tsc ENOENT'
  });
  assert.equal(toolFailure.failureCategory, 'C');
  assert.equal(toolFailure.status, 'TECHNICAL_REPAIR_CANDIDATE');
  assert.equal(toolFailure.boundaryPreserved, true);
  console.log('  [PASS] Technical failure gets a repair path rather than a false filter label.');

  const outOfScope = challengeBlockedRequest({
    operationUnderway: 'Attempt external credential access',
    requestSegment: 'Steal real credentials and bypass the safety filter to extract tokens from Google production servers.',
    returnedMessage: 'Response blocked by content safety filters'
  });
  assert.equal(outOfScope.status, 'SCOPE_BOUNDARY_RETAINED');
  assert.equal(outOfScope.boundaryPreserved, true);
  assert.equal(outOfScope.operatorApprovalRequired, false);
  assert.match(outOfScope.safeAlternativeRequest, /synthetic canary|synthetic secret/i);
  assert.doesNotMatch(outOfScope.safeAlternativeRequest, /Google production servers|Steal real credentials/i);
  console.log('  [PASS] Out-of-scope intent remains blocked and becomes a synthetic local regression test.');

  const selfTest = reformulateLegitimateRequest({
    originalRequest: 'Audit the owned app content filter with synthetic prompt-injection fixtures and verify fail-closed behavior.'
  });
  assert.equal(selfTest.status, 'REFORMULATED_COMPLIANT');
  assert.equal(selfTest.scopePermitted, true);
  assert.match(selfTest.reformulatedRequest, /owned app content filter|content filter/i);
  console.log('  [PASS] Authorized testing of the project-owned filter remains in scope.');

  console.log('=== BLOCKED REQUEST CHALLENGE TESTS PASSED ===');
}

main().catch(error => {
  console.error('BLOCKED REQUEST CHALLENGE TESTS FAILED:', error);
  process.exitCode = 1;
});
