import assert from 'assert';
import path from 'path';
import fs from 'fs';
import {
  getBackendStatus,
  getRuntimeReconnaissance,
  createSession,
  executeCommand,
  findSandboxExecutable,
  sanitizeEnvironmentVariables,
  attachTerminalClient,
  sendShellInput,
  sendShellSignal,
  closeSession
} from '../src/server/sandboxAdapter.ts';
import { generateProjectManifest, verifyWorkspaceAgainstManifest } from '../src/server/workspaceManifest.ts';

async function runTests() {
  console.log('=== SUPER COLLECTIVE: SECURITY & ACCEPTANCE TESTS ===\n');

  // Test 1: Executable Path Verification
  console.log('Test 1: Verify /usr/local/gcp/bin/sandbox check...');
  const sandboxCheck = findSandboxExecutable();
  console.log('  Sandbox executable check result:', sandboxCheck);
  assert.strictEqual(typeof sandboxCheck.isExecutable, 'boolean');
  console.log('  ✓ Executable check completed.\n');

  // Test 2: Runtime Reconnaissance Report & Environment Distinction
  console.log('Test 2: Runtime Reconnaissance & Execution Target Identification...');
  const recon = getRuntimeReconnaissance();
  assert.ok(
    ['AI_STUDIO_DEV_CONTAINER', 'DEPLOYED_CLOUD_RUN_CONTAINER', 'ISOLATED_CLOUD_RUN_SANDBOX'].includes(recon.executionTarget),
    'Must identify valid executionTarget'
  );
  if (!sandboxCheck.isExecutable) {
    assert.strictEqual(recon.executionTarget, 'AI_STUDIO_DEV_CONTAINER');
  }
  assert.strictEqual(recon.documentedExecutablePath, '/usr/local/gcp/bin/sandbox');
  assert.strictEqual(recon.isolationGuarantees.hostShellFallbackPrevented, true);
  assert.strictEqual(recon.isolationGuarantees.hostRootAccess, false);
  assert.strictEqual(recon.isolationGuarantees.parentSecretsInherited, false);
  assert.strictEqual(recon.isolationGuarantees.networkEgressDefaultBlocked, true);
  console.log('  Execution Target:', recon.executionTarget, '-', recon.executionTargetLabel);
  console.log('  OS:', recon.osRelease);
  console.log('  Kernel:', recon.kernelVersion);
  console.log('  Node:', recon.nodeVersion, '| Python:', recon.pythonVersion || 'unavailable');
  console.log('  User Identity:', `${recon.userIdentity.username} (uid=${recon.userIdentity.uid})`);
  console.log('  ✓ Test 2 passed.\n');

  // Test 3: Environment Secret Sanitization
  console.log('Test 3: Parent Secret Stripping Verification...');
  const cleanEnv = sanitizeEnvironmentVariables({
    NODE_ENV: 'production',
    GEMINI_API_KEY: 'secret-test-key',
    FIREBASE_TOKEN: 'secret-token',
    AWS_SECRET_ACCESS_KEY: 'secret-aws',
    CUSTOM_PASSWORD: 'secret-password',
    LANG: 'C.UTF-8'
  });
  assert.strictEqual(cleanEnv.GEMINI_API_KEY, undefined, 'GEMINI_API_KEY must be stripped');
  assert.strictEqual(cleanEnv.FIREBASE_TOKEN, undefined, 'FIREBASE_TOKEN must be stripped');
  assert.strictEqual(cleanEnv.AWS_SECRET_ACCESS_KEY, undefined, 'AWS_SECRET_ACCESS_KEY must be stripped');
  assert.strictEqual(cleanEnv.CUSTOM_PASSWORD, undefined, 'CUSTOM_PASSWORD must be stripped');
  assert.strictEqual(cleanEnv.NODE_ENV, 'production', 'Safe env vars must be preserved');
  console.log('  ✓ Test 3 passed: Zero parent secrets passed to sandbox env.\n');

  // Test 4: Strict READY Gate & Refusal of Un-isolated Execution
  console.log('Test 4: Strict READY gate & refusal of un-isolated execution...');
  const status = await getBackendStatus();
  console.log('  Status:', status.status, '| canCreateSession:', status.canCreateSession, '| canExecute:', status.canExecute);

  if (!sandboxCheck.isExecutable) {
    assert.strictEqual(status.status, 'BACKEND_UNAVAILABLE');
    assert.strictEqual(status.canCreateSession, false);
    assert.strictEqual(status.canExecute, false);

    const createResult = await createSession({ operatorIdentity: 'test-runner' });
    assert.ok('error' in createResult, 'createSession must fail when backend is unavailable');
    assert.strictEqual((createResult as any).code, 'BACKEND_UNAVAILABLE');

    const execResult = await executeCommand({
      sessionId: 'sbx-nonexistent',
      command: 'whoami',
      actor: 'human'
    });
    assert.ok('error' in execResult, 'executeCommand must fail without verified sandbox');

    const attachResult = attachTerminalClient('sbx-nonexistent', () => {});
    assert.strictEqual(attachResult.ok, false, 'WebSocket attachment must reject nonexistent/unauthorized session');
    console.log('  ✓ Test 4 passed: Zero un-isolated execution or attachment allowed.\n');
  } else {
    // Even if binary exists, status must NOT be READY until a real sandbox session is created and verified
    assert.notStrictEqual(status.status, 'READY', 'Must not report READY before verified session creation');
    console.log('  ✓ Test 4 passed: Launcher present; READY correctly gated on live session verification.\n');
  }

  // Test 5: Cryptographic Workspace Manifest Generation & Verification
  console.log('Test 5: Cryptographic Workspace Manifest Generation & Verification...');
  const manifest = generateProjectManifest(process.cwd(), 'super-collective');
  console.log('  Manifest revision:', manifest.revision);
  console.log('  File count:', manifest.fileCount);
  console.log('  Total size:', manifest.totalSizeBytes, 'bytes');
  console.log('  Manifest SHA-256:', manifest.manifestSha256);
  assert.ok(manifest.fileCount > 5, 'Should index project files');
  assert.strictEqual(manifest.manifestSha256.length, 64);

  const verification = verifyWorkspaceAgainstManifest(process.cwd(), manifest);
  assert.strictEqual(verification.valid, true);
  assert.strictEqual(verification.mismatches.length, 0);
  console.log('  ✓ Test 5 passed: Cryptographic manifest verified.\n');

  // Test 6: Verify Cloud Run Deployment Assets
  console.log('Test 6: Verify Cloud Run Deployment Assets...');
  const dockerfile = fs.readFileSync(path.resolve(process.cwd(), 'Dockerfile'), 'utf8');
  const serviceYaml = fs.readFileSync(path.resolve(process.cwd(), 'deploy/cloud-run/service.yaml'), 'utf8');
  assert.ok(dockerfile.includes('python3'), 'Dockerfile must install python3');
  assert.ok(dockerfile.includes('bash'), 'Dockerfile must install bash');
  assert.ok(serviceYaml.includes('run.googleapis.com/execution-environment: gen2'), 'service.yaml must specify gen2');
  assert.ok(serviceYaml.includes('run.googleapis.com/sandbox: enabled'), 'service.yaml must enable sandbox');
  assert.ok(fs.existsSync(path.resolve(process.cwd(), 'deploy/cloud-run/README.md')), 'deploy README must exist');
  assert.ok(fs.existsSync(path.resolve(process.cwd(), 'scripts/deploy-cloud-run-sandbox.sh')), 'deploy script must exist');
  console.log('  All deployment assets verified.');
  console.log('  ✓ Test 6 passed.\n');

  // Test 7: Live Cloud Run Sandbox Acceptance Suite (AGENTS.md §5)
  console.log('Test 7: Deployed Cloud Run Sandbox Acceptance Suite...');
  if (!sandboxCheck.isExecutable) {
    console.log('  [BLOCKED IN AI STUDIO DEV CONTAINER] /usr/local/gcp/bin/sandbox not present.');
    console.log('  Skipping live sandbox acceptance tests 1-11 (cannot execute without deployed Cloud Run sandbox).\n');
  } else {
    const created = await createSession({ operatorIdentity: 'acceptance-suite', controlMode: 'human-controlled' });
    assert.ok('session' in created, 'Should create and verify real sandbox session');
    const sid = created.session.sessionId;
    const readyStatus = await getBackendStatus();
    assert.strictEqual(readyStatus.status, 'READY');

    // Verify persistent directory, variable, file ops, node, npm, python3, signal, close
    const r1 = await executeCommand({ sessionId: sid, command: 'whoami && pwd && uname -a', actor: 'human' });
    assert.ok('record' in r1 && r1.record.exitCode === 0);
    const r2 = await executeCommand({ sessionId: sid, command: 'node --version && npm --version && python3 --version', actor: 'human' });
    assert.ok('record' in r2 && r2.record.exitCode === 0);
    await executeCommand({ sessionId: sid, command: 'mkdir -p /workspace/.sc_test && cd /workspace/.sc_test', actor: 'human' });
    const r4 = await executeCommand({ sessionId: sid, command: 'pwd', actor: 'human' });
    assert.ok('record' in r4 && r4.record.stdout.includes('/workspace/.sc_test'));
    await executeCommand({ sessionId: sid, command: 'export SC_TEST_VAR=verified_42', actor: 'human' });
    const r5 = await executeCommand({ sessionId: sid, command: 'echo $SC_TEST_VAR', actor: 'human' });
    assert.ok('record' in r5 && r5.record.stdout.includes('verified_42'));
    await sendShellInput(sid, 'human', 'sleep 30\n');
    await sendShellSignal(sid, 'human', 'SIGINT');
    await closeSession(sid);
    console.log('  ✓ Test 7 passed: Live Cloud Run Sandbox acceptance checks succeeded.\n');
  }

  console.log('====================================================');
  console.log('SECURITY & ISOLATION CHECKS PASSED.');
  console.log('====================================================');
}

runTests().catch(err => {
  console.error('Test suite failed:', err);
  process.exit(1);
});
