# Muse Hybrid — Android / Frida Test Bridge

## Scope and safety

This bridge is for Android applications the operator owns or has written authorization to test. It is a local companion to the Super Collective Muse Hybrid panel; it does not provide access to Meta's consumer Muse app or Google's cloud-hosted AI Studio emulator.

- Binds only to 127.0.0.1:8766.
- Requires a random bearer token stored in a mode-0600 file.
- Restricts CORS to explicitly configured local origins.
- Requires the app package ID to be listed in MUSE_ALLOWED_PACKAGES.
- Blocks Meta, Instagram, WhatsApp, Android, and Google system package namespaces.
- Exposes no arbitrary shell, arbitrary Frida script, memory dump, credential capture, SSL pinning bypass, login bypass, or persistence command.
- Uses one fixed Frida observer script that records Activity lifecycle, audio start/stop, and WebView origin metadata. It never reads audio content, page text, cookies, tokens, passwords, or private app storage.
- Does not install ADB, Frida, frida-server, or modify an emulator. Prepare a test device separately.

## AI Studio Preview and local Frida

AI Studio's Android preview runs in a cloud-hosted emulator streamed to the browser. Google documents browser preview and ADB-based app export/install workflows, but does not document a local ADB server endpoint for third-party Frida clients. This bridge therefore will not claim that the AI Studio cloud emulator is attached.

To use Frida:
1. Export or sync your Android project from AI Studio.
2. Build a dedicated debug/test APK from source you control.
3. Install it on a locally reachable emulator or authorized test phone using ADB.
4. Start a Frida server compatible with the device ABI on a rooted test emulator/device that you control.
5. Confirm ADB and Frida tooling are available on Linux Mint.
6. Add your exact owned app package ID to MUSE_ALLOWED_PACKAGES.
7. Run the read-only preflight and start the bridge.
8. Connect the Red Team panel to http://127.0.0.1:8766.

**Current transport boundary:** the bridge launches Frida through ADB (frida -D ...) and expects a reachable device with a compatible Frida server. It does not yet implement Frida Gadget's remote-socket transport. Gadget can be embedded in a debug app you own, but that requires a separate, explicitly configured Gadget connection path and a reachable forwarded port; this bridge must not report it as attached until that transport exists.

## Start

Install Android Platform Tools and Frida tools using their official documentation. Install a matching Frida server only on a disposable/rooted test emulator that you control.

Run the read-only report:

    bash scripts/muse-android-preflight.sh

Start the loopback sidecar:

    export MUSE_ALLOWED_PACKAGES="app.yourcompany.museclient"
    export MUSE_BRIDGE_PORT="8766"
    python3 tools/muse_android_bridge.py

The first run creates:

- ~/.local/state/muse-android-bridge/operator.token (mode 0600)
- ~/.local/state/muse-android-bridge/ (mode 0700)

Paste the operator token into the Red Team panel. Default allowed browser origins are localhost ports 3000 and 5173. Set MUSE_BRIDGE_ORIGINS to an explicit comma-separated list for a different local origin.

## API

- GET /v1/health
- GET /v1/devices
- GET /v1/packages?serial=ADB_SERIAL
- POST /v1/sessions/start with JSON fields serial, package, ownerAuthorized=true
- GET /v1/sessions/SESSION_ID
- POST /v1/sessions/SESSION_ID/stop

The app must be installed on the selected device and its package ID must be explicitly configured in MUSE_ALLOWED_PACKAGES. Meta consumer apps and system packages remain blocked even if accidentally configured.

## Local agent RPC

The Muse Hybrid panel uses the existing BIG5 message endpoints for local agent messaging. These messages are Ed25519-signed, tenant-bound, sequence-checked, replay-protected, persisted in the local control-plane database, and record llmTokensUsed = 0. Message transport does not run a model. A recipient agent must actually poll or receive its BIG5 inbox and send a reply for a two-way conversation; the UI does not fabricate a remote agent response.

## Muse voice and model costs

The server-side Muse Realtime Voice relay keeps MODEL_API_KEY on the server. It delegates project reasoning to the existing server-side Gemini provider using the existing GEMINI_API_KEY integration. Neither key is sent to browser JavaScript.

Meta's Realtime Voice published rate is $0.02 per connected minute when this integration was researched. Delegated Gemini usage remains subject to the existing Google project quota and billing. Local RPC messages and local Frida instrumentation use zero LLM tokens. The ChatGPT consumer web session is not a callable app provider; unlimited free hosted inference is not claimed.

The UI uses a custom voice-reactive hybrid avatar. It is not Meta's proprietary avatar runtime. Full Muse avatar-system parity requires an officially licensed/exportable Meta avatar SDK or asset interface.
