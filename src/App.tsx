import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  BackendStatus,
  ControlMode,
  ExecutionTargetKind,
  RuntimeReconnaissanceReport,
  SandboxSession,
  TerminalActor,
  WorkspaceManifest
} from './server/sandboxTypes';
import { ProjectPassport } from './server/sef/types';
import { TerminalTopBar, WORKSPACE_NAV_ITEMS } from './components/TerminalTopBar';
import { DashboardView } from './components/DashboardView';
import { AiDeveloperView } from './components/AiDeveloperView';
import { ProjectsIntelligenceView } from './components/ProjectsIntelligenceView';
import { MissionsAgentsView } from './components/MissionsAgentsView';
import { MachinesTerminalView } from './components/MachinesTerminalView';
import { ModelsProvidersView } from './components/ModelsProvidersView';
import { KnowledgeExchangeView } from './components/KnowledgeExchangeView';
import { ActivityVerificationView } from './components/ActivityVerificationView';
import { RedTeamView } from './components/RedTeamView';
import { BlueTeamView } from './components/BlueTeamView';
import { ApiEndpointsView } from './components/ApiEndpointsView';
import { ChiefEngineerControlView } from './components/ChiefEngineerControlView';
import CapabilityFactoryView from './components/CapabilityFactoryView';
import CapabilityRouterView from './components/CapabilityRouterView';
import EvidenceLineageView from './components/EvidenceLineageView';
import EvaluationIntegrityView from './components/EvaluationIntegrityView';
import { HyperscaleCodebaseView } from './components/HyperscaleCodebaseView';
import { GitHubUsernameStudioView } from './components/GitHubUsernameStudioView';
import {
  AiDeveloperSessionClient,
  GeminiStatusPayload,
  OperatorAuthStatus,
  OverviewPayload,
  RedTeamAuditReportClient,
  WorkspaceTab,
  apiAuthFetch
} from './utils/workspaceApi';
import {
  getOperatorAuthHeaders,
  getOperatorToken,
  setOperatorToken,
  subscribeOperatorToken
} from './utils/operatorSession';
import { useLazyModule, prefetchModule } from './utils/moduleLoader';
import { KeyRound, Lock, ShieldCheck, X } from 'lucide-react';

const loadProjectBrainModule = () => import('./components/ProjectBrainView');
const loadBenchmarksModule = () => import('./components/BenchmarksView');

function LazyProjectBrainSection({ isAuthenticated, onFocusAuth }: { isAuthenticated: boolean; onFocusAuth: () => void }) {
  const { Component, state, error, retry } = useLazyModule('mod:project-brain', loadProjectBrainModule);
  if (state === 'ERROR') {
    return (
      <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 rounded-lg p-6 text-xs space-y-2">
        <div className="font-semibold text-rose-800 dark:text-rose-200">Failed to load Project Brain module: {error}</div>
        <button onClick={retry} className="px-3 py-1.5 bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded">
          Retry Load
        </button>
      </div>
    );
  }
  if (!Component) {
    return (
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-6 text-xs font-mono text-neutral-500">
        Loading Project Brain module on demand...
      </div>
    );
  }
  return <Component isAuthenticated={isAuthenticated} onFocusAuth={onFocusAuth} />;
}

function LazyBenchmarksSection({ isAuthenticated, onFocusAuth }: { isAuthenticated: boolean; onFocusAuth: () => void }) {
  const { Component, state, error, retry } = useLazyModule('mod:benchmark-lab', loadBenchmarksModule);
  if (state === 'ERROR') {
    return (
      <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 rounded-lg p-6 text-xs space-y-2">
        <div className="font-semibold text-rose-800 dark:text-rose-200">Failed to load Benchmarks Lab module: {error}</div>
        <button onClick={retry} className="px-3 py-1.5 bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded">
          Retry Load
        </button>
      </div>
    );
  }
  if (!Component) {
    return (
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-6 text-xs font-mono text-neutral-500">
        Loading Benchmarks Evaluation Lab module on demand...
      </div>
    );
  }
  return <Component isAuthenticated={isAuthenticated} onFocusAuth={onFocusAuth} />;
}

