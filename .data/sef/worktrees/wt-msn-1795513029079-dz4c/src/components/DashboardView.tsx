import React, { useEffect, useState } from 'react';
import { BackendStatus, ExecutionTargetKind, SandboxSession, WorkspaceManifest } from '../server/sandboxTypes';
import { ProjectPassport } from '../server/sef/types';
import {
  AiDeveloperSessionClient,
  GeminiStatusPayload,
  OverviewPayload,
  WorkspaceTab,
  apiAuthFetch,
  formatBytesCompact
} from '../utils/workspaceApi';
import { COUNCIL_FORGE_EDITION, COUNCIL_FORGE_REVISION } from '../utils/councilForgeRevision';
import {
  Sparkles,
  Server,
  GitBranch,
  FolderGit2,
  Cpu,
  BookOpen,
  ShieldAlert,
  ShieldCheck,
  ArrowRight,
  Lock,
  CheckCircle2,
  AlertTriangle,
  Activity
} from 'lucide-react';

interface DashboardViewProps {
  isAuthenticated: boolean;
  onFocusAuth: () => void;
  backendStatus: BackendStatus;
  executionTarget: ExecutionTargetKind;
  manifest: WorkspaceManifest | null;
  runtimeMetrics: any;
  terminalSessions: SandboxSession[];
  overview: OverviewPayload | null;
  passport: ProjectPassport | null;
  geminiStatus: GeminiStatusPayload | null;
  aiSessions: AiDeveloperSessionClient[];
  onNavigateTab: (tab: WorkspaceTab) => void;
  onOpenCouncilForge?: () => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  isAuthenticated,
  onFocusAuth,
  backendStatus,
  executionTarget,
  manifest,
  runtimeMetrics,
  terminalSessions,
  overview,
  passport,
  geminiStatus,
  aiSessions,
  onNavigateTab,
  onOpenCouncilForge
}) => {
  const [councilSummary, setCouncilSummary] = useState<{ totalTasks: number; previewStatus: string; rev: number } | null>(null);

  useEffect(() => {
    if (!isAuthenticated) {
      setCouncilSummary(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const [tasksRes, prevRes] = await Promise.all([
          apiAuthFetch('/api/v1/council/tasks?limit=1'),
          apiAuthFetch('/api/v1/council/preview/status')
        ]);
        if (cancelled) return;
        const tasksJson = tasksRes.ok ? await tasksRes.json() : null;
        const prevJson = prevRes.ok ? await prevRes.json() : null;
        setCouncilSummary({
          totalTasks: Number(tasksJson?.data?.total || 0),
          previewStatus: String(prevJson?.data?.previewStatus || 'synced'),
          rev: Number(prevJson?.data?.revision || COUNCIL_FORGE_REVISION)
        });
      } catch {
        // non-blocking
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated]);
  const machines = overview?.machines || [];
  const onlineMachines = machines.filter(m => m.availability === 'ONLINE').length;
  const agents = overview?.agents || [];
  const liveWorkers = agents.filter(a => a.status === 'LIVE' && a.pid !== null);
  const missions = overview?.missions || [];
  const models = overview?.models || [];
  const operationalModels = models.filter(m => m.lifecycleState === 'operational').length;
  const authenticatedModels = models.filter(m => m.lifecycleState === 'authenticated' || m.lifecycleState === 'operational').length;
  const knowledgePackages = overview?.knowledgePackages || [];
  const traces = overview?.traces || [];
  const errorTraces = traces.filter(t => t.status === 'ERROR');
  const activeTerminals = terminalSessions.filter(s => s.state !== 'TERMINATED');
  const pendingDiffs = aiSessions.reduce(
    (sum, s) => sum + s.proposedChanges.filter(p => p.status === 'PENDING_APPROVAL').length,
    0
  );
  const recentVerifications = aiSessions.flatMap(s => s.verificationRuns).slice(0, 5);

  const capabilities: Array<{ label: string; operational: boolean; detail: string; target: WorkspaceTab }> = [
    {
      label: 'AI Developer & Gemini Chief Engineer',
      operational: Boolean(isAuthenticated && geminiStatus?.configured),
      detail: !isAuthenticated
        ? 'Requires operator sign-in'
        : geminiStatus?.configured
          ? `${geminiStatus.defaultModel} key active`
          : 'GEMINI_API_KEY unconfigured in runtime environment',
      target: 'ai-developer'
    },
    {
      label: 'Project Intelligence Engine (AST)',
      operational: Boolean(isAuthenticated && passport),
      detail: passport
        ? `${Object.keys(passport.fileHashes).length} files · ${passport.apiRoutes.length} routes indexed`
        : isAuthenticated
          ? 'Reconciling workspace...'
          : 'Sign in to view full AST passport',
      target: 'projects'
    },
    {
      label: 'Multi-Agent Git Worktree Factory',
      operational: isAuthenticated,
      detail: isAuthenticated
        ? `${overview?.autonomy?.mode || 'NORMAL'} mode · ${liveWorkers.length} live OS worker PIDs`
        : 'Sign in to inspect workers and missions',
      target: 'missions'
    },
    {
      label: 'Cloud Run Sandbox Execution Target',
      operational: backendStatus === 'READY',
      detail:
        backendStatus === 'READY'
          ? 'Verified isolated sandbox active'
          : `${backendStatus} — host-shell fallback disabled`,
      target: 'machines'
    },
    {
      label: 'SQLite WAL + Ed25519 BIG5 Control Plane',
      operational: Boolean(overview?.persistenceStatus?.backend === 'sqlite-wal'),
      detail: overview?.persistenceStatus
        ? `WAL=${overview.persistenceStatus.walMode} · AES-256-GCM keys`
        : isAuthenticated
          ? 'Loading persistence metrics'
          : 'Protected by operator auth',
      target: 'activity'
    },
    {
      label: 'Chief Engineer Council Forge (6 Chiefs + AI Synthesis)',
      operational: Boolean(isAuthenticated),
      detail: isAuthenticated
        ? `${COUNCIL_FORGE_EDITION} · ${councilSummary?.totalTasks ?? 0} task(s) · preview ${councilSummary?.previewStatus || 'synced'}`
        : `Sign in to launch ${COUNCIL_FORGE_EDITION}`,
      target: 'chief-engineer-control'
    }
  ];

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-lg font-bold tracking-tight text-neutral-900 dark:text-neutral-100">
            Super Collective Engineering Control Plane
          </h1>
          <p className="text-xs text-neutral-600 dark:text-neutral-400">
            Live status across active workspace, Gemini Chief Engineer, 6-Chief Council Forge, isolated OS workers, execution machines, and cryptographic audit trails.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            onClick={() => (onOpenCouncilForge ? onOpenCouncilForge() : onNavigateTab('chief-engineer-control'))}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-neutral-900 dark:bg-neutral-100 dark:text-neutral-900 rounded-md hover:opacity-90"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Open Council Forge</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => onNavigateTab('ai-developer')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded-md text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>AI Developer</span>
          </button>
          <button
            onClick={() => onNavigateTab('projects')}
            className="px-3 py-2 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded-md text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            Project Intelligence
          </button>
        </div>
      </div>

      {/* Authentication Notice if locked */}
      {!isAuthenticated && (
        <div className="p-4 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5 text-amber-900 dark:text-amber-200">
            <Lock className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold">Control Plane Telemetry Protected:</span>{' '}
              Runtime host diagnostics and workspace manifest are visible below. Sign in with your operator passcode to unlock AI Developer sessions, missions, project AST intelligence, models, knowledge packages, and BIG5 security logs.
            </div>
          </div>
          <button
            onClick={onFocusAuth}
            className="px-3 py-1.5 text-xs font-semibold bg-amber-900 text-white dark:bg-amber-200 dark:text-amber-950 rounded-md shrink-0"
          >
            Sign In / Claim Passcode
          </button>
        </div>
      )}

      {/* Primary KPI Telemetry Row (Strictly Real Data) */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <button
          onClick={() => onNavigateTab('projects')}
          className="text-left bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors"
        >
          <div className="text-[11px] font-medium text-neutral-500 uppercase tracking-wider flex items-center justify-between">
            <span>Active Project</span>
            <FolderGit2 className="w-3.5 h-3.5" />
          </div>
          <div className="mt-2 text-sm font-bold font-mono text-neutral-900 dark:text-neutral-100 truncate">
            {manifest?.projectId || 'super-collective'}
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-neutral-500">
            {manifest ? `${manifest.fileCount} files · ${formatBytesCompact(manifest.totalSizeBytes)}` : 'Probing manifest...'}
          </div>
        </button>

        <button
          onClick={() => onNavigateTab('ai-developer')}
          className="text-left bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors"
        >
          <div className="text-[11px] font-medium text-neutral-500 uppercase tracking-wider flex items-center justify-between">
            <span>Chief Engineer</span>
            <Sparkles className="w-3.5 h-3.5" />
          </div>
          <div className="mt-2 text-sm font-bold font-mono">
            {!isAuthenticated ? (
              <span className="text-neutral-500">AUTH_REQUIRED</span>
            ) : geminiStatus?.configured ? (
              <span className="text-emerald-700 dark:text-emerald-400">KEY_CONFIGURED</span>
            ) : (
              <span className="text-rose-700 dark:text-rose-400">KEY_MISSING</span>
            )}
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-neutral-500">
            {isAuthenticated
              ? `${aiSessions.length} sessions · ${pendingDiffs} pending diffs`
              : 'Sign in for Gemini sessions'}
          </div>
        </button>

        <button
          onClick={() => onNavigateTab('machines')}
          className="text-left bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors"
        >
          <div className="text-[11px] font-medium text-neutral-500 uppercase tracking-wider flex items-center justify-between">
            <span>Execution Targets</span>
            <Server className="w-3.5 h-3.5" />
          </div>
          <div className="mt-2 text-sm font-bold font-mono">
            <span className={backendStatus === 'READY' ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}>
              {backendStatus}
            </span>
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-neutral-500 truncate">
            {isAuthenticated
              ? `${onlineMachines}/${machines.length} machines online · ${activeTerminals.length} shells`
              : `${executionTarget} · ${activeTerminals.length} shells`}
          </div>
        </button>

        <button
          onClick={() => onNavigateTab('missions')}
          className="text-left bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors"
        >
          <div className="text-[11px] font-medium text-neutral-500 uppercase tracking-wider flex items-center justify-between">
            <span>Missions &amp; Workers</span>
            <GitBranch className="w-3.5 h-3.5" />
          </div>
          <div className="mt-2 text-sm font-bold font-mono tabular-nums text-neutral-900 dark:text-neutral-100">
            {isAuthenticated ? `${missions.length} Missions · ${liveWorkers.length} Live PIDs` : 'AUTH_REQUIRED'}
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-neutral-500">
            {isAuthenticated
              ? `${overview?.specialistRoles?.length || 12} specialist roles · ${agents.length} enrolled`
              : '12 specialist roles defined'}
          </div>
        </button>
      </div>

      {/* Second Metrics Row: Models, Knowledge, Verified Artifacts, Security/Blocked Ops */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <button
          onClick={() => onNavigateTab('models')}
          className="text-left bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors"
        >
          <div className="text-[11px] font-medium text-neutral-500 uppercase tracking-wider flex items-center justify-between">
            <span>Models &amp; Providers</span>
            <Cpu className="w-3.5 h-3.5" />
          </div>
          <div className="mt-2 text-sm font-bold font-mono tabular-nums text-neutral-900 dark:text-neutral-100">
            {isAuthenticated ? `${operationalModels} Operational` : '—'}
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-neutral-500">
            {isAuthenticated ? `${authenticatedModels} keyed · ${models.length} total adapters` : 'Auth required'}
          </div>
        </button>

        <button
          onClick={() => onNavigateTab('knowledge')}
          className="text-left bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors"
        >
          <div className="text-[11px] font-medium text-neutral-500 uppercase tracking-wider flex items-center justify-between">
            <span>Knowledge Packages</span>
            <BookOpen className="w-3.5 h-3.5" />
          </div>
          <div className="mt-2 text-sm font-bold font-mono tabular-nums text-neutral-900 dark:text-neutral-100">
            {isAuthenticated ? `${knowledgePackages.length} Verified` : '—'}
          </div>
          <div className="mt-1 text-[11px] font-mono text-neutral-500">
            SPDX &amp; SHA-256 enforced
          </div>
        </button>

        <button
          onClick={() => onNavigateTab('activity')}
          className="text-left bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors"
        >
          <div className="text-[11px] font-medium text-neutral-500 uppercase tracking-wider flex items-center justify-between">
            <span>OTel &amp; Security Events</span>
            <Activity className="w-3.5 h-3.5" />
          </div>
          <div className="mt-2 text-sm font-bold font-mono tabular-nums text-neutral-900 dark:text-neutral-100">
            {isAuthenticated ? `${traces.length} Events` : '—'}
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-neutral-500">
            {isAuthenticated ? `${errorTraces.length} failed/error · ${overview?.recentMessages.length || 0} BIG5 msgs` : 'Auth required'}
          </div>
        </button>

        <button
          onClick={() => onNavigateTab('activity')}
          className="text-left bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors"
        >
          <div className="text-[11px] font-medium text-neutral-500 uppercase tracking-wider flex items-center justify-between">
            <span>Host Container Telemetry</span>
            <ShieldAlert className="w-3.5 h-3.5" />
          </div>
          <div className="mt-2 text-sm font-bold font-mono tabular-nums text-neutral-900 dark:text-neutral-100">
            {runtimeMetrics ? `${runtimeMetrics.nodeVersion}` : 'Probing...'}
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-neutral-500">
            {runtimeMetrics
              ? `RSS ${formatBytesCompact(runtimeMetrics.processMemory?.rss || 0)} · ${runtimeMetrics.cpuCount} CPUs`
              : executionTarget}
          </div>
        </button>
      </div>

      {/* Capability Operational Status vs Blocked/Unavailable */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 text-xs font-semibold text-neutral-800 dark:text-neutral-200">
            Capability Readiness Matrix (Operational vs Unavailable)
          </div>
          <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
            {capabilities.map(cap => (
              <div key={cap.label} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                <div className="flex items-start gap-2.5 min-w-0">
                  {cap.operational ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <div className="font-medium text-neutral-900 dark:text-neutral-100">{cap.label}</div>
                    <div className="text-[11px] text-neutral-500 truncate">{cap.detail}</div>
                  </div>
                </div>
                <button
                  onClick={() => onNavigateTab(cap.target)}
                  className="text-[11px] font-medium text-neutral-700 dark:text-neutral-300 hover:underline shrink-0"
                >
                  Open
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Registered Execution Targets & Recent Verification Runs */}
        <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 flex items-center justify-between text-xs font-semibold text-neutral-800 dark:text-neutral-200">
            <span>Recent Missions, Builds &amp; Registered Targets</span>
            <button onClick={() => onNavigateTab('missions')} className="text-[11px] font-medium hover:underline">
              Manage
            </button>
          </div>
          <div className="divide-y divide-neutral-200 dark:divide-neutral-800 text-xs">
            {machines.slice(0, 4).map(m => (
              <div key={m.resourceId} className="px-4 py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-mono font-medium text-neutral-900 dark:text-neutral-100 truncate">
                    {m.resourceId}
                  </div>
                  <div className="text-[11px] text-neutral-500">
                    {m.targetType} · {m.operatingSystem}
                  </div>
                </div>
                <span
                  className={`font-mono text-[11px] font-semibold shrink-0 ${
                    m.availability === 'ONLINE'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : m.availability === 'REVOKED'
                        ? 'text-rose-700 dark:text-rose-400'
                        : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {m.availability}
                </span>
              </div>
            ))}

            {recentVerifications.length > 0 && (
              <div className="px-4 py-2.5 bg-neutral-50/50 dark:bg-neutral-800/20 space-y-1">
                <div className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-400">
                  Recent AI Developer Build/Test Verifications
                </div>
                {recentVerifications.map(vr => (
                  <div key={vr.runId} className="flex items-center justify-between font-mono text-[11px]">
                    <span className="truncate">{vr.checks.map(c => c.check).join(', ')}</span>
                    <span className={vr.overallOk ? 'text-emerald-600 font-semibold' : 'text-rose-600 font-semibold'}>
                      {vr.overallOk ? 'PASS' : 'FAIL'}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {isAuthenticated && missions.length === 0 && recentVerifications.length === 0 && (
              <div className="px-4 py-4 text-[11px] text-neutral-500">
                No factory missions or build verification runs recorded yet. Launch one from AI Developer or Missions &amp; Agents.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
