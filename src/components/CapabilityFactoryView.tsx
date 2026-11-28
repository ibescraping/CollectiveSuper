import React, { useState, useEffect, useCallback } from 'react';
import { apiAuthFetch } from '../utils/workspaceApi';
import {
  Wrench,
  Plus,
  RefreshCw,
  Lock,
  CheckCircle2,
  XCircle,
  Play,
  ShieldCheck,
  Search,
  Activity,
  Layers,
  ArrowRight
} from 'lucide-react';

interface CapabilityFactoryViewProps {
  isAuthenticated: boolean;
  onFocusAuth: () => void;
}

interface CapabilityRequestClient {
  requestId: string;
  title: string;
  objective: string;
  reason: string;
  source: string;
  priority: string;
  status: string;
  createdAt: string;
}

interface CapabilitySpecClient {
  specId: string;
  requestId: string;
  purpose: string;
  inputs: string[];
  outputs: string[];
  permissions: string[];
  dependencies: string[];
  lifecycleState: string;
  createdAt: string;
}

interface EvidenceClient {
  evidenceId: string;
  seq: number;
  capabilityId: string;
  action: string;
  actor: string;
  timestamp: string;
  details: any;
}

export default function CapabilityFactoryView({ isAuthenticated, onFocusAuth }: CapabilityFactoryViewProps) {
  const [requests, setRequests] = useState<CapabilityRequestClient[]>([]);
  const [specs, setSpecs] = useState<CapabilitySpecClient[]>([]);
  const [evidence, setEvidence] = useState<EvidenceClient[]>([]);
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // New Request Form
  const [newTitle, setNewTitle] = useState('');
  const [newObjective, setNewObjective] = useState('');
  const [newReason, setNewReason] = useState('');
  const [newPriority, setNewPriority] = useState('medium');

  // New Spec Form
  const [selectedReqId, setSelectedReqId] = useState('');
  const [newPurpose, setNewPurpose] = useState('');
  const [newInputs, setNewInputs] = useState('query, limit');
  const [newOutputs, setNewOutputs] = useState('items, total');

  const loadData = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoading(true);
    try {
      const [reqRes, specRes, evRes] = await Promise.all([
        apiAuthFetch('/api/sef/capability-factory/requests'),
        apiAuthFetch('/api/sef/capability-factory/specs'),
        apiAuthFetch('/api/sef/capability-factory/evidence')
      ]);

      if (reqRes.ok) {
        const json = await reqRes.json();
        setRequests(json.requests || []);
      }
      if (specRes.ok) {
        const json = await specRes.json();
        setSpecs(json.specs || []);
      }
      if (evRes.ok) {
        const json = await evRes.json();
        setEvidence(json.evidence || []);
      }
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  if (!isAuthenticated) {
    return (
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-8 text-center space-y-4">
        <Lock className="w-7 h-7 text-amber-600 mx-auto" />
        <div className="text-sm font-semibold">Operator Sign-In Required for Capability Factory &amp; Tool Builder</div>
        <button
          onClick={onFocusAuth}
          className="px-4 py-2 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md"
        >
          Operator Sign-In
        </button>
      </div>
    );
  }

  const handleCreateRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newObjective.trim()) return;
    setFeedback(null);
    const res = await apiAuthFetch('/api/sef/capability-factory/requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: newTitle.trim(),
        objective: newObjective.trim(),
        reason: newReason.trim() || 'Factory request',
        priority: newPriority,
        source: 'operator-ui'
      })
    });
    const json = await res.json();
    if (res.ok && json.ok) {
      setFeedback(`Created capability request: ${json.request.requestId}`);
      setNewTitle('');
      setNewObjective('');
      setNewReason('');
      await loadData();
    } else {
      setFeedback(`Error: ${json.error || 'Failed to create request'}`);
    }
  };

  const handleCreateSpec = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedReqId || !newPurpose.trim()) return;
    setFeedback(null);
    const res = await apiAuthFetch('/api/sef/capability-factory/specs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestId: selectedReqId,
        purpose: newPurpose.trim(),
        inputs: newInputs.split(',').map(s => s.trim()).filter(Boolean),
        outputs: newOutputs.split(',').map(s => s.trim()).filter(Boolean),
        permissions: ['public:discovery'],
        dependencies: [],
        requiredTools: ['compiler', 'validator'],
        registrationRequirements: { targetRegistry: 'ui-capabilities' }
      })
    });
    const json = await res.json();
    if (res.ok && json.ok) {
      setFeedback(`Created capability spec: ${json.spec.specId}`);
      setNewPurpose('');
      await loadData();
    } else {
      setFeedback(`Error: ${json.error || 'Failed to create spec'}`);
    }
  };

  const handleValidate = async (specId: string) => {
    setFeedback(`Running validation for ${specId}...`);
    const res = await apiAuthFetch(`/api/sef/capability-factory/specs/${specId}/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    const json = await res.json();
    if (res.ok && json.passed) {
      setFeedback(`Validation PASSED for ${specId}! Spec promoted to 'approved'.`);
      await loadData();
    } else {
      setFeedback(`Validation FAILED for ${specId}: ${json.error || 'Checks did not pass'}`);
      await loadData();
    }
  };

  const handlePromote = async (specId: string) => {
    setFeedback(`Promoting and registering ${specId}...`);
    const res = await apiAuthFetch(`/api/sef/capability-factory/specs/${specId}/promote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    const json = await res.json();
    if (res.ok && json.ok) {
      setFeedback(`Successfully promoted and registered capability ID: ${json.capabilityId}`);
      await loadData();
    } else {
      setFeedback(`Promotion failed: ${json.error || 'Not approved or error'}`);
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await apiAuthFetch(`/api/sef/capability-factory/registry/search?q=${encodeURIComponent(searchQuery)}`);
    const json = await res.json();
    if (res.ok) {
      setSearchResults(json.capabilities || []);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
            <Wrench className="w-4 h-4 text-sky-600" />
            <span>Capability Factory &amp; Tool Builder</span>
          </h2>
          <p className="text-xs text-neutral-500 mt-0.5">
            Discover missing platform capabilities, define strongly-typed specifications, run automated validation checks, promote into the unified registry, and track auditable lifecycle evidence.
          </p>
        </div>
        <button
          onClick={loadData}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {feedback && (
        <div className="px-4 py-2.5 bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg text-xs font-mono">
          {feedback}
        </div>
      )}

      {/* Grid: Create Request & Create Spec */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Create Request Form */}
        <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-4">
          <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-700 dark:text-neutral-300 flex items-center gap-1.5">
            <Plus className="w-3.5 h-3.5 text-emerald-600" />
            <span>Submit Capability Request</span>
          </h3>
          <form onSubmit={handleCreateRequest} className="space-y-3">
            <div>
              <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">Title</label>
              <input
                type="text"
                value={newTitle}
                onChange={e => setNewTitle(e.target.value)}
                placeholder="e.g. Real-time Log Streaming Exporter"
                className="w-full px-3 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">Objective</label>
              <textarea
                value={newObjective}
                onChange={e => setNewObjective(e.target.value)}
                placeholder="Describe what the capability must achieve..."
                rows={2}
                className="w-full px-3 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">Reason / Context</label>
                <input
                  type="text"
                  value={newReason}
                  onChange={e => setNewReason(e.target.value)}
                  placeholder="e.g. Observability gap"
                  className="w-full px-3 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">Priority</label>
                <select
                  value={newPriority}
                  onChange={e => setNewPriority(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </select>
              </div>
            </div>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md hover:opacity-90"
            >
              Create Request
            </button>
          </form>
        </div>

        {/* Create Spec Form */}
        <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-4">
          <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-700 dark:text-neutral-300 flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-sky-600" />
            <span>Define Capability Specification</span>
          </h3>
          <form onSubmit={handleCreateSpec} className="space-y-3">
            <div>
              <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">Target Request</label>
              <select
                value={selectedReqId}
                onChange={e => setSelectedReqId(e.target.value)}
                className="w-full px-3 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md"
              >
                <option value="">-- Select Capability Request --</option>
                {requests.map(r => (
                  <option key={r.requestId} value={r.requestId}>
                    {r.requestId} : {r.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">Purpose / Capability Name</label>
              <input
                type="text"
                value={newPurpose}
                onChange={e => setNewPurpose(e.target.value)}
                placeholder="e.g. Export Audit Logs"
                className="w-full px-3 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">Inputs (comma sep)</label>
                <input
                  type="text"
                  value={newInputs}
                  onChange={e => setNewInputs(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">Outputs (comma sep)</label>
                <input
                  type="text"
                  value={newOutputs}
                  onChange={e => setNewOutputs(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md font-mono"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={!selectedReqId}
              className="px-4 py-2 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md hover:opacity-90 disabled:opacity-40"
            >
              Build Specification
            </button>
          </form>
        </div>
      </div>

      {/* Requests & Specs Table */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Requests List */}
        <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-700 dark:text-neutral-300">
            Capability Requests ({requests.length})
          </h3>
          <div className="space-y-2 max-h-72 overflow-y-auto font-mono text-xs">
            {requests.length === 0 ? (
              <div className="text-neutral-500 text-center py-4 font-sans">No capability requests submitted.</div>
            ) : (
              requests.map(r => (
                <div key={r.requestId} className="p-2.5 bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-700 rounded space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-neutral-900 dark:text-neutral-100">{r.title}</span>
                    <span className="px-1.5 py-0.5 text-[10px] bg-neutral-200 dark:bg-neutral-700 rounded">{r.status}</span>
                  </div>
                  <div className="text-[11px] text-neutral-600 dark:text-neutral-400 font-sans">{r.objective}</div>
                  <div className="text-[10px] text-neutral-500 flex items-center justify-between">
                    <span>ID: {r.requestId}</span>
                    <span className="uppercase text-amber-600 font-bold">{r.priority}</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Specs List & Lifecycle Pipeline */}
        <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-700 dark:text-neutral-300">
            Capability Specifications &amp; Build Queue ({specs.length})
          </h3>
          <div className="space-y-2 max-h-72 overflow-y-auto font-mono text-xs">
            {specs.length === 0 ? (
              <div className="text-neutral-500 text-center py-4 font-sans">No capability specifications built yet.</div>
            ) : (
              specs.map(s => (
                <div key={s.specId} className="p-2.5 bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-700 rounded space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-neutral-900 dark:text-neutral-100">{s.purpose}</span>
                    <span
                      className={`px-1.5 py-0.5 text-[10px] font-bold rounded ${
                        s.lifecycleState === 'active'
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                          : s.lifecycleState === 'approved'
                            ? 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300'
                            : s.lifecycleState === 'failed'
                              ? 'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300'
                              : 'bg-neutral-200 dark:bg-neutral-700'
                      }`}
                    >
                      {s.lifecycleState}
                    </span>
                  </div>
                  <div className="text-[10px] text-neutral-500">
                    ID: {s.specId} | Request: {s.requestId}
                  </div>
                  <div className="flex items-center gap-2 pt-1 border-t border-neutral-200 dark:border-neutral-700">
                    <button
                      onClick={() => handleValidate(s.specId)}
                      className="px-2 py-1 text-[11px] font-semibold bg-neutral-200 dark:bg-neutral-700 rounded hover:opacity-80"
                    >
                      Validate
                    </button>
                    {s.lifecycleState === 'approved' && (
                      <button
                        onClick={() => handlePromote(s.specId)}
                        className="px-2 py-1 text-[11px] font-semibold bg-emerald-600 text-white rounded hover:opacity-90"
                      >
                        Promote &amp; Register
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Discovery & Search Registry */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-4">
        <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-700 dark:text-neutral-300 flex items-center gap-1.5">
          <Search className="w-3.5 h-3.5 text-sky-600" />
          <span>Unified Capability Discovery &amp; Search</span>
        </h3>
        <form onSubmit={handleSearch} className="flex gap-2">
          <input
            type="text"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Search capabilities by name, description, or ID..."
            className="flex-1 px-3 py-1.5 text-xs font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md"
          />
          <button
            type="submit"
            className="px-4 py-1.5 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md hover:opacity-90"
          >
            Search
          </button>
        </form>
        {searchResults.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
            {searchResults.map((c: any) => (
              <div key={c.id} className="p-3 bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200 dark:border-neutral-700 rounded space-y-1 font-mono text-xs">
                <div className="flex items-center justify-between font-bold">
                  <span>{c.name}</span>
                  <span className="text-[10px] bg-neutral-200 dark:bg-neutral-700 px-1.5 py-0.5 rounded">{c.kind}</span>
                </div>
                <div className="text-[11px] text-neutral-600 dark:text-neutral-400 font-sans">{c.description}</div>
                <div className="text-[10px] text-neutral-500">ID: {c.id} | Area: {c.area}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Evidence Trail Ledger */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3">
        <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-700 dark:text-neutral-300 flex items-center gap-1.5">
          <Activity className="w-3.5 h-3.5 text-emerald-600" />
          <span>Capability Factory Evidence Trail Ledger ({evidence.length})</span>
        </h3>
        <div className="overflow-x-auto max-h-60 overflow-y-auto">
          <table className="w-full text-left text-xs font-mono">
            <thead className="bg-neutral-50 dark:bg-neutral-800/70 text-[10px] uppercase tracking-wider text-neutral-500 sticky top-0">
              <tr>
                <th className="px-3 py-2">Seq</th>
                <th className="px-3 py-2">Timestamp</th>
                <th className="px-3 py-2">Capability ID</th>
                <th className="px-3 py-2">Action</th>
                <th className="px-3 py-2">Actor</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800 text-[11px]">
              {evidence.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3 py-4 text-center text-neutral-500 font-sans">
                    No evidence recorded yet.
                  </td>
                </tr>
              ) : (
                evidence.map(ev => (
                  <tr key={ev.evidenceId}>
                    <td className="px-3 py-2 tabular-nums">#{ev.seq}</td>
                    <td className="px-3 py-2 text-neutral-500">{new Date(ev.timestamp).toLocaleTimeString()}</td>
                    <td className="px-3 py-2 font-bold">{ev.capabilityId}</td>
                    <td className="px-3 py-2 text-sky-600 dark:text-sky-400">{ev.action}</td>
                    <td className="px-3 py-2 text-neutral-500">{ev.actor}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
