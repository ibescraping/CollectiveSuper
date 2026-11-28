import React from 'react';
import { ControlMode, SandboxSession } from '../server/sandboxTypes';
import { ListTree, Play, Camera, XCircle, User, Bot, Eye } from 'lucide-react';

interface SessionManagerPanelProps {
  sessions: SandboxSession[];
  activeSession: SandboxSession | null;
  onSelectSession: (id: string) => void;
  onHandoffMode: (sessionId: string, mode: ControlMode) => void;
  onSnapshotSession: (sessionId: string) => void;
  onCloseSession: (sessionId: string) => void;
  onCreateSession: () => void;
  canExecute: boolean;
}

export const SessionManagerPanel: React.FC<SessionManagerPanelProps> = ({
  sessions,
  activeSession,
  onSelectSession,
  onHandoffMode,
  onSnapshotSession,
  onCloseSession,
  onCreateSession,
  canExecute
}) => {
  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ListTree className="w-4 h-4 text-neutral-800 dark:text-neutral-200" />
              <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                Sandbox Session & Snapshot Registry
              </h2>
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              Persisted session metadata, worker identities, resource quotas, and snapshot references.
            </p>
          </div>

          <button
            onClick={onCreateSession}
            disabled={!canExecute}
            className="px-3 py-1.5 text-xs font-semibold text-white bg-neutral-900 hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200 rounded-lg transition-colors disabled:opacity-40"
          >
            Create Authorized Session
          </button>
        </div>
      </div>

      {/* Sessions Table */}
      <div className="border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden bg-white dark:bg-neutral-900">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-neutral-50 dark:bg-neutral-800/60 border-b border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 font-semibold">
              <tr>
                <th className="p-3">Session ID</th>
                <th className="p-3">Worker ID</th>
                <th className="p-3">Operator</th>
                <th className="p-3">Control Mode</th>
                <th className="p-3">Status</th>
                <th className="p-3">CWD</th>
                <th className="p-3">Snapshot</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
              {sessions.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-xs text-neutral-500">
                    No active sandbox sessions found. Click &quot;Create Authorized Session&quot; to provision a worker session once connected.
                  </td>
                </tr>
              ) : (
                sessions.map((s) => {
                  const isActive = activeSession?.sessionId === s.sessionId;
                  return (
                    <tr
                      key={s.sessionId}
                      onClick={() => onSelectSession(s.sessionId)}
                      className={`cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-neutral-100/60 dark:bg-neutral-800/40'
                          : 'hover:bg-neutral-50 dark:hover:bg-neutral-800/20'
                      }`}
                    >
                      <td className="p-3 font-mono font-medium text-neutral-900 dark:text-neutral-100">
                        {s.sessionId}
                      </td>
                      <td className="p-3 font-mono text-neutral-600 dark:text-neutral-400">
                        {s.workerIdentity}
                      </td>
                      <td className="p-3 text-neutral-700 dark:text-neutral-300">
                        {s.operatorIdentity}
                      </td>
                      <td className="p-3">
                        <span className="capitalize text-neutral-800 dark:text-neutral-200 font-medium">
                          {s.controlMode}
                        </span>
                      </td>
                      <td className="p-3 font-semibold uppercase text-[11px] tracking-wider text-neutral-700 dark:text-neutral-300">
                        {s.state}
                      </td>
                      <td className="p-3 font-mono text-neutral-600 dark:text-neutral-400">
                        {s.cwd}
                      </td>
                      <td className="p-3 font-mono text-[11px] text-neutral-500">
                        {s.snapshotRef || 'None'}
                      </td>
                      <td className="p-3 text-right space-x-2" onClick={e => e.stopPropagation()}>
                        <button
                          onClick={() => onSnapshotSession(s.sessionId)}
                          title="Snapshot workspace"
                          className="p-1 text-neutral-500 hover:text-neutral-900 dark:hover:text-white rounded"
                        >
                          <Camera className="w-3.5 h-3.5 inline" />
                        </button>
                        <button
                          onClick={() => onCloseSession(s.sessionId)}
                          title="Terminate session"
                          className="p-1 text-neutral-500 hover:text-rose-600 rounded"
                        >
                          <XCircle className="w-3.5 h-3.5 inline" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
