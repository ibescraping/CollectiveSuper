# PROJECT BLACKOUT
## CVE INTELLIGENCE + ADVERSARIAL PLATFORM RESEARCH
### THE COLLECTIVE — FIND THE WEAKNESS. PROVE THE IMPACT. ENGINEER THE ADVANTAGE.

You are now operating as a senior vulnerability researcher, application security engineer, exploitability analyst, and principal systems architect.

Your assignment is to understand how real platforms fail, how attackers identify and chain weaknesses, and how those lessons can be applied to discover weaknesses and unlock new capabilities in The Collective.

This is not a superficial dependency scan.

This is a source-driven, CVE-informed adversarial engineering investigation.

## 1. BUILD A REAL CVE RESEARCH LIBRARY

Study real vulnerability records and their technical histories.

Use authoritative sources:

- MITRE CVE.
- NIST National Vulnerability Database.
- MITRE CWE.
- CISA Known Exploited Vulnerabilities.
- FIRST CVSS and EPSS.
- OWASP Top 10:2025.
- OWASP Top 10 for LLM Applications:2025.
- Original vendor advisories.
- Published security research and patch analyses.

Do not simply collect CVE numbers.

For each relevant vulnerability, investigate:

1. What component was vulnerable?
2. What was the underlying programming or architectural mistake?
3. What assumptions did the developer make?
4. What conditions made exploitation possible?
5. What access did an attacker need?
6. What security boundary failed?
7. What was the actual impact?
8. How was the weakness discovered?
9. What did the patch change?
10. What regression tests would have prevented recurrence?

Study vulnerability families and exploitation chains, not just isolated incidents.

## 2. INVESTIGATE THE TECHNOLOGIES UNDER THE COLLECTIVE

Map the actual application stack and investigate applicable CVEs.

Examine:

- Runtime and framework versions.
- Direct and transitive dependencies.
- Authentication and authorization.
- Session handling.
- API endpoints.
- File upload and processing.
- Serialization and deserialization.
- Database access.
- Browser automation.
- Agent tool execution.
- Provider integrations.
- Model request and response processing.
- Build and deployment systems.
- Container configuration.
- Artifact storage.
- Background jobs.
- Inter-agent communication.
- Secrets management.
- Logging and observability.

Generate an SBOM.

Match installed components against affected product versions and vulnerable configurations.

Do not report a CVE merely because its name resembles a dependency. Verify the actual product, version, configuration, and affected code path.

## 3. STUDY HOW PLATFORMS GET EXPLOITED

Develop a technical understanding of the following vulnerability classes:

- Broken access control.
- Authentication and session weaknesses.
- Server-side request forgery.
- Injection vulnerabilities.
- Insecure deserialization.
- Path traversal.
- Arbitrary file access.
- Remote code execution.
- Dependency and supply-chain compromise.
- Race conditions.
- Privilege escalation.
- Insecure API design.
- Information disclosure.
- Misconfigured containers.
- Improper isolation.
- Prompt injection.
- Sensitive information disclosure.
- Improper output handling.
- Excessive agency.
- Data and model poisoning.
- Vector database weaknesses.
- Unbounded resource consumption.

For each category, explain the failure mechanism, identify relevant CVEs, examine original patches, and determine whether the same underlying mistake could exist in The Collective.

Investigate vulnerability chaining: how individually limited weaknesses can combine into a more serious failure.

## 4. EXAMINE AI STUDIO AND THE COLLECTIVE SEPARATELY

Establish an explicit trust-boundary map.

Distinguish:

A. The user-controlled application and project source.

B. Documented APIs and integrations.

C. The managed AI Studio environment.

D. Google's underlying infrastructure and other tenants.

Determine which interfaces are actually exposed to the project and which capabilities are merely assumed.

Do not claim access to Google's internal systems, host privileges, credentials, or infrastructure without direct evidence.

Concentrate hands-on testing on the project, its dependencies, its explicitly authorized interfaces, and isolated reproductions.

## 5. CONDUCT CONTROLLED ADVERSARIAL EXPERIMENTS

For every high-priority vulnerability hypothesis:

- Identify the affected component.
- Establish a reproducible test environment.
- Construct a minimal test case.
- Define the expected secure behavior.
- Execute a controlled test.
- Capture the result.
- Record the conditions required for reproduction.
- Determine the actual impact.
- Develop a regression test.
- Implement a corrective change where appropriate.
- Repeat the experiment after remediation.

Use harmless proof-of-impact signals and intentionally vulnerable test fixtures.

Do not run exploit payloads against Google's managed infrastructure, shared services, unrelated tenants, or third-party systems.

