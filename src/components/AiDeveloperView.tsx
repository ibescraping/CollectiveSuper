import React, { useState, useEffect, useCallback, useRef } from 'react';
import { GeminiCredentialInspector } from './GeminiCredentialInspector';
import {
  Sparkles,
  Plus,
  Trash2,
  Send,
  Wrench,
  GitPullRequest,
  CheckCircle2,
  XCircle,
  RotateCcw,
  AlertTriangle,
  Play,
  Terminal,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  Cpu,
  FolderGit2,
  FileCode2,
  ShieldAlert,
  SlidersHorizontal
} from 'lucide-react';
import { BackendStatus, SandboxSession } from '../server/sandboxTypes';
import { ProjectPassport } from '../server/sef/types';
import {
  AiDeveloperSessionClient,
  GeminiStatusPayload,
  ProposedCodeChangeClient,
  WorkspaceTab,
  apiAuthFetch
} from '../utils/workspaceApi';

interface AiDeveloperViewProps {
  isAuthenticated: boolean;
  onFocusAuth: () => void;
  backendStatus: BackendStatus;
  terminalSessions: SandboxSession[];
  activeTerminalSession: SandboxSession | null;
  passport: ProjectPassport | null;
  onNavigateTab: (tab: WorkspaceTab) => void;
  onWorkspaceMutated: () => void;
}

