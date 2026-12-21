import React, { useState, useRef, useEffect } from 'react';
import {
  BackendStatus,
  ControlMode,
  ExecutionTargetKind,
  SandboxSession,
  TerminalActor,
  TerminalScrollbackEntry,
  TerminalStreamEvent
} from '../server/sandboxTypes';
import { getOperatorAuthHeaders } from '../utils/operatorSession';
import {
  Terminal,
  Copy,
  Check,
  ShieldAlert,
  ArrowRight,
  CornerDownLeft,
  RefreshCw,
  Square,
  Wifi,
  WifiOff,
  XCircle
} from 'lucide-react';

interface TerminalConsoleProps {
  backendStatus: BackendStatus;
  executionTarget: ExecutionTargetKind;
  canCreateSession: boolean;
  canExecute: boolean;
  activeSession: SandboxSession | null;
  sessions: SandboxSession[];
  onSelectSession: (sessionId: string) => void;
  onCreateSession: () => Promise<void>;
  onCloseSession: (sessionId: string) => Promise<void>;
  onUpdateSessionState: (session: SandboxSession) => void;
  onExecuteCommand: (command: string, actor: TerminalActor) => Promise<void>;
  isExecuting: boolean;
  onHandoffMode: (mode: ControlMode) => void;
  onNavigateToProvisioning: () => void;
}

type WsState = 'disconnected' | 'connecting' | 'connected' | 'error';

