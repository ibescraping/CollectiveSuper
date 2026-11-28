import React, { useState } from 'react';
import { RoadmapItem } from '../types/roadmap';
import { serializeToMarkdown } from '../data/initialRoadmap';
import { X, Copy, Download, Check } from 'lucide-react';

interface ExportModalProps {
  isOpen: boolean;
  items: RoadmapItem[];
  onClose: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({ isOpen, items, onClose }) => {
  const [format, setFormat] = useState<'markdown' | 'json' | 'csv'>('markdown');
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  const getExportContent = (): { text: string; mime: string; filename: string } => {
    if (format === 'markdown') {
      return {
        text: serializeToMarkdown(items),
        mime: 'text/markdown;charset=utf-8',
        filename: 'roadmap.md'
      };
    } else if (format === 'json') {
      return {
        text: JSON.stringify(items, null, 2),
        mime: 'application/json;charset=utf-8',
        filename: 'roadmap.json'
      };
    } else {
      // CSV format
      const headers = ['ID', 'Title', 'Phase', 'Quarter', 'Status', 'Priority', 'Category', 'Owner', 'Completion %', 'Dependencies'];
      const rows = items.map(i => [
        `"${i.id}"`,
        `"${i.title.replace(/"/g, '""')}"`,
        `"Phase ${i.phaseNumber}"`,
        `"${i.quarter}"`,
        `"${i.status}"`,
        `"${i.priority}"`,
        `"${i.category}"`,
        `"${i.owner}"`,
        `"${i.completion}"`,
        `"${(i.dependencies || []).join(';')}"`
      ]);
      const csv = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
      return {
        text: csv,
        mime: 'text/csv;charset=utf-8',
        filename: 'roadmap.csv'
      };
    }
  };

  const exportData = getExportContent();

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(exportData.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleDownload = () => {
    const blob = new Blob([exportData.text], { type: exportData.mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = exportData.filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-xl shadow-xl w-full max-w-xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-neutral-200 dark:border-neutral-800">
          <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
            Export Roadmap Data
          </h2>
          <button
            onClick={onClose}
            className="p-1 text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          <div className="flex items-center gap-2 p-1 bg-neutral-100 dark:bg-neutral-800 rounded-lg">
            <button
              onClick={() => setFormat('markdown')}
              className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                format === 'markdown'
                  ? 'bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900'
              }`}
            >
              Markdown (.md)
            </button>
            <button
              onClick={() => setFormat('json')}
              className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                format === 'json'
                  ? 'bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900'
              }`}
            >
              JSON (.json)
            </button>
            <button
              onClick={() => setFormat('csv')}
              className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                format === 'csv'
                  ? 'bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900'
              }`}
            >
              CSV Spreadsheet (.csv)
            </button>
          </div>

          <div className="relative border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden bg-neutral-50 dark:bg-neutral-950">
            <textarea
              readOnly
              value={exportData.text}
              rows={12}
              className="w-full p-3 font-mono text-xs text-neutral-800 dark:text-neutral-200 bg-transparent focus:outline-none resize-none leading-relaxed"
            />
          </div>

          <div className="flex items-center justify-between pt-2">
            <span className="text-xs text-neutral-500 dark:text-neutral-400 font-mono tabular-nums">
              {items.length} records ready
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-200 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 rounded-lg transition-colors"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-neutral-900 hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200 rounded-lg transition-colors shadow-sm"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download {exportData.filename}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
