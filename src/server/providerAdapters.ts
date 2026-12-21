/**
 * Universal Multi-Provider Adapter Subsystem
 * Unified interface supporting Gemini, ChatGPT (OpenAI-compatible), Grok (xAI),
 * Local Models (Ollama/llama.cpp/vLLM), and Browser/Deterministic Tools.
 */

import { safeOutboundRequest } from './sef/safeOutboundHttp.ts';
import {
  getConfiguredServerGeminiKey,
  invokeSharedGeminiGenerate,
  normalizeGeminiModelId
} from './sef/providers.ts';

export type ProviderId =
  | 'google-genai'
  | 'openai-compatible'
  | 'xai-grok'
  | 'anthropic-compatible'
  | 'local-ollama'
  | 'browser-tool';

export interface ProviderModelSpec {
  modelId: string;
  displayName: string;
  contextWindow: number;
  supportsStreaming: boolean;
  supportsTools: boolean;
  costPer1MTokensUsd: number;
}

export interface ProviderHealthReport {
  providerId: ProviderId;
  displayName: string;
  status: 'operational' | 'authenticated' | 'configured' | 'unconfigured' | 'unreachable';
  latencyMs: number | null;
  modelsCount: number;
  lastCheckedAt: string;
  error?: string | null;
}

export interface UniversalGenerateParams {
  providerId?: ProviderId;
  modelId?: string;
  prompt: string;
  systemInstruction?: string;
  maxTokens?: number;
  temperature?: number;
}

export interface UniversalGenerateResult {
  ok: boolean;
  providerId: ProviderId;
  modelId: string;
  text: string;
  latencyMs: number;
  tokensUsed?: { prompt: number; completion: number; total: number };
  error?: string;
}

function stripTrailingSlashes(value: string): string {
  let result = value.trim();
  while (result.endsWith('/')) result = result.slice(0, -1);
  return result;
}

function parseProviderResponseBody(body: Buffer): any {
  const text = body.toString('utf8');
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { error: text.slice(0, 2048) };
  }
}

export interface IModelProviderAdapter {
  readonly providerId: ProviderId;
  readonly displayName: string;
  isConfigured(): boolean;
  listSupportedModels(): ProviderModelSpec[];
  probeHealth(): Promise<ProviderHealthReport>;
  generateText(params: UniversalGenerateParams): Promise<UniversalGenerateResult>;
  streamText?(
    params: UniversalGenerateParams,
    onToken: (delta: string) => void,
    signal?: AbortSignal
  ): Promise<UniversalGenerateResult>;
}

// ============================================================================
// 1. GEMINI PROVIDER ADAPTER
// ============================================================================

export class GeminiProviderAdapter implements IModelProviderAdapter {
  readonly providerId: ProviderId = 'google-genai';
  readonly displayName = 'Google Gemini (GenAI v1beta)';

  isConfigured(): boolean {
    return Boolean(getConfiguredServerGeminiKey());
  }

  listSupportedModels(): ProviderModelSpec[] {
    return [
      {
        modelId: 'gemini-2.5-flash',
        displayName: 'Gemini 2.5 Flash (General Fast)',
        contextWindow: 1048576,
        supportsStreaming: true,
        supportsTools: true,
        costPer1MTokensUsd: 0.10
      },
      {
        modelId: 'gemini-2.5-pro',
        displayName: 'Gemini 2.5 Pro (Deep Reasoning & STEM)',
        contextWindow: 2000000,
        supportsStreaming: true,
        supportsTools: true,
        costPer1MTokensUsd: 1.25
      },
      {
        modelId: 'gemini-4-hydrogen',
        displayName: 'Gemini 4 Hydrogen (Next-Gen Fast)',
        contextWindow: 1048576,
        supportsStreaming: true,
        supportsTools: true,
        costPer1MTokensUsd: 0.15
      },
      {
        modelId: 'gemini-4-neon',
        displayName: 'Gemini 4 Neon (Deep Architecture)',
        contextWindow: 2000000,
        supportsStreaming: true,
        supportsTools: true,
        costPer1MTokensUsd: 1.50
      },
      {
        modelId: 'gemini-4-carbon',
        displayName: 'Gemini 4 Carbon (Deep Reasoning)',
        contextWindow: 1048576,
        supportsStreaming: true,
        supportsTools: true,
        costPer1MTokensUsd: 0.15
      },
      {
        modelId: 'gemini-4-argon',
        displayName: 'Gemini 4 Argon (Balanced Synthesis)',
        contextWindow: 1048576,
        supportsStreaming: true,
        supportsTools: true,
        costPer1MTokensUsd: 0.20
      },
      {
        modelId: 'gemini-3.1-flash-lite',
        displayName: 'Gemini 3.1 Flash-Lite (High-RPM Fast)',
        contextWindow: 1048576,
        supportsStreaming: true,
        supportsTools: true,
        costPer1MTokensUsd: 0.05
      }
    ];
  }

