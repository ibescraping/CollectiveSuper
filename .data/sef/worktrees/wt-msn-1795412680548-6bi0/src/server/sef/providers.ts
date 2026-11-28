import { GoogleGenAI } from '@google/genai';
import { readJsonStore, writeJsonStore } from './persistence.ts';
import { KnowledgePackage, ModelRegistryEntry } from './types.ts';

const MODELS_FILE = 'model-registry.json';
const KNOWLEDGE_FILE = 'knowledge-exchange.json';

function defaultModels(): ModelRegistryEntry[] {
  const localEndpoint = process.env.LOCAL_LLM_BASE_URL || process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434';
  const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY);

  return [
    {
      modelId: 'gemini-4-hydrogen',
      provider: 'google-genai',
      displayName: 'Gemini 4 Hydrogen',
      lifecycleState: hasGeminiKey ? 'authenticated' : 'configured',
      modalities: ['text', 'code', 'tools'],
      contextWindow: 1000000,
      supportsTools: true,
      supportsStreaming: true,
      costPer1MTokensUsd: 0.15,
      rateLimitRpm: 1000,
      reliabilityScore: 0.99,
      lastHealthCheckAt: null,
      lastError: hasGeminiKey ? null : 'GEMINI_API_KEY not configured in runtime environment'
    },
    {
      modelId: 'gemini-4-neon',
      provider: 'google-genai',
      displayName: 'Gemini 4 Neon',
      lifecycleState: hasGeminiKey ? 'authenticated' : 'supported',
      modalities: ['text', 'code', 'deep-reasoning', 'tools'],
      contextWindow: 1000000,
      supportsTools: true,
      supportsStreaming: true,
      costPer1MTokensUsd: 1.25,
      rateLimitRpm: 360,
      reliabilityScore: 0.99,
      lastHealthCheckAt: null,
      lastError: hasGeminiKey ? null : 'GEMINI_API_KEY not configured in runtime environment'
    },
    {
      modelId: 'local-openai-compatible',
      provider: 'openai-compatible-local',
      displayName: 'Local OpenAI-Compatible Inference Endpoint (Ollama / llama.cpp)',
      lifecycleState: process.env.LOCAL_LLM_BASE_URL || process.env.OLLAMA_BASE_URL ? 'configured' : 'discovered',
      modalities: ['text', 'code'],
      contextWindow: 32768,
      supportsTools: false,
      supportsStreaming: true,
      costPer1MTokensUsd: 0,
      rateLimitRpm: null,
      reliabilityScore: 0.85,
      lastHealthCheckAt: null,
      lastError: null,
      endpointUrl: localEndpoint
    },
    {
      modelId: 'deterministic-big5-coordinator',
      provider: 'deterministic-big5',
      displayName: 'Deterministic BIG5 & AST Control Plane Engine (Zero-LLM-Token)',
      lifecycleState: 'operational',
      modalities: ['control-plane', 'ast', 'ed25519-verification'],
      contextWindow: 0,
      supportsTools: true,
      supportsStreaming: false,
      costPer1MTokensUsd: 0,
      rateLimitRpm: null,
      reliabilityScore: 1.0,
      lastHealthCheckAt: new Date().toISOString(),
      lastError: null
    }
  ];
}

export function listModels(): ModelRegistryEntry[] {
  const saved = readJsonStore<ModelRegistryEntry[]>(MODELS_FILE, []);
  if (saved.length === 0) {
    const initial = defaultModels();
    writeJsonStore(MODELS_FILE, initial);
    return initial;
  }
  return saved;
}

export function registerCustomModel(entry: Partial<ModelRegistryEntry> & { modelId: string; provider: ModelRegistryEntry['provider']; displayName: string }): ModelRegistryEntry {
  const models = listModels();
  const idx = models.findIndex(m => m.modelId === entry.modelId);
  const full: ModelRegistryEntry = {
    modelId: entry.modelId,
    provider: entry.provider,
    displayName: entry.displayName,
    lifecycleState: entry.lifecycleState || 'configured',
    modalities: entry.modalities || ['text'],
    contextWindow: entry.contextWindow || 32768,
    supportsTools: Boolean(entry.supportsTools),
    supportsStreaming: Boolean(entry.supportsStreaming),
    costPer1MTokensUsd: entry.costPer1MTokensUsd ?? null,
    rateLimitRpm: entry.rateLimitRpm ?? null,
    reliabilityScore: entry.reliabilityScore ?? 0.9,
    lastHealthCheckAt: null,
    lastError: null,
    endpointUrl: entry.endpointUrl
  };
  if (idx >= 0) models[idx] = full;
  else models.push(full);
  writeJsonStore(MODELS_FILE, models);
  return full;
}

/**
 * Probe a model adapter genuinely without ever faking availability or operational state.
 */
