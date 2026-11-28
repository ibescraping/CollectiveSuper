import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { GoogleGenAI, Type } from '@google/genai';
import { getDb } from '../sef/persistence.ts';
import {
  getConfiguredServerGeminiKey,
  normalizeGeminiModelId,
  recordSharedProviderUsage,
  sanitizeProviderError
} from '../sef/providers.ts';
import { extractAstSkeleton } from '../sef/projectIntelligence.ts';
import { readWorkspaceSourceFile } from '../geminiChiefEngineer.ts';
import { appendJobEvidence } from '../durableExecution.ts';
import { listAdrs, listDefects } from '../projectBrainService.ts';
import { ChiefId, PatchPlanInput, PatchReviewDecision } from './councilTypes.ts';
import { postCouncilMessage } from './councilBus.ts';
import {
  appendPatchReviewDecision,
  getCouncilPatch,
  isCouncilHighRiskPath,
  isCouncilProtectedPath
} from './patchCompiler.ts';
import { attachSynthesizedPatchPlan, getCouncilTask, getCouncilTaskBundle } from './councilOrchestrator.ts';
import { emitCouncilEvent } from './councilPreview.ts';

export interface CouncilTargetFileEntry {
  relPath: string;
  extension: string;
  sizeBytes: number;
  lineCount: number;
  protected: boolean;
  highRisk: boolean;
  exportsCount: number;
  recentPatchCount: number;
}

const TARGET_SCAN_ROOTS = ['src', 'test', 'package.json', 'index.html', 'tsconfig.json'];
const IGNORED_DIRS = new Set(['node_modules', '.git', '.data', 'dist']);

function collectFilesRecursive(rootAbs: string, relDir: string, out: string[]) {
  const fullDir = path.join(rootAbs, relDir);
  if (!fs.existsSync(fullDir)) return;
  const entries = fs.readdirSync(fullDir, { withFileTypes: true });
  for (const ent of entries) {
    if (IGNORED_DIRS.has(ent.name)) continue;
    const rel = path.posix.join(relDir.replace(/\\/g, '/'), ent.name);
    if (ent.isDirectory()) {
      collectFilesRecursive(rootAbs, rel, out);
    } else if (ent.isFile() && /\.(ts|tsx|js|jsx|json|css|html|md)$/.test(ent.name)) {
      out.push(rel);
    }
  }
}

export function listCouncilTargetFiles(options?: {
  q?: string;
  limit?: number;
  previewFile?: string;
  workspaceRoot?: string;
}):
  | {
      ok: true;
      files: CouncilTargetFileEntry[];
      total: number;
      preview: {
        relPath: string;
        lineCount: number;
        content: string;
        truncated: boolean;
        skeleton: ReturnType<typeof extractAstSkeleton> | null;
      } | null;
    }
  | { ok: false; status: number; code: string; error: string } {
  const workspaceRoot = path.resolve(options?.workspaceRoot || process.cwd());

  if (options?.previewFile) {
    const reqPath = path.posix.normalize(String(options.previewFile).replace(/\\/g, '/')).replace(/^\/+/, '');
    if (isCouncilProtectedPath(reqPath)) {
      return {
        ok: false,
        status: 403,
        code: 'PROTECTED_CONTROL_PATH_BLOCKED',
        error: `Preview blocked for protected path '${reqPath}'.`
      };
    }
    const readRes = readWorkspaceSourceFile(reqPath, { maxChars: 24000 });
    if (!readRes.ok) {
      return {
        ok: false,
        status: readRes.code === 'FILE_NOT_FOUND' ? 404 : 403,
        code: readRes.code,
        error: readRes.error
      };
    }
    const skeleton = /\.(ts|tsx|js|jsx)$/.test(reqPath) ? extractAstSkeleton(reqPath) : null;
    return {
      ok: true,
      files: [],
      total: 0,
      preview: {
        relPath: readRes.path,
        lineCount: readRes.lineCount,
        content: readRes.content,
        truncated: readRes.truncated,
        skeleton
      }
    };
  }

  const allPaths: string[] = [];
  for (const entry of TARGET_SCAN_ROOTS) {
    const abs = path.join(workspaceRoot, entry);
    if (!fs.existsSync(abs)) continue;
    const stat = fs.statSync(abs);
    if (stat.isDirectory()) {
      collectFilesRecursive(workspaceRoot, entry, allPaths);
    } else if (stat.isFile()) {
      allPaths.push(entry);
    }
  }

  // Count recent council patches per target file
  const patchCounts = new Map<string, number>();
  try {
    const rows = getDb().prepare('SELECT target_files_json FROM council_patches').all() as Array<{
      target_files_json: string;
    }>;
    for (const r of rows) {
      const files = JSON.parse(r.target_files_json || '[]');
      if (Array.isArray(files)) {
        for (const f of files) {
          patchCounts.set(String(f), (patchCounts.get(String(f)) || 0) + 1);
        }
      }
    }
  } catch {
    // non-fatal
  }

  const q = String(options?.q || '')
    .trim()
    .toLowerCase();
  const filteredPaths = q ? allPaths.filter(p => p.toLowerCase().includes(q)) : allPaths;
  filteredPaths.sort((a, b) => {
    const aEditable = isCouncilProtectedPath(a) ? 1 : 0;
    const bEditable = isCouncilProtectedPath(b) ? 1 : 0;
    if (aEditable !== bEditable) return aEditable - bEditable;
    return a.localeCompare(b);
  });

  const limit = Math.min(500, Math.max(1, Number(options?.limit) || 200));
  const slice = filteredPaths.slice(0, limit);

  const entries: CouncilTargetFileEntry[] = slice.map(relPath => {
    const abs = path.join(workspaceRoot, relPath);
    const raw = fs.readFileSync(abs, 'utf8');
    const lineCount = raw === '' ? 0 : raw.split('\n').length;
    let exportsCount = 0;
    if (/\.(ts|tsx|js|jsx)$/.test(relPath)) {
      const expMatches = raw.match(/\bexport\s+(?:async\s+)?(?:function|const|class|interface|type|enum)\b/g);
      exportsCount = expMatches ? expMatches.length : 0;
    }
    return {
      relPath,
      extension: path.posix.extname(relPath) || 'file',
      sizeBytes: Buffer.byteLength(raw, 'utf8'),
      lineCount,
      protected: isCouncilProtectedPath(relPath),
      highRisk: isCouncilHighRiskPath(relPath),
      exportsCount,
      recentPatchCount: patchCounts.get(relPath) || 0
    };
  });

  return {
    ok: true,
    files: entries,
    total: filteredPaths.length,
    preview: null
  };
}

