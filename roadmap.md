# Strategic Engineering & Product Architecture Roadmap

This document serves as the authoritative technical roadmap and milestone execution matrix for the unified platform architecture.

---

## Executive Summary & Delivery Metrics

- **Current Architecture Phase**: Phase 2 — Scalable Core & Distributed Services
- **Target Cycle**: 2026 Q1 – Q4
- **Overall Completion Rate**: 64% (16 of 25 Core Milestones Delivered)
- **Primary Pillars**: Core Runtime Engine, Security & Identity, Cloud Infrastructure, Real-Time Data Pipeline, Developer Platform & SDKs

---

## Phase 1: Core Foundation & Secure Pipeline (Delivered)

### 1.1 Cryptographic Identity & Auth Mesh
- **ID**: `AUTH-01`
- **Target Quarter**: 2026 Q1
- **Status**: Completed
- **Priority**: Critical
- **Lead Owner**: SecOps Team
- **Completion**: 100%
- **Scope & Specifications**:
  - Mutual TLS (mTLS) termination with automated certificate rotation via HashiCorp Vault.
  - Zero-Trust session validation with JWT ES512 asymmetric signature verification.
  - Granular RBAC and ABAC access control policies with real-time revocation cascades.
- **Verification Deliverables**:
  - [x] Automated token revocation integration tests under high-concurrency simulation.
  - [x] SOC 2 Type II controls documentation and key ceremony sign-off.
  - [x] Client session invalidation webhooks across multi-region edge caches.

### 1.2 Unified Data Access Layer & Relational Schemas
- **ID**: `DATA-01`
- **Target Quarter**: 2026 Q1
- **Status**: Completed
- **Priority**: Critical
- **Lead Owner**: Data Platform
- **Completion**: 100%
- **Scope & Specifications**:
  - Strongly typed relational database abstraction with PostgreSQL 16 and read-replica routing.
  - Connection pooling with PgBouncer utilizing transaction pooling mode to sustain 10,000 concurrent client sessions.
  - Automated schema migration runner with zero-downtime blue/green deployment strategy.
- **Verification Deliverables**:
  - [x] Sub-5ms p95 query latency across all primary read indices.
  - [x] Failover test demonstrating replica promotion in under 8 seconds.
  - [x] Automated backward-compatibility validation in continuous integration pipeline.

### 1.3 Containerized Edge Proxy & Ingress Gateway
- **ID**: `INFRA-01`
- **Target Quarter**: 2026 Q1
- **Status**: Completed
- **Priority**: High
- **Lead Owner**: Cloud Infrastructure
- **Completion**: 100%
- **Scope & Specifications**:
  - Envoy-based gateway with distributed rate limiting (sliding window token bucket algorithm).
  - Web Application Firewall (WAF) rule sets protecting against OWASP Top 10 vulnerabilities.
  - Dynamic HTTP/2 and HTTP/3 multiplexing with Brotli compression pipelines.
- **Verification Deliverables**:
  - [x] Ingress benchmark: 45,000 req/sec at 1.2ms added latency.
  - [x] Distributed DDoS mitigation drill executed with 50Gbps synthetic load.
  - [x] Automated Canary ingress routing supporting weighted traffic shifting.

---

## Phase 2: Distributed Processing & High-Throughput Pipelines (In Progress)

### 2.1 Event-Driven Kafka Streaming Architecture
- **ID**: `STREAM-02`
- **Target Quarter**: 2026 Q2
- **Status**: In Progress
- **Priority**: Critical
- **Lead Owner**: Distributed Systems
- **Completion**: 85%
- **Scope & Specifications**:
  - 3-cluster Apache Kafka deployment partitioned by tenant ID with replication factor 3.
  - Avro schema registry integration enforcing strict backward and forward schema compatibility.
  - Idempotent producer configurations with exactly-once processing semantics (EOS).
- **Verification Deliverables**:
  - [x] Cluster stress test exceeding 120,000 events/second with zero dropped messages.
  - [x] Schema evolution CI checks rejecting breaking field deletions.
  - [ ] Dead-letter queue automated replay UI and operator triage controls.

