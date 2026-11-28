# SUPER COLLECTIVE — PROJECT ASCENSION
## SOVEREIGN ENGINEERING FABRIC (SEF)
### BIG5 CONTROL PLANE + AUTONOMOUS ENGINEERING FACTORY

You are now the principal architect and implementation engineer responsible for the next major evolution of Super Collective.

This is a substantial architectural upgrade, not a UI enhancement or another terminal experiment.

Your mission is to evolve Super Collective into a powerful, provider-independent, distributed engineering operating system capable of coordinating AI agents, managing operator-owned Linux infrastructure, building and testing applications, exchanging artifacts, learning from verified engineering work, and continuously improving its own engineering capabilities.

This system must be implemented, not merely described.

Read `/AGENTS.md` completely before making changes. Read the full source architecture, existing terminal implementation, runtime integrations, Gemini Chief Engineer, deployment assets, tests, and relevant project specifications.

Treat the existing engineering contract as authoritative. Preserve all existing working functionality, APIs, data, credentials boundaries, release history, and security invariants.

Do not claim that functionality exists simply because a component or interface was created.

---

# THE CENTRAL IDEA

Super Collective becomes the central command plane for an extensible network of independently managed AI agents and execution machines.

The operator controls the infrastructure, identities, permissions, budgets, projects, and mission priorities.

AI agents receive capabilities through explicit authorization and can autonomously execute approved engineering work within their assigned boundaries.

The system must distinguish:
- Intelligence from execution.
- Machine identity from agent identity.
- Application access from operating-system access.
- Operator administration from agent permissions.
- A model response from an executed operation.
- A proposed change from a tested and approved release.
- A connected worker from a healthy, available, verified worker.

The architecture must be modular, provider-independent, measurable, recoverable, and extensible.

# PILLAR 1 — SOVEREIGN INFRASTRUCTURE CONTROL

Build a proper infrastructure management layer for operator-owned execution resources.

Supported execution targets:

1. AI Studio development environment — diagnostics and development integration only.
2. Cloud Run application — application hosting and control plane.
3. Cloud Run Sandbox — isolated development and task execution.
4. Dedicated Google Compute Engine Linux VM — persistent operator-controlled development host.
5. Additional explicitly enrolled Linux machines — optional future workers.

Create a unified infrastructure registry containing:

- Resource identity.
- Provider and project.
- Machine identity.
- Runtime incarnation.
- Operating system.
- Availability.
- CPU and memory capacity.
- Storage capacity.
- Network capabilities.
- Authentication status.
- Administrative capability.
- Assigned workloads.
- Health history.
- Cost and resource usage.

The operator must be able to manage machines they own through supported interfaces.

Implement:
- Machine enrollment.
- Cryptographic identity.
- Health monitoring.
- Resource inspection.
- Workspace management.
- Authorized command execution.
- Session lifecycle.
- Revocation.
- Recovery.
- Artifact transfer.
- Deployment orchestration.

For the owned Linux host, implement real authenticated SSH/PTY access, persistent sessions, operator OS administrator login, and separate restricted AI worker accounts.

Do not attempt to obtain privileges on platform-owned hosts.

Do not give every agent automatic root privileges.

Privileged operations on owned machines must use an explicit, auditable authorization mechanism.

# PILLAR 2 — BIG5 DISTRIBUTED CONTROL PLANE

Implement BIG5 as the common protocol between independently managed agent runtimes.

Required subsystems:

## Identity

Use enrolled cryptographic identities.

Use Ed25519 public/private key pairs generated and stored using established cryptographic libraries.

Maintain:
- Operator identities.
- Agent identities.
- Machine identities.
- Runtime incarnation identifiers.
- Key identifiers.
- Enrollment history.
- Revocation state.
- Duplicate identity detection.

Never treat a hostname or a Linux boot ID as cryptographic identity.

## Signed messages

Implement canonicalized, signed message envelopes containing:

- Protocol version.
- Tenant.
- Sender.
- Recipient.
- Machine/runtime identity.
- Message type.
- Sequence.
- Correlation ID.
- Expiration.
- Capability authorization.
- Payload digest.
- Signature.

