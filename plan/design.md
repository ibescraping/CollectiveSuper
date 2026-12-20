# Poppy design: Super Collective

Status: draft — awaiting project-owner decisions.

\x60\x60\x60json poppy-design
{
  "domain": "pending.invalid",
  "milestones": ["foundation", "interfaces", "sign-in"],
  "interfaces": ["openapi", "mcp"],
  "sign_in": ["direct"],
  "extensions": ["operations"]
}
\x60\x60\x60

The pending.invalid domain is a deliberate non-deployable marker. Replace it with the actual HTTPS hostname from APP_URL or a project-owned custom domain before validation or deployment. This design is not approved and Poppy endpoint implementation has not started.

## 1. Scope

| Decision | Recommendation and why | Engineer's decision |
| ----------------------- | ---------------------- | ------------------- |
| Interfaces | OpenAPI 3.1 for authenticated, stateful operations that need approval; MCP Streamable HTTP for read-only status, capability discovery, and report retrieval. No website browser-join or Company Agent conversation in v1. | Awaiting approval |
| Sign-in types | Direct Sign-In using OAuth authorization-code with PKCE. The current operator passcode may be the credential check behind a new consent flow, but the custom HMAC bearer token must not be reused as OAuth. | Awaiting approval |
| Scopes | Separate read scopes from writes; never reuse root * authority. See the proposed mapping below. | Awaiting approval |
| Scopes per sign-in type | Direct Sign-In grants only explicitly selected Poppy scopes. No Device or Mediated Sign-In in v1. | Awaiting approval |
| Which Personal Agents | Validate Poppy client metadata and delegated keys. Start with an allowlist for the exact Meta Muse client metadata URL once Meta identifies it; use the official validator identity only in staging. | Awaiting approval |
| Rate limits | Per client, principal, IP, and tool. Initial proposal: 60 read calls/minute, 5 assessment starts/minute, and 10 OAuth attempts/minute per IP; return Retry-After on 429. Tune from staging. | Awaiting approval |
| Access tokens | Bearer access tokens scoped to this Company's resources for v1; never accept the existing operator HMAC token as a Poppy OAuth access token. Add DPoP only if issuer and resource servers support it correctly. | Awaiting approval |
| Session JWT window | 60 seconds plus small clock skew; verify delegated-key and Session JWT separately, bind method/URL/audience, compare ath when an access token is present, and use a shared replay cache. | Awaiting approval |
| Access token lifetime | 15 minutes proposed, resource- and client-bound. | Awaiting approval |
| Refresh token lifetime | 30 days proposed, confidential-client bound, rotated on every refresh, revocable, and stored hashed. | Awaiting approval |
| Extensions | Poppy Operations v3 for side-effectful OpenAPI operations, with exact-term, single-revision approval and idempotent execution. Do not declare support until all protocol and manual tests pass. | Awaiting approval |

### Proposed scope mapping

| Scope | Description | Existing permissions it grants | Tool/action class |
| ----- | ----------- | ------------------------------ | ----------------- |
| project:read | Read project name, published roadmap summary, verified build status, and approved project metadata. | A dedicated sanitized projection of Project Brain/roadmap; exclude private paths, credentials, and host identifiers. | Read |
| redteam:read | Read findings, approved assessment summaries, and sanitized evidence metadata. | Project Blackout finding/report read functions. | Read |
| redteam:run | Start a bounded assessment against explicitly authorized, pre-registered targets and retrieve its result. | Constrained wrapper around Blackout runs; never arbitrary shell or arbitrary target selection. | Sensitive Write; fresh approval per run |
| agents:message | Send a message to an enrolled BIG5 agent and read its verified reply. | BIG5 dispatch to enrolled, non-revoked recipients on an explicit channel allowlist. | Write; approval required |
| machine:status:read | Read a sanitized host connection and health summary. | SentinelX host status only; no command execution. | Read |
| machine:command:execute | Execute one allowlisted diagnostic or project task on a connected enrolled host. | Future SentinelX delegated command wrapper only; target, command class, arguments, time limit, and output cap bound per approval. Not available in initial release. | Sensitive Write; fresh approval per execution |
| machine:settings:write | CPU, BIOS, GRUB, MSR, thermal, frequency, power, and other machine-setting changes. | None in proposed connector; excluded from agent-executable tools by default. | Excluded |
| secrets:read, credentials:read, privilege:escalate, root:execute | Read credentials/secrets or obtain unrestricted host privileges. | None; never offered. | Excluded |

