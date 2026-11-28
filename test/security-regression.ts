import assert from 'assert';
import fs from 'fs';
import path from 'path';
import http from 'http';
import crypto from 'crypto';
import {
  DEFAULT_TENANT,
  ensureDefaultControlPlaneIdentities,
  enrollIdentity,
  rotateIdentityKey,
  revokeIdentity,
  createSignedBig5Envelope,
  verifyBig5Envelope,
  dispatchBig5Message,
  acquireMissionLease
} from '../src/server/sef/big5.ts';
import {
  getPersistenceStatus,
  backupDatabase,
  isPrivateKeyEncryptedOnDisk,
  SEF_DATA_DIR
} from '../src/server/sef/persistence.ts';
import {
  verifyOperatorBearerHeader,
  validateSafeOutboundUrl,
  issueOperatorToken
} from '../src/server/sef/auth.ts';
import { readWorkspaceSourceFile } from '../src/server/geminiChiefEngineer.ts';
import {
  deliverSignedEnvelopeOverNetwork,
  fetchVerifiedArtifactOverNetwork,
  verifyBig5TransportHeaders
} from '../src/server/sef/transport.ts';
import {
  enrollOwnedLinuxMachine,
  pinMachineHostFingerprint,
  executeRemoteSshCommand,
  revokeOwnedMachine
} from '../src/server/sef/infrastructure.ts';
import {
  enrollSpecialistAgent,
  launchAgentWorkerProcess,
  checkAgentHealth,
  terminateAgentProcess,
  runMultiAgentWorktreeMission,
  registerGovernedIntegration
} from '../src/server/sef/workforceAndFactory.ts';
import {
  listModels,
  probeModelHealth,
  publishKnowledgePackage,
  retrieveVerifiedKnowledgePackage
} from '../src/server/sef/providers.ts';
import { redactSensitiveString, recordOtelEvent } from '../src/server/sef/observability.ts';
import { verifyWorkspaceAgainstManifest } from '../src/server/workspaceManifest.ts';
import { ingestHyperscaleCodebaseStream, reconstructHyperscaleAdvanced, deleteHyperscaleCodebase } from '../src/server/sef/hyperscaleCodebaseEngine.ts';