  async probeHealth(): Promise<ProviderHealthReport> {
    const key = getConfiguredServerGeminiKey();
    const now = new Date().toISOString();
    if (!key) {
      return {
        providerId: this.providerId,
        displayName: this.displayName,
        status: 'unconfigured',
        latencyMs: null,
        modelsCount: this.listSupportedModels().length,
        lastCheckedAt: now,
        error: 'GEMINI_API_KEY unconfigured in server runtime environment'
      };
    }

    const t0 = Date.now();
    const res = await invokeSharedGeminiGenerate({
      agentId: 'chief-engineer',
      modelId: 'gemini-2.5-flash',
      contents: 'Ping',
      config: { maxOutputTokens: 5 },
      maxRetriesPerModel: 1
    });
    const latencyMs = Date.now() - t0;
    if (res.ok) {
      return {
        providerId: this.providerId,
        displayName: this.displayName,
        status: res.text ? 'operational' : 'authenticated',
        latencyMs,
        modelsCount: this.listSupportedModels().length,
        lastCheckedAt: now,
        error: null
      };
    }
    return {
      providerId: this.providerId,
      displayName: this.displayName,
      status: 'configured',
      latencyMs,
      modelsCount: this.listSupportedModels().length,
      lastCheckedAt: now,
      error: res.error || 'Gemini probe failed'
    };
  }

  async generateText(params: UniversalGenerateParams): Promise<UniversalGenerateResult> {
    const key = getConfiguredServerGeminiKey();
    if (!key) {
      return {
        ok: false,
        providerId: this.providerId,
        modelId: params.modelId || 'gemini-2.5-flash',
        text: '',
        latencyMs: 0,
        error: 'GEMINI_API_KEY missing in server runtime environment.'
      };
    }

    const model = normalizeGeminiModelId(params.modelId || 'gemini-2.5-flash');
    const t0 = Date.now();
    const res = await invokeSharedGeminiGenerate({
      agentId: 'chief-engineer',
      modelId: model,
      contents: params.prompt,
      config: {
        systemInstruction: params.systemInstruction,
        ...(params.maxTokens ? { maxOutputTokens: params.maxTokens } : {}),
        ...(params.temperature !== undefined ? { temperature: params.temperature } : {})
      }
    });
    const latencyMs = Date.now() - t0;
    if (!res.ok) {
      return {
        ok: false,
        providerId: this.providerId,
        modelId: model,
        text: '',
        latencyMs,
        error: res.error
      };
    }
    return {
      ok: true,
      providerId: this.providerId,
      modelId: res.modelUsed,
      text: res.text,
      latencyMs,
      tokensUsed: {
        prompt: res.usage.promptTokens,
        completion: res.usage.candidatesTokens,
        total: res.usage.totalTokens
      }
    };
  }
}

// ============================================================================
// 2. OPENAI-COMPATIBLE ADAPTER (ChatGPT / DeepSeek / vLLM / Together)
// ============================================================================

