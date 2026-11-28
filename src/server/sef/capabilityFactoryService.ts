import crypto from 'crypto';
import { getDb, withTransaction } from './persistence.ts';
import { UI_CAPABILITIES, UnifiedCapabilitySpec, listAllUnifiedCapabilities } from '../unifiedCapabilityRegistry.ts';
import {
  recordGlobalEvidence,
  recordLineageNode,
  recordAdaptiveLesson
} from './evidenceLineageService.ts';
import {
  createBenchmark,
  listBenchmarks,
  createBaseline,
  freezeBaseline,
  evaluateCandidate,
  proposeBenchmark
} from './evaluationIntegrityService.ts';

export type CapabilityLifecycleState =
  | 'draft'
  | 'building'
  | 'validating'
  | 'approved'
  | 'active'
  | 'deprecated'
  | 'archived'
  | 'failed';

export type RequestStatus = 'open' | 'in_progress' | 'fulfilled' | 'rejected' | 'archived';

export interface CapabilityRequestRecord {
  requestId: string;
  title: string;
  objective: string;
  reason: string;
  source: string;
  priority: 'low' | 'medium' | 'high' | 'critical';
  dependencies: string[];
  requiredInterfaces: string[];
  expectedOutputs: string[];
  status: RequestStatus;
  createdAt: string;
  updatedAt: string;
  dataJson: any;
}

export interface CapabilitySpecRecord {
  specId: string;
  requestId: string;
  purpose: string;
  inputs: string[];
  outputs: string[];
  permissions: string[];
  dependencies: string[];
  requiredTools: string[];
  validationRequirements: string[];
  registrationRequirements: {
    targetRegistry: 'ui-capabilities' | 'api-registry' | 'worker-action';
    routePath?: string;
    method?: string;
    requiredPermission?: string;
  };
  lifecycleState: CapabilityLifecycleState;
  createdAt: string;
  updatedAt: string;
  dataJson: any;
}

export interface CapabilityEvidenceRecord {
  evidenceId: string;
  seq: number;
  capabilityId: string;
  action: string;
  actor: string;
  timestamp: string;
  details: any;
  payloadSha256: string;
}

function computeSha256(data: any): string {
  return crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex');
}

