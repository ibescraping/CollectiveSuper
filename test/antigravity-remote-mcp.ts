import assert from 'node:assert/strict';
import {
  ANTIGRAVITY_MCP_TOOLS,
  handleAntigravityMcpRpc,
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
