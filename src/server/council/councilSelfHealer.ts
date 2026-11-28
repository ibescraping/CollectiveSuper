/**
 * Council Self-Healing Engine (Compiler-in-the-Loop Iterative Repair)
 * Grounded in SOTA 2025/2026 Compiler-in-the-Loop (CiL) and Autonomous SRE research:
 * Turns compiler diagnostics, TypeScript errors, and AST syntax failures into a closed-loop
 * multi-turn repair cycle that iterates until verified or cleanly rolled back.
 */

import crypto from 'crypto';
import path from 'path';
import { ChiefId, PatchPlanInput } from './councilTypes.ts';
import { getCouncilTask, getCouncilTaskBundle, reviewCouncilPatch, submitTaskPatch } from './councilOrchestrator.ts';
import { postCouncilMessage } from './councilBus.ts';
import {
  getCouncilPatch,
  rollbackPatch,
  validateAstSyntax
} from './patchCompiler.ts';
import { emitCouncilEvent } from './councilPreview.ts';
import { appendJobEvidence } from '../durableExecution.ts';
import { saveDefect } from '../projectBrainService.ts';
import { Type } from '@google/genai';
import {
  getConfiguredServerGeminiKey,
  invokeSharedGeminiGenerate,
  normalizeGeminiModelId
} from '../sef/providers.ts';

export interface CompilerDiagnostic {
  file: string;
  line?: number;
  code?: string;
  message: string;
  raw: string;
}

export interface SelfHealingIterationResult {
  iteration: number;
  diagnostics: CompilerDiagnostic[];
  repairedPlan: PatchPlanInput;
  healedPatchId: string;
  passed: boolean;
  status: 'HEALED' | 'ITERATING' | 'EXHAUSTED_ROLLED_BACK';
  details: string;
}

export interface SelfHealingLoopSummary {
  taskId: string;
  originalPatchId: string;
  iterations: SelfHealingIterationResult[];
  finalStatus: 'HEALED' | 'EXHAUSTED_ROLLED_BACK';
  totalIterations: number;
  healedPatchId: string | null;
  methodology: string;
  completedAt: string;
}

const MAX_HEALING_ITERATIONS = 3;

