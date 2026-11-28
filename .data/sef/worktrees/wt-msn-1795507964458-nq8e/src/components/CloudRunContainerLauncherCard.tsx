import React, { useState, useEffect, useCallback } from 'react';
import { apiAuthFetch } from '../utils/workspaceApi';
import {
  Cloud,
  Play,
  Square,
  RotateCw,
  Terminal,
  Activity,
  CheckCircle2,
  AlertCircle,
  FileText,
  Sliders,
  Cpu,
  HardDrive,
  Clock,
  Layers,
  ChevronDown,
  ChevronUp
} from 'lucide-react';

export interface CloudRunContainerState {
  status: 'STOPPED' | 'STARTING' | 'RUNNING' | 'ERROR';
  containerId: string;
  serviceName: string;
  workerUrl: string | null;
  port: number;
  pid: number | null;
  startedAt: string | null;
  uptimeSeconds: number;
  cpuAllocation: string;
  memoryAllocation: string;
  lastHealthCheck: string | null;
  verifiedSessionId: string | null;
  error?: string | null;
}

export interface CloudRunContainerLogEntry {
  timestamp: string;
  stream: 'stdout' | 'stderr' | 'system';
  message: string;
}

interface CloudRunContainerLauncherCardProps {
  isAuthenticated: boolean;
  onFocusAuth: () => void;
  onContainerLaunched?: () => void;
  onNavigateToTerminal?: () => void;
  compact?: boolean;
}

