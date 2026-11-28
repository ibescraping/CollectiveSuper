import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Copy,
  Check,
  Download,
  RefreshCw,
  Search,
  Play,
  KeyRound,
  Shield,
  FileJson,
  Activity,
  Lock,
  Unlock,
  Terminal as TerminalIcon,
  Trash2,
  Plus,
  Layers,
  Cpu
} from 'lucide-react';
import { getOperatorAuthHeaders, getOperatorToken } from '../utils/operatorSession';

interface FieldSchemaClient {
  type: 'string' | 'number' | 'boolean' | 'array' | 'object';
  required?: boolean;
  enumValues?: string[];
  minLength?: number;
  maxLength?: number;
  min?: number;
  max?: number;
  description: string;
}

interface ApiCapabilityClient {
  id: string;
  version: 'v1';
  area: string;
  kind: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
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
  pathParamsSchema?: Record<string, FieldSchemaClient>;
  querySchema?: Record<string, FieldSchemaClient>;
  requestBodySchema?: Record<string, FieldSchemaClient>;
  responseSchemaDescription: string;
  errorStates: Array<{ status: number; code: string; condition: string }>;
  sideEffects: string[];
  supportsSearch?: boolean;
  supportsSort?: boolean;
  supportsPagination?: boolean;
  requestExample: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: any;
  };
  responseExample: any;
  errorExample: any;
  lastUpdatedAt: string;
}

interface ApiManifestClient {
  schemaVersion: string;
  apiVersion: string;
  basePath: string;
  generatedAt: string;
  lastUpdatedAt: string;
  totalCapabilities: number;
  filteredCount: number;
  areas: string[];
  authentication: {
    scheme: string;
    header: string;
    tokenObtainedVia: string[];
    scopedCapabilitiesSupported: boolean;
  };
  rateLimitsAndQuotas: {
    controlPlane: string;
    geminiProvider: string;
  };
  responseEnvelopeSchema: {
    fields: string[];
  };
  capabilities: ApiCapabilityClient[];
}

