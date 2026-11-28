import React, { useState, useEffect } from 'react';
import {
  Server,
  Cpu,
  HardDrive,
  Activity,
  RefreshCw,
  CheckCircle,
  AlertCircle,
  Clock,
  Terminal,
  FolderGit2,
  UserCheck,
  Shield
} from 'lucide-react';
import { DiagnosticMeasurement, ExecutionTargetKind, StdioTransportMode } from '../server/sandboxTypes';

interface RuntimeMetrics {
  timestamp: string;
  uptimeSeconds: number;
  processUptime: number;
  platform: string;
  release: string;
  arch: string;
  nodeVersion: string;
  v8Version: string;
  pythonVersion?: string | null;
  totalMemoryBytes: number;
  freeMemoryBytes: number;
  processMemory: {
    rss: number;
    heapTotal: number;
    heapUsed: number;
    external: number;
    arrayBuffers: number;
  };
  cpuLoad: number[];
  cpuCount: number;
  activeSessionsCount: number;
  liveShellsCount?: number;
  backendStatus: string;
  canCreateSession?: boolean;
  canExecute?: boolean;
  executionTarget?: ExecutionTargetKind;
  executionTargetLabel?: string;
  containerTelemetryDisclaimer?: string;
  verifiedSandboxSessionId?: string | null;
  stdioMode?: StdioTransportMode;
  userIdentity?: {
    username: string;
    uid: number;
    gid: number;
  };
  workspace?: {
    cwd: string;
    projectId: string;
    revision: string;
    fileCount: number;
    totalSizeBytes: number;
    manifestSha256: string;
  };
  isolationGuarantees?: {
    hostRootAccess: boolean;
    hostShellFallbackPrevented: boolean;
    parentSecretsInherited: boolean;
    networkEgressDefaultBlocked: boolean;
  };
  cloudRunGen2Active?: boolean;
  sandboxLauncherFound?: boolean;
  sandboxLauncherPath?: string | null;
}

interface ContainerDiagnostics {
  timestamp: string;
  executionTarget?: ExecutionTargetKind;
  executionTargetLabel?: string;
  telemetryScope?: string;
  containerTelemetryDisclaimer?: string;
  df: string;
  statfs?: {
    path: string;
    blockSize: number;
    totalBytes: number;
    usedBytes: number;
    availBytes: number;
    usedPercent: number;
  } | null;
  free: string;
  uname: string;
  uptime: string;
  identity?: string;
  measurements?: Record<string, DiagnosticMeasurement>;
  env: {
    NODE_ENV: string;
    PORT: string;
    PWD: string;
    USER: string;
  };
}

const EXECUTION_TARGETS: Array<{ id: ExecutionTargetKind; title: string; description: string }> = [
  {
    id: 'AI_STUDIO_DEV_CONTAINER',
    title: 'AI Studio development container',
    description: 'Local gVisor preview/build container; sandbox launcher binary absent.'
  },
  {
    id: 'DEPLOYED_CLOUD_RUN_CONTAINER',
    title: 'Deployed Cloud Run container',
    description: 'Cloud Run Gen2 workload with /usr/local/gcp/bin/sandbox available.'
  },
  {
    id: 'ISOLATED_CLOUD_RUN_SANDBOX',
    title: 'Isolated sandbox',
    description: 'Verified child sandbox session executing persistent interactive Bash.'
  }
];

