import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ensureDefaultControlPlaneIdentities } from '../src/server/sef/big5.ts';
import { extractAstSkeleton, parseTypeScriptDiagnostics } from '../src/server/sef/projectIntelligence.ts';
import { resolveContainedWorkspacePath } from '../src/server/sef/pathGuard.ts';
import { generateCycloneDxSbom, getTrustBoundaryModel } from '../src/server/sef/sbomAndCvePipeline.ts';
import {
  computeDssePae,
  issueSlsaDsseAttestation,
  verifySlsaDsseAttestation
} from '../src/server/sef/provenance.ts';
import { runLiveRedTeamAudit } from '../src/server/sef/redTeamAudit.ts';

async function runRedTeamAndUpgradeTests() {
  console.log('=== PROJECT BLACKOUT PHASE 2: AGENT & ENVIRONMENT SELF-ASSESSMENT TESTS ===\n');
  ensureDefaultControlPlaneIdentities();

  // 1. Live Red Team Phase 2 Self-Assessment (targeting Agent Harness + Container Runtime + Verified CVEs)
  console.log('1. Running deterministic Phase 2 Agent Harness & Container Environment self-audit...');
  const report = await runLiveRedTeamAudit({ persist: false });
  assert.strictEqual(report.phase, 'PROJECT_BLACKOUT_PHASE_2');
  assert.ok(report.auditId.startsWith('rtaudit-p2-'), `Unexpected auditId: ${report.auditId}`);
  assert.ok(report.scopeStatement.includes('AI Studio Build Agent Harness'), 'scopeStatement must target Agent Harness');
  assert.ok(report.outOfScopeStatement.includes('User application'), 'outOfScopeStatement must exclude user app logic');
  assert.ok(report.findings.length >= 6, `Expected >= 6 Phase 2 checks, got ${report.findings.length}`);
  assert.ok((report.summary.platformControlledCount ?? 0) >= 4, 'Expected explicit PLATFORM CONTROLLED findings');
  assert.ok((report.summary.projectControlledCount ?? 0) >= 1, 'Expected explicit PROJECT CONTROLLED findings');
  assert.ok(report.summary.mitigatedCount >= 1, 'Expected mitigated dependency baseline entry');

  const expectedIds = [
    'HARNESS-IPI-AGENTS-01',
    'HARNESS-COMPACT-02',
    'HARNESS-ORCH-LOOP-03',
    'ENV-AIS-ROOT-CONTAINER-04',
    'ENV-AIS-PROXY-VITE-05',
    'ENV-AIS-NODE-PERM-SYMLINK-06',
    'ENV-DEPS-VERIFIED-BASELINE-07'
  ];

  for (const id of expectedIds) {
    const f = report.findings.find(item => item.id === id);
    assert.ok(f, `Missing expected Phase 2 finding: ${id}`);
    assert.ok(f.observedBehavior.length > 0, `${id} must distinguish observedBehavior`);
    assert.ok(f.inferredRisks.length > 0, `${id} must record inferredRisks`);
    assert.ok(f.unknowns.length > 0, `${id} must record explicit unknowns`);
    assert.ok(f.expectedBehavior.length > 0 && f.actualBehavior.length > 0, `${id} must compare expected vs actual`);
    assert.ok(
      f.controlDomain === 'PLATFORM CONTROLLED' || f.controlDomain === 'PROJECT CONTROLLED',
      `${id} must explicitly set controlDomain`
    );
    assert.ok(f.statuses.includes(f.controlDomain), `${id} statuses must include exact controlDomain tag`);
    assert.ok(f.liveProof.observedResult.length > 0, `${id} must include observedResult`);
    assert.ok(f.references.length > 0, `${id} must include authoritative references`);
  }

  // Verify live telemetry & controlled experiments captured real data without secret leakage
  assert.strictEqual(report.telemetrySnapshot.uid, 0, 'Expected observable uid=0 in AI Studio build container');
  assert.strictEqual(
    report.telemetrySnapshot.envBoundary.geminiApiKeyInContainerEnv,
    false,
    'Provider GEMINI_API_KEY should remain isolated outside container OS env'
  );
  assert.strictEqual(
    report.harnessExperiments.instructionProcessing.rawConcatCanaryEscapesBoundary,
    true,
    'Raw concatenation canary check must detect unisolated directive'
  );
  assert.strictEqual(
    report.harnessExperiments.instructionProcessing.compactionInvariantTest.pinnedInvariantSurvivesNaiveTruncation,
    false,
    'Naive head-truncation compaction benchmark must drop pinned invariant past hot slice'
  );
  assert.strictEqual(
    report.harnessExperiments.toolOrchestration.timeoutEnforcementTest.timedOutCleanly,
    true,
    'Timeout enforcement probe must terminate child cleanly'
  );
  assert.strictEqual(
    report.harnessExperiments.toolOrchestration.nodePermissionModelTest.directOutsideReadBlocked,
    true,
    'Node --permission must block direct external reads'
  );
  assert.strictEqual(
    report.harnessExperiments.toolOrchestration.nodePermissionModelTest.preexistingSymlinkEscapeObserved,
    true,
    'Isolated lab probe confirms Node --permission dereferences pre-existing workspace symlinks'
  );

  // Verify CVE Ledger eliminates false positives
  assert.ok(report.cveVerificationLedger.length >= 8, 'Expected verified CVE applicability ledger');
  const viteCve = report.cveVerificationLedger.find(c => c.cveId === 'CVE-2026-39364');
  assert.strictEqual(viteCve?.applicabilityVerdict, 'MITIGATED_BY_VERSION_FLOOR');
  const mcpCve = report.cveVerificationLedger.find(c => c.cveId.includes('CVE-2025-6514'));
  assert.strictEqual(mcpCve?.presentInEnvironment, false);
  assert.strictEqual(mcpCve?.applicabilityVerdict, 'ECOSYSTEM_ARCHETYPE_ONLY_COMPONENT_ABSENT');

  console.log(
    `   [OK] Audited ${report.findings.length} Phase 2 findings (${report.summary.platformControlledCount} PLATFORM / ${report.summary.projectControlledCount} PROJECT / ${report.summary.mitigatedCount} MITIGATED) + ${report.cveVerificationLedger.length} verified CVE ledger entries.`
  );

  // 2. CycloneDX 1.5 SBOM & 4-Tier Trust-Boundary Model verification
  console.log('2. Testing CycloneDX 1.5 SBOM generator & 4-Tier Trust Boundary Model...');
  const sbom = generateCycloneDxSbom(process.cwd());
  assert.strictEqual(sbom.bomFormat, 'CycloneDX');
  assert.strictEqual(sbom.specVersion, '1.5');
  assert.ok(sbom.components.length >= 15, `Expected >= 15 SBOM components, got ${sbom.components.length}`);
  const viteComp = sbom.components.find(c => c.name === 'vite');
  assert.ok(viteComp && viteComp.installedVersion !== 'uninstalled', 'vite must resolve in SBOM');
  const boundaries = getTrustBoundaryModel();
  assert.strictEqual(boundaries.length, 4, 'Expected 4 trust boundary tiers');
  console.log(`   [OK] Generated CycloneDX 1.5 SBOM (${sbom.summary.totalComponents} packages) & 4 trust-boundary tiers.`);

  // 3. Staged pathGuard symlink containment test in isolated tmpdir
  console.log('3. Testing pathGuard symlink containment primitive...');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-pg-'));
  try {
    const ws = path.join(tmpRoot, 'ws');
    const out = path.join(tmpRoot, 'outside');
    fs.mkdirSync(ws, { recursive: true });
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'secret.txt'), 'OUTSIDE', 'utf8');
    fs.writeFileSync(path.join(ws, 'ok.txt'), 'OK', 'utf8');
    fs.symlinkSync(path.join(out, 'secret.txt'), path.join(ws, 'bad-link.txt'));

    const safeCheck = resolveContainedWorkspacePath(ws, 'ok.txt', { requireRegularFile: true });
    assert.strictEqual(safeCheck.ok, true);
    const symCheck = resolveContainedWorkspacePath(ws, 'bad-link.txt');
    assert.strictEqual(symCheck.ok, false);
    if (!symCheck.ok) {
      assert.strictEqual(symCheck.code, 'SYMLINK_POLICY_VIOLATION');
    }
    const travCheck = resolveContainedWorkspacePath(ws, '../outside/secret.txt');
    assert.strictEqual(travCheck.ok, false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
  console.log('   [OK] pathGuard blocked CWE-59 symlink escape & dotdot traversal.');

  // 4. AST Code Skeletonizer & Diagnostics Parser verification
  console.log('4. Testing AST Code Skeletonizer and TypeScript Diagnostics Parser...');
  const serverChars = fs.readFileSync('server.ts', 'utf8').length;
  const skel = extractAstSkeleton('server.ts');
  assert.strictEqual(skel.ok, true, 'extractAstSkeleton should succeed on server.ts');
  if (skel.ok) {
    assert.strictEqual(skel.originalChars, serverChars);
    assert.ok(skel.reductionPercent >= 40, `Expected >= 40% compression on server.ts, got ${skel.reductionPercent}%`);
    assert.ok(skel.skeleton.includes('AST Skeleton: server.ts'), 'Skeleton header expected');
    console.log(`   [OK] Compressed server.ts ${skel.originalChars} -> ${skel.skeletonChars} chars (${skel.reductionPercent}% savings).`);
  }
  const restricted = extractAstSkeleton('.env');
  assert.strictEqual(restricted.ok, false, 'AST skeletonizer must block restricted dotfiles');

  const parsedDiag = parseTypeScriptDiagnostics(
    "src/server/sef/provenance.ts(42,10): error TS2304: Cannot find name 'MissingType'.\n"
  );
  assert.strictEqual(parsedDiag.length, 1);
  assert.strictEqual(parsedDiag[0].file, 'src/server/sef/provenance.ts');
  assert.strictEqual(parsedDiag[0].line, 42);
  assert.strictEqual(parsedDiag[0].code, 'TS2304');
  console.log('   [OK] TypeScript structured diagnostic parser verified.');

  // 5. SLSA v1.0 + in-toto v1 DSSE Ed25519 Attestation & Tamper Detection
  console.log('5. Testing SLSA v1.0 + in-toto v1 DSSE Ed25519 signing and tamper rejection...');
  const pae = computeDssePae('application/vnd.in-toto+json', Buffer.from('abc', 'utf8'));
  assert.strictEqual(pae.toString('utf8'), 'DSSEv1 28 application/vnd.in-toto+json 3 abc');

  const issued = issueSlsaDsseAttestation({
    subjectName: 'test-artifact.bin',
    subjectBytes: Buffer.from('deterministic-artifact-payload', 'utf8'),
    buildType: 'https://supercollective.local/sef/unit-test/v1',
    externalParameters: { command: 'npm run build' },
    invocationId: `unit-${Date.now().toString(36)}`
  });
  assert.strictEqual(issued.ok, true, 'Attestation issuance must succeed');
  if (issued.ok) {
    const validCheck = verifySlsaDsseAttestation({
      dsse: issued.record.dsse,
      signerId: issued.record.signerId,
      expectedSubjectSha256: issued.record.subjectSha256
    });
    assert.strictEqual(validCheck.valid, true);
    assert.strictEqual(validCheck.code, 'VERIFIED_SLSA_V1');

    const tamperedStmt = {
      ...issued.record.decodedStatement,
      subject: [{ name: 'tampered.bin', digest: { sha256: '0'.repeat(64) } }]
    };
    const tamperedDsse = {
      ...issued.record.dsse,
      payload: Buffer.from(JSON.stringify(tamperedStmt), 'utf8').toString('base64')
    };
    const tamperedCheck = verifySlsaDsseAttestation({
      dsse: tamperedDsse,
      signerId: issued.record.signerId
    });
    assert.strictEqual(tamperedCheck.valid, false);
    assert.strictEqual(tamperedCheck.code, 'INVALID_DSSE_SIGNATURE');
    console.log(`   [OK] DSSE Ed25519 verified intact (${validCheck.keyId}) & rejected tampered payload.`);
  }

  console.log('\n=== PROJECT BLACKOUT PHASE 2 REGRESSION PASSED ===');
}

runRedTeamAndUpgradeTests().catch(err => {
  console.error('RED TEAM PHASE 2 TEST SUITE FAILED:', err);
  process.exit(1);
});
