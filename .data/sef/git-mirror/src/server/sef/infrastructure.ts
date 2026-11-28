import os from 'os';
import net from 'net';
import crypto from 'crypto';
import { Client as SshClient, ClientChannel } from 'ssh2';
import {
  AutonomyMode,
  AutonomyPermissions,
  MachineResource
} from './types.ts';
import { loadPrivateKeyPem, readJsonStore, writeJsonStore } from './persistence.ts';
import { enrollIdentity, ensureDefaultControlPlaneIdentities, revokeIdentity } from './big5.ts';
import { recordOtelEvent } from './observability.ts';
import { findSandboxExecutable, detectExecutionTarget, getConfiguredWorkerUrl } from '../sandboxAdapter.ts';

const MACHINES_FILE = 'machines.json';
const AUTONOMY_FILE = 'autonomy-mode.json';
const PRIVILEGE_LOG_FILE = 'privilege-audit.json';
const PRIVILEGE_GRANTS_FILE = 'privilege-grants.json';

interface PrivilegeEscalationGrant {
  grantId: string;
  resourceId: string;
  commandPattern: string;
  grantedBy: string;
  expiresAt: string;
  revoked: boolean;
}

interface ActiveSshPtySession {
  sshSessionId: string;
  resourceId: string;
  username: string;
  accountType: 'operator-admin' | 'restricted-worker';
  client: SshClient;
  channel: ClientChannel | null;
  connectedAt: string;
  status: 'CONNECTED' | 'CLOSED';
  scrollback: string[];
}

const activeSshSessions = new Map<string, ActiveSshPtySession>();

export function getAutonomyPermissions(mode: AutonomyMode): AutonomyPermissions {
  if (mode === 'NORMAL') {
    return {
      mode: 'NORMAL',
      canInspectAndDiagnose: true,
      canInstallDepsInSandbox: false,
      canEditAssignedWorkspace: false,
      canRunBuildsAndTests: true,
      canDelegateBoundedTasks: false,
      canAutoFixOrdinaryTestFailures: false,
      canRunParallelAdversarialReview: false,
      requiresApprovalForProduction: true,
      requiresApprovalForPrivilegeEscalation: true,
      securityControlsLockedOn: true,
      description: 'Conservative operation: explicit operator approval required for consequential workspace edits, dependency installs, and production actions.'
    };
  }
  if (mode === 'DEVELOPER') {
    return {
      mode: 'DEVELOPER',
      canInspectAndDiagnose: true,
      canInstallDepsInSandbox: true,
      canEditAssignedWorkspace: true,
      canRunBuildsAndTests: true,
      canDelegateBoundedTasks: true,
      canAutoFixOrdinaryTestFailures: true,
      canRunParallelAdversarialReview: false,
      requiresApprovalForProduction: true,
      requiresApprovalForPrivilegeEscalation: true,
      securityControlsLockedOn: true,
      description: 'High autonomy inside assigned isolated workspaces: edit files, install approved deps, run builds/tests, delegate bounded tasks, and auto-fix ordinary test failures.'
    };
  }
  return {
    mode: 'EXTREME_EXPERIMENTAL',
    canInspectAndDiagnose: true,
    canInstallDepsInSandbox: true,
    canEditAssignedWorkspace: true,
    canRunBuildsAndTests: true,
    canDelegateBoundedTasks: true,
    canAutoFixOrdinaryTestFailures: true,
    canRunParallelAdversarialReview: true,
    requiresApprovalForProduction: true,
    requiresApprovalForPrivilegeEscalation: true,
    securityControlsLockedOn: true,
    description: 'Maximum experimental autonomy within declared budgets/boundaries: parallel worktrees, adversarial review, aggressive testing, and automated recovery—with auth, audit, revocation, and prod approvals strictly locked on.'
  };
}

export function getCurrentAutonomyMode(): AutonomyPermissions {
  const saved = readJsonStore<{ mode: AutonomyMode }>(AUTONOMY_FILE, { mode: 'NORMAL' });
  return getAutonomyPermissions(saved.mode || 'NORMAL');
}

