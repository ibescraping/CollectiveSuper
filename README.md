# Super Collective — AI Application Engineering Platform

Super Collective is an AI application engineering and multi-agent coordination platform featuring an authorized Linux execution terminal, Cloud Run Sandbox integration, and Gemini Chief Engineer orchestration.

---

## 1. Project Overview & Release History

- **RC1**: `810cc86e63ca96b57ea0c95b1efea37dcde69346bb6e12c146fac9ffcbbd794c`
- **RC2**: `cbd142b417d80245b86efa9ed74e44c2cc6a10a13a9077bee929b49aadc27c0c`
- **RC3**: `72e62aec9ad0c0d1d0aad7a2bbbdd19417a445cd7bb4e2a23799370f8dee3c8a`
- **RC4**: `92dc01079e6e5a8e8899224e557c1f824f45b27007e8b6be220c5f2e1833edab`
- **RC5**: `0489dd2c2ff0723325383e16b56937175a5fc30d9b0d96d2ad763b250d134ce5`
- **RC5.1**: `c968edf2b2ee749958e59546e7d173485cd6a34a8084b646844f42b275a023cc`

---

## 2. Execution Backend Architecture

The platform uses Google Cloud Run second-generation sandboxes as the isolated execution backend for untrusted code execution, dependency management (`npm ci`), builds, and test runs.

- **Documented Executable**: `/usr/local/gcp/bin/sandbox`
- **CLI Commands Supported**:
  - `sandbox do [flags] -- COMMAND ARGS...`
  - `sandbox run [flags] SANDBOX_ID -- COMMAND ARGS...`
  - `sandbox exec [flags] SANDBOX_ID -- COMMAND ARGS...`
  - `sandbox delete --force SANDBOX_ID`
- **Local Dev vs. Cloud Run Distinction**:
  - In Google AI Studio Build Mode, `/usr/local/gcp/bin/sandbox` is not provisioned. The server accurately reports `BACKEND_UNAVAILABLE` and prohibits un-isolated host-shell fallback.
  - When deployed on Cloud Run with `--sandbox-launcher`, the backend automatically transitions to `READY`.

---

## 3. Cryptographic Workspace Verification

Workspaces transferred to execution environments are bound to a verified SHA-256 project manifest (`GET /api/workspace/manifest` and `POST /api/workspace/verify`).

---

## 4. Local Verification

Run the same validation path the repository now enforces in CI:

```bash
npm run check
```

That command runs lint, the full test suite, and the build in sequence. The GitHub Actions workflow at `.github/workflows/ci.yml` executes the same check on every push and pull request to `main`.

---

## 5. Deployment Instructions

Refer to [`deploy/cloud-run/README.md`](deploy/cloud-run/README.md) or execute:

```bash
./scripts/deploy-cloud-run-sandbox.sh
```

---

## 6. Muse Hybrid and Project Blackout

The Project Blackout Red Team tab includes the Muse Hybrid integration:

- Meta Muse Realtime Voice is relayed through the server using `MODEL_API_KEY`; the key is never sent to browser code.
- Project reasoning is delegated to the existing server-side Gemini provider abstraction. Its entitlement and billing remain those of the configured Google project.
- The voice relay uses one-use operator tickets, a one-session-per-principal guard, a narrow audio-event allowlist, and explicit connection cleanup.
- A custom voice-reactive avatar surface is included. It is not Meta's proprietary consumer avatar runtime.
- Muse safety blocks and other interrupted requests can be sent to Filter Intelligence for evidence-led challenge and classification. Genuine authorization and scope boundaries remain enforced.
- The local agent mailbox reuses BIG5 Ed25519 envelopes. Its message transport records `llmTokensUsed: 0`; messages do not invoke a model.

Meta Realtime Voice is a metered service. The published rate at the time this integration was researched is $0.02 per connected minute, including silence. Gemini calls may incur separate usage charges.

## 7. Android / Frida Red-Team Sidecar

The local companion is intentionally loopback-only and restricted to apps explicitly allowlisted in `MUSE_ALLOWED_PACKAGES`:

```bash
bash scripts/muse-android-preflight.sh
export MUSE_ALLOWED_PACKAGES="your.owned.android.package"
python3 tools/muse_android_bridge.py
```

The first start creates a private operator token at `~/.local/state/muse-android-bridge/operator.token`. Paste that token into the Muse Hybrid panel. Do not run the sidecar as root.

The current bridge attaches over local ADB to an authorized test app using a compatible `frida-server`. Its fixed observer records Activity lifecycle, microphone/audio start-stop events, and WebView origins; it does not collect microphone payloads, credentials, cookies, or private app files.