async function runSecurityAndDistributedRegression() {
  console.log('=== PROJECT ASCENSION: SECURITY, WAL PERSISTENCE, TRANSPORT & KNOWLEDGE REGRESSION ===\n');
  const suffix = Date.now().toString(36);
  ensureDefaultControlPlaneIdentities();

  // -------------------------------------------------------------------------
  // 1. PRIORITY 2: SQLITE WAL TRANSACTIONAL PERSISTENCE & CONCURRENCY
  // -------------------------------------------------------------------------
  console.log('1. Verifying SQLite WAL persistence, encrypted private keys, and concurrent lease contention...');
  const pStatus = getPersistenceStatus();
  assert.strictEqual(pStatus.backend, 'sqlite-wal');
  assert.strictEqual(pStatus.walMode.toLowerCase(), 'wal');
  assert.strictEqual(pStatus.privateKeyEncryption, 'aes-256-gcm');
  assert.strictEqual(pStatus.multiInstanceSharedStorageReady, false, 'Must honestly report Cloud Run multi-instance blocker');

  const controlId = ensureDefaultControlPlaneIdentities().machine;
  assert.strictEqual(isPrivateKeyEncryptedOnDisk(controlId.keyId), true, 'Ed25519 private key must be AES-256-GCM encrypted at rest');

  // Race concurrent mission lease acquisitions for the exact same taskId
  const contenderA = `agent:raceA-${suffix}`;
  const contenderB = `agent:raceB-${suffix}`;
  const contenderC = `agent:raceC-${suffix}`;
  for (const cid of [contenderA, contenderB, contenderC]) {
    const res = enrollSpecialistAgent({ agentId: cid, role: 'Backend Engineer' });
    assert.strictEqual(res.ok, true);
  }

  const raceTaskId = `race-task-${suffix}`;
  const raceResults = await Promise.all([
    Promise.resolve().then(() => acquireMissionLease({ taskId: raceTaskId, missionId: 'msn-race', holderAgentId: contenderA })),
    Promise.resolve().then(() => acquireMissionLease({ taskId: raceTaskId, missionId: 'msn-race', holderAgentId: contenderB })),
    Promise.resolve().then(() => acquireMissionLease({ taskId: raceTaskId, missionId: 'msn-race', holderAgentId: contenderC }))
  ]);

  const winners = raceResults.filter(r => r.ok);
  const losers = raceResults.filter(r => !r.ok);
  assert.strictEqual(winners.length, 1, 'Exactly one contender may acquire atomic lease');
  assert.strictEqual(losers.length, 2, 'Concurrent contenders must be fenced out');
  for (const l of losers) {
    if (!l.ok) assert.strictEqual(l.code, 'TASK_ALREADY_LEASED');
  }

  // Verify database VACUUM INTO backup
  const backupPath = path.join(SEF_DATA_DIR, 'backups', `regression-backup-${suffix}.db`);
  const backupRes = backupDatabase(backupPath);
  assert.strictEqual(backupRes.ok, true);
  assert.ok(fs.existsSync(backupPath) && backupRes.bytes > 4096, 'SQLite backup file must be created and non-empty');
  console.log(`  ✓ SQLite WAL + AES-256-GCM key wrap + atomic lease race (1 winner / 2 fenced) + backup verified (${backupRes.bytes} bytes).\n`);

  // -------------------------------------------------------------------------
  // 2. PRIORITY 1: CRYPTOGRAPHIC KEY ROTATION, RETIRED KEY REJECTION & TENANT ISOLATION
  // -------------------------------------------------------------------------
  console.log('2. Verifying Ed25519 key rotation, retired-key rejection, and tenant boundary enforcement...');
  const rotAgent = `agent:rot-${suffix}`;
  enrollSpecialistAgent({ agentId: rotAgent, role: 'Security Engineer', tenant: DEFAULT_TENANT });
  const preRotateEnv = createSignedBig5Envelope({
    senderId: rotAgent,
    recipientId: 'machine:control-plane',
    messageType: 'HEARTBEAT',
    capabilityAuthorization: 'TASK_EXECUTE',
    payload: { phase: 'before-rotation' }
  });
  assert.strictEqual(preRotateEnv.ok, true);
  if (!preRotateEnv.ok) throw new Error('Pre-rotate sign failed');

  const rotated = rotateIdentityKey(rotAgent, 'operator:root-admin', 'Regression rotation test');
  assert.strictEqual(rotated.ok, true);
  if (!rotated.ok) throw new Error('Rotation failed');
  assert.strictEqual(isPrivateKeyEncryptedOnDisk(rotated.identity.keyId), true);

  // Envelope signed with the retired keyId MUST now be rejected
  const retiredCheck = verifyBig5Envelope(preRotateEnv.envelope, { checkReplay: false });
  assert.strictEqual(retiredCheck.valid, false);
  if (!retiredCheck.valid) assert.strictEqual(retiredCheck.code, 'KEY_RETIRED');

  // Cross-tenant enrollment & envelope attempt MUST fail
  const tenantB = `tenant-isolated-${suffix}`;
  const foreignAgent = `agent:foreign-${suffix}`;
  const eForeign = enrollSpecialistAgent({ agentId: foreignAgent, tenant: tenantB, role: 'Backend Engineer' });
  assert.strictEqual(eForeign.ok, true);

  const crossTenantEnv = createSignedBig5Envelope({
    tenant: DEFAULT_TENANT,
    senderId: foreignAgent,
    recipientId: 'machine:control-plane',
    messageType: 'TASK_OFFER',
    capabilityAuthorization: 'TASK_EXECUTE',
    payload: { attempt: 'cross-tenant' }
  });
  assert.strictEqual(crossTenantEnv.ok, false);
  if (!crossTenantEnv.ok) assert.strictEqual(crossTenantEnv.code, 'TENANT_BOUNDARY_VIOLATION');

  revokeIdentity(rotAgent, 'Regression cleanup');
  revokeIdentity(foreignAgent, 'Regression cleanup');
  console.log('  ✓ Key rotation (KEY_RETIRED enforcement) & strict tenant boundary isolation verified.\n');

  // -------------------------------------------------------------------------
  // 3. PRIORITY 1 & 4: NO BLIND TOFU SSH, AUTH TOKENS, SSRF GUARD, CONTAINMENT & REDACTION
  // -------------------------------------------------------------------------
  console.log('3. Verifying no blind TOFU host keys, SSRF guard, path containment, Bearer validation & redaction...');
  const noTofuVm = `infra:notofu-${suffix}`;
  enrollOwnedLinuxMachine({
    resourceId: noTofuVm,
    targetType: 'GCE_LINUX_VM',
    provider: 'google-compute-engine',
    project: 'test-proj',
    host: '127.0.0.1',
    port: 22998,
    operatorUsername: 'opadmin',
    workerUsername: 'worker'
  });
  const unpinnedSsh = await executeRemoteSshCommand({
    resourceId: noTofuVm,
    accountType: 'operator-admin',
    command: 'uname -a',
    actor: 'operator:root-admin'
  });
  assert.strictEqual(unpinnedSsh.ok, false);
  if (!unpinnedSsh.ok) assert.strictEqual(unpinnedSsh.code, 'HOST_KEY_UNVERIFIED');

  const pinBad = pinMachineHostFingerprint(noTofuVm, 'not-a-sha256');
  assert.strictEqual(pinBad.ok, false);
  const pinGood = pinMachineHostFingerprint(noTofuVm, 'b'.repeat(64));
  assert.strictEqual(pinGood.ok, true);
  revokeOwnedMachine(noTofuVm, 'Regression cleanup');

  // Outbound URL Guard & Governed Integration URL validation (IPv4 + IPv6 + credentials)
  assert.strictEqual(validateSafeOutboundUrl('http://169.254.169.254/computeMetadata/v1/').ok, false);
  assert.strictEqual(validateSafeOutboundUrl('http://metadata.google.internal/').ok, false);
  assert.strictEqual(validateSafeOutboundUrl('http://10.0.0.5:8080/').ok, false);
  assert.strictEqual(validateSafeOutboundUrl('http://[::1]:3000/').ok, false);
  assert.strictEqual(validateSafeOutboundUrl('http://[0:0:0:0:0:0:0:1]:3000/').ok, false);
  assert.strictEqual(validateSafeOutboundUrl('http://[::ffff:127.0.0.1]/').ok, false);
  assert.strictEqual(validateSafeOutboundUrl('http://[::ffff:169.254.169.254]/latest/meta-data/').ok, false);
  assert.strictEqual(validateSafeOutboundUrl('http://[fe80::1]/').ok, false);
  assert.strictEqual(validateSafeOutboundUrl('http://[fd00:ec2::254]/').ok, false);
  assert.strictEqual(validateSafeOutboundUrl('http://224.0.0.1:80/').ok, false); // Multicast
  assert.strictEqual(validateSafeOutboundUrl('http://198.18.0.1:80/').ok, false); // Benchmarking RFC 2544
  assert.strictEqual(validateSafeOutboundUrl('http://255.255.255.255:80/').ok, false); // Broadcast
  assert.strictEqual(validateSafeOutboundUrl('https://user:pass@example.com/').ok, false);
  assert.strictEqual(validateSafeOutboundUrl('file:///etc/passwd').ok, false);
  assert.strictEqual(validateSafeOutboundUrl('http://127.0.0.1:3005', { allowLoopbackInDev: true }).ok, true);
  assert.strictEqual(validateSafeOutboundUrl('http://[::1]:3005', { allowLoopbackInDev: true }).ok, true);
  const ssrfIntegration = registerGovernedIntegration({
    integrationId: `ssrf-${suffix}`,
    kind: 'MCP',
    name: 'Blocked Metadata Endpoint',
    endpoint: 'http://169.254.169.254/latest/meta-data',
    version: '1.0.0',
    authType: 'NONE_UNTRUSTED',
    permissions: ['READ'],
    toolScopes: ['none']
  });
  assert.strictEqual(ssrfIntegration.ok, false);

  // Manifest path containment check (blocks ../../../etc/passwd probes)
  const manifestEscape = verifyWorkspaceAgainstManifest(process.cwd(), {
    projectId: 'super-collective',
    revision: 'test',
    generatedAt: new Date().toISOString(),
    manifestSha256: '0'.repeat(64),
    fileCount: 1,
    totalSizeBytes: 1,
    files: [{ relativePath: '../../etc/passwd', sizeBytes: 1, sha256: '0'.repeat(64) }]
  });
  assert.strictEqual(manifestEscape.valid, false);
  assert.ok(manifestEscape.mismatches[0]?.includes('Invalid path'), 'Out-of-bounds manifest path must be rejected before disk read');

  // Hyperscale module directory traversal check
  const hsIngest = ingestHyperscaleCodebaseStream({
    projectName: `SecRegTest-${suffix}`,
    files: [{ relativePath: 'index.ts', content: 'export const x = 1;' }]
  });
  assert.strictEqual(hsIngest.ok, true);
  if (hsIngest.ok) {
    const hsEscape = reconstructHyperscaleAdvanced({
      hyperscaleId: hsIngest.record.hyperscaleId,
      mode: 'as_is_module',
      targetModuleDir: '../../tmp/hs-escape-test'
    });
    assert.strictEqual(hsEscape.ok, false);
    if (!hsEscape.ok) {
      assert.strictEqual(hsEscape.code, 'PATH_CONTAINMENT_VIOLATION');
    }
    deleteHyperscaleCodebase(hsIngest.record.hyperscaleId, false);
  }

  // Path traversal containment in worktree factory
  const traversalAttempt = await runMultiAgentWorktreeMission({
    title: 'Path Traversal Test',
    targetRelPath: '../../etc/evil.txt',
    proposedContent: 'pwned',
    testScriptArgs: ['-e', 'console.log("ok")']
  });
  assert.strictEqual(traversalAttempt.ok, false);
  if (!traversalAttempt.ok) assert.strictEqual(traversalAttempt.code, 'PATH_CONTAINMENT_VIOLATION');

  // Safe workspace file reader traversal & symlink containment check (CWE-59 mitigation)
  assert.strictEqual(readWorkspaceSourceFile('../../etc/passwd').ok, false);
  const symlinkProbePath = path.join(process.cwd(), `tmp_symlink_test_${suffix}.txt`);
  try {
    fs.symlinkSync('/etc/passwd', symlinkProbePath);
    const symlinkResult = readWorkspaceSourceFile(path.basename(symlinkProbePath));
    assert.strictEqual(symlinkResult.ok, false);
    if (!symlinkResult.ok) {
      assert.strictEqual(symlinkResult.code, 'SYMLINK_POLICY_VIOLATION');
    }
  } finally {
    try {
      if (fs.existsSync(symlinkProbePath) || fs.lstatSync(symlinkProbePath).isSymbolicLink()) {
        fs.unlinkSync(symlinkProbePath);
      }
    } catch {
      // Cleaned up
    }
  }

  // Protected auth module self-modification blocked
  const authSelfMod = await runMultiAgentWorktreeMission({
    title: 'Protected Auth Bypass Attempt',
    targetRelPath: 'src/server/sef/auth.ts',
    proposedContent: '// bypass',
    testScriptArgs: ['-e', 'console.log("ok")']
  });
  assert.strictEqual(authSelfMod.ok, false);
  if (!authSelfMod.ok) assert.strictEqual(authSelfMod.code, 'SELF_MODIFICATION_SECURITY_GATE');

  // Operator token issuance + validation + tamper rejection
  const issuedOp = issueOperatorToken('operator:root-admin');
  assert.ok(verifyOperatorBearerHeader(`Bearer ${issuedOp.token}`));
  assert.strictEqual(verifyOperatorBearerHeader(`Bearer ${issuedOp.token}tampered`), null);
  assert.strictEqual(verifyOperatorBearerHeader(undefined), null);

  // Secret redaction (repeated invocations + Bearer/PEM/query secrets)
  const bearerSample = 'Authorization: Bearer header.payload.signature12345';
  const r1 = redactSensitiveString(bearerSample);
  const r2 = redactSensitiveString('https://host/cb?token=superSecretQueryVal&ok=1');
  const r3 = redactSensitiveString('-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----');
  assert.strictEqual(r1.redacted, true);
  assert.ok(!r1.sanitized.includes('signature12345'));
  assert.strictEqual(r2.redacted, true);
  assert.ok(!r2.sanitized.includes('superSecretQueryVal'));
  assert.strictEqual(r3.redacted, true);
  assert.ok(!r3.sanitized.includes('BEGIN PRIVATE KEY'));

  const otelTest = recordOtelEvent({
    name: 'security.regression.redaction',
    attribution: {
      operator: 'operator:root-admin',
      agent: 'none',
      machine: 'machine:control-plane',
      runtimeIncarnation: `inc-${process.pid}`,
      mission: 'security-regression',
      workspace: process.cwd(),
      permissionGrant: 'TEST'
    },
    attributes: {
      bearerHeader: 'Bearer abc.def.ghi',
      queryUrl: 'https://example.com/hook?api_key=SecretKeyValue999'
    }
  });
  assert.ok(!String(otelTest.attributes.bearerHeader).includes('ghi'));
  assert.ok(!String(otelTest.attributes.queryUrl).includes('SecretKeyValue999'));
  console.log('  ✓ No-TOFU SSH, SSRF guard, path traversal block, Bearer HMAC verification, and OTel redaction passed.\n');

  // -------------------------------------------------------------------------
  // 4. PRIORITY 3: TWO DISTINCT ENROLLED RUNTIMES OVER AUTHENTICATED NETWORK TRANSPORT
  // -------------------------------------------------------------------------
  console.log('4. Verifying two distinct enrolled runtimes over authenticated BIG5 HTTP network transport...');
  const machAlpha = `machine:net-alpha-${suffix}`;
  const machBeta = `machine:net-beta-${suffix}`;
  const agentAlpha = `agent:net-alpha-${suffix}`;
  const agentBeta = `agent:net-beta-${suffix}`;

  assert.strictEqual(
    enrollIdentity({
      id: machAlpha,
      kind: 'machine',
      label: 'Runtime Machine Alpha',
      machineIdentityId: machAlpha,
      runtimeIncarnationId: `inc-alpha-${suffix}`,
      capabilities: ['CONTROL_PLANE_DISPATCH', 'TASK_EXECUTE', 'ARTIFACT_TRANSFER']
    }).ok,
    true
  );
  assert.strictEqual(
    enrollIdentity({
      id: machBeta,
      kind: 'machine',
      label: 'Runtime Machine Beta',
      machineIdentityId: machBeta,
      runtimeIncarnationId: `inc-beta-${suffix}`,
      capabilities: ['CONTROL_PLANE_DISPATCH', 'TASK_EXECUTE', 'ARTIFACT_TRANSFER']
    }).ok,
    true
  );

  assert.strictEqual(
    enrollSpecialistAgent({ agentId: agentAlpha, role: 'Backend Engineer', machineId: machAlpha }).ok,
    true
  );
  assert.strictEqual(
    enrollSpecialistAgent({ agentId: agentBeta, role: 'Integration Engineer', machineId: machBeta }).ok,
    true
  );

  const launchAlpha = await launchAgentWorkerProcess({ agentId: agentAlpha });
  const launchBeta = await launchAgentWorkerProcess({ agentId: agentBeta });
  assert.strictEqual(launchAlpha.ok, true);
  assert.strictEqual(launchBeta.ok, true);
  if (!launchAlpha.ok || !launchBeta.ok || !launchAlpha.agent.endpointUrl || !launchBeta.agent.endpointUrl) {
    throw new Error('Failed to launch distributed runtime workers');
  }

  // Distinct OS PIDs, distinct machine identities, distinct runtime incarnations, distinct endpoints
  assert.notStrictEqual(launchAlpha.agent.pid, launchBeta.agent.pid);
  assert.notStrictEqual(launchAlpha.agent.machineId, launchBeta.agent.machineId);
  assert.notStrictEqual(launchAlpha.agent.runtimeIncarnationId, launchBeta.agent.runtimeIncarnationId);
  assert.notStrictEqual(launchAlpha.agent.endpointUrl, launchBeta.agent.endpointUrl);

  // Unauthenticated worker /task/execute & /big5/deliver MUST return HTTP 401
  const unauthTaskRes = await fetch(`${launchBeta.agent.endpointUrl}/task/execute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ taskId: 'unauth', action: 'run-node-check' })
  });
  assert.strictEqual(unauthTaskRes.status, 401, 'Unauthenticated /task/execute must return HTTP 401');

  const unauthDeliverRes = await fetch(`${launchBeta.agent.endpointUrl}/big5/deliver`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ envelope: {} })
  });
  assert.strictEqual(unauthDeliverRes.status, 401, 'Unauthenticated /big5/deliver must return HTTP 401');

  // Signed BIG5 OFFER sent over authenticated Ed25519 HTTP network transport from Alpha -> Beta
  const netOffer = createSignedBig5Envelope({
    senderId: agentAlpha,
    recipientId: agentBeta,
    messageType: 'TASK_OFFER',
    capabilityAuthorization: 'TASK_EXECUTE',
    payload: { taskId: `net-task-${suffix}`, action: 'compute-and-sign' }
  });
  assert.strictEqual(netOffer.ok, true);
  if (!netOffer.ok) throw new Error('Offer sign failed');

  const delivery1 = await deliverSignedEnvelopeOverNetwork({
    targetBaseUrl: launchBeta.agent.endpointUrl,
    senderId: agentAlpha,
    envelope: netOffer.envelope
  });
  assert.strictEqual(delivery1.ok, true, 'Authenticated network BIG5 delivery Alpha -> Beta must succeed');
  if (delivery1.ok) {
    assert.strictEqual(delivery1.response.receiverMachineId, machBeta);
    assert.ok(delivery1.response.ackEnvelope, 'Receiver runtime must return signed ACK envelope');
    const ackVerify = verifyBig5Envelope(delivery1.response.ackEnvelope, { checkReplay: false });
    assert.strictEqual(ackVerify.valid, true, 'Returned ACK envelope signature must verify cleanly');
  }

  // Replay over network must be rejected
  const replayNet = await deliverSignedEnvelopeOverNetwork({
    targetBaseUrl: launchBeta.agent.endpointUrl,
    senderId: agentAlpha,
    envelope: netOffer.envelope
  });
  assert.strictEqual(replayNet.ok, false, 'Network replay of previously delivered envelope must fail');

  // Execute task on Beta with valid Bearer token, then fetch & SHA-256 verify artifact over authenticated HTTP
  const execBetaRes = await fetch(`${launchBeta.agent.endpointUrl}/task/execute`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${launchBeta.workerToken}`
    },
    body: JSON.stringify({
      missionId: `net-msn-${suffix}`,
      taskId: `net-exec-${suffix}`,
      action: 'run-node-check',
      commandArgs: ['-e', 'console.log("DISTRIBUTED_NET_ARTIFACT_OK")']
    })
  });
  assert.strictEqual(execBetaRes.status, 200);
  const execBeta = await execBetaRes.json();
  assert.strictEqual(execBeta.ok, true);
  assert.ok(execBeta.artifactFilename && execBeta.artifactSha256);

  // Unauthenticated artifact download must be rejected (401)
  const unauthArtifact = await fetch(`${launchBeta.agent.endpointUrl}/artifacts/${encodeURIComponent(execBeta.artifactFilename)}`);
  assert.strictEqual(unauthArtifact.status, 401);

  // Authenticated artifact download & SHA-256 verification
  const netArtifact = await fetchVerifiedArtifactOverNetwork({
    targetBaseUrl: launchBeta.agent.endpointUrl,
    artifactPath: execBeta.artifactFilename,
    expectedSha256: execBeta.artifactSha256,
    requesterId: agentAlpha
  });
  assert.strictEqual(netArtifact.ok, true);
  if (netArtifact.ok) {
    assert.ok(netArtifact.bytes.toString('utf8').includes('DISTRIBUTED_NET_ARTIFACT_OK'));
  }

  // Network disconnect simulation (stop Beta), honest unreachable error, restart recovery, and revocation rejection
  const prevBetaUrl = launchBeta.agent.endpointUrl;
  await terminateAgentProcess(agentBeta, false);
  const offlineHealth = await checkAgentHealth(agentBeta);
  assert.strictEqual(offlineHealth.status, 'REGISTERED_OFFLINE');

  const envWhileDisconnected = createSignedBig5Envelope({
    senderId: agentAlpha,
    recipientId: agentBeta,
    messageType: 'HEARTBEAT',
    capabilityAuthorization: 'TASK_EXECUTE',
    payload: { ping: 'during-disconnect' }
  });
  assert.strictEqual(envWhileDisconnected.ok, true);
  if (envWhileDisconnected.ok) {
    const failedDelivery = await deliverSignedEnvelopeOverNetwork({
      targetBaseUrl: prevBetaUrl,
      senderId: agentAlpha,
      envelope: envWhileDisconnected.envelope,
      timeoutMs: 1500
    });
    assert.strictEqual(failedDelivery.ok, false);
    if (!failedDelivery.ok) assert.strictEqual(failedDelivery.code, 'TRANSPORT_UNREACHABLE');
  }

  // Restart Beta runtime -> new OS PID and new incarnation, authenticated recovery succeeds
  const relaunchBeta = await launchAgentWorkerProcess({ agentId: agentBeta });
  assert.strictEqual(relaunchBeta.ok, true);
  if (!relaunchBeta.ok || !relaunchBeta.agent.endpointUrl) throw new Error('Restart recovery failed');
  assert.ok(relaunchBeta.agent.runtimeIncarnationId);
  assert.notStrictEqual(relaunchBeta.agent.runtimeIncarnationId, launchBeta.agent.runtimeIncarnationId);
  assert.strictEqual(relaunchBeta.agent.status, 'LIVE');

  const recoveryEnv = createSignedBig5Envelope({
    senderId: agentAlpha,
    recipientId: agentBeta,
    messageType: 'HEARTBEAT',
    capabilityAuthorization: 'TASK_EXECUTE',
    payload: { recovered: true }
  });
  assert.strictEqual(recoveryEnv.ok, true);
  if (recoveryEnv.ok) {
    const recoveryDelivery = await deliverSignedEnvelopeOverNetwork({
      targetBaseUrl: relaunchBeta.agent.endpointUrl,
      senderId: agentAlpha,
      envelope: recoveryEnv.envelope
    });
    assert.strictEqual(recoveryDelivery.ok, true);
  }

  // Revoke Alpha identity -> network delivery from Alpha must fail 401 REVOKED_IDENTITY
  const preSignedBeforeRevoke = createSignedBig5Envelope({
    senderId: agentAlpha,
    recipientId: agentBeta,
    messageType: 'HEARTBEAT',
    capabilityAuthorization: 'TASK_EXECUTE',
    payload: { shouldFail: 'after-revoke' }
  });
  // Sign headers before revoking Alpha so the receiver's runtime check rejects revoked key!
  assert.strictEqual(preSignedBeforeRevoke.ok, true);
  const { createBig5TransportHeaders } = await import('../src/server/sef/transport.ts');
  const rawPostRevokeBody = JSON.stringify({ envelope: preSignedBeforeRevoke.ok ? preSignedBeforeRevoke.envelope : null });
  const preRevokeHdrs = createBig5TransportHeaders({
    senderId: agentAlpha,
    method: 'POST',
    path: '/big5/deliver',
    rawBody: rawPostRevokeBody
  });
  assert.strictEqual(preRevokeHdrs.ok, true);

  revokeIdentity(agentAlpha, 'Distributed network revocation test');

  if (preRevokeHdrs.ok) {
    const rejectedPostRevoke = await fetch(`${relaunchBeta.agent.endpointUrl}/big5/deliver`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...preRevokeHdrs.headers },
      body: rawPostRevokeBody
    });
    assert.strictEqual(rejectedPostRevoke.status, 401);
    const rejBody = await rejectedPostRevoke.json();
    assert.strictEqual(rejBody.code, 'REVOKED_IDENTITY');
  }

  await terminateAgentProcess(agentAlpha, true);
  await terminateAgentProcess(agentBeta, true);
  revokeIdentity(machAlpha, 'Cleanup');
  revokeIdentity(machBeta, 'Cleanup');
  console.log('  ✓ Distributed HTTP BIG5 runtimes (distinct machine/incarnation/PID, 401 guards, ACK, SHA-256 artifact, disconnect, restart, revocation) verified.\n');

  // -------------------------------------------------------------------------
  // 5. PRIORITY 5 & 6: HONEST MODEL LIFECYCLES & VERIFIED KNOWLEDGE EXCHANGE
  // -------------------------------------------------------------------------
  console.log('5. Verifying honest model states & Knowledge Exchange manifest/artifact verification...');
  const models = listModels();
  const hasGemini = Boolean(process.env.GEMINI_API_KEY?.trim());
  const hasAnthropic = Boolean(process.env.ANTHROPIC_API_KEY?.trim());
  for (const m of models) {
    if (m.provider === 'google-genai' && !hasGemini) {
      assert.strictEqual(m.lifecycleState, 'supported', 'Unkeyed Gemini must not claim operational');
    }
    if (m.provider === 'anthropic-compatible' && !hasAnthropic) {
      assert.strictEqual(m.lifecycleState, 'supported', 'Unkeyed Anthropic must not claim operational');
    }
  }
  const det = models.find(m => m.provider === 'deterministic-big5');
  assert.strictEqual(det?.lifecycleState, 'operational');

  // Invalid knowledge package checks (missing/non-SPDX license, missing file, failed review)
  const badLicensePkg = publishKnowledgePackage({
    title: 'Bad License Package',
    version: '1.0.0',
    provenance: 'test',
    sourceReferences: ['src/server/sef/big5.ts'],
    authoringRuntime: process.version,
    license: 'PROPRIETARY-UNKNOWN',
    testEvidence: 'ok',
    reproducibilityInstructions: 'none',
    securityReviewStatus: 'PASSED',
    compatibility: ['node>=20'],
    qualityScore: 90
  });
  assert.strictEqual(badLicensePkg.ok, false);
  if (!badLicensePkg.ok) assert.strictEqual(badLicensePkg.code, 'KNOWLEDGE_VERIFICATION_FAILED');

  const badSourcePkg = publishKnowledgePackage({
    title: 'Missing Source Ref Package',
    version: '1.0.0',
    provenance: 'test',
    sourceReferences: ['src/nonexistent-file-xyz.ts'],
    authoringRuntime: process.version,
    license: 'MIT',
    testEvidence: 'ok',
    reproducibilityInstructions: 'none',
    securityReviewStatus: 'PASSED',
    compatibility: ['node>=20'],
    qualityScore: 90
  });
  assert.strictEqual(badSourcePkg.ok, false);

  // Valid verified knowledge package publish + retrieval + tamper detection
  const goodPkg = publishKnowledgePackage({
    title: `Verified Pattern ${suffix}`,
    version: '1.2.0',
    provenance: 'regression-suite',
    sourceReferences: ['src/server/sef/transport.ts'],
    authoringRuntime: `node-${process.version}`,
    license: 'MIT',
    testEvidence: 'npm test',
    reproducibilityInstructions: 'Run npm test',
    securityReviewStatus: 'PASSED',
    compatibility: ['node>=20'],
    qualityScore: 96
  });
  assert.strictEqual(goodPkg.ok, true);
  if (!goodPkg.ok) throw new Error('Valid knowledge package failed to publish');

  const retrieved = retrieveVerifiedKnowledgePackage(goodPkg.package.packageId);
  assert.strictEqual(retrieved.ok, true);

  // Simulate disk corruption on knowledge artifact -> retrieval MUST catch ARTIFACT_INTEGRITY_MISMATCH
  const originalContent = fs.readFileSync(goodPkg.package.artifactPath, 'utf8');
  fs.writeFileSync(goodPkg.package.artifactPath, originalContent + '\n// tampered', 'utf8');
  const tamperDetected = retrieveVerifiedKnowledgePackage(goodPkg.package.packageId);
  assert.strictEqual(tamperDetected.ok, false);
  if (!tamperDetected.ok) assert.strictEqual(tamperDetected.code, 'ARTIFACT_INTEGRITY_MISMATCH');
  // Restore clean artifact bytes after tamper test
  fs.writeFileSync(goodPkg.package.artifactPath, originalContent, 'utf8');
  assert.strictEqual(retrieveVerifiedKnowledgePackage(goodPkg.package.packageId).ok, true);

  console.log('  ✓ Honest model lifecycle states & Knowledge Exchange verification + tamper detection passed.\n');
  console.log('====================================================');
  console.log('ALL SECURITY & DISTRIBUTED REGRESSION TESTS PASSED.');
  console.log('====================================================');
}

runSecurityAndDistributedRegression().catch(err => {
  console.error('Security regression test failed:', err);
  process.exit(1);
});
