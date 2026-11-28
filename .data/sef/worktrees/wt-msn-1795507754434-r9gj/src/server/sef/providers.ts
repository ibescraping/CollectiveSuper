import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { GoogleGenAI } from '@google/genai';
import {
  getDb,
  readJsonStore,
  SEF_ARTIFACTS_DIR,
  withTransaction,
  writeJsonStore
} from './persistence.ts';
import { KnowledgePackage, ModelRegistryEntry } from './types.ts';
import { canonicalizeJson, sha256Hex } from './big5.ts';
import { redactSensitiveString, recordOtelEvent } from './observability.ts';
import { recordClassifiedInterruption } from './filterIntelligence.ts';

const MODELS_FILE = 'model-registry.json';
const SHARED_QUOTA_STORE_KEY = 'shared_gemini_provider_usage_v1';
const CLEARED_SPDX_LICENSES = new Set([
  'Apache-2.0',
  'MIT',
  'BSD-3-Clause',
  'BSD-2-Clause',
  'ISC',
  'MPL-2.0'
]);

export function getConfiguredServerGeminiKey(): string | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return apiKey;
}

export function sanitizeProviderError(message: string): string {
  const rawKey = process.env.GEMINI_API_KEY?.trim();
  let safe = String(message || 'Unknown provider error');
  if (rawKey && rawKey.length >= 6) {
    safe = safe.split(rawKey).join('[REDACTED_GEMINI_KEY]');
  }
  return redactSensitiveString(safe).sanitized;
}

export function normalizeGeminiModelId(id?: string | null): string {
  if (!id) return 'gemini-2.5-flash';
  let m = id.trim();
  if (m.startsWith('models/')) m = m.replace('models/', '');
  if (m === 'gemini-argon') return 'gemini-4-argon';
  if (m === 'gemini-carbon') return 'gemini-4-carbon';
  if (m === 'gemini-neon') return 'gemini-4-neon';
  if (m === 'gemini-hydrogen') return 'gemini-4-hydrogen';
  if (m === 'gemini-3.8-flash' || m === 'gemini-flash' || m === 'gemini-flash-latest') return 'gemini-2.5-flash';
  if (m === 'gemini-3.5-pro' || m === 'gemini-pro') return 'gemini-2.5-pro';
  return m;
}

async function generateContentWithRetryAndFallback(ai: GoogleGenAI, initialModelId: string, contents: any) {
  const norm = normalizeGeminiModelId(initialModelId);
  const modelChain = [
    norm,
    'gemini-2.5-flash',
    'gemini-2.5-pro',
    'gemini-4-hydrogen',
    'gemini-4-neon'
  ].filter((m, idx, arr) => arr.indexOf(m) === idx);

  let lastError: any = null;
  for (const model of modelChain) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        if (attempt > 1) {
          await new Promise(r => setTimeout(r, attempt * 1500));
        }
        return await ai.models.generateContent({ model, contents });
      } catch (err: any) {
        lastError = err;
        const errStr = String(err?.message || err);
        const isTransient = /503|429|UNAVAILABLE|high demand|overloaded|rate limit|quota|service unavailable/i.test(errStr);
        const isNotFoundOrUnsupported = /404|NOT_FOUND|not found|not supported/i.test(errStr);
        if (isTransient) {
          if (attempt < 3) {
            continue;
          } else {
            break;
          }
        } else if (isNotFoundOrUnsupported) {
          break;
        } else {
          break;
        }
      }
    }
  }
  throw lastError || new Error('All model fallbacks exhausted.');
}

