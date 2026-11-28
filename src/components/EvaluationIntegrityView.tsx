import React, { useState, useEffect, useCallback } from 'react';
import { apiAuthFetch } from '../utils/workspaceApi';
import {
  Scale,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Play,
  RotateCcw,
  RefreshCw,
  Lock,
  Unlock,
  ShieldCheck,
  ShieldAlert,
  ArrowRight,
  PlusCircle,
  Sparkles,
  Sliders,
  ChevronRight,
  ChevronDown,
  Layers,
  Activity,
  GitCommit,
  Flame,
  FileCheck2
} from 'lucide-react';

interface EvaluationIntegrityViewProps {
  isAuthenticated: boolean;
  onFocusAuth: () => void;
}

interface BenchmarkClient {
  benchmarkId: string;
  benchmarkName: string;
  purpose: string;
  targetType: string;
  targetId?: string;
  inputs: any;
  expectedOutcomes: string[];
  baselineBehavior: any;
  negativeControls: Array<{
    type: string;
    description: string;
    expectedErrorPattern: string;
    expectedResult: string;
  }>;
  status: string;
  version: number;
  createdAt: string;
}

interface BaselineClient {
  baselineId: string;
  benchmarkId: string;
  targetId: string;
  version: number;
  isFrozen: boolean;
  frozenAt?: string;
  frozenBy?: string;
  metrics: Record<string, any>;
  expectedState: any;
  negativeControlResults: Array<{ type: string; passed: boolean; message: string }>;
  status: string;
  createdAt: string;
}

interface EvaluationRunClient {
  evaluationId: string;
  benchmarkId: string;
  baselineId?: string;
  targetType: string;
  targetId: string;
  candidateVersion?: string;
  status: string;
  compositeScore: number;
  scores: {
    correctness: number;
    completeness: number;
    stateIntegrity: number;
    rollbackSafety: number;
    repairQuality: number;
    evidenceQuality: number;
    regressionRisk: number;
    compatibilityImpact: number;
    repeatability: number;
  };
  negativeControlsPassed: boolean;
  negativeControlsSummary: Array<{ type: string; passed: boolean; details: string }>;
  stateChangesVerified: boolean;
  stateDiff: any;
  regressionDetected: boolean;
  regressionDetails: any;
  invalidationReason?: string;
  evaluatedBy: string;
  createdAt: string;
}

interface ProposalClient {
  proposalId: string;
  title: string;
  purpose: string;
  targetType: string;
  targetId?: string;
  sourceTrigger: string;
  confidenceScore: number;
  status: string;
  createdAt: string;
}