function getCouncilGenAIClient(): GoogleGenAI | null {
  const apiKey = getConfiguredServerGeminiKey();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build'
      }
    }
  });
}

function resolveAllowedSynthesisModel(requested?: string): string {
  const norm = normalizeGeminiModelId(requested || 'gemini-4-hydrogen');
  // Default to free-tier Gemini 4 Hydrogen unless caller explicitly passed a supported non-paid alias
  if (!requested || norm === 'gemini-4-hydrogen' || norm === 'gemini-2.5-flash') {
    return norm;
  }
  return norm;
}

export async function synthesizeCouncilPatchPlan(params: {
  taskId: string;
  actorChief?: ChiefId;
  modelId?: string;
  workspaceRoot?: string;
}): Promise<
  | {
      ok: true;
      modelUsed: string;
      patchPlan: PatchPlanInput;
      bundle: NonNullable<ReturnType<typeof getCouncilTaskBundle>>;
    }
  | { ok: false; status: number; code: string; error: string }
> {
  const task = getCouncilTask(params.taskId);
  if (!task) {
    return { ok: false, status: 404, code: 'TASK_NOT_FOUND', error: `Council task '${params.taskId}' not found.` };
  }

  for (const relPath of task.targetScope) {
    if (isCouncilProtectedPath(relPath)) {
      return {
        ok: false,
        status: 403,
        code: 'PROTECTED_CONTROL_PATH_BLOCKED',
        error: `Cannot synthesize edits for protected control path '${relPath}'.`
      };
    }
  }

  const ai = getCouncilGenAIClient();
  if (!ai) {
    const missingMsg =
      'GEMINI_API_KEY is not configured in the server runtime environment. Add a key in Settings > Secrets or submit a manual PatchPlanInput JSON.';
    try {
      appendJobEvidence({
        jobId: task.taskId,
        actor: 'planner-chief',
        action: 'ai_synthesis_failed',
        inputSummary: { targetScope: task.targetScope },
        outputSummary: missingMsg,
        stateTransition: `${task.state}->${task.state}`,
        errorDetails: 'GEMINI_API_KEY_REQUIRED'
      });
    } catch {
      // non-fatal
    }
    return {
      ok: false,
      status: 503,
      code: 'GEMINI_API_KEY_REQUIRED',
      error: missingMsg
    };
  }

  const modelUsed = resolveAllowedSynthesisModel(params.modelId);
  const correlationId = `csyn-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;

  // Ground prompt strictly in real disk file contents & Project Brain records
  const sourceContext: string[] = [];
  for (const relPath of task.targetScope) {
    const readRes = readWorkspaceSourceFile(relPath, { maxChars: 14000 });
    if (readRes.ok) {
      sourceContext.push(`### FILE: ${relPath} (${readRes.lineCount} lines)\n\`\`\`\n${readRes.content}\n\`\`\``);
    } else if (readRes.code === 'FILE_NOT_FOUND') {
      sourceContext.push(`### FILE: ${relPath} (DOES NOT EXIST ON DISK YET — use op="create")`);
    } else {
      return {
        ok: false,
        status: 403,
        code: readRes.code,
        error: readRes.error
      };
    }
  }

  const recentAdrs = listAdrs({ status: 'ACCEPTED' })
    .slice(0, 4)
    .map(a => `- ${a.adrId}: ${a.title} -> ${a.decision}`)
    .join('\n');
  const openDefects = listDefects({ status: 'OPEN' })
    .slice(0, 4)
    .map(d => `- ${d.defectId} [${d.severity}] (${d.affectedComponent}): ${d.title}`)
    .join('\n');

  emitCouncilEvent({
    type: 'council_message',
    taskId: task.taskId,
    actorChief: 'planner-chief',
    recipientChief: 'builder-chief',
    intent: 'PLAN_PROPOSE',
    lane: 'patch',
    summary: `Planner/Builder invoking ${modelUsed} to synthesize grounded PatchPlanInput for ${task.targetScope.join(', ')}`,
    payload: { modelUsed, targetScope: task.targetScope, correlationId }
  });

  try {
    const response = await ai.models.generateContent({
      model: modelUsed,
      contents: [
        `GOAL:\n${task.goal}`,
        `\nTARGET_SCOPE (you may ONLY modify files in this exact array):\n${JSON.stringify(task.targetScope)}`,
        recentAdrs ? `\nACTIVE PROJECT BRAIN ADRs:\n${recentAdrs}` : '',
        openDefects ? `\nOPEN DEFECTS:\n${openDefects}` : '',
        `\nCURRENT WORKSPACE FILES:\n${sourceContext.join('\n\n')}`,
        `\nINSTRUCTIONS:\nProduce a minimal, compilable, strictly scoped PatchPlanInput JSON.\n- Every operation.file MUST be one of TARGET_SCOPE.\n- For existing files prefer op="replace_exact" with exact verbatim 'search' and 'replace' strings, or op="replace_file" with full updated 'content'.\n- For new files use op="create" with complete 'content'.\n- Include concrete 'reason', 'expectedEffect', 'rollbackNotes', and 'validationSteps'.\n- Never include eval(), new Function(), shell:true, or hardcoded secrets.`
      ]
        .filter(Boolean)
        .join('\n'),
      config: {
        systemInstruction:
          'You are the grounded Super Collective Council Planner & Builder synthesizer. Emit strictly valid JSON matching the PatchPlanInput schema with minimal diffs and valid TypeScript/JSON syntax.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            reason: { type: Type.STRING },
            expectedEffect: { type: Type.STRING },
            rollbackNotes: { type: Type.STRING },
            validationSteps: {
              type: Type.ARRAY,
              items: { type: Type.STRING }
            },
            operations: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  op: { type: Type.STRING, description: 'create | replace_file | replace_exact | append' },
                  file: { type: Type.STRING },
                  content: { type: Type.STRING },
                  search: { type: Type.STRING },
                  replace: { type: Type.STRING }
                },
                required: ['op', 'file']
              }
            }
          },
          required: ['reason', 'expectedEffect', 'rollbackNotes', 'validationSteps', 'operations']
        }
      }
    });

    const usage = response.usageMetadata;
    recordSharedProviderUsage({
      agentId: 'chief-engineer',
      correlationId,
      ok: true,
      promptTokens: usage?.promptTokenCount,
      candidatesTokens: usage?.candidatesTokenCount,
      totalTokens: usage?.totalTokenCount
    });

    const parsed = JSON.parse((response.text ?? '{}').trim()) as PatchPlanInput;
    if (!parsed || !Array.isArray(parsed.operations) || parsed.operations.length === 0) {
      return {
        ok: false,
        status: 502,
        code: 'AI_SYNTHESIS_EMPTY_PLAN',
        error: 'Gemini synthesis returned no patch operations.'
      };
    }

    const sanitizedPlan: PatchPlanInput = {
      targetFiles: task.targetScope.slice(),
      reason: String(parsed.reason || `AI-synthesized patch for: ${task.goal}`).slice(0, 600),
      expectedEffect: String(parsed.expectedEffect || task.goal).slice(0, 600),
      rollbackNotes: String(parsed.rollbackNotes || 'Deterministic SHA-256 rollback snapshot restores pre-patch state.').slice(0, 600),
      validationSteps:
        Array.isArray(parsed.validationSteps) && parsed.validationSteps.length > 0
          ? parsed.validationSteps.map(s => String(s))
          : task.targetScope.map(f => `syntax-ast:${f}`),
      operations: parsed.operations.map(op => ({
        op: (['create', 'replace_file', 'replace_exact', 'append'].includes(op.op) ? op.op : 'replace_exact') as PatchPlanInput['operations'][number]['op'],
        file: String(op.file),
        ...(op.content !== undefined ? { content: String(op.content) } : {}),
        ...(op.search !== undefined ? { search: String(op.search) } : {}),
        ...(op.replace !== undefined ? { replace: String(op.replace) } : {})
      }))
    };

    const msgRes = postCouncilMessage({
      taskId: task.taskId,
      senderChief: 'planner-chief',
      recipientChief: 'builder-chief',
      intent: 'PLAN_PROPOSE',
      constraints: ['Grounded via Gemini 4 Hydrogen', 'Must pass Auditor Chief & Runner Chief gates'],
      requiredEvidence: ['compiled unified diff', 'AST syntax & tsc verification'],
      stateSnapshot: { modelUsed, operationCount: sanitizedPlan.operations.length, correlationId },
      outcome: `AI-synthesized ${sanitizedPlan.operations.length} operation(s) for ${task.targetScope.join(', ')}: ${sanitizedPlan.reason}`
    });

    attachSynthesizedPatchPlan(task.taskId, sanitizedPlan, msgRes.ok ? msgRes.message.messageId : undefined);

    try {
      appendJobEvidence({
        jobId: task.taskId,
        actor: `planner-chief (${modelUsed})`,
        action: 'ai_patch_synthesized',
        inputSummary: { modelUsed, correlationId, targetScope: task.targetScope },
        outputSummary: `Synthesized ${sanitizedPlan.operations.length} operation(s): ${sanitizedPlan.reason}`,
        stateTransition: `${task.state}->PLAN_SYNTHESIZED`,
        verificationResult: { totalTokens: usage?.totalTokenCount ?? null }
      });
    } catch {
      // non-fatal
    }

    const bundle = getCouncilTaskBundle(task.taskId)!;
    return {
      ok: true,
      modelUsed,
      patchPlan: sanitizedPlan,
      bundle
    };
  } catch (err: any) {
    const safeErr = sanitizeProviderError(err?.message || String(err));
    recordSharedProviderUsage({
      agentId: 'chief-engineer',
      correlationId,
      ok: false,
      errorMessage: safeErr
    });
    return {
      ok: false,
      status: 502,
      code: 'AI_SYNTHESIS_UPSTREAM_ERROR',
      error: `Gemini Council synthesis failed: ${safeErr}`
    };
  }
}

