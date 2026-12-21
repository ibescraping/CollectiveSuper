import React, { useState, useEffect, useCallback } from 'react';
import {
  BackendStatus,
  ControlMode,
  ExecutionTargetKind,
  RuntimeReconnaissanceReport,
  SandboxSession,
  TerminalActor
} from '../server/sandboxTypes';
import { MachineResource } from '../server/sef/types';
import { TerminalConsole } from './TerminalConsole';
import { SessionManagerPanel } from './SessionManagerPanel';
import { CloudRunProvisioningPanel } from './CloudRunProvisioningPanel';
import { ReconnaissancePanel } from './ReconnaissancePanel';
import { CloudRunContainerLauncherCard } from './CloudRunContainerLauncherCard';
import { GoogleCredentialAuditorPanel } from './GoogleCredentialAuditorPanel';
import { apiAuthFetch, formatBytesCompact } from '../utils/workspaceApi';
import {
  Server,
  Terminal,
  Cloud,
  ShieldCheck,
  ListTree,
  Plus,
  RefreshCw,
  KeyRound,
  Trash2
} from 'lucide-react';

interface MachinesTerminalViewProps {
  isAuthenticated: boolean;
  onFocusAuth: () => void;
  backendStatus: BackendStatus;
  executionTarget: ExecutionTargetKind;
  canCreateSession: boolean;
  canExecute: boolean;
  activeSession: SandboxSession | null;
  sessions: SandboxSession[];
  reconReport: RuntimeReconnaissanceReport | null;
  workerUrl: string | null;
  isProbing: boolean;
  isExecuting: boolean;
  machines: MachineResource[];
  onSelectSession: (id: string) => void;
  onCreateSession: () => Promise<void>;
  onCloseSession: (id: string) => Promise<void>;
  onSnapshotSession: (id: string) => Promise<void>;
  onUpdateSessionState: (s: SandboxSession) => void;
  onExecuteCommand: (cmd: string, actor: TerminalActor) => Promise<void>;
  onHandoffMode: (mode: ControlMode) => void;
  onSaveWorkerUrl: (url: string) => Promise<any>;
  onRefreshStatus: () => void;
  onRefreshOverview: () => Promise<void>;
}

