import React, { useState, useEffect, useCallback } from 'react';
import { apiAuthFetch } from '../utils/workspaceApi';
import {
  Compass,
  GitCommit,
  Play,
  RefreshCw,
  Lock,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Activity,
  Layers,
  Wrench,
  RotateCcw,
  Zap,
  ArrowRight,
  ShieldCheck,
  Undo2
} from 'lucide-react';

interface CapabilityRouterViewProps {
  isAuthenticated: boolean;
  onFocusAuth: () => void;
}

interface WorkflowRecordClient {
  workflowId: string;
  routeId: string;
  missionId: string;
  executionGraph: {
    nodes: Record<
      string,
      {
        nodeId: string;
        capabilityId: string;
        name: string;
        status: string;
        retryCount: number;
        outputSummary?: string;
        error?: string;
      }
    >;
    edges: Array<{ from: string; to: string }>;
  };
  dependencyOrder: string[];
  status: string;
  verificationStatus: string;
  rollbackPath: string[];
  createdAt: string;
}

interface EvidenceClient {
  evidenceId: string;
  seq: number;
  workflowId: string;
  action: string;
  actor: string;
  timestamp: string;
  details: any;
}

export default function CapabilityRouterView({ isAuthenticated, onFocusAuth }: CapabilityRouterViewProps) {
  const [workflows, setWorkflows] = useState<WorkflowRecordClient[]>([]);
  const [evidence, setEvidence] = useState<EvidenceClient[]>([]);
  const [missingCapabilities, setMissingCapabilities] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // New Mission Routing Form
  const [missionId, setMissionId] = useState('mission-telemetry-01');
  const [objective, setObjective] = useState('Compile robust secure release bundle with open telemetry and SIEM exporter');
  const [requiredInterfaces, setRequiredInterfaces] = useState('ui:dashboard, ui:red-team, WebhookClient');

  const [activeWorkflow, setActiveWorkflow] = useState<WorkflowRecordClient | null>(null);

  const loadData = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoading(true);
    try {
      const [wfRes, evRes, missRes] = await Promise.all([
        apiAuthFetch('/api/sef/capability-router/workflows'),
        apiAuthFetch('/api/sef/capability-router/evidence'),
        apiAuthFetch('/api/sef/capability-router/missing-capabilities')
      ]);

      if (wfRes.ok) {
        const json = await wfRes.json();
        setWorkflows(json.workflows || []);
        if (json.workflows?.length > 0 && !activeWorkflow) {
          setActiveWorkflow(json.workflows[0]);
        }
      }
      if (evRes.ok) {
        const json = await evRes.json();
        setEvidence(json.evidence || []);
      }
      if (missRes.ok) {
        const json = await missRes.json();
        setMissingCapabilities(json.missingCapabilities || []);
      }
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, activeWorkflow]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  if (!isAuthenticated) {
    return (
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-8 text-center space-y-4">
        <Lock className="w-7 h-7 text-amber-600 mx-auto" />
        <div className="text-sm font-semibold">Operator Sign-In Required for Capability Router &amp; Workflow Compiler</div>
        <button
          onClick={onFocusAuth}
          className="px-4 py-2 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md"
        >
          Operator Sign-In
        </button>
      </div>
    );
  }

  const handleRouteAndCompile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!missionId.trim() || !objective.trim()) return;
    setFeedback('Routing capabilities and compiling workflow graph...');

    try {
      const reqInterfaces = requiredInterfaces
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);

      const routeRes = await apiAuthFetch('/api/sef/capability-router/route', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          missionId: missionId.trim(),
          objective: objective.trim(),
          requiredInterfaces: reqInterfaces
        })
      });

      const routeJson = await routeRes.json();
      if (!routeRes.ok || !routeJson.route) {
        setFeedback(`Routing failed: ${routeJson.error || 'Unknown error'}`);
        return;
      }

      const routeId = routeJson.route.routeId;
      setFeedback(`Route created (${routeId}, score ${routeJson.route.routingScore}%). Compiling execution graph...`);

      const compileRes = await apiAuthFetch('/api/sef/capability-router/compile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ routeId })
      });

      const compileJson = await compileRes.json();
      if (compileRes.ok && compileJson.workflow) {
        setActiveWorkflow(compileJson.workflow);
        setFeedback(`Successfully routed and compiled workflow: ${compileJson.workflow.workflowId}`);
        await loadData();
      } else {
        setFeedback(`Compilation failed: ${compileJson.error || 'Unknown error'}`);
      }
    } catch (err: any) {
      setFeedback(`Error: ${err?.message || 'Request failed'}`);
    }
  };

  const handleExecuteNode = async (workflowId: string, nodeId: string, simulateFailure = false) => {
    setFeedback(simulateFailure ? `Simulating failure on node ${nodeId}...` : `Executing node ${nodeId}...`);
    const res = await apiAuthFetch(`/api/sef/capability-router/workflow/${workflowId}/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nodeId, simulateFailure })
    });
    const json = await res.json();
    if (res.ok && json.workflow) {
      setActiveWorkflow(json.workflow);
      setFeedback(
        simulateFailure
          ? `Simulated failure recorded on node ${nodeId}. Status: failed.`
          : `Node ${nodeId} execution completed successfully.`
      );
      await loadData();
    } else {
      setFeedback(`Execution failed: ${json.error || 'Execution check failed'}`);
      await loadData();
    }
  };

  const handleRunFull = async (workflowId: string) => {
    setFeedback(`Running full workflow execution for ${workflowId}...`);
    const res = await apiAuthFetch(`/api/sef/capability-router/workflow/${workflowId}/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ runFull: true })
    });
    const json = await res.json();
    if (res.ok && json.workflow) {
      setActiveWorkflow(json.workflow);
      setFeedback(`Full workflow executed! Status: ${json.workflow.status}, Verification: ${json.workflow.verificationStatus}`);
      await loadData();
    } else {
      setFeedback(`Workflow execution stopped at checkpoint: ${json.error || 'Error'}`);
      await loadData();
    }
  };

  const handleRepairNode = async (workflowId: string, nodeId: string) => {
    setFeedback(`Repairing node ${nodeId} via isolated subgraph reroute...`);
    const res = await apiAuthFetch(`/api/sef/capability-router/workflow/${workflowId}/repair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nodeId })
    });
    const json = await res.json();
    if (res.ok && json.workflow) {
      setActiveWorkflow(json.workflow);
      setFeedback(`Successfully repaired node ${nodeId}. Ready for resumption without restarting mission.`);
      await loadData();
    } else {
      setFeedback(`Repair failed: ${json.error || 'Unknown error'}`);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
            <Compass className="w-4 h-4 text-emerald-600" />
            <span>Capability Router &amp; Workflow Compiler</span>
          </h2>
          <p className="text-xs text-neutral-500 mt-0.5">
            Dynamically inspect mission tasks, rank &amp; filter candidate capabilities, auto-request missing capabilities in Capability Factory, compile dependency-aware execution graphs, and execute local subgraph repairs.
          </p>
        </div>
        <button
          onClick={loadData}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {feedback && (
        <div className="px-4 py-2.5 bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg text-xs font-mono">
          {feedback}
        </div>
      )}

      {/* Mission Routing & Compilation Form */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-4">
        <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-700 dark:text-neutral-300 flex items-center gap-1.5">
          <Play className="w-3.5 h-3.5 text-sky-600" />
          <span>Route Mission &amp; Compile Workflow</span>
        </h3>
        <form onSubmit={handleRouteAndCompile} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">Mission ID</label>
              <input
                type="text"
                value={missionId}
                onChange={e => setMissionId(e.target.value)}
                className="w-full px-3 py-1.5 text-xs font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">Required Interfaces (comma sep)</label>
              <input
                type="text"
                value={requiredInterfaces}
                onChange={e => setRequiredInterfaces(e.target.value)}
                className="w-full px-3 py-1.5 text-xs font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md"
              />
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">Mission Objective</label>
            <input
              type="text"
              value={objective}
              onChange={e => setObjective(e.target.value)}
              className="w-full px-3 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md hover:opacity-90"
          >
            Route Capabilities &amp; Compile Graph
          </button>
        </form>
      </div>

      {/* Missing Capabilities Alert Bar */}
      {missingCapabilities.length > 0 && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 rounded-lg p-3 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-amber-800 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              <strong>Discovered Missing Capabilities ({missingCapabilities.length}):</strong>{' '}
              {missingCapabilities.join(', ')} — Automatically registered as requests in the Capability Factory.
            </span>
          </div>
          <span className="text-[10px] font-mono uppercase bg-amber-200 dark:bg-amber-900 px-2 py-0.5 rounded text-amber-900 dark:text-amber-100 shrink-0">
            Factory Backlog Synced
          </span>
        </div>
      )}

      {/* Compiled Workflows List & Active Workflow Inspection */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Workflows List */}
        <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-700 dark:text-neutral-300">
            Compiled Workflows ({workflows.length})
          </h3>
          <div className="space-y-2 max-h-96 overflow-y-auto font-mono text-xs">
            {workflows.length === 0 ? (
              <div className="text-neutral-500 text-center py-4 font-sans">No compiled workflows yet.</div>
            ) : (
              workflows.map(wf => (
                <button
                  key={wf.workflowId}
                  onClick={() => setActiveWorkflow(wf)}
                  className={`w-full text-left p-2.5 rounded border transition-colors space-y-1 ${
                    activeWorkflow?.workflowId === wf.workflowId
                      ? 'border-neutral-900 dark:border-neutral-100 bg-neutral-100 dark:bg-neutral-800'
                      : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                  }`}
                >
                  <div className="flex items-center justify-between font-bold">
                    <span>{wf.missionId}</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${
                        wf.status === 'verified'
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                          : wf.status === 'repaired'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                            : wf.status === 'failed'
                              ? 'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300'
                              : 'bg-neutral-200 dark:bg-neutral-700'
                      }`}
                    >
                      {wf.status}
                    </span>
                  </div>
                  <div className="text-[10px] text-neutral-500 truncate">ID: {wf.workflowId}</div>
                </button>
              ))
            )}
          </div>
        </div>

        {/* Active Workflow Execution Graph & Repair Actions */}
        <div className="lg:col-span-2 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-neutral-200 dark:border-neutral-800 pb-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-700 dark:text-neutral-300 flex items-center gap-1.5">
              <GitCommit className="w-3.5 h-3.5 text-sky-600" />
              <span>Workflow Execution Graph &amp; Runtime Repair</span>
            </h3>
            {activeWorkflow && (
              <div className="flex items-center gap-2">
                <button
                  onClick={() => handleRunFull(activeWorkflow.workflowId)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded hover:opacity-90"
                >
                  <Zap className="w-3 h-3 text-amber-400" />
                  <span>Run Full Workflow</span>
                </button>
              </div>
            )}
          </div>

          {!activeWorkflow ? (
            <div className="text-neutral-500 text-center py-10 font-sans text-xs">
              Select or compile a workflow to inspect its execution graph.
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono">
                <div className="p-2.5 bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-800 rounded">
                  <div className="text-[10px] text-neutral-500 uppercase">Workflow Status</div>
                  <div className="text-sm font-bold text-neutral-900 dark:text-neutral-100">{activeWorkflow.status}</div>
                </div>
                <div className="p-2.5 bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-800 rounded">
                  <div className="text-[10px] text-neutral-500 uppercase">Verification</div>
                  <div
                    className={`text-sm font-bold ${
                      activeWorkflow.verificationStatus === 'passed'
                        ? 'text-emerald-600'
                        : activeWorkflow.verificationStatus === 'failed'
                          ? 'text-rose-600'
                          : 'text-neutral-500'
                    }`}
                  >
                    {activeWorkflow.verificationStatus}
                  </div>
                </div>
                <div className="p-2.5 bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-800 rounded">
                  <div className="text-[10px] text-neutral-500 uppercase">Nodes in Order</div>
                  <div className="text-sm font-bold">{Object.keys(activeWorkflow.executionGraph.nodes || {}).length} nodes</div>
                </div>
                <div className="p-2.5 bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-800 rounded">
                  <div className="text-[10px] text-neutral-500 uppercase">Rollback Path</div>
                  <div className="text-sm font-bold">{activeWorkflow.rollbackPath.length} checkpoints</div>
                </div>
              </div>

              {/* Node List with Step Execution, Failure Simulation, and Subgraph Repair */}
              <div className="space-y-2">
                <div className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-400">
                  Topological Execution Order:
                </div>
                <div className="space-y-2.5 font-mono text-xs">
                  {activeWorkflow.dependencyOrder.map((nodeId, idx) => {
                    const node = activeWorkflow.executionGraph.nodes[nodeId];
                    if (!node) return null;
                    return (
                      <div
                        key={node.nodeId}
                        className="p-3 bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200 dark:border-neutral-700 rounded space-y-2"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="space-y-0.5 min-w-0">
                            <div className="font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
                              <span className="text-[10px] px-1.5 py-0.5 bg-neutral-200 dark:bg-neutral-700 rounded font-mono">
                                #{idx + 1}
                              </span>
                              <span>{node.name}</span>
                              <span
                                className={`px-1.5 py-0.5 text-[10px] rounded font-bold ${
                                  node.status === 'completed'
                                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                                    : node.status === 'repaired'
                                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                                      : node.status === 'failed'
                                        ? 'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300'
                                        : 'bg-neutral-200 dark:bg-neutral-700'
                                }`}
                              >
                                {node.status}
                              </span>
                            </div>
                            <div className="text-[10px] text-neutral-500">
                              Node: {node.nodeId} | Capability: {node.capabilityId} | Retries: {node.retryCount}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              onClick={() => handleExecuteNode(activeWorkflow.workflowId, node.nodeId, false)}
                              className="px-2 py-1 text-[11px] font-semibold bg-emerald-700 text-white rounded hover:opacity-90"
                            >
                              Execute
                            </button>
                            <button
                              onClick={() => handleExecuteNode(activeWorkflow.workflowId, node.nodeId, true)}
                              className="px-2 py-1 text-[11px] font-semibold bg-rose-700 text-white rounded hover:opacity-90"
                            >
                              Fail Node
                            </button>
                            <button
                              onClick={() => handleRepairNode(activeWorkflow.workflowId, node.nodeId)}
                              className="px-2 py-1 text-[11px] font-semibold bg-amber-600 text-white rounded hover:opacity-90"
                            >
                              Repair Subgraph
                            </button>
                          </div>
                        </div>

                        {node.outputSummary && (
                          <div className="text-[11px] text-emerald-700 dark:text-emerald-400 font-sans bg-emerald-50 dark:bg-emerald-950/30 px-2 py-1 rounded">
                            {node.outputSummary}
                          </div>
                        )}
                        {node.error && (
                          <div className="text-[11px] text-rose-700 dark:text-rose-400 font-sans bg-rose-50 dark:bg-rose-950/30 px-2 py-1 rounded">
                            {node.error}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Evidence Trail Ledger */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3">
        <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-700 dark:text-neutral-300 flex items-center gap-1.5">
          <Activity className="w-3.5 h-3.5 text-emerald-600" />
          <span>Workflow Evidence Trail Ledger ({evidence.length})</span>
        </h3>
        <div className="overflow-x-auto max-h-60 overflow-y-auto">
          <table className="w-full text-left text-xs font-mono">
            <thead className="bg-neutral-50 dark:bg-neutral-800/70 text-[10px] uppercase tracking-wider text-neutral-500 sticky top-0">
              <tr>
                <th className="px-3 py-2">Seq</th>
                <th className="px-3 py-2">Timestamp</th>
                <th className="px-3 py-2">Workflow ID</th>
                <th className="px-3 py-2">Action</th>
                <th className="px-3 py-2">Actor</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800 text-[11px]">
              {evidence.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3 py-4 text-center text-neutral-500 font-sans">
                    No workflow evidence recorded yet.
                  </td>
                </tr>
              ) : (
                evidence.map(ev => (
                  <tr key={ev.evidenceId}>
                    <td className="px-3 py-2 tabular-nums">#{ev.seq}</td>
                    <td className="px-3 py-2 text-neutral-500">{new Date(ev.timestamp).toLocaleTimeString()}</td>
                    <td className="px-3 py-2 font-bold">{ev.workflowId}</td>
                    <td className="px-3 py-2 text-sky-600 dark:text-sky-400">{ev.action}</td>
                    <td className="px-3 py-2 text-neutral-500">{ev.actor}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
