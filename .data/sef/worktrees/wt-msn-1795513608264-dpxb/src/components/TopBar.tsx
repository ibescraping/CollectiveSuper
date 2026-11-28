import React from 'react';
import { ViewMode } from '../types/roadmap';
import { Moon, Sun, Plus, Download } from 'lucide-react';

interface TopBarProps {
  currentView: ViewMode;
  onViewChange: (view: ViewMode) => void;
  onOpenAddModal: () => void;
  onOpenExportModal: () => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  currentView,
  onViewChange,
  onOpenAddModal,
  onOpenExportModal,
  darkMode,
  onToggleDarkMode
}) => {
  const navItems: { mode: ViewMode; label: string }[] = [
    { mode: 'timeline', label: 'Timeline' },
    { mode: 'kanban', label: 'Kanban Board' },
    { mode: 'milestones', label: 'Milestones' },
    { mode: 'dependencies', label: 'Dependencies' },
    { mode: 'markdown', label: 'roadmap.md' }
  ];

  return (
    <header className="border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 sticky top-0 z-30 transition-colors">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Brand wordmark (single element, whitespace-nowrap) */}
        <div className="flex items-center gap-3 shrink-0">
          <button 
            onClick={() => onViewChange('timeline')}
            className="text-left group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 rounded-sm"
          >
            <span className="text-base font-bold tracking-tight text-neutral-900 dark:text-neutral-100 whitespace-nowrap">
              Roadmap Architect
            </span>
          </button>
        </div>

        {/* Zone 2: Navigation views with subtle hover & active underlines */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
          {navItems.map((item) => {
            const isActive = currentView === item.mode;
            return (
              <button
                key={item.mode}
                onClick={() => onViewChange(item.mode)}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 text-sm ${
                  isActive
                    ? 'border-neutral-900 dark:border-neutral-100 text-neutral-900 dark:text-neutral-100 font-semibold'
                    : 'border-transparent text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Primary action & utilities */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            onClick={onToggleDarkMode}
            aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
            className="p-2 text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <button
            onClick={onOpenExportModal}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-200 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 rounded-lg transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export</span>
          </button>

          <button
            onClick={onOpenAddModal}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-neutral-900 hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200 rounded-lg transition-colors shadow-sm whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Milestone</span>
          </button>
        </div>
      </div>

      {/* Mobile nav subrow */}
      <div className="md:hidden flex items-center justify-between px-4 py-2 border-t border-neutral-100 dark:border-neutral-800 overflow-x-auto gap-2">
        {navItems.map((item) => (
          <button
            key={item.mode}
            onClick={() => onViewChange(item.mode)}
            className={`px-2.5 py-1 text-xs whitespace-nowrap rounded ${
              currentView === item.mode
                ? 'bg-neutral-200 dark:bg-neutral-700 font-semibold text-neutral-900 dark:text-white'
                : 'text-neutral-600 dark:text-neutral-400'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>
    </header>
  );
};
