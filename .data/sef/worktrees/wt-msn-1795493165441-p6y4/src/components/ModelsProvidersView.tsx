import React, { useState } from 'react';
import { ModelLifecycleState, ModelRegistryEntry } from '../server/sef/types';
import { apiAuthFetch } from '../utils/workspaceApi';
import { Cpu, Activity, Plus, Lock, CheckCircle2, AlertTriangle } from 'lucide-react';

interface ModelsProvidersViewProps {
  isAuthenticated: boolean;
  onFocusAuth: () => void;
  models: ModelRegistryEntry[];
  onRefreshOverview: () => Promise<void>;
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
