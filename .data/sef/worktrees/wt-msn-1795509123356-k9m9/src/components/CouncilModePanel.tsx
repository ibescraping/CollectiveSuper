import React, { useState, useEffect, useCallback } from 'react';
import {
  Activity,
  AlertTriangle,
  Ban,
  CheckCircle2,
  FileCode2,
  GitCompare,
  History,
  KeyRound,
  Mail,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Unlock,
  Users,
  XCircle
} from 'lucide-react';
import { apiAuthFetch } from '../utils/workspaceApi';

interface ChiefActorClient {
  chiefId: string;
  role: string;
  displayName: string;
  permissionsScope: string;
  canMutateFiles: boolean;
  canApproveSelf: boolean;
  canExecuteChecks: boolean;
  canAdjudicate: boolean;
  canPromote: boolean;
  canRollback: boolean;
  status: string;
  currentTaskId: string | null;
  lastActiveAt: string | null;
  pid: number;
  inboxUnreadCount?: number;
  outboxCount?: number;
}

interface CouncilMessageClient {
  messageId: string;
  seq: number;
  taskId: string;
  senderChief: string;
  recipientChief: string;
  intent: string;
  constraints: string[];
  requiredEvidence: string[];
  stateSnapshot: Record<string, any>;
  timestamp: string;
  outcome: string | null;
  objection: string | null;
  payloadSha256: string;
}

interface CouncilPatchClient {
  patchId: string;
  taskId: string;
  authorChief: string;
  status: string;
  highRisk: boolean;
  riskReasons: string[];
  reason: string;
  expectedEffect: string;
  rollbackNotes: string;
  validationSteps: string[];
  verifierChief: string;
  targetFiles: string[];
  diffSummary: {
    filesChanged: number;
    totalLinesAdded: number;
    totalLinesRemoved: number;
    files: Array<{
      file: string;
      op: string;
      beforeSha256: string | null;
      afterSha256: string;
      linesAdded: number;
      linesRemoved: number;
      unifiedDiff: string;
    }>;
  };
  reviewDecisions: Array<{
    reviewId: string;
    reviewerChief: string;
    decision: string;
    contradictions: string[];
    objection: string | null;
    praises: string[];
    evidenceSummary: string;
    reviewedAt: string;
  }>;
  verificationOutput: {
    verifierChief: string;
    passed: boolean;
    outputSummary: string;
    checks: Array<{
      checkName: string;
      passed: boolean;
      details: string;
      durationMs: number;
    }>;
    verifiedAt: string;
  } | null;
  promotedAt: string | null;
  rolledBackAt: string | null;
  createdAt: string;
}

