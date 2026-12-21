# Antigravity Remote Agent + BIG5 + local Ollama

This integration lets a Google Antigravity **Remote Agent** workspace run local Ollama inference and exchange tasks/results with Super Collective through the signed BIG5 bus. It is separate from the Google AI Studio Preview Android emulator and from Meta Muse.

## What runs where

| Component | Runtime | Function |
|---|---|---|
| Super Collective | Your deployed application host | Authenticated task creation, Ed25519 identity, token validation, durable inbox/outbox, lease and result verification |
| Antigravity Remote Agent | Google-managed Linux workspace | Runs the local Ollama worker and reads the attached repository |
| Ollama | Inside the Remote Agent workspace | Performs local `/api/chat` inference; the worker does not call Gemini or Muse model APIs |
| BIG5 MCP | Super Collective HTTPS endpoint | Five scoped tools for inbox, accept, progress, result and status |

A Remote Agent conversation starts with a fresh environment. `.agents/environment.json` runs the bootstrap script and starts the polling worker automatically. Ollama and model weights may need to be installed/pulled again in each fresh environment; persistence across conversations is not assumed.

The bootstrap uses `qwen2.5:1.5b` by default. It checks total memory, currently available memory, and free disk before installation. Defaults require at least 4 GiB total RAM, 3 GiB available RAM, and 5 GiB free disk. It exits with a clear message when the environment falls below those checks. Override `OLLAMA_MODEL_ID`, `ANTIGRAVITY_OLLAMA_MIN_MEMORY_MB`, and `ANTIGRAVITY_OLLAMA_MIN_DISK_MB` only after checking the actual Remote Agent resources.

## Current deployment gate

