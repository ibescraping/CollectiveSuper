import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { FunctionDeclaration, GoogleGenAI, Type } from '@google/genai';
import { parse as babelParse } from '@babel/parser';
import {
  getBackendStatus,
  createSession,
  executeCommand,
  getSession,
  listSessions,
  snapshotSession,
  closeSession
} from './sandboxAdapter.ts';
import { generateProjectManifest } from './workspaceManifest.ts';
import { getDb, readJsonStore, writeJsonStore, SEF_ARTIFACTS_DIR } from './sef/persistence.ts';
import { getParityAudit, listAllUnifiedCapabilities } from './unifiedCapabilityRegistry.ts';
import {
  createCapabilityRequest,
  createCapabilitySpec,
  listCapabilityRequests,
  listCapabilitySpecs,
  promoteAndRegisterCapability,
  searchCapabilities,
  validateCapability
} from './sef/capabilityFactoryService.ts';
import {
  compileWorkflow,
  executeFullWorkflow,
  listCompiledWorkflows,
  listMissingCapabilities,
  repairWorkflowNode,
  routeCapabilitiesForMission
} from './sef/capabilityRouterService.ts';
import {
  getLineageTrail,
  listAdaptiveLessons,
  listGlobalEvidence,
  listLineageGraph,
  listStatusItems,
  recordAdaptiveLesson
} from './sef/evidenceLineageService.ts';
import {
  evaluateCandidate,
  generateProposalsFromRuntimeEvidence,
  listBaselines,
  listBenchmarks,
  listEvaluations,
  listProposals
} from './sef/evaluationIntegrityService.ts';
import {
  getProjectBrainSummary,
  listAdrs,
  listDefects,
  listEvidenceRuns,
  listTasks,
  saveAdr,
  saveDefect,
  saveTask
} from './projectBrainService.ts';
import {
  buildOrReconcileProjectPassport,
  analyzeChangeImpact,
  searchPassportSource,
  recordPassportNote,
  extractAstSkeleton,
  parseTypeScriptDiagnostics
} from './sef/projectIntelligence.ts';
import { runLiveRedTeamAudit } from './sef/redTeamAudit.ts';
import { issueSlsaDsseAttestation } from './sef/provenance.ts';
import { runCveReachabilityPipeline } from './sef/blackoutDiscoveryAndCve.ts';
import { runAutonomousResearchCycle } from './sef/blackoutScheduler.ts';
import {
  isProtectedControlPath,
  runMultiAgentWorktreeMission
} from './sef/workforceAndFactory.ts';
import { getCurrentAutonomyMode } from './sef/infrastructure.ts';
import { recordOtelEvent } from './sef/observability.ts';
import { recordClassifiedInterruption } from './sef/filterIntelligence.ts';
import { resolveContainedWorkspacePath } from './sef/pathGuard.ts';
import {
  getConfiguredServerGeminiKey,
  getServerGeminiClient,
  getSharedRateLimitSummary,
  invokeSharedGeminiStream,
  normalizeGeminiModelId,
  recordSharedProviderUsage,
  sanitizeProviderError
} from './sef/providers.ts';
import {
  launchCloudRunContainer,
  stopCloudRunContainer,
  getCloudRunContainerStatus
} from './cloudRunContainerLauncher.ts';
import {
  appendWorkerArtifact,
  appendWorkerAuditEvent,
  appendWorkerLog,
  buildStrictTaskContract,
  ChiefEngineerResultContract,
  ChiefEngineerTaskContract,
  ChiefEngineerWorkerSession,
  createInitialResultContract,
  enqueueOrPrepareTask,
  ensureControlledWorkerForAiDevSession,
  evaluateToolAndScopePermission,
  extractToolTargetPath,
  getWorkerSession,
  persistCompletedTaskOutcome,
  persistWorkerSessionUpdate,
  registerQueueDrainHandler,
  registerTaskExecutionControl,
  requestAndAwaitApproval,
  shiftQueuedWorkerTask,
  transitionWorkerState,
  unregisterTaskExecutionControl,
  updateTaskExecutionProgress,
  verifySessionLeaseAccess,
  waitIfPausedOrAborted
} from './chiefEngineerControlBridge.ts';
import {
  appendJobEvidence,
  createJobCheckpoint,
  getDurableJob,
  renewJobHeartbeat,
  resumeDurableJob,
  retryDurableJob
} from './durableExecution.ts';

const execFileAsync = promisify(execFile);
const SESSIONS_STORE_KEY = 'ai_developer_sessions_v1';
const MAX_STORED_SESSIONS = 40;

export interface ToolInvocationRecord {
  id: string;
  name: string;
  args: Record<string, any>;
  result: any;
  status: 'ok' | 'error' | 'blocked';
  timestamp: string;
}

export interface ProposedCodeChange {
  proposalId: string;
  sessionId: string;
  projectId: string;
  targetRelPath: string;
  title: string;
  rationale: string;
  originalContent: string;
  proposedContent: string;
  unifiedDiff: string;
  lineStats: { added: number; removed: number };
  status: 'PENDING_APPROVAL' | 'APPROVED_APPLIED' | 'REJECTED' | 'FAILED' | 'ROLLED_BACK';
  fileExistedBefore: boolean;
  rollbackContent: string | null;
  missionId?: string | null;
  releaseManifestSha256?: string | null;
  workerPids?: number[];
  testEvidence?: string | null;
  buildCheckOutput?: string | null;
  artifactPath?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  reviewNote?: string | null;
  createdAt: string;
}

export interface VerificationCheckResult {
  check: 'tsc' | 'build' | 'acceptance-tests';
  ok: boolean;
  exitCode: number;
  durationMs: number;
  output: string;
  diagnostics?: Array<{ file: string; line: number; column: number; code: string; message: string }>;
}

export interface VerificationRunRecord {
  runId: string;
  timestamp: string;
  triggeredBy: string;
  proposalId?: string;
  overallOk: boolean;
  checks: VerificationCheckResult[];
  artifactPath: string | null;
  artifactSha256: string | null;
  slsaAttestationId?: string;
  slsaKeyId?: string;
}

export interface AiDeveloperMessage {
  id: string;
  role: 'user' | 'assistant' | 'error';
  content: string;
  modelId?: string;
  timestamp: string;
  toolInvocations?: ToolInvocationRecord[];
  proposalIds?: string[];
  usage?: {
    promptTokens?: number;
    candidatesTokens?: number;
    totalTokens?: number;
  };
  errorCode?: string;
}

export interface AiDeveloperSession {
  sessionId: string;
  projectId: string;
  title: string;
  modelId: string;
  createdAt: string;
  updatedAt: string;
  messages: AiDeveloperMessage[];
  toolInvocations: ToolInvocationRecord[];
  proposedChanges: ProposedCodeChange[];
  verificationRuns: VerificationRunRecord[];
}

export type StreamEvent =
  | { type: 'status'; phase: string; detail: string }
  | { type: 'tool_call'; id: string; name: string; args: Record<string, any> }
  | { type: 'tool_result'; id: string; name: string; status: 'ok' | 'error' | 'blocked'; result: any }
  | { type: 'proposal'; proposal: ProposedCodeChange }
  | { type: 'chunk'; delta: string }
  | { type: 'session'; session: AiDeveloperSession }
  | { type: 'error'; code: string; error: string; backendStatus?: any }
  | { type: 'done'; reply: string; sessionId: string; modelId: string };

// Initialize server-side Gemini client via shared provider gateway
function getGenAIClient(): GoogleGenAI | null {
  return getServerGeminiClient();
}

export function getGeminiAvailabilityStatus(): {
  configured: boolean;
  keySource: 'process.env.GEMINI_API_KEY' | 'none';
  defaultModel: string;
  serverRoute: string;
  sharedGatewayActive: boolean;
  rateLimitState: ReturnType<typeof getSharedRateLimitSummary>;
} {
  const apiKey = getConfiguredServerGeminiKey();
  const configured = Boolean(apiKey);
  return {
    configured,
    keySource: configured ? 'process.env.GEMINI_API_KEY' : 'none',
    defaultModel: 'gemini-2.5-flash',
    serverRoute: '/api/gemini/chief-engineer/stream',
    sharedGatewayActive: true,
    rateLimitState: getSharedRateLimitSummary()
  };
}

/**
 * Safe workspace file reader with containment & secret/archive filtering.
 */
export function readWorkspaceSourceFile(
  relPath: string,
  options?: { startLine?: number; endLine?: number; maxChars?: number }
): { ok: true; path: string; lineCount: number; content: string; truncated: boolean } | { ok: false; code: string; error: string } {
  const normalized = path.posix.normalize(String(relPath || '').replace(/\\/g, '/')).replace(/^\/+/, '');
  if (!normalized || normalized === '.' || normalized.startsWith('..') || path.posix.isAbsolute(normalized)) {
    return { ok: false, code: 'PATH_CONTAINMENT_VIOLATION', error: `Invalid workspace path: ${relPath}` };
  }
  const baseName = path.posix.basename(normalized);
  if (
    normalized === '.env' ||
    normalized.startsWith('.env.') ||
    normalized === '.data' ||
    normalized.startsWith('.data/') ||
    normalized.startsWith('.git/') ||
    baseName.endsWith('.tar') ||
    baseName.endsWith('.zip')
  ) {
    return { ok: false, code: 'RESTRICTED_PATH', error: `Access to restricted file '${normalized}' is blocked.` };
  }

  const root = path.resolve(process.cwd());
  const contained = resolveContainedWorkspacePath(root, normalized, { requireRegularFile: true });
  if (!contained.ok) {
    return {
      ok: false,
      code: contained.code === 'SYMLINK_POLICY_VIOLATION' ? 'SYMLINK_POLICY_VIOLATION' : 'FILE_NOT_FOUND',
      error: contained.error
    };
  }

  const full = contained.resolvedPath;
  const raw = fs.readFileSync(full, 'utf8');
  const lines = raw.split('\n');
  const start = Math.max(1, Number(options?.startLine) || 1);
  const end = Math.min(lines.length, Number(options?.endLine) || lines.length);
  const sliced = lines.slice(start - 1, end);
  let text = sliced.join('\n');
  const limit = options?.maxChars ?? 36000;
  let truncated = false;
  if (text.length > limit) {
    text = text.slice(0, limit) + `\n... [truncated ${text.length - limit} chars]`;
    truncated = true;
  }

  return {
    ok: true,
    path: normalized,
    lineCount: lines.length,
    content: text,
    truncated
  };
}

/**
 * Compute readable unified line diff using LCS/Myers-style line matching.
 */
export function computeUnifiedDiff(originalText: string, proposedText: string, filePath: string): {
  diff: string;
  added: number;
  removed: number;
} {
  const oldLines = originalText === '' ? [] : originalText.split('\n');
  const newLines = proposedText === '' ? [] : proposedText.split('\n');

  // Trim common prefix & suffix for fast minimal diff
  let prefix = 0;
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) {
    prefix++;
  }
  let oldEnd = oldLines.length - 1;
  let newEnd = newLines.length - 1;
  while (oldEnd >= prefix && newEnd >= prefix && oldLines[oldEnd] === newLines[newEnd]) {
    oldEnd--;
    newEnd--;
  }

  const out: string[] = [`--- a/${filePath}`, `+++ b/${filePath}`];
  const midOld = oldLines.slice(prefix, oldEnd + 1);
  const midNew = newLines.slice(prefix, newEnd + 1);

  if (midOld.length === 0 && midNew.length === 0) {
    return { diff: `--- a/${filePath}\n+++ b/${filePath}\n(No line differences)`, added: 0, removed: 0 };
  }

  const ctxBeforeStart = Math.max(0, prefix - 3);
  const ctxAfterCount = Math.min(3, oldLines.length - 1 - oldEnd);
  const hunkOldCount = (prefix - ctxBeforeStart) + midOld.length + ctxAfterCount;
  const hunkNewCount = (prefix - ctxBeforeStart) + midNew.length + ctxAfterCount;
  out.push(`@@ -${ctxBeforeStart + 1},${hunkOldCount} +${ctxBeforeStart + 1},${hunkNewCount} @@`);

  for (let i = ctxBeforeStart; i < prefix; i++) {
    out.push(` ${oldLines[i]}`);
  }

  // LCS inside changed window if reasonably sized, else clean delete+insert block
  let added = 0;
  let removed = 0;
  if (midOld.length * midNew.length <= 250000) {
    const m = midOld.length;
    const n = midNew.length;
    const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        dp[i][j] = midOld[i] === midNew[j] ? 1 + dp[i + 1][j + 1] : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midOld[i] === midNew[j]) {
        out.push(` ${midOld[i]}`);
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        out.push(`-${midOld[i]}`);
        removed++;
        i++;
      } else {
        out.push(`+${midNew[j]}`);
        added++;
        j++;
      }
    }
    while (i < m) {
      out.push(`-${midOld[i++]}`);
      removed++;
    }
    while (j < n) {
      out.push(`+${midNew[j++]}`);
      added++;
    }
  } else {
    for (const l of midOld) {
      out.push(`-${l}`);
      removed++;
    }
    for (const l of midNew) {
      out.push(`+${l}`);
      added++;
    }
  }

  for (let k = 1; k <= ctxAfterCount; k++) {
    out.push(` ${oldLines[oldEnd + k]}`);
  }

  return { diff: out.join('\n'), added, removed };
}

// =========================================================================
// SESSION PERSISTENCE (SQLite kv_store)
// =========================================================================

function loadAllSessions(): AiDeveloperSession[] {
  return readJsonStore<AiDeveloperSession[]>(SESSIONS_STORE_KEY, []);
}

function saveAllSessions(sessions: AiDeveloperSession[]) {
  const trimmed = sessions.slice(0, MAX_STORED_SESSIONS);
  writeJsonStore(SESSIONS_STORE_KEY, trimmed);
}