export default function EvaluationIntegrityView({
  isAuthenticated,
  onFocusAuth
}: EvaluationIntegrityViewProps) {
  const [activeTab, setActiveTab] = useState<'runs' | 'benchmarks' | 'baselines' | 'proposals' | 'regressions' | 'replay'>('runs');
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  // Evaluation Runs State
  const [evaluations, setEvaluations] = useState<EvaluationRunClient[]>([]);
  const [selectedEvaluation, setSelectedEvaluation] = useState<EvaluationRunClient | null>(null);
  const [expandedEvalId, setExpandedEvalId] = useState<string | null>(null);

  // Benchmarks State
  const [benchmarks, setBenchmarks] = useState<BenchmarkClient[]>([]);
  const [showCreateBenchmark, setShowCreateBenchmark] = useState(false);
  const [newBmName, setNewBmName] = useState('');
  const [newBmPurpose, setNewBmPurpose] = useState('');
  const [newBmTargetType, setNewBmTargetType] = useState<'capability' | 'workflow' | 'repair'>('capability');
  const [newBmTargetId, setNewBmTargetId] = useState('');

  // Baselines State
  const [baselines, setBaselines] = useState<BaselineClient[]>([]);
  const [showCreateBaseline, setShowCreateBaseline] = useState(false);
  const [newBaseBenchmarkId, setNewBaseBenchmarkId] = useState('');
  const [newBaseTargetId, setNewBaseTargetId] = useState('');

  // Proposals State
  const [proposals, setProposals] = useState<ProposalClient[]>([]);

  // Regressions State
  const [regressions, setRegressions] = useState<EvaluationRunClient[]>([]);

  // Replay State
  const [replayData, setReplayData] = useState<any>(null);

  // Evaluate Candidate Form State
  const [showEvaluateModal, setShowEvaluateModal] = useState(false);
  const [evalBenchmarkId, setEvalBenchmarkId] = useState('');
  const [evalTargetId, setEvalTargetId] = useState('');
  const [evalTargetType, setEvalTargetType] = useState<'capability' | 'workflow' | 'repair'>('capability');
  const [simulateNegativeControlFail, setSimulateNegativeControlFail] = useState(false);

  // Fetch Evaluations
  const fetchEvaluations = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiAuthFetch('/api/sef/evaluation-integrity/evaluations');
      if (res.ok) {
        const data = await res.json();
        setEvaluations(data.evaluations || []);
      }
    } catch (err: any) {
      console.error('Failed to fetch evaluations:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  // Fetch Benchmarks
  const fetchBenchmarks = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiAuthFetch('/api/sef/evaluation-integrity/benchmarks');
      if (res.ok) {
        const data = await res.json();
        setBenchmarks(data.benchmarks || []);
      }
    } catch (err: any) {
      console.error('Failed to fetch benchmarks:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  // Fetch Baselines
  const fetchBaselines = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiAuthFetch('/api/sef/evaluation-integrity/baselines');
      if (res.ok) {
        const data = await res.json();
        setBaselines(data.baselines || []);
      }
    } catch (err: any) {
      console.error('Failed to fetch baselines:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  // Fetch Proposals
  const fetchProposals = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiAuthFetch('/api/sef/evaluation-integrity/proposals');
      if (res.ok) {
        const data = await res.json();
        setProposals(data.proposals || []);
      }
    } catch (err: any) {
      console.error('Failed to fetch proposals:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  // Fetch Regressions
  const fetchRegressions = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiAuthFetch('/api/sef/evaluation-integrity/regressions');
      if (res.ok) {
        const data = await res.json();
        setRegressions(data.regressions || []);
      }
    } catch (err: any) {
      console.error('Failed to fetch regressions:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  // Initial and Tab Change Data Loading
  useEffect(() => {
    if (activeTab === 'runs') fetchEvaluations();
    if (activeTab === 'benchmarks') fetchBenchmarks();
    if (activeTab === 'baselines') fetchBaselines();
    if (activeTab === 'proposals') fetchProposals();
    if (activeTab === 'regressions') fetchRegressions();
  }, [activeTab, fetchEvaluations, fetchBenchmarks, fetchBaselines, fetchProposals, fetchRegressions]);

  // Create Benchmark
  const handleCreateBenchmark = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated) {
      onFocusAuth();
      return;
    }
    setLoading(true);
    try {
      const res = await apiAuthFetch('/api/sef/evaluation-integrity/benchmarks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          benchmarkName: newBmName,
          purpose: newBmPurpose,
          targetType: newBmTargetType,
          targetId: newBmTargetId || undefined
        })
      });
      const data = await res.json();
      if (data.ok) {
        setStatusMsg({ type: 'success', text: `Benchmark '${data.benchmark.benchmarkName}' created with negative controls.` });
        setShowCreateBenchmark(false);
        setNewBmName('');
        setNewBmPurpose('');
        setNewBmTargetId('');
        fetchBenchmarks();
      } else {
        setStatusMsg({ type: 'error', text: data.error || 'Failed to create benchmark' });
      }
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err.message });
    } finally {
      setLoading(false);
    }
  };

  // Create Baseline
  const handleCreateBaseline = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated) {
      onFocusAuth();
      return;
    }
    setLoading(true);
    try {
      const res = await apiAuthFetch('/api/sef/evaluation-integrity/baselines', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          benchmarkId: newBaseBenchmarkId,
          targetId: newBaseTargetId
        })
      });
      const data = await res.json();
      if (data.ok) {
        setStatusMsg({ type: 'success', text: `Baseline '${data.baseline.baselineId}' created.` });
        setShowCreateBaseline(false);
        setNewBaseBenchmarkId('');
        setNewBaseTargetId('');
        fetchBaselines();
      } else {
        setStatusMsg({ type: 'error', text: data.error || 'Failed to create baseline' });
      }
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err.message });
    } finally {
      setLoading(false);
    }
  };

  // Freeze Baseline
  const handleFreezeBaseline = async (baselineId: string) => {
    if (!isAuthenticated) {
      onFocusAuth();
      return;
    }
    setLoading(true);
    try {
      const res = await apiAuthFetch(`/api/sef/evaluation-integrity/baselines/${encodeURIComponent(baselineId)}/freeze`, {
        method: 'POST'
      });
      const data = await res.json();
      if (data.ok) {
        setStatusMsg({ type: 'success', text: `Baseline '${baselineId}' permanently frozen and locked against tampering.` });
        fetchBaselines();
      } else {
        setStatusMsg({ type: 'error', text: data.error || 'Failed to freeze baseline' });
      }
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err.message });
    } finally {
      setLoading(false);
    }
  };

  // Execute Candidate Evaluation
  const handleRunEvaluation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated) {
      onFocusAuth();
      return;
    }
    setLoading(true);
    try {
      const res = await apiAuthFetch('/api/sef/evaluation-integrity/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          benchmarkId: evalBenchmarkId,
          targetType: evalTargetType,
          targetId: evalTargetId,
          simulateNegativeControlFailure: simulateNegativeControlFail
        })
      });
      const data = await res.json();
      if (data.ok) {
        setStatusMsg({
          type: data.evaluation.status === 'passed' ? 'success' : 'error',
          text: `Evaluation completed: ${data.evaluation.status.toUpperCase()} (Score: ${data.evaluation.compositeScore}%).`
        });
        setShowEvaluateModal(false);
        fetchEvaluations();
        setActiveTab('runs');
      } else {
        setStatusMsg({ type: 'error', text: data.error || 'Evaluation execution failed' });
      }
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err.message });
    } finally {
      setLoading(false);
    }
  };

  // Generate Proposals From Evidence
  const handleGenerateProposals = async () => {
    if (!isAuthenticated) {
      onFocusAuth();
      return;
    }
    setLoading(true);
    try {
      const res = await apiAuthFetch('/api/sef/evaluation-integrity/proposals/generate', { method: 'POST' });
      const data = await res.json();
      if (data.ok) {
        setStatusMsg({ type: 'success', text: `Synthesized ${data.generatedCount} adaptive benchmark proposals from runtime evidence.` });
        fetchProposals();
      } else {
        setStatusMsg({ type: 'error', text: data.error || 'Failed to generate proposals' });
      }
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err.message });
    } finally {
      setLoading(false);
    }
  };

  // Decide Proposal (Accept / Reject)
  const handleDecideProposal = async (proposalId: string, decision: 'accepted' | 'rejected') => {
    if (!isAuthenticated) {
      onFocusAuth();
      return;
    }
    setLoading(true);
    try {
      const res = await apiAuthFetch(`/api/sef/evaluation-integrity/proposals/${encodeURIComponent(proposalId)}/decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, reason: `Operator review: ${decision}` })
      });
      const data = await res.json();
      if (data.ok) {
        setStatusMsg({
          type: 'success',
          text: decision === 'accepted' ? `Proposal accepted and activated as benchmark ${data.activatedBenchmark?.benchmarkId}.` : 'Proposal rejected.'
        });
        fetchProposals();
        if (decision === 'accepted') fetchBenchmarks();
      } else {
        setStatusMsg({ type: 'error', text: data.error || 'Failed to decide proposal' });
      }
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err.message });
    } finally {
      setLoading(false);
    }
  };

  // Trigger Replay
  const handleInspectReplay = async (evaluationId: string) => {
    setLoading(true);
    try {
      const res = await apiAuthFetch(`/api/sef/evaluation-integrity/evaluations/${encodeURIComponent(evaluationId)}/replay`);
      const data = await res.json();
      if (data.ok) {
        setReplayData(data.replay);
        setActiveTab('replay');
      } else {
        setStatusMsg({ type: 'error', text: data.error || 'Failed to load replay' });
      }
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err.message });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col h-full bg-slate-950 text-slate-100 overflow-hidden font-sans">
      {/* Top Bar */}
      <div className="flex-none p-4 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-indigo-500/10 border border-indigo-500/30 rounded-lg text-indigo-400">
            <Scale className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-wide flex items-center gap-2">
              Evaluation Integrity & Adaptive Benchmarking
              <span className="text-xs px-2 py-0.5 rounded-full bg-indigo-950 text-indigo-300 border border-indigo-800">
                Deterministic
              </span>
            </h1>
            <p className="text-xs text-slate-400">
              Frozen baselines, negative control enforcement, multi-dimensional scoring, and evidence-driven adaptive benchmark synthesis.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {!isAuthenticated && (
            <button
              onClick={onFocusAuth}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs bg-amber-500/10 border border-amber-500/30 text-amber-300 rounded hover:bg-amber-500/20 transition"
            >
              <Lock className="w-3.5 h-3.5" />
              Unlock Operator Mode
            </button>
          )}

          <button
            onClick={() => setShowEvaluateModal(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs bg-indigo-600 hover:bg-indigo-500 text-white rounded font-medium transition"
          >
            <Play className="w-3.5 h-3.5" />
            Evaluate Candidate
          </button>

          <button
            onClick={() => {
              if (activeTab === 'runs') fetchEvaluations();
              if (activeTab === 'benchmarks') fetchBenchmarks();
              if (activeTab === 'baselines') fetchBaselines();
              if (activeTab === 'proposals') fetchProposals();
              if (activeTab === 'regressions') fetchRegressions();
            }}
            disabled={loading}
            className="flex items-center gap-1 px-2.5 py-1.5 text-xs bg-slate-800 border border-slate-700 hover:bg-slate-700 rounded transition text-slate-300"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Status Bar */}
      {statusMsg && (
        <div
          className={`px-4 py-2 text-xs flex items-center justify-between border-b ${
            statusMsg.type === 'success'
              ? 'bg-emerald-950/60 border-emerald-800 text-emerald-300'
              : statusMsg.type === 'error'
              ? 'bg-rose-950/60 border-rose-800 text-rose-300'
              : 'bg-sky-950/60 border-sky-800 text-sky-300'
          }`}
        >
          <span>{statusMsg.text}</span>
          <button onClick={() => setStatusMsg(null)} className="hover:text-white font-mono">
            ×
          </button>
        </div>
      )}

      {/* Subtabs Header */}
      <div className="flex-none px-4 pt-2 bg-slate-900/60 border-b border-slate-800 flex flex-wrap gap-2">
        <button
          onClick={() => setActiveTab('runs')}
          className={`flex items-center gap-2 px-3 py-2 text-xs font-medium border-b-2 transition ${
            activeTab === 'runs'
              ? 'border-indigo-500 text-indigo-300 bg-slate-800/50'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <Activity className="w-4 h-4" />
          Evaluation Runs ({evaluations.length})
        </button>

        <button
          onClick={() => setActiveTab('benchmarks')}
          className={`flex items-center gap-2 px-3 py-2 text-xs font-medium border-b-2 transition ${
            activeTab === 'benchmarks'
              ? 'border-indigo-500 text-indigo-300 bg-slate-800/50'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <Scale className="w-4 h-4" />
          Benchmark Registry ({benchmarks.length})
        </button>

        <button
          onClick={() => setActiveTab('baselines')}
          className={`flex items-center gap-2 px-3 py-2 text-xs font-medium border-b-2 transition ${
            activeTab === 'baselines'
              ? 'border-indigo-500 text-indigo-300 bg-slate-800/50'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <Lock className="w-4 h-4" />
          Baselines ({baselines.length})
        </button>

        <button
          onClick={() => setActiveTab('proposals')}
          className={`flex items-center gap-2 px-3 py-2 text-xs font-medium border-b-2 transition ${
            activeTab === 'proposals'
              ? 'border-indigo-500 text-indigo-300 bg-slate-800/50'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <Sparkles className="w-4 h-4" />
          Adaptive Proposals ({proposals.length})
        </button>

        <button
          onClick={() => setActiveTab('regressions')}
          className={`flex items-center gap-2 px-3 py-2 text-xs font-medium border-b-2 transition ${
            activeTab === 'regressions'
              ? 'border-indigo-500 text-indigo-300 bg-slate-800/50'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <Flame className="w-4 h-4" />
          Regressions ({regressions.length})
        </button>

        {replayData && (
          <button
            onClick={() => setActiveTab('replay')}
            className={`flex items-center gap-2 px-3 py-2 text-xs font-medium border-b-2 transition ${
              activeTab === 'replay'
                ? 'border-indigo-500 text-indigo-300 bg-slate-800/50'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <RotateCcw className="w-4 h-4" />
            Replay Inspector
          </button>
        )}
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* SUBTAB 1: EVALUATION RUNS */}
        {activeTab === 'runs' && (
          <div className="space-y-4">
            <div className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-800/80 border-b border-slate-700 text-slate-400 uppercase text-[10px] tracking-wider">
                    <th className="py-2.5 px-3">Run ID / Timestamp</th>
                    <th className="py-2.5 px-3">Benchmark / Target</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-center">Score</th>
                    <th className="py-2.5 px-3">Negative Controls</th>
                    <th className="py-2.5 px-3">Regression</th>
                    <th className="py-2.5 px-3 text-center">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800 text-slate-200 font-mono">
                  {evaluations.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500 font-sans">
                        No evaluations executed yet. Run an evaluation on any candidate.
                      </td>
                    </tr>
                  ) : (
                    evaluations.map(ev => {
                      const isExpanded = expandedEvalId === ev.evaluationId;
                      const isPassed = ev.status === 'passed';
                      const isInvalid = ev.status === 'invalid';
                      return (
                        <React.Fragment key={ev.evaluationId}>
                          <tr className="hover:bg-slate-800/40 transition">
                            <td className="py-2.5 px-3">
                              <div className="text-slate-200 font-bold">{ev.evaluationId}</div>
                              <div className="text-[10px] text-slate-500 font-sans">
                                {new Date(ev.createdAt).toLocaleTimeString()} by {ev.evaluatedBy}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 font-sans">
                              <div className="text-indigo-400 font-mono font-semibold">{ev.targetId}</div>
                              <div className="text-[10px] text-slate-400">{ev.benchmarkId}</div>
                            </td>
                            <td className="py-2.5 px-3">
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] uppercase font-bold ${
                                  isPassed
                                    ? 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                                    : isInvalid
                                    ? 'bg-purple-950 text-purple-300 border border-purple-800'
                                    : 'bg-rose-950 text-rose-300 border border-rose-800'
                                }`}
                              >
                                {ev.status}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              <span className="text-xs font-bold text-slate-200">{ev.compositeScore}%</span>
                            </td>
                            <td className="py-2.5 px-3 font-sans">
                              {ev.negativeControlsPassed ? (
                                <span className="text-emerald-400 text-xs flex items-center gap-1">
                                  <CheckCircle2 className="w-3.5 h-3.5" /> Enforced
                                </span>
                              ) : (
                                <span className="text-rose-400 text-xs flex items-center gap-1">
                                  <XCircle className="w-3.5 h-3.5" /> Breached
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 font-sans">
                              {ev.regressionDetected ? (
                                <span className="text-rose-400 text-xs flex items-center gap-1 font-semibold">
                                  <AlertTriangle className="w-3.5 h-3.5" /> Regression
                                </span>
                              ) : (
                                <span className="text-slate-400 text-xs">Clean</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              <div className="flex items-center justify-center gap-1">
                                <button
                                  onClick={() => handleInspectReplay(ev.evaluationId)}
                                  className="px-2 py-1 bg-slate-800 hover:bg-slate-700 rounded text-[10px] font-sans text-indigo-300"
                                >
                                  Replay
                                </button>
                                <button
                                  onClick={() => setExpandedEvalId(isExpanded ? null : ev.evaluationId)}
                                  className="p-1 hover:bg-slate-700 rounded text-slate-400 hover:text-white"
                                >
                                  {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                                </button>
                              </div>
                            </td>
                          </tr>

                          {isExpanded && (
                            <tr className="bg-slate-950/80 border-b border-slate-800 font-sans">
                              <td colSpan={7} className="p-4 space-y-3">
                                {ev.invalidationReason && (
                                  <div className="p-2.5 bg-rose-950/40 border border-rose-800/80 rounded text-xs text-rose-300">
                                    <strong>Invalidation Reason:</strong> {ev.invalidationReason}
                                  </div>
                                )}

                                <div className="grid grid-cols-3 md:grid-cols-9 gap-2 text-center text-xs font-mono">
                                  <div className="p-2 bg-slate-900 border border-slate-800 rounded">
                                    <span className="text-[10px] text-slate-500 block">Correctness</span>
                                    <span className="text-emerald-400 font-bold">{ev.scores.correctness}%</span>
                                  </div>
                                  <div className="p-2 bg-slate-900 border border-slate-800 rounded">
                                    <span className="text-[10px] text-slate-500 block">Complete</span>
                                    <span className="text-slate-200 font-bold">{ev.scores.completeness}%</span>
                                  </div>
                                  <div className="p-2 bg-slate-900 border border-slate-800 rounded">
                                    <span className="text-[10px] text-slate-500 block">Integrity</span>
                                    <span className="text-slate-200 font-bold">{ev.scores.stateIntegrity}%</span>
                                  </div>
                                  <div className="p-2 bg-slate-900 border border-slate-800 rounded">
                                    <span className="text-[10px] text-slate-500 block">Rollback</span>
                                    <span className="text-slate-200 font-bold">{ev.scores.rollbackSafety}%</span>
                                  </div>
                                  <div className="p-2 bg-slate-900 border border-slate-800 rounded">
                                    <span className="text-[10px] text-slate-500 block">Repair</span>
                                    <span className="text-slate-200 font-bold">{ev.scores.repairQuality}%</span>
                                  </div>
                                  <div className="p-2 bg-slate-900 border border-slate-800 rounded">
                                    <span className="text-[10px] text-slate-500 block">Evidence</span>
                                    <span className="text-slate-200 font-bold">{ev.scores.evidenceQuality}%</span>
                                  </div>
                                  <div className="p-2 bg-slate-900 border border-slate-800 rounded">
                                    <span className="text-[10px] text-slate-500 block">Regression</span>
                                    <span className="text-rose-400 font-bold">{ev.scores.regressionRisk}%</span>
                                  </div>
                                  <div className="p-2 bg-slate-900 border border-slate-800 rounded">
                                    <span className="text-[10px] text-slate-500 block">Compat</span>
                                    <span className="text-slate-200 font-bold">{ev.scores.compatibilityImpact}%</span>
                                  </div>
                                  <div className="p-2 bg-slate-900 border border-slate-800 rounded">
                                    <span className="text-[10px] text-slate-500 block">Repeat</span>
                                    <span className="text-slate-200 font-bold">{ev.scores.repeatability}%</span>
                                  </div>
                                </div>

                                <div>
                                  <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block mb-1">
                                    Negative Controls Verification Summary:
                                  </span>
                                  <div className="space-y-1">
                                    {ev.negativeControlsSummary.map((nc, idx) => (
                                      <div
                                        key={idx}
                                        className="p-2 bg-slate-900 border border-slate-800 rounded text-xs flex items-center justify-between"
                                      >
                                        <span className="font-mono text-slate-300">{nc.type}</span>
                                        <span className={nc.passed ? 'text-emerald-400' : 'text-rose-400'}>{nc.details}</span>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* SUBTAB 2: BENCHMARK REGISTRY */}
        {activeTab === 'benchmarks' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between bg-slate-900 p-3 rounded-lg border border-slate-800">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Registered Benchmarks ({benchmarks.length})
              </h3>
              <button
                onClick={() => setShowCreateBenchmark(!showCreateBenchmark)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs bg-indigo-600 hover:bg-indigo-500 text-white rounded font-medium"
              >
                <PlusCircle className="w-3.5 h-3.5" />
                Define New Benchmark
              </button>
            </div>

            {showCreateBenchmark && (
              <form onSubmit={handleCreateBenchmark} className="bg-slate-900 border border-indigo-800/60 p-4 rounded-lg space-y-3">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <h4 className="text-xs font-semibold text-indigo-400 uppercase tracking-wider">Define Benchmark Contract</h4>
                  <button type="button" onClick={() => setShowCreateBenchmark(false)} className="text-slate-400 hover:text-white text-xs">
                    Cancel
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Benchmark Name</label>
                    <input
                      type="text"
                      value={newBmName}
                      onChange={e => setNewBmName(e.target.value)}
                      required
                      placeholder="e.g. Workflow Integrity SLA"
                      className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded text-xs text-slate-200"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Target Type</label>
                    <select
                      value={newBmTargetType}
                      onChange={e => setNewBmTargetType(e.target.value as any)}
                      className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded text-xs text-slate-200"
                    >
                      <option value="capability">Capability</option>
                      <option value="workflow">Workflow</option>
                      <option value="repair">Repair</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Target ID (optional)</label>
                    <input
                      type="text"
                      value={newBmTargetId}
                      onChange={e => setNewBmTargetId(e.target.value)}
                      placeholder="e.g. cap-xyz or wf-123"
                      className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded text-xs text-slate-200 font-mono"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className="block text-[11px] text-slate-400 mb-1">Purpose & Acceptance Criteria</label>
                    <input
                      type="text"
                      value={newBmPurpose}
                      onChange={e => setNewBmPurpose(e.target.value)}
                      required
                      placeholder="e.g. Enforce latency limits, interface schema adherence and no-op safety"
                      className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded text-xs text-slate-200"
                    />
                  </div>
                </div>
                <div className="flex justify-end pt-2">
                  <button type="submit" disabled={loading} className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded text-xs font-medium">
                    Commit Benchmark
                  </button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {benchmarks.map(bm => (
                <div key={bm.benchmarkId} className="p-4 bg-slate-900 border border-slate-800 rounded-lg space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-xs font-bold text-slate-200">{bm.benchmarkName}</h4>
                      <span className="font-mono text-[10px] text-slate-500">{bm.benchmarkId}</span>
                    </div>
                    <span className="px-2 py-0.5 rounded text-[10px] font-mono uppercase bg-indigo-950 text-indigo-300 border border-indigo-800">
                      {bm.targetType}
                    </span>
                  </div>

                  <p className="text-xs text-slate-300 leading-relaxed">{bm.purpose}</p>

                  <div className="p-2.5 bg-slate-950 border border-slate-800 rounded space-y-1 text-xs">
                    <span className="text-[10px] text-slate-500 font-semibold uppercase tracking-wider block">
                      Negative Controls Enforced ({bm.negativeControls.length}):
                    </span>
                    {bm.negativeControls.map((nc, idx) => (
                      <div key={idx} className="flex items-center justify-between text-[11px] text-slate-400">
                        <span className="font-mono text-indigo-300">{nc.type}</span>
                        <span className="truncate max-w-xs">{nc.description}</span>
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-slate-800 text-[11px] text-slate-500 font-mono">
                    <span>Version: v{bm.version}</span>
                    <span>Status: {bm.status}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* SUBTAB 3: BASELINES */}
        {activeTab === 'baselines' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between bg-slate-900 p-3 rounded-lg border border-slate-800">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Evaluation Baselines ({baselines.length})
              </h3>
              <button
                onClick={() => setShowCreateBaseline(!showCreateBaseline)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs bg-indigo-600 hover:bg-indigo-500 text-white rounded font-medium"
              >
                <PlusCircle className="w-3.5 h-3.5" />
                Create Candidate Baseline
              </button>
            </div>

            {showCreateBaseline && (
              <form onSubmit={handleCreateBaseline} className="bg-slate-900 border border-indigo-800/60 p-4 rounded-lg space-y-3">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <h4 className="text-xs font-semibold text-indigo-400 uppercase tracking-wider">Create Baseline Record</h4>
                  <button type="button" onClick={() => setShowCreateBaseline(false)} className="text-slate-400 hover:text-white text-xs">
                    Cancel
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Benchmark ID</label>
                    <select
                      value={newBaseBenchmarkId}
                      onChange={e => setNewBaseBenchmarkId(e.target.value)}
                      required
                      className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded text-xs text-slate-200 font-mono"
                    >
                      <option value="">Select Benchmark...</option>
                      {benchmarks.map(bm => (
                        <option key={bm.benchmarkId} value={bm.benchmarkId}>
                          {bm.benchmarkName} ({bm.benchmarkId})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Target ID</label>
                    <input
                      type="text"
                      value={newBaseTargetId}
                      onChange={e => setNewBaseTargetId(e.target.value)}
                      required
                      placeholder="e.g. cap-factory-1 or wf-main"
                      className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded text-xs text-slate-200 font-mono"
                    />
                  </div>
                </div>
                <div className="flex justify-end pt-2">
                  <button type="submit" disabled={loading} className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded text-xs font-medium">
                    Commit Candidate Baseline
                  </button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {baselines.map(b => (
                <div key={b.baselineId} className="p-4 bg-slate-900 border border-slate-800 rounded-lg space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-xs font-bold text-slate-200 font-mono">{b.baselineId}</h4>
                      <span className="text-[11px] text-indigo-400 font-mono">Target: {b.targetId}</span>
                    </div>
                    {b.isFrozen ? (
                      <span className="flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono uppercase bg-emerald-950 text-emerald-300 border border-emerald-800">
                        <Lock className="w-3 h-3" /> Frozen
                      </span>
                    ) : (
                      <button
                        onClick={() => handleFreezeBaseline(b.baselineId)}
                        className="flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono uppercase bg-amber-950 text-amber-300 border border-amber-800 hover:bg-amber-900/60"
                      >
                        <Unlock className="w-3 h-3" /> Freeze Now
                      </button>
                    )}
                  </div>

                  <div className="p-2.5 bg-slate-950 border border-slate-800 rounded space-y-1 font-mono text-xs">
                    <div className="text-[10px] text-slate-500 uppercase font-sans font-semibold">Baseline Metrics:</div>
                    <pre className="text-[11px] text-emerald-300 overflow-x-auto">{JSON.stringify(b.metrics, null, 2)}</pre>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-slate-800 text-[11px] text-slate-500 font-mono">
                    <span>Benchmark: {b.benchmarkId}</span>
                    <span>Status: {b.status}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* SUBTAB 4: ADAPTIVE PROPOSALS */}
        {activeTab === 'proposals' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between bg-slate-900 p-3 rounded-lg border border-slate-800">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Adaptive Benchmark Proposals ({proposals.length})
                </h3>
                <p className="text-[11px] text-slate-400">
                  Generated automatically from failed validations, workflow repairs, and repeated regressions.
                </p>
              </div>

              <button
                onClick={handleGenerateProposals}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs bg-indigo-600 hover:bg-indigo-500 text-white rounded font-medium"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Synthesize From Evidence
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {proposals.length === 0 ? (
                <div className="col-span-2 text-center py-12 text-slate-500 text-xs">
                  No pending benchmark proposals. Click 'Synthesize From Evidence' to generate guards from runtime failures.
                </div>
              ) : (
                proposals.map(prop => (
                  <div key={prop.proposalId} className="p-4 bg-slate-900 border border-slate-800 rounded-lg space-y-3 flex flex-col justify-between">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-300 uppercase">
                          {prop.sourceTrigger}
                        </span>
                        <span className="text-xs font-mono text-indigo-400 font-bold">{prop.confidenceScore}% Confidence</span>
                      </div>

                      <h4 className="text-xs font-bold text-slate-200">{prop.title}</h4>
                      <p className="text-xs text-slate-300">{prop.purpose}</p>

                      <div className="text-[10px] text-slate-500 font-mono">
                        Target: {prop.targetId || 'All'} ({prop.targetType})
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                      {prop.status === 'proposed' ? (
                        <>
                          <button
                            onClick={() => handleDecideProposal(prop.proposalId, 'rejected')}
                            className="px-2.5 py-1 text-xs bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white rounded"
                          >
                            Reject
                          </button>
                          <button
                            onClick={() => handleDecideProposal(prop.proposalId, 'accepted')}
                            className="px-3 py-1 text-xs bg-emerald-600 hover:bg-emerald-500 text-white rounded font-medium"
                          >
                            Accept & Activate
                          </button>
                        </>
                      ) : (
                        <span
                          className={`text-xs uppercase font-mono px-2 py-0.5 rounded ${
                            prop.status === 'accepted' ? 'bg-emerald-950 text-emerald-300' : 'bg-rose-950 text-rose-300'
                          }`}
                        >
                          {prop.status}
                        </span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* SUBTAB 5: REGRESSIONS */}
        {activeTab === 'regressions' && (
          <div className="space-y-4">
            <div className="bg-slate-900 p-3 rounded-lg border border-slate-800">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-rose-400 flex items-center gap-2">
                <Flame className="w-4 h-4" />
                Detected Performance & Correctness Regressions ({regressions.length})
              </h3>
              <p className="text-[11px] text-slate-400">
                Evaluation runs where candidate latency, correctness, or negative control handling fell below frozen baselines.
              </p>
            </div>

            <div className="space-y-3">
              {regressions.length === 0 ? (
                <div className="text-center py-12 text-slate-500 text-xs">No regressions detected across recent runs.</div>
              ) : (
                regressions.map(reg => (
                  <div key={reg.evaluationId} className="p-4 bg-slate-900 border border-rose-900/60 rounded-lg space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-slate-200">{reg.targetId}</span>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-rose-950 text-rose-300 border border-rose-800">
                          Regression Detected
                        </span>
                      </div>
                      <span className="text-xs font-mono text-slate-400">{new Date(reg.createdAt).toLocaleString()}</span>
                    </div>

                    <div className="p-2.5 bg-slate-950 border border-slate-800 rounded font-mono text-xs text-rose-300">
                      <pre>{JSON.stringify(reg.regressionDetails, null, 2)}</pre>
                    </div>

                    <div className="flex justify-end pt-1">
                      <button
                        onClick={() => handleInspectReplay(reg.evaluationId)}
                        className="px-2.5 py-1 text-xs bg-slate-800 hover:bg-slate-700 text-indigo-300 rounded"
                      >
                        Inspect Full Replay
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* SUBTAB 6: REPLAY VIEW */}
        {activeTab === 'replay' && replayData && (
          <div className="space-y-4">
            <div className="bg-slate-900 p-4 rounded-lg border border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-indigo-400 flex items-center gap-2">
                  <RotateCcw className="w-4 h-4" />
                  Evaluation Replay & Differential Inspector
                </h3>
                <span className="font-mono text-xs text-slate-300">Evaluation ID: {replayData.evaluation.evaluationId}</span>
              </div>
              <span
                className={`px-3 py-1 rounded text-xs font-bold uppercase font-mono ${
                  replayData.evaluation.status === 'passed'
                    ? 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                    : 'bg-rose-950 text-rose-300 border border-rose-800'
                }`}
              >
                {replayData.evaluation.status} ({replayData.evaluation.compositeScore}%)
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 bg-slate-900 border border-slate-800 rounded-lg space-y-2">
                <h4 className="text-xs font-semibold text-slate-300 uppercase">Baseline Metrics (Frozen)</h4>
                <pre className="p-3 bg-slate-950 border border-slate-800 rounded text-xs font-mono text-emerald-400 overflow-x-auto">
                  {JSON.stringify(replayData.comparisonDiff.baselineMetrics, null, 2)}
                </pre>
              </div>

              <div className="p-4 bg-slate-900 border border-slate-800 rounded-lg space-y-2">
                <h4 className="text-xs font-semibold text-slate-300 uppercase">Candidate Multi-Dimensional Scores</h4>
                <pre className="p-3 bg-slate-950 border border-slate-800 rounded text-xs font-mono text-indigo-300 overflow-x-auto">
                  {JSON.stringify(replayData.comparisonDiff.candidateScores, null, 2)}
                </pre>
              </div>

              <div className="md:col-span-2 p-4 bg-slate-900 border border-slate-800 rounded-lg space-y-2">
                <h4 className="text-xs font-semibold text-slate-300 uppercase">Negative Controls Verification Result</h4>
                <div className="space-y-1.5">
                  {replayData.comparisonDiff.negativeControlsSummary.map((nc: any, idx: number) => (
                    <div key={idx} className="p-2.5 bg-slate-950 border border-slate-800 rounded flex items-center justify-between text-xs">
                      <span className="font-mono text-slate-300">{nc.type}</span>
                      <span className={nc.passed ? 'text-emerald-400' : 'text-rose-400'}>{nc.details}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Evaluate Candidate Modal */}
      {showEvaluateModal && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleRunEvaluation}
            className="bg-slate-900 border border-indigo-800/80 rounded-lg max-w-md w-full p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <h3 className="text-xs font-semibold text-indigo-400 uppercase tracking-wider flex items-center gap-2">
                <Play className="w-4 h-4" />
                Run Candidate Evaluation
              </h3>
              <button type="button" onClick={() => setShowEvaluateModal(false)} className="text-slate-400 hover:text-white text-xs">
                Cancel
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Target Benchmark</label>
                <select
                  value={evalBenchmarkId}
                  onChange={e => setEvalBenchmarkId(e.target.value)}
                  required
                  className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded text-slate-200 font-mono"
                >
                  <option value="">Select Benchmark...</option>
                  {benchmarks.map(b => (
                    <option key={b.benchmarkId} value={b.benchmarkId}>
                      {b.benchmarkName} ({b.targetType})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Target Type</label>
                <select
                  value={evalTargetType}
                  onChange={e => setEvalTargetType(e.target.value as any)}
                  className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded text-slate-200"
                >
                  <option value="capability">Capability</option>
                  <option value="workflow">Workflow</option>
                  <option value="repair">Repair</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Candidate Target ID</label>
                <input
                  type="text"
                  value={evalTargetId}
                  onChange={e => setEvalTargetId(e.target.value)}
                  required
                  placeholder="e.g. cap-factory-1 or wf-main"
                  className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded text-slate-200 font-mono"
                />
              </div>

              <div className="p-2.5 bg-slate-950 border border-slate-800 rounded">
                <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={simulateNegativeControlFail}
                    onChange={e => setSimulateNegativeControlFail(e.target.checked)}
                    className="rounded bg-slate-900 border-slate-700 text-indigo-600"
                  />
                  <span>Simulate Negative Control Failure (Tests Invalid Evaluation Detection)</span>
                </label>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setShowEvaluateModal(false)}
                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 rounded"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={loading}
                className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded text-xs font-medium"
              >
                Execute Evaluation
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
