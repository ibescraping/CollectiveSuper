import React, { useState, useEffect, useCallback } from 'react';
import { ProjectPassport } from '../server/sef/types';
import { WorkspaceManifest } from '../server/sandboxTypes';
import { apiAuthFetch, formatBytesCompact } from '../utils/workspaceApi';
import {
  FolderGit2,
  Search,
  RefreshCw,
  FileCode2,
  GitFork,
  Route,
  Cpu,
  AlertCircle,
  CheckCircle2,
  BookMarked,
  Lock
} from 'lucide-react';

interface ProjectsIntelligenceViewProps {
  isAuthenticated: boolean;
  onFocusAuth: () => void;
  passport: ProjectPassport | null;
  onRefreshPassport: () => Promise<void>;
}

export const ProjectsIntelligenceView: React.FC<ProjectsIntelligenceViewProps> = ({
  isAuthenticated,
  onFocusAuth,
  passport,
  onRefreshPassport
}) => {
  const [subTab, setSubTab] = useState<'overview' | 'files' | 'impact' | 'routes' | 'symbols' | 'notes'>('overview');
  const [manifestFiles, setManifestFiles] = useState<WorkspaceManifest['files']>([]);
  const [fileFilter, setFileFilter] = useState('');
  const [selectedFilePath, setSelectedFilePath] = useState<string>('server.ts');
  const [fileViewMode, setFileViewMode] = useState<'source' | 'skeleton'>('source');
  const [fileContent, setFileContent] = useState<{ path: string; lineCount: number; content: string; truncated: boolean } | null>(null);
  const [fileSkeleton, setFileSkeleton] = useState<{ path: string; originalChars: number; skeletonChars: number; reductionPercent: number; skeleton: string } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  const [impactTarget, setImpactTarget] = useState<string>('src/server/sef/big5.ts');
  const [impactResult, setImpactResult] = useState<{
    targetFile: string;
    reconciledRevision: string;
    directDependents: string[];
    affectedApiRoutes: Array<{ method: string; path: string; file: string }>;
    definedSymbols: string[];
  } | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchHits, setSearchHits] = useState<Array<{ file: string; line: number; snippet: string }>>([]);
  const [routeFilter, setRouteFilter] = useState('');
  const [symbolFilter, setSymbolFilter] = useState('');

  const [noteCategory, setNoteCategory] = useState<'decision' | 'knownFailure' | 'openIssue' | 'verifiedFix'>('openIssue');
  const [noteText, setNoteText] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  const loadFilesList = useCallback(async () => {
    if (!isAuthenticated) return;
    const res = await apiAuthFetch('/api/sef/intelligence/files');
    if (res.ok) {
      const data: WorkspaceManifest = await res.json();
      setManifestFiles(data.files || []);
    }
  }, [isAuthenticated]);

  const loadSourceFile = useCallback(
    async (relPath: string, modeOverride?: 'source' | 'skeleton') => {
      if (!isAuthenticated || !relPath) return;
      const mode = modeOverride || fileViewMode;
      setSelectedFilePath(relPath);
      setFileError(null);
      if (mode === 'skeleton') {
        const res = await apiAuthFetch(`/api/sef/intelligence/skeleton?path=${encodeURIComponent(relPath)}`);
        const data = await res.json();
        if (res.ok && data.ok) {
          setFileSkeleton(data);
        } else {
          setFileSkeleton(null);
          setFileError(data.error || 'Could not extract AST skeleton.');
        }
        return;
      }
      const res = await apiAuthFetch(`/api/sef/intelligence/file?path=${encodeURIComponent(relPath)}`);
      const data = await res.json();
      if (res.ok && data.ok) {
        setFileContent(data);
      } else {
        setFileContent(null);
        setFileError(data.error || 'Could not read file.');
      }
    },
    [isAuthenticated, fileViewMode]
  );

  const runImpactAnalysis = useCallback(
    async (relPath: string) => {
      if (!isAuthenticated || !relPath) return;
      setImpactTarget(relPath);
      const res = await apiAuthFetch(`/api/sef/intelligence/impact?file=${encodeURIComponent(relPath)}`);
      if (res.ok) {
        setImpactResult(await res.json());
      }
    },
    [isAuthenticated]
  );

  useEffect(() => {
    if (isAuthenticated) {
      loadFilesList();
      loadSourceFile('server.ts');
      runImpactAnalysis('src/server/sef/big5.ts');
    }
  }, [isAuthenticated, loadFilesList, loadSourceFile, runImpactAnalysis]);

  const handleSourceSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    const res = await apiAuthFetch(`/api/sef/intelligence/search?q=${encodeURIComponent(searchQuery.trim())}`);
    if (res.ok) {
      setSearchHits(await res.json());
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteText.trim()) return;
    setIsBusy(true);
    try {
      const res = await apiAuthFetch('/api/sef/intelligence/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: noteCategory, text: noteText.trim() })
      });
      if (res.ok) {
        setNoteText('');
        await onRefreshPassport();
      }
    } finally {
      setIsBusy(false);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-8 text-center space-y-4">
        <Lock className="w-7 h-7 text-amber-600 mx-auto" />
        <div className="text-sm font-semibold">Sign In Required to Inspect Project Intelligence &amp; Source Code</div>
        <button
          onClick={onFocusAuth}
          className="px-4 py-2 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md"
        >
          Operator Sign-In
        </button>
      </div>
    );
  }

  const filteredFiles = manifestFiles.filter(f =>
    !fileFilter.trim() || f.relativePath.toLowerCase().includes(fileFilter.trim().toLowerCase())
  );
  const filteredRoutes = (passport?.apiRoutes || []).filter(r =>
    !routeFilter.trim() ||
    r.path.toLowerCase().includes(routeFilter.toLowerCase()) ||
    r.method.toLowerCase().includes(routeFilter.toLowerCase()) ||
    r.file.toLowerCase().includes(routeFilter.toLowerCase())
  );
  const filteredSymbols = (passport?.tsSymbols || []).filter(s =>
    !symbolFilter.trim() ||
    s.file.toLowerCase().includes(symbolFilter.toLowerCase()) ||
    s.functions.some(fn => fn.toLowerCase().includes(symbolFilter.toLowerCase())) ||
    s.components.some(c => c.toLowerCase().includes(symbolFilter.toLowerCase()))
  );

  return (
    <div className="space-y-4">
      {/* Header & Reconcile */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-neutral-900 dark:text-neutral-100">
            <FolderGit2 className="w-4 h-4" />
            <span>Project Intelligence Engine · {passport?.projectId || 'super-collective'}</span>
          </div>
          <div className="text-xs font-mono text-neutral-500 mt-0.5">
            Revision {passport?.sourceRevision || '—'} · {passport ? Object.keys(passport.fileHashes).length : 0} AST-tracked files · {passport?.apiRoutes.length || 0} HTTP API routes · {passport?.tests.length || 0} test suites
          </div>
        </div>

        <button
          onClick={onRefreshPassport}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 self-start"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Reconcile AST Passport</span>
        </button>
      </div>

      {/* Navigation Sub-Tabs */}
      <div className="flex flex-wrap items-center gap-1 border-b border-neutral-200 dark:border-neutral-800 text-xs">
        {[
          { id: 'overview', label: 'Passport & Architecture' },
          { id: 'files', label: `Files & Search (${manifestFiles.length})` },
          { id: 'impact', label: 'Dependency & Impact' },
          { id: 'routes', label: `API Routes (${passport?.apiRoutes.length || 0})` },
          { id: 'symbols', label: `AST Symbols (${passport?.tsSymbols.length || 0})` },
          { id: 'notes', label: 'Bugs, Decisions & Fixes' }
        ].map(t => (
          <button
            key={t.id}
            onClick={() => setSubTab(t.id as any)}
            className={`px-3 py-2 border-b-2 font-medium transition-colors ${
              subTab === t.id
                ? 'border-neutral-900 dark:border-neutral-100 text-neutral-900 dark:text-white font-semibold'
                : 'border-transparent text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* OVERVIEW / PASSPORT */}
      {subTab === 'overview' && passport && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3 text-xs">
            <h3 className="font-semibold text-neutral-900 dark:text-neutral-100">Architecture Map</h3>
            <div className="space-y-2 text-neutral-700 dark:text-neutral-300">
              <div><span className="text-neutral-500">Runtime:</span> <span className="font-mono">{passport.architectureSummary.runtime}</span></div>
              <div><span className="text-neutral-500">Frontend:</span> <span className="font-mono">{passport.architectureSummary.frontendFramework}</span></div>
              <div><span className="text-neutral-500">Backend:</span> <span className="font-mono">{passport.architectureSummary.backendFramework}</span></div>
              <div><span className="text-neutral-500">Entry Points:</span> <span className="font-mono">{passport.architectureSummary.entryPoints.join(', ')}</span></div>
              <div><span className="text-neutral-500">Manifest SHA-256:</span> <span className="font-mono break-all">{passport.manifestSha256}</span></div>
              <div><span className="text-neutral-500">Test Suites:</span> <span className="font-mono">{passport.tests.join(', ')}</span></div>
              <div><span className="text-neutral-500">Deploy Config:</span> <span className="font-mono">{passport.deploymentConfig.join(', ')}</span></div>
            </div>
          </div>

          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-3 text-xs">
            <h3 className="font-semibold text-neutral-900 dark:text-neutral-100">
              Dependencies ({Object.keys(passport.dependencies.runtime).length} runtime · {Object.keys(passport.dependencies.dev).length} dev)
            </h3>
            <div className="grid grid-cols-2 gap-3 max-h-64 overflow-y-auto">
              <div>
                <div className="text-[11px] font-semibold text-neutral-500 mb-1">Runtime</div>
                <div className="space-y-1 font-mono text-[11px]">
                  {Object.entries(passport.dependencies.runtime).map(([pkg, ver]) => (
                    <div key={pkg} className="flex justify-between gap-2">
                      <span className="truncate">{pkg}</span>
                      <span className="text-neutral-500 shrink-0">{ver}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-semibold text-neutral-500 mb-1">Dev Dependencies</div>
                <div className="space-y-1 font-mono text-[11px]">
                  {Object.entries(passport.dependencies.dev).map(([pkg, ver]) => (
                    <div key={pkg} className="flex justify-between gap-2">
                      <span className="truncate">{pkg}</span>
                      <span className="text-neutral-500 shrink-0">{ver}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* FILES & SOURCE SEARCH */}
      {subTab === 'files' && (
        <div className="space-y-4">
          <form onSubmit={handleSourceSearch} className="flex gap-2">
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search indexed source code across project (e.g. runChiefEngineer, requireOperatorAuth)..."
              className="flex-1 px-3 py-2 text-xs bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-md"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md"
            >
              <Search className="w-3.5 h-3.5" />
              <span>Search Source</span>
            </button>
          </form>

          {searchHits.length > 0 && (
            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-3 space-y-1.5 max-h-48 overflow-y-auto text-xs font-mono">
              <div className="text-[11px] font-sans font-semibold text-neutral-500">
                Search Matches ({searchHits.length})
              </div>
              {searchHits.map((hit, idx) => (
                <button
                  key={idx}
                  onClick={() => loadSourceFile(hit.file)}
                  className="w-full text-left px-2 py-1 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 flex items-baseline gap-2"
                >
                  <span className="text-emerald-700 dark:text-emerald-400 shrink-0">
                    {hit.file}:{hit.line}
                  </span>
                  <span className="text-neutral-600 dark:text-neutral-400 truncate">{hit.snippet}</span>
                </button>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-4 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
              <div className="p-2.5 border-b border-neutral-200 dark:border-neutral-800">
                <input
                  type="text"
                  value={fileFilter}
                  onChange={e => setFileFilter(e.target.value)}
                  placeholder="Filter file inventory..."
                  className="w-full px-2.5 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded"
                />
              </div>
              <div className="max-h-[500px] overflow-y-auto divide-y divide-neutral-200 dark:divide-neutral-800 text-xs font-mono">
                {filteredFiles.map(f => (
                  <button
                    key={f.relativePath}
                    onClick={() => loadSourceFile(f.relativePath)}
                    className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 transition-colors ${
                      selectedFilePath === f.relativePath
                        ? 'bg-neutral-100 dark:bg-neutral-800 font-semibold text-neutral-900 dark:text-white'
                        : 'text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800/40'
                    }`}
                  >
                    <span className="truncate">{f.relativePath}</span>
                    <span className="text-[10px] text-neutral-500 shrink-0 tabular-nums">{formatBytesCompact(f.sizeBytes)}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="lg:col-span-8 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="font-mono font-semibold text-neutral-900 dark:text-neutral-100 flex items-center gap-1.5 truncate">
                  <FileCode2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{selectedFilePath}</span>
                  {fileViewMode === 'source' && fileContent && (
                    <span className="text-neutral-500 font-normal">({fileContent.lineCount} lines)</span>
                  )}
                  {fileViewMode === 'skeleton' && fileSkeleton && (
                    <span className="text-emerald-700 dark:text-emerald-400 font-normal">
                      (AST Skeleton · {fileSkeleton.reductionPercent}% compression)
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <div className="inline-flex border border-neutral-300 dark:border-neutral-700 rounded overflow-hidden text-[11px]">
                    <button
                      type="button"
                      onClick={() => {
                        setFileViewMode('source');
                        loadSourceFile(selectedFilePath, 'source');
                      }}
                      className={`px-2 py-1 ${
                        fileViewMode === 'source'
                          ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 font-semibold'
                          : 'hover:bg-neutral-100 dark:hover:bg-neutral-800'
                      }`}
                    >
                      Full Source
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setFileViewMode('skeleton');
                        loadSourceFile(selectedFilePath, 'skeleton');
                      }}
                      className={`px-2 py-1 ${
                        fileViewMode === 'skeleton'
                          ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 font-semibold'
                          : 'hover:bg-neutral-100 dark:hover:bg-neutral-800'
                      }`}
                    >
                      AST Skeleton
                    </button>
                  </div>
                  <button
                    onClick={() => {
                      runImpactAnalysis(selectedFilePath);
                      setSubTab('impact');
                    }}
                    className="px-2.5 py-1 text-[11px] font-medium border border-neutral-300 dark:border-neutral-700 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 shrink-0"
                  >
                    Analyze Change Impact
                  </button>
                </div>
              </div>
              {fileError ? (
                <div className="p-4 text-xs text-rose-600">{fileError}</div>
              ) : fileViewMode === 'skeleton' ? (
                fileSkeleton ? (
                  <pre className="p-3 bg-neutral-950 text-emerald-200 font-mono text-[11px] max-h-[500px] overflow-auto leading-relaxed">
                    {fileSkeleton.skeleton}
                  </pre>
                ) : (
                  <div className="p-6 text-xs text-neutral-500">Extracting AST skeleton...</div>
                )
              ) : fileContent ? (
                <pre className="p-3 bg-neutral-950 text-neutral-200 font-mono text-[11px] max-h-[500px] overflow-auto leading-relaxed">
                  {fileContent.content}
                </pre>
              ) : (
                <div className="p-6 text-xs text-neutral-500">Select a file from inventory to inspect its source.</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* DEPENDENCY & CHANGE IMPACT */}
      {subTab === 'impact' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 flex flex-col sm:flex-row gap-2">
            <select
              value={impactTarget}
              onChange={e => runImpactAnalysis(e.target.value)}
              className="flex-1 px-3 py-2 text-xs font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md"
            >
              {manifestFiles
                .filter(f => /\.(ts|tsx|js|jsx|py)$/.test(f.relativePath))
                .map(f => (
                  <option key={f.relativePath} value={f.relativePath}>
                    {f.relativePath}
                  </option>
                ))}
            </select>
            <button
              onClick={() => runImpactAnalysis(impactTarget)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md shrink-0"
            >
              <GitFork className="w-3.5 h-3.5" />
              <span>Analyze Impact</span>
            </button>
          </div>

          {impactResult && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2">
                <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                  Direct Dependents ({impactResult.directDependents.length})
                </div>
                <div className="space-y-1 font-mono text-[11px] max-h-64 overflow-y-auto text-neutral-700 dark:text-neutral-300">
                  {impactResult.directDependents.length === 0 ? (
                    <span className="text-neutral-500">No direct importers detected.</span>
                  ) : (
                    impactResult.directDependents.map(dep => <div key={dep}>{dep}</div>)
                  )}
                </div>
              </div>

              <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2">
                <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                  Affected API Routes ({impactResult.affectedApiRoutes.length})
                </div>
                <div className="space-y-1 font-mono text-[11px] max-h-64 overflow-y-auto">
                  {impactResult.affectedApiRoutes.length === 0 ? (
                    <span className="text-neutral-500">No HTTP endpoints directly coupled.</span>
                  ) : (
                    impactResult.affectedApiRoutes.map((r, i) => (
                      <div key={i} className="text-neutral-700 dark:text-neutral-300">
                        <span className="font-semibold">{r.method}</span> {r.path}
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2">
                <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                  Exported &amp; Defined Symbols ({impactResult.definedSymbols.length})
                </div>
                <div className="space-y-1 font-mono text-[11px] max-h-64 overflow-y-auto text-neutral-700 dark:text-neutral-300">
                  {impactResult.definedSymbols.length === 0 ? (
                    <span className="text-neutral-500">No top-level symbols indexed.</span>
                  ) : (
                    impactResult.definedSymbols.map((sym, i) => <div key={i}>{sym}</div>)
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* API ROUTES INVENTORY */}
      {subTab === 'routes' && (
        <div className="space-y-3">
          <input
            type="text"
            value={routeFilter}
            onChange={e => setRouteFilter(e.target.value)}
            placeholder="Filter discovered Express HTTP API routes..."
            className="w-full px-3 py-2 text-xs bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-md"
          />
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
            <div className="overflow-x-auto max-h-[500px]">
              <table className="w-full text-left text-xs font-mono">
                <thead className="bg-neutral-50 dark:bg-neutral-800/60 border-b border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400">
                  <tr>
                    <th className="p-2.5">Method</th>
                    <th className="p-2.5">Path</th>
                    <th className="p-2.5">Location</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                  {filteredRoutes.map((r, i) => (
                    <tr key={i} className="hover:bg-neutral-50 dark:hover:bg-neutral-800/30">
                      <td className="p-2.5 font-semibold text-emerald-700 dark:text-emerald-400">{r.method}</td>
                      <td className="p-2.5 text-neutral-900 dark:text-neutral-100">{r.path}</td>
                      <td className="p-2.5 text-neutral-500">{r.file}:{r.line}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* AST FUNCTIONS & COMPONENTS */}
      {subTab === 'symbols' && (
        <div className="space-y-3">
          <input
            type="text"
            value={symbolFilter}
            onChange={e => setSymbolFilter(e.target.value)}
            placeholder="Filter modules, React components, functions, classes..."
            className="w-full px-3 py-2 text-xs bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-md"
          />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[520px] overflow-y-auto">
            {filteredSymbols.map(s => (
              <div key={s.file} className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-3 space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-semibold text-neutral-900 dark:text-neutral-100 truncate">{s.file}</span>
                  <Cpu className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                </div>
                {s.components.length > 0 && (
                  <div className="text-[11px] font-mono text-neutral-600 dark:text-neutral-400">
                    Components: {s.components.join(', ')}
                  </div>
                )}
                {s.functions.length > 0 && (
                  <div className="text-[11px] font-mono text-neutral-600 dark:text-neutral-400">
                    Functions: {s.functions.slice(0, 10).join(', ')}{s.functions.length > 10 ? ` (+${s.functions.length - 10})` : ''}
                  </div>
                )}
                {s.exports.length > 0 && (
                  <div className="text-[11px] font-mono text-neutral-500">
                    Exports: {s.exports.slice(0, 8).join(', ')}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* KNOWN BUGS, DECISIONS, VERIFIED FIXES, OPEN ISSUES */}
      {subTab === 'notes' && passport && (
        <div className="space-y-4">
          <form onSubmit={handleAddNote} className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 flex flex-col sm:flex-row gap-2">
            <select
              value={noteCategory}
              onChange={e => setNoteCategory(e.target.value as any)}
              className="px-2.5 py-2 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md"
            >
              <option value="decision">Engineering Decision</option>
              <option value="knownFailure">Known Bug / Failure</option>
              <option value="openIssue">Open Issue</option>
              <option value="verifiedFix">Verified Fix</option>
            </select>
            <input
              type="text"
              value={noteText}
              onChange={e => setNoteText(e.target.value)}
              placeholder="Record a verified architectural decision, known bug, open issue, or verified fix..."
              className="flex-1 px-3 py-2 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md"
            />
            <button
              type="submit"
              disabled={isBusy || !noteText.trim()}
              className="px-3.5 py-2 text-xs font-semibold bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 rounded-md disabled:opacity-40"
            >
              Record Entry
            </button>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2">
              <div className="font-semibold flex items-center gap-1.5 text-neutral-900 dark:text-neutral-100">
                <BookMarked className="w-3.5 h-3.5" />
                <span>Engineering Decisions ({passport.decisions.length})</span>
              </div>
              <ul className="space-y-1.5 text-neutral-700 dark:text-neutral-300 list-disc pl-4">
                {passport.decisions.map((d, i) => <li key={i}>{d}</li>)}
              </ul>
            </div>

            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2">
              <div className="font-semibold flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Verified Fixes ({passport.verifiedFixes.length})</span>
              </div>
              {passport.verifiedFixes.length === 0 ? (
                <p className="text-neutral-500">No verified fixes recorded yet.</p>
              ) : (
                <ul className="space-y-1.5 text-neutral-700 dark:text-neutral-300 list-disc pl-4">
                  {passport.verifiedFixes.map((f, i) => <li key={i}>{f}</li>)}
                </ul>
              )}
            </div>

            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2">
              <div className="font-semibold flex items-center gap-1.5 text-rose-700 dark:text-rose-400">
                <AlertCircle className="w-3.5 h-3.5" />
                <span>Known Bugs &amp; Failures ({passport.knownFailures.length})</span>
              </div>
              {passport.knownFailures.length === 0 ? (
                <p className="text-neutral-500">No known failures recorded.</p>
              ) : (
                <ul className="space-y-1.5 text-neutral-700 dark:text-neutral-300 list-disc pl-4">
                  {passport.knownFailures.map((k, i) => <li key={i}>{k}</li>)}
                </ul>
              )}
            </div>

            <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2">
              <div className="font-semibold flex items-center gap-1.5 text-amber-700 dark:text-amber-400">
                <Route className="w-3.5 h-3.5" />
                <span>Outstanding Issues ({passport.openIssues.length})</span>
              </div>
              {passport.openIssues.length === 0 ? (
                <p className="text-neutral-500">No outstanding issues tracked.</p>
              ) : (
                <ul className="space-y-1.5 text-neutral-700 dark:text-neutral-300 list-disc pl-4">
                  {passport.openIssues.map((o, i) => <li key={i}>{o}</li>)}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
