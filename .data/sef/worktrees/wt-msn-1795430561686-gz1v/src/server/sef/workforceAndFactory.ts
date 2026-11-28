import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { ChildProcess, execFileSync, spawn } from 'child_process';
import {
  AgentRuntimeRecord,
  FactoryMission,
  FileOwnershipLock,
  GovernedIntegration,
  SpecialistRole
} from './types.ts';
import {
  getDb,
  readJsonStore,
  SEF_ARTIFACTS_DIR,
  SEF_DATA_DIR,
  SEF_WORKTREES_DIR,
  withTransaction,
  writeJsonStore
} from './persistence.ts';
import {
  createSignedBig5Envelope,
  DEFAULT_TENANT,
  dispatchBig5Message,
  enrollIdentity,
  ensureDefaultControlPlaneIdentities,
  revokeIdentity
} from './big5.ts';
import { getCurrentAutonomyMode } from './infrastructure.ts';
import { recordOtelEvent } from './observability.ts';
import { generateProjectManifest } from '../workspaceManifest.ts';
import { validateSafeOutboundUrl } from './auth.ts';

const AGENTS_FILE = 'workforce-agents.json';
const MISSIONS_FILE = 'factory-missions.json';
const INTEGRATIONS_FILE = 'governed-integrations.json';
const SELF_UPGRADE_REPO_DIR = path.join(SEF_DATA_DIR, 'git-mirror');

export const SPECIALIST_ROLES: SpecialistRole[] = [
  'Chief Engineer',
  'Software Architect',
  'Researcher',
  'Backend Engineer',
  'Frontend Engineer',
  'Infrastructure Engineer',
  'Security Engineer',
  'QA Engineer',
  'Independent Code Reviewer',
  'Integration Engineer',
  'Release Engineer',
  'Documentation and Knowledge Curator'
];

export const PROTECTED_CONTROL_PATHS = [
  'src/server/sef/big5.ts',
  'src/server/sef/auth.ts',
  'src/server/sef/transport.ts',
  'src/server/sef/persistence.ts',
  'src/server/sef/infrastructure.ts',
  'src/server/sef/observability.ts',
  'src/server/sandboxAdapter.ts',
  '.env',
  '.data',
  'SuperCollective.tar'
];

export function isProtectedControlPath(relPath: string): boolean {
  const normalizedTarget = path.posix.normalize(relPath.replace(/\\/g, '/'));
  if (!normalizedTarget || normalizedTarget.startsWith('..') || path.posix.isAbsolute(normalizedTarget)) {
    return true;
  }
  return PROTECTED_CONTROL_PATHS.some(
    p => normalizedTarget === p || normalizedTarget.startsWith(p + '/') || normalizedTarget.startsWith(p)
  );
}

const spawnedAgentChildren = new Map<string, ChildProcess>();
const workerBearerTokens = new Map<string, string>();

export function getWorkerAuthToken(agentId: string): string | null {
  return workerBearerTokens.get(agentId) || null;
}

function loadAgents(): AgentRuntimeRecord[] {
  return readJsonStore<AgentRuntimeRecord[]>(AGENTS_FILE, []);
}

function saveAgents(agents: AgentRuntimeRecord[]) {
  writeJsonStore(AGENTS_FILE, agents);
}