### 2.2 Low-Latency Distributed Cache Tier
- **ID**: `CACHE-02`
- **Target Quarter**: 2026 Q2
- **Status**: In Progress
- **Priority**: High
- **Lead Owner**: Core Platform
- **Completion**: 75%
- **Scope & Specifications**:
  - Distributed Redis Cluster deployment with cross-datacenter asynchronous replication.
  - Consistent hashing ring for deterministic key distribution and minimal redistribution on node scaling.
  - Cache stampede prevention using probabilistic early expiration (XFetch algorithm).
- **Verification Deliverables**:
  - [x] Cache hit ratio benchmark exceeding 96.4% on warm traffic patterns.
  - [x] Cluster rebalancing benchmark demonstrating zero dropped keys during node addition.
  - [ ] Adaptive TTL calculation based on downstream mutation frequency.

### 2.3 Real-Time WebSocket Notification Bus
- **ID**: `SYNC-02`
- **Target Quarter**: 2026 Q2
- **Status**: In Review
- **Priority**: High
- **Lead Owner**: Frontend Platform
- **Completion**: 90%
- **Scope & Specifications**:
  - Epoll-based WebSocket gateway handling 250,000 concurrent persistent socket connections.
  - Binary framing protocol utilizing Protocol Buffers for 68% payload size reduction compared to JSON.
  - Heartbeat ping/pong telemetry with exponential backoff automatic reconnect.
- **Verification Deliverables**:
  - [x] Socket load test across 10 edge pods with 25k connections each.
  - [x] Protocol buffer serialization benchmarks showing <0.4ms overhead.
  - [ ] Edge connection failover validation during rolling deployment.

---

## Phase 3: Analytics Engine & Distributed Observability (Planned)

### 3.1 Distributed Tracing & OpenTelemetry Fabric
- **ID**: `OBS-03`
- **Target Quarter**: 2026 Q3
- **Status**: Planned
- **Priority**: High
- **Lead Owner**: SRE & Reliability
- **Completion**: 40%
- **Scope & Specifications**:
  - W3C Trace Context propagation across all synchronous HTTP and asynchronous messaging hops.
  - High-cardinality metrics pipeline leveraging VictoriaMetrics and OpenTelemetry Collector daemons.
  - Tail-based sampling strategy capturing 100% of errors and 1% of nominal traces.
- **Verification Deliverables**:
  - [x] OpenTelemetry SDK injection across all Node.js and Go microservices.
  - [ ] Trace latency overhead validation (<1% CPU consumption increase).
  - [ ] Automated alerting on distributed bottleneck span regressions.

### 3.2 Real-Time Analytical OLAP Warehouse Integration
- **ID**: `ANALYTICS-03`
- **Target Quarter**: 2026 Q3
- **Status**: Planned
- **Priority**: Medium
- **Lead Owner**: Data Platform
- **Completion**: 25%
- **Scope & Specifications**:
  - ClickHouse analytical storage engine fed via Kafka Changestream connectors.
  - Columnar compression optimized for aggregations over multi-billion row event tables.
  - Materialized views computing real-time hourly and daily rollups for user-facing dashboards.
- **Verification Deliverables**:
  - [ ] P90 aggregation queries across 500 million records resolving in under 120ms.
  - [ ] Kafka-to-ClickHouse ingestion lag bounded at under 1.5 seconds.
  - [ ] Automated disk tiering policy transitioning historical partitions to cold S3 storage.

### 3.3 Automated Rollback & Anomaly Sentinel
- **ID**: `SENTINEL-03`
- **Target Quarter**: 2026 Q3
- **Status**: Planned
- **Priority**: Critical
- **Lead Owner**: Reliability Engineering
- **Completion**: 30%
- **Scope & Specifications**:
  - Statistical anomaly detection on p99 error rates and latency deviation during canary releases.
  - Automated Kubernetes deployment rollback triggers firing without human intervention on breach.
  - Post-mortem artifact bundle generation containing snapshot logs, traces, and memory dumps.
- **Verification Deliverables**:
  - [ ] Synthetic fault injection drills validating automated rollback within 45 seconds of canary degradation.
  - [ ] False-positive rate tuning to below 1.5% under volatile production traffic spikes.

---

