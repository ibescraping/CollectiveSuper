import React, { useState, useEffect } from 'react';
import { 
  BackendStatus, 
  ControlMode, 
  ExecutionTargetKind,
  RuntimeReconnaissanceReport, 
  SandboxSession, 
  TerminalActor 
} from './server/sandboxTypes';
import { TerminalTopBar, MainTab } from './components/TerminalTopBar';
import { TerminalConsole } from './components/TerminalConsole';
import { ChiefEngineerPanel } from './components/ChiefEngineerPanel';
import { ReconnaissancePanel } from './components/ReconnaissancePanel';
import { CloudRunProvisioningPanel } from './components/CloudRunProvisioningPanel';
import { SessionManagerPanel } from './components/SessionManagerPanel';
import { RuntimeStatus } from './components/RuntimeStatus';
import { SovereignFabricPanel } from './components/SovereignFabricPanel';
import { TimelineView } from './components/TimelineView';
import { KanbanView } from './components/KanbanView';
import { MilestonesView } from './components/MilestonesView';
import { DependenciesView } from './components/DependenciesView';
import { MarkdownSyncView } from './components/MarkdownSyncView';
import { KpiMetricsStrip } from './components/KpiMetricsStrip';
import { FilterToolbar } from './components/FilterToolbar';
import { ItemModal } from './components/ItemModal';
import { ExportModal } from './components/ExportModal';
import { INITIAL_ROADMAP_ITEMS, parseFromMarkdown, serializeToMarkdown } from './data/initialRoadmap';
import { RoadmapCategory, RoadmapItem, ViewMode } from './types/roadmap';
import { getOperatorAuthHeaders } from './utils/operatorSession';

