import React, { useState } from 'react';
import { BackendStatus, SandboxSession } from '../server/sandboxTypes';
import { Bot, Play, ShieldAlert, CheckCircle, RefreshCw, Terminal, Layers } from 'lucide-react';

interface ChiefEngineerPanelProps {
  backendStatus: BackendStatus;
  activeSession: SandboxSession | null;
  onRunAgentTask: (prompt: string) => Promise<any>;
  isAgentRunning: boolean;
  agentResponse: {
    reply: string;
    toolInvocations: Array<{ name: string; args: any; result: any }>;
  } | null;
  onNavigateToProvisioning: () => void;
}

export const ChiefEngineerPanel: React.FC<ChiefEngineerPanelProps> = ({
  backendStatus,
  activeSession,
  onRunAgentTask,
  isAgentRunning,
  agentResponse,
  onNavigateToProvisioning
}) => {
  const [customPrompt, setCustomPrompt] = useState('');

  const presetTasks = [
    {
      title: 'Environment Reconnaissance',
      description: 'Audit runtime environment, verify package manager, check sandbox status',
      prompt: 'Inspect the project execution environment, identify the package manager, and check if we can run tests.'
    },
    {
      title: 'Install Project Dependencies',
      description: 'Run npm ci inside isolated sandbox environment',
      prompt: 'Create a sandbox session, verify the package lockfile, and run npm ci to install all development dependencies.'
    },
    {
      title: 'Run TypeScript Typecheck',
      description: 'Execute npx tsc --noEmit to validate type integrity',
      prompt: 'Execute npx tsc --noEmit inside the sandbox session and report any syntax or type violations.'
    },
    {
      title: 'Build Project Artifacts',
      description: 'Run npm run build and inspect build output',
      prompt: 'Trigger the production build via npm run build and inspect artifact outputs in dist/.'
    },
    {
      title: 'Execute Test Suite',
      description: 'Run npm test and inspect test assertions',
      prompt: 'Run the test suite using npm test and return exact test results, passed suites, and failures.'
    }
  ];

  const handleRunPreset = async (prompt: string) => {
    setCustomPrompt(prompt);
    await onRunAgentTask(prompt);
  };

  const handleSubmitCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customPrompt.trim()) return;
    await onRunAgentTask(customPrompt);
  };

  return (
    <div className="space-y-6">
      {/* Intro Header */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Bot className="w-4 h-4 text-neutral-800 dark:text-neutral-200" />
              <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                Gemini Chief Engineer — Execution Studio
              </h2>
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              The Chief Engineer executes developer workflows through authorized typed terminal tools. It will never fabricate shell results or fake exit codes.
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs font-mono">
            <span className="text-neutral-500 dark:text-neutral-400">Backend Status:</span>
            <span className={backendStatus === 'READY' ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-amber-600 dark:text-amber-400 font-semibold'}>
              {backendStatus}
            </span>
          </div>
        </div>
      </div>

      {/* Preset Tasks Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {presetTasks.map((t, idx) => (
          <div
            key={idx}
            className="p-3.5 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg flex flex-col justify-between hover:border-neutral-400 dark:hover:border-neutral-700 transition-colors"
          >
            <div>
              <h3 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                {t.title}
              </h3>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-1">
                {t.description}
              </p>
            </div>
            <button
              onClick={() => handleRunPreset(t.prompt)}
              disabled={isAgentRunning}
              className="mt-3 inline-flex items-center justify-center gap-1.5 py-1 px-3 text-xs font-medium text-neutral-800 dark:text-neutral-200 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 rounded-md transition-colors disabled:opacity-50"
            >
              <Play className="w-3 h-3" />
              <span>Instruct Agent</span>
            </button>
          </div>
        ))}
      </div>

      {/* Custom Task Prompt Form */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4">
        <form onSubmit={handleSubmitCustom} className="space-y-3">
          <label className="block text-xs font-semibold text-neutral-800 dark:text-neutral-200">
            Custom Engineering Directive to Gemini Chief Engineer
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={customPrompt}
              onChange={e => setCustomPrompt(e.target.value)}
              placeholder="e.g. Inspect the project files, check whether tests pass, and report findings..."
              className="flex-1 px-3 py-2 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-lg text-neutral-900 dark:text-neutral-100 placeholder-neutral-400 focus:outline-none focus:ring-1 focus:ring-neutral-400"
            />
            <button
              type="submit"
              disabled={isAgentRunning || !customPrompt.trim()}
              className="px-4 py-2 text-xs font-semibold text-white bg-neutral-900 hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200 rounded-lg transition-colors disabled:opacity-40 flex items-center gap-1.5 shrink-0"
            >
              {isAgentRunning ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Evaluating...</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" />
                  <span>Dispatch Directive</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>

      {/* Agent Response & Tool Invocation Stream */}
      {agentResponse && (
        <div className="space-y-4">
          {/* Agent Reply Text */}
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5">
            <div className="flex items-center gap-2 mb-3">
              <Bot className="w-4 h-4 text-neutral-700 dark:text-neutral-300" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-800 dark:text-neutral-200">
                Chief Engineer Analysis & Report
              </h3>
            </div>
            <pre className="text-xs text-neutral-800 dark:text-neutral-200 whitespace-pre-wrap font-sans leading-relaxed bg-neutral-50 dark:bg-neutral-950/50 p-4 rounded-lg border border-neutral-200 dark:border-neutral-800">
              {agentResponse.reply}
            </pre>
          </div>

          {/* Tool Invocations Audit Log */}
          {agentResponse.toolInvocations.length > 0 && (
            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Terminal className="w-4 h-4 text-neutral-700 dark:text-neutral-300" />
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-800 dark:text-neutral-200">
                    Terminal Operations Invocation Trace ({agentResponse.toolInvocations.length})
                  </h3>
                </div>
                <span className="text-xs text-neutral-500 font-mono">
                  Verified server-side dispatch
                </span>
              </div>

              <div className="space-y-2">
                {agentResponse.toolInvocations.map((inv, i) => (
                  <div
                    key={i}
                    className="p-3 bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-lg text-xs font-mono space-y-1"
                  >
                    <div className="flex items-center justify-between text-neutral-600 dark:text-neutral-400">
                      <span className="font-semibold text-neutral-900 dark:text-neutral-100">
                        {inv.name}
                      </span>
                      <span className="text-[11px] text-neutral-500">Step {i + 1}</span>
                    </div>

                    {Object.keys(inv.args).length > 0 && (
                      <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                        Args: {JSON.stringify(inv.args)}
                      </div>
                    )}

                    <div className="mt-1 pt-1 border-t border-neutral-200 dark:border-neutral-800/80 text-[11px] text-neutral-700 dark:text-neutral-300">
                      <pre className="whitespace-pre-wrap max-h-40 overflow-y-auto">
                        {JSON.stringify(inv.result, null, 2)}
                      </pre>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