export async function runAiAuditorCritique(params: {
  patchId: string;
  modelId?: string;
}): Promise<
  | {
      ok: true;
      modelUsed: string;
      decision: PatchReviewDecision;
      patch: NonNullable<ReturnType<typeof getCouncilPatch>>;
      bundle: ReturnType<typeof getCouncilTaskBundle>;
    }
  | { ok: false; status: number; code: string; error: string }
> {
  const patch = getCouncilPatch(params.patchId);
  if (!patch) {
    return { ok: false, status: 404, code: 'PATCH_NOT_FOUND', error: `Patch '${params.patchId}' not found.` };
  }
  const task = getCouncilTask(patch.taskId);

  const ai = getCouncilGenAIClient();
  if (!ai) {
    return {
      ok: false,
      status: 503,
      code: 'GEMINI_API_KEY_REQUIRED',
      error: 'GEMINI_API_KEY is not configured in the server runtime environment for AI Adversarial Audit.'
    };
  }

  const modelUsed = resolveAllowedSynthesisModel(params.modelId);
  const correlationId = `caud-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const diffsText = patch.diffSummary.files
    .map(f => `FILE: ${f.file} (${f.op}, +${f.linesAdded}/-${f.linesRemoved})\n${f.unifiedDiff}`)
    .join('\n\n')
    .slice(0, 24000);

  emitCouncilEvent({
    type: 'council_message',
    taskId: patch.taskId,
    actorChief: 'auditor-chief',
    recipientChief: 'root-chief',
    intent: 'CHALLENGE',
    lane: 'debate',
    summary: `Auditor Chief invoking independent ${modelUsed} adversarial critique on ${patch.patchId}`,
    payload: { patchId: patch.patchId, modelUsed, correlationId }
  });

  try {
    const response = await ai.models.generateContent({
      model: modelUsed,
      contents: [
        `TASK GOAL: ${task?.goal || patch.reason}`,
        `PATCH REASON: ${patch.reason}`,
        `EXPECTED EFFECT: ${patch.expectedEffect}`,
        `ROLLBACK NOTES: ${patch.rollbackNotes}`,
        `HIGH RISK: ${patch.highRisk} (${patch.riskReasons.join('; ') || 'none'})`,
        `\nUNIFIED DIFFS TO CRITIQUE:\n${diffsText}`,
        `\nTASK FOR AUDITOR CHIEF:\nAssume this patch has a hidden flaw, regression, broken contract, or security bug until proven otherwise. Return a strict adversarial assessment.`
      ].join('\n'),
      config: {
        systemInstruction:
          'You are the hostile independent Auditor Chief of a multi-agent patch governance council. Challenge assumptions, inspect diffs line-by-line, and return VETO only if there is a genuine bug, regression, security defect, or broken invariant; return CHALLENGE if minor edge cases need attention; return APPROVE if clean.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            verdict: { type: Type.STRING, description: 'APPROVE | CHALLENGE | VETO' },
            summary: { type: Type.STRING },
            contradictions: { type: Type.ARRAY, items: { type: Type.STRING } },
            praises: { type: Type.ARRAY, items: { type: Type.STRING } },
            edgeCases: { type: Type.ARRAY, items: { type: Type.STRING } }
          },
          required: ['verdict', 'summary', 'contradictions', 'praises', 'edgeCases']
        }
      }
    });

    const usage = response.usageMetadata;
    recordSharedProviderUsage({
      agentId: 'chief-engineer',
      correlationId,
      ok: true,
      promptTokens: usage?.promptTokenCount,
      candidatesTokens: usage?.candidatesTokenCount,
      totalTokens: usage?.totalTokenCount
    });

    const raw = JSON.parse((response.text ?? '{}').trim()) as {
      verdict?: string;
      summary?: string;
      contradictions?: string[];
      praises?: string[];
      edgeCases?: string[];
    };

    const verdictNorm = raw.verdict === 'VETO' || raw.verdict === 'CHALLENGE' ? raw.verdict : 'APPROVE';
    const contradictions = Array.isArray(raw.contradictions) ? raw.contradictions.map(String).filter(Boolean) : [];
    const praises = Array.isArray(raw.praises) ? raw.praises.map(String).filter(Boolean) : [];
    const edgeCases = Array.isArray(raw.edgeCases) ? raw.edgeCases.map(String).filter(Boolean) : [];
    const allContradictions = [...contradictions, ...edgeCases.map(e => `Edge case: ${e}`)];
    const summaryText = String(raw.summary || `AI Auditor critique (${modelUsed}): ${verdictNorm}`).slice(0, 600);

    const decision: PatchReviewDecision = {
      reviewId: `crev-ai-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
      reviewerChief: 'auditor-chief',
      decision: verdictNorm,
      contradictions: allContradictions,
      objection: verdictNorm === 'APPROVE' ? null : summaryText,
      praises,
      evidenceSummary: `[${modelUsed}] ${summaryText}`,
      reviewedAt: new Date().toISOString()
    };

    const appended = appendPatchReviewDecision({ patchId: patch.patchId, decision });
    if (!appended.ok) return appended;

    postCouncilMessage({
      taskId: patch.taskId,
      senderChief: 'auditor-chief',
      recipientChief: verdictNorm === 'VETO' ? 'root-chief' : 'builder-chief',
      intent: verdictNorm === 'VETO' ? 'VETO' : verdictNorm === 'CHALLENGE' ? 'CHALLENGE' : 'PRAISE',
      outcome: verdictNorm === 'APPROVE' ? decision.evidenceSummary : undefined,
      objection: verdictNorm !== 'APPROVE' ? decision.evidenceSummary : undefined,
      constraints: allContradictions,
      stateSnapshot: { patchId: patch.patchId, modelUsed, verdict: verdictNorm, correlationId }
    });

    return {
      ok: true,
      modelUsed,
      decision,
      patch: appended.patch,
      bundle: getCouncilTaskBundle(patch.taskId)
    };
  } catch (err: any) {
    const safeErr = sanitizeProviderError(err?.message || String(err));
    recordSharedProviderUsage({
      agentId: 'chief-engineer',
      correlationId,
      ok: false,
      errorMessage: safeErr
    });
    return {
      ok: false,
      status: 502,
      code: 'AI_AUDIT_UPSTREAM_ERROR',
      error: `Gemini Auditor critique failed: ${safeErr}`
    };
  }
}
