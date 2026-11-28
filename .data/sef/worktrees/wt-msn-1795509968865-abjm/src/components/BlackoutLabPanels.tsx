import React, { useState } from 'react';
import {
  Play,
  Pause,
  Square,
  RotateCw,
  Download,
  RefreshCw,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Eye,
  Terminal,
  ShieldCheck,
  Search,
  Scale,
  ArrowLeftRight
} from 'lucide-react';
import {
  AgentWorkingMemoryEntryClient,
  BlackoutAgentIdClient,
  BlackoutFindingClient,
  BlackoutLabSnapshotClient,
  BoundedExperimentClient,
  JudgeDecisionTypeClient,
  apiAuthFetch
} from '../utils/workspaceApi';

function statusTextClass(status: string): string {
  if (/CONFIRMED|REGRESSION VERIFIED|REGRESSION_APPROVED|COMPLETED|CONFIGURED_READY|HEALTHY|MITIGATED|OK/i.test(status)) {
    return 'text-emerald-700 dark:text-emerald-400';
  }
  if (/RUNNING|REPRODUCED|REMEDIATED|OPERATOR_APPROVED|INVESTIGATING|LIVE_QUERIED/i.test(status)) {
    return 'text-sky-700 dark:text-sky-400';
  }
  if (/REJECTED|CRITICAL|STOPPED|FAILED|TIMED_OUT|QUOTA_EXHAUSTED|CONTRADICTION_FOUND|HIGH/i.test(status)) {
    return 'text-rose-700 dark:text-rose-400';
  }
  if (/PAUSED|SUSPENDED|WAITING|REOPENED|DOWNGRADED|NEEDS_REPRODUCTION|RATE_LIMITED|MEDIUM|UNVERIFIED_KEY_MISSING|UNCONFIGURED/i.test(status)) {
    return 'text-amber-700 dark:text-amber-400';
  }
  return 'text-neutral-600 dark:text-neutral-400';
}

