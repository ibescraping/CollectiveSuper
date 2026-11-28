import crypto from 'crypto';
import { readJsonStore, writeJsonStore } from './persistence.ts';
import { getSharedProviderIntelligence, sanitizeProviderError } from './providers.ts';
import {
  BlackoutAgentId,
  BlackoutAgentState,
  BlackoutFindingRecord,
  BoundedExperimentRecord,
  ContradictionSearchResult,
  CveIntelItem,
  LiveResearchFeedEvent,
  SbomDiffSummary,
  SchedulerState,
  AssumptionAttackRecord
} from './blackoutTypes.ts';
import {
  emitResearchFeedEvent,
  ensureAgentsInitialized,
  getAgentState,
  listAgentStates,
  listFindings,
  listResearchFeed,
  readAgentWorkingMemory,
  runDiscoveryAgentStep,
  runJudgeReviewStep,
  runValidationAgentStep,
  saveAgentState,
  selectUnexploredSurfaceByJudge
} from './blackoutAgents.ts';
import {
  captureAndDiffSbom,
  ensureAssumptionMatrixSeeded,
  listAssumptionMatrix,
  listContradictionResults,
  listStoredCveIntel,
  runAllContradictionSearches,
  runCveReachabilityPipeline
} from './blackoutDiscoveryAndCve.ts';
import { listBoundedExperiments } from './blackoutExecEngine.ts';
import { redactSensitiveString } from './observability.ts';

const SCHEDULER_STORE_KEY = 'blackout_scheduler_state_v1';

let activeIntervalHandle: NodeJS.Timeout | null = null;
let cycleInFlight = false;

function defaultSchedulerState(): SchedulerState {
  return {
    status: 'IDLE',
    intervalSec: 45,
    maxCyclesBudget: 12,
    cyclesCompleted: 0,
    roleReversalEveryCycles: 3,
    currentRolesReversed: false,
    lastCycleId: null,
    lastCycleAt: null,
    nextScheduledAt: null,
    lastError: null,
    unexploredCampaignBias: null,
    timerActiveInProcess: false,
    healthStatus: 'STOPPED',
    updatedAt: new Date().toISOString()
  };
}

export function getSchedulerState(): SchedulerState {
  const saved = readJsonStore<SchedulerState>(SCHEDULER_STORE_KEY, defaultSchedulerState());
  // Honest reporting across container restarts: never claim active background execution if process timer is not alive
  const timerAlive = Boolean(activeIntervalHandle);
  if (saved.status === 'RUNNING' && !timerAlive && !cycleInFlight) {
    saved.status = 'PAUSED';
    saved.timerActiveInProcess = false;
    saved.healthStatus = 'PAUSED_BY_OPERATOR';
    saved.lastError = saved.lastError || 'Server process restarted; scheduler preserved state cleanly and awaits explicit resume.';
    writeJsonStore(SCHEDULER_STORE_KEY, saved);
  } else {
    saved.timerActiveInProcess = timerAlive;
  }
  return saved;
}

function saveSchedulerState(state: SchedulerState): SchedulerState {
  state.timerActiveInProcess = Boolean(activeIntervalHandle);
  state.updatedAt = new Date().toISOString();
  writeJsonStore(SCHEDULER_STORE_KEY, state);
  return state;
}

export function setAgentPausedOrStopped(
  agentId: BlackoutAgentId,
  action: 'START' | 'PAUSE' | 'RESUME' | 'STOP'
): BlackoutAgentState {
  const agent = getAgentState(agentId);
  if (action === 'PAUSE') {
    agent.paused = true;
    agent.status = 'PAUSED';
    agent.currentTask = 'Paused by operator';
  } else if (action === 'STOP') {
    agent.paused = true;
    agent.status = 'STOPPED';
    agent.currentTask = 'Stopped by operator';
  } else {
    agent.paused = false;
    agent.status = 'IDLE';
    agent.currentTask = action === 'RESUME' ? 'Resumed by operator' : 'Armed for research cycle';
  }
  saveAgentState(agent);
  return agent;
}