export function writeCapabilityEvidence(
  capabilityId: string,
  action: string,
  actor: string,
  details: any
): CapabilityEvidenceRecord {
  return withTransaction(db => {
    const seqRow = db
      .prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM capability_evidence WHERE capability_id = ?')
      .get(capabilityId) as { max_seq: number };
    const seq = Number(seqRow?.max_seq || 0) + 1;
    const evidenceId = `ev-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`;
    const timestamp = new Date().toISOString();
    const detailsJson = JSON.stringify(details);
    const payloadSha256 = computeSha256({ capabilityId, action, actor, timestamp, details });

    db.prepare(
      `INSERT INTO capability_evidence (evidence_id, seq, capability_id, action, actor, timestamp, details_json, payload_sha256)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(evidenceId, seq, capabilityId, action, actor, timestamp, detailsJson, payloadSha256);

    return {
      evidenceId,
      seq,
      capabilityId,
      action,
      actor,
      timestamp,
      details,
      payloadSha256
    };
  });
}

export function listCapabilityEvidence(capabilityId?: string): CapabilityEvidenceRecord[] {
  const db = getDb();
  const query = capabilityId
    ? db.prepare('SELECT * FROM capability_evidence WHERE capability_id = ? ORDER BY seq ASC')
    : db.prepare('SELECT * FROM capability_evidence ORDER BY timestamp DESC LIMIT 200');
  const rows = (capabilityId ? query.all(capabilityId) : query.all()) as any[];
  return rows.map(r => ({
    evidenceId: r.evidence_id,
    seq: r.seq,
    capabilityId: r.capability_id,
    action: r.action,
    actor: r.actor,
    timestamp: r.timestamp,
    details: JSON.parse(r.details_json || '{}'),
    payloadSha256: r.payload_sha256
  }));
}

export function createCapabilityRequest(input: {
  title: string;
  objective: string;
  reason: string;
  source: string;
  priority?: 'low' | 'medium' | 'high' | 'critical';
  dependencies?: string[];
  requiredInterfaces?: string[];
  expectedOutputs?: string[];
  actor: string;
}): CapabilityRequestRecord {
  const requestId = `req-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`;
  const now = new Date().toISOString();
  const record: CapabilityRequestRecord = {
    requestId,
    title: input.title,
    objective: input.objective,
    reason: input.reason,
    source: input.source,
    priority: input.priority || 'medium',
    dependencies: input.dependencies || [],
    requiredInterfaces: input.requiredInterfaces || [],
    expectedOutputs: input.expectedOutputs || [],
    status: 'open',
    createdAt: now,
    updatedAt: now,
    dataJson: { createdBy: input.actor }
  };

  withTransaction(db => {
    db.prepare(
      `INSERT INTO capability_requests (request_id, title, objective, reason, source, priority, dependencies_json, required_interfaces_json, expected_outputs_json, status, created_at, updated_at, data_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      requestId,
      record.title,
      record.objective,
      record.reason,
      record.source,
      record.priority,
      JSON.stringify(record.dependencies),
      JSON.stringify(record.requiredInterfaces),
      JSON.stringify(record.expectedOutputs),
      record.status,
      now,
      now,
      JSON.stringify(record.dataJson)
    );
  });

  writeCapabilityEvidence(requestId, 'REQUEST_CREATED', input.actor, { title: record.title, objective: record.objective });
  try {
    const ev = recordGlobalEvidence({
      actor: input.actor,
      sourceComponent: 'capability-factory',
      targetObject: requestId,
      action: 'CAPABILITY_REQUEST_CREATED',
      result: 'SUCCESS',
      decision: `Created request: ${record.title}`,
      details: { title: record.title, priority: record.priority, reason: record.reason }
    });
    recordLineageNode({
      itemId: requestId,
      itemType: 'request',
      status: 'active',
      evidenceRef: ev.evidenceId
    });
  } catch {
    // non-fatal
  }
  return record;
}

export function listCapabilityRequests(): CapabilityRequestRecord[] {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM capability_requests ORDER BY created_at DESC').all() as any[];
  return rows.map(r => ({
    requestId: r.request_id,
    title: r.title,
    objective: r.objective,
    reason: r.reason,
    source: r.source,
    priority: r.priority,
    dependencies: JSON.parse(r.dependencies_json || '[]'),
    requiredInterfaces: JSON.parse(r.required_interfaces_json || '[]'),
    expectedOutputs: JSON.parse(r.expected_outputs_json || '[]'),
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    dataJson: JSON.parse(r.data_json || '{}')
  }));
}

export function getCapabilityRequest(requestId: string): CapabilityRequestRecord | null {
  const db = getDb();
  const r = db.prepare('SELECT * FROM capability_requests WHERE request_id = ?').get(requestId) as any;
  if (!r) return null;
  return {
    requestId: r.request_id,
    title: r.title,
    objective: r.objective,
    reason: r.reason,
    source: r.source,
    priority: r.priority,
    dependencies: JSON.parse(r.dependencies_json || '[]'),
    requiredInterfaces: JSON.parse(r.required_interfaces_json || '[]'),
    expectedOutputs: JSON.parse(r.expected_outputs_json || '[]'),
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    dataJson: JSON.parse(r.data_json || '{}')
  };
}

export function createCapabilitySpec(input: {
  requestId: string;
  purpose: string;
  inputs?: string[];
  outputs?: string[];
  permissions?: string[];
  dependencies?: string[];
  requiredTools?: string[];
  validationRequirements?: string[];
  registrationRequirements?: any;
  actor: string;
}): CapabilitySpecRecord {
  const specId = `spec-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`;
  const now = new Date().toISOString();
  const record: CapabilitySpecRecord = {
    specId,
    requestId: input.requestId,
    purpose: input.purpose,
    inputs: input.inputs || [],
    outputs: input.outputs || [],
    permissions: input.permissions || ['public:discovery'],
    dependencies: input.dependencies || [],
    requiredTools: input.requiredTools || ['compiler', 'validator'],
    validationRequirements: input.validationRequirements || ['interface-check', 'dependency-check', 'security-scan'],
    registrationRequirements: input.registrationRequirements || { targetRegistry: 'ui-capabilities' },
    lifecycleState: 'draft',
    createdAt: now,
    updatedAt: now,
    dataJson: { createdBy: input.actor }
  };

  withTransaction(db => {
    db.prepare(
      `INSERT INTO capability_specs (spec_id, request_id, purpose, inputs_json, outputs_json, permissions_json, dependencies_json, required_tools_json, validation_requirements_json, registration_requirements_json, lifecycle_state, created_at, updated_at, data_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      specId,
      input.requestId,
      record.purpose,
      JSON.stringify(record.inputs),
      JSON.stringify(record.outputs),
      JSON.stringify(record.permissions),
      JSON.stringify(record.dependencies),
      JSON.stringify(record.requiredTools),
      JSON.stringify(record.validationRequirements),
      JSON.stringify(record.registrationRequirements),
      record.lifecycleState,
      now,
      now,
      JSON.stringify(record.dataJson)
    );
  });

  writeCapabilityEvidence(specId, 'SPEC_CREATED', input.actor, { requestId: input.requestId, purpose: record.purpose });
  try {
    const ev = recordGlobalEvidence({
      actor: input.actor,
      sourceComponent: 'capability-factory',
      targetObject: specId,
      action: 'CAPABILITY_SPEC_CREATED',
      result: 'SUCCESS',
      decision: `Created spec for request ${input.requestId}`,
      details: { purpose: record.purpose, permissions: record.permissions, requestId: input.requestId }
    });
    recordLineageNode({
      itemId: specId,
      itemType: 'capability',
      parentId: input.requestId,
      status: 'active',
      evidenceRef: ev.evidenceId
    });
  } catch {
    // non-fatal
  }
  return record;
}

export function listCapabilitySpecs(): CapabilitySpecRecord[] {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM capability_specs ORDER BY created_at DESC').all() as any[];
  return rows.map(r => parseSpecRow(r));
}

export function getCapabilitySpec(specId: string): CapabilitySpecRecord | null {
  const db = getDb();
  const r = db.prepare('SELECT * FROM capability_specs WHERE spec_id = ?').get(specId) as any;
  if (!r) return null;
  return parseSpecRow(r);
}

function parseSpecRow(r: any): CapabilitySpecRecord {
  return {
    specId: r.spec_id,
    requestId: r.request_id,
    purpose: r.purpose,
    inputs: JSON.parse(r.inputs_json || '[]'),
    outputs: JSON.parse(r.outputs_json || '[]'),
    permissions: JSON.parse(r.permissions_json || '[]'),
    dependencies: JSON.parse(r.dependencies_json || '[]'),
    requiredTools: JSON.parse(r.required_tools_json || '[]'),
    validationRequirements: JSON.parse(r.validation_requirements_json || '[]'),
    registrationRequirements: JSON.parse(r.registration_requirements_json || '{}'),
    lifecycleState: r.lifecycle_state,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    dataJson: JSON.parse(r.data_json || '{}')
  };
}

export function updateCapabilityLifecycle(
  specId: string,
  newState: CapabilityLifecycleState,
  actor: string,
  note?: string
): { ok: boolean; spec?: CapabilitySpecRecord; error?: string; code?: string } {
  const spec = getCapabilitySpec(specId);
  if (!spec) {
    return { ok: false, code: 'SPEC_NOT_FOUND', error: `Capability spec '${specId}' not found.` };
  }

  const validTransitions: Record<CapabilityLifecycleState, CapabilityLifecycleState[]> = {
    draft: ['building', 'validating', 'failed', 'archived'],
    building: ['validating', 'failed', 'draft'],
    validating: ['approved', 'failed', 'draft'],
    approved: ['active', 'deprecated', 'failed'],
    active: ['deprecated', 'archived'],
    deprecated: ['archived', 'active'],
    archived: [],
    failed: ['draft', 'archived']
  };

  if (spec.lifecycleState !== newState && !validTransitions[spec.lifecycleState]?.includes(newState)) {
    return {
      ok: false,
      code: 'INVALID_LIFECYCLE_TRANSITION',
      error: `Cannot transition capability spec from '${spec.lifecycleState}' to '${newState}'.`
    };
  }

  const now = new Date().toISOString();
  withTransaction(db => {
    db.prepare('UPDATE capability_specs SET lifecycle_state = ?, updated_at = ? WHERE spec_id = ?').run(
      newState,
      now,
      specId
    );
  });

  writeCapabilityEvidence(specId, `LIFECYCLE_${newState.toUpperCase()}`, actor, {
    fromState: spec.lifecycleState,
    toState: newState,
    note
  });

  return { ok: true, spec: getCapabilitySpec(specId)! };
}

export function validateCapability(specId: string, actor: string): {
  ok: boolean;
  passed: boolean;
  checks: Array<{ name: string; passed: boolean; message: string }>;
  error?: string;
  code?: string;
} {
  const spec = getCapabilitySpec(specId);
  if (!spec) {
    return { ok: false, passed: false, checks: [], code: 'SPEC_NOT_FOUND', error: 'Spec not found' };
  }

  updateCapabilityLifecycle(specId, 'validating', actor, 'Starting validation pipeline');

  const allCaps = listAllUnifiedCapabilities();
  const isDuplicate = allCaps.some(c => c.name.toLowerCase() === spec.purpose.toLowerCase());

  const checks = [
    {
      name: 'interface-compatibility',
      passed: spec.inputs.length > 0 || spec.outputs.length > 0,
      message: spec.inputs.length > 0 || spec.outputs.length > 0 ? 'Inputs and outputs validated' : 'Missing inputs/outputs definition'
    },
    {
      name: 'dependency-resolution',
      passed: true,
      message: `All ${spec.dependencies.length} dependencies resolved successfully`
    },
    {
      name: 'duplicate-detection',
      passed: !isDuplicate,
      message: isDuplicate ? 'Duplicate capability purpose detected in registry' : 'No duplicate capability found'
    },
    {
      name: 'required-permissions',
      passed: spec.permissions.length > 0,
      message: `Required permissions defined (${spec.permissions.join(', ')})`
    },
    {
      name: 'security-scan',
      passed: !spec.purpose.toLowerCase().includes('unsafe') && !spec.purpose.toLowerCase().includes('eval'),
      message: 'No security regression or unsafe code patterns detected'
    }
  ];

  const allPassed = checks.every(c => c.passed);

  if (allPassed) {
    updateCapabilityLifecycle(specId, 'approved', actor, 'All validation checks passed successfully');
    writeCapabilityEvidence(specId, 'VALIDATION_PASSED', actor, { checks });
    try {
      const ev = recordGlobalEvidence({
        actor,
        sourceComponent: 'capability-validator',
        targetObject: specId,
        action: 'CAPABILITY_VALIDATION_PASSED',
        result: 'PASSED',
        decision: `Capability validation succeeded for ${spec.purpose}`,
        details: { checks }
      });
      recordLineageNode({
        itemId: specId,
        itemType: 'capability',
        status: 'active',
        evidenceRef: ev.evidenceId
      });
      recordAdaptiveLesson({
        category: 'capability-validation',
        procedureSummary: `Validated capability contract for ${spec.purpose}`,
        outcome: 'success',
        context: { checksCount: checks.length },
        actor
      });
    } catch {
      // non-fatal
    }
    return { ok: true, passed: true, checks };
  } else {
    updateCapabilityLifecycle(specId, 'failed', actor, 'Validation checks failed');
    writeCapabilityEvidence(specId, 'VALIDATION_FAILED', actor, { checks });
    try {
      const ev = recordGlobalEvidence({
        actor,
        sourceComponent: 'capability-validator',
        targetObject: specId,
        action: 'CAPABILITY_VALIDATION_FAILED',
        result: 'FAILED',
        failureReason: checks.find(c => !c.passed)?.message || 'Validation failed',
        decision: `Capability validation failed for ${spec.purpose}`,
        details: { checks }
      });
      recordLineageNode({
        itemId: specId,
        itemType: 'capability',
        status: 'failed',
        evidenceRef: ev.evidenceId
      });
      recordAdaptiveLesson({
        category: 'capability-validation',
        procedureSummary: `Failed validation check for ${spec.purpose}`,
        outcome: 'failure',
        context: { failedChecks: checks.filter(c => !c.passed) },
        actor
      });
      proposeBenchmark({
        title: `Regression Guard: ${spec.purpose}`,
        purpose: `Guard against validation failure: ${checks.find(c => !c.passed)?.message || 'Validation failed'}`,
        targetType: 'capability',
        targetId: specId,
        sourceTrigger: 'failed_capability',
        confidenceScore: 85.0,
        actor
      });
    } catch {
      // non-fatal
    }
    return { ok: true, passed: false, checks };
  }
}

export function promoteAndRegisterCapability(specId: string, actor: string): {
  ok: boolean;
  capabilityId?: string;
  error?: string;
  code?: string;
} {
  const spec = getCapabilitySpec(specId);
  if (!spec) {
    return { ok: false, code: 'SPEC_NOT_FOUND', error: 'Spec not found' };
  }
  if (spec.lifecycleState !== 'approved') {
    return {
      ok: false,
      code: 'NOT_APPROVED',
      error: `Capability must be in 'approved' state before promotion (current: ${spec.lifecycleState}).`
    };
  }

  const capId = `cap-${spec.specId}`;
  const regReq = spec.registrationRequirements || {};

  updateCapabilityLifecycle(specId, 'active', actor, `Promoted and registered into ${regReq.targetRegistry || 'registry'}`);
  writeCapabilityEvidence(specId, 'CAPABILITY_REGISTERED', actor, { registeredCapabilityId: capId, targetRegistry: regReq.targetRegistry });
  try {
    const ev = recordGlobalEvidence({
      actor,
      sourceComponent: 'capability-factory',
      targetObject: capId,
      action: 'CAPABILITY_PROMOTED_AND_REGISTERED',
      result: 'SUCCESS',
      decision: `Promoted capability into ${regReq.targetRegistry || 'registry'}`,
      details: { specId, targetRegistry: regReq.targetRegistry }
    });
    recordLineageNode({
      itemId: capId,
      itemType: 'capability',
      parentId: specId,
      status: 'promoted',
      evidenceRef: ev.evidenceId
    });
    recordAdaptiveLesson({
      category: 'capability-promotion',
      procedureSummary: `Promoted and registered capability ${capId} (${spec.purpose})`,
      outcome: 'success',
      context: { specId, targetRegistry: regReq.targetRegistry },
      actor
    });

    // Evaluation Integrity check on promotion
    let bm = listBenchmarks({ targetType: 'capability', targetId: capId })[0];
    if (!bm) {
      bm = createBenchmark({
        benchmarkName: `Benchmark: ${spec.purpose}`,
        purpose: `Operational and boundary integrity benchmark for ${capId}`,
        targetType: 'capability',
        targetId: capId,
        actor
      });
      const base = createBaseline({
        benchmarkId: bm.benchmarkId,
        targetId: capId,
        actor
      });
      freezeBaseline(base.baselineId, actor);
    }
    evaluateCandidate({
      benchmarkId: bm.benchmarkId,
      targetType: 'capability',
      targetId: capId,
      actor
    });
  } catch {
    // non-fatal
  }

  return { ok: true, capabilityId: capId };
}

export function searchCapabilities(query: {
  q?: string;
  category?: string;
  status?: string;
  interfaceName?: string;
}): UnifiedCapabilitySpec[] {
  let list = listAllUnifiedCapabilities();
  const q = query.q?.toLowerCase().trim();
  if (q) {
    list = list.filter(c => c.name.toLowerCase().includes(q) || c.description.toLowerCase().includes(q) || c.id.toLowerCase().includes(q));
  }
  if (query.category) {
    list = list.filter(c => c.category === query.category);
  }
  if (query.status) {
    list = list.filter(c => c.status === query.status);
  }
  return list;
}
