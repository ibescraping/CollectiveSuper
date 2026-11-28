import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { FunctionDeclaration, GoogleGenAI, Type } from '@google/genai';
import {
  getBackendStatus,
  createSession,
  executeCommand,
  getSession,
  snapshotSession,
  closeSession
} from './sandboxAdapter.ts';
import { generateProjectManifest } from './workspaceManifest.ts';
import { readJsonStore, writeJsonStore, SEF_ARTIFACTS_DIR } from './sef/persistence.ts';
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
import {
  isProtectedControlPath,
  runMultiAgentWorktreeMission
} from './sef/workforceAndFactory.ts';
import { getCurrentAutonomyMode } from './sef/infrastructure.ts';
import { recordOtelEvent } from './sef/observability.ts';
import { recordClassifiedInterruption } from './sef/filterIntelligence.ts';
import { recordSharedProviderUsage, sanitizeProviderError } from './sef/providers.ts';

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

// Initialize server-side Gemini client
function getGenAIClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build'
      }
    }
  });
}

export function getGeminiAvailabilityStatus(): {
  configured: boolean;
  keySource: 'process.env.GEMINI_API_KEY' | 'none';
  defaultModel: string;
} {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const configured = Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
  return {
    configured,
    keySource: configured ? 'process.env.GEMINI_API_KEY' : 'none',
    defaultModel: 'gemini-2.5-flash'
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
  const full = path.resolve(root, normalized);
  if (!full.startsWith(root + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
    return { ok: false, code: 'FILE_NOT_FOUND', error: `File not found in workspace: ${normalized}` };
  }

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
    modelId: params?.modelId?.trim() || 'gemini-2.5-flash',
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
      proposeCodeChangeDecl,
      missionCreateAndRunDecl,
      terminalBackendStatusDecl,
      terminalWorkspaceManifestDecl,
      terminalSessionCreateDecl,
      terminalCommandExecuteDecl,
      terminalSessionStatusDecl,
      terminalSessionSnapshotDecl,
      terminalSessionCloseDecl
    ]
  }
];

async function executeAuthorizedTool(
  callName: string,
  callArgs: Record<string, any>,
  ctx: {
    session: AiDeveloperSession;
    backendStatus: any;
    onProposal?: (p: ProposedCodeChange) => void;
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
      return { status: 'ok', result: st };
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

    return { status: 'error', result: { error: `Unknown tool: ${callName}` } };
  } catch (err: any) {
    return { status: 'error', result: { error: err?.message || String(err) } };
  }
}

// =========================================================================
// MULTI-TURN STREAMING CHIEF ENGINEER INTERACTION
// =========================================================================

