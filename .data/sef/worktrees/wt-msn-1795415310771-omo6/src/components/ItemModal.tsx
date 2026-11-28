import React, { useState, useEffect } from 'react';
import { RoadmapCategory, RoadmapItem, RoadmapPriority, RoadmapStatus } from '../types/roadmap';
import { X, Plus, Trash2 } from 'lucide-react';

interface ItemModalProps {
  isOpen: boolean;
  item: RoadmapItem | null;
  allItems: RoadmapItem[];
  onClose: () => void;
  onSave: (item: RoadmapItem) => void;
  onDelete?: (itemId: string) => void;
}

const CATEGORIES: RoadmapCategory[] = [
  'Security & Auth',
  'Data Platform',
  'Infrastructure',
  'Distributed Systems',
  'Observability',
  'Developer Platform'
];

const QUARTERS = ['2026 Q1', '2026 Q2', '2026 Q3', '2026 Q4'];

export const ItemModal: React.FC<ItemModalProps> = ({
  isOpen,
  item,
  allItems,
  onClose,
  onSave,
  onDelete
}) => {
  const [formData, setFormData] = useState<Partial<RoadmapItem>>({});
  const [specsText, setSpecsText] = useState('');
  const [deliverables, setDeliverables] = useState<{ id: string; text: string; done: boolean }[]>([]);
  const [selectedDependencies, setSelectedDependencies] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (item) {
      setFormData(item);
      setSpecsText((item.specs || []).join('\n'));
      setDeliverables(item.deliverables || []);
      setSelectedDependencies(item.dependencies || []);
    } else {
      setFormData({
        id: `M-${Math.floor(100 + Math.random() * 900)}`,
        title: '',
        phaseNumber: 2,
        phaseTitle: 'Distributed Processing & High-Throughput Pipelines',
        quarter: '2026 Q2',
        status: 'planned',
        priority: 'high',
        category: 'Infrastructure',
        owner: 'Engineering Team',
        completion: 0
      });
      setSpecsText('');
      setDeliverables([
        { id: `deliv-${Date.now()}-1`, text: 'Initial architecture specification and RFC approval.', done: false }
      ]);
      setSelectedDependencies([]);
    }
    setError(null);
  }, [item, isOpen]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.title?.trim()) {
      setError('Title is required.');
      return;
    }
    if (!formData.id?.trim()) {
      setError('Identifier is required.');
      return;
    }

    const specs = specsText
      .split('\n')
      .map(s => s.trim())
      .filter(Boolean);

    const updatedItem: RoadmapItem = {
      id: formData.id!.trim(),
      title: formData.title!.trim(),
      phaseNumber: Number(formData.phaseNumber) || 1,
      phaseTitle: formData.phaseTitle || `Phase ${formData.phaseNumber || 1}`,
      quarter: formData.quarter || '2026 Q2',
      status: (formData.status as RoadmapStatus) || 'planned',
      priority: (formData.priority as RoadmapPriority) || 'medium',
      category: (formData.category as RoadmapCategory) || 'Infrastructure',
      owner: formData.owner?.trim() || 'Core Engineering',
      completion: Number(formData.completion) || 0,
      specs,
      deliverables,
      dependencies: selectedDependencies
    };

    onSave(updatedItem);
    onClose();
  };

  const handleAddDeliverable = () => {
    setDeliverables(prev => [
      ...prev,
      { id: `deliv-${Date.now()}-${prev.length + 1}`, text: '', done: false }
    ]);
  };

  const handleDeliverableTextChange = (idx: number, text: string) => {
    setDeliverables(prev => {
      const copy = [...prev];
      copy[idx] = { ...copy[idx], text };
      return copy;
    });
  };

  const handleDeliverableDoneChange = (idx: number, done: boolean) => {
    setDeliverables(prev => {
      const copy = [...prev];
      copy[idx] = { ...copy[idx], done };
      return copy;
    });
  };

  const handleDeleteDeliverable = (idx: number) => {
    setDeliverables(prev => prev.filter((_, i) => i !== idx));
  };

  const toggleDependency = (depId: string) => {
    setSelectedDependencies(prev => 
      prev.includes(depId) ? prev.filter(id => id !== depId) : [...prev, depId]
    );
  };

  const otherItems = allItems.filter(i => i.id !== formData.id);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between px-6 py-4 border-b border-neutral-200 dark:border-neutral-800">
          <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
            {item ? `Edit Milestone: ${item.id}` : 'Create Roadmap Milestone'}
          </h2>
          <button
            onClick={onClose}
            className="p-1 text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="p-2.5 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          {/* Title & ID */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="sm:col-span-3">
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Milestone Title
              </label>
              <input
                type="text"
                value={formData.title || ''}
                onChange={e => setFormData({ ...formData, title: e.target.value })}
                placeholder="e.g. Distributed Tracing & OpenTelemetry Fabric"
                className="w-full px-3 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-1 focus:ring-neutral-400"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Identifier (ID)
              </label>
              <input
                type="text"
                value={formData.id || ''}
                onChange={e => setFormData({ ...formData, id: e.target.value })}
                placeholder="e.g. OBS-03"
                className="w-full px-3 py-1.5 text-xs font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-1 focus:ring-neutral-400"
              />
            </div>
          </div>

          {/* Phase, Quarter & Category */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Phase Number
              </label>
              <select
                value={formData.phaseNumber || 1}
                onChange={e => setFormData({ ...formData, phaseNumber: parseInt(e.target.value, 10) })}
                className="w-full px-2.5 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md text-neutral-900 dark:text-neutral-100"
              >
                <option value={1}>Phase 1: Core Foundation</option>
                <option value={2}>Phase 2: Distributed Processing</option>
                <option value={3}>Phase 3: Analytics & Observability</option>
                <option value={4}>Phase 4: Global Mesh & Integrations</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Target Quarter
              </label>
              <select
                value={formData.quarter || '2026 Q2'}
                onChange={e => setFormData({ ...formData, quarter: e.target.value })}
                className="w-full px-2.5 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md text-neutral-900 dark:text-neutral-100"
              >
                {QUARTERS.map(q => (
                  <option key={q} value={q}>{q}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Category Pillar
              </label>
              <select
                value={formData.category || 'Infrastructure'}
                onChange={e => setFormData({ ...formData, category: e.target.value as any })}
                className="w-full px-2.5 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md text-neutral-900 dark:text-neutral-100"
              >
                {CATEGORIES.map(c => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Status, Priority, Owner & Progress */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Status
              </label>
              <select
                value={formData.status || 'planned'}
                onChange={e => setFormData({ ...formData, status: e.target.value as any })}
                className="w-full px-2.5 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md text-neutral-900 dark:text-neutral-100"
              >
                <option value="backlog">Backlog</option>
                <option value="planned">Planned</option>
                <option value="in_progress">In Progress</option>
                <option value="in_review">In Review</option>
                <option value="completed">Completed</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Priority
              </label>
              <select
                value={formData.priority || 'high'}
                onChange={e => setFormData({ ...formData, priority: e.target.value as any })}
                className="w-full px-2.5 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md text-neutral-900 dark:text-neutral-100"
              >
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Lead Owner
              </label>
              <input
                type="text"
                value={formData.owner || ''}
                onChange={e => setFormData({ ...formData, owner: e.target.value })}
                placeholder="e.g. SRE Team"
                className="w-full px-3 py-1.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md text-neutral-900 dark:text-neutral-100"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Completion ({formData.completion || 0}%)
              </label>
              <input
                type="number"
                min="0"
                max="100"
                value={formData.completion !== undefined ? formData.completion : 0}
                onChange={e => setFormData({ ...formData, completion: Math.min(100, Math.max(0, parseInt(e.target.value, 10) || 0)) })}
                className="w-full px-3 py-1.5 text-xs font-mono bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md text-neutral-900 dark:text-neutral-100"
              />
            </div>
          </div>

          {/* Technical Specifications */}
          <div>
            <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
              Scope & Technical Specifications (One per line)
            </label>
            <textarea
              rows={3}
              value={specsText}
              onChange={e => setSpecsText(e.target.value)}
              placeholder="Enter technical specifications, one per line..."
              className="w-full p-2.5 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded-md text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-1 focus:ring-neutral-400"
            />
          </div>

          {/* Verification Deliverables Checklist */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                Verification Deliverables Checklist
              </label>
              <button
                type="button"
                onClick={handleAddDeliverable}
                className="inline-flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 hover:underline"
              >
                <Plus className="w-3 h-3" />
                <span>Add Item</span>
              </button>
            </div>

            <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
              {deliverables.map((deliv, idx) => (
                <div key={deliv.id || idx} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={deliv.done}
                    onChange={e => handleDeliverableDoneChange(idx, e.target.checked)}
                    className="w-4 h-4 rounded text-neutral-900 dark:text-neutral-100 cursor-pointer"
                  />
                  <input
                    type="text"
                    value={deliv.text}
                    onChange={e => handleDeliverableTextChange(idx, e.target.value)}
                    placeholder="Deliverable text..."
                    className="flex-1 px-2.5 py-1 text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded text-neutral-900 dark:text-neutral-100"
                  />
                  <button
                    type="button"
                    onClick={() => handleDeleteDeliverable(idx)}
                    className="p-1 text-neutral-400 hover:text-rose-600 rounded"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Dependencies Selector */}
          <div>
            <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
              Prerequisites / Dependencies
            </label>
            <div className="flex flex-wrap gap-2 max-h-24 overflow-y-auto p-2 bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-md">
              {otherItems.map(other => {
                const isSelected = selectedDependencies.includes(other.id);
                return (
                  <button
                    type="button"
                    key={other.id}
                    onClick={() => toggleDependency(other.id)}
                    className={`px-2 py-0.5 text-xs font-mono rounded transition-colors ${
                      isSelected
                        ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900'
                        : 'bg-neutral-200 dark:bg-neutral-700 text-neutral-700 dark:text-neutral-300'
                    }`}
                  >
                    {other.id}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Form Actions */}
          <div className="pt-4 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between">
            {item && onDelete ? (
              <button
                type="button"
                onClick={() => {
                  if (confirm(`Delete milestone ${item.id}?`)) {
                    onDelete(item.id);
                    onClose();
                  }
                }}
                className="px-3 py-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition-colors"
              >
                Delete Milestone
              </button>
            ) : <div />}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-1.5 text-xs font-medium text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs font-semibold text-white bg-neutral-900 hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200 rounded-lg transition-colors shadow-sm"
              >
                {item ? 'Save Changes' : 'Create Milestone'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
