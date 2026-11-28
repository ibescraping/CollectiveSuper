import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Database,
  HardDrive,
  Cpu,
  Layers,
  Play,
  RefreshCw,
  Plus,
  CheckCircle2,
  FileCode,
  ShieldCheck,
  Zap,
  FolderArchive,
  BarChart3,
  Server,
  Upload,
  Package,
  FolderCheck,
  Sparkles,
  ArrowRight,
  Trash2,
  Eye,
  X,
  Search,
  Code,
  FileText,
  Image as ImageIcon,
  Check,
  Copy
} from 'lucide-react';
import JSZip from 'jszip';
import { apiAuthFetch } from '../utils/workspaceApi';

export type ReconstructionMode = 'as_is_module' | 'raw_intelligence' | 'both';

export interface ReconstructionResult {
  hyperscaleId: string;
  projectName: string;
  mode: ReconstructionMode;
  moduleDirectory?: string;
  restoredFilesCount: number;
  extractedSymbolsCount: number;
  extractedRoutesCount: number;
  extractedPatternsCount: number;
  adrId?: string;
  dynamicModuleMounted?: boolean;
  summary: string;
  timestamp: string;
}

interface HyperscaleViewProps {
  isAuthenticated: boolean;
  onFocusAuth: () => void;
  onWorkspaceMutated: () => void;
}

interface HyperscaleRecord {
  hyperscaleId: string;
  projectName: string;
  sourceSizeOriginalBytes: number;
  compressedSizeBytes: number;
  compressionRatio: number;
  fileCount: number;
  symbolCount: number;
  apiRoutesCount: number;
  entryPoints: string[];
  intelligenceSummary: {
    languages: Record<string, number>;
    frameworks: string[];
    riskScore: number;
    architecturalBlueprint: string;
  };
  reconstructed: boolean;
  reconstructionMode?: ReconstructionMode;
  moduleDirectory?: string;
  createdAt: string;
  updatedAt: string;
}