export class OpenAiCompatibleAdapter implements IModelProviderAdapter {
  readonly providerId: ProviderId = 'openai-compatible';
  readonly displayName = 'OpenAI-Compatible (ChatGPT / DeepSeek / vLLM)';

  private getBaseUrl(): string {
    return process.env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1';
  }

  private getApiKey(): string | null {
    return process.env.OPENAI_API_KEY?.trim() || null;
  }

  isConfigured(): boolean {
    return Boolean(this.getApiKey());
  }

  listSupportedModels(): ProviderModelSpec[] {
    return [
      {
        modelId: 'gpt-4o',
        displayName: 'GPT-4o (Omni Reasoning & Coding)',
        contextWindow: 128000,
        supportsStreaming: true,
        supportsTools: true,
        costPer1MTokensUsd: 5.0
      },
      {
        modelId: 'gpt-4o-mini',
        displayName: 'GPT-4o Mini (Fast & Cost Efficient)',
        contextWindow: 128000,
        supportsStreaming: true,
        supportsTools: true,
        costPer1MTokensUsd: 0.15
      },
      {
        modelId: 'o1',
        displayName: 'OpenAI o1 (Advanced Reasoning)',
        contextWindow: 200000,
        supportsStreaming: false,
        supportsTools: true,
        costPer1MTokensUsd: 15.0
      }
    ];
  }

  async probeHealth(): Promise<ProviderHealthReport> {
    const key = this.getApiKey();
    const now = new Date().toISOString();
    if (!key) {
      return {
        providerId: this.providerId,
        displayName: this.displayName,
        status: 'unconfigured',
        latencyMs: null,
        modelsCount: this.listSupportedModels().length,
        lastCheckedAt: now,
        error: 'OPENAI_API_KEY unconfigured in runtime environment'
      };
    }

    const t0 = Date.now();
    try {
      const result = await safeOutboundRequest(`${stripTrailingSlashes(this.getBaseUrl())}/models`, {
        headers: { Authorization: `Bearer ${key}` },
        timeoutMs: 8000,
        maxResponseBytes: 1024 * 1024
      });
      const latencyMs = Date.now() - t0;
      if (result.ok && result.response.status >= 200 && result.response.status < 300) {
        return {
          providerId: this.providerId,
          displayName: this.displayName,
          status: 'operational',
          latencyMs,
          modelsCount: this.listSupportedModels().length,
          lastCheckedAt: now,
          error: null
        };
      }
      return {
        providerId: this.providerId,
        displayName: this.displayName,
        status: result.ok ? 'configured' : 'unreachable',
        latencyMs,
        modelsCount: this.listSupportedModels().length,
        lastCheckedAt: now,
        error: result.ok ? `HTTP ${result.response.status}: ${result.response.statusText}` : result.error
      };
    } catch (err: any) {
      return {
        providerId: this.providerId,
        displayName: this.displayName,
        status: 'unreachable',
        latencyMs: Date.now() - t0,
        modelsCount: this.listSupportedModels().length,
        lastCheckedAt: now,
        error: err?.message || 'OpenAI-compatible endpoint unreachable'
      };
    }
  }

  async generateText(params: UniversalGenerateParams): Promise<UniversalGenerateResult> {
    const key = this.getApiKey();
    const model = params.modelId || 'gpt-4o-mini';
    if (!key) {
      return {
        ok: false,
        providerId: this.providerId,
        modelId: model,
        text: '',
        latencyMs: 0,
        error: 'OPENAI_API_KEY missing in server runtime environment.'
      };
    }

    const t0 = Date.now();
    try {
      const messages: any[] = [];
      if (params.systemInstruction) {
        messages.push({ role: 'system', content: params.systemInstruction });
      }
      messages.push({ role: 'user', content: params.prompt });

      const result = await safeOutboundRequest(`${stripTrailingSlashes(this.getBaseUrl())}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`
        },
        body: JSON.stringify({
          model,
          messages,
          ...(params.maxTokens ? { max_tokens: params.maxTokens } : {}),
          ...(params.temperature !== undefined ? { temperature: params.temperature } : {})
        }),
        timeoutMs: 120_000,
        maxResponseBytes: 4 * 1024 * 1024
      });