export async function probeModelHealth(modelId: string): Promise<ModelRegistryEntry> {
  const models = listModels();
  const idx = models.findIndex(m => m.modelId === modelId);
  if (idx === -1) {
    throw new Error(`Model '${modelId}' not found in registry.`);
  }
  const model = models[idx];
  const now = new Date().toISOString();
  model.lastHealthCheckAt = now;

  if (model.provider === 'deterministic-big5') {
    model.lifecycleState = 'operational';
    model.lastError = null;
    writeJsonStore(MODELS_FILE, models);
    return model;
  }

  if (model.provider === 'google-genai') {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      model.lifecycleState = 'supported';
      model.lastError = 'GEMINI_API_KEY missing in server environment; cannot authenticate.';
      writeJsonStore(MODELS_FILE, models);
      return model;
    }
    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
      });
      const res = await ai.models.generateContent({
        model: model.modelId,
        contents: 'Reply with OK.'
      });
      if (res.text) {
        model.lifecycleState = 'operational';
        model.lastError = null;
      } else {
        model.lifecycleState = 'available';
        model.lastError = 'Empty text response during health probe.';
      }
    } catch (err: any) {
      model.lifecycleState = 'configured';
      model.lastError = err.message || 'Google GenAI probe failed';
    }
    writeJsonStore(MODELS_FILE, models);
    return model;
  }

  if (model.provider === 'openai-compatible-local') {
    const baseUrl = (model.endpointUrl || process.env.LOCAL_LLM_BASE_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');
    try {
      const res = await fetch(`${baseUrl}/v1/models`, { signal: AbortSignal.timeout(2500) });
      if (res.ok) {
        model.lifecycleState = 'operational';
        model.lastError = null;
      } else {
        model.lifecycleState = 'configured';
        model.lastError = `Endpoint ${baseUrl}/v1/models returned HTTP ${res.status}`;
      }
    } catch (err: any) {
      model.lifecycleState = 'configured';
      model.lastError = `Local inference endpoint unreachable (${baseUrl}): ${err.message}`;
    }
    writeJsonStore(MODELS_FILE, models);
    return model;
  }

  writeJsonStore(MODELS_FILE, models);
  return model;
}

/**
 * Invoke an authorized model adapter or deterministic engine cleanly.
 */
export async function invokeAuthorizedProvider(params: {
  modelId: string;
  prompt: string;
}): Promise<{ ok: true; modelId: string; provider: string; output: string; llmTokensUsed: number } | { ok: false; error: string }> {
  const models = listModels();
  const model = models.find(m => m.modelId === params.modelId);
  if (!model) return { ok: false, error: `Model '${params.modelId}' not registered.` };

  if (model.provider === 'deterministic-big5') {
    return {
      ok: true,
      modelId: model.modelId,
      provider: model.provider,
      output: `DETERMINISTIC_ACK: ${params.prompt}`,
      llmTokensUsed: 0
    };
  }

  if (model.provider === 'google-genai') {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return { ok: false, error: 'GEMINI_API_KEY not configured.' };
    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
      });
      const res = await ai.models.generateContent({
        model: model.modelId,
        contents: params.prompt
      });
      return {
        ok: true,
        modelId: model.modelId,
        provider: model.provider,
        output: res.text || '',
        llmTokensUsed: res.usageMetadata?.totalTokenCount || 0
      };
    } catch (err: any) {
      return { ok: false, error: err.message };
    }
  }

  if (model.provider === 'openai-compatible-local') {
    const baseUrl = (model.endpointUrl || process.env.LOCAL_LLM_BASE_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');
    try {
      const res = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: model.modelId,
          messages: [{ role: 'user', content: params.prompt }]
        }),
        signal: AbortSignal.timeout(15000)
      });
      if (!res.ok) return { ok: false, error: `HTTP ${res.status} from ${baseUrl}` };
      const data = await res.json();
      return {
        ok: true,
        modelId: model.modelId,
        provider: model.provider,
        output: data?.choices?.[0]?.message?.content || '',
        llmTokensUsed: data?.usage?.total_tokens || 0
      };
    } catch (err: any) {
      return { ok: false, error: err.message };
    }
  }

  return { ok: false, error: `Unsupported provider: ${model.provider}` };
}

/**
 * Intelligence Exchange: Verified & rights-cleared reusable knowledge packages.
 */
export function listKnowledgePackages(): KnowledgePackage[] {
  return readJsonStore<KnowledgePackage[]>(KNOWLEDGE_FILE, []);
}

export function publishKnowledgePackage(
  pkg: Omit<KnowledgePackage, 'packageId' | 'createdAt' | 'trusted'>
): KnowledgePackage {
  const list = listKnowledgePackages();
  const trusted =
    pkg.securityReviewStatus === 'PASSED' &&
    Boolean(pkg.license) &&
    Boolean(pkg.testEvidence) &&
    pkg.qualityScore >= 70;

  const full: KnowledgePackage = {
    ...pkg,
    packageId: `kpkg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    trusted,
    createdAt: new Date().toISOString()
  };
  list.push(full);
  writeJsonStore(KNOWLEDGE_FILE, list);
  return full;
}