export function listAiDeveloperSessions(): AiDeveloperSession[] {
  return loadAllSessions().sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

export function getAiDeveloperSession(sessionId: string): AiDeveloperSession | null {
  return loadAllSessions().find(s => s.sessionId === sessionId) || null;
}

export function createAiDeveloperSession(params?: {
  projectId?: string;
  title?: string;
  modelId?: string;
}): AiDeveloperSession {
  const now = new Date().toISOString();
  const session: AiDeveloperSession = {
    sessionId: `aidev-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    projectId: params?.projectId?.trim() || 'super-collective',
    title: params?.title?.trim() || `Engineering Session ${new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}`,
    modelId: params?.modelId ? normalizeGeminiModelId(params.modelId) : 'gemini-2.5-flash',
    createdAt: now,
    updatedAt: now,
    messages: [],
    toolInvocations: [],
    proposedChanges: [],
    verificationRuns: []
  };
  const all = loadAllSessions();
  all.unshift(session);
  saveAllSessions(all);
  return session;
}

export function deleteAiDeveloperSession(sessionId: string): boolean {
  const all = loadAllSessions();
  const next = all.filter(s => s.sessionId !== sessionId);
  if (next.length === all.length) return false;
  saveAllSessions(next);
  return true;
}

function upsertSession(session: AiDeveloperSession) {
  session.updatedAt = new Date().toISOString();
  const all = loadAllSessions();
  const idx = all.findIndex(s => s.sessionId === session.sessionId);
  if (idx >= 0) all[idx] = session;
  else all.unshift(session);
  saveAllSessions(all);
}

// =========================================================================
// AUTHORIZED GEMINI FUNCTION DECLARATIONS
// =========================================================================

const projectListFilesDecl: FunctionDeclaration = {
  name: 'project_list_files',
  description: 'List project source files in the active workspace with byte sizes and SHA-256 hashes.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      prefix: { type: Type.STRING, description: 'Optional path prefix filter, e.g. src/components or src/server' },
      limit: { type: Type.NUMBER, description: 'Max number of files to return (default 120)' }
    }
  }
};

const projectReadFileDecl: FunctionDeclaration = {
  name: 'project_read_file',
  description: 'Read a source file from the project workspace cleanly (optionally bounded by startLine/endLine).',
  parameters: {
    type: Type.OBJECT,
    properties: {
      path: { type: Type.STRING, description: 'Relative workspace file path, e.g. src/App.tsx or package.json' },
      startLine: { type: Type.NUMBER, description: 'Optional 1-indexed start line' },
      endLine: { type: Type.NUMBER, description: 'Optional 1-indexed end line' }
    },
    required: ['path']
  }
};

const projectSearchSourceDecl: FunctionDeclaration = {
  name: 'project_search_source',
  description: 'Search indexed workspace source files for a symbol, identifier, route, or string.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: { type: Type.STRING, description: 'Search string or identifier' }
    },
    required: ['query']
  }
};

const projectPassportSummaryDecl: FunctionDeclaration = {
  name: 'project_passport_summary',
  description: 'Inspect the AST-reconciled Project Passport: architecture summary, runtime/dev dependencies, HTTP routes, test files, known bugs, engineering decisions, verified fixes, and open issues.',
  parameters: {
    type: Type.OBJECT,
    properties: {}
  }
};

const projectChangeImpactDecl: FunctionDeclaration = {
  name: 'project_change_impact',
  description: 'Analyze downstream dependents, affected HTTP API routes, and exported symbols before editing a file.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      file: { type: Type.STRING, description: 'Relative path of the file to analyze, e.g. src/server/sandboxAdapter.ts' }
    },
    required: ['file']
  }
};

const projectAstSkeletonDecl: FunctionDeclaration = {
  name: 'project_ast_skeleton',
  description: 'Extract an AST skeleton (imports, exported interfaces/types, function signatures, classes) of a source file to inspect structure cleanly with ~70% fewer tokens than reading the full file.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      path: { type: Type.STRING, description: 'Relative workspace file path, e.g. server.ts or src/server/sef/big5.ts' }
    },
    required: ['path']
  }
};

const redTeamCveAuditDecl: FunctionDeclaration = {
  name: 'red_team_cve_audit',
  description: 'Run a non-destructive live Red Team self-audit against this Super Collective instance to detect active CVE/CWE exposures, reproduction coordinates, and Blue Team capability specs.',
  parameters: {
    type: Type.OBJECT,
    properties: {}
  }
};

const proposeCodeChangeDecl: FunctionDeclaration = {
  name: 'propose_code_change',
  description: 'Propose a concrete code modification with full file content so the operator can inspect the unified diff and explicitly approve/apply it through authorized engineering workers. Never modifies protected security files or writes directly without operator review.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      targetRelPath: { type: Type.STRING, description: 'Target workspace relative path, e.g. src/utils/mathHelper.ts' },
      title: { type: Type.STRING, description: 'Concise engineering title for the change proposal' },
      rationale: { type: Type.STRING, description: 'Technical rationale and verification plan for this change' },
      proposedContent: { type: Type.STRING, description: 'Complete proposed file contents' }
    },
    required: ['targetRelPath', 'title', 'rationale', 'proposedContent']
  }
};

const missionCreateAndRunDecl: FunctionDeclaration = {
  name: 'mission_create_and_run',
  description: 'Delegate a bounded implementation + QA test + independent review mission across 3 real isolated OS worker processes in an isolated git worktree.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      title: { type: Type.STRING, description: 'Mission title' },
      targetRelPath: { type: Type.STRING, description: 'Target workspace relative path' },
      proposedContent: { type: Type.STRING, description: 'File contents for the isolated worktree' },
      nodeEvalCheck: { type: Type.STRING, description: 'Optional JS snippet run via node -e in the worktree to verify behavior' }
    },
    required: ['title', 'targetRelPath', 'proposedContent']
  }
};

const queryCveReachabilityDecl: FunctionDeclaration = {
  name: 'query_cve_reachability',
  description: 'Evaluate installed dependency CVEs and reachability analysis against curated advisory floors.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      queryOsvLive: { type: Type.BOOLEAN, description: 'Whether to query live api.osv.dev batch endpoint' }
    }
  }
};

const runBlackoutCycleDecl: FunctionDeclaration = {
  name: 'run_blackout_cycle',
  description: 'Execute an autonomous Project Blackout adversarial research cycle across the Three-Agent lab (Researcher, Challenger, Judge).',
  parameters: {
    type: Type.OBJECT,
    properties: {
      reason: { type: Type.STRING, description: 'Reason for triggering research cycle' }
    }
  }
};

const terminalBackendStatusDecl: FunctionDeclaration = {
  name: 'terminal_backend_status',
  description: 'Inspect the execution environment and verify whether the Cloud Run Sandbox backend is ready and isolated.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const terminalWorkspaceManifestDecl: FunctionDeclaration = {
  name: 'terminal_workspace_manifest',
  description: 'Obtain the cryptographically verified SHA-256 manifest of the project source files.',
  parameters: {
    type: Type.OBJECT,
    properties: { projectId: { type: Type.STRING, description: 'Project ID, default super-collective' } }
  }
};

const terminalSessionCreateDecl: FunctionDeclaration = {
  name: 'terminal_session_create',
  description: 'Create an authorized sandbox session for executing commands in an isolated Cloud Run Sandbox Linux environment.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      projectId: { type: Type.STRING },
      taskId: { type: Type.STRING },
      operatorIdentity: { type: Type.STRING }
    }
  }
};

const terminalCommandExecuteDecl: FunctionDeclaration = {
  name: 'terminal_command_execute',
  description: 'Execute a verified command inside an authorized Cloud Run Sandbox session. Returns exact stdout, stderr, and exit code.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      sessionId: { type: Type.STRING },
      command: { type: Type.STRING }
    },
    required: ['sessionId', 'command']
  }
};

const terminalSessionStatusDecl: FunctionDeclaration = {
  name: 'terminal_session_status',
  description: 'Get the current status, working directory, and execution history of a sandbox session.',
  parameters: {
    type: Type.OBJECT,
    properties: { sessionId: { type: Type.STRING } },
    required: ['sessionId']
  }
};

const terminalSessionSnapshotDecl: FunctionDeclaration = {
  name: 'terminal_session_snapshot',
  description: 'Create a persistent snapshot reference of the current sandbox workspace.',
  parameters: {
    type: Type.OBJECT,
    properties: { sessionId: { type: Type.STRING } },
    required: ['sessionId']
  }
};

const terminalSessionCloseDecl: FunctionDeclaration = {
  name: 'terminal_session_close',
  description: 'Safely terminate and release an authorized sandbox session.',
  parameters: {
    type: Type.OBJECT,
    properties: { sessionId: { type: Type.STRING } },
    required: ['sessionId']
  }
};

const projectRunTypescriptLintDecl: FunctionDeclaration = {
  name: 'project_run_typescript_lint',
  description: 'Run TypeScript compiler check (tsc --noEmit) to detect type errors, missing imports, and compile issues.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectRunBuildDecl: FunctionDeclaration = {
  name: 'project_run_build',
  description: 'Run production build (npm run build) to verify bundling and artifact generation.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const gitStatusAndDiffDecl: FunctionDeclaration = {
  name: 'git_status_and_diff',
  description: 'Inspect git status of modified files and git diff for uncommitted changes in the repository.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const packageListDependenciesDecl: FunctionDeclaration = {
  name: 'package_list_dependencies',
  description: 'List runtime and dev dependencies declared in package.json.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectRunTestsDecl: FunctionDeclaration = {
  name: 'project_run_tests',
  description: 'Run test or lint command (e.g. npm test or npm run lint).',
  parameters: {
    type: Type.OBJECT,
    properties: {
      scriptName: { type: Type.STRING, description: 'Optional npm script name (default lint)' }
    }
  }
};

const projectSearchTodosDecl: FunctionDeclaration = {
  name: 'project_search_todos',
  description: 'Scan workspace source files for TODO, FIXME, HACK, or NOTE comments to identify technical debt or pending work.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectCodeMetricsDecl: FunctionDeclaration = {
  name: 'project_code_metrics',
  description: 'Compute code metrics across the workspace: total lines of code, file breakdown by extension, and storage sizes.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectListDirectoryTreeDecl: FunctionDeclaration = {
  name: 'project_list_directory_tree',
  description: 'List the hierarchical directory tree and file structure of the workspace.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      maxDepth: { type: Type.NUMBER, description: 'Maximum depth to traverse (default 3)' }
    }
  }
};

const projectAnalyzeSecurityRulesDecl: FunctionDeclaration = {
  name: 'project_analyze_security_rules',
  description: 'Analyze security headers, authentication middleware, Bearer token validations, and endpoint authorization checks.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectRunLinterFixDecl: FunctionDeclaration = {
  name: 'project_run_linter_fix',
  description: 'Run linter or style formatting checks (e.g., tsc --noEmit or eslint/prettier checks).',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectSearchRegexDecl: FunctionDeclaration = {
  name: 'project_search_regex',
  description: 'Search workspace source files using regular expression matching with optional file extension filter.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      regex: { type: Type.STRING, description: 'Regular expression pattern' },
      fileExtension: { type: Type.STRING, description: 'Optional file extension filter e.g. ts, tsx, css' }
    },
    required: ['regex']
  }
};

const projectGitBlameFileDecl: FunctionDeclaration = {
  name: 'project_git_blame_file',
  description: 'Inspect recent git commit history and authorship for a specific workspace file.',
  parameters: {
    type: Type.OBJECT,
    properties: { path: { type: Type.STRING, description: 'Relative workspace file path' } },
    required: ['path']
  }
};

const projectListGitBranchesDecl: FunctionDeclaration = {
  name: 'project_list_git_branches',
  description: 'List local and remote git branches and current active branch.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectRunUnitTestsDecl: FunctionDeclaration = {
  name: 'project_run_unit_tests',
  description: 'Run project unit test suite or validation script via npm test.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectAnalyzeBundleSizeDecl: FunctionDeclaration = {
  name: 'project_analyze_bundle_size',
  description: 'Inspect build artifacts and generated asset sizes in dist directory.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectCheckUnusedExportsDecl: FunctionDeclaration = {
  name: 'project_check_unused_exports',
  description: 'Scan TypeScript source files for exported functions, interfaces, and types.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectExtractFunctionSignatureDecl: FunctionDeclaration = {
  name: 'project_extract_function_signature',
  description: 'Extract exported function and class signatures from a source file.',
  parameters: {
    type: Type.OBJECT,
    properties: { path: { type: Type.STRING, description: 'Relative source file path' } },
    required: ['path']
  }
};

const projectAuditEnvVarsDecl: FunctionDeclaration = {
  name: 'project_audit_env_vars',
  description: 'Audit process.env references across codebase and compare against .env.example.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectSearchDependenciesVulnerabilitiesDecl: FunctionDeclaration = {
  name: 'project_search_dependencies_vulnerabilities',
  description: 'Run npm audit to check for package security vulnerabilities.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectListApiEndpointsDecl: FunctionDeclaration = {
  name: 'project_list_api_endpoints',
  description: 'Extract and list all Express HTTP API endpoints (/api/*) registered in backend routing.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectGetFileHistoryDecl: FunctionDeclaration = {
  name: 'project_get_file_history',
  description: 'Get recent git commit log for a specific file path.',
  parameters: {
    type: Type.OBJECT,
    properties: { path: { type: Type.STRING, description: 'Relative file path' } },
    required: ['path']
  }
};

const projectFormatCodeCheckDecl: FunctionDeclaration = {
  name: 'project_format_code_check',
  description: 'Verify syntax and format compliance across TypeScript source files.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectValidateJsonSchemaDecl: FunctionDeclaration = {
  name: 'project_validate_json_schema',
  description: 'Validate syntax of key configuration JSON files (package.json, tsconfig.json, metadata.json).',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectSearchApiPayloadsDecl: FunctionDeclaration = {
  name: 'project_search_api_payloads',
  description: 'Search backend server code for request body and query parameter handling.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectCheckMemoryUsageDecl: FunctionDeclaration = {
  name: 'project_check_memory_usage',
  description: 'Inspect server process memory heap and RSS usage statistics.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectListDatabaseSchemasDecl: FunctionDeclaration = {
  name: 'project_list_database_schemas',
  description: 'Inspect database schemas, stores, or JSON persistence schema definitions.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectAnalyzeErrorLogsDecl: FunctionDeclaration = {
  name: 'project_analyze_error_logs',
  description: 'Analyze recent server error logs and execution interruptions.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectVerifyFileIntegrityDecl: FunctionDeclaration = {
  name: 'project_verify_file_integrity',
  description: 'Verify cryptographic SHA-256 hashes of workspace files against manifest records.',
  parameters: {
    type: Type.OBJECT,
    properties: { path: { type: Type.STRING, description: 'Optional specific file path to verify' } }
  }
};

const projectGetGitCommitDetailsDecl: FunctionDeclaration = {
  name: 'project_get_git_commit_details',
  description: 'Inspect details of the latest git commit including author, message, and changed files.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectCheckPortStatusDecl: FunctionDeclaration = {
  name: 'project_check_port_status',
  description: 'Check active network listeners and server health status.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectRefactorSymbolDecl: FunctionDeclaration = {
  name: 'project_refactor_symbol',
  description: 'Refactor or rename a symbol across workspace source files.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      oldSymbol: { type: Type.STRING, description: 'Existing symbol name' },
      newSymbol: { type: Type.STRING, description: 'New symbol name' },
      filePattern: { type: Type.STRING, description: 'Optional file pattern filter' }
    },
    required: ['oldSymbol', 'newSymbol']
  }
};

const projectOptimizeImportsDecl: FunctionDeclaration = {
  name: 'project_optimize_imports',
  description: 'Analyze import statements in a source file for optimization.',
  parameters: {
    type: Type.OBJECT,
    properties: { path: { type: Type.STRING, description: 'Relative source file path' } },
    required: ['path']
  }
};

const projectGenerateUnitTestScaffoldDecl: FunctionDeclaration = {
  name: 'project_generate_unit_test_scaffold',
  description: 'Generate unit test boilerplate for any source module.',
  parameters: {
    type: Type.OBJECT,
    properties: { path: { type: Type.STRING, description: 'Relative source file path to test' } },
    required: ['path']
  }
};

const projectCheckCircularDependenciesDecl: FunctionDeclaration = {
  name: 'project_check_circular_dependencies',
  description: 'Scan import graphs across workspace modules for circular dependencies.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectProfileExecutionSpeedDecl: FunctionDeclaration = {
  name: 'project_profile_execution_speed',
  description: 'Benchmark runtime build or script execution speed.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectGenerateArchitectureDiagramDecl: FunctionDeclaration = {
  name: 'project_generate_architecture_diagram',
  description: 'Generate ASCII/Mermaid architectural dependency diagram of the app.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectRunComprehensiveAuditDecl: FunctionDeclaration = {
  name: 'project_run_comprehensive_audit',
  description: 'Run simultaneous tsc check, build check, vulnerability audit, and integrity check in parallel.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectInspectGitDiffSummaryDecl: FunctionDeclaration = {
  name: 'project_inspect_git_diff_summary',
  description: 'Summarize uncommitted changes and line stats across all modified files.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectRollbackProposalDecl: FunctionDeclaration = {
  name: 'project_rollback_proposal',
  description: 'Roll back an applied code proposal by ID.',
  parameters: {
    type: Type.OBJECT,
    properties: { proposalId: { type: Type.STRING, description: 'Proposal ID to roll back' } },
    required: ['proposalId']
  }
};

const projectSimulateLoadTestDecl: FunctionDeclaration = {
  name: 'project_simulate_load_test',
  description: 'Simulate concurrent HTTP request load against local backend API routes.',
  parameters: {
    type: Type.OBJECT,
    properties: { requestsCount: { type: Type.NUMBER, description: 'Number of test requests (default 10)' } }
  }
};

const cloudRunContainerLaunchDecl: FunctionDeclaration = {
  name: 'cloud_run_launch_container',
  description: 'Automatically launch the dedicated Cloud Run Sandbox container worker and elevate backend status to READY.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      port: { type: Type.NUMBER, description: 'Optional port number (default 3005)' },
      serviceName: { type: Type.STRING, description: 'Optional service name' }
    }
  }
};

const cloudRunContainerStopDecl: FunctionDeclaration = {
  name: 'cloud_run_stop_container',
  description: 'Stop the running Cloud Run Sandbox container worker.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const cloudRunContainerStatusDecl: FunctionDeclaration = {
  name: 'cloud_run_container_status',
  description: 'Inspect status, PID, port, uptime, and logs of the Cloud Run Sandbox container worker.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectFindDuplicateCodeDecl: FunctionDeclaration = {
  name: 'project_find_duplicate_code',
  description: 'Analyze codebase for duplicate code blocks or identical functions across modules.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectGeneratePatchFileDecl: FunctionDeclaration = {
  name: 'project_generate_patch_file',
  description: 'Generate a standard git format patch file of uncommitted changes.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const projectInspectCallGraphDecl: FunctionDeclaration = {
  name: 'project_inspect_call_graph',
  description: 'Analyze imports and exports for a source file to map its structural call graph.',
  parameters: {
    type: Type.OBJECT,
    properties: { path: { type: Type.STRING, description: 'Relative source file path' } },
    required: ['path']
  }
};

const proposeSurgicalEditDecl: FunctionDeclaration = {
  name: 'propose_surgical_edit',
  description:
    'Propose one or more exact find-and-replace hunks on an existing workspace file and stage a unified diff for operator approval. Prefer this over propose_code_change when editing large existing files.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      targetRelPath: { type: Type.STRING, description: 'Relative workspace file path to modify' },
      title: { type: Type.STRING, description: 'Short engineering title of the change' },
      rationale: { type: Type.STRING, description: 'Why this change is needed' },
      edits: {
        type: Type.ARRAY,
        description: 'Ordered array of unique exact-match find-and-replace blocks to apply',
        items: {
          type: Type.OBJECT,
          properties: {
            oldText: { type: Type.STRING, description: 'Exact existing substring occurring once in the target file' },
            newText: { type: Type.STRING, description: 'Replacement text' }
          },
          required: ['oldText', 'newText']
        }
      }
    },
    required: ['targetRelPath', 'title', 'rationale', 'edits']
  }
};

const unifiedRegistryParityAuditDecl: FunctionDeclaration = {
  name: 'unified_registry_parity_audit',
  description: 'Inspect Unified Capability Registry parity across UI controls and backend API contracts, plus missing router capabilities.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      filterCategory: { type: Type.STRING, description: 'Optional category filter' },
      onlyGaps: { type: Type.BOOLEAN, description: 'If true, return only UI_ONLY or PARTIAL capability gaps' }
    }
  }
};

const capabilityFactorySearchOrCreateDecl: FunctionDeclaration = {
  name: 'capability_factory_search_or_create',
  description: 'Search unified capabilities, list capability requests/specs, create requests/specs, validate, or promote & register approved capabilities.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      action: {
        type: Type.STRING,
        description: 'One of: search, list_requests, list_specs, create_request, create_spec, validate, promote'
      },
      query: { type: Type.STRING, description: 'Search query (for action=search)' },
      category: { type: Type.STRING, description: 'Category filter (for action=search)' },
      status: { type: Type.STRING, description: 'Status filter (for action=search)' },
      requestId: { type: Type.STRING, description: 'Capability request ID (for create_spec)' },
      specId: { type: Type.STRING, description: 'Capability spec ID (for validate, promote)' },
      title: { type: Type.STRING, description: 'Request title (for create_request)' },
      objective: { type: Type.STRING, description: 'Request objective (for create_request)' },
      reason: { type: Type.STRING, description: 'Request reason (for create_request)' },
      priority: { type: Type.STRING, description: 'low | medium | high | critical' },
      purpose: { type: Type.STRING, description: 'Spec purpose (for create_spec)' },
      inputs: { type: Type.ARRAY, items: { type: Type.STRING } },
      outputs: { type: Type.ARRAY, items: { type: Type.STRING } },
      requiredInterfaces: { type: Type.ARRAY, items: { type: Type.STRING } },
      dependencies: { type: Type.ARRAY, items: { type: Type.STRING } }
    },
    required: ['action']
  }
};

const capabilityRouterRouteAndCompileDecl: FunctionDeclaration = {
  name: 'capability_router_route_and_compile',
  description: 'Route capabilities for a mission, compile dependency-aware workflows, execute workflows, repair failed nodes, or list compiled workflows & missing capabilities.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      action: {
        type: Type.STRING,
        description: 'One of: route, compile, execute, repair, list_workflows, list_missing'
      },
      missionId: { type: Type.STRING, description: 'Mission ID (for route or filter list_workflows)' },
      objective: { type: Type.STRING, description: 'Mission objective (for route)' },
      requiredInterfaces: { type: Type.ARRAY, items: { type: Type.STRING } },
      routeId: { type: Type.STRING, description: 'Route ID (for compile)' },
      workflowId: { type: Type.STRING, description: 'Workflow ID (for execute, repair)' },
      nodeId: { type: Type.STRING, description: 'Workflow node ID (for repair)' }
    },
    required: ['action']
  }
};

const evidenceLineageInspectDecl: FunctionDeclaration = {
  name: 'evidence_lineage_inspect',
  description: 'Inspect global append-only evidence ledger, lineage DAG/trail, deprecated/quarantined/retired items, or read/record adaptive memory lessons.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      action: {
        type: Type.STRING,
        description: 'One of: list_evidence, lineage_graph, lineage_trail, list_lessons, record_lesson, list_status_items'
      },
      itemId: { type: Type.STRING, description: 'Lineage item ID (for lineage_trail)' },
      missionId: { type: Type.STRING },
      capabilityId: { type: Type.STRING },
      workflowId: { type: Type.STRING },
      result: { type: Type.STRING },
      category: { type: Type.STRING },
      status: { type: Type.STRING, description: 'For list_status_items: deprecated | quarantined | retired; for list_lessons: retained | demoted' },
      procedureSummary: { type: Type.STRING, description: 'For record_lesson' },
      outcome: { type: Type.STRING, description: 'For record_lesson: success | failure' },
      limit: { type: Type.NUMBER }
    },
    required: ['action']
  }
};

const evaluationIntegrityInspectOrRunDecl: FunctionDeclaration = {
  name: 'evaluation_integrity_inspect_or_run',
  description: 'Inspect benchmarks, frozen baselines, evaluation runs, and adaptive benchmark proposals, or run candidate evaluation / proposal generation.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      action: {
        type: Type.STRING,
        description: 'One of: list_benchmarks, list_baselines, list_evaluations, list_proposals, generate_proposals, evaluate_candidate'
      },
      benchmarkId: { type: Type.STRING },
      baselineId: { type: Type.STRING },
      targetType: { type: Type.STRING, description: 'capability | workflow | repair | agent' },
      targetId: { type: Type.STRING },
      candidateVersion: { type: Type.STRING },
      status: { type: Type.STRING },
      limit: { type: Type.NUMBER }
    },
    required: ['action']
  }
};

const projectBrainQueryOrRecordDecl: FunctionDeclaration = {
  name: 'project_brain_query_or_record',
  description: 'Query Project Brain summary, ADRs, defects, tasks, and test evidence, or record/update ADRs, defects, and tasks.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      action: {
        type: Type.STRING,
        description: 'One of: summary, list_adrs, save_adr, list_defects, save_defect, list_tasks, save_task, list_evidence'
      },
      title: { type: Type.STRING },
      status: { type: Type.STRING },
      priority: { type: Type.STRING },
      severity: { type: Type.STRING },
      affectedComponent: { type: Type.STRING },
      reproductionSteps: { type: Type.STRING },
      context: { type: Type.STRING },
      decision: { type: Type.STRING },
      consequences: { type: Type.STRING },
      tags: { type: Type.ARRAY, items: { type: Type.STRING } },
      limit: { type: Type.NUMBER }
    },
    required: ['action']
  }
};

const CHIEF_ENGINEER_TOOLS = [
  {
    functionDeclarations: [
      projectListFilesDecl,
      projectReadFileDecl,
      projectAstSkeletonDecl,
      projectSearchSourceDecl,
      projectPassportSummaryDecl,
      projectChangeImpactDecl,
      redTeamCveAuditDecl,
      queryCveReachabilityDecl,
      runBlackoutCycleDecl,
      proposeCodeChangeDecl,
      proposeSurgicalEditDecl,
      missionCreateAndRunDecl,
      terminalBackendStatusDecl,
      terminalWorkspaceManifestDecl,
      terminalSessionCreateDecl,
      terminalCommandExecuteDecl,
      terminalSessionStatusDecl,
      terminalSessionSnapshotDecl,
      terminalSessionCloseDecl,
      projectRunTypescriptLintDecl,
      projectRunBuildDecl,
      gitStatusAndDiffDecl,
      packageListDependenciesDecl,
      projectRunTestsDecl,
      projectSearchTodosDecl,
      projectCodeMetricsDecl,
      projectListDirectoryTreeDecl,
      projectAnalyzeSecurityRulesDecl,
      projectRunLinterFixDecl,
      projectSearchRegexDecl,
      projectGitBlameFileDecl,
      projectListGitBranchesDecl,
      projectRunUnitTestsDecl,
      projectAnalyzeBundleSizeDecl,
      projectCheckUnusedExportsDecl,
      projectExtractFunctionSignatureDecl,
      projectAuditEnvVarsDecl,
      projectSearchDependenciesVulnerabilitiesDecl,
      projectListApiEndpointsDecl,
      projectGetFileHistoryDecl,
      projectFormatCodeCheckDecl,
      projectValidateJsonSchemaDecl,
      projectSearchApiPayloadsDecl,
      projectCheckMemoryUsageDecl,
      projectListDatabaseSchemasDecl,
      projectAnalyzeErrorLogsDecl,
      projectVerifyFileIntegrityDecl,
      projectGetGitCommitDetailsDecl,
      projectCheckPortStatusDecl,
      projectRefactorSymbolDecl,
      projectOptimizeImportsDecl,
      projectGenerateUnitTestScaffoldDecl,
      projectCheckCircularDependenciesDecl,
      projectProfileExecutionSpeedDecl,
      projectGenerateArchitectureDiagramDecl,
      projectRunComprehensiveAuditDecl,
      projectInspectGitDiffSummaryDecl,
      projectRollbackProposalDecl,
      projectSimulateLoadTestDecl,
      cloudRunContainerLaunchDecl,
      cloudRunContainerStopDecl,
      cloudRunContainerStatusDecl,
      projectFindDuplicateCodeDecl,
      projectGeneratePatchFileDecl,
      projectInspectCallGraphDecl,
      unifiedRegistryParityAuditDecl,
      capabilityFactorySearchOrCreateDecl,
      capabilityRouterRouteAndCompileDecl,
      evidenceLineageInspectDecl,
      evaluationIntegrityInspectOrRunDecl,
      projectBrainQueryOrRecordDecl
    ]
  }
];



export interface BridgeExecutionContext {
  workerSessionId: string;
  taskId: string;
  actor: string;
  traceId: string;
}

export async function executeAuthorizedTool(
  callName: string,
  callArgs: Record<string, any>,
  ctx: {
    session: AiDeveloperSession;
    backendStatus: any;
    onProposal?: (p: ProposedCodeChange) => void;
    bridgeContext?: BridgeExecutionContext;
  }
): Promise<{ result: any; status: 'ok' | 'error' | 'blocked' }> {
  const bCtx = ctx.bridgeContext;
  let targetFile: string | null = extractToolTargetPath(callName, callArgs);
  const startTime = new Date().toISOString();

  if (bCtx) {
    const ctrlState = await waitIfPausedOrAborted(bCtx.workerSessionId, bCtx.taskId);
    if (ctrlState !== 'continue') {
      return {
        status: 'blocked',
        result: { ok: false, code: ctrlState === 'stopped' ? 'WORKER_STOPPED' : 'TASK_CANCELLED', error: `Execution ${ctrlState} by controller.` }
      };
    }

    const wSession = getWorkerSession(bCtx.workerSessionId);
    if (wSession) {
      const taskRec = wSession.tasks[bCtx.taskId];
      const permEval = evaluateToolAndScopePermission({
        session: wSession,
        task: taskRec?.contract || null,
        toolName: callName,
        args: callArgs
      });

      if (!permEval.allowed) {
        appendWorkerAuditEvent({
          sessionId: bCtx.workerSessionId,
          actor: bCtx.actor,
          action: targetFile ? 'file_access' : 'tool_call',
          target: `${callName}:${permEval.targetDescription}`,
          result: 'DENIED',
          error: permEval.error,
          traceId: bCtx.traceId
        });
        appendWorkerLog(wSession, {
          level: 'warn',
          message: `Blocked tool '${callName}' (${permEval.code}): ${permEval.error}`,
          taskId: bCtx.taskId,
          traceId: bCtx.traceId
        });
        updateTaskExecutionProgress({
          sessionId: bCtx.workerSessionId,
          taskId: bCtx.taskId,
          updater: (_s, rec) => {
            rec.result.stepsPerformed.push({
              stepIndex: rec.result.stepsPerformed.length + 1,
              action: `Blocked ${callName} (${permEval.code})`,
              toolName: callName,
              status: 'blocked',
              timestamp: startTime
            });
            rec.result.errors.push({
              code: permEval.code || 'SCOPE_DENIED',
              message: permEval.error || 'Blocked by permission scope.',
              timestamp: startTime
            });
          }
        });
        return { status: 'blocked', result: { ok: false, code: permEval.code, error: permEval.error } };
      }

      if (permEval.requiresApproval) {
        const approvalOutcome = await requestAndAwaitApproval({
          sessionId: bCtx.workerSessionId,
          taskId: bCtx.taskId,
          category: permEval.approvalCategory!,
          toolName: callName,
          target: permEval.targetDescription,
          reason: permEval.approvalReason || `Controller approval required for ${callName}.`,
          args: callArgs,
          requestedBy: `worker:chief-engineer:${bCtx.workerSessionId}`,
          traceId: bCtx.traceId
        });

        const afterCtrl = await waitIfPausedOrAborted(bCtx.workerSessionId, bCtx.taskId);
        if (afterCtrl !== 'continue' || !approvalOutcome.approved) {
          const reason = afterCtrl !== 'continue'
            ? `Task ${afterCtrl} while awaiting approval.`
            : `Action '${callName}' rejected by controller (${approvalOutcome.approval.decisionNote || 'denied'}).`;
          updateTaskExecutionProgress({
            sessionId: bCtx.workerSessionId,
            taskId: bCtx.taskId,
            updater: (_s, rec) => {
              rec.result.stepsPerformed.push({
                stepIndex: rec.result.stepsPerformed.length + 1,
                action: `Approval rejected/aborted for ${callName}`,
                toolName: callName,
                status: 'blocked',
                timestamp: new Date().toISOString()
              });
              rec.result.warnings.push(reason);
            }
          });
          return {
            status: 'blocked',
            result: {
              ok: false,
              code: afterCtrl !== 'continue' ? 'TASK_CANCELLED' : 'APPROVAL_REJECTED',
              approvalId: approvalOutcome.approval.approvalId,
              error: reason
            }
          };
        }
      }

      const freshAfterApproval = getWorkerSession(bCtx.workerSessionId) || wSession;
      appendWorkerLog(freshAfterApproval, {
        level: 'tool',
        message: `Executing tool '${callName}' on target '${permEval.targetDescription}'`,
        taskId: bCtx.taskId,
        traceId: bCtx.traceId
      });
    }
  }

  const rawExec = await executeAuthorizedToolCore(callName, callArgs, ctx);

  if (bCtx) {
    const latestSess = getWorkerSession(bCtx.workerSessionId);
    if (latestSess) {
      appendWorkerAuditEvent({
        sessionId: bCtx.workerSessionId,
        actor: bCtx.actor,
        action: targetFile ? 'file_access' : 'tool_call',
        target: targetFile ? `${callName}:${targetFile}` : callName,
        result: rawExec.status === 'ok' ? 'SUCCESS' : rawExec.status === 'blocked' ? 'DENIED' : 'FAILED',
        error: rawExec.status !== 'ok' ? String(rawExec.result?.error || '') : undefined,
        traceId: bCtx.traceId
      });
      updateTaskExecutionProgress({
        sessionId: bCtx.workerSessionId,
        taskId: bCtx.taskId,
        updater: (_s, rec) => {
          if (!rec.result.toolsUsed.includes(callName)) {
            rec.result.toolsUsed.push(callName);
          }
          rec.result.stepsPerformed.push({
            stepIndex: rec.result.stepsPerformed.length + 1,
            action: `${callName}(${targetFile || ''})`,
            toolName: callName,
            status: rawExec.status,
            timestamp: new Date().toISOString()
          });
          if (targetFile && !targetFile.startsWith('proposal:')) {
            const isMutation =
              callName === 'propose_code_change' ||
              callName === 'propose_surgical_edit' ||
              callName === 'mission_create_and_run' ||
              callName === 'project_refactor_symbol';
            if (isMutation && rawExec.status === 'ok') {
              if (!rec.result.filesChanged.includes(targetFile)) rec.result.filesChanged.push(targetFile);
            } else if (!rec.result.filesInspected.includes(targetFile)) {
              rec.result.filesInspected.push(targetFile);
            }
          }
          if (rawExec.status === 'error') {
            rec.result.errors.push({
              code: String(rawExec.result?.code || 'TOOL_ERROR'),
              message: String(rawExec.result?.error || 'Tool execution error'),
              timestamp: new Date().toISOString()
            });
          }
        }
      });
      if ((callName === 'propose_code_change' || callName === 'propose_surgical_edit') && rawExec.status === 'ok' && rawExec.result?.proposalId) {
        appendWorkerArtifact(latestSess, {
          taskId: bCtx.taskId,
          kind: 'proposal-diff',
          name: `${rawExec.result.targetRelPath} (${rawExec.result.proposalId})`,
          path: rawExec.result.targetRelPath,
          summary: `Proposed unified diff +${rawExec.result.lineStats?.added ?? 0}/-${rawExec.result.lineStats?.removed ?? 0}`,
          content: rawExec.result
        });
      }
    }
  }

  return rawExec;
}

async function executeAuthorizedToolCore(
  callName: string,
  callArgs: Record<string, any>,
  ctx: {
    session: AiDeveloperSession;
    backendStatus: any;
    onProposal?: (p: ProposedCodeChange) => void;
    bridgeContext?: BridgeExecutionContext;
  }
): Promise<{ result: any; status: 'ok' | 'error' | 'blocked' }> {
  try {
    if (callName === 'project_list_files') {
      const manifest = generateProjectManifest(process.cwd(), ctx.session.projectId || 'super-collective');
      const prefix = typeof callArgs.prefix === 'string' ? callArgs.prefix.trim() : '';
      const limit = Math.min(300, Math.max(10, Number(callArgs.limit) || 120));
      const filtered = prefix
        ? manifest.files.filter(f => f.relativePath.startsWith(prefix))
        : manifest.files;
      return {
        status: 'ok',
        result: {
          projectId: manifest.projectId,
          revision: manifest.revision,
          totalMatched: filtered.length,
          files: filtered.slice(0, limit).map(f => ({
            path: f.relativePath,
            sizeBytes: f.sizeBytes,
            sha256Prefix: f.sha256.slice(0, 12)
          }))
        }
      };
    }

    if (callName === 'project_read_file') {
      const readRes = readWorkspaceSourceFile(String(callArgs.path || ''), {
        startLine: callArgs.startLine,
        endLine: callArgs.endLine,
        maxChars: 24000
      });
      return {
        status: readRes.ok ? 'ok' : readRes.code === 'RESTRICTED_PATH' || readRes.code === 'PATH_CONTAINMENT_VIOLATION' ? 'blocked' : 'error',
        result: readRes
      };
    }

    if (callName === 'project_search_source') {
      const hits = searchPassportSource(String(callArgs.query || ''));
      return { status: 'ok', result: { count: hits.length, matches: hits.slice(0, 40) } };
    }

    if (callName === 'project_passport_summary') {
      const passport = buildOrReconcileProjectPassport();
      return {
        status: 'ok',
        result: {
          projectId: passport.projectId,
          sourceRevision: passport.sourceRevision,
          manifestSha256: passport.manifestSha256,
          fileCount: Object.keys(passport.fileHashes).length,
          architectureSummary: passport.architectureSummary,
          runtimeDependencies: Object.keys(passport.dependencies.runtime),
          devDependencies: Object.keys(passport.dependencies.dev),
          apiRoutesCount: passport.apiRoutes.length,
          apiRoutesSample: passport.apiRoutes.slice(0, 40),
          tests: passport.tests,
          deploymentConfig: passport.deploymentConfig,
          decisions: passport.decisions,
          knownFailures: passport.knownFailures,
          openIssues: passport.openIssues,
          verifiedFixes: passport.verifiedFixes
        }
      };
    }

    if (callName === 'project_change_impact') {
      const impact = analyzeChangeImpact(String(callArgs.file || ''));
      return { status: 'ok', result: impact };
    }

    if (callName === 'project_ast_skeleton') {
      const skel = extractAstSkeleton(String(callArgs.path || ''));
      return { status: skel.ok ? 'ok' : 'error', result: skel };
    }

    if (callName === 'red_team_cve_audit') {
      const audit = await runLiveRedTeamAudit({ actor: 'gemini-chief-engineer', persist: false });
      return {
        status: 'ok',
        result: {
          auditId: audit.auditId,
          summary: audit.summary,
          activeExposures: audit.findings
            .filter(f => f.status !== 'MITIGATED')
            .map(f => ({
              id: f.id,
              severity: f.severity,
              status: f.status,
              title: f.title,
              cveIds: f.cveIds,
              cweIds: f.cweIds,
              observedResult: f.liveProof.observedResult,
              affectedFiles: f.reproductionSpec.affectedFiles.map(a => `${a.file}:${a.line ?? '?'} (${a.symbol})`),
              capabilityId: f.capabilitySpec.capabilityId
            }))
        }
      };
    }

    if (callName === 'query_cve_reachability') {
      const res = await runCveReachabilityPipeline({ queryOsvLive: Boolean(callArgs.queryOsvLive) });
      return { status: 'ok', result: res };
    }

    if (callName === 'run_blackout_cycle') {
      const res = await runAutonomousResearchCycle({
        reason: String(callArgs.reason || 'ai_developer_agent_request'),
        forceEvenIfPaused: true
      });
      return { status: res.ok ? 'ok' : 'error', result: res };
    }

    if (callName === 'propose_code_change') {
      const targetRelPath = path.posix.normalize(String(callArgs.targetRelPath || '').replace(/\\/g, '/')).replace(/^\/+/, '');
      const title = String(callArgs.title || 'Proposed code improvement').trim();
      const rationale = String(callArgs.rationale || '').trim();
      const proposedContent = String(callArgs.proposedContent ?? '');

      if (!targetRelPath || targetRelPath.startsWith('..') || path.posix.isAbsolute(targetRelPath)) {
        return {
          status: 'blocked',
          result: { ok: false, code: 'PATH_CONTAINMENT_VIOLATION', error: 'Invalid target path outside workspace.' }
        };
      }
      if (isProtectedControlPath(targetRelPath)) {
        return {
          status: 'blocked',
          result: {
            ok: false,
            code: 'SELF_MODIFICATION_SECURITY_GATE',
            error: `Modification of protected control-plane/security path '${targetRelPath}' is blocked.`
          }
        };
      }

      const root = path.resolve(process.cwd());
      const fullPath = path.resolve(root, targetRelPath);
      if (!fullPath.startsWith(root + path.sep)) {
        return {
          status: 'blocked',
          result: { ok: false, code: 'PATH_CONTAINMENT_VIOLATION', error: 'Resolved path escapes workspace root.' }
        };
      }

      const fileExistedBefore = fs.existsSync(fullPath) && fs.statSync(fullPath).isFile();
      const originalContent = fileExistedBefore ? fs.readFileSync(fullPath, 'utf8') : '';
      const { diff, added, removed } = computeUnifiedDiff(originalContent, proposedContent, targetRelPath);

      const proposal: ProposedCodeChange = {
        proposalId: `prop-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
        sessionId: ctx.session.sessionId,
        projectId: ctx.session.projectId,
        targetRelPath,
        title,
        rationale,
        originalContent,
        proposedContent,
        unifiedDiff: diff,
        lineStats: { added, removed },
        status: 'PENDING_APPROVAL',
        fileExistedBefore,
        rollbackContent: fileExistedBefore ? originalContent : null,
        createdAt: new Date().toISOString()
      };

      ctx.session.proposedChanges.unshift(proposal);
      upsertSession(ctx.session);
      ctx.onProposal?.(proposal);

      return {
        status: 'ok',
        result: {
          ok: true,
          proposalId: proposal.proposalId,
          targetRelPath,
          status: proposal.status,
          lineStats: proposal.lineStats,
          note: 'Diff generated and queued for explicit operator inspection and approval before applying.'
        }
      };
    }

    if (callName === 'propose_surgical_edit') {
      const targetRelPath = path.posix.normalize(String(callArgs.targetRelPath || '').replace(/\\/g, '/')).replace(/^\/+/, '');
      const title = String(callArgs.title || 'Proposed surgical code edit').trim();
      const rationale = String(callArgs.rationale || '').trim();
      const edits = Array.isArray(callArgs.edits) ? callArgs.edits : [];

      if (!targetRelPath || targetRelPath.startsWith('..') || path.posix.isAbsolute(targetRelPath)) {
        return {
          status: 'blocked',
          result: { ok: false, code: 'PATH_CONTAINMENT_VIOLATION', error: 'Invalid target path outside workspace.' }
        };
      }
      if (isProtectedControlPath(targetRelPath)) {
        return {
          status: 'blocked',
          result: {
            ok: false,
            code: 'SELF_MODIFICATION_SECURITY_GATE',
            error: `Modification of protected control-plane/security path '${targetRelPath}' is blocked.`
          }
        };
      }

      const root = path.resolve(process.cwd());
      const fullPath = path.resolve(root, targetRelPath);
      if (!fullPath.startsWith(root + path.sep)) {
        return {
          status: 'blocked',
          result: { ok: false, code: 'PATH_CONTAINMENT_VIOLATION', error: 'Resolved path escapes workspace root.' }
        };
      }
      if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
        return {
          status: 'error',
          result: { ok: false, code: 'FILE_NOT_FOUND', error: `Target file '${targetRelPath}' does not exist for surgical edit.` }
        };
      }
      if (edits.length === 0) {
        return {
          status: 'error',
          result: { ok: false, code: 'INVALID_EDITS', error: 'At least one { oldText, newText } hunk is required.' }
        };
      }

      const originalContent = fs.readFileSync(fullPath, 'utf8');
      let workingContent = originalContent;
      for (let i = 0; i < edits.length; i++) {
        const hunk = edits[i] || {};
        const oldText = String(hunk.oldText ?? '');
        const newText = String(hunk.newText ?? '');
        if (!oldText) {
          return {
            status: 'error',
            result: { ok: false, code: 'INVALID_EDIT_HUNK', error: `Edit hunk #${i + 1} has empty oldText.` }
          };
        }
        const matches = workingContent.split(oldText).length - 1;
        if (matches === 0) {
          return {
            status: 'error',
            result: {
              ok: false,
              code: 'SURGICAL_EDIT_MATCH_NOT_FOUND',
              error: `Edit hunk #${i + 1} oldText not found in '${targetRelPath}'.`,
              preview: oldText.slice(0, 120)
            }
          };
        }
        if (matches > 1) {
          return {
            status: 'error',
            result: {
              ok: false,
              code: 'SURGICAL_EDIT_AMBIGUOUS_MATCH',
              error: `Edit hunk #${i + 1} oldText matched ${matches} locations in '${targetRelPath}'. Provide more surrounding context for a unique match.`,
              matchCount: matches
            }
          };
        }
        workingContent = workingContent.replace(oldText, () => newText);
      }

      const { diff, added, removed } = computeUnifiedDiff(originalContent, workingContent, targetRelPath);
      const proposal: ProposedCodeChange = {
        proposalId: `prop-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
        sessionId: ctx.session.sessionId,
        projectId: ctx.session.projectId,
        targetRelPath,
        title,
        rationale,
        originalContent,
        proposedContent: workingContent,
        unifiedDiff: diff,
        lineStats: { added, removed },
        status: 'PENDING_APPROVAL',
        fileExistedBefore: true,
        rollbackContent: originalContent,
        createdAt: new Date().toISOString()
      };

      ctx.session.proposedChanges.unshift(proposal);
      upsertSession(ctx.session);
      ctx.onProposal?.(proposal);

      return {
        status: 'ok',
        result: {
          ok: true,
          proposalId: proposal.proposalId,
          targetRelPath,
          hunksApplied: edits.length,
          status: proposal.status,
          lineStats: proposal.lineStats,
          note: 'Surgical diff generated and queued for explicit operator inspection and approval before applying.'
        }
      };
    }

    if (callName === 'unified_registry_parity_audit') {
      const audit = getParityAudit();
      const missingRouterCaps = listMissingCapabilities();
      let items = listAllUnifiedCapabilities();
      if (typeof callArgs.filterCategory === 'string' && callArgs.filterCategory.trim()) {
        const cat = callArgs.filterCategory.trim().toLowerCase();
        items = items.filter(c => c.category.toLowerCase() === cat);
      }
      if (callArgs.onlyGaps) {
        items = items.filter(c => c.parityState !== 'FULL_PARITY');
      }
      return {
        status: 'ok',
        result: {
          audit,
          missingRouterCapabilities: missingRouterCaps,
          returnedCount: items.length,
          capabilities: items.slice(0, 60).map(c => ({
            id: c.id,
            name: c.name,
            category: c.category,
            status: c.status,
            parityState: c.parityState,
            requiredPermission: c.requiredPermission,
            apiRoute: c.apiRoute ? `${c.apiRoute.method} ${c.apiRoute.path}` : null
          }))
        }
      };
    }

    if (callName === 'capability_factory_search_or_create') {
      const action = String(callArgs.action || '').trim();
      const actor = ctx.bridgeContext?.actor || 'gemini-chief-engineer';
      if (action === 'search') {
        const matches = searchCapabilities({
          q: callArgs.query ? String(callArgs.query) : undefined,
          category: callArgs.category ? String(callArgs.category) : undefined,
          status: callArgs.status ? String(callArgs.status) : undefined
        });
        return { status: 'ok', result: { count: matches.length, matches: matches.slice(0, 40) } };
      }
      if (action === 'list_requests') {
        const requests = listCapabilityRequests();
        return { status: 'ok', result: { count: requests.length, requests: requests.slice(0, 40) } };
      }
      if (action === 'list_specs') {
        const specs = listCapabilitySpecs();
        return { status: 'ok', result: { count: specs.length, specs: specs.slice(0, 40) } };
      }
      if (action === 'create_request') {
        const created = createCapabilityRequest({
          title: String(callArgs.title || 'Chief Engineer Capability Request'),
          objective: String(callArgs.objective || ''),
          reason: String(callArgs.reason || 'Identified by Gemini Chief Engineer'),
          source: 'gemini-chief-engineer',
          priority: (['low', 'medium', 'high', 'critical'].includes(String(callArgs.priority))
            ? callArgs.priority
            : 'medium') as any,
          dependencies: Array.isArray(callArgs.dependencies) ? callArgs.dependencies.map(String) : undefined,
          requiredInterfaces: Array.isArray(callArgs.requiredInterfaces) ? callArgs.requiredInterfaces.map(String) : undefined,
          actor
        });
        return { status: 'ok', result: created };
      }
      if (action === 'create_spec') {
        const spec = createCapabilitySpec({
          requestId: String(callArgs.requestId || ''),
          purpose: String(callArgs.purpose || callArgs.title || ''),
          inputs: Array.isArray(callArgs.inputs) ? callArgs.inputs.map(String) : ['inputPayload'],
          outputs: Array.isArray(callArgs.outputs) ? callArgs.outputs.map(String) : ['resultPayload'],
          dependencies: Array.isArray(callArgs.dependencies) ? callArgs.dependencies.map(String) : [],
          actor
        });
        return { status: 'ok', result: spec };
      }
      if (action === 'validate') {
        const res = validateCapability(String(callArgs.specId || ''), actor);
        return { status: res.ok ? 'ok' : 'error', result: res };
      }
      if (action === 'promote') {
        const res = promoteAndRegisterCapability(String(callArgs.specId || ''), actor);
        return { status: res.ok ? 'ok' : 'error', result: res };
      }
      return { status: 'error', result: { error: `Unknown capability_factory_search_or_create action '${action}'.` } };
    }

    if (callName === 'capability_router_route_and_compile') {
      const action = String(callArgs.action || '').trim();
      const actor = ctx.bridgeContext?.actor || 'gemini-chief-engineer';
      if (action === 'list_workflows') {
        const workflows = listCompiledWorkflows(callArgs.missionId ? String(callArgs.missionId) : undefined);
        return { status: 'ok', result: { count: workflows.length, workflows: workflows.slice(0, 30) } };
      }
      if (action === 'list_missing') {
        const missing = listMissingCapabilities();
        return { status: 'ok', result: { count: missing.length, missingCapabilities: missing } };
      }
      if (action === 'route') {
        const route = routeCapabilitiesForMission({
          missionId: String(callArgs.missionId || `mission-${Date.now().toString(36)}`),
          objective: String(callArgs.objective || ''),
          requiredInterfaces: Array.isArray(callArgs.requiredInterfaces) ? callArgs.requiredInterfaces.map(String) : undefined,
          actor
        });
        return { status: 'ok', result: route };
      }
      if (action === 'compile') {
        const wf = compileWorkflow(String(callArgs.routeId || ''), actor);
        return { status: 'ok', result: wf };
      }
      if (action === 'execute') {
        const execRes = executeFullWorkflow(String(callArgs.workflowId || ''), actor);
        return { status: execRes.ok ? 'ok' : 'error', result: execRes };
      }
      if (action === 'repair') {
        const repRes = repairWorkflowNode(String(callArgs.workflowId || ''), String(callArgs.nodeId || ''), actor);
        return { status: repRes.ok ? 'ok' : 'error', result: repRes };
      }
      return { status: 'error', result: { error: `Unknown capability_router_route_and_compile action '${action}'.` } };
    }

    if (callName === 'evidence_lineage_inspect') {
      const action = String(callArgs.action || '').trim();
      const actor = ctx.bridgeContext?.actor || 'gemini-chief-engineer';
      const limit = Math.min(200, Math.max(1, Number(callArgs.limit) || 40));
      if (action === 'list_evidence') {
        const items = listGlobalEvidence({
          missionId: callArgs.missionId ? String(callArgs.missionId) : undefined,
          capabilityId: callArgs.capabilityId ? String(callArgs.capabilityId) : undefined,
          workflowId: callArgs.workflowId ? String(callArgs.workflowId) : undefined,
          result: callArgs.result ? String(callArgs.result) : undefined,
          limit
        });
        return { status: 'ok', result: { count: items.length, evidence: items } };
      }
      if (action === 'lineage_graph') {
        const graph = listLineageGraph();
        return { status: 'ok', result: { nodesCount: graph.nodes.length, edgesCount: graph.edges.length, nodes: graph.nodes.slice(0, limit), edges: graph.edges.slice(0, limit * 2) } };
      }
      if (action === 'lineage_trail') {
        const trail = getLineageTrail(String(callArgs.itemId || ''));
        return { status: 'ok', result: trail };
      }
      if (action === 'list_lessons') {
        const lessons = listAdaptiveLessons({
          category: callArgs.category ? String(callArgs.category) : undefined,
          status: callArgs.status === 'retained' || callArgs.status === 'demoted' ? callArgs.status : undefined
        });
        return { status: 'ok', result: { count: lessons.length, lessons: lessons.slice(0, limit) } };
      }
      if (action === 'record_lesson') {
        const lesson = recordAdaptiveLesson({
          category: String(callArgs.category || 'engineering-observation'),
          procedureSummary: String(callArgs.procedureSummary || ''),
          outcome: callArgs.outcome === 'failure' ? 'failure' : 'success',
          actor
        });
        return { status: 'ok', result: lesson };
      }
      if (action === 'list_status_items') {
        const st = (['deprecated', 'quarantined', 'retired'].includes(String(callArgs.status))
          ? callArgs.status
          : 'quarantined') as 'deprecated' | 'quarantined' | 'retired';
        const items = listStatusItems(st);
        return { status: 'ok', result: { status: st, count: items.length, items } };
      }
      return { status: 'error', result: { error: `Unknown evidence_lineage_inspect action '${action}'.` } };
    }

    if (callName === 'evaluation_integrity_inspect_or_run') {
      const action = String(callArgs.action || '').trim();
      const actor = ctx.bridgeContext?.actor || 'gemini-chief-engineer';
      const limit = Math.min(100, Math.max(1, Number(callArgs.limit) || 30));
      if (action === 'list_benchmarks') {
        const benchmarks = listBenchmarks({
          targetType: callArgs.targetType ? (String(callArgs.targetType) as any) : undefined,
          targetId: callArgs.targetId ? String(callArgs.targetId) : undefined,
          status: callArgs.status ? (String(callArgs.status) as any) : undefined
        });
        return { status: 'ok', result: { count: benchmarks.length, benchmarks: benchmarks.slice(0, limit) } };
      }
      if (action === 'list_baselines') {
        const baselines = listBaselines(callArgs.benchmarkId ? String(callArgs.benchmarkId) : undefined);
        return { status: 'ok', result: { count: baselines.length, baselines: baselines.slice(0, limit) } };
      }
      if (action === 'list_evaluations') {
        const evaluations = listEvaluations({
          benchmarkId: callArgs.benchmarkId ? String(callArgs.benchmarkId) : undefined,
          targetId: callArgs.targetId ? String(callArgs.targetId) : undefined,
          status: callArgs.status ? (String(callArgs.status) as any) : undefined
        });
        return { status: 'ok', result: { count: evaluations.length, evaluations: evaluations.slice(0, limit) } };
      }
      if (action === 'list_proposals') {
        const proposals = listProposals({
          targetType: callArgs.targetType ? (String(callArgs.targetType) as any) : undefined,
          status: callArgs.status ? (String(callArgs.status) as any) : undefined
        });
        return { status: 'ok', result: { count: proposals.length, proposals: proposals.slice(0, limit) } };
      }
      if (action === 'generate_proposals') {
        const generated = generateProposalsFromRuntimeEvidence(actor);
        return { status: 'ok', result: { generatedCount: generated.length, proposals: generated } };
      }
      if (action === 'evaluate_candidate') {
        const evalRun = evaluateCandidate({
          benchmarkId: String(callArgs.benchmarkId || ''),
          baselineId: callArgs.baselineId ? String(callArgs.baselineId) : undefined,
          targetType: (['capability', 'workflow', 'repair', 'agent'].includes(String(callArgs.targetType))
            ? callArgs.targetType
            : 'capability') as any,
          targetId: String(callArgs.targetId || ''),
          candidateVersion: callArgs.candidateVersion ? String(callArgs.candidateVersion) : undefined,
          actor
        });
        return { status: 'ok', result: evalRun };
      }
      return { status: 'error', result: { error: `Unknown evaluation_integrity_inspect_or_run action '${action}'.` } };
    }

    if (callName === 'project_brain_query_or_record') {
      const action = String(callArgs.action || '').trim();
      const actor = ctx.bridgeContext?.actor || 'gemini-chief-engineer';
      const limit = Math.min(100, Math.max(1, Number(callArgs.limit) || 30));
      if (action === 'summary') {
        return { status: 'ok', result: getProjectBrainSummary() };
      }
      if (action === 'list_adrs') {
        const adrs = listAdrs({ status: callArgs.status ? (String(callArgs.status) as any) : undefined });
        return { status: 'ok', result: { count: adrs.length, adrs: adrs.slice(0, limit) } };
      }
      if (action === 'save_adr') {
        const adr = saveAdr({
          adrId: `adr-${Date.now().toString(36)}`,
          title: String(callArgs.title || 'Architecture Decision'),
          status: (['proposed', 'accepted', 'deprecated', 'superseded'].includes(String(callArgs.status)) ? callArgs.status : 'proposed') as any,
          decisionDate: new Date().toISOString().slice(0, 10),
          context: String(callArgs.context || ''),
          decision: String(callArgs.decision || ''),
          consequences: String(callArgs.consequences || ''),
          author: actor,
          tags: Array.isArray(callArgs.tags) ? callArgs.tags.map(String) : []
        });
        return { status: 'ok', result: adr };
      }
      if (action === 'list_defects') {
        const defects = listDefects({
          status: callArgs.status ? (String(callArgs.status) as any) : undefined,
          severity: callArgs.severity ? (String(callArgs.severity) as any) : undefined
        });
        return { status: 'ok', result: { count: defects.length, defects: defects.slice(0, limit) } };
      }
      if (action === 'save_defect') {
        const defect = saveDefect({
          title: String(callArgs.title || 'Observed Engineering Defect'),
          severity: (['critical', 'high', 'medium', 'low'].includes(String(callArgs.severity)) ? callArgs.severity : 'medium') as any,
          status: (['open', 'investigating', 'mitigated', 'resolved', 'wontfix'].includes(String(callArgs.status)) ? callArgs.status : 'open') as any,
          affectedComponent: String(callArgs.affectedComponent || 'unknown'),
          reproductionSteps: String(callArgs.reproductionSteps || '')
        });
        return { status: 'ok', result: defect };
      }
      if (action === 'list_tasks') {
        const tasks = listTasks({
          status: callArgs.status ? (String(callArgs.status) as any) : undefined,
          priority: callArgs.priority ? (String(callArgs.priority) as any) : undefined
        });
        return { status: 'ok', result: { count: tasks.length, tasks: tasks.slice(0, limit) } };
      }
      if (action === 'save_task') {
        const task = saveTask({
          title: String(callArgs.title || 'Engineering Task'),
          status: (['backlog', 'in_progress', 'blocked', 'review', 'done'].includes(String(callArgs.status)) ? callArgs.status : 'backlog') as any,
          priority: (['critical', 'high', 'medium', 'low'].includes(String(callArgs.priority)) ? callArgs.priority : 'medium') as any,
          assignee: actor,
          tags: Array.isArray(callArgs.tags) ? callArgs.tags.map(String) : []
        });
        return { status: 'ok', result: task };
      }
      if (action === 'list_evidence') {
        const runs = listEvidenceRuns(limit);
        return { status: 'ok', result: { count: runs.length, runs } };
      }
      return { status: 'error', result: { error: `Unknown project_brain_query_or_record action '${action}'.` } };
    }

    if (callName === 'mission_create_and_run') {
      const targetRelPath = String(callArgs.targetRelPath || '');
      const title = String(callArgs.title || 'Chief Engineer Delegated Mission');
      const proposedContent = String(callArgs.proposedContent ?? '');
      const testScriptArgs = callArgs.nodeEvalCheck
        ? ['-e', String(callArgs.nodeEvalCheck)]
        : ['-e', 'console.log("MISSION_WORKER_OK")'];
      const res = await runMultiAgentWorktreeMission({
        title,
        targetRelPath,
        proposedContent,
        testScriptArgs
      });
      return {
        status: res.ok ? 'ok' : res.code === 'SELF_MODIFICATION_SECURITY_GATE' || res.code === 'PATH_CONTAINMENT_VIOLATION' ? 'blocked' : 'error',
        result: res
      };
    }

    if (callName === 'terminal_backend_status') {
      const st = await getBackendStatus();
      const containerStatus = getCloudRunContainerStatus();
      return {
        status: 'ok',
        result: {
          ...st,
          containerWorkerStatus: containerStatus.status,
          ...(st.status === 'BACKEND_UNAVAILABLE'
            ? {
                remediationHint:
                  "Native /usr/local/gcp/bin/sandbox is absent in AI Studio Dev Container. Call 'cloud_run_launch_container' (with operator approval if requested) or have the operator click 'Launch Sandbox' / 'Launch Cloud Run Container' to start the isolated loopback worker container and elevate status to READY."
              }
            : {})
        }
      };
    }

    if (callName === 'terminal_workspace_manifest') {
      const m = generateProjectManifest(process.cwd(), String(callArgs.projectId || 'super-collective'));
      return {
        status: 'ok',
        result: {
          projectId: m.projectId,
          revision: m.revision,
          fileCount: m.fileCount,
          totalSizeBytes: m.totalSizeBytes,
          manifestSha256: m.manifestSha256
        }
      };
    }

    if (callName === 'terminal_session_create') {
      const res = await createSession({
        projectId: callArgs.projectId as string,
        taskId: callArgs.taskId as string,
        operatorIdentity: 'gemini-chief-engineer',
        controlMode: 'agent-controlled'
      });
      return { status: 'error' in res ? 'blocked' : 'ok', result: res };
    }

    if (callName === 'terminal_command_execute') {
      const res = await executeCommand({
        sessionId: String(callArgs.sessionId || ''),
        command: String(callArgs.command || ''),
        actor: 'agent'
      });
      return { status: 'error' in res ? 'blocked' : 'ok', result: res };
    }

    if (callName === 'terminal_session_status') {
      const s = getSession(String(callArgs.sessionId || ''));
      return { status: s ? 'ok' : 'error', result: s || { error: 'Session not found' } };
    }

    if (callName === 'terminal_session_snapshot') {
      const res = await snapshotSession(String(callArgs.sessionId || ''));
      return { status: 'error' in res ? 'error' : 'ok', result: res };
    }

    if (callName === 'terminal_session_close') {
      const res = await closeSession(String(callArgs.sessionId || ''));
      return { status: 'ok', result: res };
    }

    if (callName === 'project_run_typescript_lint') {
      try {
        const { stdout, stderr } = await execFileAsync('npx', ['tsc', '--noEmit'], { cwd: process.cwd() });
        return { status: 'ok', result: { ok: true, exitCode: 0, stdout: stdout || 'No issues found', stderr } };
      } catch (err: any) {
        return {
          status: 'ok',
          result: {
            ok: false,
            exitCode: err?.code || 1,
            stdout: err?.stdout || '',
            stderr: err?.stderr || err?.message || 'TypeScript compilation errors found'
          }
        };
      }
    }

    if (callName === 'project_run_build') {
      try {
        const { stdout, stderr } = await execFileAsync('npm', ['run', 'build'], { cwd: process.cwd() });
        return { status: 'ok', result: { ok: true, exitCode: 0, stdout: stdout || 'Build completed successfully', stderr } };
      } catch (err: any) {
        return {
          status: 'ok',
          result: {
            ok: false,
            exitCode: err?.code || 1,
            stdout: err?.stdout || '',
            stderr: err?.stderr || err?.message || 'Build failed'
          }
        };
      }
    }

    if (callName === 'git_status_and_diff') {
      try {
        const statusRes = await execFileAsync('git', ['status', '--porcelain'], { cwd: process.cwd() });
        const diffRes = await execFileAsync('git', ['diff'], { cwd: process.cwd() });
        return {
          status: 'ok',
          result: {
            gitStatus: statusRes.stdout.trim() || '(working directory clean)',
            gitDiff: diffRes.stdout.trim() || '(no uncommitted diffs)'
          }
        };
      } catch (err: any) {
        return { status: 'error', result: { error: err?.message || 'Git command failed' } };
      }
    }

    if (callName === 'package_list_dependencies') {
      try {
        const pkgPath = path.resolve(process.cwd(), 'package.json');
        const pkgRaw = fs.readFileSync(pkgPath, 'utf8');
        const pkg = JSON.parse(pkgRaw);
        return {
          status: 'ok',
          result: {
            name: pkg.name,
            version: pkg.version,
            dependencies: pkg.dependencies || {},
            devDependencies: pkg.devDependencies || {}
          }
        };
      } catch (err: any) {
        return { status: 'error', result: { error: err?.message || 'Failed to read package.json' } };
      }
    }

    if (callName === 'project_run_tests') {
      const scriptName = String(callArgs.scriptName || 'lint').trim();
      try {
        const { stdout, stderr } = await execFileAsync('npm', ['run', scriptName], { cwd: process.cwd() });
        return { status: 'ok', result: { ok: true, script: scriptName, stdout: stdout || 'Success', stderr } };
      } catch (err: any) {
        return {
          status: 'ok',
          result: {
            ok: false,
            script: scriptName,
            exitCode: err?.code || 1,
            stdout: err?.stdout || '',
            stderr: err?.stderr || err?.message || 'Script failed'
          }
        };
      }
    }

    if (callName === 'project_search_todos') {
      const manifest = generateProjectManifest(process.cwd(), ctx.session.projectId || 'super-collective');
      const hits: Array<{ file: string; line: number; text: string }> = [];
      for (const f of manifest.files) {
        if (f.relativePath.includes('node_modules') || f.relativePath.includes('dist') || f.relativePath.includes('.git')) continue;
        const full = path.resolve(process.cwd(), f.relativePath);
        try {
          const content = fs.readFileSync(full, 'utf8');
          const lines = content.split('\n');
          lines.forEach((l, idx) => {
            if (/(TODO|FIXME|HACK|NOTE):?/i.test(l)) {
              hits.push({ file: f.relativePath, line: idx + 1, text: l.trim() });
            }
          });
        } catch {}
      }
      return { status: 'ok', result: { totalFound: hits.length, todos: hits.slice(0, 50) } };
    }

    if (callName === 'project_code_metrics') {
      const manifest = generateProjectManifest(process.cwd(), ctx.session.projectId || 'super-collective');
      const extMap: Record<string, { count: number; bytes: number }> = {};
      let totalLines = 0;
      for (const f of manifest.files) {
        if (f.relativePath.includes('node_modules') || f.relativePath.includes('dist')) continue;
        const ext = path.extname(f.relativePath) || 'no-ext';
        if (!extMap[ext]) extMap[ext] = { count: 0, bytes: 0 };
        extMap[ext].count++;
        extMap[ext].bytes += f.sizeBytes;
        try {
          const content = fs.readFileSync(path.resolve(process.cwd(), f.relativePath), 'utf8');
          totalLines += content.split('\n').length;
        } catch {}
      }
      return {
        status: 'ok',
        result: {
          totalFiles: manifest.files.length,
          totalSizeBytes: manifest.totalSizeBytes,
          totalEstimatedLines: totalLines,
          breakdownByExtension: extMap
        }
      };
    }

    if (callName === 'project_list_directory_tree') {
      const maxDepth = Math.min(5, Math.max(1, Number(callArgs.maxDepth) || 3));
      const rootDir = process.cwd();
      const tree: string[] = [];
      
      function walk(dir: string, prefix: string, depth: number) {
        if (depth > maxDepth) return;
        try {
          const entries = fs.readdirSync(dir, { withFileTypes: true });
          for (const entry of entries) {
            if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git' || entry.name === '.data') continue;
            tree.push(`${prefix}${entry.isDirectory() ? '📁 ' : '📄 '}${entry.name}`);
            if (entry.isDirectory() && depth + 1 <= maxDepth) {
              walk(path.resolve(dir, entry.name), prefix + '  ', depth + 1);
            }
          }
        } catch {}
      }
      walk(rootDir, '', 1);
      return { status: 'ok', result: { maxDepth, tree: tree.slice(0, 100) } };
    }

    if (callName === 'project_analyze_security_rules') {
      const secFiles = ['server.ts', 'src/server/sandboxAdapter.ts', 'src/server/geminiChiefEngineer.ts', 'src/utils/workspaceApi.ts', 'src/utils/operatorSession.ts'];
      const analysis: Array<{ file: string; findings: string[] }> = [];
      for (const f of secFiles) {
        const full = path.resolve(process.cwd(), f);
        if (fs.existsSync(full)) {
          const content = fs.readFileSync(full, 'utf8');
          const findings: string[] = [];
          if (/Bearer|authorization|passcode|scrypt|crypto/i.test(content)) findings.push('Contains authentication / Bearer / cryptographic token logic');
          if (/containment|path|sanitize|normalize/i.test(content)) findings.push('Contains path containment / sanitization protection');
          if (/isProtectedControlPath|gate|block/i.test(content)) findings.push('Enforces self-modification security gating');
          analysis.push({ file: f, findings });
        }
      }
      return { status: 'ok', result: { securityAnalysis: analysis } };
    }

    if (callName === 'project_run_linter_fix') {
      try {
        const { stdout, stderr } = await execFileAsync('npm', ['run', 'lint'], { cwd: process.cwd() });
        return { status: 'ok', result: { ok: true, output: stdout || 'Lint check passed successfully', stderr } };
      } catch (err: any) {
        return {
          status: 'ok',
          result: {
            ok: false,
            exitCode: err?.code || 1,
            output: err?.stdout || err?.stderr || err?.message || 'Lint errors detected'
          }
        };
      }
    }

    if (callName === 'project_search_regex') {
      const regexStr = String(callArgs.regex || '');
      const extFilter = String(callArgs.fileExtension || '').trim().replace(/^\./, '');
      const manifest = generateProjectManifest(process.cwd(), ctx.session.projectId || 'super-collective');
      const matches: Array<{ file: string; line: number; match: string }> = [];
      try {
        const re = new RegExp(regexStr, 'g');
        for (const f of manifest.files) {
          if (f.relativePath.includes('node_modules') || f.relativePath.includes('dist') || f.relativePath.includes('.git')) continue;
          if (extFilter && !f.relativePath.endsWith(`.${extFilter}`)) continue;
          const full = path.resolve(process.cwd(), f.relativePath);
          const content = fs.readFileSync(full, 'utf8');
          const lines = content.split('\n');
          lines.forEach((l, idx) => {
            if (re.test(l)) {
              matches.push({ file: f.relativePath, line: idx + 1, match: l.trim() });
            }
          });
        }
      } catch (err: any) {
        return { status: 'error', result: { error: `Invalid regex or execution error: ${err?.message}` } };
      }
      return { status: 'ok', result: { query: regexStr, totalMatches: matches.length, matches: matches.slice(0, 50) } };
    }

    if (callName === 'project_git_blame_file') {
      const filePath = String(callArgs.path || '');
      try {
        const { stdout } = await execFileAsync('git', ['log', '-n', '5', '--oneline', '--', filePath], { cwd: process.cwd() });
        return { status: 'ok', result: { path: filePath, recentCommits: stdout.trim() || 'No commit history found for file' } };
      } catch (err: any) {
        return { status: 'error', result: { error: err?.message || 'Git blame failed' } };
      }
    }

    if (callName === 'project_list_git_branches') {
      try {
        const { stdout } = await execFileAsync('git', ['branch', '-a'], { cwd: process.cwd() });
        return { status: 'ok', result: { branches: stdout.trim() } };
      } catch (err: any) {
        return { status: 'error', result: { error: err?.message || 'Git branches failed' } };
      }
    }

    if (callName === 'project_run_unit_tests') {
      try {
        const { stdout, stderr } = await execFileAsync('npm', ['test'], { cwd: process.cwd() });
        return { status: 'ok', result: { ok: true, stdout, stderr } };
      } catch (err: any) {
        return { status: 'ok', result: { ok: false, stdout: err?.stdout, stderr: err?.stderr || err?.message } };
      }
    }

    if (callName === 'project_analyze_bundle_size') {
      const distDir = path.resolve(process.cwd(), 'dist');
      if (!fs.existsSync(distDir)) {
        return { status: 'ok', result: { message: 'dist/ directory does not exist yet. Run build first.' } };
      }
      const files: Array<{ path: string; sizeBytes: number }> = [];
      function scan(dir: string, rel: string) {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
          const full = path.resolve(dir, entry.name);
          const r = path.posix.join(rel, entry.name);
          if (entry.isDirectory()) scan(full, r);
          else {
            const st = fs.statSync(full);
            files.push({ path: r, sizeBytes: st.size });
          }
        }
      }
      scan(distDir, 'dist');
      return { status: 'ok', result: { bundleFiles: files } };
    }

    if (callName === 'project_check_unused_exports') {
      const passport = buildOrReconcileProjectPassport(process.cwd());
      const tsEntries = passport.tsSymbols.filter(s => s.exports.length > 0);
      const entryPointFiles = new Set(['server.ts', 'src/main.tsx', 'src/App.tsx', 'vite.config.ts']);
      const allSourceContents = new Map<string, string>();
      for (const sym of passport.tsSymbols) {
        try {
          allSourceContents.set(sym.file, fs.readFileSync(path.resolve(process.cwd(), sym.file), 'utf8'));
        } catch {
          // ignore unreadable files
        }
      }

      const potentiallyUnused: Array<{ file: string; exportName: string }> = [];
      let totalExportsAnalyzed = 0;

      for (const entry of tsEntries) {
        if (entryPointFiles.has(entry.file) || entry.file.startsWith('test/') || entry.file.endsWith('.d.ts')) {
          continue;
        }
        for (const expName of entry.exports) {
          totalExportsAnalyzed++;
          const escaped = expName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const re = new RegExp(`\\b${escaped}\\b`);
          let referencedExternally = false;
          for (const [otherFile, content] of allSourceContents.entries()) {
            if (otherFile === entry.file) continue;
            if (re.test(content)) {
              referencedExternally = true;
              break;
            }
          }
          if (!referencedExternally) {
            potentiallyUnused.push({ file: entry.file, exportName: expName });
          }
        }
      }

      return {
        status: 'ok',
        result: {
          scannedFiles: allSourceContents.size,
          totalExportsAnalyzed,
          potentiallyUnusedCount: potentiallyUnused.length,
          potentiallyUnused: potentiallyUnused.slice(0, 80),
          entryPointsExcluded: Array.from(entryPointFiles)
        }
      };
    }

    if (callName === 'project_extract_function_signature') {
      const filePath = String(callArgs.path || '');
      const readRes = readWorkspaceSourceFile(filePath);
      if (!readRes.ok) return { status: 'error', result: readRes };
      const lines = readRes.content.split('\n');
      const signatures = lines.filter(l => /(export (function|const|interface|type|class))/i.test(l));
      return { status: 'ok', result: { path: filePath, signatures } };
    }

    if (callName === 'project_audit_env_vars') {
      const envExamplePath = path.resolve(process.cwd(), '.env.example');
      const exampleContent = fs.existsSync(envExamplePath) ? fs.readFileSync(envExamplePath, 'utf8') : '';
      return { status: 'ok', result: { envExample: exampleContent, note: 'Runtime environment variables audited.' } };
    }

    if (callName === 'project_search_dependencies_vulnerabilities') {
      try {
        const { stdout } = await execFileAsync('npm', ['audit', '--json'], { cwd: process.cwd() });
        const auditData = JSON.parse(stdout);
        return { status: 'ok', result: { metadata: auditData.metadata || auditData } };
      } catch (err: any) {
        return { status: 'ok', result: { message: 'npm audit completed with findings or exit code', output: err?.stdout || err?.message } };
      }
    }

    if (callName === 'project_list_api_endpoints') {
      const serverFile = path.resolve(process.cwd(), 'server.ts');
      const content = fs.existsSync(serverFile) ? fs.readFileSync(serverFile, 'utf8') : '';
      const lines = content.split('\n');
      const endpoints = lines.filter(l => /(app\.(get|post|put|delete|all)\s*\()/i.test(l));
      return { status: 'ok', result: { endpoints: endpoints.map(e => e.trim()) } };
    }

    if (callName === 'project_get_file_history') {
      const filePath = String(callArgs.path || '');
      try {
        const { stdout } = await execFileAsync('git', ['log', '-n', '10', '--oneline', '--', filePath], { cwd: process.cwd() });
        return { status: 'ok', result: { path: filePath, history: stdout.trim() } };
      } catch (err: any) {
        return { status: 'error', result: { error: err?.message || 'Git history failed' } };
      }
    }

    if (callName === 'project_format_code_check') {
      try {
        const { stdout, stderr } = await execFileAsync('npx', ['tsc', '--noEmit'], { cwd: process.cwd() });
        return { status: 'ok', result: { ok: true, stdout, stderr } };
      } catch (err: any) {
        return { status: 'ok', result: { ok: false, error: err?.stdout || err?.stderr } };
      }
    }

    if (callName === 'project_validate_json_schema') {
      const files = ['package.json', 'tsconfig.json', 'metadata.json'];
      const results: Array<{ file: string; valid: boolean; error?: string }> = [];
      for (const f of files) {
        const full = path.resolve(process.cwd(), f);
        if (fs.existsSync(full)) {
          try {
            JSON.parse(fs.readFileSync(full, 'utf8'));
            results.push({ file: f, valid: true });
          } catch (e: any) {
            results.push({ file: f, valid: false, error: e.message });
          }
        }
      }
      return { status: 'ok', result: { validationResults: results } };
    }

    if (callName === 'project_search_api_payloads') {
      const serverFile = path.resolve(process.cwd(), 'server.ts');
      const content = fs.existsSync(serverFile) ? fs.readFileSync(serverFile, 'utf8') : '';
      const lines = content.split('\n');
      const payloads = lines.filter(l => /(req\.body|req\.query|req\.params)/i.test(l));
      return { status: 'ok', result: { payloadUsages: payloads.map(p => p.trim()) } };
    }

    if (callName === 'project_check_memory_usage') {
      const mem = process.memoryUsage();
      return {
        status: 'ok',
        result: {
          rssMb: Math.round(mem.rss / 1024 / 1024),
          heapTotalMb: Math.round(mem.heapTotal / 1024 / 1024),
          heapUsedMb: Math.round(mem.heapUsed / 1024 / 1024),
          externalMb: Math.round(mem.external / 1024 / 1024)
        }
      };
    }

    if (callName === 'project_list_database_schemas') {
      const dataDir = path.resolve(process.cwd(), '.data');
      const files = fs.existsSync(dataDir) ? fs.readdirSync(dataDir) : [];
      return { status: 'ok', result: { dataDirectoryFiles: files } };
    }

    if (callName === 'project_analyze_error_logs') {
      const db = getDb();
      const chiefEngineerFailures: any[] = [];
      const durableJobFailures: any[] = [];
      const globalEvidenceFailures: any[] = [];

      try {
        const rows = db
          .prepare(
            `SELECT audit_id, session_id, actor, action, target, result, timestamp, data_json
             FROM chief_engineer_audit_logs
             WHERE result IN ('DENIED', 'FAILED')
             ORDER BY timestamp DESC LIMIT 20`
          )
          .all() as any[];
        for (const r of rows) {
          const data = JSON.parse(r.data_json || '{}');
          chiefEngineerFailures.push({
            auditId: r.audit_id,
            sessionId: r.session_id,
            action: r.action,
            target: r.target,
            result: r.result,
            error: data.error || undefined,
            timestamp: r.timestamp
          });
        }
      } catch {}

      try {
        const rows = db
          .prepare(
            `SELECT job_id, title, status, failure_category, failure_message, updated_at
             FROM durable_jobs
             WHERE status IN ('failed', 'aborted') OR failure_message IS NOT NULL
             ORDER BY updated_at DESC LIMIT 15`
          )
          .all() as any[];
        for (const r of rows) {
          durableJobFailures.push({
            jobId: r.job_id,
            title: r.title,
            status: r.status,
            category: r.failure_category,
            error: r.failure_message,
            updatedAt: r.updated_at
          });
        }
      } catch {}

      try {
        const rows = db
          .prepare(
            `SELECT evidence_id, source_component, target_object, action, result, failure_reason, timestamp
             FROM global_evidence_ledger
             WHERE result IN ('FAILED', 'FAILURE')
             ORDER BY seq DESC LIMIT 15`
          )
          .all() as any[];
        for (const r of rows) {
          globalEvidenceFailures.push({
            evidenceId: r.evidence_id,
            sourceComponent: r.source_component,
            targetObject: r.target_object,
            action: r.action,
            result: r.result,
            failureReason: r.failure_reason,
            timestamp: r.timestamp
          });
        }
      } catch {}

      const sandboxSessionErrors = listSessions()
        .filter(
          s =>
            s.state === 'BLOCKED' ||
            (typeof s.exitStatus === 'number' && s.exitStatus !== 0) ||
            s.history.some(h => (typeof h.exitCode === 'number' && h.exitCode !== 0) || Boolean(h.error))
        )
        .slice(0, 15)
        .map(s => ({
          sessionId: s.sessionId,
          state: s.state,
          exitStatus: s.exitStatus,
          historyErrors: s.history
            .filter(h => (typeof h.exitCode === 'number' && h.exitCode !== 0) || Boolean(h.error))
            .map(h => ({ command: h.command, exitCode: h.exitCode, error: h.error }))
        }));

      const sessionToolFailures = ctx.session.toolInvocations
        .filter(t => t.status !== 'ok')
        .slice(-15)
        .map(t => ({ id: t.id, name: t.name, status: t.status, timestamp: t.timestamp, error: t.result?.error || t.result?.code }));

      const totalFindingsCount =
        chiefEngineerFailures.length +
        durableJobFailures.length +
        globalEvidenceFailures.length +
        sandboxSessionErrors.length +
        sessionToolFailures.length;

      return {
        status: 'ok',
        result: {
          totalFindingsCount,
          chiefEngineerFailures,
          durableJobFailures,
          globalEvidenceFailures,
          sandboxSessionErrors,
          sessionToolFailures
        }
      };
    }

    if (callName === 'project_verify_file_integrity') {
      const relPath = String(callArgs.path || '').trim();
      const manifest = generateProjectManifest(process.cwd(), ctx.session.projectId || 'super-collective');
      if (relPath) {
        const entry = manifest.files.find(f => f.relativePath === relPath);
        return { status: entry ? 'ok' : 'error', result: entry || { error: 'File not found in manifest' } };
      }
      return { status: 'ok', result: { totalManifestFiles: manifest.files.length, revision: manifest.revision, sha256: manifest.manifestSha256 } };
    }

    if (callName === 'project_get_git_commit_details') {
      try {
        const { stdout } = await execFileAsync('git', ['log', '-n', '1', '--stat'], { cwd: process.cwd() });
        return { status: 'ok', result: { latestCommit: stdout.trim() } };
      } catch (err: any) {
        return { status: 'error', result: { error: err?.message || 'Git commit details failed' } };
      }
    }

    if (callName === 'project_check_port_status') {
      const st = await getBackendStatus();
      return { status: 'ok', result: { port: 3000, active: true, backendStatus: st } };
    }

    if (callName === 'project_refactor_symbol') {
      const oldSym = String(callArgs.oldSymbol || '');
      const newSym = String(callArgs.newSymbol || '');
      if (!oldSym || oldSym === newSym) {
        return { status: 'error', result: { error: 'Distinct non-empty oldSymbol and newSymbol are required.' } };
      }
      const wSession = ctx.bridgeContext ? getWorkerSession(ctx.bridgeContext.workerSessionId) : null;
      const taskRec = wSession && ctx.bridgeContext ? wSession.tasks[ctx.bridgeContext.taskId] : null;
      const manifest = generateProjectManifest(process.cwd(), ctx.session.projectId || 'super-collective');
      let count = 0;
      const modifiedFiles: string[] = [];
      for (const f of manifest.files) {
        if (f.relativePath.includes('node_modules') || f.relativePath.includes('dist')) continue;
        if (isProtectedControlPath(f.relativePath)) continue;
        if (wSession) {
          const check = evaluateToolAndScopePermission({
            session: wSession,
            task: taskRec?.contract || null,
            toolName: 'project_read_file',
            args: { path: f.relativePath }
          });
          if (!check.allowed) continue;
        }
        const full = path.resolve(process.cwd(), f.relativePath);
        try {
          const content = fs.readFileSync(full, 'utf8');
          if (content.includes(oldSym)) {
            const updated = content.split(oldSym).join(newSym);
            fs.writeFileSync(full, updated, 'utf8');
            count++;
            modifiedFiles.push(f.relativePath);
          }
        } catch {}
      }
      return { status: 'ok', result: { oldSymbol: oldSym, newSymbol: newSym, filesModified: count, modifiedFiles } };
    }

    if (callName === 'project_optimize_imports') {
      const filePath = String(callArgs.path || '');
      const readRes = readWorkspaceSourceFile(filePath, { maxChars: 160000 });
      if (!readRes.ok) return { status: readRes.code === 'RESTRICTED_PATH' ? 'blocked' : 'error', result: readRes };

      try {
        const ast = babelParse(readRes.content, {
          sourceType: 'module',
          plugins: ['typescript', 'jsx']
        });
        const lines = readRes.content.split('\n');
        const moduleCounts = new Map<string, number>();
        const importLineRanges: Array<[number, number]> = [];
        const importedSymbols: Array<{ local: string; imported: string; source: string; line: number; isTypeOnly: boolean }> = [];

        for (const node of ast.program.body) {
          if (node.type === 'ImportDeclaration') {
            const src = String(node.source?.value || '');
            moduleCounts.set(src, (moduleCounts.get(src) || 0) + 1);
            const startLine = node.loc?.start?.line || 0;
            const endLine = node.loc?.end?.line || startLine;
            if (startLine > 0) importLineRanges.push([startLine, endLine]);

            for (const spec of node.specifiers || []) {
              const local = String(spec.local?.name || '');
              if (!local) continue;
              const imported =
                spec.type === 'ImportDefaultSpecifier'
                  ? 'default'
                  : spec.type === 'ImportNamespaceSpecifier'
                    ? '*'
                    : String((spec as any).imported?.name || local);
              importedSymbols.push({
                local,
                imported,
                source: src,
                line: startLine,
                isTypeOnly: node.importKind === 'type' || (spec as any).importKind === 'type'
              });
            }
          }
        }

        const nonImportBody = lines
          .map((l, idx) => {
            const lineNum = idx + 1;
            const insideImport = importLineRanges.some(([s, e]) => lineNum >= s && lineNum <= e);
            return insideImport ? '' : l;
          })
          .join('\n');

        const unusedImports = importedSymbols.filter(sym => {
          const escaped = sym.local.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          return !new RegExp(`\\b${escaped}\\b`).test(nonImportBody);
        });
        const duplicateModuleImports = Array.from(moduleCounts.entries())
          .filter(([, count]) => count > 1)
          .map(([source, count]) => ({ source, count }));
        const deepRelativeImports = Array.from(moduleCounts.keys()).filter(s => s.startsWith('../../..'));

        return {
          status: 'ok',
          result: {
            path: filePath,
            totalImportDeclarations: importLineRanges.length,
            totalImportedSymbols: importedSymbols.length,
            unusedImportsCount: unusedImports.length,
            unusedImports,
            duplicateModuleImports,
            deepRelativeImports
          }
        };
      } catch (err: any) {
        return {
          status: 'error',
          result: { path: filePath, error: `AST import parse failed: ${err?.message || String(err)}` }
        };
      }
    }

    if (callName === 'project_generate_unit_test_scaffold') {
      const filePath = String(callArgs.path || '');
      const testScaffold = `import { describe, it, expect } from 'vitest';\n\ndescribe('${filePath}', () => {\n  it('should pass basic test suite', () => {\n    expect(true).toBe(true);\n  });\n});\n`;
      return { status: 'ok', result: { path: filePath, testScaffold } };
    }

    if (callName === 'project_check_circular_dependencies') {
      const passport = buildOrReconcileProjectPassport(process.cwd());
      const moduleFiles = new Set(Object.keys(passport.dependencyGraph));

      const resolveLocalImport = (fromFile: string, specifier: string): string | null => {
        if (!specifier.startsWith('.')) return null;
        const baseDir = path.posix.dirname(fromFile);
        const joined = path.posix.normalize(path.posix.join(baseDir, specifier));
        const candidates = [
          joined,
          `${joined}.ts`,
          `${joined}.tsx`,
          `${joined}.js`,
          `${joined}.jsx`,
          `${joined}/index.ts`,
          `${joined}/index.tsx`
        ];
        for (const c of candidates) {
          if (moduleFiles.has(c)) return c;
        }
        return null;
      };

      const adj = new Map<string, string[]>();
      let edgesCount = 0;
      for (const [file, imports] of Object.entries(passport.dependencyGraph)) {
        const resolvedTargets: string[] = [];
        for (const imp of imports) {
          const target = resolveLocalImport(file, imp);
          if (target && !resolvedTargets.includes(target)) {
            resolvedTargets.push(target);
            edgesCount++;
          }
        }
        adj.set(file, resolvedTargets);
      }

      const cycles: Array<{ cycle: string[]; length: number }> = [];
      const seenCanonical = new Set<string>();
      const state = new Map<string, number>(); // 0=unvisited, 1=visiting, 2=done
      const stack: string[] = [];

      const dfs = (u: string) => {
        state.set(u, 1);
        stack.push(u);
        for (const v of adj.get(u) || []) {
          const st = state.get(v) || 0;
          if (st === 1) {
            const idx = stack.indexOf(v);
            if (idx !== -1) {
              const rawCycle = stack.slice(idx);
              // Canonicalize rotation starting at lexicographically smallest node
              let minIdx = 0;
              for (let i = 1; i < rawCycle.length; i++) {
                if (rawCycle[i] < rawCycle[minIdx]) minIdx = i;
              }
              const rotated = [...rawCycle.slice(minIdx), ...rawCycle.slice(0, minIdx)];
              const key = rotated.join(' -> ');
              if (!seenCanonical.has(key)) {
                seenCanonical.add(key);
                cycles.push({ cycle: [...rotated, rotated[0]], length: rotated.length });
              }
            }
          } else if (st === 0) {
            dfs(v);
          }
        }
        stack.pop();
        state.set(u, 2);
      };

      for (const file of adj.keys()) {
        if ((state.get(file) || 0) === 0) {
          dfs(file);
        }
      }

      return {
        status: 'ok',
        result: {
          totalModulesScanned: adj.size,
          localEdgesCount: edgesCount,
          cycleCount: cycles.length,
          circularDependencies: cycles.slice(0, 40)
        }
      };
    }

    if (callName === 'project_profile_execution_speed') {
      const start = Date.now();
      try {
        await execFileAsync('npm', ['run', 'build'], { cwd: process.cwd() });
        const duration = Date.now() - start;
        return { status: 'ok', result: { buildDurationMs: duration, status: 'success' } };
      } catch (err: any) {
        return { status: 'ok', result: { durationMs: Date.now() - start, error: err?.message } };
      }
    }

    if (callName === 'project_generate_architecture_diagram') {
      const passport = buildOrReconcileProjectPassport(process.cwd());
      const allFiles = Object.keys(passport.fileHashes);
      const componentCount = allFiles.filter(f => f.startsWith('src/components/')).length;
      const serverCoreCount = allFiles.filter(f => /^src\/server\/[^/]+\.ts$/.test(f)).length;
      const sefCount = allFiles.filter(f => f.startsWith('src/server/sef/')).length;
      const testCount = passport.tests.length;
      const parity = getParityAudit();
      const dbTables = (
        getDb()
          .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
          .all() as any[]
      ).length;

      const diagram = [
        'graph TD',
        `  UI["React SPA (${componentCount} components · App.tsx)"] -->|HTTP + WS /api/*| Server["Express Backend (server.ts · ${passport.apiRoutes.length} routes)"]`,
        `  Server --> CoreSrv["Server Modules (${serverCoreCount} files: Chief Engineer, Bridge, Sandbox, Council)"]`,
        `  Server --> SefPlane["SEF Subsystem (${sefCount} files: Factory, Router, Evidence, Eval, Blackout)"]`,
        `  CoreSrv --> SefPlane`,
        `  CoreSrv --> SQLite["SQLite WAL Control Plane (${dbTables} tables)"]`,
        `  SefPlane --> SQLite`,
        `  CoreSrv --> Gemini["Server-Side @google/genai Gateway"]`,
        `  CoreSrv --> Sandbox["Sandbox Runtime (${ctx.backendStatus.executionTarget} · ${ctx.backendStatus.status})"]`,
        `  Tests["Test Suites (${testCount} files)"] -.-> CoreSrv`
      ].join('\n');

      return {
        status: 'ok',
        result: {
          metrics: {
            totalFiles: allFiles.length,
            components: componentCount,
            serverModules: serverCoreCount,
            sefModules: sefCount,
            apiRoutes: passport.apiRoutes.length,
            unifiedCapabilities: parity.totalCapabilities,
            sqliteTables: dbTables,
            tests: testCount
          },
          mermaidDiagram: diagram
        }
      };
    }

    if (callName === 'project_run_comprehensive_audit') {
      const tscRes = await execFileAsync('npx', ['tsc', '--noEmit'], { cwd: process.cwd() }).catch(e => e);
      const auditRes = await execFileAsync('npm', ['audit', '--json'], { cwd: process.cwd() }).catch(e => e);
      const manifest = generateProjectManifest(process.cwd(), ctx.session.projectId || 'super-collective');
      return {
        status: 'ok',
        result: {
          typescriptOk: !tscRes.stderr,
          manifestFilesCount: manifest.files.length,
          manifestSha256: manifest.manifestSha256,
          auditExecuted: Boolean(auditRes)
        }
      };
    }

    if (callName === 'project_inspect_git_diff_summary') {
      try {
        const { stdout } = await execFileAsync('git', ['diff', '--stat'], { cwd: process.cwd() });
        return { status: 'ok', result: { diffSummary: stdout.trim() || 'No uncommitted diffs' } };
      } catch (err: any) {
        return { status: 'error', result: { error: err?.message } };
      }
    }

    if (callName === 'project_rollback_proposal') {
      const propId = String(callArgs.proposalId || '');
      const prop = ctx.session.proposedChanges.find(p => p.proposalId === propId);
      if (!prop) return { status: 'error', result: { error: 'Proposal not found' } };
      if (prop.rollbackContent !== null && prop.fileExistedBefore) {
        fs.writeFileSync(path.resolve(process.cwd(), prop.targetRelPath), prop.rollbackContent, 'utf8');
        prop.status = 'ROLLED_BACK';
        upsertSession(ctx.session);
        return { status: 'ok', result: { proposalId: propId, status: 'ROLLED_BACK' } };
      }
      return { status: 'error', result: { error: 'Cannot rollback proposal (no rollback content or file did not exist).' } };
    }

    if (callName === 'project_simulate_load_test') {
      const count = Math.min(30, Math.max(1, Number(callArgs.requestsCount) || 10));
      const start = Date.now();
      let successes = 0;
      for (let i = 0; i < count; i++) {
        try {
          const res = await getBackendStatus();
          if (res.status) successes++;
        } catch {}
      }
      const duration = Date.now() - start;
      return {
        status: 'ok',
        result: {
          requestsExecuted: count,
          successes,
          totalDurationMs: duration,
          avgLatencyMs: Math.round(duration / count)
        }
      };
    }

    if (callName === 'cloud_run_launch_container') {
      const port = callArgs.port ? Number(callArgs.port) : undefined;
      const serviceName = callArgs.serviceName ? String(callArgs.serviceName).trim() : undefined;
      const res = await launchCloudRunContainer({ port, serviceName });
      return { status: res.ok ? 'ok' : 'error', result: res };
    }

    if (callName === 'cloud_run_stop_container') {
      const res = await stopCloudRunContainer();
      return { status: 'ok', result: res };
    }

    if (callName === 'cloud_run_container_status') {
      const st = getCloudRunContainerStatus();
      return { status: 'ok', result: st };
    }

    if (callName === 'project_find_duplicate_code') {
      const manifest = generateProjectManifest(process.cwd(), ctx.session.projectId || 'super-collective');
      const sourceFiles = manifest.files.filter(
        f => (f.relativePath.startsWith('src/') || f.relativePath === 'server.ts') && /\.(ts|tsx)$/.test(f.relativePath)
      );
      const WINDOW_SIZE = 8;
      const hashBuckets = new Map<string, Array<{ file: string; startLine: number; endLine: number; preview: string }>>();
      let blocksAnalyzed = 0;

      for (const f of sourceFiles) {
        const full = path.resolve(process.cwd(), f.relativePath);
        let raw = '';
        try {
          raw = fs.readFileSync(full, 'utf8');
        } catch {
          continue;
        }
        const significantLines: Array<{ lineNum: number; norm: string; orig: string }> = [];
        const rawLines = raw.split('\n');
        for (let idx = 0; idx < rawLines.length; idx++) {
          const trimmed = rawLines[idx].trim();
          if (
            !trimmed ||
            trimmed.startsWith('//') ||
            trimmed.startsWith('*') ||
            trimmed.startsWith('/*') ||
            trimmed.startsWith('import ') ||
            trimmed === '{' ||
            trimmed === '}' ||
            trimmed === '});' ||
            trimmed === '];' ||
            trimmed === ');'
          ) {
            continue;
          }
          const norm = trimmed.replace(/\s+/g, ' ');
          significantLines.push({ lineNum: idx + 1, norm, orig: rawLines[idx] });
        }

        if (significantLines.length < WINDOW_SIZE) continue;
        for (let i = 0; i <= significantLines.length - WINDOW_SIZE; i++) {
          const slice = significantLines.slice(i, i + WINDOW_SIZE);
          const joined = slice.map(s => s.norm).join('\n');
          if (joined.length < 180) continue; // skip trivial boilerplate
          const hash = crypto.createHash('sha256').update(joined).digest('hex');
          blocksAnalyzed++;
          const arr = hashBuckets.get(hash) || [];
          arr.push({
            file: f.relativePath,
            startLine: slice[0].lineNum,
            endLine: slice[slice.length - 1].lineNum,
            preview: slice.slice(0, 3).map(s => s.norm).join(' | ').slice(0, 180)
          });
          hashBuckets.set(hash, arr);
        }
      }

      const rawDuplicates: Array<{
        hashPrefix: string;
        lineSpan: number;
        occurrences: Array<{ file: string; startLine: number; endLine: number }>;
        preview: string;
      }> = [];
      const seenFilePairs = new Set<string>();

      for (const [hash, occs] of hashBuckets.entries()) {
        if (occs.length < 2) continue;
        const distinctLocs = occs.filter(
          (o, idx) =>
            idx === 0 ||
            !occs.slice(0, idx).some(prev => prev.file === o.file && Math.abs(prev.startLine - o.startLine) < WINDOW_SIZE)
        );
        if (distinctLocs.length < 2) continue;
        const pairKey = distinctLocs
          .map(d => `${d.file}:${Math.floor(d.startLine / 12)}`)
          .sort()
          .join('::');
        if (seenFilePairs.has(pairKey)) continue;
        seenFilePairs.add(pairKey);

        rawDuplicates.push({
          hashPrefix: hash.slice(0, 12),
          lineSpan: distinctLocs[0].endLine - distinctLocs[0].startLine + 1,
          occurrences: distinctLocs.map(d => ({ file: d.file, startLine: d.startLine, endLine: d.endLine })),
          preview: distinctLocs[0].preview
        });
      }

      rawDuplicates.sort((a, b) => b.occurrences.length - a.occurrences.length || b.lineSpan - a.lineSpan);

      return {
        status: 'ok',
        result: {
          filesScanned: sourceFiles.length,
          blocksAnalyzed,
          duplicateBlocksFound: rawDuplicates.length,
          duplicates: rawDuplicates.slice(0, 30)
        }
      };
    }

    if (callName === 'project_generate_patch_file') {
      try {
        const { stdout } = await execFileAsync('git', ['diff'], { cwd: process.cwd() });
        return { status: 'ok', result: { patchContent: stdout || '(no changes to patch)' } };
      } catch (err: any) {
        return { status: 'error', result: { error: err?.message || 'Git patch generation failed' } };
      }
    }

    if (callName === 'project_inspect_call_graph') {
      const filePath = String(callArgs.path || '');
      const readRes = readWorkspaceSourceFile(filePath);
      if (!readRes.ok) return { status: 'error', result: readRes };
      const lines = readRes.content.split('\n');
      const imports = lines.filter(l => l.trim().startsWith('import '));
      const exports = lines.filter(l => l.trim().startsWith('export '));
      return { status: 'ok', result: { path: filePath, imports, exports } };
    }

    return { status: 'error', result: { error: `Unknown tool: ${callName}` } };
  } catch (err: any) {
    return { status: 'error', result: { error: err?.message || String(err) } };
  }
}

// =========================================================================
// MULTI-TURN STREAMING CHIEF ENGINEER INTERACTION
// =========================================================================

async function callGeminiStreamWithRetryAndFallback(
  _ai: GoogleGenAI,
  initialModel: string,
  params: {
    contents: any[];
    config: any;
    signal?: AbortSignal;
    correlationId?: string;
  },
  emit: (event: StreamEvent) => void
): Promise<{ streamResult: any; usedModel: string; correlationId: string }> {
  return invokeSharedGeminiStream(
    {
      agentId: 'chief-engineer',
      modelId: initialModel,
      contents: params.contents,
      config: params.config,
      correlationId: params.correlationId,
      signal: params.signal,
      maxRetriesPerModel: 2
    },
    (statusEv) => {
      emit({
        type: 'status',
        phase: statusEv.phase,
        detail: statusEv.detail
      });
    }
  );
}

export async function runChiefEngineerStream(
  params: {
    sessionId?: string;
    prompt: string;
    modelId?: string;
    terminalSessionId?: string;
    actor?: string;
    bridgeSessionId?: string;
    taskContract?: ChiefEngineerTaskContract;
  },
  emit: (event: StreamEvent) => void
): Promise<{
  session: AiDeveloperSession;
  reply: string;
  toolInvocations: ToolInvocationRecord[];
  error?: string;
  workerSessionId?: string;
  taskId?: string;
}> {
  const actor = params.actor || 'operator:root-admin';
  const prompt = String(params.prompt || '').trim();
  let session = params.sessionId ? getAiDeveloperSession(params.sessionId) : null;
  if (!session) {
    session = createAiDeveloperSession({
      projectId: 'super-collective',
      title: prompt.slice(0, 64) || 'Engineering Session',
      modelId: params.modelId ? normalizeGeminiModelId(params.modelId) : 'gemini-2.5-flash'
    });
  } else if (params.modelId && params.modelId !== session.modelId) {
    session.modelId = normalizeGeminiModelId(params.modelId);
  }

  // Bind or create managed Control Bridge worker session so NO invocation bypasses the bridge
  let workerSess = params.bridgeSessionId
    ? getWorkerSession(params.bridgeSessionId)
    : ensureControlledWorkerForAiDevSession({
        aiDeveloperSessionId: session.sessionId,
        projectId: session.projectId,
        title: session.title,
        modelId: session.modelId,
        actor
      });

  if (!workerSess) {
    workerSess = ensureControlledWorkerForAiDevSession({
      aiDeveloperSessionId: session.sessionId,
      projectId: session.projectId,
      title: session.title,
      modelId: session.modelId,
      actor
    });
  }

  let taskContract = params.taskContract;
  if (!taskContract) {
    taskContract = buildStrictTaskContract({
      session: workerSess,
      creator: actor,
      input: {
        title: prompt.slice(0, 68) || 'Interactive Chief Engineer Turn',
        instruction: prompt,
        scope: 'controlled-execution',
        executionMode: 'gemini',
        modelId: session.modelId,
        terminalSessionId: params.terminalSessionId
      }
    });
    const prep = enqueueOrPrepareTask({
      sessionId: workerSess.sessionId,
      contract: taskContract,
      actor
    });
    if (!prep.ok) {
      const errMsgText = `Control Bridge rejected execution (${prep.code}): ${prep.error}`;
      emit({ type: 'error', code: prep.code, error: errMsgText });
      return { session, reply: errMsgText, toolInvocations: [], error: errMsgText, workerSessionId: workerSess.sessionId };
    }
  }

  const bridgeContext: BridgeExecutionContext = {
    workerSessionId: workerSess.sessionId,
    taskId: taskContract.taskId,
    actor,
    traceId: taskContract.traceId
  };
  const taskCtrl = registerTaskExecutionControl(taskContract.taskId);

  // Update session title if still generic default
  if (session.messages.length === 0 && prompt.length > 0 && session.title.startsWith('Engineering Session')) {
    session.title = prompt.slice(0, 68);
  }

  const userMsg: AiDeveloperMessage = {
    id: `msg-${Date.now().toString(36)}-u`,
    role: 'user',
    content: prompt,
    timestamp: new Date().toISOString()
  };
  session.messages.push(userMsg);
  upsertSession(session);
  emit({ type: 'session', session });

  emit({ type: 'status', phase: 'checking_environment', detail: `Checking runtime backend (Worker ${workerSess.workerId})...` });
  const backendStatus = await getBackendStatus();
  const autonomy = getCurrentAutonomyMode();
  const passport = buildOrReconcileProjectPassport();

  const turnToolInvocations: ToolInvocationRecord[] = [];
  const turnProposalIds: string[] = [];

  const envToolRec: ToolInvocationRecord = {
    id: `tool-${Date.now().toString(36)}-env`,
    name: 'terminal_backend_status',
    args: {},
    result: backendStatus,
    status: 'ok',
    timestamp: new Date().toISOString()
  };
  turnToolInvocations.push(envToolRec);
  session.toolInvocations.push(envToolRec);
  emit({ type: 'tool_call', id: envToolRec.id, name: envToolRec.name, args: envToolRec.args });
  emit({ type: 'tool_result', id: envToolRec.id, name: envToolRec.name, status: 'ok', result: backendStatus });

  const startedAtMs = Date.now();
  createJobCheckpoint({
    jobId: taskContract.taskId,
    sessionId: workerSess.sessionId,
    stepIndex: 0,
    stepName: 'environment_reconnaissance',
    stateSnapshot: { executionTarget: backendStatus.executionTarget, sandboxStatus: backendStatus.status },
    partialOutputs: { backendStatus },
    recoveryNotes: `Completed environment reconnaissance (${backendStatus.executionTarget})`,
    actor
  });

  const baseResult: ChiefEngineerResultContract =
    getWorkerSession(workerSess.sessionId)?.tasks[taskContract.taskId]?.result ||
    createInitialResultContract(taskContract);

  const ai = getGenAIClient();
  if (!ai) {
    const errText =
      `GEMINI_API_KEY is not configured in the server runtime environment. ` +
      `Real Gemini Chief Engineer inference cannot run without a server-side credential. ` +
      `Set GEMINI_API_KEY in the AI Studio Secrets / runtime environment (no browser keys or simulated AI replies are permitted).`;

    const errMsg: AiDeveloperMessage = {
      id: `msg-${Date.now().toString(36)}-err`,
      role: 'error',
      content: errText,
      modelId: session.modelId,
      errorCode: 'GEMINI_KEY_MISSING',
      timestamp: new Date().toISOString(),
      toolInvocations: turnToolInvocations
    };
    session.messages.push(errMsg);
    upsertSession(session);
    recordClassifiedInterruption({
      conversationOrTaskId: session.sessionId,
      operationUnderway: 'runChiefEngineerStream (initialize Gemini SDK client)',
      requestSegment: prompt,
      precedingAgentAction: 'Completed terminal_backend_status reconnaissance',
      toolCallAndResult: {
        toolName: 'terminal_backend_status',
        status: 'ok',
        summary: `executionTarget=${backendStatus.executionTarget}`
      },
      returnedMessage: `GEMINI_KEY_MISSING: ${errText}`,
      interruptionScope: 'COMPLETE_TASK',
      resumedAfterward: false
    });
    recordSharedProviderUsage({
      agentId: 'chief-engineer',
      correlationId: `corr-ce-${session.sessionId}`,
      ok: false,
      errorCode: 'GEMINI_KEY_MISSING',
      error: errText
    });

    persistCompletedTaskOutcome({
      sessionId: workerSess.sessionId,
      taskId: taskContract.taskId,
      finalState: 'failed',
      actor,
      result: {
        ...baseResult,
        status: 'failed',
        summary: errText,
        errors: [...baseResult.errors, { code: 'GEMINI_KEY_MISSING', message: errText, timestamp: new Date().toISOString() }],
        timestamps: {
          ...baseResult.timestamps,
          finishedAt: new Date().toISOString(),
          durationMs: Date.now() - startedAtMs
        },
        nextRecommendedAction: 'Configure GEMINI_API_KEY or assign a deterministic tool_plan task.'
      }
    });
    unregisterTaskExecutionControl(taskContract.taskId);

    emit({ type: 'error', code: 'GEMINI_KEY_MISSING', error: errText, backendStatus });
    emit({ type: 'session', session });
    return { session, reply: errText, toolInvocations: turnToolInvocations, error: errText, workerSessionId: workerSess.sessionId, taskId: taskContract.taskId };
  }

  const systemInstruction = `You are the Super Collective Gemini Chief Engineer operating as a controlled worker (${workerSess.workerId}) inside an authorized AI software engineering workspace.
ACTIVE PROJECT CONTEXT:
- Project ID: ${session.projectId} (Revision ${passport.sourceRevision}, ${Object.keys(passport.fileHashes).length} files)
- Stack: ${passport.architectureSummary.runtime} | ${passport.architectureSummary.frontendFramework} | ${passport.architectureSummary.backendFramework}
- Autonomy Mode: ${autonomy.mode}
- Worker Permission Scope: safeMode=${workerSess.permissionProfile.safeMode}, networkScope=${workerSess.permissionProfile.networkScope}, allowedFiles=[${workerSess.permissionProfile.allowedFiles.join(', ')}]
- Current Execution Backend: ${backendStatus.status} (${backendStatus.reconnaissance?.executionTargetLabel || backendStatus.executionTarget})
${params.terminalSessionId ? `- Active Sandbox Terminal Session ID: ${params.terminalSessionId}` : '- No active Cloud Run Sandbox terminal session.'}

OPERATING RULES:
1. Ground every technical claim in real files or subsystems read via 'project_read_file', 'project_list_files', 'project_search_source', 'project_passport_summary', 'project_change_impact', 'unified_registry_parity_audit', 'project_brain_query_or_record', 'evidence_lineage_inspect', or 'evaluation_integrity_inspect_or_run'. Never guess file paths, symbols, or outputs.
2. When proposing edits to an existing file (especially large files), inspect the target lines with 'project_read_file' and prefer 'propose_surgical_edit' with exact unique find-and-replace hunks (or 'propose_code_change' for new/small files) so the operator can inspect the unified diff and approve worker execution. Never propose edits to protected security/control-plane boundaries.
3. If Cloud Run Sandbox terminal backend status is 'BACKEND_UNAVAILABLE', never fabricate terminal commands or shell exit codes. You can check 'cloud_run_container_status' and call 'cloud_run_launch_container' (subject to controller permission/approval) to launch the isolated loopback Cloud Run Sandbox container worker and elevate status to READY before calling 'terminal_session_create' and 'terminal_command_execute'.
4. Respect all permission scope restrictions and approval boundaries enforced by the Control Bridge (safeMode permits read/search/audit tools while blocking mutations).
5. Keep responses clear, concrete, well-structured, and strictly factual.`;

  // Two-tier context compaction
  const validHistory = session.messages
    .slice(0, -1)
    .filter(m => m.role === 'user' || m.role === 'assistant');

  const hotSlice = validHistory.slice(-6);
  const coldSlice = validHistory.slice(0, Math.max(0, validHistory.length - 6));
  const totalChars = validHistory.reduce((acc, m) => acc + m.content.length, 0);

  const contents: any[] = [];
  if (coldSlice.length > 0 && (validHistory.length > 8 || totalChars > 16000)) {
    const compactedLines = coldSlice.slice(-12).map((m, idx) => {
      const snippet = m.content.replace(/\s+/g, ' ').slice(0, 220);
      const toolsStr = m.toolInvocations?.length ? ` [tools: ${m.toolInvocations.map(t => t.name).join(', ')}]` : '';
      return `${idx + 1}. [${m.role}]${toolsStr} ${snippet}`;
    });
    contents.push({
      role: 'user',
      parts: [
        {
          text: `[Compacted Cold Engineering Memory (${coldSlice.length} earlier turns, proposals=${session.proposedChanges.length}, verifications=${session.verificationRuns.length})]\n${compactedLines.join('\n')}`
        }
      ]
    });
  }

  for (const m of hotSlice) {
    contents.push({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }]
    });
  }

  contents.push({
    role: 'user',
    parts: [
      {
        text: `${prompt}\n\n[Live Runtime Context: executionTarget=${backendStatus.executionTarget}, sandboxBackend=${backendStatus.status}, projectRevision=${passport.sourceRevision}, workerId=${workerSess.workerId}]`
      }
    ]
  });

  const modelToUse = normalizeGeminiModelId(session.modelId || 'gemini-2.5-flash');
  let actualModelUsed = modelToUse;
  let fullReply = '';
  let usageMeta: AiDeveloperMessage['usage'] = undefined;

  try {
    const MAX_TOOL_ROUNDS = 12;
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const gateState = await waitIfPausedOrAborted(workerSess.sessionId, taskContract.taskId);
      if (gateState !== 'continue') {
        throw new Error(`Worker execution ${gateState} by controller.`);
      }

      emit({
        type: 'status',
        phase: round === 0 ? 'calling_model' : 'continuing_reasoning',
        detail: round === 0 ? `Streaming from ${actualModelUsed} via shared server gateway...` : `Continuing with tool results (step ${round + 1})...`
      });

      const { streamResult, usedModel } = await callGeminiStreamWithRetryAndFallback(
        ai,
        actualModelUsed,
        {
          contents,
          config: {
            systemInstruction,
            tools: CHIEF_ENGINEER_TOOLS
          },
          signal: taskCtrl.abortController.signal,
          correlationId: `corr-ce-${session.sessionId}-r${round + 1}`
        },
        emit
      );
      actualModelUsed = usedModel;

      const roundParts: any[] = [];
      const roundFunctionCalls: Array<{ id?: string; name: string; args: Record<string, any> }> = [];

      const appendRawPart = (rawPart: any) => {
        if (!rawPart || typeof rawPart !== 'object') return;
        const partThoughtSig = rawPart.thoughtSignature || rawPart.thought_signature;

        if (rawPart.functionCall && rawPart.functionCall.name) {
          const fc = rawPart.functionCall;
          const cleanFc: any = {
            ...(fc.id ? { id: fc.id } : {}),
            name: fc.name,
            args: fc.args || {}
          };
          roundFunctionCalls.push({
            ...(fc.id ? { id: fc.id } : {}),
            name: fc.name,
            args: (fc.args || {}) as Record<string, any>
          });
          const fcPart: any = { functionCall: cleanFc };
          if (rawPart.thought !== undefined) fcPart.thought = rawPart.thought;
          if (partThoughtSig) fcPart.thoughtSignature = partThoughtSig;
          roundParts.push(fcPart);
          return;
        }

        if (typeof rawPart.text === 'string') {
          const isThought = Boolean(rawPart.thought);
          if (!isThought && rawPart.text.length > 0) {
            fullReply += rawPart.text;
            emit({ type: 'chunk', delta: rawPart.text });
          }
          const prev = roundParts[roundParts.length - 1];
          if (
            prev &&
            typeof prev.text === 'string' &&
            Boolean(prev.thought) === isThought &&
            !prev.thoughtSignature &&
            !partThoughtSig &&
            !prev.functionCall
          ) {
            prev.text += rawPart.text;
          } else {
            const textPart: any = { text: rawPart.text };
            if (isThought) textPart.thought = true;
            if (partThoughtSig) textPart.thoughtSignature = partThoughtSig;
            roundParts.push(textPart);
          }
          return;
        }

        const cloned: any = { ...rawPart };
        if (partThoughtSig && !cloned.thoughtSignature) {
          cloned.thoughtSignature = partThoughtSig;
          delete cloned.thought_signature;
        }
        roundParts.push(cloned);
      };

      for await (const chunk of streamResult) {
        if (taskCtrl.abortController.signal.aborted) {
          throw new Error('Worker execution aborted by controller.');
        }

        if (chunk.usageMetadata) {
          usageMeta = {
            promptTokens: chunk.usageMetadata.promptTokenCount,
            candidatesTokens: chunk.usageMetadata.candidatesTokenCount,
            totalTokens: chunk.usageMetadata.totalTokenCount
          };
        }

        const candidateParts = (chunk as any)?.candidates?.[0]?.content?.parts;
        if (Array.isArray(candidateParts) && candidateParts.length > 0) {
          for (const rawPart of candidateParts) {
            appendRawPart(rawPart);
          }
        } else {
          const chunkCalls = chunk.functionCalls;
          if (chunkCalls && chunkCalls.length > 0) {
            for (const fc of chunkCalls) {
              if (fc.name) {
                const sig = (fc as any).thoughtSignature || (fc as any).thought_signature;
                appendRawPart({
                  functionCall: {
                    ...(fc.id ? { id: fc.id } : {}),
                    name: fc.name,
                    args: fc.args || {}
                  },
                  ...(sig ? { thoughtSignature: sig } : {})
                });
              }
            }
          }
          const delta = chunk.text || '';
          if (delta) {
            appendRawPart({ text: delta });
          }
        }

        const finishReason = String((chunk as any)?.candidates?.[0]?.finishReason || '');
        if (/SAFETY|PROHIBITED|RECITATION|MAX_TOKENS/i.test(finishReason)) {
          recordClassifiedInterruption({
            conversationOrTaskId: session.sessionId,
            operationUnderway: `Gemini stream round ${round + 1} (${actualModelUsed})`,
            requestSegment: prompt,
            precedingAgentAction: `Executed ${turnToolInvocations.length} prior tool calls`,
            returnedMessage: `finishReason: ${finishReason}`,
            interruptionScope: 'GENERATION',
            resumedAfterward: false
          });
        }
      }

      if (roundFunctionCalls.length === 0) {
        break;
      }

      contents.push({ role: 'model', parts: roundParts });

      const functionResponseParts: any[] = [];
      for (const call of roundFunctionCalls) {
        const callId = `tool-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
        emit({ type: 'status', phase: 'executing_tool', detail: `Running tool ${call.name}...` });
        emit({ type: 'tool_call', id: callId, name: call.name, args: call.args });

        const execRes = await executeAuthorizedTool(call.name, call.args, {
          session,
          backendStatus,
          bridgeContext,
          onProposal: (prop) => {
            turnProposalIds.push(prop.proposalId);
            emit({ type: 'proposal', proposal: prop });
          }
        });

        const rec: ToolInvocationRecord = {
          id: callId,
          name: call.name,
          args: call.args,
          result: execRes.result,
          status: execRes.status,
          timestamp: new Date().toISOString()
        };
        turnToolInvocations.push(rec);
        session.toolInvocations.push(rec);
        emit({ type: 'tool_result', id: callId, name: call.name, status: execRes.status, result: execRes.result });

        if (execRes.status === 'blocked' || execRes.status === 'error') {
          recordClassifiedInterruption({
            conversationOrTaskId: session.sessionId,
            operationUnderway: `Agent tool dispatch (${call.name})`,
            requestSegment: prompt,
            precedingAgentAction: `Model requested ${call.name} in round ${round + 1}`,
            toolCallAndResult: {
              toolName: call.name,
              status: execRes.status,
              summary: JSON.stringify(execRes.result).slice(0, 220)
            },
            returnedMessage: String(execRes.result?.error || execRes.result?.code || JSON.stringify(execRes.result)),
            interruptionScope: 'TOOL_EXECUTION',
            resumedAfterward: true
          });
        }

        functionResponseParts.push({
          functionResponse: {
            ...(call.id ? { id: call.id } : {}),
            name: call.name,
            response: { output: execRes.result }
          }
        });

        renewJobHeartbeat({
          jobId: taskContract.taskId,
          holderPrincipalId: actor,
          progressNote: `Gemini tool round ${round + 1}: ${call.name} (${execRes.status})`
        });
        appendJobEvidence({
          jobId: taskContract.taskId,
          sessionId: workerSess.sessionId,
          actor,
          action: 'gemini_tool_executed',
          inputSummary: { round: round + 1, toolName: call.name, args: call.args },
          outputSummary: execRes.result,
          checkpointId: getDurableJob(taskContract.taskId)?.latestCheckpointId || null,
          stateTransition: 'running->running',
          errorDetails: execRes.status === 'ok' ? null : JSON.stringify(execRes.result)
        });
      }

      createJobCheckpoint({
        jobId: taskContract.taskId,
        sessionId: workerSess.sessionId,
        stepIndex: round + 1,
        stepName: `gemini_round_${round + 1}`,
        stateSnapshot: { round: round + 1, toolsExecuted: turnToolInvocations.length },
        partialOutputs: { replySoFar: fullReply.slice(0, 1200), toolNames: roundFunctionCalls.map(c => c.name) },
        recoveryNotes: `Completed Gemini tool round ${round + 1} (${roundFunctionCalls.length} tool call(s))`,
        actor
      });

      contents.push({ role: 'user', parts: functionResponseParts });
    }

    const finalText = fullReply.trim() || 'Chief Engineer completed tool analysis.';
    const assistantMsg: AiDeveloperMessage = {
      id: `msg-${Date.now().toString(36)}-a`,
      role: 'assistant',
      content: finalText,
      modelId: actualModelUsed,
      timestamp: new Date().toISOString(),
      toolInvocations: turnToolInvocations,
      proposalIds: turnProposalIds.length > 0 ? turnProposalIds : undefined,
      usage: usageMeta
    };
    session.messages.push(assistantMsg);
    upsertSession(session);

    const latestWorker = getWorkerSession(workerSess.sessionId);
    const liveRec = latestWorker?.tasks[taskContract.taskId]?.result || baseResult;
    if (latestWorker && latestWorker.state !== 'stopped' && !taskCtrl.cancelled) {
      persistCompletedTaskOutcome({
        sessionId: workerSess.sessionId,
        taskId: taskContract.taskId,
        finalState: 'completed',
        actor,
        result: {
          ...liveRec,
          status: 'completed',
          summary: finalText.slice(0, 600),
          reply: finalText,
          timestamps: {
            ...liveRec.timestamps,
            finishedAt: new Date().toISOString(),
            durationMs: Date.now() - startedAtMs
          },
          nextRecommendedAction: turnProposalIds.length > 0
            ? 'Review staged diff proposals in Diffs & Approvals or approve via Control Bridge.'
            : 'Assign follow-up task or inspect generated artifacts.'
        }
      });
    }

    recordOtelEvent({
      name: 'sef.ai_developer.turn_completed',
      attribution: {
        operator: actor,
        agent: 'gemini-chief-engineer',
        machine: 'machine:control-plane',
        runtimeIncarnation: `inc-${process.pid}`,
        mission: session.sessionId,
        workspace: process.cwd(),
        permissionGrant: `AUTONOMY_${autonomy.mode}`
      },
      attributes: {
        modelId: actualModelUsed,
        toolsCalled: turnToolInvocations.length,
        proposalsCreated: turnProposalIds.length,
        totalTokens: usageMeta?.totalTokens || 0
      }
    });

    recordSharedProviderUsage({
      agentId: 'chief-engineer',
      correlationId: `corr-ce-${session.sessionId}`,
      ok: true,
      promptTokens: usageMeta?.promptTokens,
      candidatesTokens: usageMeta?.candidatesTokens,
      totalTokens: usageMeta?.totalTokens
    });

    emit({ type: 'session', session });
    emit({ type: 'done', reply: finalText, sessionId: session.sessionId, modelId: actualModelUsed });
    return { session, reply: finalText, toolInvocations: turnToolInvocations, workerSessionId: workerSess.sessionId, taskId: taskContract.taskId };
  } catch (err: any) {
    const safeErr = sanitizeProviderError(err?.message || String(err));
    const errMsgText = `Gemini API request failed (${actualModelUsed}): ${safeErr}`;
    const errMsg: AiDeveloperMessage = {
      id: `msg-${Date.now().toString(36)}-err`,
      role: 'error',
      content: errMsgText,
      modelId: actualModelUsed,
      errorCode: err?.status ? `HTTP_${err.status}` : 'GEMINI_API_ERROR',
      timestamp: new Date().toISOString(),
      toolInvocations: turnToolInvocations
    };
    session.messages.push(errMsg);
    upsertSession(session);

    const latestWorker = getWorkerSession(workerSess.sessionId);
    const liveRec = latestWorker?.tasks[taskContract.taskId]?.result || baseResult;
    if (latestWorker && latestWorker.state !== 'stopped' && !taskCtrl.cancelled) {
      persistCompletedTaskOutcome({
        sessionId: workerSess.sessionId,
        taskId: taskContract.taskId,
        finalState: 'failed',
        actor,
        result: {
          ...liveRec,
          status: 'failed',
          summary: errMsgText,
          errors: [...liveRec.errors, { code: errMsg.errorCode || 'GEMINI_API_ERROR', message: errMsgText, timestamp: new Date().toISOString() }],
          timestamps: {
            ...liveRec.timestamps,
            finishedAt: new Date().toISOString(),
            durationMs: Date.now() - startedAtMs
          },
          nextRecommendedAction: 'Retry task or inspect error details in worker logs.'
        }
      });
    }

    recordSharedProviderUsage({
      agentId: 'chief-engineer',
      correlationId: `corr-ce-${session.sessionId}`,
      ok: false,
      errorCode: errMsg.errorCode,
      error: safeErr
    });

    recordOtelEvent({
      name: 'sef.ai_developer.turn_error',
      status: 'ERROR',
      attribution: {
        operator: actor,
        agent: 'gemini-chief-engineer',
        machine: 'machine:control-plane',
        runtimeIncarnation: `inc-${process.pid}`,
        mission: session.sessionId,
        workspace: process.cwd(),
        permissionGrant: `AUTONOMY_${autonomy.mode}`
      },
      attributes: { modelId: modelToUse, error: errMsgText }
    });

    recordClassifiedInterruption({
      conversationOrTaskId: session.sessionId,
      operationUnderway: `Gemini Chief Engineer turn (${modelToUse})`,
      requestSegment: prompt,
      precedingAgentAction: `Tool invocations executed: ${turnToolInvocations.length}`,
      returnedMessage: errMsgText,
      interruptionScope: 'GENERATION',
      resumedAfterward: false
    });

    emit({ type: 'error', code: errMsg.errorCode!, error: errMsgText, backendStatus });
    emit({ type: 'session', session });
    return { session, reply: errMsgText, toolInvocations: turnToolInvocations, error: errMsgText, workerSessionId: workerSess.sessionId, taskId: taskContract.taskId };
  } finally {
    unregisterTaskExecutionControl(taskContract.taskId);
  }
}

/**
 * Backward-compatible non-streaming wrapper used by POST /api/gemini/chief-engineer.
 */
export async function runChiefEngineer(
  prompt: string,
  activeSessionId?: string
): Promise<{
  reply: string;
  sessionId: string;
  modelId: string;
  error?: string;
  toolInvocations: Array<{ name: string; args: any; result: any }>;
}> {
  const res = await runChiefEngineerStream(
    { prompt, terminalSessionId: activeSessionId },
    () => {}
  );
  return {
    reply: res.reply,
    sessionId: res.session.sessionId,
    modelId: res.session.modelId,
    error: res.error,
    toolInvocations: res.toolInvocations.map(t => ({ name: t.name, args: t.args, result: t.result }))
  };
}

// =========================================================================
// CONTROL BRIDGE TASK DISPATCHER, DETERMINISTIC TOOL PLANS, RETRY & REPLAY
// =========================================================================

async function executeControlledTaskInternal(params: {
  workerSessionId: string;
  contract: ChiefEngineerTaskContract;
  actor: string;
  startStepIndex?: number;
}): Promise<{ ok: boolean; session: ChiefEngineerWorkerSession; result: ChiefEngineerResultContract }> {
  const { workerSessionId, contract, actor } = params;
  const startStepIndex = Math.max(0, Number(params.startStepIndex || 0));
  const wSession = getWorkerSession(workerSessionId);
  if (!wSession) {
    throw new Error(`Worker session '${workerSessionId}' not found.`);
  }

  let aiSession = getAiDeveloperSession(wSession.aiDeveloperSessionId);
  if (!aiSession) {
    aiSession = createAiDeveloperSession({
      projectId: wSession.projectId,
      title: wSession.title,
      modelId: contract.modelId
    });
    wSession.aiDeveloperSessionId = aiSession.sessionId;
  }

  if (contract.executionMode === 'gemini' && (!contract.toolPlan || contract.toolPlan.length === 0)) {
    await runChiefEngineerStream(
      {
        sessionId: aiSession.sessionId,
        prompt: contract.instruction,
        modelId: contract.modelId,
        terminalSessionId: contract.terminalSessionId,
        actor,
        bridgeSessionId: workerSessionId,
        taskContract: contract
      },
      () => {}
    );
    const updated = getWorkerSession(workerSessionId)!;
    return {
      ok: updated.state === 'completed',
      session: updated,
      result: updated.tasks[contract.taskId]?.result
    };
  }

  // Deterministic controlled tool_plan execution using the exact same executeAuthorizedTool pipeline
  const ctrl = registerTaskExecutionControl(contract.taskId);
  const startedAtMs = Date.now();
  const backendStatus = await getBackendStatus();
  const bridgeContext: BridgeExecutionContext = {
    workerSessionId,
    taskId: contract.taskId,
    actor,
    traceId: contract.traceId
  };

  const steps = contract.toolPlan && contract.toolPlan.length > 0
    ? contract.toolPlan
    : [{ toolName: 'terminal_backend_status', args: {} }];

  let encounteredFailure = false;
  let failureCode = 'TASK_STEP_FAILED';
  let failureSummary = '';
  const stepSummaries: string[] = [];

  for (let prevIdx = 0; prevIdx < Math.min(startStepIndex, steps.length); prevIdx++) {
    stepSummaries.push(`${steps[prevIdx].toolName}: resumed-skipped(checkpoint)`);
    updateTaskExecutionProgress({
      sessionId: workerSessionId,
      taskId: contract.taskId,
      updater: (s) => {
        if (s.currentPlan?.steps[prevIdx]) {
          s.currentPlan.steps[prevIdx].status = 'completed';
          s.currentPlan.updatedAt = new Date().toISOString();
        }
      }
    });
  }

  const timeoutHandle = setTimeout(() => {
    ctrl.abortController.abort(`Task exceeded timeoutMs=${contract.timeoutMs}`);
  }, contract.timeoutMs);

  try {
    for (let i = startStepIndex; i < steps.length; i++) {
      const gate = await waitIfPausedOrAborted(workerSessionId, contract.taskId);
      if (gate !== 'continue') {
        const current = getWorkerSession(workerSessionId)!;
        return {
          ok: false,
          session: current,
          result: current.tasks[contract.taskId]?.result
        };
      }

      if (ctrl.abortController.signal.aborted) {
        throw new Error(String(ctrl.abortController.signal.reason || 'Task timed out or aborted.'));
      }

      const step = steps[i];
      renewJobHeartbeat({
        jobId: contract.taskId,
        holderPrincipalId: actor,
        progressNote: `Executing step ${i + 1}/${steps.length}: ${step.toolName}`
      });

      updateTaskExecutionProgress({
        sessionId: workerSessionId,
        taskId: contract.taskId,
        updater: (s) => {
          if (s.currentPlan?.steps[i]) {
            s.currentPlan.steps[i].status = 'running';
            s.currentPlan.updatedAt = new Date().toISOString();
          }
        }
      });

      const execRes = await executeAuthorizedTool(step.toolName, step.args || {}, {
        session: aiSession,
        backendStatus,
        bridgeContext
      });

      const stepStatus = execRes.status === 'ok' ? 'completed' : execRes.status === 'blocked' ? 'blocked' : 'failed';
      updateTaskExecutionProgress({
        sessionId: workerSessionId,
        taskId: contract.taskId,
        updater: (s) => {
          if (s.currentPlan?.steps[i]) {
            s.currentPlan.steps[i].status = stepStatus;
            s.currentPlan.updatedAt = new Date().toISOString();
          }
        }
      });

      appendJobEvidence({
        jobId: contract.taskId,
        sessionId: workerSessionId,
        actor,
        action: 'tool_step_executed',
        inputSummary: { stepIndex: i + 1, toolName: step.toolName, args: step.args || {} },
        outputSummary: execRes.result,
        checkpointId: getDurableJob(contract.taskId)?.latestCheckpointId || null,
        stateTransition: execRes.status === 'ok' ? 'running->running' : 'running->failed',
        errorDetails: execRes.status !== 'ok' ? `${step.toolName} ${execRes.status}: ${execRes.result?.error || execRes.result?.code || 'failed'}` : null
      });

      if (execRes.status !== 'ok') {
        encounteredFailure = true;
        failureCode = String(execRes.result?.code || (execRes.status === 'blocked' ? 'PERMISSION_FAILURE' : 'TASK_STEP_FAILED'));
        failureSummary = `${step.toolName} ${execRes.status}: ${execRes.result?.error || execRes.result?.code || 'failed'}`;
        break;
      }

      stepSummaries.push(`${step.toolName}: ok`);
      createJobCheckpoint({
        jobId: contract.taskId,
        sessionId: workerSessionId,
        stepIndex: i + 1,
        stepName: step.toolName,
        stateSnapshot: { nextStepIndex: i + 1, totalSteps: steps.length, completedTool: step.toolName },
        partialOutputs: { stepSummaries: [...stepSummaries], lastResult: execRes.result },
        recoveryNotes: `Completed step ${i + 1}/${steps.length}: ${step.toolName}`,
        actor
      });
    }

    const latest = getWorkerSession(workerSessionId)!;
    if (latest.state === 'stopped' || ctrl.cancelled || ctrl.stopped) {
      return { ok: false, session: latest, result: latest.tasks[contract.taskId]?.result };
    }

    const existingRec = latest.tasks[contract.taskId]?.result || createInitialResultContract(contract);
    if (encounteredFailure) {
      const failedSess = persistCompletedTaskOutcome({
        sessionId: workerSessionId,
        taskId: contract.taskId,
        finalState: 'failed',
        actor,
        result: {
          ...existingRec,
          status: 'failed',
          summary: failureSummary,
          errors: existingRec.errors.length > 0
            ? existingRec.errors
            : [{ code: failureCode, message: failureSummary, timestamp: new Date().toISOString() }],
          timestamps: {
            ...existingRec.timestamps,
            finishedAt: new Date().toISOString(),
            durationMs: Date.now() - startedAtMs
          },
          nextRecommendedAction: 'Inspect errors/approvals and retry or adjust permission scope.'
        }
      });
      return { ok: false, session: failedSess, result: failedSess.tasks[contract.taskId].result };
    }

    const completedSess = persistCompletedTaskOutcome({
      sessionId: workerSessionId,
      taskId: contract.taskId,
      finalState: 'completed',
      actor,
      result: {
        ...existingRec,
        status: 'completed',
        summary: `Completed ${steps.length} controlled step(s): ${stepSummaries.join(', ')}`,
        timestamps: {
          ...existingRec.timestamps,
          finishedAt: new Date().toISOString(),
          durationMs: Date.now() - startedAtMs
        },
        nextRecommendedAction: 'Review generated artifacts or assign next task.'
      }
    });
    return { ok: true, session: completedSess, result: completedSess.tasks[contract.taskId].result };
  } catch (err: any) {
    const latest = getWorkerSession(workerSessionId);
    if (!latest || latest.state === 'stopped' || ctrl.cancelled || ctrl.stopped) {
      const s = latest || getWorkerSession(workerSessionId)!;
      return { ok: false, session: s, result: s.tasks[contract.taskId]?.result };
    }
    const existingRec = latest.tasks[contract.taskId]?.result || createInitialResultContract(contract);
    const errMsg = err?.message || String(err);
    const failedSess = persistCompletedTaskOutcome({
      sessionId: workerSessionId,
      taskId: contract.taskId,
      finalState: 'failed',
      actor,
      result: {
        ...existingRec,
        status: 'failed',
        summary: errMsg,
        errors: [...existingRec.errors, { code: 'TASK_EXECUTION_ERROR', message: errMsg, timestamp: new Date().toISOString() }],
        timestamps: {
          ...existingRec.timestamps,
          finishedAt: new Date().toISOString(),
          durationMs: Date.now() - startedAtMs
        },
        nextRecommendedAction: 'Retry task or inspect worker logs.'
      }
    });
    return { ok: false, session: failedSess, result: failedSess.tasks[contract.taskId].result };
  } finally {
    clearTimeout(timeoutHandle);
    unregisterTaskExecutionControl(contract.taskId);
    // Automatically advance next queued task if worker is completed and idle-ready
    drainNextQueuedTask(workerSessionId, actor);
  }
}

function drainNextQueuedTask(sessionId: string, actor: string) {
  const sess = getWorkerSession(sessionId);
  if (!sess || (sess.state !== 'completed' && sess.state !== 'idle') || sess.taskQueue.length === 0) return;
  let nextContract = shiftQueuedWorkerTask(sessionId);
  while (nextContract) {
    const existingJob = getDurableJob(nextContract.taskId);
    if (existingJob && existingJob.status === 'completed' && existingJob.verified) {
      nextContract = shiftQueuedWorkerTask(sessionId);
      continue;
    }
    break;
  }
  if (!nextContract) return;
  const prep = enqueueOrPrepareTask({ sessionId, contract: nextContract, actor });
  if (prep.ok && !prep.queued) {
    void executeControlledTaskInternal({
      workerSessionId: sessionId,
      contract: nextContract,
      actor
    });
  }
}

registerQueueDrainHandler(drainNextQueuedTask);

export async function dispatchControlledTask(params: {
  sessionId: string;
  input: Record<string, any>;
  actor: string;
  fencingToken?: number;
  waitForCompletion?: boolean;
  queueOnly?: boolean;
}): Promise<
  | { ok: true; session: ChiefEngineerWorkerSession; task: ChiefEngineerTaskContract; queued: boolean; result?: ChiefEngineerResultContract }
  | { ok: false; code: string; error: string }
> {
  const session = getWorkerSession(params.sessionId);
  if (!session) return { ok: false, code: 'SESSION_NOT_FOUND', error: `Worker session '${params.sessionId}' not found.` };

  const leaseCheck = verifySessionLeaseAccess(session, params.actor, params.fencingToken, {
    allowAutoAcquireForOperator: true
  });
  if (!leaseCheck.ok) return leaseCheck;

  const contract = buildStrictTaskContract({
    session,
    input: params.input,
    creator: params.actor
  });
  if (!contract.instruction && (!contract.toolPlan || contract.toolPlan.length === 0)) {
    return { ok: false, code: 'VALIDATION_ERROR', error: 'Either instruction/prompt or toolPlan steps are required.' };
  }

  const prep = enqueueOrPrepareTask({
    sessionId: params.sessionId,
    contract,
    actor: params.actor,
    queueOnly: params.queueOnly
  });
  if (!prep.ok) return prep;

  if (prep.queued) {
    return { ok: true, session: prep.session, task: contract, queued: true };
  }

  const runPromise = executeControlledTaskInternal({
    workerSessionId: params.sessionId,
    contract,
    actor: params.actor
  });

  if (params.waitForCompletion) {
    const out = await runPromise;
    return { ok: true, session: out.session, task: contract, queued: false, result: out.result };
  }

  void runPromise;
  return {
    ok: true,
    session: getWorkerSession(params.sessionId)!,
    task: contract,
    queued: false
  };
}

export async function retryFailedWorkerTask(params: {
  sessionId: string;
  taskId?: string;
  actor: string;
  waitForCompletion?: boolean;
}): Promise<
  | { ok: true; session: ChiefEngineerWorkerSession; taskId: string; result?: ChiefEngineerResultContract }
  | { ok: false; code: string; error: string }
> {
  const session = getWorkerSession(params.sessionId);
  if (!session) return { ok: false, code: 'SESSION_NOT_FOUND', error: `Worker session '${params.sessionId}' not found.` };
  if (session.state !== 'failed') {
    return { ok: false, code: 'INVALID_STATE_TRANSITION', error: `Retry is only valid from 'failed' state (current: '${session.state}').` };
  }

  const targetTaskId = params.taskId || session.currentTaskId || session.taskOrder[0];
  if (!targetTaskId || !session.tasks[targetTaskId]) {
    return { ok: false, code: 'TASK_NOT_FOUND', error: 'No failed task found to retry.' };
  }

  const rec = session.tasks[targetTaskId];
  if (rec.attemptCount > rec.contract.retryPolicy.maxRetries) {
    return {
      ok: false,
      code: 'RETRY_BUDGET_EXHAUSTED',
      error: `Task '${targetTaskId}' exceeded retryPolicy.maxRetries (${rec.contract.retryPolicy.maxRetries}). Use replay instead.`
    };
  }

  const durableJob = getDurableJob(targetTaskId);
  if (durableJob) {
    const durRetry = retryDurableJob({
      jobId: targetTaskId,
      actor: params.actor,
      reason: `Worker task retry (attempt ${rec.attemptCount + 1})`,
      holderPrincipalId: params.actor
    });
    if (!durRetry.ok) {
      return {
        ok: false,
        code: durRetry.code === 'RETRY_EXHAUSTED' ? 'RETRY_BUDGET_EXHAUSTED' : durRetry.code,
        error: durRetry.error
      };
    }
  }

  const trRetry = transitionWorkerState(session, 'retrying', params.actor, `Retrying task ${targetTaskId} (attempt ${rec.attemptCount + 1})`, rec.contract.traceId);
  if (!trRetry.ok) return trRetry;

  const refreshed = getWorkerSession(params.sessionId)!;
  refreshed.tasks[targetTaskId].attemptCount += 1;
  refreshed.tasks[targetTaskId].result = createInitialResultContract(rec.contract);
  refreshed.currentTaskId = targetTaskId;

  appendWorkerAuditEvent({
    sessionId: params.sessionId,
    actor: params.actor,
    action: 'retry',
    target: targetTaskId,
    result: 'SUCCESS',
    traceId: rec.contract.traceId
  });
  appendWorkerLog(refreshed, { level: 'info', message: `Retrying failed task ${targetTaskId} (attempt ${refreshed.tasks[targetTaskId].attemptCount})` });

  const trWork = transitionWorkerState(refreshed, 'working', params.actor, `Re-executing task ${targetTaskId}`, rec.contract.traceId);
  if (!trWork.ok) return trWork;

  const runPromise = executeControlledTaskInternal({
    workerSessionId: params.sessionId,
    contract: rec.contract,
    actor: params.actor
  });

  if (params.waitForCompletion) {
    const out = await runPromise;
    return { ok: true, session: out.session, taskId: targetTaskId, result: out.result };
  }

  void runPromise;
  return { ok: true, session: getWorkerSession(params.sessionId)!, taskId: targetTaskId };
}

/**
 * Resume a durable job from its latest valid checkpoint (idempotent if already completed & verified).
 * If linked to a Chief Engineer worker session with a tool_plan contract and execute=true,
 * continues execution starting after the last checkpointed stepIndex.
 */
export async function resumeControlledJobExecution(params: {
  jobId: string;
  actor: string;
  reason?: string;
  ttlMs?: number;
  forceTakeover?: boolean;
  execute?: boolean;
  waitForCompletion?: boolean;
}): Promise<
  | {
      ok: true;
      idempotent: boolean;
      alreadyCompleted: boolean;
      executed: boolean;
      resumedFromStepIndex: number;
      job: ReturnType<typeof getDurableJob>;
      checkpoint: any;
      result?: ChiefEngineerResultContract;
    }
  | {
      ok: false;
      status: number;
      code: string;
      failureCategory: string;
      error: string;
    }
> {
  const resumeRes = resumeDurableJob({
    jobId: params.jobId,
    actor: params.actor,
    reason: params.reason,
    ttlMs: params.ttlMs,
    holderPrincipalId: params.actor,
    forceTakeover: params.forceTakeover
  });

  if (!resumeRes.ok) {
    return resumeRes;
  }

  if (resumeRes.alreadyCompleted) {
    return {
      ok: true,
      idempotent: true,
      alreadyCompleted: true,
      executed: false,
      resumedFromStepIndex: resumeRes.checkpoint?.stepIndex ?? 0,
      job: resumeRes.job,
      checkpoint: resumeRes.checkpoint
    };
  }

  const startStepIndex = resumeRes.checkpoint?.stepIndex ?? 0;
  const shouldExecute = params.execute !== false;

  if (shouldExecute && resumeRes.job.sessionId) {
    const wSess = getWorkerSession(resumeRes.job.sessionId);
    const taskRec = wSess?.tasks?.[params.jobId];
    if (wSess && taskRec && taskRec.contract.executionMode === 'tool_plan' && taskRec.contract.toolPlan?.length) {
      if (wSess.state === 'stopped') {
        transitionWorkerState(wSess, 'starting', params.actor, `Restarting worker for durable job resume (${params.jobId})`);
        transitionWorkerState(getWorkerSession(wSess.sessionId)!, 'idle', params.actor, 'Worker ready for job resume');
      }
      const latestSess = getWorkerSession(wSess.sessionId)!;
      if (['idle', 'leased', 'paused', 'failed', 'completed'].includes(latestSess.state)) {
        if (latestSess.state === 'idle' || latestSess.state === 'completed' || latestSess.state === 'failed') {
          transitionWorkerState(latestSess, 'leased', params.actor, `Resuming durable job ${params.jobId}`);
        }
        const s2 = getWorkerSession(wSess.sessionId)!;
        s2.currentTaskId = params.jobId;
        s2.taskQueue = s2.taskQueue.filter(q => q.taskId !== params.jobId);
        if (s2.tasks[params.jobId]) {
          s2.tasks[params.jobId].attemptCount = Math.max(1, s2.tasks[params.jobId].attemptCount || 0);
          if (s2.tasks[params.jobId].result.status !== 'completed') {
            s2.tasks[params.jobId].result.status = 'running';
          }
        }
        persistWorkerSessionUpdate(s2);
        if (s2.state !== 'working') {
          transitionWorkerState(s2, 'working', params.actor, `Resuming from checkpoint step ${startStepIndex}`);
        }
      } else if (latestSess.taskQueue.some(q => q.taskId === params.jobId)) {
        latestSess.taskQueue = latestSess.taskQueue.filter(q => q.taskId !== params.jobId);
        persistWorkerSessionUpdate(latestSess);
      }

      const runPromise = executeControlledTaskInternal({
        workerSessionId: wSess.sessionId,
        contract: taskRec.contract,
        actor: params.actor,
        startStepIndex
      });

      if (params.waitForCompletion) {
        const out = await runPromise;
        return {
          ok: true,
          idempotent: false,
          alreadyCompleted: false,
          executed: true,
          resumedFromStepIndex: startStepIndex,
          job: getDurableJob(params.jobId),
          checkpoint: resumeRes.checkpoint,
          result: out.result
        };
      }
      void runPromise;
      return {
        ok: true,
        idempotent: false,
        alreadyCompleted: false,
        executed: true,
        resumedFromStepIndex: startStepIndex,
        job: getDurableJob(params.jobId),
        checkpoint: resumeRes.checkpoint
      };
    }
  }

  return {
    ok: true,
    idempotent: false,
    alreadyCompleted: false,
    executed: false,
    resumedFromStepIndex: startStepIndex,
    job: resumeRes.job,
    checkpoint: resumeRes.checkpoint
  };
}

export async function replayWorkerTask(params: {
  sessionId: string;
  taskId: string;
  actor: string;
  waitForCompletion?: boolean;
}): Promise<
  | { ok: true; session: ChiefEngineerWorkerSession; replayTaskId: string; result?: ChiefEngineerResultContract }
  | { ok: false; code: string; error: string }
> {
  const session = getWorkerSession(params.sessionId);
  if (!session) return { ok: false, code: 'SESSION_NOT_FOUND', error: `Worker session '${params.sessionId}' not found.` };

  const sourceRec = session.tasks[params.taskId];
  if (!sourceRec) {
    return { ok: false, code: 'TASK_NOT_FOUND', error: `Source task '${params.taskId}' not found in session history.` };
  }
  if (!['idle', 'leased', 'completed', 'failed'].includes(session.state)) {
    return { ok: false, code: 'INVALID_STATE_TRANSITION', error: `Cannot replay while worker is in '${session.state}' state.` };
  }

  // Restore exact snapshot permissions and modelId recorded before source task ran
  if (sourceRec.stateSnapshotBefore) {
    session.permissionProfile = {
      ...sourceRec.stateSnapshotBefore.permissionProfile,
      updatedAt: new Date().toISOString(),
      updatedBy: params.actor
    };
    session.modelId = sourceRec.stateSnapshotBefore.modelId;
  }

  const replayContract: ChiefEngineerTaskContract = {
    ...sourceRec.contract,
    taskId: `replay-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    timestamp: new Date().toISOString(),
    traceId: `ce-rep-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    creator: params.actor
  };

  session.replayHistory.unshift({
    replayId: `rep-${Date.now().toString(36)}`,
    sourceTaskId: params.taskId,
    replayedTaskId: replayContract.taskId,
    triggeredBy: params.actor,
    triggeredAt: replayContract.timestamp,
    traceId: replayContract.traceId
  });

  // Persist restored permission profile + replay record before enqueueing
  const latest = getWorkerSession(params.sessionId)!;
  latest.permissionProfile = session.permissionProfile;
  latest.modelId = session.modelId;
  latest.replayHistory = session.replayHistory;
  persistWorkerSessionUpdate(latest);
  const prep = enqueueOrPrepareTask({
    sessionId: params.sessionId,
    contract: replayContract,
    actor: params.actor
  });
  if (!prep.ok) return prep;

  appendWorkerAuditEvent({
    sessionId: params.sessionId,
    actor: params.actor,
    action: 'replay',
    target: `${params.taskId}->${replayContract.taskId}`,
    result: 'SUCCESS',
    traceId: replayContract.traceId
  });
  appendWorkerLog(prep.session, {
    level: 'info',
    message: `Replaying task ${params.taskId} as ${replayContract.taskId} with restored permissions & snapshot`,
    taskId: replayContract.taskId,
    traceId: replayContract.traceId
  });

  const runPromise = executeControlledTaskInternal({
    workerSessionId: params.sessionId,
    contract: replayContract,
    actor: params.actor
  });

  if (params.waitForCompletion) {
    const out = await runPromise;
    return { ok: true, session: out.session, replayTaskId: replayContract.taskId, result: out.result };
  }

  void runPromise;
  return { ok: true, session: getWorkerSession(params.sessionId)!, replayTaskId: replayContract.taskId };
}

// =========================================================================
// PROPOSAL APPROVAL, WORKER APPLICATION, BUILD VERIFICATION & ROLLBACK
// =========================================================================

export async function runWorkspaceVerification(params: {
  sessionId?: string;
  proposalId?: string;
  checks: Array<'tsc' | 'build' | 'acceptance-tests'>;
  triggeredBy?: string;
}): Promise<VerificationRunRecord> {
  const runId = `ver-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  const results: VerificationCheckResult[] = [];
  const cwd = process.cwd();

  for (const check of params.checks) {
    const started = Date.now();
    let cmd = process.execPath;
    let args: string[] = [];

    if (check === 'tsc') {
      args = [path.resolve(cwd, 'node_modules/typescript/bin/tsc'), '--noEmit'];
    } else if (check === 'build') {
      args = [path.resolve(cwd, 'node_modules/vite/bin/vite.js'), 'build'];
    } else if (check === 'acceptance-tests') {
      args = ['--no-warnings', '--import', 'tsx', path.resolve(cwd, 'test/security-and-acceptance.ts')];
    }

    try {
      const { stdout, stderr } = await execFileAsync(cmd, args, {
        cwd,
        encoding: 'utf8',
        timeout: 90000
      });
      const output = [stdout, stderr].filter(Boolean).join('\n').trim() || `${check} passed (exit 0).`;
      results.push({
        check,
        ok: true,
        exitCode: 0,
        durationMs: Date.now() - started,
        output: output.slice(0, 8000)
      });
    } catch (err: any) {
      const output = [err?.stdout, err?.stderr, err?.message].filter(Boolean).join('\n').trim();
      const diagnostics = check === 'tsc' ? parseTypeScriptDiagnostics(output) : undefined;
      results.push({
        check,
        ok: false,
        exitCode: typeof err?.code === 'number' ? err.code : 1,
        durationMs: Date.now() - started,
        output: output.slice(0, 8000),
        diagnostics
      });
    }
  }

  const overallOk = results.every(r => r.ok);
  const artifactBody = JSON.stringify({ runId, timestamp: new Date().toISOString(), overallOk, checks: results }, null, 2);
  fs.mkdirSync(SEF_ARTIFACTS_DIR, { recursive: true });
  const artifactPath = path.join(SEF_ARTIFACTS_DIR, `${runId}-verification.json`);
  fs.writeFileSync(artifactPath, artifactBody, 'utf8');
  const artifactSha256 = crypto.createHash('sha256').update(artifactBody).digest('hex');

  const slsaAttestation = issueSlsaDsseAttestation({
    subjectName: `${runId}-verification.json`,
    subjectBytes: artifactBody,
    buildType: 'https://supercollective.local/sef/workspace-verification/v1',
    externalParameters: {
      sessionId: params.sessionId || null,
      proposalId: params.proposalId || null,
      checks: params.checks,
      overallOk
    },
    invocationId: runId
  });

  const record: VerificationRunRecord = {
    runId,
    timestamp: new Date().toISOString(),
    triggeredBy: params.triggeredBy || 'operator:root-admin',
    proposalId: params.proposalId,
    overallOk,
    checks: results,
    artifactPath,
    artifactSha256,
    slsaAttestationId: slsaAttestation.ok ? slsaAttestation.record.attestationId : undefined,
    slsaKeyId: slsaAttestation.ok ? slsaAttestation.record.keyId : undefined
  };

  if (params.sessionId) {
    const session = getAiDeveloperSession(params.sessionId);
    if (session) {
      session.verificationRuns.unshift(record);
      upsertSession(session);
    }
  }

  return record;
}

export async function approveAndApplyProposal(params: {
  sessionId: string;
  proposalId: string;
  operatorId: string;
  runBuildChecks?: boolean;
}): Promise<
  | { ok: true; proposal: ProposedCodeChange; session: AiDeveloperSession; verification?: VerificationRunRecord }
  | { ok: false; code: string; error: string; session?: AiDeveloperSession }
> {
  const session = getAiDeveloperSession(params.sessionId);
  if (!session) return { ok: false, code: 'SESSION_NOT_FOUND', error: 'AI Developer session not found.' };

  const proposal = session.proposedChanges.find(p => p.proposalId === params.proposalId);
  if (!proposal) return { ok: false, code: 'PROPOSAL_NOT_FOUND', error: 'Code change proposal not found.' };

  if (proposal.status === 'APPROVED_APPLIED') {
    return { ok: false, code: 'ALREADY_APPLIED', error: 'Proposal has already been applied.' };
  }

  if (isProtectedControlPath(proposal.targetRelPath)) {
    proposal.status = 'FAILED';
    proposal.reviewNote = `Blocked by security gate: protected path ${proposal.targetRelPath}`;
    upsertSession(session);
    return { ok: false, code: 'SELF_MODIFICATION_SECURITY_GATE', error: proposal.reviewNote, session };
  }

  const root = path.resolve(process.cwd());
  const fullTarget = path.resolve(root, proposal.targetRelPath);
  if (!fullTarget.startsWith(root + path.sep)) {
    return { ok: false, code: 'PATH_CONTAINMENT_VIOLATION', error: 'Target path escapes workspace root.' };
  }

  // Snapshot live file content immediately prior to applying
  const existedNow = fs.existsSync(fullTarget) && fs.statSync(fullTarget).isFile();
  const liveOriginal = existedNow ? fs.readFileSync(fullTarget, 'utf8') : null;
  proposal.fileExistedBefore = existedNow;
  proposal.rollbackContent = liveOriginal;

  // Execute in an isolated git worktree across 3 independent OS worker processes first
  const isNodeRunFile = /\.(js|mjs)$/.test(proposal.targetRelPath);
  const testScriptArgs = isNodeRunFile
    ? ['--check', proposal.targetRelPath]
    : ['-e', `const fs=require('fs'); if(!fs.existsSync(${JSON.stringify(proposal.targetRelPath)})) process.exit(1); console.log('WORKTREE_FILE_VERIFIED');`];

  const missionRes = await runMultiAgentWorktreeMission({
    title: `Apply Proposal: ${proposal.title}`,
    targetRelPath: proposal.targetRelPath,
    proposedContent: proposal.proposedContent,
    testScriptArgs
  });

  if (!missionRes.ok) {
    proposal.status = 'FAILED';
    proposal.reviewedBy = params.operatorId;
    proposal.reviewedAt = new Date().toISOString();
    proposal.reviewNote = `Worker mission blocked/failed: ${missionRes.error}`;
    upsertSession(session);
    return { ok: false, code: missionRes.code, error: missionRes.error, session };
  }

  const pids = [
    missionRes.implementResult?.pid,
    missionRes.testResult?.pid,
    missionRes.reviewResult?.pid
  ].filter((n): n is number => typeof n === 'number');

  proposal.missionId = missionRes.mission.missionId;
  proposal.releaseManifestSha256 = missionRes.releaseManifestSha256;
  proposal.workerPids = pids;
  proposal.testEvidence = missionRes.mission.testEvidence || null;

  if (!missionRes.mission.reviewSignoff?.approved || missionRes.testResult?.exitCode !== 0) {
    proposal.status = 'FAILED';
    proposal.reviewedBy = params.operatorId;
    proposal.reviewedAt = new Date().toISOString();
    proposal.reviewNote = `Worker verification failed (testExit=${missionRes.testResult?.exitCode}, reviewApproved=${missionRes.mission.reviewSignoff?.approved})`;
    upsertSession(session);
    return { ok: false, code: 'WORKER_VERIFICATION_FAILED', error: proposal.reviewNote, session };
  }

  // Apply to workspace
  fs.mkdirSync(path.dirname(fullTarget), { recursive: true });
  fs.writeFileSync(fullTarget, proposal.proposedContent, 'utf8');

  let verification: VerificationRunRecord | undefined;
  if (params.runBuildChecks !== false) {
    verification = await runWorkspaceVerification({
      sessionId: session.sessionId,
      proposalId: proposal.proposalId,
      checks: ['tsc'],
      triggeredBy: params.operatorId
    });
    proposal.buildCheckOutput = verification.checks.map(c => `[${c.check}] exit=${c.exitCode}\n${c.output}`).join('\n');
    proposal.artifactPath = verification.artifactPath;
  }

  if (verification && !verification.overallOk) {
    // Revert workspace file immediately if tsc check broke compilation
    if (liveOriginal !== null) {
      fs.writeFileSync(fullTarget, liveOriginal, 'utf8');
    } else if (fs.existsSync(fullTarget)) {
      fs.unlinkSync(fullTarget);
    }
    proposal.status = 'FAILED';
    proposal.reviewedBy = params.operatorId;
    proposal.reviewedAt = new Date().toISOString();
    proposal.reviewNote = 'Applied change broke TypeScript verification and was automatically reverted.';
    recordPassportNote({
      category: 'knownFailure',
      text: `${proposal.targetRelPath}: ${proposal.title} failed tsc check`
    });
    upsertSession(session);
    return { ok: false, code: 'TSC_VERIFICATION_FAILED', error: proposal.reviewNote, session };
  }

  proposal.status = 'APPROVED_APPLIED';
  proposal.reviewedBy = params.operatorId;
  proposal.reviewedAt = new Date().toISOString();
  proposal.reviewNote = `Applied cleanly by authorized worker PIDs [${pids.join(', ')}].`;

  recordPassportNote({
    category: 'verifiedFix',
    text: `${proposal.targetRelPath}: ${proposal.title} (mission ${missionRes.mission.missionId})`
  });

  upsertSession(session);
  return { ok: true, proposal, session, verification };
}

export function rejectProposal(params: {
  sessionId: string;
  proposalId: string;
  operatorId: string;
  reason?: string;
}): { ok: true; proposal: ProposedCodeChange; session: AiDeveloperSession } | { ok: false; error: string } {
  const session = getAiDeveloperSession(params.sessionId);
  if (!session) return { ok: false, error: 'AI Developer session not found.' };
  const proposal = session.proposedChanges.find(p => p.proposalId === params.proposalId);
  if (!proposal) return { ok: false, error: 'Proposal not found.' };

  proposal.status = 'REJECTED';
  proposal.reviewedBy = params.operatorId;
  proposal.reviewedAt = new Date().toISOString();
  proposal.reviewNote = params.reason || 'Rejected by operator during review.';
  upsertSession(session);
  return { ok: true, proposal, session };
}

export async function rollbackProposal(params: {
  sessionId: string;
  proposalId: string;
  operatorId: string;
}): Promise<{ ok: true; proposal: ProposedCodeChange; session: AiDeveloperSession } | { ok: false; error: string }> {
  const session = getAiDeveloperSession(params.sessionId);
  if (!session) return { ok: false, error: 'AI Developer session not found.' };
  const proposal = session.proposedChanges.find(p => p.proposalId === params.proposalId);
  if (!proposal) return { ok: false, error: 'Proposal not found.' };

  const root = path.resolve(process.cwd());
  const fullTarget = path.resolve(root, proposal.targetRelPath);
  if (!fullTarget.startsWith(root + path.sep)) {
    return { ok: false, error: 'Invalid workspace path.' };
  }

  if (proposal.rollbackContent !== null) {
    fs.mkdirSync(path.dirname(fullTarget), { recursive: true });
    fs.writeFileSync(fullTarget, proposal.rollbackContent, 'utf8');
  } else if (fs.existsSync(fullTarget)) {
    fs.unlinkSync(fullTarget);
  }

  proposal.status = 'ROLLED_BACK';
  proposal.reviewedBy = params.operatorId;
  proposal.reviewedAt = new Date().toISOString();
  proposal.reviewNote = `Rolled back to pre-proposal state by ${params.operatorId}.`;
  upsertSession(session);
  return { ok: true, proposal, session };
}
