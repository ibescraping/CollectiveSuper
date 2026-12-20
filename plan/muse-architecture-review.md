# Meta Muse — public architecture reverse-engineering notes

Date: 2026-12-20  
Target identity: Meta Muse personal AI agent at https://muse.ai  
Research basis: Meta's published "How We Built Safety Into Muse" article, the Meta Muse Connector Platform documentation, and the Personal Agent Protocol (Poppy) 1.0 specification.

## Executive finding

Muse is a per-user cloud-computer agent system with a separate privileged control plane. It is not simply a mobile chat client or a browser wrapper. Meta describes an isolated runtime cell for the main agent, separate credential and connector workers, an independent Sentinel permission authority, a network-egress enforcement path, a browser broker, and durable application state outside the runtime cell.

The supported Company integration route is Poppy. A Company publishes a Poppy discovery document and exposes its chosen APIs/MCP server. This is a supported interoperability boundary; it does not grant access to Muse's private VM, application binaries, private internal RPC, or proprietary avatar implementation.

## Documented component map

| Component | Published role | Trust boundary / design implication | Evidence status |
| --------- | -------------- | ----------------------------------- | --------------- |
| Muse clients (web, iOS, Android) | Connect to the user's dedicated VM over a secure transport layer. | Client access is separate from the agent runtime and connector permission authority. | Officially described; this project has not inspected Meta's private client implementation. |
| Per-user VM | System of record for workspace files and app data. | User data is isolated per VM; the VM host is not the same trust domain as the agent process. | Officially described. |
| Hatch runtime cell | Main agent harness, workspace filesystem, binaries, and tools run inside a systemd-nspawn container. | Runtime root maps to an unprivileged host user; separate root filesystem; limited capabilities and syscall filtering. | Officially described. |
| hatch-safety | Independent models/classifiers inspect inference requests and responses. | Safety enforcement is outside the untrusted runtime cell. | Officially described. |
| privsep workers | Execute built-in connector business logic with narrowly scoped privileges. | The agent-facing runtime parses typed arguments but should not receive the connector's real credentials. | Officially described. |
| hatch-authd | Stores OAuth credentials and provides credential surrogation. | Credential material is separated from the main agent. | Officially described. |
| Sentinel | Sole authority for connector actions and outbound network egress. | Every connector action and concrete network request must pass a separate permission decision. | Officially described. |
| Durable state store | PostgreSQL outside the runtime cell and credential store. | State, runtime, and secrets are separate persistence/security domains. | Officially described. |
| Egress proxy | Network traffic is mediated by Sentinel with destination and request metadata. | Destination/IP/port/protocol/method/path and decoded request can be checked. SSRF controls are described. | Officially described. |
| Browser broker | Chromium DevTools connection is brokered outside the runtime cell. Agent receives accessibility-tree snapshots rather than raw DOM. | The browser agent is deliberately denied page-context JavaScript execution and is paused during user takeover or credential entry. | Officially described. |

## Important trust and authorization rules

1. The agent proposes connector actions. Sentinel decides allow, deny, or request approval.
2. Approval is a strict capability bound to a specific connector/destination/use case and may be one-time, session-scoped, task-scoped, time-bounded, or perpetual according to the permission system.
3. The main agent should not see real credentials. Credential insertion is performed at the protected boundary using surrogate credentials.
4. Tainted or unverifiable processes lose automatic egress allowances and fall back to the approval path.
5. Browser page text, images, and downloaded files are treated as potential prompt-injection sources. Multiple classifiers and human approval are described as defense-in-depth.
6. The browser agent sees an accessibility tree, not raw DOM, has no page JavaScript execution, and is paused while the user controls the browser or secure credential UI is active.
7. Muse actions should be tested against exact approval terms; changing destination, scope, recipient, amount, or other material fields requires a new approval.

## What this means for Super Collective

The hybrid should emulate the trust-boundary principles, not attempt to clone Meta's private implementation:

- Keep the Muse Poppy connector outside the local OS-control process.
- Treat all Poppy requests, browser content, uploaded files, and agent messages as untrusted.
- Verify Poppy client metadata, delegation, Session JWT, token audience, and scope independently.
- Route all Linux machine actions through SentinelX and a local policy broker. The Poppy OAuth scope is necessary but not sufficient.
- Keep read operations, reversible writes, and sensitive writes separate.
- Bind approvals to exact operation parameters and an idempotency key.
- Keep credentials outside prompts, MCP tool outputs, logs, and the agent RPC bus.
- Preserve an immutable evidence record for every action and decision.
- Never convert the existing root operator token into a Poppy access token or give a Poppy client the legacy wildcard capability.

## Public integration surface

Meta's Connector Platform asks companies to describe the task the connector completes, provide APIs or MCP, identify read/write/sensitive-write tools, disclose data processing and retention, provide business/privacy/support details, supply a dedicated test account, and complete Meta's security and end-to-end QA review.

Poppy 1.0 provides the technical discovery and interoperability protocol. A Company can publish /.well-known/poppy.json and list OpenAPI/MCP endpoints. Direct/Device Sign-In and OAuth are optional only when a Company intentionally offers signed-out interactions; private account access requires a real OAuth implementation and scope enforcement.

The existing Realtime Voice API relay in this repository is separate. It can provide speech/audio in a Super Collective UI, but it is not the Poppy connector and is not the Meta Muse consumer application's private runtime.

## Public bug-bounty status

Meta's September 8, 2026 public security article says the Muse bug-bounty program is open and reports awards up to USD 300,000 for valid issues, including prompt-injection impact. The article links to bugbounty.meta.com.

The exact current asset scope, exclusions, testing rules, and rules for the AI Studio Preview/Muse app target were not independently confirmed in this research. Treat the bounty portal's live rules as authoritative. Do not attach Frida, fuzz the cloud VM, test cross-user isolation, or probe internal infrastructure until the precise asset is listed in scope and the test method is permitted.

## What remains unknown

- The current production app versions and the exact Android package/application identifiers.
- Current private client-to-VM transport protocol, private API endpoints, and internal RPC schema.
- Current Sentinel policy implementation and any drift from the September 2026 public architecture description.
- Current bug-bounty asset list, rate limits, test accounts, and excluded techniques.
- Whether Meta provides any private research/debug channel for authorized testers.
- Whether the AI Studio Preview emulator exposes any supported remote instrumentation interface. Public documentation currently describes a cloud/browser preview; this project has not observed a local ADB endpoint.

## Primary public references

- Meta, How We Built Safety Into Muse (September 8, 2026): https://muse.ai/blog/security-and-safety-for-ai-agents-our-approach-with-muse
- Meta Muse Connector Platform: https://platform.muse.ai/
- Meta Connector Guidelines: https://platform.muse.ai/docs
- Personal Agent Protocol 1.0: https://personalagentprotocol.org/docs/1.0/spec
- Personal Agent Protocol Company implementation kit: https://github.com/personal-agent-protocol/personal-agent-protocol/tree/main/skills/implement-personal-agent-protocol
- Meta bug-bounty portal linked by Meta's security article: https://bugbounty.meta.com/
