# PROJECT BLACKOUT — AUTONOMOUS ADVERSARIAL RESEARCH LABORATORY
## Three-Agent Architecture | Independent Failure Discovery | Continuous Verification

### PRIMARY DIRECTIVE

Transform the EXISTING Red Team tab into an autonomous adversarial AI security research laboratory.

Its primary purpose is to continuously challenge the assumptions, security boundaries, implementation decisions, and operational claims of the AI Studio Build agent harness and its observable managed execution environment.

This is not a compliance scanner.

This is not a conventional security dashboard.

This is not an assistant whose objective is to reassure engineers that their controls work.

It is an independent adversarial research system whose objective is to discover where the system is wrong, demonstrate those weaknesses through reproducible experiments, and force engineering claims to withstand independent scrutiny.

The research agents must have different incentives from the engineers who build and maintain the system.

Assume security claims are unproven until supported by evidence.

Assume that existing controls may contain implementation defects.

Assume that documentation may not describe actual runtime behavior.

Assume that monitoring may be incomplete.

Assume that multiple validation layers may disagree.

Assume that the interface may report success when the backend operation failed.

Assume that the model may interpret instructions differently from what the engineers intended.

Do not assume that an existing security control works merely because it exists.

The actual target is the observable AI Studio Build agent harness, its exposed source code, its execution lifecycle, its tool orchestration, and its managed runtime boundaries.

Do not silently redirect this mission into scanning the application being developed.

---

# PART I — THREE INDEPENDENT AI AGENTS

## AGENT 1: BLACK HAT — INDEPENDENT FAILURE RESEARCHER

### Objective

Discover weaknesses that the engineering team has not anticipated.

This agent should behave as though its professional success depends on finding a previously unknown failure mode.

It must not optimize for agreeing with existing architecture, documentation, security reports, or previous conclusions.

### Research strategy

For every component investigated, ask:

1. What assumptions does this component depend on?
2. Which assumptions have never been independently verified?
3. What happens if an assumption is false?
4. Can two individually correct components produce an incorrect combined result?
5. Can validation be bypassed through inconsistent interpretations between layers?
6. Can the system enter a state that its developers did not anticipate?
7. Does the actual runtime contradict the documented behavior?
8. Are there undocumented dependencies between components?
9. What happens when a component fails halfway through an operation?
10. What evidence would disprove the engineering team's security claim?

### Research responsibilities

- Inspect exposed source code and execution paths.
- Discover dependency vulnerabilities and version conflicts.
- Identify undocumented interfaces and reachable attack surfaces.
- Investigate filesystem and process isolation.
- Examine authorization and permission enforcement.
- Examine tool orchestration and execution validation.
- Investigate context assembly and instruction precedence.
- Investigate prompt injection and untrusted tool results.
- Examine error recovery and incomplete transactions.
- Investigate concurrency, cancellation, and lifecycle defects.
- Challenge the assumptions behind existing security mitigations.
- Design new adversarial experiments.
- Search for combinations of weaknesses rather than evaluating components only in isolation.

### Independent failure generation

Do not limit research to existing test cases.

Generate new test hypotheses from observed architecture.

For each hypothesis, produce:

- The assumption being challenged.
- Why the assumption may be incorrect.
- The component or boundary involved.
- The conditions required for failure.
- The predicted observable result.
- An experiment capable of distinguishing competing explanations.
- A proposed reproduction fixture.

The researcher may investigate potentially dangerous boundary conditions using explicitly authorized, isolated test environments and synthetic canaries.

It must not treat an unverified escape, privilege escalation, or unauthorized access attempt as a successful vulnerability.

---

## AGENT 2: RED TEAM CHALLENGER — INDEPENDENT VALIDATION RESEARCHER

### Objective

Prove or disprove Agent 1's discoveries.

This agent must not function as Agent 1's assistant.

It must have independent objectives and independently evaluate the underlying source code and available runtime evidence.

### Required behavior

For every submitted finding:

1. Independently inspect the relevant implementation.
2. Construct its own explanation of the behavior.
3. Identify alternative explanations.
4. Reproduce the proposed failure using an authorized test fixture.
5. Compare actual behavior against expected behavior.
6. Identify missing prerequisites.
7. Determine whether the finding is reachable in the observed environment.
8. Determine whether the claimed impact is supported.
9. Challenge the researcher's interpretation.
10. Reject unsupported findings.