export const TerminalConsole: React.FC<TerminalConsoleProps> = ({
  backendStatus,
  executionTarget,
  canCreateSession,
  canExecute,
  activeSession,
  sessions,
  onSelectSession,
  onCreateSession,
  onCloseSession,
  onUpdateSessionState,
  onExecuteCommand,
  isExecuting,
  onHandoffMode,
  onNavigateToProvisioning
}) => {
  const [commandInput, setCommandInput] = useState('');
  const [copied, setCopied] = useState(false);
  const [localHistory, setLocalHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState<number>(-1);
  const [streamEntries, setStreamEntries] = useState<TerminalScrollbackEntry[]>([]);
  const [wsState, setWsState] = useState<WsState>('disconnected');
  const [wsError, setWsError] = useState<string | null>(null);
  const [reconnectNonce, setReconnectNonce] = useState(0);
  const [inputMode, setInputMode] = useState<'line' | 'stdin'>('line');

  const wsRef = useRef<WebSocket | null>(null);
  const terminalEndRef = useRef<HTMLDivElement>(null);

  const quickCommands = [
    'whoami && pwd && uname -a',
    'node --version && npm --version && python3 --version',
    'id',
    'env | sort',
    'ls -la'
  ];

  // Establish WebSocket streaming transport to /ws/terminal when an active shell session exists
  useEffect(() => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setStreamEntries([]);
    setWsError(null);

    if (!activeSession || activeSession.state === 'TERMINATED' || !activeSession.shellActive || !canExecute) {
      setWsState('disconnected');
      return;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    let cancelled = false;
    let socket: WebSocket | null = null;
    setWsState('connecting');

    void (async () => {
      try {
        const ticketResponse = await fetch('/api/terminal/ws-ticket', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            ...getOperatorAuthHeaders(),
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ sessionId: activeSession.sessionId })
        });
        if (!ticketResponse.ok) {
          const failure = await ticketResponse.json().catch(() => ({}));
          throw new Error(typeof failure.error === 'string' ? failure.error : `WebSocket ticket request failed (${ticketResponse.status}).`);
        }
        const ticketPayload = await ticketResponse.json() as { ticket?: string };
        if (typeof ticketPayload.ticket !== 'string' || !ticketPayload.ticket) {
          throw new Error('The server returned an invalid WebSocket ticket.');
        }
        if (cancelled) return;

        const params = new URLSearchParams({
          sessionId: activeSession.sessionId,
          ticket: ticketPayload.ticket
        });
        const wsUrl = `${protocol}//${window.location.host}/ws/terminal?${params.toString()}`;
        socket = new WebSocket(wsUrl);
        wsRef.current = socket;

        socket.onopen = () => {
      setWsState('connected');
      setWsError(null);
    };

    socket.onmessage = (evt) => {
      try {
        const msg: TerminalStreamEvent = JSON.parse(evt.data);
        if (msg.type === 'connected' && msg.session) {
          onUpdateSessionState(msg.session);
        } else if (msg.type === 'scrollback' && Array.isArray(msg.entries)) {
          setStreamEntries(msg.entries);
        } else if ((msg.type === 'stdout' || msg.type === 'stderr' || msg.type === 'system') && msg.data) {
          setStreamEntries(prev => [
            ...prev.slice(-1500),
            {
              seq: msg.seq || prev.length + 1,
              stream: msg.type as 'stdout' | 'stderr' | 'system',
              data: msg.data!,
              timestamp: msg.timestamp
            }
          ]);
        } else if (msg.type === 'session:update' && msg.session) {
          onUpdateSessionState(msg.session);
        } else if (msg.type === 'error') {
          setWsError(msg.error || 'Terminal stream error');
        } else if (msg.type === 'closed') {
          if (msg.data) {
            setStreamEntries(prev => [
              ...prev,
              {
                seq: prev.length + 1,
                stream: 'system',
                data: msg.data!,
                timestamp: msg.timestamp
              }
            ]);
          }
          if (msg.session) {
            onUpdateSessionState(msg.session);
          }
          setWsState('disconnected');
        }
      } catch {
        // ignore malformed frames
      }
    };

    socket.onerror = () => {
      setWsState('error');
      setWsError('WebSocket transport error connecting to /ws/terminal.');
    };

        socket.onclose = () => {
          setWsState('disconnected');
        };
      } catch (error) {
        if (!cancelled) {
          setWsState('error');
          setWsError(error instanceof Error ? error.message : 'Unable to authenticate terminal WebSocket.');
        }
      }
    })();

    return () => {
      cancelled = true;
      if (wsRef.current === socket) wsRef.current = null;
      socket?.close();
    };
  }, [activeSession?.sessionId, activeSession?.shellActive, activeSession?.state, canExecute, reconnectNonce]);

  useEffect(() => {
    terminalEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [streamEntries, activeSession?.history, isExecuting]);

  const handleRun = async (cmdToRun?: string) => {
    const raw = cmdToRun !== undefined ? cmdToRun : commandInput;
    if (!raw.trim() && inputMode === 'line') return;

    const trimmed = raw.trim();
    if (trimmed && !localHistory.includes(trimmed)) {
      setLocalHistory(prev => [...prev, trimmed]);
    }
    setHistoryIndex(-1);
    setCommandInput('');

    // Prefer live WebSocket transport when connected
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      if (inputMode === 'stdin') {
        wsRef.current.send(JSON.stringify({ type: 'stdin', data: raw + '\n' }));
      } else {
        wsRef.current.send(JSON.stringify({ type: 'stdin', data: trimmed + '\n' }));
      }
      return;
    }

    await onExecuteCommand(trimmed, 'human');
  };

  const handleSendInterrupt = async () => {
    if (!activeSession) return;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'signal', signal: 'SIGINT' }));
      return;
    }
    await fetch(`/api/terminal/session/${activeSession.sessionId}/signal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getOperatorAuthHeaders() },
      body: JSON.stringify({ signal: 'SIGINT', actor: 'human' })
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.ctrlKey && (e.key === 'c' || e.key === 'C')) {
      e.preventDefault();
      handleSendInterrupt();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      handleRun();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (localHistory.length > 0) {
        const nextIdx = historyIndex === -1 ? localHistory.length - 1 : Math.max(0, historyIndex - 1);
        setHistoryIndex(nextIdx);
        setCommandInput(localHistory[nextIdx]);
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIndex !== -1) {
        const nextIdx = historyIndex + 1;
        if (nextIdx < localHistory.length) {
          setHistoryIndex(nextIdx);
          setCommandInput(localHistory[nextIdx]);
        } else {
          setHistoryIndex(-1);
          setCommandInput('');
        }
      }
    }
  };

  const handleCopyLogs = async () => {
    const streamText = streamEntries.map(e => e.data).join('');
    const historyText = activeSession?.history
      .map(h => `[${h.startedAt}] [${h.actor.toUpperCase()}] $ ${h.command}\nExit Code: ${h.exitCode}\n${h.stdout}${h.stderr ? `\nSTDERR:\n${h.stderr}` : ''}`)
      .join('\n\n') || '';
    const text = streamText || historyText;
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="space-y-4">
      {/* Session Metadata & Controller Header */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-neutral-700 dark:text-neutral-300" />
              <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                Interactive Cloud Run Sandbox Bash Terminal
              </h2>
              <span className="text-[11px] font-mono text-neutral-500">
                [{executionTarget}]
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
              <span>
                Session: <span className="font-mono text-neutral-800 dark:text-neutral-200">{activeSession?.sessionId || 'None Active'}</span>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                CWD: <span className="font-mono text-neutral-800 dark:text-neutral-200">{activeSession?.cwd || '/workspace'}</span>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Stdio: <span className="font-mono text-neutral-800 dark:text-neutral-200">{activeSession?.stdioMode || 'unverified'}</span>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Exit: <span className="font-mono text-neutral-800 dark:text-neutral-200">{activeSession?.exitStatus ?? '—'}</span>
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1">
                {wsState === 'connected' ? (
                  <Wifi className="w-3 h-3 text-emerald-500" />
                ) : (
                  <WifiOff className="w-3 h-3 text-neutral-400" />
                )}
                <span className="font-mono uppercase text-[11px]">{wsState}</span>
              </span>
            </div>
          </div>

          {/* Session Switcher, Control Handoff & Lifecycle Controls */}
          <div className="flex flex-wrap items-center gap-2">
            {sessions.length > 0 && (
              <select
                value={activeSession?.sessionId || ''}
                onChange={e => onSelectSession(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-lg text-neutral-800 dark:text-neutral-200 font-mono"
              >
                {sessions.map(s => (
                  <option key={s.sessionId} value={s.sessionId}>
                    {s.sessionId} ({s.state})
                  </option>
                ))}
              </select>
            )}

            {activeSession && (
              <div className="flex items-center gap-1 p-0.5 bg-neutral-100 dark:bg-neutral-800 rounded-lg text-xs">
                {(['human-controlled', 'agent-controlled', 'read-only'] as ControlMode[]).map(mode => (
                  <button
                    key={mode}
                    onClick={() => onHandoffMode(mode)}
                    className={`px-2 py-1 rounded-md transition-colors ${
                      activeSession.controlMode === mode
                        ? 'bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white font-medium shadow-xs'
                        : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900'
                    }`}
                  >
                    {mode === 'human-controlled' ? 'Human' : mode === 'agent-controlled' ? 'Agent' : 'Read-Only'}
                  </button>
                ))}
              </div>
            )}

            {activeSession && activeSession.state !== 'TERMINATED' && (
              <>
                <button
                  onClick={() => setReconnectNonce(n => n + 1)}
                  disabled={!canExecute || !activeSession.shellActive}
                  title={
                    activeSession.shellActive
                      ? 'Reconnect WebSocket stream to persistent shell'
                      : 'No live shell attached to this saved session — click Open Verified Bash'
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-200 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 rounded-lg transition-colors disabled:opacity-40"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Reconnect</span>
                </button>
                <button
                  onClick={() => onCloseSession(activeSession.sessionId)}
                  title="Terminate and clean up sandbox"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 rounded-lg transition-colors"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  <span>Close Sandbox</span>
                </button>
              </>
            )}

            <button
              onClick={onCreateSession}
              disabled={!canCreateSession}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-neutral-900 hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200 rounded-lg transition-colors disabled:opacity-40 disabled:cursor-not-allowed shadow-xs"
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>Open Verified Bash</span>
            </button>
          </div>
        </div>
      </div>

      {/* Security / Verification Status Banner */}
      {!canExecute && (
        <div className="p-4 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold">
                {backendStatus === 'LAUNCHER_DETECTED_UNVERIFIED'
                  ? 'Sandbox Launcher Detected — Verification Required'
                  : 'Execution Locked: Cloud Run Sandbox Binary Unavailable'}
              </span>
              <p className="text-amber-800 dark:text-amber-300 mt-0.5">
                {backendStatus === 'LAUNCHER_DETECTED_UNVERIFIED'
                  ? 'Click "Open Verified Bash" to create and verify an isolated sandbox session before backend status becomes READY.'
                  : 'Running inside AI Studio development container without /usr/local/gcp/bin/sandbox. Host-shell fallback is disabled by security policy.'}
              </p>
            </div>
          </div>
          {backendStatus === 'LAUNCHER_DETECTED_UNVERIFIED' ? (
            <button
              onClick={onCreateSession}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-neutral-900 hover:bg-neutral-800 rounded-lg shrink-0"
            >
              <span>Open Verified Bash</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              onClick={onNavigateToProvisioning}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-amber-900 dark:text-amber-100 bg-amber-100 dark:bg-amber-900/60 hover:bg-amber-200 rounded-lg transition-colors shrink-0"
            >
              <span>Cloud Run Setup</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {canExecute && activeSession && activeSession.state !== 'TERMINATED' && !activeSession.shellActive && !wsError && (
        <div className="p-3 bg-neutral-50 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-neutral-700 dark:text-neutral-300">
          <span>
            Viewing saved session <span className="font-mono font-semibold">{activeSession.sessionId}</span> (history only — no live shell in this container).
          </span>
          {canCreateSession && (
            <button
              onClick={onCreateSession}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-neutral-900 hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200 rounded-lg shrink-0"
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>Open Verified Bash</span>
            </button>
          )}
        </div>
      )}

      {wsError && (
        <div className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-rose-700 dark:text-rose-300">
          <span>{wsError}</span>
          {canCreateSession && (
            <button
              onClick={onCreateSession}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded-lg shrink-0"
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>Open Verified Bash</span>
            </button>
          )}
        </div>
      )}

      {/* Quick Diagnostic Commands & Signal Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-neutral-500 dark:text-neutral-400 font-medium">Acceptance checks:</span>
          {quickCommands.map(cmd => (
            <button
              key={cmd}
              disabled={!canExecute || isExecuting}
              onClick={() => handleRun(cmd)}
              className="px-2 py-1 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded font-mono text-[11px] text-neutral-700 dark:text-neutral-300 hover:border-neutral-400 dark:hover:border-neutral-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              {cmd}
            </button>
          ))}
        </div>

        <button
          onClick={handleSendInterrupt}
          disabled={!canExecute || !activeSession?.shellActive}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 rounded font-mono text-[11px] font-semibold hover:bg-rose-100 disabled:opacity-40 disabled:cursor-not-allowed"
          title="Send SIGINT (Ctrl+C) to foreground process in sandbox"
        >
          <Square className="w-3 h-3" />
          <span>Ctrl+C (SIGINT)</span>
        </button>
      </div>

      {/* Terminal Viewport */}
      <div className="border border-neutral-300 dark:border-neutral-800 rounded-lg overflow-hidden bg-neutral-950 text-neutral-100 font-mono shadow-sm">
        <div className="flex items-center justify-between px-4 py-2 border-b border-neutral-800 bg-neutral-900 text-xs text-neutral-400">
          <div className="flex items-center gap-2">
            <div className="w-2.5 h-2.5 rounded-full bg-neutral-700" />
            <div className="w-2.5 h-2.5 rounded-full bg-neutral-700" />
            <div className="w-2.5 h-2.5 rounded-full bg-neutral-700" />
            <span className="ml-2 text-[11px] text-neutral-400">
              bash — {activeSession?.cwd || '/workspace'} · transport={wsState === 'connected' ? 'websocket' : 'inactive'} · stdio={activeSession?.stdioMode || 'unverified'}
            </span>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={() => setInputMode(m => (m === 'line' ? 'stdin' : 'line'))}
              className="text-[11px] text-neutral-400 hover:text-white transition-colors"
              title="Toggle between command mode and interactive stdin forwarding"
            >
              Input: <span className="text-neutral-200">{inputMode}</span>
            </button>
            {(streamEntries.length > 0 || (activeSession && activeSession.history.length > 0)) && (
              <button
                onClick={handleCopyLogs}
                className="flex items-center gap-1 text-[11px] text-neutral-400 hover:text-white transition-colors"
                title="Copy terminal session log"
              >
                {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                <span>{copied ? 'Copied' : 'Copy Logs'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Streaming Output */}
        <div className="p-4 min-h-[380px] max-h-[520px] overflow-y-auto space-y-2 text-xs leading-relaxed">
          <div className="text-neutral-500 pb-2 border-b border-neutral-800/80">
            <div>Super Collective Interactive Linux Terminal</div>
            <div>Execution Target: {executionTarget} | Backend Status: {backendStatus}</div>
            {!canExecute && (
              <div className="text-amber-400/90 mt-1 flex flex-wrap items-center gap-2">
                <span>[ISOLATION ENFORCED] Shell locked. Verified Cloud Run Sandbox session required before execution.</span>
                <button
                  onClick={onNavigateToProvisioning}
                  className="px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-500/40 transition-colors"
                >
                  ⚡ Launch Container Worker
                </button>
              </div>
            )}
          </div>

          {/* Live WebSocket Scrollback & Stream */}
          {streamEntries.length > 0 && (
            <div className="space-y-0.5">
              {streamEntries.map(entry => (
                <pre
                  key={entry.seq}
                  className={`whitespace-pre-wrap break-words m-0 ${
                    entry.stream === 'stderr'
                      ? 'text-rose-400'
                      : entry.stream === 'system'
                        ? 'text-emerald-400/90'
                        : 'text-neutral-200'
                  }`}
                >
                  {entry.data}
                </pre>
              ))}
            </div>
          )}

          {/* Fallback Command Records when WebSocket not streaming */}
          {streamEntries.length === 0 &&
            activeSession?.history.map((record) => (
              <div key={record.id} className="space-y-1">
                <div className="flex items-center gap-2 text-neutral-400">
                  <span className="text-emerald-400 font-bold">$</span>
                  <span className="text-neutral-200">{record.command}</span>
                  <span className="text-[10px] text-neutral-600">[{record.actor}]</span>
                  {record.exitCode !== undefined && (
                    <span className={`text-[10px] ml-auto tabular-nums ${record.exitCode === 0 ? 'text-emerald-500' : 'text-rose-400'}`}>
                      exit {record.exitCode}
                    </span>
                  )}
                </div>
                {record.stdout && (
                  <pre className="text-neutral-300 whitespace-pre-wrap pl-4 border-l border-neutral-800">
                    {record.stdout}
                  </pre>
                )}
                {record.stderr && (
                  <pre className="text-rose-400 whitespace-pre-wrap pl-4 border-l border-rose-900/40">
                    {record.stderr}
                  </pre>
                )}
              </div>
            ))}

          {isExecuting && (
            <div className="flex items-center gap-2 text-neutral-400">
              <RefreshCw className="w-3 h-3 animate-spin text-neutral-300" />
              <span>Executing command in isolated sandbox...</span>
            </div>
          )}

          <div ref={terminalEndRef} />
        </div>

        {/* Interactive Stdin / Command Prompt */}
        <div className="p-3 border-t border-neutral-800 bg-neutral-900/60 flex items-center gap-2">
          <span className="text-emerald-400 font-bold select-none">
            {activeSession?.cwd ? `${activeSession.cwd} $` : '$'}
          </span>
          <input
            type="text"
            disabled={!canExecute || isExecuting}
            value={commandInput}
            onChange={e => setCommandInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              !canExecute
                ? 'Execution disabled — deploy to Cloud Run Gen2 with --sandbox-launcher and open verified Bash'
                : inputMode === 'stdin'
                  ? 'Send interactive stdin line to running process (Ctrl+C to interrupt)...'
                  : 'Enter Linux command into persistent Bash (Ctrl+C to interrupt)...'
            }
            className="flex-1 bg-transparent text-xs text-neutral-100 placeholder-neutral-500 focus:outline-none disabled:cursor-not-allowed"
          />
          <button
            onClick={() => handleRun()}
            disabled={!canExecute || isExecuting || (!commandInput.trim() && inputMode === 'line')}
            className="px-3 py-1 bg-neutral-800 hover:bg-neutral-700 text-neutral-200 rounded text-xs transition-colors disabled:opacity-30 disabled:cursor-not-allowed flex items-center gap-1"
          >
            <span>{inputMode === 'stdin' ? 'Send Stdin' : 'Run'}</span>
            <CornerDownLeft className="w-3 h-3" />
          </button>
        </div>
      </div>
    </div>
  );
};
