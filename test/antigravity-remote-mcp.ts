import assert from 'node:assert/strict';
import {
  ANTIGRAVITY_MCP_TOOLS,
  handleAntigravityMcpRpc,
  isAllowedAntigravityMcpOrigin,
  formatAntigravityMcpParserError,
  type AntigravityMcpPrincipal
} from '../src/server/sef/antigravityRemoteMcp.ts';

const principal: AntigravityMcpPrincipal = {
  tenant: 'super-collective-default',
  principalId: 'external-agent:test-antigravity',
  capabilities: [
    'antigravity:big5:read',
    'antigravity:big5:accept',
    'antigravity:big5:progress',
    'antigravity:big5:result'
  ]
};

const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
const services = {
  callTool(name: string, args: Record<string, unknown>, actor: AntigravityMcpPrincipal) {
    assert.equal(actor.principalId, principal.principalId);
    calls.push({ name, args });
    return { ok: true, value: name, llmTokensUsed: 0 };
  }
};

const initialized = handleAntigravityMcpRpc({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } }
}, principal, services);
assert.equal((initialized?.result as Record<string, unknown>).protocolVersion, '2025-06-18');
console.log('[PASS] Antigravity MCP initializes with protocol 2025-06-18.');

const listed = handleAntigravityMcpRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, principal, services);
const tools = (listed?.result as { tools: Array<{ name: string }> }).tools;
assert.equal(tools.length, 5);
assert.deepEqual(tools.map(tool => tool.name), [
  'big5_get_task_inbox',
  'big5_accept_task',
  'big5_report_progress',
  'big5_submit_result',
  'big5_get_task_status'
]);
assert.equal(tools.some(tool => /shell|exec|command|filesystem|ssh/i.test(tool.name)), false);
console.log('[PASS] Antigravity only sees the five scoped BIG5 task tools.');

const readOnlyPrincipal: AntigravityMcpPrincipal = {
  ...principal,
  capabilities: ['antigravity:big5:read']
};
const readOnlyList = handleAntigravityMcpRpc(
  { jsonrpc: '2.0', id: 20, method: 'tools/list' },
  readOnlyPrincipal,
  services
);
const readOnlyTools = (readOnlyList?.result as { tools: Array<{ name: string }> }).tools;
assert.deepEqual(readOnlyTools.map(tool => tool.name), [
  'big5_get_task_inbox',
  'big5_get_task_status'
]);
console.log('[PASS] tools/list exposes only tools allowed by the principal capabilities.');

const called = handleAntigravityMcpRpc({
  jsonrpc: '2.0',
  id: 'call-1',
  method: 'tools/call',
  params: { name: 'big5_get_task_inbox', arguments: { limit: 4 } }
}, principal, services);
assert.equal(calls.length, 1);
assert.equal(calls[0].name, 'big5_get_task_inbox');
assert.equal(calls[0].args.limit, 4);
assert.equal((called?.result as Record<string, unknown>).isError, false);
console.log('[PASS] MCP tool calls preserve scoped principal and typed arguments.');

const deniedByScope = handleAntigravityMcpRpc({
  jsonrpc: '2.0',
  id: 'read-only-cannot-accept',
  method: 'tools/call',
  params: { name: 'big5_accept_task', arguments: { messageId: 'message-1' } }
}, readOnlyPrincipal, services);
assert.equal((deniedByScope?.error as Record<string, unknown>).code, -32003);
assert.equal(calls.length, 1);
console.log('[PASS] RPC handler rejects tool calls outside the principal capability set.');

const undeclaredField = handleAntigravityMcpRpc({
  jsonrpc: '2.0',
  id: 'extra-field',
  method: 'tools/call',
  params: { name: 'big5_get_task_inbox', arguments: { limit: 4, shell: true } }
}, principal, services);
assert.equal((undeclaredField?.error as Record<string, unknown>).code, -32602);
assert.equal(calls.length, 1);

const wrongType = handleAntigravityMcpRpc({
  jsonrpc: '2.0',
  id: 'wrong-type',
  method: 'tools/call',
  params: { name: 'big5_get_task_inbox', arguments: { limit: '4' } }
}, principal, services);
assert.equal((wrongType?.error as Record<string, unknown>).code, -32602);
assert.equal(calls.length, 1);

