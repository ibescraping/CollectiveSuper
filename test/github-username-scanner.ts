import assert from 'assert';
import fs from 'fs';
import path from 'path';
import {
  isValidGitHubHandle,
  calculateRarityScore,
  generateRareCandidates,
  probeSingleHandleLive,
  toggleVaultCandidate,
  addProxyNode,
  recoverProxyNode,
  removeProxyNode,
  storeGitHubCredential,
  removeGitHubCredential,
  updateAccountChecklist,
  deleteCandidate,
  exportAllCandidates,
  valuateCandidateLive,
  getGitHubScannerDashboard
} from '../src/server/sef/githubUsernameScanner.ts';
import { computeValuationFromSignals } from '../src/server/sef/handleValuationEngine.ts';
import { getDb, SEF_DATA_DIR } from '../src/server/sef/persistence.ts';

async function runTests() {
  console.log('=== GITHUB USERNAME INTELLIGENCE STUDIO TESTS ===\n');

  // 1. Handle validation rules
  assert.strictEqual(isValidGitHubHandle('kvo'), true);
  assert.strictEqual(isValidGitHubHandle('k-v-o'), true);
  assert.strictEqual(isValidGitHubHandle('-bad'), false);
  assert.strictEqual(isValidGitHubHandle('bad-'), false);
  assert.strictEqual(isValidGitHubHandle('bad--name'), false);
  assert.strictEqual(isValidGitHubHandle(''), false);

  // 2. Rarity scoring hierarchy
  const score3 = calculateRarityScore('kvo', '3-Char');
  const score5 = calculateRarityScore('kairo', 'Pronounceable');
  const scoreLong = calculateRarityScore('very-long-handle-123', 'Custom');
  assert.ok(score3 > score5 && score5 > scoreLong, 'Shorter clean handles should score higher rarity');

  // 3. Dashboard initialization & starter persistence
  const initial = getGitHubScannerDashboard();
  assert.ok(initial.candidates.length >= 1, 'Expected starter or persisted candidates');
  assert.ok(initial.proxies.some(p => p.proxyId === 'direct-egress-01'), 'Expected direct egress proxy node');
  assert.strictEqual(initial.officialSignupUrl, 'https://github.com/signup');

  // 4. Candidate generation across patterns (prefix-seeded + high-volume 3/4/5-letter batches)
  const genRes = generateRareCandidates({
    pattern: 'CVCCV',
    minLength: 5,
    maxLength: 5,
    minRarity: 60,
    count: 5,
    seedPrefix: 'zx'
  });
  assert.strictEqual(genRes.ok, true);
  if (genRes.ok) {
    assert.ok(genRes.addedCount >= 1, 'Expected generated CVCCV candidates');
    for (const c of genRes.generated) {
      assert.ok(c.handle.startsWith('zx'), `Expected prefix 'zx', got ${c.handle}`);
      assert.strictEqual(c.length, 5);
    }
  }

  // 4b. Massive batch generation: 1,000 unique 3-Char + 1,000 unique 4-Letter Words + 1,000 unique 5-Letter Words
  const batch3 = generateRareCandidates({
    pattern: '3-Char',
    minLength: 3,
    maxLength: 3,
    minRarity: 50,
    count: 1000
  });
  assert.strictEqual(batch3.ok, true);
  if (batch3.ok) {
    assert.strictEqual(batch3.addedCount, 1000, `Expected 1000 unique 3-Char handles, got ${batch3.addedCount}`);
  }

  const batch4 = generateRareCandidates({
    pattern: '4-Letter Word',
    minLength: 4,
    maxLength: 4,
    minRarity: 50,
    count: 1000
  });
  assert.strictEqual(batch4.ok, true);
  if (batch4.ok) {
    assert.strictEqual(batch4.addedCount, 1000, `Expected 1000 unique 4-Letter words, got ${batch4.addedCount}`);
  }

  const batch5 = generateRareCandidates({
    pattern: '5-Letter Word',
    minLength: 5,
    maxLength: 5,
    minRarity: 50,
    count: 1000
  });
  assert.strictEqual(batch5.ok, true);
  if (batch5.ok) {
    assert.strictEqual(batch5.addedCount, 1000, `Expected 1000 unique 5-Letter words, got ${batch5.addedCount}`);
  }

  const bulkSnapshot = getGitHubScannerDashboard({ lengthFilter: 4, limit: 1000 });
  assert.ok(bulkSnapshot.kpis.totalCandidates >= 3000, `Expected >= 3000 total queued candidates, got ${bulkSnapshot.kpis.totalCandidates}`);
  assert.ok(bulkSnapshot.kpis.lengthBreakdown.len3 >= 1000, 'Expected >= 1000 3-letter handles in lengthBreakdown');
  assert.ok(bulkSnapshot.kpis.lengthBreakdown.len4 >= 1000, 'Expected >= 1000 4-letter handles in lengthBreakdown');
  assert.ok(bulkSnapshot.kpis.lengthBreakdown.len5 >= 1000, 'Expected >= 1000 5-letter handles in lengthBreakdown');
  assert.strictEqual(bulkSnapshot.candidates.length, 1000, 'Filtered length=4 limit=1000 should return 1000 rows');
  assert.ok(bulkSnapshot.candidates.every(c => c.length === 4 && /^[a-z]{4}$/.test(c.handle)), 'All 4-letter words must be clean lowercase alpha syntax');

  const exportedAll = exportAllCandidates('all');
  assert.ok(exportedAll.length >= 3000, `exportAllCandidates('all') should return >= 3000 rows, got ${exportedAll.length}`);

  // 5. Reserved handle detection & syntax rejection
  const reservedProbe = await probeSingleHandleLive('settings');
  assert.strictEqual(reservedProbe.status, 'reserved');
  const invalidProbe = await probeSingleHandleLive('-invalid-');
  assert.strictEqual(invalidProbe.status, 'unavailable');

  // 6. Vault toggle persistence
  const targetHandle = genRes.ok && genRes.generated[0] ? genRes.generated[0].handle : 'kvo';
  const saved = toggleVaultCandidate(targetHandle, true, 'High-value test note');
  assert.ok(saved && saved.savedInVault === true);
  assert.strictEqual(saved?.notes, 'High-value test note');
  const unsaved = toggleVaultCandidate(targetHandle, false);
  assert.ok(unsaved && unsaved.savedInVault === false);

  // 7. AES-256-GCM encrypted PAT storage & zero plaintext exposure
  const secretToken = 'github_pat_TEST_SECRET_VALUE_999888777';
  const stored = storeGitHubCredential({ token: secretToken, label: 'Test PAT' });
  assert.strictEqual(stored.ok, true);
  const afterCred = getGitHubScannerDashboard();
  assert.strictEqual(afterCred.credentialStatus.configured, true);
  assert.strictEqual(afterCred.credentialStatus.encryptedAtRest, true);
  assert.strictEqual(afterCred.credentialStatus.cipher, 'AES-256-GCM');
  assert.ok(!JSON.stringify(afterCred).includes(secretToken), 'Secret token MUST NOT appear in dashboard snapshot');

  const keyFile = path.join(SEF_DATA_DIR, 'keys', 'github-scanner-pat-v1.pem');
  assert.ok(fs.existsSync(keyFile), 'Encrypted key file should exist on disk');
  const keyFileRaw = fs.readFileSync(keyFile, 'utf8');
  assert.ok(!keyFileRaw.includes(secretToken), 'Encrypted file on disk MUST NOT contain plaintext token');

  removeGitHubCredential();
  const afterRemove = getGitHubScannerDashboard();
  assert.strictEqual(afterRemove.credentialStatus.configured, false);

  // 8. Outbound URL guard on proxy registration (IPv4 + IPv6 + mapped metadata)
  const ssrfAttempt = await addProxyNode({ label: 'Local IPv4', endpointUrl: 'http://127.0.0.1:3000/internal' });
  assert.strictEqual(ssrfAttempt.ok, false, 'Loopback IPv4 URL must be rejected');
  const ipv6Loopback = await addProxyNode({ label: 'Local IPv6', endpointUrl: 'http://[::1]:3000/internal' });
  assert.strictEqual(ipv6Loopback.ok, false, 'Loopback IPv6 URL must be rejected');
  const ipv6MappedMeta = await addProxyNode({ label: 'Mapped Metadata', endpointUrl: 'http://[::ffff:169.254.169.254]/latest/meta-data/' });
  assert.strictEqual(ipv6MappedMeta.ok, false, 'IPv4-mapped metadata IPv6 URL must be rejected');

  // 9. Account checklist persistence
  const updatedList = updateAccountChecklist([{ id: 'manual-signup', completed: true }]);
  assert.strictEqual(updatedList.find(i => i.id === 'manual-signup')?.completed, true);
  updateAccountChecklist([{ id: 'manual-signup', completed: false }]);

  // 10. Quarantine + recovery check on synthetic DB proxy row
  const db = getDb();
  const testProxyId = 'test-quarantine-proxy';
  db.prepare(`
    INSERT OR REPLACE INTO gh_scanner_proxies (proxy_id, label, endpoint_url, status, latency_ms, success_count, error_count, quarantine_until, last_checked_at, last_error)
    VALUES (?, 'Test Quarantine Node', 'https://api.github.com', 'quarantined', 420, 0, 3, '2099-01-01T00:00:00.000Z', ?, 'Simulated rate limit')
  `).run(testProxyId, new Date().toISOString());
  const recovered = recoverProxyNode(testProxyId);
  assert.ok(recovered && recovered.status === 'healthy');
  const delRes = removeProxyNode(testProxyId);
  assert.strictEqual(delRes.ok, true);

  // 11. Real proxy latency sample tracking & candidate deletion
  const postProbeSnap = getGitHubScannerDashboard();
  assert.ok(Array.isArray(postProbeSnap.proxyLatencySamples), 'proxyLatencySamples array should be present');

  const delCand = deleteCandidate('-invalid-');
  assert.strictEqual(delCand.ok, true, 'deleteCandidate should remove target candidate row');

  // 12. Smart Web-Data Rarity & Valuation Engine (live APIs + mathematical pricing verification)
  const valHigh = await valuateCandidateLive('nova');
  const valObscure = await valuateCandidateLive('x9q7z');
  assert.ok(valHigh.valuation && valObscure.valuation, 'Both candidates must store full ValuationReport');
  assert.strictEqual(valHigh.valuation!.webSignals.sourcesTotal, 12, 'Expected 12 configured live intelligence sources');
  assert.ok(valHigh.valuation!.webSignals.sourcesSucceeded >= 8, `Expected >= 8 live web APIs to respond, got ${valHigh.valuation!.webSignals.sourcesSucceeded}`);
  assert.strictEqual(valHigh.valuation!.factors.length, 6, 'Expected 6 itemized valuation factors');
  assert.ok(
    valHigh.valuation!.estimatedWorthUsd > valObscure.valuation!.estimatedWorthUsd,
    `High-demand dictionary word 'nova' ($${valHigh.valuation!.estimatedWorthUsd}) should outprice obscure 'x9q7z' ($${valObscure.valuation!.estimatedWorthUsd})`
  );

  // Verify mathematical consistency on 12-source signal fixture
  const mathCheck = computeValuationFromSignals(
    'flux',
    {
      fetchedAt: new Date().toISOString(),
      sourcesSucceeded: 12,
      sourcesTotal: 12,
      githubRepoCount: 45000,
      githubTopRepoStars: 22000,
      githubUserVariants: 800,
      npmExactExists: true,
      npmTotalResults: 1200,
      pypiExactExists: true,
      cratesTotal: 150,
      cratesTopDownloads: 500000,
      rubygemsExactExists: true,
      rubygemsDownloads: 85000,
      domainTaken: { com: true, ai: true, io: true, dev: true, org: true },
      stackoverflowTagCount: 15000,
      huggingfaceMatches: 4,
      huggingfaceTopLikes: 180,
      wikidataEntityCount: 5,
      isWikipediaTopic: true,
      wikipediaDescription: 'Physics concept',
      isDictionaryWord: true,
      wiktionaryPosList: ['Noun', 'Verb'],
      hnStoryMentions: 950,
      sourceDiagnostics: {}
    },
    'Dictionary'
  );
  assert.strictEqual(mathCheck.confidencePct, 100);
  assert.ok(mathCheck.estimatedWorthUsd >= 2500, `Expected high USD value for high-demand 4-letter word, got $${mathCheck.estimatedWorthUsd}`);
  assert.ok(mathCheck.worthRangeUsd.min < mathCheck.estimatedWorthUsd && mathCheck.worthRangeUsd.max > mathCheck.estimatedWorthUsd);

  // Cleanup generated synthetic test candidates in one fast SQLite transaction
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`DELETE FROM gh_scanner_candidates WHERE diagnostics IN ('Queued for scan', 'Official GitHub reserved handle')`).run();
    db.prepare('DELETE FROM gh_scanner_candidates WHERE handle IN (?, ?, ?, ?)').run('torvalds', 'kvo-test-zz9182', 'settings', 'x9q7z');
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  console.log('ALL GITHUB USERNAME STUDIO TESTS PASSED.');
}

runTests().catch(err => {
  console.error('TEST FAILURE:', err);
  process.exit(1);
});
