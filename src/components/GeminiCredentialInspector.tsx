import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, CircleHelp, Fingerprint, KeyRound, Loader2, LockKeyhole, RefreshCw, ShieldCheck, XCircle } from 'lucide-react';
import { apiAuthFetch } from '../utils/workspaceApi';

type InspectorState =
  | 'SYSTEM_KEY_MISSING'
  | 'INVALID_INPUT'
  | 'INVALID_CREDENTIAL'
  | 'MODEL_DISCOVERED'
  | 'MODEL_NOT_DISCOVERED'
  | 'FREE_TIER_QUOTA'
  | 'PAID_QUOTA_EXHAUSTED'
  | 'RATE_LIMITED'
  | 'BILLING_BLOCKED'
  | 'MODEL_RESTRICTED'
  | 'PROVIDER_UNAVAILABLE'
  | 'INFERENCE_FAILED'
  | 'MODEL_VERSION_MISMATCH'
  | 'PAID_MODEL_SUCCESS'
  | 'DUPLICATE_CREDENTIAL'
  | 'CREDENTIAL_CHANGED';

interface ModelMetadata {
  name: string;
  displayName: string | null;
  inputTokenLimit: number | null;
  outputTokenLimit: number | null;
  supportsGenerateContent: boolean | null;
}

interface InspectionResult {
  id: string;
  source: 'system' | 'candidate';
  label: string;
  fingerprint: string | null;
  state: InspectorState;
  message: string;
  checkedAt: string;
  model: ModelMetadata | null;
  duplicateOf?: string;
}

interface PaidProbeResult {
  id: string;
  source: 'system' | 'candidate';
  state: InspectorState;
  message: string;
  modelId: string;
  fingerprint: string | null;
  billableInferenceAttempted: boolean;
  markerMatched: boolean;
  modelVersionMatches: boolean;
  modelVersion: string | null;
  responseId: string | null;
  finishReason: string | null;
  usage: {
    promptTokens: number | null;
    candidateTokens: number | null;
    totalTokens: number | null;
    thinkingTokens: number | null;
  } | null;
  checkedAt: string;
}

interface PendingProbe {
  source: 'system' | 'candidate';
  id: string;
  label: string;
  fingerprint: string;
  candidateKey?: string;
}

const CANDIDATE_COUNT = 5;
const MODEL_ID = 'gemini-4-carbon';