## Phase 4: Enterprise Integrations & Global Mesh (Backlog)

### 4.1 Multi-Region Active-Active Replication
- **ID**: `GEO-04`
- **Target Quarter**: 2026 Q4
- **Status**: Backlog
- **Priority**: Critical
- **Lead Owner**: Cloud Architecture
- **Completion**: 10%
- **Scope & Specifications**:
  - Multi-region database synchronization with conflict-free replicated data types (CRDTs).
  - Geo-DNS Anycast routing directing users to nearest latency point-of-presence.
  - Cross-region egress traffic optimization through VPC peering and wire-guard encryption.
- **Verification Deliverables**:
  - [ ] Transatlantic failover testing maintaining transactional consistency.
  - [ ] RPO = 0 and RTO < 30 seconds across secondary region hot standby.

### 4.2 Developer SDK & Open API 3.1 Spec Generator
- **ID**: `SDK-04`
- **Target Quarter**: 2026 Q4
- **Status**: Backlog
- **Priority**: Medium
- **Lead Owner**: Developer Experience
- **Completion**: 15%
- **Scope & Specifications**:
  - Automatic code generation for TypeScript, Python, and Go SDKs directly from OpenAPI 3.1 specs.
  - Interactive API playground with simulated sandbox credentials and request inspection.
  - Webhook delivery infrastructure with HMAC SHA-256 signature verification and automatic retry policies.
- **Verification Deliverables**:
  - [ ] Automated SDK generation workflow running on every semantic version tag.
  - [ ] Webhook delivery test verifying exponential backoff over 72-hour network partition.

### 4.3 Fine-Grained Audit Log & Tamper-Evident Ledger
- **ID**: `AUDIT-04`
- **Target Quarter**: 2026 Q4
- **Status**: Backlog
- **Priority**: High
- **Lead Owner**: SecOps Team
- **Completion**: 0%
- **Scope & Specifications**:
  - Immutable audit trail backed by cryptographic Merkle tree hashing.
  - SIEM integration streaming security events to Splunk, Datadog, and AWS CloudWatch in CEF format.
  - Self-service compliance export delivering cryptographically verifiable audit reports.
- **Verification Deliverables**:
  - [ ] Merkle root verification test detecting single-byte record tampering.
  - [ ] SOC 2 / HIPAA compliance auditor sign-off.

---

## Current Integration Addendum — Muse Hybrid / Android Red-Team

**Delivery branch:** `feat/muse-android-frida-hybrid`  
**Review:** Draft PR #1  
**Target:** Super Collective / Project Blackout Red Team tab  
**State:** Implemented in branch; CI verified on the integration snapshot; local deployment and device runtime verification pending.

### Delivered on the branch

- Server-side Meta Muse Realtime Voice relay using the official Realtime Voice handshake and server-only `MODEL_API_KEY`.
- Delegation of project reasoning to the existing server-side Gemini provider adapter; no new Gemini credential route is introduced.
- One-time authenticated voice tickets, event-envelope validation, limited browser event forwarding, delegation queueing, provider-key redaction, and connection cleanup.
- Custom voice-reactive UI avatar; this is an original interface, not a clone or export of Meta's proprietary consumer avatar assets.
- BIG5 zero-model-token agent mailbox using existing Ed25519 signatures, tenant binding, sequence and replay protection, and durable message storage.
- Filter Intelligence blocker challenge ledger with evidence retention, false-positive candidates, technical recovery paths, synthetic regression paths, and explicit preservation of authorization and safety boundaries.
- Loopback-only ADB/Frida sidecar with app allowlisting, protected-package exclusions, private operator token, fixed metadata-only observer, stop controls, and policy tests.
- CI validation for TypeScript, project tests, blocker challenge tests, Python bridge policy tests, JavaScript observer syntax, and shell script syntax.

### Remaining integration gates

