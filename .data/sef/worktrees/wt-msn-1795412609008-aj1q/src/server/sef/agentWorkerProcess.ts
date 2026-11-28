import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFileSync } from 'child_process';
import {
  acquireMissionLease,
  createSignedBig5Envelope,
  dispatchBig5Message,
  listBig5Messages,
  renewMissionLease,
  updateMissionLeaseState,
  acknowledgeBig5Message
} from './big5.ts';
import { SEF_ARTIFACTS_DIR } from './persistence.ts';

/**
 * Standalone OS Worker Process for an enrolled BIG5 Specialist Agent.
 * Communicates over signed Ed25519 BIG5 envelopes (zero LLM tokens) and exposes /health.
 */
async function main() {
  const agentId = process.env.SEF_AGENT_ID;
  const role = process.env.SEF_AGENT_ROLE || 'Backend Engineer';
  const worktreePath = process.env.SEF_WORKTREE_PATH || process.cwd();
  const controlPlaneReceiver = process.env.SEF_CONTROL_PLANE_ID || 'machine:control-plane';

  if (!agentId) {
    console.error('SEF_AGENT_ID environment variable is required.');
    process.exit(1);
  }

  // Send signed CAPABILITY_ANNOUNCE envelope immediately on boot
  const announce = createSignedBig5Envelope({
    senderId: agentId,
    recipientId: controlPlaneReceiver,
    messageType: 'CAPABILITY_ANNOUNCE',
    capabilityAuthorization: 'AGENT_ANNOUNCE',
    payload: {
      agentId,
      role,
      pid: process.pid,
      worktreePath,
      bootedAt: new Date().toISOString()
    }
  });
  if (announce.ok) {
    dispatchBig5Message(announce.envelope);
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');

    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200);
      res.end(
        JSON.stringify({
          ok: true,
          agentId,
          role,
          pid: process.pid,
          worktreePath,
          uptimeSec: process.uptime(),
          timestamp: new Date().toISOString()
        })
      );
      return;
    }

    if (req.method === 'POST' && req.url === '/task/execute') {
      let body = '';
      req.on('data', chunk => {
        body += chunk.toString('utf8');
      });
      req.on('end', () => {
        try {
          const reqData = JSON.parse(body || '{}');
          const { missionId, taskId, action, targetRelPath, fileContent, commandArgs } = reqData;

          // Process inbox task offers for this agent
          const inbox = listBig5Messages('inbox', agentId).filter(m => !m.acknowledgedAt);
          for (const msg of inbox) {
            acknowledgeBig5Message(msg.messageId);
          }

          // Accept task via signed BIG5 envelope
          const acceptEnv = createSignedBig5Envelope({
            senderId: agentId,
            recipientId: controlPlaneReceiver,
            messageType: 'TASK_ACCEPT',
            capabilityAuthorization: 'TASK_EXECUTE',
            correlationId: missionId,
            payload: { taskId, role, pid: process.pid }
          });
          if (acceptEnv.ok) dispatchBig5Message(acceptEnv.envelope);

          // Acquire fenced mission lease
          const leaseRes = acquireMissionLease({
            taskId,
            missionId,
            holderAgentId: agentId,
            ttlSeconds: 60
          });

          if (!leaseRes.ok) {
            res.writeHead(409);
            res.end(JSON.stringify({ ok: false, code: leaseRes.code, error: leaseRes.error }));
            return;
          }

          const lease = leaseRes.lease;

          // Emit PROGRESS_REPORT + renew lease with checkpoint
          renewMissionLease(lease.leaseId, lease.fencingToken, 60, { phase: 'EXECUTING', pid: process.pid });
          const progEnv = createSignedBig5Envelope({
            senderId: agentId,
            recipientId: controlPlaneReceiver,
            messageType: 'PROGRESS_REPORT',
            capabilityAuthorization: 'TASK_EXECUTE',
            correlationId: missionId,
            payload: { taskId, leaseId: lease.leaseId, fencingToken: lease.fencingToken, progressPct: 50 }
          });
          if (progEnv.ok) dispatchBig5Message(progEnv.envelope);

          let outputText = '';
          let exitCode = 0;
          let artifactSha256 = '';
          let artifactPath = '';

          if (action === 'implement-file' && targetRelPath && typeof fileContent === 'string') {
            const baseResolved = path.resolve(worktreePath);
            const targetResolved = path.resolve(baseResolved, targetRelPath);
            if (!targetResolved.startsWith(baseResolved + path.sep)) {
              throw new Error('Path traversal outside assigned worktree rejected.');
            }
            fs.mkdirSync(path.dirname(targetResolved), { recursive: true });
            fs.writeFileSync(targetResolved, fileContent, 'utf8');
            outputText = `Wrote ${targetRelPath} (${fileContent.length} bytes) in worktree ${worktreePath}`;

            const artifactBytes = Buffer.from(fileContent, 'utf8');
            artifactSha256 = crypto.createHash('sha256').update(artifactBytes).digest('hex');
            artifactPath = path.join(SEF_ARTIFACTS_DIR, `${taskId}-${path.basename(targetRelPath)}.artifact`);
            fs.writeFileSync(artifactPath, artifactBytes);
          } else if (action === 'run-node-check' && Array.isArray(commandArgs)) {
            const out = execFileSync('node', commandArgs, {
              cwd: worktreePath,
              encoding: 'utf8',
              timeout: 10000
            });
            outputText = out;
            const artifactBytes = Buffer.from(out, 'utf8');
            artifactSha256 = crypto.createHash('sha256').update(artifactBytes).digest('hex');
            artifactPath = path.join(SEF_ARTIFACTS_DIR, `${taskId}-test-output.txt`);
            fs.writeFileSync(artifactPath, artifactBytes);
          } else if (action === 'review-artifact' && targetRelPath) {
            const baseResolved = path.resolve(worktreePath);
            const targetResolved = path.resolve(baseResolved, targetRelPath);
            if (!targetResolved.startsWith(baseResolved + path.sep)) {
              throw new Error('Path traversal outside assigned worktree rejected.');
            }
            const content = fs.readFileSync(targetResolved, 'utf8');
            const hasEvalOrExecDanger = /\beval\s*\(|child_process.*shell:\s*true/i.test(content);
            const verifiedDigest = crypto.createHash('sha256').update(content).digest('hex');
            outputText = JSON.stringify({
              reviewedFile: targetRelPath,
              sha256: verifiedDigest,
              approved: !hasEvalOrExecDanger,
              reviewerRole: role,
              reviewerPid: process.pid
            });
            artifactSha256 = verifiedDigest;
            artifactPath = targetResolved;
            exitCode = hasEvalOrExecDanger ? 1 : 0;
          } else {
            outputText = `Executed bounded task ${taskId} on pid=${process.pid}`;
            artifactSha256 = crypto.createHash('sha256').update(outputText).digest('hex');
          }

          // Transfer artifact receipt & result via signed BIG5 envelopes
          if (artifactSha256) {
            const artEnv = createSignedBig5Envelope({
              senderId: agentId,
              recipientId: controlPlaneReceiver,
              messageType: 'ARTIFACT_TRANSFER',
              capabilityAuthorization: 'TASK_EXECUTE',
              correlationId: missionId,
              payload: { taskId, artifactPath, sha256: artifactSha256 }
            });
            if (artEnv.ok) dispatchBig5Message(artEnv.envelope);
          }

          updateMissionLeaseState({
            leaseId: lease.leaseId,
            fencingToken: lease.fencingToken,
            action: 'COMPLETE',
            checkpoint: { phase: 'COMPLETED', artifactSha256 },
            externalOutcome: 'COMMITTED'
          });

          const resEnv = createSignedBig5Envelope({
            senderId: agentId,
            recipientId: controlPlaneReceiver,
            messageType: 'RESULT_SUBMIT',
            capabilityAuthorization: 'TASK_EXECUTE',
            correlationId: missionId,
            payload: {
              taskId,
              leaseId: lease.leaseId,
              exitCode,
              outputText,
              artifactSha256,
              pid: process.pid
            }
          });
          if (resEnv.ok) dispatchBig5Message(resEnv.envelope);

          res.writeHead(200);
          res.end(
            JSON.stringify({
              ok: true,
              agentId,
              role,
              pid: process.pid,
              leaseId: lease.leaseId,
              fencingToken: lease.fencingToken,
              exitCode,
              outputText,
              artifactSha256,
              artifactPath
            })
          );
        } catch (err: any) {
          res.writeHead(500);
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    res.writeHead(404);
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  server.listen(0, '127.0.0.1', () => {
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    // Emit ready signal line for parent process discovery
    console.log(JSON.stringify({ event: 'AGENT_WORKER_READY', agentId, role, pid: process.pid, port }));
  });

  process.on('SIGTERM', () => {
    server.close(() => process.exit(0));
  });
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
