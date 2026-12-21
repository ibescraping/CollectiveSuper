import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  Cloud,
  Cpu,
  ExternalLink,
  Fingerprint,
  KeyRound,
  Loader2,
  LockKeyhole,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  TriangleAlert
} from 'lucide-react';
import { apiAuthFetch } from '../utils/workspaceApi';

type CredentialForm = {
  label: string;
  apiKey: string;
  projectId: string;
  keyId: string;
};

type ModelRecord = {
  name: string;
  displayName: string;
  methods: string[];
};

type AuditRecord = {
  label: string;
  fingerprint: string;
  modelProbe: {
    status: string;
    httpStatus: number | null;
    message: string;
    models: ModelRecord[];
    quotaSignals: Array<{
      quotaMetric: string | null;
      quotaId: string | null;
      model: string | null;
      description: string | null;
    }>;
    inferenceTested: false;
  };
  metadata: {
    status: string;
    keyType: 'AUTHORIZATION_KEY' | 'STANDARD_KEY' | 'UNKNOWN';
    serviceAccountEmail: string | null;
    apiTargets: string[];
    applicationRestrictionTypes: string[];
    apiRestrictionState: 'RESTRICTED' | 'NOT_REPORTED';
    applicationRestrictionState: 'RESTRICTED' | 'NOT_REPORTED';
    evidenceSource: string | null;
    message: string;
  };
  iam: {
    status: string;
    projectRoles: Array<{ role: string; hasCondition: boolean }>;
    highRiskRoles: string[];
    scope: string;
    message: string;
  };
  risk: {
    level: 'LOW' | 'MODERATE' | 'ELEVATED' | 'HIGH' | 'UNKNOWN';
    classification: string;
    findings: string[];
  };
};

type AuditReport = {
  generatedAt: string;
  baseline: AuditRecord | null;
  candidates: AuditRecord[];
  comparisons: Array<{
    label: string;
    modelCatalog: 'MATCH' | 'DIFFERENT' | 'BASELINE_UNAVAILABLE';
    additionalModels: string[];
    missingModels: string[];
    additionalProjectRoles: string[];
    keyTypeDifference: boolean | null;
  }>;
  summary: {
    candidatesTested: number;
    reachableGeminiCatalogues: number;
    authorizationKeysConfirmed: number;
    highRiskServiceAccounts: number;
    quotaLimited: number;
    metadataInspected: number;
  };
  boundaries: {
    inferenceRequestsMade: number;
    cloudRunResourceOperationsMade: number;
    iamMutationsMade: number;
    containerLaunchesMade: number;
    rawKeysPersisted: boolean;
    cloudRunKeyAuth: string;
    notes: string[];
  };
};

interface GoogleCredentialAuditorPanelProps {
  isAuthenticated: boolean;
  onFocusAuth: () => void;
}

const emptyCredential = (label: string): CredentialForm => ({
  label,
  apiKey: '',
  projectId: '',
  keyId: ''
});

const initialCandidates = Array.from({ length: 5 }, (_value, index) =>
  emptyCredential('Special key ' + (index + 1))
);

const GEMINI_DOCS = 'https://docs.cloud.google.com/docs/authentication/api-keys';
const AI_STUDIO_DOCS = 'https://ai.google.dev/gemini-api/docs/aistudio-build-mode';
const ANTIGRAVITY_PRICING = 'https://antigravity.google/docs/plans/?app=antigravity';
const CLOUD_RUN_QUOTAS = 'https://docs.cloud.google.com/run/quotas';

function statusColor(status: string): string {
  if (status === 'REACHABLE') return 'text-emerald-700 dark:text-emerald-300';
  if (status === 'QUOTA_LIMITED') return 'text-amber-700 dark:text-amber-300';
  if (status === 'INVALID_KEY' || status === 'ACCESS_DENIED' || status === 'API_DISABLED') {
    return 'text-rose-700 dark:text-rose-300';
  }
  return 'text-neutral-600 dark:text-neutral-400';
}