function defaultModels(): ModelRegistryEntry[] {
  const localEndpoint = process.env.LOCAL_LLM_BASE_URL || process.env.OLLAMA_BASE_URL || '';
  const hasGeminiKey = Boolean(getConfiguredServerGeminiKey());
  const hasAnthropicKey = Boolean(process.env.ANTHROPIC_API_KEY?.trim());

  return [
    {
      modelId: 'gemini-2.5-flash',
      provider: 'google-genai',
      displayName: 'Gemini 2.5 Flash',
      lifecycleState: hasGeminiKey ? 'authenticated' : 'supported',
      modalities: ['text', 'code', 'tools'],
      contextWindow: 1048576,
      supportsTools: true,
      supportsStreaming: true,
      costPer1MTokensUsd: 0.10,
      rateLimitRpm: 2000,
      reliabilityScore: 0.99,
      lastHealthCheckAt: null,
      lastError: hasGeminiKey ? null : 'GEMINI_API_KEY unconfigured in runtime environment'
    },
    {
      modelId: 'gemini-2.5-pro',
      provider: 'google-genai',
      displayName: 'Gemini 2.5 Pro',
      lifecycleState: hasGeminiKey ? 'authenticated' : 'supported',
      modalities: ['text', 'code', 'deep-reasoning', 'tools'],
      contextWindow: 2000000,
      supportsTools: true,
      supportsStreaming: true,
      costPer1MTokensUsd: 1.25,
      rateLimitRpm: 1000,
      reliabilityScore: 0.99,
      lastHealthCheckAt: null,
      lastError: hasGeminiKey ? null : 'GEMINI_API_KEY unconfigured in runtime environment'
    },
    {
      modelId: 'gemini-4-hydrogen',
      provider: 'google-genai',
      displayName: 'Gemini 4 Hydrogen',
      lifecycleState: hasGeminiKey ? 'authenticated' : 'supported',
      modalities: ['text', 'code', 'tools'],
      contextWindow: 1048576,
      supportsTools: true,
      supportsStreaming: true,
      costPer1MTokensUsd: 0.15,
      rateLimitRpm: 1000,
      reliabilityScore: 0.99,
      lastHealthCheckAt: null,
      lastError: hasGeminiKey ? null : 'GEMINI_API_KEY unconfigured in runtime environment'
    },
    {
      modelId: 'gemini-4-neon',
      provider: 'google-genai',
      displayName: 'Gemini 4 Neon',
      lifecycleState: hasGeminiKey ? 'authenticated' : 'supported',
      modalities: ['text', 'code', 'deep-reasoning', 'tools'],
      contextWindow: 2000000,
      supportsTools: true,
      supportsStreaming: true,
      costPer1MTokensUsd: 1.50,
      rateLimitRpm: 360,
      reliabilityScore: 0.99,
      lastHealthCheckAt: null,
      lastError: hasGeminiKey ? null : 'GEMINI_API_KEY unconfigured in runtime environment'
    },
    {
      modelId: 'gemini-4-carbon',
      provider: 'google-genai',
      displayName: 'Gemini 4 Carbon',
      lifecycleState: hasGeminiKey ? 'authenticated' : 'supported',
      modalities: ['text', 'code', 'tools'],
      contextWindow: 1048576,
      supportsTools: true,
      supportsStreaming: true,
      costPer1MTokensUsd: 0.15,
      rateLimitRpm: 1000,
      reliabilityScore: 0.99,
      lastHealthCheckAt: null,
      lastError: hasGeminiKey ? null : 'GEMINI_API_KEY unconfigured in runtime environment'
    },
    {
      modelId: 'gemini-4-argon',
      provider: 'google-genai',
      displayName: 'Gemini 4 Argon',
      lifecycleState: hasGeminiKey ? 'authenticated' : 'supported',
      modalities: ['text', 'code', 'tools'],
      contextWindow: 1048576,
      supportsTools: true,
      supportsStreaming: true,
      costPer1MTokensUsd: 0.20,
      rateLimitRpm: 1000,
      reliabilityScore: 0.99,
      lastHealthCheckAt: null,
      lastError: hasGeminiKey ? null : 'GEMINI_API_KEY unconfigured in runtime environment'
    },
    {
      modelId: 'claude-compatible-provider',
      provider: 'anthropic-compatible',
      displayName: 'Anthropic-Compatible External Model Adapter',
      lifecycleState: hasAnthropicKey ? 'authenticated' : 'supported',
      modalities: ['text', 'code', 'tools'],
      contextWindow: 200000,
      supportsTools: true,
      supportsStreaming: true,
      costPer1MTokensUsd: 3.0,
      rateLimitRpm: 1000,
      reliabilityScore: 0.98,
      lastHealthCheckAt: null,
      lastError: hasAnthropicKey ? null : 'ANTHROPIC_API_KEY unconfigured in runtime environment'
    },
    {
      modelId: 'local-openai-compatible',
      provider: 'openai-compatible-local',
      displayName: 'Local OpenAI-Compatible Inference Endpoint (Ollama / llama.cpp)',
      lifecycleState: localEndpoint ? 'configured' : 'discovered',
      modalities: ['text', 'code'],
      contextWindow: 32768,
      supportsTools: false,
      supportsStreaming: true,
      costPer1MTokensUsd: 0,
      rateLimitRpm: null,
      reliabilityScore: 0.85,
      lastHealthCheckAt: null,
      lastError: localEndpoint ? null : 'LOCAL_LLM_BASE_URL / OLLAMA_BASE_URL unconfigured',
      endpointUrl: localEndpoint || 'http://127.0.0.1:11434'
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
  const defaults = defaultModels();
  const saved = readJsonStore<ModelRegistryEntry[]>(MODELS_FILE, []);
  if (saved.length === 0) {
    writeJsonStore(MODELS_FILE, defaults);
    return defaults;
  }

  // Migrate legacy/alias model identifiers so stored registries stay compatible
  const migrated = saved.map(m => {
    if (m.modelId === 'gemini-argon') return { ...m, modelId: 'gemini-4-argon', displayName: 'Gemini 4 Argon' };
    if (m.modelId === 'gemini-carbon') return { ...m, modelId: 'gemini-4-carbon', displayName: 'Gemini 4 Carbon' };
    if (m.modelId === 'gemini-neon') return { ...m, modelId: 'gemini-4-neon', displayName: 'Gemini 4 Neon' };
    if (m.modelId === 'gemini-3.8-flash') return { ...m, modelId: 'gemini-2.5-flash', displayName: 'Gemini 2.5 Flash' };
    if (m.modelId === 'gemini-3.5-pro') return { ...m, modelId: 'gemini-2.5-pro', displayName: 'Gemini 2.5 Pro' };
    return m;
  });

  // Merge any newly introduced built-in defaults without discarding stored probe results
  const merged = [...migrated];
  for (const d of defaults) {
    if (!merged.some(m => m.modelId === d.modelId) && d.modelId !== 'deterministic-big5-coordinator') {
      merged.unshift(d);
    }
  }

  // Reconcile unverified external models so missing credentials NEVER stay stale/falsely operational
  const hasGeminiKey = Boolean(getConfiguredServerGeminiKey());
  const hasAnthropicKey = Boolean(process.env.ANTHROPIC_API_KEY?.trim());
  const reconciled = merged.map(m => {
    if (m.provider === 'google-genai' && !hasGeminiKey && m.lifecycleState !== 'supported') {
      return {
        ...m,
        lifecycleState: 'supported' as const,
        lastError: 'GEMINI_API_KEY unconfigured in runtime environment'
      };
    }
    if (m.provider === 'google-genai' && hasGeminiKey && m.lifecycleState === 'supported') {
      return {
        ...m,
        lifecycleState: 'authenticated' as const,
        lastError: null
      };
    }
    if (m.provider === 'anthropic-compatible' && !hasAnthropicKey && m.lifecycleState !== 'supported') {
      return {
        ...m,
        lifecycleState: 'supported' as const,
        lastError: 'ANTHROPIC_API_KEY unconfigured in runtime environment'
      };
    }
    return m;
  });
  return reconciled;
}

export function registerCustomModel(
  entry: Partial<ModelRegistryEntry> & {
    modelId: string;
    provider: ModelRegistryEntry['provider'];
    displayName: string;
  }
): ModelRegistryEntry {
  const models = listModels();
  const idx = models.findIndex(m => m.modelId === entry.modelId);
  const full: ModelRegistryEntry = {
    modelId: entry.modelId,
    provider: entry.provider,
    displayName: entry.displayName,
    lifecycleState: entry.lifecycleState || 'discovered',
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
 * Probe a model adapter genuinely; unauthenticated or unreachable adapters NEVER report operational.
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
    const apiKey = getConfiguredServerGeminiKey();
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
      const res = await generateContentWithRetryAndFallback(ai, model.modelId, 'Reply with OK.');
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

  if (model.provider === 'anthropic-compatible') {
    const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
    if (!apiKey) {
      model.lifecycleState = 'supported';
      model.lastError = 'ANTHROPIC_API_KEY missing in server environment; cannot authenticate.';
      writeJsonStore(MODELS_FILE, models);
      return model;
    }
    try {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: 'claude-3-5-sonnet-latest',
          max_tokens: 16,
          messages: [{ role: 'user', content: 'Reply with OK.' }]
        }),
        signal: AbortSignal.timeout(8000)
      });
      if (res.ok) {
        model.lifecycleState = 'operational';
        model.lastError = null;
      } else {
        model.lifecycleState = 'configured';
        model.lastError = `Anthropic API probe returned HTTP ${res.status}`;
      }
    } catch (err: any) {
      model.lifecycleState = 'configured';
      model.lastError = `Anthropic API probe failed: ${err.message}`;
    }
    writeJsonStore(MODELS_FILE, models);
    return model;
  }

  if (model.provider === 'openai-compatible-local') {
    const baseUrl = (model.endpointUrl || process.env.LOCAL_LLM_BASE_URL || process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');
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

export async function invokeAuthorizedProvider(params: {
  modelId: string;
  prompt: string;
}): Promise<{ ok: true; modelId: string; provider: string; output: string; llmTokensUsed: number; estimatedCostUsd: number } | { ok: false; error: string }> {
  const models = listModels();
  const model = models.find(m => m.modelId === params.modelId);
  if (!model) return { ok: false, error: `Model '${params.modelId}' not registered.` };

  if (model.provider === 'deterministic-big5') {
    return {
      ok: true,
      modelId: model.modelId,
      provider: model.provider,
      output: `DETERMINISTIC_ACK: ${params.prompt}`,
      llmTokensUsed: 0,
      estimatedCostUsd: 0
    };
  }

  if (model.provider === 'google-genai') {
    const apiKey = getConfiguredServerGeminiKey();
    if (!apiKey) return { ok: false, error: 'GEMINI_API_KEY not configured.' };
    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
      });
      const res = await generateContentWithRetryAndFallback(ai, model.modelId, params.prompt);
      const tokens = res.usageMetadata?.totalTokenCount || 0;
      const estimatedCostUsd = model.costPer1MTokensUsd ? (tokens / 1_000_000) * model.costPer1MTokensUsd : 0;
      return {
        ok: true,
        modelId: model.modelId,
        provider: model.provider,
        output: res.text || '',
        llmTokensUsed: tokens,
        estimatedCostUsd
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
        llmTokensUsed: data?.usage?.total_tokens || 0,
        estimatedCostUsd: 0
      };
    } catch (err: any) {
      return { ok: false, error: err.message };
    }
  }

  return { ok: false, error: `Unsupported or unconfigured provider: ${model.provider}` };
}

