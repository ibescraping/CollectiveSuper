import assert from 'node:assert/strict';
import { LocalOllamaAdapter } from '../src/server/providerAdapters.ts';

async function main(): Promise<void> {
  const originalFetch = globalThis.fetch;
  const originalEndpoint = process.env.OLLAMA_BASE_URL;
  const originalRemoteOptIn = process.env.OLLAMA_ALLOW_REMOTE;
  process.env.OLLAMA_BASE_URL = 'http://127.0.0.1:11434';

  const calls: Array<{ url: string; init?: RequestInit }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.endsWith('/api/tags')) {
      return new Response(JSON.stringify({
        models: [
          { name: 'qwen2.5:1.5b', details: { family: 'qwen2', parameter_size: '1.5B' } },
          { name: 'deepseek-r1:1.5b', details: { family: 'deepseek2', parameter_size: '1.5B' } }
        ]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.endsWith('/api/chat')) {
      const payload = String(init?.body || '');
      const parsed = JSON.parse(payload);
      assert.equal(parsed.stream, true);
      assert.equal(parsed.model, 'qwen2.5:1.5b');
      assert.deepEqual(parsed.messages, [
        { role: 'system', content: 'Be concise.' },
        { role: 'user', content: 'Say hello.' }
      ]);
      return new Response([
        JSON.stringify({ message: { role: 'assistant', content: 'Hello' }, done: false }),
        JSON.stringify({ message: { role: 'assistant', content: ' there.' }, done: false }),
        JSON.stringify({ message: {}, done: true, prompt_eval_count: 8, eval_count: 3 })
      ].join('\n') + '\n', {
        status: 200,
        headers: { 'Content-Type': 'application/x-ndjson' }
      });
    }
    return new Response('unexpected route', { status: 404 });
  }) as typeof fetch;

  try {
    const adapter = new LocalOllamaAdapter();
    const health = await adapter.probeHealth();
    assert.equal(health.status, 'operational');
    assert.equal(health.modelsCount, 2);
    assert.equal(adapter.listSupportedModels()[0].modelId, 'qwen2.5:1.5b');
    assert.equal(adapter.listSupportedModels()[1].modelId, 'deepseek-r1:1.5b');

    const deltas: string[] = [];
    const result = await adapter.streamText(
      {
        providerId: 'local-ollama',
        modelId: 'qwen2.5:1.5b',
        prompt: 'Say hello.',
        systemInstruction: 'Be concise.',
        maxTokens: 256,
        temperature: 0.2
      },
      delta => deltas.push(delta),
      AbortSignal.timeout(5000)
    );

    assert.equal(result.ok, true);
    assert.equal(result.text, 'Hello there.');
    assert.deepEqual(deltas, ['Hello', ' there.']);
    assert.deepEqual(result.tokensUsed, { prompt: 8, completion: 3, total: 11 });
    assert.ok(calls.some(call => call.url.endsWith('/api/tags')));
    assert.ok(calls.some(call => call.url.endsWith('/api/chat')));
    console.log('[PASS] Ollama model discovery reports the models actually installed.');
    console.log('[PASS] Ollama streaming forwards incremental chunks and final usage metadata.');

    process.env.OLLAMA_BASE_URL = 'https://example.com:11434';
    delete process.env.OLLAMA_ALLOW_REMOTE;
    const remoteHttp = await new LocalOllamaAdapter().probeHealth();
    assert.equal(remoteHttp.status, 'unreachable');
    assert.match(remoteHttp.error || '', /restricted to literal loopback IP addresses/);
    process.env.OLLAMA_ALLOW_REMOTE = 'true';
    const remoteWithOptIn = await new LocalOllamaAdapter().probeHealth();
    assert.equal(remoteWithOptIn.status, 'unreachable');
    assert.match(remoteWithOptIn.error || '', /restricted to literal loopback IP addresses/);
    process.env.OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
    console.log('[PASS] The dedicated Ollama adapter remains loopback-only even when remote opt-in is set.');

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/chat')) return new Response('upstream unavailable', { status: 503 });
      return new Response(JSON.stringify({ models: [] }), { status: 200 });
    }) as typeof fetch;
    const failed = await new LocalOllamaAdapter().streamText(
      { providerId: 'local-ollama', prompt: 'test' },
      () => undefined,
      AbortSignal.timeout(5000)
    );
    assert.equal(failed.ok, false);
    assert.match(failed.error || '', /HTTP 503/);
    console.log('[PASS] Ollama upstream failures are returned as typed provider errors.');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalEndpoint === undefined) delete process.env.OLLAMA_BASE_URL;
    else process.env.OLLAMA_BASE_URL = originalEndpoint;
    if (originalRemoteOptIn === undefined) delete process.env.OLLAMA_ALLOW_REMOTE;
    else process.env.OLLAMA_ALLOW_REMOTE = originalRemoteOptIn;
  }
}

main().catch(error => {
  console.error('LOCAL OLLAMA STREAM TESTS FAILED:', error);
  process.exitCode = 1;
});
