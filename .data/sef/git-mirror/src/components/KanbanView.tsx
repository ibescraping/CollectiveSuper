import React from 'react';
import { RoadmapItem, RoadmapStatus } from '../types/roadmap';
import { ArrowLeft, ArrowRight, CheckSquare, ChevronRight } from 'lucide-react';

interface KanbanViewProps {
  items: RoadmapItem[];
  onSelectItem: (item: RoadmapItem) => void;
  onUpdateStatus: (itemId: string, newStatus: RoadmapStatus) => void;
}

const COLUMNS: { id: RoadmapStatus; label: string; description: string }[] = [
  { id: 'backlog', label: 'Backlog', description: 'Queued for future cycles' },
  { id: 'planned', label: 'Planned', description: 'Scheduled for upcoming quarter' },
  { id: 'in_progress', label: 'In Progress', description: 'Active engineering execution' },
  { id: 'in_review', label: 'In Review', description: 'Testing & verification' },
  { id: 'completed', label: 'Completed', description: 'Shipped & verified' }
];

export const KanbanView: React.FC<KanbanViewProps> = ({
  items,
  onSelectItem,
  onUpdateStatus
}) => {
  const columnOrder: RoadmapStatus[] = ['backlog', 'planned', 'in_progress', 'in_review', 'completed'];

  const handleMove = (item: RoadmapItem, direction: 'prev' | 'next', e: React.MouseEvent) => {
    e.stopPropagation();
    const currentIndex = columnOrder.indexOf(item.status);
    if (direction === 'prev' && currentIndex > 0) {
      onUpdateStatus(item.id, columnOrder[currentIndex - 1]);
    } else if (direction === 'next' && currentIndex < columnOrder.length - 1) {
      onUpdateStatus(item.id, columnOrder[currentIndex + 1]);
    }
  };

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-4 items-start">
      {COLUMNS.map((col) => {
        const columnItems = items.filter(i => i.status === col.id);

        return (
          <div
            key={col.id}
            className="flex flex-col rounded-lg bg-neutral-100/60 dark:bg-neutral-800/40 border border-neutral-200 dark:border-neutral-800 p-3 min-h-[500px]"
          >
            {/* Column Header */}
            <div className="flex items-center justify-between pb-2 mb-3 border-b border-neutral-200 dark:border-neutral-700/60">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-800 dark:text-neutral-200">
                  {col.label}
                </h3>
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                  {col.description}
                </p>
              </div>
              <span className="text-xs font-mono font-semibold tabular-nums px-2 py-0.5 bg-neutral-200 dark:bg-neutral-700 text-neutral-800 dark:text-neutral-200 rounded">
                {columnItems.length}
              </span>
            </div>

            {/* Column Item Cards */}
            <div className="space-y-3 flex-1">
              {columnItems.length === 0 ? (
                <div className="text-center py-8 text-xs text-neutral-400 dark:text-neutral-500">
                  No items in {col.label.toLowerCase()}
                </div>
              ) : (
                columnItems.map((item) => {
                  const currentIndex = columnOrder.indexOf(item.status);
                  const canMoveLeft = currentIndex > 0;
                  const canMoveRight = currentIndex < columnOrder.length - 1;
                  const doneDeliverables = item.deliverables.filter(d => d.done).length;

                  return (
                    <div
                      key={item.id}
                      onClick={() => onSelectItem(item)}
                      className="p-3.5 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg hover:border-neutral-400 dark:hover:border-neutral-700 transition-all cursor-pointer shadow-xs group"
                    >
                      {/* Meta info */}
                      <div className="flex items-center justify-between text-xs text-neutral-500 dark:text-neutral-400 mb-1.5">
                        <span className="font-mono font-medium text-neutral-900 dark:text-neutral-200">
                          {item.id}
                        </span>
                        <span>{item.quarter}</span>
                      </div>

                      <h4 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors line-clamp-2">
                        {item.title}
                      </h4>

                      <div className="mt-2 flex items-center gap-1.5 text-[11px] text-neutral-500 dark:text-neutral-400">
                        <span>{item.category}</span>
                        <span aria-hidden="true">·</span>
                        <span>{item.owner}</span>
                      </div>

                      {/* Progress bar */}
                      <div className="mt-3">
                        <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-neutral-500 dark:text-neutral-400 mb-1">
                          <span>{doneDeliverables}/{item.deliverables.length} tasks</span>
                          <span>{item.completion}%</span>
                        </div>
                        <div className="w-full h-1.5 bg-neutral-100 dark:bg-neutral-800 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              item.status === 'completed'
                                ? 'bg-emerald-600 dark:bg-emerald-500'
                                : 'bg-neutral-900 dark:bg-neutral-100'
                            }`}
                            style={{ width: `${item.completion}%` }}
                          />
                        </div>
                      </div>

                      {/* Column Move Controls */}
                      <div className="mt-3 pt-2.5 border-t border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between text-neutral-400">
                        <button
                          disabled={!canMoveLeft}
                          onClick={(e) => handleMove(item, 'prev', e)}
                          title="Move to previous status"
                          className="p-1 hover:text-neutral-900 dark:hover:text-white disabled:opacity-20 disabled:cursor-not-allowed rounded"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                        </button>
                        <span className="text-[10px] text-neutral-400">Move state</span>
                        <button
                          disabled={!canMoveRight}
                          onClick={(e) => handleMove(item, 'next', e)}
                          title="Move to next status"
                          className="p-1 hover:text-neutral-900 dark:hover:text-white disabled:opacity-20 disabled:cursor-not-allowed rounded"
                        >
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};
