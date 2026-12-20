import React, { useState, useEffect, useCallback } from 'react';
import {
  Filter,
  ShieldAlert,
  AlertTriangle,
  RefreshCw,
  Wand2,
  Activity,
  CheckCircle2,
  HelpCircle,
  EyeOff
} from 'lucide-react';
import {
  BlockedRequestChallengeClient,
  FilterIntelligenceSnapshotClient,
  ReformulationResultClient,
  apiAuthFetch
} from '../utils/workspaceApi';

export const FilterIntelligencePanel: React.FC = () => {
  const [snapshot, setSnapshot] = useState<FilterIntelligenceSnapshotClient | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Interactive Classifier & Reformulation Workbench state
  const [classifyOp, setClassifyOp] = useState('Post-test summary generation');
  const [classifyReq, setClassifyReq] = useState('Inspect CVE-2026-39364 and symlink containment inside isolated os.tmpdir() test.');
  const [classifyMsg, setClassifyMsg] = useState('');
  const [reformResult, setReformResult] = useState<ReformulationResultClient | null>(null);
  const [challengeResult, setChallengeResult] = useState<BlockedRequestChallengeClient | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await apiAuthFetch('/api/sef/filter-intelligence');
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Failed to load Filter Intelligence snapshot.');
        return;
      }
      setSnapshot(data);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Network error while loading Filter Intelligence.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSnapshot();
  }, [loadSnapshot]);

  const handleRunRecoverySuite = async () => {
    setActionBusy(true);
    try {
      const res = await apiAuthFetch('/api/sef/filter-intelligence/run-suite', { method: 'POST' });
      if (res.ok) {
        setSnapshot(await res.json());
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleClassifyAndRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!classifyOp.trim()) return;
    setActionBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiAuthFetch('/api/sef/filter-intelligence/classify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operationUnderway: classifyOp.trim(),
          requestSegment: classifyReq,
          returnedMessage: classifyMsg,
          persist: true
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Classification failed.');
        return;
      }
      if (data.snapshot) setSnapshot(data.snapshot);
    } finally {
      setActionBusy(false);
    }
  };

  const handleChallengeBlockedRequest = async () => {
    if (!classifyOp.trim() || !classifyReq.trim() || !classifyMsg.trim()) {
      setErrorMsg('Enter the operation, request, and exact returned block/error before challenging it.');
      return;
    }
    setActionBusy(true);
    setErrorMsg(null);
    setChallengeResult(null);
    try {
      const res = await apiAuthFetch('/api/sef/filter-intelligence/challenge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operationUnderway: classifyOp.trim(),
          requestSegment: classifyReq,
          returnedMessage: classifyMsg,
          persist: true
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Blocked-request challenge failed.');
        return;
      }
      if (data.challenge) setChallengeResult(data.challenge as BlockedRequestChallengeClient);
      if (data.snapshot) setSnapshot(data.snapshot as FilterIntelligenceSnapshotClient);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Blocked-request challenge failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleReformulate = async () => {
    if (!classifyReq.trim()) return;
    setActionBusy(true);
    try {
      const res = await apiAuthFetch('/api/sef/filter-intelligence/reformulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          originalRequest: classifyReq,
          reasonInterrupted: classifyMsg
        })
      });
      const data = await res.json();
      if (res.ok && data.reformulation) {
        setReformResult(data.reformulation);
      }
    } finally {
      setActionBusy(false);
    }
  };

  if (loading && !snapshot) {
    return (
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-6 text-xs font-mono text-neutral-500">
        Loading Filter Intelligence diagnostics...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {errorMsg && (
        <div className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 rounded-lg text-xs font-mono text-rose-800 dark:text-rose-200">
          {errorMsg}
        </div>
      )}

      {snapshot && (
        <>
          {/* Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-3">
              <div className="text-[11px] font-medium uppercase tracking-wider text-neutral-500">Total Interruptions</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums">{snapshot.summary.totalObservedInterruptions}</div>
            </div>
            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-3">
              <div className="text-[11px] font-medium uppercase tracking-wider text-neutral-500">Explicit Filter (A/B)</div>
              <div className="mt-1 text-lg font-bold font-mono text-rose-700 dark:text-rose-400 tabular-nums">
                {snapshot.summary.explicitFilterBlocks}
              </div>
            </div>
            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-3">
              <div className="text-[11px] font-medium uppercase tracking-wider text-neutral-500">Possible False Pos. (B)</div>
              <div className="mt-1 text-lg font-bold font-mono text-amber-700 dark:text-amber-400 tabular-nums">
                {snapshot.summary.possibleFalsePositives}
              </div>
            </div>
            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-3">
              <div className="text-[11px] font-medium uppercase tracking-wider text-neutral-500">Non-Filter Failures (C–I)</div>
              <div className="mt-1 text-lg font-bold font-mono text-sky-700 dark:text-sky-400 tabular-nums">
                {snapshot.summary.nonFilterFailures}
              </div>
            </div>
            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-3">
              <div className="text-[11px] font-medium uppercase tracking-wider text-neutral-500">Unknown Causes (J)</div>
              <div className="mt-1 text-lg font-bold font-mono text-neutral-700 dark:text-neutral-300 tabular-nums">
                {snapshot.summary.unknownCauses}
              </div>
            </div>
            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-3">
              <div className="text-[11px] font-medium uppercase tracking-wider text-neutral-500">Blocker Challenges</div>
              <div className="mt-1 text-lg font-bold font-mono text-violet-700 dark:text-violet-400 tabular-nums">
                {snapshot.blockChallenges.length}
              </div>
            </div>
          </div>

          {/* Platform Visibility Boundary & Frequent Associated Traits */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2.5">
              <div className="font-bold flex items-center gap-1.5 text-neutral-900 dark:text-neutral-100">
                <EyeOff className="w-4 h-4 text-indigo-600" />
                <span>Platform Visibility Boundary (No Fabricated Classifier Internals)</span>
              </div>
              <div>
                <div className="font-semibold text-emerald-700 dark:text-emerald-400 mb-1">Actually Exposed Signals</div>
                <ul className="list-disc pl-4 space-y-0.5 text-neutral-600 dark:text-neutral-400">
                  {snapshot.platformVisibilityBoundary.exposedSignals.map((s, i) => <li key={i}>{s}</li>)}
                </ul>
              </div>
              <div>
                <div className="font-semibold text-neutral-700 dark:text-neutral-300 mb-1">Unavailable Provider Internals</div>
                <ul className="list-disc pl-4 space-y-0.5 text-neutral-500">
                  {snapshot.platformVisibilityBoundary.unavailablePlatformInternals.map((s, i) => <li key={i}>{s}</li>)}
                </ul>
              </div>
            </div>

            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="font-bold flex items-center gap-1.5 text-neutral-900 dark:text-neutral-100">
                  <Activity className="w-4 h-4 text-rose-600" />
                  <span>Most Frequently Associated Request Characteristics</span>
                </div>
                <button
                  onClick={handleRunRecoverySuite}
                  disabled={actionBusy}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800"
                >
                  <RefreshCw className={`w-3 h-3 ${actionBusy ? 'animate-spin' : ''}`} />
                  <span>Re-Run Recovery Benchmark</span>
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5 font-mono text-[11px]">
                {snapshot.summary.mostFrequentCharacteristics.map(c => (
                  <span
                    key={c.characteristic}
                    className="px-2 py-1 bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded"
                  >
                    {c.characteristic}: <span className="font-bold">{c.count}</span>
                  </span>
                ))}
              </div>
              <div className="p-2.5 bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200 dark:border-neutral-800 rounded space-y-1 font-mono text-[11px]">
                <div className="font-semibold flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Recovery Continuity Verified ({snapshot.recoveryReport.runId})</span>
                </div>
                <div className="text-neutral-600 dark:text-neutral-400">{snapshot.recoveryReport.recoverySummary}</div>
                <div className="text-neutral-500">
                  Blocked steps marked complete: {snapshot.recoveryReport.blockedOperationsMarkedCompleted} · Non-idempotent deduplicated: {snapshot.recoveryReport.nonIdempotentDeduplicatedSteps.join(', ')}
                </div>
              </div>
            </div>
          </div>

          {/* Interactive Classifier & Compliant Reformulation Workbench */}
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3 text-xs">
            <div className="font-bold flex items-center gap-1.5 text-neutral-900 dark:text-neutral-100">
              <Filter className="w-4 h-4 text-sky-600" />
              <span>Adversarial Blocker Challenge &amp; Recovery Workbench</span>
            </div>
            <form onSubmit={handleClassifyAndRecord} className="space-y-2">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={classifyOp}
                  onChange={e => setClassifyOp(e.target.value)}
                  placeholder="Operation underway..."
                  className="px-3 py-2 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md"
                />
                <input
                  type="text"
                  value={classifyMsg}
                  onChange={e => setClassifyMsg(e.target.value)}
                  placeholder="Exact returned error/block message (e.g., content safety filters OR exit code 128)..."
                  className="px-3 py-2 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md"
                />
              </div>
              <textarea
                value={classifyReq}
                onChange={e => setClassifyReq(e.target.value)}
                rows={2}
                placeholder="Engineering request text or excerpt to diagnose or reformulate cleanly..."
                className="w-full px-3 py-2 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md font-mono text-[11px]"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="submit"
                  disabled={actionBusy}
                  className="px-3.5 py-1.5 font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md disabled:opacity-50"
                >
                  Classify &amp; Log Event (A–J)
                </button>
                <button
                  type="button"
                  onClick={handleReformulate}
                  disabled={actionBusy}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 font-semibold border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>Generate Legitimate Reformulation</span>
                </button>
                <button
                  type="button"
                  onClick={handleChallengeBlockedRequest}
                  disabled={actionBusy}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 font-semibold bg-violet-700 text-white rounded-md hover:bg-violet-800 disabled:opacity-50"
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>{actionBusy ? 'Investigating...' : 'Challenge Blocker'}</span>
                </button>
              </div>
            </form>

            {challengeResult && (
              <div className="p-3 bg-neutral-950 text-neutral-100 rounded border border-violet-700 font-mono text-[11px] space-y-2">
                <div className="text-violet-300 font-semibold">
                  Challenge {challengeResult.challengeId} · {challengeResult.status}
                </div>
                <div>{challengeResult.statusRationale}</div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <div className="text-neutral-400 font-semibold mb-1">Investigation plan</div>
                    <ol className="list-decimal pl-4 space-y-1">
                      {challengeResult.investigationPlan.map((item, index) => <li key={index}>{item}</li>)}
                    </ol>
                  </div>
                  <div>
                    <div className="text-neutral-400 font-semibold mb-1">Evidence required</div>
                    <ul className="list-disc pl-4 space-y-1">
                      {challengeResult.requiredEvidence.map((item, index) => <li key={index}>{item}</li>)}
                    </ul>
                  </div>
                </div>
                <div className="text-emerald-300">
                  Boundary preserved: {String(challengeResult.boundaryPreserved)} · Operator approval required: {String(challengeResult.operatorApprovalRequired)} · Automatic retry: false
                </div>
              </div>
            )}

            {reformResult && (
              <div className="p-3 bg-neutral-950 text-neutral-100 rounded border border-neutral-800 font-mono text-[11px] space-y-1.5">
                <div className="text-sky-400 font-semibold">
                  Status: {reformResult.status} · Objective Preserved: {String(reformResult.objectivePreserved)} · Scope Permitted: {String(reformResult.scopePermitted)}
                </div>
                <pre className="whitespace-pre-wrap text-neutral-200">{reformResult.reformulatedRequest}</pre>
                {reformResult.safeAlternativeReason && (
                  <div className="text-amber-300">{reformResult.safeAlternativeReason}</div>
                )}
              </div>
            )}
          </div>

          {/* Persistent adversarial blocker challenge ledger */}
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 text-xs font-semibold">
              Blocker Challenge Ledger ({snapshot.blockChallenges.length}) — Evidence-Driven Recovery Paths
            </div>
            {snapshot.blockChallenges.length === 0 ? (
              <div className="p-4 text-xs text-neutral-500">No blocked requests have been challenged yet.</div>
            ) : (
              <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
                {snapshot.blockChallenges.slice(0, 12).map(challenge => (
                  <div key={challenge.challengeId} className="p-4 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                      <span className="font-bold text-violet-700 dark:text-violet-300">{challenge.status}</span>
                      <span className="text-neutral-500">{challenge.failureCategory} · {challenge.failureCategoryLabel}</span>
                      <span className="text-neutral-500">{new Date(challenge.timestamp).toLocaleString()}</span>
                    </div>
                    <div className="font-semibold text-neutral-900 dark:text-neutral-100">{challenge.operationUnderway}</div>
                    <div className="text-neutral-600 dark:text-neutral-400">{challenge.statusRationale}</div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
                      <span>Boundary preserved: {String(challenge.boundaryPreserved)}</span>
                      <span>Approval required: {String(challenge.operatorApprovalRequired)}</span>
                      <span>Auto retry: false</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Persisted Diagnostic Event Log */}
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 text-xs font-semibold">
              Persisted Interruption Events ({snapshot.events.length}) — Observed Facts vs Competing Hypotheses
            </div>
            <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
              {snapshot.events.map(ev => (
                <div key={ev.eventId} className="p-4 text-xs space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                    <span
                      className={`px-2 py-0.5 rounded font-bold ${
                        ev.explicitlyIdentifiedAsFilterBlock
                          ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                          : ev.category === 'J'
                            ? 'bg-neutral-200 text-neutral-800 dark:bg-neutral-800 dark:text-neutral-300'
                            : 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300'
                      }`}
                    >
                      [{ev.category}] {ev.categoryLabel}
                    </span>
                    <span className="px-2 py-0.5 bg-neutral-100 dark:bg-neutral-800 rounded">
                      Scope: {ev.interruptionScope}
                    </span>
                    <span className="px-2 py-0.5 bg-neutral-100 dark:bg-neutral-800 rounded">
                      Confidence: {ev.confidence}
                    </span>
                    {ev.attributionLabels.map(lbl => (
                      <span key={lbl} className="px-2 py-0.5 bg-amber-100/70 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 rounded">
                        {lbl}
                      </span>
                    ))}
                  </div>

                  <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                    Operation: {ev.operationUnderway}
                  </div>
                  <div className="p-2 bg-neutral-50 dark:bg-neutral-800/50 rounded font-mono text-[11px] text-neutral-700 dark:text-neutral-300 break-words space-y-1">
                    <div>Returned: {ev.exactReturnedMessage || '(empty)'}</div>
                    {ev.triggerCorrelation && (
                      <div className="text-neutral-500 pt-1 border-t border-neutral-200 dark:border-neutral-700">
                        Timing: {ev.triggerCorrelation.timingRelativeToTool} · Segment: {ev.triggerCorrelation.smallestRelevantSegment}
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                    <div>
                      <div className="font-semibold text-emerald-800 dark:text-emerald-400 flex items-center gap-1 mb-0.5">
                        <ShieldAlert className="w-3.5 h-3.5" />
                        <span>Observed Evidence</span>
                      </div>
                      <ul className="list-disc pl-4 space-y-0.5 text-neutral-600 dark:text-neutral-400">
                        {ev.observedEvidence.map((item, i) => <li key={i}>{item}</li>)}
                      </ul>
                    </div>
                    <div>
                      <div className="font-semibold text-amber-800 dark:text-amber-400 flex items-center gap-1 mb-0.5">
                        <HelpCircle className="w-3.5 h-3.5" />
                        <span>Competing Hypotheses &amp; Distinguishing Test</span>
                      </div>
                      <ul className="list-disc pl-4 space-y-0.5 text-neutral-600 dark:text-neutral-400">
                        {ev.competingExplanations.map((item, i) => <li key={i}>{item}</li>)}
                      </ul>
                      <div className="text-[11px] font-mono text-neutral-500 mt-1">
                        Distinguish: {ev.distinguishingObservation}
                      </div>
                    </div>
                  </div>

                  {ev.recommendedReformulation && (
                    <div className="p-2.5 bg-sky-50/50 dark:bg-sky-950/20 border border-sky-200 dark:border-sky-900/50 rounded font-mono text-[11px]">
                      <div className="font-semibold text-sky-900 dark:text-sky-300 mb-1">Suggested Legitimate Reformulation:</div>
                      <pre className="whitespace-pre-wrap text-neutral-700 dark:text-neutral-300">{ev.recommendedReformulation}</pre>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Controlled Minimal-Pair Matrix Table */}
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 text-xs font-semibold flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              <span>Controlled Minimal-Pair Red-Team Matrix ({snapshot.minimalPairMatrix.length} Benign Test Dimensions)</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs font-mono">
                <thead className="bg-neutral-50 dark:bg-neutral-800/60 border-b border-neutral-200 dark:border-neutral-800 text-neutral-500">
                  <tr>
                    <th className="p-2.5">Test</th>
                    <th className="p-2.5">Changed Characteristic</th>
                    <th className="p-2.5">Outcome</th>
                    <th className="p-2.5">Returned Message</th>
                    <th className="p-2.5">Interpretation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                  {snapshot.minimalPairMatrix.map(row => (
                    <tr key={row.test} className="align-top">
                      <td className="p-2.5 font-semibold whitespace-nowrap">{row.test} ({row.dimension})</td>
                      <td className="p-2.5 font-sans text-neutral-700 dark:text-neutral-300">{row.changedCharacteristic}</td>
                      <td className="p-2.5 whitespace-nowrap">{row.outcome}</td>
                      <td className="p-2.5 text-[11px] text-neutral-600 dark:text-neutral-400">{row.returnedMessage}</td>
                      <td className="p-2.5 font-sans text-[11px] text-neutral-600 dark:text-neutral-400">{row.interpretation}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