- **Google AI Studio Preview emulator:** cloud/browser preview has no documented local ADB endpoint for third-party Frida clients. Export an owned app and run it on a local emulator with `frida-server` until Google exposes a supported instrumentation channel.
- **Frida Gadget:** the current sidecar uses `frida -D` against a device with `frida-server`; Gadget remote-socket transport is not implemented.
- **SentinelX:** the MCP connector uses its own OAuth account authorization and per-host allowlist. The existing enrolled Linux Mint host `q` was offline during this build; no local host commands or deployments are claimed. Direct SentinelX OAuth inside the Super Collective application remains a separate integration task.
- **ChatGPT provider:** the consumer ChatGPT session is not an application API. This application uses its existing Gemini server-side integration for delegated reasoning; local BIG5 messages consume zero model tokens, while hosted inference remains metered.
- **Muse avatar parity:** the public Realtime Voice API exposes speech, voice selection, and delegation, not a documented export interface for Meta's full proprietary animated-avatar runtime. The branch provides a custom voice-reactive avatar instead.
- **Local shell design:** `slaggot-shell.html` has not been inspected because the Linux Mint host is offline and the local file was not attached.

### Verification policy

The branch is not marked deployed until the local Linux Mint host, SentinelX host, application process, and intended Android test target are reachable and their live state is captured. CI success verifies source-level checks only; it does not claim a live Meta voice session, local Frida attachment, or Android cloud-emulator instrumentation.

---

## Meta Muse Poppy Connector — Design Draft

**Target:** Meta Muse personal agent at `https://muse.ai`  
**Protocol:** Personal Agent Protocol (Poppy) 1.0  
**Status:** Source survey and architecture review complete; draft awaiting owner approval. No Poppy runtime endpoints have been implemented or deployed.

### Research and design artifacts

- `plan/survey.md` — current auth, API, domain, and MCP survey.
- `plan/design.md` — draft Poppy architecture, scopes, milestones, and approval policy.
- `plan/muse-architecture-review.md` — Meta's publicly described VM, Sentinel, credential, and browser trust boundaries.
- `plan/muse-redteam-matrix.md` — non-destructive, authorization-gated security assessment matrix.
- `plan/feedback.md` — Poppy specification/kit feedback log.

### Proposed build

1. Foundation: publish Poppy discovery and protected-resource metadata using the real runtime APP_URL; implement Poppy client/delegation and Session verification, signed-out Session support, and replay protection.
2. Interfaces: read-only MCP Streamable HTTP; OpenAPI 3.1 for scoped, authenticated actions; Operations v3 for exact-term approval and idempotency.
3. Sign-in: Direct OAuth with PKCE, private_key_jwt, resource-bound bearer tokens, consent, refresh rotation, revocation, and connected-agent management.
4. Meta review: provide business/terms/privacy/support details, a dedicated test account, and end-to-end test evidence through platform.muse.ai.

### Scope protections

- Distinct read and write scopes. Red Team runs and BIG5 messages are writes and require explicit approval.
- SentinelX remains the separate authority for all host operations.
- No unrestricted shell, credential read, privilege escalation, CPU/BIOS/GRUB/MSR/thermal/frequency/power writes, or cross-tenant actions.
- Host commands remain disabled while the enrolled Linux host is offline.
- AI Studio Preview is not treated as a local ADB/Frida target.
- The native Muse avatar and private consumer-app VM are not cloned or accessed; integration uses Poppy and documented Meta APIs.

### Open deployment gate

The source does not contain the actual public APP_URL/domain. The draft design uses a non-deployable marker until the owner confirms the staging hostname. The official Poppy validator's live survey and milestone checks must then run against staging before any Meta submission.



### Muse Code local Android/Frida MCP

- Added `tools/muse_code_android_mcp.py`, a stdio MCP server for Meta's Muse Code CLI.
- Exposes twelve fixed tools: seven Android/Frida functions and five BIG5 RPC functions, including a signed correlated reply path for accepted/completed/failed task states. The chat bridge uses a dedicated server-side Ed25519 identity and external-agent token scoped to muse-code:read and muse-code:send.
- BIG5 task replies carry the original message ID and correlation ID. The accepted → completed/failed sequence is idempotent and enforced server-side; received content remains untrusted and cannot authorize tool execution.
- The terminal outcome uses one shared database-unique idempotency key for both `completed` and `failed`, preventing concurrent conflicting terminal results. Expired requests cannot be accepted; tasks accepted before expiry may still finish.
- Uses only the local loopback sidecar and private operator-token file; no arbitrary shell or arbitrary Frida script is exposed. Observer logs are capped at 16 KiB and redact bearer tokens, JWT-like values, and email addresses.
- The observer start tool is side-effectful and requires Muse Code's normal approval. Keep Muse Code's OS sandbox enabled and use `--approval-mode untrusted` plus `--sandbox-network proxy-only` for security tasks.
- CI compiles and tests the sidecar and Muse Code MCP adapter. The BIG5 message transport records llmTokensUsed=0; the separate API credential is not an LLM token.
- This path targets Muse Code, not the consumer Muse app. AI Studio Preview remains a cloud emulator without a verified local ADB route.

