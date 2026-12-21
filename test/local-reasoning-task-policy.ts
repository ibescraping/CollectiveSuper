import assert from 'node:assert/strict';
import { validateLocalReasoningTask } from '../src/server/sef/localReasoningTask.ts';

const now = Date.parse('2026-12-21T00:00:00.000Z');
const base = {
  taskExpiresAt: '2026-12-21T00:08:00.000Z',
  prompt: '  summarize this test  ',
  systemInstruction: 'Use concise language.',
  modelId: 'qwen2.5:1.5b',
  maxTokens: 9000,
  temperature: -1
};

function expectFailure(input: unknown, code: string, status: number): void {
  const result = validateLocalReasoningTask(input, now);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.code, code);
    assert.equal(result.status, status);
  }
}

const valid = validateLocalReasoningTask(base, now);
assert.equal(valid.ok, true);
if (valid.ok) {
  assert.equal(valid.value.prompt, 'summarize this test');
  assert.equal(valid.value.maxTokens, 4096);
  assert.equal(valid.value.temperature, 0);
  assert.equal(valid.value.modelId, 'qwen2.5:1.5b');
}
console.log('[PASS] Local reasoning task applies prompt trimming and bounded generation settings.');

expectFailure({ ...base, taskExpiresAt: undefined }, 'TASK_EXPIRY_REQUIRED', 400);
expectFailure({ ...base, taskExpiresAt: '2026-12-20T23:59:59.000Z' }, 'TASK_EXPIRED', 410);
expectFailure({ ...base, taskExpiresAt: '2026-12-21T00:11:00.000Z' }, 'TASK_EXPIRY_TOO_FAR', 400);
expectFailure({ ...base, prompt: '   ' }, 'INVALID_REASONING_TASK', 400);
expectFailure({ ...base, prompt: 'x'.repeat(64001) }, 'INVALID_REASONING_TASK', 400);
expectFailure({ ...base, systemInstruction: 'x'.repeat(12001) }, 'INVALID_REASONING_TASK', 400);
expectFailure({ ...base, modelId: '../../etc/passwd' }, 'INVALID_REASONING_TASK', 400);
console.log('[PASS] Expired, oversized, malformed, and excessively long tasks are rejected before worker acceptance.');