export function setCurrentAutonomyMode(mode: AutonomyMode, operator: string = 'operator:root-admin'): AutonomyPermissions {
  writeJsonStore(AUTONOMY_FILE, { mode, updatedAt: new Date().toISOString(), updatedBy: operator });
  const perms = getAutonomyPermissions(mode);
  recordOtelEvent({
    name: 'sef.autonomy_mode.changed',
    attribution: {
      operator,
      agent: 'none',
      machine: 'machine:control-plane',
      runtimeIncarnation: `inc-${process.pid}`,
      mission: 'governance',
      workspace: process.cwd(),
      permissionGrant: `AUTONOMY_${mode}`
    },
    attributes: { mode, securityControlsLockedOn: true }
  });
  return perms;
}

export function listInfrastructureResources(): MachineResource[] {
  ensureDefaultControlPlaneIdentities();
  const saved = readJsonStore<MachineResource[]>(MACHINES_FILE, []);
  const sandboxCheck = findSandboxExecutable();
  const target = detectExecutionTarget(sandboxCheck.isExecutable);
  const now = new Date().toISOString();

  const cpuCount = os.cpus()?.length || 2;
  const totalMem = os.totalmem ? os.totalmem() : 0;
  const freeMem = os.freemem ? os.freemem() : 0;
  const load1m = os.loadavg ? os.loadavg()[0] || 0 : 0;

  const builtIns: MachineResource[] = [
    {
      resourceId: 'infra:aistudio-dev-container',
      targetType: 'AI_STUDIO_DEV',
      provider: 'google-ai-studio',
      project: process.env.K_SERVICE || 'ai-studio-preview',
      machineIdentityId: 'machine:control-plane',
      runtimeIncarnationId: `inc-${process.pid}`,
      operatingSystem: `${os.type()} ${os.release()} (${os.arch()})`,
      availability: target.executionTarget === 'AI_STUDIO_DEV_CONTAINER' ? 'ONLINE' : 'OFFLINE',
      cpuCores: cpuCount,
      memoryBytes: totalMem,
      storageBytes: 0,
      networkCapabilities: {
        egressDefaultBlocked: true,
        sshPortReachable: false,
        websocketSupported: true,
        notes: 'Diagnostics & development UI container only. Root elevation on platform host is prohibited.'
      },
      authStatus: 'ENROLLED_VERIFIED',
      adminCapable: false,
      assignedWorkloads: ['control-plane-ui', 'ast-indexer', 'unit-security-tests'],
      healthHistory: [
        {
          timestamp: now,
          state: 'HEALTHY',
          detail: `Node ${process.version}, load1m=${load1m.toFixed(2)}`
        }
      ],
      costAndUsage: {
        estimatedHourlyUsd: 0,
        cpuLoad1m: load1m,
        memoryUsedBytes: Math.max(0, totalMem - freeMem),
        source: 'os.totalmem/os.freemem/os.loadavg'
      },
      enrolledAt: now
    },
    (() => {
      const workerUrl = getConfiguredWorkerUrl();
      const isOnline = Boolean(sandboxCheck.isExecutable || workerUrl);
      return {
        resourceId: 'infra:cloud-run-sandbox',
        targetType: 'CLOUD_RUN_SANDBOX' as const,
        provider: 'google-cloud-run-gen2',
        project: process.env.GOOGLE_CLOUD_PROJECT || (workerUrl ? 'managed-sandbox-worker' : 'unconfigured'),
        machineIdentityId: 'machine:cloud-run-sandbox',
        runtimeIncarnationId: isOnline ? `cr-${process.pid}` : 'unprovisioned',
        operatingSystem: 'Linux (Cloud Run Gen2 Sandbox)',
        availability: isOnline ? ('ONLINE' as const) : ('PROVISIONING_REQUIRED' as const),
        cpuCores: 2,
        memoryBytes: 4 * 1024 * 1024 * 1024,
        storageBytes: 0,
        networkCapabilities: {
          egressDefaultBlocked: true,
          sshPortReachable: false,
          websocketSupported: true,
          notes: workerUrl
            ? `Managed Cloud Run Sandbox worker container active at ${workerUrl}.`
            : sandboxCheck.isExecutable
              ? `Sandbox CLI ready at ${sandboxCheck.path}`
              : 'Requires Cloud Run Gen2 deployment or 1-click container launch.'
        },
        authStatus: isOnline ? ('ENROLLED_VERIFIED' as const) : ('UNAUTHENTICATED' as const),
        adminCapable: false,
        assignedWorkloads: isOnline ? ['isolated-sandbox-shells', 'worker-exec'] : [],
        healthHistory: [
          {
            timestamp: now,
            state: isOnline ? 'HEALTHY' : 'UNREACHABLE',
            detail: workerUrl
              ? `Worker container active at ${workerUrl}`
              : sandboxCheck.isExecutable
                ? 'Documented sandbox CLI verified'
                : 'Sandbox worker unlaunched; 1-click automated launch available.'
          }
        ],
        costAndUsage: {
          estimatedHourlyUsd: null,
          cpuLoad1m: 0,
          memoryUsedBytes: workerUrl ? 128 * 1024 * 1024 : 0,
          source: 'Cloud Run Gen2 spec'
        },
        enrolledAt: now
      };
    })()
  ];

  const customMachines = saved.filter(
    m => m.resourceId !== 'infra:aistudio-dev-container' && m.resourceId !== 'infra:cloud-run-sandbox'
  );
  const combined = [...builtIns, ...customMachines];
  writeJsonStore(MACHINES_FILE, combined);
  return combined;
}

