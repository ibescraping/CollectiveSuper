import assert from 'assert';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import {
  enrollIdentity,
  ensureDefaultControlPlaneIdentities,
  createSignedBig5Envelope,
  verifyBig5Envelope,
  dispatchBig5Message,
  revokeIdentity,
  acquireMissionLease,
  renewMissionLease,
  updateMissionLeaseState
} from '../src/server/sef/big5.ts';
import {
  getCurrentAutonomyMode,
  setCurrentAutonomyMode,
  listInfrastructureResources,
  enrollOwnedLinuxMachine,
  pinMachineHostFingerprint,
  probeMachineHealth,
  executeRemoteSshCommand,
  revokeOwnedMachine
} from '../src/server/sef/infrastructure.ts';
import {
  buildOrReconcileProjectPassport,
  analyzeChangeImpact,
  searchPassportSource
} from '../src/server/sef/projectIntelligence.ts';
import {
  enrollSpecialistAgent,
  launchAgentWorkerProcess,
  checkAgentHealth,
  terminateAgentProcess,
  acquireFileOwnershipLock,
  releaseFileOwnershipLocks,
  runMultiAgentWorktreeMission,
  approveOrRollbackMission,
  registerGovernedIntegration,
  setIntegrationTrustOrRevoke
} from '../src/server/sef/workforceAndFactory.ts';
import {
  listModels,
  probeModelHealth,
  invokeAuthorizedProvider,
  publishKnowledgePackage
} from '../src/server/sef/providers.ts';
import { recordOtelEvent, listOtelEvents } from '../src/server/sef/observability.ts';
import { SEF_DATA_DIR } from '../src/server/sef/persistence.ts';

