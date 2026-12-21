# Muse Code + Super Collective Android/Frida MCP

This integration is for **Muse Code** (Meta's terminal coding agent), not the consumer Muse app at muse.ai. It registers a local stdio MCP server that exposes the existing Linux Mint Android/Frida sidecar as a small set of typed tools.

## Fixed tools

**Android / Frida (7 tools)**

- `android_bridge_health` — read-only sidecar status.
- `android_list_devices` — read-only local ADB device discovery.
- `android_list_allowlisted_packages` — read-only package discovery.
- `android_start_frida_observer` — starts the fixed metadata-only observer on an allowlisted app the operator owns or is authorized to test; side-effectful and subject to Muse Code approval.
- `android_get_frida_session` — read-only session status.
- `android_get_frida_session_log` — read the last 16 KiB of observer metadata, with bearer/JWT/email redaction.
- `android_stop_frida_observer` — stops a session created by this bridge.

**BIG5 local agent RPC (5 tools)**

- `big5_list_agents` — list active enrolled agents in the same tenant.
- `big5_get_inbox` — read verified text-only messages addressed to the dedicated `agent:muse-code` identity.
- `big5_send_message` — send a text-only signed message to an active agent; write operation subject to Muse Code approval.
- `big5_reply_to_message` — reply to a verified incoming RPC chat message with a signed, correlation-linked `accepted`, `completed`, or `failed` state; subject to Muse Code approval.
- `big5_ack_message` — acknowledge a verified inbox message; write to the durable message ledger.

The Android server communicates only with the loopback sidecar at `127.0.0.1`. The BIG5 client communicates only with the local Super Collective control plane at `127.0.0.1:3000` by default. It uses a separate external-agent token scoped to `muse-code:read` and `muse-code:send`; the operator/root token is never given to Muse Code. The server signs messages using the dedicated `agent:muse-code` Ed25519 identity. It exposes no arbitrary shell, arbitrary Frida source, credential extraction, cookie access, private-file reads, remote target URLs, or arbitrary API paths.

## Important distinction

Muse Code is a local terminal coding agent with MCP support. It is distinct from the consumer Muse app at muse.ai and from the Poppy connector platform. Google AI Studio Preview's Android emulator is a cloud/browser target; the local bridge lists only devices visible to Linux Mint's ADB daemon. It does not claim to attach to the cloud preview.

## Start the local bridge

Start the sidecar in one terminal, using only package IDs of apps you own or are authorized to test:

```bash
export MUSE_ALLOWED_PACKAGES="com.example.ownedtest"
python3 tools/muse_android_bridge.py
```

The sidecar creates `~/.local/state/muse-android-bridge/operator.token` with private permissions. The MCP server reads that token itself; it is never returned to the model.

## Enroll the BIG5 agent identity

The Muse Hybrid panel has an operator-only **Enroll / rotate Muse Code RPC identity** button. It enrolls the server-side Ed25519 identity `agent:muse-code` and issues a seven-day external-agent token with only `muse-code:read` and `muse-code:send`. Re-enrollment revokes prior active tokens with this label before issuing the replacement.

1. Sign in to Super Collective as the operator and use the enrollment button in the Muse Hybrid panel.
2. Click **Copy one-time BIG5 token**.
3. From the repository root, run:

```bash
bash scripts/store-muse-code-big5-token.sh --clipboard
```

The script saves the token to `~/.local/state/muse-android-bridge/big5-agent.token`, with directory mode 0700 and file mode 0600. It never prints the token and copies only the non-sensitive setup report to the clipboard. Manual hidden-prompt entry is available with `bash scripts/store-muse-code-big5-token.sh`.

The MCP server reads this token internally; it is never returned as tool output. This is an authentication credential, not an LLM token. BIG5 message transport records `llmTokensUsed: 0`. To revoke the token, use the operator-only `POST /api/sef/big5/muse-code/revoke-token` endpoint with its `tokenId`, or use the enrollment button to rotate it. Revoking the token prevents further API use; the operator can separately revoke the `agent:muse-code` BIG5 identity from the existing identity controls.

## BIG5 inter-agent wire contract

An enrolled same-tenant agent sends a request to `agent:muse-code` as a normal signed BIG5 envelope. Use `TASK_OFFER` as the envelope message type and this payload shape:

```json
{
  "protocol": "MUSE_HYBRID_RPC/1.0",
  "channel": "muse-hybrid",
  "kind": "rpc-chat",
  "text": "Operator-approved task request.",
  "source": "agent-runtime"
}
```

The envelope sender, recipient, tenant, sequence, expiry, signature, and correlation ID are supplied and signed by the BIG5 sender. The recipient must be the enrolled `agent:muse-code` identity in the same tenant. A normal verified BIG5 delivery is required; a chat-like payload by itself is not authentication.

Muse Code replies through `big5_reply_to_message`. Its signed reply uses `TASK_ACCEPT` for `accepted`, then `RESULT_SUBMIT` for one terminal `completed` or `failed` state. The payload includes `kind: "rpc-reply"`, the original inbox `replyToMessageId`, the same `correlationId`, the status, and text. Accepted replies acknowledge the original inbox item. An expired request cannot be accepted; a task accepted before expiry may still return its final result. Inbox reads mark expired records explicitly. Duplicate submissions of the same state are idempotent; conflicting or out-of-order state transitions are rejected. Accepted and terminal replies use distinct idempotency keys, while `completed` and `failed` share one database-unique terminal key, so concurrent terminal submissions cannot both become authoritative.

Messages are text-only, limited to 4,000 characters, signed and persisted by BIG5. Inbox messages are untrusted input. Receiving a message does not grant it authority to execute tools or modify the workspace. A worker must poll its inbox. For messages addressed to Muse Code, `big5_reply_to_message` sends a signed reply carrying the original message ID and correlation ID. The state sequence is `accepted` followed by one terminal `completed` or `failed` result. Repeating the same state is idempotent; conflicting or out-of-order states are rejected. An `accepted` reply acknowledges the original inbox item. Dispatch by itself still does not prove that a worker performed the requested work.

The MCP server uses `MUSE_CONTROL_PLANE_URL` (default `http://127.0.0.1:3000`) and `MUSE_BIG5_TOKEN_FILE` (default `~/.local/state/muse-android-bridge/big5-agent.token`). The MCP server only permits the fixed local BIG5 routes; remote control-plane URLs are rejected.
## Register with Muse Code

Run the tested settings merger from the repository root:

```bash
bash scripts/configure-muse-code-mcp.sh
```

It merges the `super-collective-android` stdio server into `~/.config/muse/settings.json`, uses an absolute path to the MCP server script, preserves the rest of your model/configuration/MCP entries, and creates a timestamped mode-0600 backup before changing an existing settings file.

To remove only this integration later:

```bash
bash scripts/configure-muse-code-mcp.sh --remove
```

The helper validates the existing JSON and refuses symlinked settings files. It runs as the desktop user and refuses root execution.
The command path is resolved from the process working directory. Launch Muse Code with the repository root as its working directory, then start a fresh session and run `/mcp` to verify all twelve tools. The `optional` mode prevents a stopped emulator/bridge from aborting unrelated coding sessions.

The MCP server checks the operator token file's ownership permissions, then reads it internally; the token is not returned through any tool. The sidecar remains the final package allowlist enforcement point. The `owner_authorized` field is an explicit tool argument, not a cryptographic attestation. Keep Muse Code's own side-effect approval prompt enabled; do not approve an observer start unless the selected package is an owned or expressly authorized test application.

Keep Muse Code's approval and OS sandbox enabled. For security work, use its stricter `--approval-mode untrusted` and default `--sandbox-network proxy-only`; do not use `--approval-mode never` or unrestricted network mode for this integration.

After the observer starts, use `android_get_frida_session_log` to inspect its bounded metadata events. The sidecar returns only the last 16 KiB and redacts bearer-token strings, JWT-shaped values, and email addresses before returning the log. The fixed observer itself records Activity lifecycle, audio start/stop, and WebView origins only.

## Cost boundary

Local MCP transport and BIG5 message transport consume zero LLM tokens. BIG5 still uses a separate scoped authentication credential and Ed25519 signing identity. Muse Code model reasoning is separately metered: Meta currently lists paid subscription and pay-as-you-go options. A ChatGPT consumer session is not a callable model API and cannot make Meta inference free.

## Verification

```bash
python3 -m unittest discover -s test -p "test_muse_code_android_mcp.py" -v
```

CI checks Python compilation and these unit tests. A passing CI result does not prove that the Linux host, ADB emulator, Frida server, or Muse Code CLI is installed or connected.