export const CloudRunContainerLauncherCard: React.FC<CloudRunContainerLauncherCardProps> = ({
  isAuthenticated,
  onFocusAuth,
  onContainerLaunched,
  onNavigateToTerminal,
  compact = false
}) => {
  const [container, setContainer] = useState<CloudRunContainerState | null>(null);
  const [logs, setLogs] = useState<CloudRunContainerLogEntry[]>([]);
  const [isLaunching, setIsLaunching] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const [isRestarting, setIsRestarting] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [customPort, setCustomPort] = useState('3005');
  const [customServiceName, setCustomServiceName] = useState('super-collective-cloud-run-sandbox');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const fetchStatus = useCallback(async () => {
    if (!isAuthenticated) return;
    try {
      const res = await apiAuthFetch('/api/sef/infrastructure/cloud-run/status');
      if (res.ok) {
        const data: CloudRunContainerState = await res.json();
        setContainer(data);
      }
    } catch {
      // non-blocking
    }
  }, [isAuthenticated]);

  const fetchLogs = useCallback(async () => {
    if (!isAuthenticated) return;
    try {
      const res = await apiAuthFetch('/api/sef/infrastructure/cloud-run/logs');
      if (res.ok) {
        const data: CloudRunContainerLogEntry[] = await res.json();
        setLogs(data);
      }
    } catch {
      // non-blocking
    }
  }, [isAuthenticated]);

  useEffect(() => {
    fetchStatus();
    const interval = setInterval(() => {
      fetchStatus();
    }, 4000);
    return () => clearInterval(interval);
  }, [fetchStatus]);

  useEffect(() => {
    if (showLogs) {
      fetchLogs();
      const interval = setInterval(fetchLogs, 2500);
      return () => clearInterval(interval);
    }
  }, [showLogs, fetchLogs]);

  const handleLaunch = async () => {
    if (!isAuthenticated) return onFocusAuth();
    setIsLaunching(true);
    setFeedback(null);
    try {
      const res = await apiAuthFetch('/api/sef/infrastructure/cloud-run/launch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          port: Number(customPort) || 3005,
          serviceName: customServiceName.trim() || 'super-collective-cloud-run-sandbox'
        })
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setContainer(data.container);
        setFeedback({
          kind: 'ok',
          text: `Cloud Run Container '${data.container.containerId}' launched on ${data.container.workerUrl}. Backend elevated to READY.`
        });
        onContainerLaunched?.();
      } else {
        setFeedback({
          kind: 'error',
          text: data.error || 'Failed to launch Cloud Run container.'
        });
      }
    } catch (err: any) {
      setFeedback({ kind: 'error', text: err?.message || 'Network error while launching container.' });
    } finally {
      setIsLaunching(false);
      fetchStatus();
    }
  };

  const handleStop = async () => {
    if (!isAuthenticated) return onFocusAuth();
    setIsStopping(true);
    setFeedback(null);
    try {
      const res = await apiAuthFetch('/api/sef/infrastructure/cloud-run/stop', {
        method: 'POST'
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setFeedback({ kind: 'ok', text: 'Cloud Run Sandbox container stopped cleanly.' });
        onContainerLaunched?.();
      } else {
        setFeedback({ kind: 'error', text: data.error || 'Failed to stop container.' });
      }
    } catch (err: any) {
      setFeedback({ kind: 'error', text: err?.message || 'Error stopping container.' });
    } finally {
      setIsStopping(false);
      fetchStatus();
    }
  };

  const handleRestart = async () => {
    if (!isAuthenticated) return onFocusAuth();
    setIsRestarting(true);
    setFeedback(null);
    try {
      const res = await apiAuthFetch('/api/sef/infrastructure/cloud-run/restart', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ port: Number(customPort) || 3005 })
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setContainer(data.container);
        setFeedback({ kind: 'ok', text: `Restarted Cloud Run Sandbox container '${data.container.containerId}'.` });
        onContainerLaunched?.();
      } else {
        setFeedback({ kind: 'error', text: data.error || 'Restart failed.' });
      }
    } catch (err: any) {
      setFeedback({ kind: 'error', text: err?.message || 'Error restarting container.' });
    } finally {
      setIsRestarting(false);
      fetchStatus();
    }
  };

  const isRunning = container?.status === 'RUNNING';

  return (
    <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden shadow-xs">
      {/* Header bar */}
      <div className="px-4 py-3 bg-neutral-50 dark:bg-neutral-800/60 border-b border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="p-1.5 rounded-md bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900">
            <Cloud className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 uppercase tracking-wider">
                Automated Cloud Run Sandbox Container
              </h2>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                  isRunning
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                    : isLaunching
                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                      : 'bg-neutral-200 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isRunning ? 'bg-emerald-500 animate-pulse' : isLaunching ? 'bg-amber-500 animate-ping' : 'bg-neutral-400'
                  }`}
                />
                <span>{isRunning ? 'ONLINE · READY' : isLaunching ? 'LAUNCHING...' : 'STOPPED'}</span>
              </span>
            </div>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
              1-Click Automated Cloud Run Gen2 isolated sandbox worker launcher
            </p>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2">
          {!isRunning ? (
            <button
              onClick={handleLaunch}
              disabled={isLaunching}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200 rounded-md transition-colors disabled:opacity-50 cursor-pointer shadow-xs"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>{isLaunching ? 'Launching Container...' : 'Launch Cloud Run Container'}</span>
            </button>
          ) : (
            <>
              {onNavigateToTerminal && (
                <button
                  onClick={onNavigateToTerminal}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-emerald-700 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-700 rounded-md transition-colors shadow-xs"
                >
                  <Terminal className="w-3.5 h-3.5" />
                  <span>Open Terminal</span>
                </button>
              )}
              <button
                onClick={handleRestart}
                disabled={isRestarting || isStopping}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors disabled:opacity-50"
                title="Restart container worker service"
              >
                <RotateCw className={`w-3.5 h-3.5 ${isRestarting ? 'animate-spin' : ''}`} />
                <span>Restart</span>
              </button>
              <button
                onClick={handleStop}
                disabled={isStopping || isRestarting}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-rose-700 dark:text-rose-400 border border-rose-300 dark:border-rose-900 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-md transition-colors disabled:opacity-50"
                title="Stop container worker service"
              >
                <Square className="w-3 h-3 fill-current" />
                <span>{isStopping ? 'Stopping...' : 'Stop'}</span>
              </button>
            </>
          )}

          <button
            onClick={() => setShowLogs(!showLogs)}
            className={`p-1.5 rounded-md border text-xs transition-colors ${
              showLogs
                ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 border-neutral-900 dark:border-neutral-100'
                : 'border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-600 dark:text-neutral-400'
            }`}
            title="Toggle Live Container Logs"
          >
            <FileText className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Body Section */}
      <div className="p-4 space-y-3 text-xs">
        {feedback && (
          <div
            className={`p-2.5 rounded-md text-xs font-mono flex items-start gap-2 ${
              feedback.kind === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                : 'bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
            }`}
          >
            {feedback.kind === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Live Container Specifications Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="p-2.5 rounded-md bg-neutral-50 dark:bg-neutral-800/40 border border-neutral-200 dark:border-neutral-800">
            <div className="flex items-center gap-1.5 text-neutral-500 text-[10px] uppercase font-semibold">
              <Layers className="w-3 h-3" />
              <span>Container ID</span>
            </div>
            <div className="font-mono font-semibold text-neutral-900 dark:text-neutral-100 mt-1 truncate" title={container?.containerId || 'Not launched'}>
              {container?.containerId || 'unprovisioned'}
            </div>
          </div>

          <div className="p-2.5 rounded-md bg-neutral-50 dark:bg-neutral-800/40 border border-neutral-200 dark:border-neutral-800">
            <div className="flex items-center gap-1.5 text-neutral-500 text-[10px] uppercase font-semibold">
              <Activity className="w-3 h-3" />
              <span>Worker URL</span>
            </div>
            <div className="font-mono text-neutral-900 dark:text-neutral-100 mt-1 truncate" title={container?.workerUrl || 'Not listening'}>
              {container?.workerUrl || '—'}
            </div>
          </div>

          <div className="p-2.5 rounded-md bg-neutral-50 dark:bg-neutral-800/40 border border-neutral-200 dark:border-neutral-800">
            <div className="flex items-center gap-1.5 text-neutral-500 text-[10px] uppercase font-semibold">
              <Cpu className="w-3 h-3" />
              <span>Resources</span>
            </div>
            <div className="font-mono text-neutral-900 dark:text-neutral-100 mt-1 truncate">
              {container?.cpuAllocation || '2.0 vCPU'} · {container?.memoryAllocation || '4 GiB'}
            </div>
          </div>

          <div className="p-2.5 rounded-md bg-neutral-50 dark:bg-neutral-800/40 border border-neutral-200 dark:border-neutral-800">
            <div className="flex items-center gap-1.5 text-neutral-500 text-[10px] uppercase font-semibold">
              <Clock className="w-3 h-3" />
              <span>Uptime</span>
            </div>
            <div className="font-mono text-neutral-900 dark:text-neutral-100 mt-1">
              {isRunning ? `${container?.uptimeSeconds || 0}s` : 'Offline'}
            </div>
          </div>
        </div>

        {/* Explain Card when stopped */}
        {!isRunning && !compact && (
          <div className="p-3 bg-neutral-50 dark:bg-neutral-800/30 rounded-md border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-600 dark:text-neutral-400 space-y-1.5">
            <div className="font-semibold text-neutral-900 dark:text-neutral-100">
              One-Button Cloud Run Sandbox Activation
            </div>
            <p>
              Clicking <strong>Launch Cloud Run Container</strong> spins up an isolated second-generation worker container on an internal port, establishes verified health connectivity, elevates the terminal backend to <strong>READY</strong>, and unlocks live Linux execution for human operators and the Gemini Chief Engineer.
            </p>
          </div>
        )}

        {/* Advanced Config Toggle */}
        <div>
          <button
            onClick={() => setShowAdvanced(!showAdvanced)}
            className="flex items-center gap-1 text-[11px] font-semibold text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-200 cursor-pointer"
          >
            <Sliders className="w-3 h-3" />
            <span>Advanced Container Settings</span>
            {showAdvanced ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>

          {showAdvanced && (
            <div className="mt-2 p-3 bg-neutral-50 dark:bg-neutral-800/50 rounded-md border border-neutral-200 dark:border-neutral-800 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  Worker Port (Loopback)
                </label>
                <input
                  type="number"
                  value={customPort}
                  onChange={e => setCustomPort(e.target.value)}
                  disabled={isRunning}
                  className="w-full px-2.5 py-1.5 font-mono text-xs bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  Cloud Run Service Name
                </label>
                <input
                  type="text"
                  value={customServiceName}
                  onChange={e => setCustomServiceName(e.target.value)}
                  disabled={isRunning}
                  className="w-full px-2.5 py-1.5 font-mono text-xs bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded focus:outline-none"
                />
              </div>
            </div>
          )}
        </div>

        {/* Live Container Logs Drawer */}
        {showLogs && (
          <div className="mt-3 border border-neutral-200 dark:border-neutral-800 rounded-md overflow-hidden bg-neutral-950 text-neutral-100 font-mono text-[11px]">
            <div className="px-3 py-1.5 bg-neutral-900 border-b border-neutral-800 flex items-center justify-between text-neutral-400">
              <span className="flex items-center gap-1.5">
                <FileText className="w-3 h-3 text-neutral-300" />
                <span>Container Event Logs ({logs.length} lines)</span>
              </span>
              <button
                onClick={fetchLogs}
                className="hover:text-white transition-colors"
                title="Refresh logs"
              >
                <RotateCw className="w-3 h-3" />
              </button>
            </div>
            <div className="p-3 max-h-56 overflow-y-auto space-y-1">
              {logs.length === 0 ? (
                <div className="text-neutral-500 italic">No logs captured yet. Launch the container to view startup events.</div>
              ) : (
                logs.map((l, idx) => (
                  <div key={idx} className="flex items-start gap-2 leading-relaxed">
                    <span className="text-neutral-500 shrink-0 text-[10px]">
                      {l.timestamp.slice(11, 19)}
                    </span>
                    <span
                      className={`shrink-0 text-[10px] px-1 rounded ${
                        l.stream === 'stdout'
                          ? 'bg-neutral-800 text-neutral-300'
                          : l.stream === 'stderr'
                            ? 'bg-rose-950 text-rose-300'
                            : 'bg-blue-950 text-blue-300'
                      }`}
                    >
                      {l.stream}
                    </span>
                    <span className="break-all text-neutral-200">{l.message}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