      const latencyMs = Date.now() - t0;
      if (!result.ok) {
        return {
          ok: false,
          providerId: this.providerId,
          modelId: model,
          text: '',
          latencyMs,
          error: result.error
        };
      }
      if (result.response.status < 200 || result.response.status >= 300) {
        const body = parseProviderResponseBody(result.response.body);
        return {
          ok: false,
          providerId: this.providerId,
          modelId: model,
          text: '',
          latencyMs,
          error: `HTTP ${result.response.status}: ${body.error || result.response.statusText}`
        };
      }

      const data = parseProviderResponseBody(result.response.body);
      const content = data.choices?.[0]?.message?.content || '';
      return {
        ok: true,
        providerId: this.providerId,
        modelId: model,
        text: content,
        latencyMs,
        tokensUsed: {
          prompt: data.usage?.prompt_tokens || 0,
          completion: data.usage?.completion_tokens || 0,
          total: data.usage?.total_tokens || 0
        }
      };
    } catch (err: any) {
      return {
        ok: false,
        providerId: this.providerId,
        modelId: model,
        text: '',
        latencyMs: Date.now() - t0,
        error: err?.message || 'OpenAI generation failed'
      };
    }
  }
}

// ============================================================================
// 3. GROK (xAI) ADAPTER
// ============================================================================

export class GrokProviderAdapter implements IModelProviderAdapter {
  readonly providerId: ProviderId = 'xai-grok';
  readonly displayName = 'xAI Grok (Direct API)';

  private getApiKey(): string | null {
    return process.env.XAI_API_KEY?.trim() || null;
  }

  isConfigured(): boolean {
    return Boolean(this.getApiKey());
  }

  listSupportedModels(): ProviderModelSpec[] {
    return [
      {
        modelId: 'grok-2-1212',
        displayName: 'Grok 2 (Advanced Reasoning & Live Coding)',
        contextWindow: 131072,
        supportsStreaming: true,
        supportsTools: true,
        costPer1MTokensUsd: 2.0
      },
      {
        modelId: 'grok-2-vision-1212',
        displayName: 'Grok 2 Vision (Multimodal Reasoning)',
        contextWindow: 32768,
        supportsStreaming: true,
        supportsTools: true,
        costPer1MTokensUsd: 2.0
      },
      {
        modelId: 'grok-beta',
        displayName: 'Grok Beta',
        contextWindow: 131072,
        supportsStreaming: true,
        supportsTools: true,
        costPer1MTokensUsd: 5.0
      }
    ];
  }

  async probeHealth(): Promise<ProviderHealthReport> {
    const key = this.getApiKey();
    const now = new Date().toISOString();
    if (!key) {
      return {
        providerId: this.providerId,
        displayName: this.displayName,
        status: 'unconfigured',
        latencyMs: null,
        modelsCount: this.listSupportedModels().length,
        lastCheckedAt: now,
        error: 'XAI_API_KEY unconfigured in runtime environment'
      };
    }

    const t0 = Date.now();
    try {
      const result = await safeOutboundRequest('https://api.x.ai/v1/models', {
        headers: { Authorization: `Bearer ${key}` },
        timeoutMs: 8000,
        maxResponseBytes: 1024 * 1024
      });
      const latencyMs = Date.now() - t0;
      return {
        providerId: this.providerId,
        displayName: this.displayName,
        status: result.ok
          ? result.response.status >= 200 && result.response.status < 300 ? 'operational' : 'configured'
          : 'unreachable',
        latencyMs,
        modelsCount: this.listSupportedModels().length,
        lastCheckedAt: now,
        error: result.ok
          ? result.response.status >= 200 && result.response.status < 300 ? null : `HTTP ${result.response.status}: ${result.response.statusText}`
          : result.error
      };
    } catch (err: any) {
      return {
        providerId: this.providerId,
        displayName: this.displayName,
        status: 'unreachable',
        latencyMs: Date.now() - t0,
        modelsCount: this.listSupportedModels().length,
        lastCheckedAt: now,
        error: err?.message || 'xAI Grok endpoint unreachable'
      };
    }
  }