function riskColor(level: string): string {
  if (level === 'HIGH') return 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200';
  if (level === 'ELEVATED') return 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200';
  if (level === 'MODERATE') return 'border-yellow-300 bg-yellow-50 text-yellow-800 dark:border-yellow-900 dark:bg-yellow-950/30 dark:text-yellow-200';
  if (level === 'LOW') return 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200';
  return 'border-neutral-300 bg-neutral-50 text-neutral-700 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-300';
}

function Metric({ label, value, detail }: { label: string; value: string | number; detail: string }) {
  return (
    <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-3 min-w-0">
      <div className="text-[10px] uppercase tracking-[0.16em] font-semibold text-neutral-500">{label}</div>
      <div className="mt-1 text-xl font-semibold tabular-nums text-neutral-950 dark:text-neutral-100">{value}</div>
      <div className="mt-1 text-[11px] leading-4 text-neutral-500">{detail}</div>
    </div>
  );
}

function CredentialInput({
  title,
  description,
  credential,
  onChange,
  showMetadata
}: {
  title: string;
  description: string;
  credential: CredentialForm;
  onChange: (value: CredentialForm) => void;
  showMetadata: boolean;
}) {
  return (
    <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-4 space-y-3">
      <div className="flex items-start gap-3">
        <div className="rounded-lg bg-neutral-100 dark:bg-neutral-800 p-2 text-neutral-700 dark:text-neutral-200">
          <KeyRound className="w-4 h-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">{title}</div>
          <div className="text-[11px] leading-4 text-neutral-500 mt-0.5">{description}</div>
        </div>
      </div>
      <label className="block space-y-1">
        <span className="text-[10px] uppercase tracking-wider font-semibold text-neutral-500">Key label</span>
        <input
          value={credential.label}
          onChange={event => onChange({ ...credential, label: event.target.value })}
          maxLength={48}
          className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 px-3 py-2 text-xs text-neutral-900 dark:text-neutral-100 outline-none focus:border-neutral-500"
        />
      </label>
      <label className="block space-y-1">
        <span className="text-[10px] uppercase tracking-wider font-semibold text-neutral-500">API key</span>
        <input
          type="password"
          value={credential.apiKey}
          onChange={event => onChange({ ...credential, apiKey: event.target.value })}
          autoComplete="off"
          spellCheck={false}
          placeholder="Paste a rotated credential here"
          className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 px-3 py-2 text-xs font-mono text-neutral-900 dark:text-neutral-100 outline-none focus:border-neutral-500"
        />
      </label>
      {showMetadata && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
          <label className="block space-y-1">
            <span className="text-[10px] uppercase tracking-wider font-semibold text-neutral-500">Project ID · optional</span>
            <input
              value={credential.projectId}
              onChange={event => onChange({ ...credential, projectId: event.target.value })}
              spellCheck={false}
              placeholder="my-google-cloud-project"
              className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 px-3 py-2 text-xs font-mono text-neutral-900 dark:text-neutral-100 outline-none focus:border-neutral-500"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[10px] uppercase tracking-wider font-semibold text-neutral-500">API key resource ID · optional</span>
            <input
              value={credential.keyId}
              onChange={event => onChange({ ...credential, keyId: event.target.value })}
              spellCheck={false}
              placeholder="UUID from key resource details"
              className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 px-3 py-2 text-xs font-mono text-neutral-900 dark:text-neutral-100 outline-none focus:border-neutral-500"
            />
          </label>
        </div>
      )}
    </div>
  );
}