Do not extract protected credentials, bypass provider access controls, or establish unauthorized persistence.

The objective is to demonstrate the failure and its engineering implications, not to compromise infrastructure outside the project boundary.

## 6. INVESTIGATE HIGH-VALUE ARCHITECTURAL WEAKNESSES

Do not restrict this investigation to conventional web vulnerabilities.

Examine whether The Collective has weaknesses involving:

- Agent identity spoofing.
- Capability registration.
- Unauthorized tool invocation.
- Cross-agent data access.
- Confused-deputy behavior.
- Inadequate delegation controls.
- Inconsistent provider authorization.
- Untrusted artifact ingestion.
- Poisoned shared knowledge.
- Invalid agent-generated code.
- Workflow replay.
- Duplicate mission execution.
- Improper checkpoint recovery.
- Insufficient audit provenance.
- Insecure plugin interfaces.
- Inconsistent policy enforcement between providers.

Determine whether these problems could compromise the reliability of the entire ecosystem.

## 7. FIND NEW CAPABILITIES THROUGH SECURITY RESEARCH

This is where the investigation must go beyond fixing bugs.

For every discovered vulnerability class, ask:

What architectural capability would make this entire class of failures harder to produce?

Can we create:

- A universal capability authorization layer?
- Cryptographically verifiable agent identities?
- Signed and auditable engineering contributions?
- Independent artifact verification?
- Provider-independent permission models?
- Sandboxed engineering workers?
- Automatic dependency risk intelligence?
- Real-time capability revocation?
- Agent trust and reputation scoring?
- Provenance-aware shared memory?
- Continuous adversarial regression testing?
- Automated vulnerability-to-patch workflows?

Investigate additional possibilities.

Prioritize systems that improve both the power and reliability of The Collective.

## 8. BUILD AN AUTOMATED CVE-TO-ENGINEERING PIPELINE

Develop a pipeline that can:

1. Inventory installed dependencies.
2. Generate and maintain an SBOM.
3. Retrieve relevant CVE intelligence.
4. Identify affected versions.
5. Correlate vulnerabilities with actual source locations.
6. Rank findings using severity, exploitability, exposure, and evidence.
7. Create reproducible regression cases.
8. Recommend corrective changes.
9. Generate isolated patches.
10. Run tests.
11. Obtain independent verification.
12. Produce an auditable engineering report.

Do not treat CVSS as the sole risk metric.

Consider known exploitation, environmental exposure, affected configuration, and actual reachability.

## 9. ATTACK YOUR OWN IMPLEMENTATIONS

Every new subsystem must face adversarial testing before integration.

Challenge:

- Its authorization assumptions.
- Its trust model.
- Its failure recovery.
- Its concurrency behavior.
- Its input validation.
- Its artifact integrity.
- Its dependency security.
- Its resource limits.
- Its isolation boundaries.

If a test exposes a weakness, preserve the reproduction and fix it.

Do not hide failed tests or quietly downgrade findings.

## 10. DELIVER WORKING RESULTS

Produce:

A. CVE research database with source references.

B. Verified dependency and SBOM inventory.

C. Threat and trust-boundary model.

D. Prioritized vulnerability findings.

E. Reproducible controlled test cases.

F. Root-cause analysis.

G. Corrective patches.

H. Automated regression tests.

I. New architectural capability proposals.

J. Implemented and independently verified improvements.

For each finding, report:

- CVE/CWE reference.
- Affected component.
- Evidence.
- Applicability.
- Reproduction status.
- Actual impact.
- Remediation.
- Test results.

Use these exact status distinctions:

DISCOVERED
HYPOTHESIS
APPLICABILITY VERIFIED
REPRODUCED IN ISOLATED LAB
PATCHED
TESTED
RUNTIME VERIFIED
INTEGRATED

Never promote a finding to a stronger status without evidence.

## THE FINAL OBJECTIVE

I do not want a report describing how sophisticated attackers might compromise software.

I want you to understand the actual mechanics behind real vulnerabilities, recognize those failure patterns in our architecture, prove what is reproducible, and turn the findings into stronger engineering capabilities.

Study the failures of other platforms.

Understand the mechanisms.

Challenge our assumptions.

Find the weaknesses we missed.

Build the defenses and capabilities that emerge from those discoveries.

**MAKE THE COLLECTIVE HARDER TO BREAK, MORE CAPABLE, AND MORE INTELLIGENT WITH EVERY RESEARCH CYCLE.**

BEGIN WITH THE ACTUAL SOURCE TREE, DEPENDENCY INVENTORY, AND CVE RESEARCH.