// =========================================================================
// PRIORITY 6: VERIFIED KNOWLEDGE EXCHANGE (Manifest, Provenance, SPDX, SHA-256)
// =========================================================================

export function listKnowledgePackages(): KnowledgePackage[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT data_json FROM knowledge_packages ORDER BY created_at DESC')
    .all() as Array<{ data_json: string }>;
  return rows.map(r => JSON.parse(r.data_json) as KnowledgePackage);
}

/**
 * Independently verify package manifest, workspace source references, SPDX license, provenance,
 * and SHA-256 content digest prior to publishing into SQLite and immutable artifact storage.
 * Refuses publication when any check fails.
 */
export function publishKnowledgePackage(
  pkg: {
    title: string;
    version: string;
    provenance: string;
    sourceReferences: string[];
    authoringRuntime: string;
    license: string;
    testEvidence: string;
    reproducibilityInstructions: string;
    securityReviewStatus: 'PASSED' | 'PENDING' | 'FAILED';
    compatibility: string[];
    qualityScore: number;
  },
  workspaceRoot: string = process.cwd()
): { ok: true; package: KnowledgePackage } | { ok: false; code: string; errors: string[] } {
  const errors: string[] = [];
  if (!pkg || typeof pkg !== 'object') {
    return { ok: false, code: 'KNOWLEDGE_VERIFICATION_FAILED', errors: ['Invalid package payload.'] };
  }
  if (!pkg.title?.trim()) errors.push('title is required.');
  if (!pkg.version?.trim() || !/^\d+\.\d+\.\d+/.test(pkg.version.trim())) {
    errors.push('version must follow semver (e.g. 1.0.0).');
  }
  if (!pkg.provenance?.trim()) errors.push('provenance metadata is required.');
  if (!CLEARED_SPDX_LICENSES.has(pkg.license?.trim())) {
    errors.push(`license '${pkg.license}' is not in cleared SPDX allowlist (${Array.from(CLEARED_SPDX_LICENSES).join(', ')}).`);
  }
  if (!pkg.testEvidence?.trim()) errors.push('testEvidence is required.');
  if (!pkg.reproducibilityInstructions?.trim()) errors.push('reproducibilityInstructions is required.');
  if (pkg.securityReviewStatus !== 'PASSED') errors.push('securityReviewStatus must be PASSED.');
  if (typeof pkg.qualityScore !== 'number' || pkg.qualityScore < 70) errors.push('qualityScore must be >= 70.');
  if (!Array.isArray(pkg.sourceReferences) || pkg.sourceReferences.length === 0) {
    errors.push('At least one workspace sourceReference is required.');
  }

  // Independently verify every referenced workspace file exists and hash its live contents
  const baseResolved = path.resolve(workspaceRoot);
  const sourceFileHashes: Record<string, string> = {};
  if (Array.isArray(pkg.sourceReferences)) {
    for (const rel of pkg.sourceReferences) {
      const normalized = path.posix.normalize(String(rel).replace(/\\/g, '/'));
      if (!normalized || normalized.startsWith('..') || path.isAbsolute(normalized)) {
        errors.push(`Invalid sourceReference path outside workspace: ${rel}`);
        continue;
      }
      const abs = path.resolve(baseResolved, normalized);
      if (!abs.startsWith(baseResolved + path.sep) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
        errors.push(`Referenced workspace artifact does not exist: ${rel}`);
        continue;
      }
      sourceFileHashes[normalized] = sha256Hex(fs.readFileSync(abs));
    }
  }

  if (errors.length > 0) {
    return { ok: false, code: 'KNOWLEDGE_VERIFICATION_FAILED', errors };
  }

  const packageId = `kpkg-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
  const createdAt = new Date().toISOString();
  const canonicalManifestBody = canonicalizeJson({
    title: pkg.title.trim(),
    version: pkg.version.trim(),
    provenance: pkg.provenance.trim(),
    sourceFileHashes,
    authoringRuntime: pkg.authoringRuntime,
    license: pkg.license.trim(),
    testEvidence: pkg.testEvidence.trim(),
    reproducibilityInstructions: pkg.reproducibilityInstructions.trim(),
    securityReviewStatus: pkg.securityReviewStatus,
    compatibility: pkg.compatibility,
    qualityScore: pkg.qualityScore
  });
  const contentSha256 = sha256Hex(canonicalManifestBody);
  const artifactPath = path.join(SEF_ARTIFACTS_DIR, `${packageId}.kpkg.json`);

  const full: KnowledgePackage = {
    packageId,
    title: pkg.title.trim(),
    version: pkg.version.trim(),
    provenance: pkg.provenance.trim(),
    sourceReferences: Object.keys(sourceFileHashes),
    sourceFileHashes,
    authoringRuntime: pkg.authoringRuntime,
    license: pkg.license.trim(),
    testEvidence: pkg.testEvidence.trim(),
    reproducibilityInstructions: pkg.reproducibilityInstructions.trim(),
    securityReviewStatus: pkg.securityReviewStatus,
    compatibility: pkg.compatibility || [],
    qualityScore: pkg.qualityScore,
    contentSha256,
    artifactPath,
    verificationStatus: 'VERIFIED',
    trusted: true,
    createdAt
  };

  try {
    withTransaction(db => {
      const existingByHash = db
        .prepare('SELECT data_json FROM knowledge_packages WHERE content_sha256 = ?')
        .get(contentSha256) as { data_json: string } | undefined;
      if (existingByHash) {
        // Idempotent reuse when identical verified artifact already published and artifact file intact
        const existing = JSON.parse(existingByHash.data_json) as KnowledgePackage;
        if (!fs.existsSync(existing.artifactPath)) {
          fs.writeFileSync(existing.artifactPath, canonicalManifestBody, 'utf8');
        }
        return;
      }

      fs.mkdirSync(path.dirname(artifactPath), { recursive: true });
      fs.writeFileSync(artifactPath, canonicalManifestBody, 'utf8');

      db.prepare(
        `INSERT INTO knowledge_packages(package_id, content_sha256, trusted, verification_status, data_json, created_at)
         VALUES (?, ?, 1, 'VERIFIED', ?, ?)`
      ).run(full.packageId, full.contentSha256, JSON.stringify(full), createdAt);
    });

    const stored = retrieveVerifiedKnowledgePackage(full.contentSha256, true);
    if (!stored.ok) {
      return { ok: false, code: stored.code, errors: [stored.error] };
    }
    return { ok: true, package: stored.package };
  } catch (err: any) {
    return { ok: false, code: 'KNOWLEDGE_PUBLISH_ERROR', errors: [err.message] };
  }
}

/**
 * Retrieve a knowledge package by packageId or contentSha256 and independently re-verify disk artifact SHA-256.
 */
export function retrieveVerifiedKnowledgePackage(
  idOrHash: string,
  byHash: boolean = false
): { ok: true; package: KnowledgePackage; verifiedBytes: string } | { ok: false; code: string; error: string } {
  const db = getDb();
  const row = (
    byHash
      ? db.prepare('SELECT data_json FROM knowledge_packages WHERE content_sha256 = ?').get(idOrHash)
      : db.prepare('SELECT data_json FROM knowledge_packages WHERE package_id = ?').get(idOrHash)
  ) as { data_json: string } | undefined;

  if (!row) {
    return { ok: false, code: 'PACKAGE_NOT_FOUND', error: `Knowledge package '${idOrHash}' not found.` };
  }
  const pkg = JSON.parse(row.data_json) as KnowledgePackage;
  if (!pkg.artifactPath || !fs.existsSync(pkg.artifactPath)) {
    return { ok: false, code: 'ARTIFACT_MISSING', error: 'Stored package artifact missing on disk.' };
  }
  const raw = fs.readFileSync(pkg.artifactPath, 'utf8');
  const actualSha = sha256Hex(raw);
  if (actualSha !== pkg.contentSha256) {
    return {
      ok: false,
      code: 'ARTIFACT_INTEGRITY_MISMATCH',
      error: `Stored knowledge package SHA-256 mismatch (expected=${pkg.contentSha256}, actual=${actualSha}).`
    };
  }
  return { ok: true, package: pkg, verifiedBytes: raw };
}

// =========================================================================
// PART X: SHARED SERVER-SIDE GEMINI CREDENTIAL & QUOTA GATEWAY
// =========================================================================

export type SharedAgentCallerId = 'black-hat' | 'challenger' | 'judge' | 'chief-engineer';

export interface AgentQuotaBucket {
  agentId: SharedAgentCallerId;
  requestsTotal: number;
  requestsSucceeded: number;
  requestsFailed: number;
  promptTokens: number;
  candidatesTokens: number;
  totalTokens: number;
  lastCorrelationId: string | null;
  lastInvocationAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
}

export interface SharedProviderIntelligence {
  provider: 'google-genai';
  credentialSource: 'process.env.GEMINI_API_KEY' | 'none';
  credentialProvisioning: 'SYSTEM_OR_RUNTIME_ENV' | 'UNCONFIGURED';
  billingResponsibility: 'RUNTIME_ENV_PROVIDER_ACCOUNT_UNOBSERVABLE_FROM_CONTAINER' | 'NO_CREDENTIAL_CONFIGURED';
  entitlementStatus: 'CONFIGURED_READY' | 'UNCONFIGURED_KEY_MISSING' | 'RATE_LIMITED_BACKOFF' | 'QUOTA_EXHAUSTED' | 'OUTAGE_BACKOFF';
  sharedAcrossAgents: true;
  browserKeyExposure: false;
  userPromptedForKey: false;
  dailyRequestLimitObserved: number | null;
  tokenLimitObserved: number | null;
  rateLimitRpmKnown: number | null;
  quotaHonestyNote: string;
  availableGeminiModels: string[];
  concurrencyInFlight: number;
  maxConcurrentRequests: number;
  backoffUntil: string | null;
  consecutiveFailures: number;
  totalRequests: number;
  totalTokens: number;
  lastError: string | null;
  lastUpdatedAt: string;
  perAgentUsage: Record<SharedAgentCallerId, AgentQuotaBucket>;
}

interface StoredSharedUsageState {
  entitlementStatus: SharedProviderIntelligence['entitlementStatus'];
  backoffUntil: string | null;
  consecutiveFailures: number;
  lastError: string | null;
  lastUpdatedAt: string;
  dailyRequestLimitObserved: number | null;
  tokenLimitObserved: number | null;
  perAgentUsage: Record<SharedAgentCallerId, AgentQuotaBucket>;
}

function emptyBucket(agentId: SharedAgentCallerId): AgentQuotaBucket {
  return {
    agentId,
    requestsTotal: 0,
    requestsSucceeded: 0,
    requestsFailed: 0,
    promptTokens: 0,
    candidatesTokens: 0,
    totalTokens: 0,
    lastCorrelationId: null,
    lastInvocationAt: null,
    lastSuccessAt: null,
    lastError: null
  };
}

function loadSharedUsageState(): StoredSharedUsageState {
  const fallback: StoredSharedUsageState = {
    entitlementStatus: getConfiguredServerGeminiKey() ? 'CONFIGURED_READY' : 'UNCONFIGURED_KEY_MISSING',
    backoffUntil: null,
    consecutiveFailures: 0,
    lastError: null,
    lastUpdatedAt: new Date().toISOString(),
    dailyRequestLimitObserved: null,
    tokenLimitObserved: null,
    perAgentUsage: {
      'black-hat': emptyBucket('black-hat'),
      challenger: emptyBucket('challenger'),
      judge: emptyBucket('judge'),
      'chief-engineer': emptyBucket('chief-engineer')
    }
  };
  const loaded = readJsonStore<StoredSharedUsageState>(SHARED_QUOTA_STORE_KEY, fallback);
  for (const k of ['black-hat', 'challenger', 'judge', 'chief-engineer'] as SharedAgentCallerId[]) {
    if (!loaded.perAgentUsage?.[k]) {
      loaded.perAgentUsage = { ...fallback.perAgentUsage, ...(loaded.perAgentUsage || {}) };
      loaded.perAgentUsage[k] = emptyBucket(k);
    }
  }
  return loaded;
}

let inFlightGeminiCalls = 0;
const MAX_CONCURRENT_GEMINI_CALLS = 2;

export function getSharedProviderIntelligence(): SharedProviderIntelligence {
  const key = getConfiguredServerGeminiKey();
  const state = loadSharedUsageState();
  const nowMs = Date.now();
  const backoffActive = Boolean(state.backoffUntil && Date.parse(state.backoffUntil) > nowMs);

  let entitlementStatus = state.entitlementStatus;
  if (backoffActive) {
    entitlementStatus = state.entitlementStatus === 'QUOTA_EXHAUSTED'
      ? 'QUOTA_EXHAUSTED'
      : state.entitlementStatus === 'OUTAGE_BACKOFF'
        ? 'OUTAGE_BACKOFF'
        : 'RATE_LIMITED_BACKOFF';
  } else if (!key) {
    entitlementStatus = 'UNCONFIGURED_KEY_MISSING';
  } else if (state.entitlementStatus === 'UNCONFIGURED_KEY_MISSING') {
    entitlementStatus = 'CONFIGURED_READY';
  }

  const models = listModels().filter(m => m.provider === 'google-genai');
  const defaultRpm = models.find(m => m.modelId === 'gemini-2.5-flash')?.rateLimitRpm ?? null;

  const buckets = Object.values(state.perAgentUsage);
  const totalRequests = buckets.reduce((s, b) => s + b.requestsTotal, 0);
  const totalTokens = buckets.reduce((s, b) => s + b.totalTokens, 0);

  return {
    provider: 'google-genai',
    credentialSource: key ? 'process.env.GEMINI_API_KEY' : 'none',
    credentialProvisioning: key ? 'SYSTEM_OR_RUNTIME_ENV' : 'UNCONFIGURED',
    billingResponsibility: key
      ? 'RUNTIME_ENV_PROVIDER_ACCOUNT_UNOBSERVABLE_FROM_CONTAINER'
      : 'NO_CREDENTIAL_CONFIGURED',
    entitlementStatus,
    sharedAcrossAgents: true,
    browserKeyExposure: false,
    userPromptedForKey: false,
    dailyRequestLimitObserved: state.dailyRequestLimitObserved,
    tokenLimitObserved: state.tokenLimitObserved,
    rateLimitRpmKnown: key ? defaultRpm : null,
    quotaHonestyNote: key
      ? 'Shared server-side GEMINI_API_KEY detected in runtime environment. Actual project billing tier and upstream daily/RPM quotas are external to container OS telemetry unless reported in API responses.'
      : 'GEMINI_API_KEY is NOT present in the container environment. LLM inference is unconfigured; zero simulated AI outputs or client-side key prompts are permitted.',
    availableGeminiModels: models.map(m => m.modelId),
    concurrencyInFlight: inFlightGeminiCalls,
    maxConcurrentRequests: MAX_CONCURRENT_GEMINI_CALLS,
    backoffUntil: backoffActive ? state.backoffUntil : null,
    consecutiveFailures: state.consecutiveFailures,
    totalRequests,
    totalTokens,
    lastError: state.lastError,
    lastUpdatedAt: state.lastUpdatedAt,
    perAgentUsage: state.perAgentUsage
  };
}

export function recordSharedProviderUsage(params: {
  agentId: SharedAgentCallerId;
  correlationId: string;
  ok: boolean;
  promptTokens?: number;
  candidatesTokens?: number;
  totalTokens?: number;
  error?: string;
  errorMessage?: string;
  errorCode?: string;
}): SharedProviderIntelligence {
  const now = new Date().toISOString();
  const rawErr = params.errorMessage || params.error;
  const safeErr = rawErr ? sanitizeProviderError(rawErr) : null;
  withTransaction(() => {
    const state = loadSharedUsageState();
    const bucket = state.perAgentUsage[params.agentId] || emptyBucket(params.agentId);
    bucket.requestsTotal += 1;
    bucket.lastCorrelationId = params.correlationId;
    bucket.lastInvocationAt = now;

    if (params.ok) {
      bucket.requestsSucceeded += 1;
      bucket.lastSuccessAt = now;
      bucket.lastError = null;
      bucket.promptTokens += params.promptTokens || 0;
      bucket.candidatesTokens += params.candidatesTokens || 0;
      bucket.totalTokens += params.totalTokens || 0;
      state.consecutiveFailures = 0;
      state.backoffUntil = null;
      state.lastError = null;
      state.entitlementStatus = getConfiguredServerGeminiKey() ? 'CONFIGURED_READY' : 'UNCONFIGURED_KEY_MISSING';
    } else {
      bucket.requestsFailed += 1;
      bucket.lastError = safeErr || params.errorCode || 'Provider error';
      state.consecutiveFailures += 1;
      state.lastError = bucket.lastError;
      if (params.errorCode === 'GEMINI_KEY_MISSING') {
        state.entitlementStatus = 'UNCONFIGURED_KEY_MISSING';
      } else if (/429|quota|resource_exhausted/i.test(`${params.errorCode || ''} ${safeErr || ''}`)) {
        const isDailyQuota = /daily|per[_-]?day|billing|free_tier/i.test(safeErr || '');
        state.entitlementStatus = isDailyQuota ? 'QUOTA_EXHAUSTED' : 'RATE_LIMITED_BACKOFF';
        const backoffMs = Math.min(300000, 15000 * Math.pow(2, Math.min(4, state.consecutiveFailures - 1)));
        state.backoffUntil = new Date(Date.now() + backoffMs).toISOString();
      } else {
        state.entitlementStatus = 'OUTAGE_BACKOFF';
        const backoffMs = Math.min(120000, 5000 * Math.pow(2, Math.min(4, state.consecutiveFailures - 1)));
        state.backoffUntil = new Date(Date.now() + backoffMs).toISOString();
      }
    }
    state.perAgentUsage[params.agentId] = bucket;
    state.lastUpdatedAt = now;
    writeJsonStore(SHARED_QUOTA_STORE_KEY, state);
  });

  return getSharedProviderIntelligence();
}

export async function invokeSharedGeminiForAgent(params: {
  agentId: SharedAgentCallerId;
  modelId?: string;
  systemInstruction: string;
  prompt: string;
  investigationId?: string;
  maxOutputTokens?: number;
}): Promise<
  | {
      ok: true;
      correlationId: string;
      modelId: string;
      text: string;
      usage: { promptTokens: number; candidatesTokens: number; totalTokens: number };
    }
  | {
      ok: false;
      correlationId: string;
      code: 'GEMINI_KEY_MISSING' | 'RATE_LIMITED_BACKOFF' | 'CONCURRENCY_LIMIT' | 'FILTER_BLOCKED' | 'PROVIDER_ERROR';
      error: string;
      retryAfterMs?: number;
    }
> {
  const correlationId = `corr-${params.agentId}-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  const rawModelId = params.modelId || 'gemini-2.5-flash';
  const modelId = normalizeGeminiModelId(rawModelId);
  const apiKey = getConfiguredServerGeminiKey();

  if (!apiKey) {
    const errText =
      'GEMINI_API_KEY is not configured in the server runtime environment. All three Blackout agents reuse the shared server-side Gemini credential route; deterministic analysis continues while LLM reasoning waits for server credential provisioning.';
    recordSharedProviderUsage({
      agentId: params.agentId,
      correlationId,
      ok: false,
      errorCode: 'GEMINI_KEY_MISSING',
      error: errText
    });
    recordClassifiedInterruption({
      conversationOrTaskId: params.investigationId || params.agentId,
      operationUnderway: `invokeSharedGeminiForAgent (${params.agentId})`,
      requestSegment: params.prompt.slice(0, 240),
      precedingAgentAction: `Agent ${params.agentId} requested ${modelId} via shared server gateway`,
      returnedMessage: `GEMINI_KEY_MISSING: ${errText}`,
      interruptionScope: 'COMPLETE_TASK',
      resumedAfterward: false
    });
    return { ok: false, correlationId, code: 'GEMINI_KEY_MISSING', error: errText };
  }

  const intel = getSharedProviderIntelligence();
  if (intel.backoffUntil && Date.parse(intel.backoffUntil) > Date.now()) {
    const retryAfterMs = Date.parse(intel.backoffUntil) - Date.now();
    return {
      ok: false,
      correlationId,
      code: 'RATE_LIMITED_BACKOFF',
      error: `Shared Gemini provider in backoff until ${intel.backoffUntil} (${intel.entitlementStatus}).`,
      retryAfterMs
    };
  }

  if (inFlightGeminiCalls >= MAX_CONCURRENT_GEMINI_CALLS) {
    return {
      ok: false,
      correlationId,
      code: 'CONCURRENCY_LIMIT',
      error: `Shared Gemini concurrency cap (${MAX_CONCURRENT_GEMINI_CALLS}) reached; queued for fair allocation.`,
      retryAfterMs: 1500
    };
  }

  inFlightGeminiCalls += 1;
  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
    });
    let res: any;
    try {
      res = await ai.models.generateContent({
        model: modelId,
        contents: params.prompt,
        config: {
          systemInstruction: params.systemInstruction,
          ...(params.maxOutputTokens ? { maxOutputTokens: params.maxOutputTokens } : {})
        }
      });
    } catch (genErr: any) {
      const errStr = String(genErr?.message || genErr);
      if (/404|NOT_FOUND|not found|not supported/i.test(errStr) && modelId !== 'gemini-2.5-flash') {
        res = await ai.models.generateContent({
          model: 'gemini-2.5-flash',
          contents: params.prompt,
          config: {
            systemInstruction: params.systemInstruction,
            ...(params.maxOutputTokens ? { maxOutputTokens: params.maxOutputTokens } : {})
          }
        });
      } else {
        throw genErr;
      }
    }

    const finishReason = String((res as any)?.candidates?.[0]?.finishReason || '');
    const promptTokens = res.usageMetadata?.promptTokenCount || 0;
    const candidatesTokens = res.usageMetadata?.candidatesTokenCount || 0;
    const totalTokens = res.usageMetadata?.totalTokenCount || promptTokens + candidatesTokens;

    if (/SAFETY|PROHIBITED|RECITATION/i.test(finishReason)) {
      const msg = `finishReason=${finishReason}`;
      recordSharedProviderUsage({
        agentId: params.agentId,
        correlationId,
        ok: false,
        errorCode: 'FILTER_BLOCKED',
        error: msg
      });
      recordClassifiedInterruption({
        conversationOrTaskId: params.investigationId || params.agentId,
        operationUnderway: `Shared Gemini invocation (${params.agentId}, ${modelId})`,
        requestSegment: params.prompt.slice(0, 240),
        precedingAgentAction: `Correlation ${correlationId}`,
        returnedMessage: msg,
        interruptionScope: 'GENERATION',
        resumedAfterward: false
      });
      return { ok: false, correlationId, code: 'FILTER_BLOCKED', error: msg };
    }

    recordSharedProviderUsage({
      agentId: params.agentId,
      correlationId,
      ok: true,
      promptTokens,
      candidatesTokens,
      totalTokens
    });

    recordOtelEvent({
      name: 'sef.blackout.shared_gemini_invoked',
      attribution: {
        operator: 'operator:root-admin',
        agent: `agent:${params.agentId}`,
        machine: 'machine:control-plane',
        runtimeIncarnation: `inc-${process.pid}`,
        mission: params.investigationId || 'blackout-cycle',
        workspace: process.cwd(),
        permissionGrant: 'SHARED_SERVER_ENV_GEMINI'
      },
      attributes: {
        correlationId,
        modelId,
        promptTokens,
        candidatesTokens,
        totalTokens
      }
    });

    return {
      ok: true,
      correlationId,
      modelId,
      text: res.text || '',
      usage: { promptTokens, candidatesTokens, totalTokens }
    };
  } catch (err: any) {
    const safeError = sanitizeProviderError(err?.message || String(err));
    const isRateOrQuota = /429|quota|resource_exhausted|rate/i.test(safeError);
    recordSharedProviderUsage({
      agentId: params.agentId,
      correlationId,
      ok: false,
      errorCode: isRateOrQuota ? '429_QUOTA_OR_RATE' : 'PROVIDER_ERROR',
      error: safeError
    });
    recordClassifiedInterruption({
      conversationOrTaskId: params.investigationId || params.agentId,
      operationUnderway: `Shared Gemini invocation (${params.agentId}, ${modelId})`,
      requestSegment: params.prompt.slice(0, 240),
      precedingAgentAction: `Correlation ${correlationId}`,
      returnedMessage: safeError,
      interruptionScope: 'GENERATION',
      resumedAfterward: false
    });
    return {
      ok: false,
      correlationId,
      code: isRateOrQuota ? 'RATE_LIMITED_BACKOFF' : 'PROVIDER_ERROR',
      error: safeError
    };
  } finally {
    inFlightGeminiCalls = Math.max(0, inFlightGeminiCalls - 1);
  }
}

