import React, { useState, useEffect, useCallback } from 'react';
import {
  Activity,
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  FileCheck2,
  History,
  KeyRound,
  Layers,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Unlock,
  XCircle
} from 'lucide-react';
import { apiAuthFetch } from '../utils/workspaceApi';

export interface DurableJobClientRecord {
  jobId: string;
  sessionId: string | null;
  source: 'chief-engineer' | 'manual-stream' | 'worker-action';
  owner: string;
  target: string;
  title: string;
  status: string;
  retryCount: number;
  maxRetries: number;
  leaseHolder: string | null;
  fencingToken: number;
  leaseAcquiredAt: string | null;
  leaseExpiresAt: string | null;
  heartbeatAt: string | null;
  leaseStatus: 'unleased' | 'active' | 'expired' | 'released';
  latestCheckpointId: string | null;
  failureCategory: string | null;
  failureMessage: string | null;
  resumable: boolean;
  nonResumableReason: string | null;
  verified: boolean;
  verification: {
    passed: boolean;
    checks: {
      workFinished: boolean;
      validationPassed: boolean;
      evidenceStored: boolean;
      finalResultWritten: boolean;
    };
    failedChecks: string[];
    evidenceCountAtCheck: number;
    notes?: string;
    checkedAt: string;
    checkedBy: string;
  } | null;
  finalResult: any | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
  evidenceCount?: number;
  latestCheckpoint?: JobCheckpointClientRecord | null;
}

export interface JobCheckpointClientRecord {
  checkpointId: string;
  jobId: string;
  sessionId: string | null;
  stepIndex: number;
  stepName: string;
  valid: boolean;
  stateSnapshot: Record<string, any>;
  partialOutputs: Record<string, any>;
  recoveryNotes: string;
  createdAt: string;
}

export interface JobEvidenceClientEntry {
  evidenceId: string;
  seq: number;
  jobId: string;
  sessionId: string | null;
  actor: string;
  action: string;
  timestamp: string;
  inputSummary: string;
  outputSummary: string;
  checkpointId: string | null;
  stateTransition: string;
  errorDetails: string | null;
  verificationResult: Record<string, any> | null;
  payloadSha256: string;
}

export interface DurableJobCountsClient {
  total: number;
  active: number;
  queued: number;
  leased: number;
  running: number;
  paused: number;
  waitingForApproval: number;
  retrying: number;
  stale: number;
  completed: number;
  failed: number;
  cancelled: number;
  resumable: number;
}

interface DurableJobsPanelProps {
  sessionIdFilter?: string;
  onJobMutated?: () => void;
}

function jobStatusBadge(status: string, verified: boolean): string {
  switch (status) {
    case 'completed':
      return verified
        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
        : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-300 dark:border-amber-800';
    case 'running':
    case 'leased':
    case 'retrying':
      return 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300 border-sky-300 dark:border-sky-800';
    case 'waiting_for_approval':
    case 'stale':
      return 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-300 dark:border-amber-800';
    case 'queued':
    case 'paused':
      return 'bg-neutral-200 text-neutral-800 dark:bg-neutral-800 dark:text-neutral-200 border-neutral-300 dark:border-neutral-700';
    case 'failed':
    case 'cancelled':
      return 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border-rose-300 dark:border-rose-800';
    default:
      return 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300 border-neutral-300 dark:border-neutral-700';
  }
}

