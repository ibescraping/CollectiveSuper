# Poppy survey: Super Collective

Date: 2026-12-20. Surveyed by: ChatGPT with the project owner.

## Live today

The official Poppy validator's live survey was not run because the source repository does not identify a deployed public origin. `.env.example` documents `APP_URL` as a runtime-injected Cloud Run URL, but the checked-in value is a placeholder. The Cloud Run README's `https://super-collective-xxx.run.app` is illustrative, not an observed deployment.

Source inspection found no `/.well-known/poppy.json`, OAuth protected-resource metadata, OAuth authorization-server metadata, OpenID configuration, or MCP endpoint in this branch. A live validator survey must be run after the owner confirms the staging URL.

The current branch includes a separate Meta Muse Realtime Voice relay. That is a model/voice API integration, not a Poppy Company connector and not a connection to Meta's private consumer-app runtime. Poppy is the documented route for Muse to discover and call Super Collective as a Company connector.

## Domains

| Domain | Redirects to | Serves customers | Notes |
| ------ | ------------ | ---------------- | ----- |
| Cloud Run APP_URL | Unknown until deployed | Intended deployment target | Runtime-injected; actual hostname is absent from source. |
| AI Studio preview host | Unknown in repository | Development preview | Host and redirect chain require a live survey. |
| Project-owned custom domain | Not identified | Unknown | Owner must identify a domain before publication or Meta submission. |

## OAuth server or identity provider

The application implements an operator passcode flow and custom HMAC-signed bearer tokens in src/server/sef/auth.ts. It also issues scoped external-agent tokens. This is an application-specific authorization mechanism, not a standards-compliant OAuth authorization server.

| Capability | Supported? | Evidence |
| ---------------------------------------------- | --------------- | ------------------------------------------- |
| RFC 8414 metadata, configurable fields | No | No authorization-server metadata route or issuer configuration found. |
| private_key_jwt with keys from jwks_uri | No | Existing auth uses HMAC bearer tokens; no client assertion or remote JWKS validation found. |
| Clients identified by URL, not registered | Unknown | No Poppy client metadata resolver found. |
| Authorization-code and refresh grants | No | Passcode login issues a custom bearer token; no OAuth grant endpoints or refresh tokens found. |
| Token hooks | No | No OAuth issuer or token hooks found. |
| Access tokens tied to client_id at resources | No | Existing principal tokens contain application principal/tenant/capabilities, not OAuth client/audience claims. |
| DPoP-bound access tokens | No | No DPoP proof validation found. |
| Refresh-token rotation | No | Operator tokens expire after 12 hours by default; external-agent tokens have TTL/revocation records; no OAuth refresh tokens or rotation. |
| Device authorization grant | No | No device-code flow found. |
| PKCE S256 and iss in redirects | No | No OAuth authorization endpoint found. |
| RFC 7009 revocation endpoint | No | External-agent tokens can be revoked internally; no OAuth revocation endpoint. |
| RFC 8707 resource indicators | No | No OAuth resource handling found. |
| Access-token format and validation | Custom only | Two-part base64url-payload/HMAC token verified by verifyOperatorBearerHeader; not a Poppy OAuth access token. |

## Website sessions and accounts

The current control plane recognizes operator:root-admin and scoped external-agent principals. The operator passcode is checked against SEF_OPERATOR_PASSCODE or an initial scrypt-hashed claim record. Tokens are signed with SEF_SESSION_SECRET (or an in-memory development fallback) and expire after 12 hours by default.

No Poppy Session store, pairwise User ID, Personal Agent ID, Session JWT verifier, OAuth refresh-token store, or connected-app consent/revocation UI was found. Poppy must not treat the existing operator bearer token as a Session JWT or OAuth access token.

## Sign-in and consent

Existing sign-in is an operator passcode claim/login flow. External-agent tokens are created by an authenticated operator and receive capability strings and expiry. No Poppy consent page, authorization-code flow, PKCE, Device Sign-In, or account-level connected-app page was found.