/**
 * Enroll an operator-owned GCE Linux VM or remote Linux machine with cryptographic Ed25519 identity.
 * Supports explicit pre-pinned SHA-256 host key fingerprint, OS Login, and IAP tunnel configuration.
 */
export function enrollOwnedLinuxMachine(params: {
  resourceId: string;
  targetType: 'GCE_LINUX_VM' | 'ENROLLED_LINUX_HOST';
  provider: string;
  project: string;
  host: string;
  port?: number;
  operatorUsername: string;
  workerUsername: string;
  expectedHostFingerprintSha256?: string;
  osLogin?: {
    enabled: boolean;
    gcpProject?: string;
    gcpZone?: string;
    instanceName?: string;
    iapTunnelRequired?: boolean;
  };
  operatingSystem?: string;
  cpuCores?: number;
  memoryBytes?: number;
  storageBytes?: number;
  actor?: string;
}): { ok: true; machine: MachineResource; identityId: string; publicKeyPem: string } | { ok: false; error: string } {
  const identityId = `machine:${params.resourceId.replace(/^infra:/, '')}`;
  const runtimeIncarnationId = `inc-${Date.now().toString(36)}`;

  const normalizedFp = params.expectedHostFingerprintSha256?.trim().toLowerCase() || undefined;
  if (normalizedFp && !/^[0-9a-f]{64}$/.test(normalizedFp)) {
    return { ok: false, error: 'expectedHostFingerprintSha256 must be a 64-char hex SHA-256 digest.' };
  }

  const enrolled = enrollIdentity({
    id: identityId,
    kind: 'machine',
    label: `${params.targetType} (${params.host})`,
    machineIdentityId: identityId,
    runtimeIncarnationId,
    capabilities: ['SSH_PTY', 'WORKLOAD_EXECUTION', 'ARTIFACT_TRANSFER'],
    actor: params.actor || 'operator:root-admin'
  });

  if (!enrolled.ok) {
    return { ok: false, error: enrolled.error };
  }

  const machines = listInfrastructureResources();
  const now = new Date().toISOString();
  const machine: MachineResource = {
    resourceId: params.resourceId,
    targetType: params.targetType,
    provider: params.provider,
    project: params.project,
    machineIdentityId: identityId,
    runtimeIncarnationId,
    operatingSystem: params.operatingSystem || 'Debian/Ubuntu Linux (x86_64)',
    availability: 'PROVISIONING_REQUIRED',
    cpuCores: params.cpuCores || 4,
    memoryBytes: params.memoryBytes || 8 * 1024 * 1024 * 1024,
    storageBytes: params.storageBytes || 100 * 1024 * 1024 * 1024,
    networkCapabilities: {
      egressDefaultBlocked: false,
      sshPortReachable: false,
      websocketSupported: true,
      notes: `Operator (${params.operatorUsername}) & Restricted Worker (${params.workerUsername}) accounts separated. Host-key verification: ${normalizedFp ? 'PINNED' : 'AWAITING_EXPLICIT_PIN'}.`
    },
    authStatus: normalizedFp ? 'ENROLLED_VERIFIED' : 'KEY_ENROLLED_PENDING_HOST',
    adminCapable: true,
    assignedWorkloads: [],
    healthHistory: [
      {
        timestamp: now,
        state: 'UNKNOWN',
        detail: normalizedFp
          ? `Enrolled Ed25519 key ${enrolled.identity.keyId} with pinned host SHA-256 fingerprint.`
          : `Enrolled Ed25519 key ${enrolled.identity.keyId}; pin verified SSH host SHA-256 fingerprint before connecting (blind first-connect trust disabled).`
      }
    ],
    costAndUsage: {
      estimatedHourlyUsd: null,
      cpuLoad1m: 0,
      memoryUsedBytes: 0,
      source: 'Pending live SSH probe'
    },
    sshEndpoint: {
      host: params.host,
      port: params.port || 22,
      operatorUsername: params.operatorUsername,
      workerUsername: params.workerUsername,
      keyId: enrolled.identity.keyId,
      hostFingerprintSha256: normalizedFp,
      hostKeyVerifiedBy: normalizedFp ? (params.actor || 'operator:root-admin') : undefined,
      hostKeyVerifiedAt: normalizedFp ? now : undefined,
      osLogin: params.osLogin
    },
    enrolledAt: now,
    revokedAt: null
  };

  const idx = machines.findIndex(m => m.resourceId === params.resourceId);
  if (idx >= 0) machines[idx] = machine;
  else machines.push(machine);
  writeJsonStore(MACHINES_FILE, machines);

  return { ok: true, machine, identityId, publicKeyPem: enrolled.identity.publicKeyPem };
}

