import React, { useState, useEffect, useCallback } from 'react';
import { apiAuthFetch } from '../utils/workspaceApi';
import {
  History,
  GitBranch,
  Brain,
  ShieldAlert,
  PlayCircle,
  RefreshCw,
  Lock,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  ArrowRight,
  ShieldCheck,
  ChevronRight,
  ChevronDown,
  Search,
  Filter,
  PlusCircle,
  Eye,
  Sliders
} from 'lucide-react';

interface EvidenceLineageViewProps {
  isAuthenticated: boolean;
  onFocusAuth: () => void;
}

interface GlobalEvidenceRecordClient {
  evidenceId: string;
  seq: number;
  timestamp: string;
  actor: string;
  sourceComponent: string;
  targetObject: string;
  action: string;
  beforeState?: string;
  afterState?: string;
  decision?: string;
  result: string;
  failureReason?: string;
  missionId?: string;
  capabilityId?: string;
  workflowId?: string;
  payloadSha256: string;
  details: any;
}

interface LineageNodeClient {
  itemId: string;
  itemType: string;
  version: number;
  parentIds: string[];
  childIds: string[];
  status: string;
  evidenceRefs: string[];
  compatibilityNotes?: string;
  rollbackRef?: string;
  retirementReason?: string;
  createdAt: string;
  updatedAt: string;
}

interface AdaptiveLessonClient {
  lessonId: string;
  category: string;
  procedureSummary: string;
  outcome: 'success' | 'failure';
  context: any;
  usefulRepairs: string[];
  routingOutcomes: string[];
  usefulnessScore: number;
  status: 'retained' | 'quarantined' | 'demoted';
  usageCount: number;
  lastUsedAt: string;
  createdAt: string;
  updatedAt: string;
}