export function enrollSpecialistAgent(params: {
  agentId: string;
  tenant?: string;
  role: SpecialistRole;
  machineId?: string;
  workspacePath?: string;
  capabilities?: string[];
  actor?: string;
}): { ok: true; agent: AgentRuntimeRecord } | { ok: false; error: string } {
  ensureDefaultControlPlaneIdentities();
  const tenant = params.tenant || DEFAULT_TENANT;
  const machineId = params.machineId || 'machine:control-plane';
  const runtimeIncarnationId = `agent-inc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const caps = params.capabilities || ['AGENT_ANNOUNCE', 'TASK_EXECUTE', 'ARTIFACT_TRANSFER'];

  const enrolled = enrollIdentity({
    id: params.agentId,
    tenant,
    kind: 'agent',
    label: `${params.role} (${params.agentId})`,
    machineIdentityId: machineId,
    runtimeIncarnationId,
    capabilities: caps,
    actor: params.actor || 'operator:root-admin'
  });

  if (!enrolled.ok) {
    return { ok: false, error: enrolled.error };
  }

  const agents = loadAgents();
  const record: AgentRuntimeRecord = {
    agentId: params.agentId,
    tenant,
    identityId: enrolled.identity.id,
    role: params.role,
    machineId,
    runtimeIncarnationId,
    workspacePath: params.workspacePath || process.cwd(),
    pid: null,
    endpointUrl: null,
    capabilities: caps,
    status: 'REGISTERED_OFFLINE',
    lastHealthCheckAt: null,
    healthCheckDetail: 'Enrolled cryptographically; awaiting live OS worker process registration and health check.',
    activeLeaseId: null
  };

  agents.push(record);
  saveAgents(agents);
  return { ok: true, agent: record };
}

/**
 * Spawn an independent OS worker process with ephemeral worker auth token and verify /health.
 */
export async function launchAgentWorkerProcess(params: {
  agentId: string;
  worktreePath?: string;
  listenHost?: string;
  listenPort?: number;
}): Promise<{ ok: true; agent: AgentRuntimeRecord; workerToken: string } | { ok: false; error: string }> {
  const agents = loadAgents();
  const idx = agents.findIndex(a => a.agentId === params.agentId);
  if (idx === -1) return { ok: false, error: `Agent '${params.agentId}' is not enrolled.` };
  if (agents[idx].status === 'REVOKED') return { ok: false, error: `Agent '${params.agentId}' is revoked.` };

  const agent = agents[idx];
  const workerScript = path.resolve(process.cwd(), 'src/server/sef/agentWorkerProcess.ts');
  const execCmd = process.execPath;
  const execArgs = ['--no-warnings', '--import', 'tsx', workerScript];
  const workerToken = crypto.randomBytes(24).toString('hex');
  const host = params.listenHost || '127.0.0.1';

  const child = spawn(execCmd, execArgs, {
    shell: false,
    cwd: process.cwd(),
    env: {
      ...process.env,
      SEF_AGENT_ID: agent.agentId,
      SEF_AGENT_ROLE: agent.role,
      SEF_TENANT: agent.tenant || DEFAULT_TENANT,
      SEF_MACHINE_ID: agent.machineId,
      SEF_INCARNATION_ID: `${agent.runtimeIncarnationId}-${Date.now().toString(36)}`,
      SEF_WORKTREE_PATH: params.worktreePath || agent.workspacePath,
      SEF_CONTROL_PLANE_ID: 'machine:control-plane',
      SEF_WORKER_AUTH_TOKEN: workerToken,
      SEF_LISTEN_HOST: host,
      SEF_LISTEN_PORT: String(params.listenPort || 0)
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  const readyInfo = await new Promise<{ ok: boolean; pid?: number; port?: number; host?: string; incarnationId?: string; error?: string }>(resolve => {
    let buf = '';
    const timer = setTimeout(() => {
      resolve({ ok: false, error: 'Timed out waiting for independent agent OS process ready signal.' });
    }, 10000);

    child.stdout?.on('data', chunk => {
      buf += chunk.toString('utf8');
      for (const line of buf.split('\n')) {
        if (!line.trim()) continue;
        try {
          const parsed = JSON.parse(line);
          if (parsed.event === 'AGENT_WORKER_READY') {
            clearTimeout(timer);
            resolve({
              ok: true,
              pid: parsed.pid,
              port: parsed.port,
              host: parsed.host || host,
              incarnationId: parsed.incarnationId
            });
          }
        } catch {
          // ignore non-json lines
        }
      }
    });

    child.stderr?.on('data', chunk => {
      buf += chunk.toString('utf8');
    });

    child.on('exit', code => {
      clearTimeout(timer);
      resolve({ ok: false, error: `Worker process exited prematurely (code=${code}): ${buf}` });
    });
  });

  if (!readyInfo.ok || !readyInfo.port) {
    try {
      child.kill('SIGKILL');
    } catch {
      // ignore
    }
    agent.status = 'UNHEALTHY';
    agent.healthCheckDetail = readyInfo.error || 'Worker startup failed.';
    saveAgents(agents);
    return { ok: false, error: agent.healthCheckDetail };
  }

  spawnedAgentChildren.set(agent.agentId, child);
  workerBearerTokens.set(agent.agentId, workerToken);
  agent.pid = readyInfo.pid || child.pid || null;
  agent.endpointUrl = `http://${readyInfo.host || host}:${readyInfo.port}`;
  if (readyInfo.incarnationId) agent.runtimeIncarnationId = readyInfo.incarnationId;
  agent.workspacePath = params.worktreePath || agent.workspacePath;
  saveAgents(agents);

  const verified = await checkAgentHealth(agent.agentId);
  return { ok: true, agent: verified, workerToken };
}

