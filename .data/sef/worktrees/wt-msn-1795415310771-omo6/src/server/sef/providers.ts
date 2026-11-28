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

const MODELS_FILE = 'model-registry.json';
const CLEARED_SPDX_LICENSES = new Set([
  'Apache-2.0',
  'MIT',
  'BSD-3-Clause',
  'BSD-2-Clause',
  'ISC',
  'MPL-2.0'
]);

function defaultModels(): ModelRegistryEntry[] {
  const localEndpoint = process.env.LOCAL_LLM_BASE_URL || process.env.OLLAMA_BASE_URL || '';
  const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY?.trim());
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
      costPer1MTokensUsd: 0.15,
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
      contextWindow: 1000000,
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
      contextWindow: 1000000,
      supportsTools: true,
      supportsStreaming: true,
      costPer1MTokensUsd: 1.25,
      rateLimitRpm: 360,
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

  // Merge any newly introduced built-in defaults (e.g., gemini-2.5-flash) without discarding stored probe results
  const merged = [...saved];
  for (const d of defaults) {
    if (!merged.some(m => m.modelId === d.modelId) && d.modelId !== 'deterministic-big5-coordinator') {
      merged.unshift(d);
    }
  }

  // Reconcile unverified external models so missing credentials NEVER stay stale/falsely operational
  const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY?.trim());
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
    const apiKey = process.env.GEMINI_API_KEY?.trim();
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
    const apiKey = process.env.GEMINI_API_KEY?.trim();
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
