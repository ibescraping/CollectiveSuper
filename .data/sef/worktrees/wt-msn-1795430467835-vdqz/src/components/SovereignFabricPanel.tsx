import React, { useState, useEffect, useCallback } from 'react';
import {
  Shield,
  Key,
  Bot,
  GitBranch,
  Layers,
  Activity,
  Lock,
  RefreshCw,
  Play,
  Search,
  LogOut,
  Database
} from 'lucide-react';
import {
  AgentRuntimeRecord,
  AutonomyMode,
  AutonomyPermissions,
  CryptoIdentity,
  DurableMessageRecord,
  FactoryMission,
  KnowledgePackage,
  MachineResource,
  MissionLease,
  ModelRegistryEntry,
  OtelTraceEvent,
  PersistenceStatus,
  ProjectPassport
} from '../server/sef/types';
import { getOperatorToken, setOperatorToken } from '../utils/operatorSession';

interface OverviewPayload {
  persistenceStatus?: PersistenceStatus;
  autonomy: AutonomyPermissions;
  machines: MachineResource[];
  identities: CryptoIdentity[];
  leases: MissionLease[];
  agents: AgentRuntimeRecord[];
  missions: FactoryMission[];
  models: ModelRegistryEntry[];
  knowledgePackages?: KnowledgePackage[];
  recentMessages: DurableMessageRecord[];
  traces: OtelTraceEvent[];
  specialistRoles: string[];
}

interface AuthStatus {
  authenticated: boolean;
  claimRequired: boolean;
  envPasscodeConfigured: boolean;
}

