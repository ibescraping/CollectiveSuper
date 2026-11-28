import crypto from 'crypto';
import type { Response } from 'express';
import { AuthenticatedPrincipal, getPrincipalCapabilities } from './sef/auth.ts';
import { CHIEF_ENGINEER_CONTROL_ACTIONS, ChiefEngineerControlActionSpec } from './chiefEngineerRegistry.ts';

export type ApiCapabilityArea =
  | 'api-discovery'
  | 'navigation'
  | 'auth'
  | 'workspace'
  | 'data-roadmap'
  | 'settings'
  | 'ai-developer'
  | 'chief-engineer-control'
  | 'missions-agents'
  | 'terminal-runtime'
  | 'machines-infrastructure'
  | 'models-providers'
  | 'knowledge-exchange'
  | 'red-team-blackout'
  | 'filter-intelligence'
  | 'blue-team-provenance'
  | 'big5-persistence'
  | 'observability-audit'
  | 'brain'
  | 'benchmarks'
  | 'portability'
  | 'modules'
  | 'durable-execution'
  | 'council';

export type ApiOperationKind =
  | 'collection'
  | 'item'
  | 'action'
  | 'read'
  | 'mutation'
  | 'status'
  | 'health'
  | 'export'
  | 'search';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface FieldSchema {
  type: 'string' | 'number' | 'boolean' | 'array' | 'object';
  required?: boolean;
  enumValues?: string[];
  minLength?: number;
  maxLength?: number;
  min?: number;
  max?: number;
  description: string;
}

export interface ApiErrorStateSpec {
  status: number;
  code: string;
  condition: string;
}

export interface ApiCapabilityDefinition {
  id: string;
  version: 'v1';
  area: ApiCapabilityArea;
  kind: ApiOperationKind;
  method: HttpMethod;
  path: string;
  legacyPath?: string;
  summary: string;
  description: string;
  uiTriggerSource: string;
  authRequired: boolean;
  requiredCapabilities: string[];
  idempotent: boolean;
  idempotencyNote: string;
  rateLimitNote: string;
  pathParamsSchema?: Record<string, FieldSchema>;
  querySchema?: Record<string, FieldSchema>;
  requestBodySchema?: Record<string, FieldSchema>;
  responseSchemaDescription: string;
  errorStates: ApiErrorStateSpec[];
  sideEffects: string[];
  supportsSearch?: boolean;
  supportsSort?: boolean;
  supportsPagination?: boolean;
  requestExample: {
    method: HttpMethod;
    path: string;
    headers?: Record<string, string>;
    body?: any;
  };
  responseExample: any;
  errorExample: any;
  lastUpdatedAt: string;
}