const stateStyles: Record<InspectorState, { label: string; tone: string; icon: React.ReactNode }> = {
  SYSTEM_KEY_MISSING: { label: 'System key missing', tone: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200', icon: <AlertTriangle className="w-3.5 h-3.5" /> },
  INVALID_INPUT: { label: 'Invalid input', tone: 'border-neutral-300 bg-neutral-50 text-neutral-700 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-300', icon: <XCircle className="w-3.5 h-3.5" /> },
  INVALID_CREDENTIAL: { label: 'Credential rejected', tone: 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200', icon: <XCircle className="w-3.5 h-3.5" /> },
  MODEL_DISCOVERED: { label: 'Carbon model discovered', tone: 'border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-800 dark:bg-sky-950/30 dark:text-sky-200', icon: <CheckCircle2 className="w-3.5 h-3.5" /> },
  MODEL_NOT_DISCOVERED: { label: 'Model unavailable', tone: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200', icon: <CircleHelp className="w-3.5 h-3.5" /> },
  FREE_TIER_QUOTA: { label: 'Free-tier quota', tone: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200', icon: <AlertTriangle className="w-3.5 h-3.5" /> },
  PAID_QUOTA_EXHAUSTED: { label: 'Paid quota / billing limit', tone: 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200', icon: <AlertTriangle className="w-3.5 h-3.5" /> },
  RATE_LIMITED: { label: 'Rate limited', tone: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200', icon: <RefreshCw className="w-3.5 h-3.5" /> },
  BILLING_BLOCKED: { label: 'Billing blocked', tone: 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200', icon: <AlertTriangle className="w-3.5 h-3.5" /> },
  MODEL_RESTRICTED: { label: 'Model restricted', tone: 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200', icon: <LockKeyhole className="w-3.5 h-3.5" /> },
  PROVIDER_UNAVAILABLE: { label: 'Provider unavailable', tone: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200', icon: <AlertTriangle className="w-3.5 h-3.5" /> },
  INFERENCE_FAILED: { label: 'Inference unverified', tone: 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200', icon: <XCircle className="w-3.5 h-3.5" /> },
  MODEL_VERSION_MISMATCH: { label: 'Model version mismatch', tone: 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200', icon: <AlertTriangle className="w-3.5 h-3.5" /> },
  PAID_MODEL_SUCCESS: { label: 'Paid model verified', tone: 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
  DUPLICATE_CREDENTIAL: { label: 'Duplicate skipped', tone: 'border-neutral-300 bg-neutral-50 text-neutral-700 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-300', icon: <Fingerprint className="w-3.5 h-3.5" /> },
  CREDENTIAL_CHANGED: { label: 'Credential changed', tone: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200', icon: <RefreshCw className="w-3.5 h-3.5" /> }
};

function StatePill({ state }: { state: InspectorState }) {
  const style = stateStyles[state];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-[10px] font-semibold ${style.tone}`}>
      {style.icon}
      {style.label}
    </span>
  );
}

function formatCount(value: number | null | undefined): string {
  return value === null || value === undefined ? 'Not reported' : value.toLocaleString();
}

function formatTimestamp(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export const GeminiCredentialInspector: React.FC = () => {
  const [candidates, setCandidates] = useState<string[]>(Array.from({ length: CANDIDATE_COUNT }, () => ''));
  const [results, setResults] = useState<InspectionResult[]>([]);
  const [paidResults, setPaidResults] = useState<PaidProbeResult[]>([]);
  const [pendingProbe, setPendingProbe] = useState<PendingProbe | null>(null);
  const [billableConsent, setBillableConsent] = useState(false);
  const [isInspecting, setIsInspecting] = useState(false);
  const [isProbing, setIsProbing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const hasCandidates = useMemo(() => candidates.some(value => value.trim().length > 0), [candidates]);

  const handleCandidateChange = (index: number, value: string) => {
    setCandidates(previous => previous.map((candidate, candidateIndex) => candidateIndex === index ? value : candidate));
  };

  const inspect = async () => {
    setIsInspecting(true);
    setError('');
    setNotice('');
    setPendingProbe(null);
    setBillableConsent(false);
    setPaidResults([]);
    try {
      const res = await apiAuthFetch('/api/gemini/credential-inspector/inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ candidates: candidates.map((key, index) => ({ id: `candidate-${index + 1}`, key: key.trim() })).filter(candidate => candidate.key) })
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body.error || `Credential inspection failed (HTTP ${res.status}).`);
      }
      const report = body as { modelId: string; metadataOnly: boolean; paidInferenceRequiresConfirmation: boolean; results: InspectionResult[] };
      setResults(Array.isArray(report.results) ? report.results : []);
      setNotice(`Metadata inspection complete for ${report.modelId}. No inference request was sent.`);
    } catch (err: any) {
      setError(err?.message || 'Credential inspection failed.');
      setResults([]);
    } finally {
      setIsInspecting(false);
    }
  };

  const prepareProbe = (result: InspectionResult) => {
    const candidateIndex = result.source === 'candidate'
      ? Number(result.id.replace('candidate-', '')) - 1
      : -1;
    const candidateKey = candidateIndex >= 0 ? candidates[candidateIndex]?.trim() : undefined;
    if (result.source === 'candidate' && !candidateKey) {
      setError('That candidate was cleared. Run metadata inspection again before probing.');
      return;
    }
    if (!result.fingerprint) {
      setError('This credential has no verified fingerprint. Run metadata inspection again.');
      return;
    }
    setError('');
    setBillableConsent(false);
    setPendingProbe({
      source: result.source,
      id: result.id,
      label: result.label,
      fingerprint: result.fingerprint,
      candidateKey
    });
  };

  const runPaidProbe = async () => {
    if (!pendingProbe || !billableConsent || isProbing) return;
    setIsProbing(true);
    setError('');
    setNotice('');
    try {
      const res = await apiAuthFetch('/api/gemini/credential-inspector/paid-probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: pendingProbe.source,
          candidateKey: pendingProbe.candidateKey,
          expectedFingerprint: pendingProbe.fingerprint,
          confirmBillable: true
        })
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok && !body.result) {
        throw new Error(body.error || `Carbon probe failed (HTTP ${res.status}).`);
      }
      const result = body.result as PaidProbeResult;
      if (result) {
        setPaidResults(previous => [result, ...previous.filter(item => item.id !== result.id)]);
        setResults(previous => previous.map(item => {
          if (item.id !== pendingProbe.id) return item;
          return {
            ...item,
            state: result.state,
            message: result.message,
            checkedAt: result.checkedAt
          };
        }));
        setNotice(result.billableInferenceAttempted
          ? 'One Carbon inference request was sent. Review the actual model version and returned usage below.'
          : 'The paid probe was not sent because the credential changed or was unavailable.');
      }
      setPendingProbe(null);
      setBillableConsent(false);
    } catch (err: any) {
      setError(err?.message || 'Carbon probe failed.');
    } finally {
      setIsProbing(false);
    }
  };

  const clearAll = () => {
    setCandidates(Array.from({ length: CANDIDATE_COUNT }, () => ''));
    setResults([]);
    setPaidResults([]);
    setPendingProbe(null);
    setBillableConsent(false);
    setError('');
    setNotice('Candidate credentials and inspection results cleared from this screen.');
  };

  return (
    <div className="space-y-4 text-xs">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-semibold text-neutral-900 dark:text-neutral-100">
            <KeyRound className="w-4 h-4" />
            Gemini Credential Inspector
          </div>
          <p className="max-w-2xl text-[11px] leading-relaxed text-neutral-600 dark:text-neutral-400">
            Inspect the existing server credential and up to five candidate credentials against Gemini 4 Carbon. Metadata checks never generate content. Candidate keys stay in this page's memory and are sent only to the authenticated server inspector.
          </p>
        </div>
        <button
          type="button"
          onClick={clearAll}
          disabled={isInspecting || isProbing}
          className="shrink-0 rounded border border-neutral-300 px-2.5 py-1.5 text-[10px] font-semibold text-neutral-700 hover:bg-neutral-100 disabled:opacity-40 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
        >
          Clear
        </button>
      </div>

      <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-3 dark:border-neutral-800 dark:bg-neutral-950/40">
        <div className="mb-2 flex items-center gap-2 text-[11px] font-semibold text-neutral-800 dark:text-neutral-200">
          <LockKeyhole className="w-3.5 h-3.5" />
          Existing system credential
        </div>
        <p className="text-[11px] leading-relaxed text-neutral-600 dark:text-neutral-400">
          The inspector reads the server's existing <code>GEMINI_API_KEY</code> through the established provider integration. The key itself is never returned to this browser.
        </p>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="font-semibold text-neutral-800 dark:text-neutral-200">Candidate credentials</div>
          <span className="text-[10px] text-neutral-500">Password fields · memory only · up to 5</span>
        </div>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          {candidates.map((value, index) => (
            <label key={index} className="block space-y-1">
              <span className="text-[10px] font-medium text-neutral-600 dark:text-neutral-400">Candidate {index + 1}</span>
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={value}
                onChange={event => handleCandidateChange(index, event.target.value)}
                placeholder="Paste credential here"
                disabled={isInspecting || isProbing}
                className="w-full rounded-md border border-neutral-300 bg-white px-2.5 py-2 font-mono text-[11px] text-neutral-900 outline-none focus:border-neutral-500 disabled:opacity-60 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100"
              />
            </label>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={inspect}
            disabled={isInspecting || isProbing}
            className="inline-flex items-center gap-1.5 rounded-md bg-neutral-900 px-3 py-2 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-900"
          >
            {isInspecting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Fingerprint className="h-3.5 w-3.5" />}
            {isInspecting ? 'Inspecting credentials…' : 'Inspect system + candidates'}
          </button>
          <span className="text-[10px] text-neutral-500">
            {hasCandidates ? `${candidates.filter(value => value.trim()).length} candidate(s) queued` : 'System credential will be checked even with all fields empty'}
          </span>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-[11px] text-rose-900 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-md border border-neutral-300 bg-neutral-50 px-3 py-2 text-[11px] text-neutral-700 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-300">
          {notice}
        </div>
      )}

      {results.length > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-neutral-800 dark:text-neutral-200">Inspection results</div>
            <div className="text-[10px] text-neutral-500">Model: <code>{MODEL_ID}</code> · Metadata only</div>
          </div>
          {results.map(result => {
            const canProbe = Boolean(result.fingerprint) &&
              result.state !== 'INVALID_INPUT' &&
              result.state !== 'INVALID_CREDENTIAL' &&
              result.state !== 'DUPLICATE_CREDENTIAL' &&
              result.state !== 'SYSTEM_KEY_MISSING';
            return (
              <div key={result.id} className="rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="font-semibold text-neutral-900 dark:text-neutral-100">{result.label}</div>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatePill state={result.state} />
                      {result.fingerprint && <span className="font-mono text-[10px] text-neutral-500">SHA-256 {result.fingerprint}</span>}
                    </div>
                  </div>
                  <span className="text-[10px] text-neutral-500">{formatTimestamp(result.checkedAt)}</span>
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-neutral-700 dark:text-neutral-300">{result.message}</p>
                {result.model && (
                  <div className="mt-2 grid grid-cols-2 gap-2 rounded bg-neutral-50 p-2 text-[10px] dark:bg-neutral-950/60 md:grid-cols-4">
                    <div><div className="text-neutral-500">Model ID</div><div className="font-mono">{result.model.name}</div></div>
                    <div><div className="text-neutral-500">Input limit</div><div>{formatCount(result.model.inputTokenLimit)}</div></div>
                    <div><div className="text-neutral-500">Output limit</div><div>{formatCount(result.model.outputTokenLimit)}</div></div>
                    <div><div className="text-neutral-500">GenerateContent</div><div>{result.model.supportsGenerateContent === null ? 'Not reported' : result.model.supportsGenerateContent ? 'Supported' : 'Unsupported'}</div></div>
                  </div>
                )}
                {canProbe && (
                  <div className="mt-2">
                    <button
                      type="button"
                      onClick={() => prepareProbe(result)}
                      disabled={isInspecting || isProbing}
                      className="rounded border border-neutral-300 px-2.5 py-1.5 text-[10px] font-semibold text-neutral-800 hover:bg-neutral-100 disabled:opacity-40 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800"
                    >
                      Prepare one paid Carbon probe
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {pendingProbe && (
        <div className="space-y-3 rounded-lg border border-amber-300 bg-amber-50/70 p-3 dark:border-amber-800 dark:bg-amber-950/20">
          <div className="flex items-center gap-2 font-semibold text-amber-950 dark:text-amber-100">
            <AlertTriangle className="h-4 w-4" />
            Billable inference confirmation
          </div>
          <p className="text-[11px] leading-relaxed text-amber-950/90 dark:text-amber-100/90">
            This sends one minimal GenerateContent request to <code>{MODEL_ID}</code> for <code>CARBON_READY</code>. Google may bill the project associated with this credential. The server caps output at 8 tokens and disables automatic retries. Metadata inspection alone does not establish paid inference access.
          </p>
          <div className="rounded border border-amber-300/80 bg-white/70 p-2 text-[10px] text-amber-950 dark:border-amber-800 dark:bg-neutral-950/50 dark:text-amber-100">
            Target: <strong>{pendingProbe.label}</strong> · Fingerprint: <code>{pendingProbe.fingerprint}</code>
          </div>
          <label className="flex cursor-pointer items-start gap-2 text-[11px] font-medium text-amber-950 dark:text-amber-100">
            <input
              type="checkbox"
              checked={billableConsent}
              onChange={event => setBillableConsent(event.target.checked)}
              disabled={isProbing}
              className="mt-0.5"
            />
            I approve one potentially billable Gemini 4 Carbon inference request for this credential.
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={runPaidProbe}
              disabled={!billableConsent || isProbing}
              className="inline-flex items-center gap-1.5 rounded-md bg-amber-900 px-3 py-2 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-40 dark:bg-amber-200 dark:text-amber-950"
            >
              {isProbing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
              {isProbing ? 'Sending one request…' : 'Confirm one paid request'}
            </button>
            <button
              type="button"
              onClick={() => { setPendingProbe(null); setBillableConsent(false); }}
              disabled={isProbing}
              className="rounded border border-neutral-300 px-3 py-2 text-[11px] font-medium text-neutral-700 hover:bg-white disabled:opacity-40 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {paidResults.length > 0 && (
        <div className="space-y-2">
          <div className="font-semibold text-neutral-800 dark:text-neutral-200">Carbon inference evidence</div>
          {paidResults.map(result => (
            <div key={result.id} className="space-y-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-neutral-900 dark:text-neutral-100">{result.source === 'system' ? 'Existing system credential' : 'Candidate credential'}</div>
                <StatePill state={result.state} />
              </div>
              <p className="text-[11px] text-neutral-700 dark:text-neutral-300">{result.message}</p>
              <div className="grid grid-cols-2 gap-2 rounded bg-neutral-50 p-2 text-[10px] dark:bg-neutral-950/60 md:grid-cols-4">
                <div><div className="text-neutral-500">Billable call sent</div><div>{result.billableInferenceAttempted ? 'Yes' : 'No'}</div></div>
                <div><div className="text-neutral-500">Exact marker</div><div>{result.markerMatched ? 'Matched' : 'Not matched'}</div></div>
                <div><div className="text-neutral-500">Carbon version</div><div>{result.modelVersionMatches ? 'Verified' : 'Unverified'}</div></div>
                <div><div className="text-neutral-500">Finish reason</div><div>{result.finishReason || 'Not reported'}</div></div>
                <div className="col-span-2"><div className="text-neutral-500">Actual modelVersion</div><div className="break-all font-mono">{result.modelVersion || 'Not returned'}</div></div>
                <div className="col-span-2"><div className="text-neutral-500">Response ID</div><div className="break-all font-mono">{result.responseId || 'Not returned'}</div></div>
              </div>
              {result.usage && (
                <div className="grid grid-cols-2 gap-2 text-[10px] text-neutral-600 dark:text-neutral-400 md:grid-cols-4">
                  <div>Prompt: <strong>{formatCount(result.usage.promptTokens)}</strong></div>
                  <div>Output: <strong>{formatCount(result.usage.candidateTokens)}</strong></div>
                  <div>Total: <strong>{formatCount(result.usage.totalTokens)}</strong></div>
                  <div>Thinking: <strong>{formatCount(result.usage.thinkingTokens)}</strong></div>
                </div>
              )}
              <div className="text-[10px] text-neutral-500">Checked {formatTimestamp(result.checkedAt)} · Fingerprint {result.fingerprint || 'Unavailable'}</div>
            </div>
          ))}
        </div>
      )}

      <div className="border-t border-neutral-200 pt-3 text-[10px] leading-relaxed text-neutral-500 dark:border-neutral-800">
        <strong>Interpretation:</strong> A valid credential or discovered model is not proof of paid inference. Only <code>PAID_MODEL_SUCCESS</code> means the exact success marker and returned Carbon model version both matched. A Free Tier quota response proves a Free Tier quota boundary was applied to that request; it does not prove the key is invalid.
      </div>
    </div>
  );
};