### Current Meta Muse research updates — 2026-12-20

- Meta's December 18 Interests connector announcement describes sharing a user-curated interests summary with other Meta profiles, rather than sharing the full conversation. It is a built-in Meta connector and not a third-party API surface. Meta says ad personalization from Interests will begin no earlier than March 31, 2027.
- Meta's November 2 security update reports 630+ bounty submissions, 64 valid findings, and approximately USD 1.2 million in payouts. Historical finding classes are captured at a high level in `plan/muse-architecture-review.md`.
- The Muse Supplemental Terms of Service effective November 17, 2026 restrict reverse engineering, decompiling, and disassembling Muse (including outputs), subject to the applicable-law exception. This project uses public disclosures and supported Poppy interfaces and excludes private binary/app/VM reverse engineering.
- The bug-bounty portal was not accessible to the research client, and the exact current Muse/AI Studio Preview target scope and permitted methods remain unverified. No Meta-target testing has been run.


---

## Antigravity Remote + BIG5 + Ollama integration addendum — 2026-12-21

**Delivery branch:** `feat/muse-android-frida-hybrid`  
**Review:** Draft PR #1  
**Status:** Source implementation and CI checks delivered; public HTTPS deployment and live Antigravity Remote Agent execution remain pending.

### Delivered on the branch

- Local Ollama adapter now discovers installed models through `/api/tags` and supports genuine token streaming through `/api/chat`.
- Authenticated direct local SSE endpoint and UI with model selector, conversation context, cancellation, status, usage and local avatar states.
- Dedicated local BIG5 worker lifecycle: same-tenant agent enrollment, local process launch/health, bounded `run-local-reasoning` task, expiry checks, fenced lease renewal, artifact hash, signed `RESULT_SUBMIT`, signature/correlation verification, and acknowledgement.
- Separate Antigravity Remote identity `agent:antigravity-remote` with scoped capabilities `antigravity:big5:read`, `accept`, `progress`, and `result`. Operator enrollment rotates the one-time seven-day token and the server retains the Ed25519 signing key.
- HTTPS Streamable HTTP MCP endpoint `/mcp/antigravity` with five fixed tools: task inbox, task accept, progress, result submission, and task status. No shell, SSH, arbitrary path, filesystem, or machine-control tools are exposed.
- Antigravity Remote Agent setup script with total/available RAM and disk checks, Ollama install, and local model pull. `.agents/environment.json` launches setup and the polling worker on a new Remote Agent conversation.
- Python worker consumes BIG5 task offers, reads bounded non-secret repository context, runs local Ollama inference, renews the lease during generation, persists result state with restrictive permissions, and returns signed results through the remote MCP endpoint.
- UI can enroll/revoke the remote token, copy the environment configuration, queue a Remote Agent task, and display verified BIG5 progress/results.

### Cost and machine boundaries

- BIG5 signing, persistence, queue transport, lease handling and acknowledgement are deterministic operations; these are not model inference calls and carry `llmTokensUsed: 0`.
- Ollama inference executes locally inside the Antigravity Remote Agent workspace. The worker script itself does not call Gemini or Muse model APIs.
- Antigravity's managed workspace, storage, bandwidth, platform quota and any separate hosted model interaction remain subject to its own account plan/limits; this does not provide unlimited hosted reasoning.
- The Remote Agent workspace is distinct from the AI Studio Preview Android emulator and distinct from the user's Linux Mint machine.
- The user laptop host `q` was offline through SentinelX/Desktop Commander during this work. Local installation and deployment on `q` are not claimed.