const outOfRange = handleAntigravityMcpRpc({
  jsonrpc: '2.0',
  id: 'out-of-range',
  method: 'tools/call',
  params: { name: 'big5_get_task_inbox', arguments: { limit: 21 } }
}, principal, services);
assert.equal((outOfRange?.error as Record<string, unknown>).code, -32602);
assert.equal(calls.length, 1);

const missingRequired = handleAntigravityMcpRpc({
  jsonrpc: '2.0',
  id: 'missing-required',
  method: 'tools/call',
  params: { name: 'big5_accept_task', arguments: {} }
}, principal, services);
assert.equal((missingRequired?.error as Record<string, unknown>).code, -32602);
assert.equal(calls.length, 1);

const invalidEnum = handleAntigravityMcpRpc({
  jsonrpc: '2.0',
  id: 'invalid-enum',
  method: 'tools/call',
  params: {
    name: 'big5_submit_result',
    arguments: {
      taskId: 'task-1',
      missionId: 'mission-1',
      leaseId: 'lease-1',
      fencingToken: 1,
      status: 'paused',
      resultText: 'test result'
    }
  }
}, principal, services);
assert.equal((invalidEnum?.error as Record<string, unknown>).code, -32602);
assert.equal(calls.length, 1);
console.log('[PASS] MCP dispatcher enforces required fields, types, bounds, enums, and additionalProperties.');

const notification = handleAntigravityMcpRpc({
  jsonrpc: '2.0',
  method: 'notifications/initialized'
}, principal, services);
assert.equal(notification, null);
console.log('[PASS] MCP initialization notifications return an empty HTTP notification response.');

const unsupported = handleAntigravityMcpRpc({
  jsonrpc: '2.0', id: 5, method: 'initialize', params: { protocolVersion: '1900-01-01' }
}, principal, services);
assert.equal((unsupported?.error as Record<string, unknown>).code, -32602);
const unknown = handleAntigravityMcpRpc({
  jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'run_shell', arguments: {} }
}, principal, services);
assert.equal((unknown?.error as Record<string, unknown>).code, -32602);
const missingId = handleAntigravityMcpRpc({
  jsonrpc: '2.0', method: 'tools/call', params: { name: 'big5_get_task_inbox', arguments: {} }
}, principal, services);
assert.equal((missingId?.error as Record<string, unknown>).code, -32600);
console.log('[PASS] Unsupported versions, unknown tools, and malformed requests are rejected.');

assert.equal(ANTIGRAVITY_MCP_TOOLS.every(tool => tool.inputSchema.additionalProperties === false), true);
console.log('[PASS] Every published tool schema rejects undeclared input fields.');


const invalidIds: unknown[] = [null, true, false, 1.5, Number.MAX_SAFE_INTEGER + 1, {}, []];
for (const invalidId of invalidIds) {
  const response = handleAntigravityMcpRpc({
    jsonrpc: '2.0',
    id: invalidId,
    method: 'ping'
  }, principal, services);
  assert.equal((response?.error as Record<string, unknown>).code, -32600);
  assert.equal(response?.id, null);
}
assert.equal(calls.length, 1);
console.log('[PASS] Antigravity RPC rejects null, boolean, fractional, unsafe, and structured request IDs.');