interface AuditEntryClient {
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

interface AgentTokenRecordClient {
  tokenId: string;
  label: string;
  principalId: string;
  capabilities: string[];
  createdBy: string;
  createdAt: string;
  expiresAt: number;
  revoked: boolean;
  revokedAt?: string;
}

interface ApiEndpointsViewProps {
  isAuthenticated: boolean;
  onFocusAuth: () => void;
}

interface UnifiedCapabilityClient {
  id: string;
  name: string;
  description: string;
  kind: 'ui-view' | 'api-endpoint' | 'worker-action' | 'system-service';
  area: string;
  category: string;
  requiredPermission: string;
  uiTab?: string;
  apiRoute?: { method: string; path: string };
  workerAction?: string;
  associatedTests: string[];
  parityState: 'FULL_PARITY' | 'API_ONLY_HEADLESS' | 'UI_ONLY' | 'SYSTEM_INTERNAL';
  status: string;
}

interface ParityAuditClient {
  totalCapabilities: number;
  byKind: Record<string, number>;
  byParity: Record<string, number>;
  uiCoverage: {
    totalUiViews: number;
    withApiBacking: number;
    missingApiBacking: string[];
  };
  testCoverage: {
    totalCoveredByTests: number;
    testSuiteMap: Record<string, number>;
  };
  summary: string;
}

interface PlatformModuleClient {
  id: string;
  name: string;
  category: string;
  version: string;
  dependencies: string[];
  lazy: boolean;
  state: 'REGISTERED' | 'INITIALIZING' | 'ACTIVE' | 'IDLE' | 'UNLOADED' | 'ERROR';
  lastAccessedAt: string | null;
  accessCount: number;
  memoryEstimateKb: number;
}

interface ModuleSummaryClient {
  totalRegisteredModules: number;
  activeModulesCount: number;
  idleModulesCount: number;
  estimatedTotalMemoryKb: number;
}

type SubTab = 'explorer' | 'agent-auth' | 'audit-logs' | 'manifest-json' | 'unified-modules';

const AVAILABLE_CAPABILITY_SCOPES = [
  'roadmap:read',
  'roadmap:write',
  'projects:read',
  'projects:write',
  'ai:read',
  'ai:write',
  'ai:execute',
  'terminal:read',
  'terminal:execute',
  'terminal:admin',
  'infrastructure:read',
  'infrastructure:write',
  'infrastructure:admin',
  'workforce:read',
  'workforce:write',
  'workforce:execute',
  'models:read',
  'models:write',
  'knowledge:read',
  'knowledge:write',
  'redteam:read',
  'redteam:write',
  'redteam:execute',
  'blueteam:read',
  'blueteam:write',
  'big5:read',
  'big5:write',
  'integrations:read',
  'integrations:write',
  'controlplane:read',
  'controlplane:admin',
  'audit:read',
  'observability:read',
  'settings:read',
  'settings:write',
  'auth:manage',
  '*'
];

export const ApiEndpointsView: React.FC<ApiEndpointsViewProps> = ({ isAuthenticated, onFocusAuth }) => {
  const [subTab, setSubTab] = useState<SubTab>('explorer');
  const [manifest, setManifest] = useState<ApiManifestClient | null>(null);
  const [healthData, setHealthData] = useState<any>(null);
  const [loadingManifest, setLoadingManifest] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Catalog filters
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedArea, setSelectedArea] = useState<string>('ALL');
  const [selectedMethod, setSelectedMethod] = useState<string>('ALL');
  const [authFilter, setAuthFilter] = useState<'ALL' | 'PUBLIC' | 'AUTH'>('ALL');
  const [selectedCapId, setSelectedCapId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Test Runner State
  const [tryPath, setTryPath] = useState<string>('');
  const [tryBodyText, setTryBodyText] = useState<string>('');
  const [customBearerToken, setCustomBearerToken] = useState<string>('');
  const [tryBusy, setTryBusy] = useState<boolean>(false);
  const [tryResult, setTryResult] = useState<{
    status: number;
    durationMs: number;
    body: any;
  } | null>(null);

  // Scoped External Agent Tokens
  const [agentTokens, setAgentTokens] = useState<AgentTokenRecordClient[]>([]);
  const [tokenLabel, setTokenLabel] = useState<string>('');
  const [tokenTtlHours, setTokenTtlHours] = useState<number>(24);
  const [selectedScopes, setSelectedScopes] = useState<string[]>(['roadmap:read', 'projects:read', 'audit:read']);
  const [mintedTokenSecret, setMintedTokenSecret] = useState<string | null>(null);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [tokenBusy, setTokenBusy] = useState<boolean>(false);

  // Audit Logs
  const [auditLogs, setAuditLogs] = useState<AuditEntryClient[]>([]);
  const [auditQuery, setAuditQuery] = useState<string>('');
  const [auditLoading, setAuditLoading] = useState<boolean>(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  const loadManifestAndHealth = useCallback(async () => {
    setLoadingManifest(true);
    setLoadError(null);
    try {
      const [manRes, healthRes] = await Promise.all([
        fetch('/api/v1/manifest'),
        fetch('/api/v1/health')
      ]);
      const manJson = await manRes.json();
      const healthJson = await healthRes.json();
      if (!manRes.ok || !manJson?.success || !manJson?.data) {
        setLoadError(manJson?.error?.message || 'Failed to load /api/v1/manifest');
        return;
      }
      setManifest(manJson.data);
      if (healthRes.ok && healthJson?.success) {
        setHealthData(healthJson.data);
      }
      setSelectedCapId(prev => prev || manJson.data.capabilities?.[0]?.id || null);
    } catch (err: any) {
      setLoadError(err?.message || 'Failed to connect to /api/v1/manifest');
    } finally {
      setLoadingManifest(false);
    }
  }, []);

  const loadAgentTokens = useCallback(async () => {
    if (!getOperatorToken()) return;
    setTokenError(null);
    try {
      const res = await fetch('/api/v1/auth/agent-tokens', {
        headers: getOperatorAuthHeaders()
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setAgentTokens(json.data || []);
      } else {
        setTokenError(json?.error?.message || 'Failed to load agent tokens');
      }
    } catch (err: any) {
      setTokenError(err?.message || 'Network error loading agent tokens');
    }
  }, []);

  const loadAuditLogs = useCallback(async () => {
    if (!getOperatorToken()) return;
    setAuditLoading(true);
    setAuditError(null);
    try {
      const params = new URLSearchParams({ limit: '100' });
      if (auditQuery.trim()) params.set('q', auditQuery.trim());
      const res = await fetch(`/api/v1/audit-logs?${params.toString()}`, {
        headers: getOperatorAuthHeaders()
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setAuditLogs(json.data || []);
      } else {
        setAuditError(json?.error?.message || 'Failed to fetch audit logs');
      }
    } catch (err: any) {
      setAuditError(err?.message || 'Network error loading audit logs');
    } finally {
      setAuditLoading(false);
    }
  }, [auditQuery]);

  // Unified Registry & Module Loader State
  const [unifiedCaps, setUnifiedCaps] = useState<UnifiedCapabilityClient[]>([]);
  const [parityAudit, setParityAudit] = useState<ParityAuditClient | null>(null);
  const [modulesList, setModulesList] = useState<PlatformModuleClient[]>([]);
  const [moduleSummary, setModuleSummary] = useState<ModuleSummaryClient | null>(null);
  const [unifiedFilterKind, setUnifiedFilterKind] = useState<string>('ALL');
  const [unifiedSearch, setUnifiedSearch] = useState<string>('');
  const [unifiedLoading, setUnifiedLoading] = useState<boolean>(false);
  const [unloadingIdle, setUnloadingIdle] = useState<boolean>(false);
  const [moduleFeedback, setModuleFeedback] = useState<string | null>(null);

  const loadUnifiedAndModules = useCallback(async () => {
    setUnifiedLoading(true);
    setModuleFeedback(null);
    try {
      const [regRes, parityRes, modRes] = await Promise.all([
        fetch('/api/v1/unified-registry'),
        fetch('/api/v1/unified-registry/parity'),
        fetch('/api/v1/modules')
      ]);
      const [regJson, parityJson, modJson] = await Promise.all([
        regRes.json(),
        parityRes.json(),
        modRes.json()
      ]);
      if (regRes.ok && regJson?.success) setUnifiedCaps(regJson.data || []);
      if (parityRes.ok && parityJson?.success) setParityAudit(parityJson.data || null);
      if (modRes.ok && modJson?.success && modJson.data) {
        setModulesList(modJson.data.modules || []);
        setModuleSummary(modJson.data.memorySummary || null);
      }
    } catch {
      // handled cleanly by UI
    } finally {
      setUnifiedLoading(false);
    }
  }, []);

  const handleUnloadIdleModules = async (maxIdleMinutes: number = 0) => {
    if (!getOperatorToken()) {
      onFocusAuth();
      return;
    }
    setUnloadingIdle(true);
    setModuleFeedback(null);
    try {
      const res = await fetch('/api/v1/modules/unload-idle', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getOperatorAuthHeaders()
        },
        body: JSON.stringify({ maxIdleMinutes })
      });
      const json = await res.json();
      if (res.ok && json?.success && json.data) {
        setModuleSummary(json.data.memorySummary || null);
        const unloaded: string[] = json.data.unloaded || [];
        setModuleFeedback(
          unloaded.length > 0
            ? `Unloaded idle modules (${unloaded.join(', ')}) to reclaim memory.`
            : 'No lazy active modules exceeded the idle threshold.'
        );
        await loadUnifiedAndModules();
      } else {
        setModuleFeedback(json?.error?.message || `Unload failed (HTTP ${res.status})`);
      }
    } finally {
      setUnloadingIdle(false);
    }
  };

  useEffect(() => {
    loadManifestAndHealth();
  }, [loadManifestAndHealth]);

  useEffect(() => {
    if (subTab === 'unified-modules') {
      loadUnifiedAndModules();
    } else if (isAuthenticated && subTab === 'agent-auth') {
      loadAgentTokens();
    } else if (isAuthenticated && subTab === 'audit-logs') {
      loadAuditLogs();
    }
  }, [isAuthenticated, subTab, loadAgentTokens, loadAuditLogs, loadUnifiedAndModules]);

  const filteredCapabilities = useMemo(() => {
    if (!manifest) return [];
    const q = searchQuery.trim().toLowerCase();
    return manifest.capabilities.filter(cap => {
      if (selectedArea !== 'ALL' && cap.area !== selectedArea) return false;
      if (selectedMethod !== 'ALL' && cap.method !== selectedMethod) return false;
      if (authFilter === 'PUBLIC' && cap.authRequired) return false;
      if (authFilter === 'AUTH' && !cap.authRequired) return false;
      if (!q) return true;
      return (
        cap.id.toLowerCase().includes(q) ||
        cap.path.toLowerCase().includes(q) ||
        cap.summary.toLowerCase().includes(q) ||
        cap.description.toLowerCase().includes(q) ||
        cap.uiTriggerSource.toLowerCase().includes(q) ||
        cap.requiredCapabilities.some(c => c.toLowerCase().includes(q))
      );
    });
  }, [manifest, searchQuery, selectedArea, selectedMethod, authFilter]);

  const selectedCapability = useMemo(() => {
    if (!manifest) return null;
    return (
      manifest.capabilities.find(c => c.id === selectedCapId) ||
      filteredCapabilities[0] ||
      manifest.capabilities[0] ||
      null
    );
  }, [manifest, selectedCapId, filteredCapabilities]);

  useEffect(() => {
    if (selectedCapability) {
      setTryPath(selectedCapability.requestExample?.path || selectedCapability.path);
      setTryBodyText(
        selectedCapability.requestExample?.body !== undefined
          ? JSON.stringify(selectedCapability.requestExample.body, null, 2)
          : ''
      );
      setTryResult(null);
    }
  }, [selectedCapability?.id]);

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      setTimeout(() => setCopiedId(prev => (prev === key ? null : prev)), 1500);
    } catch {
      // clipboard blocked in some embedded contexts
    }
  };