### Task coverage and tool completion

The intended initial Muse task is: “Review project/security status, start an authorized bounded assessment if the User approves it, and return a verified result with evidence.”

The connector must distinguish queued, running, completed, failed, cancelled, and unknown outcomes. It checks the existing operation state before any retry and uses a durable idempotency key. It never claims an assessment or machine action succeeded until the corresponding service/host confirms it.

The first MCP release is read-only. Authenticated write operations are exposed through the OpenAPI surface and the approved Operations v3 flow, rather than hidden inside a read tool. BIG5 messages are writes; dispatch and reply status must be distinct.

## 2. Architecture

| Component | Pattern | Why | Existing system |
| ------------------------------------------------------ | ------------------------ | --- | ---------------------------- |
| poppy.json and protected-resource metadata | Foundation milestone; configured public origin | Discovery must use the actual host, not a guessed value or untrusted Host header. | Cloud Run APP_URL; Express server.ts. |
| OAuth server and token endpoint | Token endpoint pattern; new in-app Poppy issuer | Current passcode/HMAC bearer is not OAuth and lacks client assertions, refresh, and resource binding. | auth.ts passcode verification only; new OAuth records/endpoints. |
| Verifying Personal Agents | Session-header pattern | Validate HTTPS client metadata, jwks_uri, delegation, delegated key, Session signature, aud, htm, htu, iat, ath, Poppy-Version, and Session continuity. | New isolated Poppy verifier. |
| Session header verification | Shared middleware for Poppy API and MCP surfaces | Private state and actions require verified Session identity; never trust caller-supplied operator identity. | Express middleware in server.ts. |
| Session JWT replay cache | Shared database-backed atomic insert | Multi-instance Cloud Run needs replay protection shared across instances. | Existing persistence layer and optional DATABASE_URL; new Poppy table. |
| Session records | New table keyed by client_id, sid, and pairwise User ID | Poppy Session lifecycle differs from the operator bearer token. | Existing persistence; new Poppy records. |
| APIs (OpenAPI) | New Poppy-specific OpenAPI 3.1 description | Describe approved task starts and status retrieval without exposing the entire internal /api/v1 registry. | Existing Project Blackout and BIG5 behind a least-privilege service layer. |
| MCP | New Streamable HTTP server, MCP 2025-06-18 or later | Muse discovers and uses read-only project status and assessment evidence as tools. | Existing Express server; no MCP server exists today. |
| Sign-in and consent | Direct Sign-In pattern | User sees Company identity and precise requested scopes before granting access. | Existing operator passcode verification; new OAuth consent UI. |
| Scope enforcement | New Poppy capability map | Do not map a Poppy token to operator-admin or *. | Existing CAPABILITY_REGISTRY concepts and a separate Poppy principal/scope map. |
| Account settings | Connected-agent grant/revoke page | Owner must inspect and revoke Muse access separately from legacy external-agent tokens. | Existing auth UI and token management as design reference. |

### Architecture flow

\x60\x60\x60mermaid
flowchart LR
  M[Muse Personal Agent] --> D[poppy.json discovery]
  M -->|Poppy Session + OAuth| GW[Poppy auth and resource gateway]
  GW --> V[Session / delegated-key verification]
  GW --> MCP[Read-only MCP tools]
  GW --> API[OpenAPI task and operation API]
  MCP --> BL[Project Blackout / Project Brain]
  API --> OP[Operation approval and idempotency ledger]
  OP --> BL
  OP --> BIG5[Signed BIG5 mailbox]
  API --> SX[SentinelX scoped host adapter]
  SX --> HOST[Enrolled Linux host]
  OWNER[Operator consent] --> OP
  OWNER --> AUTH[OAuth consent and connected agents]
  AUTH --> GW
\x60\x60\x60

