import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  SlidersHorizontal,
  Plus,
  Play,
  Pause,
  Square,
  RotateCcw,
  Ban,
  CheckCircle2,
  XCircle,
  ShieldAlert,
  ShieldCheck,
  KeyRound,
  RefreshCw,
  Download,
  Upload,
  Trash2,
  Activity,
  Terminal,
  FileCode2,
  Lock,
  Unlock,
  HelpCircle,
  Radio,
  Sparkles,
  History,
  Layers,
  Bot,
  Zap,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  Clock,
  Send,
  CornerDownLeft
} from 'lucide-react';
import { WorkspaceTab, apiAuthFetch } from '../utils/workspaceApi';
import { DurableJobsPanel } from './DurableJobsPanel';
import { CouncilModePanel } from './CouncilModePanel';

interface ChiefEngineerControlViewProps {
  isAuthenticated: boolean;
  onFocusAuth: () => void;
  onNavigateTab: (tab: WorkspaceTab) => void;
  onWorkspaceMutated: () => void;
  initialSurface?: 'workers' | 'durable-global' | 'council';
}

interface RegistryPayload {
  schemaVersion: string;
  workerType: string;
  baseNamespace: string;
  v1Namespace: string;
  states: Array<{ state: string; label: string; description: string; terminal: boolean; active: boolean }>;
  allowedTransitions: Record<string, string[]>;
  approvalBoundaries: Array<{ category: string; label: string; description: string; triggers: string[] }>;
  permissionScopes: Array<{ scope: string; description: string; operations: string[] }>;
  actions: Array<{
    id: string;
    actionName: string;
    label: string;
    category: string;
    method: string;
    path: string;
    v1Path: string;
    description: string;
    requiredScope: string;
    uiControlGroup: string;
    uiControlLabel: string;
    validStates?: string[];
  }>;
}

interface WorkerSessionClient {
  sessionId: string;
  workerId: string;
  aiDeveloperSessionId: string;
  projectId: string;
  title: string;
  modelId: string;
  state: string;
  stateId: string;
  traceId: string;
  lease: {
    leaseId: string;
    holderPrincipalId: string;
    fencingToken: number;
    acquiredAt: string;
    expiresAt: string;
    lastHeartbeatAt: string;
    active: boolean;
  } | null;
  heartbeatAt: string;
  currentTaskId: string | null;
  taskQueue: any[];
  tasks: Record<string, { contract: any; result: any; attemptCount: number }>;
  taskOrder: string[];
  currentPlan: {
    planId: string;
    taskId?: string;
    summary: string;
    steps: Array<{ index: number; title: string; toolName?: string; target?: string; status: string }>;
    updatedAt: string;
  } | null;
  permissionProfile: {
    safeMode: boolean;
    allowedTools: string[];
    disallowedTools: string[];
    allowedFiles: string[];
    disallowedFiles: string[];
    networkScope: 'disabled' | 'local-only' | 'restricted-allowlist' | 'standard';
    allowDestructive: boolean;
    allowShellCommands: boolean;
    updatedAt: string;
    updatedBy: string;
  };
  approvals: Array<{
    approvalId: string;
    taskId: string;
    category: string;
    toolName: string;
    target: string;
    reason: string;
    argsSummary: string;
    status: string;
    requestedBy: string;
    requestedAt: string;
    decidedBy?: string;
    decidedAt?: string;
    decisionNote?: string;
  }>;
  clarifications: Array<{
    clarificationId: string;
    taskId?: string;
    question: string;
    answer?: string;
    requestedBy: string;
    requestedAt: string;
    answeredBy?: string;
    answeredAt?: string;
    status: 'OPEN' | 'ANSWERED';
  }>;
  logs: Array<{
    logId: string;
    level: string;
    message: string;
    taskId?: string;
    state: string;
    traceId: string;
    timestamp: string;
  }>;
  artifacts: Array<{
    artifactId: string;
    taskId?: string;
    kind: string;
    name: string;
    sha256?: string;
    createdAt: string;
    summary: string;
    content?: any;
  }>;
  transitionHistory: Array<{
    stateId: string;
    from: string;
    to: string;
    actor: string;
    reason: string;
    timestamp: string;
  }>;
  replayHistory: Array<{
    replayId: string;
    sourceTaskId: string;
    replayedTaskId: string;
    triggeredBy: string;
    triggeredAt: string;
  }>;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  lastError?: string | null;
}

const AUTONOMOUS_GOALS: Array<{ label: string; desc: string; prompt: string }> = [
  {
    label: 'Codebase Health & Compilation',
    desc: 'Verify file integrity, package manifest, exports, and run TypeScript compilation to fix errors.',
    prompt: 'Perform a full codebase health audit: verify package.json integrity, inspect workspace exports, analyze security rules, and check for any TypeScript compilation errors.'
  },
  {
    label: 'Capability Parity Audit',
    desc: 'Inspect unified registry parity against live routes and report any missing specs.',
    prompt: 'Audit unified capability registry parity across all registered capabilities, identify any missing routes or specs, and generate verification reports.'
  },
  {
    label: 'Security & Env Boundary Audit',
    desc: 'Audit security rules, template hygiene, and environment variable exposure.',
    prompt: 'Audit workspace security rules and environment variable template hygiene. Verify that secrets are isolated and sandbox boundaries remain secure.'
  },
  {
    label: 'Clean Imports & Cycles',
    desc: 'Analyze import graphs for circular dependencies and clean unused exports.',
    prompt: 'Analyze import graphs for circular dependencies, check for duplicate code patterns, and propose clean refactoring for unused exports.'
  },
  {
    label: 'Verify Test Invariants',
    desc: 'Run evaluation benchmarks and verify test integrity across the project.',
    prompt: 'Inspect evaluation integrity baselines, verify test invariants across the project, and report any benchmark regressions.'
  },
  {
    label: 'Inspect Evidence & Lineage',
    desc: 'Inspect adaptive memory, recorded decisions, and capability lineage trees.',
    prompt: 'Inspect the evidence ledger and lineage graph to summarize recent capability promotions, quarantined assets, and reusable engineering lessons.'
  }
];

const TOOL_PLAN_PRESETS: Array<{ label: string; title: string; instruction: string; toolPlan: Array<{ toolName: string; args: Record<string, any> }> }> = [
  {
    label: 'Workspace Integrity + Typecheck',
    title: 'Verify Manifest & TypeScript Build',
    instruction: 'Verify workspace integrity for package.json and run TypeScript typecheck.',
    toolPlan: [
      { toolName: 'project_verify_file_integrity', args: { path: 'package.json' } },
      { toolName: 'project_run_typescript_lint', args: {} }
    ]
  },
  {
    label: 'Security & Env Audit',
    title: 'Audit Security Rules & Env Surface',
    instruction: 'Analyze security rules and verify environment variable template hygiene.',
    toolPlan: [
      { toolName: 'project_analyze_security_rules', args: {} },
      { toolName: 'project_audit_env_vars', args: {} }
    ]
  },
  {
    label: 'Controlled Approval Gate Test',
    title: 'Controlled Approval Gate Test',
    instruction: 'Attempt terminal backend inspection then run unit test boundary requiring approval.',
    toolPlan: [
      { toolName: 'terminal_backend_status', args: {} },
      { toolName: 'project_run_unit_tests', args: {} }
    ]
  }
];

function stateBadgeClass(state: string): string {
  switch (state) {
    case 'working':
    case 'starting':
    case 'retrying':
      return 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300 border-sky-300 dark:border-sky-800';
    case 'waiting_for_approval':
      return 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-300 dark:border-amber-800 animate-pulse';
    case 'completed':
    case 'idle':
    case 'leased':
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800';
    case 'paused':
      return 'bg-neutral-200 text-neutral-800 dark:bg-neutral-800 dark:text-neutral-200 border-neutral-300 dark:border-neutral-700';
    case 'failed':
    case 'stopped':
      return 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border-rose-300 dark:border-rose-800';
    default:
      return 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300 border-neutral-300 dark:border-neutral-700';
  }
}