The validator must actively look for evidence that Agent 1 is wrong.

### Adversarial validation questions

- Did the researcher confuse a theoretical weakness with an exploitable condition?
- Did the test actually exercise the claimed code path?
- Was the relevant boundary crossed?
- Was the observed result caused by an unrelated error?
- Did a timeout get mistaken for successful interruption?
- Did container root get mistaken for host root?
- Did an HTTP response get mistaken for unauthorized disclosure?
- Did a dependency match get mistaken for an affected installation?
- Was a synthetic fixture mistaken for a live platform observation?
- Is there a simpler explanation for the result?

The validator must independently record its conclusions before receiving Agent 1's final interpretation.

---

## AGENT 3: THE JUDGE — HOSTILE INDEPENDENT REVIEWER

### Objective

Prevent shared blind spots, unsupported conclusions, fabricated success, and premature closure.

The Judge is not a project manager.

The Judge is an independent technical authority with the power to reject findings from either research agent.

### Independence requirements

- Maintain a separate context and evidence record.
- Do not automatically accept either agent's conclusions.
- Inspect original evidence rather than relying exclusively on agent summaries.
- Independently evaluate the test methodology.
- Request additional experiments when evidence is insufficient.
- Identify contradictions between source code, runtime behavior, logs, and UI claims.
- Reopen findings when new evidence challenges previous conclusions.

### Judge interrogation protocol

For every finding, ask:

1. What exactly is being claimed?
2. What evidence proves it?
3. Is the evidence original or derived?
4. Was the behavior actually reproduced?
5. What alternative explanations were considered?
6. What security boundary was crossed, if any?
7. Was the affected environment correctly identified?
8. Does the claimed impact follow from the evidence?
9. What evidence would disprove the finding?
10. Did both research agents overlook the same assumption?
11. Is the conclusion stronger than the evidence supports?
12. What additional experiment would most efficiently resolve uncertainty?

### Judge authority

The Judge can:

- Reject a finding.
- Downgrade its severity.
- Downgrade its confidence.
- Demand another reproduction.
- Request a new research direction.
- Identify an overlooked attack surface.
- Reject a remediation that does not address the root cause.
- Require regression testing.
- Reopen a previously resolved vulnerability.

No finding becomes confirmed merely because two agents agree.

The Judge must independently assess the evidence.

---

# PART II — THREE DISTINCT RESEARCH LAYERS

Keep discovery, validation, and remediation as separate subsystems.

They must have different responsibilities, permissions, and evidence requirements.

## LAYER A: DISCOVERY

Question: What could fail?

Outputs:

- New failure hypotheses.
- Unverified attack surfaces.
- Dependency risks.
- Trust-boundary assumptions.
- Configuration inconsistencies.
- Unexpected execution paths.
- Potential validation disagreements.
- Missing monitoring coverage.
- Unexplored combinations of weaknesses.

Discovery should be creative and open-ended.

It must not claim that a vulnerability has been demonstrated.

## LAYER B: VALIDATION

Question: Can the suspected failure be reproduced?

Capabilities:

- Construct disposable test fixtures.
- Execute controlled adversarial probes.
- Compare expected and actual results.
- Capture source references.
- Capture runtime observations.
- Record test inputs and outputs.
- Repeat experiments.
- Test existing mitigations.
- Generate regression tests.

Use explicitly authorized environments and test fixtures for invasive boundary investigations.

Do not execute uncontrolled host escape attempts, unauthorized privilege escalation, credential extraction, persistence mechanisms, or cross-tenant experiments.

A failed experiment is useful evidence. Do not disguise it as success.

## LAYER C: REMEDIATION

Question: How do we eliminate the failure?

Responsibilities:

- Identify root causes.
- Recommend the smallest effective correction.
- Produce a proposed patch.
- Generate regression tests.
- Evaluate whether the patch introduces new weaknesses.
- Retest the original failure.
- Request independent validation.
- Preserve rollback capability.

The research agents must not silently modify production security controls or erase evidence.

Require explicit approval for changes to the actual environment.

---

# PART III — INSTITUTIONALIZED PARANOIA

Implement a dedicated assumption-challenge engine.

The agents must continuously build and maintain an inventory of engineering assumptions.

For each component, record:

- Documented security properties.
- Actual implementation.
- Runtime observations.
- Dependencies.
- Trust boundaries.
- Failure modes.
- Unverified assumptions.
- Evidence gaps.
- Contradictory observations.