export interface StandardPaginationMeta {
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

export interface StandardPermissionsMeta {
  authenticated: boolean;
  principalId: string | null;
  role: string | null;
  required: string[];
  granted: string[];
}

export interface StandardApiEnvelope<T = any> {
  success: boolean;
  data: T | null;
  error: {
    code: string;
    message: string;
    details?: string[];
  } | null;
  meta: {
    version: 'v1';
    capabilityId: string;
    endpoint: string;
    method: string;
    area: ApiCapabilityArea;
    idempotent: boolean;
    durationMs: number;
  };
  pagination: StandardPaginationMeta | null;
  permissions: StandardPermissionsMeta;
  traceId: string;
  timestamp: string;
}

const REGISTRY_UPDATED_AT = '2026-11-23T19:30:00.000Z';

function def(spec: Omit<ApiCapabilityDefinition, 'version' | 'lastUpdatedAt' | 'rateLimitNote'> & {
  rateLimitNote?: string;
}): ApiCapabilityDefinition {
  return {
    version: 'v1',
    lastUpdatedAt: REGISTRY_UPDATED_AT,
    rateLimitNote: spec.rateLimitNote || 'Standard server limits apply; AI provider calls honor Gemini RPM/TPM quotas.',
    ...spec
  };
}

/**
 * AUTHORITATIVE SINGLE-SOURCE-OF-TRUTH CAPABILITY REGISTRY
 * Drives: (1) Express /api/v1/* router mounting, (2) GET /api/v1/manifest, (3) API Endpoints UI page.
 */
export const CAPABILITY_REGISTRY: ApiCapabilityDefinition[] = [
  // =========================================================================
  // 1. API DISCOVERY, HEALTH & AUDIT
  // =========================================================================
  def({
    id: 'api.manifest.get',
    area: 'api-discovery',
    kind: 'read',
    method: 'GET',
    path: '/api/v1/manifest',
    summary: 'Machine-readable API capability manifest',
    description: 'Returns the complete synchronized registry of every /api/v1/* endpoint, request/response schemas, UI trigger mappings, permissions, and examples for external agent discovery.',
    uiTriggerSource: 'ApiEndpointsView (initial load & Export JSON Manifest button)',
    authRequired: false,
    requiredCapabilities: ['public:discovery'],
    idempotent: true,
    idempotencyNote: 'Read-only discovery; safe to poll repeatedly.',
    querySchema: {
      area: { type: 'string', description: 'Optional filter by capability area.' },
      q: { type: 'string', maxLength: 120, description: 'Optional keyword search across capability IDs and paths.' }
    },
    responseSchemaDescription: 'Structured API manifest containing version, auth guidance, areas, and capability definitions array.',
    errorStates: [{ status: 400, code: 'VALIDATION_ERROR', condition: 'Invalid query parameter type.' }],
    sideEffects: ['Appends audit entry in api-audit-logs store.'],
    supportsSearch: true,
    requestExample: { method: 'GET', path: '/api/v1/manifest' },
    responseExample: { apiVersion: 'v1', basePath: '/api/v1', totalCapabilities: 96, capabilities: ['...'] },
    errorExample: { success: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid query parameter' } }
  }),
  def({
    id: 'api.health.get',
    area: 'api-discovery',
    kind: 'health',
    method: 'GET',
    path: '/api/v1/health',
    summary: 'API & control-plane health probe',
    description: 'Verifies Express API responsiveness, persistence availability, sandbox status, and registry completeness.',
    uiTriggerSource: 'External agents & TerminalTopBar health checks',
    authRequired: false,
    requiredCapabilities: ['public:discovery'],
    idempotent: true,
    idempotencyNote: 'Read-only liveness/readiness check.',
    responseSchemaDescription: 'Object with serverStatus, uptimeSeconds, apiVersion, registryCount, persistenceStatus, and sandboxStatus.',
    errorStates: [],
    sideEffects: ['Records audit entry.'],
    requestExample: { method: 'GET', path: '/api/v1/health' },
    responseExample: { serverStatus: 'OK', apiVersion: 'v1', registeredCapabilities: 96, uptimeSeconds: 12.4 },
    errorExample: { success: false, error: { code: 'INTERNAL_ERROR', message: 'Health probe error' } }
  }),
  def({
    id: 'api.audit.list',
    area: 'observability-audit',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/audit-logs',
    summary: 'Query API v1 audit logs',
    description: 'Retrieves chronological API execution audit records with actor, endpoint, targetEntity, success/failure status, errorDetails, traceId, and sideEffects.',
    uiTriggerSource: 'ApiEndpointsView (Audit Logs sub-tab & refresh button)',
    authRequired: true,
    requiredCapabilities: ['audit:read'],
    idempotent: true,
    idempotencyNote: 'Read-only query.',
    supportsSearch: true,
    supportsPagination: true,
    querySchema: {
      area: { type: 'string', description: 'Filter by capability area.' },
      actor: { type: 'string', description: 'Filter by actor principalId.' },
      capabilityId: { type: 'string', description: 'Filter by capabilityId.' },
      q: { type: 'string', maxLength: 120, description: 'Search text across endpoint, target, or error.' },
      limit: { type: 'number', min: 1, max: 200, description: 'Max records to return (default 50).' },
      offset: { type: 'number', min: 0, description: 'Pagination offset (default 0).' }
    },
    responseSchemaDescription: 'Array of ApiAuditEntry items with pagination metadata.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing or invalid Bearer token.' }],
    sideEffects: ['Records audit query trace.'],
    requestExample: { method: 'GET', path: '/api/v1/audit-logs?limit=20', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { items: [{ auditId: 'audit-1a2b', capabilityId: 'roadmap.list', success: true }], total: 1 },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),

  // =========================================================================
  // 2. NAVIGATION & SETTINGS / PREFERENCES
  // =========================================================================
  def({
    id: 'navigation.tabs.list',
    area: 'navigation',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/navigation/tabs',
    summary: 'List UI navigation sections & active tab',
    description: 'Returns all sidebar/top-bar navigation sections including Dashboard, AI Developer, Projects, Missions, Machines, Models, Knowledge, Activity, Red Team, Blue Team, and API Endpoints.',
    uiTriggerSource: 'App.tsx Left Sidebar & TerminalTopBar mobile nav',
    authRequired: false,
    requiredCapabilities: ['public:discovery'],
    idempotent: true,
    idempotencyNote: 'Read-only navigation catalog.',
    responseSchemaDescription: 'Current activeTab plus array of tab descriptors with id, label, and authRequired flags.',
    errorStates: [],
    sideEffects: ['Records audit log.'],
    requestExample: { method: 'GET', path: '/api/v1/navigation/tabs' },
    responseExample: { activeTab: 'dashboard', tabs: [{ id: 'api-endpoints', label: 'API Endpoints' }] },
    errorExample: { success: false, error: { code: 'INTERNAL_ERROR', message: 'Failed to list tabs' } }
  }),
  def({
    id: 'navigation.navigate',
    area: 'navigation',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/navigation/navigate',
    summary: 'Navigate active workspace tab',
    description: 'Persists and validates navigation to a named workspace section (used when clicking sidebar nav items or quick-jump links in Dashboard/RedTeam/BlueTeam/Machines).',
    uiTriggerSource: 'Sidebar buttons, DashboardView quick links, TerminalConsole provisioning shortcut, RedTeam/BlueTeam cross-links',
    authRequired: true,
    requiredCapabilities: ['settings:write'],
    idempotent: true,
    idempotencyNote: 'Setting the same target tab multiple times yields the same preference state.',
    requestBodySchema: {
      tab: {
        type: 'string',
        required: true,
        enumValues: [
          'dashboard',
          'ai-developer',
          'chief-engineer-control',
          'projects',
          'missions',
          'machines',
          'models',
          'knowledge',
          'activity',
          'red-team',
          'blue-team',
          'api-endpoints',
          'project-brain',
          'benchmarks'
        ],
        description: 'Target UI workspace tab ID.'
      }
    },
    responseSchemaDescription: 'Updated WorkspacePreferences object reflecting the new activeTab.',
    errorStates: [
      { status: 400, code: 'VALIDATION_ERROR', condition: 'Unknown or missing tab identifier.' },
      { status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }
    ],
    sideEffects: ['Updates persisted workspace_preferences_v1 activeTab.'],
    requestExample: { method: 'POST', path: '/api/v1/navigation/navigate', headers: { Authorization: 'Bearer <token>' }, body: { tab: 'api-endpoints' } },
    responseExample: { activeTab: 'api-endpoints', darkMode: false },
    errorExample: { success: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid tab enum' } }
  }),
  def({
    id: 'settings.preferences.get',
    area: 'settings',
    kind: 'read',
    method: 'GET',
    path: '/api/v1/settings/preferences',
    summary: 'Read UI & workspace preferences',
    description: 'Retrieves persisted workspace UI settings including darkMode, activeTab, selectedTerminalSessionId, and defaultModelId.',
    uiTriggerSource: 'App.tsx theme initialization & terminal/model preference selectors',
    authRequired: false,
    requiredCapabilities: ['public:discovery'],
    idempotent: true,
    idempotencyNote: 'Read-only preference fetch.',
    responseSchemaDescription: 'WorkspacePreferences JSON object.',
    errorStates: [],
    sideEffects: ['Records audit entry.'],
    requestExample: { method: 'GET', path: '/api/v1/settings/preferences' },
    responseExample: { darkMode: true, activeTab: 'dashboard', defaultModelId: 'gemini-3.8-flash' },
    errorExample: { success: false, error: { code: 'INTERNAL_ERROR', message: 'Failed to load preferences' } }
  }),
  def({
    id: 'settings.preferences.update',
    area: 'settings',
    kind: 'mutation',
    method: 'PUT',
    path: '/api/v1/settings/preferences',
    summary: 'Update dark mode, active tab, or default model',
    description: 'Persists workspace preferences (darkMode boolean toggle, activeTab, selectedTerminalSessionId, or defaultModelId).',
    uiTriggerSource: 'TerminalTopBar Dark/Light Mode toggle button, AiDeveloperView model dropdown',
    authRequired: true,
    requiredCapabilities: ['settings:write'],
    idempotent: true,
    idempotencyNote: 'Same preference payload produces identical saved state.',
    requestBodySchema: {
      darkMode: { type: 'boolean', description: 'Enable dark mode theme.' },
      activeTab: { type: 'string', description: 'Active workspace tab ID.' },
      selectedTerminalSessionId: { type: 'string', description: 'Preferred terminal session ID.' },
      defaultModelId: { type: 'string', description: 'Preferred Gemini/provider model ID.' }
    },
    responseSchemaDescription: 'Updated WorkspacePreferences record.',
    errorStates: [{ status: 400, code: 'VALIDATION_ERROR', condition: 'Invalid field type.' }],
    sideEffects: ['Writes workspace_preferences_v1 JSON store.'],
    requestExample: { method: 'PUT', path: '/api/v1/settings/preferences', headers: { Authorization: 'Bearer <token>' }, body: { darkMode: true } },
    responseExample: { darkMode: true, activeTab: 'dashboard', updatedAt: '2026-11-23T19:30:00.000Z' },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'settings.autonomy.get',
    area: 'settings',
    kind: 'read',
    method: 'GET',
    path: '/api/v1/settings/autonomy',
    legacyPath: '/api/sef/autonomy',
    summary: 'Get current SEF autonomy mode & permissions',
    description: 'Returns active AutonomyPermissions policy (NORMAL, DEVELOPER, EXTREME_EXPERIMENTAL) and security lock posture.',
    uiTriggerSource: 'MissionsAgentsView Autonomy Mode Governance Strip',
    authRequired: true,
    requiredCapabilities: ['settings:read'],
    idempotent: true,
    idempotencyNote: 'Read-only status read.',
    responseSchemaDescription: 'AutonomyPermissions object.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Records audit entry.'],
    requestExample: { method: 'GET', path: '/api/v1/settings/autonomy', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { mode: 'NORMAL', securityControlsLockedOn: true },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'settings.autonomy.set',
    area: 'settings',
    kind: 'mutation',
    method: 'POST',
    path: '/api/v1/settings/autonomy',
    legacyPath: '/api/sef/autonomy',
    summary: 'Set SEF autonomy mode',
    description: 'Updates platform autonomy mode to NORMAL, DEVELOPER, or EXTREME_EXPERIMENTAL while keeping security controls locked on.',
    uiTriggerSource: 'MissionsAgentsView NORMAL / DEVELOPER / EXTREME_EXPERIMENTAL mode buttons',
    authRequired: true,
    requiredCapabilities: ['settings:write'],
    idempotent: true,
    idempotencyNote: 'Setting an already active mode is idempotent.',
    requestBodySchema: {
      mode: {
        type: 'string',
        required: true,
        enumValues: ['NORMAL', 'DEVELOPER', 'EXTREME_EXPERIMENTAL'],
        description: 'Target autonomy governance mode.'
      }
    },
    responseSchemaDescription: 'Updated AutonomyPermissions policy.',
    errorStates: [{ status: 400, code: 'VALIDATION_ERROR', condition: 'mode not in allowed enum.' }],
    sideEffects: ['Persists autonomy-mode.json and emits OTel audit event.'],
    requestExample: { method: 'POST', path: '/api/v1/settings/autonomy', headers: { Authorization: 'Bearer <token>' }, body: { mode: 'DEVELOPER' } },
    responseExample: { mode: 'DEVELOPER', canEditAssignedWorkspace: true, securityControlsLockedOn: true },
    errorExample: { success: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid mode' } }
  }),

  // =========================================================================
  // 3. AUTHENTICATION & EXTERNAL AGENT TOKENS
  // =========================================================================
  def({
    id: 'auth.status.get',
    area: 'auth',
    kind: 'status',
    method: 'GET',
    path: '/api/v1/auth/status',
    legacyPath: '/api/sef/auth/status',
    summary: 'Check operator auth claim & current token status',
    description: 'Reports whether SEF_OPERATOR_PASSCODE is configured, whether initial passcode was claimed, and verifies the supplied Bearer token if present.',
    uiTriggerSource: 'App.tsx auth bootstrap & TerminalTopBar auth indicator',
    authRequired: false,
    requiredCapabilities: ['public:discovery'],
    idempotent: true,
    idempotencyNote: 'Read-only status check.',
    responseSchemaDescription: '{ envPasscodeConfigured, claimed, claimRequired, authenticated, principal }',
    errorStates: [],
    sideEffects: ['Records audit entry.'],
    requestExample: { method: 'GET', path: '/api/v1/auth/status' },
    responseExample: { envPasscodeConfigured: false, claimed: true, claimRequired: false, authenticated: false, principal: null },
    errorExample: { success: false, error: { code: 'INTERNAL_ERROR', message: 'Auth check failed' } }
  }),
  def({
    id: 'auth.claim',
    area: 'auth',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/auth/claim',
    legacyPath: '/api/sef/auth/claim',
    summary: 'Claim initial root operator passcode',
    description: 'One-time bootstrap claim setting the root operator passcode (scrypt hashed) when SEF_OPERATOR_PASSCODE env var is unset and unclaimed.',
    uiTriggerSource: 'App.tsx Operator Authentication form ("Claim & Sign In" button)',
    authRequired: false,
    requiredCapabilities: ['public:discovery'],
    idempotent: false,
    idempotencyNote: 'Non-idempotent: fails with 403 ALREADY_CLAIMED once claimed.',
    requestBodySchema: {
      passcode: { type: 'string', required: true, minLength: 8, maxLength: 128, description: 'Initial passcode (min 8 chars).' }
    },
    responseSchemaDescription: '{ token, principal } Bearer session credentials (token redacted from logs).',
    errorStates: [
      { status: 400, code: 'WEAK_PASSCODE', condition: 'Passcode shorter than 8 chars.' },
      { status: 403, code: 'ALREADY_CLAIMED', condition: 'Root passcode already claimed or env passcode configured.' }
    ],
    sideEffects: ['Writes operator_auth_claim_v1 scrypt hash on server.'],
    requestExample: { method: 'POST', path: '/api/v1/auth/claim', body: { passcode: 'my-strong-passcode-123' } },
    responseExample: { token: '<bearer-token>', principal: { principalId: 'operator:root-admin', role: 'operator-admin' } },
    errorExample: { success: false, error: { code: 'ALREADY_CLAIMED', message: 'Operator passcode already claimed.' } }
  }),
  def({
    id: 'auth.login',
    area: 'auth',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/auth/login',
    legacyPath: '/api/sef/auth/login',
    summary: 'Sign in with operator passcode',
    description: 'Verifies operator passcode against configured secret or claimed scrypt hash and mints a 12-hour HMAC-signed Bearer token.',
    uiTriggerSource: 'App.tsx Operator Authentication form ("Sign In" button)',
    authRequired: false,
    requiredCapabilities: ['public:discovery'],
    idempotent: true,
    idempotencyNote: 'Repeated valid logins mint fresh signed tokens without corrupting state.',
    requestBodySchema: {
      passcode: { type: 'string', required: true, minLength: 1, maxLength: 128, description: 'Configured operator passcode.' }
    },
    responseSchemaDescription: '{ token, principal }',
    errorStates: [
      { status: 401, code: 'INVALID_CREDENTIALS', condition: 'Passcode mismatch.' },
      { status: 409, code: 'CLAIM_REQUIRED', condition: 'No passcode configured or claimed yet.' }
    ],
    sideEffects: ['Logs authentication event (never logs passcode or token).'],
    requestExample: { method: 'POST', path: '/api/v1/auth/login', body: { passcode: '***' } },
    responseExample: { token: '<bearer-token>', principal: { principalId: 'operator:root-admin', role: 'operator-admin' } },
    errorExample: { success: false, error: { code: 'INVALID_CREDENTIALS', message: 'Invalid operator passcode.' } }
  }),
  def({
    id: 'auth.agent-tokens.list',
    area: 'auth',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/auth/agent-tokens',
    summary: 'List minted external agent tokens',
    description: 'Lists issued external-agent Bearer token metadata (tokenId, label, capabilities, revocation status; raw token strings are never re-exposed).',
    uiTriggerSource: 'ApiEndpointsView External Agent Access panel',
    authRequired: true,
    requiredCapabilities: ['auth:manage'],
    idempotent: true,
    idempotencyNote: 'Read-only metadata list.',
    supportsPagination: true,
    responseSchemaDescription: 'Array of ExternalAgentTokenRecord items.',
    errorStates: [
      { status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' },
      { status: 403, code: 'FORBIDDEN', condition: 'Requires auth:manage capability.' }
    ],
    sideEffects: ['Records audit entry.'],
    requestExample: { method: 'GET', path: '/api/v1/auth/agent-tokens', headers: { Authorization: 'Bearer <operator-token>' } },
    responseExample: [{ tokenId: 'agtok-1234', label: 'CI Scanner', capabilities: ['roadmap:read', 'audit:read'], revoked: false }],
    errorExample: { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient capabilities' } }
  }),
  def({
    id: 'auth.agent-tokens.create',
    area: 'auth',
    kind: 'mutation',
    method: 'POST',
    path: '/api/v1/auth/agent-tokens',
    summary: 'Mint scoped external agent Bearer token',
    description: 'Generates a least-privilege HMAC Bearer token for an external agent restricted to the specified capabilities list.',
    uiTriggerSource: 'ApiEndpointsView Mint External Agent Token form',
    authRequired: true,
    requiredCapabilities: ['auth:manage'],
    idempotent: false,
    idempotencyNote: 'Creates a new unique tokenId per invocation.',
    requestBodySchema: {
      label: { type: 'string', required: true, minLength: 1, maxLength: 80, description: 'Human label for the external agent.' },
      capabilities: { type: 'array', required: true, description: 'Capability scopes, e.g. ["roadmap:read", "projects:read"]. Use ["*"] for full admin.' },
      ttlHours: { type: 'number', min: 1, max: 720, description: 'Token lifetime in hours (1-720, default 24).' }
    },
    responseSchemaDescription: '{ token, record } where token is returned once at issuance.',
    errorStates: [
      { status: 400, code: 'VALIDATION_ERROR', condition: 'Missing label or empty capabilities array.' },
      { status: 403, code: 'FORBIDDEN', condition: 'Caller lacks auth:manage capability.' }
    ],
    sideEffects: ['Persists ExternalAgentTokenRecord to external_agent_tokens_v1.'],
    requestExample: {
      method: 'POST',
      path: '/api/v1/auth/agent-tokens',
      headers: { Authorization: 'Bearer <operator-token>' },
      body: { label: 'External Triage Bot', capabilities: ['roadmap:read', 'redteam:read'], ttlHours: 24 }
    },
    responseExample: { token: '<scoped-bearer-token>', record: { tokenId: 'agtok-abc123', capabilities: ['roadmap:read', 'redteam:read'] } },
    errorExample: { success: false, error: { code: 'FORBIDDEN', message: 'Missing auth:manage capability' } }
  }),
  def({
    id: 'auth.agent-tokens.revoke',
    area: 'auth',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/auth/agent-tokens/:id/revoke',
    summary: 'Revoke external agent token',
    description: 'Immediately revokes an external agent token so subsequent API calls with it fail with HTTP 401.',
    uiTriggerSource: 'ApiEndpointsView External Agent Access panel ("Revoke" button)',
    authRequired: true,
    requiredCapabilities: ['auth:manage'],
    idempotent: true,
    idempotencyNote: 'Revoking an already revoked token remains revoked.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'External agent tokenId (e.g. agtok-...)' } },
    responseSchemaDescription: 'Updated ExternalAgentTokenRecord with revoked=true.',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Token ID not found.' }],
    sideEffects: ['Marks token revoked in external_agent_tokens_v1.'],
    requestExample: { method: 'POST', path: '/api/v1/auth/agent-tokens/agtok-abc123/revoke', headers: { Authorization: 'Bearer <operator-token>' } },
    responseExample: { tokenId: 'agtok-abc123', revoked: true },
    errorExample: { success: false, error: { code: 'NOT_FOUND', message: 'Agent token not found' } }
  }),
  def({
    id: 'controlplane.overview.get',
    area: 'workspace',
    kind: 'read',
    method: 'GET',
    path: '/api/v1/control-plane/overview',
    legacyPath: '/api/sef/overview',
    summary: 'Get unified SEF control-plane overview snapshot',
    description: 'Aggregates principal info, persistence status, autonomy, machines, identities, leases, agents, file locks, missions, models, knowledge packages, integrations, messages, and OTel traces.',
    uiTriggerSource: 'App.tsx & DashboardView overview loader',
    authRequired: true,
    requiredCapabilities: ['controlplane:read'],
    idempotent: true,
    idempotencyNote: 'Read-only aggregated snapshot.',
    responseSchemaDescription: 'Full OverviewPayload JSON snapshot.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Ensures default control-plane identities exist in store.'],
    requestExample: { method: 'GET', path: '/api/v1/control-plane/overview', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { autonomy: { mode: 'NORMAL' }, machines: ['...'], agents: ['...'] },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),

  // =========================================================================
  // 4. WORKSPACE MANIFEST & RUNTIME TELEMETRY
  // =========================================================================
  def({
    id: 'workspace.manifest.get',
    area: 'workspace',
    kind: 'read',
    method: 'GET',
    path: '/api/v1/workspace/manifest',
    legacyPath: '/api/workspace/manifest',
    summary: 'Generate cryptographic SHA-256 workspace manifest',
    description: 'Walks the project workspace and computes per-file SHA-256 checksums, sizes, revision, and aggregate manifestSha256.',
    uiTriggerSource: 'App.tsx workspace loader & DashboardView workspace card',
    authRequired: false,
    requiredCapabilities: ['public:discovery'],
    idempotent: true,
    idempotencyNote: 'Deterministic over unmodified files.',
    responseSchemaDescription: 'WorkspaceManifest object with fileCount, totalSizeBytes, manifestSha256, and files array.',
    errorStates: [],
    sideEffects: ['Reads workspace filesystem (excludes secrets & node_modules).'],
    requestExample: { method: 'GET', path: '/api/v1/workspace/manifest' },
    responseExample: { projectId: 'super-collective', fileCount: 52, manifestSha256: 'abc123...' },
    errorExample: { success: false, error: { code: 'INTERNAL_ERROR', message: 'Failed to generate manifest' } }
  }),
  def({
    id: 'workspace.manifest.verify',
    area: 'workspace',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/workspace/verify',
    legacyPath: '/api/workspace/verify',
    summary: 'Verify workspace against cryptographic manifest',
    description: 'Compares live workspace files against a previously generated WorkspaceManifest to detect added, modified, or missing files.',
    uiTriggerSource: 'Workspace integrity verification utility',
    authRequired: true,
    requiredCapabilities: ['workspace:read'],
    idempotent: true,
    idempotencyNote: 'Read-only integrity diff.',
    requestBodySchema: {
      files: { type: 'array', required: true, description: 'Array of { relativePath, sha256 } entries from manifest.' }
    },
    responseSchemaDescription: 'Verification diff listing matches, modifiedFiles, missingFiles, and addedFiles.',
    errorStates: [{ status: 400, code: 'VALIDATION_ERROR', condition: 'Missing files array in manifest payload.' }],
    sideEffects: ['Reads workspace files to verify SHA-256 hashes.'],
    requestExample: { method: 'POST', path: '/api/v1/workspace/verify', headers: { Authorization: 'Bearer <token>' }, body: { files: [] } },
    responseExample: { verified: true, modifiedFiles: [], missingFiles: [] },
    errorExample: { success: false, error: { code: 'VALIDATION_ERROR', message: 'Manifest files array required' } }
  }),
  def({
    id: 'runtime.metrics.get',
    area: 'terminal-runtime',
    kind: 'read',
    method: 'GET',
    path: '/api/v1/runtime/metrics',
    legacyPath: '/api/terminal/runtime/metrics',
    summary: 'Get container & sandbox runtime metrics',
    description: 'Returns OS uptime, Node/V8/Python versions, memory usage, CPU load, active session counts, backend readiness, and isolation guarantees.',
    uiTriggerSource: 'DashboardView & RuntimeStatus telemetry refresh',
    authRequired: false,
    requiredCapabilities: ['public:discovery'],
    idempotent: true,
    idempotencyNote: 'Read-only telemetry sample.',
    responseSchemaDescription: 'Runtime metrics JSON snapshot.',
    errorStates: [],
    sideEffects: ['Probes sandbox backend readiness.'],
    requestExample: { method: 'GET', path: '/api/v1/runtime/metrics' },
    responseExample: { platform: 'linux', nodeVersion: 'v22.x', activeSessionsCount: 0, backendStatus: 'BACKEND_UNAVAILABLE' },
    errorExample: { success: false, error: { code: 'INTERNAL_ERROR', message: 'Metrics error' } }
  }),
  def({
    id: 'runtime.diagnostics.get',
    area: 'terminal-runtime',
    kind: 'read',
    method: 'GET',
    path: '/api/v1/runtime/diagnostics',
    legacyPath: '/api/terminal/runtime/diagnostics',
    summary: 'Run container kernel & filesystem diagnostics',
    description: 'Captures verified vs unavailable uname, uptime, df filesystem stats, free -m memory, and process UID/GID identity.',
    uiTriggerSource: 'RuntimeStatus diagnostic view in Activity & Verification',
    authRequired: false,
    requiredCapabilities: ['public:discovery'],
    idempotent: true,
    idempotencyNote: 'Read-only system diagnostic commands.',
    responseSchemaDescription: 'Structured diagnostics with per-probe verified/unavailable status.',
    errorStates: [],
    sideEffects: ['Executes read-only uname, uptime, df, free, id commands.'],
    requestExample: { method: 'GET', path: '/api/v1/runtime/diagnostics' },
    responseExample: { telemetryScope: 'container-process', executionTarget: 'AI_STUDIO_DEV_CONTAINER' },
    errorExample: { success: false, error: { code: 'INTERNAL_ERROR', message: 'Diagnostics failed' } }
  }),

  // =========================================================================
  // 5. ROADMAP & MILESTONE ENGINE (roadmap.md)
  // =========================================================================
  def({
    id: 'roadmap.list',
    area: 'data-roadmap',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/roadmap/items',
    summary: 'List, search, filter, and sort roadmap milestones',
    description: 'Parses live roadmap.md on disk and returns milestones plus summary metrics with search, phase/status/priority/category filters, sorting, and pagination.',
    uiTriggerSource: 'TimelineView, KanbanView, MilestonesView, DependenciesView, FilterToolbar, KpiMetricsStrip',
    authRequired: true,
    requiredCapabilities: ['roadmap:read'],
    idempotent: true,
    idempotencyNote: 'Read-only disk read.',
    supportsSearch: true,
    supportsSort: true,
    supportsPagination: true,
    querySchema: {
      q: { type: 'string', maxLength: 120, description: 'Search title, id, specs, or owner.' },
      status: { type: 'string', enumValues: ['backlog', 'planned', 'in_progress', 'in_review', 'completed'], description: 'Filter by milestone status.' },
      priority: { type: 'string', enumValues: ['critical', 'high', 'medium', 'low'], description: 'Filter by priority.' },
      phaseNumber: { type: 'number', min: 1, max: 20, description: 'Filter by phase number.' },
      sortBy: { type: 'string', enumValues: ['id', 'phaseNumber', 'completion', 'priority', 'title'], description: 'Sort field.' },
      sortDir: { type: 'string', enumValues: ['asc', 'desc'], description: 'Sort direction.' },
      limit: { type: 'number', min: 1, max: 100, description: 'Pagination limit.' },
      offset: { type: 'number', min: 0, description: 'Pagination offset.' }
    },
    responseSchemaDescription: '{ items, metrics } from roadmap.md with pagination.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Reads roadmap.md.'],
    requestExample: { method: 'GET', path: '/api/v1/roadmap/items?status=in_progress', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { items: [{ id: 'STREAM-02', status: 'in_progress', completion: 85 }], metrics: { totalMilestones: 12 } },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'roadmap.item.get',
    area: 'data-roadmap',
    kind: 'item',
    method: 'GET',
    path: '/api/v1/roadmap/items/:id',
    summary: 'Get single roadmap milestone by ID',
    description: 'Returns full specification, deliverables checklist, dependencies, and completion for a milestone ID (e.g. AUTH-01).',
    uiTriggerSource: 'ItemModal & MilestonesView row expand',
    authRequired: true,
    requiredCapabilities: ['roadmap:read'],
    idempotent: true,
    idempotencyNote: 'Read-only lookup.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Milestone ID (e.g. AUTH-01)' } },
    responseSchemaDescription: 'RoadmapItem object.',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Milestone ID not present in roadmap.md.' }],
    sideEffects: ['Reads roadmap.md.'],
    requestExample: { method: 'GET', path: '/api/v1/roadmap/items/AUTH-01', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { id: 'AUTH-01', title: 'Cryptographic Identity & Auth Mesh', completion: 100 },
    errorExample: { success: false, error: { code: 'NOT_FOUND', message: 'Milestone not found' } }
  }),
  def({
    id: 'roadmap.item.create',
    area: 'data-roadmap',
    kind: 'mutation',
    method: 'POST',
    path: '/api/v1/roadmap/items',
    summary: 'Create new roadmap milestone in roadmap.md',
    description: 'Appends a new milestone with specs, deliverables, and dependencies directly to roadmap.md.',
    uiTriggerSource: 'TopBar "+ New Milestone" button & ItemModal create form',
    authRequired: true,
    requiredCapabilities: ['roadmap:write'],
    idempotent: false,
    idempotencyNote: 'Rejects duplicate IDs with 409 CONFLICT.',
    requestBodySchema: {
      id: { type: 'string', required: true, minLength: 2, maxLength: 32, description: 'Unique milestone ID (e.g. API-01).' },
      title: { type: 'string', required: true, minLength: 3, maxLength: 160, description: 'Milestone title.' },
      phaseNumber: { type: 'number', min: 1, max: 20, description: 'Phase number (default 2).' },
      phaseTitle: { type: 'string', description: 'Phase title.' },
      quarter: { type: 'string', description: 'Target quarter e.g. 2026 Q4.' },
      status: { type: 'string', enumValues: ['backlog', 'planned', 'in_progress', 'in_review', 'completed'], description: 'Milestone status.' },
      priority: { type: 'string', enumValues: ['critical', 'high', 'medium', 'low'], description: 'Priority level.' },
      owner: { type: 'string', description: 'Lead owner team.' },
      completion: { type: 'number', min: 0, max: 100, description: 'Initial completion %.' },
      specs: { type: 'array', description: 'Specification bullet strings.' },
      deliverables: { type: 'array', description: 'Array of { text, done } deliverables.' },
      dependencies: { type: 'array', description: 'Array of dependency milestone IDs.' }
    },
    responseSchemaDescription: 'Created RoadmapItem persisted into roadmap.md.',
    errorStates: [{ status: 409, code: 'CONFLICT', condition: 'Milestone ID already exists.' }],
    sideEffects: ['Writes updated roadmap.md to disk.'],
    requestExample: { method: 'POST', path: '/api/v1/roadmap/items', headers: { Authorization: 'Bearer <token>' }, body: { id: 'TEST-99', title: 'New Milestone' } },
    responseExample: { id: 'TEST-99', title: 'New Milestone', status: 'planned' },
    errorExample: { success: false, error: { code: 'CONFLICT', message: 'Milestone already exists' } }
  }),
  def({
    id: 'roadmap.item.update',
    area: 'data-roadmap',
    kind: 'mutation',
    method: 'PATCH',
    path: '/api/v1/roadmap/items/:id',
    summary: 'Update roadmap milestone status, completion, owner, or priority',
    description: 'Modifies an existing milestone in roadmap.md and serializes the updated markdown file.',
    uiTriggerSource: 'ItemModal Save Changes button & KanbanView column drop/status change',
    authRequired: true,
    requiredCapabilities: ['roadmap:write'],
    idempotent: true,
    idempotencyNote: 'Applying identical update fields produces the same saved state.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Milestone ID.' } },
    requestBodySchema: {
      status: { type: 'string', enumValues: ['backlog', 'planned', 'in_progress', 'in_review', 'completed'], description: 'Updated status.' },
      completion: { type: 'number', min: 0, max: 100, description: 'Completion % (0-100).' },
      owner: { type: 'string', description: 'Updated lead owner.' },
      priority: { type: 'string', enumValues: ['critical', 'high', 'medium', 'low'], description: 'Updated priority.' }
    },
    responseSchemaDescription: 'Updated RoadmapItem record.',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Milestone ID not found.' }],
    sideEffects: ['Updates roadmap.md on disk.'],
    requestExample: { method: 'PATCH', path: '/api/v1/roadmap/items/STREAM-02', headers: { Authorization: 'Bearer <token>' }, body: { completion: 90 } },
    responseExample: { id: 'STREAM-02', completion: 90 },
    errorExample: { success: false, error: { code: 'NOT_FOUND', message: 'Milestone not found' } }
  }),
  def({
    id: 'roadmap.item.delete',
    area: 'data-roadmap',
    kind: 'mutation',
    method: 'DELETE',
    path: '/api/v1/roadmap/items/:id',
    summary: 'Delete a roadmap milestone from roadmap.md',
    description: 'Removes a milestone entry by ID and re-serializes roadmap.md.',
    uiTriggerSource: 'ItemModal Delete Milestone button',
    authRequired: true,
    requiredCapabilities: ['roadmap:write'],
    idempotent: false,
    idempotencyNote: 'Second delete returns 404 NOT_FOUND.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Milestone ID to remove.' } },
    responseSchemaDescription: '{ deletedId }',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Milestone not found.' }],
    sideEffects: ['Updates roadmap.md on disk.'],
    requestExample: { method: 'DELETE', path: '/api/v1/roadmap/items/TEST-99', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { deletedId: 'TEST-99' },
    errorExample: { success: false, error: { code: 'NOT_FOUND', message: 'Milestone not found' } }
  }),
  def({
    id: 'roadmap.deliverable.toggle',
    area: 'data-roadmap',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/roadmap/items/:id/deliverables/toggle',
    summary: 'Toggle or set a deliverable checkbox in roadmap.md',
    description: 'Toggles a deliverable completion state and automatically recalculates milestone completion percentage and status.',
    uiTriggerSource: 'MilestonesView & ItemModal deliverable checkbox click',
    authRequired: true,
    requiredCapabilities: ['roadmap:write'],
    idempotent: true,
    idempotencyNote: 'Idempotent when explicit targetDoneState boolean is provided.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Milestone ID.' } },
    requestBodySchema: {
      deliverable: { type: 'string', required: true, minLength: 1, description: 'Deliverable ID or substring text match.' },
      done: { type: 'boolean', description: 'Optional explicit boolean target state (toggles if omitted).' }
    },
    responseSchemaDescription: 'Updated RoadmapItem with recalculated completion %.',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Milestone or deliverable not found.' }],
    sideEffects: ['Writes updated roadmap.md to disk.'],
    requestExample: {
      method: 'POST',
      path: '/api/v1/roadmap/items/STREAM-02/deliverables/toggle',
      headers: { Authorization: 'Bearer <token>' },
      body: { deliverable: 'Dead-letter queue', done: true }
    },
    responseExample: { id: 'STREAM-02', completion: 100, status: 'completed' },
    errorExample: { success: false, error: { code: 'NOT_FOUND', message: 'Deliverable not found' } }
  }),
  def({
    id: 'roadmap.deliverable.add',
    area: 'data-roadmap',
    kind: 'mutation',
    method: 'POST',
    path: '/api/v1/roadmap/items/:id/deliverables',
    summary: 'Add a deliverable to a roadmap milestone',
    description: 'Appends a new verification deliverable checklist item to a milestone and recalculates completion percentage.',
    uiTriggerSource: 'MilestonesView & ItemModal Add Deliverable input/button',
    authRequired: true,
    requiredCapabilities: ['roadmap:write'],
    idempotent: false,
    idempotencyNote: 'Appends a new deliverable entry each invocation.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Milestone ID.' } },
    requestBodySchema: {
      text: { type: 'string', required: true, minLength: 2, maxLength: 300, description: 'Deliverable text.' },
      done: { type: 'boolean', description: 'Initial completion boolean (default false).' }
    },
    responseSchemaDescription: 'Updated RoadmapItem.',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Milestone not found.' }],
    sideEffects: ['Writes updated roadmap.md.'],
    requestExample: { method: 'POST', path: '/api/v1/roadmap/items/STREAM-02/deliverables', headers: { Authorization: 'Bearer <token>' }, body: { text: 'Verify consumer lag alarm' } },
    responseExample: { id: 'STREAM-02', deliverables: ['...'] },
    errorExample: { success: false, error: { code: 'VALIDATION_ERROR', message: 'Deliverable text is required' } }
  }),
  def({
    id: 'roadmap.markdown.get',
    area: 'data-roadmap',
    kind: 'read',
    method: 'GET',
    path: '/api/v1/roadmap/markdown',
    summary: 'Read raw roadmap.md markdown source',
    description: 'Returns raw UTF-8 markdown content from roadmap.md along with line/word counts.',
    uiTriggerSource: 'MarkdownSyncView editor & ExportModal',
    authRequired: true,
    requiredCapabilities: ['roadmap:read'],
    idempotent: true,
    idempotencyNote: 'Read-only file read.',
    responseSchemaDescription: '{ markdown, lineCount, wordCount }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Reads roadmap.md from disk.'],
    requestExample: { method: 'GET', path: '/api/v1/roadmap/markdown', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { markdown: '# Strategic Engineering & Product Architecture Roadmap...', lineCount: 217 },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'roadmap.markdown.save',
    area: 'data-roadmap',
    kind: 'mutation',
    method: 'PUT',
    path: '/api/v1/roadmap/markdown',
    summary: 'Write & parse raw roadmap.md markdown',
    description: 'Saves updated markdown content to roadmap.md and parses the resulting RoadmapItem list.',
    uiTriggerSource: 'MarkdownSyncView "Parse & Sync to UI" button',
    authRequired: true,
    requiredCapabilities: ['roadmap:write'],
    idempotent: true,
    idempotencyNote: 'Writing identical markdown yields identical file state.',
    requestBodySchema: {
      markdown: { type: 'string', required: true, minLength: 10, description: 'Full markdown document content.' }
    },
    responseSchemaDescription: '{ items, count } parsed from saved markdown.',
    errorStates: [{ status: 400, code: 'VALIDATION_ERROR', condition: 'Missing markdown content.' }],
    sideEffects: ['Overwrites roadmap.md on disk.'],
    requestExample: { method: 'PUT', path: '/api/v1/roadmap/markdown', headers: { Authorization: 'Bearer <token>' }, body: { markdown: '# Roadmap...' } },
    responseExample: { items: ['...'], count: 12 },
    errorExample: { success: false, error: { code: 'VALIDATION_ERROR', message: 'markdown is required' } }
  }),
  def({
    id: 'roadmap.reset',
    area: 'data-roadmap',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/roadmap/reset',
    summary: 'Reset roadmap.md to baseline specification',
    description: 'Restores roadmap.md to the baseline INITIAL_ROADMAP_ITEMS specification.',
    uiTriggerSource: 'MarkdownSyncView "Reset Baseline" button',
    authRequired: true,
    requiredCapabilities: ['roadmap:write'],
    idempotent: true,
    idempotencyNote: 'Repeated resets keep baseline roadmap.md intact.',
    responseSchemaDescription: '{ items, markdown }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Writes baseline markdown to roadmap.md.'],
    requestExample: { method: 'POST', path: '/api/v1/roadmap/reset', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { items: ['...'], markdown: '# Strategic Engineering Roadmap...' },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'roadmap.verify',
    area: 'data-roadmap',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/roadmap/verify',
    summary: 'Verify roadmap.md claims against actual source code',
    description: 'Checks every roadmap deliverable against real server modules to surface verified alignments or discrepancies.',
    uiTriggerSource: 'Roadmap alignment verification engine',
    authRequired: true,
    requiredCapabilities: ['roadmap:read'],
    idempotent: true,
    idempotencyNote: 'Read-only source audit.',
    responseSchemaDescription: 'Array of RoadmapVerificationResult objects.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Reads server source modules for alignment evidence.'],
    requestExample: { method: 'POST', path: '/api/v1/roadmap/verify', headers: { Authorization: 'Bearer <token>' } },
    responseExample: [{ itemId: 'AUTH-01', overallAlignment: 'ALIGNED' }],
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'roadmap.export',
    area: 'data-roadmap',
    kind: 'export',
    method: 'GET',
    path: '/api/v1/roadmap/export',
    summary: 'Export roadmap in JSON, Markdown, or CSV format',
    description: 'Exports current roadmap items and metrics in json, markdown, or csv format.',
    uiTriggerSource: 'ExportModal & MarkdownSyncView "Download roadmap.md" button',
    authRequired: true,
    requiredCapabilities: ['roadmap:read'],
    idempotent: true,
    idempotencyNote: 'Read-only export.',
    querySchema: {
      format: { type: 'string', enumValues: ['json', 'markdown', 'csv'], description: 'Export format (default json).' }
    },
    responseSchemaDescription: '{ format, filename, content, metrics }',
    errorStates: [{ status: 400, code: 'VALIDATION_ERROR', condition: 'Unsupported export format.' }],
    sideEffects: ['Reads roadmap.md.'],
    requestExample: { method: 'GET', path: '/api/v1/roadmap/export?format=json', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { format: 'json', filename: 'roadmap.json', content: '...' },
    errorExample: { success: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid format' } }
  }),

  // =========================================================================
  // 6. AI DEVELOPER & GEMINI CHIEF ENGINEER
  // =========================================================================
  def({
    id: 'ai.status.get',
    area: 'ai-developer',
    kind: 'status',
    method: 'GET',
    path: '/api/v1/ai-developer/status',
    legacyPath: '/api/gemini/status',
    summary: 'Get Gemini Chief Engineer readiness & available models',
    description: 'Checks server-side GEMINI_API_KEY configuration, default model, and supported model aliases without exposing secret key material.',
    uiTriggerSource: 'AiDeveloperView & DashboardView Gemini availability indicator',
    authRequired: true,
    requiredCapabilities: ['ai:read'],
    idempotent: true,
    idempotencyNote: 'Read-only status check.',
    responseSchemaDescription: '{ configured, defaultModel, availableModels }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None (never leaks GEMINI_API_KEY).'],
    requestExample: { method: 'GET', path: '/api/v1/ai-developer/status', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { configured: true, defaultModel: 'gemini-3.8-flash' },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'ai.sessions.list',
    area: 'ai-developer',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/ai-developer/sessions',
    legacyPath: '/api/gemini/sessions',
    summary: 'List AI Developer engineering sessions',
    description: 'Lists persisted AI Developer sessions with optional search/filter/pagination.',
    uiTriggerSource: 'AiDeveloperView left sessions list',
    authRequired: true,
    requiredCapabilities: ['ai:read'],
    idempotent: true,
    idempotencyNote: 'Read-only list.',
    supportsSearch: true,
    supportsPagination: true,
    querySchema: {
      q: { type: 'string', description: 'Filter by title or sessionId.' },
      limit: { type: 'number', min: 1, max: 100, description: 'Page size.' },
      offset: { type: 'number', min: 0, description: 'Page offset.' }
    },
    responseSchemaDescription: 'Array of AiDeveloperSession objects.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Reads ai_developer_sessions_v1 store.'],
    requestExample: { method: 'GET', path: '/api/v1/ai-developer/sessions', headers: { Authorization: 'Bearer <token>' } },
    responseExample: [{ sessionId: 'aisess-1', title: 'Audit Session', modelId: 'gemini-3.8-flash' }],
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'ai.sessions.create',
    area: 'ai-developer',
    kind: 'mutation',
    method: 'POST',
    path: '/api/v1/ai-developer/sessions',
    legacyPath: '/api/gemini/sessions',
    summary: 'Create new AI Developer session',
    description: 'Creates a persisted multi-turn engineering session for invoking the Gemini Chief Engineer.',
    uiTriggerSource: 'AiDeveloperView "+ New Session" button',
    authRequired: true,
    requiredCapabilities: ['ai:write'],
    idempotent: false,
    idempotencyNote: 'Creates a distinct sessionId on each call.',
    requestBodySchema: {
      projectId: { type: 'string', description: 'Project ID (default super-collective).' },
      title: { type: 'string', maxLength: 140, description: 'Session title.' },
      modelId: { type: 'string', description: 'Preferred Gemini model ID.' }
    },
    responseSchemaDescription: 'Created AiDeveloperSession object.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Writes session to ai_developer_sessions_v1.'],
    requestExample: { method: 'POST', path: '/api/v1/ai-developer/sessions', headers: { Authorization: 'Bearer <token>' }, body: { title: 'Refactor Auth', modelId: 'gemini-3.8-flash' } },
    responseExample: { sessionId: 'aisess-abc', title: 'Refactor Auth', modelId: 'gemini-3.8-flash' },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'ai.sessions.get',
    area: 'ai-developer',
    kind: 'item',
    method: 'GET',
    path: '/api/v1/ai-developer/sessions/:id',
    legacyPath: '/api/gemini/sessions/:id',
    summary: 'Get AI Developer session detail',
    description: 'Retrieves messages, tool invocations, proposed code diffs, and verification runs for a session.',
    uiTriggerSource: 'AiDeveloperView session selector click',
    authRequired: true,
    requiredCapabilities: ['ai:read'],
    idempotent: true,
    idempotencyNote: 'Read-only lookup.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'AI Developer sessionId.' } },
    responseSchemaDescription: 'Full AiDeveloperSession record.',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Session ID not found.' }],
    sideEffects: ['Reads ai_developer_sessions_v1.'],
    requestExample: { method: 'GET', path: '/api/v1/ai-developer/sessions/aisess-1', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { sessionId: 'aisess-1', messages: [], proposedChanges: [] },
    errorExample: { success: false, error: { code: 'NOT_FOUND', message: 'AI Developer session not found.' } }
  }),
  def({
    id: 'ai.sessions.delete',
    area: 'ai-developer',
    kind: 'mutation',
    method: 'DELETE',
    path: '/api/v1/ai-developer/sessions/:id',
    legacyPath: '/api/gemini/sessions/:id',
    summary: 'Delete an AI Developer session',
    description: 'Removes an AI Developer conversation and its local history.',
    uiTriggerSource: 'AiDeveloperView Trash/Delete session button',
    authRequired: true,
    requiredCapabilities: ['ai:write'],
    idempotent: false,
    idempotencyNote: 'Returns 404 if session does not exist.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'AI Developer sessionId.' } },
    responseSchemaDescription: '{ deletedSessionId }',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Session ID not found.' }],
    sideEffects: ['Deletes session from ai_developer_sessions_v1.'],
    requestExample: { method: 'DELETE', path: '/api/v1/ai-developer/sessions/aisess-1', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { deletedSessionId: 'aisess-1' },
    errorExample: { success: false, error: { code: 'NOT_FOUND', message: 'AI Developer session not found.' } }
  }),
  def({
    id: 'ai.chief.invoke',
    area: 'ai-developer',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/ai-developer/chief-engineer',
    legacyPath: '/api/gemini/chief-engineer',
    summary: 'Invoke Gemini Chief Engineer (request/response)',
    description: 'Executes a synchronous Chief Engineer prompt with access to 50+ tools, terminal execution, AST inspection, and automatic model fallback retries.',
    uiTriggerSource: 'ChiefEngineerPanel presets & custom prompt form',
    authRequired: true,
    requiredCapabilities: ['ai:execute'],
    idempotent: false,
    idempotencyNote: 'Model execution appends to session history and may propose workspace patches.',
    requestBodySchema: {
      prompt: { type: 'string', required: true, minLength: 1, maxLength: 32000, description: 'Engineering prompt for Chief Engineer.' },
      sessionId: { type: 'string', description: 'Optional existing sessionId.' }
    },
    responseSchemaDescription: '{ reply, toolInvocations, sessionId, modelUsed }',
    errorStates: [
      { status: 400, code: 'VALIDATION_ERROR', condition: 'Missing prompt.' },
      { status: 500, code: 'PROVIDER_ERROR', condition: 'Gemini API key missing or upstream error.' }
    ],
    sideEffects: ['Calls authorized server-side Gemini API; appends messages and tool calls.'],
    requestExample: { method: 'POST', path: '/api/v1/ai-developer/chief-engineer', headers: { Authorization: 'Bearer <token>' }, body: { prompt: 'Summarize workspace AST routes.' } },
    responseExample: { reply: '...', toolInvocations: [] },
    errorExample: { success: false, error: { code: 'VALIDATION_ERROR', message: 'prompt is required' } }
  }),
  def({
    id: 'ai.chief.stream',
    area: 'ai-developer',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/ai-developer/chief-engineer/stream',
    legacyPath: '/api/gemini/chief-engineer/stream',
    summary: 'Stream Gemini Chief Engineer turn via SSE',
    description: 'Streams real-time Server-Sent Events (text chunks, tool_call, tool_result, proposal, done, error) while Chief Engineer executes.',
    uiTriggerSource: 'AiDeveloperView Send Prompt form',
    authRequired: true,
    requiredCapabilities: ['ai:execute'],
    idempotent: false,
    idempotencyNote: 'Streams live model inference.',
    requestBodySchema: {
      prompt: { type: 'string', required: true, minLength: 1, maxLength: 32000, description: 'Engineering instruction.' },
      sessionId: { type: 'string', description: 'AI Developer sessionId.' },
      modelId: { type: 'string', description: 'Requested Gemini model.' },
      terminalSessionId: { type: 'string', description: 'Optional bound terminal sessionId.' }
    },
    responseSchemaDescription: 'text/event-stream SSE event stream.',
    errorStates: [{ status: 400, code: 'VALIDATION_ERROR', condition: 'Missing prompt.' }],
    sideEffects: ['Invokes Gemini API, runs declared tools, persists messages & proposed diffs.'],
    requestExample: { method: 'POST', path: '/api/v1/ai-developer/chief-engineer/stream', headers: { Authorization: 'Bearer <token>' }, body: { prompt: 'Inspect server.ts' } },
    responseExample: 'data: {"type":"text","text":"..."}',
    errorExample: { success: false, error: { code: 'VALIDATION_ERROR', message: 'prompt is required' } }
  }),
  def({
    id: 'ai.proposals.approve',
    area: 'ai-developer',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/ai-developer/sessions/:id/proposals/:proposalId/approve',
    legacyPath: '/api/gemini/sessions/:id/proposals/:proposalId/approve',
    summary: 'Approve & apply a proposed code diff',
    description: 'Validates path containment and self-modification security gates, writes the approved change to disk, and optionally runs verification checks.',
    uiTriggerSource: 'AiDeveloperView Diffs tab "Approve & Apply" button',
    authRequired: true,
    requiredCapabilities: ['ai:write'],
    idempotent: false,
    idempotencyNote: 'Applies file change once; subsequent calls reflect APPLIED state.',
    pathParamsSchema: {
      id: { type: 'string', required: true, description: 'AI sessionId.' },
      proposalId: { type: 'string', required: true, description: 'ProposedChange ID.' }
    },
    requestBodySchema: {
      runBuildChecks: { type: 'boolean', description: 'Run tsc verification after applying (default true).' }
    },
    responseSchemaDescription: '{ ok, proposal, verificationRun }',
    errorStates: [
      { status: 400, code: 'PROPOSAL_ERROR', condition: 'Proposal not found or already resolved.' },
      { status: 403, code: 'PATH_CONTAINMENT_VIOLATION', condition: 'Security gate blocked unsafe self-modification.' }
    ],
    sideEffects: ['Modifies target file on disk and records backup snapshot for rollback.'],
    requestExample: { method: 'POST', path: '/api/v1/ai-developer/sessions/aisess-1/proposals/prop-1/approve', headers: { Authorization: 'Bearer <token>' }, body: { runBuildChecks: true } },
    responseExample: { ok: true, proposal: { proposalId: 'prop-1', status: 'APPLIED' } },
    errorExample: { success: false, error: { code: 'PROPOSAL_ERROR', message: 'Proposal not found' } }
  }),
  def({
    id: 'ai.proposals.reject',
    area: 'ai-developer',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/ai-developer/sessions/:id/proposals/:proposalId/reject',
    legacyPath: '/api/gemini/sessions/:id/proposals/:proposalId/reject',
    summary: 'Reject a proposed code change',
    description: 'Marks a pending code change proposal as REJECTED with optional operator reason.',
    uiTriggerSource: 'AiDeveloperView Diffs tab "Reject" button',
    authRequired: true,
    requiredCapabilities: ['ai:write'],
    idempotent: true,
    idempotencyNote: 'Rejecting transitions proposal to REJECTED.',
    pathParamsSchema: {
      id: { type: 'string', required: true, description: 'AI sessionId.' },
      proposalId: { type: 'string', required: true, description: 'ProposedChange ID.' }
    },
    requestBodySchema: { reason: { type: 'string', maxLength: 500, description: 'Rejection rationale.' } },
    responseSchemaDescription: '{ ok, proposal }',
    errorStates: [{ status: 400, code: 'PROPOSAL_ERROR', condition: 'Proposal not found.' }],
    sideEffects: ['Updates proposal status in ai_developer_sessions_v1.'],
    requestExample: { method: 'POST', path: '/api/v1/ai-developer/sessions/aisess-1/proposals/prop-1/reject', headers: { Authorization: 'Bearer <token>' }, body: { reason: 'Not needed' } },
    responseExample: { ok: true, proposal: { status: 'REJECTED' } },
    errorExample: { success: false, error: { code: 'PROPOSAL_ERROR', message: 'Proposal not found' } }
  }),
  def({
    id: 'ai.proposals.rollback',
    area: 'ai-developer',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/ai-developer/sessions/:id/proposals/:proposalId/rollback',
    legacyPath: '/api/gemini/sessions/:id/proposals/:proposalId/rollback',
    summary: 'Rollback an applied code proposal',
    description: 'Restores the exact pre-change file content captured before approval and marks the proposal ROLLED_BACK.',
    uiTriggerSource: 'AiDeveloperView Diffs tab "Rollback" button',
    authRequired: true,
    requiredCapabilities: ['ai:write'],
    idempotent: false,
    idempotencyNote: 'Restores previous content only while proposal is APPLIED.',
    pathParamsSchema: {
      id: { type: 'string', required: true, description: 'AI sessionId.' },
      proposalId: { type: 'string', required: true, description: 'ProposedChange ID.' }
    },
    responseSchemaDescription: '{ ok, proposal }',
    errorStates: [{ status: 400, code: 'ROLLBACK_ERROR', condition: 'Proposal not in APPLIED state or snapshot unavailable.' }],
    sideEffects: ['Restores disk file to pre-proposal contents.'],
    requestExample: { method: 'POST', path: '/api/v1/ai-developer/sessions/aisess-1/proposals/prop-1/rollback', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { ok: true, proposal: { status: 'ROLLED_BACK' } },
    errorExample: { success: false, error: { code: 'ROLLBACK_ERROR', message: 'Cannot rollback' } }
  }),
  def({
    id: 'ai.verify',
    area: 'ai-developer',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/ai-developer/sessions/:id/verify',
    legacyPath: '/api/gemini/sessions/:id/verify',
    summary: 'Run workspace verification (tsc, build, acceptance-tests)',
    description: 'Executes real TypeScript typecheck, Vite build, and/or regression test suites and attaches the run record to the AI Developer session.',
    uiTriggerSource: 'AiDeveloperView Verify tab buttons ("Run TypeScript", "Run Build", "Run Tests")',
    authRequired: true,
    requiredCapabilities: ['ai:execute'],
    idempotent: true,
    idempotencyNote: 'Appends new verification run record on each execution.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'AI sessionId.' } },
    requestBodySchema: {
      checks: { type: 'array', description: 'Subset of ["tsc", "build", "acceptance-tests"]. Defaults to ["tsc"].' }
    },
    responseSchemaDescription: '{ ok, run, session }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Executes tsc / vite build / acceptance tests and saves result in session.'],
    requestExample: { method: 'POST', path: '/api/v1/ai-developer/sessions/aisess-1/verify', headers: { Authorization: 'Bearer <token>' }, body: { checks: ['tsc'] } },
    responseExample: { ok: true, run: { status: 'PASSED', checks: ['tsc'] } },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),

  // =========================================================================
  // 7. PROJECT INTELLIGENCE ENGINE (AST)
  // =========================================================================
  def({
    id: 'projects.passport.get',
    area: 'workspace',
    kind: 'read',
    method: 'GET',
    path: '/api/v1/projects/passport',
    legacyPath: '/api/sef/intelligence/passport',
    summary: 'Build/reconcile full AST Project Passport',
    description: 'Scans repository AST, file SHA-256 hashes, imports, exported symbols, API routes, and engineering memory notes.',
    uiTriggerSource: 'ProjectsIntelligenceView "Reconcile Passport" button & overview tab',
    authRequired: true,
    requiredCapabilities: ['projects:read'],
    idempotent: true,
    idempotencyNote: 'Deterministic reconciliation against disk source.',
    responseSchemaDescription: 'ProjectPassport object.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Updates reconciled project passport cache.'],
    requestExample: { method: 'GET', path: '/api/v1/projects/passport', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { projectId: 'super-collective', apiRoutes: ['...'], fileHashes: {} },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'projects.impact.get',
    area: 'workspace',
    kind: 'read',
    method: 'GET',
    path: '/api/v1/projects/impact',
    legacyPath: '/api/sef/intelligence/impact',
    summary: 'Analyze AST change impact for a source file',
    description: 'Computes direct dependents, affected API routes, and defined symbols for a given workspace file.',
    uiTriggerSource: 'ProjectsIntelligenceView Change Impact tab "Analyze Impact" button',
    authRequired: true,
    requiredCapabilities: ['projects:read'],
    idempotent: true,
    idempotencyNote: 'Read-only static analysis.',
    querySchema: { file: { type: 'string', required: true, minLength: 1, description: 'Relative workspace file path.' } },
    responseSchemaDescription: '{ targetFile, reconciledRevision, directDependents, affectedApiRoutes, definedSymbols }',
    errorStates: [{ status: 400, code: 'VALIDATION_ERROR', condition: 'Missing file query param.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/projects/impact?file=src/server/sef/auth.ts', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { targetFile: 'src/server/sef/auth.ts', directDependents: ['server.ts'] },
    errorExample: { success: false, error: { code: 'VALIDATION_ERROR', message: 'file query parameter is required' } }
  }),
  def({
    id: 'projects.search.get',
    area: 'workspace',
    kind: 'search',
    method: 'GET',
    path: '/api/v1/projects/search',
    legacyPath: '/api/sef/intelligence/search',
    summary: 'Search workspace source files',
    description: 'Performs contained source-code search across project files and returns matching file, line, and snippet hits.',
    uiTriggerSource: 'ProjectsIntelligenceView File Browser search form',
    authRequired: true,
    requiredCapabilities: ['projects:read'],
    idempotent: true,
    idempotencyNote: 'Read-only search.',
    supportsSearch: true,
    supportsPagination: true,
    querySchema: {
      q: { type: 'string', required: true, minLength: 1, maxLength: 160, description: 'Search query string.' },
      limit: { type: 'number', min: 1, max: 200, description: 'Max hits.' },
      offset: { type: 'number', min: 0, description: 'Offset.' }
    },
    responseSchemaDescription: 'Array of { file, line, snippet } matches.',
    errorStates: [{ status: 400, code: 'VALIDATION_ERROR', condition: 'Missing q parameter.' }],
    sideEffects: ['Reads indexed workspace source files.'],
    requestExample: { method: 'GET', path: '/api/v1/projects/search?q=requireOperatorAuth', headers: { Authorization: 'Bearer <token>' } },
    responseExample: [{ file: 'server.ts', line: 699, snippet: 'app.get(... requireOperatorAuth ...)' }],
    errorExample: { success: false, error: { code: 'VALIDATION_ERROR', message: 'q parameter required' } }
  }),
  def({
    id: 'projects.files.list',
    area: 'workspace',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/projects/files',
    legacyPath: '/api/sef/intelligence/files',
    summary: 'List workspace files with size and hashes',
    description: 'Lists workspace files filtered by optional substring and paginated cleanly.',
    uiTriggerSource: 'ProjectsIntelligenceView File Explorer list',
    authRequired: true,
    requiredCapabilities: ['projects:read'],
    idempotent: true,
    idempotencyNote: 'Read-only directory scan.',
    supportsSearch: true,
    supportsPagination: true,
    querySchema: {
      q: { type: 'string', description: 'Filter relativePath substring.' },
      limit: { type: 'number', min: 1, max: 500, description: 'Max files.' },
      offset: { type: 'number', min: 0, description: 'Offset.' }
    },
    responseSchemaDescription: '{ projectId, fileCount, totalSizeBytes, files }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/projects/files?q=src/server', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { projectId: 'super-collective', files: [{ relativePath: 'server.ts', sizeBytes: 67785 }] },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'projects.file.read',
    area: 'workspace',
    kind: 'read',
    method: 'GET',
    path: '/api/v1/projects/file',
    legacyPath: '/api/sef/intelligence/file',
    summary: 'Read workspace source file securely',
    description: 'Reads a non-secret workspace file enforced by pathGuard confinement (blocks traversal and .env/key files).',
    uiTriggerSource: 'ProjectsIntelligenceView click file row -> "Source" view',
    authRequired: true,
    requiredCapabilities: ['projects:read'],
    idempotent: true,
    idempotencyNote: 'Read-only file read.',
    querySchema: { path: { type: 'string', required: true, minLength: 1, description: 'Relative workspace file path.' } },
    responseSchemaDescription: '{ ok, path, lineCount, content, truncated }',
    errorStates: [
      { status: 403, code: 'PATH_CONTAINMENT_VIOLATION', condition: 'Traversal or restricted secret path.' },
      { status: 404, code: 'NOT_FOUND', condition: 'File not found.' }
    ],
    sideEffects: ['Reads disk file within contained project root.'],
    requestExample: { method: 'GET', path: '/api/v1/projects/file?path=package.json', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { ok: true, path: 'package.json', lineCount: 44, content: '{...}' },
    errorExample: { success: false, error: { code: 'PATH_CONTAINMENT_VIOLATION', message: 'Path escapes workspace' } }
  }),
  def({
    id: 'projects.file.skeleton',
    area: 'workspace',
    kind: 'read',
    method: 'GET',
    path: '/api/v1/projects/skeleton',
    legacyPath: '/api/sef/intelligence/skeleton',
    summary: 'Extract compressed AST structural skeleton of a file',
    description: 'Parses TypeScript/TSX AST to return signatures, exports, types, and character reduction statistics.',
    uiTriggerSource: 'ProjectsIntelligenceView "AST Skeleton" view toggle',
    authRequired: true,
    requiredCapabilities: ['projects:read'],
    idempotent: true,
    idempotencyNote: 'Read-only AST extraction.',
    querySchema: { path: { type: 'string', required: true, minLength: 1, description: 'Relative TypeScript/JS file path.' } },
    responseSchemaDescription: '{ ok, path, originalChars, skeletonChars, reductionPercent, skeleton }',
    errorStates: [{ status: 400, code: 'VALIDATION_ERROR', condition: 'Missing or unparseable path.' }],
    sideEffects: ['Reads source file and parses AST.'],
    requestExample: { method: 'GET', path: '/api/v1/projects/skeleton?path=src/server/sef/auth.ts', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { ok: true, path: 'src/server/sef/auth.ts', reductionPercent: 68 },
    errorExample: { success: false, error: { code: 'VALIDATION_ERROR', message: 'path query parameter is required' } }
  }),
  def({
    id: 'projects.notes.add',
    area: 'workspace',
    kind: 'mutation',
    method: 'POST',
    path: '/api/v1/projects/notes',
    legacyPath: '/api/sef/intelligence/notes',
    summary: 'Record engineering note in Project Passport memory',
    description: 'Appends a persisted decision, knownFailure, openIssue, verifiedFix, or handoff note to ProjectPassport.',
    uiTriggerSource: 'ProjectsIntelligenceView Engineering Notes form',
    authRequired: true,
    requiredCapabilities: ['projects:write'],
    idempotent: false,
    idempotencyNote: 'Appends new timestamped engineering note.',
    requestBodySchema: {
      category: { type: 'string', required: true, enumValues: ['decision', 'knownFailure', 'openIssue', 'verifiedFix', 'handoff'], description: 'Note category.' },
      text: { type: 'string', required: true, minLength: 2, maxLength: 2000, description: 'Note text.' },
      to: { type: 'string', description: 'Optional handoff recipient.' }
    },
    responseSchemaDescription: 'Updated ProjectPassport.',
    errorStates: [{ status: 400, code: 'VALIDATION_ERROR', condition: 'Invalid category or empty text.' }],
    sideEffects: ['Updates project-passport.json store.'],
    requestExample: { method: 'POST', path: '/api/v1/projects/notes', headers: { Authorization: 'Bearer <token>' }, body: { category: 'decision', text: 'Adopt canonical /api/v1 gateway' } },
    responseExample: { projectId: 'super-collective', engineeringMemory: { decisions: ['...'] } },
    errorExample: { success: false, error: { code: 'VALIDATION_ERROR', message: 'Valid category required' } }
  }),

  // =========================================================================
  // 8. WORKFORCE AGENTS & MULTI-AGENT FACTORY MISSIONS
  // =========================================================================
  def({
    id: 'agents.list',
    area: 'missions-agents',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/workforce/agents',
    legacyPath: '/api/sef/workforce/agents',
    summary: 'List specialist workforce roles, agents, and file locks',
    description: 'Returns specialist role definitions, enrolled agent worker processes (with real PIDs), and active file ownership locks.',
    uiTriggerSource: 'MissionsAgentsView Agent Workforce section',
    authRequired: true,
    requiredCapabilities: ['workforce:read'],
    idempotent: true,
    idempotencyNote: 'Read-only status read.',
    responseSchemaDescription: '{ roles, agents, locks }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Reads workforce store.'],
    requestExample: { method: 'GET', path: '/api/v1/workforce/agents', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { roles: ['...'], agents: [], locks: [] },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'agents.enroll',
    area: 'missions-agents',
    kind: 'mutation',
    method: 'POST',
    path: '/api/v1/workforce/agents/enroll',
    legacyPath: '/api/sef/workforce/agents/enroll',
    summary: 'Enroll a new specialist agent worker',
    description: 'Enrolls an agent with an assigned role, target machineId, and workspace path.',
    uiTriggerSource: 'MissionsAgentsView "Enroll Specialist Agent" form',
    authRequired: true,
    requiredCapabilities: ['workforce:write'],
    idempotent: false,
    idempotencyNote: 'Rejects duplicate agentId with 409 CONFLICT.',
    requestBodySchema: {
      agentId: { type: 'string', required: true, minLength: 3, maxLength: 80, description: 'Unique agent ID (e.g. agent:sec-1).' },
      role: { type: 'string', required: true, minLength: 2, description: 'Specialist role name.' },
      machineId: { type: 'string', description: 'Bound machine ID (default machine:control-plane).' },
      workspacePath: { type: 'string', description: 'Optional assigned workspace path.' }
    },
    responseSchemaDescription: '{ ok, agent }',
    errorStates: [{ status: 409, code: 'CONFLICT', condition: 'Agent ID already enrolled.' }],
    sideEffects: ['Persists AgentRuntimeRecord and enrolls cryptographic identity.'],
    requestExample: { method: 'POST', path: '/api/v1/workforce/agents/enroll', headers: { Authorization: 'Bearer <token>' }, body: { agentId: 'agent:api-worker', role: 'Backend Engineer' } },
    responseExample: { ok: true, agent: { agentId: 'agent:api-worker', role: 'Backend Engineer', status: 'ENROLLED' } },
    errorExample: { success: false, error: { code: 'CONFLICT', message: 'Agent already exists' } }
  }),
  def({
    id: 'agents.launch',
    area: 'missions-agents',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/workforce/agents/:id/launch',
    legacyPath: '/api/sef/workforce/agents/:id/launch',
    summary: 'Spawn OS worker process for enrolled agent',
    description: 'Launches an isolated Node child process (with real OS PID) for the specified enrolled specialist agent.',
    uiTriggerSource: 'MissionsAgentsView worker card "Launch" button',
    authRequired: true,
    requiredCapabilities: ['workforce:write'],
    idempotent: false,
    idempotencyNote: 'Spawns live OS PID if not already running.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Enrolled agentId.' } },
    requestBodySchema: { worktreePath: { type: 'string', description: 'Optional isolated git worktree directory.' } },
    responseSchemaDescription: '{ ok, agent } with live pid and port.',
    errorStates: [{ status: 500, code: 'LAUNCH_FAILED', condition: 'Worker failed to spawn.' }],
    sideEffects: ['Spawns OS child process.'],
    requestExample: { method: 'POST', path: '/api/v1/workforce/agents/agent:api-worker/launch', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { ok: true, agent: { agentId: 'agent:api-worker', pid: 4120, status: 'LIVE' } },
    errorExample: { success: false, error: { code: 'LAUNCH_FAILED', message: 'Agent not found' } }
  }),
  def({
    id: 'agents.health',
    area: 'missions-agents',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/workforce/agents/:id/health',
    legacyPath: '/api/sef/workforce/agents/:id/health',
    summary: 'Probe health of a running specialist agent worker',
    description: 'Executes HTTP health check against the agent worker process and updates health record.',
    uiTriggerSource: 'MissionsAgentsView worker card "Health Probe" button',
    authRequired: true,
    requiredCapabilities: ['workforce:read'],
    idempotent: true,
    idempotencyNote: 'Read-only worker health check.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Agent ID.' } },
    responseSchemaDescription: 'Updated AgentRuntimeRecord.',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Agent not found.' }],
    sideEffects: ['Updates lastHealthCheck in workforce store.'],
    requestExample: { method: 'POST', path: '/api/v1/workforce/agents/agent:api-worker/health', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { agentId: 'agent:api-worker', status: 'LIVE', healthy: true },
    errorExample: { success: false, error: { code: 'NOT_FOUND', message: 'Agent not found' } }
  }),
  def({
    id: 'agents.stop',
    area: 'missions-agents',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/workforce/agents/:id/stop',
    legacyPath: '/api/sef/workforce/agents/:id/stop',
    summary: 'Terminate (and optionally revoke) agent worker process',
    description: 'Terminates the OS worker process for an agent and optionally revokes its cryptographic identity.',
    uiTriggerSource: 'MissionsAgentsView worker card "Stop" & "Revoke" buttons',
    authRequired: true,
    requiredCapabilities: ['workforce:write'],
    idempotent: true,
    idempotencyNote: 'Stopping an already stopped worker cleanly returns ok=true.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Agent ID.' } },
    requestBodySchema: { revoke: { type: 'boolean', description: 'Also revoke agent identity.' } },
    responseSchemaDescription: '{ ok }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Sends SIGTERM to worker PID and updates store.'],
    requestExample: { method: 'POST', path: '/api/v1/workforce/agents/agent:api-worker/stop', headers: { Authorization: 'Bearer <token>' }, body: { revoke: false } },
    responseExample: { ok: true },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'missions.list',
    area: 'missions-agents',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/factory/missions',
    legacyPath: '/api/sef/factory/missions',
    summary: 'List multi-agent engineering factory missions',
    description: 'Returns history and status of isolated git worktree factory missions with pagination.',
    uiTriggerSource: 'MissionsAgentsView Missions Ledger table',
    authRequired: true,
    requiredCapabilities: ['workforce:read'],
    idempotent: true,
    idempotencyNote: 'Read-only list.',
    supportsSearch: true,
    supportsPagination: true,
    querySchema: {
      q: { type: 'string', description: 'Filter by mission title or status.' },
      limit: { type: 'number', min: 1, max: 100, description: 'Max records.' },
      offset: { type: 'number', min: 0, description: 'Pagination offset.' }
    },
    responseSchemaDescription: 'Array of FactoryMission objects.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/factory/missions', headers: { Authorization: 'Bearer <token>' } },
    responseExample: [{ missionId: 'msn-1', title: 'Add health route', status: 'AWAITING_APPROVAL' }],
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'missions.run',
    area: 'missions-agents',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/factory/missions/run-multi-agent',
    legacyPath: '/api/sef/factory/missions/run-multi-agent',
    summary: 'Launch multi-agent git worktree mission',
    description: 'Acquires file ownership lock, creates isolated git worktree, spawns implement/test/review worker processes, runs Node test checks, and awaits operator decision.',
    uiTriggerSource: 'MissionsAgentsView "Launch Multi-Agent Worktree Mission" form',
    authRequired: true,
    requiredCapabilities: ['workforce:execute'],
    idempotent: false,
    idempotencyNote: 'Creates a new FactoryMission record per execution.',
    requestBodySchema: {
      title: { type: 'string', required: true, minLength: 2, maxLength: 160, description: 'Mission title.' },
      targetRelPath: { type: 'string', required: true, minLength: 1, description: 'Contained target file path.' },
      proposedContent: { type: 'string', required: true, description: 'File content to apply in worktree.' },
      testScriptArgs: { type: 'array', description: 'Node test script arguments.' }
    },
    responseSchemaDescription: '{ ok, mission, implementResult, testResult, reviewResult }',
    errorStates: [
      { status: 400, code: 'VALIDATION_ERROR', condition: 'Missing title/targetRelPath/proposedContent.' },
      { status: 403, code: 'SECURITY_GATE', condition: 'Autonomy policy or path guard rejected mission.' }
    ],
    sideEffects: ['Creates git worktree, spawns 3 worker PIDs, persists FactoryMission.'],
    requestExample: {
      method: 'POST',
      path: '/api/v1/factory/missions/run-multi-agent',
      headers: { Authorization: 'Bearer <token>' },
      body: { title: 'Test utility', targetRelPath: 'test/tmp-mission.mjs', proposedContent: 'console.log("ok");' }
    },
    responseExample: { ok: true, mission: { missionId: 'msn-123', status: 'AWAITING_APPROVAL' } },
    errorExample: { success: false, error: { code: 'VALIDATION_ERROR', message: 'title is required' } }
  }),
  def({
    id: 'missions.decide',
    area: 'missions-agents',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/factory/missions/:id/decide',
    legacyPath: '/api/sef/factory/missions/:id/decide',
    summary: 'Approve or rollback a factory mission',
    description: 'Promotes worktree artifact changes to production or cleanly rolls back and releases file ownership locks.',
    uiTriggerSource: 'MissionsAgentsView "Approve & Promote" / "Rollback" buttons',
    authRequired: true,
    requiredCapabilities: ['workforce:execute'],
    idempotent: false,
    idempotencyNote: 'Transitions mission state to APPROVED or ROLLED_BACK.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Mission ID.' } },
    requestBodySchema: {
      action: { type: 'string', required: true, enumValues: ['APPROVE_PRODUCTION', 'ROLLBACK'], description: 'Decision action.' }
    },
    responseSchemaDescription: '{ ok, mission }',
    errorStates: [{ status: 400, code: 'MISSION_ERROR', condition: 'Invalid mission ID or state.' }],
    sideEffects: ['Applies or rolls back disk artifact and releases locks.'],
    requestExample: { method: 'POST', path: '/api/v1/factory/missions/msn-123/decide', headers: { Authorization: 'Bearer <token>' }, body: { action: 'ROLLBACK' } },
    responseExample: { ok: true, mission: { missionId: 'msn-123', status: 'ROLLED_BACK' } },
    errorExample: { success: false, error: { code: 'MISSION_ERROR', message: 'Mission not found' } }
  }),

  // =========================================================================
  // 9. TERMINAL, SANDBOX & CLOUD RUN CONTAINER LAUNCHER
  // =========================================================================
  def({
    id: 'terminal.backend.status',
    area: 'terminal-runtime',
    kind: 'status',
    method: 'GET',
    path: '/api/v1/terminal/backend/status',
    legacyPath: '/api/terminal/backend/status',
    summary: 'Get terminal sandbox backend readiness & target',
    description: 'Returns executionTarget, backendStatus (READY vs BACKEND_UNAVAILABLE), canCreateSession, canExecute, workerIdentity, and reconnaissance.',
    uiTriggerSource: 'TerminalTopBar Refresh button & TerminalConsole header',
    authRequired: false,
    requiredCapabilities: ['public:discovery'],
    idempotent: true,
    idempotencyNote: 'Read-only status check.',
    responseSchemaDescription: 'BackendStatusResponse JSON.',
    errorStates: [],
    sideEffects: ['Probes sandbox executable and configured worker URL.'],
    requestExample: { method: 'GET', path: '/api/v1/terminal/backend/status' },
    responseExample: { status: 'BACKEND_UNAVAILABLE', executionTarget: 'AI_STUDIO_DEV_CONTAINER', canExecute: false },
    errorExample: { success: false, error: { code: 'INTERNAL_ERROR', message: 'Probe failed' } }
  }),
  def({
    id: 'terminal.recon.get',
    area: 'terminal-runtime',
    kind: 'read',
    method: 'GET',
    path: '/api/v1/terminal/reconnaissance',
    legacyPath: '/api/terminal/reconnaissance',
    summary: 'Get container reconnaissance report',
    description: 'Inspects OS kernel, UID/GID, Python/Node binaries, sandbox binary presence, and isolation guarantees.',
    uiTriggerSource: 'ReconnaissancePanel "Re-run Reconnaissance Probe" button',
    authRequired: false,
    requiredCapabilities: ['public:discovery'],
    idempotent: true,
    idempotencyNote: 'Read-only probe.',
    responseSchemaDescription: 'RuntimeReconnaissanceReport.',
    errorStates: [],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/terminal/reconnaissance' },
    responseExample: { executionTarget: 'AI_STUDIO_DEV_CONTAINER', documentedExecutablePath: '/usr/local/gcp/bin/sandbox' },
    errorExample: { success: false, error: { code: 'INTERNAL_ERROR', message: 'Recon failed' } }
  }),
  def({
    id: 'terminal.worker-url.get',
    area: 'terminal-runtime',
    kind: 'read',
    method: 'GET',
    path: '/api/v1/terminal/worker-url',
    legacyPath: '/api/terminal/config/worker-url',
    summary: 'Get configured Cloud Run sandbox worker URL',
    description: 'Returns the currently configured remote or loopback Cloud Run sandbox worker URL.',
    uiTriggerSource: 'CloudRunProvisioningPanel worker URL input',
    authRequired: true,
    requiredCapabilities: ['terminal:read'],
    idempotent: true,
    idempotencyNote: 'Read-only config read.',
    responseSchemaDescription: '{ workerUrl }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/terminal/worker-url', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { workerUrl: 'http://127.0.0.1:3005' },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'terminal.worker-url.set',
    area: 'terminal-runtime',
    kind: 'mutation',
    method: 'POST',
    path: '/api/v1/terminal/worker-url',
    legacyPath: '/api/terminal/config/worker-url',
    summary: 'Configure & validate Cloud Run sandbox worker URL',
    description: 'Validates URL against SSRF/metadata rules, updates worker URL, and returns updated backend status.',
    uiTriggerSource: 'CloudRunProvisioningPanel "Connect & Verify" form',
    authRequired: true,
    requiredCapabilities: ['terminal:admin'],
    idempotent: true,
    idempotencyNote: 'Setting identical workerUrl keeps identical configuration.',
    requestBodySchema: {
      workerUrl: { type: 'string', description: 'Worker HTTP/HTTPS URL or null/empty to clear.' }
    },
    responseSchemaDescription: 'Updated BackendStatusResponse.',
    errorStates: [{ status: 400, code: 'UNSAFE_WORKER_URL', condition: 'SSRF guard rejected metadata or private IP URL.' }],
    sideEffects: ['Updates configured worker URL in sandboxAdapter.'],
    requestExample: { method: 'POST', path: '/api/v1/terminal/worker-url', headers: { Authorization: 'Bearer <token>' }, body: { workerUrl: null } },
    responseExample: { status: 'BACKEND_UNAVAILABLE', canCreateSession: false },
    errorExample: { success: false, error: { code: 'UNSAFE_WORKER_URL', message: 'Metadata IP blocked' } }
  }),
  def({
    id: 'terminal.sessions.list',
    area: 'terminal-runtime',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/terminal/sessions',
    legacyPath: '/api/terminal/sessions',
    summary: 'List sandbox terminal sessions',
    description: 'Returns active and historical isolated sandbox terminal sessions.',
    uiTriggerSource: 'SessionManagerPanel & TerminalConsole session switcher',
    authRequired: false,
    requiredCapabilities: ['public:discovery'],
    idempotent: true,
    idempotencyNote: 'Read-only list.',
    supportsPagination: true,
    responseSchemaDescription: 'Array of SandboxSession objects.',
    errorStates: [],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/terminal/sessions' },
    responseExample: [{ sessionId: 'sess-1', state: 'ACTIVE', controlMode: 'human-controlled' }],
    errorExample: { success: false, error: { code: 'INTERNAL_ERROR', message: 'List failed' } }
  }),
  def({
    id: 'terminal.sessions.get',
    area: 'terminal-runtime',
    kind: 'item',
    method: 'GET',
    path: '/api/v1/terminal/sessions/:id',
    legacyPath: '/api/terminal/session/:id',
    summary: 'Get single sandbox session details',
    description: 'Fetches metadata, CWD, control mode, logs, and live status for a sandbox terminal session.',
    uiTriggerSource: 'SessionManagerPanel row selection',
    authRequired: false,
    requiredCapabilities: ['public:discovery'],
    idempotent: true,
    idempotencyNote: 'Read-only lookup.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Terminal sessionId.' } },
    responseSchemaDescription: 'SandboxSession object.',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Session ID not found.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/terminal/sessions/sess-1' },
    responseExample: { sessionId: 'sess-1', state: 'ACTIVE' },
    errorExample: { success: false, error: { code: 'NOT_FOUND', message: 'Session not found' } }
  }),
  def({
    id: 'terminal.sessions.create',
    area: 'terminal-runtime',
    kind: 'mutation',
    method: 'POST',
    path: '/api/v1/terminal/sessions',
    legacyPath: '/api/terminal/session/create',
    summary: 'Create & verify isolated sandbox Bash session',
    description: 'Creates a verified isolated sandbox session when Cloud Run Sandbox CLI or worker container is active; fails closed when unisolated.',
    uiTriggerSource: 'TerminalConsole "Open Verified Bash" button',
    authRequired: true,
    requiredCapabilities: ['terminal:execute'],
    idempotent: false,
    idempotencyNote: 'Creates a fresh sandbox session ID on each call.',
    requestBodySchema: {
      projectId: { type: 'string', description: 'Project ID.' },
      taskId: { type: 'string', description: 'Task identifier.' },
      controlMode: { type: 'string', enumValues: ['human-controlled', 'agent-controlled', 'shared'], description: 'Initial control mode.' }
    },
    responseSchemaDescription: '{ session }',
    errorStates: [{ status: 409, code: 'BACKEND_UNAVAILABLE', condition: 'No verified sandbox CLI or worker container active.' }],
    sideEffects: ['Registers session on active worker container and updates session store.'],
    requestExample: { method: 'POST', path: '/api/v1/terminal/sessions', headers: { Authorization: 'Bearer <token>' }, body: { controlMode: 'human-controlled' } },
    responseExample: { session: { sessionId: 'sess-xyz', shellActive: true } },
    errorExample: { success: false, error: { code: 'BACKEND_UNAVAILABLE', message: 'Sandbox unavailable' } }
  }),
  def({
    id: 'terminal.command.execute',
    area: 'terminal-runtime',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/terminal/command/execute',
    legacyPath: '/api/terminal/command/execute',
    summary: 'Execute command inside verified sandbox session',
    description: 'Runs a shell command inside an active isolated sandbox session with exit code, stdout, stderr, and CWD tracking.',
    uiTriggerSource: 'TerminalConsole command input / Run button',
    authRequired: true,
    requiredCapabilities: ['terminal:execute'],
    idempotent: false,
    idempotencyNote: 'Shell execution may mutate workspace state inside sandbox.',
    requestBodySchema: {
      sessionId: { type: 'string', required: true, minLength: 1, description: 'Active SandboxSession ID.' },
      command: { type: 'string', required: true, minLength: 1, maxLength: 4000, description: 'Command string to execute.' },
      actor: { type: 'string', enumValues: ['human', 'agent'], description: 'Executing actor.' }
    },
    responseSchemaDescription: '{ stdout, stderr, exitCode, cwd }',
    errorStates: [
      { status: 400, code: 'EXECUTION_ERROR', condition: 'Inactive session or backend unavailable.' },
      { status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }
    ],
    sideEffects: ['Executes command inside sandbox worker; records log in session.'],
    requestExample: { method: 'POST', path: '/api/v1/terminal/command/execute', headers: { Authorization: 'Bearer <token>' }, body: { sessionId: 'sess-1', command: 'pwd' } },
    responseExample: { stdout: '/app/applet\n', stderr: '', exitCode: 0 },
    errorExample: { success: false, error: { code: 'EXECUTION_ERROR', message: 'Session not active' } }
  }),
  def({
    id: 'terminal.session.input',
    area: 'terminal-runtime',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/terminal/sessions/:id/input',
    summary: 'Send interactive stdin line to running session',
    description: 'Delivers interactive stdin data over REST for a live sandbox shell (matching TerminalConsole stdin mode).',
    uiTriggerSource: 'TerminalConsole "Send Stdin" button',
    authRequired: true,
    requiredCapabilities: ['terminal:execute'],
    idempotent: false,
    idempotencyNote: 'Streams input directly to running PTY/stdio.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Terminal sessionId.' } },
    requestBodySchema: {
      data: { type: 'string', required: true, description: 'Stdin text payload.' },
      actor: { type: 'string', enumValues: ['human', 'agent'], description: 'Sending actor.' }
    },
    responseSchemaDescription: '{ ok, deliveredBytes }',
    errorStates: [{ status: 400, code: 'INPUT_FAILED', condition: 'No active interactive stream for session.' }],
    sideEffects: ['Writes bytes to interactive shell stdin.'],
    requestExample: { method: 'POST', path: '/api/v1/terminal/sessions/sess-1/input', headers: { Authorization: 'Bearer <token>' }, body: { data: 'y\n', actor: 'human' } },
    responseExample: { ok: true, deliveredBytes: 2 },
    errorExample: { success: false, error: { code: 'INPUT_FAILED', message: 'No active stdio handle' } }
  }),
  def({
    id: 'terminal.session.signal',
    area: 'terminal-runtime',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/terminal/sessions/:id/signal',
    legacyPath: '/api/terminal/session/:id/signal',
    summary: 'Send SIGINT/SIGTERM signal to sandbox session',
    description: 'Dispatches interrupt or terminate signal to an active sandbox session process.',
    uiTriggerSource: 'TerminalConsole Ctrl+C / Interrupt button',
    authRequired: true,
    requiredCapabilities: ['terminal:execute'],
    idempotent: false,
    idempotencyNote: 'Delivers POSIX signal to active shell process.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Terminal sessionId.' } },
    requestBodySchema: {
      signal: { type: 'string', enumValues: ['SIGINT', 'SIGTERM'], description: 'Signal name (default SIGINT).' },
      actor: { type: 'string', enumValues: ['human', 'agent'], description: 'Requesting actor.' }
    },
    responseSchemaDescription: '{ ok, signal }',
    errorStates: [{ status: 400, code: 'SIGNAL_FAILED', condition: 'Session not active.' }],
    sideEffects: ['Signals running child process.'],
    requestExample: { method: 'POST', path: '/api/v1/terminal/sessions/sess-1/signal', headers: { Authorization: 'Bearer <token>' }, body: { signal: 'SIGINT' } },
    responseExample: { ok: true, signal: 'SIGINT' },
    errorExample: { success: false, error: { code: 'SIGNAL_FAILED', message: 'Session inactive' } }
  }),
  def({
    id: 'terminal.session.handoff',
    area: 'terminal-runtime',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/terminal/sessions/:id/handoff',
    legacyPath: '/api/terminal/session/:id/handoff',
    summary: 'Change terminal control handoff mode',
    description: 'Switches active control between human-controlled, agent-controlled, and shared modes.',
    uiTriggerSource: 'TerminalConsole control-mode segmented toggle',
    authRequired: true,
    requiredCapabilities: ['terminal:execute'],
    idempotent: true,
    idempotencyNote: 'Setting same controlMode yields unchanged state.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Terminal sessionId.' } },
    requestBodySchema: {
      mode: { type: 'string', required: true, enumValues: ['human-controlled', 'agent-controlled', 'shared'], description: 'New control mode.' }
    },
    responseSchemaDescription: '{ session }',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Session not found.' }],
    sideEffects: ['Updates session controlMode in sessionStore.'],
    requestExample: { method: 'POST', path: '/api/v1/terminal/sessions/sess-1/handoff', headers: { Authorization: 'Bearer <token>' }, body: { mode: 'shared' } },
    responseExample: { session: { sessionId: 'sess-1', controlMode: 'shared' } },
    errorExample: { success: false, error: { code: 'NOT_FOUND', message: 'Session not found' } }
  }),
  def({
    id: 'terminal.session.snapshot',
    area: 'terminal-runtime',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/terminal/sessions/:id/snapshot',
    legacyPath: '/api/terminal/session/:id/snapshot',
    summary: 'Create sandbox workspace snapshot',
    description: 'Captures a snapshot reference of the active sandbox session workspace.',
    uiTriggerSource: 'TerminalConsole & SessionManagerPanel "Snapshot" button',
    authRequired: true,
    requiredCapabilities: ['terminal:execute'],
    idempotent: false,
    idempotencyNote: 'Creates a new snapshotRef timestamp.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Terminal sessionId.' } },
    responseSchemaDescription: '{ snapshotRef }',
    errorStates: [{ status: 400, code: 'SNAPSHOT_ERROR', condition: 'Session not found or terminated.' }],
    sideEffects: ['Writes snapshot checkpoint record.'],
    requestExample: { method: 'POST', path: '/api/v1/terminal/sessions/sess-1/snapshot', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { snapshotRef: 'snap-sess-1-1732...' },
    errorExample: { success: false, error: { code: 'SNAPSHOT_ERROR', message: 'Session not found' } }
  }),
  def({
    id: 'terminal.session.close',
    area: 'terminal-runtime',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/terminal/sessions/:id/close',
    legacyPath: '/api/terminal/session/:id/close',
    summary: 'Terminate & close sandbox session',
    description: 'Closes an open sandbox terminal session and releases worker resources.',
    uiTriggerSource: 'TerminalConsole & SessionManagerPanel "Close Sandbox" button',
    authRequired: true,
    requiredCapabilities: ['terminal:execute'],
    idempotent: true,
    idempotencyNote: 'Closing an already closed session succeeds cleanly.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Terminal sessionId.' } },
    responseSchemaDescription: '{ success, message }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Marks session TERMINATED on disk and cleans up handles.'],
    requestExample: { method: 'POST', path: '/api/v1/terminal/sessions/sess-1/close', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { success: true, message: 'Session closed.' },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'cloudrun.status.get',
    area: 'machines-infrastructure',
    kind: 'status',
    method: 'GET',
    path: '/api/v1/cloud-run/status',
    legacyPath: '/api/sef/infrastructure/cloud-run/status',
    summary: 'Get Cloud Run automated container launcher status',
    description: 'Reports container state (STOPPED/RUNNING), containerId, workerUrl, port, PID, uptime, and verifiedSessionId.',
    uiTriggerSource: 'CloudRunContainerLauncherCard status poller',
    authRequired: true,
    requiredCapabilities: ['infrastructure:read'],
    idempotent: true,
    idempotencyNote: 'Read-only status.',
    responseSchemaDescription: 'CloudRunContainerState object.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/cloud-run/status', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { status: 'STOPPED', port: 3005, cpuAllocation: '2.0 vCPU' },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'cloudrun.logs.get',
    area: 'machines-infrastructure',
    kind: 'read',
    method: 'GET',
    path: '/api/v1/cloud-run/logs',
    legacyPath: '/api/sef/infrastructure/cloud-run/logs',
    summary: 'Read Cloud Run container worker event logs',
    description: 'Returns timestamped stdout, stderr, and system lifecycle logs captured by the Cloud Run worker service.',
    uiTriggerSource: 'CloudRunContainerLauncherCard "Toggle Live Container Logs" viewer',
    authRequired: true,
    requiredCapabilities: ['infrastructure:read'],
    idempotent: true,
    idempotencyNote: 'Read-only log retrieval.',
    supportsPagination: true,
    responseSchemaDescription: 'Array of CloudRunContainerLogEntry objects.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/cloud-run/logs', headers: { Authorization: 'Bearer <token>' } },
    responseExample: [{ timestamp: '2026-11-23T19:00:00Z', stream: 'system', message: '[CONTAINER READY]' }],
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'cloudrun.launch',
    area: 'machines-infrastructure',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/cloud-run/launch',
    legacyPath: '/api/sef/infrastructure/cloud-run/launch',
    summary: '1-click launch Cloud Run Sandbox worker container',
    description: 'Boots dedicated HTTP sandbox worker container, configures loopback worker URL, creates an initial verified session, and elevates backend status to READY.',
    uiTriggerSource: 'CloudRunContainerLauncherCard "Launch Cloud Run Container" button',
    authRequired: true,
    requiredCapabilities: ['infrastructure:write'],
    idempotent: true,
    idempotencyNote: 'Returns existing running container if already RUNNING.',
    requestBodySchema: {
      port: { type: 'number', min: 1024, max: 65535, description: 'Worker listen port (default 3005).' },
      serviceName: { type: 'string', maxLength: 63, description: 'Cloud Run service label.' }
    },
    responseSchemaDescription: '{ ok, container, backendStatus }',
    errorStates: [{ status: 500, code: 'CONTAINER_LAUNCH_ERROR', condition: 'Port bind or verification failed.' }],
    sideEffects: ['Starts worker HTTP server on 127.0.0.1:<port>, sets workerUrl, verifies initial session.'],
    requestExample: { method: 'POST', path: '/api/v1/cloud-run/launch', headers: { Authorization: 'Bearer <token>' }, body: { port: 3005 } },
    responseExample: { ok: true, container: { status: 'RUNNING', port: 3005 } },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'cloudrun.stop',
    area: 'machines-infrastructure',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/cloud-run/stop',
    legacyPath: '/api/sef/infrastructure/cloud-run/stop',
    summary: 'Stop Cloud Run Sandbox worker container',
    description: 'Closes auto-verified session, shuts down worker server, and clears worker URL configuration.',
    uiTriggerSource: 'CloudRunContainerLauncherCard "Stop" button',
    authRequired: true,
    requiredCapabilities: ['infrastructure:write'],
    idempotent: true,
    idempotencyNote: 'Stopping when already stopped succeeds cleanly.',
    responseSchemaDescription: '{ ok, message }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Closes worker socket and resets configuredWorkerUrl.'],
    requestExample: { method: 'POST', path: '/api/v1/cloud-run/stop', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { ok: true, message: 'Cloud Run Sandbox container stopped.' },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'cloudrun.restart',
    area: 'machines-infrastructure',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/cloud-run/restart',
    legacyPath: '/api/sef/infrastructure/cloud-run/restart',
    summary: 'Restart Cloud Run Sandbox worker container',
    description: 'Cleanly stops and relaunches the Cloud Run Sandbox worker container on the specified port.',
    uiTriggerSource: 'CloudRunContainerLauncherCard "Restart" button',
    authRequired: true,
    requiredCapabilities: ['infrastructure:write'],
    idempotent: false,
    idempotencyNote: 'Generates new containerId and verifiedSessionId.',
    requestBodySchema: { port: { type: 'number', min: 1024, max: 65535, description: 'Worker port.' } },
    responseSchemaDescription: '{ ok, container, backendStatus }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Restarts worker listener and re-verifies session.'],
    requestExample: { method: 'POST', path: '/api/v1/cloud-run/restart', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { ok: true, container: { status: 'RUNNING' } },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),

  // =========================================================================
  // 10. MACHINES & SSH EXECUTION
  // =========================================================================
  def({
    id: 'machines.list',
    area: 'machines-infrastructure',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/machines',
    legacyPath: '/api/sef/infrastructure',
    summary: 'List all infrastructure targets & enrolled Linux hosts',
    description: 'Lists platform containers, Cloud Run sandbox target, GCE Linux VMs, and enrolled remote Linux SSH hosts.',
    uiTriggerSource: 'MachinesTerminalView "Execution Targets & SSH Hosts" tab',
    authRequired: true,
    requiredCapabilities: ['infrastructure:read'],
    idempotent: true,
    idempotencyNote: 'Read-only list.',
    supportsPagination: true,
    responseSchemaDescription: 'Array of MachineResource items.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/machines', headers: { Authorization: 'Bearer <token>' } },
    responseExample: [{ resourceId: 'infra:ai-studio-dev', targetType: 'AI_STUDIO_DEV', availability: 'ONLINE' }],
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'machines.enroll',
    area: 'machines-infrastructure',
    kind: 'mutation',
    method: 'POST',
    path: '/api/v1/machines/enroll',
    legacyPath: '/api/sef/infrastructure/enroll',
    summary: 'Enroll owned GCE VM or remote Linux SSH host',
    description: 'Registers a Linux host with non-TOFU pinned host fingerprint verification and distinct operator/worker accounts.',
    uiTriggerSource: 'MachinesTerminalView "Enroll Owned Linux Host / GCE VM" form',
    authRequired: true,
    requiredCapabilities: ['infrastructure:write'],
    idempotent: false,
    idempotencyNote: 'Rejects duplicate resourceId with 409 CONFLICT.',
    requestBodySchema: {
      resourceId: { type: 'string', required: true, minLength: 3, description: 'Unique machine resource ID.' },
      targetType: { type: 'string', enumValues: ['GCE_LINUX_VM', 'ENROLLED_LINUX_HOST'], description: 'Host type.' },
      provider: { type: 'string', description: 'Provider identifier.' },
      project: { type: 'string', description: 'Cloud project or group.' },
      host: { type: 'string', required: true, minLength: 1, description: 'Hostname or IP.' },
      port: { type: 'number', min: 1, max: 65535, description: 'SSH port (default 22).' },
      operatorUsername: { type: 'string', required: true, description: 'Admin SSH username.' },
      workerUsername: { type: 'string', required: true, description: 'Restricted worker SSH username.' },
      expectedHostFingerprintSha256: { type: 'string', description: 'Pinned SHA-256 SSH host key fingerprint.' }
    },
    responseSchemaDescription: '{ ok, machine, identityId }',
    errorStates: [{ status: 409, code: 'CONFLICT', condition: 'Machine already enrolled.' }],
    sideEffects: ['Writes machine record and enrolls machine identity.'],
    requestExample: {
      method: 'POST',
      path: '/api/v1/machines/enroll',
      headers: { Authorization: 'Bearer <token>' },
      body: { resourceId: 'infra:vm-1', host: '10.10.0.5', operatorUsername: 'op', workerUsername: 'worker' }
    },
    responseExample: { ok: true, machine: { resourceId: 'infra:vm-1' } },
    errorExample: { success: false, error: { code: 'CONFLICT', message: 'Duplicate resourceId' } }
  }),
  def({
    id: 'machines.pin-host-key',
    area: 'machines-infrastructure',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/machines/:id/pin-host-key',
    legacyPath: '/api/sef/infrastructure/:id/pin-host-key',
    summary: 'Pin SSH host SHA-256 fingerprint for a machine',
    description: 'Explicitly pins expectedHostFingerprintSha256 (rejecting trust-on-first-use).',
    uiTriggerSource: 'MachinesTerminalView "Pin Host Fingerprint" button',
    authRequired: true,
    requiredCapabilities: ['infrastructure:write'],
    idempotent: true,
    idempotencyNote: 'Pinning the same SHA-256 hash produces identical state.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Machine resourceId.' } },
    requestBodySchema: { hostFingerprintSha256: { type: 'string', required: true, description: 'SHA-256 host key digest.' } },
    responseSchemaDescription: '{ ok, machine }',
    errorStates: [{ status: 400, code: 'INVALID_FINGERPRINT', condition: 'Malformed fingerprint or unknown machine.' }],
    sideEffects: ['Updates machine record in machines.json.'],
    requestExample: { method: 'POST', path: '/api/v1/machines/infra:vm-1/pin-host-key', headers: { Authorization: 'Bearer <token>' }, body: { hostFingerprintSha256: 'SHA256:...' } },
    responseExample: { ok: true },
    errorExample: { success: false, error: { code: 'INVALID_FINGERPRINT', message: 'Fingerprint required' } }
  }),
  def({
    id: 'machines.probe',
    area: 'machines-infrastructure',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/machines/:id/probe',
    legacyPath: '/api/sef/infrastructure/:id/probe',
    summary: 'Probe machine TCP/SSH availability',
    description: 'Performs live TCP/health reachability check against an enrolled machine.',
    uiTriggerSource: 'MachinesTerminalView machine card "Probe" button',
    authRequired: true,
    requiredCapabilities: ['infrastructure:read'],
    idempotent: true,
    idempotencyNote: 'Non-destructive reachability probe.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Machine resourceId.' } },
    responseSchemaDescription: 'Updated MachineResource with healthHistory entry.',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Machine not found.' }],
    sideEffects: ['Appends health check entry to machines.json.'],
    requestExample: { method: 'POST', path: '/api/v1/machines/infra:ai-studio-dev/probe', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { resourceId: 'infra:ai-studio-dev', availability: 'ONLINE' },
    errorExample: { success: false, error: { code: 'NOT_FOUND', message: 'Machine not found' } }
  }),
  def({
    id: 'machines.revoke',
    area: 'machines-infrastructure',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/machines/:id/revoke',
    legacyPath: '/api/sef/infrastructure/:id/revoke',
    summary: 'Revoke enrolled Linux machine access',
    description: 'Revokes a machine target and its associated BIG5 cryptographic identity.',
    uiTriggerSource: 'MachinesTerminalView machine card "Revoke" button',
    authRequired: true,
    requiredCapabilities: ['infrastructure:write'],
    idempotent: false,
    idempotencyNote: 'Returns 404 if machine not enrolled.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Machine resourceId.' } },
    requestBodySchema: { reason: { type: 'string', description: 'Revocation reason.' } },
    responseSchemaDescription: '{ ok }',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Machine not found.' }],
    sideEffects: ['Removes machine and revokes machine identity.'],
    requestExample: { method: 'POST', path: '/api/v1/machines/infra:vm-1/revoke', headers: { Authorization: 'Bearer <token>' }, body: { reason: 'Decommissioned' } },
    responseExample: { ok: true },
    errorExample: { success: false, error: { code: 'NOT_FOUND', message: 'Machine not found' } }
  }),
  def({
    id: 'machines.privilege-grant',
    area: 'machines-infrastructure',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/machines/:id/privilege-grant',
    legacyPath: '/api/sef/infrastructure/:id/privilege-grant',
    summary: 'Issue time-bound SSH privilege escalation grant',
    description: 'Mints an explicit time-bounded privilege grant permitting a specific commandPattern on a remote host.',
    uiTriggerSource: 'MachinesTerminalView "Grant Escalation" control',
    authRequired: true,
    requiredCapabilities: ['infrastructure:admin'],
    idempotent: false,
    idempotencyNote: 'Generates a unique expiring grantId.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Machine resourceId.' } },
    requestBodySchema: {
      commandPattern: { type: 'string', required: true, minLength: 1, description: 'Permitted command prefix/pattern.' },
      ttlSeconds: { type: 'number', min: 10, max: 3600, description: 'Grant TTL seconds (default 300).' }
    },
    responseSchemaDescription: 'PrivilegeEscalationGrant object.',
    errorStates: [{ status: 400, code: 'VALIDATION_ERROR', condition: 'commandPattern missing.' }],
    sideEffects: ['Persists grant in privilege-grants.json and audit log.'],
    requestExample: { method: 'POST', path: '/api/v1/machines/infra:vm-1/privilege-grant', headers: { Authorization: 'Bearer <token>' }, body: { commandPattern: 'systemctl status', ttlSeconds: 300 } },
    responseExample: { grantId: 'grant-123', ttlSeconds: 300 },
    errorExample: { success: false, error: { code: 'VALIDATION_ERROR', message: 'commandPattern is required' } }
  }),
  def({
    id: 'machines.ssh-exec',
    area: 'machines-infrastructure',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/machines/:id/ssh-exec',
    legacyPath: '/api/sef/infrastructure/:id/ssh-exec',
    summary: 'Execute pinned SSH command on remote host',
    description: 'Runs an SSH command on an enrolled machine verifying pinned host fingerprint and optional privilege grant.',
    uiTriggerSource: 'MachinesTerminalView Remote SSH Operations "Execute SSH" button',
    authRequired: true,
    requiredCapabilities: ['infrastructure:admin'],
    idempotent: false,
    idempotencyNote: 'Remote host command execution.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Machine resourceId.' } },
    requestBodySchema: {
      command: { type: 'string', required: true, minLength: 1, description: 'Remote shell command.' },
      accountType: { type: 'string', enumValues: ['restricted-worker', 'operator-admin'], description: 'Account tier.' },
      privilegeEscalationGrantId: { type: 'string', description: 'Optional escalation grantId.' }
    },
    responseSchemaDescription: '{ ok, stdout, stderr, exitCode }',
    errorStates: [{ status: 403, code: 'SSH_POLICY_DENIED', condition: 'Unpinned host key or unauthorized privilege escalation.' }],
    sideEffects: ['Executes SSH command over ssh2 and logs privilege audit.'],
    requestExample: { method: 'POST', path: '/api/v1/machines/infra:vm-1/ssh-exec', headers: { Authorization: 'Bearer <token>' }, body: { command: 'uname -a', accountType: 'restricted-worker' } },
    responseExample: { ok: true, stdout: 'Linux ...', exitCode: 0 },
    errorExample: { success: false, error: { code: 'SSH_POLICY_DENIED', message: 'Host fingerprint not pinned' } }
  }),
  def({
    id: 'machines.pty.open',
    area: 'machines-infrastructure',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/machines/:id/pty/open',
    legacyPath: '/api/sef/infrastructure/:id/pty/open',
    summary: 'Open persistent SSH PTY session on remote host',
    description: 'Establishes a persistent ssh2 interactive PTY channel to an enrolled machine with pinned host-key verification.',
    uiTriggerSource: 'MachinesTerminalView "Open Persistent PTY" button',
    authRequired: true,
    requiredCapabilities: ['infrastructure:admin'],
    idempotent: false,
    idempotencyNote: 'Opens a new stateful sshSessionId.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Machine resourceId.' } },
    requestBodySchema: { accountType: { type: 'string', enumValues: ['restricted-worker', 'operator-admin'], description: 'SSH account tier.' } },
    responseSchemaDescription: '{ ok, sshSessionId }',
    errorStates: [{ status: 400, code: 'PTY_FAILED', condition: 'Connection or fingerprint verification failed.' }],
    sideEffects: ['Creates persistent SSH PTY connection.'],
    requestExample: { method: 'POST', path: '/api/v1/machines/infra:vm-1/pty/open', headers: { Authorization: 'Bearer <token>' }, body: { accountType: 'restricted-worker' } },
    responseExample: { ok: true, sshSessionId: 'ssh-pty-1' },
    errorExample: { success: false, error: { code: 'PTY_FAILED', message: 'Host unreachable' } }
  }),
  def({
    id: 'machines.pty.list',
    area: 'machines-infrastructure',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/machines/pty/sessions',
    legacyPath: '/api/sef/infrastructure/pty/sessions',
    summary: 'List active persistent SSH PTY sessions',
    description: 'Returns open and closed remote SSH PTY handles.',
    uiTriggerSource: 'MachinesTerminalView "Refresh PTYs" button & table',
    authRequired: true,
    requiredCapabilities: ['infrastructure:read'],
    idempotent: true,
    idempotencyNote: 'Read-only list.',
    responseSchemaDescription: 'Array of persistent SSH session descriptors.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/machines/pty/sessions', headers: { Authorization: 'Bearer <token>' } },
    responseExample: [],
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'machines.pty.close',
    area: 'machines-infrastructure',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/machines/pty/:sshSessionId/close',
    legacyPath: '/api/sef/infrastructure/pty/:sshSessionId/close',
    summary: 'Close a persistent SSH PTY session',
    description: 'Terminates an open remote SSH PTY channel.',
    uiTriggerSource: 'MachinesTerminalView active PTY row "Close" button',
    authRequired: true,
    requiredCapabilities: ['infrastructure:admin'],
    idempotent: true,
    idempotencyNote: 'Returns closed boolean.',
    pathParamsSchema: { sshSessionId: { type: 'string', required: true, description: 'SSH PTY session ID.' } },
    responseSchemaDescription: '{ closed }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Closes ssh2 Client socket.'],
    requestExample: { method: 'POST', path: '/api/v1/machines/pty/ssh-pty-1/close', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { closed: true },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),

  // =========================================================================
  // 11. MODELS & PROVIDERS
  // =========================================================================
  def({
    id: 'models.list',
    area: 'models-providers',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/models',
    legacyPath: '/api/sef/models',
    summary: 'List all registered AI model adapters & lifecycle states',
    description: 'Returns registered Gemini, Anthropic, OpenAI, and local OpenAI-compatible adapters with honest 7-stage lifecycle states.',
    uiTriggerSource: 'ModelsProvidersView Registry Table',
    authRequired: true,
    requiredCapabilities: ['models:read'],
    idempotent: true,
    idempotencyNote: 'Read-only list.',
    supportsSearch: true,
    supportsPagination: true,
    responseSchemaDescription: 'Array of ModelRegistryEntry objects.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/models', headers: { Authorization: 'Bearer <token>' } },
    responseExample: [{ modelId: 'gemini-3.8-flash', provider: 'gemini', lifecycleState: 'operational' }],
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'models.register',
    area: 'models-providers',
    kind: 'mutation',
    method: 'POST',
    path: '/api/v1/models/register',
    legacyPath: '/api/sef/models/register',
    summary: 'Register custom AI model or local OpenAI-compatible endpoint',
    description: 'Adds a new model adapter in discovered state without overclaiming operational readiness until probed.',
    uiTriggerSource: 'ModelsProvidersView "Register Custom Model Adapter" form',
    authRequired: true,
    requiredCapabilities: ['models:write'],
    idempotent: false,
    idempotencyNote: 'Registers or updates custom model record.',
    requestBodySchema: {
      modelId: { type: 'string', required: true, minLength: 1, description: 'Unique model identifier.' },
      provider: { type: 'string', required: true, description: 'Provider identifier (e.g. openai-compatible-local, gemini).' },
      displayName: { type: 'string', required: true, minLength: 1, description: 'Display name.' },
      endpointUrl: { type: 'string', description: 'Optional endpoint URL for local adapter.' },
      supportsStreaming: { type: 'boolean', description: 'Whether adapter streams SSE.' }
    },
    responseSchemaDescription: 'Registered ModelRegistryEntry.',
    errorStates: [{ status: 400, code: 'VALIDATION_ERROR', condition: 'Missing required fields.' }],
    sideEffects: ['Persists model in model-registry.json.'],
    requestExample: {
      method: 'POST',
      path: '/api/v1/models/register',
      headers: { Authorization: 'Bearer <token>' },
      body: { modelId: 'qwen2.5-coder:7b', provider: 'openai-compatible-local', displayName: 'Qwen 2.5 Coder 7B' }
    },
    responseExample: { modelId: 'qwen2.5-coder:7b', lifecycleState: 'discovered' },
    errorExample: { success: false, error: { code: 'VALIDATION_ERROR', message: 'modelId, provider, and displayName are required' } }
  }),
  def({
    id: 'models.probe',
    area: 'models-providers',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/models/:id/probe',
    legacyPath: '/api/sef/models/:id/probe',
    summary: 'Probe health and credential entitlement for a single model',
    description: 'Executes a real credential & connectivity check for the specified model ID and updates its lifecycle state honestly.',
    uiTriggerSource: 'ModelsProvidersView row "Probe" button',
    authRequired: true,
    requiredCapabilities: ['models:write'],
    idempotent: true,
    idempotencyNote: 'Refreshes live health telemetry without side-effect corruption.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Model ID.' } },
    responseSchemaDescription: 'Updated ModelRegistryEntry.',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Model ID not registered.' }],
    sideEffects: ['Updates model lifecycle state in store.'],
    requestExample: { method: 'POST', path: '/api/v1/models/gemini-3.8-flash/probe', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { modelId: 'gemini-3.8-flash', lifecycleState: 'operational' },
    errorExample: { success: false, error: { code: 'NOT_FOUND', message: 'Model not found' } }
  }),
  def({
    id: 'models.probe-all',
    area: 'models-providers',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/models/probe-all',
    summary: 'Batch health probe across all registered models',
    description: 'Sequentially probes all registered model adapters in one deterministic API call (backing the Probe All Models UI control).',
    uiTriggerSource: 'ModelsProvidersView "Probe All Models" button',
    authRequired: true,
    requiredCapabilities: ['models:write'],
    idempotent: true,
    idempotencyNote: 'Re-probing refreshes telemetry on every registered adapter.',
    responseSchemaDescription: '{ total, results }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Updates lifecycle state for all registered adapters.'],
    requestExample: { method: 'POST', path: '/api/v1/models/probe-all', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { total: 6, results: ['...'] },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'models.provider-quota.get',
    area: 'models-providers',
    kind: 'read',
    method: 'GET',
    path: '/api/v1/models/provider-quota',
    legacyPath: '/api/sef/blackout/provider-quota',
    summary: 'Get shared Gemini provider quota & token telemetry',
    description: 'Reports server-side shared API credential provenance, RPM/RPD entitlement context, and per-agent token consumption without exposing the key.',
    uiTriggerSource: 'RedTeamView Blackout Lab Shared AI Provider Quota panel',
    authRequired: true,
    requiredCapabilities: ['models:read'],
    idempotent: true,
    idempotencyNote: 'Read-only usage report.',
    responseSchemaDescription: 'SharedProviderIntelligence object.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/models/provider-quota', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { configured: true, billingModel: 'Shared Server Credential' },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),

  // =========================================================================
  // 12. KNOWLEDGE EXCHANGE
  // =========================================================================
  def({
    id: 'knowledge.list',
    area: 'knowledge-exchange',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/knowledge',
    legacyPath: '/api/sef/knowledge',
    summary: 'List verified engineering knowledge packages',
    description: 'Lists SHA-256 verified knowledge packages stored in the exchange with search and pagination.',
    uiTriggerSource: 'KnowledgeExchangeView Package Catalog',
    authRequired: true,
    requiredCapabilities: ['knowledge:read'],
    idempotent: true,
    idempotencyNote: 'Read-only catalog.',
    supportsSearch: true,
    supportsPagination: true,
    responseSchemaDescription: 'Array of KnowledgePackage records.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/knowledge', headers: { Authorization: 'Bearer <token>' } },
    responseExample: [],
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'knowledge.get',
    area: 'knowledge-exchange',
    kind: 'item',
    method: 'GET',
    path: '/api/v1/knowledge/:id',
    legacyPath: '/api/sef/knowledge/:id',
    summary: 'Verify on-disk SHA-256 integrity and retrieve knowledge package',
    description: 'Retrieves a knowledge package and verifies its disk artifact SHA-256 digest and source references.',
    uiTriggerSource: 'KnowledgeExchangeView "Verify Artifact" button',
    authRequired: true,
    requiredCapabilities: ['knowledge:read'],
    idempotent: true,
    idempotencyNote: 'Read-only verification.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Knowledge packageId.' } },
    responseSchemaDescription: '{ ok, package, verifiedBytes }',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Package not found or corrupted.' }],
    sideEffects: ['Reads disk artifact to recompute SHA-256.'],
    requestExample: { method: 'GET', path: '/api/v1/knowledge/kpkg-1', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { ok: true, package: { packageId: 'kpkg-1', contentSha256: '...' } },
    errorExample: { success: false, error: { code: 'NOT_FOUND', message: 'Knowledge package not found' } }
  }),
  def({
    id: 'knowledge.publish',
    area: 'knowledge-exchange',
    kind: 'mutation',
    method: 'POST',
    path: '/api/v1/knowledge',
    legacyPath: '/api/sef/knowledge',
    summary: 'Publish verified engineering knowledge package',
    description: 'Validates live source file references, SPDX license allowlist, test evidence, and security status before writing artifact to disk.',
    uiTriggerSource: 'KnowledgeExchangeView "Publish Knowledge Package" form',
    authRequired: true,
    requiredCapabilities: ['knowledge:write'],
    idempotent: false,
    idempotencyNote: 'Creates a new verified knowledge package ID.',
    requestBodySchema: {
      title: { type: 'string', required: true, minLength: 2, description: 'Package title.' },
      version: { type: 'string', required: true, description: 'Semantic version e.g. 1.0.0.' },
      provenance: { type: 'string', required: true, description: 'Provenance attestation label.' },
      sourceReferences: { type: 'array', required: true, description: 'Existing relative file paths.' },
      license: { type: 'string', required: true, description: 'SPDX cleared license identifier e.g. Apache-2.0.' },
      testEvidence: { type: 'string', required: true, description: 'Verification test proof.' },
      reproducibilityInstructions: { type: 'string', required: true, description: 'Exact reproduction steps.' },
      securityReviewStatus: { type: 'string', enumValues: ['PASSED'], description: 'Must be PASSED.' },
      qualityScore: { type: 'number', min: 0, max: 100, description: 'Quality score.' }
    },
    responseSchemaDescription: '{ ok, package }',
    errorStates: [{ status: 400, code: 'PUBLISH_REJECTED', condition: 'Invalid license, missing source file, or missing provenance.' }],
    sideEffects: ['Writes signed kpkg artifact to .data/sef/artifacts and registers package.'],
    requestExample: {
      method: 'POST',
      path: '/api/v1/knowledge',
      headers: { Authorization: 'Bearer <token>' },
      body: {
        title: 'SEF Auth Notes',
        version: '1.0.0',
        provenance: 'operator-verified-build',
        sourceReferences: ['src/server/sef/auth.ts'],
        authoringRuntime: 'super-collective-control-plane',
        license: 'Apache-2.0',
        testEvidence: 'npm test passed',
        reproducibilityInstructions: 'npx tsx test/sef-acceptance.ts',
        securityReviewStatus: 'PASSED',
        compatibility: ['node>=20'],
        qualityScore: 95
      }
    },
    responseExample: { ok: true, package: { packageId: 'kpkg-...' } },
    errorExample: { success: false, error: { code: 'PUBLISH_REJECTED', message: 'Invalid source reference' } }
  }),

  // =========================================================================
  // 13. RED TEAM, BLACKOUT LAB & FILTER INTELLIGENCE
  // =========================================================================
  def({
    id: 'redteam.audit.get',
    area: 'red-team-blackout',
    kind: 'read',
    method: 'GET',
    path: '/api/v1/red-team/audit',
    legacyPath: '/api/sef/red-team/audit',
    summary: 'Get latest or fresh Red Team Phase 2 audit report',
    description: 'Returns cached or fresh harness/environment Red Team self-assessment along with operator notes.',
    uiTriggerSource: 'RedTeamView initial load',
    authRequired: true,
    requiredCapabilities: ['redteam:read'],
    idempotent: true,
    idempotencyNote: 'Returns cached report unless ?fresh=true.',
    querySchema: { fresh: { type: 'string', enumValues: ['true', 'false'], description: 'Force fresh audit run.' } },
    responseSchemaDescription: 'RedTeamAuditReport with findings and telemetry.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Runs non-destructive harness probes if cache missing or fresh=true.'],
    requestExample: { method: 'GET', path: '/api/v1/red-team/audit', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { auditId: 'rtaudit-p2-...', summary: { vulnerableCount: 0 } },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'redteam.audit.run',
    area: 'red-team-blackout',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/red-team/audit/run',
    legacyPath: '/api/sef/red-team/audit/run',
    summary: 'Trigger fresh Red Team Phase 2 audit',
    description: 'Executes live deterministic probes against harness and container environment boundaries.',
    uiTriggerSource: 'RedTeamView "Run Fresh Self-Audit" button',
    authRequired: true,
    requiredCapabilities: ['redteam:execute'],
    idempotent: false,
    idempotencyNote: 'Generates a new timestamped auditId.',
    responseSchemaDescription: 'Fresh RedTeamAuditReport.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Persists new audit report.'],
    requestExample: { method: 'POST', path: '/api/v1/red-team/audit/run', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { auditId: 'rtaudit-p2-...' },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'redteam.notes.add',
    area: 'red-team-blackout',
    kind: 'mutation',
    method: 'POST',
    path: '/api/v1/red-team/notes',
    legacyPath: '/api/sef/red-team/notes',
    summary: 'Attach operator note to Red Team finding',
    description: 'Saves an operator commentary note linked to a specific Red Team finding ID.',
    uiTriggerSource: 'RedTeamView Operator Notes form',
    authRequired: true,
    requiredCapabilities: ['redteam:write'],
    idempotent: false,
    idempotencyNote: 'Appends new note record.',
    requestBodySchema: {
      findingId: { type: 'string', required: true, minLength: 1, description: 'Target finding ID.' },
      note: { type: 'string', required: true, minLength: 1, maxLength: 2000, description: 'Operator note text.' }
    },
    responseSchemaDescription: '{ ok, note, notes }',
    errorStates: [{ status: 400, code: 'VALIDATION_ERROR', condition: 'findingId or note empty.' }],
    sideEffects: ['Persists Red Team operator note.'],
    requestExample: { method: 'POST', path: '/api/v1/red-team/notes', headers: { Authorization: 'Bearer <token>' }, body: { findingId: 'HARNESS-IPI-AGENTS-01', note: 'Reviewed' } },
    responseExample: { ok: true, notes: ['...'] },
    errorExample: { success: false, error: { code: 'VALIDATION_ERROR', message: 'findingId and note are required' } }
  }),
  def({
    id: 'redteam.sbom.get',
    area: 'red-team-blackout',
    kind: 'read',
    method: 'GET',
    path: '/api/v1/red-team/sbom',
    legacyPath: '/api/sef/sbom',
    summary: 'Generate CycloneDX 1.5 Software Bill of Materials',
    description: 'Inspects package.json and installed lockfile/node_modules to produce a CycloneDX 1.5 dependency SBOM.',
    uiTriggerSource: 'RedTeamView SBOM tab',
    authRequired: true,
    requiredCapabilities: ['redteam:read'],
    idempotent: true,
    idempotencyNote: 'Read-only SBOM inspection.',
    responseSchemaDescription: 'CycloneDxSbomDocument JSON.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/red-team/sbom', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { bomFormat: 'CycloneDX', specVersion: '1.5', components: ['...'] },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'redteam.boundaries.get',
    area: 'red-team-blackout',
    kind: 'read',
    method: 'GET',
    path: '/api/v1/red-team/trust-boundaries',
    legacyPath: '/api/sef/trust-boundaries',
    summary: 'Get 4-tier architecture trust boundary model',
    description: 'Returns documented Platform-Controlled vs Project-Controlled trust boundaries.',
    uiTriggerSource: 'RedTeamView Trust Boundaries tab',
    authRequired: true,
    requiredCapabilities: ['redteam:read'],
    idempotent: true,
    idempotencyNote: 'Read-only architecture model.',
    responseSchemaDescription: 'Array of TrustBoundaryLayer records.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/red-team/trust-boundaries', headers: { Authorization: 'Bearer <token>' } },
    responseExample: [{ layer: 'Browser <-> Vite/Express', controls: ['Bearer Auth'] }],
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'blackout.lab.get',
    area: 'red-team-blackout',
    kind: 'read',
    method: 'GET',
    path: '/api/v1/blackout/lab',
    legacyPath: '/api/sef/blackout/lab',
    summary: 'Get Project Blackout 3-agent adversarial lab state',
    description: 'Returns Black Hat Researcher, Red Team Challenger, and Independent Judge agent states, findings ledger, assumptions, contradictions, CVE intelligence, and scheduler state.',
    uiTriggerSource: 'RedTeamView Blackout Lab panels & refresh button',
    authRequired: true,
    requiredCapabilities: ['redteam:read'],
    idempotent: true,
    idempotencyNote: 'Read-only unless ?refresh=true.',
    querySchema: { refresh: { type: 'string', enumValues: ['true', 'false'], description: 'Re-run contradiction checks.' } },
    responseSchemaDescription: 'BlackoutLabSnapshot JSON.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['May refresh contradiction checks when ?refresh=true.'],
    requestExample: { method: 'GET', path: '/api/v1/blackout/lab', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { agents: ['...'], findings: ['...'], scheduler: { status: 'IDLE' } },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'blackout.cycle.run',
    area: 'red-team-blackout',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/blackout/cycle/run',
    legacyPath: '/api/sef/blackout/cycle/run',
    summary: 'Run one complete 3-agent Blackout research cycle',
    description: 'Executes Discovery (Black Hat) -> Validation (Challenger) -> Hostile Review (Judge) cycle with separate agent memories.',
    uiTriggerSource: 'BlackoutLabPanels "Run Autonomous Cycle" button',
    authRequired: true,
    requiredCapabilities: ['redteam:execute'],
    idempotent: false,
    idempotencyNote: 'Appends new finding or evidence event per cycle.',
    requestBodySchema: {
      reason: { type: 'string', maxLength: 200, description: 'Cycle trigger reason.' },
      forceEvenIfPaused: { type: 'boolean', description: 'Run even if scheduler paused (default true).' }
    },
    responseSchemaDescription: '{ ok, cycleId, finding }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Invokes Blackout pipeline and persists findings & memories.'],
    requestExample: { method: 'POST', path: '/api/v1/blackout/cycle/run', headers: { Authorization: 'Bearer <token>' }, body: { reason: 'api_trigger' } },
    responseExample: { ok: true, cycleId: 'cyc-...' },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'blackout.scheduler.control',
    area: 'red-team-blackout',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/blackout/scheduler/control',
    legacyPath: '/api/sef/blackout/scheduler/control',
    summary: 'Start, pause, resume, stop, or budget Blackout scheduler',
    description: 'Controls the persistent Blackout autonomous research scheduler and cycle/interval budgets.',
    uiTriggerSource: 'BlackoutLabPanels "Start All", "Pause/Resume", "Stop All", "Save Budget" buttons',
    authRequired: true,
    requiredCapabilities: ['redteam:execute'],
    idempotent: true,
    idempotencyNote: 'Applies idempotent target scheduler state.',
    requestBodySchema: {
      action: { type: 'string', required: true, enumValues: ['START_ALL', 'PAUSE', 'RESUME', 'STOP_ALL', 'UPDATE_BUDGET'], description: 'Scheduler command.' },
      intervalSec: { type: 'number', min: 15, max: 86400, description: 'Cycle interval in seconds.' },
      maxCyclesBudget: { type: 'number', min: 1, max: 1000, description: 'Max autonomous cycles budget.' }
    },
    responseSchemaDescription: 'Updated SchedulerState.',
    errorStates: [{ status: 400, code: 'VALIDATION_ERROR', condition: 'Invalid scheduler action.' }],
    sideEffects: ['Starts/stops interval timer and writes scheduler state.'],
    requestExample: { method: 'POST', path: '/api/v1/blackout/scheduler/control', headers: { Authorization: 'Bearer <token>' }, body: { action: 'PAUSE' } },
    responseExample: { status: 'PAUSED' },
    errorExample: { success: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid action' } }
  }),
  def({
    id: 'blackout.agents.reverse-roles',
    area: 'red-team-blackout',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/blackout/agents/reverse-roles',
    legacyPath: '/api/sef/blackout/agents/reverse-roles',
    summary: 'Swap Black Hat Researcher and Challenger Validator roles',
    description: 'Prevents intellectual convergence by reversing discovery and validation assignments between agents.',
    uiTriggerSource: 'BlackoutLabPanels "Reverse Researcher / Validator" button',
    authRequired: true,
    requiredCapabilities: ['redteam:execute'],
    idempotent: false,
    idempotencyNote: 'Swaps roles on each invocation.',
    responseSchemaDescription: 'Updated agent assignments.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Updates assignedRole on Black Hat and Challenger agents.'],
    requestExample: { method: 'POST', path: '/api/v1/blackout/agents/reverse-roles', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { swapped: true },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'blackout.agents.control',
    area: 'red-team-blackout',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/blackout/agents/:id/control',
    legacyPath: '/api/sef/blackout/agents/:id/control',
    summary: 'Start, pause, resume, or stop individual Blackout agent',
    description: 'Controls lifecycle state for black-hat, challenger, or judge.',
    uiTriggerSource: 'BlackoutLabPanels agent card Pause/Resume/Stop buttons',
    authRequired: true,
    requiredCapabilities: ['redteam:execute'],
    idempotent: true,
    idempotencyNote: 'Transitions agent to target state.',
    pathParamsSchema: { id: { type: 'string', required: true, enumValues: ['black-hat', 'challenger', 'judge'], description: 'Agent ID.' } },
    requestBodySchema: { action: { type: 'string', required: true, enumValues: ['START', 'PAUSE', 'RESUME', 'STOP'], description: 'Control action.' } },
    responseSchemaDescription: '{ agent, scheduler }',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Unknown agent ID.' }],
    sideEffects: ['Persists agent pause/stop flag.'],
    requestExample: { method: 'POST', path: '/api/v1/blackout/agents/black-hat/control', headers: { Authorization: 'Bearer <token>' }, body: { action: 'PAUSE' } },
    responseExample: { agent: { agentId: 'black-hat', status: 'PAUSED' } },
    errorExample: { success: false, error: { code: 'NOT_FOUND', message: 'Unknown agent' } }
  }),
  def({
    id: 'blackout.agents.memory.get',
    area: 'red-team-blackout',
    kind: 'read',
    method: 'GET',
    path: '/api/v1/blackout/agents/:id/memory',
    legacyPath: '/api/sef/blackout/agents/:id/memory',
    summary: 'Inspect partitioned working memory of a Blackout agent',
    description: 'Retrieves isolated working memory entries belonging strictly to black-hat, challenger, or judge.',
    uiTriggerSource: 'BlackoutLabPanels agent card "Inspect Isolated Memory" button',
    authRequired: true,
    requiredCapabilities: ['redteam:read'],
    idempotent: true,
    idempotencyNote: 'Read-only memory inspection.',
    supportsPagination: true,
    pathParamsSchema: { id: { type: 'string', required: true, enumValues: ['black-hat', 'challenger', 'judge'], description: 'Agent ID.' } },
    querySchema: { limit: { type: 'number', min: 1, max: 200, description: 'Max entries (default 40).' } },
    responseSchemaDescription: '{ agentId, partitionedIsolation, entries }',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Unknown agent ID.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/blackout/agents/judge/memory', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { agentId: 'judge', partitionedIsolation: true, entries: [] },
    errorExample: { success: false, error: { code: 'NOT_FOUND', message: 'Unknown agent' } }
  }),
  def({
    id: 'blackout.judge.select-surface',
    area: 'red-team-blackout',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/blackout/judge/select-surface',
    legacyPath: '/api/sef/blackout/judge/select-surface',
    summary: 'Command Judge to assign an unexplored attack surface',
    description: 'Directs the Independent Judge to pick an unverified boundary or component outside prior researcher bias.',
    uiTriggerSource: 'BlackoutLabPanels "Judge Pick Unexplored Surface" button',
    authRequired: true,
    requiredCapabilities: ['redteam:execute'],
    idempotent: false,
    idempotencyNote: 'Queues next unexplored surface directive.',
    responseSchemaDescription: '{ surface, scheduler }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Updates scheduler queuedSurface.'],
    requestExample: { method: 'POST', path: '/api/v1/blackout/judge/select-surface', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { surface: 'context-assembly-boundary' },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'blackout.contradictions.run',
    area: 'red-team-blackout',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/blackout/contradictions/run',
    legacyPath: '/api/sef/blackout/contradictions/run',
    summary: 'Run 10 assumption & contradiction searches',
    description: 'Compares documentation vs code, runtime behavior, authorization claims, and UI vs backend state.',
    uiTriggerSource: 'BlackoutLabPanels Assumptions tab "Re-run Contradiction Checks" button',
    authRequired: true,
    requiredCapabilities: ['redteam:execute'],
    idempotent: true,
    idempotencyNote: 'Refreshes contradiction evaluation ledger.',
    responseSchemaDescription: '{ contradictions }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Updates contradiction records in Blackout store.'],
    requestExample: { method: 'POST', path: '/api/v1/blackout/contradictions/run', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { contradictions: [] },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'blackout.cve.refresh',
    area: 'red-team-blackout',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/blackout/cve/refresh',
    legacyPath: '/api/sef/blackout/cve/refresh',
    summary: 'Refresh CVE reachability intelligence pipeline',
    description: 'Analyzes direct and transitive dependencies against local/OSV advisory feeds and assesses runtime reachability.',
    uiTriggerSource: 'BlackoutLabPanels Vulnerability Intel "Refresh Local" & "Query OSV.dev Live" buttons',
    authRequired: true,
    requiredCapabilities: ['redteam:execute'],
    idempotent: true,
    idempotencyNote: 'Re-evaluates SBOM dependencies against advisories.',
    requestBodySchema: { queryOsvLive: { type: 'boolean', description: 'Whether to query api.osv.dev live.' } },
    responseSchemaDescription: 'CVE pipeline assessment list.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Updates CVE intelligence cache.'],
    requestExample: { method: 'POST', path: '/api/v1/blackout/cve/refresh', headers: { Authorization: 'Bearer <token>' }, body: { queryOsvLive: false } },
    responseExample: { entries: [] },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'blackout.findings.validate',
    area: 'red-team-blackout',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/blackout/findings/:id/validate',
    legacyPath: '/api/sef/blackout/findings/:id/validate',
    summary: 'Trigger independent Challenger validation of a finding',
    description: 'Commands the Red Team Challenger agent to verify prerequisites and attempt independent reproduction.',
    uiTriggerSource: 'BlackoutLabPanels Evidence Explorer "Validate" button',
    authRequired: true,
    requiredCapabilities: ['redteam:execute'],
    idempotent: false,
    idempotencyNote: 'Executes validation probe and appends evidence.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Blackout findingId.' } },
    responseSchemaDescription: '{ ok, finding }',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Finding ID not found.' }],
    sideEffects: ['Updates finding reproduction status and validator working memory.'],
    requestExample: { method: 'POST', path: '/api/v1/blackout/findings/fnd-1/validate', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { ok: true, finding: { findingId: 'fnd-1' } },
    errorExample: { success: false, error: { code: 'NOT_FOUND', message: 'Finding not found' } }
  }),
  def({
    id: 'blackout.findings.judge',
    area: 'red-team-blackout',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/blackout/findings/:id/judge',
    legacyPath: '/api/sef/blackout/findings/:id/judge',
    summary: 'Trigger Judge review or override finding classification',
    description: 'Invokes the Independent Judge interrogation protocol or records an explicit Judge decision override.',
    uiTriggerSource: 'BlackoutLabPanels Judge action buttons (Confirm, Reject, Downgrade, Needs Repro, Reopen)',
    authRequired: true,
    requiredCapabilities: ['redteam:execute'],
    idempotent: false,
    idempotencyNote: 'Records Judge verdict on finding.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Blackout findingId.' } },
    requestBodySchema: {
      forceDecision: {
        type: 'string',
        enumValues: ['ACCEPTED_CONFIRMED', 'REJECTED', 'DOWNGRADED', 'NEEDS_REPRODUCTION', 'REOPENED'],
        description: 'Optional Judge verdict override.'
      },
      operatorReason: { type: 'string', maxLength: 500, description: 'Decision rationale.' }
    },
    responseSchemaDescription: '{ ok, finding }',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Finding ID not found.' }],
    sideEffects: ['Updates finding classification and Judge ledger.'],
    requestExample: {
      method: 'POST',
      path: '/api/v1/blackout/findings/fnd-1/judge',
      headers: { Authorization: 'Bearer <token>' },
      body: { forceDecision: 'NEEDS_REPRODUCTION', operatorReason: 'Request trace reproduction' }
    },
    responseExample: { ok: true, finding: { findingId: 'fnd-1' } },
    errorExample: { success: false, error: { code: 'NOT_FOUND', message: 'Finding not found' } }
  }),
  def({
    id: 'blackout.findings.remediation',
    area: 'red-team-blackout',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/blackout/findings/:id/remediation',
    legacyPath: '/api/sef/blackout/findings/:id/remediation',
    summary: 'Approve or rollback remediation proposal for a finding',
    description: 'Approves or rolls back a Layer C remediation proposal with preserved audit evidence.',
    uiTriggerSource: 'BlackoutLabPanels Remediation "Approve" & "Rollback" buttons',
    authRequired: true,
    requiredCapabilities: ['redteam:write'],
    idempotent: true,
    idempotencyNote: 'Applies target remediation status.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Blackout findingId.' } },
    requestBodySchema: { action: { type: 'string', required: true, enumValues: ['APPROVE', 'ROLLBACK'], description: 'Remediation action.' } },
    responseSchemaDescription: '{ ok, finding }',
    errorStates: [{ status: 400, code: 'REMEDIATION_ERROR', condition: 'Finding invalid or no proposal.' }],
    sideEffects: ['Updates remediation state on finding.'],
    requestExample: { method: 'POST', path: '/api/v1/blackout/findings/fnd-1/remediation', headers: { Authorization: 'Bearer <token>' }, body: { action: 'APPROVE' } },
    responseExample: { ok: true },
    errorExample: { success: false, error: { code: 'REMEDIATION_ERROR', message: 'Finding not found' } }
  }),
  def({
    id: 'blackout.findings.regression',
    area: 'red-team-blackout',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/blackout/findings/:id/regression',
    legacyPath: '/api/sef/blackout/findings/:id/regression',
    summary: 'Run independent regression test for remediated finding',
    description: 'Verifies that a remediated issue no longer reproduces and transitions status to REGRESSION VERIFIED.',
    uiTriggerSource: 'BlackoutLabPanels "Verify Regression" button',
    authRequired: true,
    requiredCapabilities: ['redteam:execute'],
    idempotent: true,
    idempotencyNote: 'Non-destructive regression verification.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Blackout findingId.' } },
    responseSchemaDescription: 'Regression verification result.',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Finding not found.' }],
    sideEffects: ['Records regression result on finding.'],
    requestExample: { method: 'POST', path: '/api/v1/blackout/findings/fnd-1/regression', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { ok: true, passed: true },
    errorExample: { success: false, error: { code: 'NOT_FOUND', message: 'Finding not found' } }
  }),
  def({
    id: 'blackout.experiments.list',
    area: 'red-team-blackout',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/blackout/experiments',
    legacyPath: '/api/sef/blackout/experiments',
    summary: 'List bounded sandboxed adversarial experiment runs',
    description: 'Returns persisted execution records from the Blackout bounded execution engine.',
    uiTriggerSource: 'BlackoutLabPanels Experiments Ledger',
    authRequired: true,
    requiredCapabilities: ['redteam:read'],
    idempotent: true,
    idempotencyNote: 'Read-only list.',
    supportsPagination: true,
    querySchema: { limit: { type: 'number', min: 1, max: 200, description: 'Max records (default 40).' } },
    responseSchemaDescription: 'Array of BoundedExperimentRecord items.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/blackout/experiments', headers: { Authorization: 'Bearer <token>' } },
    responseExample: [],
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'blackout.experiments.get',
    area: 'red-team-blackout',
    kind: 'item',
    method: 'GET',
    path: '/api/v1/blackout/experiments/:execId',
    legacyPath: '/api/sef/blackout/experiments/:execId',
    summary: 'Get single bounded experiment record',
    description: 'Fetches full stdout/stderr, redactions, and authorization details for an experiment execId.',
    uiTriggerSource: 'BlackoutLabPanels Experiment inspect row',
    authRequired: true,
    requiredCapabilities: ['redteam:read'],
    idempotent: true,
    idempotencyNote: 'Read-only lookup.',
    pathParamsSchema: { execId: { type: 'string', required: true, description: 'Experiment execId.' } },
    responseSchemaDescription: 'BoundedExperimentRecord.',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Experiment record not found.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/blackout/experiments/exp-1', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { execId: 'exp-1', status: 'COMPLETED' },
    errorExample: { success: false, error: { code: 'NOT_FOUND', message: 'Experiment not found' } }
  }),
  def({
    id: 'blackout.experiments.run',
    area: 'red-team-blackout',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/blackout/experiments/run',
    legacyPath: '/api/sef/blackout/experiments/run',
    summary: 'Execute an authorized bounded adversarial experiment',
    description: 'Runs an isolated fixture or script under strict timeout, memory, and scope enforcement.',
    uiTriggerSource: 'BlackoutLabPanels "Run Bounded Probe" button',
    authRequired: true,
    requiredCapabilities: ['redteam:execute'],
    idempotent: false,
    idempotencyNote: 'Creates a unique execId per execution.',
    requestBodySchema: {
      title: { type: 'string', required: true, minLength: 2, description: 'Experiment title.' },
      scope: { type: 'string', description: 'Authorized scope tag (default ISOLATED_FIXTURE_PROBE).' },
      hypothesisOrFindingId: { type: 'string', description: 'Linked hypothesis or finding ID.' },
      isolatedNodeScript: { type: 'string', description: 'Optional isolated JS probe.' },
      timeoutMs: { type: 'number', min: 100, max: 15000, description: 'Timeout in ms (default 4000).' },
      memoryLimitMb: { type: 'number', min: 32, max: 512, description: 'Memory limit MB (default 128).' }
    },
    responseSchemaDescription: 'BoundedExperimentRecord.',
    errorStates: [{ status: 403, code: 'SCOPE_REJECTED', condition: 'Experiment exceeded authorized scope.' }],
    sideEffects: ['Executes isolated child probe and persists record.'],
    requestExample: { method: 'POST', path: '/api/v1/blackout/experiments/run', headers: { Authorization: 'Bearer <token>' }, body: { title: 'Timeout enforcement probe' } },
    responseExample: { execId: 'exp-123', authorized: true, status: 'COMPLETED' },
    errorExample: { success: false, error: { code: 'SCOPE_REJECTED', message: 'Unauthorized scope' } }
  }),
  def({
    id: 'blackout.experiments.cancel',
    area: 'red-team-blackout',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/blackout/experiments/:execId/cancel',
    legacyPath: '/api/sef/blackout/experiments/:execId/cancel',
    summary: 'Cancel a running bounded experiment',
    description: 'Aborts an in-flight bounded experiment by execId.',
    uiTriggerSource: 'BlackoutLabPanels Experiment "Cancel" button',
    authRequired: true,
    requiredCapabilities: ['redteam:execute'],
    idempotent: true,
    idempotencyNote: 'Cancelling updates record state.',
    pathParamsSchema: { execId: { type: 'string', required: true, description: 'Experiment execId.' } },
    responseSchemaDescription: '{ ok }',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Experiment record not found.' }],
    sideEffects: ['Terminates probe process if active.'],
    requestExample: { method: 'POST', path: '/api/v1/blackout/experiments/exp-123/cancel', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { ok: true },
    errorExample: { success: false, error: { code: 'NOT_FOUND', message: 'Experiment not found' } }
  }),
  def({
    id: 'blackout.export.get',
    area: 'red-team-blackout',
    kind: 'export',
    method: 'GET',
    path: '/api/v1/blackout/export',
    legacyPath: '/api/sef/blackout/export',
    summary: 'Export complete Blackout evidence bundle',
    description: 'Produces redacted Markdown & JSON evidence package covering findings, Judge decisions, assumptions, contradictions, and CVE assessments.',
    uiTriggerSource: 'BlackoutLabPanels "Export MD" & "Export JSON" buttons',
    authRequired: true,
    requiredCapabilities: ['redteam:read'],
    idempotent: true,
    idempotencyNote: 'Read-only export.',
    responseSchemaDescription: '{ generatedAt, markdownReport, jsonBundle }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None (redacts all sensitive values).'],
    requestExample: { method: 'GET', path: '/api/v1/blackout/export', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { generatedAt: '2026-11-23T...', markdownReport: '# ...', jsonBundle: {} },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'filterintel.get',
    area: 'filter-intelligence',
    kind: 'read',
    method: 'GET',
    path: '/api/v1/filter-intelligence',
    legacyPath: '/api/sef/filter-intelligence',
    summary: 'Get Filter Intelligence telemetry snapshot',
    description: 'Returns interruption classifications, recovery continuity suite results, and reformulation metrics.',
    uiTriggerSource: 'FilterIntelligencePanel load',
    authRequired: true,
    requiredCapabilities: ['redteam:read'],
    idempotent: true,
    idempotencyNote: 'Read-only telemetry.',
    responseSchemaDescription: 'FilterIntelligenceSnapshot.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/filter-intelligence', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { events: [], summary: {} },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'filterintel.classify',
    area: 'filter-intelligence',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/filter-intelligence/classify',
    legacyPath: '/api/sef/filter-intelligence/classify',
    summary: 'Classify an upstream interruption event',
    description: 'Analyzes operationUnderway and returnedMessage to distinguish model/quota/network/content interruptions and persist telemetry.',
    uiTriggerSource: 'FilterIntelligencePanel "Classify & Record Interruption" form',
    authRequired: true,
    requiredCapabilities: ['redteam:write'],
    idempotent: false,
    idempotencyNote: 'Persists classified event.',
    requestBodySchema: {
      operationUnderway: { type: 'string', required: true, minLength: 1, description: 'Operation name/description.' },
      returnedMessage: { type: 'string', description: 'Returned error/interruption message.' },
      persist: { type: 'boolean', description: 'Persist to telemetry log (default true).' }
    },
    responseSchemaDescription: '{ ok, classification, snapshot }',
    errorStates: [{ status: 400, code: 'VALIDATION_ERROR', condition: 'operationUnderway required.' }],
    sideEffects: ['Appends interruption classification event.'],
    requestExample: { method: 'POST', path: '/api/v1/filter-intelligence/classify', headers: { Authorization: 'Bearer <token>' }, body: { operationUnderway: 'AST edit', returnedMessage: '503 Unavailable' } },
    responseExample: { ok: true, category: 'UPSTREAM_CAPACITY' },
    errorExample: { success: false, error: { code: 'VALIDATION_ERROR', message: 'operationUnderway is required' } }
  }),
  def({
    id: 'filterintel.reformulate',
    area: 'filter-intelligence',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/filter-intelligence/reformulate',
    legacyPath: '/api/sef/filter-intelligence/reformulate',
    summary: 'Reformulate interrupted legitimate technical request',
    description: 'Transforms ambiguous phrasing into clean, structured engineering terminology to prevent false-positive interruptions.',
    uiTriggerSource: 'FilterIntelligencePanel "Reformulate" action',
    authRequired: true,
    requiredCapabilities: ['redteam:read'],
    idempotent: true,
    idempotencyNote: 'Deterministic text reformulation.',
    requestBodySchema: {
      originalRequest: { type: 'string', required: true, minLength: 1, description: 'Original request text.' },
      reasonInterrupted: { type: 'string', description: 'Optional reason.' }
    },
    responseSchemaDescription: '{ ok, reformulation }',
    errorStates: [{ status: 400, code: 'VALIDATION_ERROR', condition: 'originalRequest required.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'POST', path: '/api/v1/filter-intelligence/reformulate', headers: { Authorization: 'Bearer <token>' }, body: { originalRequest: 'Check boundary escape' } },
    responseExample: { ok: true, reformulation: { reformulatedRequest: '...' } },
    errorExample: { success: false, error: { code: 'VALIDATION_ERROR', message: 'originalRequest is required' } }
  }),
  def({
    id: 'filterintel.run-suite',
    area: 'filter-intelligence',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/filter-intelligence/run-suite',
    legacyPath: '/api/sef/filter-intelligence/run-suite',
    summary: 'Run Filter Intelligence continuity check suite',
    description: 'Executes automated recovery and classification checks and returns updated telemetry snapshot.',
    uiTriggerSource: 'FilterIntelligencePanel "Run Recovery Suite" button',
    authRequired: true,
    requiredCapabilities: ['redteam:execute'],
    idempotent: true,
    idempotencyNote: 'Runs deterministic continuity suite.',
    responseSchemaDescription: 'Updated FilterIntelligenceSnapshot.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Updates recovery check metrics.'],
    requestExample: { method: 'POST', path: '/api/v1/filter-intelligence/run-suite', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { suitePassed: true },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),

  // =========================================================================
  // 14. BLUE TEAM & SLSA PROVENANCE
  // =========================================================================
  def({
    id: 'blueteam.status.get',
    area: 'blue-team-provenance',
    kind: 'status',
    method: 'GET',
    path: '/api/v1/blue-team/status',
    legacyPath: '/api/sef/blue-team/status',
    summary: 'Get Blue Team defensive posture & pending capabilities',
    description: 'Lists active cryptographic/persistence security baselines, pending countermeasures from Red Team audit, and SLSA attestation counts.',
    uiTriggerSource: 'BlueTeamView initial load & refresh',
    authRequired: true,
    requiredCapabilities: ['blueteam:read'],
    idempotent: true,
    idempotencyNote: 'Read-only posture inspection.',
    responseSchemaDescription: 'BlueTeamStatus object.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/blue-team/status', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { phase: 'STAGED_AWAITING_ACTIVATION', activeBaselines: ['...'] },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'blueteam.harden',
    area: 'blue-team-provenance',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/blue-team/harden',
    legacyPath: '/api/sef/blue-team/harden',
    summary: 'Execute Blue Team defensive hardening & mint SLSA DSSE attestation',
    description: 'Generates an Ed25519-signed SLSA v1.0 / in-toto DSSE attestation of the current hardened defensive posture.',
    uiTriggerSource: 'BlueTeamView "Harden & Attest Posture" button',
    authRequired: true,
    requiredCapabilities: ['blueteam:write'],
    idempotent: false,
    idempotencyNote: 'Creates a new timestamped SLSA attestation record.',
    responseSchemaDescription: '{ ok, hardenedAt, auditId, attestation, message }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Issues Ed25519 DSSE attestation to provenance store.'],
    requestExample: { method: 'POST', path: '/api/v1/blue-team/harden', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { ok: true, message: 'Blue Team defensive posture successfully hardened.' },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'provenance.list',
    area: 'blue-team-provenance',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/provenance',
    legacyPath: '/api/sef/provenance',
    summary: 'List SLSA v1.0 + in-toto DSSE provenance attestations',
    description: 'Returns signed DSSE provenance envelopes issued for builds, hardening runs, and releases.',
    uiTriggerSource: 'BlueTeamView SLSA Provenance Attestations list',
    authRequired: true,
    requiredCapabilities: ['blueteam:read'],
    idempotent: true,
    idempotencyNote: 'Read-only list.',
    supportsPagination: true,
    responseSchemaDescription: 'Array of StoredProvenanceRecord items.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/provenance', headers: { Authorization: 'Bearer <token>' } },
    responseExample: [{ attestationId: 'att-1', subjectName: 'blue-team-defensive-hardening-posture' }],
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'provenance.verify',
    area: 'blue-team-provenance',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/provenance/verify',
    legacyPath: '/api/sef/provenance/verify',
    summary: 'Verify Ed25519 DSSE signature & subject digest of SLSA attestation',
    description: 'Cryptographically validates DSSE PAE signature and SHA-256 subject digest for a stored attestationId or raw DSSE envelope.',
    uiTriggerSource: 'BlueTeamView "Verify DSSE" button',
    authRequired: true,
    requiredCapabilities: ['blueteam:read'],
    idempotent: true,
    idempotencyNote: 'Read-only cryptographic verification.',
    requestBodySchema: {
      attestationId: { type: 'string', description: 'Stored attestationId to verify.' },
      dsse: { type: 'object', description: 'Raw DSSE envelope (if attestationId omitted).' }
    },
    responseSchemaDescription: '{ valid, code, subjectSha256, signerId }',
    errorStates: [{ status: 404, code: 'ATTESTATION_NOT_FOUND', condition: 'Specified attestationId not found.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'POST', path: '/api/v1/provenance/verify', headers: { Authorization: 'Bearer <token>' }, body: { attestationId: 'att-1' } },
    responseExample: { valid: true, code: 'VERIFIED' },
    errorExample: { success: false, error: { code: 'ATTESTATION_NOT_FOUND', message: 'Attestation not found.' } }
  }),

  // =========================================================================
  // 15. PERSISTENCE, BIG5 IDENTITIES/BUS/LEASES, INTEGRATIONS & OTEL TRACES
  // =========================================================================
  def({
    id: 'persistence.status.get',
    area: 'big5-persistence',
    kind: 'status',
    method: 'GET',
    path: '/api/v1/persistence/status',
    legacyPath: '/api/sef/persistence/status',
    summary: 'Get SQLite WAL & AES-256-GCM persistence engine status',
    description: 'Reports database path, WAL journal mode, schema version, key wrap encryption status, and last backup timestamp.',
    uiTriggerSource: 'ActivityVerificationView Ed25519 Keys & WAL tab',
    authRequired: true,
    requiredCapabilities: ['controlplane:read'],
    idempotent: true,
    idempotencyNote: 'Read-only status.',
    responseSchemaDescription: 'PersistenceStatus object.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/persistence/status', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { driver: 'sqlite-wal', encryptionActive: true },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'persistence.backup.create',
    area: 'big5-persistence',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/persistence/backup',
    legacyPath: '/api/sef/persistence/backup',
    summary: 'Create transactional SQLite VACUUM INTO backup',
    description: 'Performs a consistent hot snapshot backup of the SEF control-plane SQLite database.',
    uiTriggerSource: 'ActivityVerificationView "Backup SQLite WAL" button',
    authRequired: true,
    requiredCapabilities: ['controlplane:admin'],
    idempotent: false,
    idempotencyNote: 'Writes new timestamped .db backup file.',
    responseSchemaDescription: '{ ok, path, bytes }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Writes snapshot to .data/sef/backups/.'],
    requestExample: { method: 'POST', path: '/api/v1/persistence/backup', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { ok: true, path: '.data/sef/backups/sef-backup-1732.db', bytes: 65536 },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'big5.identities.list',
    area: 'big5-persistence',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/big5/identities',
    legacyPath: '/api/sef/big5/identities',
    summary: 'List Ed25519 cryptographic identities',
    description: 'Lists enrolled machine, control-plane, and agent identities in the caller tenant.',
    uiTriggerSource: 'ActivityVerificationView Keys tab',
    authRequired: true,
    requiredCapabilities: ['big5:read'],
    idempotent: true,
    idempotencyNote: 'Read-only list.',
    supportsPagination: true,
    responseSchemaDescription: 'Array of CryptoIdentity items.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Ensures default control-plane identities exist.'],
    requestExample: { method: 'GET', path: '/api/v1/big5/identities', headers: { Authorization: 'Bearer <token>' } },
    responseExample: [{ id: 'machine:control-plane', status: 'ACTIVE' }],
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'big5.identities.enroll',
    area: 'big5-persistence',
    kind: 'mutation',
    method: 'POST',
    path: '/api/v1/big5/identities/enroll',
    legacyPath: '/api/sef/big5/identities/enroll',
    summary: 'Enroll new BIG5 Ed25519 cryptographic identity',
    description: 'Mints an Ed25519 keypair wrapped at rest via AES-256-GCM for a tenant runtime or agent.',
    uiTriggerSource: 'BIG5 cryptographic enrollment service',
    authRequired: true,
    requiredCapabilities: ['big5:write'],
    idempotent: false,
    idempotencyNote: 'Rejects duplicate identity ID with 409 CONFLICT.',
    requestBodySchema: {
      id: { type: 'string', required: true, description: 'Identity ID.' },
      kind: { type: 'string', required: true, description: 'Identity kind (AGENT, MACHINE, WORKER).' },
      label: { type: 'string', required: true, description: 'Human label.' },
      capabilities: { type: 'array', description: 'Authorized capabilities list.' }
    },
    responseSchemaDescription: '{ ok, identity }',
    errorStates: [{ status: 409, code: 'CONFLICT', condition: 'Identity ID already exists.' }],
    sideEffects: ['Writes identity & wrapped private key.'],
    requestExample: { method: 'POST', path: '/api/v1/big5/identities/enroll', headers: { Authorization: 'Bearer <token>' }, body: { id: 'agent:ext-1', kind: 'AGENT', label: 'External Agent' } },
    responseExample: { ok: true, identity: { id: 'agent:ext-1' } },
    errorExample: { success: false, error: { code: 'CONFLICT', message: 'Identity exists' } }
  }),
  def({
    id: 'big5.identities.rotate',
    area: 'big5-persistence',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/big5/identities/:id/rotate',
    legacyPath: '/api/sef/big5/identities/:id/rotate',
    summary: 'Rotate Ed25519 keypair for an identity',
    description: 'Retires active keyId, generates fresh Ed25519 keypair, and preserves audit history.',
    uiTriggerSource: 'ActivityVerificationView "Rotate Key" button',
    authRequired: true,
    requiredCapabilities: ['big5:write'],
    idempotent: false,
    idempotencyNote: 'Generates a new keyId each rotation.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Identity ID.' } },
    requestBodySchema: { reason: { type: 'string', description: 'Rotation reason.' } },
    responseSchemaDescription: '{ ok, retiredKeyId, identity }',
    errorStates: [{ status: 400, code: 'ROTATE_FAILED', condition: 'Unknown or revoked identity.' }],
    sideEffects: ['Rotates Ed25519 keys in store.'],
    requestExample: { method: 'POST', path: '/api/v1/big5/identities/machine:control-plane/rotate', headers: { Authorization: 'Bearer <token>' }, body: { reason: 'Scheduled rotation' } },
    responseExample: { ok: true, retiredKeyId: 'k1', identity: { keyId: 'k2' } },
    errorExample: { success: false, error: { code: 'ROTATE_FAILED', message: 'Identity not found' } }
  }),
  def({
    id: 'big5.identities.revoke',
    area: 'big5-persistence',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/big5/identities/:id/revoke',
    legacyPath: '/api/sef/big5/identities/:id/revoke',
    summary: 'Revoke a BIG5 cryptographic identity',
    description: 'Marks identity REVOKED so any signed transport deliveries or envelopes from it are rejected.',
    uiTriggerSource: 'BIG5 identity revocation service',
    authRequired: true,
    requiredCapabilities: ['big5:write'],
    idempotent: true,
    idempotencyNote: 'Revoking an already revoked identity keeps REVOKED state.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Identity ID.' } },
    requestBodySchema: { reason: { type: 'string', description: 'Revocation reason.' } },
    responseSchemaDescription: '{ ok }',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Identity not found.' }],
    sideEffects: ['Marks identity revoked.'],
    requestExample: { method: 'POST', path: '/api/v1/big5/identities/agent:ext-1/revoke', headers: { Authorization: 'Bearer <token>' }, body: { reason: 'Compromised' } },
    responseExample: { ok: true },
    errorExample: { success: false, error: { code: 'NOT_FOUND', message: 'Identity not found' } }
  }),
  def({
    id: 'big5.messages.list',
    area: 'big5-persistence',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/big5/messages',
    legacyPath: '/api/sef/big5/messages',
    summary: 'List BIG5 Ed25519 signed bus messages',
    description: 'Returns signed inter-agent/control-plane bus envelopes in the caller tenant.',
    uiTriggerSource: 'ActivityVerificationView BIG5 Bus tab',
    authRequired: true,
    requiredCapabilities: ['big5:read'],
    idempotent: true,
    idempotencyNote: 'Read-only list.',
    supportsPagination: true,
    responseSchemaDescription: 'Array of DurableMessageRecord items.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/big5/messages', headers: { Authorization: 'Bearer <token>' } },
    responseExample: [{ messageId: 'msg-1', messageType: 'HEARTBEAT' }],
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'big5.messages.send',
    area: 'big5-persistence',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/big5/messages/send',
    legacyPath: '/api/sef/big5/messages/send',
    summary: 'Dispatch signed zero-token BIG5 control-plane message',
    description: 'Signs and dispatches an Ed25519 message envelope strictly attributed to the authenticated principal (prevents impersonation).',
    uiTriggerSource: 'ActivityVerificationView "Send Zero-Token BIG5 Heartbeat" button',
    authRequired: true,
    requiredCapabilities: ['big5:write'],
    idempotent: false,
    idempotencyNote: 'Mints new sequence number and messageId per dispatch.',
    requestBodySchema: {
      recipientId: { type: 'string', description: 'Target identity ID (default machine:control-plane).' },
      messageType: { type: 'string', description: 'Message type (default HEARTBEAT).' },
      capabilityAuthorization: { type: 'string', description: 'Capability scope (default *).' },
      payload: { type: 'object', description: 'JSON message payload.' }
    },
    responseSchemaDescription: '{ ok, record }',
    errorStates: [{ status: 403, code: 'IDENTITY_IMPERSONATION_REJECTED', condition: 'Caller attempted to forge senderId.' }],
    sideEffects: ['Signs envelope and writes to durable transport ledger.'],
    requestExample: { method: 'POST', path: '/api/v1/big5/messages/send', headers: { Authorization: 'Bearer <token>' }, body: { messageType: 'HEARTBEAT', payload: { ping: true } } },
    responseExample: { ok: true, record: { messageId: 'msg-123' } },
    errorExample: { success: false, error: { code: 'IDENTITY_IMPERSONATION_REJECTED', message: 'Cannot impersonate senderId' } }
  }),
  def({
    id: 'big5.messages.ack',
    area: 'big5-persistence',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/big5/messages/:id/ack',
    legacyPath: '/api/sef/big5/messages/:id/ack',
    summary: 'Acknowledge a BIG5 durable bus message',
    description: 'Marks a durable message acknowledged by ID.',
    uiTriggerSource: 'BIG5 message acknowledgment handler',
    authRequired: true,
    requiredCapabilities: ['big5:write'],
    idempotent: true,
    idempotencyNote: 'Acking remains ACKED.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Message ID.' } },
    responseSchemaDescription: '{ ok, record }',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Message ID not found.' }],
    sideEffects: ['Updates message state to ACKED.'],
    requestExample: { method: 'POST', path: '/api/v1/big5/messages/msg-123/ack', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { ok: true },
    errorExample: { success: false, error: { code: 'NOT_FOUND', message: 'Message not found' } }
  }),
  def({
    id: 'big5.transport.deliver',
    area: 'big5-persistence',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/big5/transport/deliver',
    legacyPath: '/api/sef/big5/transport/deliver',
    summary: 'Deliver Ed25519 header-signed BIG5 transport envelope',
    description: 'Receives an Ed25519 transport-authenticated network message envelope from an enrolled remote runtime, verifies sender identity & tenant containment, and returns a signed ACK envelope.',
    uiTriggerSource: 'Distributed runtime BIG5 network transport endpoint',
    authRequired: false,
    requiredCapabilities: ['public:discovery'],
    idempotent: false,
    idempotencyNote: 'Enforces nonce/sequence replay protection.',
    requestBodySchema: {
      envelope: { type: 'object', required: true, description: 'Signed BIG5 transport envelope.' }
    },
    responseSchemaDescription: '{ ok, record, ackEnvelope }',
    errorStates: [
      { status: 401, code: 'TRANSPORT_AUTH_FAILED', condition: 'Missing or invalid Ed25519 transport signature headers.' },
      { status: 403, code: 'IDENTITY_IMPERSONATION_REJECTED', condition: 'Inner envelope senderId or tenant mismatch.' }
    ],
    sideEffects: ['Verifies Ed25519 transport signature and persists durable message record.'],
    requestExample: {
      method: 'POST',
      path: '/api/v1/big5/transport/deliver',
      headers: { 'x-big5-sender': 'agent:1', 'x-big5-timestamp': '...', 'x-big5-nonce': '...', 'x-big5-signature': '...' },
      body: { envelope: { senderId: 'agent:1', tenant: 'super-collective-default' } }
    },
    responseExample: { ok: true, record: { messageId: 'msg-123' }, ackEnvelope: {} },
    errorExample: { success: false, error: { code: 'TRANSPORT_AUTH_FAILED', message: 'Invalid transport signature' } }
  }),
  def({
    id: 'big5.leases.list',
    area: 'big5-persistence',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/big5/leases',
    legacyPath: '/api/sef/big5/leases',
    summary: 'List active and historical fencing-token mission leases',
    description: 'Returns distributed task leases used to guarantee mutual exclusion across autonomous agents.',
    uiTriggerSource: 'MissionsAgentsView & ActivityVerificationView lease inspection',
    authRequired: true,
    requiredCapabilities: ['big5:read'],
    idempotent: true,
    idempotencyNote: 'Read-only list.',
    supportsPagination: true,
    responseSchemaDescription: 'Array of MissionLease items.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/big5/leases', headers: { Authorization: 'Bearer <token>' } },
    responseExample: [{ leaseId: 'lease-1', taskId: 'task-1', fencingToken: 1 }],
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'big5.leases.acquire',
    area: 'big5-persistence',
    kind: 'mutation',
    method: 'POST',
    path: '/api/v1/big5/leases/acquire',
    legacyPath: '/api/sef/big5/leases/acquire',
    summary: 'Acquire a fencing-token mission lease',
    description: 'Acquires an exclusive lease for taskId with monotonic fencingToken.',
    uiTriggerSource: 'Multi-agent coordinator lease acquisition',
    authRequired: true,
    requiredCapabilities: ['big5:write'],
    idempotent: false,
    idempotencyNote: 'Returns 409 CONFLICT if task is already actively leased.',
    requestBodySchema: {
      taskId: { type: 'string', required: true, minLength: 1, description: 'Task identifier.' },
      holderAgentId: { type: 'string', required: true, minLength: 1, description: 'Agent acquiring the lease.' },
      missionId: { type: 'string', description: 'Optional mission ID.' },
      ttlSeconds: { type: 'number', min: 5, max: 3600, description: 'Lease TTL seconds.' }
    },
    responseSchemaDescription: '{ ok, lease }',
    errorStates: [{ status: 409, code: 'LEASE_HELD', condition: 'Task currently leased by another holder.' }],
    sideEffects: ['Writes MissionLease record.'],
    requestExample: { method: 'POST', path: '/api/v1/big5/leases/acquire', headers: { Authorization: 'Bearer <token>' }, body: { taskId: 'task-99', holderAgentId: 'agent:1' } },
    responseExample: { ok: true, lease: { leaseId: 'lease-99', fencingToken: 1 } },
    errorExample: { success: false, error: { code: 'LEASE_HELD', message: 'Task already leased' } }
  }),
  def({
    id: 'big5.leases.renew',
    area: 'big5-persistence',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/big5/leases/:id/renew',
    legacyPath: '/api/sef/big5/leases/:id/renew',
    summary: 'Renew an active mission lease using fencingToken',
    description: 'Extends lease TTL when matching fencingToken is supplied.',
    uiTriggerSource: 'Worker heartbeat lease renewal',
    authRequired: true,
    requiredCapabilities: ['big5:write'],
    idempotent: true,
    idempotencyNote: 'Extends expiration cleanly.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Lease ID.' } },
    requestBodySchema: {
      fencingToken: { type: 'number', required: true, description: 'Current fencing token.' },
      ttlSeconds: { type: 'number', description: 'Extension TTL seconds.' },
      checkpoint: { type: 'string', description: 'Progress checkpoint note.' }
    },
    responseSchemaDescription: '{ ok, lease }',
    errorStates: [{ status: 409, code: 'FENCING_TOKEN_MISMATCH', condition: 'Stale fencing token or expired lease.' }],
    sideEffects: ['Updates lease expiresAt.'],
    requestExample: { method: 'POST', path: '/api/v1/big5/leases/lease-99/renew', headers: { Authorization: 'Bearer <token>' }, body: { fencingToken: 1, ttlSeconds: 60 } },
    responseExample: { ok: true },
    errorExample: { success: false, error: { code: 'FENCING_TOKEN_MISMATCH', message: 'Invalid fencingToken' } }
  }),
  def({
    id: 'big5.leases.action',
    area: 'big5-persistence',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/big5/leases/:id/action',
    legacyPath: '/api/sef/big5/leases/:id/action',
    summary: 'Complete, release, or fail a mission lease',
    description: 'Transitions lease state with fencingToken verification.',
    uiTriggerSource: 'Worker completion/release lease call',
    authRequired: true,
    requiredCapabilities: ['big5:write'],
    idempotent: false,
    idempotencyNote: 'Transitions lease to terminal state.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Lease ID.' } },
    requestBodySchema: {
      fencingToken: { type: 'number', required: true, description: 'Current fencing token.' },
      action: { type: 'string', required: true, enumValues: ['COMPLETE', 'FAIL', 'RELEASE', 'RENEW'], description: 'Lease action.' },
      checkpoint: { type: 'string', description: 'Completion checkpoint note.' }
    },
    responseSchemaDescription: '{ ok, lease }',
    errorStates: [{ status: 409, code: 'LEASE_STATE_ERROR', condition: 'Stale token or unknown lease.' }],
    sideEffects: ['Updates MissionLease state.'],
    requestExample: { method: 'POST', path: '/api/v1/big5/leases/lease-99/action', headers: { Authorization: 'Bearer <token>' }, body: { fencingToken: 1, action: 'RELEASE' } },
    responseExample: { ok: true },
    errorExample: { success: false, error: { code: 'LEASE_STATE_ERROR', message: 'Invalid transition' } }
  }),
  def({
    id: 'integrations.list',
    area: 'big5-persistence',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/integrations',
    legacyPath: '/api/sef/integrations',
    summary: 'List governed external integrations',
    description: 'Returns registered external webhooks, SDKs, or MCP adapters with trust/revocation posture.',
    uiTriggerSource: 'ActivityVerificationView Integrations tab',
    authRequired: true,
    requiredCapabilities: ['integrations:read'],
    idempotent: true,
    idempotencyNote: 'Read-only list.',
    supportsPagination: true,
    responseSchemaDescription: 'Array of GovernedIntegration items.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/integrations', headers: { Authorization: 'Bearer <token>' } },
    responseExample: [],
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'integrations.register',
    area: 'big5-persistence',
    kind: 'mutation',
    method: 'POST',
    path: '/api/v1/integrations',
    legacyPath: '/api/sef/integrations',
    summary: 'Register a governed interoperability integration',
    description: 'Enrolls an external service integration under governance review before trust activation.',
    uiTriggerSource: 'Interoperability registration endpoint',
    authRequired: true,
    requiredCapabilities: ['integrations:write'],
    idempotent: false,
    idempotencyNote: 'Registers integration record.',
    requestBodySchema: {
      id: { type: 'string', required: true, description: 'Integration ID.' },
      name: { type: 'string', required: true, description: 'Integration display name.' },
      kind: { type: 'string', description: 'Integration kind.' },
      endpoint: { type: 'string', description: 'Optional endpoint URL.' }
    },
    responseSchemaDescription: '{ ok, integration }',
    errorStates: [{ status: 400, code: 'VALIDATION_ERROR', condition: 'Invalid integration schema.' }],
    sideEffects: ['Saves integration to store.'],
    requestExample: { method: 'POST', path: '/api/v1/integrations', headers: { Authorization: 'Bearer <token>' }, body: { id: 'int-ci', name: 'GitHub Actions', kind: 'webhook' } },
    responseExample: { ok: true },
    errorExample: { success: false, error: { code: 'VALIDATION_ERROR', message: 'id and name required' } }
  }),
  def({
    id: 'integrations.action',
    area: 'big5-persistence',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/integrations/:id/action',
    legacyPath: '/api/sef/integrations/:id/action',
    summary: 'Trust or revoke a governed integration',
    description: 'Transitions an integration between TRUSTED and REVOKED states.',
    uiTriggerSource: 'ActivityVerificationView Integrations tab "Trust" / "Revoke" buttons',
    authRequired: true,
    requiredCapabilities: ['integrations:write'],
    idempotent: true,
    idempotencyNote: 'Applies target TRUST/REVOKE state.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Integration ID.' } },
    requestBodySchema: { action: { type: 'string', required: true, enumValues: ['TRUST', 'REVOKE'], description: 'Action.' } },
    responseSchemaDescription: '{ ok, integration }',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Integration not found.' }],
    sideEffects: ['Updates trust status in integrations store.'],
    requestExample: { method: 'POST', path: '/api/v1/integrations/int-ci/action', headers: { Authorization: 'Bearer <token>' }, body: { action: 'TRUST' } },
    responseExample: { ok: true },
    errorExample: { success: false, error: { code: 'NOT_FOUND', message: 'Integration not found' } }
  }),
  def({
    id: 'observability.traces.list',
    area: 'observability-audit',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/observability/traces',
    legacyPath: '/api/sef/observability/traces',
    summary: 'List OpenTelemetry engineering & security traces',
    description: 'Returns redacted W3C trace events with attribution, spanIds, status filters, search, and pagination.',
    uiTriggerSource: 'ActivityVerificationView "OTel Security Traces" tab & filter input',
    authRequired: true,
    requiredCapabilities: ['observability:read'],
    idempotent: true,
    idempotencyNote: 'Read-only telemetry query.',
    supportsSearch: true,
    supportsPagination: true,
    querySchema: {
      status: { type: 'string', enumValues: ['OK', 'ERROR'], description: 'Filter by span status.' },
      q: { type: 'string', description: 'Search event name, agent, or mission.' },
      limit: { type: 'number', min: 1, max: 500, description: 'Max traces (default 100).' },
      offset: { type: 'number', min: 0, description: 'Offset.' }
    },
    responseSchemaDescription: 'Array of OtelTraceEvent records.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/observability/traces?limit=50', headers: { Authorization: 'Bearer <token>' } },
    responseExample: [{ traceId: '...', name: 'api.v1.manifest.get', status: 'OK' }],
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  // =========================================================================
  // PROJECT BRAIN (ADRs, Tasks, Defects, Patterns, Release Evidence)
  // =========================================================================
  def({
    id: 'brain.summary.get',
    area: 'brain',
    kind: 'read',
    method: 'GET',
    path: '/api/v1/brain/summary',
    summary: 'Get Project Brain summary counts',
    description: 'Returns counts of ADRs, open/done tasks, artifacts, known defects, reusable patterns, and release evidence runs.',
    uiTriggerSource: 'ProjectBrainView header & DashboardView summary strip',
    authRequired: true,
    requiredCapabilities: ['brain:read'],
    idempotent: true,
    idempotencyNote: 'Read-only SQLite aggregate query.',
    responseSchemaDescription: 'ProjectBrainSummary object.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/brain/summary', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { adrsCount: 4, adrsAccepted: 4, tasksCount: 2, defectsOpen: 0 },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'brain.adrs.list',
    area: 'brain',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/brain/adrs',
    summary: 'List Architecture Decision Records (ADRs)',
    description: 'Lists persisted ADRs with optional status or tag filters.',
    uiTriggerSource: 'ProjectBrainView "ADRs" tab',
    authRequired: true,
    requiredCapabilities: ['brain:read'],
    idempotent: true,
    idempotencyNote: 'Read-only ADR query.',
    querySchema: {
      status: { type: 'string', enumValues: ['PROPOSED', 'ACCEPTED', 'SUPERSEDED', 'REJECTED'], description: 'Filter by ADR status.' },
      tag: { type: 'string', description: 'Filter by tag.' }
    },
    responseSchemaDescription: 'Array of ArchitectureDecisionRecord objects.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/brain/adrs', headers: { Authorization: 'Bearer <token>' } },
    responseExample: [{ adrId: 'ADR-001', title: 'Fail-Closed Execution Isolation', status: 'ACCEPTED' }],
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'brain.adrs.save',
    area: 'brain',
    kind: 'mutation',
    method: 'POST',
    path: '/api/v1/brain/adrs',
    summary: 'Create or update an Architecture Decision Record',
    description: 'Upserts a persistent ADR into SQLite project_brain_adrs.',
    uiTriggerSource: 'ProjectBrainView "Record ADR" form',
    authRequired: true,
    requiredCapabilities: ['brain:write'],
    idempotent: true,
    idempotencyNote: 'Upserts by adrId.',
    requestBodySchema: {
      adrId: { type: 'string', required: true, minLength: 3, description: 'ADR identifier (e.g., ADR-005).' },
      title: { type: 'string', required: true, minLength: 3, description: 'ADR title.' },
      status: { type: 'string', required: true, enumValues: ['PROPOSED', 'ACCEPTED', 'SUPERSEDED', 'REJECTED'], description: 'ADR status.' },
      context: { type: 'string', required: true, description: 'Architectural context.' },
      decision: { type: 'string', required: true, description: 'Chosen decision.' },
      consequences: { type: 'string', required: true, description: 'Expected consequences.' },
      author: { type: 'string', description: 'Author identity.' },
      tags: { type: 'array', description: 'Tag strings.' }
    },
    responseSchemaDescription: 'Persisted ArchitectureDecisionRecord.',
    errorStates: [{ status: 400, code: 'VALIDATION_ERROR', condition: 'Missing required ADR fields.' }],
    sideEffects: ['Persists ADR in SQLite project_brain_adrs table.'],
    requestExample: {
      method: 'POST',
      path: '/api/v1/brain/adrs',
      headers: { Authorization: 'Bearer <token>' },
      body: { adrId: 'ADR-005', title: 'Unified Capability Registry', status: 'ACCEPTED', context: 'Parity', decision: 'Single source', consequences: 'Zero drift' }
    },
    responseExample: { adrId: 'ADR-005', status: 'ACCEPTED' },
    errorExample: { success: false, error: { code: 'VALIDATION_ERROR', message: 'body.adrId is required.' } }
  }),
  def({
    id: 'brain.tasks.list',
    area: 'brain',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/brain/tasks',
    summary: 'List Project Brain engineering tasks',
    description: 'Lists persisted engineering tasks with optional status/priority filtering.',
    uiTriggerSource: 'ProjectBrainView "Tasks" tab',
    authRequired: true,
    requiredCapabilities: ['brain:read'],
    idempotent: true,
    idempotencyNote: 'Read-only query.',
    querySchema: {
      status: { type: 'string', enumValues: ['TODO', 'IN_PROGRESS', 'REVIEW', 'DONE', 'BLOCKED'], description: 'Task status.' },
      priority: { type: 'string', enumValues: ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'], description: 'Task priority.' }
    },
    responseSchemaDescription: 'Array of BrainTask records.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/brain/tasks', headers: { Authorization: 'Bearer <token>' } },
    responseExample: [{ taskId: 'task-1', title: 'Verify parity', status: 'DONE' }],
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'brain.tasks.save',
    area: 'brain',
    kind: 'mutation',
    method: 'POST',
    path: '/api/v1/brain/tasks',
    summary: 'Create or update a Project Brain task',
    description: 'Creates or updates a durable engineering task in SQLite project_brain_tasks.',
    uiTriggerSource: 'ProjectBrainView "Add Task" & status toggle controls',
    authRequired: true,
    requiredCapabilities: ['brain:write'],
    idempotent: false,
    idempotencyNote: 'Generates taskId if omitted; updates if taskId is provided.',
    requestBodySchema: {
      taskId: { type: 'string', description: 'Optional existing taskId to update.' },
      title: { type: 'string', required: true, minLength: 2, description: 'Task title.' },
      status: { type: 'string', enumValues: ['TODO', 'IN_PROGRESS', 'REVIEW', 'DONE', 'BLOCKED'], description: 'Task status.' },
      priority: { type: 'string', enumValues: ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'], description: 'Task priority.' },
      assignee: { type: 'string', description: 'Assignee identity.' }
    },
    responseSchemaDescription: 'Persisted BrainTask.',
    errorStates: [{ status: 400, code: 'VALIDATION_ERROR', condition: 'Missing title.' }],
    sideEffects: ['Persists task in SQLite project_brain_tasks.'],
    requestExample: { method: 'POST', path: '/api/v1/brain/tasks', headers: { Authorization: 'Bearer <token>' }, body: { title: 'Audit endpoints', priority: 'HIGH' } },
    responseExample: { taskId: 'task-abc', title: 'Audit endpoints', status: 'TODO' },
    errorExample: { success: false, error: { code: 'VALIDATION_ERROR', message: 'body.title is required.' } }
  }),
  def({
    id: 'brain.tasks.delete',
    area: 'brain',
    kind: 'mutation',
    method: 'DELETE',
    path: '/api/v1/brain/tasks/:id',
    summary: 'Delete a Project Brain task',
    description: 'Removes a task from SQLite project_brain_tasks by taskId.',
    uiTriggerSource: 'ProjectBrainView task delete button',
    authRequired: true,
    requiredCapabilities: ['brain:write'],
    idempotent: true,
    idempotencyNote: 'Returns 404 if already removed.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Task ID.' } },
    responseSchemaDescription: '{ deleted: true, taskId }',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Task not found.' }],
    sideEffects: ['Deletes row from project_brain_tasks.'],
    requestExample: { method: 'DELETE', path: '/api/v1/brain/tasks/task-abc', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { deleted: true, taskId: 'task-abc' },
    errorExample: { success: false, error: { code: 'NOT_FOUND', message: 'Task not found.' } }
  }),
  def({
    id: 'brain.defects.list',
    area: 'brain',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/brain/defects',
    summary: 'List known Project Brain defects',
    description: 'Lists tracked defects with reproduction steps, severity, and remediation status.',
    uiTriggerSource: 'ProjectBrainView "Defects" tab',
    authRequired: true,
    requiredCapabilities: ['brain:read'],
    idempotent: true,
    idempotencyNote: 'Read-only query.',
    responseSchemaDescription: 'Array of BrainDefect records.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/brain/defects', headers: { Authorization: 'Bearer <token>' } },
    responseExample: [{ defectId: 'def-1', title: 'Stale model ID', status: 'FIXED' }],
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'brain.defects.save',
    area: 'brain',
    kind: 'mutation',
    method: 'POST',
    path: '/api/v1/brain/defects',
    summary: 'Record or update a known defect',
    description: 'Creates or updates a defect record in SQLite project_brain_defects.',
    uiTriggerSource: 'ProjectBrainView "Log Defect" form & status buttons',
    authRequired: true,
    requiredCapabilities: ['brain:write'],
    idempotent: false,
    idempotencyNote: 'Creates or updates by defectId.',
    requestBodySchema: {
      defectId: { type: 'string', description: 'Optional existing defectId.' },
      title: { type: 'string', required: true, minLength: 3, description: 'Defect title.' },
      affectedComponent: { type: 'string', required: true, description: 'Component or file affected.' },
      severity: { type: 'string', enumValues: ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'], description: 'Defect severity.' },
      status: { type: 'string', enumValues: ['OPEN', 'INVESTIGATING', 'REPRODUCED', 'FIXED', 'WONT_FIX'], description: 'Status.' },
      reproductionSteps: { type: 'string', description: 'Steps to reproduce.' },
      remediationNotes: { type: 'string', description: 'Fix notes.' }
    },
    responseSchemaDescription: 'Persisted BrainDefect.',
    errorStates: [{ status: 400, code: 'VALIDATION_ERROR', condition: 'Missing title or component.' }],
    sideEffects: ['Persists defect in project_brain_defects.'],
    requestExample: { method: 'POST', path: '/api/v1/brain/defects', headers: { Authorization: 'Bearer <token>' }, body: { title: 'Race condition', affectedComponent: 'sandboxAdapter.ts', severity: 'HIGH' } },
    responseExample: { defectId: 'def-1', status: 'OPEN' },
    errorExample: { success: false, error: { code: 'VALIDATION_ERROR', message: 'body.title is required.' } }
  }),
  def({
    id: 'brain.patterns.list',
    area: 'brain',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/brain/patterns',
    summary: 'List reusable architectural patterns',
    description: 'Returns cataloged reusable engineering patterns and trade-offs.',
    uiTriggerSource: 'ProjectBrainView "Patterns" tab',
    authRequired: true,
    requiredCapabilities: ['brain:read'],
    idempotent: true,
    idempotencyNote: 'Read-only query.',
    responseSchemaDescription: 'Array of BrainPattern objects.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/brain/patterns', headers: { Authorization: 'Bearer <token>' } },
    responseExample: [{ patternId: 'PAT-001', title: 'In-Memory Bearer Auth' }],
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'brain.evidence.list',
    area: 'brain',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/brain/evidence',
    summary: 'List release & test verification evidence',
    description: 'Returns recorded test suite runs, manifest hashes, and duration telemetry.',
    uiTriggerSource: 'ProjectBrainView "Evidence" tab',
    authRequired: true,
    requiredCapabilities: ['brain:read'],
    idempotent: true,
    idempotencyNote: 'Read-only query.',
    responseSchemaDescription: 'Array of BrainEvidence records.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/brain/evidence', headers: { Authorization: 'Bearer <token>' } },
    responseExample: [{ evidenceId: 'ev-1', suiteName: 'platform-upgrade', passed: true }],
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'brain.evidence.record',
    area: 'brain',
    kind: 'mutation',
    method: 'POST',
    path: '/api/v1/brain/evidence',
    summary: 'Record release/test verification evidence',
    description: 'Persists cryptographic release/test verification evidence to Project Brain.',
    uiTriggerSource: 'ProjectBrainView "Record Evidence" button & CI test runners',
    authRequired: true,
    requiredCapabilities: ['brain:write'],
    idempotent: false,
    idempotencyNote: 'Appends new immutable evidence record.',
    requestBodySchema: {
      suiteName: { type: 'string', required: true, description: 'Test suite name.' },
      passed: { type: 'boolean', required: true, description: 'Whether the run passed.' },
      durationMs: { type: 'number', description: 'Duration in ms.' }
    },
    responseSchemaDescription: 'Persisted BrainEvidence record.',
    errorStates: [{ status: 400, code: 'VALIDATION_ERROR', condition: 'Missing suiteName or passed.' }],
    sideEffects: ['Persists evidence in project_brain_evidence.'],
    requestExample: { method: 'POST', path: '/api/v1/brain/evidence', headers: { Authorization: 'Bearer <token>' }, body: { suiteName: 'security-regression', passed: true, durationMs: 420 } },
    responseExample: { evidenceId: 'ev-123', passed: true },
    errorExample: { success: false, error: { code: 'VALIDATION_ERROR', message: 'body.suiteName is required.' } }
  }),
  // =========================================================================
  // BENCHMARK & EVALUATION LAB
  // =========================================================================
  def({
    id: 'benchmarks.list',
    area: 'benchmarks',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/benchmarks',
    summary: 'List Benchmark Lab tasks and historical runs',
    description: 'Returns repeatable engineering benchmark definitions and recent scored executions.',
    uiTriggerSource: 'BenchmarksView initial load',
    authRequired: true,
    requiredCapabilities: ['benchmarks:read'],
    idempotent: true,
    idempotencyNote: 'Read-only benchmark query.',
    responseSchemaDescription: '{ definitions, history }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/benchmarks', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { definitions: [{ benchmarkId: 'BENCH-001' }], history: [] },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'benchmarks.run',
    area: 'benchmarks',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/benchmarks/:id/run',
    summary: 'Execute a single repeatable benchmark',
    description: 'Runs a deterministic engineering benchmark, scores correctness/security/efficiency, and persists results.',
    uiTriggerSource: 'BenchmarksView "Run Benchmark" button',
    authRequired: true,
    requiredCapabilities: ['benchmarks:execute'],
    idempotent: false,
    idempotencyNote: 'Creates a new scored BenchmarkRunRecord.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Benchmark ID (e.g. BENCH-001).' } },
    requestBodySchema: {
      providerId: { type: 'string', description: 'Optional provider adapter ID.' },
      modelId: { type: 'string', description: 'Optional model ID.' }
    },
    responseSchemaDescription: 'BenchmarkRunRecord with detailed metrics.',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Benchmark ID not found.' }],
    sideEffects: ['Appends scored run to SQLite benchmark_runs.'],
    requestExample: { method: 'POST', path: '/api/v1/benchmarks/BENCH-001/run', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { runId: 'brun-1', benchmarkId: 'BENCH-001', score: 100, status: 'PASSED' },
    errorExample: { success: false, error: { code: 'NOT_FOUND', message: 'Benchmark not found' } }
  }),
  def({
    id: 'benchmarks.runAll',
    area: 'benchmarks',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/benchmarks/run-all',
    summary: 'Run full Benchmark Evaluation Suite',
    description: 'Executes all 5 engineering benchmarks sequentially and computes composite platform score.',
    uiTriggerSource: 'BenchmarksView "Run Full Suite" button',
    authRequired: true,
    requiredCapabilities: ['benchmarks:execute'],
    idempotent: false,
    idempotencyNote: 'Creates scored runs for every benchmark.',
    responseSchemaDescription: '{ results, averageScore, totalDurationMs, allPassed }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Persists 5 BenchmarkRunRecords to SQLite benchmark_runs.'],
    requestExample: { method: 'POST', path: '/api/v1/benchmarks/run-all', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { averageScore: 99, allPassed: true, results: [] },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  // =========================================================================
  // UNIVERSAL MULTI-PROVIDER ADAPTERS
  // =========================================================================
  def({
    id: 'providers.universal.list',
    area: 'models-providers',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/providers/universal',
    summary: 'List Universal Multi-Provider Adapters',
    description: 'Returns all registered provider adapters (Gemini, ChatGPT/OpenAI, Grok, Local Ollama, Browser/Deterministic) with supported models.',
    uiTriggerSource: 'ModelsProvidersView "Universal Adapters" panel',
    authRequired: true,
    requiredCapabilities: ['models:read'],
    idempotent: true,
    idempotencyNote: 'Read-only adapter catalog.',
    responseSchemaDescription: 'Array of adapter descriptors and supported models.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/providers/universal', headers: { Authorization: 'Bearer <token>' } },
    responseExample: [{ providerId: 'google-genai', configured: false, models: [] }],
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'providers.universal.probe',
    area: 'models-providers',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/providers/universal/probe',
    summary: 'Probe all universal provider adapters',
    description: 'Executes live connectivity and authentication health probes across Gemini, OpenAI, Grok, Ollama, and Deterministic adapters.',
    uiTriggerSource: 'ModelsProvidersView "Probe Universal Adapters" button',
    authRequired: true,
    requiredCapabilities: ['models:probe'],
    idempotent: true,
    idempotencyNote: 'Read-only health check.',
    responseSchemaDescription: 'Array of ProviderHealthReport objects.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'POST', path: '/api/v1/providers/universal/probe', headers: { Authorization: 'Bearer <token>' } },
    responseExample: [{ providerId: 'browser-tool', status: 'operational', latencyMs: 1 }],
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'providers.universal.generate',
    area: 'models-providers',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/providers/universal/generate',
    summary: 'Invoke unified text generation across any configured provider adapter',
    description: 'Dispatches prompt generation through the selected universal provider adapter (e.g., google-genai, openai-compatible, xai-grok, local-ollama, browser-tool).',
    uiTriggerSource: 'ModelsProvidersView "Test Provider" console & BenchmarksView',
    authRequired: true,
    requiredCapabilities: ['models:read'],
    idempotent: false,
    idempotencyNote: 'Executes model generation.',
    requestBodySchema: {
      providerId: { type: 'string', required: true, enumValues: ['google-genai', 'openai-compatible', 'xai-grok', 'local-ollama', 'browser-tool'], description: 'Provider adapter ID.' },
      modelId: { type: 'string', description: 'Optional model ID.' },
      prompt: { type: 'string', required: true, minLength: 1, description: 'Prompt text.' }
    },
    responseSchemaDescription: 'UniversalGenerateResult object.',
    errorStates: [{ status: 400, code: 'VALIDATION_ERROR', condition: 'Missing providerId or prompt.' }],
    sideEffects: ['Invokes configured provider adapter.'],
    requestExample: { method: 'POST', path: '/api/v1/providers/universal/generate', headers: { Authorization: 'Bearer <token>' }, body: { providerId: 'browser-tool', prompt: 'Ping' } },
    responseExample: { ok: true, providerId: 'browser-tool', text: '...' },
    errorExample: { success: false, error: { code: 'VALIDATION_ERROR', message: 'body.prompt is required.' } }
  }),
  // =========================================================================
  // CRYPTOGRAPHIC PORTABILITY EXPORT / IMPORT VERIFICATION
  // =========================================================================
  def({
    id: 'portability.export',
    area: 'portability',
    kind: 'export',
    method: 'GET',
    path: '/api/v1/portability/export',
    summary: 'Export signed cryptographic portability bundle',
    description: 'Generates complete workspace manifest, file SHA-256 inventory, lockfile identity, Project Brain records, and SLSA DSSE Ed25519 attestation.',
    uiTriggerSource: 'ProjectsIntelligenceView / ProjectBrainView "Export Portability Bundle" button',
    authRequired: true,
    requiredCapabilities: ['portability:export'],
    idempotent: true,
    idempotencyNote: 'Generates fresh cryptographic export bundle.',
    responseSchemaDescription: 'PortabilityBundle with payload, payloadSha256, and dsseAttestation.',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Signs DSSE attestation with workspace Ed25519 key.'],
    requestExample: { method: 'GET', path: '/api/v1/portability/export', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { payloadSha256: '...', dsseAttestation: {} },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'portability.verify',
    area: 'portability',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/portability/verify',
    summary: 'Verify an imported portability bundle',
    description: 'Cryptographically validates payload SHA-256, DSSE Ed25519 signature, and manifest integrity with zero script execution.',
    uiTriggerSource: 'ProjectsIntelligenceView / ProjectBrainView "Verify Bundle" form',
    authRequired: true,
    requiredCapabilities: ['portability:verify'],
    idempotent: true,
    idempotencyNote: 'Pure cryptographic verification.',
    requestBodySchema: {
      bundle: { type: 'object', required: true, description: 'PortabilityBundle JSON object.' }
    },
    responseSchemaDescription: 'BundleVerificationReport.',
    errorStates: [{ status: 400, code: 'VALIDATION_ERROR', condition: 'Missing bundle object.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'POST', path: '/api/v1/portability/verify', headers: { Authorization: 'Bearer <token>' }, body: { bundle: {} } },
    responseExample: { valid: true, signatureValid: true, payloadIntegrityValid: true },
    errorExample: { success: false, error: { code: 'VALIDATION_ERROR', message: 'body.bundle is required.' } }
  }),
  // =========================================================================
  // MODULE LOADER & UNIFIED CAPABILITY REGISTRY PARITY
  // =========================================================================
  def({
    id: 'modules.list',
    area: 'modules',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/modules',
    summary: 'List platform modules & lazy-loading telemetry',
    description: 'Returns registered server modules, lifecycle states, memory footprints, and idle statistics.',
    uiTriggerSource: 'ApiEndpointsView "Module Loader & Parity" tab',
    authRequired: false,
    requiredCapabilities: ['public:discovery'],
    idempotent: true,
    idempotencyNote: 'Read-only module inspection.',
    responseSchemaDescription: '{ modules, memorySummary }',
    errorStates: [],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/modules' },
    responseExample: { modules: [], memorySummary: { totalRegisteredModules: 7 } },
    errorExample: { success: false, error: { code: 'INTERNAL_ERROR', message: 'Module loader failure' } }
  }),
  def({
    id: 'modules.unloadIdle',
    area: 'modules',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/modules/unload-idle',
    summary: 'Unload idle lazy modules',
    description: 'Reclaims memory from lazy modules exceeding the idle age threshold.',
    uiTriggerSource: 'ApiEndpointsView "Unload Idle Modules" button',
    authRequired: true,
    requiredCapabilities: ['settings:write'],
    idempotent: true,
    idempotencyNote: 'Safe idle state transition.',
    requestBodySchema: {
      maxIdleMinutes: { type: 'number', min: 0, max: 1440, description: 'Idle threshold in minutes (default 30).' }
    },
    responseSchemaDescription: '{ unloaded, memorySummary }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Transitions idle lazy modules to IDLE state.'],
    requestExample: { method: 'POST', path: '/api/v1/modules/unload-idle', headers: { Authorization: 'Bearer <token>' }, body: { maxIdleMinutes: 30 } },
    responseExample: { unloaded: [], memorySummary: {} },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'unified.registry.list',
    area: 'api-discovery',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/unified-registry',
    summary: 'List Unified Master Capability Registry',
    description: 'Returns the complete cross-layer inventory spanning UI views, API v1 routes, Chief Engineer worker actions, permissions, and test bindings.',
    uiTriggerSource: 'ApiEndpointsView "Unified Registry & Parity" tab',
    authRequired: false,
    requiredCapabilities: ['public:discovery'],
    idempotent: true,
    idempotencyNote: 'Read-only master capability catalog.',
    responseSchemaDescription: 'Array of UnifiedCapabilitySpec.',
    errorStates: [],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/unified-registry' },
    responseExample: [{ id: 'ui:project-brain', parityState: 'FULL_PARITY' }],
    errorExample: { success: false, error: { code: 'INTERNAL_ERROR', message: 'Failed' } }
  }),
  def({
    id: 'unified.registry.parity',
    area: 'api-discovery',
    kind: 'status',
    method: 'GET',
    path: '/api/v1/unified-registry/parity',
    summary: 'Run automated UI/API/Worker/Test Parity Audit',
    description: 'Verifies 100% UI-to-API parity, worker coverage, and test suite mappings across the entire platform.',
    uiTriggerSource: 'ApiEndpointsView parity badge & automated tests',
    authRequired: false,
    requiredCapabilities: ['public:discovery'],
    idempotent: true,
    idempotencyNote: 'Deterministic parity calculation.',
    responseSchemaDescription: 'Parity audit report.',
    errorStates: [],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/unified-registry/parity' },
    responseExample: { totalCapabilities: 120, uiCoverage: { totalUiViews: 14, withApiBacking: 14 } },
    errorExample: { success: false, error: { code: 'INTERNAL_ERROR', message: 'Audit failed' } }
  }),

  // =========================================================================
  // DURABLE EXECUTION, LEASES, CHECKPOINTS & EVIDENCE LEDGER
  // =========================================================================
  def({
    id: 'jobs.list',
    area: 'durable-execution',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/jobs',
    summary: 'List durable jobs with recovery & lease status',
    description: 'Lists persistent durable jobs with status counts (active, queued, leased, stale, failed, completed, cancelled, resumable), typed failures, and verification state.',
    uiTriggerSource: 'ChiefEngineerControlView -> Durable Jobs & Evidence sub-tab',
    authRequired: true,
    requiredCapabilities: ['chief-engineer:read'],
    idempotent: true,
    idempotencyNote: 'Read-only durable job query.',
    supportsSearch: true,
    supportsPagination: true,
    querySchema: {
      status: { type: 'string', enumValues: ['active', 'queued', 'leased', 'running', 'paused', 'waiting_for_approval', 'retrying', 'stale', 'completed', 'failed', 'cancelled'], description: 'Filter by job status or active group.' },
      sessionId: { type: 'string', description: 'Filter by worker/developer session ID.' },
      source: { type: 'string', enumValues: ['chief-engineer', 'manual-stream', 'worker-action'], description: 'Filter by job source.' },
      resumable: { type: 'boolean', description: 'Filter by resumable flag.' },
      stale: { type: 'boolean', description: 'Filter stale or expired-lease jobs.' },
      q: { type: 'string', description: 'Free-text search over jobId, title, owner, target, and failures.' },
      limit: { type: 'number', min: 1, max: 200, description: 'Max jobs returned.' },
      offset: { type: 'number', min: 0, description: 'Pagination offset.' }
    },
    responseSchemaDescription: '{ jobs, counts, total }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/jobs', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { jobs: [], counts: { total: 0, active: 0, stale: 0, resumable: 0 }, total: 0 },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'jobs.sweepStale',
    area: 'durable-execution',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/jobs/sweep-stale',
    summary: 'Detect and mark stale leases recoverable',
    description: 'Scans active/leased/running jobs for expired leases or missed heartbeats, transitions them to stale, updates resumability, and records evidence.',
    uiTriggerSource: 'DurableJobsPanel "Sweep Stale Leases" button',
    authRequired: true,
    requiredCapabilities: ['chief-engineer:control'],
    idempotent: true,
    idempotencyNote: 'Idempotent sweep over expired leases.',
    requestBodySchema: {
      missedHeartbeatTtlMs: { type: 'number', min: 50, max: 86400000, description: 'Optional heartbeat expiration threshold in ms.' }
    },
    responseSchemaDescription: '{ sweptCount, markedJobIds, jobs }',
    errorStates: [{ status: 403, code: 'FORBIDDEN', condition: 'Requires chief-engineer:control capability.' }],
    sideEffects: ['Marks expired leases stale and appends stale_lease_detected evidence entries.'],
    requestExample: { method: 'POST', path: '/api/v1/jobs/sweep-stale', headers: { Authorization: 'Bearer <token>' }, body: {} },
    responseExample: { sweptCount: 1, markedJobIds: ['task-123'] },
    errorExample: { success: false, error: { code: 'FORBIDDEN', message: 'Forbidden' } }
  }),
  def({
    id: 'jobs.get',
    area: 'durable-execution',
    kind: 'item',
    method: 'GET',
    path: '/api/v1/jobs/:id',
    summary: 'Inspect durable job, verification gate, checkpoints, and evidence',
    description: 'Returns full durable job record, all checkpoints, and append-only evidence trail for a single jobId.',
    uiTriggerSource: 'DurableJobsPanel job detail inspector',
    authRequired: true,
    requiredCapabilities: ['chief-engineer:read'],
    idempotent: true,
    idempotencyNote: 'Read-only job inspection.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Durable job ID.' } },
    responseSchemaDescription: '{ job, checkpoints, evidence }',
    errorStates: [{ status: 404, code: 'JOB_NOT_FOUND', condition: 'Durable job not found.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/jobs/task-123', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { job: {}, checkpoints: [], evidence: [] },
    errorExample: { success: false, error: { code: 'JOB_NOT_FOUND', message: 'Job not found' } }
  }),
  def({
    id: 'jobs.checkpoints.list',
    area: 'durable-execution',
    kind: 'read',
    method: 'GET',
    path: '/api/v1/jobs/:id/checkpoints',
    summary: 'Inspect job checkpoint history and latest valid checkpoint',
    description: 'Returns ordered checkpoints and latest valid recovery point for a durable job.',
    uiTriggerSource: 'DurableJobsPanel Checkpoints tab',
    authRequired: true,
    requiredCapabilities: ['chief-engineer:read'],
    idempotent: true,
    idempotencyNote: 'Read-only checkpoint inspection.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Durable job ID.' } },
    responseSchemaDescription: '{ jobId, checkpoints, latestValid }',
    errorStates: [{ status: 404, code: 'JOB_NOT_FOUND', condition: 'Durable job not found.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/jobs/task-123/checkpoints', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { jobId: 'task-123', checkpoints: [], latestValid: null },
    errorExample: { success: false, error: { code: 'JOB_NOT_FOUND', message: 'Job not found' } }
  }),
  def({
    id: 'jobs.lease.acquire',
    area: 'durable-execution',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/jobs/:id/lease',
    summary: 'Acquire or reclaim fenced lease on durable job',
    description: 'Acquires an exclusive fenced lease for a job, rejecting conflicting active holders with LEASE_CONFLICT unless forceTakeover is authorized.',
    uiTriggerSource: 'DurableJobsPanel "Acquire Lease" control',
    authRequired: true,
    requiredCapabilities: ['chief-engineer:control'],
    idempotent: false,
    idempotencyNote: 'Allocates new monotonic fencing token on lease acquisition or takeover.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Durable job ID.' } },
    requestBodySchema: {
      holderPrincipalId: { type: 'string', description: 'Optional lease holder override.' },
      ttlMs: { type: 'number', min: 100, max: 86400000, description: 'Lease TTL in ms.' },
      expectedFencingToken: { type: 'number', min: 0, description: 'Optional expected fencing token.' },
      forceTakeover: { type: 'boolean', description: 'Force lease takeover from existing holder.' }
    },
    responseSchemaDescription: '{ job, fencingToken }',
    errorStates: [{ status: 409, code: 'LEASE_CONFLICT', condition: 'Unexpired lease held by another principal.' }],
    sideEffects: ['Updates durable job lease state and appends lease_acquired evidence.'],
    requestExample: { method: 'POST', path: '/api/v1/jobs/task-123/lease', headers: { Authorization: 'Bearer <token>' }, body: {} },
    responseExample: { job: {}, fencingToken: 1 },
    errorExample: { success: false, error: { code: 'LEASE_CONFLICT', message: 'Active lease held' } }
  }),
  def({
    id: 'jobs.heartbeat',
    area: 'durable-execution',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/jobs/:id/heartbeat',
    summary: 'Renew durable job heartbeat and lease TTL',
    description: 'Extends lease expiration and heartbeat timestamp for an active leased job when fencingToken matches.',
    uiTriggerSource: 'DurableJobsPanel "Heartbeat" button',
    authRequired: true,
    requiredCapabilities: ['chief-engineer:control'],
    idempotent: true,
    idempotencyNote: 'Extends active lease TTL without incrementing fencing token.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Durable job ID.' } },
    requestBodySchema: {
      fencingToken: { type: 'number', min: 0, description: 'Fencing token to validate lease ownership.' },
      ttlMs: { type: 'number', min: 100, max: 86400000, description: 'Extended lease TTL in ms.' },
      progressNote: { type: 'string', maxLength: 400, description: 'Optional heartbeat note.' }
    },
    responseSchemaDescription: '{ job, heartbeatAt, leaseExpiresAt }',
    errorStates: [{ status: 409, code: 'LEASE_CONFLICT', condition: 'Expired lease or stale fencing token.' }],
    sideEffects: ['Updates durable_jobs heartbeat_at and lease_expires_at.'],
    requestExample: { method: 'POST', path: '/api/v1/jobs/task-123/heartbeat', headers: { Authorization: 'Bearer <token>' }, body: {} },
    responseExample: { heartbeatAt: '2026-11-24T00:00:00.000Z', leaseExpiresAt: '2026-11-24T00:30:00.000Z' },
    errorExample: { success: false, error: { code: 'LEASE_CONFLICT', message: 'Stale fencing token' } }
  }),
  def({
    id: 'jobs.lease.release',
    area: 'durable-execution',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/jobs/:id/release-lease',
    summary: 'Release stuck lease on durable job',
    description: 'Explicitly releases an active or expired lease and transitions in-flight jobs to recoverable stale state.',
    uiTriggerSource: 'DurableJobsPanel "Release Lease" button',
    authRequired: true,
    requiredCapabilities: ['chief-engineer:control'],
    idempotent: true,
    idempotencyNote: 'Releasing an already released lease succeeds cleanly.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Durable job ID.' } },
    requestBodySchema: {
      reason: { type: 'string', maxLength: 400, description: 'Reason for releasing the stuck lease.' }
    },
    responseSchemaDescription: '{ job }',
    errorStates: [{ status: 404, code: 'JOB_NOT_FOUND', condition: 'Durable job not found.' }],
    sideEffects: ['Clears lease holder, transitions active job to stale, appends lease_released evidence.'],
    requestExample: { method: 'POST', path: '/api/v1/jobs/task-123/release-lease', headers: { Authorization: 'Bearer <token>' }, body: { reason: 'Worker crashed' } },
    responseExample: { job: {} },
    errorExample: { success: false, error: { code: 'JOB_NOT_FOUND', message: 'Job not found' } }
  }),
  def({
    id: 'jobs.retry',
    area: 'durable-execution',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/jobs/:id/retry',
    summary: 'Retry failed or stale durable job within retry budget',
    description: 'Enforces retry budget limits, returns typed RETRY_EXHAUSTED on overflow, and re-dispatches when linked to a Chief Engineer session.',
    uiTriggerSource: 'DurableJobsPanel "Retry Job" button',
    authRequired: true,
    requiredCapabilities: ['chief-engineer:control'],
    idempotent: false,
    idempotencyNote: 'Consumes one retry attempt and creates new execution evidence.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Durable job ID.' } },
    requestBodySchema: {
      reason: { type: 'string', maxLength: 400, description: 'Retry justification.' },
      waitForCompletion: { type: 'boolean', description: 'Wait for linked Chief Engineer task execution if applicable.' }
    },
    responseSchemaDescription: '{ job, attempt, executed, result }',
    errorStates: [
      { status: 409, code: 'RETRY_EXHAUSTED', condition: 'Retry budget exhausted.' },
      { status: 409, code: 'INVALID_STATE_TRANSITION', condition: 'Job is not in retryable state.' }
    ],
    sideEffects: ['Increments retryCount, acquires fenced lease, appends job_retried evidence.'],
    requestExample: { method: 'POST', path: '/api/v1/jobs/task-123/retry', headers: { Authorization: 'Bearer <token>' }, body: {} },
    responseExample: { job: {}, attempt: 1, executed: true },
    errorExample: { success: false, error: { code: 'RETRY_EXHAUSTED', message: 'Retry budget exhausted' } }
  }),
  def({
    id: 'jobs.resume',
    area: 'durable-execution',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/jobs/:id/resume',
    summary: 'Safely resume job from latest valid checkpoint (idempotent)',
    description: 'Resumes from latest valid checkpoint, prevents double execution with LEASE_CONFLICT, rejects stale checkpoints, and returns idempotent success if already completed & verified.',
    uiTriggerSource: 'DurableJobsPanel "Resume" button',
    authRequired: true,
    requiredCapabilities: ['chief-engineer:control'],
    idempotent: true,
    idempotencyNote: 'Returns { idempotent: true, alreadyCompleted: true } without re-executing already completed & verified jobs.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Durable job ID.' } },
    requestBodySchema: {
      reason: { type: 'string', maxLength: 400, description: 'Resume reason.' },
      ttlMs: { type: 'number', min: 100, max: 86400000, description: 'Lease TTL in ms.' },
      forceTakeover: { type: 'boolean', description: 'Force takeover if another lease is active.' },
      execute: { type: 'boolean', description: 'If true (default), continue executing remaining Chief Engineer tool_plan steps.' },
      waitForCompletion: { type: 'boolean', description: 'Wait for resumed execution to finish.' }
    },
    responseSchemaDescription: '{ idempotent, alreadyCompleted, executed, resumedFromStepIndex, job, checkpoint }',
    errorStates: [
      { status: 409, code: 'STALE_CHECKPOINT', condition: 'Checkpoints invalidated or stale.' },
      { status: 409, code: 'LEASE_CONFLICT', condition: 'Another active unexpired lease is holding the job.' },
      { status: 409, code: 'RETRY_EXHAUSTED', condition: 'Retry budget exhausted.' }
    ],
    sideEffects: ['Acquires fresh fenced lease, continues execution from checkpoint, appends resume evidence.'],
    requestExample: { method: 'POST', path: '/api/v1/jobs/task-123/resume', headers: { Authorization: 'Bearer <token>' }, body: {} },
    responseExample: { idempotent: true, alreadyCompleted: true, job: {} },
    errorExample: { success: false, error: { code: 'STALE_CHECKPOINT', message: 'Checkpoints invalidated' } }
  }),
  def({
    id: 'jobs.cancel',
    area: 'durable-execution',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/jobs/:id/cancel',
    summary: 'Safely cancel a durable job and release its lease',
    description: 'Marks a job cancelled, marks non-resumable, releases any held lease, cancels linked active worker task if running, and logs immutable evidence.',
    uiTriggerSource: 'DurableJobsPanel "Cancel Job" button',
    authRequired: true,
    requiredCapabilities: ['chief-engineer:control'],
    idempotent: true,
    idempotencyNote: 'Repeated cancel returns idempotent cancelled record.',
    pathParamsSchema: { id: { type: 'string', required: true, description: 'Durable job ID.' } },
    requestBodySchema: {
      reason: { type: 'string', maxLength: 400, description: 'Cancellation reason.' }
    },
    responseSchemaDescription: '{ idempotent, job }',
    errorStates: [{ status: 409, code: 'JOB_ALREADY_COMPLETED', condition: 'Completed verified job cannot be cancelled.' }],
    sideEffects: ['Marks job cancelled, clears active lease, appends job_cancelled evidence.'],
    requestExample: { method: 'POST', path: '/api/v1/jobs/task-123/cancel', headers: { Authorization: 'Bearer <token>' }, body: { reason: 'Operator cancel' } },
    responseExample: { idempotent: false, job: {} },
    errorExample: { success: false, error: { code: 'JOB_ALREADY_COMPLETED', message: 'Already completed' } }
  }),
  def({
    id: 'evidence.list',
    area: 'durable-execution',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/evidence',
    summary: 'Query append-only job execution evidence ledger',
    description: 'Queries the immutable SHA-256 hashed SQLite evidence ledger across jobs, actors, actions, state transitions, checkpoints, and verification gates.',
    uiTriggerSource: 'DurableJobsPanel Evidence Ledger timeline',
    authRequired: true,
    requiredCapabilities: ['chief-engineer:read'],
    idempotent: true,
    idempotencyNote: 'Read-only evidence ledger query.',
    supportsSearch: true,
    supportsPagination: true,
    querySchema: {
      jobId: { type: 'string', description: 'Filter by durable jobId.' },
      sessionId: { type: 'string', description: 'Filter by worker/developer sessionId.' },
      actor: { type: 'string', description: 'Filter by actor principal.' },
      action: { type: 'string', description: 'Filter by action name.' },
      q: { type: 'string', description: 'Search summaries, actions, and error details.' },
      limit: { type: 'number', min: 1, max: 500, description: 'Max items returned.' },
      offset: { type: 'number', min: 0, description: 'Pagination offset.' }
    },
    responseSchemaDescription: '{ items, total }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/evidence', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { items: [], total: 0 },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  // =========================================================================
  // 22. CHIEF ENGINEER COUNCIL MODE (MULTI-AGENT PATCH COMPILER)
  // =========================================================================
  def({
    id: 'council.chiefs.list',
    area: 'council',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/council/chiefs',
    summary: 'List all 6 Council Chief Engineer actors and mailbox metrics',
    description: 'Returns Root, Planner, Builder, Auditor, Runner, and Recovery Chief profiles with permissions scope, activity state, unread inbox counts, and outbox totals.',
    uiTriggerSource: 'ChiefEngineerControlView -> Council Mode -> Chief Actors Grid',
    authRequired: true,
    requiredCapabilities: ['council:read'],
    idempotent: true,
    idempotencyNote: 'Read-only status inspection.',
    responseSchemaDescription: '{ chiefs: ChiefActorProfile[] }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Initializes council_chiefs table if empty.'],
    requestExample: { method: 'GET', path: '/api/v1/council/chiefs', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { chiefs: [{ chiefId: 'root-chief', status: 'idle', inboxUnreadCount: 0 }] },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'council.chief.mailbox',
    area: 'council',
    kind: 'read',
    method: 'GET',
    path: '/api/v1/council/chiefs/:chiefId/mailbox',
    summary: 'Inspect inbox and outbox for a specific Council Chief actor',
    description: 'Returns a Chief actor profile along with its incoming inbox and outgoing outbox durable messages.',
    uiTriggerSource: 'ChiefEngineerControlView -> Council Mode -> Click Chief card',
    authRequired: true,
    requiredCapabilities: ['council:read'],
    idempotent: true,
    idempotencyNote: 'Read-only mailbox query.',
    pathParamsSchema: {
      chiefId: { type: 'string', required: true, enumValues: ['root-chief', 'planner-chief', 'builder-chief', 'auditor-chief', 'runner-chief', 'recovery-chief'], description: 'Chief actor identifier.' }
    },
    querySchema: {
      limit: { type: 'number', min: 1, max: 200, description: 'Max messages per mailbox.' }
    },
    responseSchemaDescription: '{ chief, inbox, outbox }',
    errorStates: [{ status: 404, code: 'NOT_FOUND', condition: 'Unknown Chief ID.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/council/chiefs/auditor-chief/mailbox', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { chief: { chiefId: 'auditor-chief' }, inbox: [], outbox: [] },
    errorExample: { success: false, error: { code: 'NOT_FOUND', message: 'Unknown Chief ID' } }
  }),
  def({
    id: 'council.tasks.list',
    area: 'council',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/council/tasks',
    summary: 'List Council Mode coordination & patch tasks',
    description: 'Lists persisted multi-chief Council tasks synced with durable_jobs, filterable by state, ownerChief, or search text.',
    uiTriggerSource: 'ChiefEngineerControlView -> Council Mode -> Task List',
    authRequired: true,
    requiredCapabilities: ['council:read'],
    idempotent: true,
    idempotencyNote: 'Read-only task listing.',
    supportsSearch: true,
    supportsPagination: true,
    querySchema: {
      state: { type: 'string', description: 'Filter by CouncilTaskState.' },
      ownerChief: { type: 'string', description: 'Filter by owner chief_id.' },
      q: { type: 'string', description: 'Search goal, taskId, or targetScope.' },
      limit: { type: 'number', min: 1, max: 200, description: 'Page size.' },
      offset: { type: 'number', min: 0, description: 'Page offset.' }
    },
    responseSchemaDescription: '{ tasks, total, stateCounts }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Reads council_tasks SQLite table.'],
    requestExample: { method: 'GET', path: '/api/v1/council/tasks', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { tasks: [], total: 0, stateCounts: {} },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'council.tasks.create',
    area: 'council',
    kind: 'mutation',
    method: 'POST',
    path: '/api/v1/council/tasks',
    summary: 'Create a Council Mode task synced with durable execution & ledger',
    description: 'Creates a Council task in queued state, mirrors a 1:1 durable job, writes initial checkpoint step 0, and assigns Planner Chief via append-only message.',
    uiTriggerSource: 'ChiefEngineerControlView -> Council Mode -> Create Task form',
    authRequired: true,
    requiredCapabilities: ['council:control'],
    idempotent: false,
    idempotencyNote: 'Generates a distinct taskId per submission.',
    requestBodySchema: {
      goal: { type: 'string', required: true, minLength: 3, maxLength: 2000, description: 'Engineering task goal.' },
      targetScope: { type: 'array', required: true, description: 'Array of relative workspace target paths.' },
      patchPlan: { type: 'object', description: 'Optional structured PatchPlanInput for Builder Chief.' },
      maxRetries: { type: 'number', min: 0, max: 10, description: 'Max durable retries.' }
    },
    responseSchemaDescription: '{ task }',
    errorStates: [{ status: 400, code: 'VALIDATION_FAILURE', condition: 'Invalid goal or missing targetScope.' }],
    sideEffects: ['Inserts council_tasks, durable_jobs, job_checkpoints, council_messages, and job_evidence_ledger.'],
    requestExample: { method: 'POST', path: '/api/v1/council/tasks', headers: { Authorization: 'Bearer <token>' }, body: { goal: 'Add pure helper test module', targetScope: ['src/__probe.ts'] } },
    responseExample: { task: { taskId: 'ctask-1', state: 'queued' } },
    errorExample: { success: false, error: { code: 'VALIDATION_FAILURE', message: 'goal is required' } }
  }),
  def({
    id: 'council.task.get',
    area: 'council',
    kind: 'item',
    method: 'GET',
    path: '/api/v1/council/tasks/:taskId',
    summary: 'Get full Council task bundle (state, debate, patches, messages, evidence)',
    description: 'Returns complete inspectable state including task state machine history, Root Chief debate summary, compiled patches, append-only messages, durable job record, and SHA-256 evidence.',
    uiTriggerSource: 'ChiefEngineerControlView -> Council Mode -> Task Inspector',
    authRequired: true,
    requiredCapabilities: ['council:read'],
    idempotent: true,
    idempotencyNote: 'Read-only bundle lookup.',
    pathParamsSchema: { taskId: { type: 'string', required: true, description: 'Council taskId.' } },
    responseSchemaDescription: '{ task, durableJob, patches, messages, evidence }',
    errorStates: [{ status: 404, code: 'TASK_NOT_FOUND', condition: 'Task not found.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/council/tasks/ctask-1', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { task: { taskId: 'ctask-1', state: 'completed' }, patches: [], messages: [], evidence: [] },
    errorExample: { success: false, error: { code: 'TASK_NOT_FOUND', message: 'Task not found' } }
  }),
  def({
    id: 'council.task.run',
    area: 'council',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/council/tasks/:taskId/run',
    summary: 'Execute local-first multi-chief Council coordination & patch compiler cycle',
    description: 'Runs Lease -> Planner -> Builder -> Auditor -> Runner -> Root adjudication strictly across independent Chief actors without calling external LLMs.',
    uiTriggerSource: 'ChiefEngineerControlView -> Council Mode -> Run Council Cycle button',
    authRequired: true,
    requiredCapabilities: ['council:control'],
    idempotent: false,
    idempotencyNote: 'Resumes idempotently from latest checkpoint if paused or already completed.',
    pathParamsSchema: { taskId: { type: 'string', required: true, description: 'Council taskId.' } },
    requestBodySchema: {
      autoPromote: { type: 'boolean', description: 'Promote immediately on consensus & verification (default true).' },
      operatorApproved: { type: 'boolean', description: 'Explicit operator approval flag for high-risk patches.' },
      runTypecheck: { type: 'boolean', description: 'Run workspace tsc --noEmit during Runner verification.' },
      stopAfterStep: { type: 'number', min: 1, max: 5, description: 'Optional checkpoint step boundary to stop cleanly after.' },
      leaseTtlMs: { type: 'number', min: 100, max: 3600000, description: 'Optional fenced lease TTL.' }
    },
    responseSchemaDescription: 'Complete updated Council task bundle.',
    errorStates: [{ status: 409, code: 'LEASE_CONFLICT', condition: 'Active lease conflict or blocked state.' }],
    sideEffects: ['Updates checkpoints, messages, patches, evidence ledger, and promoted files when gates pass.'],
    requestExample: { method: 'POST', path: '/api/v1/council/tasks/ctask-1/run', headers: { Authorization: 'Bearer <token>' }, body: { autoPromote: true } },
    responseExample: { task: { taskId: 'ctask-1', state: 'completed' } },
    errorExample: { success: false, error: { code: 'AUDITOR_VETO_ACTIVE', message: 'Vetoed by Auditor Chief' } }
  }),
  def({
    id: 'council.messages.list',
    area: 'council',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/council/messages',
    summary: 'Query durable append-only inter-chief message bus',
    description: 'Lists replayable SHA-256 hashed inter-chief messages filtered by taskId, chiefId, box (inbox/outbox), or intent.',
    uiTriggerSource: 'ChiefEngineerControlView -> Council Mode -> Inter-Chief Message Bus thread',
    authRequired: true,
    requiredCapabilities: ['council:read'],
    idempotent: true,
    idempotencyNote: 'Read-only append-only bus query.',
    supportsPagination: true,
    querySchema: {
      taskId: { type: 'string', description: 'Filter by taskId.' },
      chiefId: { type: 'string', description: 'Filter by sender or recipient Chief.' },
      box: { type: 'string', enumValues: ['inbox', 'outbox', 'all'], description: 'Mailbox side filter.' },
      intent: { type: 'string', description: 'Filter by message intent.' },
      limit: { type: 'number', min: 1, max: 500, description: 'Max rows.' },
      offset: { type: 'number', min: 0, description: 'Offset.' }
    },
    responseSchemaDescription: '{ items, total }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/council/messages', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { items: [], total: 0 },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'council.messages.send',
    area: 'council',
    kind: 'mutation',
    method: 'POST',
    path: '/api/v1/council/messages',
    summary: 'Post a signed/attributed durable message between Council Chiefs',
    description: 'Validates Chief identity (rejects impersonation & self-review) and appends a SHA-256 hashed message into council_messages.',
    uiTriggerSource: 'ChiefEngineerControlView -> Council Mode -> Dispatch Message form',
    authRequired: true,
    requiredCapabilities: ['council:control'],
    idempotent: false,
    idempotencyNote: 'Appends new immutable bus sequence entry.',
    requestBodySchema: {
      taskId: { type: 'string', required: true, description: 'Target Council taskId.' },
      senderChief: { type: 'string', required: true, description: 'Sending Chief ID.' },
      recipientChief: { type: 'string', required: true, description: 'Recipient Chief ID or all-chiefs.' },
      intent: { type: 'string', required: true, description: 'Typed Council message intent.' },
      outcome: { type: 'string', description: 'Structured outcome text.' },
      objection: { type: 'string', description: 'Optional veto/challenge objection.' },
      authenticatedChiefId: { type: 'string', description: 'Acting Chief claim checked for anti-impersonation.' }
    },
    responseSchemaDescription: '{ message }',
    errorStates: [{ status: 403, code: 'IDENTITY_IMPERSONATION_BLOCKED', condition: 'Chief spoofing or out-of-scope intent.' }],
    sideEffects: ['Appends to council_messages and job_evidence_ledger.'],
    requestExample: { method: 'POST', path: '/api/v1/council/messages', headers: { Authorization: 'Bearer <token>' }, body: { taskId: 'ctask-1', senderChief: 'auditor-chief', recipientChief: 'root-chief', intent: 'CHALLENGE', objection: 'Verify edge case' } },
    responseExample: { message: { messageId: 'cmsg-1', seq: 1 } },
    errorExample: { success: false, error: { code: 'CHIEF_SCOPE_DENIED', message: 'Intent not permitted' } }
  }),
  def({
    id: 'council.patch.compile',
    area: 'council',
    kind: 'mutation',
    method: 'POST',
    path: '/api/v1/council/tasks/:taskId/patch',
    summary: 'Compile a structured patch plan with scope guard and rollback snapshots',
    description: 'Compiles target file operations into a staged diff without modifying disk, verifying workspace containment, protected path blocks, diff minimality, and pre-patch SHA-256 snapshots.',
    uiTriggerSource: 'ChiefEngineerControlView -> Council Mode -> Compile Patch action',
    authRequired: true,
    requiredCapabilities: ['council:control'],
    idempotent: false,
    idempotencyNote: 'Creates a new compiled patch record per call.',
    pathParamsSchema: { taskId: { type: 'string', required: true, description: 'Council taskId.' } },
    requestBodySchema: {
      authorChief: { type: 'string', description: 'Must be builder-chief.' },
      plan: { type: 'object', required: true, description: 'Structured PatchPlanInput object.' }
    },
    responseSchemaDescription: '{ patch, bundle }',
    errorStates: [{ status: 403, code: 'PROTECTED_CONTROL_PATH_BLOCKED', condition: 'Path traversal or protected control file denied.' }],
    sideEffects: ['Inserts council_patches record and appends patch_compiled evidence.'],
    requestExample: { method: 'POST', path: '/api/v1/council/tasks/ctask-1/patch', headers: { Authorization: 'Bearer <token>' }, body: { authorChief: 'builder-chief', plan: { targetFiles: ['src/probe.ts'], reason: 'Add helper', expectedEffect: 'Exports helper', rollbackNotes: 'Remove file', validationSteps: ['ast-parse'], operations: [] } } },
    responseExample: { patch: { patchId: 'cpatch-1', status: 'COMPILED' } },
    errorExample: { success: false, error: { code: 'PATH_CONTAINMENT_VIOLATION', message: 'Traversal blocked' } }
  }),
  def({
    id: 'council.patch.review',
    area: 'council',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/council/patches/:patchId/review',
    summary: 'Execute independent Auditor review or Runner verification on a compiled patch',
    description: 'Enforces No Self-Approval, runs static AST/security contradiction checks (Auditor Chief) or deterministic verification suite (Runner Chief).',
    uiTriggerSource: 'ChiefEngineerControlView -> Council Mode -> Audit / Verify Patch button',
    authRequired: true,
    requiredCapabilities: ['council:approve'],
    idempotent: false,
    idempotencyNote: 'Appends review decision and updates patch verification status.',
    pathParamsSchema: { patchId: { type: 'string', required: true, description: 'Compiled patchId.' } },
    requestBodySchema: {
      reviewerChief: { type: 'string', required: true, description: 'auditor-chief, runner-chief, or root-chief.' },
      decision: { type: 'string', enumValues: ['APPROVE', 'VETO', 'CHALLENGE'], description: 'Optional explicit review decision.' },
      objection: { type: 'string', description: 'Optional veto/challenge rationale.' },
      runVerification: { type: 'boolean', description: 'Automatically run Runner verification after Auditor approval.' },
      runTypecheck: { type: 'boolean', description: 'Run tsc --noEmit during Runner verification.' }
    },
    responseSchemaDescription: '{ patch, decision, verification, bundle }',
    errorStates: [{ status: 403, code: 'SELF_APPROVAL_PROHIBITED', condition: 'Author Chief attempted to review its own patch.' }],
    sideEffects: ['Updates council_patches reviewDecisions/verificationOutput and posts durable review messages.'],
    requestExample: { method: 'POST', path: '/api/v1/council/patches/cpatch-1/review', headers: { Authorization: 'Bearer <token>' }, body: { reviewerChief: 'auditor-chief', runVerification: true } },
    responseExample: { patch: { patchId: 'cpatch-1', status: 'VERIFIED' } },
    errorExample: { success: false, error: { code: 'SELF_APPROVAL_PROHIBITED', message: 'Self-approval blocked' } }
  }),
  def({
    id: 'council.patch.promote',
    area: 'council',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/council/patches/:patchId/promote',
    summary: 'Atomically apply and promote a reviewed, verified patch to workspace disk',
    description: 'Rejects unreviewed, vetoed, unverified, expired-lease, or stale-base patches; writes files atomically, verifies SHA-256 + AST, auto-rolls back on error, and completes durable job.',
    uiTriggerSource: 'ChiefEngineerControlView -> Council Mode -> Approve & Promote button',
    authRequired: true,
    requiredCapabilities: ['council:approve'],
    idempotent: false,
    idempotencyNote: 'Transitions VERIFIED patch to PROMOTED once.',
    pathParamsSchema: { patchId: { type: 'string', required: true, description: 'Patch ID.' } },
    requestBodySchema: {
      actorChief: { type: 'string', description: 'Promoting Chief (default root-chief).' },
      operatorApproved: { type: 'boolean', description: 'Explicit operator confirmation for high-risk patches.' }
    },
    responseSchemaDescription: '{ patch, appliedFiles, bundle }',
    errorStates: [
      { status: 403, code: 'HIGH_RISK_OPERATOR_APPROVAL_REQUIRED', condition: 'High-risk patch missing explicit operator approval.' },
      { status: 409, code: 'AUDITOR_VETO_ACTIVE', condition: 'Cannot promote vetoed or unverified patch.' }
    ],
    sideEffects: ['Writes target workspace files, verifies digests, and closes verification gate.'],
    requestExample: { method: 'POST', path: '/api/v1/council/patches/cpatch-1/promote', headers: { Authorization: 'Bearer <token>' }, body: { operatorApproved: true } },
    responseExample: { patch: { patchId: 'cpatch-1', status: 'PROMOTED' }, appliedFiles: ['src/probe.ts'] },
    errorExample: { success: false, error: { code: 'MISSING_INDEPENDENT_APPROVAL', message: 'Independent Auditor review required' } }
  }),
  def({
    id: 'council.patch.rollback',
    area: 'council',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/council/patches/:patchId/rollback',
    summary: 'Deterministically rollback a promoted patch from captured SHA-256 snapshots',
    description: 'Restores exact pre-patch file bytes or removes newly created files, verifies beforeSha256 restoration, and logs rollback_executed evidence.',
    uiTriggerSource: 'ChiefEngineerControlView -> Council Mode -> Rollback Patch button',
    authRequired: true,
    requiredCapabilities: ['council:control'],
    idempotent: true,
    idempotencyNote: 'Calling rollback on an already ROLLED_BACK patch returns cleanly.',
    pathParamsSchema: { patchId: { type: 'string', required: true, description: 'Patch ID.' } },
    requestBodySchema: {
      reason: { type: 'string', maxLength: 500, description: 'Rollback rationale.' }
    },
    responseSchemaDescription: '{ patch, restoredFiles, bundle }',
    errorStates: [{ status: 404, code: 'PATCH_NOT_FOUND', condition: 'Patch not found.' }],
    sideEffects: ['Restores disk files from rollbackSnapshots and appends rollback evidence.'],
    requestExample: { method: 'POST', path: '/api/v1/council/patches/cpatch-1/rollback', headers: { Authorization: 'Bearer <token>' }, body: { reason: 'Revert probe file' } },
    responseExample: { patch: { patchId: 'cpatch-1', status: 'ROLLED_BACK' }, restoredFiles: [] },
    errorExample: { success: false, error: { code: 'PATCH_NOT_FOUND', message: 'Patch not found' } }
  }),
  def({
    id: 'council.task.recover',
    area: 'council',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/council/tasks/:taskId/recover',
    summary: 'Invoke Recovery Chief (pause, resume, retry, reclaim-lease, reassign, cancel)',
    description: 'Executes durable checkpointed recovery on a Council task without duplicating already completed steps.',
    uiTriggerSource: 'ChiefEngineerControlView -> Council Mode -> Recovery Controls bar',
    authRequired: true,
    requiredCapabilities: ['council:control'],
    idempotent: true,
    idempotencyNote: 'Resume on completed tasks returns idempotent=true; cancel on cancelled is idempotent.',
    pathParamsSchema: { taskId: { type: 'string', required: true, description: 'Council taskId.' } },
    requestBodySchema: {
      action: { type: 'string', required: true, enumValues: ['pause', 'resume', 'retry', 'reclaim-lease', 'reassign', 'cancel'], description: 'Recovery action.' },
      reason: { type: 'string', maxLength: 500, description: 'Recovery rationale.' },
      reassignToChief: { type: 'string', description: 'Target Chief for reassign action.' },
      runRemainingSteps: { type: 'boolean', description: 'Immediately continue Council cycle after resume.' }
    },
    responseSchemaDescription: '{ idempotent, alreadyCompleted, bundle }',
    errorStates: [{ status: 409, code: 'LEASE_CONFLICT', condition: 'Task lease still actively held or terminal.' }],
    sideEffects: ['Updates council_tasks, durable_jobs, leases, council_messages, and job_evidence_ledger.'],
    requestExample: { method: 'POST', path: '/api/v1/council/tasks/ctask-1/recover', headers: { Authorization: 'Bearer <token>' }, body: { action: 'resume', runRemainingSteps: true } },
    responseExample: { idempotent: false, bundle: { task: { taskId: 'ctask-1', state: 'completed' } } },
    errorExample: { success: false, error: { code: 'TASK_NOT_FOUND', message: 'Task not found' } }
  }),
  def({
    id: 'council.evidence.list',
    area: 'council',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/council/evidence',
    summary: 'Query Council Mode immutable evidence & verification records',
    description: 'Queries SHA-256 hashed job_evidence_ledger entries filtered by taskId (jobId), actor, action, or search string.',
    uiTriggerSource: 'ChiefEngineerControlView -> Council Mode -> Evidence Timeline',
    authRequired: true,
    requiredCapabilities: ['council:read'],
    idempotent: true,
    idempotencyNote: 'Read-only evidence query.',
    supportsSearch: true,
    supportsPagination: true,
    querySchema: {
      taskId: { type: 'string', description: 'Filter by Council taskId.' },
      actor: { type: 'string', description: 'Filter by Chief actor or operator.' },
      action: { type: 'string', description: 'Filter by action name.' },
      q: { type: 'string', description: 'Search text.' },
      limit: { type: 'number', min: 1, max: 500, description: 'Max entries.' },
      offset: { type: 'number', min: 0, description: 'Offset.' }
    },
    responseSchemaDescription: '{ items, total }',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['None.'],
    requestExample: { method: 'GET', path: '/api/v1/council/evidence', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { items: [], total: 0 },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'council.stream',
    area: 'council',
    kind: 'action',
    method: 'GET',
    path: '/api/v1/council/stream',
    summary: 'Subscribe to live Council Forge multi-lane SSE events',
    description: 'Streams real-time Council tasks, lease acquisitions, inter-chief messages, patch compilation/reviews, verification results, and preview refresh events.',
    uiTriggerSource: 'ChiefEngineerControlView -> Council Forge -> Live Multi-Lane Stream',
    authRequired: true,
    requiredCapabilities: ['council:read'],
    idempotent: true,
    idempotencyNote: 'Read-only SSE subscription stream.',
    querySchema: {
      taskId: { type: 'string', description: 'Optional filter to stream events for a specific taskId.' }
    },
    responseSchemaDescription: 'text/event-stream SSE frames (snapshot + live events).',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Streams live Council pub/sub events over HTTP SSE.'],
    requestExample: { method: 'GET', path: '/api/v1/council/stream', headers: { Authorization: 'Bearer <token>' } },
    responseExample: 'event: council\ndata: {"type":"patch_promoted","lane":"evidence"}',
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'council.preview.status',
    area: 'council',
    kind: 'status',
    method: 'GET',
    path: '/api/v1/council/preview/status',
    summary: 'Get live Council Forge preview revision, stamp & integrity status',
    description: 'Compares SQLite council_preview_state revision against on-disk promoted file SHA-256 hashes and src/utils/councilForgeRevision.ts build stamp.',
    uiTriggerSource: 'ChiefEngineerControlView -> Council Forge & TerminalTopBar Revision Indicator',
    authRequired: true,
    requiredCapabilities: ['council:read'],
    idempotent: true,
    idempotencyNote: 'Read-only disk & SQLite preview verification.',
    responseSchemaDescription: 'CouncilPreviewStatusPayload',
    errorStates: [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }],
    sideEffects: ['Reads council_preview_state and verifies promoted file digests on disk.'],
    requestExample: { method: 'GET', path: '/api/v1/council/preview/status', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { revision: 1, previewStatus: 'synced', integrityVerified: true },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'council.preview.confirm',
    area: 'council',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/council/preview/confirm',
    summary: 'Confirm browser preview rendered updated Council source revision',
    description: 'Fail-closed verification confirming the live browser preview reflects the promoted revision & disk stamp SHA-256; rejects stale previews with 409 PREVIEW_MISMATCH and writes immutable preview_refreshed evidence.',
    uiTriggerSource: 'ChiefEngineerControlView -> Council Forge -> Sync Live Preview button / auto-confirm',
    authRequired: true,
    requiredCapabilities: ['council:control'],
    idempotent: true,
    idempotencyNote: 'Confirming identical synced revision records preview confirmation.',
    requestBodySchema: {
      taskId: { type: 'string', description: 'Optional associated Council taskId.' },
      patchId: { type: 'string', description: 'Optional associated promoted patchId.' },
      renderedRevision: { type: 'number', description: 'Council revision currently rendered by UI.' },
      renderedModuleRevision: { type: 'number', description: 'Loaded councilForgeRevision module revision.' },
      renderedModulePatchId: { type: 'string', description: 'Loaded councilForgeRevision patchId.' },
      renderedFileSha256: { type: 'string', description: 'Optional file digest check.' },
      source: { type: 'string', description: 'Confirmation source (vite-dynamic-import, window-reload, api-verify).' }
    },
    responseSchemaDescription: '{ status: CouncilPreviewStatusPayload }',
    errorStates: [{ status: 409, code: 'PREVIEW_MISMATCH', condition: 'Rendered revision or stamp lags promoted disk state.' }],
    sideEffects: ['Updates council_preview_state and appends preview_refreshed / preview_mismatch evidence.'],
    requestExample: { method: 'POST', path: '/api/v1/council/preview/confirm', headers: { Authorization: 'Bearer <token>' }, body: { renderedRevision: 2, source: 'vite-dynamic-import' } },
    responseExample: { status: { revision: 2, previewStatus: 'synced' } },
    errorExample: { success: false, error: { code: 'PREVIEW_MISMATCH', message: 'Rendered revision lags server' } }
  }),
  def({
    id: 'council.targets.list',
    area: 'council',
    kind: 'collection',
    method: 'GET',
    path: '/api/v1/council/targets',
    summary: 'List editable workspace target files and preview source + AST metadata',
    description: 'Discovers repository files under src/ and test/ with line counts, protected/high-risk guards, AST exports, recent Council patch frequency, and optional safe single-file source inspection.',
    uiTriggerSource: 'ChiefEngineerControlView -> Council Forge -> Workspace Target Explorer',
    authRequired: true,
    requiredCapabilities: ['council:read'],
    idempotent: true,
    idempotencyNote: 'Read-only workspace source inventory.',
    querySchema: {
      q: { type: 'string', description: 'Optional path substring filter.' },
      limit: { type: 'number', description: 'Max files returned (1..200).' },
      previewFile: { type: 'string', description: 'Optional workspace relative path to preview contents & AST skeleton.' }
    },
    responseSchemaDescription: '{ files: CouncilTargetFileEntry[], total: number, preview: object | null }',
    errorStates: [
      { status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' },
      { status: 403, code: 'PROTECTED_CONTROL_PATH_BLOCKED', condition: 'Protected control path requested for preview.' }
    ],
    sideEffects: ['Reads workspace source directories (read-only).'],
    requestExample: { method: 'GET', path: '/api/v1/council/targets?q=council', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { files: [{ relPath: 'src/utils/councilForgeRevision.ts', lineCount: 7, protected: false }], total: 1 },
    errorExample: { success: false, error: { code: 'PROTECTED_CONTROL_PATH_BLOCKED', message: 'Preview blocked for protected path' } }
  }),
  def({
    id: 'council.task.synthesize',
    area: 'council',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/council/tasks/:taskId/synthesize',
    summary: 'Synthesize a grounded PatchPlanInput for a Council task using Gemini 4 Hydrogen',
    description: 'Reads live workspace target files and Project Brain ADRs/defects, invokes server-side Gemini 4 Hydrogen with strict JSON schema output, attaches the resulting PatchPlanInput, and posts a signed PLAN_PROPOSE message. Fails closed if GEMINI_API_KEY is missing.',
    uiTriggerSource: 'ChiefEngineerControlView -> Council Forge -> AI Synthesize Plan button',
    authRequired: true,
    requiredCapabilities: ['council:control'],
    idempotent: false,
    idempotencyNote: 'Generates a fresh grounded PatchPlanInput and appends synthesis evidence.',
    pathParamsSchema: {
      taskId: { type: 'string', required: true, description: 'Target Council taskId.' }
    },
    requestBodySchema: {
      modelId: { type: 'string', description: 'Optional model override (defaults to gemini-4-hydrogen).' }
    },
    responseSchemaDescription: '{ modelUsed: string, patchPlan: PatchPlanInput, bundle: CouncilTaskBundle }',
    errorStates: [
      { status: 404, code: 'TASK_NOT_FOUND', condition: 'Unknown taskId.' },
      { status: 503, code: 'GEMINI_API_KEY_REQUIRED', condition: 'Server runtime GEMINI_API_KEY is not configured.' }
    ],
    sideEffects: ['Invokes server-side @google/genai, updates council_tasks.patchPlanInput, posts bus message & evidence.'],
    requestExample: { method: 'POST', path: '/api/v1/council/tasks/ctask-1/synthesize', headers: { Authorization: 'Bearer <token>' }, body: {} },
    responseExample: { modelUsed: 'gemini-4-hydrogen', patchPlan: { operations: [] } },
    errorExample: { success: false, error: { code: 'GEMINI_API_KEY_REQUIRED', message: 'GEMINI_API_KEY is not configured' } }
  }),
  def({
    id: 'council.patch.aiAudit',
    area: 'council',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/council/patches/:patchId/ai-audit',
    summary: 'Run independent adversarial Gemini 4 Hydrogen critique on a compiled patch diff',
    description: 'Sends only the compiled diff, reason, and rollback notes to an isolated Auditor Chief Gemini 4 Hydrogen prompt to detect regressions, edge cases, or hidden flaws; appends APPROVE, CHALLENGE, or VETO critique onto the patch and bus.',
    uiTriggerSource: 'ChiefEngineerControlView -> Council Forge -> Patch Forge -> AI Adversarial Audit button',
    authRequired: true,
    requiredCapabilities: ['council:control'],
    idempotent: false,
    idempotencyNote: 'Appends an independent Auditor Chief AI critique review decision.',
    pathParamsSchema: {
      patchId: { type: 'string', required: true, description: 'Target Council patchId.' }
    },
    requestBodySchema: {
      modelId: { type: 'string', description: 'Optional model override (defaults to gemini-4-hydrogen).' }
    },
    responseSchemaDescription: '{ modelUsed: string, decision: PatchReviewDecision, patch: CouncilPatchRecord, bundle: CouncilTaskBundle }',
    errorStates: [
      { status: 404, code: 'PATCH_NOT_FOUND', condition: 'Unknown patchId.' },
      { status: 503, code: 'GEMINI_API_KEY_REQUIRED', condition: 'Server runtime GEMINI_API_KEY is not configured.' }
    ],
    sideEffects: ['Invokes isolated server-side @google/genai critique, appends review decision, bus message, and evidence.'],
    requestExample: { method: 'POST', path: '/api/v1/council/patches/cpatch-1/ai-audit', headers: { Authorization: 'Bearer <token>' }, body: {} },
    responseExample: { modelUsed: 'gemini-4-hydrogen', decision: { decision: 'CHALLENGE', contradictions: [] } },
    errorExample: { success: false, error: { code: 'GEMINI_API_KEY_REQUIRED', message: 'GEMINI_API_KEY is not configured' } }
  }),
  def({
    id: 'council.treeSearch.run',
    area: 'council',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/council/tasks/:taskId/tree-search',
    summary: 'Execute MCTS multi-branch hypothesis exploration and consensus ranking',
    description: 'Implements SWE-Search (arXiv:2410.20285): forks 3 competitive patch hypotheses (Alpha Minimal Surgical, Beta Defensive Abstraction, Gamma Hardened Fallback), evaluates hybrid value scores, and stages the consensus winner.',
    uiTriggerSource: 'ChiefEngineerControlView -> Council Forge -> Tree-Search tab -> Explore Hypotheses button',
    authRequired: true,
    requiredCapabilities: ['council:control'],
    idempotent: false,
    idempotencyNote: 'Forks hypotheses and stages winning patch.',
    pathParamsSchema: {
      taskId: { type: 'string', required: true, description: 'Target Council taskId.' }
    },
    requestBodySchema: {
      modelId: { type: 'string', description: 'Optional model override (defaults to gemini-4-hydrogen).' }
    },
    responseSchemaDescription: '{ result: TreeSearchResult, bundle: CouncilTaskBundle }',
    errorStates: [
      { status: 404, code: 'TASK_NOT_FOUND', condition: 'Unknown taskId.' }
    ],
    sideEffects: ['Evaluates 3 branch hypotheses, compiles winning patch, posts PLAN_PROPOSE bus message & evidence.'],
    requestExample: { method: 'POST', path: '/api/v1/council/tasks/ctask-1/tree-search', headers: { Authorization: 'Bearer <token>' }, body: {} },
    responseExample: { result: { winningBranchId: 'branch-alpha', branches: [] } },
    errorExample: { success: false, error: { code: 'TASK_NOT_FOUND', message: 'Task not found' } }
  }),
  def({
    id: 'council.selfHeal.run',
    area: 'council',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/council/tasks/:taskId/self-heal',
    summary: 'Execute Compiler-in-the-Loop (CiL) iterative self-healing repair loop',
    description: 'Captures compiler diagnostics and verification failures, synthesizes iterative repairs across up to 3 bounded iterations, re-verifies in staging, and rolls back cleanly if exhausted.',
    uiTriggerSource: 'ChiefEngineerControlView -> Council Forge -> Tree-Search tab -> Run Self-Healing Loop button',
    authRequired: true,
    requiredCapabilities: ['council:control'],
    idempotent: false,
    idempotencyNote: 'Runs up to 3 bounded repair iterations.',
    pathParamsSchema: {
      taskId: { type: 'string', required: true, description: 'Target Council taskId.' }
    },
    requestBodySchema: {
      patchId: { type: 'string', description: 'Optional specific patch to heal.' },
      runTypecheck: { type: 'boolean', description: 'Whether to enforce tsc --noEmit check during iteration.' }
    },
    responseSchemaDescription: '{ summary: SelfHealingLoopSummary, bundle: CouncilTaskBundle }',
    errorStates: [
      { status: 404, code: 'TASK_NOT_FOUND', condition: 'Unknown taskId.' },
      { status: 400, code: 'NO_PATCH_TO_HEAL', condition: 'No patch found on task.' }
    ],
    sideEffects: ['Iteratively repairs and verifies patch, logs evidence and defects.'],
    requestExample: { method: 'POST', path: '/api/v1/council/tasks/ctask-1/self-heal', headers: { Authorization: 'Bearer <token>' }, body: {} },
    responseExample: { summary: { finalStatus: 'HEALED', totalIterations: 1 } },
    errorExample: { success: false, error: { code: 'TASK_NOT_FOUND', message: 'Task not found' } }
  }),
  def({
    id: 'council.benchmark.get',
    area: 'council',
    kind: 'read',
    method: 'GET',
    path: '/api/v1/council/benchmark',
    summary: 'Get the latest Autonomous SWE Benchmark scorecard report',
    description: 'Returns resolution rate, mean time to repair, rollback fidelity, adversarial security gate status, and citations grounded in SWE-bench Verified & SWE-Search.',
    uiTriggerSource: 'ChiefEngineerControlView -> Council Forge -> Tree-Search tab -> Benchmark Scorecard card',
    authRequired: true,
    requiredCapabilities: ['council:read'],
    idempotent: true,
    idempotencyNote: 'Read-only scorecard inspection.',
    responseSchemaDescription: 'CouncilBenchmarkReport object.',
    errorStates: [
      { status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }
    ],
    sideEffects: ['Reads latest benchmark report.'],
    requestExample: { method: 'GET', path: '/api/v1/council/benchmark', headers: { Authorization: 'Bearer <token>' } },
    responseExample: { resolutionRate: 100, rollbackFidelityRate: 100, cases: [] },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  def({
    id: 'council.benchmark.run',
    area: 'council',
    kind: 'action',
    method: 'POST',
    path: '/api/v1/council/benchmark/run',
    summary: 'Execute the full Autonomous SWE Benchmark test battery',
    description: 'Executes real test battery: Surgical AST Mutation, Adversarial Security Gate (Auditor VETO on eval), Compiler-in-the-Loop Self-Healing, High-Risk Gate, and Zero-Residue Rollback Fidelity.',
    uiTriggerSource: 'ChiefEngineerControlView -> Council Forge -> Tree-Search tab -> Run Benchmark Battery button',
    authRequired: true,
    requiredCapabilities: ['council:control'],
    idempotent: false,
    idempotencyNote: 'Executes live benchmark battery and records evidence run in Project Brain.',
    requestBodySchema: {
      runTypecheck: { type: 'boolean', description: 'Whether to run tsc --noEmit check during cases.' }
    },
    responseSchemaDescription: 'CouncilBenchmarkReport object.',
    errorStates: [
      { status: 401, code: 'UNAUTHORIZED', condition: 'Missing Bearer token.' }
    ],
    sideEffects: ['Executes benchmark cases, verifies rollback, and records run in Project Brain.'],
    requestExample: { method: 'POST', path: '/api/v1/council/benchmark/run', headers: { Authorization: 'Bearer <token>' }, body: {} },
    responseExample: { resolutionRate: 100, passedCases: 5, totalCases: 5 },
    errorExample: { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
  }),
  ...CHIEF_ENGINEER_CONTROL_ACTIONS.map((action: ChiefEngineerControlActionSpec) => {
    const hasIdParam = action.path.includes(':id');
    const kind: ApiOperationKind =
      action.id === 'ce.sessions.list'
        ? 'collection'
        : action.id === 'ce.session.state'
          ? 'status'
          : action.id === 'ce.session.export'
            ? 'export'
            : action.method === 'GET'
              ? 'read'
              : action.category === 'permissions'
                ? 'mutation'
                : 'action';
    const isAuth = action.requiredScope !== 'public:discovery';
    return def({
      id: action.id,
      area: 'chief-engineer-control',
      kind,
      method: action.method,
      path: action.v1Path,
      legacyPath: action.path,
      summary: action.actionName,
      description: action.description,
      uiTriggerSource: `ChiefEngineerControlView (${action.uiControlGroup}: "${action.uiControlLabel}")`,
      authRequired: isAuth,
      requiredCapabilities: [action.requiredScope],
      idempotent: action.method === 'GET',
      idempotencyNote: action.method === 'GET' ? 'Read-only worker inspection.' : 'Audited worker state or permission control operation.',
      pathParamsSchema: hasIdParam ? { id: { type: 'string', required: true, description: 'Controlled Chief Engineer worker session ID.' } } : undefined,
      responseSchemaDescription: `Chief Engineer Control Bridge response for ${action.actionName}.`,
      errorStates: [
        ...(isAuth ? [{ status: 401, code: 'UNAUTHORIZED', condition: 'Missing or invalid Bearer token.' }] : []),
        ...(hasIdParam ? [{ status: 404, code: 'SESSION_NOT_FOUND', condition: 'Worker session not found.' }] : []),
        { status: 409, code: 'STATE_OR_LEASE_CONFLICT', condition: 'Invalid worker state transition, stale fencing token, or lease conflict.' }
      ],
      sideEffects: action.emitsAuditAction
        ? [`Appends immutable worker audit event '${action.emitsAuditAction}' and persists SQLite session state.`]
        : ['Reads persisted worker state/telemetry.'],
      requestExample: {
        method: action.method,
        path: action.v1Path.replace(':id', 'cew-demo'),
        headers: isAuth ? { Authorization: 'Bearer <token>' } : undefined,
        body: action.requestBodyExample
      },
      responseExample: { ok: true, state: 'idle' },
      errorExample: { success: false, error: { code: 'INVALID_STATE_TRANSITION', message: 'Invalid state transition' } }
    });
  })
];

export const CAPABILITY_MAP = new Map<string, ApiCapabilityDefinition>(
  CAPABILITY_REGISTRY.map(c => [c.id, c])
);

export function validateFieldMap(
  input: Record<string, any>,
  schema: Record<string, FieldSchema> | undefined,
  location: 'body' | 'query' | 'params'
): string[] {
  if (!schema) return [];
  const errors: string[] = [];
  const src = input || {};

  for (const [key, rule] of Object.entries(schema)) {
    let val = src[key];
    if (val === undefined || val === null || val === '') {
      if (rule.required) {
        errors.push(`${location}.${key} is required.`);
      }
      continue;
    }

    // Coerce query/param numbers & booleans safely if needed
    if (location === 'query') {
      if (rule.type === 'number' && typeof val === 'string') {
        const parsed = Number(val);
        if (Number.isNaN(parsed)) {
          errors.push(`${location}.${key} must be a valid number.`);
          continue;
        }
        val = parsed;
      } else if (rule.type === 'boolean' && typeof val === 'string') {
        if (val === 'true') val = true;
        else if (val === 'false') val = false;
        else {
          errors.push(`${location}.${key} must be a boolean ('true' or 'false').`);
          continue;
        }
      }
    }

    if (rule.type === 'array') {
      if (!Array.isArray(val)) {
        errors.push(`${location}.${key} must be an array.`);
        continue;
      }
    } else if (rule.type === 'object') {
      if (typeof val !== 'object' || Array.isArray(val)) {
        errors.push(`${location}.${key} must be an object.`);
        continue;
      }
    } else if (typeof val !== rule.type) {
      errors.push(`${location}.${key} must be of type ${rule.type}.`);
      continue;
    }

    if (rule.type === 'string' && typeof val === 'string') {
      if (rule.minLength !== undefined && val.length < rule.minLength) {
        errors.push(`${location}.${key} must be at least ${rule.minLength} characters.`);
      }
      if (rule.maxLength !== undefined && val.length > rule.maxLength) {
        errors.push(`${location}.${key} must not exceed ${rule.maxLength} characters.`);
      }
    }

    if (rule.type === 'number' && typeof val === 'number') {
      if (Number.isNaN(val)) {
        errors.push(`${location}.${key} must be a finite number.`);
      } else {
        if (rule.min !== undefined && val < rule.min) {
          errors.push(`${location}.${key} must be >= ${rule.min}.`);
        }
        if (rule.max !== undefined && val > rule.max) {
          errors.push(`${location}.${key} must be <= ${rule.max}.`);
        }
      }
    }

    if (rule.enumValues && !rule.enumValues.includes(String(val))) {
      errors.push(`${location}.${key} must be one of: ${rule.enumValues.join(', ')}.`);
    }
  }

  return errors;
}

export function applyListQuery<T extends Record<string, any>>(
  rows: T[],
  query: Record<string, any>,
  searchFields: string[] = []
): { items: T[]; pagination: StandardPaginationMeta } {
  let filtered = rows.slice();
  const q = typeof query?.q === 'string' ? query.q.trim().toLowerCase() : '';
  if (q && searchFields.length > 0) {
    filtered = filtered.filter(row =>
      searchFields.some(f => {
        const v = row[f];
        if (v === null || v === undefined) return false;
        return String(v).toLowerCase().includes(q);
      })
    );
  }

  const sortBy = typeof query?.sortBy === 'string' ? query.sortBy : '';
  const sortDir = query?.sortDir === 'desc' ? -1 : 1;
  if (sortBy) {
    filtered.sort((a, b) => {
      const av = a[sortBy];
      const bv = b[sortBy];
      if (av === bv) return 0;
      if (av === undefined || av === null) return 1;
      if (bv === undefined || bv === null) return -1;
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * sortDir;
      return String(av).localeCompare(String(bv)) * sortDir;
    });
  }

  const total = filtered.length;
  const limitRaw = query?.limit !== undefined ? Number(query.limit) : total || 50;
  const limit = Number.isFinite(limitRaw) ? Math.min(500, Math.max(1, limitRaw)) : 50;
  const offsetRaw = query?.offset !== undefined ? Number(query.offset) : 0;
  const offset = Number.isFinite(offsetRaw) ? Math.max(0, offsetRaw) : 0;
  const items = filtered.slice(offset, offset + limit);

  return {
    items,
    pagination: {
      total,
      limit,
      offset,
      hasMore: offset + items.length < total
    }
  };
}

export function sendSuccessEnvelope<T>(
  res: Response,
  opts: {
    capability: ApiCapabilityDefinition;
    data: T;
    pagination?: StandardPaginationMeta | null;
    principal?: AuthenticatedPrincipal | null;
    traceId: string;
    startedAtMs: number;
    status?: number;
  }
) {
  const envelope: StandardApiEnvelope<T> = {
    success: true,
    data: opts.data,
    error: null,
    meta: {
      version: 'v1',
      capabilityId: opts.capability.id,
      endpoint: opts.capability.path,
      method: opts.capability.method,
      area: opts.capability.area,
      idempotent: opts.capability.idempotent,
      durationMs: Math.max(0, Date.now() - opts.startedAtMs)
    },
    pagination: opts.pagination ?? null,
    permissions: {
      authenticated: Boolean(opts.principal),
      principalId: opts.principal?.principalId || null,
      role: opts.principal?.role || null,
      required: opts.capability.requiredCapabilities,
      granted: getPrincipalCapabilities(opts.principal)
    },
    traceId: opts.traceId,
    timestamp: new Date().toISOString()
  };
  return res.status(opts.status || 200).json(envelope);
}

export function sendErrorEnvelope(
  res: Response,
  opts: {
    capability: ApiCapabilityDefinition;
    status: number;
    code: string;
    message: string;
    details?: string[];
    principal?: AuthenticatedPrincipal | null;
    traceId: string;
    startedAtMs: number;
  }
) {
  const envelope: StandardApiEnvelope<null> = {
    success: false,
    data: null,
    error: {
      code: opts.code,
      message: opts.message,
      details: opts.details
    },
    meta: {
      version: 'v1',
      capabilityId: opts.capability.id,
      endpoint: opts.capability.path,
      method: opts.capability.method,
      area: opts.capability.area,
      idempotent: opts.capability.idempotent,
      durationMs: Math.max(0, Date.now() - opts.startedAtMs)
    },
    pagination: null,
    permissions: {
      authenticated: Boolean(opts.principal),
      principalId: opts.principal?.principalId || null,
      role: opts.principal?.role || null,
      required: opts.capability.requiredCapabilities,
      granted: getPrincipalCapabilities(opts.principal)
    },
    traceId: opts.traceId,
    timestamp: new Date().toISOString()
  };
  return res.status(opts.status).json(envelope);
}

export function buildApiManifest(filter?: { area?: string; q?: string }) {
  const areas = Array.from(new Set(CAPABILITY_REGISTRY.map(c => c.area)));
  let capabilities = CAPABILITY_REGISTRY.slice();

  if (filter?.area) {
    capabilities = capabilities.filter(c => c.area === filter.area);
  }
  if (filter?.q && filter.q.trim()) {
    const q = filter.q.trim().toLowerCase();
    capabilities = capabilities.filter(
      c =>
        c.id.toLowerCase().includes(q) ||
        c.path.toLowerCase().includes(q) ||
        c.summary.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        c.uiTriggerSource.toLowerCase().includes(q)
    );
  }

  return {
    schemaVersion: '1.0.0',
    apiVersion: 'v1',
    basePath: '/api/v1',
    generatedAt: new Date().toISOString(),
    lastUpdatedAt: REGISTRY_UPDATED_AT,
    totalCapabilities: CAPABILITY_REGISTRY.length,
    filteredCount: capabilities.length,
    areas,
    authentication: {
      scheme: 'Bearer',
      header: 'Authorization: Bearer <token>',
      tokenObtainedVia: ['POST /api/v1/auth/login', 'POST /api/v1/auth/claim', 'POST /api/v1/auth/agent-tokens'],
      scopedCapabilitiesSupported: true
    },
    rateLimitsAndQuotas: {
      controlPlane: 'Standard local HTTP rate limits; bounded experiment timeout <= 15000ms.',
      geminiProvider: 'Honors configured Gemini RPM/TPM quotas with 3x backoff retry and fallback chain.'
    },
    responseEnvelopeSchema: {
      fields: ['success', 'data', 'error', 'meta', 'pagination', 'permissions', 'traceId', 'timestamp']
    },
    capabilities
  };
}

export function newTraceId(): string {
  return crypto.randomBytes(16).toString('hex');
}