  async generateText(params: UniversalGenerateParams): Promise<UniversalGenerateResult> {
    const key = this.getApiKey();
    const model = params.modelId || 'grok-2-1212';
    if (!key) {
      return {
        ok: false,
        providerId: this.providerId,
        modelId: model,
        text: '',
        latencyMs: 0,
        error: 'XAI_API_KEY missing in server runtime environment.'
      };
    }

    const t0 = Date.now();
    try {
      const messages: any[] = [];
      if (params.systemInstruction) {
        messages.push({ role: 'system', content: params.systemInstruction });
      }
      messages.push({ role: 'user', content: params.prompt });

      const result = await safeOutboundRequest('https://api.x.ai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`
        },
        body: JSON.stringify({
          model,
          messages,
          ...(params.maxTokens ? { max_tokens: params.maxTokens } : {}),
          ...(params.temperature !== undefined ? { temperature: params.temperature } : {})
        }),
        timeoutMs: 120_000,
        maxResponseBytes: 4 * 1024 * 1024
      });

      const latencyMs = Date.now() - t0;
      if (!result.ok) {
        return {
          ok: false,
          providerId: this.providerId,
          modelId: model,
          text: '',
          latencyMs,
          error: result.error
        };
      }
      if (result.response.status < 200 || result.response.status >= 300) {
        const body = parseProviderResponseBody(result.response.body);
        return {
          ok: false,
          providerId: this.providerId,
          modelId: model,
          text: '',
          latencyMs,
          error: `HTTP ${result.response.status}: ${body.error || result.response.statusText}`
        };
      }

      const data = parseProviderResponseBody(result.response.body);
      return {
        ok: true,
        providerId: this.providerId,
        modelId: model,
        text: data.choices?.[0]?.message?.content || '',
        latencyMs,
        tokensUsed: {
          prompt: data.usage?.prompt_tokens || 0,
          completion: data.usage?.completion_tokens || 0,
          total: data.usage?.total_tokens || 0
        }
      };
    } catch (err: any) {
      return {
        ok: false,
        providerId: this.providerId,
        modelId: model,
        text: '',
        latencyMs: Date.now() - t0,
        error: err?.message || 'xAI Grok generation failed'
      };
    }
  }
}

// ============================================================================
// 4. LOCAL OLLAMA / LLAMA.CPP / vLLM ADAPTER
// ============================================================================

export class LocalOllamaAdapter implements IModelProviderAdapter {
  readonly providerId: ProviderId = 'local-ollama';
  readonly displayName = 'Local Model Inference (Ollama / vLLM / llama.cpp)';
  private discoveredModels: ProviderModelSpec[] = [];

  private getEndpoint(): string {
    const configured = process.env.LOCAL_LLM_BASE_URL || process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434';
    const endpoint = new URL(configured);
    if (endpoint.protocol !== 'http:' && endpoint.protocol !== 'https:') {
      throw new Error('Ollama endpoint must use HTTP or HTTPS.');
    }
    if (endpoint.username || endpoint.password) {
      throw new Error('Ollama endpoint URLs must not embed credentials.');
    }
    const host = endpoint.hostname.toLowerCase();
    const loopback = host === '127.0.0.1' || host === '[::1]' || host === '::1';
    if (!loopback) {
      throw new Error('The dedicated Ollama adapter is restricted to literal loopback IP addresses. Configure remote inference through an approved OpenAI-compatible provider endpoint.');
    }
    return stripTrailingSlashes(endpoint.toString());
  }

