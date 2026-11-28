import React, { useState, useEffect, useCallback } from 'react';
import { ModelLifecycleState, ModelRegistryEntry } from '../server/sef/types';
import { apiAuthFetch } from '../utils/workspaceApi';
import { Cpu, Activity, Plus, Lock, CheckCircle2, AlertTriangle, Globe, Play, RefreshCw } from 'lucide-react';

interface ModelsProvidersViewProps {
  isAuthenticated: boolean;
  onFocusAuth: () => void;
  models: ModelRegistryEntry[];
  onRefreshOverview: () => Promise<void>;
}

interface UniversalAdapterSpec {
  providerId: 'google-genai' | 'openai-compatible' | 'xai-grok' | 'local-ollama' | 'browser-tool';
  displayName: string;
  configured: boolean;
  models: Array<{
    modelId: string;
    displayName: string;
    contextWindow: number;
    supportsStreaming: boolean;
    supportsTools: boolean;
    costPer1MTokensUsd: number;
  }>;
}

interface UniversalProbeReport {
  providerId: string;
  displayName: string;
  status: 'operational' | 'authenticated' | 'configured' | 'unconfigured' | 'unreachable';
  latencyMs: number | null;
  modelsCount: number;
  lastCheckedAt: string;
  error?: string | null;
}

const LIFECYCLE_STAGES: ModelLifecycleState[] = [
  'discovered',
  'supported',
  'configured',
  'authenticated',
  'available',
  'tested',
  'operational'
];