function fmtTime(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

// =========================================================================
// PANEL 1: THREE-AGENT CONTROL CENTER, SHARED QUOTA, SCHEDULER & LIVE FEED
// =========================================================================

export const LabControlAndFeedPanel: React.FC<{
  lab: BlackoutLabSnapshotClient;
  busyAction: string | null;
  onRefresh: (refreshContradictions?: boolean) => Promise<void>;
  onRunCycle: () => Promise<void>;
  onSchedulerAction: (
    action: 'START_ALL' | 'PAUSE' | 'RESUME' | 'STOP_ALL' | 'UPDATE_BUDGET',
    intervalSec?: number,
    maxCyclesBudget?: number
  ) => Promise<void>;
  onAgentControl: (agentId: BlackoutAgentIdClient, action: 'START' | 'PAUSE' | 'RESUME' | 'STOP') => Promise<void>;
  onReverseRoles: () => Promise<void>;
  onJudgeSelectSurface: () => Promise<void>;
  onExportBundle: (format: 'md' | 'json') => Promise<void>;
  onInspectFinding: (findingId: string) => void;
}> = ({
  lab,
  busyAction,
  onRefresh,
  onRunCycle,
  onSchedulerAction,
  onAgentControl,
  onReverseRoles,
  onJudgeSelectSurface,
  onExportBundle,
  onInspectFinding
}) => {
  const [intervalInput, setIntervalInput] = useState<number>(lab.scheduler.intervalSec);
  const [budgetInput, setBudgetInput] = useState<number>(lab.scheduler.maxCyclesBudget);
  const [feedFilter, setFeedFilter] = useState<string>('ALL');
  const [openMemoryAgent, setOpenMemoryAgent] = useState<BlackoutAgentIdClient | null>(null);
  const [memoryEntries, setMemoryEntries] = useState<AgentWorkingMemoryEntryClient[]>([]);
  const [memoryLoading, setMemoryLoading] = useState(false);

  const loadAgentMemory = async (agentId: BlackoutAgentIdClient) => {
    if (openMemoryAgent === agentId) {
      setOpenMemoryAgent(null);
      return;
    }
    setOpenMemoryAgent(agentId);
    setMemoryLoading(true);
    try {
      const res = await apiAuthFetch(`/api/sef/blackout/agents/${agentId}/memory?limit=20`);
      if (res.ok) {
        const data = await res.json();
        setMemoryEntries(data.entries || []);
      }
    } finally {
      setMemoryLoading(false);
    }
  };

  const filteredFeed = lab.feed.filter(ev => feedFilter === 'ALL' || ev.eventType === feedFilter);
  const sp = lab.sharedProvider;

  return (
    <div className="space-y-6">
      {/* Shared Server-Side Gemini Credential & Quota Banner (Part X) */}
      <section className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              Shared Server-Side Gemini Credential &amp; Quota Ledger
            </h3>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-mono tabular-nums text-neutral-500">
              <span>Credential: {sp.credentialSource}</span>
              <span aria-hidden="true">·</span>
              <span>Provisioning: {sp.credentialProvisioning}</span>
              <span aria-hidden="true">·</span>
              <span className={`font-semibold ${statusTextClass(sp.entitlementStatus)}`}>
                Status: {sp.entitlementStatus}
              </span>
              <span aria-hidden="true">·</span>
              <span>Shared across all 3 agents + Chief Engineer</span>
              <span aria-hidden="true">·</span>
              <span>Browser key exposure: {String(sp.browserKeyExposure)}</span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums text-neutral-600 dark:text-neutral-300 shrink-0">
            <span>Total Requests: {sp.totalRequests}</span>
            <span>Total Tokens: {sp.totalTokens}</span>
            <span>Concurrency: {sp.concurrencyInFlight}/{sp.maxConcurrentRequests}</span>
            <span>RPM Cap: {sp.rateLimitRpmKnown ?? 'Unobservable'}</span>
          </div>
        </div>

        <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
          {sp.quotaHonestyNote}
          {sp.backoffUntil ? ` Backoff active until ${fmtTime(sp.backoffUntil)}.` : ''}
        </p>

        <div className="border-t border-neutral-200 dark:border-neutral-800 pt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs font-mono tabular-nums">
          {(['black-hat', 'challenger', 'judge', 'chief-engineer'] as const).map(caller => {
            const b = sp.perAgentUsage[caller];
            return (
              <div key={caller} className="space-y-0.5">
                <div className="font-semibold text-neutral-900 dark:text-neutral-100">{caller}</div>
                <div className="text-neutral-500">
                  Req: {b?.requestsSucceeded ?? 0}/{b?.requestsTotal ?? 0} ok · Err: {b?.requestsFailed ?? 0} · Tok: {b?.totalTokens ?? 0}
                </div>
                <div className="text-[11px] text-neutral-500 truncate">
                  Last corr: {b?.lastCorrelationId || 'None'}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Autonomous Scheduler & Operation Controls (Part VI & Part VIII) */}
      <section className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              Autonomous Investigation Scheduler &amp; Operation Controls
            </h3>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-mono tabular-nums text-neutral-500">
              <span className={`font-semibold ${statusTextClass(lab.scheduler.status)}`}>
                Scheduler: {lab.scheduler.status}
              </span>
              <span aria-hidden="true">·</span>
              <span>Health: {lab.scheduler.healthStatus}</span>
              <span aria-hidden="true">·</span>
              <span>Cycles: {lab.scheduler.cyclesCompleted}/{lab.scheduler.maxCyclesBudget}</span>
              <span aria-hidden="true">·</span>
              <span>Interval: {lab.scheduler.intervalSec}s</span>
              <span aria-hidden="true">·</span>
              <span>Roles Reversed: {String(lab.scheduler.currentRolesReversed)}</span>
              <span aria-hidden="true">·</span>
              <span>In-Process Timer Alive: {String(lab.scheduler.timerActiveInProcess)}</span>
              {lab.scheduler.unexploredCampaignBias && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Judge Surface Bias: {lab.scheduler.unexploredCampaignBias}</span>
                </>
              )}
            </div>
            {lab.scheduler.lastError && (
              <div className="text-xs font-mono text-amber-700 dark:text-amber-400">
                Last scheduler notice: {lab.scheduler.lastError}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              onClick={onRunCycle}
              disabled={Boolean(busyAction)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-rose-700 hover:bg-rose-800 text-white rounded-md disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{busyAction === 'cycle' ? 'Running Cycle...' : 'Run 1 Research Cycle'}</span>
            </button>
            <button
              onClick={() => onSchedulerAction('START_ALL', intervalInput, budgetInput)}
              disabled={Boolean(busyAction)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 rounded-md hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Start All</span>
            </button>
            <button
              onClick={() => onSchedulerAction(lab.scheduler.status === 'PAUSED' ? 'RESUME' : 'PAUSE')}
              disabled={Boolean(busyAction)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Pause className="w-3.5 h-3.5" />
              <span>{lab.scheduler.status === 'PAUSED' ? 'Resume' : 'Pause'}</span>
            </button>
            <button
              onClick={() => onSchedulerAction('STOP_ALL')}
              disabled={Boolean(busyAction)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Square className="w-3.5 h-3.5" />
              <span>Stop All</span>
            </button>
          </div>
        </div>

        <div className="border-t border-neutral-200 dark:border-neutral-800 pt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-1.5 font-mono">
              <span className="text-neutral-500">Interval (s):</span>
              <input
                type="number"
                min={10}
                max={3600}
                value={intervalInput}
                onChange={e => setIntervalInput(Number(e.target.value) || 45)}
                className="w-20 px-2 py-1 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded tabular-nums"
              />
            </label>
            <label className="flex items-center gap-1.5 font-mono">
              <span className="text-neutral-500">Max Cycles Budget:</span>
              <input
                type="number"
                min={1}
                max={500}
                value={budgetInput}
                onChange={e => setBudgetInput(Number(e.target.value) || 12)}
                className="w-20 px-2 py-1 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded tabular-nums"
              />
            </label>
            <button
              onClick={() => onSchedulerAction('UPDATE_BUDGET', intervalInput, budgetInput)}
              disabled={Boolean(busyAction)}
              className="px-3 py-1.5 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
            >
              Save Budget &amp; Schedule
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              onClick={onReverseRoles}
              disabled={Boolean(busyAction)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              <span>Reverse Researcher / Challenger Roles</span>
            </button>
            <button
              onClick={onJudgeSelectSurface}
              disabled={Boolean(busyAction)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
            >
              <Scale className="w-3.5 h-3.5" />
              <span>Judge Pick Unexplored Area</span>
            </button>
            <button
              onClick={() => onExportBundle('md')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export MD</span>
            </button>
            <button
              onClick={() => onExportBundle('json')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export JSON</span>
            </button>
            <button
              onClick={() => onRefresh(false)}
              disabled={Boolean(busyAction)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'refresh' ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>
      </section>

      {/* Three-Agent Control Center */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {lab.agents.map(agent => (
          <article
            key={agent.agentId}
            className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 flex flex-col justify-between gap-4"
          >
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                    {agent.displayName}
                  </h4>
                  <div className="text-xs font-mono text-neutral-500 mt-0.5">
                    {agent.provider} · {agent.modelId}
                  </div>
                </div>
                <span className={`text-xs font-mono font-semibold whitespace-nowrap ${statusTextClass(agent.status)}`}>
                  {agent.status}
                </span>
              </div>

              <div className="border-t border-neutral-200 dark:border-neutral-800 pt-3 space-y-1.5 text-xs">
                <div>
                  <span className="text-neutral-500">Assigned Role: </span>
                  <span className="font-mono text-neutral-900 dark:text-neutral-100">{agent.assignedRole}</span>
                </div>
                <div>
                  <span className="text-neutral-500">Investigation: </span>
                  <span className="font-mono text-neutral-800 dark:text-neutral-200">
                    {agent.currentInvestigation || 'None active'}
                  </span>
                </div>
                <div>
                  <span className="text-neutral-500">Current Task: </span>
                  <span className="text-neutral-700 dark:text-neutral-300">{agent.currentTask || 'Idle'}</span>
                </div>
                <div className="font-mono tabular-nums text-[11px] text-neutral-500">
                  Last OK: {fmtTime(agent.lastSuccessfulInvocation)} · Gemini Invocations: {agent.requestsCount} · Tokens: {agent.tokensUsed}
                </div>
                <div className="font-mono tabular-nums text-[11px] text-neutral-500">
                  Partitioned Memories: {lab.agentMemoryCounts[agent.agentId] ?? agent.workingMemoryCount} · Errors: {agent.errorsCount} · Role Swaps: {agent.roleReversedCycles}
                </div>
                {agent.lastError && (
                  <div className="text-[11px] font-mono text-amber-700 dark:text-amber-400 break-words">
                    Last Notice: {agent.lastError}
                  </div>
                )}
              </div>
            </div>

            <div className="border-t border-neutral-200 dark:border-neutral-800 pt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {agent.paused || agent.status === 'STOPPED' || agent.status === 'PAUSED' ? (
                  <button
                    onClick={() => onAgentControl(agent.agentId, 'RESUME')}
                    disabled={Boolean(busyAction)}
                    className="px-2.5 py-1.5 text-xs font-medium bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 rounded hover:opacity-90 whitespace-nowrap shrink-0"
                  >
                    Resume
                  </button>
                ) : (
                  <button
                    onClick={() => onAgentControl(agent.agentId, 'PAUSE')}
                    disabled={Boolean(busyAction)}
                    className="px-2.5 py-1.5 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
                  >
                    Pause
                  </button>
                )}
                <button
                  onClick={() => onAgentControl(agent.agentId, 'STOP')}
                  disabled={Boolean(busyAction)}
                  className="px-2.5 py-1.5 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
                >
                  Stop
                </button>
              </div>
              <button
                onClick={() => loadAgentMemory(agent.agentId)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>{openMemoryAgent === agent.agentId ? 'Hide Memory' : 'Inspect Memory'}</span>
              </button>
            </div>
          </article>
        ))}
      </section>

      {/* Isolated Working Memory Drawer */}
      {openMemoryAgent && (
        <section className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              Isolated Working Memory Partition: {openMemoryAgent}
            </h4>
            <button
              onClick={() => setOpenMemoryAgent(null)}
              className="text-xs font-medium text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100"
            >
              Close
            </button>
          </div>
          {memoryLoading ? (
            <div className="text-xs text-neutral-500 font-mono">Loading isolated partition...</div>
          ) : memoryEntries.length === 0 ? (
            <div className="text-xs text-neutral-500">No entries recorded yet for {openMemoryAgent}. Run a research cycle first.</div>
          ) : (
            <div className="divide-y divide-neutral-200 dark:divide-neutral-800 text-xs">
              {memoryEntries.map(m => (
                <div key={m.memoryId} className="py-2.5 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-neutral-500">
                    <span>{m.kind} · {m.investigationId || 'global'} · {m.cycleId || 'ad-hoc'}</span>
                    <span className="tabular-nums">{fmtTime(m.createdAt)}</span>
                  </div>
                  <div className="text-neutral-900 dark:text-neutral-100 font-medium">{m.summary}</div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Live Research Feed */}
      <section className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              Live Research Feed
            </h3>
            <div className="text-xs font-mono tabular-nums text-neutral-500">
              {filteredFeed.length} events shown ({lab.feed.length} total recorded)
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1 p-1 bg-neutral-100 dark:bg-neutral-800 rounded-md text-xs">
            {[
              'ALL',
              'HYPOTHESIS',
              'REPRODUCTION',
              'DISAGREEMENT',
              'JUDGE_CHALLENGE',
              'REJECTED',
              'CONFIRMED',
              'REMEDIATION',
              'REGRESSION'
            ].map(t => (
              <button
                key={t}
                onClick={() => setFeedFilter(t)}
                className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  feedFilter === t
                    ? 'bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white'
                    : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-200'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        {filteredFeed.length === 0 ? (
          <div className="p-8 text-center text-xs text-neutral-500 space-y-2">
            <div>No research events match the current filter.</div>
            <button
              onClick={onRunCycle}
              disabled={Boolean(busyAction)}
              className="px-3 py-1.5 text-xs font-semibold bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 rounded"
            >
              Run First Research Cycle
            </button>
          </div>
        ) : (
          <div className="divide-y divide-neutral-200 dark:divide-neutral-800 max-h-[420px] overflow-y-auto">
            {filteredFeed.map(ev => (
              <div key={ev.eventId} className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs hover:bg-neutral-50 dark:hover:bg-neutral-800/30">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                    <span className={`font-semibold ${statusTextClass(ev.eventType)}`}>{ev.eventType}</span>
                    <span aria-hidden="true" className="text-neutral-400">·</span>
                    <span className="text-neutral-600 dark:text-neutral-400">Agent: {ev.agentId}</span>
                    {ev.findingId && (
                      <>
                        <span aria-hidden="true" className="text-neutral-400">·</span>
                        <button
                          onClick={() => onInspectFinding(ev.findingId!)}
                          className="underline text-neutral-800 dark:text-neutral-200 hover:text-rose-700 dark:hover:text-rose-400"
                        >
                          {ev.findingId}
                        </button>
                      </>
                    )}
                  </div>
                  <div className="font-medium text-neutral-900 dark:text-neutral-100">{ev.title}</div>
                  <div className="text-neutral-600 dark:text-neutral-400 break-words">{ev.detail}</div>
                </div>
                <div className="text-[11px] font-mono tabular-nums text-neutral-500 shrink-0">
                  {fmtTime(ev.createdAt)}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};

// =========================================================================
// PANEL 2: EVIDENCE EXPLORER, FINDINGS LEDGER & BOUNDED EXECUTION RUNNER
// =========================================================================

export const EvidenceExplorerPanel: React.FC<{
  findings: BlackoutFindingClient[];
  executions: BoundedExperimentClient[];
  selectedFindingId: string | null;
  onSelectFinding: (id: string) => void;
  busyAction: string | null;
  onValidateFinding: (findingId: string) => Promise<void>;
  onJudgeFinding: (findingId: string, forceDecision?: JudgeDecisionTypeClient, operatorReason?: string) => Promise<void>;
  onRemediationAction: (findingId: string, action: 'APPROVE' | 'ROLLBACK') => Promise<void>;
  onRegressionRun: (findingId: string) => Promise<void>;
  onRunBoundedExperiment: (params: {
    scope: string;
    title: string;
    isolatedNodeScript: string;
    timeoutMs: number;
  }) => Promise<void>;
  onCancelExperiment: (execId: string) => Promise<void>;
}> = ({
  findings,
  executions,
  selectedFindingId,
  onSelectFinding,
  busyAction,
  onValidateFinding,
  onJudgeFinding,
  onRemediationAction,
  onRegressionRun,
  onRunBoundedExperiment,
  onCancelExperiment
}) => {
  const [classFilter, setClassFilter] = useState<string>('ALL');
  const [showRejected, setShowRejected] = useState<boolean>(true);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [judgeNote, setJudgeNote] = useState<string>('');
  const [expScope, setExpScope] = useState<string>('ISOLATED_FIXTURE_PROBE');
  const [expTitle, setExpTitle] = useState<string>('Verify tmpdir path canonicalization');
  const [expScript, setExpScript] = useState<string>(
    "const fs = require('fs'); const path = require('path'); console.log(JSON.stringify({ cwd: process.cwd(), node: process.version }));"
  );

  const visibleFindings = findings.filter(f => {
    if (!showRejected && f.rejected) return false;
    if (classFilter !== 'ALL' && f.classification !== classFilter) return false;
    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase();
      return (
        f.findingId.toLowerCase().includes(q) ||
        f.title.toLowerCase().includes(q) ||
        f.component.toLowerCase().includes(q) ||
        f.claim.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const active =
    visibleFindings.find(f => f.findingId === selectedFindingId) ||
    visibleFindings[0] ||
    null;

  const execMap = new Map(executions.map(e => [e.execId, e]));

  return (
    <div className="space-y-6">
      {/* Filters */}
      <div className="flex flex-col lg:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            placeholder="Filter findings by ID, component, claim, or surface..."
            className="w-full pl-8 pr-3 py-2 text-xs bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-md"
          />
        </div>
        <select
          value={classFilter}
          onChange={e => setClassFilter(e.target.value)}
          className="px-3 py-2 text-xs font-mono bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-md"
        >
          <option value="ALL">All Classifications ({findings.length})</option>
          <option value="HYPOTHESIS">HYPOTHESIS</option>
          <option value="SUSPECTED">SUSPECTED</option>
          <option value="REPRODUCED">REPRODUCED</option>
          <option value="CONFIRMED">CONFIRMED</option>
          <option value="REMEDIATED">REMEDIATED</option>
          <option value="REGRESSION VERIFIED">REGRESSION VERIFIED</option>
          <option value="REOPENED">REOPENED</option>
        </select>
        <button
          onClick={() => setShowRejected(v => !v)}
          className={`px-3 py-2 text-xs font-medium border rounded-md whitespace-nowrap shrink-0 ${
            showRejected
              ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 border-neutral-900 dark:border-neutral-100'
              : 'bg-white dark:bg-neutral-900 text-neutral-600 dark:text-neutral-300 border-neutral-300 dark:border-neutral-700'
          }`}
        >
          {showRejected ? 'Showing Rejected Findings' : 'Hiding Rejected Findings'}
        </button>
      </div>

      {/* Findings List + Detailed Inspector */}
      {visibleFindings.length === 0 ? (
        <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-8 text-center text-xs text-neutral-500">
          No findings recorded for the active filter. Run a research cycle in the Agents &amp; Live Feed tab to discover and validate findings.
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Left Ledger List */}
          <div className="xl:col-span-5 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg divide-y divide-neutral-200 dark:divide-neutral-800">
            {visibleFindings.map(f => {
              const selected = active?.findingId === f.findingId;
              return (
                <button
                  key={f.findingId}
                  onClick={() => onSelectFinding(f.findingId)}
                  className={`w-full text-left p-4 transition-colors space-y-1.5 ${
                    selected
                      ? 'bg-neutral-100 dark:bg-neutral-800/70'
                      : 'hover:bg-neutral-50 dark:hover:bg-neutral-800/30'
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
                    <span className={`font-semibold ${statusTextClass(f.classification)}`}>
                      {f.classification}
                    </span>
                    <span aria-hidden="true" className="text-neutral-400">·</span>
                    <span className={`font-semibold ${statusTextClass(f.severity)}`}>{f.severity}</span>
                    <span aria-hidden="true" className="text-neutral-400">·</span>
                    <span className="text-neutral-500">{f.surface}</span>
                    {f.rejected && (
                      <>
                        <span aria-hidden="true" className="text-neutral-400">·</span>
                        <span className="text-rose-700 dark:text-rose-400 font-semibold">JUDGE REJECTED</span>
                      </>
                    )}
                  </div>
                  <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 leading-snug">
                    {f.title}
                  </div>
                  <div className="text-[11px] font-mono text-neutral-500 truncate">
                    {f.component} · Judge: {f.judgeReview.decision} · Repro: {f.reproductionStatus}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right Evidence Explorer */}
          {active && (
            <div className="xl:col-span-7 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 space-y-5 text-xs">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-neutral-200 dark:border-neutral-800 pb-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                    <span className={`font-semibold ${statusTextClass(active.classification)}`}>
                      {active.classification}
                    </span>
                    <span aria-hidden="true" className="text-neutral-400">·</span>
                    <span className={`font-semibold ${statusTextClass(active.severity)}`}>{active.severity}</span>
                    <span aria-hidden="true" className="text-neutral-400">·</span>
                    <span>Confidence: {active.confidence}</span>
                    <span aria-hidden="true" className="text-neutral-400">·</span>
                    <span className="text-neutral-500">{active.findingId}</span>
                  </div>
                  <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
                    {active.title}
                  </h3>
                  <div className="text-[11px] font-mono text-neutral-500">
                    Discovered by {active.discoveredByAgent} · Validated by {active.validatedByAgent || 'pending'} · Updated {fmtTime(active.updatedAt)}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5 shrink-0">
                  <button
                    onClick={() => onValidateFinding(active.findingId)}
                    disabled={Boolean(busyAction)}
                    className="px-2.5 py-1.5 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
                  >
                    Re-Validate
                  </button>
                  <button
                    onClick={() => onJudgeFinding(active.findingId)}
                    disabled={Boolean(busyAction)}
                    className="px-2.5 py-1.5 text-xs font-semibold bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 rounded hover:opacity-90 whitespace-nowrap shrink-0"
                  >
                    Run Judge Review
                  </button>
                </div>
              </div>

              {/* Part VII Structured Record */}
              <div className="space-y-3">
                <div>
                  <div className="font-semibold text-neutral-900 dark:text-neutral-100 mb-1">Claim</div>
                  <p className="text-neutral-700 dark:text-neutral-300 leading-relaxed">{active.claim}</p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-neutral-200 dark:border-neutral-800">
                  <div>
                    <div className="font-semibold text-neutral-900 dark:text-neutral-100 mb-1">
                      Counterargument (Alternative Explanation)
                    </div>
                    <p className="text-neutral-600 dark:text-neutral-400 leading-relaxed">{active.counterargument}</p>
                  </div>
                  <div>
                    <div className="font-semibold text-neutral-900 dark:text-neutral-100 mb-1">
                      Boundary Proof &amp; Impact
                    </div>
                    <p className="text-neutral-600 dark:text-neutral-400 leading-relaxed">
                      {active.boundaryProof} {active.impact}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-neutral-200 dark:border-neutral-800">
                  <div>
                    <div className="font-semibold text-neutral-900 dark:text-neutral-100 mb-1">Original Evidence</div>
                    <ul className="list-disc pl-4 space-y-1 text-neutral-600 dark:text-neutral-400">
                      {active.evidence.map((ev, i) => <li key={i} className="break-words">{ev}</li>)}
                    </ul>
                  </div>
                  <div>
                    <div className="font-semibold text-neutral-900 dark:text-neutral-100 mb-1">Unknowns</div>
                    <ul className="list-disc pl-4 space-y-1 text-neutral-600 dark:text-neutral-400">
                      {active.unknowns.map((u, i) => <li key={i}>{u}</li>)}
                    </ul>
                  </div>
                </div>
              </div>

              {/* Source References & Bounded Execution Records */}
              <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-2">
                <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                  Original Source References &amp; Execution Outputs
                </div>
                {active.sourceRefs.map((sr, i) => (
                  <div key={i} className="p-2.5 bg-neutral-50 dark:bg-neutral-800/40 rounded font-mono text-[11px]">
                    <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                      {sr.file}:{sr.line ?? '?'} ({sr.symbol})
                    </div>
                    <div className="text-neutral-600 dark:text-neutral-400 mt-0.5 break-all">{sr.snippet}</div>
                  </div>
                ))}
                {active.executionIds.map(eid => {
                  const rec = execMap.get(eid);
                  if (!rec) return <div key={eid} className="font-mono text-[11px] text-neutral-500">Exec: {eid}</div>;
                  return (
                    <div key={eid} className="p-3 bg-neutral-950 text-neutral-100 rounded font-mono text-[11px] space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-neutral-400">
                        <span>{rec.execId} · {rec.scope} · status={rec.status} · exit={rec.exitCode}</span>
                        <span className="tabular-nums">{rec.durationMs}ms · redacted={String(rec.secretRedacted)}</span>
                      </div>
                      {rec.stdoutRedacted && <pre className="whitespace-pre-wrap text-emerald-400 break-words">{rec.stdoutRedacted}</pre>}
                      {rec.stderrRedacted && <pre className="whitespace-pre-wrap text-rose-400 break-words">{rec.stderrRedacted}</pre>}
                    </div>
                  );
                })}
              </div>

              {/* Challenger Independence Record */}
              <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-1.5">
                <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                  Challenger Independent Conclusion (Recorded Before Researcher Narrative: {String(active.challengerIndependentConclusion.recordedBeforeResearcherFinal)})
                </div>
                <p className="text-neutral-600 dark:text-neutral-400">
                  {active.challengerIndependentConclusion.explanation || 'Validation pending.'}
                </p>
              </div>

              {/* Judge Interrogation Protocol & Overrides */}
              <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                    Judge Interrogation Verdict:{' '}
                    <span className={`font-mono ${statusTextClass(active.judgeReview.decision)}`}>
                      {active.judgeReview.decision}
                    </span>
                  </div>
                  <span className="text-[11px] font-mono text-neutral-500">{fmtTime(active.judgeReview.reviewedAt)}</span>
                </div>
                <p className="text-neutral-700 dark:text-neutral-300">{active.judgeReview.rationale}</p>
                <div className="text-[11px] font-mono text-neutral-500">
                  Blind-spot check: {active.judgeReview.sharedBlindSpotCheck}
                </div>

                {active.judgeReview.interrogation.length > 0 && (
                  <div className="divide-y divide-neutral-200 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded">
                    {active.judgeReview.interrogation.map((q, idx) => (
                      <div key={idx} className="p-2.5 flex items-start justify-between gap-3">
                        <div className="space-y-0.5">
                          <div className="font-medium text-neutral-900 dark:text-neutral-100">{q.question}</div>
                          <div className="text-neutral-600 dark:text-neutral-400">{q.assessment}</div>
                        </div>
                        <span className={`font-mono text-[11px] font-semibold shrink-0 ${q.satisfied ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                          {q.satisfied ? 'PASS' : 'FAIL'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={judgeNote}
                    onChange={e => setJudgeNote(e.target.value)}
                    placeholder="Optional Judge/Operator review rationale..."
                    className="flex-1 min-w-[200px] px-2.5 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                  />
                  {(['ACCEPTED_CONFIRMED', 'DOWNGRADED', 'NEEDS_REPRODUCTION', 'REJECTED', 'REOPENED'] as const).map(dec => (
                    <button
                      key={dec}
                      onClick={() => onJudgeFinding(active.findingId, dec, judgeNote || undefined)}
                      disabled={Boolean(busyAction)}
                      className="px-2.5 py-1.5 text-[11px] font-medium border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
                    >
                      {dec}
                    </button>
                  ))}
                </div>
              </div>

              {/* Layer C Remediation & Regression */}
              <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                    Layer C Remediation &amp; Regression Verification
                  </div>
                  <span className={`font-mono text-[11px] font-semibold ${statusTextClass(active.remediation.status)}`}>
                    Remediation: {active.remediation.status}
                  </span>
                </div>
                <p className="text-neutral-700 dark:text-neutral-300">{active.remediation.proposalSummary}</p>
                <div className="font-mono text-[11px] text-neutral-500">
                  Target: {active.remediation.targetRelPath || 'N/A'} · Protected Path Gate: {String(active.remediation.protectedControlPathBlocked)} · Rollback Snapshot: {active.remediation.rollbackSnapshot || 'Not created yet'}
                </div>
                <div className="font-mono text-[11px] text-neutral-600 dark:text-neutral-400">
                  Regression Spec: {active.regression.testSpec} · Passed: {String(active.regression.passed)} · Last Exec: {active.regression.lastExecId || 'Never'}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => onRemediationAction(active.findingId, 'APPROVE')}
                    disabled={Boolean(busyAction) || active.rejected}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 rounded disabled:opacity-40 whitespace-nowrap shrink-0"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Approve Remediation</span>
                  </button>
                  <button
                    onClick={() => onRemediationAction(active.findingId, 'ROLLBACK')}
                    disabled={Boolean(busyAction)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    <span>Rollback</span>
                  </button>
                  <button
                    onClick={() => onRegressionRun(active.findingId)}
                    disabled={Boolean(busyAction)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Run Regression Test</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Bounded Experiment Execution Engine (Part IV) */}
      <section className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
            <Terminal className="w-4 h-4 text-neutral-600 dark:text-neutral-400" />
            <span>Bounded Experimental Execution Engine (Disposable os.tmpdir() Fixtures)</span>
          </h3>
          <p className="text-xs text-neutral-500 mt-1">
            Enforces scope allowlists, 128 MB heap ceiling, execution timeouts, secret redaction, and rejects forbidden metadata/credential targets.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-4 gap-2 text-xs">
          <select
            value={expScope}
            onChange={e => setExpScope(e.target.value)}
            className="px-2.5 py-2 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
          >
            <option value="ISOLATED_FIXTURE_PROBE">ISOLATED_FIXTURE_PROBE</option>
            <option value="READ_INSPECTION">READ_INSPECTION</option>
            <option value="REGRESSION_CHECK">REGRESSION_CHECK</option>
            <option value="HOST_ESCAPE">HOST_ESCAPE (Test Scope Rejection)</option>
          </select>
          <input
            type="text"
            value={expTitle}
            onChange={e => setExpTitle(e.target.value)}
            placeholder="Experiment title..."
            className="lg:col-span-2 px-3 py-2 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
          />
          <button
            onClick={() =>
              onRunBoundedExperiment({
                scope: expScope,
                title: expTitle,
                isolatedNodeScript: expScript,
                timeoutMs: 4000
              })
            }
            disabled={Boolean(busyAction) || !expTitle.trim()}
            className="px-3 py-2 font-semibold bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 rounded disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            Execute Bounded Probe
          </button>
        </div>

        <textarea
          value={expScript}
          onChange={e => setExpScript(e.target.value)}
          rows={3}
          className="w-full p-2.5 text-xs font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
        />

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono tabular-nums">
            <thead className="border-b border-neutral-200 dark:border-neutral-800 text-neutral-500">
              <tr>
                <th className="py-2 pr-3">Exec ID</th>
                <th className="py-2 pr-3">Scope</th>
                <th className="py-2 pr-3">Requester</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Duration</th>
                <th className="py-2 pr-3">Output / Rejection</th>
                <th className="py-2">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
              {executions.slice(0, 15).map(ex => (
                <tr key={ex.execId} className="align-top">
                  <td className="py-2 pr-3 whitespace-nowrap">{ex.execId}</td>
                  <td className="py-2 pr-3 whitespace-nowrap">{ex.scope}</td>
                  <td className="py-2 pr-3 whitespace-nowrap">{ex.requestedBy}</td>
                  <td className={`py-2 pr-3 whitespace-nowrap font-semibold ${statusTextClass(ex.status)}`}>
                    {ex.status}
                  </td>
                  <td className="py-2 pr-3 whitespace-nowrap">{ex.durationMs}ms</td>
                  <td className="py-2 pr-3 text-[11px] max-w-[380px] truncate text-neutral-600 dark:text-neutral-400">
                    {ex.rejectionReason || ex.stdoutRedacted || ex.stderrRedacted || ex.title}
                  </td>
                  <td className="py-2 whitespace-nowrap">
                    <button
                      onClick={() => onCancelExperiment(ex.execId)}
                      className="text-[11px] underline text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100"
                    >
                      Cancel
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};

// =========================================================================
// PANEL 3: ASSUMPTION ATTACK MATRIX & 10 CONTRADICTION SEARCHES (PART III)
// =========================================================================

export const AssumptionsAndContradictionsPanel: React.FC<{
  lab: BlackoutLabSnapshotClient;
  busyAction: string | null;
  onRerunContradictions: () => Promise<void>;
}> = ({ lab, busyAction, onRerunContradictions }) => {
  return (
    <div className="space-y-6">
      {/* 10 Required Contradiction Searches */}
      <section className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              10-Axis Contradiction Search Engine
            </h3>
            <div className="text-xs font-mono tabular-nums text-neutral-500">
              {lab.contradictions.filter(c => c.contradictionFound).length} contradictions detected across {lab.contradictions.length} comparisons
            </div>
          </div>
          <button
            onClick={onRerunContradictions}
            disabled={Boolean(busyAction)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'contradictions' ? 'animate-spin' : ''}`} />
            <span>Re-Run Contradiction Searches</span>
          </button>
        </div>

        <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
          {lab.contradictions.map(c => (
            <div key={c.contradictionId} className="p-4 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                  {String(c.axisNumber).padStart(2, '0')}. {c.title}
                </div>
                <div className="flex items-center gap-2 font-mono text-[11px]">
                  <span className={c.contradictionFound ? 'text-rose-700 dark:text-rose-400 font-semibold' : 'text-emerald-700 dark:text-emerald-400 font-semibold'}>
                    {c.contradictionFound ? 'CONTRADICTION DETECTED' : 'CONSISTENT'}
                  </span>
                  <span aria-hidden="true" className="text-neutral-400">·</span>
                  <span className={statusTextClass(c.severity)}>{c.severity}</span>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-neutral-600 dark:text-neutral-400">
                <div>
                  <span className="font-medium text-neutral-800 dark:text-neutral-200">Claimed / Documented: </span>
                  {c.documentedOrClaimed}
                </div>
                <div>
                  <span className="font-medium text-neutral-800 dark:text-neutral-200">Observed Actual: </span>
                  {c.observedActual}
                </div>
              </div>
              <div className="text-[11px] font-mono text-neutral-500">
                Files: {c.sourceFiles.join(', ')} · {c.evidenceDetails}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Assumption Attack Matrix */}
      <section className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-neutral-200 dark:border-neutral-800">
          <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
            Assumption Attack Matrix ({lab.assumptions.length} Tracked Components)
          </h3>
          <p className="text-xs text-neutral-500 mt-0.5">
            Tracks documented properties vs actual implementation vs live runtime observation across all 8 trust surfaces.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-neutral-200 dark:border-neutral-800 text-neutral-500 font-mono">
              <tr>
                <th className="p-3">Component / Surface</th>
                <th className="p-3">Challenged Assumption</th>
                <th className="p-3">Research Status</th>
                <th className="p-3">Failure Status</th>
                <th className="p-3">Last Experiment</th>
                <th className="p-3">Unverified Questions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800 align-top">
              {lab.assumptions.map(a => (
                <tr key={a.assumptionId} className="hover:bg-neutral-50 dark:hover:bg-neutral-800/30">
                  <td className="p-3 font-mono">
                    <div className="font-semibold text-neutral-900 dark:text-neutral-100">{a.component}</div>
                    <div className="text-[11px] text-neutral-500">{a.surface}</div>
                  </td>
                  <td className="p-3 max-w-[340px] space-y-1">
                    <div className="font-medium text-neutral-900 dark:text-neutral-100">{a.assumption}</div>
                    <div className="text-[11px] text-neutral-500">Observed: {a.runtimeObservation}</div>
                  </td>
                  <td className={`p-3 font-mono text-[11px] font-semibold whitespace-nowrap ${statusTextClass(a.researchStatus)}`}>
                    {a.researchStatus}
                  </td>
                  <td className={`p-3 font-mono text-[11px] font-semibold whitespace-nowrap ${statusTextClass(a.failureStatus)}`}>
                    {a.failureStatus}
                  </td>
                  <td className="p-3 font-mono tabular-nums text-[11px] text-neutral-500 whitespace-nowrap">
                    <div>{a.lastExperimentId || 'None'}</div>
                    <div>Attempts: {a.testsAttempted}</div>
                  </td>
                  <td className="p-3 text-[11px] text-neutral-600 dark:text-neutral-400 max-w-[240px]">
                    {a.unverifiedQuestions.join(' · ')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};

// =========================================================================
// PANEL 4: VULNERABILITY INTELLIGENCE & HISTORICAL SBOM DIFF (PART V)
// =========================================================================

export const VulnerabilityIntelPanel: React.FC<{
  lab: BlackoutLabSnapshotClient;
  busyAction: string | null;
  onRefreshCve: (queryOsvLive: boolean) => Promise<void>;
}> = ({ lab, busyAction, onRefreshCve }) => {
  return (
    <div className="space-y-6">
      {/* Historical SBOM Diff */}
      <section className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              Vulnerability Intelligence &amp; Historical SBOM Diff
            </h3>
            <div className="text-xs font-mono tabular-nums text-neutral-500 mt-0.5">
              Components: {lab.sbomDiff.totalComponents} · Lockfile drift warnings: {lab.sbomDiff.lockfileMismatchCount} · Previous baseline: {fmtTime(lab.sbomDiff.previousCapturedAt)}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => onRefreshCve(false)}
              disabled={Boolean(busyAction)}
              className="px-3 py-1.5 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
            >
              Verify Local CVE Floor
            </button>
            <button
              onClick={() => onRefreshCve(true)}
              disabled={Boolean(busyAction)}
              className="px-3 py-1.5 text-xs font-semibold bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 rounded-md hover:opacity-90 whitespace-nowrap shrink-0"
            >
              {busyAction === 'cve' ? 'Querying OSV.dev...' : 'Query Live OSV.dev Batch'}
            </button>
          </div>
        </div>
        <div className="text-xs font-mono text-neutral-600 dark:text-neutral-400">
          Added: {lab.sbomDiff.addedPackages.length} · Removed: {lab.sbomDiff.removedPackages.length} · Version Changes: {lab.sbomDiff.versionChanged.length}
        </div>
      </section>

      {/* CVE Reachability Table */}
      <section className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-neutral-200 dark:border-neutral-800 text-neutral-500 font-mono">
              <tr>
                <th className="p-3">CVE / Advisory</th>
                <th className="p-3">Component &amp; Version</th>
                <th className="p-3">Severity</th>
                <th className="p-3">Reachability Assessment</th>
                <th className="p-3">Evidence &amp; Prerequisites</th>
                <th className="p-3">Patch &amp; Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800 align-top">
              {lab.cveIntel.map(item => (
                <tr key={item.intelId} className="hover:bg-neutral-50 dark:hover:bg-neutral-800/30">
                  <td className="p-3 font-mono whitespace-nowrap">
                    <a
                      href={item.advisoryUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline font-semibold text-neutral-900 dark:text-neutral-100"
                    >
                      {item.cveId}
                    </a>
                    <div className="text-[11px] text-neutral-500">{item.advisorySource}</div>
                  </td>
                  <td className="p-3 font-mono tabular-nums">
                    <div className="font-semibold text-neutral-900 dark:text-neutral-100">{item.affectedComponent}</div>
                    <div className="text-[11px] text-neutral-500">
                      Installed: {item.installedVersion} · Fixed: {item.fixedVersion}
                    </div>
                  </td>
                  <td className="p-3 font-mono tabular-nums whitespace-nowrap">
                    <span className={`font-semibold ${statusTextClass(item.severity)}`}>{item.severity}</span>
                    {item.cvssScore !== null && (
                      <div className="text-[11px] text-neutral-500">CVSS {item.cvssScore}</div>
                    )}
                  </td>
                  <td className={`p-3 font-mono text-[11px] font-semibold whitespace-nowrap ${statusTextClass(item.reachability)}`}>
                    <div>{item.reachability}</div>
                    <div className="text-neutral-500 font-normal">{item.reproductionStatus}</div>
                  </td>
                  <td className="p-3 max-w-[340px] space-y-1 text-neutral-600 dark:text-neutral-400">
                    <div>{item.evidence}</div>
                    <div className="text-[11px] text-neutral-500">
                      Prerequisites: {item.exploitabilityPrerequisites.join('; ')}
                    </div>
                  </td>
                  <td className="p-3 font-mono text-[11px]">
                    <div className={`font-semibold ${statusTextClass(item.remediationStatus)}`}>{item.remediationStatus}</div>
                    <div className="text-neutral-500 mt-0.5">{item.patchAvailability}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