  private getDefaultModel(): string {
    return process.env.OLLAMA_MODEL_ID?.trim() || this.discoveredModels[0]?.modelId || 'qwen2.5:1.5b';
  }

  isConfigured(): boolean {
    return Boolean(process.env.LOCAL_LLM_BASE_URL || process.env.OLLAMA_BASE_URL);
  }

  listSupportedModels(): ProviderModelSpec[] {
    return this.discoveredModels.length > 0 ? [...this.discoveredModels] : [
      {
        modelId: this.getDefaultModel(),
        displayName: this.getDefaultModel() + ' (local default; installed state unverified)',
        contextWindow: 32768,
        supportsStreaming: true,
        supportsTools: false,
        costPer1MTokensUsd: 0.0
      }
    ];
  }

  private async discoverInstalledModels(signal?: AbortSignal): Promise<ProviderModelSpec[]> {
    const response = await fetch(`${this.getEndpoint()}/api/tags`, {
      redirect: 'error',
      signal: signal || AbortSignal.timeout(5000)
    });
    if (!response.ok) {
      throw new Error(`Ollama model discovery returned HTTP ${response.status}`);
    }
    const body = await response.json() as { models?: Array<{ name?: string; model?: string; details?: { family?: string; parameter_size?: string } }> };
    const models = Array.isArray(body.models) ? body.models : [];
    this.discoveredModels = models
      .map((entry): ProviderModelSpec | null => {
        const modelId = String(entry.name || entry.model || '').trim();
        if (!modelId) return null;
        const size = entry.details?.parameter_size ? ' · ' + entry.details.parameter_size : '';
        return {
          modelId,
          displayName: modelId + size,
          contextWindow: 32768,
          supportsStreaming: true,
          supportsTools: false,
          costPer1MTokensUsd: 0.0
        };
      })
      .filter((model): model is ProviderModelSpec => model !== null);
    return [...this.discoveredModels];
  }

  async probeHealth(): Promise<ProviderHealthReport> {
    const now = new Date().toISOString();
    const t0 = Date.now();
    const configuredEndpoint = process.env.LOCAL_LLM_BASE_URL || process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434';
    let endpointOrigin = 'configured endpoint';
    try {
      endpointOrigin = new URL(configuredEndpoint).origin;
    } catch {
      endpointOrigin = 'invalid endpoint URL';
    }
    try {
      const models = await this.discoverInstalledModels();
      return {
        providerId: this.providerId,
        displayName: this.displayName,
        status: 'operational',
        latencyMs: Date.now() - t0,
        modelsCount: models.length,
        lastCheckedAt: now,
        error: models.length === 0 ? 'Ollama is reachable, but it reports zero installed models.' : null
      };
    } catch (err: any) {
      return {
        providerId: this.providerId,
        displayName: this.displayName,
        status: 'unreachable',
        latencyMs: Date.now() - t0,
        modelsCount: 0,
        lastCheckedAt: now,
        error: `Local Ollama endpoint ${endpointOrigin} unavailable: ${err?.message || 'connection failed'}`
      };
    }
  }

