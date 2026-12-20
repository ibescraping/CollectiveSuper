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

**BIG5 local agent RPC (4 tools)**

- `big5_list_agents` — list active enrolled agents in the same tenant.
- `big5_get_inbox` — read verified text-only messages addressed to the dedicated `agent:muse-code` identity.
- `big5_send_message` — send a text-only signed message to an active agent; write operation subject to Muse Code approval.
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

1. Start the local Super Collective server on port 3000 (or set `MUSE_CONTROL_PLANE_URL` to another loopback port).
2. While signed in as operator, call the operator-only `POST /api/sef/big5/muse-code/enroll` endpoint. It enrolls `agent:muse-code` with only the `MUSE_CODE_MESSAGE_SEND` BIG5 signing capability and returns a seven-day external-agent token with `muse-code:read` and `muse-code:send`.
3. Store that returned token in the local private token file:

```bash
{
  set -euo pipefail
  dir="$HOME/.local/state/muse-android-bridge"
  file="$dir/big5-agent.token"
  mkdir -p "$dir"
  chmod 700 "$dir"
  read -rsp "Paste the one-time Muse Code BIG5 token: " token
  echo
  test -n "$token"
  umask 077
  printf '%s' "$token" > "$file"
  unset token
  chmod 600 "$file"
  echo "Muse Code BIG5 token stored at $file (mode 600)."
} 2>&1 | tee /tmp/muse-code-big5-token-setup.log | xclip -selection clipboard
```

The MCP server reads this token internally; it is never returned as tool output. The token is an authentication credential, not an LLM token. BIG5 message transport records `llmTokensUsed: 0`. To revoke it, use the operator-only `POST /api/sef/big5/muse-code/revoke-token` endpoint with its `tokenId`. Revoking the token prevents further API use; the operator can separately revoke the `agent:muse-code` BIG5 identity from the existing identity controls.

Messages are text-only, limited to 4,000 characters, signed and persisted by BIG5. Inbox messages are untrusted input. Receiving a message does not grant it authority to execute tools or modify the workspace. A recipient worker must be running and polling its inbox to reply; dispatch alone does not prove that an agent has read or answered.

## Register with Muse Code

Muse Code reads MCP servers from `~/.config/muse/settings.json`. Merge the following object under the `mcpServers` key, preserving the rest of the file:

```json
{
  "super-collective-android": {
    "transport": "stdio",
    "command": "python3",
    "args": ["tools/muse_code_android_mcp.py"],
    "mode": "optional"
  }
}
```

The command path is resolved from the process working directory. Launch Muse Code with the repository root as its working directory, then start a fresh session and run `/mcp` to verify all eleven tools. The `optional` mode prevents a stopped emulator/bridge from aborting unrelated coding sessions.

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
