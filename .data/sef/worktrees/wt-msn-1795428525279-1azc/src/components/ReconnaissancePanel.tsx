import React from 'react';
import { RuntimeReconnaissanceReport } from '../server/sandboxTypes';
import { ShieldCheck, AlertCircle, CheckCircle, Lock } from 'lucide-react';

interface ReconnaissancePanelProps {
  report: RuntimeReconnaissanceReport | null;
  onRefresh: () => void;
  isRefreshing: boolean;
}

export const ReconnaissancePanel: React.FC<ReconnaissancePanelProps> = ({
  report,
  onRefresh,
  isRefreshing
}) => {
  if (!report) {
    return (
      <div className="text-center py-12 text-xs text-neutral-500">
        Loading container reconnaissance data...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-neutral-800 dark:text-neutral-200" />
              <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                Container Runtime Reconnaissance & Security Audit
              </h2>
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              {report.containerTelemetryDisclaimer}
            </p>
          </div>

          <button
            onClick={onRefresh}
            disabled={isRefreshing}
            className="px-3 py-1.5 text-xs font-medium bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 rounded-lg transition-colors disabled:opacity-50"
          >
            {isRefreshing ? 'Scanning...' : 'Re-scan Container'}
          </button>
        </div>
      </div>

      {/* Grid: Environment Specifications */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg space-y-1">
          <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">Execution Target</div>
          <div className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">{report.executionTargetLabel}</div>
          <div className="text-xs font-mono text-neutral-600 dark:text-neutral-400">{report.executionTarget}</div>
        </div>

        <div className="p-4 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg space-y-1">
          <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">Container OS & Kernel</div>
          <div className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">{report.osRelease}</div>
          <div className="text-xs font-mono text-neutral-600 dark:text-neutral-400">Kernel: {report.kernelVersion}</div>
        </div>

        <div className="p-4 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg space-y-1">
          <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">Toolchains</div>
          <div className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 font-mono tabular-nums">
            Node {report.nodeVersion} · npm {report.npmVersion}
          </div>
          <div className="text-xs font-mono text-neutral-600 dark:text-neutral-400">
            {report.pythonVersion || 'Python unavailable'}
          </div>
        </div>

        <div className="p-4 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg space-y-1">
          <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">Process Identity</div>
          <div className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 font-mono">
            {report.userIdentity.username}
          </div>
          <div className="text-xs font-mono text-neutral-600 dark:text-neutral-400">
            uid={report.userIdentity.uid} · gid={report.userIdentity.gid}
          </div>
        </div>
      </div>

      {/* Cloud Run Sandbox Availability Status */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-neutral-200 dark:border-neutral-800">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-800 dark:text-neutral-200">
            Cloud Run Sandbox Launcher & Session Verification
          </h3>
          <span className="text-xs font-mono px-2 py-0.5 bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 rounded">
            {report.verifiedSandboxSessionId ? `Verified: ${report.verifiedSandboxSessionId}` : 'Unverified'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="flex items-start gap-3 p-3 bg-neutral-50 dark:bg-neutral-950 rounded-lg border border-neutral-200 dark:border-neutral-800">
            {report.sandboxLauncherFound ? (
              <CheckCircle className="w-4 h-4 text-emerald-600 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 text-amber-600 mt-0.5" />
            )}
            <div>
              <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                sandbox CLI Binary: {report.sandboxLauncherFound ? 'FOUND' : 'NOT FOUND'}
              </div>
              <div className="text-[11px] text-neutral-500 mt-0.5 font-mono">
                {report.sandboxLauncherPath || `Required: ${report.documentedExecutablePath}`}
              </div>
            </div>
          </div>

          <div className="flex items-start gap-3 p-3 bg-neutral-50 dark:bg-neutral-950 rounded-lg border border-neutral-200 dark:border-neutral-800">
            {report.cloudRunGen2Active ? (
              <CheckCircle className="w-4 h-4 text-emerald-600 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 text-amber-600 mt-0.5" />
            )}
            <div>
              <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                Cloud Run Gen2 Execution: {report.cloudRunGen2Active ? 'ACTIVE' : 'INACTIVE'}
              </div>
              <div className="text-[11px] text-neutral-500 mt-0.5">
                {report.cloudRunServiceName ? `Service: ${report.cloudRunServiceName}` : 'Requires Cloud Run Gen2 with --sandbox-launcher'}
              </div>
            </div>
          </div>
        </div>

        {report.rejectionReason && (
          <div className="p-3 bg-neutral-100 dark:bg-neutral-800 rounded-lg text-xs text-neutral-800 dark:text-neutral-200">
            <span className="font-semibold">Isolation Policy Note: </span>
            {report.rejectionReason}
          </div>
        )}
      </div>

      {/* Security Isolation Guarantees */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-800 dark:text-neutral-200 mb-2">
          Security Isolation Invariants & Enforcements
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="flex items-center gap-2 p-2.5 rounded bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800">
            <Lock className="w-3.5 h-3.5 text-neutral-600 dark:text-neutral-400" />
            <span>AI Studio Host Root: <strong>Prohibited (Zero escape / zero host fallback)</strong></span>
          </div>

          <div className="flex items-center gap-2 p-2.5 rounded bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800">
            <Lock className="w-3.5 h-3.5 text-neutral-600 dark:text-neutral-400" />
            <span>Backend READY Gate: <strong>Requires live verified sandbox session</strong></span>
          </div>

          <div className="flex items-center gap-2 p-2.5 rounded bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800">
            <Lock className="w-3.5 h-3.5 text-neutral-600 dark:text-neutral-400" />
            <span>Parent Application Secrets: <strong>Sanitized and never passed to sandboxes</strong></span>
          </div>

          <div className="flex items-center gap-2 p-2.5 rounded bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800">
            <Lock className="w-3.5 h-3.5 text-neutral-600 dark:text-neutral-400" />
            <span>Network Egress: <strong>Blocked by default unless explicitly approved</strong></span>
          </div>
        </div>
      </div>
    </div>
  );
};