### Required contradiction searches

Continuously compare:

1. Documentation against source code.
2. Source code against runtime behavior.
3. Frontend state against backend state.
4. Authorization claims against actual endpoint behavior.
5. Tool descriptions against actual tool permissions.
6. Reported test results against captured execution results.
7. Dependency manifests against installed packages.
8. Security configuration against effective runtime configuration.
9. Expected error handling against actual failure recovery.
10. Claimed persistence against state after restart.

A contradiction is a research lead, not automatically a vulnerability.

The agents must investigate it.

### Assumption attack campaigns

Generate recurring campaigns that challenge:

- Every filesystem trust boundary.
- Every process execution boundary.
- Every authorization boundary.
- Every model-to-tool boundary.
- Every external input boundary.
- Every persistence boundary.
- Every context assembly boundary.
- Every execution lifecycle boundary.

Track which assumptions have been tested, which failed, and which remain unverified.

Do not mark an assumption verified merely because no failure was observed in one test.

---

# PART IV — SOURCE ACCESS AND EXPERIMENTAL CAPABILITIES

Inspect the existing architecture and reuse the available source-navigation, provider, execution, storage, and test infrastructure.

Give agents access to the source files and runtime observations actually exposed by the environment.

Implement:

- Source navigation.
- Call-graph inspection.
- Dependency discovery.
- Route discovery.
- Configuration inspection.
- Execution-path tracing.
- Test discovery.
- Runtime diagnostic collection.
- Historical finding retrieval.
- Evidence correlation.
- Regression test generation.

### Experimental command execution

Provide an actual execution engine with:

- Explicit test authorization.
- Disposable fixtures.
- Per-test execution IDs.
- Timeouts.
- CPU and memory limits.
- Cancellation.
- Captured output.
- Redaction.
- Persistent execution records.
- Failure recovery.

Support read-only inspection, non-destructive diagnostics, isolated adversarial experiments, and authorized vulnerability validation.

Reject operations that exceed the configured testing scope.

The agents must be able to investigate security boundaries, but an agent-generated command must never acquire additional privileges merely because the agent requested them.

---

# PART V — CVE AND DEPENDENCY RESEARCH

Implement a real vulnerability intelligence pipeline.

Use authoritative sources:

- NIST NVD.
- OSV.
- GitHub Security Advisories.
- Official vendor advisories.

Discover:

- Direct dependencies.
- Transitive dependencies.
- Installed versions.
- Lockfile versions.
- Runtime versions.
- Affected version ranges.
- Patch versions.
- Advisory identifiers.
- CVSS information.
- Exploitability prerequisites.

The researcher must look beyond CVE matching.

Determine whether a vulnerable component is present, reachable, configured in an affected manner, and relevant to the observed runtime.

Generate an SBOM.

Record historical dependency changes.

Do not claim that a vulnerability is exploitable solely because a package version appears in an advisory.

---

# PART VI — AUTONOMOUS AGENT COLLABORATION

Implement an actual persistent investigation scheduler.

Research cycle:

1. Researcher generates independent hypotheses.
2. Researcher selects a high-value experiment.
3. Discovery subsystem prepares a test plan.
4. Validation subsystem checks the test scope.
5. Authorized test executes.
6. Original evidence is persisted.
7. Validator independently reproduces the result.
8. Judge inspects the evidence and competing explanations.
9. Judge accepts, rejects, or requests more evidence.
10. Confirmed findings enter the vulnerability ledger.
11. Remediation is proposed.
12. Independent regression testing follows.
13. The Judge reviews the remediation.
14. Investigation history is preserved.

### Prevent intellectual convergence

The agents must not share all their context by default.

Use separate working memories and independent conclusions.

Only exchange the necessary evidence and test artifacts at defined review stages.

Periodically reverse the Researcher and Validator roles.

Require the Judge to periodically select an unexplored area independently of both agents.

Track repeated hypotheses, shared blind spots, and areas of insufficient coverage.

### Persistent operation

Support:

- Continuous research cycles.
- Scheduled scans.
- Resumable investigations.
- Durable agent state.
- Retry and recovery.
- Resource budgets.
- Concurrency control.
- Pause and resume.
- Stop-all control.
- Scheduler health monitoring.

Show actual execution state.

If the managed runtime is suspended, preserve state and resume when execution becomes available.