  const handleDownloadManifest = () => {
    if (!manifest) return;
    const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'api-v1-manifest.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleInvokeCapability = async () => {
    if (!selectedCapability || tryBusy) return;
    setTryBusy(true);
    const t0 = performance.now();
    try {
      const headers: Record<string, string> = {};
      const activeBearer = customBearerToken.trim() || getOperatorToken();
      if (activeBearer) {
        headers.Authorization = activeBearer.startsWith('Bearer ') ? activeBearer : `Bearer ${activeBearer}`;
      }
      const init: RequestInit = {
        method: selectedCapability.method,
        headers
      };
      if (selectedCapability.method !== 'GET' && selectedCapability.method !== 'DELETE' && tryBodyText.trim()) {
        headers['Content-Type'] = 'application/json';
        init.body = tryBodyText;
      }

      const res = await fetch(tryPath || selectedCapability.path, init);
      const text = await res.text();
      let parsed: any = text;
      try {
        parsed = JSON.parse(text);
      } catch {
        // leave raw text if SSE or plain text
      }
      setTryResult({
        status: res.status,
        durationMs: Math.round(performance.now() - t0),
        body: parsed
      });
    } catch (err: any) {
      setTryResult({
        status: 0,
        durationMs: Math.round(performance.now() - t0),
        body: { error: err?.message || 'Request failed' }
      });
    } finally {
      setTryBusy(false);
    }
  };

