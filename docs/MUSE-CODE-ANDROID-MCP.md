# Muse Code + Super Collective Android/Frida MCP

This integration is for **Muse Code** (Meta's terminal coding agent), not the consumer Muse app at muse.ai. It registers a local stdio MCP server that exposes the existing Linux Mint Android/Frida sidecar as a small set of typed tools.

## Fixed tools

- `android_bridge_health` — read-only sidecar status.
- `android_list_devices` — read-only local ADB device discovery.
- `android_list_allowlisted_packages` — read-only package discovery.
- `android_start_frida_observer` — starts the fixed metadata-only observer on an allowlisted app the operator owns or is authorized to test; side-effectful and subject to Muse Code approval.
- `android_get_frida_session` — read-only session status.
- `android_get_frida_session_log` — read the last 16 KiB of observer metadata, with bearer/JWT/email redaction.
- `android_stop_frida_observer` — stops a session created by this bridge.

The server binds to no network interface: it communicates with the loopback sidecar at `127.0.0.1`. It exposes no arbitrary shell, arbitrary Frida source, credential extraction, cookie access, private-file reads, or remote target URLs.

## Important distinction

Muse Code is a local terminal coding agent with MCP support. It is distinct from the consumer Muse app at muse.ai and from the Poppy connector platform. Google AI Studio Preview's Android emulator is a cloud/browser target; the local bridge lists only devices visible to Linux Mint's ADB daemon. It does not claim to attach to the cloud preview.

## Start the local bridge

Start the sidecar in one terminal, using only package IDs of apps you own or are authorized to test:

```bash
export MUSE_ALLOWED_PACKAGES="com.example.ownedtest"
python3 tools/muse_android_bridge.py
```

The sidecar creates `~/.local/state/muse-android-bridge/operator.token` with private permissions. The MCP server reads that token itself; it is never returned to the model.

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

The command path is resolved from the process working directory. Launch Muse Code with the repository root as its working directory, then start a fresh session and run `/mcp` to verify the seven tools. The `optional` mode prevents a stopped emulator/bridge from aborting unrelated coding sessions.

The MCP server checks the operator token file's ownership permissions, then reads it internally; the token is not returned through any tool. The sidecar remains the final package allowlist enforcement point. The `owner_authorized` field is an explicit tool argument, not a cryptographic attestation. Keep Muse Code's own side-effect approval prompt enabled; do not approve an observer start unless the selected package is an owned or expressly authorized test application.

Keep Muse Code's approval and OS sandbox enabled. For security work, use its stricter `--approval-mode untrusted` and default `--sandbox-network proxy-only`; do not use `--approval-mode never` or unrestricted network mode for this integration.

After the observer starts, use `android_get_frida_session_log` to inspect its bounded metadata events. The sidecar returns only the last 16 KiB and redacts bearer-token strings, JWT-shaped values, and email addresses before returning the log. The fixed observer itself records Activity lifecycle, audio start/stop, and WebView origins only.

## Cost boundary

Local MCP transport and BIG5 message transport consume zero LLM tokens. Muse Code model reasoning is separately metered: Meta currently lists paid subscription and pay-as-you-go options. A ChatGPT consumer session is not a callable model API and cannot make Meta inference free.

## Verification

```bash
python3 -m unittest discover -s test -p "test_muse_code_android_mcp.py" -v
```

CI checks Python compilation and these unit tests. A passing CI result does not prove that the Linux host, ADB emulator, Frida server, or Muse Code CLI is installed or connected.