/**
 * Explicitly pin a verified SSH host public key SHA-256 fingerprint provided out-of-band by the operator.
 */
export function pinMachineHostFingerprint(
  resourceId: string,
  hostFingerprintSha256: string,
  actor: string = 'operator:root-admin'
): { ok: true; machine: MachineResource } | { ok: false; error: string } {
  const fp = hostFingerprintSha256.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(fp)) {
    return { ok: false, error: 'hostFingerprintSha256 must be a valid 64-hex SHA-256 digest.' };
  }

  const machines = listInfrastructureResources();
  const idx = machines.findIndex(m => m.resourceId === resourceId);
  if (idx === -1 || !machines[idx].sshEndpoint) {
    return { ok: false, error: 'SSH-capable machine resource not found.' };
  }
  const now = new Date().toISOString();
  machines[idx].sshEndpoint!.hostFingerprintSha256 = fp;
  machines[idx].sshEndpoint!.hostKeyVerifiedBy = actor;
  machines[idx].sshEndpoint!.hostKeyVerifiedAt = now;
  machines[idx].authStatus = 'ENROLLED_VERIFIED';
  machines[idx].healthHistory.push({
    timestamp: now,
    state: 'UNKNOWN',
    detail: `Operator ${actor} pinned host key fingerprint ${fp.slice(0, 16)}...`
  });
  writeJsonStore(MACHINES_FILE, machines);
  return { ok: true, machine: machines[idx] };
}

export function revokeOwnedMachine(resourceId: string, reason: string, actor: string = 'operator:root-admin'): { ok: boolean; error?: string } {
  const machines = listInfrastructureResources();
  const idx = machines.findIndex(m => m.resourceId === resourceId);
  if (idx === -1) return { ok: false, error: 'Machine resource not found.' };

  machines[idx].availability = 'REVOKED';
  machines[idx].authStatus = 'REVOKED';
  machines[idx].revokedAt = new Date().toISOString();
  machines[idx].healthHistory.push({
    timestamp: new Date().toISOString(),
    state: 'REVOKED',
    detail: `Revoked by ${actor}: ${reason}`
  });
  writeJsonStore(MACHINES_FILE, machines);

  revokeIdentity(machines[idx].machineIdentityId, reason, actor);
  for (const [sid, sess] of activeSshSessions.entries()) {
    if (sess.resourceId === resourceId) {
      try {
        sess.channel?.close();
        sess.client.end();
      } catch {
        // ignore
      }
      sess.status = 'CLOSED';
      activeSshSessions.delete(sid);
    }
  }
  return { ok: true };
}

