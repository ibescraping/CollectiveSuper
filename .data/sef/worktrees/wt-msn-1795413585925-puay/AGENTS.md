# PROJECT ASCENSION — POST-IMPLEMENTATION HARDENING AND DISTRIBUTED ACCEPTANCE

The first SEF implementation is complete enough to enter its next engineering phase.

The local acceptance suites pass Milestones A–E. Preserve all current work.

Do not rebuild the architecture or add unrelated features.

Your next mission is to convert the existing locally verified SEF prototype into a secure, persistent, genuinely distributed system.

## PRIORITY 1 — SECURITY AUDIT

Independently inspect every new SEF module and HTTP route.

Verify:
- Authentication on every privileged endpoint.
- Authorization of every sender and recipient identity.
- No caller-supplied senderId can impersonate an operator or machine.
- Key rotation and revocation.
- Private-key encryption at rest.
- Host-key verification that does not blindly trust an unverified first connection.
- Worker endpoint authentication.
- Strict tenant boundaries.
- Secret redaction.
- Worktree path containment.
- Safe rollback.
- No privilege escalation by restricted agents.

The existing live BIG5 HTTP probe used no Authorization header. Determine whether the endpoint is appropriately protected. Require actual authenticated authorization; never trust a caller-supplied identity field.

## PRIORITY 2 — TRANSACTIONAL PERSISTENCE

Audit `src/server/sef/persistence.ts`.

Replace or supplement atomic JSON persistence with a proper transactional datastore.

Use SQLite with WAL for a single-controller deployment if appropriate.

Provide:
- Transactional inbox/outbox.
- Unique message and idempotency constraints.
- Atomic lease acquisition.
- Monotonic fencing tokens.
- Concurrent-write protection.
- Durable checkpoints.
- Crash recovery.
- Migration and backup procedures.

For Cloud Run multi-instance production, use shared persistent storage such as Cloud SQL rather than instance-local `.data` files.

Do not claim durable shared storage until verified.

## PRIORITY 3 — REAL DISTRIBUTED BIG5

The previous acceptance tests used multiple OS processes in one development container.

Retain these as local process-level regression tests.

Now implement and verify two genuinely independent enrolled runtimes communicating over authenticated network transport.

Demonstrate:
- Distinct machine identities.
- Different runtime incarnations.
- Signed messages.
- Offer and acceptance.
- Lease acquisition and fencing.
- Real task execution.
- Artifact exchange.
- Hash verification.
- Network disconnection.
- Worker restart.
- Recovery.
- Replay rejection.
- Identity revocation.

Do not substitute multiple localhost child processes for independent machines.

If the second machine is not provisioned, finish the implementation and report that exact blocker.

## PRIORITY 4 — OWNED LINUX HOST

Complete the existing infrastructure integration.

Provisioning must use explicit operator credentials and an authorized Google Cloud project.

Demonstrate an actual SSH/PTY session with an operator-owned Linux VM.

Verify:
- OS Login.
- IAP or an independently verified secure SSH connection.
- Host fingerprint validation.
- Operator administrator login.
- Restricted worker login.
- Persistent workspace.
- Command execution.
- Session termination.
- Reconnection.

Do not claim administrator access until an actual authorized administrator login succeeds.

## PRIORITY 5 — MODEL INTEGRATIONS

Audit provider lifecycles.

Do not report a supported model as operational.

Demonstrate actual authenticated inference from at least two independently authorized providers if credentials and access are available.

Keep deterministic BIG5 messaging independent of inference.

Keep all model costs and quotas transparent.

## PRIORITY 6 — KNOWLEDGE EXCHANGE

Reproduce the earlier published knowledge-package artifact failure.

Check package integrity, manifest correctness, license metadata, provenance, storage and retrieval.

Only publish artifacts that pass independent verification.

## PRIORITY 7 — ERROR RECONCILIATION

Investigate the final `1 error running the code` message.

Capture its complete diagnostics.

Investigate the earlier knowledge artifact failure separately.

Do not report those problems as fixed unless reproduced and resolved.

## PRIORITY 8 — REGRESSION AND RELEASE

Run:
- TypeScript checking.
- Production build.
- Existing security acceptance suite.
- Existing SEF acceptance suite.
- New security regression suite.
- Concurrent persistence tests.
- Actual network transport integration tests where infrastructure permits.

Preserve the current passing tests.

Produce an exact changed-file inventory, test transcripts, security audit findings, deployment requirements and rollback instructions.

Keep all unavailable external infrastructure honestly classified as blocked.

**OBJECTIVE: graduate Project Ascension from a locally tested multi-process engineering prototype to a securely authenticated, persistent, distributed engineering fabric.**
