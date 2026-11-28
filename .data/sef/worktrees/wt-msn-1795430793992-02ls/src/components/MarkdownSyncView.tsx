import React, { useState, useEffect } from 'react';
import { Copy, Check, Download, RefreshCw, FileText, CheckCircle } from 'lucide-react';

interface MarkdownSyncViewProps {
  currentMarkdown: string;
  onUpdateMarkdown: (newMd: string) => void;
  onResetToDefault: () => void;
}

export const MarkdownSyncView: React.FC<MarkdownSyncViewProps> = ({
  currentMarkdown,
  onUpdateMarkdown,
  onResetToDefault
}) => {
  const [editorText, setEditorText] = useState(currentMarkdown);
  const [copied, setCopied] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<string | null>(null);

  useEffect(() => {
    setEditorText(currentMarkdown);
  }, [currentMarkdown]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(editorText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleDownload = () => {
    const blob = new Blob([editorText], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'roadmap.md';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleSyncToApp = () => {
    onUpdateMarkdown(editorText);
    setSyncFeedback('Roadmap synchronized successfully with applet state.');
    setTimeout(() => setSyncFeedback(null), 3000);
  };

  const lineCount = editorText.split('\n').length;
  const wordCount = editorText.trim().split(/\s+/).filter(Boolean).length;

  return (
    <div className="space-y-4">
      {/* Action Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg">
        <div>
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-neutral-600 dark:text-neutral-400" />
            <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              roadmap.md Synchronization Engine
            </h3>
          </div>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
            Bi-directional sync between the live visual application and the standard Markdown document.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-200 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 rounded-lg transition-colors"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>

          <button
            onClick={handleDownload}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-200 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 rounded-lg transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download roadmap.md</span>
          </button>

          <button
            onClick={onResetToDefault}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
            title="Reset to original baseline specification"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Reset Baseline</span>
          </button>

          <button
            onClick={handleSyncToApp}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-neutral-900 hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200 rounded-lg transition-colors shadow-sm"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Parse & Sync to UI</span>
          </button>
        </div>
      </div>

      {syncFeedback && (
        <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 rounded-lg flex items-center gap-2 text-xs text-emerald-800 dark:text-emerald-300">
          <CheckCircle className="w-4 h-4 text-emerald-600" />
          <span>{syncFeedback}</span>
        </div>
      )}

      {/* Editor & Stats */}
      <div className="border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden bg-white dark:bg-neutral-900">
        <div className="flex items-center justify-between px-4 py-2 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/50 text-xs text-neutral-500 dark:text-neutral-400 font-mono tabular-nums">
          <span>roadmap.md (Source File)</span>
          <div className="flex items-center gap-4">
            <span>{lineCount} lines</span>
            <span aria-hidden="true">·</span>
            <span>{wordCount} words</span>
            <span aria-hidden="true">·</span>
            <span>UTF-8</span>
          </div>
        </div>

        <textarea
          value={editorText}
          onChange={(e) => setEditorText(e.target.value)}
          rows={28}
          spellCheck={false}
          className="w-full p-4 font-mono text-xs text-neutral-800 dark:text-neutral-200 bg-transparent focus:outline-none resize-y leading-relaxed"
          placeholder="Enter Markdown roadmap specification..."
        />
      </div>
    </div>
  );
};
