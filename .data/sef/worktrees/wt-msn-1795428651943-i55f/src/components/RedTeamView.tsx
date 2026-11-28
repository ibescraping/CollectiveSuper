import React, { useState, useEffect, useCallback } from 'react';
import {
  Crosshair,
  ShieldAlert,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Lock,
  ExternalLink,
  Copy,
  Check,
  FileCode2,
  Wrench,
  Search,
  MessageSquarePlus
} from 'lucide-react';
import {
  RedTeamAuditReportClient,
  RedTeamFindingClient,
  WorkspaceTab,
  apiAuthFetch
} from '../utils/workspaceApi';

interface RedTeamViewProps {
  isAuthenticated: boolean;
  onFocusAuth: () => void;
  onAuditUpdated?: (report: RedTeamAuditReportClient) => void;
  onNavigateTab: (tab: WorkspaceTab) => void;
}

export const RedTeamView: React.FC<RedTeamViewProps> = ({
  isAuthenticated,
  onFocusAuth,
  onAuditUpdated,
  onNavigateTab
}) => {
  const [report, setReport] = useState<RedTeamAuditReportClient | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'EXPOSED' | 'MITIGATED'>('EXPOSED');
  const [query, setQuery] = useState('');
  const [activeCardTab, setActiveCardTab] = useState<Record<string, 'proof' | 'repro' | 'capability' | 'refs'>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [noteTargetId, setNoteTargetId] = useState<string>('RT-CVE-2026-VITE-FS');
  const [noteInput, setNoteInput] = useState<string>('');
  const [noteBusy, setNoteBusy] = useState(false);

  const loadAudit = useCallback(
    async (fresh = false) => {
      if (!isAuthenticated) return;
      setIsScanning(true);
      setErrorMsg(null);
      try {
        const res = fresh
          ? await apiAuthFetch('/api/sef/red-team/audit/run', { method: 'POST' })
          : await apiAuthFetch('/api/sef/red-team/audit');
        const data = await res.json();
        if (!res.ok) {
          setErrorMsg(data.error || 'Failed to run Red Team self-audit.');
          return;
        }
        setReport(data);
        onAuditUpdated?.(data);
      } catch (err: any) {
        setErrorMsg(err?.message || 'Network error while running Red Team scan.');
      } finally {
        setIsScanning(false);
      }
    },
    [isAuthenticated, onAuditUpdated]
  );

  useEffect(() => {
    loadAudit(false);
  }, [loadAudit]);

  const handleCopySpec = async (f: RedTeamFindingClient) => {
    const specMarkdown = [
      `# ${f.capabilitySpec.capabilityId}: ${f.capabilitySpec.capabilityName}`,
      `- Finding: ${f.id} (${f.severity} / ${f.status})`,
      `- CVEs/CWEs: ${[...f.cveIds, ...f.cweIds].join(', ')}`,
      `- Target Files: ${f.capabilitySpec.targetFiles.join(', ')}`,
      ``,
      `## Live Proof`,
      `${f.liveProof.observedResult}`,
      ``,
      `## Reproduction Architecture`,
      ...f.reproductionSpec.affectedFiles.map(a => `- ${a.file}:${a.line ?? '?'} (${a.symbol}) — \`${a.snippet}\``),
      `Preconditions:`,
      ...f.reproductionSpec.preconditions.map(p => `- ${p}`),
      `Trigger Mechanics:`,
      ...f.reproductionSpec.triggerMechanics.map(t => `- ${t}`),
      `Observable Oracle: ${f.reproductionSpec.observableOracle}`,
      ``,
      `## Required Blue Team Invariants`,
      ...f.capabilitySpec.requiredInvariants.map(inv => `- ${inv}`),
      ``,
      `## Acceptance Test Oracle`,
      `${f.capabilitySpec.acceptanceTestOracle}`
    ].join('\n');

    try {
      await navigator.clipboard.writeText(specMarkdown);
      setCopiedId(f.id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // clipboard blocked fallback
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteInput.trim() || !noteTargetId) return;
    setNoteBusy(true);
    try {
      const res = await apiAuthFetch('/api/sef/red-team/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ findingId: noteTargetId, note: noteInput.trim() })
      });
      if (res.ok) {
        setNoteInput('');
        await loadAudit(false);
      }
    } finally {
      setNoteBusy(false);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-8 text-center space-y-4">
        <Lock className="w-7 h-7 text-rose-600 mx-auto" />
        <div className="text-sm font-semibold">Operator Authentication Required for Red Team CVE Dossier</div>
        <p className="text-xs text-neutral-500 max-w-md mx-auto">
          The Red Team self-audit engine inspects active source files, Vite filesystem rules, containment checks, and server routes directly on this runtime.
        </p>
        <button
          onClick={onFocusAuth}
          className="px-4 py-2 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md"
        >
          Operator Sign-In
        </button>
      </div>
    );
  }

  const findings = (report?.findings || []).filter(f => {
    if (statusFilter === 'EXPOSED' && f.status === 'MITIGATED') return false;
    if (statusFilter === 'MITIGATED' && f.status !== 'MITIGATED') return false;
    if (!query.trim()) return true;
    const q = query.trim().toLowerCase();
    return (
      f.title.toLowerCase().includes(q) ||
      f.id.toLowerCase().includes(q) ||
      f.summary.toLowerCase().includes(q) ||
      f.cveIds.some(c => c.toLowerCase().includes(q)) ||
      f.cweIds.some(c => c.toLowerCase().includes(q)) ||
      f.capabilitySpec.capabilityName.toLowerCase().includes(q)
    );
  });

  const severityBadge = (sev: RedTeamFindingClient['severity']) => {
    if (sev === 'CRITICAL') return 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border-rose-300 dark:border-rose-800';
    if (sev === 'HIGH') return 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-300 dark:border-amber-800';
    if (sev === 'MEDIUM') return 'bg-yellow-100 text-yellow-800 dark:bg-yellow-950/60 dark:text-yellow-300 border-yellow-300 dark:border-yellow-800';
    return 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300 border-neutral-300 dark:border-neutral-700';
  };

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="bg-white dark:bg-neutral-900 border border-rose-200 dark:border-rose-900/60 rounded-lg p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-bold text-neutral-900 dark:text-neutral-100">
            <Crosshair className="w-4 h-4 text-rose-600 dark:text-rose-400" />
            <span>Red Team — Live Bleeding-Edge CVE &amp; Self-Audit Dossier</span>
          </div>
          <p className="text-xs text-neutral-600 dark:text-neutral-400">
            Empirical, non-destructive verification of CVEs, CWEs, and OWASP Agentic Top 10 vectors that currently apply on this build, with architectural reproduction specs ready to encode as capabilities.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            onClick={() => loadAudit(true)}
            disabled={isScanning}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-rose-700 hover:bg-rose-800 text-white rounded-md disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
            <span>{isScanning ? 'Probing Runtime...' : 'Run Live Red Team Probe'}</span>
          </button>
          <button
            onClick={() => onNavigateTab('blue-team')}
            className="px-3 py-1.5 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            View Blue Team Queue
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 rounded-lg text-xs text-rose-800 dark:text-rose-200 font-mono">
          {errorMsg}
        </div>
      )}

      {/* Telemetry Summary */}
      {report && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-3.5">
            <div className="text-[11px] font-medium uppercase tracking-wider text-neutral-500">Confirmed Exposed</div>
            <div className="mt-1.5 text-lg font-bold font-mono text-rose-700 dark:text-rose-400 tabular-nums">
              {report.summary.vulnerableCount} Vulnerable
            </div>
            <div className="text-[11px] font-mono text-neutral-500">
              {report.summary.criticalCount} Critical · {report.summary.highCount} High
            </div>
          </div>

          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-3.5">
            <div className="text-[11px] font-medium uppercase tracking-wider text-neutral-500">Partial Exposure</div>
            <div className="mt-1.5 text-lg font-bold font-mono text-amber-700 dark:text-amber-400 tabular-nums">
              {report.summary.partialCount} Partial
            </div>
            <div className="text-[11px] font-mono text-neutral-500">
              {report.summary.mediumCount} Medium · Header/Boundary gaps
            </div>
          </div>

          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-3.5">
            <div className="text-[11px] font-medium uppercase tracking-wider text-neutral-500">Mitigated CVEs</div>
            <div className="mt-1.5 text-lg font-bold font-mono text-emerald-700 dark:text-emerald-400 tabular-nums">
              {report.summary.mitigatedCount} Baseline Verified
            </div>
            <div className="text-[11px] font-mono text-neutral-500">
              Upstream floors verified live
            </div>
          </div>

          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-3.5">
            <div className="text-[11px] font-medium uppercase tracking-wider text-neutral-500">Target Stack</div>
            <div className="mt-1.5 text-xs font-bold font-mono text-neutral-900 dark:text-neutral-100 truncate">
              vite@{report.targetRuntime.packages.vite} · express@{report.targetRuntime.packages.express}
            </div>
            <div className="text-[11px] font-mono text-neutral-500 truncate">
              ws@{report.targetRuntime.packages.ws} · {report.targetRuntime.nodeVersion}
            </div>
          </div>
        </div>
      )}

      {/* Search & Status Filters */}
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Filter findings by CVE, CWE, file path, or capability name..."
            className="w-full pl-8 pr-3 py-2 text-xs bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-md"
          />
        </div>
        <div className="flex items-center gap-1 p-0.5 bg-neutral-100 dark:bg-neutral-800 rounded-md text-xs shrink-0">
          {[
            { id: 'EXPOSED', label: `Active Exposures (${report ? report.summary.vulnerableCount + report.summary.partialCount : 0})` },
            { id: 'MITIGATED', label: `Mitigated (${report?.summary.mitigatedCount || 0})` },
            { id: 'ALL', label: `All (${report?.summary.totalChecked || 0})` }
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => setStatusFilter(tab.id as any)}
              className={`px-3 py-1.5 rounded ${
                statusFilter === tab.id
                  ? 'bg-white dark:bg-neutral-900 font-semibold text-neutral-900 dark:text-white'
                  : 'text-neutral-500'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Findings List */}
      <div className="space-y-3">
        {findings.length === 0 ? (
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-8 text-center text-xs text-neutral-500">
            No findings match current filter.
          </div>
        ) : (
          findings.map(f => {
            const currentPane = activeCardTab[f.id] || 'proof';
            return (
              <article
                key={f.id}
                className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden"
              >
                {/* Card Header */}
                <div className="p-4 border-b border-neutral-200 dark:border-neutral-800 flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                      <span className={`px-2 py-0.5 border rounded font-bold ${severityBadge(f.severity)}`}>
                        {f.severity}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 font-semibold ${
                          f.status === 'MITIGATED'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : f.status === 'PARTIAL_EXPOSURE'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-rose-700 dark:text-rose-400'
                        }`}
                      >
                        {f.status === 'MITIGATED' ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : f.status === 'PARTIAL_EXPOSURE' ? (
                          <AlertTriangle className="w-3.5 h-3.5" />
                        ) : (
                          <ShieldAlert className="w-3.5 h-3.5" />
                        )}
                        {f.status}
                      </span>
                      <span className="text-neutral-500">{f.id}</span>
                      <span className="text-neutral-400">·</span>
                      <span className="text-neutral-600 dark:text-neutral-400">{f.affectedPackageOrLayer}</span>
                    </div>

                    <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
                      {f.title}
                    </h3>

                    <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                      {f.summary}
                    </p>

                    <div className="flex flex-wrap gap-1.5 pt-1 text-[10px] font-mono text-neutral-600 dark:text-neutral-400">
                      {f.cveIds.map(id => (
                        <span key={id} className="px-1.5 py-0.5 bg-neutral-100 dark:bg-neutral-800 rounded">
                          {id}
                        </span>
                      ))}
                      {f.cweIds.map(id => (
                        <span key={id} className="px-1.5 py-0.5 bg-neutral-100 dark:bg-neutral-800 rounded">
                          {id}
                        </span>
                      ))}
                      {f.owaspRefs.map(id => (
                        <span key={id} className="px-1.5 py-0.5 bg-neutral-100 dark:bg-neutral-800 rounded">
                          {id}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      onClick={() => handleCopySpec(f)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800"
                    >
                      {copiedId === f.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedId === f.id ? 'Copied Spec' : 'Copy Capability Spec'}</span>
                    </button>
                  </div>
                </div>

                {/* Card Sub-navigation */}
                <div className="px-4 bg-neutral-50 dark:bg-neutral-800/40 border-b border-neutral-200 dark:border-neutral-800 flex flex-wrap gap-1 text-xs">
                  {[
                    { id: 'proof', label: 'Live Proof & Evidence' },
                    { id: 'repro', label: 'Reproduction Architecture & Lines' },
                    { id: 'capability', label: `Capability Spec (${f.capabilitySpec.capabilityId})` },
                    { id: 'refs', label: `High-Authority Sources (${f.references.length})` }
                  ].map(pane => (
                    <button
                      key={pane.id}
                      onClick={() => setActiveCardTab(prev => ({ ...prev, [f.id]: pane.id as any }))}
                      className={`px-3 py-2 border-b-2 font-medium transition-colors ${
                        currentPane === pane.id
                          ? 'border-neutral-900 dark:border-neutral-100 text-neutral-900 dark:text-white font-semibold'
                          : 'border-transparent text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
                      }`}
                    >
                      {pane.label}
                    </button>
                  ))}
                </div>

                {/* Pane Body */}
                <div className="p-4 text-xs space-y-3">
                  {currentPane === 'proof' && (
                    <div className="space-y-2">
                      <div className="text-[11px] font-mono text-neutral-500">
                        Verification Method: <span className="text-neutral-800 dark:text-neutral-200">{f.liveProof.method}</span> · Verified {new Date(f.liveProof.measuredAt).toLocaleString()}
                      </div>
                      <div className="p-3 bg-neutral-950 text-neutral-100 font-mono text-[11px] rounded border border-neutral-800 overflow-x-auto">
                        <div className="text-emerald-400 font-semibold mb-1">Observed Empirical Result:</div>
                        <div>{f.liveProof.observedResult}</div>
                        <pre className="mt-2 pt-2 border-t border-neutral-800 text-neutral-400">
                          {JSON.stringify(f.liveProof.evidenceDetails, null, 2)}
                        </pre>
                      </div>
                    </div>
                  )}

                  {currentPane === 'repro' && (
                    <div className="space-y-3">
                      <div>
                        <div className="font-semibold text-neutral-900 dark:text-neutral-100 mb-1.5 flex items-center gap-1.5">
                          <FileCode2 className="w-3.5 h-3.5" />
                          <span>Exact Affected Code Coordinates</span>
                        </div>
                        <div className="space-y-1.5 font-mono text-[11px]">
                          {f.reproductionSpec.affectedFiles.map((af, idx) => (
                            <div key={idx} className="p-2 bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200 dark:border-neutral-800 rounded">
                              <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                                {af.file}:{af.line ?? '?'} <span className="text-neutral-500">({af.symbol})</span>
                              </div>
                              <div className="text-neutral-600 dark:text-neutral-400 truncate mt-0.5">{af.snippet}</div>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <div className="font-semibold text-neutral-900 dark:text-neutral-100">Preconditions</div>
                          <ul className="list-disc pl-4 space-y-1 text-neutral-600 dark:text-neutral-400">
                            {f.reproductionSpec.preconditions.map((p, i) => <li key={i}>{p}</li>)}
                          </ul>
                        </div>
                        <div className="space-y-1">
                          <div className="font-semibold text-neutral-900 dark:text-neutral-100">Architectural Trigger Mechanics</div>
                          <ul className="list-disc pl-4 space-y-1 text-neutral-600 dark:text-neutral-400">
                            {f.reproductionSpec.triggerMechanics.map((t, i) => <li key={i}>{t}</li>)}
                          </ul>
                        </div>
                      </div>

                      <div className="p-2.5 bg-neutral-100 dark:bg-neutral-800/70 rounded font-mono text-[11px]">
                        <span className="font-semibold">Observable Verification Oracle:</span> {f.reproductionSpec.observableOracle}
                      </div>
                    </div>
                  )}

                  {currentPane === 'capability' && (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-semibold text-neutral-900 dark:text-neutral-100 flex items-center gap-1.5">
                          <Wrench className="w-3.5 h-3.5" />
                          <span>{f.capabilitySpec.capabilityId} — {f.capabilitySpec.capabilityName}</span>
                        </div>
                        <span className="px-2 py-0.5 font-mono text-[10px] font-semibold bg-neutral-100 dark:bg-neutral-800 rounded">
                          Priority {f.capabilitySpec.priority} · Target Files: {f.capabilitySpec.targetFiles.join(', ')}
                        </span>
                      </div>

                      <div className="space-y-1">
                        <div className="font-semibold text-neutral-800 dark:text-neutral-200">Required Engineering Invariants</div>
                        <ul className="list-disc pl-4 space-y-1 text-neutral-600 dark:text-neutral-400">
                          {f.capabilitySpec.requiredInvariants.map((inv, i) => <li key={i}>{inv}</li>)}
                        </ul>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {f.capabilitySpec.blueTeamPrimitives.map(p => (
                          <span key={p} className="px-2 py-0.5 text-[11px] font-mono bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded">
                            {p}
                          </span>
                        ))}
                      </div>

                      <div className="p-2.5 bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200 dark:border-neutral-700 rounded font-mono text-[11px]">
                        <span className="font-semibold">Acceptance Regression Oracle:</span> {f.capabilitySpec.acceptanceTestOracle}
                      </div>
                    </div>
                  )}

                  {currentPane === 'refs' && (
                    <div className="space-y-2">
                      {f.references.map((ref, i) => (
                        <a
                          key={i}
                          href={ref.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-between gap-2 p-2.5 bg-neutral-50 dark:bg-neutral-800/40 border border-neutral-200 dark:border-neutral-800 rounded hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors"
                        >
                          <div>
                            <div className="font-semibold text-neutral-900 dark:text-neutral-100">{ref.title}</div>
                            <div className="text-[11px] font-mono text-neutral-500">{ref.authority} · {ref.url}</div>
                          </div>
                          <ExternalLink className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              </article>
            );
          })
        )}
      </div>

      {/* Operator Red Team Annotation Ledger */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-neutral-900 dark:text-neutral-100">
          <MessageSquarePlus className="w-4 h-4" />
          <span>Red Team Field Notes Ledger (SQLite Persisted)</span>
        </div>
        <form onSubmit={handleAddNote} className="flex flex-col sm:flex-row gap-2">
          <select
            value={noteTargetId}
            onChange={e => setNoteTargetId(e.target.value)}
            className="px-2.5 py-2 text-xs font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md"
          >
            {(report?.findings || []).map(f => (
              <option key={f.id} value={f.id}>
                {f.id}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={noteInput}
            onChange={e => setNoteInput(e.target.value)}
            placeholder="Record operator reproduction observations or capability priorities..."
            className="flex-1 px-3 py-2 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md"
          />
          <button
            type="submit"
            disabled={noteBusy || !noteInput.trim()}
            className="px-3.5 py-2 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md disabled:opacity-40"
          >
            Save Note
          </button>
        </form>

        {report && report.notes.length > 0 && (
          <div className="divide-y divide-neutral-200 dark:divide-neutral-800 text-xs font-mono">
            {report.notes.slice(0, 10).map(n => (
              <div key={n.noteId} className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                <div>
                  <span className="font-semibold text-rose-700 dark:text-rose-400">[{n.findingId}]</span>{' '}
                  <span className="text-neutral-800 dark:text-neutral-200">{n.note}</span>
                </div>
                <span className="text-[10px] text-neutral-500">
                  {n.author} · {new Date(n.createdAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
