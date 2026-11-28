import React, { useState } from 'react';
import { RuntimeReconnaissanceReport } from '../server/sandboxTypes';
import { Cloud, Copy, Check, ExternalLink, ArrowRight, CheckCircle, AlertTriangle } from 'lucide-react';
import { CloudRunContainerLauncherCard } from './CloudRunContainerLauncherCard';

interface CloudRunProvisioningPanelProps {
  report: RuntimeReconnaissanceReport | null;
  currentWorkerUrl: string | null;
  onSaveWorkerUrl: (url: string) => Promise<any>;
  isTestingUrl: boolean;
  isAuthenticated?: boolean;
  onFocusAuth?: () => void;
  onNavigateToTerminal?: () => void;
  onContainerLaunched?: () => void;
}

export const CloudRunProvisioningPanel: React.FC<CloudRunProvisioningPanelProps> = ({
  report,
  currentWorkerUrl,
  onSaveWorkerUrl,
  isTestingUrl,
  isAuthenticated = true,
  onFocusAuth = () => {},
  onNavigateToTerminal,
  onContainerLaunched
}) => {
  const [workerUrlInput, setWorkerUrlInput] = useState(currentWorkerUrl || '');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);

  const handleCopy = async (key: string, content: string) => {
    await navigator.clipboard.writeText(content);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workerUrlInput.trim()) return;
    setStatusFeedback(null);
    try {
      const res = await onSaveWorkerUrl(workerUrlInput.trim());
      if (res.status === 'READY') {
        setStatusFeedback('Connected and verified Cloud Run Sandbox worker successfully!');
      } else {
        setStatusFeedback(`Registration saved, but worker reported: ${res.message}`);
      }
    } catch (err: any) {
      setStatusFeedback(`Connection error: ${err.message}`);
    }
  };

  const defaultInstructions = report?.deploymentInstructions || {
    cloudRunServiceYaml: '',
    dockerfile: '',
    gcloudDeployCommand: ''
  };

  return (
    <div className="space-y-6">
      {/* 1-Click Automated Cloud Run Sandbox Container Launcher */}
      <CloudRunContainerLauncherCard
        isAuthenticated={isAuthenticated}
        onFocusAuth={onFocusAuth}
        onContainerLaunched={onContainerLaunched}
        onNavigateToTerminal={onNavigateToTerminal}
      />

      {/* Overview Card */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5">
        <div className="flex items-center gap-2 mb-2">
          <Cloud className="w-4 h-4 text-neutral-800 dark:text-neutral-200" />
          <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
            Cloud Run Sandbox Worker Provisioning Guide
          </h2>
        </div>
        <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
          To provide genuine Linux development capabilities (npm install, builds, test execution) without compromising host container isolation, provision a dedicated Cloud Run second-generation worker with sandbox execution enabled.
        </p>
      </div>

      {/* Worker Connection Form */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-800 dark:text-neutral-200">
          Connect Provisioned Worker Service
        </h3>
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          Once deployed, register the Cloud Run service URL below to link your authorized terminal and Gemini Chief Engineer.
        </p>

        <form onSubmit={handleConnect} className="flex flex-col sm:flex-row gap-2 pt-1">
          <input
            type="url"
            value={workerUrlInput}
            onChange={e => setWorkerUrlInput(e.target.value)}
            placeholder="https://super-collective-sandbox-worker-xxx.run.app"
            className="flex-1 px-3 py-2 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-lg text-neutral-900 dark:text-neutral-100 placeholder-neutral-400 focus:outline-none focus:ring-1 focus:ring-neutral-400"
          />
          <button
            type="submit"
            disabled={isTestingUrl || !workerUrlInput.trim()}
            className="px-4 py-2 text-xs font-semibold text-white bg-neutral-900 hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200 rounded-lg transition-colors disabled:opacity-40 flex items-center justify-center gap-1.5 shrink-0"
          >
            <span>{isTestingUrl ? 'Verifying...' : 'Test & Connect Worker'}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </form>

        {statusFeedback && (
          <div className="p-3 bg-neutral-100 dark:bg-neutral-800 rounded-lg text-xs text-neutral-800 dark:text-neutral-200 flex items-center gap-2">
            <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{statusFeedback}</span>
          </div>
        )}
      </div>

      {/* Step 1: Cloud Run Service YAML */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
        <div className="flex items-center justify-between px-4 py-2.5 bg-neutral-50 dark:bg-neutral-800/60 border-b border-neutral-200 dark:border-neutral-800 text-xs text-neutral-700 dark:text-neutral-300">
          <span className="font-semibold">Step 1: Cloud Run Gen2 Service Spec (service.yaml)</span>
          <button
            onClick={() => handleCopy('yaml', defaultInstructions.cloudRunServiceYaml)}
            className="flex items-center gap-1 text-[11px] text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
          >
            {copiedKey === 'yaml' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
            <span>{copiedKey === 'yaml' ? 'Copied' : 'Copy Spec'}</span>
          </button>
        </div>
        <pre className="p-4 text-xs font-mono text-neutral-800 dark:text-neutral-200 bg-transparent overflow-x-auto leading-relaxed">
          {defaultInstructions.cloudRunServiceYaml}
        </pre>
      </div>

      {/* Step 2: Dockerfile */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
        <div className="flex items-center justify-between px-4 py-2.5 bg-neutral-50 dark:bg-neutral-800/60 border-b border-neutral-200 dark:border-neutral-800 text-xs text-neutral-700 dark:text-neutral-300">
          <span className="font-semibold">Step 2: Isolated Sandbox Container (Dockerfile)</span>
          <button
            onClick={() => handleCopy('docker', defaultInstructions.dockerfile)}
            className="flex items-center gap-1 text-[11px] text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
          >
            {copiedKey === 'docker' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
            <span>{copiedKey === 'docker' ? 'Copied' : 'Copy Dockerfile'}</span>
          </button>
        </div>
        <pre className="p-4 text-xs font-mono text-neutral-800 dark:text-neutral-200 bg-transparent overflow-x-auto leading-relaxed">
          {defaultInstructions.dockerfile}
        </pre>
      </div>

      {/* Step 3: gcloud Deployment Command */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
        <div className="flex items-center justify-between px-4 py-2.5 bg-neutral-50 dark:bg-neutral-800/60 border-b border-neutral-200 dark:border-neutral-800 text-xs text-neutral-700 dark:text-neutral-300">
          <span className="font-semibold">Step 3: Deploy via Google Cloud SDK</span>
          <button
            onClick={() => handleCopy('gcloud', defaultInstructions.gcloudDeployCommand)}
            className="flex items-center gap-1 text-[11px] text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
          >
            {copiedKey === 'gcloud' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
            <span>{copiedKey === 'gcloud' ? 'Copied' : 'Copy Command'}</span>
          </button>
        </div>
        <pre className="p-4 text-xs font-mono text-neutral-800 dark:text-neutral-200 bg-transparent overflow-x-auto leading-relaxed">
          {defaultInstructions.gcloudDeployCommand}
        </pre>
      </div>
    </div>
  );
};