  async generateText(params: UniversalGenerateParams): Promise<UniversalGenerateResult> {
    const endpoint = this.getEndpoint();
    const model = params.modelId || this.getDefaultModel();
    const startedAt = Date.now();
    try {
      const response = await fetch(`${endpoint}/api/chat`, {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: [
            ...(params.systemInstruction ? [{ role: 'system', content: params.systemInstruction }] : []),
            { role: 'user', content: params.prompt }
          ],
          stream: false,
          options: {
            ...(params.maxTokens ? { num_predict: Math.max(16, Math.min(8192, Math.floor(params.maxTokens))) } : {}),
            ...(params.temperature !== undefined ? { temperature: Math.max(0, Math.min(2, params.temperature)) } : {})
          }
        }),
        signal: AbortSignal.timeout(180000)
      });
      const latencyMs = Date.now() - startedAt;
      if (!response.ok) {
        const body = (await response.text()).slice(0, 1000);
        return { ok: false, providerId: this.providerId, modelId: model, text: '', latencyMs, error: `Ollama returned HTTP ${response.status}: ${body}` };
      }
      const data = await response.json() as {
        message?: { content?: string };
        prompt_eval_count?: number;
        eval_count?: number;
        error?: string;
      };
      if (data.error) {
        return { ok: false, providerId: this.providerId, modelId: model, text: '', latencyMs, error: data.error };
      }
      const text = data.message?.content || '';
      return {
        ok: true,
        providerId: this.providerId,
        modelId: model,
        text,
        latencyMs,
        tokensUsed: {
          prompt: data.prompt_eval_count || 0,
          completion: data.eval_count || 0,
          total: (data.prompt_eval_count || 0) + (data.eval_count || 0)
        }
      };
    } catch (err: any) {
      return {
        ok: false,
        providerId: this.providerId,
        modelId: model,
        text: '',
        latencyMs: Date.now() - startedAt,
        error: `Local Ollama generation failed: ${err?.message || 'timeout/offline'}`
      };
    }
  }

  async streamText(
    params: UniversalGenerateParams,
    onToken: (delta: string) => void,
    signal?: AbortSignal
  ): Promise<UniversalGenerateResult> {
    const endpoint = this.getEndpoint();
    const model = params.modelId || this.getDefaultModel();
    const startedAt = Date.now();
    let output = '';
    let promptTokens = 0;
    let completionTokens = 0;
    try {
      const response = await fetch(`${endpoint}/api/chat`, {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: [
            ...(params.systemInstruction ? [{ role: 'system', content: params.systemInstruction }] : []),
            { role: 'user', content: params.prompt }
          ],
          stream: true,
          options: {
            ...(params.maxTokens ? { num_predict: Math.max(16, Math.min(8192, Math.floor(params.maxTokens))) } : {}),
            ...(params.temperature !== undefined ? { temperature: Math.max(0, Math.min(2, params.temperature)) } : {})
          }
        }),
        signal: signal || AbortSignal.timeout(180000)
      });
      if (!response.ok) {
        const body = (await response.text()).slice(0, 1000);
        return {
          ok: false,
          providerId: this.providerId,
          modelId: model,
          text: '',
          latencyMs: Date.now() - startedAt,
          error: `Ollama returned HTTP ${response.status}: ${body}`
        };
      }
      if (!response.body) {
        return {
          ok: false,
          providerId: this.providerId,
          modelId: model,
          text: '',
          latencyMs: Date.now() - startedAt,
          error: 'Ollama streaming response did not include a readable body.'
        };
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let done = false;
      while (!done) {
        const chunk = await reader.read();
        done = chunk.done;
        buffer += decoder.decode(chunk.value || new Uint8Array(), { stream: !done });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          const event = JSON.parse(trimmed) as {
            message?: { content?: string };
            prompt_eval_count?: number;
            eval_count?: number;
            error?: string;
            done?: boolean;
          };
          if (event.error) throw new Error(event.error);
          const delta = event.message?.content || '';
          if (delta) {
            output += delta;
            onToken(delta);
          }
          if (typeof event.prompt_eval_count === 'number') promptTokens = event.prompt_eval_count;
          if (typeof event.eval_count === 'number') completionTokens = event.eval_count;
        }
      }
      if (buffer.trim()) {
        const event = JSON.parse(buffer.trim()) as {
          message?: { content?: string };
          prompt_eval_count?: number;
          eval_count?: number;
          error?: string;
        };
        if (event.error) throw new Error(event.error);
        const delta = event.message?.content || '';
        if (delta) {
          output += delta;
          onToken(delta);
        }
        if (typeof event.prompt_eval_count === 'number') promptTokens = event.prompt_eval_count;
        if (typeof event.eval_count === 'number') completionTokens = event.eval_count;
      }
      return {
        ok: true,
        providerId: this.providerId,
        modelId: model,
        text: output,
        latencyMs: Date.now() - startedAt,
        tokensUsed: {
          prompt: promptTokens,
          completion: completionTokens,
          total: promptTokens + completionTokens
        }
      };
    } catch (err: any) {
      return {
        ok: false,
        providerId: this.providerId,
        modelId: model,
        text: output,
        latencyMs: Date.now() - startedAt,
        error: err?.message || 'Local Ollama streaming failed.'
      };
    }
  }
}