export const AiDeveloperView: React.FC<AiDeveloperViewProps> = ({
  isAuthenticated,
  onFocusAuth,
  backendStatus,
  terminalSessions,
  activeTerminalSession,
  passport,
  onNavigateTab,
  onWorkspaceMutated
}) => {
  const [sessions, setSessions] = useState<AiDeveloperSessionClient[]>([]);
  const [activeSession, setActiveSession] = useState<AiDeveloperSessionClient | null>(null);
  const [geminiStatus, setGeminiStatus] = useState<GeminiStatusPayload | null>(null);
  const [selectedModel, setSelectedModel] = useState<string>('gemini-2.5-flash');
  const [selectedTerminalId, setSelectedTerminalId] = useState<string>(activeTerminalSession?.sessionId || '');

  const [prompt, setPrompt] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamPhase, setStreamPhase] = useState<string>('');
  const [streamingText, setStreamingText] = useState<string>('');
  const [liveTools, setLiveTools] = useState<Array<{ id: string; name: string; status: string; args: any; result?: any }>>([]);
  const [lastError, setLastError] = useState<{ code: string; message: string; promptToRetry?: string } | null>(null);

  const [inspectorTab, setInspectorTab] = useState<'diffs' | 'tools' | 'verify' | 'credentials'>('diffs');
  const [mobilePane, setMobilePane] = useState<'chat' | 'sessions' | 'inspector'>('chat');
  const [busyProposalId, setBusyProposalId] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const [actionBanner, setActionBanner] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [workerState, setWorkerState] = useState<{ state: string; pendingApprovals: any[]; safeMode: boolean } | null>(null);
  const [isLaunchingSandbox, setIsLaunchingSandbox] = useState(false);

  const chatEndRef = useRef<HTMLDivElement>(null);

  const loadWorkerBridgeState = useCallback(async (sessionId?: string) => {
    const id = sessionId || activeSession?.sessionId;
    if (!isAuthenticated || !id) {
      setWorkerState(null);
      return;
    }
    try {
      const res = await apiAuthFetch(`/api/chief-engineer/session/${encodeURIComponent(id)}/state`);
      if (res.ok) {
        const data = await res.json();
        setWorkerState({
          state: data.state,
          pendingApprovals: data.pendingApprovals || [],
          safeMode: Boolean(data.session?.permissionProfile?.safeMode)
        });
      } else {
        setWorkerState(null);
      }
    } catch {
      setWorkerState(null);
    }
  }, [isAuthenticated, activeSession?.sessionId]);

  const loadWorkspaceData = useCallback(async () => {
    if (!isAuthenticated) return;
    try {
      const [stRes, sessRes] = await Promise.all([
        apiAuthFetch('/api/gemini/status'),
        apiAuthFetch('/api/gemini/sessions')
      ]);
      if (stRes.ok) {
        setGeminiStatus(await stRes.json());
      }
      if (sessRes.ok) {
        const list: AiDeveloperSessionClient[] = await sessRes.json();
        setSessions(list);
        setActiveSession(prev => {
          if (prev) {
            const refreshed = list.find(s => s.sessionId === prev.sessionId);
            if (refreshed) return refreshed;
          }
          return list[0] || null;
        });
      }
    } catch {
      // handled cleanly by UI states
    }
  }, [isAuthenticated]);

  useEffect(() => {
    loadWorkspaceData();
  }, [loadWorkspaceData]);

  useEffect(() => {
    loadWorkerBridgeState();
    if (!isStreaming || !activeSession?.sessionId) return;
    const t = setInterval(() => loadWorkerBridgeState(activeSession.sessionId), 1500);
    return () => clearInterval(t);
  }, [activeSession?.sessionId, isStreaming, loadWorkerBridgeState]);

  useEffect(() => {
    if (activeTerminalSession?.sessionId && !selectedTerminalId) {
      setSelectedTerminalId(activeTerminalSession.sessionId);
    }
  }, [activeTerminalSession?.sessionId, selectedTerminalId]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeSession?.messages.length, streamingText, liveTools.length]);

  const handleCreateSession = async () => {
    if (!isAuthenticated) return;
    const res = await apiAuthFetch('/api/gemini/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: passport?.projectId || 'super-collective',
        modelId: selectedModel
      })
    });
    if (res.ok) {
      const created: AiDeveloperSessionClient = await res.json();
      setSessions(prev => [created, ...prev]);
      setActiveSession(created);
      setLastError(null);
      setActionBanner(null);
      setMobilePane('chat');
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
    const res = await apiAuthFetch(`/api/gemini/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE'
    });
    if (res.ok) {
      setSessions(prev => {
        const next = prev.filter(s => s.sessionId !== sessionId);
        if (activeSession?.sessionId === sessionId) {
          setActiveSession(next[0] || null);
        }
        return next;
      });
    }
  };

  const handleLaunchSandboxFromAiDev = async () => {
    if (!isAuthenticated) {
      onFocusAuth();
      return;
    }
    setIsLaunchingSandbox(true);
    setActionBanner(null);
    try {
      const res = await apiAuthFetch('/api/sef/infrastructure/cloud-run/launch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        if (data.container?.verifiedSessionId) {
          setSelectedTerminalId(data.container.verifiedSessionId);
        }
        setActionBanner({
          kind: 'ok',
          text: `Cloud Run Sandbox container '${data.container?.containerId || 'worker'}' is READY (${data.container?.verifiedSessionId || 'session verified'}).`
        });
        onWorkspaceMutated();
      } else {
        setActionBanner({
          kind: 'error',
          text: data.error || 'Failed to launch Cloud Run Sandbox container worker.'
        });
      }
    } catch (err: any) {
      setActionBanner({ kind: 'error', text: err?.message || 'Error launching sandbox container.' });
    } finally {
      setIsLaunchingSandbox(false);
    }
  };

  const handleSendPrompt = async (customPrompt?: string) => {
    if (!isAuthenticated) {
      onFocusAuth();
      return;
    }
    const text = (customPrompt !== undefined ? customPrompt : prompt).trim();
    if (!text || isStreaming) return;

    if (customPrompt === undefined) setPrompt('');
    setIsStreaming(true);
    setStreamingText('');
    setStreamPhase('Connecting to Gemini Chief Engineer...');
    setLiveTools([]);
    setLastError(null);
    setActionBanner(null);

    try {
      const res = await apiAuthFetch('/api/gemini/chief-engineer/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: activeSession?.sessionId,
          prompt: text,
          modelId: selectedModel,
          terminalSessionId: selectedTerminalId || undefined
        })
      });

      if (!res.ok || !res.body) {
        const errBody = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        setLastError({ code: errBody.code || `HTTP_${res.status}`, message: errBody.error || 'Request failed', promptToRetry: text });
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split('\n\n');
        buffer = frames.pop() || '';

        for (const frame of frames) {
          const line = frame
            .split('\n')
            .find(l => l.startsWith('data: '));
          if (!line) continue;
          try {
            const ev = JSON.parse(line.slice(6));
            if (ev.type === 'status') {
              setStreamPhase(ev.detail || ev.phase);
            } else if (ev.type === 'tool_call') {
              setLiveTools(prev => [...prev, { id: ev.id, name: ev.name, status: 'running', args: ev.args }]);
            } else if (ev.type === 'tool_result') {
              setLiveTools(prev =>
                prev.map(t => (t.id === ev.id ? { ...t, status: ev.status, result: ev.result } : t))
              );
            } else if (ev.type === 'proposal') {
              setInspectorTab('diffs');
            } else if (ev.type === 'chunk' && typeof ev.delta === 'string') {
              setStreamingText(prev => prev + ev.delta);
            } else if (ev.type === 'session' && ev.session) {
              setActiveSession(ev.session);
              setSessions(prev => {
                const exists = prev.some(s => s.sessionId === ev.session.sessionId);
                return exists
                  ? prev.map(s => (s.sessionId === ev.session.sessionId ? ev.session : s))
                  : [ev.session, ...prev];
              });
            } else if (ev.type === 'error') {
              setLastError({ code: ev.code || 'ENGINEER_ERROR', message: ev.error, promptToRetry: text });
            }
          } catch {
            // ignore partial JSON frames
          }
        }
      }
      onWorkspaceMutated();
    } catch (err: any) {
      setLastError({ code: 'NETWORK_ERROR', message: err.message || 'Streaming connection failed', promptToRetry: text });
    } finally {
      setIsStreaming(false);
      setStreamingText('');
      setStreamPhase('');
      setLiveTools([]);
    }
  };

  const handleProposalAction = async (
    proposal: ProposedCodeChangeClient,
    action: 'approve' | 'reject' | 'rollback'
  ) => {
    if (!activeSession) return;
    setBusyProposalId(proposal.proposalId);
    setActionBanner(null);
    try {
      const res = await apiAuthFetch(
        `/api/gemini/sessions/${encodeURIComponent(activeSession.sessionId)}/proposals/${encodeURIComponent(proposal.proposalId)}/${action}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ runBuildChecks: true })
        }
      );
      const data = await res.json();
      if (data.session) {
        setActiveSession(data.session);
        setSessions(prev => prev.map(s => (s.sessionId === data.session.sessionId ? data.session : s)));
      }
      if (!res.ok || !data.ok) {
        setActionBanner({
          kind: 'error',
          text: `${action.toUpperCase()} blocked/failed for ${proposal.targetRelPath}: ${data.error || 'Operation rejected'}`
        });
      } else {
        setActionBanner({
          kind: 'ok',
          text:
            action === 'approve'
              ? `Approved & applied ${proposal.targetRelPath} via worker PIDs [${(data.proposal?.workerPids || []).join(', ')}].`
              : action === 'rollback'
                ? `Rolled back ${proposal.targetRelPath} to prior state.`
                : `Rejected proposal ${proposal.proposalId}.`
        });
        onWorkspaceMutated();
      }
    } catch (err: any) {
      setActionBanner({ kind: 'error', text: err.message });
    } finally {
      setBusyProposalId(null);
    }
  };

  const handleRunVerification = async (checks: Array<'tsc' | 'build' | 'acceptance-tests'>) => {
    if (!isAuthenticated) {
      onFocusAuth();
      return;
    }
    let sessionId = activeSession?.sessionId;
    if (!sessionId) {
      const createdRes = await apiAuthFetch('/api/gemini/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: passport?.projectId || 'super-collective', modelId: selectedModel })
      });
      if (createdRes.ok) {
        const created: AiDeveloperSessionClient = await createdRes.json();
        setSessions(prev => [created, ...prev]);
        setActiveSession(created);
        sessionId = created.sessionId;
      }
    }
    if (!sessionId) return;

    setIsVerifying(true);
    setActionBanner(null);
    try {
      const res = await apiAuthFetch(`/api/gemini/sessions/${encodeURIComponent(sessionId)}/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ checks })
      });
      const data = await res.json();
      if (data.session) {
        setActiveSession(data.session);
        setSessions(prev => prev.map(s => (s.sessionId === data.session.sessionId ? data.session : s)));
      }
      setInspectorTab('verify');
      if (data.ok && data.run) {
        setActionBanner({
          kind: data.run.overallOk ? 'ok' : 'error',
          text: data.run.overallOk
            ? `Verification passed (${checks.join(', ')}) · Artifact SHA-256 ${data.run.artifactSha256?.slice(0, 12)}`
            : `Verification failed (${checks.join(', ')}) — inspect logs in Builds & Artifacts.`
        });
      }
    } catch (err: any) {
      setActionBanner({ kind: 'error', text: err.message });
    } finally {
      setIsVerifying(false);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-8 text-center space-y-4">
        <ShieldAlert className="w-8 h-8 text-amber-600 dark:text-amber-400 mx-auto" />
        <div className="space-y-1 max-w-lg mx-auto">
          <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
            Operator Authentication Required for AI Developer
          </h2>
          <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
            The Gemini Chief Engineer inspects workspace source code, writes diff proposals, and triggers authorized multi-worker builds. Authenticate with your Operator Control Plane passcode to start or resume a session.
          </p>
        </div>
        <button
          onClick={onFocusAuth}
          className="px-4 py-2 text-xs font-semibold text-white bg-neutral-900 dark:bg-neutral-100 dark:text-neutral-900 rounded-md hover:opacity-90 transition-opacity"
        >
          Sign In to Operator Control Plane
        </button>
      </div>
    );
  }

  const proposals = activeSession?.proposedChanges || [];
  const pendingCount = proposals.filter(p => p.status === 'PENDING_APPROVAL').length;
  const toolsList = activeSession?.toolInvocations || [];
  const verifyRuns = activeSession?.verificationRuns || [];

  const quickPrompts = [
    'Run unified_registry_parity_audit and inspect Project Brain (project_brain_query_or_record summary) to report real platform gaps and open priorities.',
    'Run project_check_circular_dependencies, project_find_duplicate_code, and project_analyze_error_logs and report concrete findings with exact file paths.',
    'Review src/server/workspaceManifest.ts and propose a targeted improvement via propose_surgical_edit so I can review the unified diff and run worker verification.'
  ];

  const powerActionChips: ReadonlyArray<{ label: string; prompt: string }> = [
    {
      label: 'Parity & Gap Audit',
      prompt: 'Run unified_registry_parity_audit (onlyGaps=false) and report backed vs partial/UI-only capabilities plus any missing router capabilities.'
    },
    {
      label: 'Static & Cycle Scan',
      prompt: 'Run project_check_circular_dependencies, project_find_duplicate_code, and project_check_unused_exports and summarize concrete findings.'
    },
    {
      label: 'Error Log Analysis',
      prompt: 'Run project_analyze_error_logs and summarize any failed durable jobs, Control Bridge denials/failures, or sandbox errors.'
    },
    {
      label: 'Evidence & Benchmarks',
      prompt: 'Inspect evidence_lineage_inspect (list_evidence, list_lessons) and evaluation_integrity_inspect_or_run (list_benchmarks, list_evaluations) and summarize verification health.'
    },
    {
      label: 'Project Brain Brief',
      prompt: 'Call project_brain_query_or_record (summary, list_adrs, list_defects, list_tasks) and present open defects, active tasks, and architectural decisions.'
    }
  ];

  return (
    <div className="space-y-3">
      {/* Top Status & Mobile Sub-Pane Switcher */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-neutral-900 dark:text-neutral-100">
            <Sparkles className="w-4 h-4" />
            <span>AI Developer Workspace</span>
          </div>
          <span className="text-neutral-300 dark:text-neutral-700" aria-hidden="true">|</span>
          <span className="font-mono text-neutral-600 dark:text-neutral-400">
            Project: <span className="text-neutral-900 dark:text-neutral-100 font-medium">{passport?.projectId || 'super-collective'}</span>
            {passport?.sourceRevision ? ` (${passport.sourceRevision})` : ''}
          </span>
          <span className="text-neutral-300 dark:text-neutral-700" aria-hidden="true">·</span>
          <span className="font-mono">
            Model:{' '}
            <span className={geminiStatus?.configured ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-rose-700 dark:text-rose-400 font-semibold'}>
              {geminiStatus?.configured ? `${selectedModel} (server route active)` : `${selectedModel} (GEMINI_API_KEY missing)`}
            </span>
            {geminiStatus?.sharedGatewayActive && (
              <span className="ml-1.5 text-[11px] text-neutral-500 dark:text-neutral-400">
                · Gateway {geminiStatus.rateLimitState?.concurrencyInFlight ?? 0}/{geminiStatus.rateLimitState?.maxConcurrentRequests ?? 3} active
                {geminiStatus.rateLimitState?.cooledDownModels?.length
                  ? ` · ${geminiStatus.rateLimitState.cooledDownModels.length} model(s) cooling`
                  : ''}
              </span>
            )}
          </span>
          <span className="text-neutral-300 dark:text-neutral-700" aria-hidden="true">·</span>
          <span className="font-mono inline-flex items-center gap-1.5">
            <span>
              Sandbox:{' '}
              <span className={backendStatus === 'READY' ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-amber-700 dark:text-amber-400 font-semibold'}>
                {backendStatus}
              </span>
            </span>
            {backendStatus !== 'READY' && (
              <button
                onClick={handleLaunchSandboxFromAiDev}
                disabled={isLaunchingSandbox}
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-sans font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded hover:opacity-90 disabled:opacity-50"
                title="Launch isolated Cloud Run Sandbox container worker and elevate backend to READY"
              >
                <Play className="w-2.5 h-2.5 fill-current" />
                <span>{isLaunchingSandbox ? 'Launching...' : 'Launch Sandbox'}</span>
              </button>
            )}
          </span>
          <span className="text-neutral-300 dark:text-neutral-700" aria-hidden="true">·</span>
          <button
            onClick={() => onNavigateTab('chief-engineer-control')}
            className="inline-flex items-center gap-1 font-mono px-2 py-0.5 rounded border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <SlidersHorizontal className="w-3 h-3" />
            <span>
              Worker: {workerState ? workerState.state : 'bridge-ready'}
              {workerState?.safeMode ? ' (safeMode)' : ''}
            </span>
          </button>
        </div>

        {/* Mobile pane switcher */}
        <div className="flex lg:hidden items-center gap-1 p-0.5 bg-neutral-100 dark:bg-neutral-800 rounded-md text-xs self-start">
          <button
            onClick={() => setMobilePane('chat')}
            className={`px-2.5 py-1 rounded ${mobilePane === 'chat' ? 'bg-white dark:bg-neutral-900 font-semibold text-neutral-900 dark:text-white' : 'text-neutral-500'}`}
          >
            Chat
          </button>
          <button
            onClick={() => setMobilePane('sessions')}
            className={`px-2.5 py-1 rounded ${mobilePane === 'sessions' ? 'bg-white dark:bg-neutral-900 font-semibold text-neutral-900 dark:text-white' : 'text-neutral-500'}`}
          >
            Sessions ({sessions.length})
          </button>
          <button
            onClick={() => setMobilePane('inspector')}
            className={`px-2.5 py-1 rounded ${mobilePane === 'inspector' ? 'bg-white dark:bg-neutral-900 font-semibold text-neutral-900 dark:text-white' : 'text-neutral-500'}`}
          >
            Diffs & Builds {pendingCount > 0 ? `(${pendingCount})` : ''}
          </button>
        </div>
      </div>

      {workerState && workerState.pendingApprovals.length > 0 && activeSession && (
        <div className="px-4 py-3 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-xs space-y-2">
          <div className="font-semibold text-amber-900 dark:text-amber-200 flex items-center justify-between">
            <span>Control Bridge paused at Approval Boundary ({workerState.pendingApprovals.length})</span>
            <button onClick={() => onNavigateTab('chief-engineer-control')} className="underline text-[11px]">
              Open CE Control
            </button>
          </div>
          {workerState.pendingApprovals.map((appr: any) => (
            <div key={appr.approvalId} className="flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-neutral-900 p-2 rounded border border-amber-200 dark:border-amber-800">
              <div className="font-mono text-[11px]">
                <span className="font-semibold">{appr.toolName}</span> ({appr.target}) — {appr.reason}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={async () => {
                    await apiAuthFetch(`/api/chief-engineer/session/${encodeURIComponent(activeSession.sessionId)}/approve`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ approvalId: appr.approvalId })
                    });
                    loadWorkerBridgeState(activeSession.sessionId);
                  }}
                  className="px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-700 rounded hover:bg-emerald-800"
                >
                  Approve
                </button>
                <button
                  onClick={async () => {
                    await apiAuthFetch(`/api/chief-engineer/session/${encodeURIComponent(activeSession.sessionId)}/reject`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ approvalId: appr.approvalId, reason: 'Rejected in AI Developer' })
                    });
                    loadWorkerBridgeState(activeSession.sessionId);
                  }}
                  className="px-2.5 py-1 text-[11px] font-semibold text-rose-700 border border-rose-300 rounded hover:bg-rose-50"
                >
                  Reject
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {actionBanner && (
        <div
          className={`px-4 py-2.5 rounded-lg border text-xs flex items-center justify-between gap-2 ${
            actionBanner.kind === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span>{actionBanner.text}</span>
          <button onClick={() => setActionBanner(null)} className="underline text-[11px] shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {/* Main 3-Pane Responsive Engineering Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT PANE: Sessions, Model & Project Context */}
        <aside className={`lg:col-span-3 space-y-3 ${mobilePane === 'sessions' ? 'block' : 'hidden lg:block'}`}>
          {/* Context & Model Selection */}
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-neutral-700 dark:text-neutral-300 flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5" />
                <span>Chief Engineer Config</span>
              </span>
              <button
                onClick={handleCreateSession}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-white bg-neutral-900 dark:bg-neutral-100 dark:text-neutral-900 rounded hover:opacity-90"
              >
                <Plus className="w-3 h-3" />
                <span>New Session</span>
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <div>
                <label className="block text-[11px] text-neutral-500 dark:text-neutral-400 mb-1">
                  Inference Model
                </label>
                <select
                  value={selectedModel}
                  onChange={e => setSelectedModel(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md text-neutral-900 dark:text-neutral-100"
                >
                  <option value="gemini-2.5-flash">Gemini 2.5 Flash (Operational Engineering)</option>
                  <option value="gemini-3.1-flash-lite">Gemini 3.1 Flash-Lite (High-RPM Rate-Limit Safe)</option>
                  <option value="gemini-4-hydrogen">Gemini 4 Hydrogen (Next-Gen Fast)</option>
                  <option value="gemini-2.5-pro">Gemini 2.5 Pro (Advanced Reasoning)</option>
                  <option value="gemini-4-neon">Gemini 4 Neon (Deep Architecture)</option>
                  <option value="gemini-4-carbon">Gemini 4 Carbon (Deep Reasoning)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-neutral-500 dark:text-neutral-400 mb-1">
                  Attached Terminal Session
                </label>
                <select
                  value={selectedTerminalId}
                  onChange={e => setSelectedTerminalId(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md text-neutral-900 dark:text-neutral-100"
                >
                  <option value="">None (Worktree + Source Tools)</option>
                  {terminalSessions.map(ts => (
                    <option key={ts.sessionId} value={ts.sessionId}>
                      {ts.sessionId} ({ts.state})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Project Passport Summary */}
            <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 text-[11px] space-y-1 text-neutral-600 dark:text-neutral-400">
              <div className="flex items-center justify-between font-medium text-neutral-800 dark:text-neutral-200">
                <span className="flex items-center gap-1">
                  <FolderGit2 className="w-3.5 h-3.5" />
                  <span>Active Context</span>
                </span>
                <button
                  onClick={() => onNavigateTab('projects')}
                  className="text-neutral-500 hover:text-neutral-900 dark:hover:text-white underline"
                >
                  Inspect
                </button>
              </div>
              <div className="font-mono tabular-nums">
                Files: {passport ? Object.keys(passport.fileHashes).length : '—'} · Routes: {passport?.apiRoutes.length ?? '—'} · Tests: {passport?.tests.length ?? '—'}
              </div>
              {passport && (
                <div className="font-mono tabular-nums">
                  Known Bugs: {passport.knownFailures.length} · Open Issues: {passport.openIssues.length}
                </div>
              )}
            </div>
          </div>

          {/* Persistent Conversation History List */}
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
            <div className="px-3.5 py-2.5 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 flex items-center justify-between text-xs font-semibold text-neutral-700 dark:text-neutral-300">
              <span>Persistent Sessions ({sessions.length})</span>
              <button onClick={loadWorkspaceData} title="Refresh sessions" className="text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200">
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="divide-y divide-neutral-200 dark:divide-neutral-800 max-h-[420px] overflow-y-auto">
              {sessions.length === 0 ? (
                <div className="p-4 text-xs text-neutral-500 text-center">
                  No persisted sessions yet. Send a message or click New Session to begin.
                </div>
              ) : (
                sessions.map(s => {
                  const isActive = activeSession?.sessionId === s.sessionId;
                  const sPending = s.proposedChanges.filter(p => p.status === 'PENDING_APPROVAL').length;
                  return (
                    <div
                      key={s.sessionId}
                      className={`p-3 cursor-pointer flex items-start justify-between gap-2 transition-colors ${
                        isActive ? 'bg-neutral-100 dark:bg-neutral-800/70' : 'hover:bg-neutral-50 dark:hover:bg-neutral-800/30'
                      }`}
                      onClick={() => {
                        setActiveSession(s);
                        setLastError(null);
                        setMobilePane('chat');
                      }}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-xs font-medium text-neutral-900 dark:text-neutral-100 truncate">
                          {s.title}
                        </div>
                        <div className="text-[11px] font-mono text-neutral-500 flex items-center gap-1.5">
                          <span>{s.messages.length} msgs</span>
                          <span>·</span>
                          <span>{s.proposedChanges.length} diffs</span>
                          {sPending > 0 && (
                            <>
                              <span>·</span>
                              <span className="text-amber-600 dark:text-amber-400 font-semibold">{sPending} pending</span>
                            </>
                          )}
                        </div>
                      </div>
                      <button
                        onClick={e => {
                          e.stopPropagation();
                          handleDeleteSession(s.sessionId);
                        }}
                        aria-label={`Delete session ${s.title}`}
                        className="p-1 text-neutral-400 hover:text-rose-600 shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </aside>

        {/* CENTER PANE: Multi-Turn Streaming Conversation & Composer */}
        <section className={`lg:col-span-5 flex flex-col bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden ${mobilePane === 'chat' ? 'flex' : 'hidden lg:flex'}`}>
          {/* Conversation Header */}
          <div className="px-4 py-2.5 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                {activeSession ? activeSession.title : 'New Gemini Chief Engineer Session'}
              </div>
              <div className="text-[11px] font-mono text-neutral-500 truncate">
                {activeSession ? `${activeSession.sessionId} · ${activeSession.modelId}` : `Ready with ${selectedModel}`}
              </div>
            </div>
            <button
              onClick={() => handleRunVerification(['tsc'])}
              disabled={isVerifying}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200 shrink-0 disabled:opacity-40"
            >
              <Play className="w-3 h-3" />
              <span>{isVerifying ? 'Checking...' : 'Typecheck'}</span>
            </button>
          </div>

          {/* Messages Feed */}
          <div className="p-4 space-y-4 min-h-[420px] max-h-[600px] overflow-y-auto">
            {(!activeSession || activeSession.messages.length === 0) && !isStreaming && (
              <div className="space-y-4 py-4">
                <div className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                  Ask the Chief Engineer to inspect the live codebase, analyze dependencies or failures, propose unified code diffs for review, or delegate builds across isolated OS worker processes.
                </div>
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                    Suggested Engineering Tasks
                  </div>
                  {quickPrompts.map((qp, i) => (
                    <button
                      key={i}
                      onClick={() => handleSendPrompt(qp)}
                      className="w-full text-left p-2.5 text-xs bg-neutral-50 dark:bg-neutral-800/60 hover:bg-neutral-100 dark:hover:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-md text-neutral-800 dark:text-neutral-200 transition-colors"
                    >
                      {qp}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {activeSession?.messages.map(msg => (
              <div key={msg.id} className="space-y-2">
                <div className="flex items-center justify-between text-[11px] font-mono text-neutral-500">
                  <span className="font-semibold uppercase text-neutral-700 dark:text-neutral-300">
                    {msg.role === 'user' ? 'Operator' : msg.role === 'error' ? 'Engine Error' : `Chief Engineer · ${msg.modelId || selectedModel}`}
                  </span>
                  <span>
                    {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                    {msg.usage?.totalTokens ? ` · ${msg.usage.totalTokens} tok` : ''}
                  </span>
                </div>

                {msg.toolInvocations && msg.toolInvocations.length > 0 && (
                  <div className="space-y-1">
                    {msg.toolInvocations.map(t => (
                      <div key={t.id} className="border border-neutral-200 dark:border-neutral-800 rounded bg-neutral-50 dark:bg-neutral-950/60 text-[11px] font-mono">
                        <button
                          onClick={() => setExpandedTools(prev => ({ ...prev, [t.id]: !prev[t.id] }))}
                          className="w-full px-2.5 py-1.5 flex items-center justify-between text-left hover:bg-neutral-100 dark:hover:bg-neutral-800/40"
                        >
                          <span className="flex items-center gap-1.5 text-neutral-700 dark:text-neutral-300">
                            {expandedTools[t.id] ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                            <Wrench className="w-3 h-3 text-neutral-500" />
                            <span>{t.name}</span>
                          </span>
                          <span className={t.status === 'ok' ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}>
                            {t.status}
                          </span>
                        </button>
                        {expandedTools[t.id] && (
                          <pre className="p-2.5 border-t border-neutral-200 dark:border-neutral-800 overflow-x-auto max-h-48 text-[10px] text-neutral-600 dark:text-neutral-400">
                            {JSON.stringify({ args: t.args, result: t.result }, null, 2)}
                          </pre>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <div
                  className={`p-3 rounded-lg text-xs leading-relaxed whitespace-pre-wrap break-words ${
                    msg.role === 'user'
                      ? 'bg-neutral-100 dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 border border-neutral-200 dark:border-neutral-700'
                      : msg.role === 'error'
                        ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 border border-rose-200 dark:border-rose-800'
                        : 'bg-white dark:bg-neutral-950 text-neutral-800 dark:text-neutral-200 border border-neutral-200 dark:border-neutral-800'
                  }`}
                >
                  {msg.content}
                </div>
              </div>
            ))}

            {/* Active Streaming Turn */}
            {isStreaming && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px] font-mono text-neutral-500">
                  <span className="flex items-center gap-1.5 font-semibold text-neutral-800 dark:text-neutral-200">
                    <RefreshCw className="w-3 h-3 animate-spin" />
                    <span>{streamPhase || 'Streaming response...'}</span>
                  </span>
                </div>

                {liveTools.length > 0 && (
                  <div className="space-y-1">
                    {liveTools.map(lt => (
                      <div key={lt.id} className="px-2.5 py-1.5 border border-neutral-200 dark:border-neutral-800 rounded bg-neutral-50 dark:bg-neutral-950/60 text-[11px] font-mono flex items-center justify-between">
                        <span className="flex items-center gap-1.5">
                          <Wrench className="w-3 h-3 text-neutral-500" />
                          <span>{lt.name}</span>
                        </span>
                        <span className={lt.status === 'running' ? 'text-neutral-500' : lt.status === 'ok' ? 'text-emerald-600' : 'text-amber-600'}>
                          {lt.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {streamingText && (
                  <div className="p-3 rounded-lg text-xs leading-relaxed whitespace-pre-wrap break-words bg-white dark:bg-neutral-950 text-neutral-800 dark:text-neutral-200 border border-neutral-200 dark:border-neutral-800">
                    {streamingText}
                  </div>
                )}
              </div>
            )}

            {/* Honest Error Recovery Box */}
            {lastError && !isStreaming && (
              <div className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-lg text-xs text-rose-800 dark:text-rose-200 space-y-2">
                <div className="flex items-center gap-2 font-semibold">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{lastError.code}: {lastError.message}</span>
                </div>
                {lastError.promptToRetry && (
                  <button
                    onClick={() => handleSendPrompt(lastError.promptToRetry)}
                    className="px-2.5 py-1 text-[11px] font-semibold bg-rose-700 text-white rounded hover:bg-rose-800"
                  >
                    Retry Last Request
                  </button>
                )}
              </div>
            )}

            <div ref={chatEndRef} />
          </div>

          {/* Prompt Composer */}
          <div className="p-3 border-t border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900 space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {powerActionChips.map(chip => (
                <button
                  key={chip.label}
                  type="button"
                  disabled={isStreaming}
                  onClick={() => handleSendPrompt(chip.prompt)}
                  className="px-2 py-1 text-[11px] font-medium text-neutral-700 dark:text-neutral-300 bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40 transition-colors"
                >
                  {chip.label}
                </button>
              ))}
            </div>
            <textarea
              rows={3}
              value={prompt}
              onChange={e => setPrompt(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSendPrompt();
                }
              }}
              placeholder="Ask Chief Engineer to inspect files, trace bugs, propose surgical diffs, query Project Brain, or run worker tasks..."
              className="w-full px-3 py-2 text-xs bg-white dark:bg-neutral-950 border border-neutral-300 dark:border-neutral-700 rounded-md text-neutral-900 dark:text-neutral-100 placeholder-neutral-400 focus:outline-none focus:ring-1 focus:ring-neutral-500 resize-none"
            />
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-neutral-500 font-mono">
                Server-side @google/genai · History persisted in SQLite
              </span>
              <button
                onClick={() => handleSendPrompt()}
                disabled={isStreaming || !prompt.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-neutral-900 dark:bg-neutral-100 dark:text-neutral-900 rounded-md hover:opacity-90 disabled:opacity-40"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{isStreaming ? 'Running...' : 'Send'}</span>
              </button>
            </div>
          </div>
        </section>

        {/* RIGHT PANE: Unified Diffs, Approvals, Tool Log, Builds & Artifacts */}
        <section className={`lg:col-span-4 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden ${mobilePane === 'inspector' ? 'block' : 'hidden lg:block'}`}>
          <div className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 px-2 pt-2 flex items-center gap-1 text-xs">
            <button
              onClick={() => setInspectorTab('diffs')}
              className={`px-3 py-2 border-b-2 font-medium transition-colors ${
                inspectorTab === 'diffs'
                  ? 'border-neutral-900 dark:border-neutral-100 text-neutral-900 dark:text-white font-semibold'
                  : 'border-transparent text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
              }`}
            >
              Diffs &amp; Approvals ({proposals.length})
            </button>
            <button
              onClick={() => setInspectorTab('tools')}
              className={`px-3 py-2 border-b-2 font-medium transition-colors ${
                inspectorTab === 'tools'
                  ? 'border-neutral-900 dark:border-neutral-100 text-neutral-900 dark:text-white font-semibold'
                  : 'border-transparent text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
              }`}
            >
              Tools ({toolsList.length})
            </button>
            <button
              onClick={() => setInspectorTab('verify')}
              className={`px-3 py-2 border-b-2 font-medium transition-colors ${
                inspectorTab === 'verify'
                  ? 'border-neutral-900 dark:border-neutral-100 text-neutral-900 dark:text-white font-semibold'
                  : 'border-transparent text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
              }`}
            >
              Builds &amp; Tests ({verifyRuns.length})
            </button>
            <button
              onClick={() => setInspectorTab('credentials')}
              className={`px-3 py-2 border-b-2 font-medium transition-colors ${
                inspectorTab === 'credentials'
                  ? 'border-neutral-900 dark:border-neutral-100 text-neutral-900 dark:text-white font-semibold'
                  : 'border-transparent text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
              }`}
            >
              Credentials
            </button>
          </div>

          <div className="p-3.5 max-h-[640px] overflow-y-auto space-y-3">
            {/* DIFFS & APPROVALS TAB */}
            {inspectorTab === 'diffs' && (
              <>
                {proposals.length === 0 ? (
                  <div className="py-10 text-center text-xs text-neutral-500 space-y-2">
                    <GitPullRequest className="w-6 h-6 mx-auto text-neutral-400" />
                    <p>No proposed code changes in this session yet.</p>
                    <p className="text-[11px] text-neutral-400">
                      Ask the Chief Engineer to propose an improvement or bug fix to inspect its unified diff here.
                    </p>
                  </div>
                ) : (
                  proposals.map(prop => (
                    <div key={prop.proposalId} className="border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden space-y-0">
                      <div className="p-3 bg-neutral-50 dark:bg-neutral-800/50 border-b border-neutral-200 dark:border-neutral-800 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 flex items-center gap-1.5">
                              <FileCode2 className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">{prop.title}</span>
                            </div>
                            <div className="text-[11px] font-mono text-neutral-500 truncate mt-0.5">
                              {prop.targetRelPath} · <span className="text-emerald-600">+{prop.lineStats.added}</span> / <span className="text-rose-600">-{prop.lineStats.removed}</span>
                            </div>
                          </div>
                          <span
                            className={`text-[10px] font-mono font-semibold uppercase shrink-0 ${
                              prop.status === 'APPROVED_APPLIED'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : prop.status === 'PENDING_APPROVAL'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : prop.status === 'FAILED'
                                    ? 'text-rose-700 dark:text-rose-400'
                                    : 'text-neutral-500'
                            }`}
                          >
                            {prop.status}
                          </span>
                        </div>
                        <p className="text-[11px] text-neutral-600 dark:text-neutral-400 leading-relaxed">
                          {prop.rationale}
                        </p>
                      </div>

                      {/* Colored Line Diff */}
                      <div className="bg-neutral-950 text-neutral-100 font-mono text-[11px] overflow-x-auto max-h-56 p-2.5 leading-relaxed">
                        {prop.unifiedDiff.split('\n').map((line, idx) => {
                          const cls = line.startsWith('+') && !line.startsWith('+++')
                            ? 'bg-emerald-950/60 text-emerald-300'
                            : line.startsWith('-') && !line.startsWith('---')
                              ? 'bg-rose-950/60 text-rose-300'
                              : line.startsWith('@@')
                                ? 'text-sky-400'
                                : 'text-neutral-400';
                          return (
                            <div key={idx} className={`px-1 whitespace-pre ${cls}`}>
                              {line}
                            </div>
                          );
                        })}
                      </div>

                      {/* Worker Evidence & Approval Controls */}
                      <div className="p-3 bg-white dark:bg-neutral-900 border-t border-neutral-200 dark:border-neutral-800 space-y-2">
                        {prop.reviewNote && (
                          <div className="text-[11px] text-neutral-600 dark:text-neutral-400">
                            {prop.reviewNote}
                          </div>
                        )}
                        {prop.missionId && (
                          <div className="text-[10px] font-mono text-neutral-500 space-y-0.5">
                            <div>Mission: {prop.missionId} · Worker PIDs: [{(prop.workerPids || []).join(', ')}]</div>
                            {prop.releaseManifestSha256 && (
                              <div>Manifest SHA-256: {prop.releaseManifestSha256.slice(0, 16)}...</div>
                            )}
                          </div>
                        )}
                        {prop.buildCheckOutput && (
                          <pre className="p-2 bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded text-[10px] font-mono max-h-28 overflow-y-auto text-neutral-700 dark:text-neutral-300">
                            {prop.buildCheckOutput}
                          </pre>
                        )}

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {(prop.status === 'PENDING_APPROVAL' || prop.status === 'FAILED') && (
                            <>
                              <button
                                onClick={() => handleProposalAction(prop, 'approve')}
                                disabled={busyProposalId === prop.proposalId}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded disabled:opacity-40"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>{busyProposalId === prop.proposalId ? 'Applying via Workers...' : 'Approve & Apply'}</span>
                              </button>
                              <button
                                onClick={() => handleProposalAction(prop, 'reject')}
                                disabled={busyProposalId === prop.proposalId}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 rounded disabled:opacity-40"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                <span>Reject</span>
                              </button>
                            </>
                          )}
                          {prop.status === 'APPROVED_APPLIED' && (
                            <button
                              onClick={() => handleProposalAction(prop, 'rollback')}
                              disabled={busyProposalId === prop.proposalId}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded disabled:opacity-40"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Rollback Change</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </>
            )}

            {/* TOOLS LOG TAB */}
            {inspectorTab === 'tools' && (
              <div className="space-y-2">
                {toolsList.length === 0 ? (
                  <div className="py-10 text-center text-xs text-neutral-500">
                    No tool calls executed yet in this session.
                  </div>
                ) : (
                  toolsList.slice().reverse().map(t => (
                    <div key={t.id} className="border border-neutral-200 dark:border-neutral-800 rounded p-2.5 space-y-1 text-[11px] font-mono">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-neutral-900 dark:text-neutral-100">{t.name}</span>
                        <span className={t.status === 'ok' ? 'text-emerald-600' : 'text-amber-600'}>{t.status}</span>
                      </div>
                      <div className="text-[10px] text-neutral-500">
                        {new Date(t.timestamp).toLocaleTimeString()} · args: {JSON.stringify(t.args)}
                      </div>
                      <pre className="p-2 bg-neutral-50 dark:bg-neutral-950 rounded max-h-36 overflow-y-auto text-[10px] text-neutral-600 dark:text-neutral-400">
                        {JSON.stringify(t.result, null, 2)}
                      </pre>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* GEMINI CREDENTIAL INSPECTOR */}
            {inspectorTab === 'credentials' && (
              <GeminiCredentialInspector />
            )}

            {/* BUILDS & VERIFICATION TAB */}
            {inspectorTab === 'verify' && (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => handleRunVerification(['tsc'])}
                    disabled={isVerifying}
                    className="px-2.5 py-1.5 text-[11px] font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded hover:opacity-90 disabled:opacity-40"
                  >
                    {isVerifying ? 'Running...' : 'Run tsc --noEmit'}
                  </button>
                  <button
                    onClick={() => handleRunVerification(['tsc', 'build'])}
                    disabled={isVerifying}
                    className="px-2.5 py-1.5 text-[11px] font-medium border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40"
                  >
                    Run Typecheck + Build
                  </button>
                  <button
                    onClick={() => handleRunVerification(['acceptance-tests'])}
                    disabled={isVerifying}
                    className="px-2.5 py-1.5 text-[11px] font-medium border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40"
                  >
                    Run Acceptance Suite
                  </button>
                </div>

                {verifyRuns.length === 0 ? (
                  <div className="py-8 text-center text-xs text-neutral-500">
                    No verification runs executed in this session yet.
                  </div>
                ) : (
                  verifyRuns.map(run => (
                    <div key={run.runId} className="border border-neutral-200 dark:border-neutral-800 rounded-lg p-3 space-y-2 text-xs">
                      <div className="flex items-center justify-between font-mono text-[11px]">
                        <span className={run.overallOk ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-rose-700 dark:text-rose-400 font-semibold'}>
                          {run.overallOk ? 'PASS' : 'FAIL'} · {run.runId}
                        </span>
                        <span className="text-neutral-500">{new Date(run.timestamp).toLocaleTimeString()}</span>
                      </div>
                      {run.artifactSha256 && (
                        <div className="text-[10px] font-mono text-neutral-500 truncate">
                          Artifact SHA-256: {run.artifactSha256}
                        </div>
                      )}
                      {run.checks.map((c, idx) => (
                        <div key={idx} className="space-y-1">
                          <div className="flex items-center justify-between text-[11px] font-mono">
                            <span className="font-semibold text-neutral-800 dark:text-neutral-200">{c.check}</span>
                            <span className={c.ok ? 'text-emerald-600' : 'text-rose-600'}>
                              exit {c.exitCode} ({c.durationMs}ms)
                            </span>
                          </div>
                          <pre className="p-2 bg-neutral-950 text-neutral-200 rounded text-[10px] font-mono max-h-36 overflow-y-auto whitespace-pre-wrap">
                            {c.output}
                          </pre>
                        </div>
                      ))}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          <div className="px-3.5 py-2 border-t border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/30 flex items-center justify-between text-[11px]">
            <span className="text-neutral-500">Need interactive Bash?</span>
            <button
              onClick={() => onNavigateTab('machines')}
              className="inline-flex items-center gap-1 font-medium text-neutral-800 dark:text-neutral-200 hover:underline"
            >
              <Terminal className="w-3 h-3" />
              <span>Machines &amp; Terminal</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};