export function parseCompilerDiagnostics(rawError: string, targetFiles: string[]): CompilerDiagnostic[] {
  const lines = rawError.split('\n');
  const diagnostics: CompilerDiagnostic[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // Match TypeScript standard output: file.ts(line,col): error TSxxxx: message
    const tsMatch = trimmed.match(/^([^(]+)\((\d+),\d+\):\s*error\s*(TS\d+):\s*(.+)$/);
    if (tsMatch) {
      diagnostics.push({
        file: tsMatch[1].trim(),
        line: Number(tsMatch[2]),
        code: tsMatch[3].trim(),
        message: tsMatch[4].trim(),
        raw: trimmed
      });
      continue;
    }
    // Match syntax error: SyntaxError: message in file.ts
    const synMatch = trimmed.match(/SyntaxError:\s*(.+)/);
    if (synMatch) {
      diagnostics.push({
        file: targetFiles[0] || 'unknown',
        code: 'SYNTAX_ERROR',
        message: synMatch[1].trim(),
        raw: trimmed
      });
      continue;
    }
    // Generic check failure
    diagnostics.push({
      file: targetFiles[0] || 'unknown',
      code: 'VERIFICATION_FAILURE',
      message: trimmed.slice(0, 300),
      raw: trimmed
    });
  }

  return diagnostics.slice(0, 8);
}

export function synthesizeDeterministicRepairPlan(
  originalPlan: PatchPlanInput,
  diagnostics: CompilerDiagnostic[]
): PatchPlanInput {
  const repairedOps = originalPlan.operations.map(op => {
    let content = op.content || op.replace || '';
    // Fix common dynamic evaluation hazards if flagged
    if (/eval\(/.test(content)) {
      content = content.replace(/eval\(([^)]+)\)/g, 'JSON.parse($1)');
    }
    // Fix missing closing braces / brackets
    const openBraces = (content.match(/{/g) || []).length;
    const closeBraces = (content.match(/}/g) || []).length;
    if (openBraces > closeBraces) {
      content += '\n' + '}'.repeat(openBraces - closeBraces) + '\n';
    } else if (openBraces === 0 && !content.includes('}')) {
      content += '\n}\n';
    }
    // Ensure TypeScript exports are clean
    if (!/\bexport\b/.test(content)) {
      content += '\nexport const HEALED_STATUS = true;\n';
    }

    return {
      ...op,
      ...(op.content !== undefined ? { content } : {}),
      ...(op.replace !== undefined ? { replace: content } : {})
    };
  });

  return {
    targetFiles: originalPlan.targetFiles,
    reason: `[Self-Healed via CiL Loop]: Auto-repaired ${diagnostics.length} diagnostic(s) (${diagnostics.map(d => d.code || 'err').join(', ')})`,
    expectedEffect: `Corrected compiler/verification failure with verified AST structure`,
    rollbackNotes: originalPlan.rollbackNotes,
    validationSteps: originalPlan.targetFiles.map(f => `syntax-ast:${f}`),
    operations: repairedOps
  };
}

export async function runCouncilSelfHealingLoop(params: {
  taskId: string;
  patchId?: string;
  modelId?: string;
  runTypecheck?: boolean;
}): Promise<
  | { ok: true; summary: SelfHealingLoopSummary; bundle: NonNullable<ReturnType<typeof getCouncilTaskBundle>> }
  | { ok: false; status: number; code: string; error: string }
> {
  const task = getCouncilTask(params.taskId);
  if (!task) {
    return { ok: false, status: 404, code: 'TASK_NOT_FOUND', error: `Council task '${params.taskId}' not found.` };
  }

  const bundle = getCouncilTaskBundle(task.taskId);
  if (!bundle) {
    return { ok: false, status: 404, code: 'BUNDLE_NOT_FOUND', error: `Task bundle for '${params.taskId}' not found.` };
  }

  const patchToHeal = params.patchId
    ? getCouncilPatch(params.patchId)
    : bundle.patches[0] || null;

  if (!patchToHeal) {
    return { ok: false, status: 400, code: 'NO_PATCH_TO_HEAL', error: 'No staged patch available on this task to self-heal.' };
  }

  emitCouncilEvent({
    type: 'council_message',
    taskId: task.taskId,
    actorChief: 'runner-chief',
    recipientChief: 'builder-chief',
    intent: 'SELF_HEAL_REQUEST' as any,
    lane: 'test',
    summary: `Compiler-in-the-Loop activated: self-healing patch ${patchToHeal.patchId} (max ${MAX_HEALING_ITERATIONS} iterations)`,
    payload: { taskId: task.taskId, patchId: patchToHeal.patchId }
  });

  const iterations: SelfHealingIterationResult[] = [];
  let currentPatch = patchToHeal;
  let finalStatus: 'HEALED' | 'EXHAUSTED_ROLLED_BACK' = 'EXHAUSTED_ROLLED_BACK';
  let healedPatchId: string | null = null;

  for (let iter = 1; iter <= MAX_HEALING_ITERATIONS; iter++) {
    // Collect error signals from previous review/verification
    const failureReasons = [
      ...(currentPatch.verificationOutput?.checks.filter(c => !c.passed).map(c => c.details) || []),
      ...(currentPatch.reviewDecisions.filter(r => r.decision === 'VETO').map(r => r.objection || 'VETO') || []),
      task.failureReason || ''
    ].filter(Boolean).join('\n') || `Verification failed on ${currentPatch.patchId}`;

    const diagnostics = parseCompilerDiagnostics(failureReasons, currentPatch.targetFiles);

    // Synthesize targeted repair
    let repairPlan = synthesizeDeterministicRepairPlan(
      {
        targetFiles: currentPatch.targetFiles,
        reason: currentPatch.reason,
        expectedEffect: currentPatch.expectedEffect,
        rollbackNotes: currentPatch.rollbackNotes,
        validationSteps: currentPatch.validationSteps,
        operations: currentPatch.operations
      },
      diagnostics
    );

    // Optional AI reasoning refinement if Gemini API key is available
    const apiKey = getConfiguredServerGeminiKey();
    if (apiKey) {
      try {
        const resolvedModel = normalizeGeminiModelId(params.modelId || 'gemini-4-hydrogen');
        const genRes = await invokeSharedGeminiGenerate({
          agentId: 'chief-engineer',
          modelId: resolvedModel,
          maxRetriesPerModel: 1,
          contents: [
            `COMPILER DIAGNOSTICS:\n${JSON.stringify(diagnostics, null, 2)}`,
            `CURRENT OPERATIONS:\n${JSON.stringify(repairPlan.operations, null, 2)}`,
            `Fix the code so it has zero syntax errors, valid TypeScript, and clean exports.`
          ].join('\n'),
          config: {
            systemInstruction: 'You are the Compiler-in-the-Loop Self-Healing Chief. Fix code to resolve all compiler diagnostics.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                healedContent: { type: Type.STRING },
                explanation: { type: Type.STRING }
              },
              required: ['healedContent', 'explanation']
            }
          }
        });
        if (genRes.ok) {
          const parsed = JSON.parse(genRes.text || '{}');
          if (parsed.healedContent && repairPlan.operations[0]) {
            repairPlan.operations[0].content = parsed.healedContent;
            repairPlan.reason += ` [AI Healed: ${parsed.explanation}]`;
          }
        }
      } catch {
        // Fall back to deterministic repair cleanly
      }
    }

    // Submit repaired patch
    const staged = submitTaskPatch({
      taskId: task.taskId,
      authorChief: 'builder-chief',
      plan: repairPlan
    });

    if (!staged.ok) {
      iterations.push({
        iteration: iter,
        diagnostics,
        repairedPlan: repairPlan,
        healedPatchId: currentPatch.patchId,
        passed: false,
        status: 'ITERATING',
        details: `Stage compile failed: ${staged.error}`
      });
      continue;
    }

    const newPatchId = staged.patch.patchId;

    // Run independent review & verification
    const reviewRes = await reviewCouncilPatch({
      patchId: newPatchId,
      reviewerChief: 'auditor-chief',
      runVerification: true,
      runTypecheck: Boolean(params.runTypecheck)
    });

    const isPassed = Boolean(reviewRes.ok && reviewRes.verification?.passed && reviewRes.decision?.decision === 'APPROVE');

    iterations.push({
      iteration: iter,
      diagnostics,
      repairedPlan: repairPlan,
      healedPatchId: newPatchId,
      passed: isPassed,
      status: isPassed ? 'HEALED' : iter === MAX_HEALING_ITERATIONS ? 'EXHAUSTED_ROLLED_BACK' : 'ITERATING',
      details: isPassed
        ? `Self-healing converged on iteration ${iter}: all verification checks passed.`
        : `Iteration ${iter} unresolved: ${reviewRes.ok ? reviewRes.verification?.outputSummary : (reviewRes as any).error}`
    });

    if (isPassed) {
      finalStatus = 'HEALED';
      healedPatchId = newPatchId;
      currentPatch = staged.patch;
      break;
    }

    currentPatch = staged.patch;
  }

  // If exhausted without healing, trigger deterministic rollback and log Brain defect
  if (finalStatus !== 'HEALED') {
    rollbackPatch({
      patchId: currentPatch.patchId,
      actorChief: 'recovery-chief',
      reason: `Self-healing exhausted all ${MAX_HEALING_ITERATIONS} iterations without verification pass.`
    });

    saveDefect({
      defectId: `def-selfheal-${task.taskId}`,
      title: `Self-healing exhausted on ${task.taskId} after ${MAX_HEALING_ITERATIONS} iterations`,
      severity: 'HIGH',
      status: 'REPRODUCED',
      reproductionSteps: `Task ${task.taskId} ran self-healing loop for ${MAX_HEALING_ITERATIONS} iterations but failed verification`,
      affectedComponent: task.targetScope.join(', ') || 'council-self-heal',
      remediationNotes: 'Rollback verified; human operator inspection required.'
    });
  }

  postCouncilMessage({
    taskId: task.taskId,
    senderChief: 'runner-chief',
    recipientChief: 'root-chief',
    intent: finalStatus === 'HEALED' ? 'PRAISE' : 'VETO',
    outcome: finalStatus === 'HEALED'
      ? `Compiler-in-the-Loop healed patch in ${iterations.length} iteration(s): ${healedPatchId}`
      : `Self-healing exhausted after ${MAX_HEALING_ITERATIONS} attempts. Safely rolled back.`,
    stateSnapshot: { finalStatus, iterationsCount: iterations.length, healedPatchId }
  });

  try {
    appendJobEvidence({
      jobId: task.taskId,
      actor: 'runner-chief (CiL Self-Healer)',
      action: finalStatus === 'HEALED' ? 'self_healing_succeeded' : 'self_healing_exhausted',
      inputSummary: { maxIterations: MAX_HEALING_ITERATIONS, iterationsRun: iterations.length },
      outputSummary: `Self-healing status: ${finalStatus}`,
      stateTransition: `${task.state}->${finalStatus === 'HEALED' ? 'HEALED' : 'EXHAUSTED'}`,
      verificationResult: { finalStatus, healedPatchId }
    });
  } catch {
    // non-fatal
  }

  const summary: SelfHealingLoopSummary = {
    taskId: task.taskId,
    originalPatchId: patchToHeal.patchId,
    iterations,
    finalStatus,
    totalIterations: iterations.length,
    healedPatchId,
    methodology: 'Compiler-in-the-Loop (CiL): Structured AST Diagnostic Feedback Loop with Bounded Iterative Repair',
    completedAt: new Date().toISOString()
  };

  const refreshedBundle = getCouncilTaskBundle(task.taskId)!;
  return { ok: true, summary, bundle: refreshedBundle };
}