export async function checkAgentHealth(agentId: string): Promise<AgentRuntimeRecord> {
  const agents = loadAgents();
  const idx = agents.findIndex(a => a.agentId === agentId);
  if (idx === -1) throw new Error(`Agent not found: ${agentId}`);
  const agent = agents[idx];

  if (agent.status === 'REVOKED') return agent;

  if (!agent.pid || !agent.endpointUrl) {
    agent.status = 'REGISTERED_OFFLINE';
    agent.lastHealthCheckAt = new Date().toISOString();
    agent.healthCheckDetail = 'No active OS process or endpoint registered.';
    saveAgents(agents);
    return agent;
  }

  let pidAlive = false;
  try {
    process.kill(agent.pid, 0);
    pidAlive = true;
  } catch {
    pidAlive = false;
  }

  if (!pidAlive) {
    agent.status = 'UNHEALTHY';
    agent.lastHealthCheckAt = new Date().toISOString();
    agent.healthCheckDetail = `OS process pid=${agent.pid} is not running.`;
    saveAgents(agents);
    return agent;
  }

  try {
    const res = await fetch(`${agent.endpointUrl}/health`, { signal: AbortSignal.timeout(2500) });
    if (res.ok) {
      const data = await res.json();
      agent.status = 'LIVE';
      agent.lastHealthCheckAt = new Date().toISOString();
      agent.healthCheckDetail = `Verified live OS process pid=${data.pid} at ${agent.endpointUrl}`;
    } else {
      agent.status = 'UNHEALTHY';
      agent.lastHealthCheckAt = new Date().toISOString();
      agent.healthCheckDetail = `/health returned HTTP ${res.status}`;
    }
  } catch (err: any) {
    agent.status = 'UNHEALTHY';
    agent.lastHealthCheckAt = new Date().toISOString();
    agent.healthCheckDetail = `Health probe failed: ${err.message}`;
  }

  saveAgents(agents);
  return agent;
}

export async function terminateAgentProcess(agentId: string, revoke: boolean = false): Promise<{ ok: boolean }> {
  const proc = spawnedAgentChildren.get(agentId);
  if (proc) {
    spawnedAgentChildren.delete(agentId);
    await new Promise<void>(resolve => {
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      proc.once('exit', done);
      try {
        proc.kill('SIGTERM');
      } catch {
        done();
      }
      setTimeout(() => {
        if (!settled) {
          try {
            proc.kill('SIGKILL');
          } catch {
            // ignore
          }
          setTimeout(done, 150);
        }
      }, 1000).unref();
    });
  }
  workerBearerTokens.delete(agentId);

  const agents = loadAgents();
  const idx = agents.findIndex(a => a.agentId === agentId);
  if (idx !== -1) {
    agents[idx].pid = null;
    agents[idx].status = revoke ? 'REVOKED' : 'REGISTERED_OFFLINE';
    agents[idx].lastHealthCheckAt = new Date().toISOString();
    agents[idx].healthCheckDetail = revoke ? 'Identity and process revoked.' : 'Process stopped cleanly.';
    saveAgents(agents);
  }
  if (revoke) {
    revokeIdentity(agentId, 'Agent revoked via workforce manager', 'operator:root-admin');
  }
  return { ok: true };
}