  const handleMintAgentToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tokenLabel.trim() || selectedScopes.length === 0 || tokenBusy) return;
    setTokenBusy(true);
    setTokenError(null);
    setMintedTokenSecret(null);
    try {
      const res = await fetch('/api/v1/auth/agent-tokens', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getOperatorAuthHeaders()
        },
        body: JSON.stringify({
          label: tokenLabel.trim(),
          capabilities: selectedScopes,
          ttlHours: tokenTtlHours
        })
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setTokenError(json?.error?.message || 'Failed to mint agent token');
        return;
      }
      setMintedTokenSecret(json.data.token);
      setTokenLabel('');
      await loadAgentTokens();
    } catch (err: any) {
      setTokenError(err?.message || 'Error minting token');
    } finally {
      setTokenBusy(false);
    }
  };

  const handleRevokeToken = async (tokenId: string) => {
    try {
      const res = await fetch(`/api/v1/auth/agent-tokens/${encodeURIComponent(tokenId)}/revoke`, {
        method: 'POST',
        headers: getOperatorAuthHeaders()
      });
      if (res.ok) {
        await loadAgentTokens();
      }
    } catch {
      // handled on refresh
    }
  };

  const toggleScope = (scope: string) => {
    setSelectedScopes(prev =>
      prev.includes(scope) ? prev.filter(s => s !== scope) : [...prev, scope]
    );
  };

  const methodStyle = (method: string) => {
    switch (method) {
      case 'GET':
        return 'text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/50 border-sky-200 dark:border-sky-800';
      case 'POST':
        return 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800';
      case 'PUT':
      case 'PATCH':
        return 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800';
      case 'DELETE':
        return 'text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800';
      default:
        return 'text-neutral-700 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 border-neutral-300 dark:border-neutral-700';
    }
  };

  const schemaRows = (schema?: Record<string, FieldSchemaClient>) => {
    if (!schema) return [];
    return Object.entries(schema).map(([name, spec]) => ({ name, ...spec }));
  };

  return (
    <div className="space-y-4">
      {/* Header & Machine-Readable Control Surface Summary */}
      <section className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
              API Endpoints & External Agent Control Surface
            </h1>
            <p className="text-xs text-neutral-600 dark:text-neutral-400 mt-0.5">
              Canonical versioned HTTP control plane dynamically generated from the backend Capability Registry (<code className="font-mono">/api/v1/manifest</code>).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleCopy(`${window.location.origin}/api/v1/manifest`, 'manifest-url')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
            >
              {copiedId === 'manifest-url' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>Copy Manifest URL</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadManifest}
              disabled={!manifest}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Manifest JSON</span>
            </button>
            <button
              type="button"
              onClick={loadManifestAndHealth}
              disabled={loadingManifest}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md hover:opacity-90 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingManifest ? 'animate-spin' : ''}`} />
              <span>Sync Registry</span>
            </button>
          </div>
        </div>

        {/* Crisp Telemetry Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-neutral-100 dark:border-neutral-800 text-xs">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-neutral-500">Exposed Capabilities</div>
            <div className="font-mono font-bold tabular-nums text-neutral-900 dark:text-neutral-100 mt-0.5">
              {manifest?.totalCapabilities ?? '—'} endpoints
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-neutral-500">API Version / Base</div>
            <div className="font-mono font-semibold text-neutral-900 dark:text-neutral-100 mt-0.5">
              {manifest?.apiVersion || 'v1'} · {manifest?.basePath || '/api/v1'}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-neutral-500">Gateway Health</div>
            <div className={`font-mono font-semibold mt-0.5 ${healthData?.serverStatus === 'OK' ? 'text-emerald-700 dark:text-emerald-400' : 'text-neutral-600 dark:text-neutral-400'}`}>
              {healthData ? `${healthData.serverStatus} (${healthData.sandboxStatus})` : 'PROBING'}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-neutral-500">Registry Updated</div>
            <div className="font-mono tabular-nums text-neutral-700 dark:text-neutral-300 mt-0.5 truncate" title={manifest?.lastUpdatedAt}>
              {manifest?.lastUpdatedAt ? new Date(manifest.lastUpdatedAt).toLocaleString() : '—'}
            </div>
          </div>
        </div>

        {/* View Mode Switcher */}
        <div className="flex flex-wrap items-center gap-1 pt-2 border-t border-neutral-100 dark:border-neutral-800">
          {[
            { id: 'explorer', label: 'Endpoints & Console', icon: <TerminalIcon className="w-3.5 h-3.5" /> },
            { id: 'unified-modules', label: 'Unified Registry & Modules', icon: <Layers className="w-3.5 h-3.5" /> },
            { id: 'agent-auth', label: 'External Agent Auth & Tokens', icon: <KeyRound className="w-3.5 h-3.5" /> },
            { id: 'audit-logs', label: 'API Audit Logs', icon: <Activity className="w-3.5 h-3.5" /> },
            { id: 'manifest-json', label: 'Machine Manifest', icon: <FileJson className="w-3.5 h-3.5" /> }
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id as SubTab)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subTab === tab.id
                  ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 font-semibold'
                  : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          ))}
        </div>
      </section>

      {loadError && (
        <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs font-mono px-4 py-3 rounded-lg">
          {loadError}
        </div>
      )}

      {/* SUBTAB 1: ENDPOINTS EXPLORER + LIVE TRY CONSOLE */}
      {subTab === 'explorer' && manifest && (
        <div className="space-y-4">
          {/* Search & Filter Controls */}
          <section className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-3 flex flex-col md:flex-row gap-2.5 items-stretch md:items-center">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search endpoints by route, capabilityId, UI trigger, or scope..."
                aria-label="Search API endpoints"
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-md focus:outline-none focus:ring-2 focus:ring-neutral-400"
              />
            </div>

            <select
              value={selectedArea}
              onChange={e => setSelectedArea(e.target.value)}
              aria-label="Filter by capability area"
              className="px-2.5 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-md"
            >
              <option value="ALL">All Areas ({manifest.capabilities.length})</option>
              {manifest.areas.map(area => (
                <option key={area} value={area}>
                  {area} ({manifest.capabilities.filter(c => c.area === area).length})
                </option>
              ))}
            </select>

            <select
              value={selectedMethod}
              onChange={e => setSelectedMethod(e.target.value)}
              aria-label="Filter by HTTP method"
              className="px-2.5 py-1.5 text-xs font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-md"
            >
              {['ALL', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map(m => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>

            <select
              value={authFilter}
              onChange={e => setAuthFilter(e.target.value as any)}
              aria-label="Filter by auth requirement"
              className="px-2.5 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-md"
            >
              <option value="ALL">All Auth</option>
              <option value="PUBLIC">Public Discovery</option>
              <option value="AUTH">Auth Required</option>
            </select>

            <div className="text-xs font-mono tabular-nums text-neutral-500 px-1 whitespace-nowrap">
              {filteredCapabilities.length} shown
            </div>
          </section>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
            {/* Left Catalog List */}
            <div className="xl:col-span-5 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
              <div className="max-h-[760px] overflow-y-auto divide-y divide-neutral-100 dark:divide-neutral-800">
                {filteredCapabilities.length === 0 ? (
                  <div className="p-6 text-center text-xs text-neutral-500">
                    No capabilities match your active filter.
                  </div>
                ) : (
                  filteredCapabilities.map(cap => {
                    const active = selectedCapability?.id === cap.id;
                    return (
                      <div
                        key={cap.id}
                        className={`p-3 transition-colors cursor-pointer ${
                          active
                            ? 'bg-neutral-100 dark:bg-neutral-800/80'
                            : 'hover:bg-neutral-50 dark:hover:bg-neutral-800/40'
                        }`}
                        onClick={() => setSelectedCapId(cap.id)}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`px-1.5 py-0.5 text-[10px] font-mono font-bold border rounded shrink-0 ${methodStyle(cap.method)}`}
                            >
                              {cap.method}
                            </span>
                            <code className="text-xs font-mono text-neutral-900 dark:text-neutral-100 truncate">
                              {cap.path}
                            </code>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {cap.authRequired ? (
                              <span title="Bearer Auth Required" className="inline-flex">
                                <Lock className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                              </span>
                            ) : (
                              <span title="Public" className="inline-flex">
                                <Unlock className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={e => {
                                e.stopPropagation();
                                handleCopy(cap.path, `path-${cap.id}`);
                              }}
                              title="Copy endpoint route"
                              aria-label={`Copy route ${cap.path}`}
                              className="p-1 text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200 rounded"
                            >
                              {copiedId === `path-${cap.id}` ? (
                                <Check className="w-3 h-3 text-emerald-600" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                          </div>
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-neutral-700 dark:text-neutral-300 truncate">{cap.summary}</span>
                          <span className="font-mono text-[10px] text-neutral-500 shrink-0">{cap.id}</span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Right Inspector & Live Runner */}
            <div className="xl:col-span-7 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-4">
              {selectedCapability ? (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-neutral-200 dark:border-neutral-800">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`px-2 py-0.5 text-xs font-mono font-bold border rounded ${methodStyle(selectedCapability.method)}`}>
                          {selectedCapability.method}
                        </span>
                        <code className="text-xs sm:text-sm font-mono font-semibold text-neutral-900 dark:text-neutral-100 break-all">
                          {selectedCapability.path}
                        </code>
                        <button
                          type="button"
                          onClick={() => handleCopy(selectedCapability.path, 'selected-route')}
                          className="p-1 text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200 rounded"
                          title="Copy route path"
                        >
                          {copiedId === 'selected-route' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                      <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
                        {selectedCapability.summary}
                      </h2>
                      <p className="text-xs text-neutral-600 dark:text-neutral-400">
                        {selectedCapability.description}
                      </p>
                    </div>
                  </div>

                  {/* Metadata Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="bg-neutral-50 dark:bg-neutral-800/50 rounded-md p-2.5 space-y-1">
                      <div className="text-[10px] uppercase tracking-wider text-neutral-500">Capability & Trigger</div>
                      <div className="font-mono text-neutral-900 dark:text-neutral-100">{selectedCapability.id}</div>
                      <div className="text-neutral-600 dark:text-neutral-400">
                        UI Source: <span className="font-medium text-neutral-800 dark:text-neutral-200">{selectedCapability.uiTriggerSource}</span>
                      </div>
                      {selectedCapability.legacyPath && (
                        <div className="font-mono text-[11px] text-neutral-500">
                          Legacy Route: {selectedCapability.legacyPath}
                        </div>
                      )}
                    </div>
                    <div className="bg-neutral-50 dark:bg-neutral-800/50 rounded-md p-2.5 space-y-1">
                      <div className="text-[10px] uppercase tracking-wider text-neutral-500">Permissions & Behavior</div>
                      <div className="font-mono text-neutral-900 dark:text-neutral-100">
                        Scopes: {selectedCapability.requiredCapabilities.join(', ')}
                      </div>
                      <div className="text-neutral-600 dark:text-neutral-400">
                        Idempotent: <span className="font-mono">{String(selectedCapability.idempotent)}</span> — {selectedCapability.idempotencyNote}
                      </div>
                      <div className="text-[11px] text-neutral-500">{selectedCapability.rateLimitNote}</div>
                    </div>
                  </div>

                  {/* Request Parameters & Body Schema */}
                  {(selectedCapability.pathParamsSchema || selectedCapability.querySchema || selectedCapability.requestBodySchema) && (
                    <div className="space-y-2">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-600 dark:text-neutral-400">
                        Request Validation Schema
                      </h3>
                      <div className="border border-neutral-200 dark:border-neutral-800 rounded-md overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-neutral-50 dark:bg-neutral-800/70 text-[10px] uppercase tracking-wider text-neutral-500">
                            <tr>
                              <th className="px-2.5 py-1.5">Location</th>
                              <th className="px-2.5 py-1.5">Field</th>
                              <th className="px-2.5 py-1.5">Type</th>
                              <th className="px-2.5 py-1.5">Required</th>
                              <th className="px-2.5 py-1.5">Constraints / Description</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                            {[
                              ...schemaRows(selectedCapability.pathParamsSchema).map(r => ({ loc: 'path', ...r })),
                              ...schemaRows(selectedCapability.querySchema).map(r => ({ loc: 'query', ...r })),
                              ...schemaRows(selectedCapability.requestBodySchema).map(r => ({ loc: 'body', ...r }))
                            ].map(row => (
                              <tr key={`${row.loc}-${row.name}`}>
                                <td className="px-2.5 py-1.5 font-mono text-[11px] text-neutral-500">{row.loc}</td>
                                <td className="px-2.5 py-1.5 font-mono font-semibold text-neutral-900 dark:text-neutral-100">{row.name}</td>
                                <td className="px-2.5 py-1.5 font-mono text-[11px]">{row.type}</td>
                                <td className="px-2.5 py-1.5 font-mono text-[11px]">{row.required ? 'yes' : 'no'}</td>
                                <td className="px-2.5 py-1.5 text-neutral-600 dark:text-neutral-400">
                                  {row.description}
                                  {row.enumValues && (
                                    <span className="block font-mono text-[10px] text-neutral-500 mt-0.5">
                                      enum: [{row.enumValues.join(' | ')}]
                                    </span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* Side Effects & Error States */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div className="border border-neutral-200 dark:border-neutral-800 rounded-md p-2.5">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-neutral-500 mb-1">Side Effects</div>
                      <ul className="list-disc pl-4 space-y-0.5 text-neutral-600 dark:text-neutral-400">
                        {selectedCapability.sideEffects.map((s, idx) => (
                          <li key={idx}>{s}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="border border-neutral-200 dark:border-neutral-800 rounded-md p-2.5">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-neutral-500 mb-1">Documented Error States</div>
                      {selectedCapability.errorStates.length === 0 ? (
                        <div className="text-neutral-500">Standard 500 INTERNAL_ERROR only.</div>
                      ) : (
                        <ul className="space-y-1">
                          {selectedCapability.errorStates.map((er, idx) => (
                            <li key={idx} className="font-mono text-[11px] text-neutral-700 dark:text-neutral-300">
                              <span className="text-rose-600 dark:text-rose-400 font-bold">{er.status} {er.code}</span>: {er.condition}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>

                  {/* Synchronized Examples */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-neutral-500 mb-1">Request & Response Example</div>
                      <pre className="p-2.5 bg-neutral-950 text-neutral-100 rounded-md text-[11px] font-mono overflow-x-auto max-h-44">
                        {JSON.stringify(
                          {
                            request: selectedCapability.requestExample,
                            responseData: selectedCapability.responseExample
                          },
                          null,
                          2
                        )}
                      </pre>
                    </div>
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-neutral-500 mb-1">Error Envelope Example</div>
                      <pre className="p-2.5 bg-neutral-950 text-rose-200 rounded-md text-[11px] font-mono overflow-x-auto max-h-44">
                        {JSON.stringify(selectedCapability.errorExample, null, 2)}
                      </pre>
                    </div>
                  </div>

                  {/* Interactive Live Execute Console */}
                  <div className="border-t border-neutral-200 dark:border-neutral-800 pt-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-700 dark:text-neutral-300">
                        Live API Test Runner
                      </h3>
                      {!isAuthenticated && selectedCapability.authRequired && !customBearerToken.trim() && (
                        <button
                          type="button"
                          onClick={onFocusAuth}
                          className="text-[11px] text-amber-700 dark:text-amber-300 underline"
                        >
                          Sign in as operator or supply scoped token below
                        </button>
                      )}
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={tryPath}
                        onChange={e => setTryPath(e.target.value)}
                        aria-label="Request path"
                        className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-md"
                      />
                      <button
                        type="button"
                        onClick={handleInvokeCapability}
                        disabled={tryBusy}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-700 hover:bg-emerald-600 text-white rounded-md disabled:opacity-40 whitespace-nowrap shrink-0"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>{tryBusy ? 'Sending...' : `Invoke ${selectedCapability.method}`}</span>
                      </button>
                    </div>

                    <input
                      type="password"
                      value={customBearerToken}
                      onChange={e => setCustomBearerToken(e.target.value)}
                      placeholder="Optional Bearer token override (uses current signed-in session token if blank)"
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-md"
                    />

                    {selectedCapability.method !== 'GET' && selectedCapability.method !== 'DELETE' && (
                      <textarea
                        rows={4}
                        value={tryBodyText}
                        onChange={e => setTryBodyText(e.target.value)}
                        placeholder="{ }"
                        aria-label="Request JSON body"
                        className="w-full px-2.5 py-1.5 text-xs font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-md"
                      />
                    )}

                    {tryResult && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] font-mono">
                          <span className={tryResult.status >= 200 && tryResult.status < 300 ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-rose-600 dark:text-rose-400 font-bold'}>
                            HTTP {tryResult.status}
                          </span>
                          <span className="text-neutral-500 tabular-nums">{tryResult.durationMs} ms</span>
                        </div>
                        <pre className="p-2.5 bg-neutral-950 text-neutral-100 rounded-md text-[11px] font-mono overflow-x-auto max-h-64">
                          {typeof tryResult.body === 'string'
                            ? tryResult.body
                            : JSON.stringify(tryResult.body, null, 2)}
                        </pre>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="text-xs text-neutral-500 py-8 text-center">Select an endpoint on the left to inspect its schema.</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 2: EXTERNAL AGENT AUTH & SCOPED TOKENS */}
      {subTab === 'agent-auth' && manifest && (
        <div className="space-y-4">
          <section className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-neutral-700 dark:text-neutral-300" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-900 dark:text-neutral-100">
                External Agent Authentication & Envelope Specification
              </h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="bg-neutral-50 dark:bg-neutral-800/50 rounded-md p-3 space-y-1.5">
                <div className="font-semibold text-neutral-900 dark:text-neutral-100">Discovery & Bearer Flow</div>
                <p className="text-neutral-600 dark:text-neutral-400">
                  1. Fetch <code className="font-mono">/api/v1/manifest</code> to discover all endpoints and required capabilities.<br />
                  2. Obtain a root operator token via <code className="font-mono">POST /api/v1/auth/login</code> or issue a least-privilege token below.<br />
                  3. Send <code className="font-mono">Authorization: Bearer &lt;token&gt;</code> on protected endpoints.
                </p>
              </div>
              <div className="bg-neutral-50 dark:bg-neutral-800/50 rounded-md p-3 space-y-1.5">
                <div className="font-semibold text-neutral-900 dark:text-neutral-100">Standardized Envelope Fields</div>
                <div className="font-mono text-[11px] text-neutral-700 dark:text-neutral-300">
                  {manifest.responseEnvelopeSchema.fields.join(' · ')}
                </div>
                <div className="text-[11px] text-neutral-500">
                  {manifest.rateLimitsAndQuotas.controlPlane}
                </div>
              </div>
            </div>
            <pre className="p-3 bg-neutral-950 text-neutral-100 rounded-md text-[11px] font-mono overflow-x-auto">
{`curl -sS ${window.location.origin}/api/v1/roadmap/items \\
  -H "Authorization: Bearer <TOKEN>"`}
            </pre>
          </section>

          <section className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-900 dark:text-neutral-100">
                Scoped External Agent Tokens
              </h2>
              {!isAuthenticated && (
                <button
                  type="button"
                  onClick={onFocusAuth}
                  className="px-2.5 py-1 text-xs font-semibold bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-200 rounded-md"
                >
                  Operator Sign-In Required
                </button>
              )}
            </div>

            {isAuthenticated && (
              <>
                <form onSubmit={handleMintAgentToken} className="space-y-3 border-b border-neutral-100 dark:border-neutral-800 pb-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={tokenLabel}
                      onChange={e => setTokenLabel(e.target.value)}
                      placeholder="Agent label (e.g. Triage Bot)"
                      className="sm:col-span-2 px-3 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-md"
                    />
                    <input
                      type="number"
                      min={1}
                      max={720}
                      value={tokenTtlHours}
                      onChange={e => setTokenTtlHours(Number(e.target.value) || 24)}
                      aria-label="Token TTL hours"
                      className="px-3 py-1.5 text-xs font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-md"
                    />
                  </div>

                  <div>
                    <div className="text-[11px] text-neutral-500 mb-1.5">Granted Capabilities ({selectedScopes.length} selected):</div>
                    <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto p-2 bg-neutral-50 dark:bg-neutral-800/40 rounded-md border border-neutral-200 dark:border-neutral-800">
                      {AVAILABLE_CAPABILITY_SCOPES.map(scope => {
                        const checked = selectedScopes.includes(scope);
                        return (
                          <button
                            key={scope}
                            type="button"
                            onClick={() => toggleScope(scope)}
                            className={`px-2 py-0.5 text-[11px] font-mono rounded border transition-colors ${
                              checked
                                ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 border-neutral-900 dark:border-neutral-100 font-semibold'
                                : 'bg-white dark:bg-neutral-900 text-neutral-600 dark:text-neutral-400 border-neutral-200 dark:border-neutral-700'
                            }`}
                          >
                            {scope}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={tokenBusy || !tokenLabel.trim() || selectedScopes.length === 0}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md disabled:opacity-40"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{tokenBusy ? 'Minting...' : 'Mint Scoped Agent Token'}</span>
                  </button>
                </form>

                {tokenError && (
                  <div className="text-xs font-mono text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 px-3 py-2 rounded">
                    {tokenError}
                  </div>
                )}

                {mintedTokenSecret && (
                  <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-md p-3 space-y-1.5 text-xs">
                    <div className="font-semibold text-emerald-800 dark:text-emerald-200">
                      Token minted (shown once — copy now, not stored on server in plaintext):
                    </div>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 font-mono text-[11px] break-all text-emerald-900 dark:text-emerald-100">
                        {mintedTokenSecret}
                      </code>
                      <button
                        type="button"
                        onClick={() => handleCopy(mintedTokenSecret, 'minted-secret')}
                        className="px-2 py-1 text-xs font-medium bg-white dark:bg-neutral-900 border border-emerald-300 dark:border-emerald-700 rounded whitespace-nowrap shrink-0"
                      >
                        {copiedId === 'minted-secret' ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  </div>
                )}

                <div className="overflow-x-auto border border-neutral-200 dark:border-neutral-800 rounded-md">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-neutral-50 dark:bg-neutral-800/70 text-[10px] uppercase tracking-wider text-neutral-500">
                      <tr>
                        <th className="px-3 py-2">Token ID</th>
                        <th className="px-3 py-2">Label</th>
                        <th className="px-3 py-2">Capabilities</th>
                        <th className="px-3 py-2">Expires</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                      {agentTokens.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-3 py-4 text-center text-neutral-500">
                            No scoped external agent tokens issued yet.
                          </td>
                        </tr>
                      ) : (
                        agentTokens.map(tok => (
                          <tr key={tok.tokenId}>
                            <td className="px-3 py-2 font-mono text-[11px]">{tok.tokenId}</td>
                            <td className="px-3 py-2 font-medium">{tok.label}</td>
                            <td className="px-3 py-2 font-mono text-[11px] text-neutral-600 dark:text-neutral-400">
                              {tok.capabilities.join(', ')}
                            </td>
                            <td className="px-3 py-2 font-mono text-[11px] tabular-nums">
                              {new Date(tok.expiresAt).toLocaleString()}
                            </td>
                            <td className="px-3 py-2 font-mono text-[11px]">
                              {tok.revoked ? (
                                <span className="text-rose-600 dark:text-rose-400 font-semibold">REVOKED</span>
                              ) : (
                                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">ACTIVE</span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right">
                              {!tok.revoked && (
                                <button
                                  type="button"
                                  onClick={() => handleRevokeToken(tok.tokenId)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 rounded hover:bg-rose-50 dark:hover:bg-rose-950/40"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Revoke</span>
                                </button>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {/* SUBTAB 3: API AUDIT LOGS */}
      {subTab === 'audit-logs' && (
        <section className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-900 dark:text-neutral-100">
              API Execution Audit Trail
            </h2>
            {isAuthenticated ? (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={auditQuery}
                  onChange={e => setAuditQuery(e.target.value)}
                  placeholder="Filter logs..."
                  className="px-2.5 py-1 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-md"
                />
                <button
                  type="button"
                  onClick={loadAuditLogs}
                  disabled={auditLoading}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-neutral-200 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800"
                >
                  <RefreshCw className={`w-3 h-3 ${auditLoading ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onFocusAuth}
                className="px-2.5 py-1 text-xs font-semibold bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-200 rounded-md"
              >
                Operator Sign-In Required
              </button>
            )}
          </div>

          {auditError && (
            <div className="text-xs font-mono text-rose-600 dark:text-rose-400">{auditError}</div>
          )}

          {isAuthenticated && (
            <div className="overflow-x-auto border border-neutral-200 dark:border-neutral-800 rounded-md">
              <table className="w-full text-left text-xs">
                <thead className="bg-neutral-50 dark:bg-neutral-800/70 text-[10px] uppercase tracking-wider text-neutral-500">
                  <tr>
                    <th className="px-2.5 py-2">Timestamp</th>
                    <th className="px-2.5 py-2">Actor</th>
                    <th className="px-2.5 py-2">Request</th>
                    <th className="px-2.5 py-2">Target Entity</th>
                    <th className="px-2.5 py-2">Status</th>
                    <th className="px-2.5 py-2">Trace ID</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800 font-mono text-[11px]">
                  {auditLogs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-4 text-center text-neutral-500 font-sans">
                        No /api/v1 audit entries recorded yet.
                      </td>
                    </tr>
                  ) : (
                    auditLogs.map(entry => (
                      <tr key={entry.auditId}>
                        <td className="px-2.5 py-1.5 whitespace-nowrap tabular-nums text-neutral-500">
                          {new Date(entry.timestamp).toLocaleTimeString()}
                        </td>
                        <td className="px-2.5 py-1.5 text-neutral-800 dark:text-neutral-200">{entry.actor}</td>
                        <td className="px-2.5 py-1.5">
                          <span className="font-bold">{entry.requestType}</span> {entry.endpoint}
                        </td>
                        <td className="px-2.5 py-1.5 text-neutral-600 dark:text-neutral-400 truncate max-w-[180px]">
                          {entry.targetEntity}
                        </td>
                        <td className="px-2.5 py-1.5 whitespace-nowrap">
                          <span className={entry.success ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-rose-600 dark:text-rose-400 font-semibold'}>
                            {entry.statusCode} ({entry.durationMs}ms)
                          </span>
                          {entry.errorDetails && (
                            <div className="text-[10px] text-rose-500 font-sans truncate max-w-[220px]" title={entry.errorDetails}>
                              {entry.errorDetails}
                            </div>
                          )}
                        </td>
                        <td className="px-2.5 py-1.5 text-neutral-500 truncate max-w-[130px]" title={entry.traceId}>
                          {entry.traceId.slice(0, 12)}...
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* SUBTAB 4: MACHINE MANIFEST JSON */}
      {subTab === 'manifest-json' && manifest && (
        <section className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-900 dark:text-neutral-100">
                Synchronized Machine-Readable Manifest (<code className="font-mono">GET /api/v1/manifest</code>)
              </h2>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleCopy(JSON.stringify(manifest, null, 2), 'full-manifest-json')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium border border-neutral-200 dark:border-neutral-700 rounded-md"
              >
                {copiedId === 'full-manifest-json' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>Copy JSON</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadManifest}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium border border-neutral-200 dark:border-neutral-700 rounded-md"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download</span>
              </button>
            </div>
          </div>
          <pre className="p-3 bg-neutral-950 text-neutral-100 rounded-md text-[11px] font-mono overflow-x-auto max-h-[650px]">
            {JSON.stringify(manifest, null, 2)}
          </pre>
        </section>
      )}

      {/* SUBTAB 5: UNIFIED CAPABILITY REGISTRY PARITY & MODULE LOADER */}
      {subTab === 'unified-modules' && (
        <div className="space-y-4">
          {/* Parity Summary */}
          <section className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-900 dark:text-neutral-100 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5" />
                  <span>Unified Cross-Layer Parity Audit</span>
                </h2>
                <p className="text-xs text-neutral-500 mt-0.5">
                  {parityAudit?.summary || 'Loading /api/v1/unified-registry/parity...'}
                </p>
              </div>
              <button
                type="button"
                onClick={loadUnifiedAndModules}
                disabled={unifiedLoading}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${unifiedLoading ? 'animate-spin' : ''}`} />
                <span>Refresh Audit</span>
              </button>
            </div>

            {parityAudit && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-neutral-100 dark:border-neutral-800 text-xs">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-neutral-500">Total Capabilities</div>
                  <div className="font-mono font-bold tabular-nums mt-0.5">{parityAudit.totalCapabilities}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-neutral-500">UI-to-API Parity</div>
                  <div className="font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400 mt-0.5">
                    {parityAudit.uiCoverage.withApiBacking} / {parityAudit.uiCoverage.totalUiViews} views backed
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-neutral-500">Worker Actions</div>
                  <div className="font-mono font-bold tabular-nums mt-0.5">
                    {parityAudit.byKind['worker-action'] || 0} synced
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-neutral-500">Test Coverage</div>
                  <div className="font-mono font-bold tabular-nums mt-0.5">
                    {parityAudit.testCoverage.totalCoveredByTests} / {parityAudit.totalCapabilities} covered
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* Module Loader Inspector */}
          <section className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-900 dark:text-neutral-100 flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5" />
                  <span>Lightweight Module Loader &amp; Memory Footprint</span>
                </h2>
                {moduleSummary && (
                  <p className="text-xs font-mono text-neutral-500 mt-0.5">
                    Active: {moduleSummary.activeModulesCount}/{moduleSummary.totalRegisteredModules} · Idle:{' '}
                    {moduleSummary.idleModulesCount} · Est. RAM: {moduleSummary.estimatedTotalMemoryKb} KB
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => handleUnloadIdleModules(0)}
                disabled={unloadingIdle}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md hover:opacity-90 disabled:opacity-40"
              >
                <span>{unloadingIdle ? 'Unloading...' : 'Unload Idle Lazy Modules'}</span>
              </button>
            </div>

            {moduleFeedback && (
              <div className="px-3 py-2 bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded text-xs font-mono">
                {moduleFeedback}
              </div>
            )}

            <div className="overflow-x-auto border border-neutral-200 dark:border-neutral-800 rounded-md">
              <table className="w-full text-left text-xs">
                <thead className="bg-neutral-50 dark:bg-neutral-800/70 text-[10px] uppercase tracking-wider text-neutral-500">
                  <tr>
                    <th className="px-2.5 py-2">Module</th>
                    <th className="px-2.5 py-2">Category</th>
                    <th className="px-2.5 py-2">Lazy</th>
                    <th className="px-2.5 py-2">State</th>
                    <th className="px-2.5 py-2">Accesses</th>
                    <th className="px-2.5 py-2">Memory</th>
                    <th className="px-2.5 py-2">Last Accessed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800 font-mono text-[11px]">
                  {modulesList.map(mod => (
                    <tr key={mod.id}>
                      <td className="px-2.5 py-2">
                        <div className="font-sans font-semibold text-neutral-900 dark:text-neutral-100">{mod.name}</div>
                        <div className="text-neutral-500">{mod.id} v{mod.version}</div>
                      </td>
                      <td className="px-2.5 py-2">{mod.category}</td>
                      <td className="px-2.5 py-2">{mod.lazy ? 'yes' : 'core'}</td>
                      <td className="px-2.5 py-2">
                        <span
                          className={`font-semibold ${
                            mod.state === 'ACTIVE'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : mod.state === 'IDLE'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-neutral-500'
                          }`}
                        >
                          {mod.state}
                        </span>
                      </td>
                      <td className="px-2.5 py-2 tabular-nums">{mod.accessCount}</td>
                      <td className="px-2.5 py-2 tabular-nums">{mod.memoryEstimateKb} KB</td>
                      <td className="px-2.5 py-2 text-neutral-500">
                        {mod.lastAccessedAt ? new Date(mod.lastAccessedAt).toLocaleTimeString() : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Filterable Unified Capabilities Inventory */}
          <section className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-900 dark:text-neutral-100">
                Master Capability Inventory (<code className="font-mono">GET /api/v1/unified-registry</code>)
              </h2>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={unifiedSearch}
                  onChange={e => setUnifiedSearch(e.target.value)}
                  placeholder="Filter unified capabilities..."
                  className="px-2.5 py-1 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-md"
                />
                <select
                  value={unifiedFilterKind}
                  onChange={e => setUnifiedFilterKind(e.target.value)}
                  className="px-2.5 py-1 text-xs font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-md"
                >
                  <option value="ALL">All Kinds ({unifiedCaps.length})</option>
                  <option value="ui-view">ui-view</option>
                  <option value="api-endpoint">api-endpoint</option>
                  <option value="worker-action">worker-action</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto max-h-[420px] overflow-y-auto border border-neutral-200 dark:border-neutral-800 rounded-md">
              <table className="w-full text-left text-xs">
                <thead className="bg-neutral-50 dark:bg-neutral-800/70 text-[10px] uppercase tracking-wider text-neutral-500 sticky top-0">
                  <tr>
                    <th className="px-2.5 py-2">Kind</th>
                    <th className="px-2.5 py-2">ID / Name</th>
                    <th className="px-2.5 py-2">API Backing</th>
                    <th className="px-2.5 py-2">Permission</th>
                    <th className="px-2.5 py-2">Parity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800 font-mono text-[11px]">
                  {unifiedCaps
                    .filter(c => {
                      if (unifiedFilterKind !== 'ALL' && c.kind !== unifiedFilterKind) return false;
                      const q = unifiedSearch.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        c.id.toLowerCase().includes(q) ||
                        c.name.toLowerCase().includes(q) ||
                        (c.apiRoute?.path || '').toLowerCase().includes(q) ||
                        c.requiredPermission.toLowerCase().includes(q)
                      );
                    })
                    .map(cap => (
                      <tr key={cap.id}>
                        <td className="px-2.5 py-1.5 text-neutral-500 whitespace-nowrap">{cap.kind}</td>
                        <td className="px-2.5 py-1.5">
                          <div className="font-sans font-medium text-neutral-900 dark:text-neutral-100">{cap.name}</div>
                          <div className="text-[10px] text-neutral-500">{cap.id}</div>
                        </td>
                        <td className="px-2.5 py-1.5 text-neutral-700 dark:text-neutral-300">
                          {cap.apiRoute ? `${cap.apiRoute.method} ${cap.apiRoute.path}` : '—'}
                        </td>
                        <td className="px-2.5 py-1.5 text-neutral-600 dark:text-neutral-400">{cap.requiredPermission}</td>
                        <td className="px-2.5 py-1.5 whitespace-nowrap">
                          <span
                            className={`px-1.5 py-0.5 text-[10px] rounded border ${
                              cap.parityState === 'FULL_PARITY'
                                ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400 border-neutral-200 dark:border-neutral-700'
                            }`}
                          >
                            {cap.parityState}
                          </span>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
