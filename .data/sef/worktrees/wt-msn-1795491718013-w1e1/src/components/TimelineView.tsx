import React from 'react';
import { RoadmapItem } from '../types/roadmap';
import { CheckCircle2, Clock, GitCommit, ChevronRight } from 'lucide-react';

interface TimelineViewProps {
  items: RoadmapItem[];
  onSelectItem: (item: RoadmapItem) => void;
  onUpdateStatus: (itemId: string, newStatus: any) => void;
  onUpdateCompletion: (itemId: string, newCompletion: number) => void;
}

export const TimelineView: React.FC<TimelineViewProps> = ({
  items,
  onSelectItem,
  onUpdateStatus,
  onUpdateCompletion
}) => {
  const quarters = ['2026 Q1', '2026 Q2', '2026 Q3', '2026 Q4'];

  // Group by Phase
  const phases = Array.from(new Set(items.map(i => i.phaseNumber))).sort((a, b) => a - b);

  if (items.length === 0) {
    return (
      <div className="text-center py-16 px-4">
        <p className="text-sm text-neutral-500 dark:text-neutral-400">
          No roadmap milestones match the selected filters.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Quarter Column Header Guide */}
      <div className="hidden lg:grid grid-cols-4 gap-4 px-6 py-2 bg-neutral-100/70 dark:bg-neutral-800/40 rounded-lg text-xs font-semibold text-neutral-600 dark:text-neutral-400">
        {quarters.map((q) => (
          <div key={q} className="text-center font-mono tracking-tight">
            {q} Target Window
          </div>
        ))}
      </div>

      {phases.map((phaseNum) => {
        const phaseItems = items.filter(i => i.phaseNumber === phaseNum);
        if (phaseItems.length === 0) return null;
        const phaseTitle = phaseItems[0].phaseTitle || `Phase ${phaseNum}`;
        const phaseAvg = Math.round(phaseItems.reduce((acc, i) => acc + i.completion, 0) / phaseItems.length);

        return (
          <section key={phaseNum} className="space-y-4">
            {/* Phase Header */}
            <div className="flex items-center justify-between border-b border-neutral-200 dark:border-neutral-800 pb-2">
              <div className="flex items-center gap-3">
                <span className="text-xs font-mono font-bold px-2 py-0.5 bg-neutral-200 dark:bg-neutral-700 text-neutral-800 dark:text-neutral-200 rounded">
                  Phase {phaseNum}
                </span>
                <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
                  {phaseTitle}
                </h2>
              </div>
              <div className="text-xs text-neutral-500 dark:text-neutral-400 font-mono tabular-nums">
                Phase Progress: {phaseAvg}%
              </div>
            </div>

            {/* Phase Milestones Grid */}
            <div className="space-y-3">
              {phaseItems.map((item) => {
                const quarterIndex = quarters.indexOf(item.quarter);
                const colStart = quarterIndex !== -1 ? quarterIndex : 0;
                const completedDeliverables = item.deliverables.filter(d => d.done).length;

                return (
                  <div
                    key={item.id}
                    className="p-4 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg hover:border-neutral-400 dark:hover:border-neutral-700 transition-all shadow-xs"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      {/* Left: Info */}
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
                          <span className="font-mono font-medium text-neutral-900 dark:text-neutral-200">
                            {item.id}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{item.category}</span>
                          <span aria-hidden="true">·</span>
                          <span>{item.quarter}</span>
                          <span aria-hidden="true">·</span>
                          <span>Lead: {item.owner}</span>
                          {item.priority === 'critical' && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-rose-600 dark:text-rose-400 font-medium">Critical Priority</span>
                            </>
                          )}
                        </div>

                        <button
                          onClick={() => onSelectItem(item)}
                          className="mt-1 text-left group block"
                        >
                          <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                            {item.title}
                          </h3>
                        </button>

                        {/* Specs snippet */}
                        {item.specs.length > 0 && (
                          <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-400 line-clamp-1">
                            {item.specs[0]}
                          </p>
                        )}
                      </div>

                      {/* Right: Interactive controls & Timeline Bar */}
                      <div className="flex items-center gap-6 shrink-0">
                        {/* Deliverables summary */}
                        <div className="text-right hidden sm:block">
                          <div className="text-xs font-mono tabular-nums text-neutral-700 dark:text-neutral-300">
                            {completedDeliverables}/{item.deliverables.length} Deliverables
                          </div>
                          <div className="text-[11px] text-neutral-500 capitalize">
                            Status: {item.status.replace('_', ' ')}
                          </div>
                        </div>

                        {/* Progress slider & % */}
                        <div className="flex items-center gap-2.5">
                          <input
                            type="range"
                            min="0"
                            max="100"
                            step="5"
                            value={item.completion}
                            onChange={(e) => onUpdateCompletion(item.id, parseInt(e.target.value, 10))}
                            title="Drag to adjust completion %"
                            className="w-20 sm:w-24 h-1.5 bg-neutral-200 dark:bg-neutral-700 rounded-lg appearance-none cursor-pointer accent-neutral-900 dark:accent-neutral-100"
                          />
                          <span className="w-10 text-right text-xs font-mono font-medium tabular-nums text-neutral-900 dark:text-neutral-100">
                            {item.completion}%
                          </span>
                        </div>

                        {/* Details / Edit CTA */}
                        <button
                          onClick={() => onSelectItem(item)}
                          className="p-1.5 text-neutral-400 hover:text-neutral-900 dark:hover:text-white rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
                          title="View specifications & deliverables"
                        >
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Quarter visualization span bar */}
                    <div className="mt-3 pt-3 border-t border-neutral-100 dark:border-neutral-800/60 hidden lg:grid grid-cols-4 gap-4">
                      {quarters.map((q, idx) => {
                        const isTargetQuarter = item.quarter === q;
                        return (
                          <div key={q} className="h-2 rounded-full overflow-hidden bg-neutral-100 dark:bg-neutral-800">
                            {isTargetQuarter && (
                              <div
                                className={`h-full transition-all duration-300 ${
                                  item.status === 'completed'
                                    ? 'bg-emerald-600 dark:bg-emerald-500'
                                    : item.status === 'in_progress' || item.status === 'in_review'
                                    ? 'bg-blue-600 dark:bg-blue-500'
                                    : 'bg-neutral-400 dark:bg-neutral-600'
                                }`}
                                style={{ width: `${Math.max(item.completion, 15)}%` }}
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
};
