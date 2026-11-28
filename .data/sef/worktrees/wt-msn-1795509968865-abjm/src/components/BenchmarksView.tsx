import React, { useState, useEffect, useCallback } from 'react';
import { apiAuthFetch } from '../utils/workspaceApi';
import {
  Gauge,
  Play,
  RefreshCw,
  Lock,
  CheckCircle2,
  XCircle,
  Clock,
  ShieldCheck,
  Zap,
  Award
} from 'lucide-react';

interface BenchmarksViewProps {
  isAuthenticated: boolean;
  onFocusAuth: () => void;
}

interface BenchmarkDefinitionClient {
  benchmarkId: string;
  name: string;
  category: string;
  description: string;
  repeatableTarget: string;
  evaluationCriteria: string[];
}

interface BenchmarkRunClient {
  runId: string;
  benchmarkId: string;
  suiteName: string;
  providerId: string;
  modelId: string;
  score: number;
  durationMs: number;
  metrics: {
    correctnessScore: number;
    latencyMs: number;
    securityScore: number;
    efficiencyScore: number;
    reproducibilityScore: number;
    compositeScore: number;
    notes: string[];
  };
  status: 'PASSED' | 'FAILED' | 'ERROR';
  createdAt: string;
}

export default function BenchmarksView({ isAuthenticated, onFocusAuth }: BenchmarksViewProps) {
  const [definitions, setDefinitions] = useState<BenchmarkDefinitionClient[]>([]);
  const [history, setHistory] = useState<BenchmarkRunClient[]>([]);
  const [selectedProvider, setSelectedProvider] = useState<string>('browser-tool');
  const [loading, setLoading] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [runningAll, setRunningAll] = useState(false);
  const [suiteSummary, setSuiteSummary] = useState<{
    averageScore: number;
    totalDurationMs: number;
    allPassed: boolean;
    count: number;
  } | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadBenchmarks = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoading(true);
    try {
      const res = await apiAuthFetch('/api/v1/benchmarks');
      if (res.ok) {
        const json = await res.json();
        setDefinitions(json.data?.definitions || []);
        setHistory(json.data?.history || []);
      }
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    loadBenchmarks();
  }, [loadBenchmarks]);

  if (!isAuthenticated) {
    return (
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-8 text-center space-y-4">
        <Lock className="w-7 h-7 text-amber-600 mx-auto" />
        <div className="text-sm font-semibold">Sign In Required to Access Benchmark &amp; Evaluation Lab</div>
        <button
          onClick={onFocusAuth}
          className="px-4 py-2 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md"
        >
          Operator Sign-In
        </button>
      </div>
    );
  }

  const handleRunSingle = async (benchmarkId: string) => {
    setRunningId(benchmarkId);
    setFeedback(null);
    try {
      const res = await apiAuthFetch(`/api/v1/benchmarks/${encodeURIComponent(benchmarkId)}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ providerId: selectedProvider })
      });
      const json = await res.json();
      if (res.ok && json.data) {
        const run: BenchmarkRunClient = json.data;
        setFeedback(`Executed ${run.benchmarkId}: status=${run.status}, compositeScore=${run.score}/100 (${run.durationMs}ms).`);
        await loadBenchmarks();
      } else {
        setFeedback(`Benchmark failed: ${json.error?.message || res.statusText}`);
      }
    } finally {
      setRunningId(null);
    }
  };

  const handleRunAll = async () => {
    setRunningAll(true);
    setFeedback('Running full repeatable evaluation suite...');
    try {
      const res = await apiAuthFetch('/api/v1/benchmarks/run-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}'
      });
      const json = await res.json();
      if (res.ok && json.data) {
        setSuiteSummary({
          averageScore: json.data.averageScore,
          totalDurationMs: json.data.totalDurationMs,
          allPassed: json.data.allPassed,
          count: (json.data.results || []).length
        });
        setFeedback(
          `Suite complete: ${(json.data.results || []).length} tasks, avg=${json.data.averageScore}/100, allPassed=${String(json.data.allPassed)} (${json.data.totalDurationMs}ms).`
        );
        await loadBenchmarks();
      } else {
        setFeedback(`Suite failed: ${json.error?.message || res.statusText}`);
      }
    } finally {
      setRunningAll(false);
    }
  };

  const latestByBenchmark = new Map<string, BenchmarkRunClient>();
  for (const r of history) {
    if (!latestByBenchmark.has(r.benchmarkId)) {
      latestByBenchmark.set(r.benchmarkId, r);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header & Global Controls */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
              <Gauge className="w-4 h-4" />
              <span>Benchmark &amp; Evaluation Lab</span>
            </h2>
            <p className="text-xs text-neutral-500 mt-0.5">
              Repeatable engineering regression benchmarks, deterministic security probes, cryptographic verification checks, and SQLite-backed score comparisons.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              value={selectedProvider}
              onChange={e => setSelectedProvider(e.target.value)}
              aria-label="Select evaluation provider context"
              className="px-2.5 py-1.5 text-xs font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md"
            >
              <option value="browser-tool">browser-tool (Deterministic)</option>
              <option value="google-genai">google-genai (Gemini)</option>
              <option value="openai-compatible">openai-compatible (ChatGPT)</option>
              <option value="xai-grok">xai-grok (Grok)</option>
              <option value="local-ollama">local-ollama (Local LLM)</option>
            </select>
            <button
              onClick={loadBenchmarks}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              onClick={handleRunAll}
              disabled={runningAll}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md hover:opacity-90 disabled:opacity-40"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{runningAll ? 'Running Suite...' : 'Run Full Suite'}</span>
            </button>
          </div>
        </div>

        {suiteSummary && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-neutral-200 dark:border-neutral-800 text-xs font-mono">
            <div className="p-2.5 bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-800 rounded">
              <div className="text-[10px] text-neutral-500 uppercase">Composite Average</div>
              <div className="text-sm font-bold text-neutral-900 dark:text-neutral-100">{suiteSummary.averageScore} / 100</div>
            </div>
            <div className="p-2.5 bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-800 rounded">
              <div className="text-[10px] text-neutral-500 uppercase">Suite Status</div>
              <div className={`text-sm font-bold ${suiteSummary.allPassed ? 'text-emerald-600' : 'text-rose-600'}`}>
                {suiteSummary.allPassed ? 'ALL PASSED' : 'REGRESSION DETECTED'}
              </div>
            </div>
            <div className="p-2.5 bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-800 rounded">
              <div className="text-[10px] text-neutral-500 uppercase">Tasks Executed</div>
              <div className="text-sm font-bold">{suiteSummary.count} tasks</div>
            </div>
            <div className="p-2.5 bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-800 rounded">
              <div className="text-[10px] text-neutral-500 uppercase">Total Duration</div>
              <div className="text-sm font-bold">{suiteSummary.totalDurationMs} ms</div>
            </div>
          </div>
        )}
      </div>

      {feedback && (
        <div className="px-4 py-2.5 bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg text-xs font-mono">
          {feedback}
        </div>
      )}

      {/* Benchmark Task Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {definitions.map(def => {
          const latest = latestByBenchmark.get(def.benchmarkId);
          return (
            <div
              key={def.benchmarkId}
              className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-mono font-bold px-1.5 py-0.5 bg-neutral-100 dark:bg-neutral-800 rounded">
                      {def.benchmarkId}
                    </span>
                    <span className="text-[10px] font-mono uppercase tracking-wider text-neutral-500">
                      {def.category}
                    </span>
                  </div>
                  <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 mt-1">
                    {def.name}
                  </h3>
                </div>
                <button
                  onClick={() => handleRunSingle(def.benchmarkId)}
                  disabled={runningId === def.benchmarkId || runningAll}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 shrink-0 disabled:opacity-40"
                >
                  <Play className="w-3 h-3" />
                  <span>{runningId === def.benchmarkId ? 'Running...' : 'Run'}</span>
                </button>
              </div>

              <p className="text-xs text-neutral-600 dark:text-neutral-400">{def.description}</p>

              <div className="text-[11px] font-mono text-neutral-500">
                Target: {def.repeatableTarget}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {def.evaluationCriteria.map((c, idx) => (
                  <span
                    key={idx}
                    className="px-2 py-0.5 text-[10px] font-mono bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-700 rounded text-neutral-600 dark:text-neutral-300"
                  >
                    {c}
                  </span>
                ))}
              </div>

              {latest && (
                <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 space-y-2 text-xs">
                  <div className="flex items-center justify-between font-mono text-[11px]">
                    <span
                      className={`inline-flex items-center gap-1 font-bold ${
                        latest.status === 'PASSED' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {latest.status === 'PASSED' ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                      <span>{latest.status} · Score {latest.score}/100</span>
                    </span>
                    <span className="text-neutral-500">{latest.durationMs}ms · {latest.providerId}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-[10px] font-mono">
                    <div className="px-2 py-1 bg-neutral-50 dark:bg-neutral-800/50 rounded flex items-center gap-1">
                      <Award className="w-3 h-3 text-sky-600" />
                      <span>Correct: {latest.metrics.correctnessScore}</span>
                    </div>
                    <div className="px-2 py-1 bg-neutral-50 dark:bg-neutral-800/50 rounded flex items-center gap-1">
                      <ShieldCheck className="w-3 h-3 text-emerald-600" />
                      <span>Security: {latest.metrics.securityScore}</span>
                    </div>
                    <div className="px-2 py-1 bg-neutral-50 dark:bg-neutral-800/50 rounded flex items-center gap-1">
                      <Zap className="w-3 h-3 text-amber-600" />
                      <span>Efficiency: {latest.metrics.efficiencyScore}</span>
                    </div>
                  </div>
                  {latest.metrics.notes?.length > 0 && (
                    <ul className="text-[11px] font-mono text-neutral-500 space-y-0.5">
                      {latest.metrics.notes.map((n, i) => (
                        <li key={i}>• {n}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Run History Table */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between text-xs font-semibold">
          <span className="flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5" />
            <span>Persisted Evaluation Run History ({history.length})</span>
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-neutral-50 dark:bg-neutral-800/70 text-[10px] uppercase tracking-wider text-neutral-500">
              <tr>
                <th className="px-3 py-2">Timestamp</th>
                <th className="px-3 py-2">Benchmark</th>
                <th className="px-3 py-2">Provider / Engine</th>
                <th className="px-3 py-2">Score</th>
                <th className="px-3 py-2">Latency</th>
                <th className="px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800 font-mono text-[11px]">
              {history.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-4 text-center text-neutral-500 font-sans">
                    No benchmark runs persisted yet. Click Run or Run Full Suite above.
                  </td>
                </tr>
              ) : (
                history.map(run => (
                  <tr key={run.runId}>
                    <td className="px-3 py-2 text-neutral-500 tabular-nums whitespace-nowrap">
                      {new Date(run.createdAt).toLocaleString()}
                    </td>
                    <td className="px-3 py-2 font-semibold text-neutral-900 dark:text-neutral-100">
                      {run.benchmarkId}
                    </td>
                    <td className="px-3 py-2 text-neutral-600 dark:text-neutral-400">
                      {run.providerId} ({run.modelId})
                    </td>
                    <td className="px-3 py-2 font-bold">{run.score} / 100</td>
                    <td className="px-3 py-2 tabular-nums">{run.durationMs}ms</td>
                    <td className="px-3 py-2">
                      <span className={run.status === 'PASSED' ? 'text-emerald-600 font-bold' : 'text-rose-600 font-bold'}>
                        {run.status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
