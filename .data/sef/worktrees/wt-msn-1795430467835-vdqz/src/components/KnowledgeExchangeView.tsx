import React, { useState } from 'react';
import { KnowledgePackage } from '../server/sef/types';
import { apiAuthFetch } from '../utils/workspaceApi';
import { BookOpen, ShieldCheck, Plus, Lock, CheckCircle2, AlertTriangle } from 'lucide-react';

interface KnowledgeExchangeViewProps {
  isAuthenticated: boolean;
  onFocusAuth: () => void;
  packages: KnowledgePackage[];
  onRefreshOverview: () => Promise<void>;
}

export const KnowledgeExchangeView: React.FC<KnowledgeExchangeViewProps> = ({
  isAuthenticated,
  onFocusAuth,
  packages,
  onRefreshOverview
}) => {
  const [title, setTitle] = useState('');
  const [version, setVersion] = useState('1.0.0');
  const [provenance, setProvenance] = useState('operator-verified-build');
  const [sourceRefs, setSourceRefs] = useState('src/server/sef/big5.ts');
  const [license, setLicense] = useState('Apache-2.0');
  const [testEvidence, setTestEvidence] = useState('npm test passed');
  const [repro, setRepro] = useState('Execute npx tsx test/sef-acceptance.ts');
  const [qualityScore, setQualityScore] = useState('92');

  const [verifiedArtifact, setVerifiedArtifact] = useState<{ packageId: string; ok: boolean; detail: string; bytes?: string } | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  if (!isAuthenticated) {
    return (
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-8 text-center space-y-4">
        <Lock className="w-7 h-7 text-amber-600 mx-auto" />
        <div className="text-sm font-semibold">Sign In Required to Access Verified Knowledge Exchange</div>
        <button
          onClick={onFocusAuth}
          className="px-4 py-2 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md"
        >
          Operator Sign-In
        </button>
      </div>
    );
  }

  const handleVerifyArtifact = async (packageId: string) => {
    setVerifiedArtifact(null);
    const res = await apiAuthFetch(`/api/sef/knowledge/${encodeURIComponent(packageId)}`);
    const data = await res.json();
    if (res.ok && data.ok) {
      setVerifiedArtifact({
        packageId,
        ok: true,
        detail: `Disk artifact SHA-256 verified (${data.package.contentSha256})`,
        bytes: data.verifiedBytes
      });
    } else {
      setVerifiedArtifact({
        packageId,
        ok: false,
        detail: `${data.code || 'INTEGRITY_ERROR'}: ${data.error}`
      });
    }
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setFeedback(null);
    const res = await apiAuthFetch('/api/sef/knowledge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: title.trim(),
        version: version.trim(),
        provenance: provenance.trim(),
        sourceReferences: sourceRefs.split(',').map(s => s.trim()).filter(Boolean),
        authoringRuntime: 'super-collective-control-plane',
        license,
        testEvidence: testEvidence.trim(),
        reproducibilityInstructions: repro.trim(),
        securityReviewStatus: 'PASSED',
        compatibility: ['node>=20'],
        qualityScore: Number(qualityScore) || 90
      })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      setFeedback({
        kind: 'error',
        text: `${data.code || 'PUBLISH_REJECTED'}: ${(data.errors || [data.error]).join(' ')}`
      });
    } else {
      setTitle('');
      setFeedback({
        kind: 'ok',
        text: `Published verified package ${data.package.packageId} (SHA-256 ${data.package.contentSha256.slice(0, 16)}...)`
      });
      await onRefreshOverview();
    }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4">
        <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
          <BookOpen className="w-4 h-4" />
          <span>Verified Engineering Knowledge Exchange</span>
        </h2>
        <p className="text-xs text-neutral-500 mt-0.5">
          Every package independently validates workspace file existence, live file SHA-256 hashes, cleared SPDX license allowlist, provenance, security review, and disk artifact integrity.
        </p>
      </div>

      {feedback && (
        <div
          className={`px-4 py-2.5 rounded-lg border text-xs ${
            feedback.kind === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {verifiedArtifact && (
        <div
          className={`p-4 rounded-lg border text-xs space-y-2 ${
            verifiedArtifact.ok
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2 font-semibold">
            {verifiedArtifact.ok ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
            <span>{verifiedArtifact.packageId}: {verifiedArtifact.detail}</span>
          </div>
          {verifiedArtifact.bytes && (
            <pre className="p-3 bg-neutral-950 text-neutral-200 font-mono text-[11px] rounded max-h-48 overflow-auto">
              {verifiedArtifact.bytes}
            </pre>
          )}
        </div>
      )}

      {/* Package Inventory */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {packages.length === 0 ? (
          <div className="lg:col-span-2 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-8 text-center text-xs text-neutral-500">
            No knowledge packages published yet. Publish a verified package below.
          </div>
        ) : (
          packages.map(pkg => (
            <div key={pkg.packageId} className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                    {pkg.title} <span className="font-mono text-neutral-500">v{pkg.version}</span>
                  </div>
                  <div className="text-[11px] font-mono text-neutral-500">
                    {pkg.packageId} · SPDX: {pkg.license} · Score: {pkg.qualityScore}
                  </div>
                </div>
                <button
                  onClick={() => handleVerifyArtifact(pkg.packageId)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 shrink-0"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Verify &amp; Retrieve</span>
                </button>
              </div>
              <div className="text-[11px] text-neutral-600 dark:text-neutral-400 space-y-1">
                <div>Provenance: <span className="font-mono">{pkg.provenance}</span> · Status: <span className="font-mono text-emerald-700 dark:text-emerald-400 font-semibold">{pkg.verificationStatus}</span></div>
                <div>Sources: <span className="font-mono">{pkg.sourceReferences.join(', ')}</span></div>
                <div className="font-mono text-[10px] text-neutral-500 break-all">Content SHA-256: {pkg.contentSha256}</div>
                <div>Evidence: {pkg.testEvidence}</div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Publish New Verified Package */}
      <form
        onSubmit={handlePublish}
        className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3 text-xs"
      >
        <div className="font-semibold text-neutral-900 dark:text-neutral-100 flex items-center gap-1.5">
          <Plus className="w-3.5 h-3.5" />
          <span>Publish Verified Knowledge Package</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          <input
            type="text"
            value={title}
            onChange={e => setTitle(e.target.value)}
            placeholder="Package title"
            className="px-2.5 py-2 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
          />
          <input
            type="text"
            value={version}
            onChange={e => setVersion(e.target.value)}
            placeholder="Semver (1.0.0)"
            className="px-2.5 py-2 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
          />
          <select
            value={license}
            onChange={e => setLicense(e.target.value)}
            className="px-2.5 py-2 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
          >
            <option value="Apache-2.0">Apache-2.0</option>
            <option value="MIT">MIT</option>
            <option value="BSD-3-Clause">BSD-3-Clause</option>
            <option value="ISC">ISC</option>
            <option value="MPL-2.0">MPL-2.0</option>
          </select>
          <input
            type="number"
            min="70"
            max="100"
            value={qualityScore}
            onChange={e => setQualityScore(e.target.value)}
            placeholder="Quality score (>=70)"
            className="px-2.5 py-2 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <input
            type="text"
            value={sourceRefs}
            onChange={e => setSourceRefs(e.target.value)}
            placeholder="Workspace source files (comma-separated)"
            className="px-2.5 py-2 font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
          />
          <input
            type="text"
            value={provenance}
            onChange={e => setProvenance(e.target.value)}
            placeholder="Provenance"
            className="px-2.5 py-2 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
          />
          <input
            type="text"
            value={testEvidence}
            onChange={e => setTestEvidence(e.target.value)}
            placeholder="Test evidence"
            className="px-2.5 py-2 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
          />
          <input
            type="text"
            value={repro}
            onChange={e => setRepro(e.target.value)}
            placeholder="Reproducibility instructions"
            className="px-2.5 py-2 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
          />
        </div>
        <button
          type="submit"
          disabled={!title.trim()}
          className="px-4 py-2 font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded disabled:opacity-40"
        >
          Verify Sources &amp; Publish Immutable Artifact
        </button>
      </form>
    </div>
  );
};
