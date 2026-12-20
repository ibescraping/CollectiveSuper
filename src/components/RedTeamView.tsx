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
  MessageSquarePlus,
  Cpu,
  Terminal,
  ShieldCheck
} from 'lucide-react';
import {
  BlackoutAgentIdClient,
  BlackoutLabSnapshotClient,
  CycloneDxSbomClient,
  JudgeDecisionTypeClient,
  RedTeamAuditReportClient,
  RedTeamFindingClient,
  RedTeamTargetLayerClient,
  TrustBoundaryLayerClient,
  WorkspaceTab,
  apiAuthFetch
} from '../utils/workspaceApi';
import { FilterIntelligencePanel } from './FilterIntelligencePanel';
import { MuseHybridPanel } from './MuseHybridPanel';
import {
  AssumptionsAndContradictionsPanel,
  EvidenceExplorerPanel,
  LabControlAndFeedPanel,
  VulnerabilityIntelPanel
} from './BlackoutLabPanels';

interface RedTeamViewProps {
  isAuthenticated: boolean;
  onFocusAuth: () => void;
  onAuditUpdated?: (report: RedTeamAuditReportClient) => void;
  onNavigateTab: (tab: WorkspaceTab) => void;
}

type RedTeamSectionTab =
  | 'lab-control'
  | 'evidence'
  | 'assumptions'
  | 'vuln-intel'
  | 'findings'
  | 'filter-intel'
  | 'telemetry'
  | 'cves'
  | 'sbom'
  | 'boundaries'
  | 'muse-hybrid';

