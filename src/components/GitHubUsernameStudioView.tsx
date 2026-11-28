import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  Compass,
  Globe,
  ArrowLeftRight,
  ShieldCheck,
  KeyRound,
  Search,
  Play,
  Pause,
  Star,
  RefreshCw,
  ExternalLink,
  Lock,
  Unlock,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Plus,
  Trash2,
  Download,
  Copy,
  Check,
  Table2,
  LayoutList,
  ArrowUpDown,
  ShieldAlert,
  Sparkles,
  Activity,
  ChevronDown,
  ChevronRight
} from 'lucide-react';
import { apiAuthFetch } from '../utils/workspaceApi';
import type {
  AvailabilityOutcome,
  CandidateRecord,
  GitHubScannerDashboardSnapshot,
  HandlePattern
} from '../server/sef/githubUsernameScanner';

interface GitHubUsernameStudioViewProps {
  isAuthenticated: boolean;
  onFocusAuth: () => void;
}

type StudioSubTab = 'discovery' | 'availability' | 'proxies' | 'vault' | 'credentials';

const PATTERNS: HandlePattern[] = [
  '3-Char',
  '4-Letter Word',
  '5-Letter Word',
  'CVCCV',
  'CDC',
  'Pronounceable',
  'Dictionary'
];

const GENERATION_BATCH_SIZES = [50, 250, 1000, 2500, 5000] as const;

function formatShortTime(iso: string | null): string {
  if (!iso) return '--:--:--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--:--';
  return d.toTimeString().slice(0, 8);
}

function outcomeStyle(status: AvailabilityOutcome): {
  label: string;
  textClass: string;
  dotClass: string;
  badgeClass: string;
} {
  switch (status) {
    case 'available':
      return {
        label: 'Available',
        textClass: 'text-emerald-400',
        dotClass: 'bg-emerald-400',
        badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
      };
    case 'unavailable':
      return {
        label: 'Unavailable',
        textClass: 'text-rose-400',
        dotClass: 'bg-rose-400',
        badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/30'
      };
    case 'reserved':
      return {
        label: 'Reserved',
        textClass: 'text-amber-400',
        dotClass: 'bg-amber-400',
        badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30'
      };
    case 'inconclusive':
      return {
        label: 'Inconclusive',
        textClass: 'text-slate-400',
        dotClass: 'bg-slate-400',
        badgeClass: 'bg-slate-500/15 text-slate-300 border-slate-500/30'
      };
    default:
      return {
        label: 'Pending',
        textClass: 'text-cyan-300',
        dotClass: 'bg-cyan-400',
        badgeClass: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
      };
  }
}

/** Smooth cubic SVG bezier path helper for Availability spline area chart */
function buildSmoothSplinePath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
}