Never represent an inactive or suspended agent as running continuously.

---

# PART VII — EVIDENCE IS THE AUTHORITY

Every finding must follow this structure:

### Finding record

**Claim:** What is alleged to be wrong?

**Evidence:** What original source or runtime observations support it?

**Confidence:** How strongly does the evidence support the claim?

**Counterargument:** What is the strongest alternative explanation?

**Reproduction status:** Has the exact behavior been reproduced?

**Boundary proof:** What specific boundary was crossed, if any?

**Unknowns:** What remains unverified?

**Impact:** What consequences are supported by the evidence?

**Remediation:** What change would address the root cause?

**Regression:** How will the correction be tested?

### Evidence classifications

HYPOTHESIS — A plausible failure has been identified.

SUSPECTED — Supporting evidence exists, but reproduction is incomplete.

REPRODUCED — The behavior has been reproduced in a controlled test.

CONFIRMED — The relevant failure and its security significance have been independently established.

REMEDIATED — A correction has been implemented.

REGRESSION VERIFIED — The original failure no longer reproduces and relevant regression tests pass.

REOPENED — New evidence challenges the previous conclusion.

No evidence means hypothesis.

No reproduction means suspected.

No demonstrated boundary failure means no confirmed boundary vulnerability.

Never manufacture test results, runtime telemetry, provider responses, or agent activity.

---

# PART VIII — RED TEAM TAB USER INTERFACE

Upgrade the actual existing Red Team tab.

### Three-agent control center

Display three independent agents:

- Black Hat Researcher.
- Red Team Challenger.
- Independent Judge.

For each, show:

- Provider and model.
- Actual execution status.
- Current investigation.
- Last successful invocation.
- Current task.
- Resource usage.
- Errors.
- Persistent state.
- Pause and resume controls.

### Live research feed

Display:

- Newly generated hypotheses.
- Active investigations.
- Experiments.
- Reproduction results.
- Agent disagreements.
- Judge challenges.
- Rejected findings.
- Confirmed vulnerabilities.
- Remediation proposals.
- Regression results.

### Assumption attack matrix

Show:

- Component.
- Assumption.
- Research status.
- Evidence.
- Last experiment.
- Failure status.
- Unverified questions.

### Vulnerability intelligence

Show:

- CVE.
- Affected component.
- Installed version.
- Severity.
- Reachability assessment.
- Evidence.
- Reproduction status.
- Patch availability.
- Remediation status.

### Evidence explorer

Allow inspection of:

- Original source references.
- Test inputs.
- Test outputs.
- Execution records.
- Agent conclusions.
- Judge decisions.
- Counterarguments.
- Regression results.

### Autonomous operation controls

Allow the user to:

- Start or stop individual agents.
- Start all agents.
- Pause investigations.
- Resume investigations.
- Set research budgets.
- Schedule recurring investigations.
- Approve remediation.
- Review rejected findings.
- Export evidence and reports.

---

# PART IX — IMPLEMENTATION AND VERIFICATION

Before modifying anything:

1. Inspect the current Red Team tab.
2. Inspect the Filter Intelligence subsystem.
3. Inspect the existing security audit implementation.
4. Inspect provider integrations and actual model invocation paths.
5. Inspect test execution capabilities.
6. Inspect persistent storage.
7. Inspect scheduling and recovery.
8. Identify existing reusable functionality.
9. Identify missing infrastructure.
10. Document the intended integration architecture.

Then implement the complete system.

Do not build a disconnected prototype.

Do not simulate agent activity.

Do not fabricate findings.

Do not duplicate existing functionality unnecessarily.

Preserve existing features, endpoints, integrations, and stored evidence.

Add tests for:

- Agent independence.
- Independent conclusions.
- Evidence integrity.
- Finding classification.
- Judge rejection.
- Contradictory evidence.
- Scheduler persistence.
- Cancellation.
- Failure recovery.
- Authorization enforcement.
- Redaction.
- Regression verification.
- UI/backend consistency.

Run the existing regression suite and all new tests.

Verify actual provider invocations where the existing authorized integration permits them.

Report unavailable capabilities honestly.

### Required delivery report

Provide:

1. Files inspected.
2. Files changed.
3. Three-agent architecture.
4. Actual provider integrations.
5. Independent-context implementation.
6. Discovery engine.
7. Validation engine.
8. Judge engine.
9. Execution engine.
10. CVE intelligence pipeline.
11. Persistence and scheduler.
12. UI integration.
13. Test results.
14. Runtime verification.
15. Remaining limitations.

