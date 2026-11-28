import fs from 'fs';
import path from 'path';
import { SandboxSession } from './sandboxTypes.ts';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

/**
 * Load persistent sessions from disk.
 * Transitions any stale RUNNING states to INTERRUPTED_BY_RECYCLING and marks live shell inactive.
 */
export function loadSessionsFromDisk(): Map<string, SandboxSession> {
  ensureDataDir();
  const map = new Map<string, SandboxSession>();

  if (!fs.existsSync(SESSIONS_FILE)) {
    return map;
  }

  try {
    const raw = fs.readFileSync(SESSIONS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const s of parsed) {
        s.shellActive = false;
        s.shellPid = null;
        if (!s.stdioMode) s.stdioMode = 'unverified';
        if (!s.transportMode) s.transportMode = 'inactive';
        if (s.verifiedAt === undefined) s.verifiedAt = null;

        // Handle instance recycling: if a session was RUNNING when saved, mark interrupted
        if (s.state === 'RUNNING') {
          s.state = 'INTERRUPTED_BY_RECYCLING';
          s.exitStatus = 137; // SIGKILL / instance termination indicator
          if (s.history && s.history.length > 0) {
            const last = s.history[s.history.length - 1];
            if (!last.completedAt) {
              last.completedAt = new Date().toISOString();
              last.exitCode = 137;
              last.stderr = (last.stderr || '') + '\n[PROCESS_TERMINATED] Parent container was recycled or restarted.';
              last.interrupted = true;
            }
          }
        }
        map.set(s.sessionId, s);
      }
    }
  } catch (err) {
    console.warn('[SessionStore] Could not parse sessions.json:', err);
  }

  return map;
}

/**
 * Save current sessions to disk atomically.
 */
export function saveSessionsToDisk(sessions: Map<string, SandboxSession>) {
  ensureDataDir();
  const list = Array.from(sessions.values());
  const tempFile = `${SESSIONS_FILE}.tmp.${Date.now()}`;

  try {
    fs.writeFileSync(tempFile, JSON.stringify(list, null, 2), 'utf8');
    fs.renameSync(tempFile, SESSIONS_FILE);
  } catch (err) {
    console.error('[SessionStore] Failed to write sessions.json:', err);
  }
}