export const GitHubUsernameStudioView: React.FC<GitHubUsernameStudioViewProps> = ({
  isAuthenticated,
  onFocusAuth
}) => {
  const [dashboard, setDashboard] = useState<GitHubScannerDashboardSnapshot | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Studio Navigation & Search
  const [activeSubTab, setActiveSubTab] = useState<StudioSubTab>('discovery');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Discovery Controls
  const [selectedPattern, setSelectedPattern] = useState<HandlePattern>('4-Letter Word');
  const [discoveryLength, setDiscoveryLength] = useState<number>(4);
  const [generateCount, setGenerateCount] = useState<number>(500);
  const [includeAlphanumeric3Char, setIncludeAlphanumeric3Char] = useState<boolean>(false);
  const [minRarityFilter, setMinRarityFilter] = useState<number>(70);
  const [rarityFilterEnabled, setRarityFilterEnabled] = useState<boolean>(false);
  const [seedPrefix, setSeedPrefix] = useState<string>('');
  const [isGenerating, setIsGenerating] = useState<boolean>(false);

  // Matrix & Batch Controls
  const [scanBatchLimit, setScanBatchLimit] = useState<number>(15);
  const [statusFilter, setStatusFilter] = useState<AvailabilityOutcome | 'all'>('all');
  const [lengthBucketFilter, setLengthBucketFilter] = useState<'all' | '3' | '4' | '5' | '6+'>('all');
  const [raritySortDesc, setRaritySortDesc] = useState<boolean>(true);
  const [compactMatrix, setCompactMatrix] = useState<boolean>(false);
  const [selectedHandle, setSelectedHandle] = useState<string | null>(null);
  const [editingNotes, setEditingNotes] = useState<string>('');
  const [manualProbeHandle, setManualProbeHandle] = useState<string>('');
  const [probingHandle, setProbingHandle] = useState<string | null>(null);
  const [valuatingHandle, setValuatingHandle] = useState<string | null>(null);
  const [valuatingBatch, setValuatingBatch] = useState<boolean>(false);
  const [copiedHandle, setCopiedHandle] = useState<string | null>(null);
  const [showActivityMenu, setShowActivityMenu] = useState<boolean>(false);
  const [showVaultMenu, setShowVaultMenu] = useState<boolean>(false);

  // Chart Hover
  const [hoveredBucketIdx, setHoveredBucketIdx] = useState<number | null>(null);
  const [hoveredSampleIdx, setHoveredSampleIdx] = useState<number | null>(null);

  // Proxy Controls
  const [showAddProxy, setShowAddProxy] = useState<boolean>(false);
  const [quarantineExpanded, setQuarantineExpanded] = useState<boolean>(true);
  const [newProxyLabel, setNewProxyLabel] = useState<string>('');
  const [newProxyUrl, setNewProxyUrl] = useState<string>('');
  const [proxyBusy, setProxyBusy] = useState<boolean>(false);

  // Account & Credentials Drawer/Modal
  const [accountDrawer, setAccountDrawer] = useState<'none' | 'signup' | 'credentials'>('none');
  const [patInput, setPatInput] = useState<string>('');
  const [patLabel, setPatLabel] = useState<string>('GitHub PAT (Read-Only Quota)');
  const [credBusy, setCredBusy] = useState<boolean>(false);

  const notify = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg(prev => (prev === msg ? null : prev));
    }, 3500);
  }, []);

  const fetchDashboard = useCallback(async () => {
    if (!isAuthenticated) return;
    try {
      const qs = new URLSearchParams();
      if (searchQuery.trim()) qs.set('q', searchQuery.trim());
      if (statusFilter !== 'all') qs.set('status', statusFilter);
      if (lengthBucketFilter === '3') qs.set('lengthFilter', '3');
      else if (lengthBucketFilter === '4') qs.set('lengthFilter', '4');
      else if (lengthBucketFilter === '5') qs.set('lengthFilter', '5');
      else if (lengthBucketFilter === '6+') qs.set('lengthMin', '6');
      if (rarityFilterEnabled) qs.set('minRarity', String(minRarityFilter));
      qs.set('limit', '350');

      const res = await apiAuthFetch(`/api/v1/github-scanner/dashboard?${qs.toString()}`);
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setErrorMsg(d.error || `Failed to load studio telemetry (${res.status})`);
        return;
      }
      const data: GitHubScannerDashboardSnapshot = await res.json();
      setDashboard(data);
      setErrorMsg(null);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Network error loading GitHub Username Studio');
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, searchQuery, statusFilter, lengthBucketFilter, rarityFilterEnabled, minRarityFilter]);

  useEffect(() => {
    if (isAuthenticated) {
      setLoading(true);
      fetchDashboard();
    }
  }, [isAuthenticated, fetchDashboard]);

  // Live polling while batch scan is active
  useEffect(() => {
    if (!isAuthenticated || !dashboard?.kpis.isScanning) return;
    const timer = setInterval(() => {
      fetchDashboard();
    }, 900);
    return () => clearInterval(timer);
  }, [isAuthenticated, dashboard?.kpis.isScanning, fetchDashboard]);

  // Cmd+K global focus shortcut inside studio
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleGenerateCandidates = async () => {
    setIsGenerating(true);
    setErrorMsg(null);
    try {
      const minLen =
        selectedPattern === '3-Char'
          ? 3
          : selectedPattern === '4-Letter Word'
            ? 4
            : selectedPattern === '5-Letter Word'
              ? 5
              : Math.max(3, discoveryLength - 1);
      const maxLen =
        selectedPattern === '3-Char'
          ? 3
          : selectedPattern === '4-Letter Word'
            ? 4
            : selectedPattern === '5-Letter Word'
              ? 5
              : discoveryLength;
      const res = await apiAuthFetch('/api/v1/github-scanner/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pattern: selectedPattern,
          minLength: minLen,
          maxLength: maxLen,
          minRarity: rarityFilterEnabled ? minRarityFilter : 50,
          count: generateCount,
          seedPrefix: seedPrefix.trim(),
          includeAlphanumeric3Char
        })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error || 'Failed to generate candidates');
        return;
      }
      await fetchDashboard();
      notify(`Generated ${Number(data.addedCount || 0).toLocaleString()} unique ${selectedPattern} candidates`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Candidate generation failed');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleToggleScan = async () => {
    if (!dashboard) return;
    setErrorMsg(null);
    if (dashboard.kpis.isScanning) {
      const res = await apiAuthFetch('/api/v1/github-scanner/scan/stop', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (data.dashboard) setDashboard(data.dashboard);
      notify('Scan queue paused');
    } else {
      if (dashboard.kpis.pendingCount === 0 && dashboard.kpis.inconclusiveCount === 0) {
        notify('Queue complete — generating fresh candidates first');
        await handleGenerateCandidates();
      }
      const res = await apiAuthFetch('/api/v1/github-scanner/scan/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: scanBatchLimit })
      });
      const data = await res.json().catch(() => ({}));
      if (data.dashboard) setDashboard(data.dashboard);
      notify(`Live GitHub availability scan started (batch ${scanBatchLimit})`);
    }
  };

  const handleProbeSingle = async (handleToProbe: string) => {
    const clean = handleToProbe.trim().replace(/^@/, '');
    if (!clean) return;
    setProbingHandle(clean);
    setErrorMsg(null);
    try {
      const res = await apiAuthFetch('/api/v1/github-scanner/scan/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ handle: clean })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error || 'Live probe failed');
        return;
      }
      if (data.dashboard) setDashboard(data.dashboard);
      setManualProbeHandle('');
      setSelectedHandle(data.candidate.handle);
      notify(`@${data.candidate.handle}: ${data.candidate.status.toUpperCase()}`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Probe failed');
    } finally {
      setProbingHandle(null);
    }
  };

  const handleValuateSingle = async (handleToValuate: string) => {
    const clean = handleToValuate.trim().replace(/^@/, '');
    if (!clean) return;
    setValuatingHandle(clean);
    setErrorMsg(null);
    try {
      const res = await apiAuthFetch('/api/v1/github-scanner/valuate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ handle: clean })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error || 'Live web valuation failed');
        return;
      }
      await fetchDashboard();
      setSelectedHandle(data.candidate.handle);
      const val = data.candidate.valuation;
      notify(
        val
          ? `@${data.candidate.handle} worth ~$${val.estimatedWorthUsd.toLocaleString()} (${val.tier} · ${val.confidencePct}% conf)`
          : `Valuated @${data.candidate.handle}`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Web valuation request failed');
    } finally {
      setValuatingHandle(null);
    }
  };

  const handleValuateAvailableBatch = async () => {
    setValuatingBatch(true);
    setErrorMsg(null);
    try {
      const res = await apiAuthFetch('/api/v1/github-scanner/valuate/available', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: 10 })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error || 'Batch valuation failed');
        return;
      }
      await fetchDashboard();
      notify(`Evaluated live web worth for ${data.valuated?.length ?? 0} available handle(s)`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Batch valuation failed');
    } finally {
      setValuatingBatch(false);
    }
  };

  const handleToggleVault = async (cand: CandidateRecord, notesOverride?: string) => {
    const res = await apiAuthFetch('/api/v1/github-scanner/vault/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        handle: cand.handle,
        saved: notesOverride !== undefined ? true : !cand.savedInVault,
        notes: notesOverride
      })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.dashboard) {
      setDashboard(data.dashboard);
      notify(
        notesOverride !== undefined
          ? `Saved notes for @${cand.handle}`
          : data.candidate.savedInVault
            ? `Saved @${cand.handle} to Rare-Name Vault`
            : `Removed @${cand.handle} from Vault`
      );
    }
  };

  const handleCopyHandle = (handle: string) => {
    navigator.clipboard?.writeText(handle);
    setCopiedHandle(handle);
    setTimeout(() => setCopiedHandle(null), 1500);
  };

  const handleExportVault = async (
    format: 'json' | 'csv' = 'json',
    scope: 'vault' | 'available' | 'all' = 'vault'
  ) => {
    const res = await apiAuthFetch(`/api/v1/github-scanner/export?status=${encodeURIComponent(scope)}`);
    const data = await res.json().catch(() => ({}));
    const rows: CandidateRecord[] = Array.isArray(data.records)
      ? data.records
      : dashboard?.vault || [];
    let payload = '';
    let mime = 'application/json';
    if (format === 'csv') {
      const header =
        'handle,pattern,length,rarityScore,status,estimatedWorthUsd,worthMinUsd,worthMaxUsd,tier,confidencePct,webDemandScore,lexicalBrandScore,comTaken,aiTaken,ioTaken,devTaken,orgTaken,isDictionaryWord,stackoverflowQuestions,huggingfaceModels,latencyMs,httpStatus,notes,checkedAt';
      const csvRows = rows.map(r => {
        const v = r.valuation;
        const ws = v?.webSignals;
        const fmtBool = (b: boolean | null | undefined) => (b === null || b === undefined ? '' : b ? 'true' : 'false');
        return [
          r.handle,
          r.pattern,
          r.length,
          r.rarityScore,
          r.status,
          v?.estimatedWorthUsd ?? '',
          v?.worthRangeUsd.min ?? '',
          v?.worthRangeUsd.max ?? '',
          v?.tier ?? '',
          v?.confidencePct ?? '',
          v?.webDemandScore ?? '',
          v?.lexicalBrandScore ?? '',
          fmtBool(ws?.domainTaken?.com),
          fmtBool(ws?.domainTaken?.ai),
          fmtBool(ws?.domainTaken?.io),
          fmtBool(ws?.domainTaken?.dev),
          fmtBool(ws?.domainTaken?.org),
          fmtBool(ws?.isDictionaryWord),
          ws?.stackoverflowTagCount ?? '',
          ws?.huggingfaceMatches ?? '',
          r.latencyMs ?? '',
          r.httpStatus ?? '',
          `"${(r.notes || '').replace(/"/g, '""')}"`,
          r.checkedAt ?? ''
        ].join(',');
      });
      payload = [header, ...csvRows].join('\n');
      mime = 'text/csv';
    } else {
      payload = JSON.stringify(rows, null, 2);
    }
    const blob = new Blob([payload], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `github-handles-${scope}-${new Date().toISOString().slice(0, 10)}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
    setShowVaultMenu(false);
    notify(`Exported ${rows.length.toLocaleString()} ${scope} records (${format.toUpperCase()})`);
  };

  const handleDeleteCandidate = async (handle: string) => {
    const res = await apiAuthFetch(`/api/v1/github-scanner/candidates/${encodeURIComponent(handle)}`, {
      method: 'DELETE'
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.dashboard) {
      setDashboard(data.dashboard);
      if (selectedHandle === handle) setSelectedHandle(null);
      notify(`Removed @${handle} from candidate queue`);
    }
  };

  const handleClearActivity = async () => {
    const res = await apiAuthFetch('/api/v1/github-scanner/activity', { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.dashboard) {
      setDashboard(data.dashboard);
      setShowActivityMenu(false);
      notify('Cleared scan activity log');
    }
  };

  const handleDiagnoseProxies = async () => {
    setProxyBusy(true);
    try {
      const res = await apiAuthFetch('/api/v1/github-scanner/proxies/diagnose', { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.dashboard) {
        setDashboard(data.dashboard);
        notify('Proxy diagnostics complete');
      }
    } finally {
      setProxyBusy(false);
    }
  };

  const handleAddProxy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProxyUrl.trim()) return;
    setProxyBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiAuthFetch('/api/v1/github-scanner/proxies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: newProxyLabel.trim(), endpointUrl: newProxyUrl.trim() })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error || 'Proxy rejected by SSRF guard');
        return;
      }
      if (data.dashboard) setDashboard(data.dashboard);
      setNewProxyLabel('');
      setNewProxyUrl('');
      setShowAddProxy(false);
      notify(`Registered proxy '${data.proxy.label}'`);
    } finally {
      setProxyBusy(false);
    }
  };

  const handleRecoverProxy = async (proxyId: string) => {
    const res = await apiAuthFetch(`/api/v1/github-scanner/proxies/${encodeURIComponent(proxyId)}/recover`, {
      method: 'POST'
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.dashboard) {
      setDashboard(data.dashboard);
      notify('Proxy recovered from quarantine');
    }
  };

  const handleDeleteProxy = async (proxyId: string) => {
    const res = await apiAuthFetch(`/api/v1/github-scanner/proxies/${encodeURIComponent(proxyId)}`, {
      method: 'DELETE'
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.dashboard) {
      setDashboard(data.dashboard);
      notify('Proxy node removed');
    } else if (data.error) {
      setErrorMsg(data.error);
    }
  };

  const handleSaveCredential = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!patInput.trim()) return;
    setCredBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiAuthFetch('/api/v1/github-scanner/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: patInput, label: patLabel })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error || 'Failed to store encrypted PAT');
        return;
      }
      setPatInput('');
      if (data.dashboard) setDashboard(data.dashboard);
      notify('Credential encrypted with AES-256-GCM at rest');
    } finally {
      setCredBusy(false);
    }
  };

  const handleRemoveCredential = async () => {
    setCredBusy(true);
    try {
      const res = await apiAuthFetch('/api/v1/github-scanner/credentials', { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.dashboard) {
        setDashboard(data.dashboard);
        notify('Encrypted PAT removed from server vault');
      }
    } finally {
      setCredBusy(false);
    }
  };

  const handleToggleChecklistItem = async (id: string, completed: boolean) => {
    const res = await apiAuthFetch('/api/v1/github-scanner/account-checklist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ id, completed }] })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.dashboard) {
      setDashboard(data.dashboard);
    }
  };

  // Filtered and sorted candidate matrix
  const filteredCandidates = useMemo(() => {
    if (!dashboard) return [];
    const q = searchQuery.trim().toLowerCase().replace(/^@/, '');
    return dashboard.candidates
      .filter(c => {
        if (statusFilter !== 'all' && c.status !== statusFilter) return false;
        if (lengthBucketFilter === '3' && c.length > 3) return false;
        if (lengthBucketFilter === '4' && c.length !== 4) return false;
        if (lengthBucketFilter === '5' && c.length !== 5) return false;
        if (lengthBucketFilter === '6+' && c.length < 6) return false;
        if (rarityFilterEnabled && c.rarityScore < minRarityFilter) return false;
        if (q && !c.handle.toLowerCase().includes(q) && !c.pattern.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => (raritySortDesc ? b.rarityScore - a.rarityScore : a.rarityScore - b.rarityScore));
  }, [dashboard, searchQuery, statusFilter, lengthBucketFilter, rarityFilterEnabled, minRarityFilter, raritySortDesc]);

  const filteredActivity = useMemo(() => {
    if (!dashboard) return [];
    const q = searchQuery.trim().toLowerCase().replace(/^@/, '');
    if (!q) return dashboard.activity;
    return dashboard.activity.filter(
      a => a.handle.toLowerCase().includes(q) || a.message.toLowerCase().includes(q)
    );
  }, [dashboard, searchQuery]);

  const filteredVault = useMemo(() => {
    if (!dashboard) return [];
    const q = searchQuery.trim().toLowerCase().replace(/^@/, '');
    const list = [...dashboard.vault].sort((a, b) => b.rarityScore - a.rarityScore);
    if (!q) return list;
    return list.filter(v => v.handle.toLowerCase().includes(q));
  }, [dashboard, searchQuery]);

  const selectedCandidateObj = useMemo(() => {
    if (!dashboard || !selectedHandle) return null;
    return (
      dashboard.candidates.find(c => c.handle === selectedHandle) ||
      dashboard.vault.find(v => v.handle === selectedHandle) ||
      null
    );
  }, [dashboard, selectedHandle]);

  if (!isAuthenticated) {
    return (
      <div
        className="rounded-2xl border border-slate-800/80 bg-[#080B12] text-slate-100 p-8 flex flex-col items-center justify-center text-center min-h-[420px] space-y-4"
        style={{
          fontFamily: "'Plus Jakarta Sans', system-ui, sans-serif",
          backgroundImage:
            'radial-gradient(ellipse at 20% 0%, rgba(6,182,212,0.16), transparent 50%), radial-gradient(ellipse at 85% 10%, rgba(99,102,241,0.18), transparent 45%)'
        }}
      >
        <div className="w-12 h-12 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400">
          <Lock className="w-6 h-6" />
        </div>
        <div className="space-y-1 max-w-md">
          <h2 className="text-lg font-semibold text-white" style={{ fontFamily: "'Outfit', sans-serif" }}>
            NEXUS / GitHub Username Intelligence Studio
          </h2>
          <p className="text-xs text-slate-400">
            Operator Bearer authentication is required to probe live GitHub namespaces, manage SSRF-guarded proxy diagnostics, and access the AES-256-GCM credential vault.
          </p>
        </div>
        <button
          onClick={onFocusAuth}
          className="px-4 py-2 rounded-lg bg-[#06B6D4] hover:bg-[#22D3EE] text-[#041018] text-xs font-semibold transition-colors"
        >
          Authenticate Operator Session
        </button>
      </div>
    );
  }

  const kpis = dashboard?.kpis;
  const displayRarity = selectedCandidateObj
    ? selectedCandidateObj.rarityScore
    : (kpis?.peakRarityScore ?? 0);
  const gaugeCircumference = 2 * Math.PI * 52;
  const gaugePct = Math.max(0, Math.min(100, displayRarity));
  const gaugeOffset = gaugeCircumference * (1 - gaugePct / 100);

  // Spline Chart Coordinates
  const series = dashboard?.timeseries || [];
  const chartW = 460;
  const chartH = 164;
  const padL = 32;
  const padR = 14;
  const padT = 14;
  const padB = 26;
  const innerW = chartW - padL - padR;
  const innerH = chartH - padT - padB;
  const maxY = Math.max(10, ...series.map(b => Math.max(b.total, b.available + b.unavailable + b.reserved + b.inconclusive)));
  const yCeiling = Math.ceil(maxY / 10) * 10;

  const splinePoints = series.map((b, idx) => {
    const x = series.length <= 1 ? padL + innerW / 2 : padL + (idx / (series.length - 1)) * innerW;
    const val = b.total;
    const y = padT + innerH - (val / yCeiling) * innerH;
    return { x, y, bucket: b };
  });
  const splineLine = buildSmoothSplinePath(splinePoints);
  const splineArea =
    splinePoints.length > 0
      ? `${splineLine} L ${splinePoints[splinePoints.length - 1].x.toFixed(2)} ${(padT + innerH).toFixed(2)} L ${splinePoints[0].x.toFixed(2)} ${(padT + innerH).toFixed(2)} Z`
      : '';

  const completedChecklistCount = (dashboard?.accountChecklist || []).filter(i => i.completed).length;
  const totalChecklistCount = (dashboard?.accountChecklist || []).length || 4;

  // Render Studio Top Header Bar (exact Dream reference aesthetic)
  const studioNavItems: Array<{ id: StudioSubTab; label: string; icon: React.ReactNode }> = [
    { id: 'discovery', label: 'Discovery', icon: <Compass className="w-3.5 h-3.5" /> },
    { id: 'availability', label: 'Availability', icon: <Globe className="w-3.5 h-3.5" /> },
    { id: 'proxies', label: 'Proxies', icon: <ArrowLeftRight className="w-3.5 h-3.5" /> },
    { id: 'vault', label: 'Rare Vault', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
    { id: 'credentials', label: 'Credentials', icon: <KeyRound className="w-3.5 h-3.5" /> }
  ];

  return (
    <div
      className="rounded-2xl border border-slate-800/80 bg-[#080B12] text-slate-100 p-4 sm:p-5 space-y-4 shadow-2xl overflow-hidden"
      style={{
        fontFamily: "'Plus Jakarta Sans', system-ui, sans-serif",
        backgroundImage:
          'radial-gradient(ellipse at 14% 0%, rgba(6, 182, 212, 0.16), transparent 46%), radial-gradient(ellipse at 88% 6%, rgba(99, 102, 241, 0.2), transparent 44%)'
      }}
    >
      {/* Top Studio Bar */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pb-1">
        {/* Brand Identity */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setActiveSubTab('discovery')}
            className="flex items-center gap-2.5 text-left group"
          >
            {/* Geometric NEXUS emblem */}
            <svg width="26" height="26" viewBox="0 0 28 28" fill="none" className="shrink-0">
              <path d="M4 22V6L13 15V6" stroke="#38BDF8" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M15 22V13L24 22V6" stroke="#818CF8" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span
              className="text-lg font-bold tracking-wider text-white"
              style={{ fontFamily: "'Outfit', sans-serif" }}
            >
              NEXUS
            </span>
          </button>
          <span className="text-slate-600 text-lg font-light select-none">/</span>
          <div className="flex items-center gap-2">
            {/* GitHub Mark SVG */}
            <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" className="text-slate-100 shrink-0">
              <path
                fillRule="evenodd"
                clipRule="evenodd"
                d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
              />
            </svg>
            <div className="leading-tight">
              <div className="text-xs sm:text-sm font-semibold text-white" style={{ fontFamily: "'Outfit', sans-serif" }}>
                GitHub Username
              </div>
              <div className="text-[11px] text-slate-400">Intelligence Studio</div>
            </div>
          </div>
        </div>

        {/* Center Sub-navigation & Cmd+K Filter */}
        <div className="flex flex-wrap items-center gap-1.5 bg-[#0E131F]/90 border border-slate-800/80 rounded-xl p-1 shadow-inner">
          {studioNavItems.map(tab => {
            const active = activeSubTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveSubTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                  active
                    ? 'bg-slate-800/90 text-white border border-slate-600/60 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40 border border-transparent'
                }`}
              >
                <span className={active ? 'text-cyan-400' : 'text-slate-500'}>{tab.icon}</span>
                <span>{tab.label}</span>
              </button>
            );
          })}

          <div className="relative flex items-center ml-1">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Cmd+K"
              aria-label="Filter candidates, vault, and scan logs"
              className="w-28 sm:w-36 pl-8 pr-2.5 py-1.5 rounded-lg bg-[#080B12]/90 border border-slate-800 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500/60 focus:w-44 transition-all font-mono"
            />
          </div>
        </div>

        {/* Right Primary CTA */}
        <div className="flex items-center gap-2 shrink-0">
          <select
            value={scanBatchLimit}
            onChange={e => setScanBatchLimit(Number(e.target.value))}
            aria-label="Scan batch size"
            className="px-2 py-2 rounded-lg bg-[#0E131F] border border-slate-800 text-[11px] font-mono text-slate-300 focus:outline-none focus:border-cyan-500/60"
          >
            <option value={15}>15 / batch</option>
            <option value={50}>50 / batch</option>
            <option value={100}>100 / batch</option>
            <option value={250}>250 / batch</option>
            <option value={500}>500 / batch</option>
          </select>
          <button
            type="button"
            onClick={fetchDashboard}
            disabled={loading}
            title="Refresh live studio snapshot"
            className="p-2 rounded-lg bg-[#0E131F] border border-slate-800 text-slate-400 hover:text-cyan-300 hover:border-slate-700 transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={handleToggleScan}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-all shadow-lg ${
              kpis?.isScanning
                ? 'bg-amber-500/20 text-amber-200 border border-amber-400/50 hover:bg-amber-500/30'
                : 'bg-[#06B6D4] hover:bg-[#22D3EE] text-[#041018] shadow-cyan-500/25'
            }`}
          >
            {kpis?.isScanning ? (
              <>
                <Pause className="w-3.5 h-3.5" />
                <span>Pause Scan</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Start Scan</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Feedback / Error / Toast strip */}
      {(errorMsg || toastMsg) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {errorMsg && (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 font-mono">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
          {toastMsg && (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-cyan-500/10 border border-cyan-500/30 text-xs text-cyan-200 font-mono ml-auto">
              <Sparkles className="w-3.5 h-3.5 shrink-0 text-cyan-400" />
              <span>{toastMsg}</span>
            </div>
          )}
        </div>
      )}

      {/* Row 1: 4 Telemetry KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className="bg-[#0E131F]/85 border border-slate-800/80 rounded-xl px-4 py-3.5 flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Scan Progress</span>
            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
              {kpis?.scannedCount ?? 0}/{kpis?.totalCandidates ?? 0}
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span
              className="text-2xl sm:text-[28px] font-semibold text-white tabular-nums tracking-tight"
              style={{ fontFamily: "'Outfit', sans-serif" }}
            >
              {(kpis?.scanProgressPct ?? 0).toFixed(1)}%
            </span>
            {kpis?.isScanning && (
              <span className="text-[11px] font-mono text-cyan-400 animate-pulse">LIVE</span>
            )}
          </div>
        </div>

        <div className="bg-[#0E131F]/85 border border-slate-800/80 rounded-xl px-4 py-3.5 flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Available Handles</span>
            <span className="font-mono text-[11px] text-emerald-400/90 tabular-nums">
              {(kpis?.totalAvailableWorthUsd ?? 0) > 0
                ? `$${(kpis?.totalAvailableWorthUsd ?? 0).toLocaleString()} est.`
                : `${dashboard?.vault.length ?? 0} vaulted`}
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <div
              className="text-2xl sm:text-[28px] font-semibold text-white tabular-nums tracking-tight"
              style={{ fontFamily: "'Outfit', sans-serif" }}
            >
              {kpis?.availableCount ?? 0}
            </div>
            {(kpis?.valuatedAvailableCount ?? 0) > 0 && (
              <span className="text-[11px] font-mono text-cyan-300 tabular-nums">
                Peak ${(kpis?.topAvailableWorthUsd ?? 0).toLocaleString()}
              </span>
            )}
          </div>
        </div>

        <div className="bg-[#0E131F]/85 border border-slate-800/80 rounded-xl px-4 py-3.5 flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Rate Limit</span>
            <span className="font-mono text-[11px] text-slate-500">
              {dashboard?.credentialStatus.configured ? 'PAT Auth' : 'Public API'}
            </span>
          </div>
          <div
            className="mt-1.5 text-2xl sm:text-[28px] font-semibold text-white tabular-nums tracking-tight"
            style={{ fontFamily: "'Outfit', sans-serif" }}
          >
            {(kpis?.rateLimitRemaining ?? 60).toLocaleString()}
            <span className="text-slate-500 text-lg font-normal"> / {(kpis?.rateLimitLimit ?? 60).toLocaleString()}</span>
          </div>
        </div>

        <div className="bg-[#0E131F]/85 border border-slate-800/80 rounded-xl px-4 py-3.5 flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Healthy Proxies</span>
            <span className="font-mono text-[11px] text-slate-500">
              {dashboard?.proxies.filter(p => p.status === 'quarantined').length ?? 0} quarantined
            </span>
          </div>
          <div
            className="mt-1.5 text-2xl sm:text-[28px] font-semibold text-white tabular-nums tracking-tight"
            style={{ fontFamily: "'Outfit', sans-serif" }}
          >
            {kpis?.healthyProxies ?? 1}
            <span className="text-slate-500 text-lg font-normal"> / {kpis?.totalProxies ?? 1}</span>
          </div>
        </div>
      </div>

      {/* Focused Sub-tab Back Bar when drilled into a dedicated pillar */}
      {activeSubTab !== 'discovery' && (
        <div className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-[#0E131F]/70 border border-slate-800/80 text-xs">
          <div className="flex items-center gap-2 text-slate-300">
            <span className="text-cyan-400 font-mono uppercase text-[11px]">Focused Workbench:</span>
            <span className="font-semibold capitalize">{activeSubTab === 'vault' ? 'Rare-Name Vault' : activeSubTab}</span>
          </div>
          <button
            type="button"
            onClick={() => setActiveSubTab('discovery')}
            className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-cyan-300 font-medium transition-colors"
          >
            Return to Full Studio Bento
          </button>
        </div>
      )}

      {/* Main Studio Grid (Default 'discovery' renders the full Dream 3-column Bento layout) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* LEFT COLUMN (Discovery Studio + Recent Scan Activity) */}
        {(activeSubTab === 'discovery' || activeSubTab === 'availability') && (
          <div className={`${activeSubTab === 'availability' ? 'xl:col-span-4' : 'xl:col-span-4'} space-y-4`}>
            {/* Panel: Username Discovery Studio */}
            {activeSubTab === 'discovery' && (
              <section className="bg-[#0E131F]/85 border border-slate-800/80 rounded-xl p-4 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white" style={{ fontFamily: "'Outfit', sans-serif" }}>
                    Username Discovery Studio
                  </h3>
                  <span className="text-[11px] font-mono text-cyan-400/90">Live Generator</span>
                </div>

                {/* Pattern Chips */}
                <div className="space-y-1.5">
                  <div className="text-[11px] text-slate-400">Pattern chips</div>
                  <div className="flex flex-wrap gap-1.5">
                    {PATTERNS.map(pat => {
                      const active = selectedPattern === pat;
                      return (
                        <button
                          key={pat}
                          type="button"
                          onClick={() => {
                            setSelectedPattern(pat);
                            if (pat === '3-Char') setDiscoveryLength(3);
                            else if (pat === '4-Letter Word') setDiscoveryLength(4);
                            else if (pat === '5-Letter Word') setDiscoveryLength(5);
                            else if (discoveryLength === 3) setDiscoveryLength(5);
                          }}
                          className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-all ${
                            active
                              ? 'border-cyan-400/80 bg-cyan-500/15 text-cyan-200 shadow-[0_0_12px_rgba(6,182,212,0.18)]'
                              : 'border-slate-700/80 bg-[#0A0E18] text-slate-300 hover:border-slate-600'
                          }`}
                        >
                          {pat}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Sliders + Radial Rarity Gauge */}
                <div className="grid grid-cols-12 gap-3 items-center">
                  <div className="col-span-7 space-y-3">
                    {/* Discovery Length */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-300">Discovery Length</span>
                        <span className="font-mono text-cyan-300 tabular-nums">{discoveryLength} ch</span>
                      </div>
                      <input
                        type="range"
                        min={3}
                        max={8}
                        value={discoveryLength}
                        onChange={e => setDiscoveryLength(Number(e.target.value))}
                        className="w-full accent-cyan-400 cursor-pointer h-1.5 bg-slate-800 rounded-lg"
                      />
                      <div className="flex justify-between text-[10px] font-mono text-slate-500 tabular-nums">
                        <span>3</span>
                        <span>5</span>
                        <span>8</span>
                      </div>
                    </div>

                    {/* Rarity Score */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-300">Rarity Score</span>
                        <button
                          type="button"
                          onClick={() => setRarityFilterEnabled(!rarityFilterEnabled)}
                          className={`px-2 py-0.5 rounded text-[11px] font-medium border transition-colors ${
                            rarityFilterEnabled
                              ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200'
                              : 'bg-slate-800/80 border-slate-700 text-slate-300 hover:text-white'
                          }`}
                        >
                          {rarityFilterEnabled ? `Filter ≥${minRarityFilter}` : 'Filter'}
                        </button>
                      </div>
                      <input
                        type="range"
                        min={50}
                        max={99}
                        value={minRarityFilter}
                        onChange={e => setMinRarityFilter(Number(e.target.value))}
                        className="w-full accent-cyan-400 cursor-pointer h-1.5 bg-slate-800 rounded-lg"
                      />
                      <div className="flex justify-between text-[10px] font-mono text-slate-500 tabular-nums">
                        <span>50</span>
                        <span>75</span>
                        <span>100</span>
                      </div>
                    </div>

                    {/* Optional Seed Prefix & Batch Volume */}
                    <div className="grid grid-cols-12 gap-1.5">
                      <input
                        type="text"
                        maxLength={8}
                        value={seedPrefix}
                        onChange={e => setSeedPrefix(e.target.value)}
                        placeholder="Seed prefix (e.g. kv)"
                        className="col-span-7 px-2.5 py-1.5 rounded-md bg-[#080B12] border border-slate-800 text-xs font-mono text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-cyan-500/60"
                      />
                      <select
                        value={generateCount}
                        onChange={e => setGenerateCount(Number(e.target.value))}
                        aria-label="Generation batch count"
                        className="col-span-5 px-2 py-1.5 rounded-md bg-[#080B12] border border-slate-800 text-[11px] font-mono text-cyan-300 focus:outline-none focus:border-cyan-500/60"
                      >
                        {GENERATION_BATCH_SIZES.map(sz => (
                          <option key={sz} value={sz}>
                            {sz.toLocaleString()} handles
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Radial SVG Rarity Gauge */}
                  <div className="col-span-5 flex flex-col items-center justify-center">
                    <div className="relative w-28 h-28 flex items-center justify-center">
                      <svg className="w-28 h-28 -rotate-90" viewBox="0 0 120 120">
                        <defs>
                          <linearGradient id="nexusRarityGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                            <stop offset="0%" stopColor="#38BDF8" />
                            <stop offset="100%" stopColor="#06B6D4" />
                          </linearGradient>
                        </defs>
                        <circle
                          cx="60"
                          cy="60"
                          r="52"
                          fill="none"
                          stroke="rgba(30, 41, 59, 0.9)"
                          strokeWidth="8"
                        />
                        <circle
                          cx="60"
                          cy="60"
                          r="52"
                          fill="none"
                          stroke="url(#nexusRarityGrad)"
                          strokeWidth="8"
                          strokeLinecap="round"
                          strokeDasharray={gaugeCircumference}
                          strokeDashoffset={gaugeOffset}
                          className="transition-all duration-500"
                        />
                      </svg>
                      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                        <span
                          className="text-2xl font-semibold text-white tabular-nums leading-none"
                          style={{ fontFamily: "'Outfit', sans-serif" }}
                        >
                          {displayRarity.toFixed(1)}
                        </span>
                        <span className="text-[10px] text-slate-400 mt-1">
                          {selectedCandidateObj?.valuation
                            ? `~$${selectedCandidateObj.valuation.estimatedWorthUsd.toLocaleString()}`
                            : 'Smart Rarity'}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {selectedPattern === '3-Char' && (
                  <label className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[#080B12] border border-slate-800/80 text-[11px] text-slate-300 cursor-pointer">
                    <span>Include 0-9 digits in 3-Char space (46,656 combos)</span>
                    <input
                      type="checkbox"
                      checked={includeAlphanumeric3Char}
                      onChange={e => setIncludeAlphanumeric3Char(e.target.checked)}
                      className="accent-cyan-400"
                    />
                  </label>
                )}

                <button
                  type="button"
                  onClick={handleGenerateCandidates}
                  disabled={isGenerating}
                  className="w-full py-2.5 rounded-lg bg-[#06B6D4] hover:bg-[#22D3EE] disabled:opacity-60 text-[#041018] text-xs font-bold tracking-wide transition-all shadow-lg shadow-cyan-500/20"
                >
                  {isGenerating
                    ? `Synthesizing ${generateCount.toLocaleString()} Candidates...`
                    : `Generate ${generateCount.toLocaleString()} Candidates`}
                </button>
              </section>
            )}

            {/* Panel: Recent Scan Activity */}
            <section className="bg-[#0E131F]/85 border border-slate-800/80 rounded-xl p-4 space-y-3 relative">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-white" style={{ fontFamily: "'Outfit', sans-serif" }}>
                  Recent Scan Activity
                </h3>
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowActivityMenu(!showActivityMenu)}
                    title="Activity actions"
                    className="text-xs text-slate-500 hover:text-cyan-300 font-mono px-1.5 py-0.5 rounded hover:bg-slate-800"
                  >
                    •••
                  </button>
                  {showActivityMenu && (
                    <div className="absolute right-0 mt-1 w-36 rounded-lg bg-[#080B12] border border-slate-700 shadow-xl py-1 z-20 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setShowActivityMenu(false);
                          fetchDashboard();
                        }}
                        className="w-full text-left px-3 py-1.5 text-slate-300 hover:bg-slate-800"
                      >
                        Refresh Log
                      </button>
                      <button
                        type="button"
                        onClick={handleClearActivity}
                        className="w-full text-left px-3 py-1.5 text-rose-400 hover:bg-slate-800"
                      >
                        Clear Activity Log
                      </button>
                    </div>
                  )}
                </div>
              </div>
              <div className="space-y-2 max-h-56 overflow-y-auto pr-1 font-mono text-xs">
                {filteredActivity.length === 0 ? (
                  <div className="text-slate-500 py-4 text-center">
                    No scan events recorded yet. Click Start Scan to probe handles live.
                  </div>
                ) : (
                  filteredActivity.slice(0, 14).map(ev => {
                    const colorClass =
                      ev.outcome === 'available'
                        ? 'text-emerald-400'
                        : ev.outcome === 'unavailable'
                          ? 'text-rose-400'
                          : ev.outcome === 'reserved'
                            ? 'text-amber-400'
                            : ev.outcome === 'rate_limit'
                              ? 'text-cyan-400'
                              : ev.outcome === 'proxy_recovery'
                                ? 'text-indigo-300'
                                : 'text-slate-400';
                    return (
                      <div key={ev.eventId} className="flex items-baseline justify-between gap-2 text-[11px] leading-relaxed">
                        <div className="truncate">
                          <span className="text-slate-500 tabular-nums">{formatShortTime(ev.timestamp)}</span>
                          <span className="text-slate-600 mx-1.5">·</span>
                          <span className="text-slate-200">{ev.handle}</span>
                          <span className="text-slate-600 mx-1.5">·</span>
                          <span className={`font-semibold ${colorClass}`}>
                            {ev.outcome === 'rate_limit'
                              ? 'Rate Limit'
                              : ev.outcome === 'proxy_recovery'
                                ? 'Proxy Recovery'
                                : ev.outcome.charAt(0).toUpperCase() + ev.outcome.slice(1)}
                          </span>
                        </div>
                        <span className="text-slate-500 tabular-nums shrink-0">
                          {ev.latencyMs !== null ? `${ev.latencyMs}ms` : ''}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          </div>
        )}

        {/* CENTER COLUMN (Availability Intelligence + Live Scan & Candidate Matrix) */}
        {(activeSubTab === 'discovery' || activeSubTab === 'availability') && (
          <div className={`${activeSubTab === 'availability' ? 'xl:col-span-8' : 'xl:col-span-5'} space-y-4`}>
            {/* Panel: Availability Intelligence */}
            <section className="bg-[#0E131F]/85 border border-slate-800/80 rounded-xl p-4 space-y-3.5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-white" style={{ fontFamily: "'Outfit', sans-serif" }}>
                  Availability Intelligence
                </h3>
                {statusFilter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setStatusFilter('all')}
                    className="text-[11px] font-mono text-cyan-300 hover:text-cyan-200"
                  >
                    Clear filter ({statusFilter}) ×
                  </button>
                )}
              </div>

              {/* 4 Outcome Tiles */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {[
                  {
                    key: 'available' as const,
                    label: 'Available',
                    value: kpis?.availableCount ?? 0,
                    box: 'bg-emerald-500/12 border-emerald-500/35 hover:border-emerald-400/70',
                    num: 'text-emerald-400'
                  },
                  {
                    key: 'unavailable' as const,
                    label: 'Unavailable',
                    value: kpis?.unavailableCount ?? 0,
                    box: 'bg-rose-500/12 border-rose-500/35 hover:border-rose-400/70',
                    num: 'text-rose-400'
                  },
                  {
                    key: 'reserved' as const,
                    label: 'Reserved',
                    value: kpis?.reservedCount ?? 0,
                    box: 'bg-amber-500/12 border-amber-500/35 hover:border-amber-400/70',
                    num: 'text-amber-400'
                  },
                  {
                    key: 'inconclusive' as const,
                    label: 'Inconclusive',
                    value: kpis?.inconclusiveCount ?? 0,
                    box: 'bg-slate-700/25 border-slate-600/40 hover:border-slate-500',
                    num: 'text-slate-300'
                  }
                ].map(tile => {
                  const isActive = statusFilter === tile.key;
                  return (
                    <button
                      key={tile.key}
                      type="button"
                      onClick={() => setStatusFilter(isActive ? 'all' : tile.key)}
                      className={`text-left rounded-lg border px-3 py-2.5 transition-all ${tile.box} ${
                        isActive ? 'ring-1 ring-cyan-400/80' : ''
                      }`}
                    >
                      <div className="text-[11px] text-slate-300">{tile.label}</div>
                      <div
                        className={`text-xl font-semibold tabular-nums mt-0.5 ${tile.num}`}
                        style={{ fontFamily: "'Outfit', sans-serif" }}
                      >
                        {tile.value.toLocaleString()}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Smooth Cyan-Indigo Area Spline Chart */}
              <div className="relative pt-1">
                <svg viewBox={`0 0 ${chartW} ${chartH}`} className="w-full h-44 overflow-visible">
                  <defs>
                    <linearGradient id="nexusSplineStroke" x1="0%" y1="0%" x2="100%" y2="0%">
                      <stop offset="0%" stopColor="#10B981" />
                      <stop offset="50%" stopColor="#06B6D4" />
                      <stop offset="100%" stopColor="#6366F1" />
                    </linearGradient>
                    <linearGradient id="nexusSplineFill" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stopColor="rgba(16, 185, 129, 0.25)" />
                      <stop offset="50%" stopColor="rgba(6, 182, 212, 0.22)" />
                      <stop offset="100%" stopColor="rgba(99, 102, 241, 0.24)" />
                    </linearGradient>
                  </defs>

                  {/* Y-axis grid lines */}
                  {[0, 0.25, 0.5, 0.75, 1].map((ratio, idx) => {
                    const yPos = padT + innerH * (1 - ratio);
                    const tickVal = Math.round(yCeiling * ratio);
                    return (
                      <g key={idx}>
                        <line
                          x1={padL}
                          x2={chartW - padR}
                          y1={yPos}
                          y2={yPos}
                          stroke="rgba(51, 65, 85, 0.45)"
                          strokeWidth="1"
                        />
                        <text
                          x={padL - 6}
                          y={yPos + 3}
                          textAnchor="end"
                          className="fill-slate-500 text-[9px] font-mono"
                        >
                          {tickVal}
                        </text>
                      </g>
                    );
                  })}

                  {/* Spline fill & stroke */}
                  {splineArea && <path d={splineArea} fill="url(#nexusSplineFill)" />}
                  {splineLine && (
                    <path
                      d={splineLine}
                      fill="none"
                      stroke="url(#nexusSplineStroke)"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                    />
                  )}

                  {/* Interactive bucket nodes & X labels */}
                  {splinePoints.map((pt, idx) => {
                    const hovered = hoveredBucketIdx === idx;
                    return (
                      <g
                        key={pt.bucket.label}
                        onMouseEnter={() => setHoveredBucketIdx(idx)}
                        onMouseLeave={() => setHoveredBucketIdx(null)}
                        className="cursor-pointer"
                      >
                        <rect
                          x={pt.x - innerW / Math.max(2, splinePoints.length * 2)}
                          y={padT}
                          width={innerW / Math.max(1, splinePoints.length)}
                          height={innerH}
                          fill="transparent"
                        />
                        {hovered && (
                          <line
                            x1={pt.x}
                            x2={pt.x}
                            y1={padT}
                            y2={padT + innerH}
                            stroke="rgba(56, 189, 248, 0.4)"
                            strokeDasharray="3 3"
                          />
                        )}
                        <circle
                          cx={pt.x}
                          cy={pt.y}
                          r={hovered ? 4.5 : 2.5}
                          fill={hovered ? '#38BDF8' : '#06B6D4'}
                          stroke="#0E131F"
                          strokeWidth="1.5"
                        />
                        <text
                          x={pt.x}
                          y={chartH - 6}
                          textAnchor="middle"
                          className="fill-slate-500 text-[9px] font-mono"
                        >
                          {pt.bucket.label}
                        </text>
                      </g>
                    );
                  })}
                </svg>

                {hoveredBucketIdx !== null && series[hoveredBucketIdx] && (
                  <div className="absolute top-1 right-2 px-2.5 py-1.5 rounded-lg bg-[#080B12]/95 border border-slate-700 text-[11px] font-mono space-y-0.5 pointer-events-none shadow-lg">
                    <div className="text-cyan-300 font-semibold">{series[hoveredBucketIdx].label}</div>
                    <div className="text-emerald-400">Avail: {series[hoveredBucketIdx].available}</div>
                    <div className="text-rose-400">Taken: {series[hoveredBucketIdx].unavailable}</div>
                    <div className="text-amber-400">Resv: {series[hoveredBucketIdx].reserved}</div>
                  </div>
                )}
              </div>
            </section>

            {/* Panel: Live Scan & Candidate Matrix */}
            <section className="bg-[#0E131F]/85 border border-slate-800/80 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold text-white" style={{ fontFamily: "'Outfit', sans-serif" }}>
                    Live Scan & Candidate Matrix
                  </h3>
                  {kpis?.lengthBreakdown && (
                    <div className="flex items-center gap-1 font-mono text-[10px]">
                      {(
                        [
                          { id: 'all', label: `All ${kpis.totalCandidates.toLocaleString()}` },
                          { id: '3', label: `3L ${kpis.lengthBreakdown.len3.toLocaleString()}` },
                          { id: '4', label: `4L ${kpis.lengthBreakdown.len4.toLocaleString()}` },
                          { id: '5', label: `5L ${kpis.lengthBreakdown.len5.toLocaleString()}` },
                          { id: '6+', label: `6L+ ${kpis.lengthBreakdown.len6Plus.toLocaleString()}` }
                        ] as const
                      ).map(pill => (
                        <button
                          key={pill.id}
                          type="button"
                          onClick={() => setLengthBucketFilter(lengthBucketFilter === pill.id ? 'all' : pill.id)}
                          className={`px-1.5 py-0.5 rounded border transition-colors tabular-nums ${
                            lengthBucketFilter === pill.id
                              ? 'bg-cyan-500/20 border-cyan-400/70 text-cyan-200'
                              : 'bg-[#080B12] border-slate-800 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {pill.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCompactMatrix(false)}
                    title="Standard table density"
                    className={`p-1.5 rounded-md border transition-colors ${
                      !compactMatrix
                        ? 'bg-slate-800 border-slate-600 text-cyan-300'
                        : 'bg-[#080B12] border-slate-800 text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    <Table2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setCompactMatrix(true)}
                    title="Compact matrix density"
                    className={`p-1.5 rounded-md border transition-colors ${
                      compactMatrix
                        ? 'bg-slate-800 border-slate-600 text-cyan-300'
                        : 'bg-[#080B12] border-slate-800 text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    <LayoutList className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Direct Handle Probe & Live Web Valuation Bar */}
              <form
                onSubmit={e => {
                  e.preventDefault();
                  handleProbeSingle(manualProbeHandle);
                }}
                className="flex flex-wrap gap-2"
              >
                <input
                  type="text"
                  value={manualProbeHandle}
                  onChange={e => setManualProbeHandle(e.target.value)}
                  placeholder="Probe exact GitHub handle live (e.g. kvo)"
                  className="flex-1 min-w-[180px] px-3 py-1.5 rounded-lg bg-[#080B12] border border-slate-800 text-xs font-mono text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500/60"
                />
                <button
                  type="submit"
                  disabled={!manualProbeHandle.trim() || probingHandle !== null}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-cyan-300 disabled:opacity-50 transition-colors"
                >
                  {probingHandle ? 'Probing...' : 'Probe'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    manualProbeHandle.trim()
                      ? handleValuateSingle(manualProbeHandle)
                      : handleValuateAvailableBatch()
                  }
                  disabled={valuatingBatch || valuatingHandle !== null}
                  title="Pull real Wikipedia, Wiktionary, npm, PyPI, crates.io, GitHub Search & HN web signals to price handles"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-400/40 text-xs font-medium text-indigo-200 disabled:opacity-50 transition-colors"
                >
                  <Sparkles className={`w-3.5 h-3.5 ${valuatingBatch || valuatingHandle ? 'animate-spin' : ''}`} />
                  <span>
                    {valuatingBatch
                      ? 'Valuating...'
                      : manualProbeHandle.trim()
                        ? 'Web Worth'
                        : 'Valuate Available'}
                  </span>
                </button>
              </form>

              {/* Matrix Table */}
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 bg-[#0E131F] border-b border-slate-800 text-[11px] text-slate-400">
                    <tr>
                      <th className="py-2 pr-2 font-medium">Username</th>
                      <th className="py-2 px-2 font-medium">Result</th>
                      <th className="py-2 px-2 font-medium">
                        <button
                          type="button"
                          onClick={() => setRaritySortDesc(!raritySortDesc)}
                          className="inline-flex items-center gap-1 hover:text-white"
                        >
                          <span>Rarity</span>
                          <ArrowUpDown className="w-3 h-3 text-slate-500" />
                        </button>
                      </th>
                      <th className="py-2 px-2 font-medium">Latency</th>
                      <th className="py-2 pl-2 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 text-xs font-mono">
                    {filteredCandidates.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-500">
                          No candidates match current filter criteria.
                        </td>
                      </tr>
                    ) : (
                      filteredCandidates.map(cand => {
                        const st = outcomeStyle(cand.status);
                        const isSelected = selectedHandle === cand.handle;
                        return (
                          <React.Fragment key={cand.handle}>
                            <tr
                              onClick={() => {
                                if (isSelected) {
                                  setSelectedHandle(null);
                                } else {
                                  setSelectedHandle(cand.handle);
                                  setEditingNotes(cand.notes || '');
                                }
                              }}
                              className={`cursor-pointer transition-colors ${
                                isSelected ? 'bg-cyan-500/10' : 'hover:bg-slate-800/35'
                              }`}
                            >
                              <td className={`${compactMatrix ? 'py-1.5' : 'py-2.5'} pr-2 text-slate-100 font-medium`}>
                                @{cand.handle}
                              </td>
                              <td className={`${compactMatrix ? 'py-1.5' : 'py-2.5'} px-2 ${st.textClass} font-sans font-medium`}>
                                {st.label}
                              </td>
                              <td className={`${compactMatrix ? 'py-1.5' : 'py-2.5'} px-2 text-slate-200 tabular-nums`}>
                                <div className="flex items-center gap-1.5">
                                  <span>{cand.rarityScore.toFixed(1)}</span>
                                  {cand.valuation && (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] text-emerald-300">
                                      ${cand.valuation.estimatedWorthUsd.toLocaleString()}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className={`${compactMatrix ? 'py-1.5' : 'py-2.5'} px-2 text-slate-300 tabular-nums`}>
                                {cand.latencyMs !== null ? `${cand.latencyMs}ms` : '—'}
                              </td>
                              <td
                                className={`${compactMatrix ? 'py-1.5' : 'py-2.5'} pl-2 text-right`}
                                onClick={e => e.stopPropagation()}
                              >
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleToggleVault(cand)}
                                    title={cand.savedInVault ? 'Remove from Rare-Name Vault' : 'Save to Rare-Name Vault'}
                                    className={`p-1 rounded hover:bg-slate-800 ${
                                      cand.savedInVault ? 'text-amber-400' : 'text-slate-500 hover:text-slate-300'
                                    }`}
                                  >
                                    <Star className={`w-3.5 h-3.5 ${cand.savedInVault ? 'fill-current' : ''}`} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleValuateSingle(cand.handle)}
                                    disabled={valuatingHandle === cand.handle}
                                    title="Run live web-data rarity & USD worth valuation"
                                    className="p-1 rounded text-indigo-300 hover:text-indigo-200 hover:bg-slate-800"
                                  >
                                    <Sparkles className={`w-3.5 h-3.5 ${valuatingHandle === cand.handle ? 'animate-spin' : ''}`} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleProbeSingle(cand.handle)}
                                    disabled={probingHandle === cand.handle}
                                    title="Run live GitHub probe now"
                                    className="p-1 rounded text-slate-400 hover:text-cyan-300 hover:bg-slate-800"
                                  >
                                    <RefreshCw className={`w-3.5 h-3.5 ${probingHandle === cand.handle ? 'animate-spin' : ''}`} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteCandidate(cand.handle)}
                                    title="Delete candidate"
                                    className="p-1 rounded text-slate-600 hover:text-rose-400 hover:bg-slate-800"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                            {isSelected && (
                              <tr className="bg-[#080B12]/90">
                                <td colSpan={5} className="p-3 text-[11px] font-sans text-slate-300 space-y-2.5">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="font-mono text-cyan-300">
                                      Pattern: {cand.pattern} · HTTP: {cand.httpStatus ?? 'N/A'}
                                    </span>
                                    <div className="flex items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={() => handleValuateSingle(cand.handle)}
                                        disabled={valuatingHandle === cand.handle}
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-indigo-500/20 border border-indigo-400/40 text-indigo-200 hover:bg-indigo-500/30"
                                      >
                                        <Sparkles className="w-3 h-3" />
                                        <span>{valuatingHandle === cand.handle ? 'Querying Web...' : 'Refresh Web Worth'}</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleCopyHandle(cand.handle)}
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 text-slate-200 hover:bg-slate-700"
                                      >
                                        {copiedHandle === cand.handle ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                                        <span>Copy Handle</span>
                                      </button>
                                      {cand.status === 'available' && (
                                        <a
                                          href={`https://github.com/signup?user_login=${encodeURIComponent(cand.handle)}`}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/30"
                                        >
                                          <span>Register Manually</span>
                                          <ExternalLink className="w-3 h-3" />
                                        </a>
                                      )}
                                    </div>
                                  </div>
                                  <div className="font-mono text-[11px] text-slate-400">
                                    {cand.diagnostics || 'Awaiting live HTTP availability probe.'}
                                  </div>
                                  {cand.valuation && (
                                    <div className="rounded-lg bg-[#0E131F] border border-indigo-500/30 p-2.5 space-y-2">
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex items-center gap-2">
                                          <span className="text-xs font-semibold text-emerald-300 font-mono">
                                            Est. Worth: ${cand.valuation.estimatedWorthUsd.toLocaleString()}
                                          </span>
                                          <span className="text-[10px] font-mono text-slate-400">
                                            (${cand.valuation.worthRangeUsd.min.toLocaleString()}–${cand.valuation.worthRangeUsd.max.toLocaleString()})
                                          </span>
                                          <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 border border-indigo-400/40 text-[10px] font-mono text-indigo-200">
                                            {cand.valuation.tier}
                                          </span>
                                        </div>
                                        <span className="text-[10px] font-mono text-cyan-300">
                                          Confidence {cand.valuation.confidencePct}% ({cand.valuation.webSignals.sourcesSucceeded}/{cand.valuation.webSignals.sourcesTotal} live web APIs)
                                        </span>
                                      </div>

                                      {/* 5-TLD Live Domain Saturation + Dev/AI Signal Pills */}
                                      <div className="flex flex-wrap items-center gap-1 text-[10px] font-mono">
                                        {(['com', 'ai', 'io', 'dev', 'org'] as const).map(tld => {
                                          const taken = cand.valuation!.webSignals.domainTaken?.[tld];
                                          return (
                                            <span
                                              key={tld}
                                              className={`px-1.5 py-0.5 rounded border ${
                                                taken === true
                                                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                                                  : taken === false
                                                    ? 'bg-slate-800/80 border-slate-700 text-slate-400'
                                                    : 'bg-slate-900 border-slate-800 text-slate-600'
                                              }`}
                                              title={taken === true ? `.${tld} registered` : taken === false ? `.${tld} open` : `.${tld} DNS n/a`}
                                            >
                                              .{tld} {taken === true ? 'taken' : taken === false ? 'open' : 'n/a'}
                                            </span>
                                          );
                                        })}
                                        {cand.valuation.webSignals.isDictionaryWord && (
                                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300">
                                            Dict
                                          </span>
                                        )}
                                        {(cand.valuation.webSignals.stackoverflowTagCount ?? 0) > 0 && (
                                          <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/40 text-cyan-200">
                                            SO {cand.valuation.webSignals.stackoverflowTagCount!.toLocaleString()}
                                          </span>
                                        )}
                                        {(cand.valuation.webSignals.huggingfaceMatches ?? 0) > 0 && (
                                          <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/40 text-indigo-200">
                                            HF {cand.valuation.webSignals.huggingfaceMatches} models
                                          </span>
                                        )}
                                      </div>

                                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[10px] font-mono">
                                        {cand.valuation.factors.map(f => (
                                          <div key={f.factor} className="px-2 py-1 rounded bg-[#080B12] border border-slate-800/80">
                                            <div className="flex justify-between text-slate-200">
                                              <span>{f.factor}</span>
                                              <span className="text-cyan-300">{f.impact}</span>
                                            </div>
                                            <div className="text-slate-500 truncate" title={f.detail}>
                                              {f.detail}
                                            </div>
                                          </div>
                                        ))}
                                      </div>
                                    </div>
                                  )}
                                  <div className="flex gap-2">
                                    <input
                                      type="text"
                                      value={editingNotes}
                                      onChange={e => setEditingNotes(e.target.value)}
                                      placeholder="Add operator notes & pin to vault..."
                                      className="flex-1 px-2.5 py-1 rounded bg-[#0E131F] border border-slate-800 text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-cyan-500/60"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => handleToggleVault(cand, editingNotes)}
                                      className="px-2.5 py-1 rounded bg-cyan-500/20 border border-cyan-500/40 text-cyan-200 text-xs font-medium hover:bg-cyan-500/30"
                                    >
                                      Save Note
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}

        {/* RIGHT COLUMN (Rare-Name Vault + Proxy Intelligence + Account & Credentials) */}
        {(activeSubTab === 'discovery' ||
          activeSubTab === 'proxies' ||
          activeSubTab === 'vault' ||
          activeSubTab === 'credentials') && (
          <div
            className={`${
              activeSubTab === 'discovery' ? 'xl:col-span-3' : 'xl:col-span-12 grid grid-cols-1 lg:grid-cols-2 gap-4'
            } space-y-4`}
          >
            {/* Panel: Rare-Name Vault */}
            {(activeSubTab === 'discovery' || activeSubTab === 'vault') && (
              <section className="bg-[#0E131F]/85 border border-slate-800/80 rounded-xl p-4 space-y-3">
                <div className="flex items-start justify-between gap-2 relative">
                  <div>
                    <h3 className="text-sm font-semibold text-white" style={{ fontFamily: "'Outfit', sans-serif" }}>
                      Rare-Name Vault
                    </h3>
                    <p className="text-[11px] text-slate-400">Ranked by quality score.</p>
                  </div>
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setShowVaultMenu(!showVaultMenu)}
                      title="Export Vault"
                      className="p-1.5 rounded-md bg-[#080B12] border border-slate-800 text-slate-400 hover:text-cyan-300 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    {showVaultMenu && (
                      <div className="absolute right-0 mt-1 w-44 rounded-lg bg-[#080B12] border border-slate-700 shadow-xl py-1 z-20 text-xs">
                        <button
                          type="button"
                          onClick={() => handleExportVault('json', 'vault')}
                          className="w-full text-left px-3 py-1.5 text-slate-200 hover:bg-slate-800"
                        >
                          Export Vault (JSON)
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExportVault('csv', 'vault')}
                          className="w-full text-left px-3 py-1.5 text-slate-200 hover:bg-slate-800"
                        >
                          Export Vault (CSV)
                        </button>
                        <div className="my-1 border-t border-slate-800" />
                        <button
                          type="button"
                          onClick={() => handleExportVault('csv', 'available')}
                          className="w-full text-left px-3 py-1.5 text-emerald-300 hover:bg-slate-800"
                        >
                          Export Available (CSV)
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExportVault('csv', 'all')}
                          className="w-full text-left px-3 py-1.5 text-cyan-300 hover:bg-slate-800"
                        >
                          Export Full Queue (CSV)
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {filteredVault.length === 0 ? (
                    <div className="text-xs text-slate-500 py-3 text-center">
                      Star any candidate in the Matrix to pin it in the Rare-Name Vault.
                    </div>
                  ) : (
                    filteredVault.map(item => (
                      <div
                        key={item.handle}
                        onClick={() => {
                          setSelectedHandle(item.handle);
                          setEditingNotes(item.notes || '');
                        }}
                        className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#080B12]/90 border cursor-pointer transition-colors ${
                          selectedHandle === item.handle
                            ? 'border-cyan-400/70 bg-cyan-500/10'
                            : 'border-slate-800/90 hover:border-cyan-500/40'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-slate-100 truncate">@{item.handle}</div>
                          <div className="text-[10px] font-mono text-slate-500">
                            {item.pattern} · {outcomeStyle(item.status).label}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {item.valuation && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 border border-indigo-400/30 text-indigo-200 text-[10px] font-mono tabular-nums">
                              ${item.valuation.estimatedWorthUsd.toLocaleString()}
                            </span>
                          )}
                          <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[11px] font-mono tabular-nums">
                            {Math.round(item.rarityScore)}
                          </span>
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              handleCopyHandle(item.handle);
                            }}
                            title="Copy username"
                            className="p-1 text-slate-500 hover:text-slate-200"
                          >
                            {copiedHandle === item.handle ? (
                              <Check className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                {activeSubTab === 'vault' && selectedCandidateObj && (
                  <div className="p-3 rounded-lg bg-[#080B12] border border-indigo-500/30 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-mono font-semibold text-cyan-300">@{selectedCandidateObj.handle}</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleValuateSingle(selectedCandidateObj.handle)}
                          disabled={valuatingHandle === selectedCandidateObj.handle}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-indigo-500/20 border border-indigo-400/40 text-[11px] text-indigo-200 hover:bg-indigo-500/30"
                        >
                          <Sparkles className="w-3 h-3" />
                          <span>{valuatingHandle === selectedCandidateObj.handle ? 'Valuating...' : 'Refresh Worth'}</span>
                        </button>
                        {selectedCandidateObj.status === 'available' && (
                          <a
                            href={`https://github.com/signup?user_login=${encodeURIComponent(selectedCandidateObj.handle)}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-500/20 border border-emerald-500/40 text-[11px] text-emerald-300 hover:bg-emerald-500/30"
                          >
                            <span>Signup</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    </div>
                    {selectedCandidateObj.valuation ? (
                      <div className="space-y-1.5 text-[11px] font-mono">
                        <div className="flex items-center justify-between text-emerald-300">
                          <span>
                            Worth ${selectedCandidateObj.valuation.estimatedWorthUsd.toLocaleString()} ({selectedCandidateObj.valuation.tier})
                          </span>
                          <span className="text-slate-400">
                            {selectedCandidateObj.valuation.webSignals.sourcesSucceeded}/{selectedCandidateObj.valuation.webSignals.sourcesTotal} APIs
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-1 text-[10px]">
                          {selectedCandidateObj.valuation.factors.map(f => (
                            <div key={f.factor} className="px-2 py-1 rounded bg-[#0E131F] border border-slate-800 text-slate-300 truncate" title={f.detail}>
                              <span className="text-cyan-300">{f.impact}</span> · {f.factor}
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="text-[11px] text-slate-400">
                        Click Refresh Worth to pull live 12-source web appraisal metrics for @{selectedCandidateObj.handle}.
                      </div>
                    )}
                  </div>
                )}
              </section>
            )}

            {/* Panel: Proxy Intelligence */}
            {(activeSubTab === 'discovery' || activeSubTab === 'proxies') && (
              <section className="bg-[#0E131F]/85 border border-slate-800/80 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white" style={{ fontFamily: "'Outfit', sans-serif" }}>
                    Proxy Intelligence
                  </h3>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowAddProxy(!showAddProxy)}
                      title="Register outbound proxy"
                      className="p-1 rounded bg-[#080B12] border border-slate-800 text-slate-400 hover:text-cyan-300"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={handleDiagnoseProxies}
                      disabled={proxyBusy}
                      title="Run live proxy latency diagnostics"
                      className="p-1 rounded bg-[#080B12] border border-slate-800 text-slate-400 hover:text-cyan-300"
                    >
                      <Activity className={`w-3.5 h-3.5 ${proxyBusy ? 'animate-pulse text-cyan-400' : ''}`} />
                    </button>
                  </div>
                </div>

                {/* Add Proxy Inline Form */}
                {showAddProxy && (
                  <form onSubmit={handleAddProxy} className="p-2.5 rounded-lg bg-[#080B12] border border-slate-800 space-y-2">
                    <input
                      type="text"
                      value={newProxyLabel}
                      onChange={e => setNewProxyLabel(e.target.value)}
                      placeholder="Label (e.g. EU Edge Probe)"
                      className="w-full px-2.5 py-1.5 rounded bg-[#0E131F] border border-slate-800 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500/60"
                    />
                    <input
                      type="url"
                      value={newProxyUrl}
                      onChange={e => setNewProxyUrl(e.target.value)}
                      placeholder="https://egress-relay.example.com"
                      required
                      className="w-full px-2.5 py-1.5 rounded bg-[#0E131F] border border-slate-800 text-xs font-mono text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500/60"
                    />
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setShowAddProxy(false)}
                        className="px-2.5 py-1 text-[11px] text-slate-400 hover:text-white"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={proxyBusy}
                        className="px-2.5 py-1 rounded bg-[#06B6D4] text-[#041018] text-[11px] font-semibold"
                      >
                        Verify & Add
                      </button>
                    </div>
                  </form>
                )}

                {/* Real Latency History Bar Visualization */}
                <div className="space-y-1.5 relative">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>Latency</span>
                    <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                      {hoveredSampleIdx !== null && dashboard?.proxyLatencySamples?.[hoveredSampleIdx]
                        ? `${dashboard.proxyLatencySamples[hoveredSampleIdx].latencyMs}ms · ${formatShortTime(dashboard.proxyLatencySamples[hoveredSampleIdx].timestamp)}`
                        : `avg ${
                            dashboard?.proxyLatencySamples?.length
                              ? Math.round(
                                  dashboard.proxyLatencySamples.reduce((acc, s) => acc + s.latencyMs, 0) /
                                    dashboard.proxyLatencySamples.length
                                )
                              : dashboard?.proxies.length
                                ? Math.round(
                                    dashboard.proxies.reduce((acc, p) => acc + p.latencyMs, 0) / dashboard.proxies.length
                                  )
                                : 0
                          }ms`}
                    </span>
                  </div>
                  <div className="h-16 bg-[#080B12] border border-slate-800/80 rounded-lg px-2 py-2 flex items-end gap-1">
                    {(() => {
                      const samples = dashboard?.proxyLatencySamples || [];
                      if (samples.length === 0) {
                        return (dashboard?.proxies || []).map(p => {
                          const heightPct = Math.max(18, Math.min(100, (p.latencyMs / 600) * 100 || 22));
                          const barColor =
                            p.status === 'healthy'
                              ? 'bg-emerald-400/85'
                              : p.status === 'degraded'
                                ? 'bg-amber-400/85'
                                : 'bg-rose-500/85';
                          return (
                            <div
                              key={p.proxyId}
                              title={`${p.label}: ${p.latencyMs}ms (${p.status})`}
                              className={`flex-1 rounded-t-sm transition-all ${barColor}`}
                              style={{ height: `${heightPct}%` }}
                            />
                          );
                        });
                      }
                      const maxLatency = Math.max(250, ...samples.map(s => s.latencyMs));
                      return samples.map((s, idx) => {
                        const heightPct = Math.max(14, Math.min(100, (s.latencyMs / maxLatency) * 100));
                        const barColor =
                          s.status === 'healthy'
                            ? 'bg-emerald-400/85 hover:bg-emerald-300'
                            : s.status === 'degraded'
                              ? 'bg-amber-400/85 hover:bg-amber-300'
                              : 'bg-rose-500/85 hover:bg-rose-400';
                        return (
                          <div
                            key={s.sampleId}
                            onMouseEnter={() => setHoveredSampleIdx(idx)}
                            onMouseLeave={() => setHoveredSampleIdx(null)}
                            title={`${s.proxyId}: ${s.latencyMs}ms (${s.status})`}
                            className={`flex-1 min-w-[4px] rounded-t-sm transition-all cursor-crosshair ${barColor}`}
                            style={{ height: `${heightPct}%` }}
                          />
                        );
                      });
                    })()}
                  </div>
                </div>

                {/* Quarantine & Auto-Recovery */}
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => setQuarantineExpanded(!quarantineExpanded)}
                    className="text-[11px] text-slate-300 font-medium flex items-center gap-1.5 hover:text-white"
                  >
                    <span className="w-3.5 h-3.5 rounded border border-slate-700 inline-flex items-center justify-center text-slate-400">
                      {quarantineExpanded ? <ChevronDown className="w-2.5 h-2.5" /> : <ChevronRight className="w-2.5 h-2.5" />}
                    </span>
                    <span>Quarantine & Auto-Recovery</span>
                  </button>
                  {quarantineExpanded && (
                    <div className="space-y-1.5 pl-2 border-l border-slate-800 max-h-40 overflow-y-auto">
                      {(dashboard?.proxies || []).map(p => {
                        const dotColor =
                          p.status === 'healthy'
                            ? 'bg-emerald-400'
                            : p.status === 'degraded'
                              ? 'bg-amber-400'
                              : 'bg-rose-500';
                        const labelColor =
                          p.status === 'healthy'
                            ? 'text-emerald-400'
                            : p.status === 'degraded'
                              ? 'text-amber-400'
                              : 'text-rose-400';
                        return (
                          <div key={p.proxyId} className="flex items-center justify-between gap-2 text-xs">
                            <span className="text-slate-300 truncate" title={p.endpointUrl}>
                              {p.label}
                            </span>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className={`inline-flex items-center gap-1 text-[11px] font-medium ${labelColor}`}>
                                <span className={`w-2 h-2 rounded-full ${dotColor}`} />
                                {p.status === 'healthy'
                                  ? `Healthy (${p.latencyMs}ms)`
                                  : p.status === 'degraded'
                                    ? `Latency (${p.latencyMs}ms)`
                                    : 'Quarantine'}
                              </span>
                              {p.status === 'quarantined' && (
                                <button
                                  type="button"
                                  onClick={() => handleRecoverProxy(p.proxyId)}
                                  className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 text-[10px] font-mono hover:bg-cyan-500/30"
                                >
                                  Recover
                                </button>
                              )}
                              {p.proxyId !== 'direct-egress-01' && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteProxy(p.proxyId)}
                                  title="Remove proxy node"
                                  className="text-slate-600 hover:text-rose-400"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* Panel: Account & Credentials */}
            {(activeSubTab === 'discovery' || activeSubTab === 'credentials') && (
              <section className="bg-[#0E131F]/85 border border-slate-800/80 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white" style={{ fontFamily: "'Outfit', sans-serif" }}>
                    Account & Credentials
                  </h3>
                  <button
                    type="button"
                    onClick={() => setAccountDrawer(accountDrawer === 'none' ? 'credentials' : 'none')}
                    className="text-xs text-slate-500 hover:text-cyan-300 font-mono"
                  >
                    •••
                  </button>
                </div>

                {/* Two summary sub-cards matching Dream visual */}
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setAccountDrawer(accountDrawer === 'signup' ? 'none' : 'signup')}
                    className={`text-left p-3 rounded-lg bg-[#080B12]/90 border transition-all space-y-2 ${
                      accountDrawer === 'signup' ? 'border-amber-400/70' : 'border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-1.5">
                      <span className="text-[11px] font-semibold text-slate-100 leading-snug">
                        Official GitHub Account Creation
                      </span>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" className="text-slate-200 shrink-0">
                        <path
                          fillRule="evenodd"
                          clipRule="evenodd"
                          d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
                        />
                      </svg>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Status ({completedChecklistCount}/{totalChecklistCount})</div>
                      <div className="text-[11px] font-medium text-amber-400">Manual Creation Required</div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setAccountDrawer(accountDrawer === 'credentials' ? 'none' : 'credentials')}
                    className={`text-left p-3 rounded-lg bg-[#080B12]/90 border transition-all space-y-2 ${
                      accountDrawer === 'credentials' ? 'border-cyan-400/70' : 'border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="text-[11px] font-semibold text-slate-100 leading-snug">
                      AES-256-GCM
                      <div className="text-[10px] font-normal text-slate-400">Encrypted Credential Vault</div>
                    </div>
                    <div className="flex items-center gap-2">
                      {dashboard?.credentialStatus.configured ? (
                        <Lock className="w-4 h-4 text-emerald-400 shrink-0" />
                      ) : (
                        <Unlock className="w-4 h-4 text-amber-400 shrink-0" />
                      )}
                      <div>
                        <div className="text-[10px] text-slate-500">Status</div>
                        <div
                          className={`text-[11px] font-medium ${
                            dashboard?.credentialStatus.configured ? 'text-emerald-400' : 'text-amber-400'
                          }`}
                        >
                          {dashboard?.credentialStatus.configured ? 'Vault Secure' : 'Unconfigured'}
                        </div>
                      </div>
                    </div>
                  </button>
                </div>

                {/* Expanded Interactive Panel for Official Account Guidance OR Credential Configuration */}
                {(accountDrawer === 'signup' || activeSubTab === 'credentials') && (
                  <div className="p-3 rounded-lg bg-[#080B12] border border-slate-800 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-amber-300">Official Signup Checklist</span>
                      <a
                        href={
                          selectedCandidateObj?.status === 'available'
                            ? `https://github.com/signup?user_login=${encodeURIComponent(selectedCandidateObj.handle)}`
                            : dashboard?.officialSignupUrl || 'https://github.com/signup'
                        }
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-cyan-400 hover:underline"
                      >
                        <span>
                          {selectedCandidateObj?.status === 'available'
                            ? `Register @${selectedCandidateObj.handle} manually`
                            : 'github.com/signup'}
                        </span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                    {selectedCandidateObj && (
                      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[#0E131F] border border-slate-800 text-[11px] font-mono">
                        <span className="text-slate-200">
                          Selected: <strong className="text-cyan-300">@{selectedCandidateObj.handle}</strong> ({outcomeStyle(selectedCandidateObj.status).label})
                        </span>
                        {selectedCandidateObj.valuation ? (
                          <span className="text-emerald-300">
                            ${selectedCandidateObj.valuation.estimatedWorthUsd.toLocaleString()} · {selectedCandidateObj.valuation.tier}
                          </span>
                        ) : (
                          <span className="text-slate-400">Rarity {selectedCandidateObj.rarityScore.toFixed(1)}</span>
                        )}
                      </div>
                    )}
                    <div className="space-y-2">
                      {(dashboard?.accountChecklist || []).map(item => (
                        <label key={item.id} className="flex items-start gap-2 cursor-pointer text-xs">
                          <input
                            type="checkbox"
                            checked={item.completed}
                            onChange={e => handleToggleChecklistItem(item.id, e.target.checked)}
                            className="mt-0.5 accent-cyan-400"
                          />
                          <div>
                            <div className={item.completed ? 'text-slate-200 line-through decoration-slate-600' : 'text-slate-200'}>
                              {item.label}
                            </div>
                            <div className="text-[10px] text-slate-500">{item.guidance}</div>
                          </div>
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                {(accountDrawer === 'credentials' || activeSubTab === 'credentials') && (
                  <form onSubmit={handleSaveCredential} className="p-3 rounded-lg bg-[#080B12] border border-slate-800 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Server-Side Encrypted PAT Storage
                      </span>
                      {dashboard?.credentialStatus.configured && (
                        <button
                          type="button"
                          onClick={handleRemoveCredential}
                          disabled={credBusy}
                          className="inline-flex items-center gap-1 text-[11px] text-rose-400 hover:text-rose-300"
                        >
                          <XCircle className="w-3 h-3" />
                          <span>Revoke</span>
                        </button>
                      )}
                    </div>
                    <p className="text-[10px] text-slate-400 leading-relaxed">
                      Stored exclusively on disk wrapped by AES-256-GCM. Never serialized back to browser state or logs. Raises GitHub API rate quota from 60 to 5,000 req/hr.
                    </p>
                    <input
                      type="text"
                      value={patLabel}
                      onChange={e => setPatLabel(e.target.value)}
                      placeholder="Credential label"
                      className="w-full px-2.5 py-1.5 rounded bg-[#0E131F] border border-slate-800 text-xs text-slate-200 focus:outline-none focus:border-cyan-500/60"
                    />
                    <div className="flex gap-2">
                      <input
                        type="password"
                        value={patInput}
                        onChange={e => setPatInput(e.target.value)}
                        placeholder={
                          dashboard?.credentialStatus.configured
                            ? 'Enter new token to rotate...'
                            : 'github_pat_... (stored server-side only)'
                        }
                        autoComplete="off"
                        className="flex-1 px-2.5 py-1.5 rounded bg-[#0E131F] border border-slate-800 text-xs font-mono text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-cyan-500/60"
                      />
                      <button
                        type="submit"
                        disabled={credBusy || patInput.trim().length < 10}
                        className="px-3 py-1.5 rounded bg-[#06B6D4] hover:bg-[#22D3EE] disabled:opacity-50 text-[#041018] text-xs font-semibold"
                      >
                        {credBusy ? 'Saving...' : 'Encrypt'}
                      </button>
                    </div>
                    {dashboard?.credentialStatus.configured && (
                      <div className="flex items-center gap-1.5 text-[10px] font-mono text-emerald-400">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>
                          Active: {dashboard.credentialStatus.label || 'GitHub PAT'} ({dashboard.credentialStatus.cipher})
                        </span>
                      </div>
                    )}
                  </form>
                )}
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
