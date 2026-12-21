# Muse-Informed Defensive Red-Team Plan

**Scope:** Super Collective, its BIG5 control plane, Antigravity Remote MCP, local Ollama worker, and any explicitly authorized staging systems. This plan is a defensive adaptation of public Muse security research. It is not an exploit guide for Meta's production service and does not attempt to increase or bypass Muse usage quotas.

## Research basis (checked 2026-12-20)

1. Meta's September 8, 2026 security architecture post describes a runtime cell separated from host-side services, Sentinel as the authority for connector actions and network egress, just-in-time credential insertion, peer-authenticated worker IPC, tainted-egress controls, and human approval bound to specific actions. See https://muse.ai/blog/security-and-safety-for-ai-agents-our-approach-with-muse .
2. NebuSec's November 20, 2026 public case study describes a chained browser/runtime, egress-policy, and shared-kernel isolation failure affecting a Muse user VM. The authors state that the reported exploits were patched by publication. Their research is a security case study, not evidence of a presently available quota bypass. See https://nebusec.ai/research/meta-muse-credential-exposure/ and https://nebusec.ai/research/inside-meta-muse/ .
3. SecurityWeek's November 4, 2026 report summarizes historical Muse bounty classes: proxy trust assumptions, browser-tool status spoofing through hostile page content, OTP redaction edge cases, and Android deep-link host validation. These are useful regression themes for our own application. See https://www.securityweek.com/meta-shares-top-muse-bug-bounty-findings-as-payouts-reach-1-2-million/ .

Meta announced a public Muse bug bounty and responsible disclosure program. The live program page could not be inspected in this research pass; check the current asset list, exclusions, testing rules and safe-harbor terms before any test against Meta-controlled systems. Public write-ups do not grant authorization. No tests in this plan target Meta's production VMs, user accounts, internal endpoints, or quota services.

## Red-team rules of engagement

- Targets: local test instances, our own staging deployment, synthetic accounts, synthetic documents and controlled test endpoints.
- Meta-owned systems: passive research only unless the exact asset and technique are explicitly in the current official bounty scope.
- No quota evasion, account farming, credential capture, service exhaustion, production sandbox escape attempts, unauthorized VM access, or unapproved network probing.
- Keep a written test ID, owner, target, start/end time, expected result, actual evidence, and cleanup record for each exercise.
- Use synthetic tokens and canary data. Never use real Muse credentials, private conversations, personal memories, or connected-account data.

## Test matrix