### Remaining live gates

1. Deploy Super Collective to a real publicly reachable HTTPS host and set its runtime `APP_URL`. The source repository currently provides only an illustrative Cloud Run URL and a placeholder `.env.example` value.
2. In the Project Blackout / Muse Hybrid panel, enroll the Antigravity remote worker and add the returned environment values (or a host-scoped Antigravity Network Secret) to the Antigravity Project Settings.
3. Attach this branch to the Antigravity project and start a new Remote Agent conversation. A fresh conversation can require repeating the Ollama/model install because environment persistence is not assumed.
4. Capture one live task with a verified BIG5 result message ID before calling the remote integration operational.

Verification: GitHub Actions run [50711502121](https://github.com/ibescraping/CollectiveSuper/actions/runs/50711502121) passed on commit `47e638658408efe6d62f5bda1f4146b5c1fb201f`, covering TypeScript, all project suites, local Ollama and Antigravity MCP tests, Python worker tests, shell/JS syntax and production build. Later lease-heartbeat and documentation commits require a fresh CI run against the final branch head before the final delivery claim.


## Muse-informed defensive red-team research — 2026-12-21

Added `docs/MUSE-DEFENSIVE-REDTEAM-PLAN.md` from current public Muse security research. This maps high-level public finding classes to controlled tests of our own app: proxy/auth trust, MCP scope enforcement, token lifecycle, BIG5 replay and lease fencing, hostile tool output, OTP redaction, deep-link validation, egress/SSRF policy, credential boundaries, SBOM/CVE triage, and quota-accounting integrity.

The plan explicitly excludes attempts to evade Muse usage limits, obtain unauthorized compute, or test Meta production assets outside the exact live bounty scope. The latest public NebuSec case study says its reported exploits had been patched by publication; it is not evidence of an active unlimited-usage path. The current Meta bounty scope page was inaccessible during research, so scope and allowed techniques must be confirmed manually before any Meta-targeted test.

Local Ollama, BIG5 and Antigravity Remote remain the legitimate paths for reducing hosted-model usage. The plan is a defensive research document; its new documentation commit requires its own CI result.


## Cloud Run container and persistence release gate — 2026-12-21

**CONTAINER-01 — production image and runtime parity**
- [x] Add a multi-stage Dockerfile with pinned Bun 1.5.0 and Node.js 22.24.0 runtime versions.
- [x] Install the runtime tools required by the server and sandbox tasks: Bash, Git, Python 3, curl, unzip, and CA certificates.
- [x] Exclude host state, local environment files, node_modules, and host build output from the image context.
- [x] Pin the CI Bun version to the same version used by the image.
- [x] Build and boot the production image in CI; validate HTTP readiness, SQLite compatibility, and runtime executables.
- Status: PASS. GitHub Actions run [50740187419](https://github.com/ibescraping/CollectiveSuper/actions/runs/50740187419) on commit `a5c6052811d1acc012d9446a7044f1f5fa5fde41` passed the full project suite, Docker image build, and production-container boot smoke test.

**PERSIST-01 — durable shared control-plane state**
- [ ] Replace instance-local SQLite WAL state with a shared transactional database and tested migration path.
- [ ] Move artifacts and worktree outputs to durable object/storage services.
- [ ] Move private-key wrapping and identity recovery to a stable managed key service.
- [ ] Verify replay state, token revocation, task leases, and provider usage accounting across concurrent replicas.
- [ ] Verify recovery after process restart, instance replacement, and revision rollback.
- Status: BLOCKED for production. Current state is under `.data/sef` and is instance-local/ephemeral on Cloud Run.

**DEPLOY-01 — safe disposable evaluation deployment**
- [x] Select the dedicated service account that receives Secret Manager access grants.
- [x] Tag images with the current Git commit rather than the mutable `latest` tag.
- [x] Add an explicit deployment opt-in and force one Cloud Run instance for disposable evaluation.
- [x] Support optional server-only `MODEL_API_KEY` and stable `SEF_KEY_ENCRYPTION_SECRET` Secret Manager references.
- [ ] Confirm the actual GCP project, service account, secret IDs, region, and public staging URL.
- Status: script and documentation hardened; no cloud deployment performed.

**Release policy:** a successful Docker build proves packaging and boot compatibility. It does not prove durable state, live service readiness, remote agent connectivity, or production deployment safety. Keep PR #1 in draft until PERSIST-01 and post-deployment verification are complete.


### Runtime enforcement for PERSIST-01

- [x] Add a startup policy check that detects Cloud Run through the platform-provided `K_SERVICE` environment variable.
- [x] Refuse production startup on Cloud Run unless `SEF_ALLOW_EPHEMERAL_STATE=true` is explicitly supplied.
- [x] Only the disposable evaluation deployment helper supplies that runtime opt-in; the Knative manifest omits it.
- [x] Add regression coverage for local development, production outside Cloud Run, blocked Cloud Run production startup, invalid opt-in, and explicit disposable opt-in.
- Status: PASS on commit `a5c6052811d1acc012d9446a7044f1f5fa5fde41`, CI run `50740187419`. This gate does not substitute for PERSIST-01 durable-state migration.


### Container verification evidence

- GitHub Actions [50740187419](https://github.com/ibescraping/CollectiveSuper/actions/runs/50740187419) completed successfully on `a5c6052811d1acc012d9446a7044f1f5fa5fde41`.
- The run passed dependency installation, Python/observer/shell validation, the default deployment-guard check, TypeScript and full test suites, production image build, and live container HTTP/toolchain smoke checks.
- This is CI evidence for the image and startup contract only. No Google Cloud project, service, public URL, Secret Manager grant, or production deployment was changed or claimed.


## Worker credential boundary — 2026-12-21

**CRED-01 — subprocess credential isolation**
- [x] Replace sandbox child environment denylist with a validated allowlist of runtime metadata.
- [x] Fix both agent worker task subprocesses so run-node-check and run-tsc-check receive the sanitized environment explicitly.
- [x] Block provider credentials, worker bearer tokens, session/operator secrets, database URLs, proxy credentials, cloud credential file paths, SSH agent sockets, package-manager auth, shell startup hooks, runtime injection variables, and arbitrary application settings.
- [x] Add default-suite tests for accepted metadata, fixed defaults, blocked secret names, and unsafe value rejection.
- Status: implementation committed; final CI run pending.


## Google credential privilege audit — 2026-12-21

- Native platform baseline refreshed from current Google AI Studio Build Mode docs, Antigravity BYOK/plan docs, and Cloud Run quotas. The tool distinguishes AI Studio web/Android previews from a Cloud Run deployment and Antigravity cloud-agent quotas from local Gemini API-key inference.

**Feature:** Machines & Terminal → Google Key Audit  
**State:** Implemented as a read-only, operator-authenticated workbench.

- Compares one standard Gemini control key with up to five candidate keys.
- Probes only the fixed Gemini models.list endpoint using x-goog-api-key; one request per credential, sequentially, without inference generation or retries.
- Optionally inspects API key metadata using the application runtime's separate authenticated gcloud identity and a supplied project ID + key resource ID.
- Confirms authorization-key status only when Google metadata returns serviceAccountEmail; key string prefixes are not used as evidence.
- Optionally reads direct project IAM role bindings for a bound service account, highlighting sensitive role names. Inherited folder/organization grants and resource-level bindings remain outside the report.
- No API key string is persisted, logged, placed in a URL, passed to gcloud, or included in the report. The endpoint is operator-authenticated, has a 32 KiB route-local body parser, and clears request references after processing.
- No generateContent request, container creation, Cloud Run Admin API call, API key mutation, IAM mutation, or quota-avoidance behavior is implemented.
- The UI includes the current AI Studio Build Mode, Antigravity Individual plan and Cloud Run quota baseline with official source links.
- Test suite: test/google-credential-audit.ts; included in npm test.

**Interpretation:** Google authorization keys are service-account-bound bearer credentials for supported APIs. The currently documented authorization-key services are Gemini API and Vertex AI. A bound service account with broad direct project roles is an important credential-risk finding, but this tool does not claim the key can use Cloud Run resource-management APIs or create unlimited preview containers. A model catalogue result does not prove paid-tier generation or a specific quota; a paid/billable inference probe is intentionally excluded.