export async function probeMachineHealth(resourceId: string): Promise<MachineResource> {
  const machines = listInfrastructureResources();
  const idx = machines.findIndex(m => m.resourceId === resourceId);
  if (idx === -1) throw new Error(`Machine not found: ${resourceId}`);
  const machine = machines[idx];
  const now = new Date().toISOString();

  if (machine.availability === 'REVOKED') return machine;
  if (machine.targetType === 'AI_STUDIO_DEV' || machine.targetType === 'CLOUD_RUN_SANDBOX') return machine;

  if (!machine.sshEndpoint) {
    machine.availability = 'PROVISIONING_REQUIRED';
    machine.healthHistory.push({ timestamp: now, state: 'UNREACHABLE', detail: 'No SSH endpoint configured.' });
    writeJsonStore(MACHINES_FILE, machines);
    return machine;
  }

  const { host, port } = machine.sshEndpoint;
  const tcpCheck = await new Promise<{ reachable: boolean; banner?: string; error?: string }>((resolve) => {
    const socket = net.createConnection({ host, port, timeout: 3000 });
    let banner = '';
    socket.on('data', chunk => {
      banner += chunk.toString('utf8').trim();
      socket.destroy();
      resolve({ reachable: true, banner });
    });
    socket.on('connect', () => {
      setTimeout(() => {
        socket.destroy();
        resolve({ reachable: true, banner: banner || 'TCP connected' });
      }, 600);
    });
    socket.on('timeout', () => {
      socket.destroy();
      resolve({ reachable: false, error: `TCP connection timed out to ${host}:${port}` });
    });
    socket.on('error', err => {
      socket.destroy();
      resolve({ reachable: false, error: err.message });
    });
  });

  machine.networkCapabilities.sshPortReachable = tcpCheck.reachable;
  machine.availability = tcpCheck.reachable ? 'ONLINE' : 'OFFLINE';
  machine.healthHistory.push({
    timestamp: now,
    state: tcpCheck.reachable ? 'HEALTHY' : 'UNREACHABLE',
    detail: tcpCheck.reachable
      ? `SSH port ${port} reachable (${tcpCheck.banner})`
      : `SSH unreachable: ${tcpCheck.error}`
  });
  if (machine.healthHistory.length > 50) {
    machine.healthHistory = machine.healthHistory.slice(-50);
  }
  writeJsonStore(MACHINES_FILE, machines);
  return machine;
}

export function issuePrivilegeEscalationGrant(params: {
  resourceId: string;
  commandPattern: string;
  grantedBy: string;
  ttlSeconds?: number;
}): PrivilegeEscalationGrant {
  const grants = readJsonStore<PrivilegeEscalationGrant[]>(PRIVILEGE_GRANTS_FILE, []);
  const grant: PrivilegeEscalationGrant = {
    grantId: `priv-${crypto.randomUUID().slice(0, 10)}`,
    resourceId: params.resourceId,
    commandPattern: params.commandPattern,
    grantedBy: params.grantedBy,
    expiresAt: new Date(Date.now() + (params.ttlSeconds || 300) * 1000).toISOString(),
    revoked: false
  };
  grants.push(grant);
  writeJsonStore(PRIVILEGE_GRANTS_FILE, grants.slice(-200));
  return grant;
}

function validatePrivilegeGrant(resourceId: string, grantId: string | undefined, command: string): boolean {
  if (!grantId) return false;
  const grants = readJsonStore<PrivilegeEscalationGrant[]>(PRIVILEGE_GRANTS_FILE, []);
  const grant = grants.find(g => g.grantId === grantId && g.resourceId === resourceId && !g.revoked);
  if (!grant) return false;
  if (Date.parse(grant.expiresAt) <= Date.now()) return false;
  return command.includes(grant.commandPattern) || grant.commandPattern === '*';
}

/**
 * Execute an authorized command over real SSH2 on an operator-owned Linux host.
 * Refuses unpinned host keys (NO blind TOFU) and refuses restricted-worker privilege escalation without a valid verified grant.
 */