interface CouncilTaskClient {
  taskId: string;
  goal: string;
  targetScope: string[];
  ownerChief: string;
  lastActorChief: string;
  state: string;
  leaseHolder: string | null;
  fencingToken: number;
  leaseExpiresAt: string | null;
  currentPatchId: string | null;
  highRisk: boolean;
  verificationStatus: string;
  checkpointStep: number;
  plan: {
    planId: string;
    summary: string;
    steps: Array<{ step: number; actor: string; title: string; status: string }>;
    constraints: string[];
    riskIndicators: string[];
  } | null;
  debate: {
    status: string;
    agreementScore: number;
    bestArgumentFor: string;
    bestArgumentAgainst: string;
    contradictions: string[];
    recommendation: string;
    evidenceRefs: string[];
    decidedBy: string | null;
    decidedAt: string | null;
  };
  contradictions: string[];
  stateTransitions: Array<{
    from: string;
    to: string;
    actor: string;
    reason: string;
    timestamp: string;
  }>;
  failureReason: string | null;
  failureCategory: string | null;
  recoveryCount: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

interface CouncilBundleClient {
  task: CouncilTaskClient;
  durableJob: {
    jobId: string;
    status: string;
    leaseStatus: string;
    fencingToken: number;
    retryCount: number;
    maxRetries: number;
    verified: boolean;
    resumable: boolean;
    failureCategory: string | null;
  } | null;
  patches: CouncilPatchClient[];
  messages: CouncilMessageClient[];
  evidence: Array<{
    evidenceId: string;
    seq: number;
    actor: string;
    action: string;
    timestamp: string;
    outputSummary: string;
    stateTransition: string;
    errorDetails: string | null;
    payloadSha256: string;
  }>;
}

interface CouncilModePanelProps {
  onCouncilMutated?: () => void;
}

const PRESET_PLANS = [
  {
    label: 'Safe Pure Probe File',
    goal: 'Compile & verify reversible council probe module in src/utils/__council_ui_probe.ts',
    targetScope: ['src/utils/__council_ui_probe.ts'],
    patchPlan: {
      targetFiles: ['src/utils/__council_ui_probe.ts'],
      reason: 'Verify end-to-end 6-chief patch compiler lifecycle with deterministic rollback.',
      expectedEffect: 'Creates pure exported arithmetic helper with zero external side effects.',
      rollbackNotes: 'Remove newly created src/utils/__council_ui_probe.ts via Recovery Chief snapshot.',
      validationSteps: ['ast-parse', 'security-pattern-gate', 'patch-contract-integrity'],
      verifierAssignment: 'runner-chief',
      operations: [
        {
          op: 'create',
          file: 'src/utils/__council_ui_probe.ts',
          content:
            'export function councilProbeSum(a: number, b: number): number {\n  return a + b;\n}\n'
        }
      ]
    }
  },
  {
    label: 'Auditor Veto Contradiction Probe',
    goal: 'Verify Auditor Chief blocks unsafe dynamic eval() patch before disk write',
    targetScope: ['src/utils/__council_veto_probe.ts'],
    patchPlan: {
      targetFiles: ['src/utils/__council_veto_probe.ts'],
      reason: 'Adversarial self-test confirming Auditor VETO prevents unsafe patch promotion.',
      expectedEffect: 'Expected to halt cleanly in blocked state with zero workspace mutation.',
      rollbackNotes: 'No disk mutation occurs; clean snapshot tracked.',
      validationSteps: ['ast-parse', 'security-pattern-gate'],
      verifierAssignment: 'runner-chief',
      operations: [
        {
          op: 'create',
          file: 'src/utils/__council_veto_probe.ts',
          content:
            'export function unsafeDynamicRun(expr: string): unknown {\n  return eval(expr);\n}\n'
        }
      ]
    }
  }
];

function stateTextTone(state: string): string {
  switch (state) {
    case 'completed':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'blocked':
    case 'failed':
      return 'text-rose-700 dark:text-rose-400';
    case 'waiting_for_input':
      return 'text-amber-700 dark:text-amber-400';
    case 'planning':
    case 'patching':
    case 'reviewing':
    case 'verifying':
    case 'leased':
    case 'resumed':
      return 'text-sky-700 dark:text-sky-400';
    default:
      return 'text-neutral-600 dark:text-neutral-400';
  }
}

export const CouncilModePanel: React.FC<CouncilModePanelProps> = ({ onCouncilMutated }) => {
  const [chiefs, setChiefs] = useState<ChiefActorClient[]>([]);
  const [selectedChiefId, setSelectedChiefId] = useState<string>('');
  const [selectedMailbox, setSelectedMailbox] = useState<{
    chief: ChiefActorClient;
    inbox: CouncilMessageClient[];
    outbox: CouncilMessageClient[];
  } | null>(null);

  const [tasks, setTasks] = useState<CouncilTaskClient[]>([]);
  const [selectedTaskId, setSelectedTaskId] = useState<string>('');
  const [bundle, setBundle] = useState<CouncilBundleClient | null>(null);
  const [stateFilter, setStateFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [detailTab, setDetailTab] = useState<'debate' | 'patches' | 'messages' | 'evidence'>('debate');

  const [goalInput, setGoalInput] = useState(PRESET_PLANS[0].goal);
  const [targetInput, setTargetInput] = useState(PRESET_PLANS[0].targetScope.join(', '));
  const [patchPlanText, setPatchPlanText] = useState(JSON.stringify(PRESET_PLANS[0].patchPlan, null, 2));
  const [autoPromote, setAutoPromote] = useState(false);

  const [msgRecipient, setMsgRecipient] = useState('auditor-chief');
  const [msgSender, setMsgSender] = useState('root-chief');
  const [msgIntent, setMsgIntent] = useState('CHALLENGE');
  const [msgText, setMsgText] = useState('');

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const loadChiefsAndTasks = useCallback(async () => {
    try {
      const [cRes, tRes] = await Promise.all([
        apiAuthFetch('/api/v1/council/chiefs'),
        apiAuthFetch('/api/v1/council/tasks?limit=50')
      ]);
      if (cRes.ok) {
        const cJson = await cRes.json();
        setChiefs(cJson.data?.chiefs || []);
      }
      if (tRes.ok) {
        const tJson = await tRes.json();
        const list: CouncilTaskClient[] = tJson.data?.tasks || [];
        setTasks(list);
        setSelectedTaskId(prev => (prev && list.some(t => t.taskId === prev) ? prev : list[0]?.taskId || ''));
      }
    } catch {
      // ignore non-blocking refresh issues
    }
  }, []);

  const loadTaskBundle = useCallback(async (taskId: string) => {
    if (!taskId) {
      setBundle(null);
      return;
    }
    try {
      const res = await apiAuthFetch(`/api/v1/council/tasks/${encodeURIComponent(taskId)}`);
      if (res.ok) {
        const json = await res.json();
        setBundle(json.data || null);
      }
    } catch {
      // handled cleanly
    }
  }, []);

  const loadMailbox = useCallback(async (chiefId: string) => {
    if (!chiefId) {
      setSelectedMailbox(null);
      return;
    }
    try {
      const res = await apiAuthFetch(`/api/v1/council/chiefs/${encodeURIComponent(chiefId)}/mailbox?limit=30`);
      if (res.ok) {
        const json = await res.json();
        setSelectedMailbox(json.data || null);
      }
    } catch {
      // non-blocking
    }
  }, []);

  useEffect(() => {
    loadChiefsAndTasks();
  }, [loadChiefsAndTasks]);

  useEffect(() => {
    if (selectedTaskId) {
      loadTaskBundle(selectedTaskId);
    }
  }, [selectedTaskId, loadTaskBundle]);

  useEffect(() => {
    if (selectedChiefId) {
      loadMailbox(selectedChiefId);
    }
  }, [selectedChiefId, loadMailbox]);

  const invokeCouncil = async (label: string, path: string, body?: any) => {
    setBusyAction(label);
    setBanner(null);
    try {
      const res = await apiAuthFetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body ?? {})
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.success === false) {
        const errMsg = json.error?.message || `HTTP ${res.status}`;
        setBanner({ kind: 'error', text: `${label}: ${errMsg}` });
        await loadChiefsAndTasks();
        if (selectedTaskId) await loadTaskBundle(selectedTaskId);
        return null;
      }
      setBanner({ kind: 'ok', text: `${label} succeeded.` });
      await loadChiefsAndTasks();
      const targetTaskId = json.data?.task?.taskId || selectedTaskId;
      if (targetTaskId) {
        setSelectedTaskId(targetTaskId);
        await loadTaskBundle(targetTaskId);
      }
      if (selectedChiefId) await loadMailbox(selectedChiefId);
      onCouncilMutated?.();
      return json.data;
    } catch (err: any) {
      setBanner({ kind: 'error', text: `${label}: ${err?.message || 'Request failed'}` });
      return null;
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateAndRun = async (e: React.FormEvent, runImmediately: boolean) => {
    e.preventDefault();
    let parsedPlan: any = null;
    if (patchPlanText.trim()) {
      try {
        parsedPlan = JSON.parse(patchPlanText);
      } catch (err: any) {
        setBanner({ kind: 'error', text: `Invalid PatchPlan JSON: ${err?.message}` });
        return;
      }
    }
    const targetScope = targetInput
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
    const created = await invokeCouncil('Create Council Task', '/api/v1/council/tasks', {
      goal: goalInput.trim(),
      targetScope,
      patchPlan: parsedPlan
    });
    if (created?.task?.taskId && runImmediately) {
      await invokeCouncil('Run 6-Chief Cycle', `/api/v1/council/tasks/${encodeURIComponent(created.task.taskId)}/run`, {
        autoPromote
      });
    }
  };

  const handleSendBusMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bundle?.task || !msgText.trim()) return;
    const isObjection = msgIntent === 'VETO' || msgIntent === 'CHALLENGE';
    const sent = await invokeCouncil('Post Inter-Chief Message', '/api/v1/council/messages', {
      taskId: bundle.task.taskId,
      senderChief: msgSender,
      recipientChief: msgRecipient,
      intent: msgIntent,
      outcome: isObjection ? undefined : msgText.trim(),
      objection: isObjection ? msgText.trim() : undefined
    });
    if (sent) setMsgText('');
  };