## Permissions

The /api/v1 capability registry has per-capability authRequired, requiredCapabilities, method, request schemas, and side-effect metadata. External-agent token records carry capability strings; API handlers check them. The root operator principal receives *.

The root operator token must never be silently mapped to a Poppy account token with broad privileges. Poppy scopes need their own explicit mapping to application actions and checks at every API/tool boundary.

## APIs

| API | Description location | Gateway | Auth today | Needs an account? |
| --- | -------------------- | ------- | ---------- | ----------------- |
| /api/v1/* | src/server/apiRegistry.ts and src/server/apiV1Router.ts | Express | Custom Bearer principal + per-capability checks | Depends on capability |
| /api/sef/* | server.ts route handlers | Express | Mostly requireOperatorAuth | Yes for private project/control-plane data |
| /ws/muse-voice | server.ts and src/server/sef/museRealtimeRelay.ts | Express WebSocket upgrade | One-use operator voice ticket | Yes |
| Poppy discovery | Absent | — | — | Public discovery expected |
| Poppy MCP | Absent | — | — | Proposed; signed-out read-only surface first |
| Poppy OAuth resources | Absent | — | — | Required before private signed-in access |

## MCP servers

No MCP server or Streamable HTTP endpoint is registered in the application. BrowserToolAdapter in src/server/providerAdapters.ts is a deterministic model-provider adapter, not an MCP server. BIG5 is an internal signed agent-message protocol, not MCP.

## Support and agent stack

The application contains Gemini Chief Engineer orchestration, Project Blackout researcher/validator/judge roles, the BIG5 cryptographically signed message bus, durable execution, worker approvals, and a blocker diagnostic ledger. These are foundations for a future MCP/Company Agent surface. No Poppy conversation endpoint or live-agent desk was found.

BIG5 message transport records llmTokensUsed: 0, but a real two-way conversation requires an enrolled recipient worker to read and reply. A mailbox write alone does not establish delivery or a response.

## Shared infrastructure

The application targets Cloud Run and AI Studio development. It has optional DATABASE_URL, a persistence layer, secret environment variables, and structured audit/observability code. The deployment guide configures Cloud Run and documents APP_URL, GEMINI_API_KEY, and SEF_SESSION_SECRET.

No shared Poppy Session cache, delegation/JWKS cache, OAuth token store, Poppy replay cache, or Poppy gateway middleware exists. The deployment guide currently uses --allow-unauthenticated at the infrastructure layer; private routes rely on application-level authorization.

## Test identity hosting

A stable HTTPS base URL controlled by the project owner has not been identified. The official validator's test identity must be generated outside the repository with its private key kept in an untracked .poppy/ directory. Public agent.json and jwks.json can be hosted on the final staging origin after it is known.

## Questions for the engineer

1. What is the actual HTTPS APP_URL or project-owned domain for staging and production? This determines organization.domain, the Poppy discovery URL, OAuth issuer, and validator target.
2. Should Muse sign in as the existing single operator using a new OAuth Direct Sign-In and dedicated consent screen, or should a separate identity provider/account system be used? The current custom HMAC token is not Poppy OAuth.
3. Which capabilities should Muse receive: project/report read, security assessment runs, BIG5 agent messages, SentinelX host status, and eventually allowlisted host commands? Each requires a separate scope and Read/Write/Sensitive Write classification.
4. Confirm that CPU, BIOS, GRUB, MSR, thermal, frequency, and power-setting changes remain excluded from agent-executable tools by default. A future machine-control scope should require a fresh, explicit approval per operation.
5. What business name, privacy policy, product terms, support contact, security contact, and test account can be used for Meta's Connector Platform review?
6. Is there an owned Android debug application and local emulator for Frida validation? The AI Studio cloud preview is not currently a local ADB target.