export async function executeRemoteSshCommand(params: {
  resourceId: string;
  accountType: 'operator-admin' | 'restricted-worker';
  command: string;
  privilegeEscalationGrantId?: string;
  actor: string;
}): Promise<{ ok: true; stdout: string; stderr: string; exitCode: number } | { ok: false; code: string; error: string }> {
  const machines = listInfrastructureResources();
  const machine = machines.find(m => m.resourceId === params.resourceId);
  if (!machine) return { ok: false, code: 'MACHINE_NOT_FOUND', error: 'Machine resource not found.' };
  if (machine.availability === 'REVOKED' || machine.authStatus === 'REVOKED') {
    return { ok: false, code: 'MACHINE_REVOKED', error: 'Machine identity has been revoked.' };
  }
  if (!machine.sshEndpoint) {
    return {
      ok: false,
      code: 'PLATFORM_HOST_PROHIBITED',
      error: 'SSH execution is only permitted on explicitly enrolled operator-owned Linux hosts, never platform containers.'
    };
  }

  // Strict non-TOFU guard: host fingerprint must be pinned explicitly before SSH handshake
  if (!machine.sshEndpoint.hostFingerprintSha256) {
    return {
      ok: false,
      code: 'HOST_KEY_UNVERIFIED',
      error: 'SSH host public key fingerprint is not pinned. Supply and pin hostFingerprintSha256 before connecting (blind TOFU prohibited).'
    };
  }

  // Enforce privilege boundary: restricted worker accounts cannot escalate root/system privileges without a verified operator grant
  const requestsPrivilegeEscalation = /\bsudo\b|\bsu\b|\bdoas\b|\bpkexec\b|\bchmod\s+[0-7]*[4267]77\b|\bchown\s+root\b|\busermod\b|\/etc\/sudoers/i.test(
    params.command
  );
  if (requestsPrivilegeEscalation && params.accountType === 'restricted-worker') {
    const validGrant = validatePrivilegeGrant(params.resourceId, params.privilegeEscalationGrantId, params.command);
    if (!validGrant) {
      return {
        ok: false,
        code: 'PRIVILEGE_ESCALATION_DENIED',
        error: 'Restricted AI worker accounts do not have automatic root/system privileges. A valid verified operator grant is required.'
      };
    }
  }

  const privateKey = loadPrivateKeyPem(machine.sshEndpoint.keyId);
  if (!privateKey) {
    return { ok: false, code: 'MISSING_SSH_KEY', error: 'Enrolled private key missing from server key vault.' };
  }

  const username =
    params.accountType === 'operator-admin'
      ? machine.sshEndpoint.operatorUsername
      : machine.sshEndpoint.workerUsername;

  const auditEntries = readJsonStore<any[]>(PRIVILEGE_LOG_FILE, []);
  auditEntries.push({
    timestamp: new Date().toISOString(),
    resourceId: params.resourceId,
    username,
    accountType: params.accountType,
    requestsPrivilegeEscalation,
    privilegeEscalationGrantId: params.privilegeEscalationGrantId || null,
    actor: params.actor
  });
  writeJsonStore(PRIVILEGE_LOG_FILE, auditEntries.slice(-500));

  const pinnedFp = machine.sshEndpoint.hostFingerprintSha256.toLowerCase();

  return new Promise(resolve => {
    const conn = new SshClient();
    let stdout = '';
    let stderr = '';

    const timer = setTimeout(() => {
      conn.end();
      resolve({ ok: false, code: 'SSH_TIMEOUT', error: 'SSH connection timed out.' });
    }, 15000);

    conn.on('ready', () => {
      conn.exec(params.command, { pty: true }, (err, stream) => {
        if (err) {
          clearTimeout(timer);
          conn.end();
          resolve({ ok: false, code: 'SSH_EXEC_ERROR', error: err.message });
          return;
        }
        stream.on('data', (d: Buffer) => {
          stdout += d.toString('utf8');
        });
        stream.stderr.on('data', (d: Buffer) => {
          stderr += d.toString('utf8');
        });
        stream.on('close', (code: number) => {
          clearTimeout(timer);
          conn.end();
          resolve({ ok: true, stdout, stderr, exitCode: code ?? 0 });
        });
      });
    });

    conn.on('error', err => {
      clearTimeout(timer);
      resolve({ ok: false, code: 'SSH_CONNECT_ERROR', error: err.message });
    });

    conn.connect({
      host: machine.sshEndpoint!.host,
      port: machine.sshEndpoint!.port,
      username,
      privateKey,
      readyTimeout: 8000,
      hostVerifier: (hashedKey: Buffer) => {
        const fp = crypto.createHash('sha256').update(hashedKey).digest('hex').toLowerCase();
        return fp === pinnedFp;
      }
    });
  });
}