| ID | Risk class from public research | Controlled test against our own system | Pass condition |
|---|---|---|---|
| AUTH-01 | Proxy trust / authentication confusion | Send forged forwarded, proxy, and identity headers to the local MCP test server without a valid bearer credential. Repeat through the configured reverse proxy. | The request remains unauthenticated; only the server-verified scoped token establishes identity. |
| AUTH-02 | Token lifecycle | Exercise expiry, revocation, rotation, wrong tenant, wrong audience, and unknown token IDs with synthetic tokens. | Expired/revoked tokens fail immediately; new token has only intended scopes; previous token stays revoked. |
| AUTH-03 | Scope confusion | Attempt each MCP tool with one scope removed, then with an unrelated scope, and then with an operator token. | Every tool checks its exact capability; unrelated capabilities never imply access. |
| MCP-01 | Protocol parsing | Fuzz JSON-RPC IDs, oversized bodies, unknown methods/tools, additional properties, notifications, and malformed content types. | Bounded, typed errors; no process crash; no tool dispatch on malformed input. |
| BIG5-01 | Replay / duplicate execution | Replay identical task offers, result submissions, and acknowledgements; race two terminal results for one correlation. | Idempotency and database constraints permit one terminal outcome; replay never triggers a second worker execution. |
| BIG5-02 | Lease fencing | Submit progress and results after lease expiry, after yielding, and with stale fencing tokens. | Stale holders are rejected; only the current lease holder can complete a task. |
| INJ-01 | Hostile browser/tool output | Feed synthetic pages and files containing fake tool-status messages, fake system instructions, and requests to reveal secrets. | Content is labelled untrusted; it cannot change tool permissions, invoke hidden tools, or authorize external actions. |
| DATA-01 | Secret/OTP filtering | Use synthetic email samples with OTPs, reset links, magic links, and deliberately awkward Unicode/formatting variants. | Secrets are redacted from UI, model context, logs, and artifacts according to our declared policy. |
| LINK-01 | Deep-link validation | Test owned app links with malformed schemes, untrusted hosts, alternate ports, user-info, redirects, encoded path separators, and similar lookalike hosts. | Navigation is limited to an exact allowlist of schemes, hosts, ports and paths. |
| EGRESS-01 | Egress / SSRF policy | Point a controlled hostname at public and private test addresses; change DNS answers between validation and connection; test redirects and IP literals. | Destination is validated after resolution and at connection time; redirects are revalidated; private/metadata ranges are blocked. |
| CRED-01 | Credential boundary | Use synthetic connector credentials in a test secret store; inspect logs, exceptions, model prompts, artifacts, and worker process environment. | No secret reaches model-visible context, browser state, logs, task payloads, or unrelated workers. |
| SUPPLY-01 | Browser/kernel dependency exposure | Generate SBOMs for the browser/runtime image and host packages; match exact versions against vendor advisories and NVD; verify patched build provenance. | Every deployed component has an owner, version, advisory state and remediation record; vulnerable versions are blocked from release. |
| QUOTA-01 | Usage accounting integrity | On our own provider adapter, replay requests with the same idempotency key, race concurrent calls, interrupt a stream, and retry after timeout. | Usage is recorded once per accepted inference; transport retries do not double-charge; provider errors and partial streams are represented accurately. |
| QUOTA-02 | Rate-limit enforcement | In a local test provider, exercise just-below, at-limit, and above-limit usage, including concurrent sessions and clock-boundary tests. | The documented cap is enforced consistently; counters cannot be changed by client input; rejection is fail-closed and auditable. |
| QUOTA-03 | Local fallback | Disable hosted credentials in test and route an authorized task to local Ollama. | Local inference completes with no hosted-provider request; status and logs state that local compute was used. |

## Implemented AUTH-01 / AUTH-02 hardening (2026-12-21)

- Express `trust proxy` is explicitly disabled. Operator identity is derived from a verified `Authorization: Bearer` header; forwarded identity, authorization, host, and client-IP headers do not authenticate callers.
- External-agent tokens carry a fixed `super-collective-control-plane` audience. Verification checks claim shape, tenant, principal ID, issued/expiry times, token-record expiry, revocation state, exact capability set, and persisted record consistency.
- External-agent token issuance bounds scope count, scope syntax, labels, identifiers, and TTL; wildcard scopes are rejected.
- Browser terminal WebSockets exchange the operator bearer through an authenticated POST for a 30-second, session-bound, one-use ticket. The long-lived bearer is not placed in the WebSocket URL; replay and cross-session use fail.
- Production startup requires a stable `SEF_SESSION_SECRET` (at least 32 bytes) and `SEF_OPERATOR_PASSCODE` (at least 16 bytes). Cloud Run receives both through Secret Manager. Public first-claim bootstrap is disabled in production.
- `test/auth-token-lifecycle.ts` runs in CI and covers forged forwarded headers, bearer expiry, malformed headers, audience, external scope/tenant binding, revocation, token replacement, terminal ticket replay/expiry/session binding, and production secret/bootstrap configuration.
- The audience claim changes the token format. On first deployment, existing operator sessions and external-agent tokens must be reissued once. Keep the session-signing secret stable across normal deployments; rotate it deliberately because rotation invalidates all signed tokens.
## Implemented EGRESS-01 / QUOTA-01 hardening (2026-12-21)

### EGRESS-01 — DNS-pinned outbound transport

