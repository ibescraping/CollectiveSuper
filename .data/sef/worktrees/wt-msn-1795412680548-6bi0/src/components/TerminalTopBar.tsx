import React from 'react';
import { BackendStatus } from '../server/sandboxTypes';
import { Moon, Sun, Terminal, Bot, ShieldCheck, Cloud, ListTree, Server, RefreshCw, Layers } from 'lucide-react';

export type MainTab = 'terminal' | 'fabric' | 'chief-engineer' | 'reconnaissance' | 'provisioning' | 'sessions' | 'runtime' | 'roadmap';

interface TerminalTopBarProps {
  currentTab: MainTab;
  onTabChange: (tab: MainTab) => void;
  backendStatus: BackendStatus;
  workerIdentity: string;
  onRefreshStatus: () => void;
  isProbing: boolean;
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

export const TerminalTopBar: React.FC<TerminalTopBarProps> = ({
  currentTab,
  onTabChange,
  backendStatus,
  workerIdentity,
  onRefreshStatus,
  isProbing,
  darkMode,
  onToggleDarkMode
}) => {
  const tabs: { id: MainTab; label: string; icon: React.ReactNode }[] = [
    { id: 'terminal', label: 'Terminal', icon: <Terminal className="w-3.5 h-3.5" /> },
    { id: 'fabric', label: 'SEF Fabric', icon: <Layers className="w-3.5 h-3.5" /> },
    { id: 'chief-engineer', label: 'Chief Engineer', icon: <Bot className="w-3.5 h-3.5" /> },
    { id: 'reconnaissance', label: 'Recon', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
    { id: 'provisioning', label: 'Cloud Run', icon: <Cloud className="w-3.5 h-3.5" /> },
    { id: 'sessions', label: 'Sessions', icon: <ListTree className="w-3.5 h-3.5" /> },
    { id: 'runtime', label: 'Runtime', icon: <Server className="w-3.5 h-3.5" /> }
  ];

  return (
    <header className="border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 sticky top-0 z-30 transition-colors">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Brand Wordmark (single element, whitespace-nowrap) */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            onClick={() => onTabChange('terminal')}
            className="text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 rounded-sm"
          >
            <div className="flex items-center gap-2">
              <span className="text-base font-bold tracking-tight text-neutral-900 dark:text-neutral-100 whitespace-nowrap">
                Super Collective
              </span>
              <span className="text-xs text-neutral-500 dark:text-neutral-400 font-mono">
                RC5.2
              </span>
            </div>
          </button>
        </div>

        {/* Zone 2: Navigation views with clean single-line text links */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
          {tabs.map((tab) => {
            const isActive = currentTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => onTabChange(tab.id)}
                className={`flex items-center gap-1.5 py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 text-sm ${
                  isActive
                    ? 'border-neutral-900 dark:border-neutral-100 text-neutral-900 dark:text-neutral-100 font-semibold'
                    : 'border-transparent text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Backend Status & Actions */}
        <div className="flex items-center gap-3 shrink-0">
          {/* Backend Status indicator with clean unboxed text */}
          <div className="hidden sm:flex items-center gap-2 text-xs font-mono">
            <span className="text-neutral-500 dark:text-neutral-400">Backend:</span>
            {backendStatus === 'READY' ? (
              <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                READY ({workerIdentity})
              </span>
            ) : backendStatus === 'BACKEND_UNAVAILABLE' || backendStatus === 'LAUNCHER_DETECTED_UNVERIFIED' ? (
              <span className="text-amber-700 dark:text-amber-400 font-medium">
                {backendStatus}
              </span>
            ) : (
              <span className="text-neutral-600 dark:text-neutral-300">
                {backendStatus}
              </span>
            )}
            <button
              onClick={onRefreshStatus}
              disabled={isProbing}
              title="Probe Cloud Run Sandbox backend status"
              className="p-1 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isProbing ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <button
            onClick={onToggleDarkMode}
            aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
            className="p-2 text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Mobile nav row */}
      <div className="md:hidden flex items-center justify-between px-4 py-2 border-t border-neutral-100 dark:border-neutral-800 overflow-x-auto gap-2">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => onTabChange(tab.id)}
            className={`flex items-center gap-1 px-2.5 py-1 text-xs whitespace-nowrap rounded ${
              currentTab === tab.id
                ? 'bg-neutral-200 dark:bg-neutral-700 font-semibold text-neutral-900 dark:text-white'
                : 'text-neutral-600 dark:text-neutral-400'
            }`}
          >
            {tab.icon}
            <span>{tab.label}</span>
          </button>
        ))}
      </div>
    </header>
  );
};