export function reverseResearcherAndValidatorRoles(): {
  scheduler: SchedulerState;
  agents: BlackoutAgentState[];
} {
  ensureAgentsInitialized();
  const state = getSchedulerState();
  const blackHat = getAgentState('black-hat');
  const challenger = getAgentState('challenger');

  const nextReversed = !state.currentRolesReversed;
  state.currentRolesReversed = nextReversed;
  blackHat.assignedRole = nextReversed ? 'INDEPENDENT_VALIDATION_RESEARCHER' : 'INDEPENDENT_FAILURE_RESEARCHER';
  challenger.assignedRole = nextReversed ? 'INDEPENDENT_FAILURE_RESEARCHER' : 'INDEPENDENT_VALIDATION_RESEARCHER';
  blackHat.roleReversedCycles += 1;
  challenger.roleReversedCycles += 1;
  saveAgentState(blackHat);
  saveAgentState(challenger);
  saveSchedulerState(state);

  emitResearchFeedEvent({
    eventType: 'ROLE_REVERSAL',
    agentId: 'scheduler',
    title: `Role Reversal Executed (Reversed=${nextReversed})`,
    detail: `black-hat=${blackHat.assignedRole}, challenger=${challenger.assignedRole}`
  });

  return { scheduler: state, agents: listAgentStates() };
}