export const SovereignFabricPanel: React.FC = () => {
  // Operator Bearer token is kept strictly in React/JS memory (never persisted to browser storage)
  const [bearerToken, setBearerTokenState] = useState<string | null>(() => getOperatorToken());
  const setBearerToken = useCallback((tok: string | null) => {
    setOperatorToken(tok);
    setBearerTokenState(tok);
  }, []);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);

  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [passport, setPassport] = useState<ProjectPassport | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Array<{ file: string; line: number; snippet: string }>>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [subTab, setSubTab] = useState<'governance' | 'infrastructure' | 'big5' | 'workforce' | 'intelligence' | 'models' | 'traces'>('governance');

  // Machine enrollment form state (GCE VM / Linux host)
  const [vmHost, setVmHost] = useState('');
  const [vmProject, setVmProject] = useState('operator-owned-gcp');
  const [vmOpUser, setVmOpUser] = useState('operator-admin');
  const [vmWorkerUser, setVmWorkerUser] = useState('sef-worker');
  const [vmHostFingerprint, setVmHostFingerprint] = useState('');

  const authFetch = useCallback(
    async (url: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers || {});
      if (bearerToken) {
        headers.set('Authorization', `Bearer ${bearerToken}`);
      }
      return fetch(url, { ...init, headers });
    },
    [bearerToken]
  );

  const checkAuthStatus = useCallback(async () => {
    const res = await fetch('/api/sef/auth/status', {
      headers: bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {}
    });
    if (res.ok) {
      const data = await res.json();
      setAuthStatus(data);
    }
  }, [bearerToken]);

  const fetchAll = useCallback(async () => {
    if (!bearerToken) return;
    setIsLoading(true);
    try {
      const [ovRes, passRes] = await Promise.all([
        authFetch('/api/sef/overview'),
        authFetch('/api/sef/intelligence/passport')
      ]);
      if (ovRes.status === 401) {
        setBearerToken(null);
        setAuthError('Session expired or invalid. Sign in again.');
        return;
      }
      if (ovRes.ok) setOverview(await ovRes.json());
      if (passRes.ok) setPassport(await passRes.json());
    } finally {
      setIsLoading(false);
    }
  }, [authFetch, bearerToken]);

  useEffect(() => {
    checkAuthStatus();
  }, [checkAuthStatus]);

  useEffect(() => {
    if (bearerToken) {
      fetchAll();
    }
  }, [bearerToken, fetchAll]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const endpoint = authStatus?.claimRequired ? '/api/sef/auth/claim' : '/api/sef/auth/login';
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: passcodeInput })
    });
    const data = await res.json();
    if (!res.ok) {
      setAuthError(data.error || 'Authentication failed.');
      return;
    }
    setBearerToken(data.token);
    setPasscodeInput('');
    setStatusMessage(
      authStatus?.claimRequired
        ? 'Operator passcode claimed securely (scrypt) and signed in with Bearer token.'
        : 'Authenticated with operator Bearer token.'
    );
    checkAuthStatus();
  };

  const handleSignOut = () => {
    setBearerToken(null);
    setOverview(null);
    setPassport(null);
    setStatusMessage('Signed out of operator control plane.');
    checkAuthStatus();
  };

  const handleSetAutonomy = async (mode: AutonomyMode) => {
    const res = await authFetch('/api/sef/autonomy', {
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
    const res = await authFetch('/api/sef/infrastructure/enroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        resourceId: `infra:gce-${Date.now().toString(36)}`,
        targetType: 'GCE_LINUX_VM',
        provider: 'google-compute-engine',
        project: vmProject,
        host: vmHost.trim(),
        operatorUsername: vmOpUser.trim() || 'operator-admin',
        workerUsername: vmWorkerUser.trim() || 'sef-worker',
        expectedHostFingerprintSha256: vmHostFingerprint.trim() || undefined
      })
    });
    const data = await res.json();
    if (res.ok) {
      setStatusMessage(`Enrolled ${data.machine.resourceId} with Ed25519 key ${data.identityId}.`);
      setVmHost('');
      setVmHostFingerprint('');
      fetchAll();
    } else {
      setStatusMessage(`Enrollment rejected: ${data.error}`);
    }
  };

  const handleProbeMachine = async (resourceId: string) => {
    const res = await authFetch(`/api/sef/infrastructure/${encodeURIComponent(resourceId)}/probe`, { method: 'POST' });
    if (res.ok) {
      const m = await res.json();
      setStatusMessage(`Probe ${m.resourceId}: ${m.availability} (${m.healthHistory?.slice(-1)[0]?.detail || ''})`);
      fetchAll();
    }
  };

  const handleRotateIdentityKey = async (identityId: string) => {
    const res = await authFetch(`/api/sef/big5/identities/${encodeURIComponent(identityId)}/rotate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Operator UI rotation' })
    });
    const data = await res.json();
    if (res.ok) {
      setStatusMessage(`Rotated Ed25519 key for ${identityId}: retired ${data.retiredKeyId} -> active ${data.identity.keyId}`);
      fetchAll();
    } else {
      setStatusMessage(`Key rotation failed: ${data.error}`);
    }
  };

  const handleProbeModel = async (modelId: string) => {
    const res = await authFetch(`/api/sef/models/${encodeURIComponent(modelId)}/probe`, { method: 'POST' });
    if (res.ok) {
      const m = await res.json();
      setStatusMessage(`Model ${m.modelId}: lifecycle=${m.lifecycleState}${m.lastError ? ` (${m.lastError})` : ''}`);
      fetchAll();
    }
  };

  const handleSendZeroTokenPing = async () => {
    const res = await authFetch('/api/sef/big5/messages/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recipientId: 'machine:control-plane',
        messageType: 'HEARTBEAT',
        capabilityAuthorization: '*',
        payload: { check: 'zero-llm-token-control-plane-ping', ts: new Date().toISOString() }
      })
    });
    const data = await res.json();
    if (res.ok) {
      setStatusMessage(`Authenticated signed Ed25519 BIG5 envelope dispatched (sender=${data.record?.envelope?.senderId}, llmTokensUsed: 0).`);
      fetchAll();
    } else {
      setStatusMessage(`BIG5 dispatch rejected: ${data.error}`);
    }
  };

  const handleSearchPassport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    const res = await authFetch(`/api/sef/intelligence/search?q=${encodeURIComponent(searchQuery.trim())}`);
    if (res.ok) setSearchResults(await res.json());
  };

  const handleRunBoundedMultiAgentMission = async () => {
    setStatusMessage('Launching 3 authenticated independent OS agent processes in isolated git worktree...');
    const res = await authFetch('/api/sef/factory/missions/run-multi-agent', {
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
        `Multi-agent mission ${data.mission.missionId} completed: Implement PID=${data.implementResult.pid}, QA PID=${data.testResult.pid}, Reviewer PID=${data.reviewResult.pid}.`
      );
      fetchAll();
    } else {
      setStatusMessage(`Mission failed: ${data.error}`);
    }
  };

  if (!bearerToken) {
    return (
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-6 max-w-lg mx-auto space-y-4">
        <div className="flex items-center gap-2">
          <Lock className="w-4 h-4 text-neutral-900 dark:text-neutral-100" />
          <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
            {authStatus?.claimRequired ? 'Claim Operator Administrator Passcode' : 'Sign In to SEF Control Plane'}
          </h2>
        </div>
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          {authStatus?.claimRequired
            ? 'First-run setup: set an operator passcode (8+ characters) stored as a salted scrypt hash on the server to unlock privileged control-plane endpoints.'
            : 'All privileged BIG5, SSH infrastructure, workforce, and persistence endpoints require a server-verified Bearer token.'}
        </p>
        {authError && (
          <div className="p-2.5 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 rounded text-xs text-rose-700 dark:text-rose-300 font-mono">
            {authError}
          </div>
        )}
        <form onSubmit={handleAuthSubmit} className="space-y-3">
          <input
            type="password"
            value={passcodeInput}
            onChange={e => setPasscodeInput(e.target.value)}
            placeholder={authStatus?.claimRequired ? 'Choose operator passcode (min 8 chars)' : 'Enter operator passcode'}
            className="w-full px-3 py-2 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-lg"
          />
          <button
            type="submit"
            disabled={passcodeInput.trim().length < (authStatus?.claimRequired ? 8 : 1)}
            className="w-full px-3 py-2 text-xs font-semibold text-white bg-neutral-900 hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-900 rounded-lg disabled:opacity-40"
          >
            {authStatus?.claimRequired ? 'Claim Passcode & Issue Bearer Token' : 'Authenticate Operator'}
          </button>
        </form>
      </div>
    );
  }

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
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-neutral-800 dark:text-neutral-200" />
            <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              Sovereign Engineering Fabric (SEF) — Authenticated BIG5 Control Plane
            </h2>
          </div>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            SQLite WAL persistence · AES-256-GCM key vault · Strict host-key pinning · Authenticated OS workers
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={fetchAll}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-neutral-900 hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-900 text-white rounded-lg disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Sync Fabric</span>
          </button>
          <button
            onClick={handleSignOut}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 rounded-lg hover:bg-neutral-200"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Lock</span>
          </button>
        </div>
      </div>

      {overview?.persistenceStatus && (
        <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
          <span className="flex items-center gap-1.5 text-neutral-700 dark:text-neutral-300">
            <Database className="w-3.5 h-3.5" />
            Store: {overview.persistenceStatus.backend} ({overview.persistenceStatus.walMode}) · v{overview.persistenceStatus.schemaVersion} · Keys: {overview.persistenceStatus.privateKeyEncryption}
          </span>
          <span className="text-neutral-500">
            Multi-instance shared DB: {overview.persistenceStatus.multiInstanceSharedStorageReady ? 'READY' : 'LOCAL_CONTROLLER_ONLY'}
          </span>
        </div>
      )}

      {statusMessage && (
        <div className="p-3 bg-neutral-100 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-lg text-xs text-neutral-800 dark:text-neutral-200 font-mono">
          {statusMessage}
        </div>
      )}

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

      {subTab === 'infrastructure' && overview && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-800 dark:text-neutral-200">
              Enroll Operator-Owned GCE / Linux Machine (Strict Pinned Host Key + Ed25519)
            </h3>
            <form onSubmit={handleEnrollMachine} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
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
                value={vmHostFingerprint}
                onChange={e => setVmHostFingerprint(e.target.value)}
                placeholder="Pinned Host Key SHA-256 (64 hex)"
                className="px-2.5 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-lg font-mono"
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

      {subTab === 'big5' && overview && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 flex items-center justify-between">
            <div className="text-xs">
              <div className="font-semibold text-neutral-900 dark:text-neutral-100 flex items-center gap-1.5">
                <Key className="w-3.5 h-3.5" />
                Enrolled Ed25519 Identities ({overview.identities.length}) & Zero-Token Message Bus ({overview.recentMessages.length})
              </div>
              <div className="text-neutral-500 mt-0.5">
                Authenticated principal-bound envelopes using canonicalized SHA-256 + Ed25519 signatures (0 LLM tokens).
              </div>
            </div>
            <button
              onClick={handleSendZeroTokenPing}
              className="px-3 py-1.5 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-lg"
            >
              Dispatch Authenticated Ping (0 LLM Tokens)
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-neutral-700 dark:text-neutral-300">
                Cryptographic Identities
              </h4>
              <div className="space-y-2 max-h-72 overflow-y-auto text-xs font-mono">
                {overview.identities.map(id => (
                  <div key={id.id} className="p-2 bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded space-y-1">
                    <div className="flex justify-between items-center">
                      <span className="font-semibold">{id.id}</span>
                      <div className="flex items-center gap-2">
                        {!id.revoked && (
                          <button
                            onClick={() => handleRotateIdentityKey(id.id)}
                            className="px-1.5 py-0.5 text-[10px] bg-neutral-200 dark:bg-neutral-800 rounded hover:bg-neutral-300"
                          >
                            Rotate Key
                          </button>
                        )}
                        <span className={id.revoked ? 'text-rose-500' : 'text-emerald-600'}>
                          {id.revoked ? 'REVOKED' : id.algorithm}
                        </span>
                      </div>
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

      {subTab === 'workforce' && overview && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs">
              <div className="font-semibold text-neutral-900 dark:text-neutral-100 flex items-center gap-1.5">
                <Bot className="w-3.5 h-3.5" />
                Autonomous Workforce (12 Specialist Roles) & Git Worktree Factory
              </div>
              <div className="text-neutral-500 mt-0.5">
                Spawns authenticated independent OS worker processes (implement, test, review) inside isolated git worktrees.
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

      {subTab === 'models' && overview && (
        <div className="space-y-4">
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
                  provider={model.provider} | ctx={model.contextWindow} | tools={String(model.supportsTools)} | $/1M={model.costPer1MTokensUsd ?? 'N/A'}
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

          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2 text-xs">
            <h4 className="font-semibold uppercase tracking-wider text-neutral-700 dark:text-neutral-300">
              Verified Knowledge Exchange ({overview.knowledgePackages?.length || 0})
            </h4>
            <div className="space-y-1.5 font-mono text-[11px]">
              {(overview.knowledgePackages || []).map(k => (
                <div key={k.packageId} className="p-2 bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded flex justify-between">
                  <span>{k.title} v{k.version} ({k.license}) · {k.verificationStatus}</span>
                  <span className="text-neutral-500">sha256={k.contentSha256.slice(0, 14)}...</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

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
