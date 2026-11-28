import React from 'react';
import { BackendStatus } from '../server/sandboxTypes';
import { WorkspaceTab } from '../utils/workspaceApi';
import {
  LayoutDashboard,
  Sparkles,
  FolderGit2,
  GitBranch,
  Server,
  Cpu,
  BookOpen,
  ShieldCheck,
  Crosshair,
  Shield,
  Moon,
  Sun,
  RefreshCw,
  Lock,
  Unlock,
  LogOut,
  Webhook,
  SlidersHorizontal,
  Brain,
  Gauge,
  Wrench,
  Compass,
  History,
  Scale,
  FolderArchive,
  Search
} from 'lucide-react';
import {
  COUNCIL_FORGE_EDITION,
  COUNCIL_FORGE_REVISION
} from '../utils/councilForgeRevision';

export type MainTab = WorkspaceTab;

export const WORKSPACE_NAV_ITEMS: Array<{
  id: WorkspaceTab;
  label: string;
  shortLabel: string;
  icon: React.ReactNode;
}> = [
  { id: 'dashboard', label: 'Dashboard', shortLabel: 'Dashboard', icon: <LayoutDashboard className="w-4 h-4" /> },
  { id: 'ai-developer', label: 'AI Developer', shortLabel: 'AI Dev', icon: <Sparkles className="w-4 h-4" /> },
  { id: 'chief-engineer-control', label: 'Chief Engineer Control', shortLabel: 'CE Control', icon: <SlidersHorizontal className="w-4 h-4" /> },
  { id: 'projects', label: 'Projects', shortLabel: 'Projects', icon: <FolderGit2 className="w-4 h-4" /> },
  { id: 'project-brain', label: 'Project Brain', shortLabel: 'Brain', icon: <Brain className="w-4 h-4" /> },
  { id: 'missions', label: 'Missions & Agents', shortLabel: 'Missions', icon: <GitBranch className="w-4 h-4" /> },
  { id: 'machines', label: 'Machines & Terminal', shortLabel: 'Machines', icon: <Server className="w-4 h-4" /> },
  { id: 'models', label: 'Models & Providers', shortLabel: 'Models', icon: <Cpu className="w-4 h-4" /> },
  { id: 'benchmarks', label: 'Benchmarks Lab', shortLabel: 'Benchmarks', icon: <Gauge className="w-4 h-4" /> },
  { id: 'capability-factory', label: 'Capability Factory', shortLabel: 'Factory', icon: <Wrench className="w-4 h-4" /> },
  { id: 'capability-router', label: 'Capability Router', shortLabel: 'Router', icon: <Compass className="w-4 h-4" /> },
  { id: 'evidence-lineage', label: 'Evidence & Lineage', shortLabel: 'Lineage', icon: <History className="w-4 h-4" /> },
  { id: 'evaluation-integrity', label: 'Evaluation Integrity', shortLabel: 'Eval', icon: <Scale className="w-4 h-4" /> },
  { id: 'hyperscale', label: 'HyperScale Codebases', shortLabel: 'HyperScale', icon: <FolderArchive className="w-4 h-4" /> },
  { id: 'github-scanner', label: 'GitHub Username Studio', shortLabel: 'GH Studio', icon: <Search className="w-4 h-4" /> },
  { id: 'knowledge', label: 'Knowledge Exchange', shortLabel: 'Knowledge', icon: <BookOpen className="w-4 h-4" /> },
  { id: 'activity', label: 'Activity & Verification', shortLabel: 'Activity', icon: <ShieldCheck className="w-4 h-4" /> },
  { id: 'red-team', label: 'Red Team', shortLabel: 'Red Team', icon: <Crosshair className="w-4 h-4" /> },
  { id: 'blue-team', label: 'Blue Team', shortLabel: 'Blue Team', icon: <Shield className="w-4 h-4" /> },
  { id: 'api-endpoints', label: 'API Endpoints', shortLabel: 'API', icon: <Webhook className="w-4 h-4" /> }
];

interface TerminalTopBarProps {
  currentTab: WorkspaceTab;
  onTabChange: (tab: WorkspaceTab) => void;
  backendStatus: BackendStatus;
  workerIdentity: string;
  onRefreshStatus: () => void;
  isProbing: boolean;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  isAuthenticated: boolean;
  principalId?: string | null;
  onSignOut: () => void;
  onFocusAuth: () => void;
}

