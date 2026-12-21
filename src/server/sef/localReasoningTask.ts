export interface ValidatedLocalReasoningTask {
  taskExpiresAt: string;
  prompt: string;
  systemInstruction: string;
  modelId?: string;
  maxTokens: number;
  temperature: number;
}

export type LocalReasoningTaskValidation =
  | { ok: true; value: ValidatedLocalReasoningTask }
  | { ok: false; status: 400 | 410; code: string; error: string };

export function validateLocalReasoningTask(input: unknown, nowMs: number = Date.now()): LocalReasoningTaskValidation {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, status: 400, code: 'INVALID_REASONING_TASK', error: 'A local reasoning task object is required.' };
  }
  const body = input as Record<string, unknown>;
  const taskExpiresAt = typeof body.taskExpiresAt === 'string' ? body.taskExpiresAt : '';
  const expiry = Date.parse(taskExpiresAt);
  if (!Number.isFinite(expiry)) {
    return { ok: false, status: 400, code: 'TASK_EXPIRY_REQUIRED', error: 'Local reasoning tasks require a valid taskExpiresAt timestamp.' };
  }
  if (expiry <= nowMs) {
    return { ok: false, status: 410, code: 'TASK_EXPIRED', error: 'Local reasoning task expired before worker acceptance.' };
  }
  if (expiry > nowMs + 10 * 60 * 1000) {
    return { ok: false, status: 400, code: 'TASK_EXPIRY_TOO_FAR', error: 'Local reasoning task expiry may be at most ten minutes ahead.' };
  }

  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  const systemInstruction = typeof body.systemInstruction === 'string' ? body.systemInstruction : '';
  const rawModelId = typeof body.modelId === 'string' ? body.modelId.trim() : '';
  if (!prompt || prompt.length > 64000 || systemInstruction.length > 12000 ||
      (rawModelId && !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/.test(rawModelId))) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_REASONING_TASK',
      error: 'Prompt, system instruction, or model identifier exceeded its allowed format or size.'
    };
  }

  const maxTokensValue = Number(body.maxTokens);
  const temperatureValue = Number(body.temperature);
  return {
    ok: true,
    value: {
      taskExpiresAt,
      prompt,
      systemInstruction,
      ...(rawModelId ? { modelId: rawModelId } : {}),
      maxTokens: Number.isFinite(maxTokensValue) ? Math.max(16, Math.min(4096, Math.floor(maxTokensValue))) : 2048,
      temperature: Number.isFinite(temperatureValue) ? Math.max(0, Math.min(2, temperatureValue)) : 0.2
    }
  };
}
