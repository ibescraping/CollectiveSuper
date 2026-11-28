import React, { useState, useEffect, useCallback } from 'react';
import { apiAuthFetch } from '../utils/workspaceApi';
import {
  Brain,
  FileText,
  CheckSquare,
  Bug,
  Layers,
  ShieldCheck,
  Download,
  UploadCloud,
  Plus,
  Trash2,
  RefreshCw,
  Lock,
  CheckCircle2,
  AlertTriangle
} from 'lucide-react';

interface ProjectBrainViewProps {
  isAuthenticated: boolean;
  onFocusAuth: () => void;
}

export default function ProjectBrainView({ isAuthenticated, onFocusAuth }: ProjectBrainViewProps) {
  const [subTab, setSubTab] = useState<'adrs' | 'tasks' | 'defects' | 'patterns' | 'portability'>('adrs');
  const [summary, setSummary] = useState<any>(null);
  const [adrs, setAdrs] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [defects, setDefects] = useState<any[]>([]);
  const [patterns, setPatterns] = useState<any[]>([]);
  const [evidence, setEvidence] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // ADR Form
  const [adrId, setAdrId] = useState('ADR-005');
  const [adrTitle, setAdrTitle] = useState('');
  const [adrStatus, setAdrStatus] = useState<'PROPOSED' | 'ACCEPTED' | 'SUPERSEDED' | 'REJECTED'>('PROPOSED');
  const [adrContext, setAdrContext] = useState('');
  const [adrDecision, setAdrDecision] = useState('');
  const [adrConsequences, setAdrConsequences] = useState('');

  // Task Form
  const [taskTitle, setTaskTitle] = useState('');
  const [taskPriority, setTaskPriority] = useState<'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'>('MEDIUM');
  const [taskAssignee, setTaskAssignee] = useState('operator:root-admin');

  // Defect Form
  const [defectTitle, setDefectTitle] = useState('');
  const [defectComponent, setDefectComponent] = useState('');
  const [defectSeverity, setDefectSeverity] = useState<'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'>('MEDIUM');
  const [defectSteps, setDefectSteps] = useState('');

  // Portability Export / Verify
  const [exportedBundle, setExportedBundle] = useState<any>(null);
  const [verifyInput, setVerifyInput] = useState('');
  const [verifyReport, setVerifyReport] = useState<any>(null);

  const loadAllBrainData = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoading(true);
    try {
      const [sumRes, adrRes, taskRes, defRes, patRes, evRes] = await Promise.all([
        apiAuthFetch('/api/v1/brain/summary'),
        apiAuthFetch('/api/v1/brain/adrs'),
        apiAuthFetch('/api/v1/brain/tasks'),
        apiAuthFetch('/api/v1/brain/defects'),
        apiAuthFetch('/api/v1/brain/patterns'),
        apiAuthFetch('/api/v1/brain/evidence')
      ]);
      if (sumRes.ok) setSummary((await sumRes.json()).data);
      if (adrRes.ok) setAdrs((await adrRes.json()).data || []);
      if (taskRes.ok) setTasks((await taskRes.json()).data || []);
      if (defRes.ok) setDefects((await defRes.json()).data || []);
      if (patRes.ok) setPatterns((await patRes.json()).data || []);
      if (evRes.ok) setEvidence((await evRes.json()).data || []);
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    loadAllBrainData();
  }, [loadAllBrainData]);

  if (!isAuthenticated) {
    return (
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-8 text-center space-y-4">
        <Lock className="w-7 h-7 text-amber-600 mx-auto" />
        <div className="text-sm font-semibold">Sign In Required to Access Project Brain &amp; Portability</div>
        <button
          onClick={onFocusAuth}
          className="px-4 py-2 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md"
        >
          Operator Sign-In
        </button>
      </div>
    );
  }

  const handleSaveAdr = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adrId.trim() || !adrTitle.trim() || !adrContext.trim() || !adrDecision.trim()) return;
    const res = await apiAuthFetch('/api/v1/brain/adrs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        adrId: adrId.trim(),
        title: adrTitle.trim(),
        status: adrStatus,
        context: adrContext.trim(),
        decision: adrDecision.trim(),
        consequences: adrConsequences.trim() || 'Documented in SQLite Project Brain.',
        tags: ['architecture']
      })
    });
    if (res.ok) {
      setAdrTitle('');
      setAdrContext('');
      setAdrDecision('');
      setAdrConsequences('');
      setFeedback(`Saved ${adrId.trim()} to Project Brain.`);
      await loadAllBrainData();
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim()) return;
    const res = await apiAuthFetch('/api/v1/brain/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: taskTitle.trim(),
        priority: taskPriority,
        status: 'TODO',
        assignee: taskAssignee.trim() || 'unassigned'
      })
    });
    if (res.ok) {
      setTaskTitle('');
      setFeedback('Task persisted in SQLite Project Brain.');
      await loadAllBrainData();
    }
  };

  const handleUpdateTaskStatus = async (task: any, nextStatus: string) => {
    const res = await apiAuthFetch('/api/v1/brain/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...task, status: nextStatus })
    });
    if (res.ok) {
      await loadAllBrainData();
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    const res = await apiAuthFetch(`/api/v1/brain/tasks/${encodeURIComponent(taskId)}`, { method: 'DELETE' });
    if (res.ok) {
      await loadAllBrainData();
    }
  };

  const handleCreateDefect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!defectTitle.trim() || !defectComponent.trim()) return;
    const res = await apiAuthFetch('/api/v1/brain/defects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: defectTitle.trim(),
        affectedComponent: defectComponent.trim(),
        severity: defectSeverity,
        status: 'OPEN',
        reproductionSteps: defectSteps.trim() || 'Logged from Project Brain console'
      })
    });
    if (res.ok) {
      setDefectTitle('');
      setDefectComponent('');
      setDefectSteps('');
      setFeedback('Defect logged in SQLite Project Brain.');
      await loadAllBrainData();
    }
  };

  const handleUpdateDefectStatus = async (defect: any, nextStatus: string) => {
    const res = await apiAuthFetch('/api/v1/brain/defects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...defect, status: nextStatus })
    });
    if (res.ok) {
      await loadAllBrainData();
    }
  };

  const handleExportBundle = async () => {
    setFeedback('Generating SLSA DSSE Ed25519 signed portability bundle...');
    const res = await apiAuthFetch('/api/v1/portability/export');
    const json = await res.json();
    if (res.ok && json.data) {
      setExportedBundle(json.data);
      setVerifyInput(JSON.stringify(json.data, null, 2));
      setFeedback(`Exported bundle SHA-256: ${json.data.payloadSha256.slice(0, 16)}... (${json.data.payload.workspaceManifest.fileCount} files)`);
    }
  };

  const handleDownloadBundle = () => {
    if (!exportedBundle) return;
    const blob = new Blob([JSON.stringify(exportedBundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `superforge-portability-${exportedBundle.payload.workspaceManifest.revision}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleVerifyBundle = async () => {
    try {
      const parsed = JSON.parse(verifyInput);
      const res = await apiAuthFetch('/api/v1/portability/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bundle: parsed })
      });
      const json = await res.json();
      if (res.ok) {
        setVerifyReport(json.data);
      } else {
        setFeedback(`Verification error: ${json.error?.message}`);
      }
    } catch {
      setFeedback('Invalid JSON format for portability bundle.');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Summary */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
              <Brain className="w-4 h-4" />
              <span>Project Brain — Authoritative Architectural Memory &amp; Portability</span>
            </h2>
            <p className="text-xs text-neutral-500 mt-0.5">
              Durable SQLite repository for Architecture Decision Records, tasks, known defects, reusable patterns, release evidence, and SLSA DSSE portability bundles.
            </p>
          </div>
          <button
            onClick={loadAllBrainData}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {summary && (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs font-mono">
            <div className="p-2.5 bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-800 rounded">
              <div className="text-[10px] text-neutral-500 uppercase">ADRs</div>
              <div className="text-sm font-bold">{summary.adrsCount} ({summary.adrsAccepted} accepted)</div>
            </div>
            <div className="p-2.5 bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-800 rounded">
              <div className="text-[10px] text-neutral-500 uppercase">Tasks</div>
              <div className="text-sm font-bold">{summary.tasksOpen} open / {summary.tasksDone} done</div>
            </div>
            <div className="p-2.5 bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-800 rounded">
              <div className="text-[10px] text-neutral-500 uppercase">Defects</div>
              <div className="text-sm font-bold">{summary.defectsOpen} open / {summary.defectsCount} total</div>
            </div>
            <div className="p-2.5 bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-800 rounded">
              <div className="text-[10px] text-neutral-500 uppercase">Patterns</div>
              <div className="text-sm font-bold">{summary.patternsCount} cataloged</div>
            </div>
            <div className="p-2.5 bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-800 rounded">
              <div className="text-[10px] text-neutral-500 uppercase">Test Evidence</div>
              <div className="text-sm font-bold">{summary.evidenceRunsCount} runs</div>
            </div>
          </div>
        )}

        <div className="flex flex-wrap gap-1.5 border-t border-neutral-200 dark:border-neutral-800 pt-3">
          {[
            { id: 'adrs', label: 'Architecture Decisions (ADRs)', icon: <FileText className="w-3.5 h-3.5" /> },
            { id: 'tasks', label: 'Engineering Tasks', icon: <CheckSquare className="w-3.5 h-3.5" /> },
            { id: 'defects', label: 'Known Defects', icon: <Bug className="w-3.5 h-3.5" /> },
            { id: 'patterns', label: 'Reusable Patterns', icon: <Layers className="w-3.5 h-3.5" /> },
            { id: 'portability', label: 'Evidence & Portability Bundles', icon: <ShieldCheck className="w-3.5 h-3.5" /> }
          ].map(t => (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id as any)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md transition-colors ${
                subTab === t.id
                  ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 font-semibold'
                  : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>
      </div>

      {feedback && (
        <div className="px-4 py-2.5 bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg text-xs font-mono">
          {feedback}
        </div>
      )}

      {/* SubTab 1: ADRs */}
      {subTab === 'adrs' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 space-y-3">
            {adrs.map(adr => (
              <div key={adr.adrId} className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-mono font-bold text-neutral-900 dark:text-neutral-100">
                    {adr.adrId}: {adr.title}
                  </div>
                  <span className="px-2 py-0.5 text-[10px] font-mono font-semibold rounded bg-emerald-100 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-200">
                    {adr.status}
                  </span>
                </div>
                <div className="text-xs text-neutral-600 dark:text-neutral-400 space-y-1">
                  <div><strong className="text-neutral-800 dark:text-neutral-200">Context:</strong> {adr.context}</div>
                  <div><strong className="text-neutral-800 dark:text-neutral-200">Decision:</strong> {adr.decision}</div>
                  <div><strong className="text-neutral-800 dark:text-neutral-200">Consequences:</strong> {adr.consequences}</div>
                </div>
                <div className="text-[10px] font-mono text-neutral-500 pt-1">
                  Author: {adr.author} · Date: {adr.decisionDate}
                </div>
              </div>
            ))}
          </div>

          <form onSubmit={handleSaveAdr} className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3 text-xs h-fit">
            <div className="font-semibold flex items-center gap-1.5">
              <Plus className="w-3.5 h-3.5" />
              <span>Record / Update ADR</span>
            </div>
            <input
              type="text"
              value={adrId}
              onChange={e => setAdrId(e.target.value)}
              placeholder="ADR ID (e.g. ADR-005)"
              className="w-full px-2.5 py-1.5 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
            />
            <input
              type="text"
              value={adrTitle}
              onChange={e => setAdrTitle(e.target.value)}
              placeholder="ADR Title"
              className="w-full px-2.5 py-1.5 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
            />
            <select
              value={adrStatus}
              onChange={e => setAdrStatus(e.target.value as any)}
              className="w-full px-2.5 py-1.5 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
            >
              <option value="PROPOSED">PROPOSED</option>
              <option value="ACCEPTED">ACCEPTED</option>
              <option value="SUPERSEDED">SUPERSEDED</option>
              <option value="REJECTED">REJECTED</option>
            </select>
            <textarea
              value={adrContext}
              onChange={e => setAdrContext(e.target.value)}
              placeholder="Architectural context..."
              rows={2}
              className="w-full px-2.5 py-1.5 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
            />
            <textarea
              value={adrDecision}
              onChange={e => setAdrDecision(e.target.value)}
              placeholder="Chosen decision..."
              rows={2}
              className="w-full px-2.5 py-1.5 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
            />
            <textarea
              value={adrConsequences}
              onChange={e => setAdrConsequences(e.target.value)}
              placeholder="Consequences & trade-offs..."
              rows={2}
              className="w-full px-2.5 py-1.5 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
            />
            <button
              type="submit"
              disabled={!adrTitle.trim() || !adrContext.trim() || !adrDecision.trim()}
              className="w-full py-2 font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded disabled:opacity-40"
            >
              Persist ADR
            </button>
          </form>
        </div>
      )}

      {/* SubTab 2: Tasks */}
      {subTab === 'tasks' && (
        <div className="space-y-4">
          <form onSubmit={handleCreateTask} className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 flex flex-col sm:flex-row gap-2 text-xs">
            <input
              type="text"
              value={taskTitle}
              onChange={e => setTaskTitle(e.target.value)}
              placeholder="New engineering task title..."
              className="flex-1 px-2.5 py-1.5 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
            />
            <select
              value={taskPriority}
              onChange={e => setTaskPriority(e.target.value as any)}
              className="px-2.5 py-1.5 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
            >
              <option value="CRITICAL">CRITICAL</option>
              <option value="HIGH">HIGH</option>
              <option value="MEDIUM">MEDIUM</option>
              <option value="LOW">LOW</option>
            </select>
            <input
              type="text"
              value={taskAssignee}
              onChange={e => setTaskAssignee(e.target.value)}
              placeholder="Assignee"
              className="w-40 px-2.5 py-1.5 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
            />
            <button
              type="submit"
              disabled={!taskTitle.trim()}
              className="px-4 py-1.5 font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded disabled:opacity-40"
            >
              Add Task
            </button>
          </form>

          <div className="space-y-2">
            {tasks.length === 0 && (
              <div className="text-xs text-neutral-500 p-4 text-center bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg">
                No tasks recorded yet. Create one above.
              </div>
            )}
            {tasks.map(t => (
              <div key={t.taskId} className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div>
                  <div className="font-semibold text-neutral-900 dark:text-neutral-100">{t.title}</div>
                  <div className="text-[10px] font-mono text-neutral-500">
                    {t.taskId} · Priority: {t.priority} · Assignee: {t.assignee}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={t.status}
                    onChange={e => handleUpdateTaskStatus(t, e.target.value)}
                    className="px-2 py-1 text-[11px] font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                  >
                    <option value="TODO">TODO</option>
                    <option value="IN_PROGRESS">IN_PROGRESS</option>
                    <option value="REVIEW">REVIEW</option>
                    <option value="DONE">DONE</option>
                    <option value="BLOCKED">BLOCKED</option>
                  </select>
                  <button
                    onClick={() => handleDeleteTask(t.taskId)}
                    className="p-1.5 text-neutral-400 hover:text-rose-600 rounded"
                    title="Delete task"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SubTab 3: Defects */}
      {subTab === 'defects' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 space-y-2">
            {defects.length === 0 && (
              <div className="text-xs text-neutral-500 p-4 text-center bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg">
                Zero known defects logged.
              </div>
            )}
            {defects.map(d => (
              <div key={d.defectId} className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-3 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{d.title}</span>
                  <div className="flex items-center gap-2">
                    <span className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-200">
                      {d.severity}
                    </span>
                    <select
                      value={d.status}
                      onChange={e => handleUpdateDefectStatus(d, e.target.value)}
                      className="px-2 py-0.5 text-[10px] font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                    >
                      <option value="OPEN">OPEN</option>
                      <option value="INVESTIGATING">INVESTIGATING</option>
                      <option value="REPRODUCED">REPRODUCED</option>
                      <option value="FIXED">FIXED</option>
                      <option value="WONT_FIX">WONT_FIX</option>
                    </select>
                  </div>
                </div>
                <div className="text-[11px] font-mono text-neutral-500">Component: {d.affectedComponent}</div>
                <div className="text-[11px] text-neutral-600 dark:text-neutral-400">Repro: {d.reproductionSteps}</div>
              </div>
            ))}
          </div>

          <form onSubmit={handleCreateDefect} className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3 text-xs h-fit">
            <div className="font-semibold flex items-center gap-1.5">
              <Bug className="w-3.5 h-3.5" />
              <span>Log Known Defect</span>
            </div>
            <input
              type="text"
              value={defectTitle}
              onChange={e => setDefectTitle(e.target.value)}
              placeholder="Defect title"
              className="w-full px-2.5 py-1.5 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
            />
            <input
              type="text"
              value={defectComponent}
              onChange={e => setDefectComponent(e.target.value)}
              placeholder="Affected file / component"
              className="w-full px-2.5 py-1.5 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
            />
            <select
              value={defectSeverity}
              onChange={e => setDefectSeverity(e.target.value as any)}
              className="w-full px-2.5 py-1.5 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
            >
              <option value="CRITICAL">CRITICAL</option>
              <option value="HIGH">HIGH</option>
              <option value="MEDIUM">MEDIUM</option>
              <option value="LOW">LOW</option>
            </select>
            <textarea
              value={defectSteps}
              onChange={e => setDefectSteps(e.target.value)}
              placeholder="Reproduction steps..."
              rows={3}
              className="w-full px-2.5 py-1.5 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
            />
            <button
              type="submit"
              disabled={!defectTitle.trim() || !defectComponent.trim()}
              className="w-full py-2 font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded disabled:opacity-40"
            >
              Log Defect
            </button>
          </form>
        </div>
      )}

      {/* SubTab 4: Reusable Patterns */}
      {subTab === 'patterns' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {patterns.map(p => (
            <div key={p.patternId} className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-neutral-900 dark:text-neutral-100">{p.patternId}: {p.title}</span>
                <span className="px-2 py-0.5 text-[10px] font-mono rounded bg-neutral-100 dark:bg-neutral-800">{p.category}</span>
              </div>
              <p className="text-neutral-600 dark:text-neutral-400">{p.description}</p>
              <pre className="p-2.5 bg-neutral-950 text-neutral-100 rounded text-[11px] font-mono overflow-x-auto">{p.codeExample}</pre>
              <div className="text-[11px] text-neutral-500"><strong>Trade-offs:</strong> {p.tradeOffs}</div>
            </div>
          ))}
        </div>
      )}

      {/* SubTab 5: Evidence & Portability */}
      {subTab === 'portability' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Export Panel */}
            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3 text-xs">
              <div className="font-semibold flex items-center gap-1.5">
                <Download className="w-4 h-4" />
                <span>Export Signed Cryptographic Portability Bundle</span>
              </div>
              <p className="text-neutral-500">
                Packages complete workspace file SHA-256 manifest, bun.lock / package.json identity, Project Brain records, and an SLSA v1.0 DSSE Ed25519 signature.
              </p>
              <div className="flex items-center gap-2">
                <button
                  onClick={handleExportBundle}
                  className="px-3 py-1.5 font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded"
                >
                  Generate Signed Bundle
                </button>
                {exportedBundle && (
                  <button
                    onClick={handleDownloadBundle}
                    className="px-3 py-1.5 font-semibold border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    Download JSON
                  </button>
                )}
              </div>
              {exportedBundle && (
                <div className="p-3 bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-800 rounded font-mono text-[11px] space-y-1">
                  <div>Revision: {exportedBundle.payload.workspaceManifest.revision}</div>
                  <div>Files Hashed: {exportedBundle.payload.workspaceManifest.fileCount}</div>
                  <div>Dependencies: {exportedBundle.payload.lockfileIdentity.packageDependenciesCount} (bun.lock: {exportedBundle.payload.lockfileIdentity.hasBunLock ? 'present' : 'absent'})</div>
                  <div className="break-all">Bundle SHA-256: {exportedBundle.payloadSha256}</div>
                </div>
              )}
            </div>

            {/* Verify Panel */}
            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3 text-xs">
              <div className="font-semibold flex items-center gap-1.5">
                <UploadCloud className="w-4 h-4" />
                <span>Verify Imported Portability Bundle (Zero-Execution)</span>
              </div>
              <textarea
                value={verifyInput}
                onChange={e => setVerifyInput(e.target.value)}
                placeholder="Paste exported JSON portability bundle here to verify Ed25519 DSSE signature and SHA-256 integrity..."
                rows={4}
                className="w-full px-2.5 py-1.5 font-mono text-[11px] bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
              />
              <button
                onClick={handleVerifyBundle}
                disabled={!verifyInput.trim()}
                className="px-3 py-1.5 font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded disabled:opacity-40"
              >
                Verify Cryptographic Integrity
              </button>

              {verifyReport && (
                <div className={`p-3 rounded border text-[11px] font-mono space-y-1 ${verifyReport.valid ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200' : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'}`}>
                  <div className="flex items-center gap-1.5 font-bold">
                    {verifyReport.valid ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                    <span>VERDICT: {verifyReport.valid ? 'AUTHENTIC & INTACT' : 'VERIFICATION FAILED'}</span>
                  </div>
                  <div>DSSE Signature: {verifyReport.signatureValid ? 'VALID' : 'INVALID'} (signer={verifyReport.signerKeyId})</div>
                  <div>Payload SHA-256: {verifyReport.payloadIntegrityValid ? 'MATCH' : 'MISMATCH'}</div>
                  <div>Files: {verifyReport.filesCount} · ADRs: {verifyReport.adrsCount} · Tasks: {verifyReport.tasksCount}</div>
                  {verifyReport.errors?.length > 0 && <div>Errors: {verifyReport.errors.join('; ')}</div>}
                </div>
              )}
            </div>
          </div>

          {/* Evidence Ledger */}
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2 text-xs">
            <div className="font-semibold">Recorded Release &amp; Test Evidence Runs</div>
            {evidence.length === 0 ? (
              <div className="text-neutral-500 py-2">No evidence runs recorded yet.</div>
            ) : (
              <div className="space-y-1.5">
                {evidence.map(ev => (
                  <div key={ev.evidenceId} className="p-2 bg-neutral-50 dark:bg-neutral-800/50 rounded flex items-center justify-between font-mono text-[11px]">
                    <span>{ev.suiteName} ({ev.evidenceId})</span>
                    <span className={ev.passed ? 'text-emerald-600 font-bold' : 'text-rose-600 font-bold'}>
                      {ev.passed ? 'PASSED' : 'FAILED'} · {ev.durationMs}ms
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