export const MachinesTerminalView: React.FC<MachinesTerminalViewProps> = ({
  isAuthenticated,
  onFocusAuth,
  backendStatus,
  executionTarget,
  canCreateSession,
  canExecute,
  activeSession,
  sessions,
  reconReport,
  workerUrl,
  isProbing,
  isExecuting,
  machines,
  onSelectSession,
  onCreateSession,
  onCloseSession,
  onSnapshotSession,
  onUpdateSessionState,
  onExecuteCommand,
  onHandoffMode,
  onSaveWorkerUrl,
  onRefreshStatus,
  onRefreshOverview
}) => {
  const [subTab, setSubTab] = useState<'targets' | 'terminal' | 'sessions' | 'cloud-run' | 'recon' | 'google-keys'>('targets');

  // Enrollment form for Owned Linux VM / Remote Linux Host
  const [targetType, setTargetType] = useState<'GCE_LINUX_VM' | 'ENROLLED_LINUX_HOST'>('GCE_LINUX_VM');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('22');
  const [project, setProject] = useState('operator-owned-gcp');
  const [opUser, setOpUser] = useState('operator-admin');
  const [workerUser, setWorkerUser] = useState('sef-worker');
  const [fingerprint, setFingerprint] = useState('');

  // SSH remote operations state
  const [selectedMachineId, setSelectedMachineId] = useState<string>('');
  const [sshCommand, setSshCommand] = useState('uname -a && id');
  const [sshAccount, setSshAccount] = useState<'restricted-worker' | 'operator-admin'>('restricted-worker');
  const [pinInput, setPinInput] = useState('');
  const [sshSessions, setSshSessions] = useState<Array<{ sshSessionId: string; resourceId: string; username: string; accountType: string; status: string; connectedAt: string }>>([]);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const loadSshSessions = useCallback(async () => {
    if (!isAuthenticated) return;
    const res = await apiAuthFetch('/api/sef/infrastructure/pty/sessions');
    if (res.ok) {
      setSshSessions(await res.json());
    }
  }, [isAuthenticated]);

  useEffect(() => {
    loadSshSessions();
  }, [loadSshSessions]);

  const aiStudioMachines = machines.filter(m => m.targetType === 'AI_STUDIO_DEV');
  const cloudRunMachines = machines.filter(m => m.targetType === 'CLOUD_RUN_SANDBOX' || m.targetType === 'CLOUD_RUN_APP');
  const ownedVms = machines.filter(m => m.targetType === 'GCE_LINUX_VM');
  const enrolledHosts = machines.filter(m => m.targetType === 'ENROLLED_LINUX_HOST');

  const handleEnrollMachine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated) return onFocusAuth();
    if (!host.trim()) return;
    setFeedback(null);
    const res = await apiAuthFetch('/api/sef/infrastructure/enroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        resourceId: `infra:${targetType === 'GCE_LINUX_VM' ? 'vm' : 'linux'}-${Date.now().toString(36)}`,
        targetType,
        provider: targetType === 'GCE_LINUX_VM' ? 'google-compute-engine' : 'operator-ssh',
        project: project.trim() || 'operator-owned',
        host: host.trim(),
        port: Number(port) || 22,
        operatorUsername: opUser.trim() || 'operator-admin',
        workerUsername: workerUser.trim() || 'sef-worker',
        expectedHostFingerprintSha256: fingerprint.trim() || undefined
      })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      setFeedback({ kind: 'error', text: data.error || 'Machine enrollment failed.' });
    } else {
      setHost('');
      setFingerprint('');
      setSelectedMachineId(data.machine.resourceId);
      setFeedback({ kind: 'ok', text: `Enrolled ${data.machine.resourceId} (${data.identityId}).` });
      await onRefreshOverview();
    }
  };

  const handleProbe = async (resourceId: string) => {
    if (!isAuthenticated) return onFocusAuth();
    const res = await apiAuthFetch(`/api/sef/infrastructure/${encodeURIComponent(resourceId)}/probe`, { method: 'POST' });
    const data = await res.json();
    if (res.ok) {
      const latest = data.healthHistory?.slice(-1)[0]?.detail || '';
      setFeedback({ kind: data.availability === 'ONLINE' ? 'ok' : 'error', text: `Probe ${data.resourceId}: ${data.availability} (${latest})` });
      await onRefreshOverview();
    }
  };

  const handlePinFingerprint = async (resourceId: string) => {
    if (!pinInput.trim()) return;
    const res = await apiAuthFetch(`/api/sef/infrastructure/${encodeURIComponent(resourceId)}/pin-host-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hostFingerprintSha256: pinInput.trim() })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      setFeedback({ kind: 'error', text: data.error || 'Pin failed.' });
    } else {
      setPinInput('');
      setFeedback({ kind: 'ok', text: `Pinned SHA-256 host key for ${resourceId}.` });
      await onRefreshOverview();
    }
  };

  const handleRunSsh = async (resourceId: string) => {
    const res = await apiAuthFetch(`/api/sef/infrastructure/${encodeURIComponent(resourceId)}/ssh-exec`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountType: sshAccount, command: sshCommand })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      setFeedback({ kind: 'error', text: `${data.code || 'SSH_ERROR'}: ${data.error}` });
    } else {
      setFeedback({ kind: 'ok', text: `SSH exit ${data.exitCode}: ${data.stdout || data.stderr || '(no output)'}` });
    }
  };

  const handleOpenPty = async (resourceId: string) => {
    const res = await apiAuthFetch(`/api/sef/infrastructure/${encodeURIComponent(resourceId)}/pty/open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountType: sshAccount })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      setFeedback({ kind: 'error', text: `${data.code || 'PTY_ERROR'}: ${data.error}` });
    } else {
      setFeedback({ kind: 'ok', text: `Opened persistent SSH PTY session ${data.sshSessionId}` });
      await loadSshSessions();
    }
  };

  const handleRevoke = async (resourceId: string) => {
    const res = await apiAuthFetch(`/api/sef/infrastructure/${encodeURIComponent(resourceId)}/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Operator revoked machine target' })
    });
    if (res.ok) {
      setFeedback({ kind: 'ok', text: `Revoked ${resourceId}.` });
      await onRefreshOverview();
      await loadSshSessions();
    }
  };

  const renderTargetSection = (
    title: string,
    subtitle: string,
    items: MachineResource[],
    emptyHint: string
  ) => (
    <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
      <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 flex items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">{title}</div>
          <div className="text-[11px] text-neutral-500">{subtitle}</div>
        </div>
        <span className="text-[11px] font-mono text-neutral-500">{items.length} targets</span>
      </div>
      {items.length === 0 ? (
        <div className="p-4 text-xs text-neutral-500">{emptyHint}</div>
      ) : (
        <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
          {items.map(m => (
            <div key={m.resourceId} className="p-4 space-y-2 text-xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="font-mono font-semibold text-neutral-900 dark:text-neutral-100">
                    {m.resourceId} · <span className="text-neutral-500 font-normal">{m.operatingSystem}</span>
                  </div>
                  <div className="text-[11px] text-neutral-500 mt-0.5">
                    Identity: <span className="font-mono">{m.machineIdentityId}</span> · Auth: {m.authStatus} · {m.cpuCores} CPUs · {formatBytesCompact(m.memoryBytes)}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`font-mono text-[11px] font-semibold ${
                      m.availability === 'ONLINE'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : m.availability === 'REVOKED'
                          ? 'text-rose-700 dark:text-rose-400'
                          : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {m.availability}
                  </span>
                  {m.sshEndpoint && m.availability !== 'REVOKED' && (
                    <>
                      <button
                        onClick={() => handleProbe(m.resourceId)}
                        className="px-2 py-1 text-[11px] border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800"
                      >
                        Probe TCP
                      </button>
                      <button
                        onClick={() => setSelectedMachineId(m.resourceId)}
                        className="px-2 py-1 text-[11px] bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded"
                      >
                        Controls
                      </button>
                      <button
                        onClick={() => handleRevoke(m.resourceId)}
                        title="Revoke machine"
                        className="p-1 text-neutral-400 hover:text-rose-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
              <div className="text-[11px] text-neutral-600 dark:text-neutral-400">
                {m.networkCapabilities.notes}
                {m.assignedWorkloads.length > 0 && (
                  <span className="ml-2 font-mono text-neutral-500">
                    Workloads: [{m.assignedWorkloads.join(', ')}]
                  </span>
                )}
              </div>
              {m.healthHistory.length > 0 && (
                <div className="text-[10px] font-mono text-neutral-500">
                  Last probe: {m.healthHistory[m.healthHistory.length - 1].state} — {m.healthHistory[m.healthHistory.length - 1].detail}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );

  const selectedSshMachine = machines.find(m => m.resourceId === selectedMachineId && m.sshEndpoint) || null;

  return (
    <div className="space-y-4">
      {/* Navigation Sub-Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 dark:border-neutral-800">
        <div className="flex flex-wrap items-center gap-1 text-xs">
          {[
            { id: 'targets', label: 'Execution Targets & SSH Hosts', icon: <Server className="w-3.5 h-3.5" /> },
            { id: 'terminal', label: 'Sandbox Terminal', icon: <Terminal className="w-3.5 h-3.5" /> },
            { id: 'sessions', label: `Sandbox Sessions (${sessions.length})`, icon: <ListTree className="w-3.5 h-3.5" /> },
            { id: 'cloud-run', label: 'Cloud Run Worker Setup', icon: <Cloud className="w-3.5 h-3.5" /> },
            { id: 'recon', label: 'Environment Recon', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
            { id: 'google-keys', label: 'Google Key Audit', icon: <KeyRound className="w-3.5 h-3.5" /> }
          ].map(t => (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id as any)}
              className={`flex items-center gap-1.5 px-3 py-2.5 border-b-2 font-medium transition-colors ${
                subTab === t.id
                  ? 'border-neutral-900 dark:border-neutral-100 text-neutral-900 dark:text-white font-semibold'
                  : 'border-transparent text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        <div className="text-[11px] font-mono text-neutral-500 pb-2">
          Active Target: <span className="font-semibold text-neutral-800 dark:text-neutral-200">{executionTarget}</span> · {backendStatus}
        </div>
      </div>

      {feedback && (
        <div
          className={`px-4 py-2.5 rounded-lg border text-xs font-mono break-words ${
            feedback.kind === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {subTab === 'targets' && (
        <div className="space-y-4">
          {/* Automated 1-Click Cloud Run Container Launcher */}
          <CloudRunContainerLauncherCard
            isAuthenticated={isAuthenticated}
            onFocusAuth={onFocusAuth}
            onContainerLaunched={() => {
              onRefreshStatus();
              onRefreshOverview();
            }}
            onNavigateToTerminal={() => setSubTab('terminal')}
          />

          {!isAuthenticated && (
            <div className="p-4 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-lg flex items-center justify-between text-xs">
              <span>Sign in to inspect enrolled GCE VMs, remote Linux hosts, and run SSH probes.</span>
              <button onClick={onFocusAuth} className="px-3 py-1 bg-amber-900 text-white rounded font-semibold">
                Sign In
              </button>
            </div>
          )}

          {/* Target 1 & 2: Distinct Platform & Sandbox Containers */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {renderTargetSection(
              '1. AI Studio Development Container',
              'Control-plane & UI runtime; root host shell elevation prohibited.',
              aiStudioMachines,
              isAuthenticated ? 'Not detected.' : 'Sign in to view container telemetry.'
            )}
            {renderTargetSection(
              '2. Cloud Run Gen2 Sandbox',
              'Isolated /usr/local/gcp/bin/sandbox container execution target.',
              cloudRunMachines,
              isAuthenticated ? `Status: ${backendStatus}` : `Status: ${backendStatus} (Sign in for machine details)`
            )}
          </div>

          {/* Target 3 & 4: Owned Linux VMs & Enrolled Remote Linux Hosts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {renderTargetSection(
              '3. Owned Linux VMs (GCE / Cloud)',
              'Operator-owned cloud VMs with explicit SHA-256 host-key pinning.',
              ownedVms,
              'No owned GCE Linux VMs enrolled yet.'
            )}
            {renderTargetSection(
              '4. Enrolled Remote Linux Machines',
              'External Linux servers connected via Ed25519 SSH + privilege separation.',
              enrolledHosts,
              'No remote Linux hosts enrolled yet.'
            )}
          </div>

          {/* Selected Machine SSH & Host-Key Pinning Controls */}
          {selectedSshMachine && (
            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold flex items-center gap-1.5">
                  <KeyRound className="w-4 h-4" />
                  <span>SSH &amp; Host-Key Controls: {selectedSshMachine.resourceId}</span>
                </span>
                <span className="font-mono text-[11px] text-neutral-500">
                  {selectedSshMachine.sshEndpoint?.host}:{selectedSshMachine.sshEndpoint?.port}
                </span>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={pinInput}
                  onChange={e => setPinInput(e.target.value)}
                  placeholder="64-char SHA-256 host public key fingerprint (no blind TOFU)"
                  className="flex-1 px-3 py-1.5 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                />
                <button
                  onClick={() => handlePinFingerprint(selectedSshMachine.resourceId)}
                  className="px-3 py-1.5 font-semibold border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800"
                >
                  Pin Host Fingerprint
                </button>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <select
                  value={sshAccount}
                  onChange={e => setSshAccount(e.target.value as any)}
                  className="px-2.5 py-1.5 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded font-mono"
                >
                  <option value="restricted-worker">worker: {selectedSshMachine.sshEndpoint?.workerUsername}</option>
                  <option value="operator-admin">admin: {selectedSshMachine.sshEndpoint?.operatorUsername}</option>
                </select>
                <input
                  type="text"
                  value={sshCommand}
                  onChange={e => setSshCommand(e.target.value)}
                  className="flex-1 px-3 py-1.5 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                />
                <button
                  onClick={() => handleRunSsh(selectedSshMachine.resourceId)}
                  className="px-3 py-1.5 font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded"
                >
                  Execute SSH
                </button>
                <button
                  onClick={() => handleOpenPty(selectedSshMachine.resourceId)}
                  className="px-3 py-1.5 font-medium border border-neutral-300 dark:border-neutral-700 rounded"
                >
                  Open PTY
                </button>
              </div>
            </div>
          )}

          {/* Enroll Owned VM / Remote Linux Machine Form */}
          {isAuthenticated && (
            <form
              onSubmit={handleEnrollMachine}
              className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3 text-xs"
            >
              <div className="font-semibold text-neutral-900 dark:text-neutral-100 flex items-center gap-1.5">
                <Plus className="w-3.5 h-3.5" />
                <span>Enroll Owned Linux VM or Remote Linux Host</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                <select
                  value={targetType}
                  onChange={e => setTargetType(e.target.value as any)}
                  className="px-2.5 py-2 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                >
                  <option value="GCE_LINUX_VM">Owned Linux VM</option>
                  <option value="ENROLLED_LINUX_HOST">Remote Linux Host</option>
                </select>
                <input
                  type="text"
                  value={host}
                  onChange={e => setHost(e.target.value)}
                  placeholder="Host / IP (e.g. 34.120.0.10)"
                  className="px-2.5 py-2 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                />
                <input
                  type="text"
                  value={port}
                  onChange={e => setPort(e.target.value)}
                  placeholder="Port (22)"
                  className="px-2.5 py-2 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                />
                <input
                  type="text"
                  value={opUser}
                  onChange={e => setOpUser(e.target.value)}
                  placeholder="Operator user"
                  className="px-2.5 py-2 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                />
                <input
                  type="text"
                  value={workerUser}
                  onChange={e => setWorkerUser(e.target.value)}
                  placeholder="Worker user"
                  className="px-2.5 py-2 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                />
                <input
                  type="text"
                  value={project}
                  onChange={e => setProject(e.target.value)}
                  placeholder="Project"
                  className="px-2.5 py-2 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                />
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={fingerprint}
                  onChange={e => setFingerprint(e.target.value)}
                  placeholder="Optional pre-pinned SHA-256 host key fingerprint (64 hex chars)"
                  className="flex-1 px-2.5 py-2 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                />
                <button
                  type="submit"
                  disabled={!host.trim()}
                  className="px-4 py-2 font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded disabled:opacity-40"
                >
                  Enroll Machine &amp; Generate Ed25519 Key
                </button>
              </div>
            </form>
          )}

          {sshSessions.length > 0 && (
            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2 text-xs">
              <div className="font-semibold flex items-center justify-between">
                <span>Active SSH PTY Sessions ({sshSessions.length})</span>
                <button onClick={loadSshSessions}><RefreshCw className="w-3.5 h-3.5" /></button>
              </div>
              {sshSessions.map(s => (
                <div key={s.sshSessionId} className="flex items-center justify-between font-mono text-[11px] py-1 border-t border-neutral-200 dark:border-neutral-800">
                  <span>{s.sshSessionId} · {s.resourceId} · {s.username} ({s.status})</span>
                  <button
                    onClick={async () => {
                      await apiAuthFetch(`/api/sef/infrastructure/pty/${encodeURIComponent(s.sshSessionId)}/close`, { method: 'POST' });
                      loadSshSessions();
                    }}
                    className="text-rose-600 hover:underline"
                  >
                    Close
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === 'terminal' && (
        <TerminalConsole
          backendStatus={backendStatus}
          executionTarget={executionTarget}
          canCreateSession={canCreateSession}
          canExecute={canExecute}
          activeSession={activeSession}
          sessions={sessions}
          onSelectSession={onSelectSession}
          onCreateSession={onCreateSession}
          onCloseSession={onCloseSession}
          onUpdateSessionState={onUpdateSessionState}
          onExecuteCommand={onExecuteCommand}
          isExecuting={isExecuting}
          onHandoffMode={onHandoffMode}
          onNavigateToProvisioning={() => setSubTab('cloud-run')}
        />
      )}

      {subTab === 'sessions' && (
        <SessionManagerPanel
          sessions={sessions}
          activeSession={activeSession}
          onSelectSession={id => {
            onSelectSession(id);
            setSubTab('terminal');
          }}
          onHandoffMode={async (_id, mode) => onHandoffMode(mode)}
          onSnapshotSession={onSnapshotSession}
          onCloseSession={onCloseSession}
          onCreateSession={onCreateSession}
          canExecute={canExecute}
        />
      )}

      {subTab === 'cloud-run' && (
        <CloudRunProvisioningPanel
          report={reconReport}
          currentWorkerUrl={workerUrl}
          onSaveWorkerUrl={onSaveWorkerUrl}
          isTestingUrl={isProbing}
          isAuthenticated={isAuthenticated}
          onFocusAuth={onFocusAuth}
          onContainerLaunched={() => {
            onRefreshStatus();
            onRefreshOverview();
          }}
          onNavigateToTerminal={() => setSubTab('terminal')}
        />
      )}

      {subTab === 'recon' && (
        <ReconnaissancePanel
          report={reconReport}
          onRefresh={onRefreshStatus}
          isRefreshing={isProbing}
        />
      )}

      {subTab === 'google-keys' && (
        <GoogleCredentialAuditorPanel
          isAuthenticated={isAuthenticated}
          onFocusAuth={onFocusAuth}
        />
      )}
    </div>
  );
};