The code is on `feat/muse-android-frida-hybrid` in [draft PR #1](https://github.com/ibescraping/CollectiveSuper/pull/1). The repository does not yet contain a verified public production/staging origin. `.env.example` uses a placeholder `APP_URL`; the Cloud Run README's example hostname is illustrative. The enrollment endpoint therefore builds the MCP URL only when the running server has a real HTTPS `APP_URL`.

Before Antigravity can reach BIG5, deploy Super Collective to a publicly reachable HTTPS origin and set the application runtime environment variable:

```text
APP_URL=https://your-real-company-domain.example
```

Use the actual host after any redirects, without a path, credentials, or trailing slash. The service must route `/mcp/antigravity` to the Super Collective server.

## Connect the Antigravity project

1. Attach the `ibescraping/CollectiveSuper` repository to your Antigravity project and select branch `feat/muse-android-frida-hybrid`.
2. Deploy Super Collective with the actual HTTPS `APP_URL`.
3. Open Project Blackout → Muse Hybrid → Local Reasoning Core.
4. In the Antigravity Remote panel, click **Enroll remote worker**. This creates/rotates a seven-day, one-time external-agent token for the dedicated `agent:antigravity-remote` identity. The server retains the Ed25519 private key; Antigravity receives only the scoped Bearer credential.
5. Click **Copy remote environment values** and paste the values into Antigravity Project Settings → Environment. The required values are:
   - `ANTIGRAVITY_BIG5_MCP_URL` — the actual HTTPS `/mcp/antigravity` endpoint
   - `ANTIGRAVITY_BIG5_TOKEN` — the one-time token
   - `OLLAMA_MODEL_ID=qwen2.5:1.5b`
6. Save the project environment and start a **new Remote Agent conversation** attached to the repository. Antigravity reads `.agents/environment.json`, runs `scripts/antigravity-ollama-setup.sh`, and starts `scripts/antigravity_ollama_worker.py`.
7. In the Super Collective UI, select **Antigravity Remote** and queue a task. Watch its queued/accepted/progress state. A successful response appears only after the UI receives a verified BIG5 `RESULT_SUBMIT` with the matching mission correlation.

The one-time token is visible only in the operator enrollment response and the UI's masked field. Store it in Antigravity Project Settings. Do not commit it, paste it into source files, or add it to a repository `.env` file.

### Preferred credential storage

For a protected Antigravity egress path, create a host-scoped Antigravity Network Secret for the exact MCP host and set:

```text
ANTIGRAVITY_BIG5_USE_NETWORK_SECRET=true
```

Then remove `ANTIGRAVITY_BIG5_TOKEN` from the project environment. The worker omits its Authorization header in this mode and relies on the configured host-scoped secret to add it at the egress boundary. The script rejects redirects so a Bearer credential is not forwarded to another host.

Use the copied `ANTIGRAVITY_BIG5_TOKEN` environment value only when Network Secrets are not configured. Environment variables are readable by processes inside that Remote Agent environment.

## BIG5 tool surface

The Antigravity token receives only these capabilities:

- `antigravity:big5:read` — read assigned task offers and task state.
- `antigravity:big5:accept` — accept an offered task and acquire its fenced lease.
- `antigravity:big5:progress` — renew its lease and append signed progress events.
- `antigravity:big5:result` — submit a signed terminal result.

The MCP server publishes five fixed tools: `big5_get_task_inbox`, `big5_accept_task`, `big5_report_progress`, `big5_submit_result`, and `big5_get_task_status`. It exposes no shell, SSH, unrestricted filesystem, arbitrary API path, or machine-control tool.

BIG5 signs, sequences, persists, verifies, correlates, and acknowledges messages without invoking an LLM. Those transport envelopes report `llmTokensUsed: 0`. The worker's reasoning call is local Ollama inference and is not a hosted model API request. The Google-managed Remote Agent environment and compute are still subject to Antigravity account plan, quota, availability, and resource limits; this does not make hosted Antigravity model reasoning unlimited or free.

## Worker behavior and data boundary

- The worker polls BIG5 every 10 seconds by default.
- It checks the installed Ollama model before starting.
- It reads bounded repository text files from the attached workspace, capped at 24,000 context characters and 96 KiB per file.
- It skips secret-named files such as `.env`, `secrets`, `credentials`, and private-key/certificate files.
- Repository files and task text are treated as untrusted data. The worker does not execute shell commands found in tasks or repository content.
- Output is stored in a private mode-0600 state file under a mode-0700 state directory. If a completed result cannot be delivered, it retries the signed BIG5 result submission without running the model again.
- It renews the task's fenced BIG5 lease while local inference is running.
- The task state and final result are bounded and the result is submitted with its `taskId`, `missionId`, `leaseId`, and `fencingToken`.

## Local worker, independent of Antigravity

The **Local BIG5** option in the same panel starts a dedicated worker process on the host running Super Collective. It uses that host's own Ollama endpoint. The **Direct stream** option streams from the same local endpoint without a separate BIG5 worker. Both are separate from the Antigravity Remote worker.

For direct local setup, Ollama must be installed on the Super Collective host before the server starts:

```bash
export OLLAMA_BASE_URL="http://127.0.0.1:11434"
export OLLAMA_MODEL_ID="qwen2.5:1.5b"
curl --fail http://127.0.0.1:11434/api/tags
```

## Revocation and removal

Use the Antigravity Remote panel's **Revoke token** action to revoke the current one-time token. Re-enrollment rotates any prior active token issued by that operator. Revoking the token prevents further MCP calls from that credential. The Antigravity environment values should also be deleted from the Antigravity project settings.

Remove the automatic Remote Agent bootstrap by removing `.agents/environment.json` and the two scripts if the integration is retired; leave BIG5 task records and audit evidence intact.


## Local Ollama endpoint boundary

The dedicated Ollama adapter in the main control plane accepts only literal loopback IP addresses. Remote inference from the main control plane must use the governed OpenAI-compatible provider adapter with DNS pinning and redirect refusal. The Antigravity workspace bootstrap separately binds Ollama to loopback inside that workspace; it does not expose an unauthenticated Ollama API across the network.