export function listSpecialistAgents(): AgentRuntimeRecord[] {
  return loadAgents();
}

// =========================================================================
// PARALLEL WORKTREE ISOLATION & SQLITE-ATOMIC FILE OWNERSHIP LOCKS
// =========================================================================

export function acquireFileOwnershipLock(params: {
  relativePath: string;
  ownerAgentId: string;
  missionId: string;
  worktreePath: string;
}): { ok: true; lock: FileOwnershipLock } | { ok: false; error: string } {
  const scope = path.resolve(params.worktreePath);
  return withTransaction(db => {
    const existing = db
      .prepare('SELECT owner_agent_id, mission_id, worktree_scope FROM file_locks WHERE relative_path = ?')
      .get(params.relativePath) as { owner_agent_id: string; mission_id: string; worktree_scope: string } | undefined;

    if (existing && existing.owner_agent_id !== params.ownerAgentId) {
      return {
        ok: false as const,
        error: `Concurrent edit blocked: '${params.relativePath}' is locked by agent '${existing.owner_agent_id}' for mission '${existing.mission_id}' (${existing.worktree_scope}).`
      };
    }

    const lock: FileOwnershipLock = {
      relativePath: params.relativePath,
      worktreeScope: scope,
      ownerAgentId: params.ownerAgentId,
      missionId: params.missionId,
      worktreePath: scope,
      lockedAt: new Date().toISOString()
    };

    db.prepare(
      `INSERT INTO file_locks(relative_path, worktree_scope, owner_agent_id, mission_id, data_json)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(relative_path, worktree_scope) DO UPDATE SET
         owner_agent_id = excluded.owner_agent_id,
         mission_id = excluded.mission_id,
         data_json = excluded.data_json`
    ).run(params.relativePath, scope, params.ownerAgentId, params.missionId, JSON.stringify(lock));

    return { ok: true as const, lock };
  });
}

export function releaseFileOwnershipLocks(missionId: string) {
  const db = getDb();
  db.prepare('DELETE FROM file_locks WHERE mission_id = ?').run(missionId);
}

export function listFileOwnershipLocks(): FileOwnershipLock[] {
  const db = getDb();
  const rows = db.prepare('SELECT data_json FROM file_locks').all() as Array<{ data_json: string }>;
  return rows.map(r => JSON.parse(r.data_json) as FileOwnershipLock);
}

