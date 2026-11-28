import React, { useState } from 'react';
import { RoadmapItem } from '../types/roadmap';
import { ChevronDown, ChevronRight, CheckSquare, Square, Edit2, Plus, ExternalLink } from 'lucide-react';

interface MilestonesViewProps {
  items: RoadmapItem[];
  onSelectItem: (item: RoadmapItem) => void;
  onToggleDeliverable: (itemId: string, deliverableId: string) => void;
  onAddDeliverable: (itemId: string, text: string) => void;
}

export const MilestonesView: React.FC<MilestonesViewProps> = ({
  items,
  onSelectItem,
  onToggleDeliverable,
  onAddDeliverable
}) => {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set(items.map(i => i.id).slice(0, 3)));
  const [newDeliverableText, setNewDeliverableText] = useState<{ [itemId: string]: string }>({});

  const toggleExpand = (id: string) => {
    setExpandedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleAddDeliverableSubmit = (itemId: string) => {
    const text = (newDeliverableText[itemId] || '').trim();
    if (!text) return;
    onAddDeliverable(itemId, text);
    setNewDeliverableText(prev => ({ ...prev, [itemId]: '' }));
  };

  if (items.length === 0) {
    return (
      <div className="text-center py-16 px-4">
        <p className="text-sm text-neutral-500 dark:text-neutral-400">
          No milestones match the active filters.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between text-xs text-neutral-500 dark:text-neutral-400 px-2">
        <span>Milestone Specifications & Deliverables Matrix</span>
        <div className="flex items-center gap-3">
          <button
            onClick={() => setExpandedIds(new Set(items.map(i => i.id)))}
            className="hover:text-neutral-900 dark:hover:text-white"
          >
            Expand All
          </button>
          <span aria-hidden="true">·</span>
          <button
            onClick={() => setExpandedIds(new Set())}
            className="hover:text-neutral-900 dark:hover:text-white"
          >
            Collapse All
          </button>
        </div>
      </div>

      <div className="border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden bg-white dark:bg-neutral-900 divide-y divide-neutral-200 dark:divide-neutral-800">
        {items.map((item) => {
          const isExpanded = expandedIds.has(item.id);
          const doneDeliverables = item.deliverables.filter(d => d.done).length;

          return (
            <div key={item.id} className="transition-colors">
              {/* Row Header */}
              <div
                className="p-4 flex items-center justify-between gap-4 cursor-pointer hover:bg-neutral-50 dark:hover:bg-neutral-800/50"
                onClick={() => toggleExpand(item.id)}
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleExpand(item.id);
                    }}
                    className="p-1 text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200"
                  >
                    {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                  </button>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
                      <span className="font-mono font-medium text-neutral-900 dark:text-neutral-100">
                        {item.id}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>Phase {item.phaseNumber}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.category}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.quarter}</span>
                      <span aria-hidden="true">·</span>
                      <span>Owner: {item.owner}</span>
                    </div>

                    <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 mt-0.5">
                      {item.title}
                    </h3>
                  </div>
                </div>

                {/* Right metrics & status */}
                <div className="flex items-center gap-6 shrink-0">
                  <div className="hidden sm:block text-right">
                    <span className="text-xs font-mono tabular-nums text-neutral-600 dark:text-neutral-400">
                      {doneDeliverables}/{item.deliverables.length} Verified
                    </span>
                    <div className="text-[11px] text-neutral-500 capitalize">
                      {item.status.replace('_', ' ')}
                    </div>
                  </div>

                  <div className="w-16 text-right">
                    <span className="text-xs font-mono font-bold tabular-nums text-neutral-900 dark:text-neutral-100">
                      {item.completion}%
                    </span>
                  </div>

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectItem(item);
                    }}
                    className="p-1.5 text-neutral-400 hover:text-neutral-900 dark:hover:text-white rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
                    title="Edit milestone details"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Expanded Detail Panel */}
              {isExpanded && (
                <div className="px-6 py-4 bg-neutral-50/60 dark:bg-neutral-800/30 border-t border-neutral-100 dark:border-neutral-800 space-y-4">
                  {/* Scope & Specifications */}
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-neutral-700 dark:text-neutral-300 mb-2">
                      Scope & Technical Specifications
                    </h4>
                    <ul className="space-y-1.5 text-xs text-neutral-700 dark:text-neutral-300">
                      {item.specs.map((spec, sIdx) => (
                        <li key={sIdx} className="flex items-start gap-2">
                          <span className="text-neutral-400 mt-0.5">•</span>
                          <span>{spec}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {/* Verification Deliverables with interactive checklist */}
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-neutral-700 dark:text-neutral-300">
                        Verification Deliverables & Acceptance Checklist
                      </h4>
                      <span className="text-xs text-neutral-500 dark:text-neutral-400 font-mono tabular-nums">
                        Checking items updates completion status
                      </span>
                    </div>

                    <div className="space-y-2">
                      {item.deliverables.map((deliv) => (
                        <div
                          key={deliv.id}
                          onClick={() => onToggleDeliverable(item.id, deliv.id)}
                          className="flex items-start gap-2.5 p-2 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700/60 rounded-md cursor-pointer hover:border-neutral-400 transition-colors"
                        >
                          <button
                            type="button"
                            className="mt-0.5 text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white"
                          >
                            {deliv.done ? (
                              <CheckSquare className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                            ) : (
                              <Square className="w-4 h-4 text-neutral-400" />
                            )}
                          </button>
                          <span
                            className={`text-xs ${
                              deliv.done
                                ? 'line-through text-neutral-400 dark:text-neutral-500'
                                : 'text-neutral-800 dark:text-neutral-200'
                            }`}
                          >
                            {deliv.text}
                          </span>
                        </div>
                      ))}

                      {/* Add quick deliverable input */}
                      <div className="flex items-center gap-2 pt-1">
                        <input
                          type="text"
                          value={newDeliverableText[item.id] || ''}
                          onChange={(e) =>
                            setNewDeliverableText(prev => ({ ...prev, [item.id]: e.target.value }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              handleAddDeliverableSubmit(item.id);
                            }
                          }}
                          placeholder="Add new verification checklist item and press Enter..."
                          className="flex-1 px-3 py-1.5 text-xs bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-md text-neutral-900 dark:text-neutral-100 placeholder-neutral-400 focus:outline-none focus:ring-1 focus:ring-neutral-400"
                        />
                        <button
                          type="button"
                          onClick={() => handleAddDeliverableSubmit(item.id)}
                          className="px-3 py-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-200 bg-neutral-200 dark:bg-neutral-700 hover:bg-neutral-300 dark:hover:bg-neutral-600 rounded-md transition-colors"
                        >
                          Add
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Dependencies indicator */}
                  {item.dependencies.length > 0 && (
                    <div className="text-xs text-neutral-500 dark:text-neutral-400 flex items-center gap-2">
                      <span className="font-semibold text-neutral-700 dark:text-neutral-300">Prerequisites:</span>
                      <div className="flex flex-wrap gap-1.5">
                        {item.dependencies.map(depId => (
                          <span key={depId} className="font-mono text-neutral-800 dark:text-neutral-200 bg-neutral-200 dark:bg-neutral-700 px-1.5 py-0.5 rounded text-[11px]">
                            {depId}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