export const ModelsProvidersView: React.FC<ModelsProvidersViewProps> = ({
  isAuthenticated,
  onFocusAuth,
  models,
  onRefreshOverview
}) => {
  const [probingId, setProbingId] = useState<string | null>(null);
  const [probingAll, setProbingAll] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [newModelId, setNewModelId] = useState('');
  const [newProvider, setNewProvider] = useState<ModelRegistryEntry['provider']>('openai-compatible-local');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newEndpointUrl, setNewEndpointUrl] = useState('http://127.0.0.1:11434');

  // Universal Multi-Provider Adapters state
  const [universalAdapters, setUniversalAdapters] = useState<UniversalAdapterSpec[]>([]);
  const [universalProbes, setUniversalProbes] = useState<Record<string, UniversalProbeReport>>({});
  const [loadingUniversal, setLoadingUniversal] = useState(false);
  const [probingUniversal, setProbingUniversal] = useState(false);

  // Interactive adapter inference runner
  const [selectedAdapterId, setSelectedAdapterId] = useState<UniversalAdapterSpec['providerId']>('browser-tool');
  const [selectedAdapterModel, setSelectedAdapterModel] = useState('');
  const [adapterPrompt, setAdapterPrompt] = useState('Verify provider adapter routing and deterministic response envelope.');
  const [runningInference, setRunningInference] = useState(false);
  const [inferenceResult, setInferenceResult] = useState<{
    ok: boolean;
    providerId: string;
    modelId: string;
    text: string;
    latencyMs: number;
    tokensUsed?: { prompt: number; completion: number; total: number };
    error?: string;
  } | null>(null);

  const loadUniversalAdapters = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoadingUniversal(true);
    try {
      const res = await apiAuthFetch('/api/v1/providers/universal');
      const json = await res.json();
      if (res.ok && json?.success && Array.isArray(json.data)) {
        setUniversalAdapters(json.data);
      }
    } catch {
      // handled cleanly by view state
    } finally {
      setLoadingUniversal(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (isAuthenticated) {
      loadUniversalAdapters();
    }
  }, [isAuthenticated, loadUniversalAdapters]);

  if (!isAuthenticated) {
    return (
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-8 text-center space-y-4">
        <Lock className="w-7 h-7 text-amber-600 mx-auto" />
        <div className="text-sm font-semibold">Sign In Required to View &amp; Probe Model Providers</div>
        <button
          onClick={onFocusAuth}
          className="px-4 py-2 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md"
        >
          Operator Sign-In
        </button>
      </div>
    );
  }

  const handleProbe = async (modelId: string) => {
    setProbingId(modelId);
    setFeedback(null);
    try {
      const res = await apiAuthFetch(`/api/sef/models/${encodeURIComponent(modelId)}/probe`, { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setFeedback(`Probe result for ${data.modelId}: state=${data.lifecycleState}${data.lastError ? ` — ${data.lastError}` : ' (verified operational)'}`);
        await onRefreshOverview();
      } else {
        setFeedback(`Probe failed: ${data.error}`);
      }
    } finally {
      setProbingId(null);
    }
  };

  const handleProbeAll = async () => {
    setProbingAll(true);
    setFeedback('Running batch health & latency probe across all registered models...');
    try {
      for (const m of models) {
        await apiAuthFetch(`/api/sef/models/${encodeURIComponent(m.modelId)}/probe`, { method: 'POST' });
      }
      await onRefreshOverview();
      setFeedback('Batch health probe completed successfully across all model adapters.');
    } finally {
      setProbingAll(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newModelId.trim() || !newDisplayName.trim()) return;
    const res = await apiAuthFetch('/api/sef/models/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        modelId: newModelId.trim(),
        provider: newProvider,
        displayName: newDisplayName.trim(),
        endpointUrl: newProvider === 'openai-compatible-local' ? newEndpointUrl.trim() : undefined,
        supportsStreaming: true
      })
    });
    if (res.ok) {
      setNewModelId('');
      setNewDisplayName('');
      setFeedback(`Registered custom adapter ${newModelId.trim()} in discovered state.`);
      await onRefreshOverview();
    }
  };

  const handleProbeUniversal = async () => {
    setProbingUniversal(true);
    setFeedback(null);
    try {
      const res = await apiAuthFetch('/api/v1/providers/universal/probe', { method: 'POST' });
      const json = await res.json();
      if (res.ok && json?.success && Array.isArray(json.data)) {
        const mapped: Record<string, UniversalProbeReport> = {};
        for (const r of json.data) {
          mapped[r.providerId] = r;
        }
        setUniversalProbes(mapped);
        const opCount = json.data.filter((r: UniversalProbeReport) => r.status === 'operational').length;
        setFeedback(`Probed ${json.data.length} universal provider adapters (${opCount} operational).`);
      } else {
        setFeedback(`Universal probe failed: ${json?.error?.message || 'HTTP ' + res.status}`);
      }
    } finally {
      setProbingUniversal(false);
    }
  };

  const handleRunAdapterInference = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adapterPrompt.trim() || runningInference) return;
    setRunningInference(true);
    setInferenceResult(null);
    try {
      const res = await apiAuthFetch('/api/v1/providers/universal/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          providerId: selectedAdapterId,
          modelId: selectedAdapterModel.trim() || undefined,
          prompt: adapterPrompt.trim()
        })
      });
      const json = await res.json();
      if (res.ok && json?.success && json.data) {
        setInferenceResult(json.data);
      } else {
        setInferenceResult({
          ok: false,
          providerId: selectedAdapterId,
          modelId: selectedAdapterModel || 'default',
          text: '',
          latencyMs: 0,
          error: json?.error?.message || `HTTP ${res.status}`
        });
      }
    } finally {
      setRunningInference(false);
    }
  };

  const activeAdapterSpec = universalAdapters.find(a => a.providerId === selectedAdapterId);

  const probeStatusStyle = (status?: UniversalProbeReport['status'], configured?: boolean) => {
    if (status === 'operational') return 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800';
    if (status === 'authenticated' || status === 'configured') return 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800';
    if (status === 'unreachable' || status === 'unconfigured') return 'text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800';
    return configured
      ? 'text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/40 border-sky-200 dark:border-sky-800'
      : 'text-neutral-600 dark:text-neutral-400 bg-neutral-100 dark:bg-neutral-800 border-neutral-200 dark:border-neutral-700';
  };

  return (
    <div className="space-y-5">
      {/* Header & Lifecycle Legend */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
              <Cpu className="w-4 h-4" />
              <span>Model &amp; Provider Lifecycle Registry</span>
            </h2>
            <p className="text-xs text-neutral-500 mt-0.5">
              Explicit honesty across all 7 capability stages. Unkeyed or unreachable models never claim operational status.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              onClick={handleProbeAll}
              disabled={probingAll}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md hover:opacity-90 disabled:opacity-50"
            >
              <Activity className={`w-3.5 h-3.5 ${probingAll ? 'animate-spin' : ''}`} />
              <span>{probingAll ? 'Probing All...' : 'Run Batch Health Probe'}</span>
            </button>
            <span className="text-xs font-mono text-neutral-500">
              {models.filter(m => m.lifecycleState === 'operational').length} / {models.length} operational
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono pt-1">
          {LIFECYCLE_STAGES.map((stage, i) => (
            <React.Fragment key={stage}>
              <span className="px-2 py-0.5 border border-neutral-200 dark:border-neutral-700 rounded text-neutral-700 dark:text-neutral-300">
                {stage}
              </span>
              {i < LIFECYCLE_STAGES.length - 1 && <span className="text-neutral-400">→</span>}
            </React.Fragment>
          ))}
        </div>
      </div>

      {feedback && (
        <div className="px-4 py-2.5 bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg text-xs font-mono">
          {feedback}
        </div>
      )}

      {/* Model Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {models.map(m => {
          const currentIdx = LIFECYCLE_STAGES.indexOf(m.lifecycleState);
          const isOperational = m.lifecycleState === 'operational';
          return (
            <div key={m.modelId} className="min-w-0 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3">
              <div className="flex items-start justify-between gap-3 min-w-0">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 break-words">
                    {m.displayName}
                  </div>
                  <div className="text-[11px] font-mono text-neutral-500 break-all">
                    {m.modelId} · provider={m.provider}
                  </div>
                </div>
                <button
                  onClick={() => handleProbe(m.modelId)}
                  disabled={probingId === m.modelId}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 shrink-0 disabled:opacity-40"
                >
                  <Activity className="w-3 h-3" />
                  <span>{probingId === m.modelId ? 'Probing...' : 'Probe Live'}</span>
                </button>
              </div>

              {/* 7-stage progress indicator */}
              <div className="grid grid-cols-7 gap-1">
                {LIFECYCLE_STAGES.map((st, idx) => {
                  const reached = idx <= currentIdx;
                  return (
                    <div key={st} className="space-y-1">
                      <div
                        className={`h-1.5 rounded-sm ${
                          reached
                            ? isOperational
                              ? 'bg-emerald-600'
                              : 'bg-amber-500'
                            : 'bg-neutral-200 dark:bg-neutral-800'
                        }`}
                      />
                      <div className="text-[9px] font-mono text-neutral-500 truncate text-center">
                        {st}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono text-neutral-600 dark:text-neutral-400">
                <span>State: <strong className={isOperational ? 'text-emerald-600' : 'text-amber-600'}>{m.lifecycleState}</strong></span>
                <span>Context: {m.contextWindow ? m.contextWindow.toLocaleString() : 'n/a'}</span>
                <span>Tools: {m.supportsTools ? 'yes' : 'no'}</span>
                <span>Stream: {m.supportsStreaming ? 'yes' : 'no'}</span>
                <span>Cost/1M: {m.costPer1MTokensUsd !== null ? `$${m.costPer1MTokensUsd}` : 'n/a'}</span>
                <span>RPM: {m.rateLimitRpm ?? 'local'}</span>
              </div>

              {m.lastError ? (
                <div className="p-2.5 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded text-[11px] text-amber-800 dark:text-amber-200 flex items-start gap-2 min-w-0">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span className="min-w-0 flex-1 break-all">{m.lastError}</span>
                </div>
              ) : (
                <div className="p-2 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 rounded text-[11px] text-emerald-800 dark:text-emerald-200 flex items-center gap-2 min-w-0">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="min-w-0 flex-1 break-words">Ready {m.lastHealthCheckAt ? `(checked ${new Date(m.lastHealthCheckAt).toLocaleTimeString()})` : ''}</span>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Universal Multi-Provider Adapters Panel */}
      <section className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-neutral-100 dark:border-neutral-800">
          <div>
            <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
              <Globe className="w-4 h-4" />
              <span>Universal Multi-Provider Adapters</span>
            </h3>
            <p className="text-xs text-neutral-500 mt-0.5">
              Unified runtime gateway across Gemini, ChatGPT/OpenAI, xAI Grok, Local Ollama, and Deterministic AST Engine.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={loadUniversalAdapters}
              disabled={loadingUniversal}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingUniversal ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={handleProbeUniversal}
              disabled={probingUniversal}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md hover:opacity-90 disabled:opacity-50"
            >
              <Activity className={`w-3.5 h-3.5 ${probingUniversal ? 'animate-spin' : ''}`} />
              <span>{probingUniversal ? 'Probing Adapters...' : 'Probe Universal Adapters'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {universalAdapters.map(adapter => {
            const probe = universalProbes[adapter.providerId];
            return (
              <div
                key={adapter.providerId}
                className="border border-neutral-200 dark:border-neutral-800 rounded-md p-3 space-y-2 bg-neutral-50/50 dark:bg-neutral-950/30"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 break-words">
                      {adapter.displayName}
                    </div>
                    <div className="text-[11px] font-mono text-neutral-500">
                      {adapter.providerId} · {adapter.models.length} models
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 text-[10px] font-mono font-semibold border rounded shrink-0 ${probeStatusStyle(probe?.status, adapter.configured)}`}
                  >
                    {probe ? probe.status : adapter.configured ? 'configured' : 'unconfigured'}
                  </span>
                </div>

                <div className="text-[11px] font-mono text-neutral-600 dark:text-neutral-400 space-y-0.5">
                  <div>
                    Models: {adapter.models.map(m => m.modelId).join(', ')}
                  </div>
                  {probe && (
                    <div>
                      Latency: {probe.latencyMs !== null ? `${probe.latencyMs}ms` : 'n/a'} · Checked:{' '}
                      {new Date(probe.lastCheckedAt).toLocaleTimeString()}
                    </div>
                  )}
                </div>

                {probe?.error && (
                  <div className="text-[11px] font-mono text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 rounded p-2 break-words">
                    {probe.error}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Interactive Adapter Inference Runner */}
        <form
          onSubmit={handleRunAdapterInference}
          className="border-t border-neutral-100 dark:border-neutral-800 pt-4 space-y-3 text-xs"
        >
          <div className="font-semibold text-neutral-900 dark:text-neutral-100">
            Test Universal Adapter Inference (<code className="font-mono">POST /api/v1/providers/universal/generate</code>)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <select
              value={selectedAdapterId}
              onChange={e => {
                setSelectedAdapterId(e.target.value as UniversalAdapterSpec['providerId']);
                setSelectedAdapterModel('');
              }}
              aria-label="Universal provider adapter"
              className="px-2.5 py-2 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded font-mono"
            >
              {(universalAdapters.length > 0
                ? universalAdapters
                : [
                    { providerId: 'browser-tool', displayName: 'Deterministic AST Engine (Zero-LLM)' },
                    { providerId: 'google-genai', displayName: 'Google Gemini' },
                    { providerId: 'openai-compatible', displayName: 'OpenAI-Compatible' },
                    { providerId: 'xai-grok', displayName: 'xAI Grok' },
                    { providerId: 'local-ollama', displayName: 'Local Ollama' }
                  ]
              ).map(a => (
                <option key={a.providerId} value={a.providerId}>
                  {a.providerId} ({a.displayName})
                </option>
              ))}
            </select>

            <input
              type="text"
              value={selectedAdapterModel}
              onChange={e => setSelectedAdapterModel(e.target.value)}
              placeholder={
                activeAdapterSpec?.models[0]?.modelId
                  ? `Model override (default: ${activeAdapterSpec.models[0].modelId})`
                  : 'Optional modelId override'
              }
              aria-label="Optional model ID"
              className="sm:col-span-2 px-2.5 py-2 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
            />
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <textarea
              rows={2}
              value={adapterPrompt}
              onChange={e => setAdapterPrompt(e.target.value)}
              placeholder="Enter prompt to dispatch through the selected provider adapter..."
              aria-label="Adapter test prompt"
              className="flex-1 px-2.5 py-2 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
            />
            <button
              type="submit"
              disabled={runningInference || !adapterPrompt.trim()}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 font-semibold bg-emerald-700 hover:bg-emerald-600 text-white rounded disabled:opacity-40 shrink-0 self-start sm:self-stretch"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{runningInference ? 'Executing...' : 'Invoke Adapter'}</span>
            </button>
          </div>

          {inferenceResult && (
            <div
              className={`p-3 rounded border font-mono text-[11px] space-y-1.5 ${
                inferenceResult.ok
                  ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-100'
                  : 'bg-rose-50/70 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-100'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                <span>
                  {inferenceResult.ok ? 'OK' : 'FAILED'} · {inferenceResult.providerId} / {inferenceResult.modelId}
                </span>
                <span>
                  {inferenceResult.latencyMs}ms
                  {inferenceResult.tokensUsed ? ` · ${inferenceResult.tokensUsed.total} tokens` : ''}
                </span>
              </div>
              {inferenceResult.error ? (
                <div className="break-words">{inferenceResult.error}</div>
              ) : (
                <pre className="whitespace-pre-wrap break-words text-neutral-900 dark:text-neutral-100 bg-white/70 dark:bg-neutral-950/60 p-2 rounded border border-neutral-200 dark:border-neutral-800">
                  {inferenceResult.text}
                </pre>
              )}
            </div>
          )}
        </form>
      </section>

      {/* Register Custom Model Adapter */}
      <form
        onSubmit={handleRegister}
        className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3 text-xs"
      >
        <div className="font-semibold flex items-center gap-1.5 text-neutral-900 dark:text-neutral-100">
          <Plus className="w-3.5 h-3.5" />
          <span>Register Model Adapter</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          <input
            type="text"
            value={newModelId}
            onChange={e => setNewModelId(e.target.value)}
            placeholder="Model ID (e.g. qwen2.5-coder:32b)"
            className="px-2.5 py-2 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
          />
          <input
            type="text"
            value={newDisplayName}
            onChange={e => setNewDisplayName(e.target.value)}
            placeholder="Display Name"
            className="px-2.5 py-2 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
          />
          <select
            value={newProvider}
            onChange={e => setNewProvider(e.target.value as any)}
            className="px-2.5 py-2 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
          >
            <option value="openai-compatible-local">Local OpenAI-Compatible</option>
            <option value="google-genai">Google GenAI</option>
            <option value="anthropic-compatible">Anthropic-Compatible</option>
          </select>
          <input
            type="text"
            value={newEndpointUrl}
            onChange={e => setNewEndpointUrl(e.target.value)}
            placeholder="Endpoint URL (if local)"
            className="px-2.5 py-2 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
          />
        </div>
        <button
          type="submit"
          disabled={!newModelId.trim() || !newDisplayName.trim()}
          className="px-4 py-2 font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded disabled:opacity-40"
        >
          Register &amp; Probe Separately
        </button>
      </form>
    </div>
  );
};