export default function App() {
  // Primary 8-section workspace navigation (Landing view = Engineering Dashboard)
  const [currentTab, setCurrentTab] = useState<WorkspaceTab>('dashboard');
  const [ceControlSurface, setCeControlSurface] = useState<'workers' | 'durable-global' | 'council'>('workers');
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  // In-memory Operator Bearer Auth State (zero localStorage/sessionStorage persistence)
  const [operatorToken, setOperatorTokenState] = useState<string | null>(() => getOperatorToken());
  const [authStatus, setAuthStatus] = useState<OperatorAuthStatus | null>(null);
  const [showAuthPanel, setShowAuthPanel] = useState<boolean>(true);
  const [passcodeInput, setPasscodeInput] = useState<string>('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState<boolean>(false);
  const passcodeInputRef = useRef<HTMLInputElement>(null);

  // Environment, Container & Terminal Backend State
  const [backendStatus, setBackendStatus] = useState<BackendStatus>('PROBING');
  const [executionTarget, setExecutionTarget] = useState<ExecutionTargetKind>('AI_STUDIO_DEV_CONTAINER');
  const [canCreateSession, setCanCreateSession] = useState<boolean>(false);
  const [canExecute, setCanExecute] = useState<boolean>(false);
  const [workerIdentity, setWorkerIdentity] = useState<string>('none');
  const [workerUrl, setWorkerUrl] = useState<string | null>(null);
  const [reconReport, setReconReport] = useState<RuntimeReconnaissanceReport | null>(null);
  const [isProbing, setIsProbing] = useState<boolean>(false);
  const [manifest, setManifest] = useState<WorkspaceManifest | null>(null);
  const [runtimeMetrics, setRuntimeMetrics] = useState<any>(null);

  // Sandbox Terminal Sessions State
  const [terminalSessions, setTerminalSessions] = useState<SandboxSession[]>([]);
  const [activeTerminalSession, setActiveTerminalSession] = useState<SandboxSession | null>(null);
  const [isExecuting, setIsExecuting] = useState<boolean>(false);

  // Authenticated Control-Plane, Project Intelligence & AI Developer Summary State
  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [passport, setPassport] = useState<ProjectPassport | null>(null);
  const [geminiStatus, setGeminiStatus] = useState<GeminiStatusPayload | null>(null);
  const [aiSessions, setAiSessions] = useState<AiDeveloperSessionClient[]>([]);
  const [redTeamExposedCount, setRedTeamExposedCount] = useState<number | null>(null);

  const isAuthenticated = Boolean(operatorToken);

  // Sync dark mode class on <html>
  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [darkMode]);

  // Subscribe to global operator token changes (e.g., auto-cleared on HTTP 401)
  useEffect(() => {
    const unsubscribe = subscribeOperatorToken(token => {
      setOperatorTokenState(token);
      if (!token) {
        setOverview(null);
        setPassport(null);
        setGeminiStatus(null);
        setAiSessions([]);
        setRedTeamExposedCount(null);
        setShowAuthPanel(true);
      }
    });
    return () => {
      unsubscribe();
    };
  }, []);

  const checkAuthStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/sef/auth/status', {
        headers: getOperatorAuthHeaders()
      });
      if (res.ok) {
        const data: OperatorAuthStatus = await res.json();
        setAuthStatus(data);
      }
    } catch {
      // non-blocking on initial boot
    }
  }, []);

  const fetchBackendStatus = useCallback(async () => {
    setIsProbing(true);
    try {
      const res = await fetch('/api/terminal/backend/status');
      if (res.ok) {
        const data = await res.json();
        setBackendStatus(data.status);
        setExecutionTarget(data.executionTarget || 'AI_STUDIO_DEV_CONTAINER');
        setCanCreateSession(Boolean(data.canCreateSession));
        setCanExecute(Boolean(data.canExecute));
        setWorkerIdentity(data.workerIdentity || 'none');
        setWorkerUrl(data.workerUrl || null);
        setReconReport(data.reconnaissance || null);
      } else {
        setBackendStatus('BACKEND_UNAVAILABLE');
        setCanCreateSession(false);
        setCanExecute(false);
      }
    } catch {
      setBackendStatus('BACKEND_UNAVAILABLE');
      setCanCreateSession(false);
      setCanExecute(false);
    } finally {
      setIsProbing(false);
    }
  }, []);

  const fetchPublicTelemetry = useCallback(async () => {
    try {
      const [sessRes, manRes, metRes] = await Promise.all([
        fetch('/api/terminal/sessions'),
        fetch('/api/workspace/manifest'),
        fetch('/api/terminal/runtime/metrics')
      ]);

      if (sessRes.ok) {
        const sessList: SandboxSession[] = await sessRes.json();
        setTerminalSessions(sessList);
        setActiveTerminalSession(prev => {
          const liveDefault = sessList.find(item => item.shellActive && item.state !== 'TERMINATED');
          if (prev) {
            const updated = sessList.find(item => item.sessionId === prev.sessionId);
            if (updated && (updated.shellActive || !liveDefault)) {
              return updated;
            }
          }
          return liveDefault || sessList[0] || null;
        });
      }
      if (manRes.ok) {
        setManifest(await manRes.json());
      }
      if (metRes.ok) {
        setRuntimeMetrics(await metRes.json());
      }
    } catch {
      // handled cleanly by view states
    }
  }, []);

  const fetchControlPlaneOverview = useCallback(async () => {
    if (!getOperatorToken()) return;
    try {
      const [ovRes, gemRes, aiRes] = await Promise.all([
        apiAuthFetch('/api/sef/overview'),
        apiAuthFetch('/api/gemini/status'),
        apiAuthFetch('/api/gemini/sessions')
      ]);
      if (ovRes.ok) setOverview(await ovRes.json());
      if (gemRes.ok) setGeminiStatus(await gemRes.json());
      if (aiRes.ok) setAiSessions(await aiRes.json());
    } catch {
      // handled cleanly via 401 listener or view error banners
    }
  }, []);

  const fetchProjectPassport = useCallback(async () => {
    if (!getOperatorToken()) return;
    try {
      const passRes = await apiAuthFetch('/api/sef/intelligence/passport');
      if (passRes.ok) {
        setPassport(await passRes.json());
      }
    } catch {
      // handled cleanly
    }
  }, []);

  const refreshWorkspaceAfterMutation = useCallback(async () => {
    await Promise.all([
      fetchPublicTelemetry(),
      fetchControlPlaneOverview(),
      fetchProjectPassport()
    ]);
  }, [fetchPublicTelemetry, fetchControlPlaneOverview, fetchProjectPassport]);

  // Initial load
  useEffect(() => {
    checkAuthStatus();
    fetchBackendStatus();
    fetchPublicTelemetry();
  }, [checkAuthStatus, fetchBackendStatus, fetchPublicTelemetry]);

  // Load authenticated engineering control plane once signed in
  useEffect(() => {
    if (operatorToken) {
      setShowAuthPanel(false);
      checkAuthStatus();
      fetchControlPlaneOverview();
      fetchProjectPassport();
    }
  }, [operatorToken, checkAuthStatus, fetchControlPlaneOverview, fetchProjectPassport]);

  const handleFocusAuth = useCallback(() => {
    setShowAuthPanel(true);
    setAuthError(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    setTimeout(() => passcodeInputRef.current?.focus(), 60);
  }, []);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcodeInput.trim() || authBusy) return;
    setAuthBusy(true);
    setAuthError(null);
    try {
      const endpoint = authStatus?.claimRequired ? '/api/sef/auth/claim' : '/api/sef/auth/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcodeInput })
      });
      const data = await res.json();
      if (!res.ok || !data.token) {
        setAuthError(data.error || 'Authentication failed.');
        await checkAuthStatus();
        return;
      }
      setOperatorToken(data.token);
      setPasscodeInput('');
      setShowAuthPanel(false);
    } catch (err: any) {
      setAuthError(err?.message || 'Network error while signing in.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = () => {
    setOperatorToken(null);
    setPasscodeInput('');
    setAuthError(null);
    checkAuthStatus();
  };

  // Terminal Sandbox Operations (preserved fail-closed semantics)
  const handleCreateSession = async () => {
    try {
      const res = await apiAuthFetch('/api/terminal/session/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operatorIdentity: overview?.principal?.principalId || 'human-operator',
          controlMode: 'human-controlled'
        })
      });
      const data = await res.json();
      if (res.ok && data.session) {
        setTerminalSessions(prev => [data.session, ...prev]);
        setActiveTerminalSession(data.session);
        await fetchBackendStatus();
      }
    } catch {
      // handled cleanly by backend status UI
    }
  };

  const handleExecuteCommand = async (command: string, actor: TerminalActor = 'human') => {
    let sessionId = activeTerminalSession?.sessionId;
    if (!sessionId) {
      if (!canExecute) return;
      await handleCreateSession();
      sessionId = activeTerminalSession?.sessionId;
      if (!sessionId) return;
    }

    setIsExecuting(true);
    try {
      const res = await apiAuthFetch('/api/terminal/command/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, command, actor })
      });
      const data = await res.json();
      if (res.ok && data.record) {
        setActiveTerminalSession(prev =>
          prev
            ? {
                ...prev,
                state: 'IDLE',
                history: [...prev.history, data.record]
              }
            : null
        );
      } else {
        setActiveTerminalSession(prev =>
          prev
            ? {
                ...prev,
                state: 'IDLE',
                history: [
                  ...prev.history,
                  {
                    id: `err-${Date.now()}`,
                    command,
                    actor,
                    startedAt: new Date().toISOString(),
                    completedAt: new Date().toISOString(),
                    exitCode: 1,
                    stdout: '',
                    stderr: data.error || 'Execution rejected by backend'
                  }
                ]
              }
            : null
        );
      }
    } catch (err: any) {
      setActiveTerminalSession(prev =>
        prev
          ? {
              ...prev,
              state: 'IDLE',
              history: [
                ...prev.history,
                {
                  id: `err-${Date.now()}`,
                  command,
                  actor,
                  startedAt: new Date().toISOString(),
                  completedAt: new Date().toISOString(),
                  exitCode: 1,
                  stdout: '',
                  stderr: `Network execution error: ${err?.message || 'request failed'}`
                }
              ]
            }
          : null
      );
    } finally {
      setIsExecuting(false);
    }
  };

  const handleHandoffMode = async (mode: ControlMode) => {
    if (!activeTerminalSession) return;
    try {
      const res = await apiAuthFetch(`/api/terminal/session/${activeTerminalSession.sessionId}/handoff`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode })
      });
      if (res.ok) {
        const data = await res.json();
        setActiveTerminalSession(data.session);
        setTerminalSessions(prev => prev.map(s => (s.sessionId === data.session.sessionId ? data.session : s)));
      }
    } catch {
      // non-blocking
    }
  };

  const handleSnapshotSession = async (sessionId: string) => {
    try {
      const res = await apiAuthFetch(`/api/terminal/session/${sessionId}/snapshot`, {
        method: 'POST'
      });
      if (res.ok) {
        await fetchPublicTelemetry();
      }
    } catch {
      // non-blocking
    }
  };

  const handleCloseSession = async (sessionId: string) => {
    try {
      const res = await apiAuthFetch(`/api/terminal/session/${sessionId}/close`, {
        method: 'POST'
      });
      if (res.ok) {
        await fetchPublicTelemetry();
        await fetchBackendStatus();
        if (activeTerminalSession?.sessionId === sessionId) {
          setActiveTerminalSession(null);
        }
      }
    } catch {
      // non-blocking
    }
  };

  const handleSaveWorkerUrl = async (url: string) => {
    const res = await apiAuthFetch('/api/terminal/config/worker-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workerUrl: url })
    });
    const data = await res.json();
    if (res.ok) {
      setBackendStatus(data.status);
      setExecutionTarget(data.executionTarget || 'AI_STUDIO_DEV_CONTAINER');
      setCanCreateSession(Boolean(data.canCreateSession));
      setCanExecute(Boolean(data.canExecute));
      setWorkerIdentity(data.workerIdentity || 'none');
      setWorkerUrl(data.workerUrl || null);
      setReconReport(data.reconnaissance || null);
    }
    return data;
  };

  // Real counts strictly from loaded backend state (no fabricated indicators)
  const pendingProposalCount = aiSessions.reduce(
    (sum, s) => sum + s.proposedChanges.filter(p => p.status === 'PENDING_APPROVAL').length,
    0
  );
  const liveWorkerCount = overview ? overview.agents.filter(a => a.status === 'LIVE' && a.pid !== null).length : null;

  return (
    <div className="min-h-screen bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 flex flex-col transition-colors">
      <TerminalTopBar
        currentTab={currentTab}
        onTabChange={setCurrentTab}
        backendStatus={backendStatus}
        workerIdentity={workerIdentity}
        onRefreshStatus={() => {
          fetchBackendStatus();
          fetchPublicTelemetry();
          if (isAuthenticated) {
            refreshWorkspaceAfterMutation();
          }
        }}
        isProbing={isProbing}
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode(!darkMode)}
        isAuthenticated={isAuthenticated}
        principalId={overview?.principal?.principalId || authStatus?.principal?.principalId || null}
        onSignOut={handleSignOut}
        onFocusAuth={handleFocusAuth}
      />

      <div className="flex-1 max-w-[1600px] w-full mx-auto flex min-w-0">
        {/* Desktop Primary Sidebar Navigation (8-section architecture) */}
        <aside
          aria-label="Primary sections"
          className="hidden lg:flex w-56 shrink-0 flex-col border-r border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900/70 px-3 py-4 gap-1"
        >
          <div className="px-2.5 pb-2 text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
            Workspace
          </div>

          {WORKSPACE_NAV_ITEMS.map(item => {
            const active = currentTab === item.id;
            let badge: string | null = null;
            if (item.id === 'ai-developer' && pendingProposalCount > 0) {
              badge = `${pendingProposalCount}`;
            } else if (item.id === 'missions' && liveWorkerCount !== null && liveWorkerCount > 0) {
              badge = `${liveWorkerCount}`;
            } else if (item.id === 'red-team' && redTeamExposedCount !== null && redTeamExposedCount > 0) {
              badge = `${redTeamExposedCount}`;
            }

            return (
              <button
                key={item.id}
                onClick={() => setCurrentTab(item.id)}
                onMouseEnter={() => {
                  if (item.id === 'project-brain') prefetchModule('mod:project-brain', loadProjectBrainModule);
                  if (item.id === 'benchmarks') prefetchModule('mod:benchmark-lab', loadBenchmarksModule);
                }}
                className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-md text-xs transition-colors text-left ${
                  active
                    ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 font-semibold'
                    : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-neutral-800/60'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                </span>
                {badge && (
                  <span
                    className={`px-1.5 py-0.5 text-[10px] font-mono rounded ${
                      active
                        ? 'bg-white/20 text-white dark:bg-neutral-900/15 dark:text-neutral-900'
                        : 'bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-200'
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}

          <div className="mt-auto pt-4 border-t border-neutral-200 dark:border-neutral-800 px-2 space-y-2 text-[11px] font-mono text-neutral-500">
            <div className="flex items-center justify-between">
              <span>Project</span>
              <span className="text-neutral-800 dark:text-neutral-200 font-semibold truncate">
                {manifest?.projectId || 'super-collective'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>Gemini</span>
              <span
                className={
                  geminiStatus?.configured
                    ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                    : 'text-neutral-500'
                }
              >
                {!isAuthenticated ? 'locked' : geminiStatus?.configured ? 'ready' : 'unconfigured'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>Target</span>
              <span className="truncate max-w-[110px]" title={executionTarget}>
                {executionTarget === 'ISOLATED_CLOUD_RUN_SANDBOX'
                  ? 'sandbox'
                  : executionTarget === 'DEPLOYED_CLOUD_RUN_CONTAINER'
                    ? 'cloud-run'
                    : 'dev-container'}
              </span>
            </div>
          </div>
        </aside>

        {/* Main Workspace Content Viewport */}
        <main className="flex-1 min-w-0 px-4 sm:px-6 py-5 space-y-5">
          {/* Operator Authentication Bar (claim passcode or sign in for authenticated routes) */}
          {!isAuthenticated && showAuthPanel && (
            <section
              aria-label="Operator Authentication"
              className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  {authStatus?.claimRequired ? (
                    <KeyRound className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
                  ) : (
                    <Lock className="w-4 h-4 text-neutral-600 dark:text-neutral-300 mt-0.5 shrink-0" />
                  )}
                  <div>
                    <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-900 dark:text-neutral-100">
                      {authStatus?.claimRequired
                        ? 'First-Run Setup: Claim Root Operator Passcode'
                        : 'Operator Control-Plane Sign-In'}
                    </h2>
                    <p className="text-xs text-neutral-600 dark:text-neutral-400 mt-0.5">
                      {authStatus?.claimRequired
                        ? 'Set the initial operator passcode (minimum 8 characters, stored as scrypt hash) to mint your in-memory Bearer token.'
                        : authStatus?.envPasscodeConfigured
                          ? 'Enter the configured SEF_OPERATOR_PASSCODE to unlock AI Developer, Missions, AST Intelligence, and Infrastructure.'
                          : 'Enter your operator passcode to mint an in-memory Bearer token (never persisted to browser storage).'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAuthPanel(false)}
                  aria-label="Dismiss sign-in panel"
                  className="p-1 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 rounded"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleAuthSubmit} className="flex flex-col sm:flex-row gap-2">
                <input
                  ref={passcodeInputRef}
                  type="password"
                  value={passcodeInput}
                  onChange={e => setPasscodeInput(e.target.value)}
                  placeholder={
                    authStatus?.claimRequired
                      ? 'Choose operator passcode (min 8 chars)'
                      : 'Enter operator passcode'
                  }
                  autoComplete="current-password"
                  className="flex-1 px-3 py-2 text-xs font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md focus:outline-none focus:ring-2 focus:ring-neutral-400"
                />
                <button
                  type="submit"
                  disabled={authBusy || !passcodeInput.trim()}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md hover:opacity-90 disabled:opacity-40 whitespace-nowrap"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>
                    {authBusy
                      ? 'Authenticating...'
                      : authStatus?.claimRequired
                        ? 'Claim & Sign In'
                        : 'Sign In'}
                  </span>
                </button>
              </form>

              {authError && (
                <div className="text-xs font-mono text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 px-3 py-2 rounded">
                  {authError}
                </div>
              )}
            </section>
          )}

          {currentTab === 'dashboard' && (
            <DashboardView
              isAuthenticated={isAuthenticated}
              onFocusAuth={handleFocusAuth}
              backendStatus={backendStatus}
              executionTarget={executionTarget}
              manifest={manifest}
              runtimeMetrics={runtimeMetrics}
              terminalSessions={terminalSessions}
              overview={overview}
              passport={passport}
              geminiStatus={geminiStatus}
              aiSessions={aiSessions}
              onNavigateTab={setCurrentTab}
              onOpenCouncilForge={() => {
                setCeControlSurface('council');
                setCurrentTab('chief-engineer-control');
              }}
            />
          )}

          {currentTab === 'ai-developer' && (
            <AiDeveloperView
              isAuthenticated={isAuthenticated}
              onFocusAuth={handleFocusAuth}
              backendStatus={backendStatus}
              terminalSessions={terminalSessions}
              activeTerminalSession={activeTerminalSession}
              passport={passport}
              onNavigateTab={setCurrentTab}
              onWorkspaceMutated={refreshWorkspaceAfterMutation}
            />
          )}

          {currentTab === 'chief-engineer-control' && (
            <ChiefEngineerControlView
              isAuthenticated={isAuthenticated}
              onFocusAuth={handleFocusAuth}
              onNavigateTab={setCurrentTab}
              onWorkspaceMutated={refreshWorkspaceAfterMutation}
              initialSurface={ceControlSurface}
            />
          )}

          {currentTab === 'projects' && (
            <ProjectsIntelligenceView
              isAuthenticated={isAuthenticated}
              onFocusAuth={handleFocusAuth}
              passport={passport}
              onRefreshPassport={fetchProjectPassport}
            />
          )}

          {currentTab === 'missions' && (
            <MissionsAgentsView
              isAuthenticated={isAuthenticated}
              onFocusAuth={handleFocusAuth}
              overview={overview}
              onRefreshOverview={fetchControlPlaneOverview}
            />
          )}

          {currentTab === 'machines' && (
            <MachinesTerminalView
              isAuthenticated={isAuthenticated}
              onFocusAuth={handleFocusAuth}
              backendStatus={backendStatus}
              executionTarget={executionTarget}
              canCreateSession={canCreateSession}
              canExecute={canExecute}
              activeSession={activeTerminalSession}
              sessions={terminalSessions}
              reconReport={reconReport}
              workerUrl={workerUrl}
              isProbing={isProbing}
              isExecuting={isExecuting}
              machines={overview?.machines || []}
              onSelectSession={id => {
                const s = terminalSessions.find(item => item.sessionId === id);
                if (s) setActiveTerminalSession(s);
              }}
              onCreateSession={handleCreateSession}
              onCloseSession={handleCloseSession}
              onSnapshotSession={handleSnapshotSession}
              onUpdateSessionState={updated => {
                setActiveTerminalSession(updated);
                setTerminalSessions(prev => prev.map(s => (s.sessionId === updated.sessionId ? updated : s)));
              }}
              onExecuteCommand={handleExecuteCommand}
              onHandoffMode={handleHandoffMode}
              onSaveWorkerUrl={handleSaveWorkerUrl}
              onRefreshStatus={() => {
                fetchBackendStatus();
                fetchPublicTelemetry();
              }}
              onRefreshOverview={fetchControlPlaneOverview}
            />
          )}

          {currentTab === 'models' && (
            <ModelsProvidersView
              isAuthenticated={isAuthenticated}
              onFocusAuth={handleFocusAuth}
              models={overview?.models || []}
              onRefreshOverview={fetchControlPlaneOverview}
            />
          )}

          {currentTab === 'knowledge' && (
            <KnowledgeExchangeView
              isAuthenticated={isAuthenticated}
              onFocusAuth={handleFocusAuth}
              packages={overview?.knowledgePackages || []}
              onRefreshOverview={fetchControlPlaneOverview}
            />
          )}

          {currentTab === 'activity' && (
            <ActivityVerificationView
              isAuthenticated={isAuthenticated}
              onFocusAuth={handleFocusAuth}
              overview={overview}
              onRefreshOverview={fetchControlPlaneOverview}
            />
          )}

          {currentTab === 'red-team' && (
            <RedTeamView
              isAuthenticated={isAuthenticated}
              onFocusAuth={handleFocusAuth}
              onAuditUpdated={(rep: RedTeamAuditReportClient) => {
                setRedTeamExposedCount(rep.summary.vulnerableCount + rep.summary.partialCount);
              }}
              onNavigateTab={setCurrentTab}
            />
          )}

          {currentTab === 'blue-team' && (
            <BlueTeamView
              isAuthenticated={isAuthenticated}
              onFocusAuth={handleFocusAuth}
              onNavigateTab={setCurrentTab}
            />
          )}

          {currentTab === 'project-brain' && (
            <LazyProjectBrainSection
              isAuthenticated={isAuthenticated}
              onFocusAuth={handleFocusAuth}
            />
          )}

          {currentTab === 'benchmarks' && (
            <LazyBenchmarksSection
              isAuthenticated={isAuthenticated}
              onFocusAuth={handleFocusAuth}
            />
          )}

          {currentTab === 'capability-factory' && (
            <CapabilityFactoryView
              isAuthenticated={isAuthenticated}
              onFocusAuth={handleFocusAuth}
            />
          )}

          {currentTab === 'capability-router' && (
            <CapabilityRouterView
              isAuthenticated={isAuthenticated}
              onFocusAuth={handleFocusAuth}
            />
          )}

          {currentTab === 'evidence-lineage' && (
            <EvidenceLineageView
              isAuthenticated={isAuthenticated}
              onFocusAuth={handleFocusAuth}
            />
          )}

          {currentTab === 'evaluation-integrity' && (
            <EvaluationIntegrityView
              isAuthenticated={isAuthenticated}
              onFocusAuth={handleFocusAuth}
            />
          )}

          {currentTab === 'hyperscale' && (
            <HyperscaleCodebaseView
              isAuthenticated={isAuthenticated}
              onFocusAuth={handleFocusAuth}
              onWorkspaceMutated={fetchControlPlaneOverview}
            />
          )}

          {currentTab === 'github-scanner' && (
            <GitHubUsernameStudioView
              isAuthenticated={isAuthenticated}
              onFocusAuth={handleFocusAuth}
            />
          )}

          {currentTab === 'api-endpoints' && (
            <ApiEndpointsView
              isAuthenticated={isAuthenticated}
              onFocusAuth={handleFocusAuth}
            />
          )}
        </main>
      </div>
    </div>
  );
}