export const ChiefEngineerControlView: React.FC<ChiefEngineerControlViewProps> = ({
  isAuthenticated,
  onFocusAuth,
  onNavigateTab,
  onWorkspaceMutated,
  initialSurface
}) => {
  const [registry, setRegistry] = useState<RegistryPayload | null>(null);
  const [sessions, setSessions] = useState<WorkerSessionClient[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [activeSession, setActiveSession] = useState<WorkerSessionClient | null>(null);
  const [auditEvents, setAuditEvents] = useState<any[]>([]);
  const [streamStatus, setStreamStatus] = useState<'disconnected' | 'connecting' | 'connected'>('disconnected');
  const [liveEvents, setLiveEvents] = useState<any[]>([]);
  const [viewSurface, setViewSurface] = useState<'workers' | 'durable-global' | 'council'>(initialSurface || 'workers');

  // Primary mode toggle: Autonomous Director (simplified) vs. Operator Diagnostics
  const [operatingMode, setOperatingMode] = useState<'autonomous' | 'diagnostics'>('autonomous');

  useEffect(() => {
    if (initialSurface) {
      setViewSurface(initialSurface);
    }
  }, [initialSurface]);

  const [subTab, setSubTab] = useState<'overview' | 'durable-jobs' | 'permissions' | 'logs' | 'artifacts' | 'queue' | 'audit' | 'registry'>('overview');
  const [banner, setBanner] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Autonomous prompt state
  const [autonomousPrompt, setAutonomousPrompt] = useState('');
  const [autonomousModel, setAutonomousModel] = useState('gemini-2.5-flash');
  const [autonomousScope, setAutonomousScope] = useState<'controlled-execution' | 'workspace-propose' | 'workspace-read' | 'full-supervised'>('controlled-execution');
  const [autonomousSafeMode, setAutonomousSafeMode] = useState(false);

  // Create session form (advanced diagnostics)
  const [newTitle, setNewTitle] = useState('Controlled Chief Engineer Worker');
  const [newModel, setNewModel] = useState('gemini-2.5-flash');
  const [newSafeMode, setNewSafeMode] = useState(false);

  // Import state drawer
  const [showImport, setShowImport] = useState(false);
  const [importJson, setImportJson] = useState('');

  // Manual task assignment form (advanced diagnostics)
  const [taskTitle, setTaskTitle] = useState(TOOL_PLAN_PRESETS[0].title);
  const [taskInstruction, setTaskInstruction] = useState(TOOL_PLAN_PRESETS[0].instruction);
  const [executionMode, setExecutionMode] = useState<'tool_plan' | 'gemini' | 'auto'>('tool_plan');
  const [taskScope, setTaskScope] = useState<'workspace-read' | 'workspace-propose' | 'controlled-execution' | 'full-supervised'>('controlled-execution');
  const [approvalPolicy, setApprovalPolicy] = useState<'ALWAYS_ASK_RISKY' | 'ASK_ALL_MUTATIONS' | 'STRICT_READ_ONLY'>('ALWAYS_ASK_RISKY');
  const [toolPlanJson, setToolPlanJson] = useState(JSON.stringify(TOOL_PLAN_PRESETS[0].toolPlan, null, 2));
  const [queueOnly, setQueueOnly] = useState(false);

  // Approval / Clarification inputs
  const [approvalNote, setApprovalNote] = useState('');
  const [clarifyQuestion, setClarifyQuestion] = useState('');
  const [clarifyAnswer, setClarifyAnswer] = useState<Record<string, string>>({});

  // Permission editor inputs
  const [allowedToolsInput, setAllowedToolsInput] = useState('*');
  const [disallowedToolsInput, setDisallowedToolsInput] = useState('');
  const [allowedFilesInput, setAllowedFilesInput] = useState('*');
  const [disallowedFilesInput, setDisallowedFilesInput] = useState('.env, .env.*, .data/**, .git/**');
  const [networkScopeInput, setNetworkScopeInput] = useState<'disabled' | 'local-only' | 'restricted-allowlist' | 'standard'>('standard');
  const [allowShellInput, setAllowShellInput] = useState(true);
  const [allowDestructiveInput, setAllowDestructiveInput] = useState(true);

  const streamAbortRef = useRef<AbortController | null>(null);
  const promptInputRef = useRef<HTMLTextAreaElement | null>(null);

  const loadRegistry = useCallback(async () => {
    try {
      const res = await fetch('/api/chief-engineer/registry');
      if (res.ok) {
        const data = await res.json();
        setRegistry(data);
      }
    } catch {
      // non-blocking discovery
    }
  }, []);

  const loadSessions = useCallback(async () => {
    if (!isAuthenticated) return;
    try {
      const res = await apiAuthFetch('/api/chief-engineer/sessions');
      if (res.ok) {
        const data = await res.json();
        const list: WorkerSessionClient[] = data.sessions || [];
        setSessions(list);
        setSelectedId(prev => (prev && list.some(s => s.sessionId === prev) ? prev : list[0]?.sessionId || ''));
      }
    } catch {
      // handled cleanly
    }
  }, [isAuthenticated]);

  const loadSelectedSession = useCallback(async (id: string) => {
    if (!isAuthenticated || !id) {
      setActiveSession(null);
      return;
    }
    try {
      const [stRes, audRes] = await Promise.all([
        apiAuthFetch(`/api/chief-engineer/session/${encodeURIComponent(id)}/state`),
        apiAuthFetch(`/api/chief-engineer/session/${encodeURIComponent(id)}/audit?limit=100`)
      ]);
      if (stRes.ok) {
        const stData = await stRes.json();
        const sess: WorkerSessionClient = stData.session;
        setActiveSession(sess);
        setAllowedToolsInput(sess.permissionProfile.allowedTools.join(', '));
        setDisallowedToolsInput(sess.permissionProfile.disallowedTools.join(', '));
        setAllowedFilesInput(sess.permissionProfile.allowedFiles.join(', '));
        setDisallowedFilesInput(sess.permissionProfile.disallowedFiles.join(', '));
        setNetworkScopeInput(sess.permissionProfile.networkScope);
        setAllowShellInput(sess.permissionProfile.allowShellCommands);
        setAllowDestructiveInput(sess.permissionProfile.allowDestructive);
      }
      if (audRes.ok) {
        const audData = await audRes.json();
        setAuditEvents(audData.audit || []);
      }
    } catch {
      // non-blocking
    }
  }, [isAuthenticated]);

  useEffect(() => {
    loadRegistry();
  }, [loadRegistry]);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  useEffect(() => {
    if (selectedId) {
      loadSelectedSession(selectedId);
    }
  }, [selectedId, loadSelectedSession]);

  // Authenticated real-time SSE connection
  useEffect(() => {
    if (!isAuthenticated || !selectedId) {
      setStreamStatus('disconnected');
      return;
    }

    streamAbortRef.current?.abort();
    const ac = new AbortController();
    streamAbortRef.current = ac;
    setStreamStatus('connecting');
    setLiveEvents([]);

    (async () => {
      try {
        const res = await apiAuthFetch(`/api/chief-engineer/session/${encodeURIComponent(selectedId)}/stream`, {
          signal: ac.signal
        });
        if (!res.ok || !res.body) {
          setStreamStatus('disconnected');
          return;
        }
        setStreamStatus('connected');
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!ac.signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';

          for (const frame of frames) {
            if (!frame.trim() || frame.startsWith(':')) continue;
            const lines = frame.split('\n');
            const eventLine = lines.find(l => l.startsWith('event: '));
            const dataLine = lines.find(l => l.startsWith('data: '));
            if (!dataLine) continue;
            try {
              const evtName = eventLine ? eventLine.slice(7).trim() : 'message';
              const parsed = JSON.parse(dataLine.slice(6));
              setLiveEvents(prev => [{ evtName, parsed, receivedAt: new Date().toISOString() }, ...prev].slice(0, 80));
              if (
                [
                  'state_change',
                  'approval_requested',
                  'approval_decided',
                  'permission_change',
                  'lease_change',
                  'completion',
                  'error',
                  'task_progress',
                  'plan_update',
                  'clarification',
                  'artifact'
                ].includes(evtName)
              ) {
                loadSelectedSession(selectedId);
                loadSessions();
              }
            } catch {
              // skip malformed chunk
            }
          }
        }
      } catch {
        if (!ac.signal.aborted) {
          setStreamStatus('disconnected');
        }
      }
    })();

    return () => {
      ac.abort();
    };
  }, [isAuthenticated, selectedId, loadSelectedSession, loadSessions]);

  const callBridgeAction = async (
    label: string,
    url: string,
    options: RequestInit = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }
  ) => {
    setBusyAction(label);
    setBanner(null);
    try {
      const res = await apiAuthFetch(url, options);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) {
        setBanner({ kind: 'error', text: `${label} failed (${data.code || res.status}): ${data.error || 'Request rejected'}` });
        return null;
      }
      setBanner({ kind: 'ok', text: `${label} succeeded.` });
      await loadSessions();
      if (selectedId) await loadSelectedSession(selectedId);
      onWorkspaceMutated();
      return data;
    } catch (err: any) {
      setBanner({ kind: 'error', text: `${label} error: ${err?.message || 'Network failure'}` });
      return null;
    } finally {
      setBusyAction(null);
    }
  };

  // AUTONOMOUS MISSION ORCHESTRATOR
  // Operates the entire tool autonomously from a single natural language description
  const handleRunAutonomousMission = async (goalText?: string) => {
    const rawInstruction = (goalText !== undefined ? goalText : autonomousPrompt).trim();
    if (!rawInstruction) {
      setBanner({ kind: 'error', text: 'Please describe the engineering goal or select a quick goal preset.' });
      return;
    }

    setBusyAction('Dispatching Autonomous Mission');
    setBanner(null);

    try {
      let targetSessionId = selectedId;
      let targetSession = activeSession;

      // 1. Auto-create session if none selected, or if current session is permanently stopped or failed
      if (!targetSessionId || !targetSession || ['stopped', 'failed'].includes(targetSession.state)) {
        const titleSnippet = rawInstruction.length > 50 ? `${rawInstruction.slice(0, 47)}...` : rawInstruction;
        const createRes = await apiAuthFetch('/api/chief-engineer/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: `Mission: ${titleSnippet}`,
            modelId: autonomousModel,
            safeMode: autonomousSafeMode,
            acquireLease: true
          })
        });
        const createData = await createRes.json();
        if (!createRes.ok || !createData.ok) {
          setBanner({ kind: 'error', text: `Failed to initialize worker session: ${createData.error || 'Server error'}` });
          return;
        }
        targetSessionId = createData.session.sessionId;
        targetSession = createData.session;
        setSelectedId(targetSessionId);
        setActiveSession(targetSession);
        await loadSessions();
      } else if (!targetSession.lease?.active) {
        // Automatically claim or renew fenced lease
        await apiAuthFetch(`/api/chief-engineer/session/${encodeURIComponent(targetSessionId)}/auth`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ forceTakeover: true })
        });
      }

      // 2. Dispatch the autonomous task with executionMode: 'gemini'
      const taskTitleClean = rawInstruction.length > 60 ? `${rawInstruction.slice(0, 57)}...` : rawInstruction;
      const taskRes = await apiAuthFetch(`/api/chief-engineer/session/${encodeURIComponent(targetSessionId)}/task`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: taskTitleClean,
          instruction: rawInstruction,
          executionMode: 'gemini',
          scope: autonomousScope,
          approvalPolicy: autonomousSafeMode ? 'STRICT_READ_ONLY' : 'ALWAYS_ASK_RISKY',
          fencingToken: targetSession?.lease?.fencingToken
        })
      });
      const taskData = await taskRes.json();
      if (!taskRes.ok || !taskData.ok) {
        setBanner({ kind: 'error', text: `Autonomous task rejected: ${taskData.error || 'Server error'}` });
        return;
      }

      setBanner({ kind: 'ok', text: `Autonomous Chief Engineer mission started (${taskData.contract?.taskId || 'active'}).` });
      if (goalText === undefined) {
        setAutonomousPrompt('');
      }
      await loadSessions();
      await loadSelectedSession(targetSessionId);
      onWorkspaceMutated();
    } catch (err: any) {
      setBanner({ kind: 'error', text: `Autonomous dispatch error: ${err?.message || 'Network failure'}` });
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await callBridgeAction('Create Session', '/api/chief-engineer/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: newTitle.trim() || 'Controlled Chief Engineer Worker',
        modelId: newModel,
        safeMode: newSafeMode,
        acquireLease: true
      })
    });
    if (res?.session?.sessionId) {
      setSelectedId(res.session.sessionId);
    }
  };

  const handleImportSession = async () => {
    try {
      const parsed = JSON.parse(importJson);
      const res = await callBridgeAction('Import Session State', '/api/chief-engineer/session/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ snapshot: parsed })
      });
      if (res?.session?.sessionId) {
        setSelectedId(res.session.sessionId);
        setShowImport(false);
        setImportJson('');
      }
    } catch (err: any) {
      setBanner({ kind: 'error', text: `Invalid JSON snapshot: ${err.message}` });
    }
  };

  const handleExportSession = async () => {
    if (!activeSession) return;
    const res = await apiAuthFetch(`/api/chief-engineer/session/${encodeURIComponent(activeSession.sessionId)}/export`);
    if (!res.ok) return;
    const bundle = await res.json();
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chief-engineer-session-${activeSession.sessionId}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBanner({ kind: 'ok', text: `Exported redacted session snapshot (${activeSession.sessionId}).` });
  };

  const handleAssignTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSession) return;
    let parsedToolPlan: any[] | undefined;
    if (executionMode === 'tool_plan') {
      try {
        const p = JSON.parse(toolPlanJson);
        if (!Array.isArray(p) || p.length === 0) throw new Error('toolPlan must be a non-empty JSON array.');
        parsedToolPlan = p;
      } catch (err: any) {
        setBanner({ kind: 'error', text: `Invalid toolPlan JSON: ${err.message}` });
        return;
      }
    }

    await callBridgeAction('Assign Task', `/api/chief-engineer/session/${encodeURIComponent(activeSession.sessionId)}/task`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: taskTitle.trim(),
        instruction: taskInstruction.trim(),
        executionMode,
        scope: taskScope,
        approvalPolicy,
        fencingToken: activeSession.lease?.fencingToken,
        queueOnly,
        toolPlan: parsedToolPlan
      })
    });
  };

  const handleDeleteSession = async () => {
    if (!activeSession) return;
    const deletedId = activeSession.sessionId;
    const res = await callBridgeAction('Delete Session', `/api/chief-engineer/session/${encodeURIComponent(deletedId)}`, {
      method: 'DELETE'
    });
    if (res) {
      setSelectedId('');
      setActiveSession(null);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-8 text-center space-y-4">
        <ShieldAlert className="w-8 h-8 text-amber-600 dark:text-amber-400 mx-auto" />
        <div className="space-y-1 max-w-lg mx-auto">
          <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
            Operator Authentication Required for Chief Engineer
          </h2>
          <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
            Sign in with your Operator Control Plane passcode to operate the autonomous Chief Engineer, authorize boundary actions, and monitor live execution.
          </p>
        </div>
        <button
          onClick={onFocusAuth}
          className="px-4 py-2 text-xs font-semibold text-white bg-neutral-900 dark:bg-neutral-100 dark:text-neutral-900 rounded-md hover:opacity-90"
        >
          Sign In to Operator Control Plane
        </button>
      </div>
    );
  }

  const allowedNext = activeSession && registry ? registry.allowedTransitions[activeSession.state] || [] : [];
  const pendingApprovals = activeSession ? activeSession.approvals.filter(a => a.status === 'PENDING') : [];
  const currentTaskId = activeSession ? activeSession.currentTaskId || activeSession.taskOrder[0] || null : null;
  const currentTaskRec = activeSession && currentTaskId ? activeSession.tasks[currentTaskId] : null;

  // Active mission state for the Autonomous Director
  const isMissionActive = activeSession && ['working', 'waiting_for_approval', 'starting', 'retrying'].includes(activeSession.state);
  const latestLog = activeSession?.logs && activeSession.logs.length > 0 ? activeSession.logs[activeSession.logs.length - 1] : null;

  return (
    <div className="space-y-4">
      {/* Top Header Bar */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Bot className="w-4 h-4 text-neutral-900 dark:text-neutral-100" />
            <h1 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
              Chief Engineer Autonomous Control
            </h1>
            <span className="text-xs text-neutral-500 font-normal">·</span>
            <span className="text-xs text-neutral-600 dark:text-neutral-400 font-mono">
              {activeSession ? activeSession.title : 'Ready'}
            </span>
            {activeSession && (
              <span className={`px-2 py-0.5 text-[10px] font-mono rounded border ${stateBadgeClass(activeSession.state)}`}>
                {activeSession.state.toUpperCase()}
              </span>
            )}
          </div>
          <p className="text-xs text-neutral-600 dark:text-neutral-400">
            Autonomous engineering engine. Describe any goal or fix—the Chief Engineer autonomously plans, inspects, executes tools, and verifies results.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {/* Real-time SSE indicator */}
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border font-mono text-[11px] ${
              streamStatus === 'connected'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                : 'bg-neutral-50 dark:bg-neutral-800 border-neutral-200 dark:border-neutral-700 text-neutral-500'
            }`}
          >
            <Radio className={`w-3 h-3 ${streamStatus === 'connected' ? 'animate-pulse' : ''}`} />
            <span>SSE: {streamStatus.toUpperCase()}</span>
          </span>

          {/* Operating Mode Toggle */}
          <div className="inline-flex rounded-md border border-neutral-300 dark:border-neutral-700 p-0.5 bg-neutral-100 dark:bg-neutral-800">
            <button
              type="button"
              onClick={() => {
                setOperatingMode('autonomous');
                setViewSurface('workers');
              }}
              className={`px-2.5 py-1 text-xs font-semibold rounded transition-colors ${
                operatingMode === 'autonomous' && viewSurface === 'workers'
                  ? 'bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100 shadow-sm'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100'
              }`}
            >
              Autonomous Director
            </button>
            <button
              type="button"
              onClick={() => {
                setOperatingMode('diagnostics');
                setViewSurface('workers');
              }}
              className={`px-2.5 py-1 text-xs font-semibold rounded transition-colors ${
                operatingMode === 'diagnostics' && viewSurface === 'workers'
                  ? 'bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100 shadow-sm'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100'
              }`}
            >
              Inspector &amp; Diagnostics
            </button>
          </div>

          {/* Surface View Switchers */}
          <button
            type="button"
            onClick={() => setViewSurface(viewSurface === 'durable-global' ? 'workers' : 'durable-global')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 border rounded font-medium ${
              viewSurface === 'durable-global'
                ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 border-neutral-900 dark:border-neutral-100'
                : 'border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Durable Jobs</span>
          </button>
          <button
            type="button"
            onClick={() => setViewSurface(viewSurface === 'council' ? 'workers' : 'council')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 border rounded font-medium ${
              viewSurface === 'council'
                ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 border-neutral-900 dark:border-neutral-100'
                : 'border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Council Forge</span>
          </button>
          <button
            onClick={() => onNavigateTab('ai-developer')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 font-medium"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>AI Developer</span>
          </button>
          <button
            onClick={() => {
              loadSessions();
              if (selectedId) loadSelectedSession(selectedId);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`px-4 py-2.5 rounded-lg border text-xs flex items-center justify-between ${
            banner.kind === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span className="font-mono">{banner.text}</span>
          <button onClick={() => setBanner(null)} className="underline text-[11px]">
            Dismiss
          </button>
        </div>
      )}

      {/* Surface Overrides: Durable Jobs or Council Forge */}
      {viewSurface === 'durable-global' ? (
        <DurableJobsPanel
          onJobMutated={() => {
            loadSessions();
            if (selectedId) loadSelectedSession(selectedId);
            onWorkspaceMutated();
          }}
        />
      ) : viewSurface === 'council' ? (
        <CouncilModePanel
          onCouncilMutated={() => {
            loadSessions();
            if (selectedId) loadSelectedSession(selectedId);
            onWorkspaceMutated();
          }}
        />
      ) : (
        /* WORKERS SURFACE: AUTONOMOUS DIRECTOR (DEFAULT) OR ADVANCED OPERATOR DIAGNOSTICS */
        <div className="space-y-4">
          {/* ========================================================================= */}
          {/* SECTION 1: AUTONOMOUS ENGINEERING DIRECTOR (SIMPLIFIED PRIMARY CONTROL) */}
          {/* ========================================================================= */}
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <Zap className="w-4 h-4 text-amber-500" />
                  <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
                    Autonomous Engineering Director
                  </h2>
                </div>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                  Simply describe what you want built, audited, or fixed. The Chief Engineer autonomously coordinates reasoning, authorized tools, and verification.
                </p>
              </div>

              {/* Quick Session Status Pill */}
              <div className="flex items-center gap-2 text-xs">
                {activeSession && (
                  <span className="font-mono text-[11px] text-neutral-500">
                    Session: <span className="text-neutral-900 dark:text-neutral-100 font-semibold">{activeSession.sessionId}</span>
                  </span>
                )}
                {activeSession?.permissionProfile.safeMode && (
                  <span className="px-2 py-0.5 text-[10px] font-mono font-semibold rounded bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                    SAFE MODE (READ-ONLY)
                  </span>
                )}
              </div>
            </div>

            {/* Natural Language Prompt Area */}
            <div className="space-y-2">
              <div className="relative">
                <textarea
                  ref={promptInputRef}
                  rows={3}
                  value={autonomousPrompt}
                  onChange={e => setAutonomousPrompt(e.target.value)}
                  onKeyDown={e => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault();
                      handleRunAutonomousMission();
                    }
                  }}
                  placeholder="Describe your engineering objective in plain English (e.g. 'Audit the codebase for TypeScript errors and suggest fixes', 'Scan API endpoints against unified registry and fix discrepancies', 'Verify test invariants and repair broken suites')..."
                  className="w-full px-3.5 py-3 text-xs leading-relaxed bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 border border-neutral-300 dark:border-neutral-700 rounded-lg focus:outline-none focus:ring-1 focus:ring-neutral-400 dark:focus:ring-neutral-500"
                />
              </div>

              {/* Quick Goal Directives */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                  Quick Autonomous Directives:
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {AUTONOMOUS_GOALS.map((goal, idx) => (
                    <button
                      key={idx}
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => {
                        setAutonomousPrompt(goal.prompt);
                        promptInputRef.current?.focus();
                      }}
                      className="px-2.5 py-1 text-[11px] bg-neutral-100 dark:bg-neutral-800/80 hover:bg-neutral-200 dark:hover:bg-neutral-700/80 text-neutral-700 dark:text-neutral-300 rounded-md border border-neutral-200 dark:border-neutral-700 transition-colors flex items-center gap-1.5"
                      title={goal.desc}
                    >
                      <Sparkles className="w-3 h-3 text-neutral-400 shrink-0" />
                      <span>{goal.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Autonomous Execution Bar */}
            <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                {/* Model Selector */}
                <div className="flex items-center gap-1.5">
                  <span className="text-neutral-500 font-medium">Model:</span>
                  <select
                    value={autonomousModel}
                    onChange={e => setAutonomousModel(e.target.value)}
                    className="px-2 py-1 text-xs font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                  >
                    <option value="gemini-2.5-flash">gemini-2.5-flash (Fast)</option>
                    <option value="gemini-2.5-pro">gemini-2.5-pro (Deep Reasoning)</option>
                    <option value="gemini-4-hydrogen">gemini-4-hydrogen (Flagship)</option>
                    <option value="gemini-4-carbon">gemini-4-carbon</option>
                    <option value="gemini-4-neon">gemini-4-neon</option>
                    <option value="gemini-4-argon">gemini-4-argon</option>
                  </select>
                </div>

                {/* Scope Selector */}
                <div className="flex items-center gap-1.5">
                  <span className="text-neutral-500 font-medium">Scope:</span>
                  <select
                    value={autonomousScope}
                    onChange={e => setAutonomousScope(e.target.value as any)}
                    className="px-2 py-1 text-xs font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                  >
                    <option value="controlled-execution">controlled-execution (Supervised)</option>
                    <option value="workspace-propose">workspace-propose (Diffs only)</option>
                    <option value="workspace-read">workspace-read (Read only)</option>
                    <option value="full-supervised">full-supervised (Complete access)</option>
                  </select>
                </div>

                {/* Safe Mode Toggle */}
                <label className="inline-flex items-center gap-1.5 text-neutral-600 dark:text-neutral-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autonomousSafeMode}
                    onChange={e => setAutonomousSafeMode(e.target.checked)}
                    className="rounded border-neutral-300"
                  />
                  <span>Safe Mode (Read-Only Safeguard)</span>
                </label>
              </div>

              {/* Main Autonomous Dispatch Button */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busyAction !== null || !autonomousPrompt.trim()}
                  onClick={() => handleRunAutonomousMission()}
                  className="inline-flex items-center gap-2 px-4 py-2 font-semibold text-xs text-white bg-neutral-900 dark:bg-neutral-100 dark:text-neutral-900 rounded-md hover:opacity-90 disabled:opacity-40 transition-opacity shadow-sm"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>{busyAction || 'Run Autonomous Mission'}</span>
                  <span className="text-[10px] opacity-60 font-mono hidden sm:inline">⌘+Enter</span>
                </button>
              </div>
            </div>
          </div>

          {/* ========================================================================= */}
          {/* SECTION 2: LIVE MISSION PROGRESS & IN-FLIGHT STATUS */}
          {/* ========================================================================= */}
          {activeSession && (
            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 space-y-4">
              {/* Mission Header Strip */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 truncate">
                      {currentTaskRec ? currentTaskRec.contract.title : activeSession.title}
                    </h3>
                    <span className={`px-2 py-0.5 text-[10px] font-mono font-semibold rounded border ${stateBadgeClass(activeSession.state)}`}>
                      {activeSession.state.toUpperCase()}
                    </span>
                    {activeSession.lease?.active && (
                      <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                        <Unlock className="w-3 h-3" />
                        <span>Fenced #{activeSession.lease.fencingToken}</span>
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-neutral-500">
                    taskId: {currentTaskId || 'none'} · model: {activeSession.modelId} · updated: {new Date(activeSession.updatedAt).toLocaleTimeString()}
                  </div>
                </div>

                {/* In-Flight Controls */}
                <div className="flex items-center gap-1.5 text-xs">
                  {allowedNext.includes('paused') && (
                    <button
                      disabled={busyAction !== null}
                      onClick={() => callBridgeAction('Pause Mission', `/api/chief-engineer/session/${encodeURIComponent(activeSession.sessionId)}/pause`)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 font-medium"
                    >
                      <Pause className="w-3.5 h-3.5" />
                      <span>Pause</span>
                    </button>
                  )}
                  {['paused', 'stopped'].includes(activeSession.state) && (
                    <button
                      disabled={busyAction !== null}
                      onClick={() => callBridgeAction('Resume Mission', `/api/chief-engineer/session/${encodeURIComponent(activeSession.sessionId)}/resume`)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 font-medium"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>Resume</span>
                    </button>
                  )}
                  {['leased', 'working', 'waiting_for_approval', 'paused', 'retrying'].includes(activeSession.state) && (
                    <button
                      disabled={busyAction !== null}
                      onClick={() => callBridgeAction('Cancel Mission', `/api/chief-engineer/session/${encodeURIComponent(activeSession.sessionId)}/cancel`)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 rounded hover:bg-amber-50 dark:hover:bg-amber-950/40 font-medium"
                    >
                      <Ban className="w-3.5 h-3.5" />
                      <span>Cancel</span>
                    </button>
                  )}
                  {activeSession.state === 'failed' && (
                    <button
                      disabled={busyAction !== null}
                      onClick={() => callBridgeAction('Retry Failed Mission', `/api/chief-engineer/session/${encodeURIComponent(activeSession.sessionId)}/retry`)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-sky-300 dark:border-sky-800 text-sky-800 dark:text-sky-300 rounded hover:bg-sky-50 dark:hover:bg-sky-950/40 font-medium"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Retry</span>
                    </button>
                  )}
                  {activeSession.state !== 'stopped' && (
                    <button
                      disabled={busyAction !== null}
                      onClick={() => callBridgeAction('Stop Worker', `/api/chief-engineer/session/${encodeURIComponent(activeSession.sessionId)}/stop`)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 rounded hover:bg-rose-50 dark:hover:bg-rose-950/40 font-medium"
                    >
                      <Square className="w-3.5 h-3.5" />
                      <span>Stop</span>
                    </button>
                  )}
                </div>
              </div>

              {/* APPROVAL GATE CARD (When Chief Engineer hits a boundary requiring authorization) */}
              {pendingApprovals.length > 0 && (
                <div className="p-4 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200 font-bold text-xs uppercase tracking-wider">
                      <ShieldAlert className="w-4 h-4 shrink-0" />
                      <span>Authorization Required to Proceed ({pendingApprovals.length} pending)</span>
                    </div>
                    <span className="text-[11px] font-mono text-amber-700 dark:text-amber-300">
                      Chief Engineer paused safely at boundary
                    </span>
                  </div>

                  <input
                    type="text"
                    value={approvalNote}
                    onChange={e => setApprovalNote(e.target.value)}
                    placeholder="Optional review instruction or reason note..."
                    className="w-full px-3 py-1.5 text-xs font-mono bg-white dark:bg-neutral-900 border border-amber-300 dark:border-amber-700 rounded"
                  />

                  <div className="space-y-2">
                    {pendingApprovals.map(appr => (
                      <div
                        key={appr.approvalId}
                        className="bg-white dark:bg-neutral-900 border border-amber-200 dark:border-amber-800 rounded-md p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 font-mono">
                            <span className="px-1.5 py-0.5 text-[10px] rounded bg-amber-100 dark:bg-amber-900/50 text-amber-900 dark:text-amber-200 font-semibold">
                              {appr.category}
                            </span>
                            <span className="font-semibold text-neutral-900 dark:text-neutral-100">{appr.toolName}</span>
                            <span className="text-neutral-500">target: {appr.target}</span>
                          </div>
                          <div className="text-neutral-700 dark:text-neutral-300">{appr.reason}</div>
                          <pre className="text-[10px] font-mono text-neutral-500 bg-neutral-50 dark:bg-neutral-950 p-1.5 rounded overflow-x-auto">
                            {appr.argsSummary}
                          </pre>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            disabled={busyAction !== null}
                            onClick={() =>
                              callBridgeAction('Approve Action', `/api/chief-engineer/session/${encodeURIComponent(activeSession.sessionId)}/approve`, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ approvalId: appr.approvalId, note: approvalNote || undefined })
                              })
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded disabled:opacity-40"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Approve &amp; Continue</span>
                          </button>
                          <button
                            disabled={busyAction !== null}
                            onClick={() =>
                              callBridgeAction('Reject Action', `/api/chief-engineer/session/${encodeURIComponent(activeSession.sessionId)}/reject`, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ approvalId: appr.approvalId, reason: approvalNote || 'Rejected by operator' })
                              })
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded disabled:opacity-40"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Reject</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Execution Steps & Live Progress */}
              {activeSession.currentPlan && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-neutral-800 dark:text-neutral-200">
                    <span className="flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5 text-neutral-500" />
                      <span>Execution Plan ({activeSession.currentPlan.steps.length} Steps)</span>
                    </span>
                    <span className="font-mono text-[11px] text-neutral-500 font-normal">
                      {activeSession.currentPlan.summary}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {activeSession.currentPlan.steps.map(st => (
                      <div
                        key={st.index}
                        className={`p-2.5 rounded border text-xs font-mono transition-colors ${
                          st.status === 'completed'
                            ? 'bg-emerald-50 dark:bg-emerald-950/20 border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                            : st.status === 'in_progress'
                              ? 'bg-sky-50 dark:bg-sky-950/20 border-sky-300 dark:border-sky-800 text-sky-900 dark:text-sky-200 animate-pulse'
                              : st.status === 'failed' || st.status === 'blocked'
                                ? 'bg-rose-50 dark:bg-rose-950/20 border-rose-300 dark:border-rose-800 text-rose-900 dark:text-rose-200'
                                : 'bg-neutral-50 dark:bg-neutral-950/40 border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-semibold">{st.index}. {st.title}</span>
                          <span className="text-[10px] font-bold uppercase">{st.status}</span>
                        </div>
                        {st.target && <div className="text-[10px] text-neutral-500 truncate mt-0.5">{st.target}</div>}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Latest Task Result Outcome Summary (When completed or failed) */}
              {currentTaskRec && (
                <div className="p-4 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Latest Mission Outcome ({currentTaskRec.contract.taskId})</span>
                    </span>
                    <span className={`px-2 py-0.5 text-[10px] font-mono font-semibold rounded border ${
                      currentTaskRec.result.status === 'completed'
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
                        : 'bg-neutral-100 text-neutral-800 dark:bg-neutral-800 dark:text-neutral-200 border-neutral-300 dark:border-neutral-700'
                    }`}>
                      {currentTaskRec.result.status.toUpperCase()}
                    </span>
                  </div>

                  <p className="text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed font-mono">
                    {currentTaskRec.result.summary}
                  </p>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono">
                    <div className="p-2 bg-white dark:bg-neutral-900 rounded border border-neutral-200 dark:border-neutral-800">
                      <div className="text-neutral-500">Tools Used</div>
                      <div className="font-semibold truncate">{currentTaskRec.result.toolsUsed.join(', ') || 'none'}</div>
                    </div>
                    <div className="p-2 bg-white dark:bg-neutral-900 rounded border border-neutral-200 dark:border-neutral-800">
                      <div className="text-neutral-500">Files Inspected</div>
                      <div className="font-semibold">{currentTaskRec.result.filesInspected.length}</div>
                    </div>
                    <div className="p-2 bg-white dark:bg-neutral-900 rounded border border-neutral-200 dark:border-neutral-800">
                      <div className="text-neutral-500">Files Changed</div>
                      <div className="font-semibold">{currentTaskRec.result.filesChanged.length}</div>
                    </div>
                    <div className="p-2 bg-white dark:bg-neutral-900 rounded border border-neutral-200 dark:border-neutral-800">
                      <div className="text-neutral-500">Approvals G/D</div>
                      <div className="font-semibold">
                        {currentTaskRec.result.approvalsGranted.length} / {currentTaskRec.result.approvalsDenied.length}
                      </div>
                    </div>
                  </div>

                  {currentTaskRec.result.nextRecommendedAction && (
                    <div className="text-[11px] font-mono text-neutral-500 flex items-center gap-1.5">
                      <span className="font-semibold text-neutral-700 dark:text-neutral-300">Next Recommended Action:</span>
                      <span>{currentTaskRec.result.nextRecommendedAction}</span>
                    </div>
                  )}
                </div>
              )}

              {/* Live Activity Log Terminal */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-neutral-800 dark:text-neutral-200">
                  <span className="flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5 text-neutral-500" />
                    <span>Live Autonomous Activity Stream ({activeSession.logs.length} logs · {liveEvents.length} live packets)</span>
                  </span>
                  <button
                    onClick={() => setOperatingMode('diagnostics')}
                    className="text-[11px] font-medium text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100 underline"
                  >
                    View All Diagnostics
                  </button>
                </div>

                <div className="bg-neutral-950 text-neutral-200 font-mono text-[11px] rounded-lg p-3 max-h-48 overflow-y-auto space-y-1">
                  {activeSession.logs.length === 0 && liveEvents.length === 0 ? (
                    <div className="text-neutral-500">No active execution events yet. Describe a goal above to start.</div>
                  ) : (
                    activeSession.logs.slice(-8).map(l => (
                      <div key={l.logId} className="flex items-start gap-2">
                        <span className="text-neutral-500 shrink-0">{new Date(l.timestamp).toLocaleTimeString()}</span>
                        <span className={`uppercase font-semibold text-[10px] shrink-0 ${
                          l.level === 'error' ? 'text-rose-400' : l.level === 'warn' ? 'text-amber-400' : l.level === 'approval' ? 'text-sky-400' : 'text-emerald-400'
                        }`}>
                          [{l.level}]
                        </span>
                        <span className="break-words text-neutral-300">{l.message}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ========================================================================= */}
          {/* SECTION 3: ADVANCED OPERATOR DIAGNOSTICS & INSPECTOR (COLLAPSIBLE / MODE) */}
          {/* ========================================================================= */}
          {operatingMode === 'diagnostics' && (
            <div className="border-t-2 border-dashed border-neutral-300 dark:border-neutral-800 pt-4 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-700 dark:text-neutral-300">
                    Operator Inspector &amp; Low-Level Diagnostics
                  </h3>
                  <p className="text-[11px] text-neutral-500">
                    Inspect worker sessions, lease fencing tokens, raw state machine transitions, globs, and audit trails.
                  </p>
                </div>
                <button
                  onClick={() => setOperatingMode('autonomous')}
                  className="px-2.5 py-1 text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 rounded border border-neutral-300 dark:border-neutral-700"
                >
                  Return to Autonomous Director
                </button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                {/* LEFT COLUMN: Worker Sessions & Creation */}
                <aside className="lg:col-span-4 space-y-3">
                  <form
                    onSubmit={handleCreateSession}
                    className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-3.5 space-y-2.5 text-xs"
                  >
                    <div className="font-semibold uppercase tracking-wider text-neutral-700 dark:text-neutral-300 flex items-center justify-between">
                      <span>New Controlled Worker</span>
                      <button
                        type="button"
                        onClick={() => setShowImport(!showImport)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100"
                      >
                        <Upload className="w-3 h-3" />
                        <span>Import State</span>
                      </button>
                    </div>
                    <input
                      type="text"
                      value={newTitle}
                      onChange={e => setNewTitle(e.target.value)}
                      placeholder="Worker session title"
                      className="w-full px-2.5 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                    />
                    <div className="flex items-center gap-2">
                      <select
                        value={newModel}
                        onChange={e => setNewModel(e.target.value)}
                        className="flex-1 px-2 py-1.5 text-xs font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                      >
                        <option value="gemini-2.5-flash">gemini-2.5-flash</option>
                        <option value="gemini-2.5-pro">gemini-2.5-pro</option>
                        <option value="gemini-4-hydrogen">gemini-4-hydrogen</option>
                        <option value="gemini-4-neon">gemini-4-neon</option>
                        <option value="gemini-4-carbon">gemini-4-carbon</option>
                        <option value="gemini-4-argon">gemini-4-argon</option>
                      </select>
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-neutral-600 dark:text-neutral-400">
                        <input
                          type="checkbox"
                          checked={newSafeMode}
                          onChange={e => setNewSafeMode(e.target.checked)}
                        />
                        <span>Safe Mode</span>
                      </label>
                    </div>
                    <button
                      type="submit"
                      disabled={busyAction !== null}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 font-semibold text-white bg-neutral-900 dark:bg-neutral-100 dark:text-neutral-900 rounded hover:opacity-90 disabled:opacity-40"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Create Controlled Session</span>
                    </button>

                    {showImport && (
                      <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 space-y-2">
                        <textarea
                          rows={4}
                          value={importJson}
                          onChange={e => setImportJson(e.target.value)}
                          placeholder="Paste exported JSON session bundle..."
                          className="w-full px-2 py-1.5 text-[11px] font-mono bg-neutral-50 dark:bg-neutral-950 border border-neutral-300 dark:border-neutral-700 rounded"
                        />
                        <button
                          type="button"
                          onClick={handleImportSession}
                          className="w-full px-2.5 py-1.5 text-[11px] font-semibold bg-neutral-800 text-white rounded hover:opacity-90"
                        >
                          Import Snapshot
                        </button>
                      </div>
                    )}
                  </form>

                  <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
                    <div className="px-3.5 py-2.5 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                      Worker Sessions ({sessions.length})
                    </div>
                    <div className="divide-y divide-neutral-200 dark:divide-neutral-800 max-h-[400px] overflow-y-auto">
                      {sessions.length === 0 ? (
                        <div className="p-4 text-xs text-neutral-500 text-center">
                          No controlled sessions yet. Run an autonomous mission above to initialize one.
                        </div>
                      ) : (
                        sessions.map(s => (
                          <button
                            key={s.sessionId}
                            onClick={() => setSelectedId(s.sessionId)}
                            className={`w-full text-left p-3 space-y-1 transition-colors ${
                              selectedId === s.sessionId
                                ? 'bg-neutral-100 dark:bg-neutral-800/70'
                                : 'hover:bg-neutral-50 dark:hover:bg-neutral-800/30'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                                {s.title}
                              </span>
                              <span className={`px-1.5 py-0.5 text-[10px] font-mono rounded border shrink-0 ${stateBadgeClass(s.state)}`}>
                                {s.state}
                              </span>
                            </div>
                            <div className="text-[11px] font-mono text-neutral-500 flex items-center justify-between">
                              <span className="truncate">{s.sessionId}</span>
                              <span>
                                tasks:{s.taskOrder.length} · q:{s.taskQueue.length}
                              </span>
                            </div>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                </aside>

                {/* RIGHT 8 COLUMNS: Selected Worker Low-Level Controls */}
                <section className="lg:col-span-8 space-y-3">
                  {!activeSession ? (
                    <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-8 text-center text-xs text-neutral-500">
                      Select or create a controlled worker session to inspect state, leases, tasks, permissions, and live SSE logs.
                    </div>
                  ) : (
                    <>
                      {/* Identity & Lease Telemetry Strip */}
                      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">{activeSession.title}</h2>
                              <span className={`px-2 py-0.5 text-[11px] font-mono font-semibold rounded border ${stateBadgeClass(activeSession.state)}`}>
                                {activeSession.state}
                              </span>
                            </div>
                            <div className="text-[11px] font-mono text-neutral-500 flex flex-wrap gap-x-3 gap-y-0.5">
                              <span>workerId: {activeSession.workerId}</span>
                              <span>stateId: {activeSession.stateId}</span>
                              <span>aiDevSession: {activeSession.aiDeveloperSessionId}</span>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              onClick={handleExportSession}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800"
                            >
                              <Download className="w-3 h-3" />
                              <span>Export</span>
                            </button>
                            <button
                              onClick={handleDeleteSession}
                              disabled={busyAction !== null}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800 rounded hover:bg-rose-50 dark:hover:bg-rose-950/40"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Delete</span>
                            </button>
                          </div>
                        </div>

                        {/* Fenced Lease Telemetry */}
                        <div className="p-2.5 rounded bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                            {activeSession.lease?.active ? (
                              <>
                                <span className="text-emerald-700 dark:text-emerald-400 font-semibold flex items-center gap-1">
                                  <Unlock className="w-3 h-3" />
                                  <span>LEASED: {activeSession.lease.leaseId}</span>
                                </span>
                                <span>holder: {activeSession.lease.holderPrincipalId}</span>
                                <span>fencingToken: #{activeSession.lease.fencingToken}</span>
                              </>
                            ) : (
                              <span className="text-neutral-500 flex items-center gap-1">
                                <Lock className="w-3 h-3" />
                                <span>NO ACTIVE LEASE</span>
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              disabled={busyAction !== null || activeSession.state === 'stopped'}
                              onClick={() =>
                                callBridgeAction('Claim/Renew Lease', `/api/chief-engineer/session/${encodeURIComponent(activeSession.sessionId)}/auth`, {
                                  method: 'POST',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({ forceTakeover: true })
                                })
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded disabled:opacity-40"
                            >
                              <KeyRound className="w-3 h-3" />
                              <span>Claim Lease</span>
                            </button>
                            <button
                              disabled={busyAction !== null || !activeSession.lease?.active}
                              onClick={() =>
                                callBridgeAction('Heartbeat', `/api/chief-engineer/session/${encodeURIComponent(activeSession.sessionId)}/heartbeat`, {
                                  method: 'POST',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({ fencingToken: activeSession.lease?.fencingToken })
                                })
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40"
                            >
                              <Activity className="w-3 h-3" />
                              <span>Heartbeat</span>
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Sub-Navigation Tabs */}
                      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
                        <div className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 px-2 pt-2 flex flex-wrap gap-1 text-xs">
                          {(
                            [
                              ['overview', 'Task Contract & JSON Plan'],
                              ['durable-jobs', 'Durable Jobs & Evidence'],
                              ['permissions', 'Permissions & Scope'],
                              ['logs', `Logs & Stream (${activeSession.logs.length})`],
                              ['artifacts', `Artifacts (${activeSession.artifacts.length})`],
                              ['queue', `Queue & Replay (${activeSession.taskOrder.length})`],
                              ['audit', `Audit Trail (${auditEvents.length})`],
                              ['registry', 'State Machine & Registry']
                            ] as const
                          ).map(([id, label]) => (
                            <button
                              key={id}
                              onClick={() => setSubTab(id)}
                              className={`px-3 py-2 border-b-2 font-medium transition-colors ${
                                subTab === id
                                  ? 'border-neutral-900 dark:border-neutral-100 text-neutral-900 dark:text-white font-semibold'
                                  : 'border-transparent text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>

                        <div className="p-4 space-y-4">
                          {/* SUB-TAB: DURABLE JOBS & EVIDENCE */}
                          {subTab === 'durable-jobs' && (
                            <DurableJobsPanel
                              sessionIdFilter={activeSession.sessionId}
                              onJobMutated={() => {
                                loadSessions();
                                loadSelectedSession(activeSession.sessionId);
                                onWorkspaceMutated();
                              }}
                            />
                          )}

                          {/* SUB-TAB: OVERVIEW (TASK ASSIGN + CURRENT PLAN + CLARIFY) */}
                          {subTab === 'overview' && (
                            <div className="space-y-4">
                              {/* Assign Task Form */}
                              <form onSubmit={handleAssignTask} className="border border-neutral-200 dark:border-neutral-800 rounded-lg p-3.5 space-y-3 text-xs">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-semibold uppercase tracking-wider text-neutral-700 dark:text-neutral-300">
                                    Manual Task Contract &amp; Tool Plan
                                  </span>
                                  <div className="flex flex-wrap gap-1">
                                    {TOOL_PLAN_PRESETS.map((preset, idx) => (
                                      <button
                                        key={idx}
                                        type="button"
                                        onClick={() => {
                                          setExecutionMode('tool_plan');
                                          setTaskTitle(preset.title);
                                          setTaskInstruction(preset.instruction);
                                          setToolPlanJson(JSON.stringify(preset.toolPlan, null, 2));
                                        }}
                                        className="px-2 py-0.5 text-[11px] bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 rounded border border-neutral-200 dark:border-neutral-700"
                                      >
                                        {preset.label}
                                      </button>
                                    ))}
                                  </div>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                  <input
                                    type="text"
                                    value={taskTitle}
                                    onChange={e => setTaskTitle(e.target.value)}
                                    placeholder="Task title"
                                    className="sm:col-span-2 px-2.5 py-1.5 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                                  />
                                  <select
                                    value={executionMode}
                                    onChange={e => setExecutionMode(e.target.value as any)}
                                    className="px-2 py-1.5 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                                  >
                                    <option value="tool_plan">tool_plan (Deterministic Steps)</option>
                                    <option value="gemini">gemini (Autonomous Model)</option>
                                  </select>
                                </div>

                                <textarea
                                  rows={2}
                                  value={taskInstruction}
                                  onChange={e => setTaskInstruction(e.target.value)}
                                  placeholder="Engineering instruction..."
                                  className="w-full px-2.5 py-1.5 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                                />

                                {executionMode === 'tool_plan' && (
                                  <div>
                                    <label className="block text-[11px] font-mono text-neutral-500 mb-1">toolPlan JSON Steps</label>
                                    <textarea
                                      rows={4}
                                      value={toolPlanJson}
                                      onChange={e => setToolPlanJson(e.target.value)}
                                      className="w-full px-2.5 py-1.5 text-[11px] font-mono bg-neutral-950 text-neutral-100 border border-neutral-700 rounded"
                                    />
                                  </div>
                                )}

                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <select
                                      value={taskScope}
                                      onChange={e => setTaskScope(e.target.value as any)}
                                      className="px-2 py-1 text-[11px] font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                                    >
                                      <option value="workspace-read">workspace-read</option>
                                      <option value="workspace-propose">workspace-propose</option>
                                      <option value="controlled-execution">controlled-execution</option>
                                      <option value="full-supervised">full-supervised</option>
                                    </select>
                                    <select
                                      value={approvalPolicy}
                                      onChange={e => setApprovalPolicy(e.target.value as any)}
                                      className="px-2 py-1 text-[11px] font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                                    >
                                      <option value="ALWAYS_ASK_RISKY">ALWAYS_ASK_RISKY</option>
                                      <option value="ASK_ALL_MUTATIONS">ASK_ALL_MUTATIONS</option>
                                      <option value="STRICT_READ_ONLY">STRICT_READ_ONLY</option>
                                    </select>
                                    <label className="inline-flex items-center gap-1 text-[11px] text-neutral-600 dark:text-neutral-400">
                                      <input type="checkbox" checked={queueOnly} onChange={e => setQueueOnly(e.target.checked)} />
                                      <span>Queue Only</span>
                                    </label>
                                  </div>
                                  <button
                                    type="submit"
                                    disabled={busyAction !== null || activeSession.state === 'stopped'}
                                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 font-semibold text-white bg-neutral-900 dark:bg-neutral-100 dark:text-neutral-900 rounded hover:opacity-90 disabled:opacity-40"
                                  >
                                    <Play className="w-3.5 h-3.5" />
                                    <span>{queueOnly ? 'Enqueue Task' : 'Dispatch Task'}</span>
                                  </button>
                                </div>
                              </form>

                              {/* Clarifications Panel */}
                              <div className="border border-neutral-200 dark:border-neutral-800 rounded-lg p-3.5 space-y-2.5 text-xs">
                                <div className="font-semibold flex items-center gap-1.5 text-neutral-800 dark:text-neutral-200">
                                  <HelpCircle className="w-3.5 h-3.5" />
                                  <span>Clarifications &amp; Controller Guidance ({activeSession.clarifications.length})</span>
                                </div>
                                <div className="flex gap-2">
                                  <input
                                    type="text"
                                    value={clarifyQuestion}
                                    onChange={e => setClarifyQuestion(e.target.value)}
                                    placeholder="Submit a clarification question or directive for this worker session..."
                                    className="flex-1 px-2.5 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                                  />
                                  <button
                                    type="button"
                                    disabled={!clarifyQuestion.trim() || busyAction !== null}
                                    onClick={async () => {
                                      const ok = await callBridgeAction('Submit Clarification', `/api/chief-engineer/session/${encodeURIComponent(activeSession.sessionId)}/clarify`, {
                                        method: 'POST',
                                        headers: { 'Content-Type': 'application/json' },
                                        body: JSON.stringify({ question: clarifyQuestion.trim() })
                                      });
                                      if (ok) setClarifyQuestion('');
                                    }}
                                    className="px-3 py-1.5 font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded disabled:opacity-40"
                                  >
                                    Clarify
                                  </button>
                                </div>
                                {activeSession.clarifications.map(c => (
                                  <div key={c.clarificationId} className="p-2.5 rounded bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 space-y-1.5 text-[11px]">
                                    <div className="flex items-center justify-between font-mono">
                                      <span className="font-semibold">{c.question}</span>
                                      <span className={c.status === 'ANSWERED' ? 'text-emerald-600' : 'text-amber-600'}>{c.status}</span>
                                    </div>
                                    {c.answer ? (
                                      <div className="font-mono text-neutral-600 dark:text-neutral-400">Answer ({c.answeredBy}): {c.answer}</div>
                                    ) : (
                                      <div className="flex gap-2">
                                        <input
                                          type="text"
                                          value={clarifyAnswer[c.clarificationId] || ''}
                                          onChange={e => setClarifyAnswer(prev => ({ ...prev, [c.clarificationId]: e.target.value }))}
                                          placeholder="Provide controller answer..."
                                          className="flex-1 px-2 py-1 bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded"
                                        />
                                        <button
                                          type="button"
                                          onClick={() =>
                                            callBridgeAction('Answer Clarification', `/api/chief-engineer/session/${encodeURIComponent(activeSession.sessionId)}/clarify`, {
                                              method: 'POST',
                                              headers: { 'Content-Type': 'application/json' },
                                              body: JSON.stringify({
                                                clarificationId: c.clarificationId,
                                                answer: clarifyAnswer[c.clarificationId] || ''
                                              })
                                            })
                                          }
                                          className="px-2.5 py-1 bg-neutral-800 text-white rounded"
                                        >
                                          Respond
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* SUB-TAB: PERMISSIONS & SCOPE */}
                          {subTab === 'permissions' && (
                            <div className="space-y-4 text-xs">
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                <div className="border border-neutral-200 dark:border-neutral-800 rounded p-3 space-y-2">
                                  <div className="font-semibold">Tool Scope Restrictions</div>
                                  <label className="block text-[11px] text-neutral-500">allowedTools (comma-separated, * for all)</label>
                                  <input
                                    type="text"
                                    value={allowedToolsInput}
                                    onChange={e => setAllowedToolsInput(e.target.value)}
                                    className="w-full px-2.5 py-1.5 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                                  />
                                  <label className="block text-[11px] text-neutral-500">disallowedTools (comma-separated)</label>
                                  <input
                                    type="text"
                                    value={disallowedToolsInput}
                                    onChange={e => setDisallowedToolsInput(e.target.value)}
                                    className="w-full px-2.5 py-1.5 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                                  />
                                  <button
                                    onClick={() =>
                                      callBridgeAction('Restrict Tools', `/api/chief-engineer/session/${encodeURIComponent(activeSession.sessionId)}/permissions/tools`, {
                                        method: 'POST',
                                        headers: { 'Content-Type': 'application/json' },
                                        body: JSON.stringify({
                                          allowedTools: allowedToolsInput.split(',').map(s => s.trim()).filter(Boolean),
                                          disallowedTools: disallowedToolsInput.split(',').map(s => s.trim()).filter(Boolean)
                                        })
                                      })
                                    }
                                    className="px-3 py-1.5 font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded"
                                  >
                                    Apply Tool Policy
                                  </button>
                                </div>

                                <div className="border border-neutral-200 dark:border-neutral-800 rounded p-3 space-y-2">
                                  <div className="font-semibold">File Scope Restrictions</div>
                                  <label className="block text-[11px] text-neutral-500">allowedFiles globs (comma-separated)</label>
                                  <input
                                    type="text"
                                    value={allowedFilesInput}
                                    onChange={e => setAllowedFilesInput(e.target.value)}
                                    className="w-full px-2.5 py-1.5 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                                  />
                                  <label className="block text-[11px] text-neutral-500">disallowedFiles globs (comma-separated)</label>
                                  <input
                                    type="text"
                                    value={disallowedFilesInput}
                                    onChange={e => setDisallowedFilesInput(e.target.value)}
                                    className="w-full px-2.5 py-1.5 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                                  />
                                  <button
                                    onClick={() =>
                                      callBridgeAction('Restrict Files', `/api/chief-engineer/session/${encodeURIComponent(activeSession.sessionId)}/permissions/files`, {
                                        method: 'POST',
                                        headers: { 'Content-Type': 'application/json' },
                                        body: JSON.stringify({
                                          allowedFiles: allowedFilesInput.split(',').map(s => s.trim()).filter(Boolean),
                                          disallowedFiles: disallowedFilesInput.split(',').map(s => s.trim()).filter(Boolean)
                                        })
                                      })
                                    }
                                    className="px-3 py-1.5 font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded"
                                  >
                                    Apply File Policy
                                  </button>
                                </div>
                              </div>

                              <div className="border border-neutral-200 dark:border-neutral-800 rounded p-3 space-y-2">
                                <div className="font-semibold">Network, Shell &amp; Destructive Execution Policy</div>
                                <div className="flex flex-wrap items-center gap-4">
                                  <select
                                    value={networkScopeInput}
                                    onChange={e => setNetworkScopeInput(e.target.value as any)}
                                    className="px-2.5 py-1.5 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                                  >
                                    <option value="standard">standard</option>
                                    <option value="restricted-allowlist">restricted-allowlist</option>
                                    <option value="local-only">local-only</option>
                                    <option value="disabled">disabled</option>
                                  </select>
                                  <label className="inline-flex items-center gap-1.5">
                                    <input type="checkbox" checked={allowShellInput} onChange={e => setAllowShellInput(e.target.checked)} />
                                    <span>allowShellCommands</span>
                                  </label>
                                  <label className="inline-flex items-center gap-1.5">
                                    <input type="checkbox" checked={allowDestructiveInput} onChange={e => setAllowDestructiveInput(e.target.checked)} />
                                    <span>allowDestructive</span>
                                  </label>
                                  <button
                                    onClick={() =>
                                      callBridgeAction('Update Network & Execution Policy', `/api/chief-engineer/session/${encodeURIComponent(activeSession.sessionId)}/permissions/network`, {
                                        method: 'POST',
                                        headers: { 'Content-Type': 'application/json' },
                                        body: JSON.stringify({
                                          networkScope: networkScopeInput,
                                          allowShellCommands: allowShellInput,
                                          allowDestructive: allowDestructiveInput
                                        })
                                      })
                                    }
                                    className="px-3 py-1.5 font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded"
                                  >
                                    Apply Network &amp; Execution Policy
                                  </button>
                                </div>
                              </div>
                            </div>
                          )}

                          {/* SUB-TAB: LOGS & LIVE STREAM */}
                          {subTab === 'logs' && (
                            <div className="space-y-3 text-xs">
                              <div className="font-semibold">Live SSE Stream Packets ({liveEvents.length})</div>
                              <div className="bg-neutral-950 text-neutral-200 font-mono text-[11px] rounded p-3 max-h-48 overflow-y-auto space-y-1">
                                {liveEvents.length === 0 ? (
                                  <div className="text-neutral-500">Subscribed to /api/chief-engineer/session/{activeSession.sessionId}/stream; awaiting live events...</div>
                                ) : (
                                  liveEvents.map((ev, i) => (
                                    <div key={i} className="truncate">
                                      <span className="text-emerald-400">[{ev.evtName}]</span> {JSON.stringify(ev.parsed.payload ?? ev.parsed)}
                                    </div>
                                  ))
                                )}
                              </div>

                              <div className="font-semibold">Persisted Worker Logs ({activeSession.logs.length})</div>
                              <div className="divide-y divide-neutral-200 dark:border-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded max-h-80 overflow-y-auto">
                                {activeSession.logs.slice().reverse().map(l => (
                                  <div key={l.logId} className="p-2.5 text-[11px] font-mono flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                      <span className="uppercase font-semibold text-neutral-500 mr-2">[{l.level}]</span>
                                      <span className="text-neutral-900 dark:text-neutral-100 break-words">{l.message}</span>
                                    </div>
                                    <span className="text-neutral-400 shrink-0">{new Date(l.timestamp).toLocaleTimeString()}</span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* SUB-TAB: ARTIFACTS */}
                          {subTab === 'artifacts' && (
                            <div className="space-y-2 text-xs">
                              {activeSession.artifacts.length === 0 ? (
                                <div className="py-8 text-center text-neutral-500">No artifacts recorded yet in this worker session.</div>
                              ) : (
                                activeSession.artifacts.map(art => (
                                  <div key={art.artifactId} className="border border-neutral-200 dark:border-neutral-800 rounded p-3 space-y-1.5">
                                    <div className="flex items-center justify-between font-mono text-[11px]">
                                      <span className="font-semibold flex items-center gap-1.5">
                                        <FileCode2 className="w-3.5 h-3.5" />
                                        <span>{art.name}</span>
                                      </span>
                                      <span className="text-neutral-500">{art.kind} · {new Date(art.createdAt).toLocaleTimeString()}</span>
                                    </div>
                                    <div className="text-[11px] text-neutral-600 dark:text-neutral-400">{art.summary}</div>
                                    {art.sha256 && <div className="text-[10px] font-mono text-neutral-500">sha256: {art.sha256}</div>}
                                  </div>
                                ))
                              )}
                            </div>
                          )}

                          {/* SUB-TAB: QUEUE & REPLAY */}
                          {subTab === 'queue' && (
                            <div className="space-y-4 text-xs">
                              <div>
                                <div className="font-semibold mb-2">Pending Task Queue ({activeSession.taskQueue.length})</div>
                                {activeSession.taskQueue.length === 0 ? (
                                  <div className="text-neutral-500 font-mono text-[11px]">Queue empty.</div>
                                ) : (
                                  <div className="space-y-1.5">
                                    {activeSession.taskQueue.map((qt: any) => (
                                      <div key={qt.taskId} className="p-2.5 border border-neutral-200 dark:border-neutral-800 rounded font-mono text-[11px] flex justify-between">
                                        <span>{qt.taskId}: {qt.title}</span>
                                        <span>{qt.priority}</span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>

                              <div>
                                <div className="font-semibold mb-2 flex items-center gap-1.5">
                                  <History className="w-3.5 h-3.5" />
                                  <span>Task History &amp; Snapshot Replay ({activeSession.taskOrder.length})</span>
                                </div>
                                <div className="space-y-2">
                                  {activeSession.taskOrder.map(tid => {
                                    const tRec = activeSession.tasks[tid];
                                    if (!tRec) return null;
                                    return (
                                      <div key={tid} className="p-3 border border-neutral-200 dark:border-neutral-800 rounded flex items-center justify-between gap-3">
                                        <div className="min-w-0 space-y-0.5 font-mono text-[11px]">
                                          <div className="font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                                            {tRec.contract.title} ({tid})
                                          </div>
                                          <div className="text-neutral-500 truncate">
                                            status={tRec.result.status} · mode={tRec.contract.executionMode} · tools=[{tRec.result.toolsUsed.join(', ')}]
                                          </div>
                                        </div>
                                        <button
                                          disabled={busyAction !== null || !['idle', 'leased', 'completed', 'failed'].includes(activeSession.state)}
                                          onClick={() =>
                                            callBridgeAction(`Replay ${tid}`, `/api/chief-engineer/session/${encodeURIComponent(activeSession.sessionId)}/replay`, {
                                              method: 'POST',
                                              headers: { 'Content-Type': 'application/json' },
                                              body: JSON.stringify({ taskId: tid })
                                            })
                                          }
                                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40 shrink-0"
                                        >
                                          <RotateCcw className="w-3 h-3" />
                                          <span>Replay</span>
                                        </button>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            </div>
                          )}

                          {/* SUB-TAB: AUDIT TRAIL */}
                          {subTab === 'audit' && (
                            <div className="space-y-2 text-xs">
                              <div className="divide-y divide-neutral-200 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded max-h-96 overflow-y-auto">
                                {auditEvents.map(ev => (
                                  <div key={ev.auditId} className="p-2.5 font-mono text-[11px] flex items-start justify-between gap-2">
                                    <div className="min-w-0 space-y-0.5">
                                      <div>
                                        <span className="font-semibold text-neutral-900 dark:text-neutral-100">{ev.action}</span>
                                        <span className="text-neutral-500"> · {ev.target} · by {ev.actor}</span>
                                      </div>
                                      {ev.error && <div className="text-rose-600">{ev.error}</div>}
                                    </div>
                                    <span
                                      className={`font-semibold shrink-0 ${
                                        ev.result === 'SUCCESS'
                                          ? 'text-emerald-600'
                                          : ev.result === 'PENDING'
                                            ? 'text-amber-600'
                                            : 'text-rose-600'
                                      }`}
                                    >
                                      {ev.result}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* SUB-TAB: REGISTRY & STATE MACHINE */}
                          {subTab === 'registry' && registry && (
                            <div className="space-y-3 text-xs">
                              <div className="font-semibold">Registered State Transitions</div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono text-[11px]">
                                {Object.entries(registry.allowedTransitions).map(([from, tos]) => (
                                  <div key={from} className="p-2 border border-neutral-200 dark:border-neutral-800 rounded">
                                    <span className="font-semibold">{from}</span> → [{tos.join(', ')}]
                                  </div>
                                ))}
                              </div>
                              <div className="font-semibold pt-2">Approval Boundaries ({registry.approvalBoundaries.length})</div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                                {registry.approvalBoundaries.map(b => (
                                  <div key={b.category} className="p-2 border border-neutral-200 dark:border-neutral-800 rounded">
                                    <div className="font-mono font-semibold">{b.category}</div>
                                    <div className="text-neutral-500">{b.description}</div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    </>
                  )}
                </section>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