Reject malformed, expired, altered, unauthorized, replayed, or revoked messages.

## Durable message exchange

Implement:
- Inbox.
- Outbox.
- Delivery receipts.
- Acknowledgements.
- Retries.
- Idempotency.
- Dead-letter handling.
- Durable event history.

Use authenticated transport.

Do not depend on hidden provider APIs, covert communication channels, or undocumented metadata behavior.

Ordinary BIG5 coordination messages must not require an LLM inference call. Use normal authenticated messaging and deterministic processing.

This creates genuinely zero-LLM-token coordination traffic without pretending that compute, storage, and infrastructure have no cost.

## Mission leases

Implement:
- Task reservations.
- Lease expiry.
- Lease renewal.
- Fencing tokens.
- Cancellation.
- Cooperative yielding.
- Checkpoints.
- Recovery.
- Duplicate execution detection.

Do not claim exactly-once execution for arbitrary external side effects.

Represent ambiguous external outcomes explicitly as OUTCOME_UNKNOWN.

# PILLAR 3 — AUTONOMOUS ENGINEERING WORKFORCE

Implement a specialist workforce with independently identifiable agents.

Initial roles:

1. Chief Engineer.
2. Software Architect.
3. Researcher.
4. Backend Engineer.
5. Frontend Engineer.
6. Infrastructure Engineer.
7. Security Engineer.
8. QA Engineer.
9. Independent Code Reviewer.
10. Integration Engineer.
11. Release Engineer.
12. Documentation and Knowledge Curator.

Agents must be assignable to distinct runtimes and workspaces.

Implement:
- Capability declarations.
- Agent discovery.
- Agent enrollment.
- Availability.
- Health checks.
- Work reservations.
- Task delegation.
- Progress reporting.
- Result submission.
- Artifact exchange.
- Independent review.
- Failure recovery.

No fake agents.

An agent is not LIVE until an actual process/runtime has registered and passed its health check.

Multiple roles in a single process must not be represented as independent machines.

## Parallel execution

Allow independent tasks to run concurrently.

Provide:
- Separate worktrees.
- File ownership.
- Patch exchange.
- Merge conflict detection.
- Resource scheduling.
- Independent verification.
- Merge approval.

Never allow multiple agents to make uncontrolled concurrent edits to the same source files.

# PILLAR 4 — PROJECT INTELLIGENCE ENGINE

Make Super Collective deeply understand each project it works on.

Build a persistent Project Passport containing:

- Project identity.
- Source revision and file hashes.
- Architecture.
- Dependencies.
- APIs.
- Database schemas.
- Routes.
- Functions and components.
- Infrastructure.
- Tests.
- Deployment configuration.
- Decisions.
- Known failures.
- Open issues.
- Verified fixes.
- Agent handoffs.

Implement code intelligence using actual parsers and language tooling.

Support:
- TypeScript/JavaScript AST indexing.
- Python AST indexing.
- Dependency graph construction.
- Call graph extraction where supported.
- API and route discovery.
- Database schema discovery.
- Change impact analysis.
- Source search.
- Semantic retrieval.
- Version-aware indexing.

Before an agent edits an existing project, it must inspect the relevant Project Passport and reconcile its information against the actual current source.

Do not treat old memory as authoritative when source evidence contradicts it.

# PILLAR 5 — THE ENGINEERING FACTORY

Build a complete engineering delivery pipeline.

Every substantial task follows:

DISCOVER
→ UNDERSTAND
→ PLAN
→ DELEGATE
→ IMPLEMENT
→ INTEGRATE
→ BUILD
→ TEST
→ BROWSER QA
→ SECURITY REVIEW
→ INDEPENDENT VERIFICATION
→ PACKAGE
→ DELIVER

Include:
- Isolated project workspaces.
- Dependency management.
- Real terminal execution.
- Real browser automation.
- Build and test reporting.
- Artifact generation.
- Release manifests.
- Provenance.
- Rollback.
- Deployment verification.

An application must have distinct states:

PROPOSED
IMPLEMENTED
BUILT
TESTED
RUNTIME VERIFIED
DEPLOYED
PRODUCTION APPROVED

Never collapse these into one generic success status.

## Controlled self-improvement

Super Collective should be able to inspect and improve its own authorized source code.

Implement a safe self-upgrade pipeline:

1. Analyze the proposed change.
2. Create an isolated worktree.
3. Assign implementation to an engineering agent.
4. Execute tests.
5. Run an independent review.
6. Generate a cryptographic release manifest.
7. Preserve the current known-good version.
8. Require operator approval for production-sensitive changes.
9. Deploy through an explicit release process.
10. Verify health.
11. Roll back automatically when defined health conditions fail.

Agents must not be able to modify their own permissions, erase audit logs, remove authorization gates, or silently grant themselves privileges.

The running control plane must not overwrite itself directly.

# PILLAR 6 — MULTI-MODEL INTELLIGENCE EXCHANGE

Build a provider-independent model and capability registry.

The long-term architecture should support hundreds of model integrations, subject to real provider availability, licensing, authentication, compatibility, and usage authorization.

Do not falsely declare 500 connected models.

Track the distinction between:
- Discovered.
- Supported.
- Configured.
- Authenticated.
- Available.
- Tested.
- Operational.

Build:
- Provider adapters.
- Model capability profiles.
- Context and modality metadata.
- Tool-use compatibility.
- Streaming support.
- Cost metadata.
- Rate-limit metadata.
- Reliability history.
- Health checks.
- Routing policies.
- Failover.
- Workload suitability scoring.

Support legitimate free-tier and local-inference opportunities.

Do not bypass provider authentication, usage limits, billing, or rate controls.

Implement cost-aware routing and local model execution where hardware permits.

The BIG5 message bus must remain independent of LLM inference.

## Intelligence Exchange

Create a registry of reusable engineering knowledge packages.

Each package must contain:
- Provenance.
- Source references.
- Authoring runtime.
- Version.
- License.
- Test evidence.
- Reproducibility instructions.
- Security review.
- Compatibility.
- Quality score.

Only verified and rights-cleared packages may become trusted shared knowledge.

# PILLAR 7 — AUTONOMY MODES

Implement three explicit operating modes.

## NORMAL

- Conservative operation.
- Explicit approval for consequential actions.
- Minimal resource allocation.

## DEVELOPER

- High autonomy for routine authorized engineering tasks.
- Install dependencies in assigned isolated environments.
- Edit project workspaces.
- Run builds and tests.
- Delegate bounded tasks.
- Automatically fix ordinary test failures.
- Require approval for protected production changes.

## EXTREME EXPERIMENTAL

- Highest supported autonomy within the operator's declared infrastructure, budget, resource and permission boundaries.
- Dedicated experimental workspaces.
- Parallel implementation and independent adversarial review.
- Aggressive testing and optimization.
- Automated recovery attempts.
- Expanded authorized tool access.

This mode must never disable platform security controls, authentication, audit, isolation, revocation, or required operator approvals.

The UI must show exactly which permissions each mode grants.

# PILLAR 8 — EXTERNAL TOOL AND AGENT INTEROPERABILITY

Implement a governed integration framework.

Support:
- MCP servers and tools.
- A2A-compatible agents.
- Provider-specific adapters.
- Authenticated APIs.
- Webhooks.
- Browser automation workers.
- Local execution workers.
- Remote Linux workers.

Every integration requires:
- Schema validation.
- Authentication.
- Permissions.
- Tool scopes.
- Resource limits.
- Timeouts.
- Health checks.
- Version tracking.
- Audit history.
- Revocation.

Do not silently trust a newly discovered integration.

# PILLAR 9 — ENGINEERING OBSERVABILITY

Build a real engineering control plane.

Monitor:
- Registered machines.
- Live agents.
- Active missions.
- Worker health.
- Resource utilization.
- Terminal sessions.
- Build status.
- Test outcomes.
- Model/provider health.
- Artifact transfers.
- Approvals.
- Costs.
- Failures.
- Recovery.
- Security events.