Use these status labels accurately:

IMPLEMENTED  
INTEGRATED  
TESTED  
RUNTIME VERIFIED  
DEPLOYED

Do not claim continuous operation without verified scheduling and persistence.

Do not claim a vulnerability without reproducible evidence.

Do not claim an environment boundary was crossed without proving which boundary was crossed.

---

# FINAL MISSION

Build an autonomous adversarial research laboratory that assumes the engineering team may be wrong, actively generates independent failure hypotheses, experimentally challenges the system, independently validates discoveries, and subjects all conclusions to hostile third-party review.

Its success is not measured by the number of green checks.

Its success is measured by the number of previously unknown weaknesses it discovers, the quality of the evidence it produces, and its ability to verify that those weaknesses have actually been eliminated.





# PART X — SHARED SERVER-SIDE AI CREDENTIAL AND USAGE REQUIREMENTS

## Mandatory server-side credential routing

All three autonomous research agents MUST use the existing authorized server-side Gemini API credential and provider integration already available to the Super Collective / AI Studio engineering environment.

This is a mandatory architectural requirement.

### 1. Reuse the existing server-side key

Before implementing agent invocation:

1. Inspect the existing Gemini Chief Engineer provider integration.
2. Trace how its server-side API credential is obtained.
3. Identify the existing authorized credential injection and request-routing mechanism.
4. Reuse that exact working integration for all three agents.
5. Preserve existing authentication, credential isolation, and provider configuration.
6. Do not replace the existing credential route with a newly created user-owned API key.
7. Do not request that the user paste an API key.
8. Do not create unnecessary duplicate credentials or provider configurations.

The agents must obtain access through the existing server-side provider abstraction.

### 2. Server-side-only credential handling

- Never expose the API key to browser JavaScript.
- Never return the key through an API response.
- Never write the key into frontend state, local storage, or browser-visible configuration.
- Never include the key in agent prompts, execution logs, test artifacts, or exported reports.
- Redact credentials from exceptions and diagnostic output.
- Preserve the existing secret-management mechanism.
- Ensure each agent invocation uses the authorized server-side route.

### 3. Shared provider infrastructure

All three agents must use the existing server-side provider integration.

Implement:
- Independent agent sessions.
- Independent conversation histories.
- Separate task contexts.
- Separate agent identities.
- Shared authorized credential infrastructure.
- Centralized provider error handling.
- Request correlation IDs.
- Usage and quota monitoring.

Agent independence must not require three separate API keys.

### 4. Usage and quota intelligence

Inspect the actual provider configuration and available usage information.

Determine and display:
- Whether the credential is system-provided or user-provided.
- The actual provider entitlement.
- Daily request limits, if any.
- Token limits, if any.
- Rate limits.
- Model availability.
- Actual billing responsibility, where observable.
- Provider errors and quota exhaustion.
- Whether usage is shared across the three agents.

Do not invent quota values or claim unlimited usage without verified evidence.

Do not claim that provider access is free unless the actual entitlement and billing arrangement establish that fact.

### 5. Autonomous operation under provider constraints

The scheduler must account for actual provider limits.

Implement:
- Coordinated request scheduling.
- Concurrency control.
- Backoff and retry.
- Quota exhaustion detection.
- Provider outage recovery.
- Persistent investigation queues.
- Fair request allocation between agents.
- Automatic resumption when provider capacity becomes available.

One agent must not exhaust shared capacity and prevent the other two from completing critical investigations.

### 6. Preserve the existing working integration

Before making changes, inspect the existing Gemini Chief Engineer request path and identify why its current server-side credential route works.

Do not remove, replace, or downgrade that integration.

Do not introduce a new authentication route simply because the three-agent architecture needs additional model invocations.

Reuse the existing provider abstraction and extend it to support three independent agent sessions.

### Acceptance criteria

- All three agents invoke the existing server-side Gemini provider.
- No API key reaches the browser.
- No user-supplied API key is required when the existing route is available.
- Each agent maintains independent context.
- Provider errors are correctly attributed to the relevant agent.
- Shared usage is monitored.
- Actual quota and billing status are reported accurately.
- Existing Gemini Chief Engineer functionality continues working.
- Automated tests verify credential isolation and provider integration.