SentinelX remains a separate host-control authority. Poppy authorization does not replace SentinelX's host allowlist or command policy. A Poppy token can request a scoped operation, but the host adapter must still enforce machine identity, capability, command allowlist, and approval. When SentinelX reports a host offline, host operations stay unavailable.

## 3. Sessions and tokens

- Poppy Session records are separate from operator bearer and external-agent tokens.
- Session key: client_id, sid, and pairwise User ID (sub).
- Access-token record: OAuth client ID, account/principal, resource audience, granted scopes, expiry, refresh-token linkage, and revoked state.
- Refresh tokens are confidential-client bound, stored hashed, rotated, and revocable.
- Delegated client metadata/JWKS cache is keyed by the full delegation/client metadata identity; key rotation and expiry invalidate it.
- Session JWT replay cache uses an atomic insert keyed by request jti until the short acceptance window ends.
- Poppy logs redact Poppy-Session, Authorization, client assertions, refresh tokens, and user data. Never log raw Session JWTs or OAuth credentials.
- Existing operator and external-agent auth remains unchanged for the rest of the app.

## 4. Plan

| Milestone | What it delivers | Validator command | Manual checks |
| ---------- | ---------------- | ----------------------------------------------------------------------------------- | ------------- |
| foundation | poppy.json, configured public origin, protected-resource metadata, issuer metadata, Personal Agent/delegation verification, Session verification, signed-out sessions, standard errors, and replay protection. | node <skill-dir>/validate/index.ts check https://<staging> --milestone foundation | Inspect discovery; verify keys/identity; test expired, wrong-audience, wrong-method, wrong-URL, replayed, and malformed Session JWTs. |
| interfaces | Read-only MCP tools; minimal OpenAPI 3.1 for approved operations; tasks endpoint describing unavailable actions; approval and idempotency status. | node <skill-dir>/validate/index.ts check https://<staging> --milestone interfaces | Test every Read/Write/Sensitive Write tool, scope denial, approval revision change, duplicate retry, error states, and zero host side effects without approval. |
| sign-in | Direct OAuth authorization-code + PKCE, private_key_jwt, resource-bound access tokens, consent UI, refresh rotation, revocation, connected-agent grants. | node <skill-dir>/validate/index.ts check https://<staging> --milestone sign-in | Use dedicated test account; grant read-only then revoke; request write scope; verify denied scopes never work and revoked tokens stop working. |

Staging domain: unknown; owner must provide or confirm Cloud Run APP_URL or a project-owned custom domain. Test identity hosting: decide with the engineer; use the official validator's local .poppy/ identity, keep the private key untracked, and publish only agent.json and jwks.json on an HTTPS origin controlled by the Company.

## 5. Out of scope and risks

- Do not clone or claim to reproduce Meta's proprietary Secure VM, Sentinel, avatar, connectors, or private consumer-app backend. Integrate through Poppy and documented Meta APIs.
- The existing Meta Muse Realtime Voice relay is a separate optional voice interface. It is not the Poppy connector and does not make the ChatGPT consumer session available as an application API.
- No raw unrestricted shell, arbitrary Frida script, credential access, privilege escalation, CPU/BIOS/GRUB/thermal/power changes, or cross-tenant operations are exposed to Muse.
- The AI Studio Preview Android emulator is cloud-hosted; local ADB/Frida attachment is not established. Android runtime testing needs an owned local target or an explicitly in-scope Meta bug-bounty asset.
- Meta reviews connectors for usefulness, task completion, security, privacy, legal terms, business verification, test-account access, and end-to-end QA. Publishing Poppy discovery alone does not imply approval or directory discovery.

## 6. Open questions and risks

1. Actual public HTTPS domain / Cloud Run APP_URL is unknown.
2. Owner must approve Direct Sign-In, the scope list, and use of the existing operator passcode as the credential check for a separate OAuth issuer.
3. Meta Muse's exact Poppy client metadata URL / client_id must be verified, not guessed.
4. Owner must supply or approve business details, privacy policy, terms, security/support contacts, and dedicated review test-account details for Meta submission.
5. SentinelX currently reports the Linux host offline; machine-control features remain untestable and disabled.
6. No local ADB/Frida target or written bug-bounty scope for the AI Studio Preview/Muse app has been established.