export const TerminalTopBar: React.FC<TerminalTopBarProps> = ({
  currentTab,
  onTabChange,
  backendStatus,
  workerIdentity,
  onRefreshStatus,
  isProbing,
  darkMode,
  onToggleDarkMode,
  isAuthenticated,
  principalId,
  onSignOut,
  onFocusAuth
}) => {
  const [liveForgeStamp, setLiveForgeStamp] = React.useState<{ rev: number; edition: string }>({
    rev: COUNCIL_FORGE_REVISION,
    edition: COUNCIL_FORGE_EDITION
  });

  React.useEffect(() => {
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<{ revision: number; edition: string }>).detail;
      if (detail && typeof detail.revision === 'number') {
        setLiveForgeStamp({ rev: detail.revision, edition: detail.edition || `Rev ${detail.revision}` });
      }
    };
    window.addEventListener('council-forge-stamp-updated', handler);
    return () => window.removeEventListener('council-forge-stamp-updated', handler);
  }, []);

  return (
    <header className="border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 sticky top-0 z-30 transition-colors">
      <div className="max-w-[1600px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
        {/* Zone 1: Brand Wordmark */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            onClick={() => onTabChange('dashboard')}
            className="text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 rounded-sm flex items-center gap-2.5"
          >
            <span className="text-base font-bold tracking-tight text-neutral-900 dark:text-neutral-100 whitespace-nowrap">
              Super Collective
            </span>
            <span className="text-[11px] text-neutral-500 dark:text-neutral-400 font-mono hidden sm:inline">
              SEF Control Plane
            </span>
          </button>
          <button
            type="button"
            onClick={() => onTabChange('chief-engineer-control')}
            title={`Active Council Forge stamp: ${liveForgeStamp.edition}`}
            className="hidden lg:inline-flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100 whitespace-nowrap"
          >
            <span aria-hidden="true">·</span>
            <span>{liveForgeStamp.edition}</span>
          </button>
        </div>

        {/* Zone 2: Environment & Operator Status (unboxed crisp telemetry) */}
        <div className="flex items-center gap-3 sm:gap-5 shrink-0">
          <div className="hidden md:flex items-center gap-2 text-xs font-mono">
            <span className="text-neutral-500 dark:text-neutral-400">Execution:</span>
            {backendStatus === 'READY' ? (
              <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                READY ({workerIdentity})
              </span>
            ) : (
              <span className="text-amber-700 dark:text-amber-400 font-medium">
                {backendStatus}
              </span>
            )}
            <button
              onClick={onRefreshStatus}
              disabled={isProbing}
              title="Refresh environment & backend status"
              aria-label="Refresh backend status"
              className="p-1 text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isProbing ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <span className="hidden md:inline text-neutral-300 dark:text-neutral-700" aria-hidden="true">|</span>

          {isAuthenticated ? (
            <div className="flex items-center gap-2 text-xs">
              <Unlock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="hidden sm:inline font-mono text-neutral-700 dark:text-neutral-300">
                {principalId || 'operator:root-admin'}
              </span>
              <button
                onClick={onSignOut}
                title="Sign out of operator session"
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white border border-neutral-200 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
              >
                <LogOut className="w-3 h-3" />
                <span className="hidden sm:inline">Sign Out</span>
              </button>
            </div>
          ) : (
            <button
              onClick={onFocusAuth}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 rounded-md hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors"
            >
              <Lock className="w-3 h-3" />
              <span>Operator Sign-In</span>
            </button>
          )}

          <button
            onClick={onToggleDarkMode}
            aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
            className="p-1.5 text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Mobile horizontal navigation bar (< lg) */}
      <nav
        aria-label="Primary sections"
        className="lg:hidden flex items-center px-3 py-1.5 border-t border-neutral-100 dark:border-neutral-800 overflow-x-auto gap-1.5 bg-neutral-50/70 dark:bg-neutral-900/70"
      >
        {WORKSPACE_NAV_ITEMS.map(item => {
          const active = currentTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onTabChange(item.id)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs whitespace-nowrap rounded-md transition-colors shrink-0 ${
                active
                  ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 font-semibold'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200'
              }`}
            >
              {item.icon}
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </header>
  );
};
