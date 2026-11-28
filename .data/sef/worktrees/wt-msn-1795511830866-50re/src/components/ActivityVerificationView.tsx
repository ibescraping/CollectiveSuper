import React, { useState } from 'react';
import { OverviewPayload, apiAuthFetch } from '../utils/workspaceApi';
import { RuntimeStatus } from './RuntimeStatus';
import {
  Activity,
  Key,
  Database,
  ShieldCheck,
  Radio,
  Server,
  Lock,
  Send,
  RefreshCw,
  Plug
} from 'lucide-react';

interface ActivityVerificationViewProps {
  isAuthenticated: boolean;
  onFocusAuth: () => void;
  overview: OverviewPayload | null;
  onRefreshOverview: () => Promise<void>;
}

export const ActivityVerificationView: React.FC<ActivityVerificationViewProps> = ({
  isAuthenticated,
  onFocusAuth,
  overview,
  onRefreshOverview
}) => {
  const [subTab, setSubTab] = useState<'traces' | 'big5' | 'keys' | 'integrations' | 'runtime'>('traces');
  const [traceFilter, setTraceFilter] = useState('');
  const [traceStatusFilter, setTraceStatusFilter] = useState<'ALL' | 'OK' | 'ERROR'>('ALL');
  const [feedback, setFeedback] = useState<string | null>(null);

  const traces = overview?.traces || [];
  const messages = overview?.recentMessages || [];
  const identities = overview?.identities || [];
  const integrations = overview?.integrations || [];
  const persistence = overview?.persistenceStatus;

  const filteredTraces = traces.filter(t => {
    if (traceStatusFilter !== 'ALL' && t.status !== traceStatusFilter) return false;
    if (!traceFilter.trim()) return true;
    const q = traceFilter.toLowerCase();
    return (
      t.name.toLowerCase().includes(q) ||
      t.attribution.agent.toLowerCase().includes(q) ||
      t.attribution.mission.toLowerCase().includes(q)
    );
  });

  const handleBackupDb = async () => {
    const res = await apiAuthFetch('/api/sef/persistence/backup', { method: 'POST' });
    const data = await res.json();
    if (res.ok && data.ok) {
      setFeedback(`Transactional SQLite VACUUM INTO snapshot written: ${data.path} (${data.bytes} bytes).`);
    }
  };

  const handleSendZeroTokenPing = async () => {
    const res = await apiAuthFetch('/api/sef/big5/messages/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recipientId: 'machine:control-plane',
        messageType: 'HEARTBEAT',
        capabilityAuthorization: '*',
        payload: { check: 'zero-token-big5-heartbeat', ts: new Date().toISOString() }
      })
    });
    const data = await res.json();
    if (res.ok) {
      setFeedback(`Dispatched signed Ed25519 BIG5 envelope ${data.record?.messageId} (llmTokensUsed: 0).`);
      await onRefreshOverview();
    } else {
      setFeedback(`BIG5 dispatch failed: ${data.error}`);
    }
  };

  const handleRotateKey = async (id: string) => {
    const res = await apiAuthFetch(`/api/sef/big5/identities/${encodeURIComponent(id)}/rotate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Operator Activity & Verification rotation' })
    });
    const data = await res.json();
    if (res.ok) {
      setFeedback(`Rotated Ed25519 key for ${id}: retired ${data.retiredKeyId} -> ${data.identity.keyId}`);
      await onRefreshOverview();
    }
  };

  const handleIntegrationAction = async (id: string, action: 'TRUST' | 'REVOKE') => {
    const res = await apiAuthFetch(`/api/sef/integrations/${encodeURIComponent(id)}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action })
    });
    if (res.ok) {
      setFeedback(`Integration ${id}: ${action} applied.`);
      await onRefreshOverview();
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 dark:border-neutral-800">
        <div className="flex flex-wrap items-center gap-1 text-xs">
          {[
            { id: 'traces', label: `OTel Security Traces (${traces.length})`, icon: <Activity className="w-3.5 h-3.5" /> },
            { id: 'big5', label: `BIG5 Bus (${messages.length})`, icon: <Radio className="w-3.5 h-3.5" /> },
            { id: 'keys', label: `Ed25519 Keys & WAL (${identities.length})`, icon: <Key className="w-3.5 h-3.5" /> },
            { id: 'integrations', label: `Integrations (${integrations.length})`, icon: <Plug className="w-3.5 h-3.5" /> },
            { id: 'runtime', label: 'Host & Kernel Runtime', icon: <Server className="w-3.5 h-3.5" /> }
          ].map(t => (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id as any)}
              className={`flex items-center gap-1.5 px-3 py-2.5 border-b-2 font-medium transition-colors ${
                subTab === t.id
                  ? 'border-neutral-900 dark:border-neutral-100 text-neutral-900 dark:text-white font-semibold'
                  : 'border-transparent text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        {isAuthenticated && (
          <button
            onClick={onRefreshOverview}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 mb-1 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Refresh</span>
          </button>
        )}
      </div>

      {feedback && (
        <div className="px-4 py-2.5 bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg text-xs font-mono">
          {feedback}
        </div>
      )}

      {!isAuthenticated && subTab !== 'runtime' ? (
        <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-8 text-center space-y-4">
          <Lock className="w-7 h-7 text-amber-600 mx-auto" />
          <div className="text-sm font-semibold">Sign In Required for Control-Plane Audit Trails &amp; Keys</div>
          <button
            onClick={onFocusAuth}
            className="px-4 py-2 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md"
          >
            Operator Sign-In
          </button>
        </div>
      ) : (
        <>
          {subTab === 'traces' && (
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={traceFilter}
                  onChange={e => setTraceFilter(e.target.value)}
                  placeholder="Filter OTel traces by span name, agent, or mission..."
                  className="flex-1 px-3 py-2 text-xs bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-md"
                />
                <div className="flex items-center gap-1 p-0.5 bg-neutral-100 dark:bg-neutral-800 rounded-md text-xs">
                  {(['ALL', 'OK', 'ERROR'] as const).map(st => (
                    <button
                      key={st}
                      onClick={() => setTraceStatusFilter(st)}
                      className={`px-3 py-1.5 rounded ${
                        traceStatusFilter === st
                          ? 'bg-white dark:bg-neutral-900 font-semibold text-neutral-900 dark:text-white'
                          : 'text-neutral-500'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg divide-y divide-neutral-200 dark:divide-neutral-800 max-h-[540px] overflow-y-auto">
                {filteredTraces.length === 0 ? (
                  <div className="p-8 text-center text-xs text-neutral-500">No matching trace events.</div>
                ) : (
                  filteredTraces.map(ev => (
                    <div key={ev.spanId} className="p-3 space-y-1 text-xs font-mono">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-neutral-900 dark:text-neutral-100">
                          {ev.name}
                        </span>
                        <span className={ev.status === 'ERROR' ? 'text-rose-600 font-semibold' : 'text-emerald-600'}>
                          {ev.status} · {new Date(ev.timestamp).toLocaleTimeString()}
                        </span>
                      </div>
                      <div className="text-[11px] text-neutral-500">
                        operator={ev.attribution.operator} · agent={ev.attribution.agent} · mission={ev.attribution.mission} · grant={ev.attribution.permissionGrant}
                      </div>
                      {ev.redactedFields.length > 0 && (
                        <div className="text-[10px] text-amber-600">
                          Secret redaction applied: {ev.redactedFields.join(', ')}
                        </div>
                      )}
                      {Object.keys(ev.attributes).length > 0 && (
                        <div className="text-[10px] text-neutral-600 dark:text-neutral-400 break-all">
                          {JSON.stringify(ev.attributes)}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {subTab === 'big5' && (
            <div className="space-y-3">
              <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 flex items-center justify-between text-xs">
                <div>
                  <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                    BIG5 Ed25519 Signed Coordination Bus (0 LLM Tokens)
                  </div>
                  <div className="text-neutral-500 text-[11px]">
                    Authenticated replay-protected envelopes in SQLite inbox/outbox/dead-letter queues.
                  </div>
                </div>
                <button
                  onClick={handleSendZeroTokenPing}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Dispatch Zero-Token Ping</span>
                </button>
              </div>

              <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg divide-y divide-neutral-200 dark:divide-neutral-800 max-h-[480px] overflow-y-auto text-xs font-mono">
                {messages.length === 0 ? (
                  <div className="p-8 text-center text-neutral-500 font-sans">No BIG5 messages recorded yet.</div>
                ) : (
                  messages.map(m => (
                    <div key={m.messageId} className="p-3 space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold">
                          [{m.box.toUpperCase()}] {m.envelope.messageType} · {m.envelope.senderId} → {m.envelope.recipientId}
                        </span>
                        <span className={m.verified ? 'text-emerald-600' : 'text-rose-600'}>
                          seq={m.envelope.sequence} · {m.verified ? 'VERIFIED' : 'REJECTED'} · llmTokens=0
                        </span>
                      </div>
                      <div className="text-[11px] text-neutral-500 break-all">
                        keyId={m.envelope.keyId} · payload={JSON.stringify(m.envelope.payload)}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {subTab === 'keys' && (
            <div className="space-y-4">
              {persistence && (
                <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                  <div className="space-y-1">
                    <div className="font-semibold text-neutral-900 dark:text-neutral-100 flex items-center gap-1.5">
                      <Database className="w-4 h-4" />
                      <span>SQLite WAL Persistence &amp; AES-256-GCM Keyring</span>
                    </div>
                    <div className="font-mono text-[11px] text-neutral-500">
                      mode={persistence.walMode} · schema=v{persistence.schemaVersion} · encryption={persistence.privateKeyEncryption} · {persistence.dbPath}
                    </div>
                    {persistence.multiInstanceBlocker && (
                      <div className="text-[11px] text-amber-700 dark:text-amber-400">
                        {persistence.multiInstanceBlocker}
                      </div>
                    )}
                  </div>
                  <button
                    onClick={handleBackupDb}
                    className="px-3 py-1.5 font-semibold border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 shrink-0"
                  >
                    Snapshot DB (VACUUM INTO)
                  </button>
                </div>
              )}

              <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-x-auto">
                <table className="w-full text-left text-xs font-mono">
                  <thead className="bg-neutral-50 dark:bg-neutral-800/60 border-b border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400">
                    <tr>
                      <th className="p-2.5">Identity ID</th>
                      <th className="p-2.5">Kind</th>
                      <th className="p-2.5">Active Key</th>
                      <th className="p-2.5">Status</th>
                      <th className="p-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                    {identities.slice(0, 40).map(id => (
                      <tr key={id.id}>
                        <td className="p-2.5 text-neutral-900 dark:text-neutral-100">{id.id}</td>
                        <td className="p-2.5">{id.kind}</td>
                        <td className="p-2.5 text-neutral-500">{id.keyId}</td>
                        <td className="p-2.5">
                          <span className={id.revoked ? 'text-rose-600 font-semibold' : 'text-emerald-600'}>
                            {id.revoked ? 'REVOKED' : 'ACTIVE'}
                          </span>
                        </td>
                        <td className="p-2.5 text-right">
                          {!id.revoked && (
                            <button
                              onClick={() => handleRotateKey(id.id)}
                              className="px-2 py-1 text-[10px] border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800"
                            >
                              Rotate Key
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {subTab === 'integrations' && (
            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg divide-y divide-neutral-200 dark:divide-neutral-800 text-xs">
              {integrations.length === 0 ? (
                <div className="p-8 text-center text-neutral-500">
                  No external MCP/A2A/webhook integrations registered. External endpoints default to untrusted and are SSRF-validated.
                </div>
              ) : (
                integrations.map(intg => (
                  <div key={intg.integrationId} className="p-4 flex items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                        {intg.name} <span className="font-mono text-neutral-500">({intg.kind})</span>
                      </div>
                      <div className="font-mono text-[11px] text-neutral-500">{intg.endpoint}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={intg.revoked ? 'text-rose-600 font-mono' : intg.trusted ? 'text-emerald-600 font-mono' : 'text-amber-600 font-mono'}>
                        {intg.revoked ? 'REVOKED' : intg.trusted ? 'TRUSTED' : 'UNTRUSTED'}
                      </span>
                      {!intg.revoked && !intg.trusted && (
                        <button
                          onClick={() => handleIntegrationAction(intg.integrationId, 'TRUST')}
                          className="px-2 py-1 border border-neutral-300 dark:border-neutral-700 rounded"
                        >
                          Trust
                        </button>
                      )}
                      {!intg.revoked && (
                        <button
                          onClick={() => handleIntegrationAction(intg.integrationId, 'REVOKE')}
                          className="px-2 py-1 text-rose-600 border border-rose-300 dark:border-rose-800 rounded"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {subTab === 'runtime' && <RuntimeStatus />}
        </>
      )}
    </div>
  );
};
