# Local reasoning router

This feature exposes the existing `local-ollama` provider as an authenticated, token-streaming endpoint inside Super Collective. It does not call Meta Muse, Google Gemini, or any other hosted model provider.

## Runtime requirements

Run Super Collective on the same machine as Ollama for the default setup.

- Ollama API: `http://127.0.0.1:11434`
- Default model: `qwen2.5:1.5b`; set `OLLAMA_MODEL_ID` to choose another installed model.
- Optional endpoint override: `OLLAMA_BASE_URL` or `LOCAL_LLM_BASE_URL`.
- Remote endpoint policy: a non-loopback endpoint requires HTTPS and `OLLAMA_ALLOW_REMOTE=true`. Keep a remote inference endpoint behind private network controls and an authenticated gateway. Never publish Ollama's unauthenticated API directly to the internet.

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