export async function runChiefEngineerStream(
  params: {
    sessionId?: string;
    prompt: string;
    modelId?: string;
    terminalSessionId?: string;
  },
  emit: (event: StreamEvent) => void
): Promise<{
  session: AiDeveloperSession;
  reply: string;
  toolInvocations: ToolInvocationRecord[];
  error?: string;
}> {
  const prompt = String(params.prompt || '').trim();
  let session = params.sessionId ? getAiDeveloperSession(params.sessionId) : null;
  if (!session) {
    session = createAiDeveloperSession({
      projectId: 'super-collective',
      title: prompt.slice(0, 64) || 'Engineering Session',
      modelId: params.modelId || 'gemini-2.5-flash'
    });
  } else if (params.modelId && params.modelId !== session.modelId) {
    session.modelId = params.modelId;
  }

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

  emit({ type: 'status', phase: 'checking_environment', detail: 'Checking runtime backend and project context...' });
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
    emit({ type: 'error', code: 'GEMINI_KEY_MISSING', error: errText, backendStatus });
    emit({ type: 'session', session });
    return { session, reply: errText, toolInvocations: turnToolInvocations, error: errText };
  }

  const systemInstruction = `You are the Super Collective Gemini Chief Engineer operating inside an authorized AI software engineering workspace.
ACTIVE PROJECT CONTEXT:
- Project ID: ${session.projectId} (Revision ${passport.sourceRevision}, ${Object.keys(passport.fileHashes).length} files)
- Stack: ${passport.architectureSummary.runtime} | ${passport.architectureSummary.frontendFramework} | ${passport.architectureSummary.backendFramework}
- Autonomy Mode: ${autonomy.mode}
- Current Execution Backend: ${backendStatus.status} (${backendStatus.reconnaissance?.executionTargetLabel || backendStatus.executionTarget})
${params.terminalSessionId ? `- Active Sandbox Terminal Session ID: ${params.terminalSessionId}` : '- No active Cloud Run Sandbox terminal session.'}

OPERATING RULES:
1. Ground every technical claim in real files read via 'project_read_file', 'project_list_files', 'project_search_source', 'project_passport_summary', or 'project_change_impact'. Never guess file paths, symbols, or outputs.
2. When proposing a code change or fix, inspect the existing file first with 'project_read_file', then call 'propose_code_change' with complete file contents so the operator can inspect the unified diff and approve worker execution. Never propose edits to protected security/control-plane boundaries.
3. If Cloud Run Sandbox terminal backend status is 'BACKEND_UNAVAILABLE', never fabricate terminal commands or shell exit codes. You CAN still inspect source code, analyze impact, propose code diffs via 'propose_code_change', and delegate bounded Node/TypeScript verification through 'mission_create_and_run' (which executes inside isolated git worktrees via independent OS worker processes).
4. Keep responses clear, concrete, well-structured, and strictly factual.`;

  // Two-tier context compaction: summarize older cold turns if history exceeds budget, keep recent hot turns verbatim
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
        text: `${prompt}\n\n[Live Runtime Context: executionTarget=${backendStatus.executionTarget}, sandboxBackend=${backendStatus.status}, projectRevision=${passport.sourceRevision}]`
      }
    ]
  });

  const modelToUse = session.modelId || 'gemini-2.5-flash';
  let fullReply = '';
  let usageMeta: AiDeveloperMessage['usage'] = undefined;

  try {
    const MAX_TOOL_ROUNDS = 6;
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      emit({
        type: 'status',
        phase: round === 0 ? 'calling_model' : 'continuing_reasoning',
        detail: round === 0 ? `Streaming from ${modelToUse}...` : `Continuing with tool results (step ${round + 1})...`
      });

      const streamResult = await ai.models.generateContentStream({
        model: modelToUse,
        contents,
        config: {
          systemInstruction,
          tools: CHIEF_ENGINEER_TOOLS
        }
      });

      const roundParts: any[] = [];
      const roundFunctionCalls: Array<{ name: string; args: Record<string, any> }> = [];
      let roundText = '';

      for await (const chunk of streamResult) {
        if (chunk.usageMetadata) {
          usageMeta = {
            promptTokens: chunk.usageMetadata.promptTokenCount,
            candidatesTokens: chunk.usageMetadata.candidatesTokenCount,
            totalTokens: chunk.usageMetadata.totalTokenCount
          };
        }

        const chunkCalls = chunk.functionCalls;
        if (chunkCalls && chunkCalls.length > 0) {
          for (const fc of chunkCalls) {
            if (fc.name) {
              roundFunctionCalls.push({
                name: fc.name,
                args: (fc.args || {}) as Record<string, any>
              });
              roundParts.push({ functionCall: { name: fc.name, args: fc.args || {} } });
            }
          }
        }

        const delta = chunk.text || '';
        if (delta) {
          roundText += delta;
          fullReply += delta;
          emit({ type: 'chunk', delta });
        }

        const finishReason = String((chunk as any)?.candidates?.[0]?.finishReason || '');
        if (/SAFETY|PROHIBITED|RECITATION|MAX_TOKENS/i.test(finishReason)) {
          recordClassifiedInterruption({
            conversationOrTaskId: session.sessionId,
            operationUnderway: `Gemini stream round ${round + 1} (${modelToUse})`,
            requestSegment: prompt,
            precedingAgentAction: `Executed ${turnToolInvocations.length} prior tool calls`,
            returnedMessage: `finishReason: ${finishReason}`,
            interruptionScope: 'GENERATION',
            resumedAfterward: false
          });
        }
      }

      if (roundText) {
        roundParts.unshift({ text: roundText });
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
            name: call.name,
            response: { output: execRes.result }
          }
        });
      }

      contents.push({ role: 'user', parts: functionResponseParts });
    }

    const finalText = fullReply.trim() || 'Chief Engineer completed tool analysis.';
    const assistantMsg: AiDeveloperMessage = {
      id: `msg-${Date.now().toString(36)}-a`,
      role: 'assistant',
      content: finalText,
      modelId: modelToUse,
      timestamp: new Date().toISOString(),
      toolInvocations: turnToolInvocations,
      proposalIds: turnProposalIds.length > 0 ? turnProposalIds : undefined,
      usage: usageMeta
    };
    session.messages.push(assistantMsg);
    upsertSession(session);

    recordOtelEvent({
      name: 'sef.ai_developer.turn_completed',
      attribution: {
        operator: 'operator:root-admin',
        agent: 'gemini-chief-engineer',
        machine: 'machine:control-plane',
        runtimeIncarnation: `inc-${process.pid}`,
        mission: session.sessionId,
        workspace: process.cwd(),
        permissionGrant: `AUTONOMY_${autonomy.mode}`
      },
      attributes: {
        modelId: modelToUse,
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
    emit({ type: 'done', reply: finalText, sessionId: session.sessionId, modelId: modelToUse });
    return { session, reply: finalText, toolInvocations: turnToolInvocations };
  } catch (err: any) {
    const safeErr = sanitizeProviderError(err?.message || String(err));
    const errMsgText = `Gemini API request failed (${modelToUse}): ${safeErr}`;
    const errMsg: AiDeveloperMessage = {
      id: `msg-${Date.now().toString(36)}-err`,
      role: 'error',
      content: errMsgText,
      modelId: modelToUse,
      errorCode: err?.status ? `HTTP_${err.status}` : 'GEMINI_API_ERROR',
      timestamp: new Date().toISOString(),
      toolInvocations: turnToolInvocations
    };
    session.messages.push(errMsg);
    upsertSession(session);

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
        operator: 'operator:root-admin',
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
    return { session, reply: errMsgText, toolInvocations: turnToolInvocations, error: errMsgText };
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