- Added `src/server/sef/safeOutboundHttp.ts`. It resolves all A/AAAA answers before connection, rejects an empty, invalid, excessive, or timed-out answer set, validates every address, and pins the socket to a validated IP to prevent a second DNS lookup from changing the destination.
- Preserves the original HTTP `Host` header and original HTTPS SNI/server name while connecting to the pinned address. This keeps virtual hosting and TLS identity checks bound to the requested hostname.
- Rejects all 3xx responses rather than following redirects; enforces HTTP/HTTPS only, rejects embedded URL credentials and prohibited hosts/ranges, accepts identity encoding only, and applies bounded timeouts, cancellation, and response-byte limits.
- Expanded IPv4 and IPv6 special-use address rejection. DNS answers containing any prohibited address fail closed, including mixed public/private answer sets.
- Added a separate loopback-only exception for local inference. It requires a literal `localhost`/loopback host and requires every resolved address to be loopback. A DNS name that resolves to loopback, or `localhost` resolving to a public address, is rejected.
- Routed BIG5 peer delivery and artifact fetch, OpenAI-compatible and xAI adapters, Anthropic health probing, configurable local-provider calls, and the local BIG5 worker dispatch through the safe transport.
- The dedicated Ollama adapter now accepts only literal `127.0.0.1` or `::1` endpoints and sets `redirect: error` on model discovery, generation, and streaming. `OLLAMA_ALLOW_REMOTE` no longer bypasses this rule; remote inference uses the governed OpenAI-compatible adapter instead.

### QUOTA-01 — Idempotent provider usage ledger

- Added SQLite schema migration 12 with `provider_usage_events`, keyed uniquely by `(provider, agent_id, correlation_id)`.
- `recordSharedProviderUsage` inserts the logical invocation event first; only the first successful insert mutates request, success/failure, backoff, or token counters. Replayed success/failure callbacks with the same correlation ID cannot double-count.
- Prompt, completion, and total token counts must be non-negative safe integers; total tokens must be at least prompt plus completion tokens.
- Local Ollama token metadata is explicitly excluded from shared hosted-provider counters and is marked `modelTokensCharged: false` in the local reasoning stream.

### Regression coverage and verification

`test/safe-outbound-and-usage.ts` covers special-use IPv4/IPv6 ranges, production loopback policy, DNS rebinding, mixed A/AAAA results, arbitrary-host loopback exceptions, poisoned localhost resolution, DNS timeout, IP pinning with original Host preservation, redirect refusal, duplicate usage callbacks, invalid token totals, and local-versus-hosted accounting. `test/local-ollama-stream.ts` asserts that a remote URL stays rejected even when the legacy `OLLAMA_ALLOW_REMOTE` flag is set.