const notificationWithId = handleAntigravityMcpRpc({
  jsonrpc: '2.0',
  id: 'notification-id',
  method: 'notifications/initialized'
}, principal, services);
assert.equal((notificationWithId?.error as Record<string, unknown>).code, -32600);
const malformedParams: unknown[] = [[], 'params', 1, null];
for (const params of malformedParams) {
  const response = handleAntigravityMcpRpc({
    jsonrpc: '2.0',
    id: 'invalid-params',
    method: 'tools/list',
    params
  }, principal, services);
  assert.equal((response?.error as Record<string, unknown>).code, -32602);
}
const invalidToolName = handleAntigravityMcpRpc({
  jsonrpc: '2.0',
  id: 'invalid-tool-name',
  method: 'tools/call',
  params: { name: { toString: 'big5_get_task_inbox' }, arguments: {} }
}, principal, services);
assert.equal((invalidToolName?.error as Record<string, unknown>).code, -32602);
const undeclaredMethodParam = handleAntigravityMcpRpc({
  jsonrpc: '2.0',
  id: 'undeclared-method-param',
  method: 'tools/call',
  params: { name: 'big5_get_task_inbox', arguments: {}, shell: true }
}, principal, services);
assert.equal((undeclaredMethodParam?.error as Record<string, unknown>).code, -32602);
const invalidToolArguments = handleAntigravityMcpRpc({
  jsonrpc: '2.0',
  id: 'array-tool-arguments',
  method: 'tools/call',
  params: { name: 'big5_get_task_inbox', arguments: [] }
}, principal, services);
assert.equal((invalidToolArguments?.error as Record<string, unknown>).code, -32602);
const invalidListParam = handleAntigravityMcpRpc({
  jsonrpc: '2.0',
  id: 'unknown-list-param',
  method: 'tools/list',
  params: { unrecognized: true }
}, principal, services);
assert.equal((invalidListParam?.error as Record<string, unknown>).code, -32602);
assert.equal(calls.length, 1);
console.log('[PASS] Antigravity RPC validates request params and tool names before dispatch.');


const productionOriginPolicy = {
  NODE_ENV: 'production',
  APP_URL: 'https://control.example'
};
assert.equal(isAllowedAntigravityMcpOrigin(undefined, productionOriginPolicy), true);
assert.equal(isAllowedAntigravityMcpOrigin('https://control.example', productionOriginPolicy), true);
assert.equal(isAllowedAntigravityMcpOrigin('https://control.example.evil.test', productionOriginPolicy), false);
assert.equal(isAllowedAntigravityMcpOrigin('https://evil.example', productionOriginPolicy), false);
assert.equal(isAllowedAntigravityMcpOrigin('https://control.example:444', productionOriginPolicy), false);
assert.equal(isAllowedAntigravityMcpOrigin('https://control.example/', productionOriginPolicy), false);
assert.equal(isAllowedAntigravityMcpOrigin('null', productionOriginPolicy), false);
assert.equal(isAllowedAntigravityMcpOrigin('http://control.example', productionOriginPolicy), false);
assert.equal(isAllowedAntigravityMcpOrigin('https://user@control.example', productionOriginPolicy), false);
assert.equal(isAllowedAntigravityMcpOrigin('https://secondary.example', {
  NODE_ENV: 'production',
  MCP_ALLOWED_ORIGINS: 'https://control.example,https://secondary.example'
}), true);
assert.equal(isAllowedAntigravityMcpOrigin('https://secondary.example.evil.test', {
  NODE_ENV: 'production',
  MCP_ALLOWED_ORIGINS: 'https://secondary.example'
}), false);
assert.equal(isAllowedAntigravityMcpOrigin('http://localhost:3000', {
  NODE_ENV: 'development',
  PORT: '3000'
}), true);
assert.equal(isAllowedAntigravityMcpOrigin('http://127.0.0.1:5173', {
  NODE_ENV: 'development',
  PORT: '3000'
}), true);
assert.equal(isAllowedAntigravityMcpOrigin('http://evil.test:3000', {
  NODE_ENV: 'development',
  PORT: '3000'
}), false);
console.log('[PASS] Antigravity MCP browser origins are restricted to the configured application or loopback development origins.');


const malformedBody = formatAntigravityMcpParserError({ type: 'entity.parse.failed' });
assert.equal(malformedBody.httpStatus, 400);
assert.equal((malformedBody.response.error as Record<string, unknown>).code, -32700);
assert.equal((malformedBody.response.error as Record<string, unknown>).message, 'Parse error.');
const oversizedBody = formatAntigravityMcpParserError({ type: 'entity.too.large' });
assert.equal(oversizedBody.httpStatus, 413);
assert.equal((oversizedBody.response.error as Record<string, unknown>).code, -32600);
assert.match(String((oversizedBody.response.error as Record<string, unknown>).message), /256 KiB/);
const unsupportedEncoding = formatAntigravityMcpParserError({ type: 'encoding.unsupported' });
assert.equal(unsupportedEncoding.httpStatus, 415);
assert.equal((unsupportedEncoding.response.error as Record<string, unknown>).code, -32600);
const unknownParserFailure = formatAntigravityMcpParserError(new Error('sensitive parser internals'));
assert.equal(unknownParserFailure.httpStatus, 400);
assert.equal((unknownParserFailure.response.error as Record<string, unknown>).message, 'Invalid MCP request body.');
assert.equal(JSON.stringify(unknownParserFailure).includes('sensitive parser internals'), false);
console.log('[PASS] Antigravity MCP body-parser failures map to bounded JSON-RPC errors without leaking parser details.');