export const DurableJobsPanel: React.FC<DurableJobsPanelProps> = ({
  sessionIdFilter,
  onJobMutated
}) => {
  const [jobs, setJobs] = useState<DurableJobClientRecord[]>([]);
  const [counts, setCounts] = useState<DurableJobCountsClient | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedJobId, setSelectedJobId] = useState<string>('');
  const [selectedDetail, setSelectedDetail] = useState<{
    job: DurableJobClientRecord;
    checkpoints: JobCheckpointClientRecord[];
    evidence: JobEvidenceClientEntry[];
  } | null>(null);
  const [ledgerItems, setLedgerItems] = useState<JobEvidenceClientEntry[]>([]);
  const [ledgerView, setLedgerView] = useState<'selected' | 'global'>('selected');
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const loadJobs = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (statusFilter === 'resumable') {
        qs.set('resumable', 'true');
      } else if (statusFilter !== 'all') {
        qs.set('status', statusFilter);
      }
      if (sessionIdFilter) {
        qs.set('sessionId', sessionIdFilter);
      }
      if (searchQuery.trim()) {
        qs.set('q', searchQuery.trim());
      }
      qs.set('limit', '100');

      const res = await apiAuthFetch(`/api/v1/jobs?${qs.toString()}`);
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) {
        const list = (json.data?.jobs || []) as DurableJobClientRecord[];
        setJobs(list);
        setCounts(json.data?.counts || null);
        setSelectedJobId(prev => {
          if (prev && list.some(j => j.jobId === prev)) return prev;
          return list[0]?.jobId || '';
        });
      }
    } finally {
      setLoading(false);
    }
  }, [statusFilter, sessionIdFilter, searchQuery]);

  const loadJobDetail = useCallback(async (jobId: string) => {
    if (!jobId) {
      setSelectedDetail(null);
      return;
    }
    const res = await apiAuthFetch(`/api/v1/jobs/${encodeURIComponent(jobId)}`);
    const json = await res.json().catch(() => ({}));
    if (res.ok && json.success && json.data?.job) {
      setSelectedDetail({
        job: json.data.job,
        checkpoints: json.data.checkpoints || [],
        evidence: json.data.evidence || []
      });
    }
  }, []);

  const loadGlobalEvidence = useCallback(async () => {
    const qs = new URLSearchParams();
    if (sessionIdFilter) qs.set('sessionId', sessionIdFilter);
    qs.set('limit', '100');
    const res = await apiAuthFetch(`/api/v1/evidence?${qs.toString()}`);
    const json = await res.json().catch(() => ({}));
    if (res.ok && json.success) {
      setLedgerItems(json.data?.items || []);
    }
  }, [sessionIdFilter]);

  useEffect(() => {
    loadJobs();
    loadGlobalEvidence();
  }, [loadJobs, loadGlobalEvidence]);

  useEffect(() => {
    if (selectedJobId) {
      loadJobDetail(selectedJobId);
    } else {
      setSelectedDetail(null);
    }
  }, [selectedJobId, loadJobDetail]);

  const runRecoveryAction = async (
    label: string,
    path: string,
    body?: Record<string, any>
  ) => {
    setBusyAction(label);
    setNotice(null);
    try {
      const res = await apiAuthFetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {})
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        setNotice({
          kind: 'error',
          text: `${label} failed [${json?.error?.code || res.status}]: ${json?.error?.message || 'Request failed'}`
        });
      } else {
        const extra = json.data?.idempotent
          ? ' (idempotent: already completed & verified)'
          : json.data?.sweptCount !== undefined
            ? ` (swept ${json.data.sweptCount} stale job(s))`
            : '';
        setNotice({ kind: 'ok', text: `${label} succeeded${extra}.` });
      }
      await loadJobs();
      if (selectedJobId) await loadJobDetail(selectedJobId);
      await loadGlobalEvidence();
      onJobMutated?.();
    } catch (err: any) {
      setNotice({ kind: 'error', text: `${label} error: ${err?.message || String(err)}` });
    } finally {
      setBusyAction(null);
    }
  };

  const detailJob = selectedDetail?.job || null;
  const filterTabs: Array<{ id: string; label: string; count?: number }> = [
    { id: 'all', label: 'All Jobs', count: counts?.total },
    { id: 'active', label: 'Active', count: counts?.active },
    { id: 'queued', label: 'Queued', count: counts?.queued },
    { id: 'leased', label: 'Leased', count: counts?.leased },
    { id: 'stale', label: 'Stale', count: counts?.stale },
    { id: 'resumable', label: 'Resumable', count: counts?.resumable },
    { id: 'failed', label: 'Failed', count: counts?.failed },
    { id: 'completed', label: 'Completed', count: counts?.completed },
    { id: 'cancelled', label: 'Cancelled', count: counts?.cancelled }
  ];

  return (
    <div className="space-y-4">
      {/* Header & Controls */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
              <Layers className="w-4 h-4" />
              <span>Durable Execution, Recovery &amp; Evidence Ledger</span>
              {sessionIdFilter && (
                <span className="px-2 py-0.5 text-[10px] font-mono rounded bg-neutral-100 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700">
                  session={sessionIdFilter}
                </span>
              )}
            </h2>
            <p className="text-xs text-neutral-500">
              SQLite WAL job persistence, fenced leases, step checkpoints, 4-gate completion verification, and SHA-256 append-only evidence.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => runRecoveryAction('Sweep Stale Leases', '/api/v1/jobs/sweep-stale', {})}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 rounded hover:bg-amber-50 dark:hover:bg-amber-950/40 disabled:opacity-40"
            >
              <Clock className="w-3.5 h-3.5" />
              <span>Sweep Stale Leases</span>
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => {
                loadJobs();
                if (selectedJobId) loadJobDetail(selectedJobId);
                loadGlobalEvidence();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Status Filter Pills + Search */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap gap-1.5 text-[11px]">
            {filterTabs.map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-2.5 py-1 rounded border font-mono transition-colors ${
                  statusFilter === tab.id
                    ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 border-neutral-900 dark:border-neutral-100 font-semibold'
                    : 'bg-neutral-50 dark:bg-neutral-950 border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                }`}
              >
                {tab.label}
                {typeof tab.count === 'number' ? ` (${tab.count})` : ''}
              </button>
            ))}
          </div>

          <div className="relative min-w-[220px]">
            <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-2" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Filter jobId, title, failure..."
              className="w-full pl-8 pr-2.5 py-1 text-xs font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
            />
          </div>
        </div>

        {notice && (
          <div
            className={`px-3 py-2 rounded border text-xs font-mono flex items-center justify-between ${
              notice.kind === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
            }`}
          >
            <span>{notice.text}</span>
            <button onClick={() => setNotice(null)} className="underline text-[11px]">
              Dismiss
            </button>
          </div>
        )}
      </div>

      {/* Main Split Grid: Jobs List + Job Detail / Checkpoints / Evidence */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left List */}
        <div className="lg:col-span-5 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 text-xs font-semibold flex items-center justify-between">
            <span>Durable Jobs ({jobs.length})</span>
            <span className="font-mono text-[11px] text-neutral-500">
              resumable: {counts?.resumable ?? 0} · stale: {counts?.stale ?? 0}
            </span>
          </div>

          <div className="divide-y divide-neutral-200 dark:divide-neutral-800 max-h-[560px] overflow-y-auto">
            {jobs.length === 0 ? (
              <div className="p-6 text-center text-xs text-neutral-500">
                No durable jobs match the active filter. Dispatch a Chief Engineer task or run an interactive prompt to generate durable execution records.
              </div>
            ) : (
              jobs.map(j => (
                <button
                  key={j.jobId}
                  type="button"
                  onClick={() => setSelectedJobId(j.jobId)}
                  className={`w-full text-left p-3 space-y-1.5 transition-colors ${
                    selectedJobId === j.jobId
                      ? 'bg-neutral-100 dark:bg-neutral-800/70'
                      : 'hover:bg-neutral-50 dark:hover:bg-neutral-800/30'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                      {j.title}
                    </span>
                    <span className={`px-1.5 py-0.5 text-[10px] font-mono rounded border shrink-0 ${jobStatusBadge(j.status, j.verified)}`}>
                      {j.status}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10px] font-mono text-neutral-500">
                    <span className="truncate max-w-[160px]">{j.jobId}</span>
                    <span>src:{j.source}</span>
                    <span>lease:{j.leaseStatus}#{j.fencingToken}</span>
                    <span>ev:{j.evidenceCount ?? 0}</span>
                    {j.verified && <span className="text-emerald-600 dark:text-emerald-400 font-semibold">VERIFIED</span>}
                    {j.resumable && <span className="text-sky-600 dark:text-sky-400 font-semibold">RESUMABLE</span>}
                  </div>

                  {j.failureCategory && (
                    <div className="text-[10px] font-mono text-rose-700 dark:text-rose-300 truncate">
                      [{j.failureCategory}] {j.failureMessage}
                    </div>
                  )}
                </button>
              ))
            )}
          </div>
        </div>

        {/* Right Detail Panel */}
        <div className="lg:col-span-7 space-y-4">
          {!detailJob ? (
            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-8 text-center text-xs text-neutral-500">
              Select a durable job to inspect its fenced lease, verification gate, checkpoints, typed failures, and append-only evidence ledger.
            </div>
          ) : (
            <>
              {/* Job Recovery Controls & Metadata */}
              <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">{detailJob.title}</h3>
                      <span className={`px-2 py-0.5 text-[10px] font-mono font-semibold rounded border ${jobStatusBadge(detailJob.status, detailJob.verified)}`}>
                        {detailJob.status}
                      </span>
                      {detailJob.verified ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Gate Verified</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono rounded bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 border border-neutral-300 dark:border-neutral-700">
                          <AlertTriangle className="w-3 h-3" />
                          <span>Unverified</span>
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-neutral-500 flex flex-wrap gap-x-3 gap-y-0.5">
                      <span>jobId: {detailJob.jobId}</span>
                      <span>owner: {detailJob.owner}</span>
                      <span>target: {detailJob.target}</span>
                      <span>retries: {detailJob.retryCount}/{detailJob.maxRetries}</span>
                    </div>
                  </div>
                </div>

                {/* Typed Failure Banner */}
                {detailJob.failureCategory && (
                  <div className="p-2.5 rounded bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 font-mono text-[11px] space-y-1">
                    <div className="font-bold text-rose-800 dark:text-rose-200 flex items-center gap-1.5">
                      <ShieldAlert className="w-3.5 h-3.5" />
                      <span>Typed Failure: {detailJob.failureCategory}</span>
                    </div>
                    <div className="text-rose-700 dark:text-rose-300 break-words">{detailJob.failureMessage}</div>
                  </div>
                )}

                {/* Non-resumable note */}
                {!detailJob.resumable && detailJob.nonResumableReason && (
                  <div className="p-2 rounded bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 font-mono text-[11px] text-neutral-600 dark:text-neutral-400">
                    nonResumableReason: {detailJob.nonResumableReason}
                  </div>
                )}

                {/* Lease & Heartbeat Status */}
                <div className="p-2.5 rounded bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 font-mono text-[11px] grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div>
                    <div className="text-neutral-500 text-[10px]">Lease Status</div>
                    <div className="font-semibold">{detailJob.leaseStatus}</div>
                  </div>
                  <div>
                    <div className="text-neutral-500 text-[10px]">Holder</div>
                    <div className="font-semibold truncate">{detailJob.leaseHolder || 'none'}</div>
                  </div>
                  <div>
                    <div className="text-neutral-500 text-[10px]">Fencing Token</div>
                    <div className="font-semibold">#{detailJob.fencingToken}</div>
                  </div>
                  <div>
                    <div className="text-neutral-500 text-[10px]">Last Heartbeat</div>
                    <div className="font-semibold truncate">
                      {detailJob.heartbeatAt ? new Date(detailJob.heartbeatAt).toLocaleTimeString() : 'n/a'}
                    </div>
                  </div>
                </div>

                {/* Permission-Checked Recovery Actions */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() =>
                      runRecoveryAction('Resume Job', `/api/v1/jobs/${encodeURIComponent(detailJob.jobId)}/resume`, {
                        waitForCompletion: true
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded hover:opacity-90 disabled:opacity-40"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Resume (Idempotent)</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null || !['failed', 'stale', 'paused'].includes(detailJob.status)}
                    onClick={() =>
                      runRecoveryAction('Retry Job', `/api/v1/jobs/${encodeURIComponent(detailJob.jobId)}/retry`, {
                        waitForCompletion: true
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium border border-sky-300 dark:border-sky-800 text-sky-800 dark:text-sky-300 rounded hover:bg-sky-50 dark:hover:bg-sky-950/40 disabled:opacity-40"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Retry</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null || detailJob.leaseStatus !== 'active'}
                    onClick={() =>
                      runRecoveryAction('Heartbeat Job', `/api/v1/jobs/${encodeURIComponent(detailJob.jobId)}/heartbeat`, {
                        fencingToken: detailJob.fencingToken,
                        progressNote: 'Manual operator heartbeat'
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40"
                  >
                    <Activity className="w-3.5 h-3.5" />
                    <span>Heartbeat</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null || detailJob.leaseStatus === 'released' || detailJob.leaseStatus === 'unleased'}
                    onClick={() =>
                      runRecoveryAction('Release Stuck Lease', `/api/v1/jobs/${encodeURIComponent(detailJob.jobId)}/release-lease`, {
                        reason: 'Released via Durable Jobs UI'
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 rounded hover:bg-amber-50 dark:hover:bg-amber-950/40 disabled:opacity-40"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    <span>Release Lease</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null || ['completed', 'cancelled'].includes(detailJob.status)}
                    onClick={() =>
                      runRecoveryAction('Cancel Job', `/api/v1/jobs/${encodeURIComponent(detailJob.jobId)}/cancel`, {
                        reason: 'Cancelled from Durable Jobs UI'
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 rounded hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-40"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    <span>Cancel</span>
                  </button>
                </div>

                {/* 4-Part Verification Gate */}
                <div className="border border-neutral-200 dark:border-neutral-800 rounded p-3 space-y-2">
                  <div className="font-semibold flex items-center justify-between">
                    <span className="flex items-center gap-1.5">
                      <FileCheck2 className="w-3.5 h-3.5" />
                      <span>Completion Verification Gate</span>
                    </span>
                    <span className="font-mono text-[11px] text-neutral-500">
                      {detailJob.verification ? `checked ${new Date(detailJob.verification.checkedAt).toLocaleTimeString()}` : 'pending completion'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-[11px]">
                    {(
                      [
                        ['workFinished', 'Work Finished'],
                        ['validationPassed', 'Validation Passed'],
                        ['evidenceStored', 'Evidence Stored'],
                        ['finalResultWritten', 'Result Written']
                      ] as const
                    ).map(([key, label]) => {
                      const val = detailJob.verification?.checks?.[key];
                      return (
                        <div key={key} className="p-2 rounded bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 flex items-center gap-1.5">
                          {val === true ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          ) : val === false ? (
                            <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                          ) : (
                            <Clock className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                          )}
                          <span className="truncate">{label}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Checkpoints Section */}
              <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2.5 text-xs">
                <div className="font-semibold flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>Checkpoints ({selectedDetail?.checkpoints.length || 0})</span>
                  </span>
                  <span className="font-mono text-[11px] text-neutral-500">
                    latest: {detailJob.latestCheckpointId || 'none'}
                  </span>
                </div>

                {!selectedDetail || selectedDetail.checkpoints.length === 0 ? (
                  <div className="text-[11px] font-mono text-neutral-500">No checkpoints recorded yet for this job.</div>
                ) : (
                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {selectedDetail.checkpoints.map(cp => (
                      <div key={cp.checkpointId} className="p-2.5 rounded bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 font-mono text-[11px] space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold">
                            step #{cp.stepIndex} · {cp.stepName}
                          </span>
                          <span className={cp.valid ? 'text-emerald-600 font-semibold' : 'text-rose-600 font-semibold'}>
                            {cp.valid ? 'VALID' : 'STALE/INVALID'}
                          </span>
                        </div>
                        <div className="text-neutral-600 dark:text-neutral-400">{cp.recoveryNotes}</div>
                        <div className="text-[10px] text-neutral-500">{cp.checkpointId} · {new Date(cp.createdAt).toLocaleString()}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Append-Only Evidence Ledger */}
              <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5" />
                    <span>
                      Append-Only Evidence Ledger ({ledgerView === 'selected' ? selectedDetail?.evidence.length || 0 : ledgerItems.length})
                    </span>
                  </span>
                  <div className="flex items-center gap-1 text-[11px] font-mono">
                    <button
                      type="button"
                      onClick={() => setLedgerView('selected')}
                      className={`px-2 py-0.5 rounded border ${
                        ledgerView === 'selected'
                          ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 border-neutral-900'
                          : 'border-neutral-300 dark:border-neutral-700 text-neutral-500'
                      }`}
                    >
                      This Job
                    </button>
                    <button
                      type="button"
                      onClick={() => setLedgerView('global')}
                      className={`px-2 py-0.5 rounded border ${
                        ledgerView === 'global'
                          ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 border-neutral-900'
                          : 'border-neutral-300 dark:border-neutral-700 text-neutral-500'
                      }`}
                    >
                      All Evidence ({ledgerItems.length})
                    </button>
                  </div>
                </div>

                <div className="divide-y divide-neutral-200 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded max-h-72 overflow-y-auto">
                  {(ledgerView === 'selected' ? selectedDetail?.evidence || [] : ledgerItems).map(ev => (
                    <div key={ev.evidenceId} className="p-2.5 font-mono text-[11px] space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-neutral-900 dark:text-neutral-100">
                          #{ev.seq} [{ev.action}] {ev.stateTransition}
                        </span>
                        <span className="text-[10px] text-neutral-500 shrink-0">
                          {ev.actor} · {new Date(ev.timestamp).toLocaleTimeString()}
                        </span>
                      </div>
                      <div className="text-neutral-700 dark:text-neutral-300 break-words">{ev.outputSummary}</div>
                      {ev.errorDetails && (
                        <div className="text-rose-600 dark:text-rose-400 break-words">error: {ev.errorDetails}</div>
                      )}
                      <div className="text-[10px] text-neutral-400 truncate">
                        sha256: {ev.payloadSha256}
                        {ev.checkpointId ? ` · chk: ${ev.checkpointId}` : ''}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