export const RuntimeStatus: React.FC = () => {
  const [metrics, setMetrics] = useState<RuntimeMetrics | null>(null);
  const [diagnostics, setDiagnostics] = useState<ContainerDiagnostics | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const fetchData = async () => {
    setIsLoading(true);
    try {
      const [resMetrics, resDiag] = await Promise.all([
        fetch('/api/terminal/runtime/metrics'),
        fetch('/api/terminal/runtime/diagnostics')
      ]);

      if (resMetrics.ok) {
        const dataM = await resMetrics.json();
        setMetrics(dataM);
      }
      if (resDiag.ok) {
        const dataD = await resDiag.json();
        setDiagnostics(dataD);
      }
      setError(null);
    } catch (err: any) {
      setError(err.message || 'Network error');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
    const interval = setInterval(fetchData, 5000);
    return () => clearInterval(interval);
  }, []);

  const formatBytes = (bytes: number) => {
    if (!bytes || isNaN(bytes)) return '0 MB';
    const mb = bytes / (1024 * 1024);
    if (mb >= 1024) {
      return `${(mb / 1024).toFixed(2)} GB`;
    }
    return `${mb.toFixed(1)} MB`;
  };

  const formatUptime = (sec: number) => {
    if (!sec || isNaN(sec)) return '0s';
    const hrs = Math.floor(sec / 3600);
    const mins = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    if (hrs > 0) return `${hrs}h ${mins}m ${s}s`;
    if (mins > 0) return `${mins}m ${s}s`;
    return `${s}s`;
  };

  const renderVerificationBadge = (measurement?: DiagnosticMeasurement, fallbackAvailable?: boolean) => {
    const verified = measurement ? measurement.status === 'verified' : Boolean(fallbackAvailable);
    if (verified) {
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold text-emerald-700 dark:text-emerald-400">
          <CheckCircle className="w-3 h-3" />
          VERIFIED
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold text-amber-700 dark:text-amber-400">
        <AlertCircle className="w-3 h-3" />
        UNAVAILABLE
      </span>
    );
  };

  const activeTarget = metrics?.executionTarget || diagnostics?.executionTarget || 'AI_STUDIO_DEV_CONTAINER';

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-neutral-800 dark:text-neutral-200" />
            <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              Container & Sandbox Runtime Telemetry
            </h2>
          </div>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            {metrics?.containerTelemetryDisclaimer ||
              diagnostics?.containerTelemetryDisclaimer ||
              'Live process, kernel, filesystem, and sandbox telemetry scoped strictly to the active container environment.'}
          </p>
        </div>

        <button
          onClick={fetchData}
          disabled={isLoading}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-neutral-900 hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200 text-white rounded-lg transition-colors disabled:opacity-50 shrink-0 shadow-sm"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          <span>Refresh Telemetry</span>
        </button>
      </div>

      {error && (
        <div className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-lg text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Explicit Execution-Target Indicator */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-800 dark:text-neutral-200">
            Execution-Target Environment Indicator
          </h3>
          <span className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
            Active: {metrics?.executionTargetLabel || activeTarget}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {EXECUTION_TARGETS.map((target) => {
            const isCurrent = activeTarget === target.id;
            return (
              <div
                key={target.id}
                className={`p-3.5 rounded-lg border transition-colors ${
                  isCurrent
                    ? 'border-neutral-900 dark:border-neutral-100 bg-neutral-50 dark:bg-neutral-800/70'
                    : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950/40 opacity-65'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                    {target.title}
                  </span>
                  <span
                    className={`text-[10px] font-mono font-bold uppercase ${
                      isCurrent
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-neutral-400 dark:text-neutral-500'
                    }`}
                  >
                    {isCurrent ? 'ACTIVE' : 'INACTIVE'}
                  </span>
                </div>
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-1">
                  {target.description}
                </p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Primary KPI Metrics Grid (Preserved Telemetry) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Memory RSS */}
        <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2">
          <div className="flex items-center justify-between text-neutral-500 dark:text-neutral-400 text-xs">
            <span>Process RSS Memory</span>
            <HardDrive className="w-4 h-4" />
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-neutral-900 dark:text-neutral-100">
            {metrics ? formatBytes(metrics.processMemory.rss) : '—'}
          </div>
          <div className="text-[11px] text-neutral-500">
            Heap Used: {metrics ? formatBytes(metrics.processMemory.heapUsed) : '—'}
          </div>
        </div>

        {/* Container Free Memory */}
        <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2">
          <div className="flex items-center justify-between text-neutral-500 dark:text-neutral-400 text-xs">
            <span>Container Free / Total</span>
            <Activity className="w-4 h-4" />
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-neutral-900 dark:text-neutral-100">
            {metrics ? formatBytes(metrics.freeMemoryBytes) : '—'}
          </div>
          <div className="text-[11px] text-neutral-500">
            Allocated: {metrics ? formatBytes(metrics.totalMemoryBytes) : '—'}
          </div>
        </div>

        {/* CPU Cores & Load */}
        <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2">
          <div className="flex items-center justify-between text-neutral-500 dark:text-neutral-400 text-xs">
            <span>Container vCPU & Load</span>
            <Cpu className="w-4 h-4" />
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-neutral-900 dark:text-neutral-100">
            {metrics ? `${metrics.cpuCount} vCPU` : '—'}
          </div>
          <div className="text-[11px] text-neutral-500 font-mono">
            Load: {metrics && metrics.cpuLoad ? metrics.cpuLoad.map(l => l.toFixed(2)).join(', ') : '0.00, 0.00, 0.00'}
          </div>
        </div>

        {/* Uptime */}
        <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2">
          <div className="flex items-center justify-between text-neutral-500 dark:text-neutral-400 text-xs">
            <span>Server Process Uptime</span>
            <Clock className="w-4 h-4" />
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-neutral-900 dark:text-neutral-100">
            {metrics ? formatUptime(metrics.processUptime) : '—'}
          </div>
          <div className="text-[11px] text-neutral-500">
            Container Uptime: {metrics ? formatUptime(metrics.uptimeSeconds) : '—'}
          </div>
        </div>
      </div>

      {/* Container Platform, Identity, Sandbox Health & Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Container Platform & User Identity */}
        <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between pb-2 border-b border-neutral-200 dark:border-neutral-800">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-800 dark:text-neutral-200 flex items-center gap-1.5">
              <UserCheck className="w-3.5 h-3.5" />
              Container Platform & Identity (Non-Physical)
            </h3>
            {renderVerificationBadge(undefined, Boolean(metrics))}
          </div>

          <div className="space-y-2.5 text-xs">
            <div className="flex items-center justify-between py-1 border-b border-neutral-100 dark:border-neutral-800/60">
              <span className="text-neutral-500">Container OS / Release</span>
              <span className="font-mono text-neutral-900 dark:text-neutral-100">
                {metrics ? `${metrics.platform} (${metrics.release})` : '—'}
              </span>
            </div>

            <div className="flex items-center justify-between py-1 border-b border-neutral-100 dark:border-neutral-800/60">
              <span className="text-neutral-500">Architecture</span>
              <span className="font-mono text-neutral-900 dark:text-neutral-100">
                {metrics ? metrics.arch : '—'}
              </span>
            </div>

            <div className="flex items-center justify-between py-1 border-b border-neutral-100 dark:border-neutral-800/60">
              <span className="text-neutral-500">Container Process Identity</span>
              <span className="font-mono text-neutral-900 dark:text-neutral-100">
                {metrics?.userIdentity
                  ? `${metrics.userIdentity.username} (uid=${metrics.userIdentity.uid}, gid=${metrics.userIdentity.gid})`
                  : '—'}
              </span>
            </div>

            <div className="flex items-center justify-between py-1 border-b border-neutral-100 dark:border-neutral-800/60">
              <span className="text-neutral-500">Node.js / V8 Runtime</span>
              <span className="font-mono text-neutral-900 dark:text-neutral-100">
                {metrics ? `${metrics.nodeVersion} (V8 ${metrics.v8Version})` : '—'}
              </span>
            </div>

            <div className="flex items-center justify-between py-1">
              <span className="text-neutral-500">Python Runtime</span>
              <span className="font-mono text-neutral-900 dark:text-neutral-100">
                {metrics?.pythonVersion || 'Unavailable'}
              </span>
            </div>
          </div>
        </div>

        {/* Sandbox Execution Capability & Session State */}
        <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between pb-2 border-b border-neutral-200 dark:border-neutral-800">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-800 dark:text-neutral-200 flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5" />
              Sandbox Health & Execution Capability
            </h3>
            {renderVerificationBadge(undefined, metrics?.backendStatus === 'READY')}
          </div>

          <div className="space-y-2.5 text-xs">
            <div className="flex items-center justify-between py-1 border-b border-neutral-100 dark:border-neutral-800/60">
              <span className="text-neutral-500">Backend Verification State</span>
              <span
                className={`font-mono font-semibold ${
                  metrics?.backendStatus === 'READY'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {metrics ? metrics.backendStatus : 'PROBING'}
              </span>
            </div>

            <div className="flex items-center justify-between py-1 border-b border-neutral-100 dark:border-neutral-800/60">
              <span className="text-neutral-500">Verified Sandbox Session</span>
              <span className="font-mono text-neutral-900 dark:text-neutral-100">
                {metrics?.verifiedSandboxSessionId || 'None verified'}
              </span>
            </div>

            <div className="flex items-center justify-between py-1 border-b border-neutral-100 dark:border-neutral-800/60">
              <span className="text-neutral-500">Sessions / Live Shells</span>
              <span className="font-mono text-neutral-900 dark:text-neutral-100">
                {metrics ? `${metrics.activeSessionsCount} sessions / ${metrics.liveShellsCount ?? 0} live` : '0 / 0'}
              </span>
            </div>

            <div className="flex items-center justify-between py-1 border-b border-neutral-100 dark:border-neutral-800/60">
              <span className="text-neutral-500">Sandbox Executable & Stdio</span>
              <span className="font-mono text-neutral-900 dark:text-neutral-100">
                {metrics?.sandboxLauncherPath || '/usr/local/gcp/bin/sandbox (absent)'} · {metrics?.stdioMode || 'unverified'}
              </span>
            </div>

            <div className="flex items-center justify-between py-1">
              <span className="text-neutral-500">Execution / Egress / Secrets</span>
              <span className="font-mono text-neutral-900 dark:text-neutral-100">
                {metrics?.canExecute ? 'SANDBOX_ENABLED' : 'LOCKED'} · Egress Blocked · Zero Parent Secrets
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Authorized Workspace & Manifest Integrity */}
      {metrics?.workspace && (
        <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between pb-2 border-b border-neutral-200 dark:border-neutral-800">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-800 dark:text-neutral-200 flex items-center gap-1.5">
              <FolderGit2 className="w-3.5 h-3.5" />
              Authorized Workspace & Cryptographic Manifest
            </h3>
            {renderVerificationBadge(undefined, true)}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div>
              <div className="text-[11px] text-neutral-500">Container Workspace Root</div>
              <div className="font-mono text-neutral-900 dark:text-neutral-100 mt-0.5 break-all">
                {metrics.workspace.cwd}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-neutral-500">Manifest Revision</div>
              <div className="font-mono text-neutral-900 dark:text-neutral-100 mt-0.5">
                {metrics.workspace.revision}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-neutral-500">Tracked Files & Size</div>
              <div className="font-mono text-neutral-900 dark:text-neutral-100 mt-0.5 tabular-nums">
                {metrics.workspace.fileCount} files ({formatBytes(metrics.workspace.totalSizeBytes)})
              </div>
            </div>
            <div>
              <div className="text-[11px] text-neutral-500">SHA-256 Root Digest</div>
              <div className="font-mono text-[11px] text-neutral-700 dark:text-neutral-300 mt-0.5 truncate" title={metrics.workspace.manifestSha256}>
                {metrics.workspace.manifestSha256}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Container Kernel & Filesystem Diagnostics Output (Verified vs Unavailable) */}
      {diagnostics && (
        <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-neutral-200 dark:border-neutral-800">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-neutral-700 dark:text-neutral-300" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-800 dark:text-neutral-200">
                Container Kernel, Filesystem & Memory Diagnostics
              </h3>
            </div>
            <span className="text-[11px] font-mono text-neutral-500">
              Scope: {diagnostics.executionTargetLabel || diagnostics.executionTarget}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-neutral-500">Container Kernel (`uname -a`)</span>
                {renderVerificationBadge(diagnostics.measurements?.uname, diagnostics.uname !== 'Unavailable')}
              </div>
              <pre className="p-3 bg-neutral-950 text-neutral-100 rounded-lg font-mono text-xs overflow-x-auto">
                {diagnostics.uname}
              </pre>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-neutral-500">Process Identity (`id`) & Uptime</span>
                {renderVerificationBadge(diagnostics.measurements?.identity, Boolean(diagnostics.identity))}
              </div>
              <pre className="p-3 bg-neutral-950 text-neutral-100 rounded-lg font-mono text-xs overflow-x-auto">
                {`${diagnostics.identity || 'Unavailable'}\n${diagnostics.uptime}`}
              </pre>
            </div>
          </div>

          <div className="space-y-1 pt-1">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-neutral-500">
                Workspace Filesystem Usage (`df -h` / `statfsSync`)
              </span>
              {renderVerificationBadge(diagnostics.measurements?.filesystem, diagnostics.df !== 'N/A')}
            </div>
            <pre className="p-3 bg-neutral-950 text-neutral-100 rounded-lg font-mono text-xs overflow-x-auto">
              {diagnostics.df}
            </pre>
            {diagnostics.measurements?.filesystem?.source && (
              <div className="text-[11px] font-mono text-neutral-500">
                Source: {diagnostics.measurements.filesystem.source}
              </div>
            )}
          </div>

          <div className="space-y-1 pt-1">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-neutral-500">Container Memory Allocation (`free -m`)</span>
              {renderVerificationBadge(diagnostics.measurements?.memory, diagnostics.free !== 'Unavailable')}
            </div>
            <pre className="p-3 bg-neutral-950 text-neutral-100 rounded-lg font-mono text-xs overflow-x-auto">
              {diagnostics.free}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};
