import assert from 'assert';
import fs from 'fs';
import path from 'path';
import {
  launchCloudRunContainer,
  stopCloudRunContainer,
  getCloudRunContainerStatus,
  restoreCloudRunContainerIfEnabled
} from '../src/server/cloudRunContainerLauncher.ts';
import { readJsonStore, writeJsonStore } from '../src/server/sef/persistence.ts';
import {
  getBackendStatus,
  getSession,
  listSessions,
  attachTerminalClient,
  sendShellInput,
  sendShellSignal,
  executeCommand
} from '../src/server/sandboxAdapter.ts';
import { TerminalStreamEvent } from '../src/server/sandboxTypes.ts';

const SESSIONS_FILE = path.resolve(process.cwd(), '.data/sessions.json');
const DESIRED_KEY = 'cloud_run_container_desired_state_v1';

async function main() {
  console.log('=== CLOUD RUN CONTAINER WORKER & PERSISTENT SHELL TEST ===\n');

  const hadSessionsFile = fs.existsSync(SESSIONS_FILE);
  const originalSessionsRaw = hadSessionsFile ? fs.readFileSync(SESSIONS_FILE, 'utf8') : null;
  const prevDesiredState = readJsonStore<any>(DESIRED_KEY, null);

  try {
    // 1. Clean initial state check
    const initialStatus = await getBackendStatus();
    assert.strictEqual(initialStatus.status, 'BACKEND_UNAVAILABLE');

    // 2. Launch Cloud Run container worker on test port 3099
    const launchRes = await launchCloudRunContainer({
      port: 3099,
      serviceName: 'test-cloud-run-sandbox',
      operatorId: 'test-operator'
    });
    assert.strictEqual(launchRes.ok, true, `Launch failed: ${launchRes.error}`);
    assert.strictEqual(launchRes.backendStatus.status, 'READY');
    assert.strictEqual(launchRes.backendStatus.executionTarget, 'ISOLATED_CLOUD_RUN_SANDBOX');
    const sid = launchRes.container.verifiedSessionId;
    assert.ok(sid, 'Launch must create and verify a persistent shell session');

    const session = getSession(sid);
    assert.ok(session, 'Verified session must exist in sandboxAdapter');
    assert.strictEqual(session.shellActive, true, 'Verified session must have active shell');
    assert.ok(session.shellPid && session.shellPid > 0, 'Verified session must have real bash PID');
    assert.strictEqual(session.transportMode, 'websocket');

    // Live active session must sort first in listSessions()
    const listed = listSessions();
    assert.strictEqual(listed[0]?.sessionId, sid, 'Live active session must be sorted first in listSessions()');

    // Unauthenticated local worker /api/exec must return HTTP 401
    const unauthWorkerExec = await fetch('http://127.0.0.1:3099/api/exec', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: 'whoami' })
    });
    assert.strictEqual(unauthWorkerExec.status, 401, 'Local container worker /api/exec must reject unauthenticated calls');

    // 3. Attach terminal stream client (what /ws/terminal does) - must NOT return SHELL_NOT_ACTIVE
    const streamEvents: TerminalStreamEvent[] = [];
    const attach = attachTerminalClient(sid, ev => streamEvents.push(ev));
    assert.strictEqual(attach.ok, true, `Expected attachTerminalClient to succeed, got: ${JSON.stringify(attach)}`);
    assert.ok(streamEvents.some(e => e.type === 'connected'), 'Must emit connected event');
    assert.ok(
      streamEvents.some(e => e.type === 'scrollback' && e.entries?.some(en => en.data.includes('[SANDBOX_VERIFIED]'))),
      'Must emit initial [SANDBOX_VERIFIED] scrollback'
    );

    // Give SSE connection a moment to subscribe to worker stream
    await new Promise(r => setTimeout(r, 150));

    // 4. Send interactive stdin to persistent shell & verify state persists in executeCommand
    const stdinRes = await sendShellInput(sid, 'human', 'export SC_WS_PERSIST=live_shell_verified\n');
    assert.strictEqual(stdinRes.ok, true, `sendShellInput failed: ${JSON.stringify(stdinRes)}`);
    await new Promise(r => setTimeout(r, 150));

    const exec1 = await executeCommand({
      sessionId: sid,
      command: 'echo $SC_WS_PERSIST',
      actor: 'human'
    });
    assert.ok('record' in exec1, `executeCommand failed: ${JSON.stringify(exec1)}`);
    assert.strictEqual(exec1.record.exitCode, 0);
    assert.ok(
      exec1.record.stdout.includes('live_shell_verified'),
      `Expected persistent bash env var from sendShellInput, got stdout=${JSON.stringify(exec1.record.stdout)}`
    );

    // 5. Verify working directory persistence across executeCommand calls
    await executeCommand({ sessionId: sid, command: 'cd /tmp', actor: 'human' });
    const exec2 = await executeCommand({ sessionId: sid, command: 'pwd', actor: 'human' });
    assert.ok('record' in exec2);
    assert.ok(exec2.record.stdout.trim().endsWith('/tmp'), `Expected cwd /tmp, got ${exec2.record.stdout}`);

    // Ensure WebSocket listener received live output without leaking internal sentinel markers
    const streamedText = streamEvents
      .filter(e => e.type === 'stdout' || e.type === 'stderr' || e.type === 'system')
      .map(e => e.data || '')
      .join('');
    assert.ok(streamedText.includes('live_shell_verified'), 'Stream listener must receive real stdout from container shell');
    assert.ok(!streamedText.includes('__SC_CMD_DONE_'), 'Stream listener must not leak internal command sentinels');

    // 6. Send SIGINT signal cleanly
    const sigRes = await sendShellSignal(sid, 'human', 'SIGINT');
    assert.strictEqual(sigRes.ok, true);

    if (attach.ok) {
      attach.detach();
    }

    // 7. Reject unknown sessions cleanly
    const missingAttach = attachTerminalClient('sbx-missing-999', () => {});
    assert.strictEqual(missingAttach.ok, false);

    // 8. Verify desired-state restore across simulated server restart
    await stopCloudRunContainer({ persistState: false });
    assert.strictEqual((await getBackendStatus()).status, 'BACKEND_UNAVAILABLE');
    const restored = await restoreCloudRunContainerIfEnabled();
    assert.strictEqual(restored.restored, true, 'restoreCloudRunContainerIfEnabled must relaunch enabled container');
    assert.strictEqual((await getBackendStatus()).status, 'READY');

    // 9. Explicit stop clears desired state and verifies cleanup
    const stopRes = await stopCloudRunContainer();
    assert.strictEqual(stopRes.ok, true);
    assert.strictEqual(getCloudRunContainerStatus().status, 'STOPPED');
    const postStopStatus = await getBackendStatus();
    assert.strictEqual(postStopStatus.status, 'BACKEND_UNAVAILABLE');
    const stoppedAttach = attachTerminalClient(sid, () => {});
    assert.strictEqual(stoppedAttach.ok, false);

    console.log('✓ Cloud Run container worker + persistent /bin/bash + WebSocket bridge + restore verified cleanly.');
  } finally {
    await stopCloudRunContainer({ persistState: false }).catch(() => {});
    writeJsonStore(DESIRED_KEY, prevDesiredState);
    if (hadSessionsFile && originalSessionsRaw !== null) {
      fs.writeFileSync(SESSIONS_FILE, originalSessionsRaw, 'utf8');
    } else if (!hadSessionsFile && fs.existsSync(SESSIONS_FILE)) {
      fs.unlinkSync(SESSIONS_FILE);
    }
  }
}

main().catch(err => {
  console.error('Sandbox container shell test failed:', err);
  process.exit(1);
});