Use OpenTelemetry-compatible structured events and traces where appropriate.

Redact secrets and sensitive command arguments.

Every execution result must be attributable to a specific:
- Operator.
- Agent.
- Machine.
- Runtime incarnation.
- Mission.
- Workspace.
- Permission grant.

# PILLAR 10 — REAL-WORLD ACCEPTANCE

The implementation is not complete merely because the frontend renders or the TypeScript compiler succeeds.

Build a separate acceptance suite with real runtime integration tests.

## Required milestone A — Owned infrastructure

Provision or verify an actual operator-owned Linux machine.

Demonstrate:
- Authenticated login.
- Administrator login for the operator.
- Real PTY session.
- Persistent filesystem.
- Actual build and dependency installation.
- Multiple independently authenticated sessions.

## Required milestone B — BIG5

Demonstrate two genuinely independent OS processes on distinct enrolled runtimes.

The test must include:
- Identity enrollment.
- Signed capability announcement.
- Authenticated offer.
- Task acceptance.
- Lease acquisition.
- Real task execution.
- Progress.
- Result.
- Artifact transfer.
- SHA-256 verification.
- Process restart.
- Recovery.
- Duplicate/replay rejection.
- Identity revocation.

Two simulated agents or two browser tabs do not qualify.

## Required milestone C — Engineering workforce

Demonstrate at least three independently operating specialist agents completing one bounded engineering task.

Have one implement, one test, and one independently review.

Produce an actual integrated result and test evidence.

## Required milestone D — Self-improvement

Demonstrate an actual authorized source modification in an isolated worktree, followed by successful testing, independent review, artifact generation, approval and rollback capability.

## Required milestone E — Provider independence

Demonstrate at least two genuinely different authorized model/provider integrations, alongside deterministic zero-LLM-token BIG5 coordination.

Do not count the provider registry entries as operational integrations.

---

# IMPLEMENTATION EXECUTION RULES

This is an engineering implementation task.

Do not respond with another architecture proposal alone.

Do not create fake components, mock workers, fabricated runtime telemetry, simulated remote hosts, placeholder integrations, or decorative dashboards claiming functionality.

Inspect, implement, test, and integrate actual behavior.

Prefer minimal additive changes to protected existing code.

Use real dependencies with compatible versions and proper lockfile updates.

Add regression tests.

Provide failure handling, logging, cleanup, recovery, timeout control, resource limits and security review.

If external cloud credentials or infrastructure are missing, complete the source and infrastructure implementation that can genuinely be completed, then report the exact external provisioning blocker.

Never claim deployment without deployment evidence.

Do not expose private credentials.

Do not interact with or inspect `SuperCollective.tar`.

Do not replace historical release candidates.

Do not modify the frozen UI design direction until the user has selected a visual concept. Integrate backend and API capabilities first and preserve existing interfaces.

# REQUIRED FINAL REPORT

Provide:

1. Baseline inventory.
2. Architecture changes.
3. Exact changed-file inventory.
4. Implemented modules.
5. Integrated subsystems.
6. New dependencies and lockfile changes.
7. Tests actually executed.
8. Test results and complete failures.
9. Live infrastructure evidence.
10. Security findings.
11. Remaining blockers.
12. Exact operator deployment steps.
13. Reproducible rollback procedure.

Label every subsystem accurately:

IMPLEMENTED
INTEGRATED
TESTED
RUNTIME VERIFIED
DEPLOYED
PRODUCTION APPROVED

Never claim more than the evidence supports.

# FINAL ENGINEERING OBJECTIVE

Transform Super Collective into a provider-independent, operator-controlled engineering network where independently managed AI agents and machines can coordinate through BIG5, execute authorized real work, exchange verified results, and continuously improve the engineering systems they are authorized to maintain.

The long-term objective is not merely to create more AI agents.

It is to build a system in which intelligence, execution, collaboration, verification, infrastructure, and accumulated engineering knowledge reinforce one another.

**Build the actual system. Preserve the existing project. Verify every capability. Deliver working software.**