const exactScopeCases = [
  {
    scope: 'antigravity:big5:read',
    visible: ['big5_get_task_inbox', 'big5_get_task_status']
  },
  {
    scope: 'antigravity:big5:accept',
    visible: ['big5_accept_task']
  },
  {
    scope: 'antigravity:big5:progress',
    visible: ['big5_report_progress']
  },
  {
    scope: 'antigravity:big5:result',
    visible: ['big5_submit_result']
  }
] as const;
const validCallArguments: Record<string, Record<string, unknown>> = {
  big5_get_task_inbox: { limit: 4 },
  big5_get_task_status: { missionId: 'mission-scope-test' },
  big5_accept_task: { messageId: 'message-scope-test' },
  big5_report_progress: {
    taskId: 'task-scope-test',
    missionId: 'mission-scope-test',
    leaseId: 'lease-scope-test',
    fencingToken: 1,
    progressPct: 40,
    note: 'Synthetic scope regression test.'
  },
  big5_submit_result: {
    taskId: 'task-scope-test',
    missionId: 'mission-scope-test',
    leaseId: 'lease-scope-test',
    fencingToken: 1,
    status: 'completed',
    resultText: 'Synthetic scoped result.'
  }
};
const allToolNames = ANTIGRAVITY_MCP_TOOLS.map(tool => tool.name);
for (const scopeCase of exactScopeCases) {
  const scopedPrincipal: AntigravityMcpPrincipal = {
    ...principal,
    capabilities: [scopeCase.scope]
  };
  const listResponse = handleAntigravityMcpRpc({
    jsonrpc: '2.0',
    id: 'scope-list-' + scopeCase.scope,
    method: 'tools/list'
  }, scopedPrincipal, services);
  const exposedNames = (listResponse?.result as { tools: Array<{ name: string }> }).tools.map(tool => tool.name);
  assert.deepEqual(exposedNames, scopeCase.visible);

  for (const toolName of allToolNames) {
    const callCountBefore: number = calls.length;
    const response = handleAntigravityMcpRpc({
      jsonrpc: '2.0',
      id: 'scope-call-' + scopeCase.scope + '-' + toolName,
      method: 'tools/call',
      params: { name: toolName, arguments: validCallArguments[toolName] }
    }, scopedPrincipal, services);
    if ((scopeCase.visible as readonly string[]).includes(toolName)) {
      assert.equal((response?.result as Record<string, unknown>).isError, false);
      assert.equal(calls.length, callCountBefore + 1);
      assert.equal(calls[calls.length - 1].name, toolName);
    } else {
      assert.equal((response?.error as Record<string, unknown>).code, -32003);
      assert.equal(calls.length, callCountBefore);
    }
  }
}
console.log('[PASS] Every Antigravity capability exposes and executes only its exact tool set.');

for (const unrelatedScope of [
  'antigravity:big5:read:admin',
  'antigravity:big5:*',
  'big5:read',
  'operator-admin'
]) {
  const unrelatedPrincipal: AntigravityMcpPrincipal = {
    ...principal,
    capabilities: [unrelatedScope]
  };
  const listing = handleAntigravityMcpRpc({
    jsonrpc: '2.0',
    id: 'unrelated-list-' + unrelatedScope,
    method: 'tools/list'
  }, unrelatedPrincipal, services);
  assert.deepEqual((listing?.result as { tools: Array<{ name: string }> }).tools, []);
  const denied = handleAntigravityMcpRpc({
    jsonrpc: '2.0',
    id: 'unrelated-call-' + unrelatedScope,
    method: 'tools/call',
    params: { name: 'big5_get_task_inbox', arguments: {} }
  }, unrelatedPrincipal, services);
  assert.equal((denied?.error as Record<string, unknown>).code, -32003);
}
console.log('[PASS] Prefix, wildcard-like, and unrelated capabilities never imply Antigravity tool access.');
