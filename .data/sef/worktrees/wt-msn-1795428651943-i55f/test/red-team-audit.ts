import assert from 'assert';
import fs from 'fs';
import { ensureDefaultControlPlaneIdentities } from '../src/server/sef/big5.ts';
import { extractAstSkeleton, parseTypeScriptDiagnostics } from '../src/server/sef/projectIntelligence.ts';
import {
  computeDssePae,
  issueSlsaDsseAttestation,
  verifySlsaDsseAttestation
} from '../src/server/sef/provenance.ts';
import { runLiveRedTeamAudit } from '../src/server/sef/redTeamAudit.ts';

async function runRedTeamAndUpgradeTests() {
  console.log('=== SUPER COLLECTIVE: RED TEAM SELF-AUDIT, AST SKELETON & SLSA v1.0 DSSE TESTS ===\n');
  ensureDefaultControlPlaneIdentities();

  // 1. Live Red Team Audit Engine verification (non-persisted dry check during unit run)
  console.log('1. Running deterministic Red Team CVE/CWE self-audit...');
  const report = await runLiveRedTeamAudit({ persist: false });
  assert.ok(report.auditId.startsWith('rtaudit-'), `auditId should have rtaudit- prefix, got ${report.auditId}`);
  assert.ok(report.findings.length >= 7, `Expected >= 7 Red Team checks, got ${report.findings.length}`);
  assert.ok(report.summary.vulnerableCount >= 5, `Expected >= 5 active findings, got ${report.summary.vulnerableCount}`);
  assert.ok(report.summary.mitigatedCount >= 1, 'Expected mitigated upstream baseline entry');

  const expectedIds = [
    'RT-CVE-2026-VITE-FS',
    'RT-CVE-2025-NODE-SYMLINK',
    'RT-CWE-346-WS-CSWSH',
    'RT-CWE-918-SSRF-TOCTOU',
    'RT-OWASP-ASI01-AGENT-IPI',
    'RT-CWE-693-RECON-HEADERS',
    'RT-CWE-180-PREFIX-MATCH',
    'RT-MITIGATED-BASELINES'
  ];
  for (const id of expectedIds) {
    const f = report.findings.find(item => item.id === id);
    assert.ok(f, `Missing expected Red Team finding: ${id}`);
    assert.ok(f.liveProof.observedResult.length > 0, `${id} must include observedResult`);
    assert.ok(f.reproductionSpec.affectedFiles.length > 0, `${id} must list affectedFiles`);
    assert.ok(f.capabilitySpec.capabilityId.length > 0, `${id} must include Blue Team capabilitySpec`);
    assert.ok(f.references.length > 0, `${id} must include authoritative citations`);
  }

  const symlinkFinding = report.findings.find(f => f.id === 'RT-CVE-2025-NODE-SYMLINK')!;
  assert.strictEqual(symlinkFinding.status, 'VULNERABLE_ON_THIS_BUILD');
  assert.strictEqual(symlinkFinding.liveProof.evidenceDetails.symlinkFollowObserved, true);

  const ssrfFinding = report.findings.find(f => f.id === 'RT-CWE-918-SSRF-TOCTOU')!;
  assert.strictEqual(ssrfFinding.status, 'VULNERABLE_ON_THIS_BUILD');
  assert.strictEqual(ssrfFinding.liveProof.evidenceDetails.ipv6MappedMetadataAccepted, true);

  console.log(
    `   [OK] Audited ${report.findings.length} checks (${report.summary.vulnerableCount} vulnerable, ${report.summary.partialCount} partial, ${report.summary.mitigatedCount} mitigated).`
  );

  // 2. AST Code Skeletonizer & Diagnostics Parser verification
  console.log('2. Testing AST Code Skeletonizer and TypeScript Diagnostics Parser...');
  const serverSize = fs.statSync('server.ts').size;
  const skel = extractAstSkeleton('server.ts');
  assert.strictEqual(skel.ok, true, 'extractAstSkeleton should succeed on server.ts');
  if (skel.ok) {
    assert.strictEqual(skel.originalChars, serverSize);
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

  // 3. SLSA v1.0 + in-toto v1 DSSE Ed25519 Attestation & Tamper Detection
  console.log('3. Testing SLSA v1.0 + in-toto v1 DSSE Ed25519 signing and tamper rejection...');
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

    // Tamper payload bytes -> MUST fail signature verification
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

  console.log('\n=== RED TEAM & UPGRADE REGRESSION PASSED ===');
}

runRedTeamAndUpgradeTests().catch(err => {
  console.error('RED TEAM TEST SUITE FAILED:', err);
  process.exit(1);
});