The Android emulator embedded in Google AI Studio Preview is cloud-hosted and browser-streamed. This repository does not claim a local ADB endpoint into that emulator. The current Frida sidecar does not implement Frida Gadget remote-socket transport. Export the owned app and test it on a local emulator with Frida server until a supported cloud instrumentation channel exists.

## 8. Integration Delivery State

Muse Hybrid is being delivered on the draft branch `feat/muse-android-frida-hybrid` and review PR. CI validates the TypeScript project, existing regression suites, blocker-challenge tests, Python bridge policy tests, Frida observer syntax, and shell script syntax. The branch is not yet deployed to a Linux Mint host.



### Muse Code local security tooling

The branch also contains a local stdio MCP adapter for **Muse Code**, Meta's separate terminal coding agent. It exposes twelve fixed tools to Muse Code: seven Android/Frida observer tools and five BIG5 local-RPC tools, including correlated task replies with accepted/completed/failed states. The chat tools use a dedicated Ed25519 identity and external-agent credential scoped to read/send; local message transport consumes zero LLM tokens. This is not the consumer Muse app connector or the Poppy integration. Setup and approval requirements are documented in `docs/MUSE-CODE-ANDROID-MCP.md`. Keep Muse Code's OS sandbox and human tool-approval layer enabled.

## 9. Meta Muse — Poppy Company Connector

### Reverse-engineering and security-testing boundary

Meta's Muse Supplemental Terms of Service (effective November 17, 2026) restrict reverse engineering, decompilation, and disassembly of Muse (including its outputs), subject to the applicable-law exception. The integration research therefore uses official documentation and public architecture disclosures; it does not decompile Muse binaries, extract private app protocols, or probe private VM internals. Meta's exact current bug-bounty asset scope and allowed test methods must be checked in the live program before testing Meta-controlled targets.

Meta announced the built-in Interests connector on December 18, 2026. It shares a user-curated summary of interests with profiles in the user's Meta Account, rather than the full conversation, and offers edit/remove/disconnect controls. It is a built-in Meta feature, not an API for third-party connectors. The announcement says ad personalization from Interests will start no earlier than March 31, 2027.

The November 2, 2026 security update reported 630+ bounty submissions, 64 valid findings, and approximately $1.2 million in awards. Publicly discussed historical finding classes are recorded at a high level in `plan/muse-architecture-review.md`; they are used only as defensive regression themes.

The supported connection from Meta Muse to Super Collective is the Personal Agent Protocol (Poppy) 1.0. This is distinct from the optional Meta Muse Realtime Voice relay described above.

The source survey and draft design are recorded in:

- `plan/survey.md`
- `plan/design.md`
- `plan/muse-architecture-review.md`
- `plan/muse-redteam-matrix.md`

The draft proposes:
- MCP Streamable HTTP for read-only project/security status and evidence.
- OpenAPI 3.1 for authenticated, approval-gated operations.
- Direct OAuth sign-in with PKCE and least-privilege scopes.
- Separate scopes for project reads, Red Team reads/runs, BIG5 messaging, and SentinelX host status.
- No raw unrestricted shell, credential reads, privilege escalation, or machine-setting writes.

Poppy endpoints, OAuth, and Session verification are not implemented yet. The design is awaiting the project owner's approval, and the actual public HTTPS hostname must be supplied by the runtime APP_URL or a project-owned domain before publication and validator testing.


## 10. Local Reasoning and Antigravity Remote BIG5

Project Blackout / Muse Hybrid now includes authenticated local Ollama streaming, a dedicated local BIG5 Ollama worker, and an Antigravity Remote Agent BIG5 integration. The Remote Agent worker runs Ollama in its own Google-managed Linux environment and exchanges task offers, leases, progress and signed results through five fixed MCP tools. Setup, credential, resource, and deployment gates are documented in [docs/ANTIGRAVITY-REMOTE-BIG5.md](docs/ANTIGRAVITY-REMOTE-BIG5.md). The local Ollama API and worker setup are documented in [docs/LOCAL-REASONING-ROUTER.md](docs/LOCAL-REASONING-ROUTER.md).

The Antigravity Remote MCP requires a real deployed HTTPS `APP_URL` before enrollment can publish a reachable endpoint. The host `q` has not been deployed or tested from this branch while SentinelX/Desktop Commander report it offline. CI tests the code and fixtures; it does not provision an Antigravity Remote Agent environment or prove a live model pull.


### Defensive Muse red-team plan

Public Muse security research has been translated into controlled regression themes for our own BIG5/MCP application. See [docs/MUSE-DEFENSIVE-REDTEAM-PLAN.md](docs/MUSE-DEFENSIVE-REDTEAM-PLAN.md). The plan covers identity/proxy trust, scoped MCP authorization, replay/idempotency, prompt injection, credential isolation, egress validation, dependency/CVE triage, and usage-accounting integrity. It excludes quota evasion and unauthorized testing of Meta production systems.