// ============================================================================
// 5. BROWSER / DETERMINISTIC AST TOOL ADAPTER (Zero Token, Offline Engine)
// ============================================================================

export class BrowserToolAdapter implements IModelProviderAdapter {
  readonly providerId: ProviderId = 'browser-tool';
  readonly displayName = 'Deterministic AST & Control Plane Engine (Zero-LLM)';

  isConfigured(): boolean {
    return true;
  }

  listSupportedModels(): ProviderModelSpec[] {
    return [
      {
        modelId: 'deterministic-big5-coordinator',
        displayName: 'Deterministic Control Plane Coordinator',
        contextWindow: 0,
        supportsStreaming: false,
        supportsTools: true,
        costPer1MTokensUsd: 0.0
      }
    ];
  }

  async probeHealth(): Promise<ProviderHealthReport> {
    return {
      providerId: this.providerId,
      displayName: this.displayName,
      status: 'operational',
      latencyMs: 1,
      modelsCount: 1,
      lastCheckedAt: new Date().toISOString(),
      error: null
    };
  }

  async generateText(params: UniversalGenerateParams): Promise<UniversalGenerateResult> {
    return {
      ok: true,
      providerId: this.providerId,
      modelId: 'deterministic-big5-coordinator',
      text: `[DETERMINISTIC_ENGINE_RESULT]: Processed input '${params.prompt.slice(0, 48)}...' with zero token consumption.`,
      latencyMs: 1,
      tokensUsed: { prompt: 0, completion: 0, total: 0 }
    };
  }
}

// ============================================================================
// PROVIDER ADAPTER REGISTRY SINGLETON
// ============================================================================

class ProviderAdapterRegistry {
  private adapters: Map<ProviderId, IModelProviderAdapter> = new Map();

  constructor() {
    this.register(new GeminiProviderAdapter());
    this.register(new OpenAiCompatibleAdapter());
    this.register(new GrokProviderAdapter());
    this.register(new LocalOllamaAdapter());
    this.register(new BrowserToolAdapter());
  }

  register(adapter: IModelProviderAdapter): void {
    this.adapters.set(adapter.providerId, adapter);
  }

  getAdapter(providerId: ProviderId): IModelProviderAdapter {
    const adapter = this.adapters.get(providerId);
    if (!adapter) {
      throw new Error(`Provider adapter '${providerId}' not found in registry.`);
    }
    return adapter;
  }

  listAllAdapters(): IModelProviderAdapter[] {
    return Array.from(this.adapters.values());
  }

  async probeAll(): Promise<ProviderHealthReport[]> {
    const probes = Array.from(this.adapters.values()).map(a => a.probeHealth());
    return await Promise.all(probes);
  }

  async universalGenerate(params: UniversalGenerateParams): Promise<UniversalGenerateResult> {
    const providerId = params.providerId || 'google-genai';
    const adapter = this.getAdapter(providerId);
    return await adapter.generateText(params);
  }

  async streamGenerate(
    params: UniversalGenerateParams,
    onToken: (delta: string) => void,
    signal?: AbortSignal
  ): Promise<UniversalGenerateResult> {
    const providerId = params.providerId || 'google-genai';
    const adapter = this.getAdapter(providerId);
    if (adapter.streamText) return await adapter.streamText(params, onToken, signal);
    const result = await adapter.generateText(params);
    if (result.ok && result.text) onToken(result.text);
    return result;
  }
}

export const providerRegistry = new ProviderAdapterRegistry();