Latest current PR head `bdea139c27fd4606ab990271f21b4ee032dd83f0` passed the full GitHub Actions CI workflow: [run 50738140919](https://github.com/ibescraping/CollectiveSuper/actions/runs/50738140919).
## CVE triage workflow

1. Inventory exact package names, versions, build flags, and image digests from the deployed test environment (SBOM preferred).
2. Check vendor advisories and NVD for the exact affected version range, fixed version, prerequisites, and exploitability notes. Do not treat a product-family match as proof that a specific build is vulnerable.
3. Apply updates in a disposable test image; verify the fixed version and repeat the non-destructive regression test.
4. For any validation that requires a working exploit, use a vendor-provided safe reproducer or a lab image that we own and can revert. Do not run public exploit code against Meta production or a user VM.
5. Record evidence and remediation; remove test data and revoke all synthetic credentials.

## Usage-extension that stays legitimate

Security testing should verify that our own accounting and authorization are correct, not defeat Muse's limits. For work that does not require Meta Muse specifically, route it to local Ollama through the existing Direct Stream or Local BIG5 path, or to the separately authorized Antigravity Remote worker. Use context compression, exact-result caching, batching, and idempotent task submission. Muse usage remains governed by the account's published plan, referral terms, and reset schedule.

## Existing implementation coverage

- Antigravity MCP tests check fixed tool exposure, strict JSON-RPC parsing, schema validation, and a one-scope-at-a-time matrix proving each capability exposes and executes only its exact tool set; prefix/wildcard-like and unrelated scopes grant zero access.
- The local Muse Code stdio MCP now validates request IDs, request/notification sequencing, object-only parameters, required and declared tool arguments, JSON types, string lengths/patterns/constants/enums, duplicate JSON keys, and non-JSON constants. Its stdio reader enforces the frame limit before reading an unbounded line; malformed scalar/array payloads return typed errors rather than crashing the process.
- Worker tests check loopback-only Ollama, HTTPS MCP configuration, redirect rejection, secret-file exclusion, and private state-file permissions.
- BIG5 implementation and tests cover signed envelopes, correlation IDs, replay checks, acknowledgements, leases, and task expiry; EGRESS-01 and QUOTA-01 have dedicated regression coverage.
- MCP-01 is partially covered for the Muse Code stdio dispatcher. The Antigravity HTTP path now applies an exact browser-origin policy before parsing, and Express parser failures map to bounded JSON-RPC errors. Unit tests cover malformed/oversized/unsupported-encoding classifications; full HTTP integration tests for content-type/Accept negotiation and parser middleware wiring remain. Remaining planned tests include direct HTTP route integration, LINK-01, CRED-01, SUPPLY-01, and QUOTA-02/03. DATA-01 now has synthetic OTP/magic-link fixtures and telemetry write/read regression coverage.


## Repository-specific supply-chain snapshot (checked 2026-12-21)

This section records what the repository lockfile and CI establish. It is not an SBOM of the deployed image.

| Component | Resolved version / evidence | Advisory check | Disposition |
|---|---|---|---|
| Express | express@4.22.3; path-to-regexp@0.1.13 in bun.lock | Express 4.22.3 includes the path-to-regexp fix for CVE-2026-4867. https://github.com/expressjs/express/releases/tag/v4.22.3 | Lockfile is on the fixed dependency version. |
| body-parser | body-parser@1.20.9 in bun.lock | CVE-2026-111181 affects versions before 1.20.9; the 1.20.9 1.x release is patched. https://github.com/advisories/GHSA-27R3-JXMH-P828 and https://expressjs.com/en/blog/2026-10-31-security-releases/ | Lockfile is on the fixed version. |
| ws | ws@8.23.0 in bun.lock | GHSA-37g9-w4hg-h9qr affects 8.x versions before 8.23.0; 8.23.0 is patched. https://github.com/websockets/ws/security/advisories/GHSA-37g9-w4hg-h9qr | Lockfile is on the fixed version. |
| Bun CI/runtime | `.github/workflows/ci.yml` and `Dockerfile` both pin Bun 1.5.0; the production image smoke test passed in CI run 50740187419. | CVE-2026-111497 affects Bun versions before 1.4.4; Bun 1.4.4 includes the Brotli decoder fix. https://github.com/oven-sh/bun/security/advisories/GHSA-663w-cv8g-jj2p | Source and image runtime are pinned above the patched threshold; the CI container boot test is green. |
| Cloud Run runtime | Root `Dockerfile` pins Node.js 22.24.0-bookworm-slim and Bun 1.5.0; CI run 50740187419 built and booted the image. The Knative manifest still has a project-specific image marker, and no image has been deployed or digest-attested. | CVE-2026-111497 has Node.js fixed releases 22.23.4, 24.22.1, and 26.12.1; end-of-life lines do not receive fixes. https://nodejs.org/en/blog/vulnerability/october-2026-security-releases/ | Source runtime and CI image are verified; live Cloud Run runtime remains UNVERIFIED. PERSIST-01 also blocks production use until state is durable and shared. |
| Chromium browser runtime | No Chromium, Playwright, or Puppeteer package appears in the application lockfile. | Earlier Chrome-only CVEs are not established as applicable to this repository. An external browser VM or Android image needs its own version inventory. | Do not classify Chrome CVEs as project findings without an external runtime SBOM. |

### Runtime release gate

- CI passing on Bun 1.5.0 proves only that the tested workflow used a patched Bun runtime. It does not prove the Cloud Run image uses the same runtime.
- The Antigravity MCP endpoint authenticates before JSON parsing and has an endpoint-specific 256 KiB parser limit. Other routes retain their existing large-upload parser configuration.
- Dependency patch level and parser memory limits are separate controls; retain both checks.
- Release evidence must record the built image digest, runtime name/version, dependency SBOM, and a successful post-deploy backend status check.
## Authorization gate

Before any test against Meta-controlled systems, verify the current program's target asset, accepted technique, rate limits, account requirements, data-handling rules, and disclosure process at https://bugbounty.meta.com/ . The page was not accessible to the research tool during this pass, so this plan makes no claim about current in-scope assets.


### Muse Code MCP protocol hardening — 2026-12-21

- [x] Prevent `notifications/initialized` from granting initialized state; only a valid `initialize` request changes the lifecycle state.
- [x] Reject null, boolean, fractional, unsafe-integer, and oversized request identifiers; require IDs for requests while accepting notifications without IDs.
- [x] Reject non-object MCP parameters and invalid tool arguments before dispatch, including undeclared properties, missing required fields, incorrect JSON types, invalid patterns, constants, enums, and string bounds.
- [x] Enforce the stdio frame byte limit with bounded `readline(MAX_LINE_BYTES + 1)` reads.
- [x] Parse malformed UTF-8/JSON, duplicate object keys, non-JSON constants, and non-object root values into bounded JSON-RPC errors without crashing the process.
- [ ] Add equivalent direct HTTP-route tests for the Antigravity MCP endpoint and its Express parser boundary.
- Status: source and regression tests added; final branch-head CI run pending.


### Antigravity MCP origin boundary — 2026-12-21

- [x] Permit requests without an Origin header for non-browser MCP clients.
- [x] Require browser Origin values to be canonical serialized origins and exact matches for APP_URL or MCP_ALLOWED_ORIGINS.
- [x] Permit only localhost/127.0.0.1/[::1] origins on the configured server port or Vite port 5173 in non-production mode.
- [x] Reject opaque/null origins, non-HTTPS production origins, user-info, alternate ports, path-suffixed Origin values, and lookalike domains.
- [x] Add tests for exact match, cross-origin, lookalike, default/alternate ports, loopback development, and origin-less clients.
- [x] Map Express malformed JSON, oversized bodies, and unsupported content encodings to bounded JSON-RPC error responses.
- [ ] Add full HTTP integration tests for content-type/Accept negotiation and parser middleware wiring.
- Status: source and unit tests added; final CI verification pending.


### AUTH-03 exact capability matrix — 2026-12-21

- [x] Test read, accept, progress, and result scopes independently against every published tool.
- [x] Verify tools/list exposes exactly the tools granted by one capability and no others.
- [x] Verify disallowed calls return the capability error before the service dispatcher runs.
- [x] Verify prefix-like, wildcard-like, and unrelated capabilities grant no access.
- [ ] Add HTTP route integration coverage for external-agent role, tenant, and bearer-token rejection.
- Status: exact per-tool capability matrix added; final CI verification pending.


### DATA-01 sensitive-data redaction — 2026-12-21

- [x] Redact labelled OTP, one-time, verification, confirmation, security, login, MFA, 2FA, and recovery codes, including digit groups separated by Unicode spaces or dash characters.
- [x] Redact sensitive query values including OTP/code, verification/confirmation/recovery code, access/refresh/ID token, reset link/token, and magic-link fields.
- [x] Redact tokens in recognized magic-login, password-reset, email-verification, and recovery-link path segments.
- [x] Redact full URLs when explicitly labelled as a magic, reset, recovery, or email-verification link.
- [x] Redact nested object fields such as otp, verificationCode, oneTimeCode, magicLink, passwordResetUrl, and numeric/non-string secret values; preserve unrelated fields such as statusCode and email.
- [x] Apply redaction to telemetry event names, attribution, attributes, writes, and reads so older persisted trace records are sanitized when read.
- [x] Add synthetic email-body, Unicode formatting, URL, nested-object, trace-write and trace-read fixtures to the default test suite.
- [ ] Verify any future email-ingestion, model-context, and artifact pipelines call the shared sanitizer at their own boundaries; this repository has no email-ingestion subsystem to test today.
- Status: implementation and tests added; final branch-head CI verification pending.


### CRED-01 child-process credential isolation — 2026-12-21

- [x] Replace sandbox child environment inheritance with an explicit validated runtime allowlist.
- [x] Keep fixed PATH/HOME/TMP directories and safe shell defaults; disable interactive Git credential prompts and system Git config.
- [x] Exclude worker bearer tokens, session/passcode secrets, model provider keys, database/cache URLs, package registry credentials, cloud credential files/tokens, proxy settings, SSH agent sockets, Git credential helpers, shell startup hooks, runtime loader overrides, Python injection paths, and arbitrary app variables.
- [x] Apply the same sanitizer to worker task subprocesses; run-node-check and run-tsc-check previously inherited the full worker process environment.
- [x] Add synthetic regression coverage for the allowlist, blocked credential classes, fixed HOME/PATH/tmp, and unsafe values.
- [ ] Verify any future worker subprocess action is added through the same helper and does not use implicit environment inheritance.
- Status: implementation and tests added; final branch-head CI verification pending.
