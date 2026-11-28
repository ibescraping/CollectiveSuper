import React from 'react';
import { RoadmapItem } from '../types/roadmap';

interface KpiMetricsStripProps {
  items: RoadmapItem[];
}

export const KpiMetricsStrip: React.FC<KpiMetricsStripProps> = ({ items }) => {
  const total = items.length;
  const completed = items.filter(i => i.status === 'completed').length;
  const inProgress = items.filter(i => i.status === 'in_progress' || i.status === 'in_review').length;
  const planned = items.filter(i => i.status === 'planned').length;
  const backlog = items.filter(i => i.status === 'backlog').length;

  const totalDeliverables = items.reduce((acc, i) => acc + i.deliverables.length, 0);
  const doneDeliverables = items.reduce((acc, i) => acc + i.deliverables.filter(d => d.done).length, 0);
  const meanProgress = total > 0 ? Math.round(items.reduce((acc, i) => acc + i.completion, 0) / total) : 0;
  const criticalItems = items.filter(i => i.priority === 'critical');
  const criticalIncomplete = criticalItems.filter(i => i.status !== 'completed').length;

  return (
    <div className="bg-white dark:bg-neutral-900 border-b border-neutral-200 dark:border-neutral-800">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4 md:gap-8">
          <div>
            <div className="text-xs font-medium text-neutral-500 dark:text-neutral-400">Total Milestones</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-bold tracking-tight text-neutral-900 dark:text-neutral-100 font-mono tabular-nums">
                {total}
              </span>
              <span className="text-xs text-neutral-500 dark:text-neutral-400">
                across 4 phases
              </span>
            </div>
          </div>

          <div>
            <div className="text-xs font-medium text-neutral-500 dark:text-neutral-400">Delivered & Verified</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-bold tracking-tight text-neutral-900 dark:text-neutral-100 font-mono tabular-nums">
                {completed}
              </span>
              <span className="text-xs text-neutral-500 dark:text-neutral-400">
                ({doneDeliverables}/{totalDeliverables} items)
              </span>
            </div>
          </div>

          <div>
            <div className="text-xs font-medium text-neutral-500 dark:text-neutral-400">In Active Flight</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-bold tracking-tight text-neutral-900 dark:text-neutral-100 font-mono tabular-nums">
                {inProgress}
              </span>
              <span className="text-xs text-neutral-500 dark:text-neutral-400">
                active cycle
              </span>
            </div>
          </div>

          <div>
            <div className="text-xs font-medium text-neutral-500 dark:text-neutral-400">Mean Completion</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-bold tracking-tight text-neutral-900 dark:text-neutral-100 font-mono tabular-nums">
                {meanProgress}%
              </span>
              <div className="w-16 h-2 bg-neutral-100 dark:bg-neutral-800 rounded-full overflow-hidden self-center">
                <div 
                  className="h-full bg-neutral-900 dark:bg-neutral-100 rounded-full transition-all duration-300" 
                  style={{ width: `${meanProgress}%` }}
                />
              </div>
            </div>
          </div>

          <div>
            <div className="text-xs font-medium text-neutral-500 dark:text-neutral-400">Critical Path Items</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-bold tracking-tight text-neutral-900 dark:text-neutral-100 font-mono tabular-nums">
                {criticalItems.length}
              </span>
              <span className="text-xs text-neutral-500 dark:text-neutral-400">
                ({criticalIncomplete} open)
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
