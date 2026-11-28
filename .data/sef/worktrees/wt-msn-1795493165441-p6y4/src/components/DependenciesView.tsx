import React from 'react';
import { RoadmapItem } from '../types/roadmap';
import { ArrowRight, AlertTriangle, CheckCircle, Clock } from 'lucide-react';

interface DependenciesViewProps {
  items: RoadmapItem[];
  onSelectItem: (item: RoadmapItem) => void;
}

export const DependenciesView: React.FC<DependenciesViewProps> = ({ items, onSelectItem }) => {
  const itemMap = new Map<string, RoadmapItem>(items.map(i => [i.id, i]));

  // Find dependents for each item
  const dependentsMap = new Map<string, RoadmapItem[]>();
  items.forEach(i => {
    i.dependencies.forEach(depId => {
      if (!dependentsMap.has(depId)) {
        dependentsMap.set(depId, []);
      }
      dependentsMap.get(depId)!.push(i);
    });
  });

  return (
    <div className="space-y-6">
      <div className="border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 bg-white dark:bg-neutral-900">
        <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 mb-1">
          Dependency Chain & Execution Critical Path
        </h3>
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          Trace architectural prerequisites, upstream blockers, and downstream milestones across platform delivery phases.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {items.map((item) => {
          const prerequisites = item.dependencies.map(id => itemMap.get(id)).filter(Boolean) as RoadmapItem[];
          const downstream = dependentsMap.get(item.id) || [];
          const hasUnfinishedPrereqs = prerequisites.some(p => p.status !== 'completed');
          const isCriticalBlocker = item.status !== 'completed' && downstream.length > 0;

          return (
            <div
              key={item.id}
              className={`p-4 bg-white dark:bg-neutral-900 border rounded-lg transition-all ${
                isCriticalBlocker && item.priority === 'critical'
                  ? 'border-amber-300 dark:border-amber-800/80 shadow-xs'
                  : 'border-neutral-200 dark:border-neutral-800'
              }`}
            >
              <div className="flex items-start justify-between gap-2 mb-2">
                <div>
                  <div className="flex items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
                    <span className="font-mono font-medium text-neutral-900 dark:text-neutral-100">
                      {item.id}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{item.quarter}</span>
                    <span aria-hidden="true">·</span>
                    <span className="capitalize">{item.status.replace('_', ' ')}</span>
                  </div>
                  <button
                    onClick={() => onSelectItem(item)}
                    className="text-left group block mt-1"
                  >
                    <h4 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                      {item.title}
                    </h4>
                  </button>
                </div>

                <div className="text-right text-xs font-mono font-medium tabular-nums text-neutral-900 dark:text-neutral-100">
                  {item.completion}%
                </div>
              </div>

              {/* Status flag if blocking downstream */}
              {isCriticalBlocker && (
                <div className="my-2.5 p-2 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/50 rounded flex items-start gap-2 text-xs text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>Active blocker for {downstream.length} downstream deliverable{downstream.length > 1 ? 's' : ''}.</span>
                </div>
              )}

              {/* Prerequisites Section */}
              <div className="mt-3 pt-3 border-t border-neutral-100 dark:border-neutral-800/80 space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                  Prerequisites ({prerequisites.length})
                </div>
                {prerequisites.length === 0 ? (
                  <div className="text-xs text-neutral-400 dark:text-neutral-500 italic">
                    None (Foundation deliverable)
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {prerequisites.map(prereq => (
                      <div
                        key={prereq.id}
                        onClick={() => onSelectItem(prereq)}
                        className="flex items-center justify-between p-2 rounded bg-neutral-50 dark:bg-neutral-800/40 border border-neutral-200/60 dark:border-neutral-700/50 text-xs cursor-pointer hover:border-neutral-400 transition-colors"
                      >
                        <div className="flex items-center gap-2">
                          {prereq.status === 'completed' ? (
                            <CheckCircle className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          ) : (
                            <Clock className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                          )}
                          <span className="font-mono text-neutral-900 dark:text-neutral-100">{prereq.id}</span>
                          <span className="text-neutral-600 dark:text-neutral-300 truncate max-w-[200px]">{prereq.title}</span>
                        </div>
                        <span className="text-[11px] text-neutral-500 font-mono tabular-nums">{prereq.completion}%</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Downstream Dependents Section */}
              <div className="mt-3 pt-3 border-t border-neutral-100 dark:border-neutral-800/80 space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                  Downstream Milestones Depending On This ({downstream.length})
                </div>
                {downstream.length === 0 ? (
                  <div className="text-xs text-neutral-400 dark:text-neutral-500 italic">
                    No downstream milestones mapped yet
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {downstream.map(dep => (
                      <div
                        key={dep.id}
                        onClick={() => onSelectItem(dep)}
                        className="flex items-center justify-between p-2 rounded bg-neutral-50 dark:bg-neutral-800/40 border border-neutral-200/60 dark:border-neutral-700/50 text-xs cursor-pointer hover:border-neutral-400 transition-colors"
                      >
                        <div className="flex items-center gap-2">
                          <ArrowRight className="w-3 h-3 text-neutral-400 shrink-0" />
                          <span className="font-mono text-neutral-900 dark:text-neutral-100">{dep.id}</span>
                          <span className="text-neutral-600 dark:text-neutral-300 truncate max-w-[200px]">{dep.title}</span>
                        </div>
                        <span className="text-[11px] text-neutral-500 font-mono tabular-nums">{dep.quarter}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
