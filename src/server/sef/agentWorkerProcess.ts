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
  acknowledgeBig5Message,
  verifyBig5Envelope
} from './big5.ts';
import { verifyBig5TransportHeaders } from './transport.ts';
import { SEF_ARTIFACTS_DIR } from './persistence.ts';
import { LocalOllamaAdapter } from '../providerAdapters.ts';

function constantTimeStrEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Standalone OS Worker Process for an enrolled BIG5 Specialist Agent or Independent Node Runtime.
 * Enforces worker endpoint authentication (Bearer capability token OR Ed25519 transport signature),
 * strict tenant isolation, and signed Ed25519 BIG5 coordination envelopes (zero LLM tokens).
 */
async function main() {
  const agentId = process.env.SEF_AGENT_ID;
  const role = process.env.SEF_AGENT_ROLE || 'Backend Engineer';
  const tenant = process.env.SEF_TENANT || 'super-collective-default';
  const machineId = process.env.SEF_MACHINE_ID || 'machine:control-plane';
  const incarnationId = process.env.SEF_INCARNATION_ID || `worker-inc-${process.pid}`;
  const worktreePath = process.env.SEF_WORKTREE_PATH || process.cwd();
  const controlPlaneReceiver = process.env.SEF_CONTROL_PLANE_ID || 'machine:control-plane';
  const expectedBearerToken = process.env.SEF_WORKER_AUTH_TOKEN || '';
  const listenHost = process.env.SEF_LISTEN_HOST || '127.0.0.1';
  const listenPort = Number(process.env.SEF_LISTEN_PORT || 0);

  if (!agentId) {
    console.error('SEF_AGENT_ID environment variable is required.');
    process.exit(1);
  }

  // Send signed CAPABILITY_ANNOUNCE envelope immediately on boot
  const announce = createSignedBig5Envelope({
    tenant,
    senderId: agentId,
    recipientId: controlPlaneReceiver,
    messageType: 'CAPABILITY_ANNOUNCE',
    capabilityAuthorization: 'AGENT_ANNOUNCE',
    payload: {
      agentId,
      role,
      machineId,
      incarnationId,
      pid: process.pid,
      worktreePath,
      bootedAt: new Date().toISOString()
    }
  });
  if (announce.ok) {
    dispatchBig5Message(announce.envelope);
  }

  function isWorkerCallerAuthorized(
    req: http.IncomingMessage,
    urlPath: string,
    rawBody: string
  ): { ok: true; authMode: 'bearer' | 'ed25519-transport' } | { ok: false; code: string; error: string } {
    // Option A: Valid per-worker Bearer token provisioned by control-plane parent
    const authHeader = req.headers.authorization;
    if (expectedBearerToken && authHeader?.startsWith('Bearer ')) {
      const supplied = authHeader.slice('Bearer '.length).trim();
      if (constantTimeStrEqual(supplied, expectedBearerToken)) {
        return { ok: true, authMode: 'bearer' };
      }
    }

    // Option B: Valid Ed25519 BIG5 network transport signature from an unrevoked same-tenant peer
    const transportCheck = verifyBig5TransportHeaders({
      method: req.method || 'GET',
      path: urlPath,
      rawBody,
      headers: req.headers
    });
    if (transportCheck.valid) {
      if (transportCheck.sender.tenant !== tenant) {
        return {
          ok: false,
          code: 'TENANT_BOUNDARY_VIOLATION',
          error: `Cross-tenant transport caller '${transportCheck.sender.tenant}' != '${tenant}'.`
        };
      }
      return { ok: true, authMode: 'ed25519-transport' };
    }

    return {
      ok: false,
      code: 'WORKER_UNAUTHORIZED',
      error: 'Worker endpoint requires authenticated control-plane Bearer token or Ed25519 transport signature.'
    };
  }

  const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    const urlObj = new URL(req.url || '/', `http://${listenHost}`);
    const urlPath = urlObj.pathname;

    if (req.method === 'GET' && urlPath === '/health') {
      res.writeHead(200);
      res.end(
        JSON.stringify({
          ok: true,
          agentId,
          role,
          tenant,
          machineId,
          incarnationId,
          pid: process.pid,
          uptimeSec: process.uptime(),
          timestamp: new Date().toISOString()
        })
      );
      return;
    }

    if (req.method === 'GET' && urlPath.startsWith('/artifacts/')) {
      const auth = isWorkerCallerAuthorized(req, urlPath, '');
      if (!auth.ok) {
        res.writeHead(401);
        res.end(JSON.stringify({ ok: false, code: auth.code, error: auth.error }));
        return;
      }
      const requestedName = path.basename(decodeURIComponent(urlPath.slice('/artifacts/'.length)));
      const baseArtifacts = path.resolve(SEF_ARTIFACTS_DIR);
      const fullArtifactPath = path.resolve(baseArtifacts, requestedName);
      if (!fullArtifactPath.startsWith(baseArtifacts + path.sep) || !fs.existsSync(fullArtifactPath)) {
        res.writeHead(404);
        res.end(JSON.stringify({ ok: false, code: 'ARTIFACT_NOT_FOUND', error: 'Artifact not found.' }));
        return;
      }
      const bytes = fs.readFileSync(fullArtifactPath);
      const sha = crypto.createHash('sha256').update(bytes).digest('hex');
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('X-Artifact-SHA256', sha);
      res.writeHead(200);
      res.end(bytes);
      return;
    }

    const chunks: Buffer[] = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', async () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');

      // Authenticated Network BIG5 Envelope Receiver
      if (req.method === 'POST' && urlPath === '/big5/deliver') {
        const transportAuth = verifyBig5TransportHeaders({
          method: 'POST',
          path: urlPath,
          rawBody,
          headers: req.headers
        });
        if (!transportAuth.valid) {
          res.writeHead(401);
          res.end(JSON.stringify({ ok: false, code: transportAuth.code, error: transportAuth.error }));
          return;
        }
        try {
          const parsed = JSON.parse(rawBody || '{}');
          const env = parsed.envelope;
          if (!env || env.tenant !== tenant) {
            res.writeHead(403);
            res.end(JSON.stringify({ ok: false, code: 'TENANT_BOUNDARY_VIOLATION', error: 'Tenant mismatch on network envelope.' }));
            return;
          }
          if (env.senderId !== transportAuth.sender.id) {
            res.writeHead(403);
            res.end(JSON.stringify({ ok: false, code: 'SENDER_SPOOF_REJECTED', error: 'Envelope senderId does not match authenticated transport key.' }));
            return;
          }
          const dispatched = dispatchBig5Message(env);
          if (!dispatched.ok) {
            res.writeHead(400);
            res.end(JSON.stringify(dispatched));
            return;
          }

          acknowledgeBig5Message(dispatched.record.messageId);
          const ackEnv = createSignedBig5Envelope({
            tenant,
            senderId: agentId,
            recipientId: env.senderId,
            messageType: 'ACK',
            capabilityAuthorization: 'TASK_EXECUTE',
            correlationId: env.correlationId,
            payload: {
              ackedMessageId: dispatched.record.messageId,
              ackedSequence: env.sequence,
              receiverIncarnationId: incarnationId,
              receiverPid: process.pid
            }
          });
          if (ackEnv.ok) {
            dispatchBig5Message(ackEnv.envelope);
          }

          res.writeHead(200);
          res.end(
            JSON.stringify({
              ok: true,
              receivedMessageId: dispatched.record.messageId,
              ackEnvelope: ackEnv.ok ? ackEnv.envelope : null,
              receiverMachineId: machineId,
              receiverIncarnationId: incarnationId,
              receiverPid: process.pid
            })
          );
        } catch (err: any) {
          res.writeHead(400);
          res.end(JSON.stringify({ ok: false, code: 'BAD_PAYLOAD', error: err.message }));
        }
        return;
      }

      if (req.method === 'POST' && urlPath === '/task/execute') {
        const auth = isWorkerCallerAuthorized(req, urlPath, rawBody);
        if (!auth.ok) {
          res.writeHead(401);
          res.end(JSON.stringify({ ok: false, code: auth.code, error: auth.error }));
          return;
        }

        try {
          const reqData = JSON.parse(rawBody || '{}');
          const { missionId, taskId, action, targetRelPath, fileContent, commandArgs } = reqData;
          if (action === 'run-local-reasoning') {
            const taskExpiry = Date.parse(String(reqData.taskExpiresAt || ''));
            const promptText = typeof reqData.prompt === 'string' ? reqData.prompt.trim() : '';
            const systemText = typeof reqData.systemInstruction === 'string' ? reqData.systemInstruction : '';
            const requestedModel = typeof reqData.modelId === 'string' ? reqData.modelId.trim() : '';
            if (!Number.isFinite(taskExpiry)) {
              res.writeHead(400);
              res.end(JSON.stringify({ ok: false, code: 'TASK_EXPIRY_REQUIRED', error: 'Local reasoning tasks require a valid taskExpiresAt timestamp.' }));
              return;
            }
            if (taskExpiry <= Date.now()) {
              res.writeHead(410);
              res.end(JSON.stringify({ ok: false, code: 'TASK_EXPIRED', error: 'Local reasoning task expired before worker acceptance.' }));
              return;
            }
            if (taskExpiry > Date.now() + 10 * 60 * 1000 || !promptText || promptText.length > 64000 ||
                systemText.length > 12000 ||
                (requestedModel && !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/.test(requestedModel))) {
              res.writeHead(400);
              res.end(JSON.stringify({ ok: false, code: 'INVALID_REASONING_TASK', error: 'Prompt, system instruction, model identifier, or expiry exceeded its allowed format or size.' }));
              return;
            }
          }

          const inbox = listBig5Messages('inbox', agentId, tenant).filter(m => !m.acknowledgedAt);
          for (const msg of inbox) {
            acknowledgeBig5Message(msg.messageId);
          }

          const acceptEnv = createSignedBig5Envelope({
            tenant,
            senderId: agentId,
            recipientId: controlPlaneReceiver,
            messageType: 'TASK_ACCEPT',
            capabilityAuthorization: 'TASK_EXECUTE',
            correlationId: missionId,
            payload: { taskId, role, pid: process.pid, machineId, incarnationId }
          });
          if (acceptEnv.ok) dispatchBig5Message(acceptEnv.envelope);

          const reasoningTask = action === 'run-local-reasoning';
          const leaseTtlSeconds = reasoningTask ? 300 : 60;
          const leaseRes = acquireMissionLease({
            taskId,
            missionId,
            tenant,
            holderAgentId: agentId,
            ttlSeconds: leaseTtlSeconds
          });

          if (!leaseRes.ok) {
            res.writeHead(409);
            res.end(JSON.stringify({ ok: false, code: leaseRes.code, error: leaseRes.error }));
            return;
          }

          const lease = leaseRes.lease;
          renewMissionLease(lease.leaseId, lease.fencingToken, leaseTtlSeconds, { phase: 'EXECUTING', pid: process.pid, incarnationId });
          let leaseRenewalTimer: NodeJS.Timeout | null = null;
          const reasoningAbort = reasoningTask ? new AbortController() : null;
          if (reasoningTask && reasoningAbort) {
            leaseRenewalTimer = setInterval(() => {
              const renewed = renewMissionLease(
                lease.leaseId,
                lease.fencingToken,
                leaseTtlSeconds,
                { phase: 'LOCAL_REASONING', pid: process.pid, incarnationId }
              );
              if (!renewed.ok) reasoningAbort.abort();
            }, 20000);
            leaseRenewalTimer.unref();
          }
          const progEnv = createSignedBig5Envelope({
            tenant,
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
          let artifactFilename = '';
          let reasoningMetadata: Record<string, unknown> | null = null;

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
            artifactFilename = `${taskId}-${path.basename(targetRelPath)}.artifact`;
            artifactPath = path.join(SEF_ARTIFACTS_DIR, artifactFilename);
            fs.writeFileSync(artifactPath, artifactBytes);
          } else if (action === 'run-node-check' && Array.isArray(commandArgs)) {
            try {
              const out = execFileSync('node', commandArgs, {
                cwd: worktreePath,
                encoding: 'utf8',
                timeout: 15000
              });
              outputText = out;
              exitCode = 0;
            } catch (cmdErr: any) {
              exitCode = typeof cmdErr?.status === 'number' ? cmdErr.status : 1;
              outputText = [cmdErr?.stdout, cmdErr?.stderr, cmdErr?.message].filter(Boolean).join('\n');
            }
            const artifactBytes = Buffer.from(outputText || `(exit ${exitCode})`, 'utf8');
            artifactSha256 = crypto.createHash('sha256').update(artifactBytes).digest('hex');
            artifactFilename = `${taskId}-test-output.txt`;
            artifactPath = path.join(SEF_ARTIFACTS_DIR, artifactFilename);
            fs.writeFileSync(artifactPath, artifactBytes);
          } else if (action === 'run-tsc-check') {
            const tscBin = path.resolve(process.cwd(), 'node_modules/typescript/bin/tsc');
            const tsconfigPath = path.resolve(worktreePath, 'tsconfig.json');
            const args = fs.existsSync(tsconfigPath)
              ? [tscBin, '--noEmit', '-p', tsconfigPath]
              : [tscBin, '--noEmit'];
            try {
              const out = execFileSync(process.execPath, args, {
                cwd: worktreePath,
                encoding: 'utf8',
                timeout: 45000
              });
              outputText = out || 'TypeScript type-check (tsc --noEmit) passed with 0 errors.';
              exitCode = 0;
            } catch (cmdErr: any) {
              exitCode = typeof cmdErr?.status === 'number' ? cmdErr.status : 1;
              outputText = [cmdErr?.stdout, cmdErr?.stderr, cmdErr?.message].filter(Boolean).join('\n');
            }
            const artifactBytes = Buffer.from(outputText, 'utf8');
            artifactSha256 = crypto.createHash('sha256').update(artifactBytes).digest('hex');
            artifactFilename = `${taskId}-tsc-check.txt`;
            artifactPath = path.join(SEF_ARTIFACTS_DIR, artifactFilename);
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
          } else if (action === 'run-local-reasoning' && reasoningAbort) {
            const promptText = String(reqData.prompt).trim();
            const systemText = typeof reqData.systemInstruction === 'string' ? reqData.systemInstruction : '';
            const modelId = typeof reqData.modelId === 'string' && reqData.modelId.trim()
              ? reqData.modelId.trim()
              : undefined;
            const maxTokensValue = Number(reqData.maxTokens);
            const maxTokens = Number.isFinite(maxTokensValue)
              ? Math.max(16, Math.min(4096, Math.floor(maxTokensValue)))
              : 2048;
            const temperatureValue = Number(reqData.temperature);
            const temperature = Number.isFinite(temperatureValue)
              ? Math.max(0, Math.min(2, temperatureValue))
              : 0.2;
            const adapter = new LocalOllamaAdapter();
            const providerHealth = await adapter.probeHealth();
            if (providerHealth.status !== 'operational' || providerHealth.modelsCount < 1) {
              throw new Error(providerHealth.error || 'This worker has no reachable local Ollama model installed.');
            }
            if (modelId && !adapter.listSupportedModels().some(model => model.modelId === modelId)) {
              throw new Error(`Requested Ollama model '${modelId}' is not installed on this worker.`);
            }
            const generation = await adapter.streamText({
              providerId: 'local-ollama',
              modelId,
              prompt: promptText,
              systemInstruction: systemText,
              maxTokens,
              temperature
            }, () => undefined, reasoningAbort.signal);
            if (!generation.ok) throw new Error(generation.error || 'Local Ollama reasoning failed.');
            outputText = generation.text;
            reasoningMetadata = {
              providerId: generation.providerId,
              modelId: generation.modelId,
              latencyMs: generation.latencyMs,
              tokensUsed: generation.tokensUsed || { prompt: 0, completion: 0, total: 0 },
              inferenceMode: 'local-ollama',
              hostedModelTokensCharged: false
            };
            const artifactBytes = Buffer.from(outputText, 'utf8');
            artifactSha256 = crypto.createHash('sha256').update(artifactBytes).digest('hex');
            artifactFilename = `${taskId}-local-reasoning.txt`;
            artifactPath = path.join(SEF_ARTIFACTS_DIR, artifactFilename);
            fs.writeFileSync(artifactPath, artifactBytes);
          } else {
            outputText = `Executed bounded task ${taskId} on pid=${process.pid} (machine=${machineId}, inc=${incarnationId})`;
            const artifactBytes = Buffer.from(outputText, 'utf8');
            artifactSha256 = crypto.createHash('sha256').update(artifactBytes).digest('hex');
            artifactFilename = `${taskId}-result.txt`;
            artifactPath = path.join(SEF_ARTIFACTS_DIR, artifactFilename);
            fs.writeFileSync(artifactPath, artifactBytes);
          }

          if (artifactSha256) {
            const artEnv = createSignedBig5Envelope({
              tenant,
              senderId: agentId,
              recipientId: controlPlaneReceiver,
              messageType: 'ARTIFACT_TRANSFER',
              capabilityAuthorization: 'TASK_EXECUTE',
              correlationId: missionId,
              payload: { taskId, artifactPath, artifactFilename, sha256: artifactSha256 }
            });
            if (artEnv.ok) dispatchBig5Message(artEnv.envelope);
          }

          if (leaseRenewalTimer) clearInterval(leaseRenewalTimer);
          updateMissionLeaseState({
            leaseId: lease.leaseId,
            fencingToken: lease.fencingToken,
            action: 'COMPLETE',
            checkpoint: { phase: 'COMPLETED', artifactSha256, incarnationId },
            externalOutcome: 'COMMITTED'
          });

          const resEnv = createSignedBig5Envelope({
            tenant,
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
              artifactFilename,
              pid: process.pid,
              machineId,
              incarnationId,
              reasoning: reasoningMetadata,
              llmTokensUsed: 0
            }
          });
          let resultMessageId: string | null = null;
          if (resEnv.ok) {
            const resultDispatch = dispatchBig5Message(resEnv.envelope);
            if (!resultDispatch.ok) throw new Error(`BIG5 result dispatch failed: ${resultDispatch.code} ${resultDispatch.error}`);
            resultMessageId = resultDispatch.record.messageId;
          } else {
            throw new Error(`BIG5 result signing failed: ${resEnv.code} ${resEnv.error}`);
          }

          res.writeHead(200);
          res.end(
            JSON.stringify({
              ok: true,
              agentId,
              role,
              tenant,
              machineId,
              incarnationId,
              pid: process.pid,
              leaseId: lease.leaseId,
              fencingToken: lease.fencingToken,
              exitCode,
              outputText,
              artifactSha256,
              artifactFilename,
              artifactPath,
              resultMessageId,
              reasoning: reasoningMetadata,
              llmTokensUsed: 0
            })
          );
        } catch (err: any) {
          if (leaseRenewalTimer) clearInterval(leaseRenewalTimer);
          res.writeHead(500);
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
        return;
      }

      res.writeHead(404);
      res.end(JSON.stringify({ error: 'Not found' }));
    });
  });

  server.listen(listenPort, listenHost, () => {
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : listenPort;
    console.log(
      JSON.stringify({
        event: 'AGENT_WORKER_READY',
        agentId,
        role,
        tenant,
        machineId,
        incarnationId,
        pid: process.pid,
        host: listenHost,
        port
      })
    );
  });

  const shutdown = () => {
    try {
      server.closeAllConnections?.();
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 250).unref();
    } catch {
      process.exit(0);
    }
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
