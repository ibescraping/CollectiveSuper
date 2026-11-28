import React, { useState, useEffect } from 'react';
import {
  Shield,
  Key,
  Cpu,
  Bot,
  GitBranch,
  Layers,
  Activity,
  Lock,
  CheckCircle,
  AlertCircle,
  RefreshCw,
  Play,
  Search
} from 'lucide-react';
import {
  AgentRuntimeRecord,
  AutonomyMode,
  AutonomyPermissions,
  CryptoIdentity,
  DurableMessageRecord,
  FactoryMission,
  MachineResource,
  MissionLease,
  ModelRegistryEntry,
  OtelTraceEvent,
  ProjectPassport
} from '../server/sef/types';

interface OverviewPayload {
  autonomy: AutonomyPermissions;
  machines: MachineResource[];
  identities: CryptoIdentity[];
  leases: MissionLease[];
  agents: AgentRuntimeRecord[];
  missions: FactoryMission[];
  models: ModelRegistryEntry[];
  recentMessages: DurableMessageRecord[];
  traces: OtelTraceEvent[];
  specialistRoles: string[];
}

export const SovereignFabricPanel: React.FC = () => {
  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [passport, setPassport] = useState<ProjectPassport | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Array<{ file: string; line: number; snippet: string }>>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [subTab, setSubTab] = useState<'governance' | 'infrastructure' | 'big5' | 'workforce' | 'intelligence' | 'models' | 'traces'>('governance');

  // Machine enrollment form state (GCE VM / Linux host)
  const [vmHost, setVmHost] = useState('');
  const [vmProject, setVmProject] = useState('operator-owned-gcp');
  const [vmOpUser, setVmOpUser] = useState('operator-admin');
  const [vmWorkerUser, setVmWorkerUser] = useState('sef-worker');

  const fetchAll = async () => {
    setIsLoading(true);
    try {
      const [ovRes, passRes] = await Promise.all([
        fetch('/api/sef/overview'),
        fetch('/api/sef/intelligence/passport')
      ]);
      if (ovRes.ok) setOverview(await ovRes.json());
      if (passRes.ok) setPassport(await passRes.json());
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchAll();
  }, []);

  const handleSetAutonomy = async (mode: AutonomyMode) => {
    const res = await fetch('/api/sef/autonomy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode })
    });
    if (res.ok) {
      setStatusMessage(`Autonomy mode updated to ${mode}. Security controls remain locked on.`);
      fetchAll();
    }
  };

  const handleEnrollMachine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vmHost.trim()) return;
    const res = await fetch('/api/sef/infrastructure/enroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        resourceId: `infra:gce-${Date.now().toString(36)}`,
        targetType: 'GCE_LINUX_VM',
        provider: 'google-compute-engine',
        project: vmProject,
        host: vmHost.trim(),
        operatorUsername: vmOpUser.trim() || 'operator-admin',
        workerUsername: vmWorkerUser.trim() || 'sef-worker'
      })
    });
    const data = await res.json();
    if (res.ok) {
      setStatusMessage(`Enrolled ${data.machine.resourceId} with Ed25519 key ${data.identityId}. Install publicKey into target authorized_keys and probe SSH.`);
      setVmHost('');
      fetchAll();
    } else {
      setStatusMessage(`Enrollment rejected: ${data.error}`);
    }
  };

  const handleProbeMachine = async (resourceId: string) => {
    const res = await fetch(`/api/sef/infrastructure/${encodeURIComponent(resourceId)}/probe`, { method: 'POST' });
    if (res.ok) {
      const m = await res.json();
      setStatusMessage(`Probe ${m.resourceId}: ${m.availability} (${m.healthHistory?.slice(-1)[0]?.detail || ''})`);
      fetchAll();
    }
  };

  const handleProbeModel = async (modelId: string) => {
    const res = await fetch(`/api/sef/models/${encodeURIComponent(modelId)}/probe`, { method: 'POST' });
    if (res.ok) {
      const m = await res.json();
      setStatusMessage(`Model ${m.modelId}: lifecycle=${m.lifecycleState}${m.lastError ? ` (${m.lastError})` : ''}`);
      fetchAll();
    }
  };

  const handleSendZeroTokenPing = async () => {
    const res = await fetch('/api/sef/big5/messages/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        senderId: 'operator:root-admin',
        recipientId: 'machine:control-plane',
        messageType: 'HEARTBEAT',
        capabilityAuthorization: '*',
        payload: { check: 'zero-llm-token-control-plane-ping', ts: new Date().toISOString() }
      })
    });
    if (res.ok) {
      setStatusMessage('Signed Ed25519 BIG5 envelope dispatched (llmTokensUsed: 0).');
      fetchAll();
    }
  };

  const handleSearchPassport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    const res = await fetch(`/api/sef/intelligence/search?q=${encodeURIComponent(searchQuery.trim())}`);
    if (res.ok) setSearchResults(await res.json());
  };

  const handleRunBoundedMultiAgentMission = async () => {
    setStatusMessage('Launching 3 independent OS agent processes in isolated git worktree...');
    const res = await fetch('/api/sef/factory/missions/run-multi-agent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'SEF Bounded Multi-Agent Verification Task',
        targetRelPath: 'src/generated-sef-check.mjs',
        proposedContent: 'export function verifyFabric(x) { return Number(x) * 2; }\nconsole.log("SEF_VERIFIED:", verifyFabric(21));\n',
        testScriptArgs: ['src/generated-sef-check.mjs']
      })
    });
    const data = await res.json();
    if (res.ok) {
      setStatusMessage(
        `Multi-agent mission ${data.mission.missionId} completed: Implement PID=${data.implementResult.pid}, QA PID=${data.testResult.pid}, Reviewer PID=${data.reviewResult.pid}. Release SHA-256=${data.releaseManifestSha256.slice(0, 16)}...`
      );
      fetchAll();
    } else {
      setStatusMessage(`Mission failed: ${data.error}`);
    }
  };

  const subTabs: Array<{ id: typeof subTab; label: string }> = [
    { id: 'governance', label: 'Autonomy & Security' },
    { id: 'infrastructure', label: 'Infrastructure & SSH' },
    { id: 'big5', label: 'BIG5 Identity & Bus' },
    { id: 'workforce', label: 'Workforce & Factory' },
    { id: 'intelligence', label: 'Project Passport' },
    { id: 'models', label: 'Models & Knowledge' },
    { id: 'traces', label: 'Observability' }
  ];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-neutral-800 dark:text-neutral-200" />
            <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              Sovereign Engineering Fabric (SEF) — BIG5 Control Plane
            </h2>
          </div>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            Cryptographic Ed25519 coordination, real OS worker processes, isolated git worktrees, AST Project Passport, and infrastructure control.
          </p>
        </div>

        <button
          onClick={fetchAll}
          disabled={isLoading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-neutral-900 hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-900 text-white rounded-lg disabled:opacity-50 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          <span>Sync Fabric</span>
        </button>
      </div>

      {statusMessage && (
        <div className="p-3 bg-neutral-100 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-lg text-xs text-neutral-800 dark:text-neutral-200 font-mono">
          {statusMessage}
        </div>
      )}

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1.5 border-b border-neutral-200 dark:border-neutral-800 pb-3">
        {subTabs.map(t => (
          <button
            key={t.id}
            onClick={() => setSubTab(t.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
              subTab === t.id
                ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'
                : 'bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:text-neutral-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* 1. Autonomy & Security Permissions Matrix */}
      {subTab === 'governance' && overview && (
        <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-800 dark:text-neutral-200 flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5" />
                Autonomy Mode & Explicit Permission Matrix
              </h3>
              <p className="text-xs text-neutral-500 mt-1">{overview.autonomy.description}</p>
            </div>
            <div className="flex items-center gap-1.5">
              {(['NORMAL', 'DEVELOPER', 'EXTREME_EXPERIMENTAL'] as AutonomyMode[]).map(mode => (
                <button
                  key={mode}
                  onClick={() => handleSetAutonomy(mode)}
                  className={`px-2.5 py-1.5 text-[11px] font-mono font-semibold rounded-lg border ${
                    overview.autonomy.mode === mode
                      ? 'bg-neutral-900 text-white border-neutral-900 dark:bg-neutral-100 dark:text-neutral-900'
                      : 'bg-neutral-50 dark:bg-neutral-800 border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            {[
              ['Inspect & Diagnose', overview.autonomy.canInspectAndDiagnose],
              ['Install Deps in Sandbox', overview.autonomy.canInstallDepsInSandbox],
              ['Edit Assigned Worktree', overview.autonomy.canEditAssignedWorkspace],
              ['Run Builds & Tests', overview.autonomy.canRunBuildsAndTests],
              ['Delegate Bounded Tasks', overview.autonomy.canDelegateBoundedTasks],
              ['Auto-Fix Ordinary Failures', overview.autonomy.canAutoFixOrdinaryTestFailures],
              ['Parallel Adversarial Review', overview.autonomy.canRunParallelAdversarialReview],
              ['Prod Approval Gate Active', overview.autonomy.requiresApprovalForProduction],
              ['Auth / Audit / Isolation Locked ON', overview.autonomy.securityControlsLockedOn]
            ].map(([label, enabled]) => (
              <div
                key={String(label)}
                className="flex items-center justify-between p-2.5 rounded bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800"
              >
                <span className="text-neutral-700 dark:text-neutral-300">{String(label)}</span>
                <span className={`font-mono font-semibold text-[11px] ${enabled ? 'text-emerald-600 dark:text-emerald-400' : 'text-neutral-400'}`}>
                  {enabled ? 'GRANTED' : 'DENIED'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 2. Sovereign Infrastructure Registry */}
      {subTab === 'infrastructure' && overview && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-800 dark:text-neutral-200">
              Enroll Operator-Owned GCE / Linux Machine (SSH + Ed25519)
            </h3>
            <form onSubmit={handleEnrollMachine} className="grid grid-cols-1 sm:grid-cols-5 gap-2">
              <input
                type="text"
                value={vmHost}
                onChange={e => setVmHost(e.target.value)}
                placeholder="Host / IP (e.g. 34.x.x.x)"
                className="px-2.5 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-lg"
              />
              <input
                type="text"
                value={vmProject}
                onChange={e => setVmProject(e.target.value)}
                placeholder="GCP Project"
                className="px-2.5 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-lg"
              />
              <input
                type="text"
                value={vmOpUser}
                onChange={e => setVmOpUser(e.target.value)}
                placeholder="Operator Admin User"
                className="px-2.5 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-lg"
              />
              <input
                type="text"
                value={vmWorkerUser}
                onChange={e => setVmWorkerUser(e.target.value)}
                placeholder="Restricted AI Worker User"
                className="px-2.5 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-lg"
              />
              <button
                type="submit"
                disabled={!vmHost.trim()}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-neutral-900 dark:bg-neutral-100 dark:text-neutral-900 rounded-lg disabled:opacity-40"
              >
                Enroll Machine
              </button>
            </form>
          </div>

          <div className="grid grid-cols-1 gap-3">
            {overview.machines.map(m => (
              <div key={m.resourceId} className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-mono font-semibold text-neutral-900 dark:text-neutral-100">
                    {m.resourceId} · [{m.targetType}]
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] text-neutral-500">
                      {m.availability} · {m.authStatus}
                    </span>
                    {m.sshEndpoint && (
                      <button
                        onClick={() => handleProbeMachine(m.resourceId)}
                        className="px-2 py-1 text-[11px] bg-neutral-100 dark:bg-neutral-800 rounded hover:bg-neutral-200"
                      >
                        Probe SSH
                      </button>
                    )}
                  </div>
                </div>
                <div className="text-neutral-500 font-mono text-[11px]">
                  Identity: {m.machineIdentityId} | OS: {m.operatingSystem} | vCPU: {m.cpuCores} | Notes: {m.networkCapabilities.notes}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3. BIG5 Identity & Durable Bus */}
      {subTab === 'big5' && overview && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 flex items-center justify-between">
            <div className="text-xs">
              <div className="font-semibold text-neutral-900 dark:text-neutral-100 flex items-center gap-1.5">
                <Key className="w-3.5 h-3.5" />
                Enrolled Ed25519 Identities ({overview.identities.length}) & Zero-Token Message Bus ({overview.recentMessages.length})
              </div>
              <div className="text-neutral-500 mt-0.5">
                All coordination envelopes use canonicalized SHA-256 + Ed25519 signatures and consume 0 LLM tokens.
              </div>
            </div>
            <button
              onClick={handleSendZeroTokenPing}
              className="px-3 py-1.5 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-lg"
            >
              Dispatch Signed Ping (0 LLM Tokens)
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-neutral-700 dark:text-neutral-300">
                Cryptographic Identities
              </h4>
              <div className="space-y-2 max-h-72 overflow-y-auto text-xs font-mono">
                {overview.identities.map(id => (
                  <div key={id.id} className="p-2 bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded">
                    <div className="flex justify-between">
                      <span className="font-semibold">{id.id}</span>
                      <span className={id.revoked ? 'text-rose-500' : 'text-emerald-600'}>
                        {id.revoked ? 'REVOKED' : id.algorithm}
                      </span>
                    </div>
                    <div className="text-[11px] text-neutral-500 truncate">
                      keyId={id.keyId} · sha256={id.publicKeyFingerprintSha256}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-neutral-700 dark:text-neutral-300">
                Durable Inbox / Outbox / DLQ
              </h4>
              <div className="space-y-2 max-h-72 overflow-y-auto text-xs font-mono">
                {overview.recentMessages.slice(0, 20).map(m => (
                  <div key={m.messageId} className="p-2 bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded">
                    <div className="flex justify-between">
                      <span>[{m.box.toUpperCase()}] {m.envelope.messageType}</span>
                      <span className="text-neutral-500">seq={m.envelope.sequence} · tokens={m.envelope.llmTokensUsed}</span>
                    </div>
                    <div className="text-[11px] text-neutral-500 truncate">
                      {m.envelope.senderId} → {m.envelope.recipientId}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 4. Workforce & Engineering Factory */}
      {subTab === 'workforce' && overview && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs">
              <div className="font-semibold text-neutral-900 dark:text-neutral-100 flex items-center gap-1.5">
                <Bot className="w-3.5 h-3.5" />
                Autonomous Workforce (12 Specialist Roles) & Git Worktree Factory
              </div>
              <div className="text-neutral-500 mt-0.5">
                Spawns genuine independent OS worker processes (implement, test, review) inside isolated git worktrees.
              </div>
            </div>
            <button
              onClick={handleRunBoundedMultiAgentMission}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-lg shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Run 3-Agent Worktree Mission</span>
            </button>
          </div>

          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-neutral-700 dark:text-neutral-300">
              Factory Missions ({overview.missions.length})
            </h4>
            {overview.missions.length === 0 ? (
              <div className="text-xs text-neutral-500 py-4">No factory missions executed yet.</div>
            ) : (
              <div className="space-y-2 text-xs font-mono">
                {overview.missions.slice().reverse().map(m => (
                  <div key={m.missionId} className="p-3 bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded space-y-1">
                    <div className="flex justify-between">
                      <span className="font-semibold">{m.title} ({m.missionId})</span>
                      <span className="text-emerald-600">{m.stage} · {m.appState}</span>
                    </div>
                    <div className="text-[11px] text-neutral-500">
                      Agents: {m.assignedAgents.join(', ')} | Manifest: {m.manifestSha256?.slice(0, 16)}... | Rollback: {m.rollbackRef?.slice(0, 12)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 5. AST Project Passport */}
      {subTab === 'intelligence' && passport && (
        <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs">
              <h3 className="font-semibold text-neutral-900 dark:text-neutral-100 flex items-center gap-1.5">
                <GitBranch className="w-3.5 h-3.5" />
                AST-Indexed Project Passport ({passport.sourceRevision})
              </h3>
              <p className="text-neutral-500 mt-0.5 font-mono">
                {passport.tsSymbols.length} TS/JS modules · {passport.apiRoutes.length} discovered HTTP routes · {passport.callGraphEdges.length} call-graph edges · {passport.tests.length} test suites
              </p>
            </div>
            <form onSubmit={handleSearchPassport} className="flex gap-2">
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search passport source..."
                className="px-2.5 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-lg"
              />
              <button type="submit" className="px-2.5 py-1.5 text-xs bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-lg flex items-center gap-1">
                <Search className="w-3 h-3" />
                <span>Search</span>
              </button>
            </form>
          </div>

          {searchResults.length > 0 && (
            <div className="space-y-1 max-h-48 overflow-y-auto p-3 bg-neutral-950 text-neutral-200 rounded-lg font-mono text-[11px]">
              {searchResults.map((r, i) => (
                <div key={i}>
                  <span className="text-emerald-400">{r.file}:{r.line}</span> {r.snippet}
                </div>
              ))}
            </div>
          )}

          <div className="space-y-1 max-h-64 overflow-y-auto text-xs font-mono">
            {passport.apiRoutes.slice(0, 30).map((r, i) => (
              <div key={i} className="flex justify-between py-1 border-b border-neutral-100 dark:border-neutral-800">
                <span><strong className="text-emerald-600">{r.method}</strong> {r.path}</span>
                <span className="text-neutral-500">{r.file}:{r.line}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 6. Models & Intelligence Exchange */}
      {subTab === 'models' && overview && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {overview.models.map(model => (
            <div key={model.modelId} className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-neutral-900 dark:text-neutral-100">{model.displayName}</span>
                <span className="font-mono text-[11px] uppercase font-semibold text-neutral-600 dark:text-neutral-300">
                  {model.lifecycleState}
                </span>
              </div>
              <div className="font-mono text-[11px] text-neutral-500">
                provider={model.provider} | ctx={model.contextWindow} | tools={String(model.supportsTools)}
              </div>
              {model.lastError && (
                <div className="text-[11px] text-amber-600 dark:text-amber-400 font-mono">{model.lastError}</div>
              )}
              <button
                onClick={() => handleProbeModel(model.modelId)}
                className="px-2.5 py-1 text-[11px] bg-neutral-100 dark:bg-neutral-800 rounded hover:bg-neutral-200"
              >
                Run Live Health Probe
              </button>
            </div>
          ))}
        </div>
      )}

      {/* 7. OpenTelemetry Observability */}
      {subTab === 'traces' && overview && (
        <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-800 dark:text-neutral-200 flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5" />
            OpenTelemetry-Compatible Attributed Event Stream ({overview.traces.length})
          </h3>
          <div className="space-y-1.5 max-h-96 overflow-y-auto text-[11px] font-mono">
            {overview.traces.map(ev => (
              <div key={ev.spanId} className="p-2 bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded">
                <div className="flex justify-between">
                  <span className="font-semibold">{ev.name} [{ev.status}]</span>
                  <span className="text-neutral-500">trace={ev.traceId.slice(0, 12)}</span>
                </div>
                <div className="text-neutral-500">
                  operator={ev.attribution.operator} | agent={ev.attribution.agent} | machine={ev.attribution.machine} | grant={ev.attribution.permissionGrant}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
