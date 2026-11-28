import React, { useState, useEffect, useCallback } from 'react';
import {
  Shield,
  ShieldCheck,
  Lock,
  RefreshCw,
  Clock,
  FileCode2,
  ArrowRight,
  CheckCircle2,
  Sparkles
} from 'lucide-react';
import {
  BlueTeamStatusClient,
  WorkspaceTab,
  apiAuthFetch
} from '../utils/workspaceApi';

interface BlueTeamViewProps {
  isAuthenticated: boolean;
  onFocusAuth: () => void;
  onNavigateTab: (tab: WorkspaceTab) => void;
}

interface ProvenanceAttestationItem {
  attestationId: string;
  createdAt: string;
  subjectName: string;
  subjectSha256: string;
  keyId: string;
  signerId: string;
  decodedStatement: any;
}

export const BlueTeamView: React.FC<BlueTeamViewProps> = ({
  isAuthenticated,
  onFocusAuth,
  onNavigateTab
}) => {
  const [status, setStatus] = useState<BlueTeamStatusClient | null>(null);
  const [attestations, setAttestations] = useState<ProvenanceAttestationItem[]>([]);
  const [verifyResults, setVerifyResults] = useState<Record<string, { valid: boolean; code: string; error?: string }>>({});
  const [loading, setLoading] = useState(false);
  const [hardening, setHardening] = useState(false);
  const [hardenMessage, setHardenMessage] = useState<string | null>(null);

  const loadBlueTeam = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoading(true);
    try {
      const [btRes, provRes] = await Promise.all([
        apiAuthFetch('/api/sef/blue-team/status'),
        apiAuthFetch('/api/sef/provenance')
      ]);
      if (btRes.ok) setStatus(await btRes.json());
      if (provRes.ok) setAttestations(await provRes.json());
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    loadBlueTeam();
  }, [loadBlueTeam]);

  const handleVerifyAttestation = async (attestationId: string) => {
    const res = await apiAuthFetch('/api/sef/provenance/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ attestationId })
    });
    if (res.ok) {
      const data = await res.json();
      setVerifyResults(prev => ({ ...prev, [attestationId]: data }));
    }
  };

  const handleHarden = async () => {
    setHardening(true);
    setHardenMessage(null);
    try {
      const res = await apiAuthFetch('/api/sef/blue-team/harden', { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        setHardenMessage(data.message || 'Hardening attested successfully.');
        loadBlueTeam();
      } else {
        setHardenMessage('Hardening request failed.');
      }
    } finally {
      setHardening(false);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-8 text-center space-y-4">
        <Lock className="w-7 h-7 text-sky-600 mx-auto" />
        <div className="text-sm font-semibold">Operator Authentication Required for Blue Team Console</div>
        <button
          onClick={onFocusAuth}
          className="px-4 py-2 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md"
        >
          Operator Sign-In
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Staging Banner */}
      <div className="bg-white dark:bg-neutral-900 border border-sky-200 dark:border-sky-900/60 rounded-lg p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-bold text-neutral-900 dark:text-neutral-100">
            <Shield className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            <span>Blue Team — Defensive Countermeasure &amp; Hardening Staging</span>
            <span className="px-2 py-0.5 text-[10px] font-mono font-semibold bg-sky-100 dark:bg-sky-950/70 text-sky-800 dark:text-sky-300 border border-sky-300 dark:border-sky-800 rounded">
              {status?.phase || 'STAGED_AWAITING_ACTIVATION'}
            </span>
          </div>
          <p className="text-xs text-neutral-600 dark:text-neutral-400">
            {status?.directive || 'Red Team discovery is active first; Blue Team defensive hardening capabilities are queued here directly from verified Red Team findings.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            onClick={handleHarden}
            disabled={hardening}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-md disabled:opacity-50"
          >
            <ShieldCheck className={`w-3.5 h-3.5 ${hardening ? 'animate-spin' : ''}`} />
            <span>{hardening ? 'Hardening...' : 'Apply Defensive Hardening'}</span>
          </button>
          <button
            onClick={loadBlueTeam}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Sync Red Team Queue</span>
          </button>
          <button
            onClick={() => onNavigateTab('red-team')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md"
          >
            <span>Inspect Red Team Findings</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {hardenMessage && (
        <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-lg p-3 text-xs font-mono text-emerald-800 dark:text-emerald-300 flex items-center justify-between">
          <span>{hardenMessage}</span>
          <button onClick={() => setHardenMessage(null)} className="text-emerald-700 hover:underline">Dismiss</button>
        </div>
      )}

      {/* Pending Defensive Capabilities Linked from Red Team */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 flex items-center justify-between text-xs font-semibold">
          <div className="flex items-center gap-2">
            <Clock className="w-3.5 h-3.5 text-sky-600" />
            <span>Queued Blue Team Capabilities ({status?.pendingCapabilities.length || 0} Pending From Red Team Audit)</span>
          </div>
          {status && <span className="font-mono text-[11px] text-neutral-500">Audit {status.redTeamAuditId}</span>}
        </div>

        <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
          {!status || status.pendingCapabilities.length === 0 ? (
            <div className="p-6 text-center text-xs text-neutral-500">
              No pending Blue Team capabilities queued yet.
            </div>
          ) : (
            status.pendingCapabilities.map(cap => (
              <div key={cap.capabilityId} className="p-4 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold text-neutral-900 dark:text-neutral-100">
                    <span className="font-mono px-1.5 py-0.5 text-[10px] bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 rounded">
                      {cap.capabilityId} · {cap.priority}
                    </span>
                    <span>{cap.capabilityName}</span>
                  </div>
                  <span className="font-mono text-[11px] text-rose-700 dark:text-rose-400">
                    {cap.controlDomain ? `${cap.controlDomain} · ` : ''}
                    {cap.targetLayer ? `${cap.targetLayer} · ` : ''}Linked Finding: {cap.findingId} ({cap.severity})
                  </span>
                </div>

                <div className="text-[11px] font-mono text-neutral-500 flex items-center gap-1.5">
                  <FileCode2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Targets: {cap.targetFiles.join(', ')}</span>
                </div>

                <ul className="list-disc pl-5 space-y-1 text-neutral-600 dark:text-neutral-400">
                  {cap.requiredInvariants.map((inv, idx) => (
                    <li key={idx}>{inv}</li>
                  ))}
                </ul>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] font-mono text-neutral-500 truncate">
                    Oracle: {cap.acceptanceTestOracle}
                  </span>
                  <button
                    onClick={() => onNavigateTab('ai-developer')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 shrink-0"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>AI Developer</span>
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Existing Active Controls & Live SLSA v1.0 DSSE Verifier */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3 text-xs">
          <div className="font-semibold flex items-center gap-1.5 text-neutral-900 dark:text-neutral-100">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            <span>Active Control-Plane Security Baselines</span>
          </div>
          <ul className="space-y-2 text-neutral-700 dark:text-neutral-300">
            {(status?.activeBaselines || []).map((b, i) => (
              <li key={i} className="flex items-start gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                <span>{b}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3 text-xs">
          <div className="font-semibold flex items-center justify-between text-neutral-900 dark:text-neutral-100">
            <span>SLSA v1.0 + in-toto v1 DSSE Provenance Attestations ({attestations.length})</span>
          </div>
          {attestations.length === 0 ? (
            <div className="text-neutral-500">
              Run workspace verification (`tsc` / `build` / tests) inside AI Developer to generate cryptographically signed Ed25519 DSSE provenance envelopes.
            </div>
          ) : (
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {attestations.slice(0, 10).map(att => {
                const vRes = verifyResults[att.attestationId];
                return (
                  <div
                    key={att.attestationId}
                    className="p-2.5 bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200 dark:border-neutral-700 rounded space-y-1 font-mono text-[11px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold truncate">{att.subjectName}</span>
                      <button
                        onClick={() => handleVerifyAttestation(att.attestationId)}
                        className="px-2 py-0.5 text-[10px] border border-neutral-300 dark:border-neutral-600 rounded hover:bg-neutral-200 dark:hover:bg-neutral-700 shrink-0"
                      >
                        Verify Ed25519 DSSE
                      </button>
                    </div>
                    <div className="text-neutral-500 truncate">
                      key={att.keyId} · sha256={att.subjectSha256.slice(0, 20)}...
                    </div>
                    {vRes && (
                      <div className={vRes.valid ? 'text-emerald-600 font-semibold' : 'text-rose-600 font-semibold'}>
                        {vRes.valid ? `VERIFIED (${vRes.code})` : `FAILED: ${vRes.code}`}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
