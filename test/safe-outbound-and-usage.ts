import assert from 'node:assert/strict';
import http from 'node:http';

import { safeOutboundRequest } from '../src/server/sef/safeOutboundHttp.ts';
import { validateSafeOutboundUrl } from '../src/server/sef/auth.ts';
import { getSharedProviderIntelligence, recordSharedProviderUsage } from '../src/server/sef/providers.ts';
import { LocalOllamaAdapter } from '../src/server/providerAdapters.ts';

async function startTestServer(): Promise<{ server: http.Server; port: number; requests: string[] }> {
  const requests: string[] = [];
  const server = http.createServer((request, response) => {
    requests.push(request.url || '/');
    if (request.url === '/redirect') {
      response.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
      response.end('redirect');
      return;
    }
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ ok: true, host: request.headers.host || '' }));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server did not bind to a TCP port.');
  return { server, port: address.port, requests };
}

async function main(): Promise<void> {
  const previousNodeEnv = process.env.NODE_ENV;
  const previousOllamaUrl = process.env.OLLAMA_BASE_URL;
  const previousLocalUrl = process.env.LOCAL_LLM_BASE_URL;
  const previousRemoteOptIn = process.env.OLLAMA_ALLOW_REMOTE;
  const originalFetch = globalThis.fetch;
  process.env.NODE_ENV = 'test';

  const { server, port, requests } = await startTestServer();
  try {
    assert.equal(validateSafeOutboundUrl('http://192.0.0.1/').ok, false);
    assert.equal(validateSafeOutboundUrl('http://192.88.99.1/').ok, false);
    assert.equal(validateSafeOutboundUrl('http://192.0.2.1/').ok, false);
    assert.equal(validateSafeOutboundUrl('http://[2001:db8::1]/').ok, false);
    assert.equal(validateSafeOutboundUrl('http://[2002::1]/').ok, false);
    assert.equal(validateSafeOutboundUrl('https://[2001:4860:4860::8888]/').ok, true);
    assert.equal(validateSafeOutboundUrl('http://127.0.0.1/', { allowLoopbackInDev: true }).ok, true);
    process.env.NODE_ENV = 'production';
    assert.equal(validateSafeOutboundUrl('http://127.0.0.1/', { allowLoopbackInDev: true }).ok, false);
    process.env.NODE_ENV = 'test';
    console.log('[PASS] Reserved/special-use IPv4 and IPv6 ranges are rejected; development loopback does not carry into production.');
    const rebinding = await safeOutboundRequest(`http://rebind.example:${port}/`, {
      resolveHost: async () => [{ address: '127.0.0.1', family: 4 }]
    });
    assert.equal(rebinding.ok, false);
    if (!rebinding.ok) assert.equal(rebinding.code, 'OUTBOUND_DNS_UNSAFE');
    assert.equal(requests.length, 0, 'A prohibited DNS answer must be rejected before socket creation.');
    console.log('[PASS] DNS rebinding to loopback is blocked before a connection is opened.');

    const loopbackOnlyRebinding = await safeOutboundRequest(`http://rebind.example:${port}/loopback-only`, {
      allowLoopbackOnly: true,
      resolveHost: async () => [{ address: '127.0.0.1', family: 4 }]
    });
    assert.equal(loopbackOnlyRebinding.ok, false);
    if (!loopbackOnlyRebinding.ok) {
      assert.equal(loopbackOnlyRebinding.code, 'OUTBOUND_LOOPBACK_EXCEPTION_INVALID');
    }
    console.log('[PASS] Loopback-only provider mode cannot be applied to an arbitrary DNS hostname.');

    const mixedAnswers = await safeOutboundRequest(`http://mixed.example:${port}/`, {
      resolveHost: async () => [
        { address: '1.1.1.1', family: 4 },
        { address: '127.0.0.1', family: 4 }
      ]
    });
    assert.equal(mixedAnswers.ok, false);
    if (!mixedAnswers.ok) assert.equal(mixedAnswers.code, 'OUTBOUND_DNS_UNSAFE');
    assert.equal(requests.length, 0, 'A mixed public/private DNS response must fail closed.');
    console.log('[PASS] Mixed public/private DNS answers fail closed.');

    const poisonedLocalhost = await safeOutboundRequest(`http://localhost:${port}/poisoned-localhost`, {
      allowLoopbackOnly: true,
      resolveHost: async () => [{ address: '1.1.1.1', family: 4 }]
    });
    assert.equal(poisonedLocalhost.ok, false);
    if (!poisonedLocalhost.ok) assert.equal(poisonedLocalhost.code, 'OUTBOUND_LOOPBACK_ANSWER_NOT_LOOPBACK');
    console.log('[PASS] Localhost DNS answers outside loopback are rejected.');

    const stalledDns = await safeOutboundRequest('https://dns-timeout.example/', {
      timeoutMs: 100,
      resolveHost: () => new Promise(() => undefined)
    });
    assert.equal(stalledDns.ok, false);
    if (!stalledDns.ok) assert.equal(stalledDns.code, 'OUTBOUND_DNS_FAILED');
    console.log('[PASS] DNS resolution is bounded by the outbound request timeout.');

    const pinned = await safeOutboundRequest(`http://trusted.example:${port}/pinned`, {
      allowLoopbackInDev: true,
      resolveHost: async () => [{ address: '127.0.0.1', family: 4 }]
    });
    assert.equal(pinned.ok, true);
    if (pinned.ok) {
      assert.equal(pinned.response.status, 200);
      const body = JSON.parse(pinned.response.body.toString('utf8')) as { host: string };
      assert.equal(body.host, `trusted.example:${port}`, 'The original Host header is preserved while the socket uses the pinned IP.');
    }
    console.log('[PASS] The HTTP socket uses the validated IP while retaining the original Host header.');

    const redirect = await safeOutboundRequest(`http://trusted.example:${port}/redirect`, {
      allowLoopbackInDev: true,
      resolveHost: async () => [{ address: '127.0.0.1', family: 4 }]
    });
    assert.equal(redirect.ok, false);
    if (!redirect.ok) assert.equal(redirect.code, 'OUTBOUND_REDIRECT_BLOCKED');
    assert.deepEqual(requests, ['/pinned', '/redirect'], 'Redirects must never trigger a second outbound request.');
    console.log('[PASS] Redirect responses are rejected and never followed.');

    assert.throws(() => recordSharedProviderUsage({
      agentId: 'chief-engineer',
      correlationId: 'usage-invalid-total-' + Date.now(),
      ok: true,
      promptTokens: 10,
      candidatesTokens: 2,
      totalTokens: 11
    }), /totalTokens must be at least/);
    const before = getSharedProviderIntelligence().perAgentUsage['chief-engineer'];
    const correlationId = `usage-idempotency-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    recordSharedProviderUsage({
      agentId: 'chief-engineer',
      correlationId,
      ok: true,
      promptTokens: 17,
      candidatesTokens: 5,
      totalTokens: 22
    });
    const afterFirst = getSharedProviderIntelligence().perAgentUsage['chief-engineer'];
    assert.equal(afterFirst.requestsTotal - before.requestsTotal, 1);
    assert.equal(afterFirst.requestsSucceeded - before.requestsSucceeded, 1);
    assert.equal(afterFirst.totalTokens - before.totalTokens, 22);

    recordSharedProviderUsage({
      agentId: 'chief-engineer',
      correlationId,
      ok: true,
      promptTokens: 170,
      candidatesTokens: 50,
      totalTokens: 220
    });
    recordSharedProviderUsage({
      agentId: 'chief-engineer',
      correlationId,
      ok: false,
      errorCode: '429_QUOTA_OR_RATE',
      error: 'duplicate outcome must not change accounting'
    });
    const afterDuplicates = getSharedProviderIntelligence().perAgentUsage['chief-engineer'];
    assert.equal(afterDuplicates.requestsTotal, afterFirst.requestsTotal);
    assert.equal(afterDuplicates.requestsSucceeded, afterFirst.requestsSucceeded);
    assert.equal(afterDuplicates.requestsFailed, afterFirst.requestsFailed);
    assert.equal(afterDuplicates.promptTokens, afterFirst.promptTokens);
    assert.equal(afterDuplicates.candidatesTokens, afterFirst.candidatesTokens);
    assert.equal(afterDuplicates.totalTokens, afterFirst.totalTokens);
    console.log('[PASS] Repeated success/failure callbacks with one correlation ID are counted exactly once.');

    process.env.OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
    delete process.env.LOCAL_LLM_BASE_URL;
    const beforeLocal = getSharedProviderIntelligence().perAgentUsage['chief-engineer'];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/chat')) {
        return new Response(JSON.stringify({
          message: { content: 'local result' },
          prompt_eval_count: 12,
          eval_count: 4
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.endsWith('/api/tags')) {
        return new Response(JSON.stringify({ models: [{ name: 'qwen2.5:1.5b' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response('unexpected URL', { status: 404 });
    }) as typeof fetch;
    const localResult = await new LocalOllamaAdapter().generateText({
      providerId: 'local-ollama',
      modelId: 'qwen2.5:1.5b',
      prompt: 'Run locally.'
    });
    assert.equal(localResult.ok, true);
    assert.deepEqual(localResult.tokensUsed, { prompt: 12, completion: 4, total: 16 });
    const afterLocal = getSharedProviderIntelligence().perAgentUsage['chief-engineer'];
    assert.equal(afterLocal.requestsTotal, beforeLocal.requestsTotal);
    assert.equal(afterLocal.totalTokens, beforeLocal.totalTokens);
    console.log('[PASS] Local Ollama token metadata does not change hosted-provider usage or billing counters.');
  } finally {
    globalThis.fetch = originalFetch;
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    if (previousOllamaUrl === undefined) delete process.env.OLLAMA_BASE_URL;
    else process.env.OLLAMA_BASE_URL = previousOllamaUrl;
    if (previousLocalUrl === undefined) delete process.env.LOCAL_LLM_BASE_URL;
    else process.env.LOCAL_LLM_BASE_URL = previousLocalUrl;
    if (previousRemoteOptIn === undefined) delete process.env.OLLAMA_ALLOW_REMOTE;
    else process.env.OLLAMA_ALLOW_REMOTE = previousRemoteOptIn;
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

main().catch(error => {
  console.error('SAFE OUTBOUND / USAGE ACCOUNTING TESTS FAILED:', error);
  process.exitCode = 1;
});