export function createIsolatedGitWorktree(worktreeName: string): {
  ok: true;
  worktreePath: string;
  baseCommit: string;
  branch: string;
} | { ok: false; error: string } {
  try {
    fs.mkdirSync(SELF_UPGRADE_REPO_DIR, { recursive: true });
    fs.mkdirSync(SEF_WORKTREES_DIR, { recursive: true });

    const manifest = generateProjectManifest(process.cwd(), 'super-collective');

    if (!fs.existsSync(path.join(SELF_UPGRADE_REPO_DIR, '.git'))) {
      execFileSync('git', ['init', '-b', 'main'], { cwd: SELF_UPGRADE_REPO_DIR, stdio: 'pipe' });
      execFileSync('git', ['config', 'user.email', 'sef-factory@supercollective.local'], { cwd: SELF_UPGRADE_REPO_DIR });
      execFileSync('git', ['config', 'user.name', 'SEF Engineering Factory'], { cwd: SELF_UPGRADE_REPO_DIR });
    }

    for (const file of manifest.files) {
      const src = path.join(process.cwd(), file.relativePath);
      const dst = path.join(SELF_UPGRADE_REPO_DIR, file.relativePath);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
    }

    execFileSync('git', ['add', '-A'], { cwd: SELF_UPGRADE_REPO_DIR, stdio: 'pipe' });
    const statusOut = execFileSync('git', ['status', '--porcelain'], { cwd: SELF_UPGRADE_REPO_DIR, encoding: 'utf8' });
    if (statusOut.trim().length > 0) {
      execFileSync('git', ['commit', '-m', `Snapshot baseline ${manifest.revision}`], {
        cwd: SELF_UPGRADE_REPO_DIR,
        stdio: 'pipe'
      });
    }

    const baseCommit = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: SELF_UPGRADE_REPO_DIR,
      encoding: 'utf8'
    }).trim();

    const safeBranch = `wt-${worktreeName.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
    const wtPath = path.join(SEF_WORKTREES_DIR, safeBranch);
    if (fs.existsSync(wtPath)) {
      execFileSync('git', ['worktree', 'remove', '--force', wtPath], {
        cwd: SELF_UPGRADE_REPO_DIR,
        stdio: 'ignore'
      });
    }

    execFileSync('git', ['worktree', 'add', '-B', safeBranch, wtPath, baseCommit], {
      cwd: SELF_UPGRADE_REPO_DIR,
      stdio: 'pipe'
    });

    return { ok: true, worktreePath: wtPath, baseCommit, branch: safeBranch };
  } catch (err: any) {
    return { ok: false, error: err.stderr?.toString() || err.message };
  }
}

export function listFactoryMissions(): FactoryMission[] {
  return readJsonStore<FactoryMission[]>(MISSIONS_FILE, []);
}

function saveFactoryMissions(missions: FactoryMission[]) {
  writeJsonStore(MISSIONS_FILE, missions);
}

/**
 * Execute an authorized bounded engineering task across 3 authenticated independent OS agent processes inside an isolated git worktree.
 */
export async function runMultiAgentWorktreeMission(params: {
  title: string;
  targetRelPath: string;
  proposedContent: string;
  testScriptArgs: string[];
  tenant?: string;
}): Promise<{
  ok: true;
  mission: FactoryMission;
  implementResult: any;
  testResult: any;
  reviewResult: any;
  releaseManifestSha256: string;
} | { ok: false; code: string; error: string }> {
  const normalizedTarget = path.posix.normalize(params.targetRelPath.replace(/\\/g, '/'));
  if (!normalizedTarget || normalizedTarget.startsWith('..') || path.posix.isAbsolute(normalizedTarget)) {
    return {
      ok: false,
      code: 'PATH_CONTAINMENT_VIOLATION',
      error: `Path '${params.targetRelPath}' escapes worktree containment.`
    };
  }
  if (PROTECTED_CONTROL_PATHS.some(p => normalizedTarget === p || normalizedTarget.startsWith(p + '/') || normalizedTarget.startsWith(p))) {
    return {
      ok: false,
      code: 'SELF_MODIFICATION_SECURITY_GATE',
      error: `Unauthorized modification rejected: '${normalizedTarget}' is a protected security/control-plane boundary.`
    };
  }

  const autonomy = getCurrentAutonomyMode();
  const tenant = params.tenant || DEFAULT_TENANT;
  const missionId = `msn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const wt = createIsolatedGitWorktree(missionId);
  if (!wt.ok) {
    return { ok: false, code: 'WORKTREE_ERROR', error: wt.error };
  }

  const now = new Date().toISOString();
  const mission: FactoryMission = {
    missionId,
    tenant,
    title: params.title,
    stage: 'DELEGATE',
    appState: 'PROPOSED',
    autonomyMode: autonomy.mode,
    assignedAgents: [],
    worktreePath: wt.worktreePath,
    manifestSha256: null,
    testEvidence: null,
    reviewSignoff: null,
    operatorApproved: false,
    rollbackRef: wt.baseCommit,
    createdAt: now,
    updatedAt: now,
    history: [{ timestamp: now, stage: 'DISCOVER', appState: 'PROPOSED', actor: 'control-plane', note: `Created git worktree at ${wt.worktreePath} (rollback=${wt.baseCommit})` }]
  };

  const implId = `agent:impl-${missionId}`;
  const qaId = `agent:qa-${missionId}`;
  const revId = `agent:rev-${missionId}`;

  const e1 = enrollSpecialistAgent({ agentId: implId, tenant, role: 'Backend Engineer', workspacePath: wt.worktreePath });
  const e2 = enrollSpecialistAgent({ agentId: qaId, tenant, role: 'QA Engineer', workspacePath: wt.worktreePath });
  const e3 = enrollSpecialistAgent({ agentId: revId, tenant, role: 'Independent Code Reviewer', workspacePath: wt.worktreePath });
  if (!e1.ok || !e2.ok || !e3.ok) {
    return { ok: false, code: 'AGENT_ENROLL_FAILED', error: 'Failed to enroll specialist agents.' };
  }

  const l1 = await launchAgentWorkerProcess({ agentId: implId, worktreePath: wt.worktreePath });
  const l2 = await launchAgentWorkerProcess({ agentId: qaId, worktreePath: wt.worktreePath });
  const l3 = await launchAgentWorkerProcess({ agentId: revId, worktreePath: wt.worktreePath });
  if (!l1.ok || !l2.ok || !l3.ok || !l1.agent.endpointUrl || !l2.agent.endpointUrl || !l3.agent.endpointUrl) {
    await terminateAgentProcess(implId, true);
    await terminateAgentProcess(qaId, true);
    await terminateAgentProcess(revId, true);
    return { ok: false, code: 'AGENT_LAUNCH_FAILED', error: 'Failed to start independent worker OS processes.' };
  }

  mission.assignedAgents = [implId, qaId, revId];

  const lockRes = acquireFileOwnershipLock({
    relativePath: normalizedTarget,
    ownerAgentId: implId,
    missionId,
    worktreePath: wt.worktreePath
  });
  if (!lockRes.ok) {
    return { ok: false, code: 'FILE_LOCK_CONFLICT', error: lockRes.error };
  }

  try {
    for (const [aid, roleLabel] of [[implId, 'IMPLEMENT'], [qaId, 'TEST'], [revId, 'REVIEW']]) {
      const offer = createSignedBig5Envelope({
        tenant,
        senderId: 'machine:control-plane',
        recipientId: aid,
        messageType: 'TASK_OFFER',
        capabilityAuthorization: 'CONTROL_PLANE_DISPATCH',
        correlationId: missionId,
        payload: { missionId, roleLabel, targetRelPath: normalizedTarget }
      });
      if (offer.ok) dispatchBig5Message(offer.envelope);
    }

    const implementResult = await (
      await fetch(`${l1.agent.endpointUrl}/task/execute`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${l1.workerToken}`
        },
        body: JSON.stringify({
          missionId,
          taskId: `task-impl-${missionId}`,
          action: 'implement-file',
          targetRelPath: normalizedTarget,
          fileContent: params.proposedContent
        })
      })
    ).json();

    mission.stage = 'IMPLEMENT';
    mission.appState = 'IMPLEMENTED';
    mission.history.push({
      timestamp: new Date().toISOString(),
      stage: 'IMPLEMENT',
      appState: 'IMPLEMENTED',
      actor: implId,
      note: `pid=${implementResult.pid} sha256=${implementResult.artifactSha256}`
    });

    const testResult = await (
      await fetch(`${l2.agent.endpointUrl}/task/execute`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${l2.workerToken}`
        },
        body: JSON.stringify({
          missionId,
          taskId: `task-qa-${missionId}`,
          action: 'run-node-check',
          commandArgs: params.testScriptArgs
        })
      })
    ).json();

    mission.stage = 'TEST';
    mission.appState = testResult.exitCode === 0 ? 'TESTED' : 'IMPLEMENTED';
    mission.testEvidence = testResult.outputText || '';
    mission.history.push({
      timestamp: new Date().toISOString(),
      stage: 'TEST',
      appState: mission.appState,
      actor: qaId,
      note: `pid=${testResult.pid} exit=${testResult.exitCode}`
    });

    const reviewResult = await (
      await fetch(`${l3.agent.endpointUrl}/task/execute`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${l3.workerToken}`
        },
        body: JSON.stringify({
          missionId,
          taskId: `task-rev-${missionId}`,
          action: 'review-artifact',
          targetRelPath: normalizedTarget
        })
      })
    ).json();

    const parsedReview = JSON.parse(reviewResult.outputText || '{}');
    mission.stage = 'INDEPENDENT_VERIFICATION';
    mission.reviewSignoff = {
      reviewerAgentId: revId,
      approved: Boolean(parsedReview.approved),
      notes: `Independent OS process pid=${reviewResult.pid} verified SHA-256=${parsedReview.sha256}`,
      timestamp: new Date().toISOString()
    };

    const wtManifest = generateProjectManifest(wt.worktreePath, `mission-${missionId}`);
    mission.manifestSha256 = wtManifest.manifestSha256;
    mission.stage = 'PACKAGE';
    mission.updatedAt = new Date().toISOString();

    const manifestArtifactPath = path.join(SEF_ARTIFACTS_DIR, `${missionId}-release-manifest.json`);
    fs.writeFileSync(manifestArtifactPath, JSON.stringify(wtManifest, null, 2), 'utf8');

    const missions = listFactoryMissions();
    missions.push(mission);
    saveFactoryMissions(missions);

    recordOtelEvent({
      name: 'sef.factory.multi_agent_mission_completed',
      attribution: {
        operator: 'operator:root-admin',
        agent: `${implId},${qaId},${revId}`,
        machine: 'machine:control-plane',
        runtimeIncarnation: `inc-${process.pid}`,
        mission: missionId,
        workspace: wt.worktreePath,
        permissionGrant: `AUTONOMY_${autonomy.mode}`
      },
      attributes: {
        tenant,
        releaseManifestSha256: wtManifest.manifestSha256,
        rollbackRef: wt.baseCommit,
        reviewApproved: Boolean(parsedReview.approved)
      }
    });

    return {
      ok: true,
      mission,
      implementResult,
      testResult,
      reviewResult,
      releaseManifestSha256: wtManifest.manifestSha256
    };
  } finally {
    releaseFileOwnershipLocks(missionId);
    await terminateAgentProcess(implId, false);
    await terminateAgentProcess(qaId, false);
    await terminateAgentProcess(revId, false);
  }
}

export function approveOrRollbackMission(
  missionId: string,
  action: 'APPROVE_PRODUCTION' | 'ROLLBACK',
  operator: string = 'operator:root-admin'
): { ok: true; mission: FactoryMission } | { ok: false; error: string } {
  const missions = listFactoryMissions();
  const idx = missions.findIndex(m => m.missionId === missionId);
  if (idx === -1) return { ok: false, error: 'Mission not found.' };
  const mission = missions[idx];

  if (action === 'APPROVE_PRODUCTION') {
    if (!mission.reviewSignoff?.approved || mission.appState !== 'TESTED') {
      return { ok: false, error: 'Cannot approve production release without passed tests and independent review.' };
    }
    mission.operatorApproved = true;
    mission.stage = 'DELIVER';
    mission.appState = 'PRODUCTION_APPROVED';
    mission.updatedAt = new Date().toISOString();
    mission.history.push({
      timestamp: mission.updatedAt,
      stage: 'DELIVER',
      appState: 'PRODUCTION_APPROVED',
      actor: operator,
      note: 'Explicit operator production approval granted.'
    });
  } else {
    if (mission.worktreePath && fs.existsSync(mission.worktreePath) && mission.rollbackRef) {
      try {
        execFileSync('git', ['reset', '--hard', mission.rollbackRef], {
          cwd: mission.worktreePath,
          stdio: 'pipe'
        });
        execFileSync('git', ['clean', '-fd'], {
          cwd: mission.worktreePath,
          stdio: 'pipe'
        });
      } catch (err: any) {
        return { ok: false, error: `Rollback failed: ${err.stderr?.toString() || err.message}` };
      }
    }
    mission.operatorApproved = false;
    mission.appState = 'PROPOSED';
    mission.updatedAt = new Date().toISOString();
    mission.history.push({
      timestamp: mission.updatedAt,
      stage: mission.stage,
      appState: 'PROPOSED',
      actor: operator,
      note: `Rolled back worktree to known-good commit ${mission.rollbackRef}`
    });
  }

  saveFactoryMissions(missions);
  return { ok: true, mission };
}

export function listGovernedIntegrations(): GovernedIntegration[] {
  return readJsonStore<GovernedIntegration[]>(INTEGRATIONS_FILE, []);
}

export function registerGovernedIntegration(params: {
  integrationId: string;
  kind: GovernedIntegration['kind'];
  name: string;
  endpoint: string;
  version: string;
  authType: GovernedIntegration['authType'];
  permissions: string[];
  toolScopes: string[];
  timeoutMs?: number;
  maxPayloadBytes?: number;
  actor?: string;
}): { ok: true; integration: GovernedIntegration } | { ok: false; error: string } {
  const urlCheck = validateSafeOutboundUrl(params.endpoint, { allowLoopbackInDev: false });
  if (!urlCheck.ok) {
    return { ok: false, error: `Unsafe or invalid endpoint: ${urlCheck.error}` };
  }

  const list = listGovernedIntegrations();
  const integration: GovernedIntegration = {
    integrationId: params.integrationId,
    kind: params.kind,
    name: params.name,
    endpoint: params.endpoint,
    version: params.version,
    authType: params.authType,
    permissions: params.permissions,
    toolScopes: params.toolScopes,
    resourceLimits: {
      timeoutMs: params.timeoutMs || 5000,
      maxPayloadBytes: params.maxPayloadBytes || 262144
    },
    schemaValidated: true,
    trusted: false,
    revoked: false,
    lastHealthCheckAt: null,
    healthStatus: 'UNKNOWN',
    auditHistory: [
      {
        timestamp: new Date().toISOString(),
        actor: params.actor || 'operator:root-admin',
        action: 'REGISTERED_UNTRUSTED',
        detail: `Registered ${params.kind} integration v${params.version}; awaiting explicit trust approval.`
      }
    ]
  };

  const idx = list.findIndex(i => i.integrationId === params.integrationId);
  if (idx >= 0) list[idx] = integration;
  else list.push(integration);
  writeJsonStore(INTEGRATIONS_FILE, list);
  return { ok: true, integration };
}

export function setIntegrationTrustOrRevoke(
  integrationId: string,
  action: 'TRUST' | 'REVOKE',
  actor: string = 'operator:root-admin'
): { ok: true; integration: GovernedIntegration } | { ok: false; error: string } {
  const list = listGovernedIntegrations();
  const idx = list.findIndex(i => i.integrationId === integrationId);
  if (idx === -1) return { ok: false, error: 'Integration not found.' };

  const item = list[idx];
  if (action === 'TRUST') {
    if (item.revoked) return { ok: false, error: 'Cannot trust a revoked integration.' };
    item.trusted = true;
    item.auditHistory.push({
      timestamp: new Date().toISOString(),
      actor,
      action: 'EXPLICIT_TRUST_GRANTED',
      detail: 'Operator authorized scopes and limits.'
    });
  } else {
    item.trusted = false;
    item.revoked = true;
    item.healthStatus = 'REVOKED';
    item.auditHistory.push({
      timestamp: new Date().toISOString(),
      actor,
      action: 'REVOKED',
      detail: 'Integration access revoked.'
    });
  }

  writeJsonStore(INTEGRATIONS_FILE, list);
  return { ok: true, integration: item };
}