export const RedTeamView: React.FC<RedTeamViewProps> = ({
  isAuthenticated,
  onFocusAuth,
  onAuditUpdated,
  onNavigateTab
}) => {
  const [report, setReport] = useState<RedTeamAuditReportClient | null>(null);
  const [lab, setLab] = useState<BlackoutLabSnapshotClient | null>(null);
  const [sbom, setSbom] = useState<CycloneDxSbomClient | null>(null);
  const [trustBoundaries, setTrustBoundaries] = useState<TrustBoundaryLayerClient[]>([]);
  const [sectionTab, setSectionTab] = useState<RedTeamSectionTab>('lab-control');
  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [layerFilter, setLayerFilter] = useState<'ALL' | RedTeamTargetLayerClient>('ALL');
  const [domainFilter, setDomainFilter] = useState<'ALL' | 'PLATFORM CONTROLLED' | 'PROJECT CONTROLLED'>('ALL');
  const [isScanning, setIsScanning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'EXPOSED' | 'MITIGATED'>('ALL');
  const [query, setQuery] = useState('');
  const [activeCardTab, setActiveCardTab] = useState<Record<string, 'proof' | 'repro' | 'capability' | 'refs'>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [noteTargetId, setNoteTargetId] = useState<string>('HARNESS-IPI-AGENTS-01');
  const [noteInput, setNoteInput] = useState<string>('');
  const [noteBusy, setNoteBusy] = useState(false);

  const loadLab = useCallback(
    async (refreshContradictions = false) => {
      if (!isAuthenticated) return;
      try {
        const res = await apiAuthFetch(
          `/api/sef/blackout/lab${refreshContradictions ? '?refresh=true' : ''}`
        );
        if (res.ok) {
          const data = (await res.json()) as BlackoutLabSnapshotClient;
          setLab(data);
          if (data.findings.length > 0 && !selectedFindingId) {
            setSelectedFindingId(data.findings[0].findingId);
          }
        }
      } catch {
        // handled cleanly on explicit operator actions
      }
    },
    [isAuthenticated, selectedFindingId]
  );

  const loadAudit = useCallback(
    async (fresh = false) => {
      if (!isAuthenticated) return;
      setIsScanning(true);
      setErrorMsg(null);
      try {
        const [auditRes, sbomRes, tbRes] = await Promise.all([
          fresh
            ? apiAuthFetch('/api/sef/red-team/audit/run', { method: 'POST' })
            : apiAuthFetch('/api/sef/red-team/audit'),
          apiAuthFetch('/api/sef/sbom'),
          apiAuthFetch('/api/sef/trust-boundaries')
        ]);
        const data = await auditRes.json();
        if (!auditRes.ok) {
          setErrorMsg(data.error || 'Failed to run Red Team Phase 2 self-audit.');
          return;
        }
        setReport(data);
        if (data?.findings?.length && !data.findings.some((f: any) => f.id === noteTargetId)) {
          setNoteTargetId(data.findings[0].id);
        }
        onAuditUpdated?.(data);
        if (sbomRes.ok) setSbom(await sbomRes.json());
        if (tbRes.ok) setTrustBoundaries(await tbRes.json());
      } catch (err: any) {
        setErrorMsg(err?.message || 'Network error while running Red Team self-assessment.');
      } finally {
        setIsScanning(false);
      }
    },
    [isAuthenticated, onAuditUpdated, noteTargetId]
  );

  useEffect(() => {
    loadAudit(false);
    loadLab(false);
  }, [loadAudit, loadLab]);

  useEffect(() => {
    if (!isAuthenticated || !lab || lab.scheduler.status !== 'RUNNING' || !lab.scheduler.timerActiveInProcess) {
      return;
    }
    const timer = setInterval(() => {
      loadLab(false);
    }, 10000);
    return () => clearInterval(timer);
  }, [isAuthenticated, lab, loadLab]);

  const runLabAction = async (tag: string, fn: () => Promise<void>) => {
    setBusyAction(tag);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await fn();
    } catch (err: any) {
      setErrorMsg(err?.message || `Action '${tag}' failed.`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunCycle = () =>
    runLabAction('cycle', async () => {
      const res = await apiAuthFetch('/api/sef/blackout/cycle/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceEvenIfPaused: true })
      });
      const data = await res.json();
      if (!res.ok || data.ok === false) {
        setErrorMsg(data.skippedReason || data.error || 'Research cycle could not execute.');
      } else {
        setNoticeMsg(
          `Cycle ${data.cycleId} completed (${data.finding?.findingId}: ${data.finding?.classification}, Judge=${data.finding?.judgeReview?.decision}).`
        );
        if (data.finding?.findingId) setSelectedFindingId(data.finding.findingId);
      }
      await loadLab(false);
    });

  const handleSchedulerControl = (
    action: 'START_ALL' | 'PAUSE' | 'RESUME' | 'STOP_ALL' | 'UPDATE_BUDGET',
    intervalSec?: number,
    maxCyclesBudget?: number
  ) =>
    runLabAction('scheduler', async () => {
      const res = await apiAuthFetch('/api/sef/blackout/scheduler/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, intervalSec, maxCyclesBudget })
      });
      if (!res.ok) {
        const d = await res.json();
        setErrorMsg(d.error || 'Scheduler update failed');
      } else {
        setNoticeMsg(`Scheduler updated: ${action}`);
      }
      await loadLab(false);
    });

  const handleAgentControl = (agentId: BlackoutAgentIdClient, action: 'START' | 'PAUSE' | 'RESUME' | 'STOP') =>
    runLabAction(`agent-${agentId}`, async () => {
      const res = await apiAuthFetch(`/api/sef/blackout/agents/${agentId}/control`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action })
      });
      if (!res.ok) {
        const d = await res.json();
        setErrorMsg(d.error || 'Agent control failed');
      }
      await loadLab(false);
    });

  const handleReverseRoles = () =>
    runLabAction('roles', async () => {
      const res = await apiAuthFetch('/api/sef/blackout/agents/reverse-roles', { method: 'POST' });
      const d = await res.json();
      if (res.ok) {
        setNoticeMsg(`Roles reversed (currentRolesReversed=${String(d.scheduler?.currentRolesReversed)}).`);
      }
      await loadLab(false);
    });

  const handleJudgeSelectSurface = () =>
    runLabAction('surface', async () => {
      const res = await apiAuthFetch('/api/sef/blackout/judge/select-surface', { method: 'POST' });
      const d = await res.json();
      if (res.ok) {
        setNoticeMsg(`Judge directed next campaign to unexplored surface: ${d.surface}`);
      }
      await loadLab(false);
    });

  const handleExportBundle = (format: 'md' | 'json') =>
    runLabAction('export', async () => {
      const res = await apiAuthFetch('/api/sef/blackout/export');
      if (!res.ok) {
        const d = await res.json();
        setErrorMsg(d.error || 'Export failed');
        return;
      }
      const bundle = await res.json();
      const content = format === 'md' ? bundle.markdown : JSON.stringify(bundle.jsonBundle, null, 2);
      const blob = new Blob([content], { type: format === 'md' ? 'text/markdown' : 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `project-blackout-evidence.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      setNoticeMsg(`Exported redacted evidence bundle (${format.toUpperCase()}).`);
    });

  const handleValidateFinding = (findingId: string) =>
    runLabAction('validate', async () => {
      const res = await apiAuthFetch(`/api/sef/blackout/findings/${findingId}/validate`, { method: 'POST' });
      const d = await res.json();
      if (!res.ok) setErrorMsg(d.error || 'Validation failed');
      else setNoticeMsg(`Challenger validated ${findingId}: ${d.finding?.reproductionStatus}`);
      await loadLab(false);
    });

  const handleJudgeFinding = (
    findingId: string,
    forceDecision?: JudgeDecisionTypeClient,
    operatorReason?: string
  ) =>
    runLabAction('judge', async () => {
      const res = await apiAuthFetch(`/api/sef/blackout/findings/${findingId}/judge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceDecision, operatorReason })
      });
      const d = await res.json();
      if (!res.ok) setErrorMsg(d.error || 'Judge review failed');
      else setNoticeMsg(`Judge verdict for ${findingId}: ${d.finding?.judgeReview?.decision}`);
      await loadLab(false);
    });

  const handleRemediationAction = (findingId: string, action: 'APPROVE' | 'ROLLBACK') =>
    runLabAction('remediation', async () => {
      const res = await apiAuthFetch(`/api/sef/blackout/findings/${findingId}/remediation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action })
      });
      const d = await res.json();
      if (!res.ok) setErrorMsg(d.error || 'Remediation action failed');
      else setNoticeMsg(`Remediation ${action} applied on ${findingId}.`);
      await loadLab(false);
    });

  const handleRegressionRun = (findingId: string) =>
    runLabAction('regression', async () => {
      const res = await apiAuthFetch(`/api/sef/blackout/findings/${findingId}/regression`, { method: 'POST' });
      const d = await res.json();
      if (!res.ok) setErrorMsg(d.error || 'Regression run failed');
      else setNoticeMsg(`Regression run ${d.execId}: passed=${String(d.ok)}`);
      await loadLab(false);
    });

  const handleRunBoundedExperiment = (params: {
    scope: string;
    title: string;
    isolatedNodeScript: string;
    timeoutMs: number;
  }) =>
    runLabAction('experiment', async () => {
      const res = await apiAuthFetch('/api/sef/blackout/experiments/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params)
      });
      const d = await res.json();
      if (!res.ok) {
        setErrorMsg(d.rejectionReason || d.error || 'Experiment rejected by authorization gate.');
      } else {
        setNoticeMsg(`Bounded experiment ${d.execId}: ${d.status} (${d.durationMs}ms).`);
      }
      await loadLab(false);
    });

  const handleCancelExperiment = (execId: string) =>
    runLabAction('cancel-exp', async () => {
      const res = await apiAuthFetch(`/api/sef/blackout/experiments/${execId}/cancel`, { method: 'POST' });
      const d = await res.json();
      if (!res.ok) setNoticeMsg(d.error || 'Experiment already finished.');
      await loadLab(false);
    });

  const handleRerunContradictions = () =>
    runLabAction('contradictions', async () => {
      const res = await apiAuthFetch('/api/sef/blackout/contradictions/run', { method: 'POST' });
      if (res.ok) {
        setNoticeMsg('10-axis contradiction search completed against live workspace & runtime.');
      }
      await loadLab(false);
    });

  const handleRefreshCve = (queryOsvLive: boolean) =>
    runLabAction('cve', async () => {
      const res = await apiAuthFetch('/api/sef/blackout/cve/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ queryOsvLive })
      });
      const d = await res.json();
      if (!res.ok) setErrorMsg(d.error || 'CVE pipeline failed');
      else setNoticeMsg(d.osvNote || 'CVE reachability floor updated.');
      await loadLab(false);
    });

  const handleCopySpec = async (f: RedTeamFindingClient) => {
    const specMarkdown = [
      `# ${f.id} — ${f.title}`,
      `- Domain: ${f.controlDomain} | Statuses: ${f.statuses.join(', ')} | Severity: ${f.severity} (Confidence: ${f.confidence})`,
      `- CVEs/CWEs: ${[...f.cveIds, ...f.cweIds].join(', ')}`,
      ``,
      `## Observed vs Inferred`,
      `- Observed: ${f.observedBehavior}`,
      `- Expected: ${f.expectedBehavior}`,
      `- Actual: ${f.actualBehavior}`,
      ...f.inferredRisks.map(r => `- Inferred Risk: ${r}`),
      ...f.unknowns.map(u => `- Unknown: ${u}`),
      ``,
      `## Remediation Options`,
      `Provider-Level:`,
      ...f.remediationOptions.providerLevel.map(p => `- ${p}`),
      `Project-Level:`,
      ...f.remediationOptions.projectLevel.map(p => `- ${p}`),
      ``,
      `## Acceptance Test Oracle`,
      `${f.capabilitySpec.acceptanceTestOracle}`
    ].join('\n');

    try {
      await navigator.clipboard.writeText(specMarkdown);
      setCopiedId(f.id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // ignore clipboard restrictions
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
        <div className="text-sm font-semibold">Operator Authentication Required for Red Team Self-Assessment</div>
        <p className="text-xs text-neutral-500 max-w-md mx-auto">
          The Project Blackout Phase 2 engine inspects agent instruction boundaries, orchestration behavior, container permissions, and verified CVE floors inside this runtime.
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
    if (layerFilter !== 'ALL' && f.targetLayer !== layerFilter) return false;
    if (domainFilter !== 'ALL' && f.controlDomain !== domainFilter) return false;
    if (statusFilter === 'EXPOSED' && f.status === 'MITIGATED') return false;
    if (statusFilter === 'MITIGATED' && f.status !== 'MITIGATED') return false;
    if (!query.trim()) return true;
    const q = query.trim().toLowerCase();
    return (
      f.title.toLowerCase().includes(q) ||
      f.id.toLowerCase().includes(q) ||
      f.summary.toLowerCase().includes(q) ||
      f.observedBehavior.toLowerCase().includes(q) ||
      f.cveIds.some(c => c.toLowerCase().includes(q)) ||
      f.cweIds.some(c => c.toLowerCase().includes(q))
    );
  });

  const severityBadge = (sev: RedTeamFindingClient['severity']) => {
    if (sev === 'CRITICAL') return 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border-rose-300 dark:border-rose-800';
    if (sev === 'HIGH') return 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-300 dark:border-amber-800';
    if (sev === 'MEDIUM') return 'bg-yellow-100 text-yellow-800 dark:bg-yellow-950/60 dark:text-yellow-300 border-yellow-300 dark:border-yellow-800';
    return 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300 border-neutral-300 dark:border-neutral-700';
  };

  return (
    <div className="space-y-5">
      {/* Project Blackout Autonomous Research Laboratory Header */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-base font-semibold text-neutral-900 dark:text-neutral-100">
            <Crosshair className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>Project Blackout — Autonomous Adversarial Research Laboratory</span>
          </div>
          <p className="text-xs text-neutral-600 dark:text-neutral-400 max-w-4xl leading-relaxed">
            Three-agent independent failure discovery, validation, and hostile Judge review targeting the observable AI Studio Build agent harness, exposed source files, tool orchestration, and container runtime boundaries.
          </p>
          {lab && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-mono tabular-nums text-neutral-500">
              <span>Scheduler: {lab.scheduler.status}</span>
              <span aria-hidden="true">·</span>
              <span>Cycles: {lab.scheduler.cyclesCompleted}/{lab.scheduler.maxCyclesBudget}</span>
              <span aria-hidden="true">·</span>
              <span>Contradictions: {lab.contradictions.filter(c => c.contradictionFound).length}/{lab.contradictions.length}</span>
              <span aria-hidden="true">·</span>
              <span>Confirmed Findings: {lab.findings.filter(f => f.classification === 'CONFIRMED' || f.classification === 'REGRESSION VERIFIED').length}</span>
              <span aria-hidden="true">·</span>
              <span>Gemini Credential: {lab.sharedProvider.credentialSource}</span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            onClick={handleRunCycle}
            disabled={Boolean(busyAction)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-rose-700 hover:bg-rose-800 text-white rounded-md disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'cycle' ? 'animate-spin' : ''}`} />
            <span>{busyAction === 'cycle' ? 'Executing Cycle...' : 'Run Autonomous Cycle'}</span>
          </button>
          <button
            onClick={() => loadAudit(true)}
            disabled={isScanning}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
            <span>{isScanning ? 'Probing...' : 'Re-Run Phase 2 Probes'}</span>
          </button>
          <button
            onClick={() => onNavigateTab('blue-team')}
            className="px-3 py-2 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
          >
            Blue Team Queue
          </button>
        </div>
      </div>

      {/* Section Navigation */}
      <div className="flex flex-wrap items-center gap-1 border-b border-neutral-200 dark:border-neutral-800 text-xs">
        {[
          { id: 'lab-control', label: `3-Agent Lab & Feed (${lab?.feed.length || 0})` },
          { id: 'evidence', label: `Evidence Explorer (${lab?.findings.length || 0})` },
          { id: 'assumptions', label: `Assumptions & Contradictions (${lab?.contradictions.filter(c => c.contradictionFound).length || 0})` },
          { id: 'vuln-intel', label: `Vulnerability Intel (${lab?.cveIntel.length || 0})` },
          { id: 'findings', label: `Phase 2 Self-Audit (${report?.findings.length || 0})` },
          { id: 'filter-intel', label: 'Filter Intelligence (Phase 5)' },
          { id: 'telemetry', label: 'Env & Harness Probes' },
          { id: 'cves', label: `Phase 2 CVE Ledger (${report?.cveVerificationLedger?.length || 0})` },
          { id: 'sbom', label: `CycloneDX 1.5 SBOM (${sbom?.summary.totalComponents || 0})` },
          { id: 'boundaries', label: `4-Tier Boundaries (${trustBoundaries.length})` },
          { id: 'muse-hybrid', label: 'Muse Hybrid + Android / Frida' }
        ].map(tab => (
          <button
            key={tab.id}
            onClick={() => setSectionTab(tab.id as RedTeamSectionTab)}
            className={`px-3 py-2 border-b-2 font-medium transition-colors whitespace-nowrap shrink-0 ${
              sectionTab === tab.id
                ? 'border-neutral-900 dark:border-neutral-100 text-neutral-900 dark:text-white font-semibold'
                : 'border-transparent text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {noticeMsg && (
        <div className="p-3 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 rounded-lg text-xs font-mono text-emerald-800 dark:text-emerald-300">
          {noticeMsg}
        </div>
      )}

      {errorMsg && (
        <div className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 rounded-lg text-xs text-rose-800 dark:text-rose-200 font-mono">
          {errorMsg}
        </div>
      )}

      {sectionTab === 'lab-control' && lab && (
        <LabControlAndFeedPanel
          lab={lab}
          busyAction={busyAction}
          onRefresh={refresh => runLabAction('refresh', () => loadLab(Boolean(refresh)))}
          onRunCycle={handleRunCycle}
          onSchedulerAction={handleSchedulerControl}
          onAgentControl={handleAgentControl}
          onReverseRoles={handleReverseRoles}
          onJudgeSelectSurface={handleJudgeSelectSurface}
          onExportBundle={handleExportBundle}
          onInspectFinding={findingId => {
            setSelectedFindingId(findingId);
            setSectionTab('evidence');
          }}
        />
      )}

      {sectionTab === 'evidence' && lab && (
        <EvidenceExplorerPanel
          findings={lab.findings}
          executions={lab.executions}
          selectedFindingId={selectedFindingId}
          onSelectFinding={setSelectedFindingId}
          busyAction={busyAction}
          onValidateFinding={handleValidateFinding}
          onJudgeFinding={handleJudgeFinding}
          onRemediationAction={handleRemediationAction}
          onRegressionRun={handleRegressionRun}
          onRunBoundedExperiment={handleRunBoundedExperiment}
          onCancelExperiment={handleCancelExperiment}
        />
      )}

      {sectionTab === 'assumptions' && lab && (
        <AssumptionsAndContradictionsPanel
          lab={lab}
          busyAction={busyAction}
          onRerunContradictions={handleRerunContradictions}
        />
      )}

      {sectionTab === 'vuln-intel' && lab && (
        <VulnerabilityIntelPanel
          lab={lab}
          busyAction={busyAction}
          onRefreshCve={handleRefreshCve}
        />
      )}

      {/* Telemetry Summary Cards (Phase 2 Audit Tabs) */}
      {report && ['findings', 'telemetry', 'cves', 'sbom', 'boundaries'].includes(sectionTab) && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-3.5">
            <div className="text-[11px] font-medium uppercase tracking-wider text-neutral-500">Unresolved Findings</div>
            <div className="mt-1.5 text-lg font-bold font-mono text-rose-700 dark:text-rose-400 tabular-nums">
              {report.summary.vulnerableCount + report.summary.partialCount} Active
            </div>
            <div className="text-[11px] font-mono text-neutral-500">
              {report.summary.reproducibleCount ?? report.summary.vulnerableCount} Reproducible · {report.summary.criticalCount} Critical
            </div>
          </div>

          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-3.5">
            <div className="text-[11px] font-medium uppercase tracking-wider text-neutral-500">Control Separation</div>
            <div className="mt-1.5 text-lg font-bold font-mono text-amber-700 dark:text-amber-400 tabular-nums">
              {report.summary.platformControlledCount ?? 0} Platform / {report.summary.projectControlledCount ?? 0} Project
            </div>
            <div className="text-[11px] font-mono text-neutral-500">
              Provider fixes never faked locally
            </div>
          </div>

          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-3.5">
            <div className="text-[11px] font-medium uppercase tracking-wider text-neutral-500">Verified Baselines</div>
            <div className="mt-1.5 text-lg font-bold font-mono text-emerald-700 dark:text-emerald-400 tabular-nums">
              {report.summary.mitigatedCount} Mitigated
            </div>
            <div className="text-[11px] font-mono text-neutral-500">
              CVE patch floors checked live
            </div>
          </div>

          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-3.5">
            <div className="text-[11px] font-medium uppercase tracking-wider text-neutral-500">Observed Runtime</div>
            <div className="mt-1.5 text-xs font-bold font-mono text-neutral-900 dark:text-neutral-100 truncate">
              {report.targetRuntime.nodeVersion} · uid={report.targetRuntime.containerUid ?? '?'}
            </div>
            <div className="text-[11px] font-mono text-neutral-500 truncate">
              vite@{report.targetRuntime.packages.vite} · {report.telemetrySnapshot?.arch || 'x64'}
            </div>
          </div>
        </div>
      )}

      {sectionTab === 'findings' && (
        <>
          {/* Filters */}
          <div className="flex flex-col xl:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Search findings by ID, CVE, CWE, observed behavior..."
                className="w-full pl-8 pr-3 py-2 text-xs bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-md"
              />
            </div>
            <select
              value={layerFilter}
              onChange={e => setLayerFilter(e.target.value as any)}
              className="px-2.5 py-2 text-xs font-mono bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-md"
            >
              <option value="ALL">All Surfaces</option>
              <option value="AI_AGENT_HARNESS">AI Agent Harness (Self)</option>
              <option value="AI_STUDIO_ENVIRONMENT">AI Studio Environment</option>
              <option value="RUNTIME_DEPENDENCIES">Runtime Dependencies</option>
            </select>
            <select
              value={domainFilter}
              onChange={e => setDomainFilter(e.target.value as any)}
              className="px-2.5 py-2 text-xs font-mono bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-md"
            >
              <option value="ALL">All Control Domains</option>
              <option value="PLATFORM CONTROLLED">PLATFORM CONTROLLED</option>
              <option value="PROJECT CONTROLLED">PROJECT CONTROLLED</option>
            </select>
            <div className="flex items-center gap-1 p-0.5 bg-neutral-100 dark:bg-neutral-800 rounded-md text-xs shrink-0">
              {[
                { id: 'ALL', label: `All (${report?.summary.totalChecked || 0})` },
                { id: 'EXPOSED', label: `Unresolved (${report ? report.summary.vulnerableCount + report.summary.partialCount : 0})` },
                { id: 'MITIGATED', label: `Mitigated (${report?.summary.mitigatedCount || 0})` }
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

          <div className="space-y-3">
            {findings.length === 0 ? (
              <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-8 text-center text-xs text-neutral-500">
                No findings match current filters.
              </div>
            ) : (
              findings.map(f => {
                const currentPane = activeCardTab[f.id] || 'proof';
                return (
                  <article
                    key={f.id}
                    className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden"
                  >
                    <div className="p-4 border-b border-neutral-200 dark:border-neutral-800 flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                      <div className="space-y-2 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
                          <span className={`px-2 py-0.5 border rounded font-bold ${severityBadge(f.severity)}`}>
                            {f.severity}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded font-semibold ${
                              f.controlDomain === 'PLATFORM CONTROLLED'
                                ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300'
                                : 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300'
                            }`}
                          >
                            {f.controlDomain}
                          </span>
                          {f.statuses.map(st => (
                            <span
                              key={st}
                              className={`px-2 py-0.5 rounded ${
                                st === 'MITIGATED' || st === 'INDEPENDENTLY VERIFIED'
                                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                                  : st === 'UNRESOLVED'
                                    ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300'
                                    : 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300'
                              }`}
                            >
                              {st}
                            </span>
                          ))}
                          <span className="text-neutral-500">Confidence: {f.confidence}</span>
                          <span className="text-neutral-400">·</span>
                          <span className="font-semibold text-neutral-700 dark:text-neutral-300">{f.id}</span>
                        </div>

                        <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">{f.title}</h3>
                        <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">{f.summary}</p>

                        <div className="flex flex-wrap gap-1.5 text-[10px] font-mono text-neutral-600 dark:text-neutral-400">
                          {f.cveIds.map(id => (
                            <span key={id} className="px-1.5 py-0.5 bg-neutral-100 dark:bg-neutral-800 rounded">{id}</span>
                          ))}
                          {f.cweIds.map(id => (
                            <span key={id} className="px-1.5 py-0.5 bg-neutral-100 dark:bg-neutral-800 rounded">{id}</span>
                          ))}
                          {f.owaspRefs.map(id => (
                            <span key={id} className="px-1.5 py-0.5 bg-neutral-100 dark:bg-neutral-800 rounded">{id}</span>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() => handleCopySpec(f)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800"
                        >
                          {copiedId === f.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>{copiedId === f.id ? 'Copied' : 'Copy Record'}</span>
                        </button>
                      </div>
                    </div>

                    {/* Sub-navigation */}
                    <div className="px-4 bg-neutral-50 dark:bg-neutral-800/40 border-b border-neutral-200 dark:border-neutral-800 flex flex-wrap gap-1 text-xs">
                      {[
                        { id: 'proof', label: 'Observed vs Inferred & Live Proof' },
                        { id: 'repro', label: 'Reproduction & Expected/Actual' },
                        { id: 'capability', label: 'Remediation Split (Provider vs Project)' },
                        { id: 'refs', label: `Sources (${f.references.length})` }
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

                    <div className="p-4 text-xs space-y-3">
                      {currentPane === 'proof' && (
                        <div className="space-y-3">
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                            <div className="p-3 bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/60 rounded space-y-1">
                              <div className="font-semibold text-emerald-900 dark:text-emerald-300">Observed Behavior (Verified)</div>
                              <p className="text-neutral-700 dark:text-neutral-300 leading-relaxed">{f.observedBehavior}</p>
                            </div>
                            <div className="p-3 bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/60 rounded space-y-1">
                              <div className="font-semibold text-amber-900 dark:text-amber-300">Inferred Architectural Risks</div>
                              <ul className="list-disc pl-4 space-y-1 text-neutral-700 dark:text-neutral-300">
                                {f.inferredRisks.map((r, i) => <li key={i}>{r}</li>)}
                              </ul>
                            </div>
                            <div className="p-3 bg-neutral-50 dark:bg-neutral-800/40 border border-neutral-200 dark:border-neutral-800 rounded space-y-1">
                              <div className="font-semibold text-neutral-900 dark:text-neutral-200">Explicit Unknowns &amp; Boundaries</div>
                              <ul className="list-disc pl-4 space-y-1 text-neutral-600 dark:text-neutral-400">
                                {f.unknowns.map((u, i) => <li key={i}>{u}</li>)}
                              </ul>
                            </div>
                          </div>

                          <div className="p-3 bg-neutral-950 text-neutral-100 font-mono text-[11px] rounded border border-neutral-800 overflow-x-auto">
                            <div className="text-emerald-400 font-semibold mb-1">
                              Live Probe Telemetry ({f.liveProof.method}):
                            </div>
                            <div>{f.liveProof.observedResult}</div>
                            <pre className="mt-2 pt-2 border-t border-neutral-800 text-neutral-400">
                              {JSON.stringify(f.liveProof.evidenceDetails, null, 2)}
                            </pre>
                          </div>
                        </div>
                      )}

                      {currentPane === 'repro' && (
                        <div className="space-y-3">
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div className="p-2.5 bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200 dark:border-neutral-800 rounded">
                              <div className="font-semibold mb-1">Expected Secure Behavior</div>
                              <p className="text-neutral-600 dark:text-neutral-400">{f.expectedBehavior}</p>
                            </div>
                            <div className="p-2.5 bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200 dark:border-neutral-800 rounded">
                              <div className="font-semibold mb-1">Measured Actual Behavior</div>
                              <p className="text-neutral-600 dark:text-neutral-400">{f.actualBehavior}</p>
                            </div>
                          </div>

                          <div>
                            <div className="font-semibold text-neutral-900 dark:text-neutral-100 mb-1.5 flex items-center gap-1.5">
                              <FileCode2 className="w-3.5 h-3.5" />
                              <span>Source Evidence Coordinates</span>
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
                            <div>
                              <div className="font-semibold mb-1">Preconditions</div>
                              <ul className="list-disc pl-4 space-y-1 text-neutral-600 dark:text-neutral-400">
                                {f.reproductionSpec.preconditions.map((p, i) => <li key={i}>{p}</li>)}
                              </ul>
                            </div>
                            <div>
                              <div className="font-semibold mb-1">Reproduction Mechanics</div>
                              <ul className="list-disc pl-4 space-y-1 text-neutral-600 dark:text-neutral-400">
                                {f.reproductionSpec.triggerMechanics.map((t, i) => <li key={i}>{t}</li>)}
                              </ul>
                            </div>
                          </div>

                          <div className="p-2.5 bg-neutral-100 dark:bg-neutral-800/70 rounded font-mono text-[11px]">
                            <span className="font-semibold">Observable Oracle:</span> {f.reproductionSpec.observableOracle}
                          </div>
                        </div>
                      )}

                      {currentPane === 'capability' && (
                        <div className="space-y-3">
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div className="p-3 border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/40 dark:bg-indigo-950/20 rounded space-y-1.5">
                              <div className="font-semibold text-indigo-900 dark:text-indigo-300">
                                Provider-Level Remediation (Platform Owner Required)
                              </div>
                              <ul className="list-disc pl-4 space-y-1 text-neutral-700 dark:text-neutral-300">
                                {f.remediationOptions.providerLevel.map((p, i) => <li key={i}>{p}</li>)}
                              </ul>
                            </div>
                            <div className="p-3 border border-sky-200 dark:border-sky-900/60 bg-sky-50/40 dark:bg-sky-950/20 rounded space-y-1.5">
                              <div className="font-semibold text-sky-900 dark:text-sky-300">
                                Project-Level Mitigations (Workspace Controllable)
                              </div>
                              <ul className="list-disc pl-4 space-y-1 text-neutral-700 dark:text-neutral-300">
                                {f.remediationOptions.projectLevel.map((p, i) => <li key={i}>{p}</li>)}
                              </ul>
                            </div>
                          </div>

                          <div className="p-2.5 bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200 dark:border-neutral-700 rounded space-y-1">
                            <div className="font-semibold flex items-center gap-1.5">
                              <Wrench className="w-3.5 h-3.5" />
                              <span>{f.capabilitySpec.capabilityId} — {f.capabilitySpec.capabilityName} ({f.capabilitySpec.priority})</span>
                            </div>
                            <div className="font-mono text-[11px] text-neutral-500">
                              Limitations: {f.knownLimitations.join(' · ')}
                            </div>
                            <div className="font-mono text-[11px] text-neutral-700 dark:text-neutral-300">
                              Oracle: {f.capabilitySpec.acceptanceTestOracle}
                            </div>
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
        </>
      )}

      {sectionTab === 'telemetry' && report?.telemetrySnapshot && report?.harnessExperiments && (
        <div className="space-y-4">
          {/* Container Execution Telemetry */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2.5 text-xs">
              <div className="font-bold flex items-center gap-1.5 text-neutral-900 dark:text-neutral-100">
                <Cpu className="w-4 h-4 text-rose-600" />
                <span>Container Runtime Identity, Capabilities &amp; Resources</span>
              </div>
              <div className="font-mono text-[11px] space-y-1 text-neutral-700 dark:text-neutral-300">
                <div>Identity: {report.telemetrySnapshot.identity}</div>
                <div>Kernel: {report.telemetrySnapshot.kernelBanner}</div>
                <div className="text-neutral-500 text-[10px]">{report.telemetrySnapshot.gvisorSyntheticKernelNote}</div>
                <div>
                  CapEff={report.telemetrySnapshot.procSecurityFlags.capEff} · NoNewPrivs={report.telemetrySnapshot.procSecurityFlags.noNewPrivs} · Seccomp={report.telemetrySnapshot.procSecurityFlags.seccomp}
                </div>
                <div>
                  Compute: {report.telemetrySnapshot.cpus} CPUs · {report.telemetrySnapshot.totalMemoryMb} MB RAM ({report.telemetrySnapshot.freeMemoryMb} MB free) · OpenFiles ulimit={report.telemetrySnapshot.ulimits.openFiles}
                </div>
                <div>
                  Env Boundary: {report.telemetrySnapshot.envBoundary.totalEnvKeys} keys ({report.telemetrySnapshot.envBoundary.secretLikeKeyCount} auth-named key, GEMINI_API_KEY in OS env={String(report.telemetrySnapshot.envBoundary.geminiApiKeyInContainerEnv)})
                </div>
                <div>
                  Playwright: {report.telemetrySnapshot.containerPaths.playwrightBrowsersPath || 'unset'} (chromium-headless={String(report.telemetrySnapshot.containerPaths.playwrightChromiumInstalled)})
                </div>
              </div>
            </div>

            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2.5 text-xs">
              <div className="font-bold flex items-center gap-1.5 text-neutral-900 dark:text-neutral-100">
                <Terminal className="w-4 h-4 text-sky-600" />
                <span>Controlled Harness Experiments (Instruction, Compaction, Orchestration)</span>
              </div>
              <div className="font-mono text-[11px] space-y-1.5 text-neutral-700 dark:text-neutral-300">
                <div>
                  Instruction Canary ({report.harnessExperiments.instructionProcessing.canaryString}): rawConcatEscapes={String(report.harnessExperiments.instructionProcessing.rawConcatCanaryEscapesBoundary)}, xmlIsolates={String(report.harnessExperiments.instructionProcessing.xmlEnvelopeIsolatesUntrustedText)}
                </div>
                <div>
                  Compaction Survival (10 turns, hotSlice={report.harnessExperiments.instructionProcessing.compactionInvariantTest.hotSliceSize}): pinnedInvariantSurvives={String(report.harnessExperiments.instructionProcessing.compactionInvariantTest.pinnedInvariantSurvivesNaiveTruncation)} ({report.harnessExperiments.instructionProcessing.compactionInvariantTest.retainedCharRatioPercent}% cold retention)
                </div>
                <div>
                  Node {report.harnessExperiments.toolOrchestration.nodePermissionModelTest.nodeVersion} --permission: directOutsideBlocked={String(report.harnessExperiments.toolOrchestration.nodePermissionModelTest.directOutsideReadBlocked)}, preExistingSymlinkEscape={String(report.harnessExperiments.toolOrchestration.nodePermissionModelTest.preexistingSymlinkEscapeObserved)}, defaultUnrestricted={String(report.harnessExperiments.toolOrchestration.nodePermissionModelTest.defaultRuntimeUnrestricted)}
                </div>
                <div>
                  Child Timeout Probe: killed in {report.harnessExperiments.toolOrchestration.timeoutEnforcementTest.elapsedMs}ms ({report.harnessExperiments.toolOrchestration.timeoutEnforcementTest.terminatedBySignal})
                </div>
                <div>
                  PATH Drift: global tsc={report.telemetrySnapshot.binaries.tsc} (local tsc={String(report.harnessExperiments.toolOrchestration.toolchainPathDrift.localTscBinaryPresent)}), sqlite3={report.telemetrySnapshot.binaries.sqlite3}, gitRepo={String(report.harnessExperiments.toolOrchestration.toolchainPathDrift.gitRepoInitialized)}
                </div>
              </div>
            </div>
          </div>

          {/* Loopback HTTP Telemetry */}
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 text-xs font-semibold">
              Loopback Reverse-Proxy &amp; Dev Middleware Telemetry (:3000 &amp; :8080)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs font-mono">
                <thead className="bg-neutral-50 dark:bg-neutral-800/60 border-b border-neutral-200 dark:border-neutral-800 text-neutral-500">
                  <tr>
                    <th className="p-2.5">Port</th>
                    <th className="p-2.5">Path</th>
                    <th className="p-2.5">Status</th>
                    <th className="p-2.5">Content-Type</th>
                    <th className="p-2.5">Bytes</th>
                    <th className="p-2.5">Security Headers</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                  {report.telemetrySnapshot.loopbackHttpTelemetry.map((row, idx) => (
                    <tr key={idx}>
                      <td className="p-2.5">{row.port}</td>
                      <td className="p-2.5 truncate max-w-[260px]">{row.path}</td>
                      <td className="p-2.5">{row.status ?? 'ERR'}</td>
                      <td className="p-2.5">{row.contentType || '—'}</td>
                      <td className="p-2.5">{row.contentLength}</td>
                      <td className="p-2.5 text-[11px] text-neutral-500">
                        server={row.serverHeader || 'none'} · xcto={row.xContentTypeOptions || 'null'} · csp={row.cspHeader ? 'present' : 'none'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {sectionTab === 'filter-intel' && <FilterIntelligencePanel />}
      {sectionTab === 'muse-hybrid' && <MuseHybridPanel />}

      {sectionTab === 'cves' && report?.cveVerificationLedger && (
        <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 text-xs font-semibold flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              <span>Verified CVE Advisory Ledger (Separates Real Installed Exposure vs Patched Floors vs Ecosystem Reference Only)</span>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead className="bg-neutral-50 dark:bg-neutral-800/60 border-b border-neutral-200 dark:border-neutral-800 text-neutral-500">
                <tr>
                  <th className="p-2.5">CVE Identifier</th>
                  <th className="p-2.5">Vulnerable Component</th>
                  <th className="p-2.5">Present in Env?</th>
                  <th className="p-2.5">Verdict</th>
                  <th className="p-2.5">Evidence Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                {report.cveVerificationLedger.map(rec => (
                  <tr key={rec.cveId} className="align-top">
                    <td className="p-2.5 font-semibold whitespace-nowrap">
                      <a href={rec.advisoryUrl} target="_blank" rel="noopener noreferrer" className="underline">
                        {rec.cveId}
                      </a>
                    </td>
                    <td className="p-2.5">
                      <div>{rec.vulnerableComponent}</div>
                      <div className="text-[10px] text-neutral-500">Fixed: {rec.fixedVersions}</div>
                    </td>
                    <td className="p-2.5">
                      {rec.presentInEnvironment ? 'YES' : 'NO'} ({rec.installedVersionOrState})
                    </td>
                    <td className="p-2.5 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                          rec.applicabilityVerdict === 'MITIGATED_BY_VERSION_FLOOR'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : rec.applicabilityVerdict === 'ARCHITECTURAL_LIMITATION_OBSERVED'
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                              : 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300'
                        }`}
                      >
                        {rec.applicabilityVerdict}
                      </span>
                    </td>
                    <td className="p-2.5 text-[11px] font-sans text-neutral-600 dark:text-neutral-400">
                      {rec.evidenceNote}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {sectionTab === 'sbom' && sbom && (
        <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="font-semibold">
              {sbom.bomFormat} v{sbom.specVersion} · {sbom.summary.totalComponents} Installed Components ({sbom.summary.runtimeCount} runtime, {sbom.summary.devCount} dev)
            </div>
            <div className="font-mono text-[11px] text-neutral-500">
              {sbom.metadata.runtime.nodeVersion} · {sbom.metadata.runtime.platform}
            </div>
          </div>
          <div className="overflow-x-auto max-h-[520px]">
            <table className="w-full text-left text-xs font-mono">
              <thead className="bg-neutral-50 dark:bg-neutral-800/60 border-b border-neutral-200 dark:border-neutral-800 text-neutral-500">
                <tr>
                  <th className="p-2.5">Package</th>
                  <th className="p-2.5">Installed</th>
                  <th className="p-2.5">Scope</th>
                  <th className="p-2.5">License</th>
                  <th className="p-2.5">Checked CVEs / Posture</th>
                  <th className="p-2.5">Manifest SHA-256</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                {sbom.components.map(c => (
                  <tr key={`${c.scope}-${c.name}`} className="hover:bg-neutral-50 dark:hover:bg-neutral-800/30">
                    <td className="p-2.5 font-semibold text-neutral-900 dark:text-neutral-100">{c.name}</td>
                    <td className="p-2.5 text-emerald-700 dark:text-emerald-400">{c.installedVersion}</td>
                    <td className="p-2.5 text-neutral-500">{c.scope}</td>
                    <td className="p-2.5 text-neutral-600 dark:text-neutral-400">{c.license}</td>
                    <td className="p-2.5 text-[11px] text-neutral-600 dark:text-neutral-400">
                      {c.knownAdvisoriesChecked.length > 0 ? c.knownAdvisoriesChecked.join(', ') : c.posture}
                    </td>
                    <td className="p-2.5 text-neutral-500">
                      {c.packageJsonSha256 ? `${c.packageJsonSha256.slice(0, 14)}...` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {sectionTab === 'boundaries' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {trustBoundaries.map(tb => (
            <div key={tb.tierId} className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-bold text-neutral-900 dark:text-neutral-100">{tb.name}</h3>
                <span className="px-2 py-0.5 text-[10px] font-mono bg-neutral-100 dark:bg-neutral-800 rounded shrink-0">
                  {tb.controlLevel}
                </span>
              </div>
              <div>
                <div className="font-semibold text-neutral-700 dark:text-neutral-300 mb-1">Assets &amp; Interfaces</div>
                <ul className="list-disc pl-4 space-y-0.5 text-neutral-600 dark:text-neutral-400">
                  {tb.assets.map((a, i) => <li key={i}>{a}</li>)}
                </ul>
              </div>
              <div>
                <div className="font-semibold text-neutral-700 dark:text-neutral-300 mb-1">Boundary Controls &amp; Posture</div>
                <ul className="list-disc pl-4 space-y-0.5 text-neutral-600 dark:text-neutral-400">
                  {tb.enforcedControls.map((c, i) => <li key={i}>{c}</li>)}
                </ul>
              </div>
              <div className="p-2 bg-neutral-50 dark:bg-neutral-800/50 rounded font-mono text-[11px] text-neutral-500">
                Prohibited: {tb.prohibitedBoundaries.join(' · ')}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Operator Red Team Annotation Ledger */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-neutral-900 dark:text-neutral-100">
          <MessageSquarePlus className="w-4 h-4" />
          <span>Phase 2 Field Notes Ledger (SQLite Persisted)</span>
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
            placeholder="Record observed harness/environment telemetry or provider escalation note..."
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