export default function App() {
  // Navigation State
  const [currentTab, setCurrentTab] = useState<MainTab>('terminal');
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  // Backend & Execution State
  const [backendStatus, setBackendStatus] = useState<BackendStatus>('PROBING');
  const [executionTarget, setExecutionTarget] = useState<ExecutionTargetKind>('AI_STUDIO_DEV_CONTAINER');
  const [canCreateSession, setCanCreateSession] = useState<boolean>(false);
  const [canExecute, setCanExecute] = useState<boolean>(false);
  const [workerIdentity, setWorkerIdentity] = useState<string>('none');
  const [workerUrl, setWorkerUrl] = useState<string | null>(null);
  const [reconReport, setReconReport] = useState<RuntimeReconnaissanceReport | null>(null);
  const [isProbing, setIsProbing] = useState<boolean>(false);

  // Session State
  const [sessions, setSessions] = useState<SandboxSession[]>([]);
  const [activeSession, setActiveSession] = useState<SandboxSession | null>(null);
  const [isExecuting, setIsExecuting] = useState<boolean>(false);

  // Gemini Chief Engineer State
  const [isAgentRunning, setIsAgentRunning] = useState<boolean>(false);
  const [agentResponse, setAgentResponse] = useState<{
    reply: string;
    toolInvocations: Array<{ name: string; args: any; result: any }>;
  } | null>(null);

  // Roadmap State
  const [roadmapItems, setRoadmapItems] = useState<RoadmapItem[]>(INITIAL_ROADMAP_ITEMS);
  const [roadmapView, setRoadmapView] = useState<ViewMode>('timeline');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [selectedQuarter, setSelectedQuarter] = useState('all');
  const [selectedPriority, setSelectedPriority] = useState('all');
  const [selectedStatus, setSelectedStatus] = useState('all');
  const [selectedRoadmapItem, setSelectedRoadmapItem] = useState<RoadmapItem | null>(null);
  const [isItemModalOpen, setIsItemModalOpen] = useState(false);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);

  // Dark mode effect
  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [darkMode]);

  // Initial load: Fetch backend status and reconnaissance
  useEffect(() => {
    fetchBackendStatus();
    fetchSessions();
  }, []);

  const fetchBackendStatus = async () => {
    setIsProbing(true);
    try {
      const res = await fetch('/api/terminal/backend/status');
      if (res.ok) {
        const data = await res.json();
        setBackendStatus(data.status);
        setExecutionTarget(data.executionTarget || 'AI_STUDIO_DEV_CONTAINER');
        setCanCreateSession(Boolean(data.canCreateSession));
        setCanExecute(Boolean(data.canExecute));
        setWorkerIdentity(data.workerIdentity || 'none');
        setWorkerUrl(data.workerUrl);
        setReconReport(data.reconnaissance);
      }
    } catch {
      setBackendStatus('BACKEND_UNAVAILABLE');
      setCanCreateSession(false);
      setCanExecute(false);
    } finally {
      setIsProbing(false);
    }
  };

  const fetchSessions = async () => {
    try {
      const res = await fetch('/api/terminal/sessions');
      if (res.ok) {
        const data = await res.json();
        setSessions(data);
        if (data.length > 0 && !activeSession) {
          setActiveSession(data[0]);
        }
      }
    } catch {
      // non-blocking
    }
  };

  const handleCreateSession = async () => {
    try {
      const res = await fetch('/api/terminal/session/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getOperatorAuthHeaders() },
        body: JSON.stringify({
          operatorIdentity: 'human-operator',
          controlMode: 'human-controlled'
        })
      });
      const data = await res.json();
      if (res.ok && data.session) {
        setSessions(prev => [data.session, ...prev]);
        setActiveSession(data.session);
        await fetchBackendStatus();
      } else {
        setReconReport(prev => prev);
      }
    } catch {
      // handled cleanly via backend status banner
    }
  };

  const handleExecuteCommand = async (command: string, actor: TerminalActor = 'human') => {
    if (!activeSession) {
      if (canExecute) {
        await handleCreateSession();
      } else {
        return;
      }
    }

    const sessionId = activeSession?.sessionId;
    if (!sessionId) return;

    setIsExecuting(true);
    try {
      const res = await fetch('/api/terminal/command/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getOperatorAuthHeaders() },
        body: JSON.stringify({
          sessionId,
          command,
          actor
        })
      });

      const data = await res.json();
      if (res.ok && data.record) {
        // Update local session state
        setActiveSession(prev => {
          if (!prev) return null;
          return {
            ...prev,
            state: 'IDLE',
            history: [...prev.history, data.record]
          };
        });
      } else {
        // If error returned from server
        setActiveSession(prev => {
          if (!prev) return null;
          const errorRecord = {
            id: `err-${Date.now()}`,
            command,
            actor,
            startedAt: new Date().toISOString(),
            completedAt: new Date().toISOString(),
            exitCode: 1,
            stdout: '',
            stderr: data.error || 'Execution rejected by backend'
          };
          return {
            ...prev,
            state: 'IDLE',
            history: [...prev.history, errorRecord]
          };
        });
      }
    } catch (err: any) {
      setActiveSession(prev => {
        if (!prev) return null;
        return {
          ...prev,
          state: 'IDLE',
          history: [
            ...prev.history,
            {
              id: `err-${Date.now()}`,
              command,
              actor,
              startedAt: new Date().toISOString(),
              completedAt: new Date().toISOString(),
              exitCode: 1,
              stdout: '',
              stderr: `Network execution error: ${err.message}`
            }
          ]
        };
      });
    } finally {
      setIsExecuting(false);
    }
  };

  const handleHandoffMode = async (mode: ControlMode) => {
    if (!activeSession) return;
    try {
      const res = await fetch(`/api/terminal/session/${activeSession.sessionId}/handoff`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getOperatorAuthHeaders() },
        body: JSON.stringify({ mode })
      });
      if (res.ok) {
        const data = await res.json();
        setActiveSession(data.session);
        setSessions(prev => prev.map(s => s.sessionId === data.session.sessionId ? data.session : s));
      }
    } catch {
      // non-blocking
    }
  };

  const handleRunAgentTask = async (prompt: string) => {
    setIsAgentRunning(true);
    try {
      const res = await fetch('/api/gemini/chief-engineer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getOperatorAuthHeaders() },
        body: JSON.stringify({
          prompt,
          sessionId: activeSession?.sessionId
        })
      });

      const data = await res.json();
      setAgentResponse(data);
      // Refresh backend status after agent run in case tools changed anything
      fetchBackendStatus();
      return data;
    } catch (err: any) {
      setAgentResponse({
        reply: `Agent execution failed: ${err.message}`,
        toolInvocations: []
      });
    } finally {
      setIsAgentRunning(false);
    }
  };

  const handleSaveWorkerUrl = async (url: string) => {
    const res = await fetch('/api/terminal/config/worker-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getOperatorAuthHeaders() },
      body: JSON.stringify({ workerUrl: url })
    });
    const data = await res.json();
    if (res.ok) {
      setBackendStatus(data.status);
      setExecutionTarget(data.executionTarget || 'AI_STUDIO_DEV_CONTAINER');
      setCanCreateSession(Boolean(data.canCreateSession));
      setCanExecute(Boolean(data.canExecute));
      setWorkerIdentity(data.workerIdentity || 'none');
      setWorkerUrl(data.workerUrl);
      setReconReport(data.reconnaissance);
    }
    return data;
  };

  const handleSnapshotSession = async (sessionId: string) => {
    try {
      const res = await fetch(`/api/terminal/session/${sessionId}/snapshot`, {
        method: 'POST',
        headers: { ...getOperatorAuthHeaders() }
      });
      if (res.ok) {
        await fetchSessions();
      }
    } catch {
      // non-blocking
    }
  };

  const handleCloseSession = async (sessionId: string) => {
    try {
      const res = await fetch(`/api/terminal/session/${sessionId}/close`, {
        method: 'POST',
        headers: { ...getOperatorAuthHeaders() }
      });
      if (res.ok) {
        await fetchSessions();
        await fetchBackendStatus();
        if (activeSession?.sessionId === sessionId) {
          setActiveSession(null);
        }
      }
    } catch {
      // non-blocking
    }
  };

  // Roadmap Filters & Handlers
  const categories: RoadmapCategory[] = [
    'Security & Auth',
    'Data Platform',
    'Infrastructure',
    'Distributed Systems',
    'Observability',
    'Developer Platform'
  ];
  const quarters = ['2026 Q1', '2026 Q2', '2026 Q3', '2026 Q4'];

  const filteredRoadmapItems = roadmapItems.filter(item => {
    if (selectedCategory !== 'all' && item.category !== selectedCategory) return false;
    if (selectedQuarter !== 'all' && item.quarter !== selectedQuarter) return false;
    if (selectedPriority !== 'all' && item.priority !== selectedPriority) return false;
    if (selectedStatus !== 'all' && item.status !== selectedStatus) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchTitle = item.title.toLowerCase().includes(q);
      const matchId = item.id.toLowerCase().includes(q);
      const matchSpecs = item.specs.some(s => s.toLowerCase().includes(q));
      if (!matchTitle && !matchId && !matchSpecs) return false;
    }
    return true;
  });

  const handleToggleDeliverable = (itemId: string, deliverableId: string) => {
    setRoadmapItems(prev => prev.map(item => {
      if (item.id !== itemId) return item;
      const updatedDelivs = item.deliverables.map(d => d.id === deliverableId ? { ...d, done: !d.done } : d);
      const doneCount = updatedDelivs.filter(d => d.done).length;
      const completion = updatedDelivs.length > 0 ? Math.round((doneCount / updatedDelivs.length) * 100) : item.completion;
      const status = completion === 100 ? 'completed' : completion > 0 ? 'in_progress' : item.status;
      return {
        ...item,
        deliverables: updatedDelivs,
        completion,
        status: status as any
      };
    }));
  };

  const handleAddDeliverable = (itemId: string, text: string) => {
    setRoadmapItems(prev => prev.map(item => {
      if (item.id !== itemId) return item;
      const newD = { id: `deliv-${Date.now()}-${item.deliverables.length + 1}`, text, done: false };
      const updatedDelivs = [...item.deliverables, newD];
      const doneCount = updatedDelivs.filter(d => d.done).length;
      const completion = Math.round((doneCount / updatedDelivs.length) * 100);
      return {
        ...item,
        deliverables: updatedDelivs,
        completion
      };
    }));
  };

  const handleSaveRoadmapItem = (savedItem: RoadmapItem) => {
    setRoadmapItems(prev => {
      const exists = prev.some(i => i.id === savedItem.id);
      if (exists) {
        return prev.map(i => i.id === savedItem.id ? savedItem : i);
      } else {
        return [savedItem, ...prev];
      }
    });
  };

  const handleDeleteRoadmapItem = (itemId: string) => {
    setRoadmapItems(prev => prev.filter(i => i.id !== itemId));
  };

  return (
    <div className="min-h-screen bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 flex flex-col transition-colors">
      {/* Top Bar with 3-Zone Contract */}
      <TerminalTopBar
        currentTab={currentTab}
        onTabChange={setCurrentTab}
        backendStatus={backendStatus}
        workerIdentity={workerIdentity}
        onRefreshStatus={fetchBackendStatus}
        isProbing={isProbing}
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode(!darkMode)}
      />

      {/* Main Viewport */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {currentTab === 'terminal' && (
          <TerminalConsole
            backendStatus={backendStatus}
            executionTarget={executionTarget}
            canCreateSession={canCreateSession}
            canExecute={canExecute}
            activeSession={activeSession}
            sessions={sessions}
            onSelectSession={id => {
              const s = sessions.find(item => item.sessionId === id);
              if (s) setActiveSession(s);
            }}
            onCreateSession={handleCreateSession}
            onCloseSession={handleCloseSession}
            onUpdateSessionState={updated => {
              setActiveSession(updated);
              setSessions(prev => prev.map(s => (s.sessionId === updated.sessionId ? updated : s)));
            }}
            onExecuteCommand={handleExecuteCommand}
            isExecuting={isExecuting}
            onHandoffMode={handleHandoffMode}
            onNavigateToProvisioning={() => setCurrentTab('provisioning')}
          />
        )}

        {currentTab === 'chief-engineer' && (
          <ChiefEngineerPanel
            backendStatus={backendStatus}
            activeSession={activeSession}
            onRunAgentTask={handleRunAgentTask}
            isAgentRunning={isAgentRunning}
            agentResponse={agentResponse}
            onNavigateToProvisioning={() => setCurrentTab('provisioning')}
          />
        )}

        {currentTab === 'reconnaissance' && (
          <ReconnaissancePanel
            report={reconReport}
            onRefresh={fetchBackendStatus}
            isRefreshing={isProbing}
          />
        )}

        {currentTab === 'provisioning' && (
          <CloudRunProvisioningPanel
            report={reconReport}
            currentWorkerUrl={workerUrl}
            onSaveWorkerUrl={handleSaveWorkerUrl}
            isTestingUrl={isProbing}
          />
        )}

        {currentTab === 'sessions' && (
          <SessionManagerPanel
            sessions={sessions}
            activeSession={activeSession}
            onSelectSession={id => {
              const s = sessions.find(item => item.sessionId === id);
              if (s) {
                setActiveSession(s);
                setCurrentTab('terminal');
              }
            }}
            onHandoffMode={async (id, mode) => {
              await fetch(`/api/terminal/session/${id}/handoff`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...getOperatorAuthHeaders() },
                body: JSON.stringify({ mode })
              });
              fetchSessions();
            }}
            onSnapshotSession={handleSnapshotSession}
            onCloseSession={handleCloseSession}
            onCreateSession={handleCreateSession}
            canExecute={canExecute}
          />
        )}

        {currentTab === 'runtime' && (
          <RuntimeStatus />
        )}

        {currentTab === 'fabric' && (
          <SovereignFabricPanel />
        )}

        {currentTab === 'roadmap' && (
          <div className="space-y-6">
            <KpiMetricsStrip items={roadmapItems} />

            <div className="flex items-center justify-between gap-4 border-b border-neutral-200 dark:border-neutral-800 pb-2">
              <div className="flex items-center gap-1 p-1 bg-neutral-100 dark:bg-neutral-800 rounded-lg text-xs">
                {(['timeline', 'kanban', 'milestones', 'dependencies', 'markdown'] as ViewMode[]).map(mode => (
                  <button
                    key={mode}
                    onClick={() => setRoadmapView(mode)}
                    className={`px-3 py-1.5 font-medium rounded-md capitalize transition-colors ${
                      roadmapView === mode
                        ? 'bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white shadow-xs'
                        : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900'
                    }`}
                  >
                    {mode === 'markdown' ? 'roadmap.md' : mode}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => setIsExportModalOpen(true)}
                  className="px-3 py-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 rounded-lg transition-colors"
                >
                  Export Data
                </button>
                <button
                  onClick={() => {
                    setSelectedRoadmapItem(null);
                    setIsItemModalOpen(true);
                  }}
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-neutral-900 dark:bg-neutral-100 dark:text-neutral-900 rounded-lg transition-colors"
                >
                  + Add Milestone
                </button>
              </div>
            </div>

            {roadmapView !== 'markdown' && (
              <FilterToolbar
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                selectedCategory={selectedCategory}
                onCategoryChange={setSelectedCategory}
                selectedQuarter={selectedQuarter}
                onQuarterChange={setSelectedQuarter}
                selectedPriority={selectedPriority}
                onPriorityChange={setSelectedPriority}
                selectedStatus={selectedStatus}
                onStatusChange={setSelectedStatus}
                categories={categories}
                quarters={quarters}
                totalCount={roadmapItems.length}
                filteredCount={filteredRoadmapItems.length}
                onResetFilters={() => {
                  setSearchQuery('');
                  setSelectedCategory('all');
                  setSelectedQuarter('all');
                  setSelectedPriority('all');
                  setSelectedStatus('all');
                }}
              />
            )}

            {roadmapView === 'timeline' && (
              <TimelineView
                items={filteredRoadmapItems}
                onSelectItem={item => {
                  setSelectedRoadmapItem(item);
                  setIsItemModalOpen(true);
                }}
                onUpdateStatus={(id, s) => {
                  setRoadmapItems(prev => prev.map(i => i.id === id ? { ...i, status: s } : i));
                }}
                onUpdateCompletion={(id, c) => {
                  setRoadmapItems(prev => prev.map(i => i.id === id ? { ...i, completion: c } : i));
                }}
              />
            )}

            {roadmapView === 'kanban' && (
              <KanbanView
                items={filteredRoadmapItems}
                onSelectItem={item => {
                  setSelectedRoadmapItem(item);
                  setIsItemModalOpen(true);
                }}
                onUpdateStatus={(id, s) => {
                  setRoadmapItems(prev => prev.map(i => i.id === id ? { ...i, status: s } : i));
                }}
              />
            )}

            {roadmapView === 'milestones' && (
              <MilestonesView
                items={filteredRoadmapItems}
                onSelectItem={item => {
                  setSelectedRoadmapItem(item);
                  setIsItemModalOpen(true);
                }}
                onToggleDeliverable={handleToggleDeliverable}
                onAddDeliverable={handleAddDeliverable}
              />
            )}

            {roadmapView === 'dependencies' && (
              <DependenciesView
                items={filteredRoadmapItems}
                onSelectItem={item => {
                  setSelectedRoadmapItem(item);
                  setIsItemModalOpen(true);
                }}
              />
            )}

            {roadmapView === 'markdown' && (
              <MarkdownSyncView
                currentMarkdown={serializeToMarkdown(roadmapItems)}
                onUpdateMarkdown={md => {
                  const parsed = parseFromMarkdown(md);
                  setRoadmapItems(parsed);
                }}
                onResetToDefault={() => setRoadmapItems(INITIAL_ROADMAP_ITEMS)}
              />
            )}
          </div>
        )}
      </main>

      {/* Item Modal */}
      <ItemModal
        isOpen={isItemModalOpen}
        item={selectedRoadmapItem}
        allItems={roadmapItems}
        onClose={() => {
          setIsItemModalOpen(false);
          setSelectedRoadmapItem(null);
        }}
        onSave={handleSaveRoadmapItem}
        onDelete={handleDeleteRoadmapItem}
      />

      {/* Export Modal */}
      <ExportModal
        isOpen={isExportModalOpen}
        items={roadmapItems}
        onClose={() => setIsExportModalOpen(false)}
      />
    </div>
  );
}
