import assert from 'assert';
import fs from 'fs';
import path from 'path';
import {
  createAiDeveloperSession,
  deleteAiDeveloperSession,
  executeAuthorizedTool
} from '../src/server/geminiChiefEngineer.ts';
import {
  buildStrictTaskContract,
  deleteControlledWorkerSession,
  ensureControlledWorkerForAiDevSession,
  evaluateToolAndScopePermission,
  isToolInvocationReadOnly
} from '../src/server/chiefEngineerControlBridge.ts';
import { getBackendStatus } from '../src/server/sandboxAdapter.ts';

async function runTests() {
  console.log('=== CHIEF ENGINEER POWER UPGRADE TESTS ===\n');

  const sess = createAiDeveloperSession({
    projectId: 'super-collective',
    title: 'Power Upgrade Verification Session',
    modelId: 'gemini-2.5-flash'
  });
  const worker = ensureControlledWorkerForAiDevSession({
    aiDeveloperSessionId: sess.sessionId,
    projectId: sess.projectId,
    title: sess.title,
    modelId: sess.modelId,
    actor: 'test:power-upgrade'
  });
  const backendStatus = await getBackendStatus();

  try {
    // 1. Upgraded static & runtime analysis tools
    console.log('1. Testing upgraded static & runtime analysis tools...');

    const unusedExp = await executeAuthorizedTool('project_check_unused_exports', {}, { session: sess, backendStatus });
    assert.strictEqual(unusedExp.status, 'ok');
    assert.ok(unusedExp.result.scannedFiles > 10, 'Expected real TS/TSX files scanned');
    assert.ok(unusedExp.result.totalExportsAnalyzed > 20, 'Expected exported symbols analyzed');
    assert.ok(Array.isArray(unusedExp.result.potentiallyUnused));

    const optImports = await executeAuthorizedTool(
      'project_optimize_imports',
      { path: 'src/server/workspaceManifest.ts' },
      { session: sess, backendStatus }
    );
    assert.strictEqual(optImports.status, 'ok');
    assert.strictEqual(optImports.result.path, 'src/server/workspaceManifest.ts');
    assert.ok(typeof optImports.result.totalImportDeclarations === 'number');
    assert.ok(Array.isArray(optImports.result.unusedImports));
    assert.ok(Array.isArray(optImports.result.duplicateModuleImports));

    const circDeps = await executeAuthorizedTool('project_check_circular_dependencies', {}, { session: sess, backendStatus });
    assert.strictEqual(circDeps.status, 'ok');
    assert.ok(circDeps.result.totalModulesScanned > 10);
    assert.ok(circDeps.result.localEdgesCount > 10);
    assert.ok(Array.isArray(circDeps.result.circularDependencies));

    const dupCode = await executeAuthorizedTool('project_find_duplicate_code', {}, { session: sess, backendStatus });
    assert.strictEqual(dupCode.status, 'ok');
    assert.ok(dupCode.result.filesScanned > 10);
    assert.ok(dupCode.result.blocksAnalyzed > 50);
    assert.ok(Array.isArray(dupCode.result.duplicates));

    const errLogs = await executeAuthorizedTool('project_analyze_error_logs', {}, { session: sess, backendStatus });
    assert.strictEqual(errLogs.status, 'ok');
    assert.ok(typeof errLogs.result.totalFindingsCount === 'number');
    assert.ok(Array.isArray(errLogs.result.chiefEngineerFailures));
    assert.ok(Array.isArray(errLogs.result.durableJobFailures));
    assert.ok(Array.isArray(errLogs.result.globalEvidenceFailures));
    assert.ok(Array.isArray(errLogs.result.sandboxSessionErrors));

    const archDiagram = await executeAuthorizedTool('project_generate_architecture_diagram', {}, { session: sess, backendStatus });
    assert.strictEqual(archDiagram.status, 'ok');
    assert.ok(archDiagram.result.metrics.apiRoutes > 20);
    assert.ok(archDiagram.result.metrics.sqliteTables > 10);
    assert.ok(String(archDiagram.result.mermaidDiagram).includes('SQLite WAL Control Plane'));

    // 2. propose_surgical_edit validation, diffing, security gate & containment
    console.log('2. Testing propose_surgical_edit exact matching, ambiguity guard & security gates...');

    const targetFile = 'src/utils/workspaceApi.ts';
    const fullTarget = path.resolve(process.cwd(), targetFile);
    const lines = fs.readFileSync(fullTarget, 'utf8').split('\n');
    const uniqueBlock = lines.slice(0, 3).join('\n');
    assert.ok(uniqueBlock.length > 20);

    let stagedProposalId = '';
    const surgicalOk = await executeAuthorizedTool(
      'propose_surgical_edit',
      {
        targetRelPath: targetFile,
        title: 'Surgical edit test hunk',
        rationale: 'Verify unique hunk matching and unified diff staging without disk write',
        edits: [
          {
            oldText: uniqueBlock,
            newText: `// surgical-check\n${uniqueBlock}`
          }
        ]
      },
      {
        session: sess,
        backendStatus,
        onProposal: p => {
          stagedProposalId = p.proposalId;
        }
      }
    );
    assert.strictEqual(surgicalOk.status, 'ok', JSON.stringify(surgicalOk));
    assert.strictEqual(surgicalOk.result.ok, true);
    assert.strictEqual(surgicalOk.result.status, 'PENDING_APPROVAL');
    assert.strictEqual(surgicalOk.result.hunksApplied, 1);
    assert.ok(stagedProposalId.startsWith('prop-'));

    // Ensure disk file itself was NOT modified prematurely
    assert.strictEqual(fs.readFileSync(fullTarget, 'utf8').split('\n').slice(0, 3).join('\n'), uniqueBlock);

    const surgicalMissing = await executeAuthorizedTool(
      'propose_surgical_edit',
      {
        targetRelPath: targetFile,
        title: 'Missing match',
        rationale: 'Negative test',
        edits: [{ oldText: 'NON_EXISTENT_UNIQUE_MARKER_XYZ_999', newText: 'replacement' }]
      },
      { session: sess, backendStatus }
    );
    assert.strictEqual(surgicalMissing.status, 'error');
    assert.strictEqual(surgicalMissing.result.code, 'SURGICAL_EDIT_MATCH_NOT_FOUND');

    const surgicalAmbiguous = await executeAuthorizedTool(
      'propose_surgical_edit',
      {
        targetRelPath: targetFile,
        title: 'Ambiguous match',
        rationale: 'Negative test',
        edits: [{ oldText: 'import ', newText: 'import  ' }]
      },
      { session: sess, backendStatus }
    );
    if (fs.readFileSync(fullTarget, 'utf8').split('import ').length - 1 > 1) {
      assert.strictEqual(surgicalAmbiguous.status, 'error');
      assert.strictEqual(surgicalAmbiguous.result.code, 'SURGICAL_EDIT_AMBIGUOUS_MATCH');
    }

    const surgicalProtected = await executeAuthorizedTool(
      'propose_surgical_edit',
      {
        targetRelPath: 'src/server/sef/auth.ts',
        title: 'Protected control path bypass attempt',
        rationale: 'Security gate check',
        edits: [{ oldText: 'export', newText: 'export' }]
      },
      { session: sess, backendStatus }
    );
    assert.strictEqual(surgicalProtected.status, 'blocked');
    assert.strictEqual(surgicalProtected.result.code, 'SELF_MODIFICATION_SECURITY_GATE');

    const surgicalTraversal = await executeAuthorizedTool(
      'propose_surgical_edit',
      {
        targetRelPath: '../outside.ts',
        title: 'Path traversal attempt',
        rationale: 'Containment check',
        edits: [{ oldText: 'a', newText: 'b' }]
      },
      { session: sess, backendStatus }
    );
    assert.strictEqual(surgicalTraversal.status, 'blocked');
    assert.strictEqual(surgicalTraversal.result.code, 'PATH_CONTAINMENT_VIOLATION');

    // 3. New subsystem tools
    console.log('3. Testing new subsystem tools (Registry Parity, Factory, Router, Evidence, Eval, Brain)...');

    const parityRes = await executeAuthorizedTool('unified_registry_parity_audit', { onlyGaps: false }, { session: sess, backendStatus });
    assert.strictEqual(parityRes.status, 'ok');
    assert.ok(parityRes.result.audit.totalCapabilities > 5);
    assert.ok(Array.isArray(parityRes.result.capabilities));

    const capSearch = await executeAuthorizedTool(
      'capability_factory_search_or_create',
      { action: 'search', query: 'chief' },
      { session: sess, backendStatus }
    );
    assert.strictEqual(capSearch.status, 'ok');
    assert.ok(typeof capSearch.result.count === 'number');

    const capReqs = await executeAuthorizedTool(
      'capability_factory_search_or_create',
      { action: 'list_requests' },
      { session: sess, backendStatus }
    );
    assert.strictEqual(capReqs.status, 'ok');
    assert.ok(Array.isArray(capReqs.result.requests));

    const routerWfs = await executeAuthorizedTool(
      'capability_router_route_and_compile',
      { action: 'list_workflows' },
      { session: sess, backendStatus }
    );
    assert.strictEqual(routerWfs.status, 'ok');
    assert.ok(Array.isArray(routerWfs.result.workflows));

    const evidenceRes = await executeAuthorizedTool(
      'evidence_lineage_inspect',
      { action: 'list_evidence', limit: 10 },
      { session: sess, backendStatus }
    );
    assert.strictEqual(evidenceRes.status, 'ok');
    assert.ok(Array.isArray(evidenceRes.result.evidence));

    const evalRes = await executeAuthorizedTool(
      'evaluation_integrity_inspect_or_run',
      { action: 'list_benchmarks', limit: 10 },
      { session: sess, backendStatus }
    );
    assert.strictEqual(evalRes.status, 'ok');
    assert.ok(Array.isArray(evalRes.result.benchmarks));

    const brainSummary = await executeAuthorizedTool(
      'project_brain_query_or_record',
      { action: 'summary' },
      { session: sess, backendStatus }
    );
    assert.strictEqual(brainSummary.status, 'ok');
    assert.ok(typeof brainSummary.result.adrs === 'number' || typeof brainSummary.result.totals?.adrs === 'number' || brainSummary.result);

    // 4. Control Bridge governance (safeMode & STRICT_READ_ONLY vs read/write actions)
    console.log('4. Testing Control Bridge safeMode and ASK_ALL_MUTATIONS governance...');

    assert.strictEqual(isToolInvocationReadOnly('unified_registry_parity_audit', {}), true);
    assert.strictEqual(isToolInvocationReadOnly('capability_factory_search_or_create', { action: 'search' }), true);
    assert.strictEqual(isToolInvocationReadOnly('capability_factory_search_or_create', { action: 'create_request' }), false);
    assert.strictEqual(isToolInvocationReadOnly('capability_router_route_and_compile', { action: 'list_workflows' }), true);
    assert.strictEqual(isToolInvocationReadOnly('capability_router_route_and_compile', { action: 'route' }), false);
    assert.strictEqual(isToolInvocationReadOnly('evidence_lineage_inspect', { action: 'list_evidence' }), true);
    assert.strictEqual(isToolInvocationReadOnly('evidence_lineage_inspect', { action: 'record_lesson' }), false);
    assert.strictEqual(isToolInvocationReadOnly('evaluation_integrity_inspect_or_run', { action: 'list_benchmarks' }), true);
    assert.strictEqual(isToolInvocationReadOnly('evaluation_integrity_inspect_or_run', { action: 'evaluate_candidate' }), false);
    assert.strictEqual(isToolInvocationReadOnly('project_brain_query_or_record', { action: 'summary' }), true);
    assert.strictEqual(isToolInvocationReadOnly('project_brain_query_or_record', { action: 'save_adr' }), false);
    assert.strictEqual(isToolInvocationReadOnly('propose_surgical_edit', {}), false);

    const safeSession = {
      ...worker,
      permissionProfile: { ...worker.permissionProfile, safeMode: true }
    };
    const readPerm = evaluateToolAndScopePermission({
      session: safeSession,
      task: null,
      toolName: 'project_brain_query_or_record',
      args: { action: 'list_adrs' }
    });
    assert.strictEqual(readPerm.allowed, true);

    const writeBlockedPerm = evaluateToolAndScopePermission({
      session: safeSession,
      task: null,
      toolName: 'project_brain_query_or_record',
      args: { action: 'save_adr' }
    });
    assert.strictEqual(writeBlockedPerm.allowed, false);
    assert.strictEqual(writeBlockedPerm.code, 'SAFE_MODE_RESTRICTION');

    const surgicalBlockedSafe = evaluateToolAndScopePermission({
      session: safeSession,
      task: null,
      toolName: 'propose_surgical_edit',
      args: { targetRelPath: 'src/utils/workspaceApi.ts' }
    });
    assert.strictEqual(surgicalBlockedSafe.allowed, false);
    assert.strictEqual(surgicalBlockedSafe.code, 'SAFE_MODE_RESTRICTION');

    const askAllTask = buildStrictTaskContract({
      session: worker,
      creator: 'test:power-upgrade',
      input: {
        title: 'Strict Mutation Check',
        instruction: 'Check surgical edit boundary',
        approvalPolicy: 'ASK_ALL_MUTATIONS'
      }
    });
    const surgicalApproval = evaluateToolAndScopePermission({
      session: worker,
      task: askAllTask,
      toolName: 'propose_surgical_edit',
      args: { targetRelPath: 'src/utils/workspaceApi.ts' }
    });
    assert.strictEqual(surgicalApproval.allowed, true);
    assert.strictEqual(surgicalApproval.requiresApproval, true);
    assert.strictEqual(surgicalApproval.approvalCategory, 'code_proposal_apply');

    console.log('\nPASS: All Chief Engineer power upgrade tools and governance checks succeeded.');
  } finally {
    deleteControlledWorkerSession(worker.sessionId, 'test:cleanup');
    deleteAiDeveloperSession(sess.sessionId);
  }
}

runTests().catch(err => {
  console.error('FAIL:', err);
  process.exit(1);
});