export async function openPersistentSshPtySession(params: {
  resourceId: string;
  accountType: 'operator-admin' | 'restricted-worker';
}): Promise<{ ok: true; sshSessionId: string } | { ok: false; code: string; error: string }> {
  const machines = listInfrastructureResources();
  const machine = machines.find(m => m.resourceId === params.resourceId);
  if (!machine || !machine.sshEndpoint) {
    return { ok: false, code: 'MACHINE_NOT_FOUND', error: 'SSH-capable machine not found.' };
  }
  if (!machine.sshEndpoint.hostFingerprintSha256) {
    return { ok: false, code: 'HOST_KEY_UNVERIFIED', error: 'Pinned host SHA-256 fingerprint required before opening PTY.' };
  }
  const privateKey = loadPrivateKeyPem(machine.sshEndpoint.keyId);
  if (!privateKey) return { ok: false, code: 'MISSING_SSH_KEY', error: 'Private key missing.' };

  const username =
    params.accountType === 'operator-admin'
      ? machine.sshEndpoint.operatorUsername
      : machine.sshEndpoint.workerUsername;
  const pinnedFp = machine.sshEndpoint.hostFingerprintSha256.toLowerCase();

  return new Promise(resolve => {
    const conn = new SshClient();
    const sshSessionId = `sshpty-${crypto.randomUUID().slice(0, 8)}`;

    conn.on('ready', () => {
      conn.shell({ term: 'xterm-256color', cols: 120, rows: 36 }, (err, channel) => {
        if (err) {
          conn.end();
          resolve({ ok: false, code: 'PTY_ERROR', error: err.message });
          return;
        }
        const sess: ActiveSshPtySession = {
          sshSessionId,
          resourceId: params.resourceId,
          username,
          accountType: params.accountType,
          client: conn,
          channel,
          connectedAt: new Date().toISOString(),
          status: 'CONNECTED',
          scrollback: []
        };
        channel.on('data', (chunk: Buffer) => {
          sess.scrollback.push(chunk.toString('utf8'));
          if (sess.scrollback.length > 500) sess.scrollback.shift();
        });
        channel.on('close', () => {
          sess.status = 'CLOSED';
          activeSshSessions.delete(sshSessionId);
          conn.end();
        });
        activeSshSessions.set(sshSessionId, sess);
        resolve({ ok: true, sshSessionId });
      });
    });

    conn.on('error', err => {
      resolve({ ok: false, code: 'SSH_CONNECT_ERROR', error: err.message });
    });

    conn.connect({
      host: machine.sshEndpoint!.host,
      port: machine.sshEndpoint!.port,
      username,
      privateKey,
      readyTimeout: 8000,
      hostVerifier: (hashedKey: Buffer) => {
        const fp = crypto.createHash('sha256').update(hashedKey).digest('hex').toLowerCase();
        return fp === pinnedFp;
      }
    });
  });
}

export function listPersistentSshSessions(): Array<{ sshSessionId: string; resourceId: string; username: string; accountType: string; status: string; connectedAt: string }> {
  return Array.from(activeSshSessions.values()).map(s => ({
    sshSessionId: s.sshSessionId,
    resourceId: s.resourceId,
    username: s.username,
    accountType: s.accountType,
    status: s.status,
    connectedAt: s.connectedAt
  }));
}

export function closePersistentSshSession(sshSessionId: string): boolean {
  const sess = activeSshSessions.get(sshSessionId);
  if (!sess) return false;
  try {
    sess.channel?.close();
    sess.client.end();
  } catch {
    // ignore
  }
  sess.status = 'CLOSED';
  activeSshSessions.delete(sshSessionId);
  return true;
}
