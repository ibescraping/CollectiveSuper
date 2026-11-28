import crypto from 'crypto';
import { readJsonStore, writeJsonStore, withTransaction } from './sef/persistence.ts';
import { recordOtelEvent, deepRedactObject, redactSensitiveString } from './sef/observability.ts';

const AUDIT_LOGS_KEY = 'api_v1_audit_logs_v1';
const PREFERENCES_KEY = 'workspace_preferences_v1';
const MAX_AUDIT_ENTRIES = 1500;

export interface ApiAuditEntry {
  auditId: string;
  timestamp: string;
  actor: string;
  actorRole: string;
  endpoint: string;
  capabilityId: string;
  area: string;
  requestType: string;
  targetEntity: string;
  success: boolean;
  statusCode: number;
  errorDetails: string | null;
  traceId: string;
  sideEffects: string[];
  durationMs: number;
}

export interface WorkspacePreferences {
  darkMode: boolean;
  activeTab: string;
  selectedTerminalSessionId: string | null;
  defaultModelId: string;
  updatedAt: string;
  updatedBy: string;
}

export function appendApiAuditLog(entry: Omit<ApiAuditEntry, 'auditId'>): ApiAuditEntry {
  const sanitizedError = entry.errorDetails ? redactSensitiveString(entry.errorDetails).sanitized : null;
  const fullEntry: ApiAuditEntry = {
    auditId: `audit-${crypto.randomBytes(6).toString('hex')}`,
    ...entry,
    targetEntity: redactSensitiveString(entry.targetEntity || 'workspace').sanitized,
    errorDetails: sanitizedError,
    sideEffects: (entry.sideEffects || []).map(s => redactSensitiveString(s).sanitized)
  };

  try {
    withTransaction(() => {
      const existing = readJsonStore<ApiAuditEntry[]>(AUDIT_LOGS_KEY, []);
      existing.push(fullEntry);
      if (existing.length > MAX_AUDIT_ENTRIES) {
        existing.splice(0, existing.length - MAX_AUDIT_ENTRIES);
      }
      writeJsonStore(AUDIT_LOGS_KEY, existing);
    });
  } catch {
    // non-fatal if store locked briefly
  }

  try {
    recordOtelEvent({
      name: `api.v1.${entry.capabilityId}`,
      kind: 'SERVER',
      status: entry.success ? 'OK' : 'ERROR',
      traceId: entry.traceId,
      attribution: {
        operator: entry.actor,
        agent: entry.actor,
        machine: 'control-plane-api',
        runtimeIncarnation: 'api-v1-gateway',
        mission: entry.area,
        workspace: 'super-collective',
        permissionGrant: entry.actorRole
      },
      attributes: deepRedactObject({
        actorRole: entry.actorRole,
        endpoint: entry.endpoint,
        method: entry.requestType,
        targetEntity: fullEntry.targetEntity,
        statusCode: entry.statusCode,
        durationMs: entry.durationMs
      }) as Record<string, string | number | boolean>
    });
  } catch {
    // ignore otel recording error
  }

  return fullEntry;
}

export function queryApiAuditLogs(params?: {
  area?: string;
  actor?: string;
  capabilityId?: string;
  success?: boolean;
  q?: string;
  limit?: number;
  offset?: number;
}): {
  items: ApiAuditEntry[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
} {
  let rows = readJsonStore<ApiAuditEntry[]>(AUDIT_LOGS_KEY, []).slice().reverse();

  if (params?.area) {
    rows = rows.filter(r => r.area === params.area);
  }
  if (params?.actor) {
    rows = rows.filter(r => r.actor.toLowerCase().includes(params.actor!.toLowerCase()));
  }
  if (params?.capabilityId) {
    rows = rows.filter(r => r.capabilityId === params.capabilityId);
  }
  if (typeof params?.success === 'boolean') {
    rows = rows.filter(r => r.success === params.success);
  }
  if (params?.q && params.q.trim()) {
    const q = params.q.trim().toLowerCase();
    rows = rows.filter(
      r =>
        r.endpoint.toLowerCase().includes(q) ||
        r.capabilityId.toLowerCase().includes(q) ||
        r.targetEntity.toLowerCase().includes(q) ||
        r.actor.toLowerCase().includes(q) ||
        (r.errorDetails && r.errorDetails.toLowerCase().includes(q))
    );
  }

  const total = rows.length;
  const limit = Math.min(200, Math.max(1, Number(params?.limit) || 50));
  const offset = Math.max(0, Number(params?.offset) || 0);
  const items = rows.slice(offset, offset + limit);

  return {
    items,
    total,
    limit,
    offset,
    hasMore: offset + items.length < total
  };
}

export function getWorkspacePreferences(): WorkspacePreferences {
  return readJsonStore<WorkspacePreferences>(PREFERENCES_KEY, {
    darkMode: false,
    activeTab: 'dashboard',
    selectedTerminalSessionId: null,
    defaultModelId: 'gemini-3.8-flash',
    updatedAt: new Date().toISOString(),
    updatedBy: 'system'
  });
}

export function updateWorkspacePreferences(
  updates: Partial<Pick<WorkspacePreferences, 'darkMode' | 'activeTab' | 'selectedTerminalSessionId' | 'defaultModelId'>>,
  actor: string
): WorkspacePreferences {
  const current = getWorkspacePreferences();
  const next: WorkspacePreferences = {
    ...current,
    ...updates,
    updatedAt: new Date().toISOString(),
    updatedBy: actor
  };
  writeJsonStore(PREFERENCES_KEY, next);
  return next;
}