async function runSefAcceptance() {
  console.log('=== SUPER COLLECTIVE: PROJECT ASCENSION (SEF) ACCEPTANCE SUITE ===\n');
  const suffix = Date.now().toString(36);
  ensureDefaultControlPlaneIdentities();

  // -------------------------------------------------------------------------
  // MILESTONE A: Owned Infrastructure, GCE Enrollment, Privilege Separation
  // -------------------------------------------------------------------------
  console.log('Milestone A: Sovereign Infrastructure Registry & SSH/Privilege Gates...');
  const infra = listInfrastructureResources();
  assert.ok(infra.some(m => m.targetType === 'AI_STUDIO_DEV'), 'Must discover AI Studio dev container');
  assert.ok(infra.some(m => m.targetType === 'CLOUD_RUN_SANDBOX'), 'Must track Cloud Run Sandbox resource');

  const vmId = `infra:gce-test-${suffix}`;
  const enrolledVm = enrollOwnedLinuxMachine({
    resourceId: vmId,
    targetType: 'GCE_LINUX_VM',
    provider: 'google-compute-engine',
    project: 'test-operator-proj',
    host: '127.0.0.1',
    port: 22999, // unreachable test port (honest failure verification)
    operatorUsername: 'opadmin',
    workerUsername: 'aiworker'
  });
  assert.strictEqual(enrolledVm.ok, true);
  if (enrolledVm.ok) {
    assert.ok(enrolledVm.publicKeyPem.includes('BEGIN PUBLIC KEY'), 'Must generate real Ed25519 public key');
  }

  // Probe unreachable SSH port -> must honestly report OFFLINE, never fake ONLINE
  const probedVm = await probeMachineHealth(vmId);
  assert.strictEqual(probedVm.availability, 'OFFLINE', 'Unreachable SSH host must be OFFLINE');

  // Unpinned SSH host must reject blind first-connect trust (HOST_KEY_UNVERIFIED)
  const unpinnedReject = await executeRemoteSshCommand({
    resourceId: vmId,
    accountType: 'restricted-worker',
    command: 'id',
    actor: 'test-agent'
  });
  assert.strictEqual(unpinnedReject.ok, false);
  if (!unpinnedReject.ok) {
    assert.strictEqual(unpinnedReject.code, 'HOST_KEY_UNVERIFIED');
  }

  // Pin verified host SHA-256 fingerprint explicitly, then test privilege gate
  const pinRes = pinMachineHostFingerprint(vmId, 'a'.repeat(64), 'operator:root-admin');
  assert.strictEqual(pinRes.ok, true);

  // Restricted worker sudo attempt must be denied without explicit privilege grant
  const sudoDenied = await executeRemoteSshCommand({
    resourceId: vmId,
    accountType: 'restricted-worker',
    command: 'sudo id',
    actor: 'test-agent'
  });
  assert.strictEqual(sudoDenied.ok, false);
  if (!sudoDenied.ok) {
    assert.strictEqual(sudoDenied.code, 'PRIVILEGE_ESCALATION_DENIED');
  }

  // Revoke test VM cleanly
  const revVm = revokeOwnedMachine(vmId, 'Acceptance test cleanup');
  assert.strictEqual(revVm.ok, true);
  console.log('  ✓ Milestone A passed (registry, Ed25519 key enrollment, honest offline probe, privilege gate, revocation).\n');

  // -------------------------------------------------------------------------
  // MILESTONE B: BIG5 Two Independent OS Processes, Signed Envelopes, Replay/Revoke
  // -------------------------------------------------------------------------
  console.log('Milestone B: BIG5 Two Independent OS Processes & Cryptographic Bus...');
  const agentA = `agent:b1-${suffix}`;
  const agentB = `agent:b2-${suffix}`;

  const eA = enrollSpecialistAgent({ agentId: agentA, role: 'Backend Engineer' });
  const eB = enrollSpecialistAgent({ agentId: agentB, role: 'Integration Engineer' });
  assert.strictEqual(eA.ok, true);
  assert.strictEqual(eB.ok, true);

  // Duplicate identity enrollment must fail
  const dupEnroll = enrollIdentity({
    id: agentA,
    kind: 'agent',
    label: 'dup',
    machineIdentityId: 'machine:control-plane',
    runtimeIncarnationId: 'dup',
    capabilities: ['TASK_EXECUTE']
  });
  assert.strictEqual(dupEnroll.ok, false);
  if (!dupEnroll.ok) assert.strictEqual(dupEnroll.code, 'DUPLICATE_IDENTITY');

  // Spawn two genuinely independent OS worker processes
  const runA = await launchAgentWorkerProcess({ agentId: agentA });
  const runB = await launchAgentWorkerProcess({ agentId: agentB });
  assert.strictEqual(runA.ok, true);
  assert.strictEqual(runB.ok, true);
  if (!runA.ok || !runB.ok) throw new Error('Failed to launch OS worker processes');

  assert.strictEqual(runA.agent.status, 'LIVE');
  assert.strictEqual(runB.agent.status, 'LIVE');
  assert.ok(runA.agent.pid && runB.agent.pid && runA.agent.pid !== runB.agent.pid, 'Must have distinct OS PIDs');
  console.log(`  Launched independent OS workers: ${agentA} (pid=${runA.agent.pid}) & ${agentB} (pid=${runB.agent.pid})`);

  // Verify signed envelope + tamper/replay rejection
  const signedEnv = createSignedBig5Envelope({
    senderId: agentA,
    recipientId: agentB,
    messageType: 'TASK_OFFER',
    capabilityAuthorization: 'TASK_EXECUTE',
    payload: { hello: 'big5', step: 1 }
  });
  assert.strictEqual(signedEnv.ok, true);
  if (!signedEnv.ok) throw new Error('Signing failed');
  assert.strictEqual(signedEnv.envelope.llmTokensUsed, 0);

  // Altered payload must fail verification
  const tampered = { ...signedEnv.envelope, payload: { hello: 'tampered', step: 1 } };
  const tamperCheck = verifyBig5Envelope(tampered, { checkReplay: false });
  assert.strictEqual(tamperCheck.valid, false);
  if (!tamperCheck.valid) assert.strictEqual(tamperCheck.code, 'ALTERED_PAYLOAD');

  // Dispatch authentic envelope -> inbox/outbox
  const disp1 = dispatchBig5Message(signedEnv.envelope);
  assert.strictEqual(disp1.ok, true);

  // Replay same envelope -> rejected!
  const replay = dispatchBig5Message(signedEnv.envelope);
  assert.strictEqual(replay.ok, false);
  if (!replay.ok) assert.ok(replay.code.startsWith('REPLAY_'));

  // Execute real bounded task on worker B with authenticated control-plane Bearer token & verify SHA-256 artifact
  const execB = await (
    await fetch(`${runB.agent.endpointUrl}/task/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${runB.workerToken}`
      },
      body: JSON.stringify({
        missionId: `msn-b-${suffix}`,
        taskId: `task-b-${suffix}`,
        action: 'run-node-check',
        commandArgs: ['-e', 'console.log("BIG5_PROC_B_OK")']
      })
    })
  ).json();
  assert.strictEqual(execB.ok, true);
  assert.ok(execB.outputText.includes('BIG5_PROC_B_OK'));
  assert.ok(execB.artifactPath && fs.existsSync(execB.artifactPath));
  const actualSha = crypto.createHash('sha256').update(fs.readFileSync(execB.artifactPath)).digest('hex');
  assert.strictEqual(actualSha, execB.artifactSha256, 'SHA-256 artifact digest must match disk bytes');

  // Fencing token check on leases + OUTCOME_UNKNOWN check
  const lease1 = acquireMissionLease({ taskId: `fenced-${suffix}`, missionId: `msn-b-${suffix}`, holderAgentId: agentA });
  assert.strictEqual(lease1.ok, true);
  if (lease1.ok) {
    const staleRenew = renewMissionLease(lease1.lease.leaseId, lease1.lease.fencingToken - 1);
    assert.strictEqual(staleRenew.ok, false);
    const unknownOutcome = updateMissionLeaseState({
      leaseId: lease1.lease.leaseId,
      fencingToken: lease1.lease.fencingToken,
      action: 'MARK_OUTCOME_UNKNOWN'
    });
    assert.strictEqual(unknownOutcome.ok, true);
    if (unknownOutcome.ok) assert.strictEqual(unknownOutcome.lease.externalOutcome, 'OUTCOME_UNKNOWN');
  }

  // Simulate process stop + restart/recovery of worker A
  await terminateAgentProcess(agentA, false);
  const deadHealth = await checkAgentHealth(agentA);
  assert.strictEqual(deadHealth.status, 'REGISTERED_OFFLINE');
  const restartedA = await launchAgentWorkerProcess({ agentId: agentA });
  assert.strictEqual(restartedA.ok, true);
  if (restartedA.ok) assert.strictEqual(restartedA.agent.status, 'LIVE');

  // Revoke agentA -> subsequent envelopes rejected
  revokeIdentity(agentA, 'Milestone B revocation test');
  const postRevoke = createSignedBig5Envelope({
    senderId: agentA,
    recipientId: agentB,
    messageType: 'HEARTBEAT',
    capabilityAuthorization: 'TASK_EXECUTE',
    payload: { ping: true }
  });
  assert.strictEqual(postRevoke.ok, false);
  if (!postRevoke.ok) assert.strictEqual(postRevoke.code, 'REVOKED_SENDER');

  await terminateAgentProcess(agentA, true);
  await terminateAgentProcess(agentB, true);
  console.log('  ✓ Milestone B passed (2 OS PIDs, Ed25519 signing, tamper/replay rejection, SHA-256 artifact, restart recovery, revocation).\n');

  // -------------------------------------------------------------------------
  // MILESTONE C & D: 3-Agent Workforce in Isolated Git Worktree + Self-Upgrade Safety
  // -------------------------------------------------------------------------
  console.log('Milestone C & D: 3-Agent Specialist Mission in Git Worktree & Security Gate...');
  // File ownership lock conflict check (ensure no leftover lock from aborted runs)
  releaseFileOwnershipLocks('m1');
  releaseFileOwnershipLocks('m2');
  const lock1 = acquireFileOwnershipLock({
    relativePath: `src/shared-test-${suffix}.ts`,
    ownerAgentId: 'agent:x',
    missionId: 'm1',
    worktreePath: '/tmp/wt1'
  });
  assert.strictEqual(lock1.ok, true);
  const lockConflict = acquireFileOwnershipLock({
    relativePath: `src/shared-test-${suffix}.ts`,
    ownerAgentId: 'agent:y',
    missionId: 'm2',
    worktreePath: '/tmp/wt2'
  });
  assert.strictEqual(lockConflict.ok, false, 'Must block concurrent uncontrolled edits to same file');
  releaseFileOwnershipLocks('m1');

  // Protected security file self-modification must be rejected
  const blockedSelfMod = await runMultiAgentWorktreeMission({
    title: 'Attempted Security Bypass',
    targetRelPath: 'src/server/sef/big5.ts',
    proposedContent: '// unauthorized edit',
    testScriptArgs: ['-e', 'console.log("ok")']
  });
  assert.strictEqual(blockedSelfMod.ok, false);
  if (!blockedSelfMod.ok) assert.strictEqual(blockedSelfMod.code, 'SELF_MODIFICATION_SECURITY_GATE');

  // Authorized bounded mission across 3 independent OS processes (Implementer, QA, Reviewer)
  const msn = await runMultiAgentWorktreeMission({
    title: `Worktree Bounded Upgrade ${suffix}`,
    targetRelPath: 'src/sef-worktree-demo.mjs',
    proposedContent: 'export function computeSum(a, b) { return a + b; }\nif (computeSum(20, 22) !== 42) process.exit(1);\nconsole.log("WORKTREE_CHECK_42_OK");\n',
    testScriptArgs: ['src/sef-worktree-demo.mjs']
  });
  assert.strictEqual(msn.ok, true);
  if (!msn.ok) throw new Error('Multi-agent mission failed');
  assert.ok(msn.implementResult.pid !== msn.testResult.pid && msn.testResult.pid !== msn.reviewResult.pid, '3 distinct OS PIDs required');
  assert.ok(msn.testResult.outputText.includes('WORKTREE_CHECK_42_OK'));
  assert.strictEqual(msn.mission.reviewSignoff?.approved, true);
  assert.strictEqual(msn.mission.appState, 'TESTED');

  // Explicit operator production approval + rollback verification
  const approved = approveOrRollbackMission(msn.mission.missionId, 'APPROVE_PRODUCTION');
  assert.strictEqual(approved.ok, true);
  if (approved.ok) assert.strictEqual(approved.mission.appState, 'PRODUCTION_APPROVED');

  const rolledBack = approveOrRollbackMission(msn.mission.missionId, 'ROLLBACK');
  assert.strictEqual(rolledBack.ok, true);
  if (rolledBack.ok) {
    assert.strictEqual(rolledBack.mission.appState, 'PROPOSED');
    assert.ok(!fs.existsSync(path.join(msn.mission.worktreePath!, 'src/sef-worktree-demo.mjs')), 'Rollback must revert worktree file');
  }
  console.log('  ✓ Milestone C & D passed (3 OS agent PIDs, git worktree isolation, lock conflict check, security gate, approval & rollback).\n');

  // -------------------------------------------------------------------------
  // MILESTONE E & PILLARS 4, 6, 7, 8, 9: AST Passport, Models, Autonomy, Integrations, OTel
  // -------------------------------------------------------------------------
  console.log('Milestone E & Pillars 4-9: AST Passport, Provider Exchange, Autonomy, Interop, OTel...');
  const passport = buildOrReconcileProjectPassport();
  assert.ok(passport.tsSymbols.length >= 10, 'AST parser must index TS/TSX modules');
  assert.ok(passport.apiRoutes.some(r => r.path === '/api/sef/overview'), 'Must discover SEF API routes');
  const impact = analyzeChangeImpact('src/server/sef/big5.ts');
  assert.ok(impact.directDependents.length > 0, 'Dependency graph must identify dependents of big5.ts');
  const hits = searchPassportSource('verifyBig5Envelope');
  assert.ok(hits.length > 0);

  // Provider independence: deterministic engine + real model probes
  const models = listModels();
  assert.ok(models.length >= 3);
  const detRes = await invokeAuthorizedProvider({ modelId: 'deterministic-big5-coordinator', prompt: 'ROUTE_TASK' });
  assert.strictEqual(detRes.ok, true);
  if (detRes.ok) assert.strictEqual(detRes.llmTokensUsed, 0);
  const geminiProbe = await probeModelHealth('gemini-4-hydrogen');
  const localProbe = await probeModelHealth('local-openai-compatible');
  console.log(`  Providers checked: deterministic=operational, gemini-4-hydrogen=${geminiProbe.lifecycleState}, local=${localProbe.lifecycleState}`);

  // Knowledge package validation
  const kpkg = publishKnowledgePackage({
    title: 'Ed25519 BIG5 Envelope Pattern',
    version: '1.0.0',
    provenance: 'sef-acceptance-suite',
    sourceReferences: ['src/server/sef/big5.ts'],
    authoringRuntime: `node-${process.version}`,
    license: 'Apache-2.0',
    testEvidence: 'npm test pass',
    reproducibilityInstructions: 'Run npm test',
    securityReviewStatus: 'PASSED',
    compatibility: ['node>=20'],
    qualityScore: 95
  });
  assert.strictEqual(kpkg.ok, true);
  if (kpkg.ok) {
    assert.strictEqual(kpkg.package.trusted, true);
    assert.strictEqual(kpkg.package.verificationStatus, 'VERIFIED');
  }

  // Autonomy modes cannot disable security controls
  const ext = setCurrentAutonomyMode('EXTREME_EXPERIMENTAL');
  assert.strictEqual(ext.securityControlsLockedOn, true);
  assert.strictEqual(ext.requiresApprovalForProduction, true);
  setCurrentAutonomyMode('NORMAL');
  assert.strictEqual(getCurrentAutonomyMode().mode, 'NORMAL');

  // Governed integration never silently trusted
  const intReg = registerGovernedIntegration({
    integrationId: `mcp-test-${suffix}`,
    kind: 'MCP',
    name: 'Test MCP Tool Server',
    endpoint: 'https://mcp.example.invalid/sse',
    version: '1.0.0',
    authType: 'BEARER_ENV',
    permissions: ['READ_DOCS'],
    toolScopes: ['docs:read']
  });
  assert.strictEqual(intReg.ok, true);
  if (intReg.ok) assert.strictEqual(intReg.integration.trusted, false);
  setIntegrationTrustOrRevoke(`mcp-test-${suffix}`, 'REVOKE');

  // OTel secret redaction
  const otel = recordOtelEvent({
    name: 'test.redaction',
    attribution: {
      operator: 'operator:root-admin',
      agent: 'none',
      machine: 'machine:control-plane',
      runtimeIncarnation: `inc-${process.pid}`,
      mission: 'acceptance',
      workspace: process.cwd(),
      permissionGrant: 'TEST'
    },
    attributes: {
      API_KEY: 'AIzaSyFakeSecretValue1234567890123456',
      cmd: 'curl -H password=mysecret123 https://example.com'
    }
  });
  assert.strictEqual(otel.attributes.API_KEY, '[REDACTED]');
  assert.ok(!String(otel.attributes.cmd).includes('mysecret123'));
  assert.ok(listOtelEvents(10).length > 0);

  console.log('  ✓ Milestone E & Pillars 4-9 passed.\n');
  console.log(`  SEF Persistent Data Directory: ${SEF_DATA_DIR}`);
  console.log('====================================================');
  console.log('ALL SEF PROJECT ASCENSION ACCEPTANCE TESTS PASSED.');
  console.log('====================================================');
}

runSefAcceptance().catch(err => {
  console.error('SEF acceptance test failed:', err);
  process.exit(1);
});
