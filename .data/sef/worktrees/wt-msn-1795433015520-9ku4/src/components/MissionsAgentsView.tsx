import React, { useState } from 'react';
import {
  AutonomyMode,
  FactoryMission
} from '../server/sef/types';
import { OverviewPayload, apiAuthFetch } from '../utils/workspaceApi';
import {
  GitBranch,
  Play,
  CheckCircle2,
  RotateCcw,
  Plus,
  HeartPulse,
  Square,
  Lock,
  Bot,
  Server
} from 'lucide-react';

interface MissionsAgentsViewProps {
  isAuthenticated: boolean;
  onFocusAuth: () => void;
  overview: OverviewPayload | null;
  onRefreshOverview: () => Promise<void>;
}

export const MissionsAgentsView: React.FC<MissionsAgentsViewProps> = ({
  isAuthenticated,
  onFocusAuth,
  overview,
  onRefreshOverview
}) => {
  // Mission Creation Form
  const [missionTitle, setMissionTitle] = useState('');
  const [targetRelPath, setTargetRelPath] = useState('src/utils/worktreeSample.mjs');
  const [proposedContent, setProposedContent] = useState(
    'export function verifyCheck(x) {\n  return x * 2;\n}\nif (verifyCheck(21) !== 42) process.exit(1);\nconsole.log("MISSION_VERIFIED_42");\n'
  );
  const [nodeTestExpr, setNodeTestExpr] = useState('');
  const [selectedMissionId, setSelectedMissionId] = useState<string | null>(null);

  // Enroll Specialist Worker Form
  const [newAgentId, setNewAgentId] = useState('');
  const [newAgentRole, setNewAgentRole] = useState<string>('Backend Engineer');
  const [newAgentMachine, setNewAgentMachine] = useState<string>('machine:control-plane');

  const [isRunning, setIsRunning] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  if (!isAuthenticated) {
    return (
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-8 text-center space-y-4">
        <Lock className="w-7 h-7 text-amber-600 mx-auto" />
        <div className="text-sm font-semibold">Sign In Required for Missions &amp; Workforce Control</div>
        <button
          onClick={onFocusAuth}
          className="px-4 py-2 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md"
        >
          Operator Sign-In
        </button>
      </div>
    );
  }

  const missions = overview?.missions || [];
  const agents = overview?.agents || [];
  const machines = overview?.machines || [];
  const locks = overview?.fileLocks || [];
  const roles = overview?.specialistRoles || [];
  const autonomy = overview?.autonomy;

  const selectedMission: FactoryMission | null =
    missions.find(m => m.missionId === selectedMissionId) || missions[0] || null;

  // Separate local control-plane OS PID child processes from remote enrolled machines
  const localChildWorkers = agents.filter(a => a.machineId === 'machine:control-plane');
  const remoteMachineWorkers = agents.filter(a => a.machineId !== 'machine:control-plane');

  const handleSetAutonomy = async (mode: AutonomyMode) => {
    setFeedback(null);
    const res = await apiAuthFetch('/api/sef/autonomy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode })
    });
    if (res.ok) {
      setFeedback({ kind: 'ok', text: `Autonomy mode set to ${mode} (security controls remain locked on).` });
      await onRefreshOverview();
    }
  };

  const handleLaunchMission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!missionTitle.trim() || !targetRelPath.trim()) return;
    setIsRunning(true);
    setFeedback(null);
    try {
      const testArgs = nodeTestExpr.trim()
        ? ['-e', nodeTestExpr.trim()]
        : targetRelPath.endsWith('.mjs') || targetRelPath.endsWith('.js')
          ? [targetRelPath.trim()]
          : ['-e', 'console.log("WORKTREE_CHECK_OK")'];

      const res = await apiAuthFetch('/api/sef/factory/missions/run-multi-agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: missionTitle.trim(),
          targetRelPath: targetRelPath.trim(),
          proposedContent,
          testScriptArgs: testArgs
        })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setFeedback({ kind: 'error', text: `${data.code || 'MISSION_ERROR'}: ${data.error}` });
      } else {
        setSelectedMissionId(data.mission.missionId);
        setMissionTitle('');
        setFeedback({
          kind: 'ok',
          text: `Mission ${data.mission.missionId} completed in git worktree across 3 independent OS PIDs (${data.implementResult?.pid}, ${data.testResult?.pid}, ${data.reviewResult?.pid}).`
        });
        await onRefreshOverview();
      }
    } finally {
      setIsRunning(false);
    }
  };

  const handleDecideMission = async (missionId: string, action: 'APPROVE_PRODUCTION' | 'ROLLBACK') => {
    setFeedback(null);
    const res = await apiAuthFetch(`/api/sef/factory/missions/${encodeURIComponent(missionId)}/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      setFeedback({ kind: 'error', text: data.error || 'Mission decision rejected.' });
    } else {
      setFeedback({ kind: 'ok', text: `Mission ${missionId}: ${action} completed.` });
      await onRefreshOverview();
    }
  };

  const handleEnrollWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAgentId.trim()) return;
    const id = newAgentId.trim().startsWith('agent:') ? newAgentId.trim() : `agent:${newAgentId.trim()}`;
    const res = await apiAuthFetch('/api/sef/workforce/agents/enroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        agentId: id,
        role: newAgentRole,
        machineId: newAgentMachine
      })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      setFeedback({ kind: 'error', text: data.error || 'Agent enrollment failed.' });
    } else {
      setNewAgentId('');
      setFeedback({ kind: 'ok', text: `Enrolled specialist ${id} (${newAgentRole}) bound to ${newAgentMachine}.` });
      await onRefreshOverview();
    }
  };

  const handleWorkerAction = async (agentId: string, action: 'launch' | 'health' | 'stop' | 'revoke') => {
    setFeedback(null);
    const endpoint =
      action === 'revoke'
        ? `/api/sef/workforce/agents/${encodeURIComponent(agentId)}/stop`
        : `/api/sef/workforce/agents/${encodeURIComponent(agentId)}/${action}`;
    const res = await apiAuthFetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(action === 'revoke' ? { revoke: true } : {})
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ kind: 'error', text: data.error || 'Worker operation failed.' });
    } else {
      setFeedback({ kind: 'ok', text: `Worker ${agentId}: ${action} completed.` });
      await onRefreshOverview();
    }
  };

  return (
    <div className="space-y-5">
      {/* Autonomy Mode Governance Strip */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-0.5">
          <div className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
            Missions, Autonomy Governance &amp; Multi-Process Workforce
          </div>
          <p className="text-xs text-neutral-500">
            {autonomy?.description || 'Autonomy modes govern delegated scope; cryptographic auth, protected paths, and production approvals remain locked on.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {(['NORMAL', 'DEVELOPER', 'EXTREME_EXPERIMENTAL'] as AutonomyMode[]).map(mode => (
            <button
              key={mode}
              onClick={() => handleSetAutonomy(mode)}
              className={`px-2.5 py-1.5 text-xs font-mono rounded-md border transition-colors ${
                autonomy?.mode === mode
                  ? 'bg-neutral-900 text-white border-neutral-900 dark:bg-neutral-100 dark:text-neutral-900 font-semibold'
                  : 'border-neutral-300 dark:border-neutral-700 text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              {mode}
            </button>
          ))}
        </div>
      </div>

      {feedback && (
        <div
          className={`px-4 py-2.5 rounded-lg border text-xs ${
            feedback.kind === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Create Bounded Worktree Mission + Mission Lifecycle Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <form
          onSubmit={handleLaunchMission}
          className="lg:col-span-5 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3"
        >
          <div className="text-xs font-semibold uppercase tracking-wider text-neutral-700 dark:text-neutral-300 flex items-center gap-1.5">
            <GitBranch className="w-3.5 h-3.5" />
            <span>Create Isolated Worktree Mission (3 OS PIDs)</span>
          </div>
          <div className="space-y-2 text-xs">
            <input
              type="text"
              value={missionTitle}
              onChange={e => setMissionTitle(e.target.value)}
              placeholder="Mission objective (e.g. Add verified checksum helper)"
              className="w-full px-3 py-2 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md"
            />
            <input
              type="text"
              value={targetRelPath}
              onChange={e => setTargetRelPath(e.target.value)}
              placeholder="Target relative path inside worktree"
              className="w-full px-3 py-2 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md"
            />
            <textarea
              rows={5}
              value={proposedContent}
              onChange={e => setProposedContent(e.target.value)}
              placeholder="Proposed target file contents..."
              className="w-full px-3 py-2 font-mono text-[11px] bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md"
            />
            <input
              type="text"
              value={nodeTestExpr}
              onChange={e => setNodeTestExpr(e.target.value)}
              placeholder="Optional node -e QA test snippet (defaults to running .mjs target)"
              className="w-full px-3 py-2 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md"
            />
          </div>
          <button
            type="submit"
            disabled={isRunning || !missionTitle.trim() || !targetRelPath.trim()}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md disabled:opacity-40"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{isRunning ? 'Executing Across 3 Specialist PIDs...' : 'Execute Multi-Agent Worktree Mission'}</span>
          </button>
        </form>

        {/* Missions List & Inspector */}
        <div className="lg:col-span-7 min-w-0 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 text-xs font-semibold text-neutral-800 dark:text-neutral-200">
            Factory Missions ({missions.length})
          </div>
          <div className="grid grid-cols-1 md:grid-cols-12">
            <div className="md:col-span-5 border-b md:border-b-0 md:border-r border-neutral-200 dark:border-neutral-800 max-h-96 overflow-y-auto divide-y divide-neutral-200 dark:divide-neutral-800">
              {missions.length === 0 ? (
                <div className="p-6 text-xs text-neutral-500 text-center">No missions recorded yet.</div>
              ) : (
                missions.slice().reverse().map(m => (
                  <button
                    key={m.missionId}
                    onClick={() => setSelectedMissionId(m.missionId)}
                    className={`w-full text-left p-3 space-y-1 transition-colors ${
                      selectedMission?.missionId === m.missionId
                        ? 'bg-neutral-100 dark:bg-neutral-800/70'
                        : 'hover:bg-neutral-50 dark:hover:bg-neutral-800/30'
                    }`}
                  >
                    <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                      {m.title}
                    </div>
                    <div className="text-[11px] font-mono text-neutral-500">
                      {m.appState} · {m.stage}
                    </div>
                  </button>
                ))
              )}
            </div>

            <div className="md:col-span-7 min-w-0 p-4 space-y-3 text-xs">
              {!selectedMission ? (
                <div className="text-neutral-500 py-8 text-center">Select a mission to inspect logs, test evidence, and approvals.</div>
              ) : (
                <>
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="min-w-0">
                      <div className="font-semibold text-neutral-900 dark:text-neutral-100 break-words">{selectedMission.title}</div>
                      <div className="font-mono text-[11px] text-neutral-500 break-all">{selectedMission.missionId}</div>
                    </div>
                    <span className="font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                      {selectedMission.appState}
                    </span>
                  </div>

                  <div className="text-[11px] font-mono space-y-1 text-neutral-600 dark:text-neutral-400 break-all">
                    <div>Stage: {selectedMission.stage} · Autonomy: {selectedMission.autonomyMode}</div>
                    <div>Worktree: {selectedMission.worktreePath || '—'}</div>
                    <div>Rollback Commit: {selectedMission.rollbackRef || '—'}</div>
                    <div>Manifest SHA-256: {selectedMission.manifestSha256?.slice(0, 24) || '—'}</div>
                    <div>Agents: {selectedMission.assignedAgents.join(', ') || '—'}</div>
                  </div>

                  {selectedMission.testEvidence && (
                    <div>
                      <div className="text-[11px] font-semibold text-neutral-500 mb-1">Test Output Evidence</div>
                      <pre className="p-2 bg-neutral-950 text-emerald-300 font-mono text-[10px] rounded max-h-28 overflow-auto">
                        {selectedMission.testEvidence}
                      </pre>
                    </div>
                  )}

                  {selectedMission.reviewSignoff && (
                    <div className="p-2 bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200 dark:border-neutral-700 rounded text-[11px] break-words">
                      <span className="font-semibold">Independent Review ({selectedMission.reviewSignoff.reviewerAgentId}):</span>{' '}
                      {selectedMission.reviewSignoff.approved ? 'APPROVED' : 'REJECTED'} — {selectedMission.reviewSignoff.notes}
                    </div>
                  )}

                  <div className="space-y-1 max-h-32 overflow-y-auto">
                    <div className="text-[11px] font-semibold text-neutral-500">Lifecycle Log</div>
                    {selectedMission.history.map((h, i) => (
                      <div key={i} className="text-[10px] font-mono text-neutral-600 dark:text-neutral-400 break-words">
                        [{h.stage}] {h.actor}: {h.note}
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      onClick={() => handleDecideMission(selectedMission.missionId, 'APPROVE_PRODUCTION')}
                      disabled={selectedMission.operatorApproved || selectedMission.appState !== 'TESTED'}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-emerald-700 text-white rounded disabled:opacity-40"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Approve Production</span>
                    </button>
                    <button
                      onClick={() => handleDecideMission(selectedMission.missionId, 'ROLLBACK')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 rounded hover:bg-rose-50 dark:hover:bg-rose-950/40"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Rollback Worktree</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Specialist OS Workers (Explicitly Separating Local PID Child Processes vs Remote Enrolled Machines) */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-800 dark:text-neutral-200 flex items-center gap-1.5">
              <Bot className="w-4 h-4" />
              <span>Specialist Workforce &amp; Independent OS Worker Processes</span>
            </h3>
            <p className="text-[11px] text-neutral-500 mt-0.5">
              Explicit distinction between local control-plane child OS PIDs (machine:control-plane) and workers assigned to independent remote machines.
            </p>
          </div>

          <form onSubmit={handleEnrollWorker} className="flex flex-wrap items-center gap-2 text-xs min-w-0 max-w-full">
            <input
              type="text"
              value={newAgentId}
              onChange={e => setNewAgentId(e.target.value)}
              placeholder="agent:worker-01"
              className="w-full sm:w-auto min-w-0 px-2.5 py-1.5 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
            />
            <select
              value={newAgentRole}
              onChange={e => setNewAgentRole(e.target.value)}
              className="w-full sm:w-auto max-w-full min-w-0 px-2.5 py-1.5 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
            >
              {roles.map(r => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
            <select
              value={newAgentMachine}
              onChange={e => setNewAgentMachine(e.target.value)}
              className="w-full sm:w-auto max-w-full min-w-0 px-2.5 py-1.5 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
            >
              <option value="machine:control-plane">machine:control-plane (Local PID)</option>
              {machines
                .filter(m => m.machineIdentityId !== 'machine:control-plane')
                .map(m => (
                  <option key={m.machineIdentityId} value={m.machineIdentityId}>
                    {m.machineIdentityId} ({m.targetType})
                  </option>
                ))}
            </select>
            <button
              type="submit"
              disabled={!newAgentId.trim()}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1 px-3 py-1.5 font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Enroll Worker</span>
            </button>
          </form>
        </div>

        {/* Table 1: Local Control-Plane Child-Process Workers */}
        <div className="space-y-2">
          <div className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-400">
            Local Child-Process Workers on Control-Plane Host ({localChildWorkers.length})
          </div>
          <div className="border border-neutral-200 dark:border-neutral-800 rounded-md overflow-x-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead className="bg-neutral-50 dark:bg-neutral-800/60 border-b border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400">
                <tr>
                  <th className="p-2.5">Agent ID</th>
                  <th className="p-2.5">Role</th>
                  <th className="p-2.5">OS PID</th>
                  <th className="p-2.5">Status</th>
                  <th className="p-2.5">Endpoint</th>
                  <th className="p-2.5 text-right">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                {localChildWorkers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-4 text-center text-neutral-500 font-sans">
                      No local specialist workers enrolled yet.
                    </td>
                  </tr>
                ) : (
                  localChildWorkers.slice(-20).reverse().map(a => (
                    <tr key={a.agentId}>
                      <td className="p-2.5 text-neutral-900 dark:text-neutral-100">{a.agentId}</td>
                      <td className="p-2.5 font-sans text-neutral-700 dark:text-neutral-300">{a.role}</td>
                      <td className="p-2.5 tabular-nums">{a.pid ?? '—'}</td>
                      <td className="p-2.5">
                        <span className={a.status === 'LIVE' ? 'text-emerald-600 font-semibold' : a.status === 'REVOKED' ? 'text-rose-600' : 'text-neutral-500'}>
                          {a.status}
                        </span>
                      </td>
                      <td className="p-2.5 text-neutral-500">{a.endpointUrl || '—'}</td>
                      <td className="p-2.5 text-right space-x-1.5">
                        {a.status !== 'LIVE' && a.status !== 'REVOKED' && (
                          <button
                            onClick={() => handleWorkerAction(a.agentId, 'launch')}
                            title="Spawn OS Process"
                            className="px-2 py-1 text-[10px] bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded"
                          >
                            Launch PID
                          </button>
                        )}
                        <button
                          onClick={() => handleWorkerAction(a.agentId, 'health')}
                          title="Health probe"
                          className="p-1 text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
                        >
                          <HeartPulse className="w-3.5 h-3.5 inline" />
                        </button>
                        {a.status === 'LIVE' && (
                          <button
                            onClick={() => handleWorkerAction(a.agentId, 'stop')}
                            title="Stop process"
                            className="p-1 text-neutral-500 hover:text-rose-600"
                          >
                            <Square className="w-3.5 h-3.5 inline" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Table 2: Remote Machine Workers (if any) */}
        <div className="space-y-2">
          <div className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 flex items-center gap-1.5">
            <Server className="w-3.5 h-3.5" />
            <span>Workers Bound to Remote / Independent Machine Identities ({remoteMachineWorkers.length})</span>
          </div>
          {remoteMachineWorkers.length === 0 ? (
            <div className="p-3 border border-dashed border-neutral-300 dark:border-neutral-700 rounded text-xs text-neutral-500">
              No workers assigned to separate remote machines yet. Enroll a GCE VM or Linux host in Machines &amp; Terminal first.
            </div>
          ) : (
            <div className="border border-neutral-200 dark:border-neutral-800 rounded-md overflow-x-auto">
              <table className="w-full text-left text-xs font-mono">
                <thead className="bg-neutral-50 dark:bg-neutral-800/60 border-b border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400">
                  <tr>
                    <th className="p-2.5">Agent ID</th>
                    <th className="p-2.5">Machine Binding</th>
                    <th className="p-2.5">Role</th>
                    <th className="p-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                  {remoteMachineWorkers.map(a => (
                    <tr key={a.agentId}>
                      <td className="p-2.5">{a.agentId}</td>
                      <td className="p-2.5">{a.machineId}</td>
                      <td className="p-2.5 font-sans">{a.role}</td>
                      <td className="p-2.5">{a.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Active File Locks */}
        {locks.length > 0 && (
          <div className="text-xs font-mono text-amber-700 dark:text-amber-400">
            Active SQLite File Locks: {locks.map(l => `${l.relativePath} (${l.ownerAgentId})`).join(', ')}
          </div>
        )}
      </div>
    </div>
  );
};
