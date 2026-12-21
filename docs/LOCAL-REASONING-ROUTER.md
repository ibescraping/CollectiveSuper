# Local reasoning router

This feature exposes the existing `local-ollama` provider as an authenticated, token-streaming endpoint inside Super Collective. It does not call Meta Muse, Google Gemini, or any other hosted model provider.

## Runtime requirements

Run Super Collective on the same machine as Ollama for the default setup.

- Ollama API: `http://127.0.0.1:11434`
- Default model: `qwen2.5:1.5b`; set `OLLAMA_MODEL_ID` to choose another installed model.
- Optional endpoint override: `OLLAMA_BASE_URL` or `LOCAL_LLM_BASE_URL`.
- Dedicated Ollama adapter policy: the control-plane Ollama adapter accepts only literal loopback IP endpoints (`127.0.0.1` or `::1`) and rejects redirects. `OLLAMA_ALLOW_REMOTE` does not relax this boundary. For remote inference, use the governed OpenAI-compatible provider adapter, which pins DNS answers, rejects private/reserved destinations and refuses redirects.

Ollama runs on the host where the Super Collective server process runs. A browser-hosted AI Studio Preview does not make that host's Ollama service available automatically. The preview runtime and the user's Linux laptop are distinct machines.

## Endpoints

Both endpoints require the existing Super Collective operator authentication.

### `GET /api/sef/reasoning/local/status`

Checks the Ollama `/api/tags` endpoint and returns the actual installed model names, measured latency, and reachability state. It never reports a model as installed based only on a hard-coded catalogue.

### `POST /api/sef/reasoning/local/stream`

Accepts JSON:

```json
{
  "prompt": "Your task",
  "systemInstruction": "Optional instruction",
  "modelId": "qwen2.5:1.5b",
  "maxTokens": 2048,
  "temperature": 0.2
}
```

Returns server-sent events:

- `status` — provider connection state.
- `chunk` — incremental generated text.
- `done` — provider/model, latency, elapsed time, and Ollama evaluation counts.
- `error` — typed upstream or stream error.

The route caps prompts at 64,000 characters, system instructions at 12,000, generated output at 8,192 tokens, and temperature at 2.0. Client disconnect cancels the upstream stream.

## BIG5 and inference cost boundary

BIG5 Ed25519 signing, local message dispatch, queue persistence, replay checking, acknowledgements, and lease coordination are deterministic control-plane operations and do not consume model inference tokens. The local Ollama inference route also does not incur hosted model API token charges; it consumes the machine's local compute, memory, and power.

Calling a hosted Gemini endpoint remains separately metered under its configured Google account. A Gemini API key authorizes model API calls; it does not provision or control an Antigravity Preview VM or grant Google Cloud Run administrative permissions.

## Start and verify

With Ollama and the selected model already installed on the same host as Super Collective:

```bash
export OLLAMA_BASE_URL="http://127.0.0.1:11434"
export OLLAMA_MODEL_ID="qwen2.5:1.5b"
curl --fail http://127.0.0.1:11434/api/tags
bun run check
```

The API is called by the authenticated UI using the existing operator session. Do not place a Google API key or an Ollama service credential in browser JavaScript.

## BIG5 worker execution

The same local Ollama provider can run as an independently launched BIG5 specialist worker. This mode is useful when the control plane wants explicit task acceptance, a fenced lease, a signed result, and an artifact record instead of calling Ollama directly from its own process.

The Project Blackout / Muse Hybrid panel exposes two execution paths:

- **Direct stream** calls the authenticated local SSE endpoint and renders Ollama deltas as they arrive.
- **BIG5 worker** dispatches a bounded task to the dedicated local worker process. The worker's response is accepted only after the control plane finds and verifies its correlated Ed25519 `RESULT_SUBMIT` envelope in the durable BIG5 inbox.

Operator endpoints:

- `GET /api/sef/workforce/local-ollama/status` — probes the actual local model endpoint and the dedicated worker's process health.
- `POST /api/sef/workforce/local-ollama/launch` — enrolls or starts the same-tenant `agent:local-ollama:<tenant>` worker, after the local model health check passes.
- `POST /api/sef/workforce/agents/:id/reason-local` — dispatches one task to a live local worker, waits for its signed result, verifies its sender/tenant/correlation, then acknowledges the related inbox records.

The worker accepts only `run-local-reasoning` tasks. It rejects expired tasks before acceptance, limits task expiry to ten minutes, prompt length to 64,000 characters, system instruction to 12,000, output to at most 4,096 tokens, and temperature to 0–2. It checks that the requested model name is actually installed. A 300-second fenced lease is renewed while inference runs; disconnecting the browser request propagates cancellation to the worker's Ollama stream.

BIG5 envelopes carry `llmTokensUsed: 0` for the coordination/transport leg. Local Ollama uses the worker host's CPU/GPU, memory and power; it makes no hosted model API call. The UI shows its inference token counts separately from hosted billing.

This local worker is spawned on the **same host running Super Collective** and inherits that host's Ollama endpoint configuration. It is not an AI Studio Preview machine, a Google Cloud VM, or an Antigravity Preview worker. A separate remote worker requires a supported reachable agent endpoint, enrolled identity, authenticated transport, and local model runtime on that remote machine. The Gemini API key itself supplies none of those machine-control capabilities.

### Worker setup and verification

Install Ollama and pull a model on the machine running Super Collective. Then set the server environment before starting Super Collective:

```bash
export OLLAMA_BASE_URL="http://127.0.0.1:11434"
export OLLAMA_MODEL_ID="qwen2.5:1.5b"
curl --fail http://127.0.0.1:11434/api/tags
```

Open Project Blackout → Muse Hybrid, refresh local status, and use **Launch BIG5 worker**. Select **BIG5 worker** and send a short test prompt. A successful answer includes a verified BIG5 message ID. If the model or worker is offline, the UI keeps that path disabled and exposes the actual health detail.