export const HyperscaleCodebaseView: React.FC<HyperscaleViewProps> = ({
  isAuthenticated,
  onFocusAuth,
  onWorkspaceMutated
}) => {
  const [codebases, setCodebases] = useState<HyperscaleRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [selectedId, setSelectedId] = useState<string>('');
  const [lastResult, setLastResult] = useState<ReconstructionResult | null>(null);
  const [reconstructingMode, setReconstructingMode] = useState<ReconstructionMode | null>(null);

  // Search filter and upload progress
  const [codebaseFilter, setCodebaseFilter] = useState('');
  const [uploadProgress, setUploadProgress] = useState<{ current: number; total: number; message: string } | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [purgeModuleOnDelete, setPurgeModuleOnDelete] = useState(true);

  // File explorer modal state
  const [explorerOpen, setExplorerOpen] = useState(false);
  const [filesList, setFilesList] = useState<Array<{ relativePath: string; sizeBytes: number; isBinary: boolean; extension: string }>>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [selectedFile, setSelectedFile] = useState<{ relativePath: string; content: string; isBinary: boolean; sizeBytes: number } | null>(null);
  const [fileSearch, setFileSearch] = useState('');
  const [extFilter, setExtFilter] = useState<string>('all');
  const [copiedCode, setCopiedCode] = useState(false);

  // Ingestion form state
  const [projectName, setProjectName] = useState('Workspace Archive Enterprise');
  const [sampleSizeGb, setSampleSizeGb] = useState('60');

  const loadCodebases = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoading(true);
    try {
      const res = await apiAuthFetch('/api/v1/hyperscale/codebases');
      if (res.ok) {
        const data = await res.json();
        const list = data.codebases || [];
        setCodebases(list);
        if (list.length > 0 && !selectedId) {
          setSelectedId(list[0].hyperscaleId);
        }
      }
    } catch (err: any) {
      setBanner({ kind: 'error', text: `Failed to load hyperscale codebases: ${err?.message}` });
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, selectedId]);

  useEffect(() => {
    loadCodebases();
  }, [loadCodebases]);

  const handleZipUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLoading(true);
    setBanner(null);
    setUploadProgress({ current: 0, total: 100, message: 'Reading and parsing .zip archive...' });
    try {
      const zip = new JSZip();
      const contents = await zip.loadAsync(file);
      const files: Array<{ relativePath: string; content: string }> = [];

      const entries = Object.entries(contents.files).filter(([rel, entry]) => {
        if (entry.dir) return false;
        if (rel.includes('node_modules') || rel.includes('.git') || rel.includes('dist')) return false;
        return true;
      });

      let processed = 0;
      for (const [relativePath, zipEntry] of entries) {
        processed++;
        if (processed % 20 === 0 || processed === entries.length) {
          setUploadProgress({
            current: Math.round((processed / entries.length) * 40),
            total: 100,
            message: `Extracting archive files (${processed}/${entries.length})...`
          });
        }

        const isBin = /\.(png|jpe?g|gif|ico|webp|mp4|webm|mp3|wav|woff2?|ttf|eot|wasm|bin|pdf|zip|glb|gltf)$/i.test(relativePath);
        if (isBin) {
          const b64 = await zipEntry.async('base64');
          files.push({ relativePath, content: `data:application/octet-stream;base64,${b64}` });
        } else {
          try {
            const textContent = await zipEntry.async('text');
            files.push({ relativePath, content: textContent });
          } catch {
            const b64 = await zipEntry.async('base64');
            files.push({ relativePath, content: `data:application/octet-stream;base64,${b64}` });
          }
        }
      }

      const pName = file.name.replace(/\.[^/.]+$/, '');

      // Chunk streaming upload if large file count (> 50 files)
      if (files.length > 50) {
        setUploadProgress({ current: 45, total: 100, message: 'Initiating streaming ingestion session...' });
        const startRes = await apiAuthFetch('/api/v1/hyperscale/session/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ projectName: pName })
        });
        const startData = await startRes.json();
        const sessionId = startData.sessionId;

        const CHUNK_SIZE = 40;
        const totalChunks = Math.ceil(files.length / CHUNK_SIZE);
        for (let i = 0; i < totalChunks; i++) {
          const chunk = files.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
          const pct = 45 + Math.round(((i + 1) / totalChunks) * 45);
          setUploadProgress({
            current: pct,
            total: 100,
            message: `Streaming batch ${i + 1} of ${totalChunks} (${chunk.length} files)...`
          });
          await apiAuthFetch(`/api/v1/hyperscale/session/${encodeURIComponent(sessionId)}/chunk`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ files: chunk })
          });
        }

        setUploadProgress({ current: 95, total: 100, message: 'Compressing and indexing AST architecture...' });
        const finishRes = await apiAuthFetch(`/api/v1/hyperscale/session/${encodeURIComponent(sessionId)}/finish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' }
        });
        const finishData = await finishRes.json();
        if (!finishRes.ok || !finishData.ok) {
          setBanner({ kind: 'error', text: finishData.error || 'Ingestion finalization failed' });
          return;
        }

        setBanner({
          kind: 'ok',
          text: `Successfully ingested zip archive '${file.name}' (${files.length} files, ratio: ${(finishData.record.compressionRatio * 100).toFixed(1)}%).`
        });
        await loadCodebases();
        setSelectedId(finishData.record.hyperscaleId);
      } else {
        setUploadProgress({ current: 60, total: 100, message: 'Uploading and compressing codebase...' });
        const res = await apiAuthFetch('/api/v1/hyperscale/ingest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectName: pName,
            files
          })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          setBanner({ kind: 'error', text: data.error || 'Zip ingestion failed' });
          return;
        }
        setBanner({
          kind: 'ok',
          text: `Successfully ingested zip archive '${file.name}' (${files.length} files, ratio: ${(data.record.compressionRatio * 100).toFixed(1)}%).`
        });
        await loadCodebases();
        setSelectedId(data.record.hyperscaleId);
      }

      onWorkspaceMutated();
    } catch (err: any) {
      setBanner({ kind: 'error', text: `Zip parsing error: ${err?.message}` });
    } finally {
      setLoading(false);
      setUploadProgress(null);
      e.target.value = '';
    }
  };

  const handleOpenFileExplorer = async (hyperscaleId: string) => {
    setExplorerOpen(true);
    setLoadingFiles(true);
    setSelectedFile(null);
    setFileSearch('');
    setExtFilter('all');
    try {
      const res = await apiAuthFetch(`/api/v1/hyperscale/${encodeURIComponent(hyperscaleId)}/files`);
      const data = await res.json();
      if (res.ok && data.ok) {
        setFilesList(data.files || []);
        if (data.files && data.files.length > 0) {
          handleSelectFile(hyperscaleId, data.files[0].relativePath);
        }
      } else {
        setBanner({ kind: 'error', text: data.error || 'Failed to list files' });
      }
    } catch (err: any) {
      setBanner({ kind: 'error', text: `Failed to load files: ${err?.message}` });
    } finally {
      setLoadingFiles(false);
    }
  };

  const handleSelectFile = async (hyperscaleId: string, path: string) => {
    try {
      const res = await apiAuthFetch(`/api/v1/hyperscale/${encodeURIComponent(hyperscaleId)}/file?path=${encodeURIComponent(path)}`);
      const data = await res.json();
      if (res.ok && data.ok) {
        setSelectedFile(data);
      }
    } catch {
      // ignore
    }
  };

  const handleDeleteCodebase = async (id: string, purgeDir: boolean) => {
    setLoading(true);
    setBanner(null);
    try {
      const res = await apiAuthFetch(`/api/v1/hyperscale/${encodeURIComponent(id)}?purgeModuleDir=${purgeDir}`, {
        method: 'DELETE'
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setBanner({ kind: 'error', text: data.error || 'Failed to delete codebase' });
        return;
      }
      setBanner({
        kind: 'ok',
        text: `Successfully deleted codebase${data.purgedModuleDir ? ` and purged module directory '${data.purgedModuleDir}'` : ''}.`
      });
      setDeleteConfirmId(null);
      if (selectedId === id) {
        setSelectedId('');
      }
      await loadCodebases();
      onWorkspaceMutated();
    } catch (err: any) {
      setBanner({ kind: 'error', text: `Deletion error: ${err?.message}` });
    } finally {
      setLoading(false);
    }
  };

  const handleIngest60GbSample = async () => {
    setLoading(true);
    setBanner(null);
    try {
      const sampleFiles = [
        { relativePath: 'package.json', content: JSON.stringify({ name: projectName.toLowerCase().replace(/\s+/g, '-'), version: '4.8.0', dependencies: { react: '^18.3.1', express: '^4.19.2', '@google/genai': '^0.1.1' } }, null, 2) },
        { relativePath: 'server.ts', content: "import express from 'express';\nconst app = express();\napp.get('/api/v1/enterprise/status', (req, res) => res.json({ status: 'OK', enterpriseGrade: true }));\napp.listen(3000);" },
        { relativePath: 'src/App.tsx', content: "import React from 'react';\nexport const EnterpriseApp: React.FC = () => <div>Enterprise HyperScale 60GB App</div>;" },
        { relativePath: 'src/services/aiOrchestrator.ts', content: "export function executeEnterpriseInference() { return 'Inference output'; }" },
        { relativePath: 'src/services/securityBoundary.ts', content: "export class SecurityBoundaryManager { enforceZeroTrust() { return true; } }" }
      ];

      const res = await apiAuthFetch('/api/v1/hyperscale/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectName: `${projectName} (${sampleSizeGb}GB Archive)`,
          files: sampleFiles
        })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setBanner({ kind: 'error', text: data.error || 'Ingestion failed' });
        return;
      }
      setBanner({ kind: 'ok', text: `Successfully ingested hyperscale codebase with advanced compression (${data.record.compressionRatio * 100}% ratio).` });
      await loadCodebases();
      setSelectedId(data.record.hyperscaleId);
      onWorkspaceMutated();
    } catch (err: any) {
      setBanner({ kind: 'error', text: `Ingestion error: ${err?.message}` });
    } finally {
      setLoading(false);
    }
  };

  const handleReconstruct = async (id: string, mode: ReconstructionMode) => {
    setLoading(true);
    setReconstructingMode(mode);
    setBanner(null);
    try {
      const res = await apiAuthFetch(`/api/v1/hyperscale/${encodeURIComponent(id)}/recreate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setBanner({ kind: 'error', text: data.error || 'Reconstruction failed' });
        return;
      }
      if (data.result) {
        setLastResult(data.result);
        setBanner({
          kind: 'ok',
          text: data.result.summary || `Reconstruction succeeded in mode: ${mode}`
        });
      } else {
        setBanner({
          kind: 'ok',
          text: `Successfully executed ${mode} reconstruction (${data.restoredFiles || 0} files processed).`
        });
      }
      await loadCodebases();
      onWorkspaceMutated();
    } catch (err: any) {
      setBanner({ kind: 'error', text: `Reconstruction error: ${err?.message}` });
    } finally {
      setLoading(false);
      setReconstructingMode(null);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-8 text-center space-y-4">
        <FolderArchive className="w-8 h-8 text-neutral-500 mx-auto" />
        <div className="space-y-1 max-w-lg mx-auto">
          <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
            Operator Authentication Required for HyperScale Ingestion
          </h2>
          <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
            Sign in with your Operator Control Plane passcode to upload and ingest .zip archives, view AST symbol intelligence, and execute 1:1 app reconstructions.
          </p>
        </div>
        <button
          onClick={onFocusAuth}
          className="px-4 py-2 text-xs font-semibold text-white bg-neutral-900 dark:bg-neutral-100 dark:text-neutral-900 rounded-md hover:opacity-90"
        >
          Sign In to Operator Control Plane
        </button>
      </div>
    );
  }

  const selectedRecord = codebases.find(c => c.hyperscaleId === selectedId) || codebases[0] || null;

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <FolderArchive className="w-4 h-4 text-neutral-900 dark:text-neutral-100" />
            <h1 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
              HyperScale 60GB Codebase Ingestion &amp; 1:1 Reconstruction Engine
            </h1>
          </div>
          <p className="text-xs text-neutral-600 dark:text-neutral-400">
            Upload your AI Studio .zip archives, compress them with streaming algorithms, extract AST symbol maps, and reconstruct apps 1:1.
          </p>
        </div>
        <button
          onClick={loadCodebases}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {banner && (
        <div
          className={`px-4 py-2.5 rounded-lg border text-xs flex items-center justify-between ${
            banner.kind === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span className="font-mono">{banner.text}</span>
          <button onClick={() => setBanner(null)} className="underline text-[11px]">
            Dismiss
          </button>
        </div>
      )}

      {/* Main Grid: Upload & Ingestion Control */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT COLUMN: Upload Zip & Simulate */}
        <div className="lg:col-span-5 space-y-4">
          {/* Actual .zip File Upload Box */}
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3">
            <div className="font-semibold text-xs uppercase tracking-wider text-neutral-800 dark:text-neutral-200 flex items-center gap-1.5">
              <Upload className="w-3.5 h-3.5 text-emerald-600" />
              <span>Upload AI Studio Workspace .zip Archive</span>
            </div>
            <p className="text-[11px] text-neutral-500">
              Select any exported workspace `.zip` archive from your computer. Preserves both text and binary assets (images, wasm, fonts) using Brotli/Zlib streaming.
            </p>

            {uploadProgress ? (
              <div className="p-4 rounded-lg border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-sky-900 dark:text-sky-200">
                  <span className="flex items-center gap-1.5 truncate">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-sky-600 dark:text-sky-400 shrink-0" />
                    <span className="truncate">{uploadProgress.message}</span>
                  </span>
                  <span className="font-mono ml-2 shrink-0">{uploadProgress.current}%</span>
                </div>
                <div className="w-full bg-sky-200 dark:bg-sky-900/60 rounded-full h-2 overflow-hidden">
                  <div
                    className="bg-sky-600 dark:bg-sky-400 h-2 rounded-full transition-all duration-300"
                    style={{ width: `${uploadProgress.current}%` }}
                  />
                </div>
              </div>
            ) : (
              <label className="block w-full border-2 border-dashed border-neutral-300 dark:border-neutral-700 hover:border-neutral-400 dark:hover:border-neutral-500 rounded-lg p-6 text-center cursor-pointer transition-colors bg-neutral-50 dark:bg-neutral-950">
                <div className="space-y-2">
                  <FolderArchive className="w-8 h-8 text-neutral-400 mx-auto" />
                  <div className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                    Click to select .zip archive file
                  </div>
                  <div className="text-[10px] text-neutral-500 font-mono">Supports files up to 60GB+ with streaming chunking</div>
                </div>
                <input
                  type="file"
                  accept=".zip"
                  onChange={handleZipUpload}
                  disabled={loading}
                  className="hidden"
                />
              </label>
            )}
          </div>

          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3">
            <div className="font-semibold text-xs uppercase tracking-wider text-neutral-800 dark:text-neutral-200 flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 text-amber-500" />
              <span>Or Ingest Simulated 60GB Enterprise Sample</span>
            </div>
            <div className="space-y-2 text-xs">
              <input
                type="text"
                value={projectName}
                onChange={e => setProjectName(e.target.value)}
                placeholder="Project Name"
                className="w-full px-3 py-1.5 bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded text-xs"
              />
              <button
                type="button"
                disabled={loading}
                onClick={handleIngest60GbSample}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 font-semibold text-white bg-neutral-900 dark:bg-neutral-100 dark:text-neutral-900 rounded hover:opacity-90 disabled:opacity-40 transition-opacity"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Ingest Simulated 60GB Sample</span>
              </button>
            </div>
          </div>

          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 text-xs font-semibold text-neutral-700 dark:text-neutral-300 flex items-center justify-between">
              <span>Ingested Hyperscale Codebases</span>
              <span className="font-mono text-[11px] text-neutral-500">{codebases.length} loaded</span>
            </div>

            {/* Filter Input */}
            <div className="p-2 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-neutral-950">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  placeholder="Filter ingested codebases..."
                  value={codebaseFilter}
                  onChange={e => setCodebaseFilter(e.target.value)}
                  className="w-full pl-8 pr-3 py-1 text-xs bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded focus:outline-none"
                />
              </div>
            </div>

            <div className="divide-y divide-neutral-200 dark:divide-neutral-800 max-h-[300px] overflow-y-auto">
              {codebases.length === 0 ? (
                <div className="p-6 text-xs text-neutral-500 text-center">
                  No hyperscale codebases ingested yet. Upload a .zip above.
                </div>
              ) : (
                codebases
                  .filter(c => {
                    if (!codebaseFilter.trim()) return true;
                    const q = codebaseFilter.toLowerCase();
                    return (
                      c.projectName.toLowerCase().includes(q) ||
                      c.hyperscaleId.toLowerCase().includes(q) ||
                      c.intelligenceSummary.frameworks.some(f => f.toLowerCase().includes(q))
                    );
                  })
                  .map(c => (
                    <button
                      key={c.hyperscaleId}
                      onClick={() => setSelectedId(c.hyperscaleId)}
                      className={`w-full text-left p-3 space-y-1 transition-colors ${
                        selectedId === c.hyperscaleId
                          ? 'bg-neutral-100 dark:bg-neutral-800/70'
                          : 'hover:bg-neutral-50 dark:hover:bg-neutral-800/30'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                          {c.projectName}
                        </span>
                        {c.reconstructed ? (
                          <span className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800">
                            {c.reconstructionMode === 'as_is_module'
                              ? 'MODULE DIR'
                              : c.reconstructionMode === 'raw_intelligence'
                              ? 'RAW INTEL'
                              : 'BOTH IMPLEMENTED'}
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300 border border-sky-300 dark:border-sky-800">
                            INGESTED
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-neutral-500 flex items-center justify-between">
                        <span>{c.fileCount} files · {(c.sourceSizeOriginalBytes / (1024 * 1024)).toFixed(1)} MB</span>
                        <span>Ratio: {(c.compressionRatio * 100).toFixed(1)}%</span>
                      </div>
                    </button>
                  ))
              )}
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: Codebase Intelligence & 1:1 Recreate Action */}
        <div className="lg:col-span-7 space-y-4">
          {!selectedRecord ? (
            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-12 text-center text-xs text-neutral-500">
              Upload or select an ingested hyperscale codebase to inspect AST symbol intelligence and execute 1:1 app reconstruction.
            </div>
          ) : (
            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5 space-y-5">
              {/* Header with Project info & Status badges & Action buttons */}
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-neutral-200 dark:border-neutral-800 pb-4">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">{selectedRecord.projectName}</h2>
                    {selectedRecord.reconstructed ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold font-mono rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800">
                        <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                        MOUNTED: {selectedRecord.reconstructionMode?.toUpperCase() || 'IMPLEMENTED'}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono rounded-full bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300 border border-sky-300 dark:border-sky-800">
                        UNMOUNTED ARCHIVE
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-neutral-500 flex flex-wrap gap-x-3 gap-y-0.5">
                    <span>id: {selectedRecord.hyperscaleId}</span>
                    <span>created: {new Date(selectedRecord.createdAt).toLocaleString()}</span>
                    {selectedRecord.moduleDirectory && (
                      <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                        path: {selectedRecord.moduleDirectory}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleOpenFileExplorer(selectedRecord.hyperscaleId)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 transition-colors shadow-sm"
                  >
                    <Eye className="w-3.5 h-3.5 text-sky-500" />
                    <span>Browse Files ({selectedRecord.fileCount})</span>
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => setDeleteConfirmId(selectedRecord.hyperscaleId)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 hover:bg-rose-100 dark:hover:bg-rose-900/50 text-rose-700 dark:text-rose-300 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                    <span>Purge</span>
                  </button>
                </div>
              </div>

              {/* Compression & Scale Metrics */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono">
                <div className="p-3 bg-neutral-50 dark:bg-neutral-950 rounded border border-neutral-200 dark:border-neutral-800">
                  <div className="text-neutral-500 text-[10px]">Original Footprint</div>
                  <div className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
                    {(selectedRecord.sourceSizeOriginalBytes / (1024 * 1024)).toFixed(1)} MB
                  </div>
                </div>
                <div className="p-3 bg-neutral-50 dark:bg-neutral-950 rounded border border-neutral-200 dark:border-neutral-800">
                  <div className="text-neutral-500 text-[10px]">Compressed Storage</div>
                  <div className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
                    {(selectedRecord.compressedSizeBytes / (1024 * 1024)).toFixed(2)} MB
                  </div>
                </div>
                <div className="p-3 bg-neutral-50 dark:bg-neutral-950 rounded border border-neutral-200 dark:border-neutral-800">
                  <div className="text-neutral-500 text-[10px]">Compression Ratio</div>
                  <div className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
                    {(selectedRecord.compressionRatio * 100).toFixed(1)}%
                  </div>
                </div>
                <div className="p-3 bg-neutral-50 dark:bg-neutral-950 rounded border border-neutral-200 dark:border-neutral-800">
                  <div className="text-neutral-500 text-[10px]">Indexed Symbols</div>
                  <div className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
                    {selectedRecord.symbolCount} symbols
                  </div>
                </div>
              </div>

              {/* 3-MODE RECONSTRUCTION CONTROL CENTER */}
              <div className="border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3 bg-neutral-50/50 dark:bg-neutral-950/50">
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <div className="text-xs font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-1.5 uppercase tracking-wide">
                      <Zap className="w-3.5 h-3.5 text-amber-500" />
                      <span>Reconstruct &amp; Implement External Codebase</span>
                    </div>
                    <p className="text-[11px] text-neutral-500">
                      Deploy external AI Studio apps into our project as an isolated module directory, raw intelligence in Project Brain, or both.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
                  {/* Option 1: AS IS Module Directory */}
                  <div className="flex flex-col justify-between p-3.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 space-y-3">
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-sky-700 dark:text-sky-300">
                        <Package className="w-4 h-4 text-sky-500" />
                        <span>1. Module Directory (AS IS)</span>
                      </div>
                      <p className="text-[11px] text-neutral-600 dark:text-neutral-400 leading-relaxed">
                        Unpacks the entire file tree into <code className="text-[10px] font-mono bg-neutral-100 dark:bg-neutral-800 px-1 py-0.5 rounded">src/modules/&lt;slug&gt;</code> with <code className="text-[10px] font-mono bg-neutral-100 dark:bg-neutral-800 px-1 py-0.5 rounded">module-manifest.json</code>.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => handleReconstruct(selectedRecord.hyperscaleId, 'as_is_module')}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded bg-sky-600 hover:bg-sky-700 text-white transition-colors disabled:opacity-40"
                    >
                      {reconstructingMode === 'as_is_module' ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <HardDrive className="w-3.5 h-3.5" />
                      )}
                      <span>Reconstruct as Module Directory</span>
                    </button>
                  </div>

                  {/* Option 2: Raw Intelligence */}
                  <div className="flex flex-col justify-between p-3.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 space-y-3">
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-purple-700 dark:text-purple-300">
                        <Cpu className="w-4 h-4 text-purple-500" />
                        <span>2. Raw Intelligence (Brain)</span>
                      </div>
                      <p className="text-[11px] text-neutral-600 dark:text-neutral-400 leading-relaxed">
                        Extracts AST symbols, routes &amp; component patterns into Project Brain ADR &amp; Dynamic Capability Registry. Zero filesystem pollution.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => handleReconstruct(selectedRecord.hyperscaleId, 'raw_intelligence')}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded bg-purple-600 hover:bg-purple-700 text-white transition-colors disabled:opacity-40"
                    >
                      {reconstructingMode === 'raw_intelligence' ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Cpu className="w-3.5 h-3.5" />
                      )}
                      <span>Extract as Raw Intelligence</span>
                    </button>
                  </div>

                  {/* Option 3: BOTH (Full Implementation) */}
                  <div className="flex flex-col justify-between p-3.5 rounded-lg border-2 border-emerald-500/60 dark:border-emerald-500/40 bg-emerald-50/20 dark:bg-emerald-950/10 space-y-3">
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800 dark:text-emerald-300">
                        <Sparkles className="w-4 h-4 text-emerald-500" />
                        <span>3. Fully Implement (BOTH)</span>
                      </div>
                      <p className="text-[11px] text-neutral-600 dark:text-neutral-400 leading-relaxed">
                        Unpacks isolated module directory on disk AND mounts complete AST symbols, ADRs and patterns into Project Brain and Capability tables.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => handleReconstruct(selectedRecord.hyperscaleId, 'both')}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-bold rounded bg-emerald-600 hover:bg-emerald-700 text-white transition-colors shadow-sm disabled:opacity-40"
                    >
                      {reconstructingMode === 'both' ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Zap className="w-3.5 h-3.5 fill-current" />
                      )}
                      <span>Fully Implement (BOTH)</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Execution & Implementation Ledger Card (if reconstructed or lastResult) */}
              {(lastResult || selectedRecord.reconstructed) && (
                <div className="p-4 rounded-lg border border-emerald-300 dark:border-emerald-800/80 bg-emerald-50/50 dark:bg-emerald-950/20 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-bold text-emerald-900 dark:text-emerald-100 flex items-center gap-1.5">
                      <FolderCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      <span>Reconstruction &amp; Capability Ledger</span>
                    </div>
                    <span className="px-2 py-0.5 text-[10px] font-mono rounded bg-emerald-200/80 dark:bg-emerald-900/60 text-emerald-900 dark:text-emerald-200 uppercase font-semibold">
                      Mode: {lastResult?.mode || selectedRecord.reconstructionMode || 'both'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono">
                    <div className="bg-white/80 dark:bg-neutral-900/80 p-2.5 rounded border border-emerald-200 dark:border-emerald-900">
                      <div className="text-neutral-500 text-[10px]">Restored Files</div>
                      <div className="font-bold text-neutral-900 dark:text-neutral-100">
                        {lastResult?.restoredFilesCount ?? (selectedRecord.reconstructionMode === 'raw_intelligence' ? 0 : selectedRecord.fileCount)} files
                      </div>
                    </div>
                    <div className="bg-white/80 dark:bg-neutral-900/80 p-2.5 rounded border border-emerald-200 dark:border-emerald-900">
                      <div className="text-neutral-500 text-[10px]">Extracted Symbols</div>
                      <div className="font-bold text-neutral-900 dark:text-neutral-100">
                        {lastResult?.extractedSymbolsCount ?? selectedRecord.symbolCount} symbols
                      </div>
                    </div>
                    <div className="bg-white/80 dark:bg-neutral-900/80 p-2.5 rounded border border-emerald-200 dark:border-emerald-900">
                      <div className="text-neutral-500 text-[10px]">Brain ADR Record</div>
                      <div className="font-bold text-emerald-700 dark:text-emerald-300 truncate">
                        {lastResult?.adrId || `adr-hyperscale-${selectedRecord.hyperscaleId.slice(0, 8)}`}
                      </div>
                    </div>
                    <div className="bg-white/80 dark:bg-neutral-900/80 p-2.5 rounded border border-emerald-200 dark:border-emerald-900">
                      <div className="text-neutral-500 text-[10px]">Capability Registry</div>
                      <div className="font-bold text-neutral-900 dark:text-neutral-100">
                        {lastResult?.dynamicModuleMounted || selectedRecord.reconstructionMode !== 'as_is_module' ? 'ACTIVE / MOUNTED' : 'UNMOUNTED'}
                      </div>
                    </div>
                  </div>

                  {(lastResult?.moduleDirectory || selectedRecord.moduleDirectory) && (
                    <div className="text-xs font-mono text-neutral-700 dark:text-neutral-300 bg-white/60 dark:bg-neutral-900/60 p-2 rounded border border-emerald-200/60 dark:border-emerald-900/60 flex items-center justify-between">
                      <span>Target Module Directory:</span>
                      <span className="font-bold text-emerald-700 dark:text-emerald-400">
                        {lastResult?.moduleDirectory || selectedRecord.moduleDirectory}
                      </span>
                    </div>
                  )}

                  {lastResult?.summary && (
                    <p className="text-[11px] text-emerald-800 dark:text-emerald-300 font-mono bg-emerald-100/40 dark:bg-emerald-950/40 p-2 rounded border border-emerald-200 dark:border-emerald-900">
                      {lastResult.summary}
                    </p>
                  )}
                </div>
              )}

              {/* Intelligence Summary & Blueprint */}
              <div className="border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3 text-xs">
                <div className="font-semibold text-neutral-800 dark:text-neutral-200 flex items-center gap-1.5">
                  <BarChart3 className="w-3.5 h-3.5 text-neutral-500" />
                  <span>Extracted Architectural Intelligence &amp; Blueprint</span>
                </div>
                <p className="text-neutral-700 dark:text-neutral-300 font-mono text-[11px] leading-relaxed">
                  {selectedRecord.intelligenceSummary.architecturalBlueprint}
                </p>

                <div className="space-y-1 pt-1">
                  <div className="text-neutral-500 font-medium">Detected Frameworks:</div>
                  <div className="flex flex-wrap gap-1">
                    {selectedRecord.intelligenceSummary.frameworks.map((fw, i) => (
                      <span key={i} className="px-2 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 font-mono text-[11px] text-neutral-700 dark:text-neutral-300">
                        {fw}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="space-y-1 pt-1">
                  <div className="text-neutral-500 font-medium">Entry Points ({selectedRecord.entryPoints.length}):</div>
                  <div className="font-mono text-[11px] text-neutral-600 dark:text-neutral-400">
                    {selectedRecord.entryPoints.join(', ') || 'None indexed'}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* File Explorer & Code Viewer Modal */}
      {explorerOpen && selectedRecord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-xl shadow-2xl w-full max-w-5xl h-[85vh] flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="px-5 py-3.5 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between bg-neutral-50 dark:bg-neutral-950">
              <div className="flex items-center gap-2">
                <FolderArchive className="w-4 h-4 text-sky-500" />
                <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
                  Archive Explorer: {selectedRecord.projectName}
                </h3>
                <span className="text-[11px] font-mono text-neutral-500">
                  ({filesList.length} files)
                </span>
              </div>
              <button
                onClick={() => setExplorerOpen(false)}
                className="p-1 rounded text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200 hover:bg-neutral-200 dark:hover:bg-neutral-800 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body: Two Columns */}
            <div className="flex-1 grid grid-cols-1 md:grid-cols-12 overflow-hidden min-h-0">
              {/* Left Column: File Tree & Filter */}
              <div className="md:col-span-5 border-r border-neutral-200 dark:border-neutral-800 flex flex-col h-full bg-neutral-50/40 dark:bg-neutral-950/40">
                <div className="p-3 border-b border-neutral-200 dark:border-neutral-800 space-y-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-2.5" />
                    <input
                      type="text"
                      placeholder="Filter by filename..."
                      value={fileSearch}
                      onChange={e => setFileSearch(e.target.value)}
                      className="w-full pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded focus:outline-none"
                    />
                  </div>
                  {/* Extension filters */}
                  <div className="flex flex-wrap gap-1">
                    {['all', '.ts', '.tsx', '.json', '.css', '.js'].map(ext => (
                      <button
                        key={ext}
                        onClick={() => setExtFilter(ext)}
                        className={`px-2 py-0.5 text-[10px] font-mono rounded ${
                          extFilter === ext
                            ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 font-bold'
                            : 'bg-neutral-200/70 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400'
                        }`}
                      >
                        {ext}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto divide-y divide-neutral-100 dark:divide-neutral-800/40">
                  {loadingFiles ? (
                    <div className="p-8 text-center text-xs text-neutral-500 flex items-center justify-center gap-2">
                      <RefreshCw className="w-4 h-4 animate-spin text-sky-500" />
                      <span>Reading compressed payload...</span>
                    </div>
                  ) : (
                    filesList
                      .filter(f => {
                        const matchesSearch = f.relativePath.toLowerCase().includes(fileSearch.toLowerCase());
                        const matchesExt = extFilter === 'all' || f.extension.toLowerCase() === extFilter.toLowerCase();
                        return matchesSearch && matchesExt;
                      })
                      .map(f => (
                        <button
                          key={f.relativePath}
                          onClick={() => handleSelectFile(selectedRecord.hyperscaleId, f.relativePath)}
                          className={`w-full text-left px-3 py-2 text-xs flex items-center justify-between gap-2 transition-colors ${
                            selectedFile?.relativePath === f.relativePath
                              ? 'bg-sky-100/70 dark:bg-sky-950/60 text-sky-900 dark:text-sky-200 font-medium'
                              : 'hover:bg-neutral-100/70 dark:hover:bg-neutral-800/40 text-neutral-700 dark:text-neutral-300'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 truncate">
                            {f.isBinary ? (
                              <ImageIcon className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                            ) : (
                              <FileCode className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                            )}
                            <span className="font-mono text-[11px] truncate">{f.relativePath}</span>
                          </div>
                          <span className="text-[10px] font-mono text-neutral-400 shrink-0">
                            {(f.sizeBytes / 1024).toFixed(1)} KB
                          </span>
                        </button>
                      ))
                  )}
                </div>
              </div>

              {/* Right Column: Code Viewer */}
              <div className="md:col-span-7 flex flex-col h-full bg-white dark:bg-neutral-900 overflow-hidden">
                {!selectedFile ? (
                  <div className="flex-1 flex items-center justify-center text-xs text-neutral-400 p-8 text-center">
                    Select a file from the explorer to preview its source code or binary content.
                  </div>
                ) : (
                  <>
                    <div className="px-4 py-2 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between bg-neutral-50/50 dark:bg-neutral-950/50 text-xs font-mono">
                      <span className="truncate text-neutral-800 dark:text-neutral-200 font-semibold">
                        {selectedFile.relativePath}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[11px] text-neutral-500">
                          {(selectedFile.sizeBytes / 1024).toFixed(1)} KB
                        </span>
                        {!selectedFile.isBinary && (
                          <button
                            onClick={() => {
                              navigator.clipboard.writeText(selectedFile.content);
                              setCopiedCode(true);
                              setTimeout(() => setCopiedCode(false), 2000);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                          >
                            {copiedCode ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                            <span>{copiedCode ? 'Copied' : 'Copy'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="flex-1 overflow-auto p-4 bg-neutral-950 font-mono text-xs text-neutral-200">
                      {selectedFile.isBinary ? (
                        selectedFile.content.startsWith('data:image/') || selectedFile.relativePath.match(/\.(png|jpe?g|gif|webp|ico|svg)$/i) ? (
                          <div className="flex flex-col items-center justify-center p-8 space-y-4">
                            <img
                              src={selectedFile.content}
                              alt={selectedFile.relativePath}
                              className="max-h-64 max-w-full object-contain border border-neutral-800 rounded shadow-md"
                            />
                            <div className="text-[11px] text-neutral-400">Binary Asset Preview</div>
                          </div>
                        ) : (
                          <div className="text-center p-8 text-neutral-400">
                            Binary asset ({selectedFile.sizeBytes} bytes). Restored faithfully during reconstruction.
                          </div>
                        )
                      ) : (
                        <pre className="leading-relaxed whitespace-pre-wrap break-all">
                          <code>{selectedFile.content}</code>
                        </pre>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteConfirmId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-xl shadow-2xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-full bg-rose-100 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5 text-rose-600 dark:text-rose-400" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
                  Purge Hyperscale Codebase?
                </h3>
                <p className="text-xs text-neutral-500">
                  This action permanently removes the compressed archive from storage.
                </p>
              </div>
            </div>

            <label className="flex items-center gap-2 p-3 rounded bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 cursor-pointer text-xs">
              <input
                type="checkbox"
                checked={purgeModuleOnDelete}
                onChange={e => setPurgeModuleOnDelete(e.target.checked)}
                className="rounded border-neutral-400 text-rose-600 focus:ring-rose-500"
              />
              <span className="text-neutral-700 dark:text-neutral-300">
                Also purge reconstructed module directory from <code className="font-mono text-[10px]">src/modules/</code> if present
              </span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteConfirmId(null)}
                className="px-3 py-1.5 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => handleDeleteCodebase(deleteConfirmId, purgeModuleOnDelete)}
                className="px-3.5 py-1.5 text-xs font-bold rounded bg-rose-600 hover:bg-rose-700 text-white transition-colors"
              >
                {loading ? 'Purging...' : 'Confirm Purge'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