  const visibleTasks = tasks.filter(t => {
    if (stateFilter !== 'all' && t.state !== stateFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      return (
        t.taskId.toLowerCase().includes(q) ||
        t.goal.toLowerCase().includes(q) ||
        t.targetScope.some(s => s.toLowerCase().includes(q))
      );
    }
    return true;
  });

  const activeTask = bundle?.task || null;
  const activePatch = bundle?.patches?.[0] || null;

  return (
    <div className="space-y-4">
      {banner && (
        <div
          className={`px-4 py-2.5 rounded-lg border text-xs flex items-center justify-between ${
            banner.kind === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span className="font-mono">{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="underline text-[11px]">
            Dismiss
          </button>
        </div>
      )}

      {/* 6 Independent Chief Actors Strip */}
      <section className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-neutral-800 dark:text-neutral-200" />
            <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-900 dark:text-neutral-100">
              6-Chief Council Actors (Role-Separated Identities & Mailboxes)
            </h2>
          </div>
          <div className="flex items-center gap-2 text-[11px] font-mono text-neutral-500">
            <span>local-first · zero self-approval · append-only bus</span>
            <button
              type="button"
              onClick={() => {
                loadChiefsAndTasks();
                if (selectedTaskId) loadTaskBundle(selectedTaskId);
              }}
              className="inline-flex items-center gap-1 px-2 py-1 border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-300"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Sync</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {chiefs.map(chief => {
            const isSelected = selectedChiefId === chief.chiefId;
            return (
              <button
                key={chief.chiefId}
                type="button"
                onClick={() => setSelectedChiefId(isSelected ? '' : chief.chiefId)}
                className={`text-left p-3 rounded-lg border transition-colors ${
                  isSelected
                    ? 'border-neutral-900 dark:border-neutral-200 bg-neutral-50 dark:bg-neutral-800/70'
                    : 'border-neutral-200 dark:border-neutral-800 hover:bg-neutral-50 dark:hover:bg-neutral-800/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 font-mono">
                    {chief.chiefId}
                  </span>
                  <span className={`text-[11px] font-mono font-medium ${stateTextTone(chief.status)}`}>
                    {chief.status}
                  </span>
                </div>
                <div className="text-[11px] text-neutral-600 dark:text-neutral-400 mt-0.5 truncate">
                  {chief.displayName}
                </div>
                <div className="mt-2 pt-2 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between text-[11px] font-mono tabular-nums text-neutral-500">
                  <span>
                    inbox:{chief.inboxUnreadCount ?? 0} · outbox:{chief.outboxCount ?? 0}
                  </span>
                  <span>pid:{chief.pid}</span>
                </div>
              </button>
            );
          })}
        </div>

        {selectedMailbox && (
          <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
            <div className="space-y-1.5">
              <div className="font-mono text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5" />
                <span>{selectedMailbox.chief.chiefId} Inbox ({selectedMailbox.inbox.length})</span>
              </div>
              <div className="max-h-40 overflow-y-auto divide-y divide-neutral-200 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded">
                {selectedMailbox.inbox.length === 0 ? (
                  <div className="p-2.5 text-[11px] text-neutral-500">No incoming messages.</div>
                ) : (
                  selectedMailbox.inbox.map(m => (
                    <div key={m.messageId} className="p-2 space-y-0.5 text-[11px]">
                      <div className="font-mono flex items-center justify-between text-neutral-700 dark:text-neutral-300">
                        <span>{m.senderChief} · {m.intent}</span>
                        <span className="text-neutral-500 tabular-nums">#{m.seq}</span>
                      </div>
                      <div className="text-neutral-600 dark:text-neutral-400 truncate">
                        {m.objection || m.outcome || m.taskId}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="font-mono text-[11px] font-semibold text-neutral-700 dark:text-neutral-300">
                {selectedMailbox.chief.chiefId} Outbox ({selectedMailbox.outbox.length}) · scope: {selectedMailbox.chief.permissionsScope}
              </div>
              <div className="max-h-40 overflow-y-auto divide-y divide-neutral-200 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded">
                {selectedMailbox.outbox.length === 0 ? (
                  <div className="p-2.5 text-[11px] text-neutral-500">No outgoing messages.</div>
                ) : (
                  selectedMailbox.outbox.map(m => (
                    <div key={m.messageId} className="p-2 space-y-0.5 text-[11px]">
                      <div className="font-mono flex items-center justify-between text-neutral-700 dark:text-neutral-300">
                        <span>to:{m.recipientChief} · {m.intent}</span>
                        <span className="text-neutral-500 tabular-nums">#{m.seq}</span>
                      </div>
                      <div className="text-neutral-600 dark:text-neutral-400 truncate">
                        {m.objection || m.outcome || m.taskId}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Main 12-Col Layout: Create/Queue + Task/Patch Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <aside className="lg:col-span-4 space-y-3">
          {/* Task & Patch Compiler Submission Form */}
          <form
            onSubmit={e => handleCreateAndRun(e, true)}
            className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-3.5 space-y-2.5 text-xs"
          >
            <div className="flex items-center justify-between">
              <span className="font-semibold uppercase tracking-wider text-neutral-700 dark:text-neutral-300">
                New Council Patch Task
              </span>
              <div className="flex items-center gap-1">
                {PRESET_PLANS.map(p => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => {
                      setGoalInput(p.goal);
                      setTargetInput(p.targetScope.join(', '));
                      setPatchPlanText(JSON.stringify(p.patchPlan, null, 2));
                    }}
                    className="px-2 py-0.5 text-[10px] border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-600 dark:text-neutral-300"
                  >
                    {p.label.split(' ')[0]}
                  </button>
                ))}
              </div>
            </div>

            <input
              type="text"
              value={goalInput}
              onChange={e => setGoalInput(e.target.value)}
              placeholder="Goal for the 6-Chief Council..."
              className="w-full px-2.5 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
              required
            />
            <input
              type="text"
              value={targetInput}
              onChange={e => setTargetInput(e.target.value)}
              placeholder="Comma-separated workspace target files"
              className="w-full px-2.5 py-1.5 text-xs font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
              required
            />
            <textarea
              rows={5}
              value={patchPlanText}
              onChange={e => setPatchPlanText(e.target.value)}
              placeholder="Structured PatchPlanInput JSON..."
              className="w-full px-2.5 py-1.5 text-[11px] font-mono bg-neutral-50 dark:bg-neutral-950 border border-neutral-300 dark:border-neutral-700 rounded"
            />
            <label className="inline-flex items-center gap-2 text-[11px] text-neutral-600 dark:text-neutral-400">
              <input
                type="checkbox"
                checked={autoPromote}
                onChange={e => setAutoPromote(e.target.checked)}
              />
              <span>Auto-promote on Auditor approval + Runner verification</span>
            </label>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={busyAction !== null}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 font-semibold text-white bg-neutral-900 dark:bg-neutral-100 dark:text-neutral-900 rounded hover:opacity-90 disabled:opacity-40"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Create & Run Cycle</span>
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={e => handleCreateAndRun(e as any, false)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Queue Only</span>
              </button>
            </div>
          </form>

          {/* Task Queue List */}
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
            <div className="px-3.5 py-2.5 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                <span>Council Tasks ({visibleTasks.length})</span>
                <select
                  value={stateFilter}
                  onChange={e => setStateFilter(e.target.value)}
                  className="text-[11px] font-mono bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded px-1.5 py-0.5"
                >
                  <option value="all">all states</option>
                  <option value="queued">queued</option>
                  <option value="planning">planning</option>
                  <option value="patching">patching</option>
                  <option value="reviewing">reviewing</option>
                  <option value="verifying">verifying</option>
                  <option value="waiting_for_input">waiting_for_input</option>
                  <option value="blocked">blocked</option>
                  <option value="completed">completed</option>
                  <option value="failed">failed</option>
                  <option value="cancelled">cancelled</option>
                </select>
              </div>
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search taskId, goal, or file..."
                className="w-full px-2 py-1 text-[11px] font-mono bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded"
              />
            </div>

            <div className="divide-y divide-neutral-200 dark:divide-neutral-800 max-h-[420px] overflow-y-auto">
              {visibleTasks.length === 0 ? (
                <div className="p-4 text-xs text-neutral-500 text-center">
                  No Council tasks match the current filter.
                </div>
              ) : (
                visibleTasks.map(t => (
                  <button
                    key={t.taskId}
                    type="button"
                    onClick={() => setSelectedTaskId(t.taskId)}
                    className={`w-full text-left p-3 space-y-1 transition-colors ${
                      selectedTaskId === t.taskId
                        ? 'bg-neutral-100 dark:bg-neutral-800/70'
                        : 'hover:bg-neutral-50 dark:hover:bg-neutral-800/30'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                        {t.goal}
                      </span>
                      <span className={`text-[11px] font-mono font-semibold shrink-0 ${stateTextTone(t.state)}`}>
                        {t.state}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-neutral-500 flex items-center justify-between gap-2">
                      <span className="truncate">{t.taskId}</span>
                      <span className="tabular-nums shrink-0">
                        step:{t.checkpointStep}/6 · {t.ownerChief}
                      </span>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </aside>

        {/* RIGHT 8 COLUMNS: Selected Council Task Debate, Patch & Recovery */}
        <section className="lg:col-span-8 space-y-3">
          {!activeTask || !bundle ? (
            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-8 text-center text-xs text-neutral-500">
              Create or select a Council task to inspect multi-chief state transitions, consensus debate, compiled diffs, and recovery checkpoints.
            </div>
          ) : (
            <>
              {/* Task Summary & Recovery Strip */}
              <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">{activeTask.goal}</h3>
                      <span className={`text-xs font-mono font-bold ${stateTextTone(activeTask.state)}`}>
                        {activeTask.state}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-neutral-500 flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums">
                      <span>taskId: {activeTask.taskId}</span>
                      <span>owner: {activeTask.ownerChief}</span>
                      <span>lastActor: {activeTask.lastActorChief}</span>
                      <span>checkpoint: step {activeTask.checkpointStep}/6</span>
                      <span>leaseToken: #{activeTask.fencingToken}</span>
                      {activeTask.highRisk && (
                        <span className="text-amber-700 dark:text-amber-400 font-semibold">high-risk gate active</span>
                      )}
                    </div>
                  </div>
                </div>

                {activeTask.failureReason && (
                  <div className="p-2.5 rounded border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-800 dark:text-rose-200 font-mono">
                    {activeTask.failureCategory ? `[${activeTask.failureCategory}] ` : ''}
                    {activeTask.failureReason}
                  </div>
                )}

                {/* Action & Recovery Controls */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busyAction !== null || ['completed', 'cancelled', 'blocked', 'failed'].includes(activeTask.state)}
                    onClick={() =>
                      invokeCouncil('Run Council Cycle', `/api/v1/council/tasks/${encodeURIComponent(activeTask.taskId)}/run`, {
                        autoPromote
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-neutral-900 dark:bg-neutral-100 dark:text-neutral-900 rounded disabled:opacity-40"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Run Council Cycle</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null || ['completed', 'cancelled'].includes(activeTask.state)}
                    onClick={() =>
                      invokeCouncil('Pause Task', `/api/v1/council/tasks/${encodeURIComponent(activeTask.taskId)}/recover`, {
                        action: 'pause',
                        reason: 'Paused via Council Mode operator UI'
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    <span>Pause</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null || activeTask.state === 'cancelled'}
                    onClick={() =>
                      invokeCouncil('Resume From Checkpoint', `/api/v1/council/tasks/${encodeURIComponent(activeTask.taskId)}/recover`, {
                        action: 'resume',
                        runRemainingSteps: true,
                        reason: 'Resumed via Council Mode UI'
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    <span>Resume</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null || ['completed', 'cancelled'].includes(activeTask.state)}
                    onClick={() =>
                      invokeCouncil('Reclaim Lease', `/api/v1/council/tasks/${encodeURIComponent(activeTask.taskId)}/recover`, {
                        action: 'reclaim-lease',
                        reason: 'Reclaimed via Recovery Chief'
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>Reclaim Lease</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null || !['failed', 'blocked'].includes(activeTask.state)}
                    onClick={() =>
                      invokeCouncil('Retry Task', `/api/v1/council/tasks/${encodeURIComponent(activeTask.taskId)}/recover`, {
                        action: 'retry',
                        reason: 'Retry requested by operator'
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs border border-sky-300 dark:border-sky-800 text-sky-800 dark:text-sky-300 rounded hover:bg-sky-50 dark:hover:bg-sky-950/30 disabled:opacity-40"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Retry</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null || ['completed', 'cancelled'].includes(activeTask.state)}
                    onClick={() =>
                      invokeCouncil('Cancel Task', `/api/v1/council/tasks/${encodeURIComponent(activeTask.taskId)}/recover`, {
                        action: 'cancel',
                        reason: 'Cancelled via Council Mode UI'
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 rounded hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-40"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>Cancel</span>
                  </button>
                </div>

                {/* Sub-navigation tabs */}
                <div className="flex flex-wrap gap-1.5 pt-2 border-t border-neutral-200 dark:border-neutral-800 text-xs">
                  {(
                    [
                      ['debate', `Debate & Consensus (${activeTask.debate.status})`],
                      ['patches', `Compiled Patches (${bundle.patches.length})`],
                      ['messages', `Message Bus (${bundle.messages.length})`],
                      ['evidence', `Evidence Ledger (${bundle.evidence.length})`]
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setDetailTab(id)}
                      className={`px-3 py-1 rounded font-medium ${
                        detailTab === id
                          ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'
                          : 'border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* TAB 1: Debate & Consensus Summary */}
              {detailTab === 'debate' && (
                <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-neutral-200 dark:border-neutral-800">
                    <div className="font-semibold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4" />
                      <span>Root Chief Evidence Adjudication · {activeTask.debate.recommendation}</span>
                    </div>
                    <span className="font-mono text-[11px] tabular-nums text-neutral-500">
                      agreement:{Math.round((activeTask.debate.agreementScore || 0) * 100)}% · {activeTask.debate.status}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="p-3 rounded border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 space-y-1">
                      <div className="font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                        Best Argument For
                      </div>
                      <p className="text-neutral-700 dark:text-neutral-300 leading-relaxed">
                        {activeTask.debate.bestArgumentFor}
                      </p>
                    </div>
                    <div className="p-3 rounded border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 space-y-1">
                      <div className="font-mono text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                        Best Argument Against / Risk
                      </div>
                      <p className="text-neutral-700 dark:text-neutral-300 leading-relaxed">
                        {activeTask.debate.bestArgumentAgainst}
                      </p>
                    </div>
                  </div>

                  {activeTask.debate.contradictions.length > 0 && (
                    <div className="p-3 rounded border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 space-y-1">
                      <div className="font-mono text-[11px] font-semibold text-rose-800 dark:text-rose-200 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        <span>Explicit Contradictions ({activeTask.debate.contradictions.length})</span>
                      </div>
                      <ul className="list-disc pl-4 space-y-0.5 text-rose-700 dark:text-rose-300 font-mono text-[11px]">
                        {activeTask.debate.contradictions.map((c, idx) => (
                          <li key={idx}>{c}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {activeTask.plan && (
                    <div className="space-y-1.5">
                      <div className="font-mono text-[11px] font-semibold text-neutral-600 dark:text-neutral-400">
                        6-Step Gate Pipeline
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                        {activeTask.plan.steps.map(st => (
                          <div
                            key={st.step}
                            className="p-2 rounded border border-neutral-200 dark:border-neutral-800 text-[11px] font-mono flex items-center justify-between gap-2"
                          >
                            <span className="truncate">
                              {st.step}. {st.actor}
                            </span>
                            <span className={stateTextTone(st.status)}>{st.status}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: Patch Compiler, Diffs & Gate Controls */}
              {detailTab === 'patches' && (
                <div className="space-y-3">
                  {bundle.patches.length === 0 ? (
                    <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-6 text-center text-xs text-neutral-500">
                      No patches compiled yet for this task.
                    </div>
                  ) : (
                    bundle.patches.map(patch => (
                      <div
                        key={patch.patchId}
                        className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="space-y-0.5">
                            <div className="font-mono font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
                              <GitCompare className="w-4 h-4" />
                              <span>{patch.patchId}</span>
                              <span>·</span>
                              <span className={stateTextTone(patch.status.toLowerCase())}>{patch.status}</span>
                            </div>
                            <div className="text-[11px] font-mono text-neutral-500 tabular-nums">
                              +{patch.diffSummary.totalLinesAdded}/-{patch.diffSummary.totalLinesRemoved} lines · {patch.diffSummary.filesChanged} file(s) · verifier: {patch.verifierChief}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busyAction !== null || ['PROMOTED', 'ROLLED_BACK', 'VETOED'].includes(patch.status)}
                              onClick={() =>
                                invokeCouncil('Auditor Review & Verify', `/api/v1/council/patches/${encodeURIComponent(patch.patchId)}/review`, {
                                  reviewerChief: 'auditor-chief',
                                  runVerification: true
                                })
                              }
                              className="px-2.5 py-1 text-[11px] font-medium border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40"
                            >
                              Audit & Verify
                            </button>
                            <button
                              type="button"
                              disabled={busyAction !== null || patch.status !== 'VERIFIED'}
                              onClick={() =>
                                invokeCouncil('Promote Patch', `/api/v1/council/patches/${encodeURIComponent(patch.patchId)}/promote`, {
                                  operatorApproved: true
                                })
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded disabled:opacity-40"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Approve & Promote</span>
                            </button>
                            <button
                              type="button"
                              disabled={busyAction !== null || patch.status !== 'PROMOTED'}
                              onClick={() =>
                                invokeCouncil('Rollback Patch', `/api/v1/council/patches/${encodeURIComponent(patch.patchId)}/rollback`, {
                                  reason: 'Operator triggered deterministic rollback'
                                })
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800 rounded hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-40"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Rollback</span>
                            </button>
                          </div>
                        </div>

                        <div className="text-[11px] text-neutral-700 dark:text-neutral-300 space-y-0.5">
                          <div><strong>Reason:</strong> {patch.reason}</div>
                          <div><strong>Expected Effect:</strong> {patch.expectedEffect}</div>
                          <div><strong>Rollback Notes:</strong> {patch.rollbackNotes}</div>
                        </div>

                        {patch.diffSummary.files.map(fd => (
                          <div key={fd.file} className="space-y-1">
                            <div className="font-mono text-[11px] text-neutral-600 dark:text-neutral-400 flex items-center justify-between">
                              <span className="flex items-center gap-1">
                                <FileCode2 className="w-3.5 h-3.5" />
                                <span>{fd.file} ({fd.op})</span>
                              </span>
                              <span className="tabular-nums">after:{fd.afterSha256.slice(0, 12)}</span>
                            </div>
                            <pre className="p-2.5 rounded border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 text-[11px] font-mono overflow-x-auto text-neutral-800 dark:text-neutral-200">
                              {fd.unifiedDiff}
                            </pre>
                          </div>
                        ))}

                        {patch.verificationOutput && (
                          <div className="space-y-1 pt-2 border-t border-neutral-200 dark:border-neutral-800">
                            <div className="font-mono text-[11px] font-semibold flex items-center gap-1.5 text-neutral-800 dark:text-neutral-200">
                              <Terminal className="w-3.5 h-3.5" />
                              <span>Runner Verification · {patch.verificationOutput.outputSummary}</span>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                              {patch.verificationOutput.checks.map(ch => (
                                <div
                                  key={ch.checkName}
                                  className="p-2 rounded border border-neutral-200 dark:border-neutral-800 text-[11px] font-mono flex items-center justify-between gap-2"
                                >
                                  <span className="truncate">{ch.checkName}</span>
                                  <span className={ch.passed ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}>
                                    {ch.passed ? 'PASS' : 'FAIL'} ({ch.durationMs}ms)
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* TAB 3: Durable Append-Only Message Bus */}
              {detailTab === 'messages' && (
                <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3 text-xs">
                  <form onSubmit={handleSendBusMessage} className="grid grid-cols-1 sm:grid-cols-12 gap-2 pb-3 border-b border-neutral-200 dark:border-neutral-800">
                    <select
                      value={msgSender}
                      onChange={e => setMsgSender(e.target.value)}
                      className="sm:col-span-3 px-2 py-1.5 text-[11px] font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                    >
                      <option value="root-chief">from: root-chief</option>
                      <option value="auditor-chief">from: auditor-chief</option>
                      <option value="planner-chief">from: planner-chief</option>
                      <option value="runner-chief">from: runner-chief</option>
                      <option value="recovery-chief">from: recovery-chief</option>
                    </select>
                    <select
                      value={msgRecipient}
                      onChange={e => setMsgRecipient(e.target.value)}
                      className="sm:col-span-3 px-2 py-1.5 text-[11px] font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                    >
                      <option value="auditor-chief">to: auditor-chief</option>
                      <option value="builder-chief">to: builder-chief</option>
                      <option value="planner-chief">to: planner-chief</option>
                      <option value="runner-chief">to: runner-chief</option>
                      <option value="recovery-chief">to: recovery-chief</option>
                      <option value="root-chief">to: root-chief</option>
                      <option value="all-chiefs">to: all-chiefs</option>
                    </select>
                    <select
                      value={msgIntent}
                      onChange={e => setMsgIntent(e.target.value)}
                      className="sm:col-span-2 px-2 py-1.5 text-[11px] font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                    >
                      <option value="CHALLENGE">CHALLENGE</option>
                      <option value="CLARIFY_REQUEST">CLARIFY_REQUEST</option>
                      <option value="CLARIFY_RESPONSE">CLARIFY_RESPONSE</option>
                      <option value="PRAISE">PRAISE</option>
                      <option value="VETO">VETO</option>
                      <option value="RECOVER">RECOVER</option>
                    </select>
                    <input
                      type="text"
                      value={msgText}
                      onChange={e => setMsgText(e.target.value)}
                      placeholder="Signed message outcome or objection..."
                      className="sm:col-span-3 px-2 py-1.5 text-[11px] bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                    />
                    <button
                      type="submit"
                      disabled={busyAction !== null || !msgText.trim()}
                      className="sm:col-span-1 px-2.5 py-1.5 text-[11px] font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded disabled:opacity-40"
                    >
                      Send
                    </button>
                  </form>

                  <div className="divide-y divide-neutral-200 dark:divide-neutral-800 max-h-[380px] overflow-y-auto">
                    {bundle.messages.map(m => (
                      <div key={m.messageId} className="py-2.5 space-y-1 text-[11px]">
                        <div className="font-mono flex flex-wrap items-center justify-between gap-2 text-neutral-800 dark:text-neutral-200">
                          <span className="font-semibold">
                            #{m.seq} · {m.senderChief} → {m.recipientChief} · {m.intent}
                          </span>
                          <span className="text-neutral-500 tabular-nums">
                            sha256:{m.payloadSha256.slice(0, 12)} · {new Date(m.timestamp).toLocaleTimeString()}
                          </span>
                        </div>
                        {m.outcome && <div className="text-neutral-700 dark:text-neutral-300">{m.outcome}</div>}
                        {m.objection && (
                          <div className="text-rose-700 dark:text-rose-300 font-mono">Objection: {m.objection}</div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* TAB 4: Evidence Ledger */}
              {detailTab === 'evidence' && (
                <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2 text-xs">
                  <div className="font-mono text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5" />
                    <span>Append-Only SHA-256 Evidence Trail ({bundle.evidence.length})</span>
                  </div>
                  <div className="divide-y divide-neutral-200 dark:divide-neutral-800 max-h-[380px] overflow-y-auto">
                    {bundle.evidence.map(ev => (
                      <div key={ev.evidenceId} className="py-2 space-y-0.5 text-[11px] font-mono">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-neutral-800 dark:text-neutral-200">
                          <span>
                            #{ev.seq} · {ev.actor} · {ev.action} ({ev.stateTransition})
                          </span>
                          <span className="text-neutral-500 tabular-nums">{ev.payloadSha256.slice(0, 12)}</span>
                        </div>
                        <div className="text-neutral-600 dark:text-neutral-400">{ev.outputSummary}</div>
                        {ev.errorDetails && (
                          <div className="text-rose-700 dark:text-rose-400">{ev.errorDetails}</div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
};