function AuditRecordCard({
  record,
  comparison,
  isBaseline = false
}: {
  record: AuditRecord;
  comparison?: AuditReport['comparisons'][number];
  isBaseline?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <article className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 overflow-hidden">
      <div className="p-4 flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h4 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">{record.label}</h4>
            {isBaseline && <span className="rounded-full bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-200 px-2 py-0.5 text-[9px] uppercase tracking-wider font-bold">Control</span>}
            <span className={'text-[10px] font-semibold ' + statusColor(record.modelProbe.status)}>{record.modelProbe.status.replaceAll('_', ' ')}</span>
          </div>
          <div className="mt-1 flex items-center gap-2 text-[10px] font-mono text-neutral-500">
            <Fingerprint className="w-3 h-3" />
            SHA-256 · {record.fingerprint}
            {record.modelProbe.httpStatus !== null && <span>· HTTP {record.modelProbe.httpStatus}</span>}
          </div>
          <p className="mt-2 text-xs text-neutral-600 dark:text-neutral-400">{record.modelProbe.message}</p>
        </div>
        <div className={'rounded-lg border px-3 py-2 text-right ' + riskColor(record.risk.level)}>
          <div className="text-[9px] uppercase tracking-wider font-bold">Credential risk</div>
          <div className="text-sm font-bold">{record.risk.level}</div>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 border-t border-neutral-200 dark:border-neutral-800">
        <div className="p-3 border-r border-neutral-100 dark:border-neutral-800">
          <div className="text-[9px] uppercase tracking-wider text-neutral-500">Model catalogue</div>
          <div className="mt-1 text-lg font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">{record.modelProbe.models.length}</div>
        </div>
        <div className="p-3 border-r border-neutral-100 dark:border-neutral-800">
          <div className="text-[9px] uppercase tracking-wider text-neutral-500">Key type</div>
          <div className="mt-1 text-xs font-semibold text-neutral-900 dark:text-neutral-100">
            {record.metadata.status === 'INSPECTED' ? record.metadata.keyType.replace('_', ' ') : 'Unverified'}
          </div>
        </div>
        <div className="p-3 border-r border-neutral-100 dark:border-neutral-800">
          <div className="text-[9px] uppercase tracking-wider text-neutral-500">Bound identity</div>
          <div className="mt-1 text-xs font-semibold text-neutral-900 dark:text-neutral-100 break-all">
            {record.metadata.serviceAccountEmail || 'None confirmed'}
          </div>
        </div>
        <div className="p-3">
          <div className="text-[9px] uppercase tracking-wider text-neutral-500">Direct project roles</div>
          <div className="mt-1 text-lg font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">{record.iam.projectRoles.length}</div>
        </div>
      </div>

      {comparison && (
        <div className="px-4 py-3 border-t border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/60 flex flex-wrap items-center gap-2">
          <span className="text-[10px] uppercase tracking-wider text-neutral-500 font-semibold">Vs control</span>
          <span className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">{comparison.modelCatalog.replaceAll('_', ' ')}</span>
          {comparison.additionalModels.length > 0 && (
            <span className="inline-flex items-center gap-1 text-[10px] text-emerald-700 dark:text-emerald-300">
              <ArrowUpRight className="w-3 h-3" /> {comparison.additionalModels.length} extra catalogue entries
            </span>
          )}
          {comparison.missingModels.length > 0 && (
            <span className="inline-flex items-center gap-1 text-[10px] text-amber-700 dark:text-amber-300">
              <ArrowDownRight className="w-3 h-3" /> {comparison.missingModels.length} absent from candidate list
            </span>
          )}
          {comparison.additionalProjectRoles.length > 0 && (
            <span className="text-[10px] text-rose-700 dark:text-rose-300">
              {comparison.additionalProjectRoles.length} additional direct IAM roles
            </span>
          )}
        </div>
      )}

      <div className="border-t border-neutral-200 dark:border-neutral-800">
        <button
          type="button"
          onClick={() => setExpanded(value => !value)}
          className="w-full px-4 py-3 flex items-center justify-between text-xs font-semibold text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-900"
        >
          <span>Evidence, restrictions & findings</span>
          <ChevronDown className={'w-4 h-4 transition-transform ' + (expanded ? 'rotate-180' : '')} />
        </button>
        {expanded && (
          <div className="px-4 pb-4 grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="space-y-2">
              <h5 className="text-[10px] uppercase tracking-wider font-bold text-neutral-500">Google key metadata</h5>
              <div className="text-xs text-neutral-600 dark:text-neutral-400">{record.metadata.message}</div>
              <div className="text-[10px] text-neutral-500">Metadata status: {record.metadata.status}</div>
              <div className="text-xs text-neutral-600 dark:text-neutral-400">
                API targets: {record.metadata.apiTargets.length ? record.metadata.apiTargets.join(', ') : 'Not reported'}
              </div>
              <div className="text-xs text-neutral-600 dark:text-neutral-400">
                Application restrictions: {record.metadata.applicationRestrictionTypes.length ? record.metadata.applicationRestrictionTypes.join(', ') : 'Not reported'}
              </div>
              <div className="text-[10px] text-neutral-500">Evidence: {record.metadata.evidenceSource || 'No metadata source'}</div>
            </section>
            <section className="space-y-2">
              <h5 className="text-[10px] uppercase tracking-wider font-bold text-neutral-500">IAM role evidence</h5>
              <div className="text-xs text-neutral-600 dark:text-neutral-400">{record.iam.message}</div>
              {record.iam.projectRoles.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {record.iam.projectRoles.map(row => (
                    <span key={row.role + '-' + row.hasCondition} className={'rounded-md border px-2 py-1 text-[10px] font-mono ' + (record.iam.highRiskRoles.includes(row.role) ? 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200' : 'border-neutral-200 bg-neutral-50 text-neutral-700 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-300')}>
                      {row.role}{row.hasCondition ? ' · conditional' : ''}
                    </span>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-neutral-500">No direct project binding returned for this service account.</div>
              )}
              {record.risk.findings.map((finding, index) => (
                <div key={index} className="text-xs text-neutral-600 dark:text-neutral-400 flex items-start gap-2">
                  <CircleHelp className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  <span>{finding}</span>
                </div>
              ))}
            </section>
            <section className="lg:col-span-2 space-y-2">
              <h5 className="text-[10px] uppercase tracking-wider font-bold text-neutral-500">Returned model catalogue</h5>
              {record.modelProbe.models.length > 0 ? (
                <div className="max-h-52 overflow-auto rounded-lg border border-neutral-200 dark:border-neutral-800">
                  {record.modelProbe.models.map(model => (
                    <div key={model.name} className="px-3 py-2 border-b last:border-b-0 border-neutral-100 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-medium text-neutral-800 dark:text-neutral-200">{model.displayName}</div>
                      <div className="flex flex-wrap gap-1">
                        {model.methods.map(method => <span key={method} className="text-[9px] font-mono rounded bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400 px-1.5 py-0.5">{method}</span>)}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-neutral-500">No model catalogue was returned.</div>
              )}
              {record.modelProbe.quotaSignals.length > 0 && (
                <div className="rounded-lg border border-amber-200 dark:border-amber-900 p-3 space-y-2">
                  {record.modelProbe.quotaSignals.map((signal, index) => (
                    <div key={index} className="text-xs text-amber-800 dark:text-amber-200">
                      <div className="font-mono text-[10px]">{signal.quotaId || signal.quotaMetric || 'Quota signal'}</div>
                      <div>{signal.description || signal.model || 'Quota limit reported by Google.'}</div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </article>
  );
}

export const GoogleCredentialAuditorPanel: React.FC<GoogleCredentialAuditorPanelProps> = ({
  isAuthenticated,
  onFocusAuth
}) => {
  const [baseline, setBaseline] = useState<CredentialForm>(emptyCredential('Standard Gemini control'));
  const [candidates, setCandidates] = useState<CredentialForm[]>(initialCandidates);
  const [showMetadata, setShowMetadata] = useState(true);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<AuditReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  const populatedCount = useMemo(() => candidates.filter(item => item.apiKey.trim()).length, [candidates]);
  const canRun = populatedCount > 0 && !busy;

  const updateCandidate = (index: number, value: CredentialForm) => {
    setCandidates(previous => previous.map((item, position) => position === index ? value : item));
  };

  const runAudit = async () => {
    if (!isAuthenticated) {
      onFocusAuth();
      return;
    }
    if (populatedCount < 1) return;
    setBusy(true);
    setError(null);
    setReport(null);
    try {
      const payload = {
        baseline: baseline.apiKey.trim()
          ? {
              label: baseline.label,
              apiKey: baseline.apiKey,
              projectId: baseline.projectId.trim() || undefined,
              keyId: baseline.keyId.trim() || undefined
            }
          : null,
        candidates: candidates
          .filter(item => item.apiKey.trim())
          .map(item => ({
            label: item.label,
            apiKey: item.apiKey,
            projectId: item.projectId.trim() || undefined,
            keyId: item.keyId.trim() || undefined
          }))
      };
      const response = await apiAuthFetch('/api/sef/google-credential-audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Audit request failed with HTTP ' + response.status + '.');
      setReport(data as AuditReport);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Credential audit failed.');
    } finally {
      setBaseline(previous => ({ ...previous, apiKey: '' }));
      setCandidates(previous => previous.map(item => ({ ...item, apiKey: '' })));
      setBusy(false);
    }
  };

  const clearAll = () => {
    setBaseline(emptyCredential('Standard Gemini control'));
    setCandidates(initialCandidates.map(item => ({ ...item })));
    setReport(null);
    setError(null);
  };

  const comparisons = new Map((report?.comparisons || []).map(item => [item.label, item]));

  return (
    <div className="space-y-5 pb-8">
      <section className="rounded-2xl border border-neutral-800 bg-neutral-950 text-white overflow-hidden">
        <div className="p-5 lg:p-7 grid grid-cols-1 xl:grid-cols-[1.2fr_0.8fr] gap-6">
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-[10px] uppercase tracking-[0.2em] font-bold text-cyan-300">
              <ShieldCheck className="w-3.5 h-3.5" />
              Credential intelligence / read-only
            </div>
            <h2 className="text-2xl lg:text-3xl font-semibold tracking-tight">Google Privilege Lab</h2>
            <p className="text-sm leading-6 text-neutral-300 max-w-2xl">
              Compare five candidate keys against a standard Gemini control. Inspect model catalogue access, Google key type, API restrictions and the bound service account&apos;s direct project IAM roles when authorized runtime metadata is available.
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              <span className="rounded-full border border-cyan-800 bg-cyan-950/50 px-2.5 py-1 text-[10px] text-cyan-200">5 candidate slots</span>
              <span className="rounded-full border border-emerald-800 bg-emerald-950/50 px-2.5 py-1 text-[10px] text-emerald-200">No inference calls</span>
              <span className="rounded-full border border-neutral-700 bg-neutral-900 px-2.5 py-1 text-[10px] text-neutral-300">No container creation</span>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 content-start">
            <div className="rounded-xl border border-neutral-800 bg-neutral-900/70 p-3">
              <KeyRound className="w-4 h-4 text-cyan-300" />
              <div className="mt-2 text-sm font-semibold">Credential type</div>
              <div className="mt-1 text-[11px] leading-4 text-neutral-400">Standard vs service-account-bound authorization key.</div>
            </div>
            <div className="rounded-xl border border-neutral-800 bg-neutral-900/70 p-3">
              <LockKeyhole className="w-4 h-4 text-cyan-300" />
              <div className="mt-2 text-sm font-semibold">IAM evidence</div>
              <div className="mt-1 text-[11px] leading-4 text-neutral-400">Direct project roles, including sensitive grants.</div>
            </div>
            <div className="rounded-xl border border-neutral-800 bg-neutral-900/70 p-3">
              <Cpu className="w-4 h-4 text-cyan-300" />
              <div className="mt-2 text-sm font-semibold">Gemini catalogue</div>
              <div className="mt-1 text-[11px] leading-4 text-neutral-400">Returned model IDs and supported generation methods.</div>
            </div>
            <div className="rounded-xl border border-neutral-800 bg-neutral-900/70 p-3">
              <ShieldAlert className="w-4 h-4 text-cyan-300" />
              <div className="mt-2 text-sm font-semibold">Risk signals</div>
              <div className="mt-1 text-[11px] leading-4 text-neutral-400">Bearer credential exposure and excessive role bindings.</div>
            </div>
          </div>
        </div>
      </section>

      {!isAuthenticated && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/30 p-3 flex items-center justify-between gap-3">
          <div className="text-xs text-amber-900 dark:text-amber-200">Operator sign-in is required before any credential is sent to the server.</div>
          <button onClick={onFocusAuth} className="rounded-lg bg-neutral-900 px-3 py-2 text-xs font-semibold text-white dark:bg-neutral-100 dark:text-neutral-900">Sign in</button>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.35fr)_minmax(320px,0.65fr)] gap-5">
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Credential comparison set</h3>
              <p className="text-[11px] text-neutral-500 mt-0.5">Enter freshly rotated keys. The fields are cleared after each audit.</p>
            </div>
            <button onClick={clearAll} type="button" className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100">
              <Trash2 className="w-3.5 h-3.5" /> Clear
            </button>
          </div>

          <CredentialInput
            title="Standard Gemini API key · control"
            description="Use a normal AI Studio / Gemini API key as the comparison baseline. Actual key type is verified only when Google Cloud metadata is inspected."
            credential={baseline}
            onChange={setBaseline}
            showMetadata={showMetadata}
          />

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {candidates.map((credential, index) => (
              <CredentialInput
                key={index}
                title={'Candidate ' + (index + 1)}
                description="One of the five keys you want to compare."
                credential={credential}
                onChange={value => updateCandidate(index, value)}
                showMetadata={showMetadata}
              />
            ))}
          </div>

          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-4 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Google Cloud metadata inspection</div>
                <div className="text-[11px] text-neutral-500 mt-0.5">Optional · uses the application runtime&apos;s authenticated gcloud identity, not the candidate key.</div>
              </div>
              <button type="button" onClick={() => setShowMetadata(value => !value)} className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-300">
                {showMetadata ? 'Hide fields' : 'Show fields'}
              </button>
            </div>
            <div className="flex items-start gap-2 rounded-lg bg-neutral-50 dark:bg-neutral-900 p-3">
              <CircleHelp className="w-4 h-4 text-neutral-500 shrink-0 mt-0.5" />
              <p className="text-[11px] leading-5 text-neutral-600 dark:text-neutral-400">
                For each key, enter its Google Cloud project ID and API key resource ID. The runtime must have Google Cloud CLI authentication plus permission to describe API-key metadata and read the project IAM policy. Key strings are never passed to gcloud.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={runAudit}
              disabled={!canRun || !isAuthenticated}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-neutral-950 dark:bg-neutral-100 text-white dark:text-neutral-950 px-5 py-3 text-sm font-semibold hover:opacity-90 disabled:opacity-40"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Activity className="w-4 h-4" />}
              {busy ? 'Auditing credentials…' : 'Run read-only audit · ' + populatedCount + ' candidate' + (populatedCount === 1 ? '' : 's')}
            </button>
            <span className="text-[11px] text-neutral-500">One Gemini models-list request per key · no model generation · no retries</span>
          </div>
          {error && (
            <div className="rounded-lg border border-rose-300 bg-rose-50 dark:border-rose-900 dark:bg-rose-950/30 p-3 text-xs text-rose-800 dark:text-rose-200">
              {error}
            </div>
          )}
        </section>

        <aside className="space-y-4">
          <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-violet-500" />
              <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Native platform baseline</h3>
            </div>
            <div className="space-y-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-neutral-900 dark:text-neutral-100"><Cloud className="w-3.5 h-3.5" /> Google AI Studio Build Mode</div>
                <p className="text-[11px] leading-5 text-neutral-600 dark:text-neutral-400">Build Mode creates full-stack web apps (React frontend, Node.js server runtime, npm packages, server-side secrets and live preview) or native Android apps (Kotlin/Jetpack Compose) with a browser-based emulator. Firebase Auth/Firestore and GitHub sync are also supported. Deploying a web app to Cloud Run is a separate step. Google support describes a separate daily Build allowance, distinct from standard Gemini API limits; exact entitlements can change.</p>
                <a href={AI_STUDIO_DOCS} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[10px] font-semibold text-sky-700 dark:text-sky-300">Official Build Mode docs <ExternalLink className="w-3 h-3" /></a>
              </div>
              <div className="h-px bg-neutral-200 dark:bg-neutral-800" />
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-neutral-900 dark:text-neutral-100"><Sparkles className="w-3.5 h-3.5" /> Antigravity · Individual</div>
                <p className="text-[11px] leading-5 text-neutral-600 dark:text-neutral-400">The free Individual plan includes parallel background agents, subagents, browser use, scheduled tasks, CLI/IDE access and included Gemini models, with a baseline hosted-agent quota refreshed weekly. A personal Gemini API key in the desktop app (v2.38+) applies to local conversations and commit-message generation; cloud conversations and other features continue using Antigravity plan quota.</p>
                <a href={ANTIGRAVITY_PRICING} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[10px] font-semibold text-sky-700 dark:text-sky-300">Official plan details <ExternalLink className="w-3 h-3" /></a>
              </div>
              <div className="h-px bg-neutral-200 dark:bg-neutral-800" />
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-neutral-900 dark:text-neutral-100"><Cloud className="w-3.5 h-3.5" /> Cloud Run</div>
                <p className="text-[11px] leading-5 text-neutral-600 dark:text-neutral-400">Container services, jobs and instances are subject to project/region quotas, available capacity and billing. No API key comparison can establish unlimited container creation.</p>
                <a href={CLOUD_RUN_QUOTAS} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[10px] font-semibold text-sky-700 dark:text-sky-300">Cloud Run quotas <ExternalLink className="w-3 h-3" /></a>
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-4 space-y-2">
            <div className="flex items-center gap-2">
              <LockKeyhole className="w-4 h-4 text-neutral-500" />
              <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">What “special” means</h3>
            </div>
            <p className="text-[11px] leading-5 text-neutral-600 dark:text-neutral-400">Google documents two key types. A standard key identifies a project for quota and billing but does not authenticate an IAM principal. An authorization key is bound to a service account and acts as that account on supported APIs.</p>
            <a href={GEMINI_DOCS} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[10px] font-semibold text-sky-700 dark:text-sky-300">Google key-type documentation <ExternalLink className="w-3 h-3" /></a>
          </section>
          <section className="rounded-xl border border-amber-300 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/25 p-4 space-y-2">
            <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200">
              <TriangleAlert className="w-4 h-4" />
              <h3 className="text-xs font-bold">Interpretation limits</h3>
            </div>
            <p className="text-[11px] leading-5 text-amber-900/80 dark:text-amber-200/80">A model catalogue is not proof of paid-tier inference, current quotas or successful generation. A future one-shot generation proof would consume quota and may bill; this version deliberately avoids it. Cloud Run create permissions require separate IAM-backed authorization, not a Gemini API-key probe.</p>
          </section>
        </aside>
      </div>

      {report && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <div className="text-[10px] uppercase tracking-[0.18em] font-bold text-cyan-700 dark:text-cyan-300">Audit evidence · {new Date(report.generatedAt).toLocaleString()}</div>
              <h3 className="mt-1 text-xl font-semibold text-neutral-950 dark:text-neutral-100">Credential comparison report</h3>
            </div>
            <button onClick={() => setReport(null)} className="text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100">Dismiss report</button>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
            <Metric label="Candidates" value={report.summary.candidatesTested} detail="Distinct keys inspected" />
            <Metric label="Gemini catalogues" value={report.summary.reachableGeminiCatalogues} detail="Includes baseline" />
            <Metric label="Authorization keys" value={report.summary.authorizationKeysConfirmed} detail="Google metadata confirmed" />
            <Metric label="High-risk identities" value={report.summary.highRiskServiceAccounts} detail="Sensitive direct roles found" />
            <Metric label="Quota limited" value={report.summary.quotaLimited} detail="Google returned HTTP 429" />
            <Metric label="Metadata inspected" value={report.summary.metadataInspected} detail="gcloud metadata reads" />
          </div>

          {report.baseline && (
            <div className="space-y-2">
              <h4 className="text-xs uppercase tracking-wider font-bold text-neutral-500">Standard control</h4>
              <AuditRecordCard record={report.baseline} isBaseline />
            </div>
          )}
          <div className="space-y-2">
            <h4 className="text-xs uppercase tracking-wider font-bold text-neutral-500">Candidate slots</h4>
            {report.candidates.map(record => (
              <AuditRecordCard
                key={record.fingerprint}
                record={record}
                comparison={comparisons.get(record.label)}
              />
            ))}
          </div>

          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-4">
            <div className="flex items-center gap-2 mb-3">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              <h4 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Test boundary and evidence summary</h4>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
              {[
                ['Inference requests', report.boundaries.inferenceRequestsMade],
                ['Cloud Run operations', report.boundaries.cloudRunResourceOperationsMade],
                ['IAM mutations', report.boundaries.iamMutationsMade],
                ['Container launches', report.boundaries.containerLaunchesMade],
                ['Raw keys persisted', report.boundaries.rawKeysPersisted ? 'Yes' : 'No']
              ].map(([label, value]) => (
                <div key={String(label)} className="rounded-lg bg-neutral-50 dark:bg-neutral-900 p-3">
                  <div className="text-[9px] uppercase tracking-wider text-neutral-500">{label}</div>
                  <div className="mt-1 text-sm font-semibold text-neutral-900 dark:text-neutral-100">{value}</div>
                </div>
              ))}
            </div>
            <ul className="mt-3 space-y-1.5">
              {report.boundaries.notes.map((note, index) => (
                <li key={index} className="text-[11px] leading-5 text-neutral-600 dark:text-neutral-400 flex items-start gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                  <span>{note}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-4 space-y-2">
            <h4 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Safe architecture opportunities</h4>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="rounded-lg bg-neutral-50 dark:bg-neutral-900 p-3">
                <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">Bounded agent pool</div>
                <p className="mt-1 text-[11px] leading-5 text-neutral-600 dark:text-neutral-400">Use BIG5 for signed zero-model-token agent coordination, with bounded leases, per-agent scopes and operator-approved task writes.</p>
              </div>
              <div className="rounded-lg bg-neutral-50 dark:bg-neutral-900 p-3">
                <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">Local-first execution</div>
                <p className="mt-1 text-[11px] leading-5 text-neutral-600 dark:text-neutral-400">Use local Ollama for routine implementation and analysis; route only selected planning/review tasks to an approved Gemini project with explicit rate and spend budgets.</p>
              </div>
              <div className="rounded-lg bg-neutral-50 dark:bg-neutral-900 p-3">
                <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">Dedicated inference identity</div>
                <p className="mt-1 text-[11px] leading-5 text-neutral-600 dark:text-neutral-400">For authorization keys, bind a dedicated least-privilege service account and restrict the key to the required Gemini or Vertex AI service. Keep Cloud Run deployments on a separate IAM-backed deploy identity.</p>
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
};
