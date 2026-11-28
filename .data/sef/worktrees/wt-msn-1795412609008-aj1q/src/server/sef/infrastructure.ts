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
import { findSandboxExecutable, detectExecutionTarget } from '../sandboxAdapter.ts';

const MACHINES_FILE = 'machines.json';
const AUTONOMY_FILE = 'autonomy-mode.json';
const PRIVILEGE_LOG_FILE = 'privilege-audit.json';

interface ActiveSshPtySession {
  sshSessionId: string;
  resourceId: string;
  username: string;
  accountType: 'operator-admin' | 'restricted-worker';
  client: SshClient;
  channel: ClientChannel | null;
  connectedAt: string;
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

export function setCurrentAutonomyMode(mode: AutonomyMode, operator: string = 'operator'): AutonomyPermissions {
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

/**
 * Sync and inspect real built-in runtime machines + enrolled GCE / Linux hosts.
 */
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
    {
      resourceId: 'infra:cloud-run-sandbox',
      targetType: 'CLOUD_RUN_SANDBOX',
      provider: 'google-cloud-run-gen2',
      project: process.env.GOOGLE_CLOUD_PROJECT || 'unconfigured',
      machineIdentityId: 'machine:cloud-run-sandbox',
      runtimeIncarnationId: sandboxCheck.isExecutable ? `cr-${process.pid}` : 'unprovisioned',
      operatingSystem: 'Linux (Cloud Run Gen2 Sandbox)',
      availability: sandboxCheck.isExecutable ? 'ONLINE' : 'PROVISIONING_REQUIRED',
      cpuCores: 2,
      memoryBytes: 4 * 1024 * 1024 * 1024,
      storageBytes: 0,
      networkCapabilities: {
        egressDefaultBlocked: true,
        sshPortReachable: false,
        websocketSupported: true,
        notes: sandboxCheck.isExecutable
          ? `Sandbox CLI ready at ${sandboxCheck.path}`
          : 'Requires Cloud Run Gen2 deployment with --sandbox-launcher (/usr/local/gcp/bin/sandbox).'
      },
      authStatus: sandboxCheck.isExecutable ? 'ENROLLED_VERIFIED' : 'UNAUTHENTICATED',
      adminCapable: false,
      assignedWorkloads: sandboxCheck.isExecutable ? ['isolated-sandbox-shells'] : [],
      healthHistory: [
        {
          timestamp: now,
          state: sandboxCheck.isExecutable ? 'HEALTHY' : 'UNREACHABLE',
          detail: sandboxCheck.isExecutable
            ? 'Documented sandbox CLI verified'
            : '/usr/local/gcp/bin/sandbox absent in current container'
        }
      ],
      costAndUsage: {
        estimatedHourlyUsd: null,
        cpuLoad1m: 0,
        memoryUsedBytes: 0,
        source: 'Cloud Run Gen2 spec'
      },
      enrolledAt: now
    }
  ];

  // Merge custom/enrolled GCE VMs & remote Linux machines stored on disk
  const customMachines = saved.filter(
    m => m.resourceId !== 'infra:aistudio-dev-container' && m.resourceId !== 'infra:cloud-run-sandbox'
  );
  const combined = [...builtIns, ...customMachines];
  writeJsonStore(MACHINES_FILE, combined);
  return combined;
}

/**
 * Enroll an operator-owned GCE Linux VM or remote Linux machine with cryptographic Ed25519 identity.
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
  operatingSystem?: string;
  cpuCores?: number;
  memoryBytes?: number;
  storageBytes?: number;
  actor?: string;
}): { ok: true; machine: MachineResource; identityId: string; publicKeyPem: string } | { ok: false; error: string } {
  const identityId = `machine:${params.resourceId.replace(/^infra:/, '')}`;
  const runtimeIncarnationId = `inc-${Date.now().toString(36)}`;

  const enrolled = enrollIdentity({
    id: identityId,
    kind: 'machine',
    label: `${params.targetType} (${params.host})`,
    machineIdentityId: identityId,
    runtimeIncarnationId,
    capabilities: ['SSH_PTY', 'WORKLOAD_EXECUTION', 'ARTIFACT_TRANSFER'],
    actor: params.actor || 'operator'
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
      notes: `Operator SSH (${params.operatorUsername}) & Restricted Worker (${params.workerUsername}) accounts separated.`
    },
    authStatus: 'KEY_ENROLLED_PENDING_HOST',
    adminCapable: true,
    assignedWorkloads: [],
    healthHistory: [
      {
        timestamp: now,
        state: 'UNKNOWN',
        detail: `Enrolled Ed25519 key ${enrolled.identity.keyId}; install publicKeyPem into ~/.ssh/authorized_keys on ${params.host} and probe health.`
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
      keyId: enrolled.identity.keyId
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

export function revokeOwnedMachine(resourceId: string, reason: string, actor: string = 'operator'): { ok: boolean; error?: string } {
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
        sess.client.end();
      } catch {
        // ignore
      }
      activeSshSessions.delete(sid);
    }
  }
  return { ok: true };
}

/**
 * Probe real TCP connectivity & SSH banner for an enrolled Linux host.
 */
export async function probeMachineHealth(resourceId: string): Promise<MachineResource> {
  const machines = listInfrastructureResources();
  const idx = machines.findIndex(m => m.resourceId === resourceId);
  if (idx === -1) throw new Error(`Machine not found: ${resourceId}`);
  const machine = machines[idx];
  const now = new Date().toISOString();

  if (machine.availability === 'REVOKED') {
    return machine;
  }

  if (machine.targetType === 'AI_STUDIO_DEV' || machine.targetType === 'CLOUD_RUN_SANDBOX') {
    return machine;
  }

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

/**
 * Execute an authorized command over real SSH2 on an operator-owned Linux host.
 * Enforces explicit account separation (operator-admin vs restricted-worker) and privilege audit logging.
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

  // Enforce privilege boundary: restricted worker accounts cannot run sudo without an explicit operator grant
  const requestsRoot = /\bsudo\b|\bsu\b|\bchmod\s+[0-7]*777/i.test(params.command);
  if (requestsRoot && params.accountType === 'restricted-worker' && !params.privilegeEscalationGrantId) {
    return {
      ok: false,
      code: 'PRIVILEGE_ESCALATION_DENIED',
      error: 'Restricted AI worker accounts do not have automatic root privileges. Explicit operator authorization grant required.'
    };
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
    requestsRoot,
    privilegeEscalationGrantId: params.privilegeEscalationGrantId || null,
    actor: params.actor
  });
  writeJsonStore(PRIVILEGE_LOG_FILE, auditEntries.slice(-500));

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
        const fp = crypto.createHash('sha256').update(hashedKey).digest('hex');
        if (!machine.sshEndpoint!.hostFingerprintSha256) {
          // Record TOFU fingerprint on first verified handshake
          machine.sshEndpoint!.hostFingerprintSha256 = fp;
          machine.authStatus = 'ENROLLED_VERIFIED';
          writeJsonStore(MACHINES_FILE, machines);
          return true;
        }
        return machine.sshEndpoint!.hostFingerprintSha256 === fp;
      }
    });
  });
}