export default function EvidenceLineageView({
  isAuthenticated,
  onFocusAuth
}: EvidenceLineageViewProps) {
  const [activeSubTab, setActiveSubTab] = useState<'evidence' | 'lineage' | 'lessons' | 'quarantined' | 'replay'>('evidence');
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  // Evidence Ledger State
  const [evidenceList, setEvidenceList] = useState<GlobalEvidenceRecordClient[]>([]);
  const [evidenceFilter, setEvidenceFilter] = useState({ missionId: '', action: '', result: '', limit: 50 });
  const [expandedEvidenceId, setExpandedEvidenceId] = useState<string | null>(null);

  // New Evidence Modal/Form State
  const [showAddEvidence, setShowAddEvidence] = useState(false);
  const [newAction, setNewAction] = useState('RUNTIME_AUDIT_CHECK');
  const [newTarget, setNewTarget] = useState('kernel:runtime');
  const [newResult, setNewResult] = useState('SUCCESS');
  const [newDecision, setNewDecision] = useState('Verified execution integrity and boundary controls');
  const [newSourceComponent, setNewSourceComponent] = useState('operator-view');
  const [newMissionId, setNewMissionId] = useState('');

  // Lineage State
  const [lineageGraph, setLineageGraph] = useState<{ nodes: LineageNodeClient[]; edges: Array<{ from: string; to: string }> }>({ nodes: [], edges: [] });
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [nodeTrail, setNodeTrail] = useState<LineageNodeClient[]>([]);

  // Lessons State
  const [lessonsList, setLessonsList] = useState<AdaptiveLessonClient[]>([]);
  const [lessonCategoryFilter, setLessonCategoryFilter] = useState('');
  const [lessonStatusFilter, setLessonStatusFilter] = useState('');
  const [showAddLesson, setShowAddLesson] = useState(false);
  const [newLessonCategory, setNewLessonCategory] = useState('workflow-repair');
  const [newLessonSummary, setNewLessonSummary] = useState('');
  const [newLessonOutcome, setNewLessonOutcome] = useState<'success' | 'failure'>('success');
  const [newLessonScore, setNewLessonScore] = useState(85);

  // Quarantined Items State
  const [quarantinedStatus, setQuarantinedStatus] = useState<'quarantined' | 'deprecated' | 'retired'>('quarantined');
  const [statusItems, setStatusItems] = useState<LineageNodeClient[]>([]);

  // Replay State
  const [replayMissionId, setReplayMissionId] = useState('');
  const [replayTimeline, setReplayTimeline] = useState<GlobalEvidenceRecordClient[]>([]);
  const [replayStepIndex, setReplayStepIndex] = useState(0);
  const [isReplaying, setIsReplaying] = useState(false);

  // Load Evidence Ledger
  const fetchEvidence = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (evidenceFilter.missionId) params.set('missionId', evidenceFilter.missionId);
      if (evidenceFilter.action) params.set('action', evidenceFilter.action);
      if (evidenceFilter.result) params.set('result', evidenceFilter.result);
      if (evidenceFilter.limit) params.set('limit', String(evidenceFilter.limit));

      const res = await apiAuthFetch(`/api/sef/evidence-lineage/evidence?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setEvidenceList(data.evidence || []);
      }
    } catch (err: any) {
      console.error('Failed to fetch evidence:', err);
    } finally {
      setLoading(false);
    }
  }, [evidenceFilter]);

  // Load Lineage Graph
  const fetchLineage = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiAuthFetch('/api/sef/evidence-lineage/lineage/graph');
      if (res.ok) {
        const data = await res.json();
        setLineageGraph(data.graph || { nodes: [], edges: [] });
      }
    } catch (err: any) {
      console.error('Failed to fetch lineage graph:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  // Load Selected Node Trail
  const inspectNode = async (nodeId: string) => {
    setSelectedNodeId(nodeId);
    try {
      const res = await apiAuthFetch(`/api/sef/evidence-lineage/lineage/node/${encodeURIComponent(nodeId)}`);
      if (res.ok) {
        const data = await res.json();
        setNodeTrail(data.trail || []);
      }
    } catch (err: any) {
      console.error('Failed to inspect lineage node:', err);
    }
  };

  // Load Adaptive Lessons
  const fetchLessons = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (lessonCategoryFilter) params.set('category', lessonCategoryFilter);
      if (lessonStatusFilter) params.set('status', lessonStatusFilter);

      const res = await apiAuthFetch(`/api/sef/evidence-lineage/lessons?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setLessonsList(data.lessons || []);
      }
    } catch (err: any) {
      console.error('Failed to fetch lessons:', err);
    } finally {
      setLoading(false);
    }
  }, [lessonCategoryFilter, lessonStatusFilter]);

  // Load Status Items (quarantined, deprecated, retired)
  const fetchStatusItems = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiAuthFetch(`/api/sef/evidence-lineage/status-items?status=${quarantinedStatus}`);
      if (res.ok) {
        const data = await res.json();
        setStatusItems(data.items || []);
      }
    } catch (err: any) {
      console.error('Failed to fetch status items:', err);
    } finally {
      setLoading(false);
    }
  }, [quarantinedStatus]);

  // Initial and subtab load
  useEffect(() => {
    if (activeSubTab === 'evidence') fetchEvidence();
    if (activeSubTab === 'lineage') fetchLineage();
    if (activeSubTab === 'lessons') fetchLessons();
    if (activeSubTab === 'quarantined') fetchStatusItems();
  }, [activeSubTab, fetchEvidence, fetchLineage, fetchLessons, fetchStatusItems]);

  // Submit new evidence record
  const handleCreateEvidence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated) {
      onFocusAuth();
      return;
    }
    setLoading(true);
    try {
      const res = await apiAuthFetch('/api/sef/evidence-lineage/evidence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: newAction,
          targetObject: newTarget,
          result: newResult,
          decision: newDecision,
          sourceComponent: newSourceComponent,
          missionId: newMissionId || undefined,
          details: { manualAudit: true, loggedAt: new Date().toISOString() }
        })
      });
      const data = await res.json();
      if (data.ok) {
        setStatusMsg({ type: 'success', text: `Evidence record ${data.evidence.evidenceId} cryptographically committed to immutable ledger.` });
        setShowAddEvidence(false);
        fetchEvidence();
      } else {
        setStatusMsg({ type: 'error', text: data.error || 'Failed to record evidence' });
      }
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err.message });
    } finally {
      setLoading(false);
    }
  };

  // Submit new adaptive lesson
  const handleCreateLesson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated) {
      onFocusAuth();
      return;
    }
    setLoading(true);
    try {
      const res = await apiAuthFetch('/api/sef/evidence-lineage/lessons', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: newLessonCategory,
          procedureSummary: newLessonSummary,
          outcome: newLessonOutcome,
          usefulnessScore: Number(newLessonScore)
        })
      });
      const data = await res.json();
      if (data.ok) {
        setStatusMsg({ type: 'success', text: `Lesson ${data.lesson.lessonId} saved with status '${data.lesson.status}'.` });
        setShowAddLesson(false);
        setNewLessonSummary('');
        fetchLessons();
      } else {
        setStatusMsg({ type: 'error', text: data.error || 'Failed to save lesson' });
      }
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err.message });
    } finally {
      setLoading(false);
    }
  };

  // Update Lesson Status (retain, quarantine, demote)
  const handleUpdateLessonStatus = async (lessonId: string, status: 'retained' | 'quarantined' | 'demoted') => {
    if (!isAuthenticated) {
      onFocusAuth();
      return;
    }
    try {
      const res = await apiAuthFetch(`/api/sef/evidence-lineage/lessons/${encodeURIComponent(lessonId)}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, reason: `Operator manual classification to ${status}` })
      });
      const data = await res.json();
      if (data.ok) {
        setStatusMsg({ type: 'success', text: `Lesson ${lessonId} transitioned to '${status}'.` });
        fetchLessons();
      } else {
        setStatusMsg({ type: 'error', text: data.error || 'Failed to update status' });
      }
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err.message });
    }
  };

  // Trigger Replay
  const handleStartReplay = async () => {
    if (!replayMissionId.trim()) {
      setStatusMsg({ type: 'error', text: 'Enter a Mission ID or select from recent runs' });
      return;
    }
    setLoading(true);
    try {
      const res = await apiAuthFetch(`/api/sef/evidence-lineage/replay/${encodeURIComponent(replayMissionId.trim())}`);
      const data = await res.json();
      if (data.ok && data.replay.timeline.length > 0) {
        setReplayTimeline(data.replay.timeline);
        setReplayStepIndex(0);
        setIsReplaying(true);
        setStatusMsg({ type: 'success', text: `Loaded ${data.replay.totalEvents} timeline events for mission ${replayMissionId}` });
      } else {
        setStatusMsg({ type: 'info', text: `No timeline evidence found for mission '${replayMissionId}'` });
      }
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err.message });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col h-full bg-slate-950 text-slate-100 overflow-hidden font-sans">
      {/* Top Banner / Navigation */}
      <div className="flex-none p-4 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-emerald-500/10 border border-emerald-500/30 rounded-lg text-emerald-400">
            <History className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-wide flex items-center gap-2">
              Evidence Ledger & Lineage Graph
              <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-950 text-emerald-300 border border-emerald-800">
                Append-Only Verified
              </span>
            </h1>
            <p className="text-xs text-slate-400">
              Immutable decision records, provenance lineage graphs, adaptive lessons, and deterministic mission replay.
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
            onClick={() => {
              if (activeSubTab === 'evidence') fetchEvidence();
              if (activeSubTab === 'lineage') fetchLineage();
              if (activeSubTab === 'lessons') fetchLessons();
              if (activeSubTab === 'quarantined') fetchStatusItems();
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
      <div className="flex-none px-4 pt-2 bg-slate-900/60 border-b border-slate-800 flex gap-2">
        <button
          onClick={() => setActiveSubTab('evidence')}
          className={`flex items-center gap-2 px-3 py-2 text-xs font-medium border-b-2 transition ${
            activeSubTab === 'evidence'
              ? 'border-emerald-500 text-emerald-300 bg-slate-800/50'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <History className="w-4 h-4" />
          Global Evidence Ledger ({evidenceList.length})
        </button>

        <button
          onClick={() => setActiveSubTab('lineage')}
          className={`flex items-center gap-2 px-3 py-2 text-xs font-medium border-b-2 transition ${
            activeSubTab === 'lineage'
              ? 'border-emerald-500 text-emerald-300 bg-slate-800/50'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <GitBranch className="w-4 h-4" />
          Lineage Graph ({lineageGraph.nodes.length})
        </button>

        <button
          onClick={() => setActiveSubTab('lessons')}
          className={`flex items-center gap-2 px-3 py-2 text-xs font-medium border-b-2 transition ${
            activeSubTab === 'lessons'
              ? 'border-emerald-500 text-emerald-300 bg-slate-800/50'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <Brain className="w-4 h-4" />
          Adaptive Memory ({lessonsList.length})
        </button>

        <button
          onClick={() => setActiveSubTab('quarantined')}
          className={`flex items-center gap-2 px-3 py-2 text-xs font-medium border-b-2 transition ${
            activeSubTab === 'quarantined'
              ? 'border-emerald-500 text-emerald-300 bg-slate-800/50'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <ShieldAlert className="w-4 h-4" />
          Quarantined & Retired ({statusItems.length})
        </button>

        <button
          onClick={() => setActiveSubTab('replay')}
          className={`flex items-center gap-2 px-3 py-2 text-xs font-medium border-b-2 transition ${
            activeSubTab === 'replay'
              ? 'border-emerald-500 text-emerald-300 bg-slate-800/50'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <PlayCircle className="w-4 h-4" />
          Mission Replay
        </button>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* SUBTAB 1: GLOBAL EVIDENCE LEDGER */}
        {activeSubTab === 'evidence' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900 p-3 rounded-lg border border-slate-800">
              <div className="flex flex-wrap items-center gap-2 flex-1">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Filter by Mission ID..."
                    value={evidenceFilter.missionId}
                    onChange={e => setEvidenceFilter({ ...evidenceFilter, missionId: e.target.value })}
                    className="pl-8 pr-3 py-1.5 bg-slate-950 border border-slate-700 rounded text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div className="relative">
                  <Filter className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Action (e.g. WORKFLOW)..."
                    value={evidenceFilter.action}
                    onChange={e => setEvidenceFilter({ ...evidenceFilter, action: e.target.value })}
                    className="pl-8 pr-3 py-1.5 bg-slate-950 border border-slate-700 rounded text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <select
                  value={evidenceFilter.result}
                  onChange={e => setEvidenceFilter({ ...evidenceFilter, result: e.target.value })}
                  className="px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
                >
                  <option value="">All Results</option>
                  <option value="SUCCESS">SUCCESS</option>
                  <option value="PASSED">PASSED</option>
                  <option value="FAILURE">FAILURE</option>
                  <option value="FAILED">FAILED</option>
                </select>
                <button
                  onClick={fetchEvidence}
                  className="px-3 py-1.5 text-xs bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded text-slate-200"
                >
                  Apply Filters
                </button>
              </div>

              <button
                onClick={() => setShowAddEvidence(!showAddEvidence)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs bg-emerald-600 hover:bg-emerald-500 text-white rounded font-medium transition"
              >
                <PlusCircle className="w-3.5 h-3.5" />
                Record Evidence Event
              </button>
            </div>

            {/* Append-Only Record Modal / Expandable Form */}
            {showAddEvidence && (
              <form onSubmit={handleCreateEvidence} className="bg-slate-900 border border-emerald-800/60 p-4 rounded-lg space-y-3">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <h3 className="text-xs font-semibold text-emerald-400 uppercase tracking-wider flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4" />
                    Append Evidence Entry (Immutably Persisted & Cryptographically Hashed)
                  </h3>
                  <button type="button" onClick={() => setShowAddEvidence(false)} className="text-slate-400 hover:text-white text-xs">
                    Cancel
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Action Name</label>
                    <input
                      type="text"
                      value={newAction}
                      onChange={e => setNewAction(e.target.value)}
                      required
                      className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded text-xs text-slate-200"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Target Object</label>
                    <input
                      type="text"
                      value={newTarget}
                      onChange={e => setNewTarget(e.target.value)}
                      required
                      className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded text-xs text-slate-200"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Result</label>
                    <select
                      value={newResult}
                      onChange={e => setNewResult(e.target.value)}
                      className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded text-xs text-slate-200"
                    >
                      <option value="SUCCESS">SUCCESS</option>
                      <option value="FAILURE">FAILURE</option>
                      <option value="PASSED">PASSED</option>
                      <option value="FAILED">FAILED</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Source Component</label>
                    <input
                      type="text"
                      value={newSourceComponent}
                      onChange={e => setNewSourceComponent(e.target.value)}
                      className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded text-xs text-slate-200"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Mission ID (optional)</label>
                    <input
                      type="text"
                      value={newMissionId}
                      onChange={e => setNewMissionId(e.target.value)}
                      placeholder="e.g. mission-kernel-1"
                      className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded text-xs text-slate-200"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className="block text-[11px] text-slate-400 mb-1">Decision Rationale</label>
                    <input
                      type="text"
                      value={newDecision}
                      onChange={e => setNewDecision(e.target.value)}
                      className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded text-xs text-slate-200"
                    />
                  </div>
                </div>
                <div className="flex justify-end pt-2">
                  <button
                    type="submit"
                    disabled={loading}
                    className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded text-xs font-medium"
                  >
                    Commit Append-Only Entry
                  </button>
                </div>
              </form>
            )}

            {/* Evidence Table */}
            <div className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-800/80 border-b border-slate-700 text-slate-400 uppercase text-[10px] tracking-wider">
                    <th className="py-2.5 px-3 w-12 text-center">Seq</th>
                    <th className="py-2.5 px-3">Timestamp / Actor</th>
                    <th className="py-2.5 px-3">Action</th>
                    <th className="py-2.5 px-3">Target Object</th>
                    <th className="py-2.5 px-3">Result</th>
                    <th className="py-2.5 px-3">Decision / Payload Hash</th>
                    <th className="py-2.5 px-3 w-12 text-center">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800 text-slate-200">
                  {evidenceList.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        No global evidence records found. Run workflows or record an audit event.
                      </td>
                    </tr>
                  ) : (
                    evidenceList.map(ev => {
                      const isExpanded = expandedEvidenceId === ev.evidenceId;
                      const isSuccess = ev.result === 'SUCCESS' || ev.result === 'PASSED';
                      return (
                        <React.Fragment key={ev.evidenceId}>
                          <tr className="hover:bg-slate-800/40 transition font-mono">
                            <td className="py-2.5 px-3 text-center text-slate-400 font-bold">#{ev.seq}</td>
                            <td className="py-2.5 px-3">
                              <div className="text-slate-300 font-sans">{new Date(ev.timestamp).toLocaleTimeString()}</div>
                              <div className="text-[10px] text-slate-500">{ev.actor}</div>
                            </td>
                            <td className="py-2.5 px-3">
                              <span className="font-semibold text-slate-200">{ev.action}</span>
                              <div className="text-[10px] text-slate-400">{ev.sourceComponent}</div>
                            </td>
                            <td className="py-2.5 px-3 font-semibold text-emerald-400">{ev.targetObject}</td>
                            <td className="py-2.5 px-3">
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                                  isSuccess
                                    ? 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                                    : 'bg-rose-950 text-rose-300 border border-rose-800'
                                }`}
                              >
                                {ev.result}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 max-w-xs font-sans">
                              <div className="truncate text-slate-300" title={ev.decision}>
                                {ev.decision || 'No decision text'}
                              </div>
                              <div className="font-mono text-[9px] text-slate-500 truncate" title={ev.payloadSha256}>
                                SHA256: {ev.payloadSha256.substring(0, 16)}...
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              <button
                                onClick={() => setExpandedEvidenceId(isExpanded ? null : ev.evidenceId)}
                                className="p-1 hover:bg-slate-700 rounded text-slate-400 hover:text-white"
                                title="Inspect Details"
                              >
                                {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                              </button>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr className="bg-slate-950/80 border-b border-slate-800">
                              <td colSpan={7} className="p-4 space-y-2">
                                <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs font-mono">
                                  <div>
                                    <span className="text-slate-500 block">Evidence ID</span>
                                    <span className="text-slate-300 select-all">{ev.evidenceId}</span>
                                  </div>
                                  <div>
                                    <span className="text-slate-500 block">Mission ID</span>
                                    <span className="text-slate-300">{ev.missionId || 'N/A'}</span>
                                  </div>
                                  <div>
                                    <span className="text-slate-500 block">Workflow ID</span>
                                    <span className="text-slate-300">{ev.workflowId || 'N/A'}</span>
                                  </div>
                                  <div>
                                    <span className="text-slate-500 block">Payload SHA-256</span>
                                    <span className="text-slate-300 select-all text-[10px] break-all">{ev.payloadSha256}</span>
                                  </div>
                                </div>
                                <div>
                                  <span className="text-slate-500 text-xs font-mono block mb-1">Details JSON Payload:</span>
                                  <pre className="p-2.5 bg-slate-900 border border-slate-800 rounded text-[11px] font-mono text-emerald-300 overflow-x-auto max-h-48">
                                    {JSON.stringify(ev.details, null, 2)}
                                  </pre>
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

        {/* SUBTAB 2: LINEAGE GRAPH */}
        {activeSubTab === 'lineage' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 space-y-3">
              <div className="bg-slate-900 p-3 rounded-lg border border-slate-800 flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Lineage Graph Registry ({lineageGraph.nodes.length} Nodes, {lineageGraph.edges.length} Dependency Edges)
                  </h3>
                  <p className="text-[11px] text-slate-400">Click any node to trace its ancestral lineage and descendant dependencies.</p>
                </div>
                <button
                  onClick={fetchLineage}
                  className="px-2.5 py-1 text-xs bg-slate-800 hover:bg-slate-700 rounded border border-slate-700"
                >
                  Reload Graph
                </button>
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-lg p-4 max-h-[600px] overflow-y-auto space-y-2">
                {lineageGraph.nodes.length === 0 ? (
                  <div className="text-center py-12 text-slate-500 text-xs">No lineage nodes recorded yet.</div>
                ) : (
                  lineageGraph.nodes.map(node => {
                    const isSelected = selectedNodeId === node.itemId;
                    return (
                      <div
                        key={node.itemId}
                        onClick={() => inspectNode(node.itemId)}
                        className={`p-3 rounded border cursor-pointer transition flex items-center justify-between ${
                          isSelected
                            ? 'bg-emerald-950/40 border-emerald-500'
                            : 'bg-slate-950/80 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-semibold text-slate-200">{node.itemId}</span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 uppercase font-mono">
                              {node.itemType}
                            </span>
                            <span className="text-[10px] text-slate-500 font-mono">v{node.version}</span>
                          </div>
                          <div className="flex items-center gap-4 text-[11px] text-slate-400">
                            <span>Parents: {node.parentIds.length > 0 ? node.parentIds.join(', ') : 'Root'}</span>
                            <span>Children: {node.childIds.length}</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] uppercase font-semibold font-mono ${
                              node.status === 'active' || node.status === 'promoted'
                                ? 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                                : node.status === 'repaired'
                                ? 'bg-amber-950 text-amber-300 border border-amber-800'
                                : 'bg-rose-950 text-rose-300 border border-rose-800'
                            }`}
                          >
                            {node.status}
                          </span>
                          <ArrowRight className="w-3.5 h-3.5 text-slate-500" />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Lineage Inspector Panel */}
            <div className="space-y-3">
              <div className="bg-slate-900 border border-slate-800 p-4 rounded-lg space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-emerald-400 flex items-center gap-2">
                  <GitBranch className="w-4 h-4" />
                  Lineage Trail Inspector
                </h3>

                {selectedNodeId ? (
                  <div className="space-y-3">
                    <div className="p-3 bg-slate-950 border border-slate-800 rounded text-xs space-y-1.5 font-mono">
                      <div className="text-emerald-300 font-bold break-all">{selectedNodeId}</div>
                      <div className="text-slate-400 text-[11px]">
                        Path Depth: {nodeTrail.length} connected entities
                      </div>
                    </div>

                    <div className="space-y-2">
                      <h4 className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                        Connected Provenance Trail
                      </h4>
                      {nodeTrail.map((tn, idx) => (
                        <div
                          key={tn.itemId}
                          className="p-2.5 bg-slate-950 border border-slate-800 rounded flex items-center justify-between text-xs font-mono"
                        >
                          <div className="space-y-0.5">
                            <div className="text-slate-200 font-semibold">{tn.itemId}</div>
                            <div className="text-[10px] text-slate-500">
                              {tn.itemType} • v{tn.version} • {tn.status}
                            </div>
                          </div>
                          <span className="text-[10px] text-emerald-400">Step #{idx + 1}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="text-center py-12 text-slate-500 text-xs">
                    Select a node from the graph to inspect its full lineage trail and dependency path.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* SUBTAB 3: ADAPTIVE MEMORY */}
        {activeSubTab === 'lessons' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900 p-3 rounded-lg border border-slate-800">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  placeholder="Filter category (e.g. repair)..."
                  value={lessonCategoryFilter}
                  onChange={e => setLessonCategoryFilter(e.target.value)}
                  className="px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded text-xs text-slate-200"
                />
                <select
                  value={lessonStatusFilter}
                  onChange={e => setLessonStatusFilter(e.target.value)}
                  className="px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded text-xs text-slate-200"
                >
                  <option value="">All Statuses</option>
                  <option value="retained">Retained (Active)</option>
                  <option value="quarantined">Quarantined</option>
                  <option value="demoted">Demoted</option>
                </select>
                <button
                  onClick={fetchLessons}
                  className="px-3 py-1.5 text-xs bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded text-slate-200"
                >
                  Filter
                </button>
              </div>

              <button
                onClick={() => setShowAddLesson(!showAddLesson)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs bg-emerald-600 hover:bg-emerald-500 text-white rounded font-medium"
              >
                <PlusCircle className="w-3.5 h-3.5" />
                Capture New Lesson
              </button>
            </div>

            {/* Add Lesson Form */}
            {showAddLesson && (
              <form onSubmit={handleCreateLesson} className="bg-slate-900 border border-emerald-800/60 p-4 rounded-lg space-y-3">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <h3 className="text-xs font-semibold text-emerald-400 uppercase tracking-wider flex items-center gap-2">
                    <Brain className="w-4 h-4" />
                    Record Adaptive Memory Lesson
                  </h3>
                  <button type="button" onClick={() => setShowAddLesson(false)} className="text-slate-400 hover:text-white text-xs">
                    Cancel
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Category</label>
                    <input
                      type="text"
                      value={newLessonCategory}
                      onChange={e => setNewLessonCategory(e.target.value)}
                      required
                      className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded text-xs text-slate-200"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Outcome</label>
                    <select
                      value={newLessonOutcome}
                      onChange={e => setNewLessonOutcome(e.target.value as any)}
                      className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded text-xs text-slate-200"
                    >
                      <option value="success">Success</option>
                      <option value="failure">Failure</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Usefulness Score (0-100)</label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={newLessonScore}
                      onChange={e => setNewLessonScore(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded text-xs text-slate-200"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className="block text-[11px] text-slate-400 mb-1">Procedure Summary & Learned Lesson</label>
                    <textarea
                      rows={2}
                      value={newLessonSummary}
                      onChange={e => setNewLessonSummary(e.target.value)}
                      required
                      placeholder="e.g. Subgraph rerouting avoided circular deadlock when node retry count exceeded threshold..."
                      className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded text-xs text-slate-200"
                    />
                  </div>
                </div>
                <div className="flex justify-end pt-2">
                  <button
                    type="submit"
                    disabled={loading}
                    className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded text-xs font-medium"
                  >
                    Commit Adaptive Lesson
                  </button>
                </div>
              </form>
            )}

            {/* Lessons Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {lessonsList.length === 0 ? (
                <div className="col-span-2 text-center py-12 text-slate-500 text-xs">
                  No adaptive lessons found matching filters.
                </div>
              ) : (
                lessonsList.map(lesson => (
                  <div
                    key={lesson.lessonId}
                    className="p-4 bg-slate-900 border border-slate-800 rounded-lg space-y-3 flex flex-col justify-between"
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-300 uppercase">
                          {lesson.category}
                        </span>
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase font-semibold ${
                              lesson.status === 'retained'
                                ? 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                                : lesson.status === 'quarantined'
                                ? 'bg-amber-950 text-amber-300 border border-amber-800'
                                : 'bg-rose-950 text-rose-300 border border-rose-800'
                            }`}
                          >
                            {lesson.status}
                          </span>
                          <span className="text-xs font-mono text-emerald-400 font-bold">
                            {lesson.usefulnessScore.toFixed(0)}%
                          </span>
                        </div>
                      </div>

                      <p className="text-xs text-slate-200 leading-relaxed font-sans">{lesson.procedureSummary}</p>

                      <div className="text-[10px] font-mono text-slate-500 flex items-center justify-between pt-1 border-t border-slate-800/80">
                        <span>ID: {lesson.lessonId}</span>
                        <span>Used: {lesson.usageCount} time(s)</span>
                      </div>
                    </div>

                    {/* Retain / Quarantine / Demote Action Buttons */}
                    <div className="flex items-center justify-end gap-1.5 pt-2 border-t border-slate-800">
                      <button
                        onClick={() => handleUpdateLessonStatus(lesson.lessonId, 'retained')}
                        className={`px-2 py-1 text-[10px] rounded font-mono transition ${
                          lesson.status === 'retained'
                            ? 'bg-emerald-900/60 text-emerald-300 border border-emerald-700'
                            : 'bg-slate-800 text-slate-400 hover:text-white'
                        }`}
                      >
                        Retain
                      </button>
                      <button
                        onClick={() => handleUpdateLessonStatus(lesson.lessonId, 'quarantined')}
                        className={`px-2 py-1 text-[10px] rounded font-mono transition ${
                          lesson.status === 'quarantined'
                            ? 'bg-amber-900/60 text-amber-300 border border-amber-700'
                            : 'bg-slate-800 text-slate-400 hover:text-white'
                        }`}
                      >
                        Quarantine
                      </button>
                      <button
                        onClick={() => handleUpdateLessonStatus(lesson.lessonId, 'demoted')}
                        className={`px-2 py-1 text-[10px] rounded font-mono transition ${
                          lesson.status === 'demoted'
                            ? 'bg-rose-900/60 text-rose-300 border border-rose-700'
                            : 'bg-slate-800 text-slate-400 hover:text-white'
                        }`}
                      >
                        Demote
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* SUBTAB 4: QUARANTINED, DEPRECATED & RETIRED ITEMS */}
        {activeSubTab === 'quarantined' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between bg-slate-900 p-3 rounded-lg border border-slate-800">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setQuarantinedStatus('quarantined')}
                  className={`px-3 py-1.5 text-xs rounded font-medium transition ${
                    quarantinedStatus === 'quarantined'
                      ? 'bg-amber-950 text-amber-300 border border-amber-800'
                      : 'bg-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  Quarantined Items
                </button>
                <button
                  onClick={() => setQuarantinedStatus('deprecated')}
                  className={`px-3 py-1.5 text-xs rounded font-medium transition ${
                    quarantinedStatus === 'deprecated'
                      ? 'bg-rose-950 text-rose-300 border border-rose-800'
                      : 'bg-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  Deprecated Items
                </button>
                <button
                  onClick={() => setQuarantinedStatus('retired')}
                  className={`px-3 py-1.5 text-xs rounded font-medium transition ${
                    quarantinedStatus === 'retired'
                      ? 'bg-slate-800 text-slate-200 border border-slate-700'
                      : 'bg-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  Retired Items
                </button>
              </div>

              <span className="text-xs text-slate-400 font-mono">{statusItems.length} record(s)</span>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-lg p-4 space-y-3">
              {statusItems.length === 0 ? (
                <div className="text-center py-12 text-slate-500 text-xs">
                  No entities currently in '{quarantinedStatus}' state.
                </div>
              ) : (
                statusItems.map(item => (
                  <div key={item.itemId} className="p-3 bg-slate-950 border border-slate-800 rounded space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-slate-200">{item.itemId}</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 font-mono">
                          {item.itemType}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono text-amber-400 uppercase">{item.status}</span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px] text-slate-400 font-mono">
                      <div>Retirement/Quarantine Reason: {item.retirementReason || 'Operator policy'}</div>
                      <div>Rollback Ref: {item.rollbackRef || 'None'}</div>
                      <div>Compatibility Notes: {item.compatibilityNotes || 'None'}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* SUBTAB 5: MISSION REPLAY */}
        {activeSubTab === 'replay' && (
          <div className="space-y-4">
            <div className="bg-slate-900 p-4 rounded-lg border border-slate-800 space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-emerald-400 flex items-center gap-2">
                <PlayCircle className="w-4 h-4" />
                Deterministic Mission Replay Engine
              </h3>
              <p className="text-xs text-slate-400">
                Load any historical mission ID to replay its exact execution steps, routing decisions, node failures, and subgraph repairs.
              </p>

              <div className="flex items-center gap-2 max-w-md">
                <input
                  type="text"
                  placeholder="Enter Mission ID (e.g. mission-kernel-1)..."
                  value={replayMissionId}
                  onChange={e => setReplayMissionId(e.target.value)}
                  className="flex-1 px-3 py-1.5 bg-slate-950 border border-slate-700 rounded text-xs text-slate-200 font-mono"
                />
                <button
                  onClick={handleStartReplay}
                  disabled={loading}
                  className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded text-xs font-medium"
                >
                  Load Timeline
                </button>
              </div>
            </div>

            {isReplaying && replayTimeline.length > 0 && (
              <div className="bg-slate-900 border border-slate-800 rounded-lg p-4 space-y-4">
                <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                  <div>
                    <h4 className="text-xs font-semibold text-slate-200">
                      Step {replayStepIndex + 1} of {replayTimeline.length}
                    </h4>
                    <span className="text-[11px] font-mono text-slate-400">
                      Action: {replayTimeline[replayStepIndex].action}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setReplayStepIndex(Math.max(0, replayStepIndex - 1))}
                      disabled={replayStepIndex === 0}
                      className="px-3 py-1 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs rounded"
                    >
                      Previous
                    </button>
                    <button
                      onClick={() => setReplayStepIndex(Math.min(replayTimeline.length - 1, replayStepIndex + 1))}
                      disabled={replayStepIndex === replayTimeline.length - 1}
                      className="px-3 py-1 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs rounded text-white font-medium"
                    >
                      Next
                    </button>
                  </div>
                </div>

                {/* Current Replay Card */}
                {(() => {
                  const ev = replayTimeline[replayStepIndex];
                  return (
                    <div className="p-4 bg-slate-950 border border-slate-800 rounded space-y-3 font-mono text-xs">
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-[11px]">
                        <div>
                          <span className="text-slate-500 block">Sequence</span>
                          <span className="text-emerald-400 font-bold">#{ev.seq}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Target Object</span>
                          <span className="text-slate-200">{ev.targetObject}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Result</span>
                          <span
                            className={
                              ev.result === 'SUCCESS' || ev.result === 'PASSED' ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'
                            }
                          >
                            {ev.result}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Actor</span>
                          <span className="text-slate-200">{ev.actor}</span>
                        </div>
                      </div>

                      <div>
                        <span className="text-slate-500 block text-[11px]">Decision Rationale</span>
                        <p className="text-slate-300 font-sans mt-0.5">{ev.decision || 'No explicit decision rationale'}</p>
                      </div>

                      <div>
                        <span className="text-slate-500 block text-[11px] mb-1">State & Details Payload</span>
                        <pre className="p-2.5 bg-slate-900 border border-slate-800 rounded text-[11px] text-emerald-300 overflow-x-auto">
                          {JSON.stringify(ev.details, null, 2)}
                        </pre>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