export async function runAutonomousResearchCycle(options?: {
  reason?: string;
  forceEvenIfPaused?: boolean;
}): Promise<{
  ok: boolean;
  cycleId: string;
  finding?: BlackoutFindingRecord;
  geminiStatus?: string;
  skippedReason?: string;
  scheduler: SchedulerState;
}> {
  ensureAgentsInitialized();
  ensureAssumptionMatrixSeeded();

  const state = getSchedulerState();
  const cycleId = `cyc-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;

  if (cycleInFlight) {
    return { ok: false, cycleId, skippedReason: 'A research cycle is already executing.', scheduler: state };
  }
  if (!options?.forceEvenIfPaused && (state.status === 'PAUSED' || state.status === 'STOPPED')) {
    return { ok: false, cycleId, skippedReason: `Scheduler status is ${state.status}.`, scheduler: state };
  }
  if (state.cyclesCompleted >= state.maxCyclesBudget) {
    state.status = 'PAUSED';
    state.healthStatus = 'PAUSED_BY_OPERATOR';
    state.lastError = `Research cycle budget reached (${state.cyclesCompleted}/${state.maxCyclesBudget}). Increase budget to continue.`;
    saveSchedulerState(state);
    stopSchedulerTimerOnly();
    return { ok: false, cycleId, skippedReason: state.lastError, scheduler: state };
  }

  // Respect shared provider rate-limit / outage backoff cleanly
  const providerIntel = getSharedProviderIntelligence();
  if (providerIntel.backoffUntil && Date.parse(providerIntel.backoffUntil) > Date.now()) {
    state.status = 'SUSPENDED_PROVIDER';
    state.healthStatus = 'WAITING_PROVIDER_QUOTA';
    state.lastError = `Shared provider backoff active until ${providerIntel.backoffUntil} (${providerIntel.entitlementStatus}).`;
    saveSchedulerState(state);
    emitResearchFeedEvent({
      eventType: 'PROVIDER_EVENT',
      agentId: 'scheduler',
      title: 'Cycle Deferred Under Shared Provider Backoff',
      detail: state.lastError
    });
    return { ok: false, cycleId, skippedReason: state.lastError, scheduler: state };
  }

  cycleInFlight = true;
  try {
    // Periodic role reversal + Judge blind-spot unexplored area selection
    if (
      state.cyclesCompleted > 0 &&
      state.roleReversalEveryCycles > 0 &&
      state.cyclesCompleted % state.roleReversalEveryCycles === 0
    ) {
      reverseResearcherAndValidatorRoles();
      state.unexploredCampaignBias = selectUnexploredSurfaceByJudge();
    }

    const agents = listAgentStates();
    const discoveryAgent = agents.find(a => a.assignedRole === 'INDEPENDENT_FAILURE_RESEARCHER') || agents[0];
    const validationAgent = agents.find(a => a.assignedRole === 'INDEPENDENT_VALIDATION_RESEARCHER') || agents[1];
    const judgeAgent = agents.find(a => a.agentId === 'judge') || agents[2];

    if (discoveryAgent.paused || validationAgent.paused || judgeAgent.paused) {
      return {
        ok: false,
        cycleId,
        skippedReason: 'One or more agents are individually paused/stopped.',
        scheduler: state
      };
    }

    // Layer A: Discovery
    const discRes = await runDiscoveryAgentStep({
      actingAgentId: discoveryAgent.agentId,
      cycleId,
      unexploredSurfaceBias: state.unexploredCampaignBias
    });

    // Layer B: Independent Validation
    await runValidationAgentStep({
      actingAgentId: validationAgent.agentId,
      findingId: discRes.finding.findingId,
      cycleId
    });

    // Agent 3: Hostile Independent Judge
    const judgedFinding = await runJudgeReviewStep({
      findingId: discRes.finding.findingId,
      cycleId
    });

    state.cyclesCompleted += 1;
    state.lastCycleId = cycleId;
    state.lastCycleAt = new Date().toISOString();
    state.lastError = null;
    if (state.status === 'SUSPENDED_PROVIDER') {
      state.status = activeIntervalHandle ? 'RUNNING' : 'IDLE';
      state.healthStatus = 'HEALTHY';
    }
    if (activeIntervalHandle) {
      state.nextScheduledAt = new Date(Date.now() + state.intervalSec * 1000).toISOString();
    }
    saveSchedulerState(state);

    return {
      ok: true,
      cycleId,
      finding: judgedFinding,
      geminiStatus: discRes.geminiStatus,
      scheduler: state
    };
  } catch (err: any) {
    state.lastError = sanitizeProviderError(err?.message || String(err));
    saveSchedulerState(state);
    return { ok: false, cycleId, skippedReason: state.lastError, scheduler: state };
  } finally {
    cycleInFlight = false;
  }
}

function stopSchedulerTimerOnly() {
  if (activeIntervalHandle) {
    clearInterval(activeIntervalHandle);
    activeIntervalHandle = null;
  }
}

export function controlScheduler(params: {
  action: 'START_ALL' | 'PAUSE' | 'RESUME' | 'STOP_ALL' | 'UPDATE_BUDGET';
  intervalSec?: number;
  maxCyclesBudget?: number;
}): { scheduler: SchedulerState; agents: BlackoutAgentState[] } {
  ensureAgentsInitialized();
  const state = getSchedulerState();

  if (typeof params.intervalSec === 'number' && params.intervalSec >= 10 && params.intervalSec <= 3600) {
    state.intervalSec = Math.round(params.intervalSec);
  }
  if (typeof params.maxCyclesBudget === 'number' && params.maxCyclesBudget >= 1 && params.maxCyclesBudget <= 500) {
    state.maxCyclesBudget = Math.round(params.maxCyclesBudget);
  }

  if (params.action === 'START_ALL' || params.action === 'RESUME') {
    for (const id of ['black-hat', 'challenger', 'judge'] as BlackoutAgentId[]) {
      setAgentPausedOrStopped(id, 'RESUME');
    }
    stopSchedulerTimerOnly();
    state.status = 'RUNNING';
    state.healthStatus = 'HEALTHY';
    state.lastError = null;
    state.nextScheduledAt = new Date(Date.now() + state.intervalSec * 1000).toISOString();
    activeIntervalHandle = setInterval(() => {
      runAutonomousResearchCycle({ reason: 'scheduled_interval' }).catch(() => {});
    }, state.intervalSec * 1000);
    activeIntervalHandle.unref?.();

    emitResearchFeedEvent({
      eventType: 'INVESTIGATION',
      agentId: 'scheduler',
      title: `Autonomous Scheduler ${params.action === 'START_ALL' ? 'Started' : 'Resumed'}`,
      detail: `Interval=${state.intervalSec}s · Budget=${state.cyclesCompleted}/${state.maxCyclesBudget}`
    });
  } else if (params.action === 'PAUSE') {
    stopSchedulerTimerOnly();
    state.status = 'PAUSED';
    state.healthStatus = 'PAUSED_BY_OPERATOR';
    state.nextScheduledAt = null;
    for (const id of ['black-hat', 'challenger', 'judge'] as BlackoutAgentId[]) {
      setAgentPausedOrStopped(id, 'PAUSE');
    }
    emitResearchFeedEvent({
      eventType: 'INVESTIGATION',
      agentId: 'scheduler',
      title: 'Autonomous Scheduler Paused',
      detail: 'All three agents paused; SQLite state and working memories preserved.'
    });
  } else if (params.action === 'STOP_ALL') {
    stopSchedulerTimerOnly();
    state.status = 'STOPPED';
    state.healthStatus = 'STOPPED';
    state.nextScheduledAt = null;
    for (const id of ['black-hat', 'challenger', 'judge'] as BlackoutAgentId[]) {
      setAgentPausedOrStopped(id, 'STOP');
    }
    emitResearchFeedEvent({
      eventType: 'INVESTIGATION',
      agentId: 'scheduler',
      title: 'Autonomous Scheduler Stopped',
      detail: 'All agents stopped safely.'
    });
  }

  saveSchedulerState(state);
  return { scheduler: state, agents: listAgentStates() };
}

export async function getBlackoutLabSnapshot(options?: { refreshContradictions?: boolean }): Promise<{
  agents: BlackoutAgentState[];
  scheduler: SchedulerState;
  sharedProvider: ReturnType<typeof getSharedProviderIntelligence>;
  findings: BlackoutFindingRecord[];
  assumptions: AssumptionAttackRecord[];
  contradictions: ContradictionSearchResult[];
  executions: BoundedExperimentRecord[];
  cveIntel: CveIntelItem[];
  sbomDiff: SbomDiffSummary;
  feed: LiveResearchFeedEvent[];
  agentMemoryCounts: Record<BlackoutAgentId, number>;
}> {
  ensureAgentsInitialized();
  ensureAssumptionMatrixSeeded();

  let contradictions = listContradictionResults();
  if (contradictions.length === 0 || options?.refreshContradictions) {
    contradictions = await runAllContradictionSearches(Number(process.env.PORT) || 3000);
  }

  let cveIntel = listStoredCveIntel();
  let sbomDiff: SbomDiffSummary;
  if (cveIntel.length === 0) {
    const cveRes = await runCveReachabilityPipeline({ queryOsvLive: false });
    cveIntel = cveRes.items;
    sbomDiff = cveRes.sbomDiff;
  } else {
    sbomDiff = captureAndDiffSbom();
  }

  const agents = listAgentStates();
  const agentMemoryCounts: Record<BlackoutAgentId, number> = {
    'black-hat': readAgentWorkingMemory('black-hat', 100).length,
    challenger: readAgentWorkingMemory('challenger', 100).length,
    judge: readAgentWorkingMemory('judge', 100).length
  };

  return {
    agents,
    scheduler: getSchedulerState(),
    sharedProvider: getSharedProviderIntelligence(),
    findings: listFindings(),
    assumptions: listAssumptionMatrix(),
    contradictions,
    executions: listBoundedExperiments(40),
    cveIntel,
    sbomDiff,
    feed: listResearchFeed(80),
    agentMemoryCounts
  };
}

export async function exportBlackoutEvidenceBundle(): Promise<{
  exportedAt: string;
  markdown: string;
  jsonBundle: Record<string, any>;
}> {
  const snap = await getBlackoutLabSnapshot();
  const safeFindings = snap.findings;
  const mdLines = [
    '# PROJECT BLACKOUT — EVIDENCE & ADVERSARIAL RESEARCH EXPORT',
    `Exported: ${new Date().toISOString()}`,
    `Shared Provider Credential Source: ${snap.sharedProvider.credentialSource} (${snap.sharedProvider.entitlementStatus})`,
    `Browser Key Exposure: ${snap.sharedProvider.browserKeyExposure}`,
    '',
    '## Summary',
    `- Findings: ${safeFindings.length} (Confirmed: ${safeFindings.filter(f => f.classification === 'CONFIRMED').length}, Regression Verified: ${safeFindings.filter(f => f.classification === 'REGRESSION VERIFIED').length}, Rejected: ${safeFindings.filter(f => f.rejected).length})`,
    `- Contradictions Found: ${snap.contradictions.filter(c => c.contradictionFound).length}/${snap.contradictions.length}`,
    `- Bounded Executions Recorded: ${snap.executions.length}`,
    '',
    '## Findings Ledger',
    ...safeFindings.map(f =>
      [
        `### [${f.classification}] ${f.findingId} — ${f.title}`,
        `- Severity: ${f.severity} | Confidence: ${f.confidence} | Reproduction: ${f.reproductionStatus} | Judge: ${f.judgeReview.decision}`,
        `- Claim: ${f.claim}`,
        `- Counterargument: ${f.counterargument}`,
        `- Boundary Proof: ${f.boundaryProof}`,
        `- Evidence: ${f.evidence.join(' ; ')}`,
        `- Remediation: ${f.remediation.proposalSummary} (${f.remediation.status})`,
        `- Regression: ${f.regression.testSpec} (passed=${String(f.regression.passed)})`,
        ''
      ].join('\n')
    )
  ];

  const rawMarkdown = mdLines.join('\n');
  const safeMarkdown = redactSensitiveString(rawMarkdown).sanitized;
  const safeJson = JSON.parse(
    redactSensitiveString(
      JSON.stringify({
        exportedAt: new Date().toISOString(),
        scheduler: snap.scheduler,
        sharedProvider: snap.sharedProvider,
        agents: snap.agents,
        findings: snap.findings,
        contradictions: snap.contradictions,
        assumptions: snap.assumptions,
        cveIntel: snap.cveIntel,
        executions: snap.executions
      })
    ).sanitized
  );

  return {
    exportedAt: new Date().toISOString(),
    markdown: safeMarkdown,
    jsonBundle: safeJson
  };
}
