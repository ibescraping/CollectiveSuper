# SUPER COLLECTIVE — PRODUCT ACTIVATION
## TURN PROJECT ASCENSION INTO A USABLE AI ENGINEERING APPLICATION

URGENT PRIORITY CHANGE.

The backend implementation has advanced substantially, but the user-facing application has not evolved sufficiently.

The application still looks and feels like the earlier project. The user cannot conveniently access a functioning built-in AI developer to continue building applications.

This is now the highest-priority problem.

**STOP expanding backend architecture. STOP adding security subsystems unless necessary to repair an existing defect. STOP creating additional infrastructure-only modules.**

The immediate mission is to turn the existing Super Collective implementation into a visually coherent, genuinely functional AI engineering workspace.

Read `/AGENTS.md` completely. Preserve its security requirements and existing working backend.

The existing visual design freeze must not prevent necessary functional interface integration. Preserve the current visual language; do not invent an unrelated redesign.

# OBJECTIVE 1 — BUILD THE MAIN ENGINEERING WORKSPACE

Make the main application feel like an actual AI software engineering environment.

Create a clear, accessible primary navigation structure:

1. Dashboard
2. AI Developer
3. Projects
4. Missions & Agents
5. Machines & Terminal
6. Models & Providers
7. Knowledge Exchange
8. Activity & Verification

Consolidate or reorganize existing navigation where necessary.

Do not leave the new SEF capabilities buried inside backend modules.

The user must be able to see and operate the capabilities already implemented.

# OBJECTIVE 2 — MAKE THE AI DEVELOPER THE CENTER OF THE APPLICATION

This is the most important requirement.

Build a prominent, fully functional AI Developer workspace.

It must include:

- Persistent conversation history.
- Chat composer.
- Streaming responses where supported.
- Current project selection.
- Project context.
- Mission creation and delegation.
- Tool execution history.
- File changes and diffs.
- Build and test results.
- Approval controls.
- Error recovery.
- Clear model/provider status.

The existing Gemini Chief Engineer must become accessible directly from this workspace.

Do not create a decorative chatbot that merely returns generic text.

## Preserve the existing Gemini integration

Inspect and reuse the actual server-side Gemini inference implementation.

Preserve the existing system-provided Gemini credential and inference path where available.

Do not replace it with a newly invented user-owned API key requirement.

Do not expose credentials to the browser.

Test a real model request.

If the existing system-provided route is no longer available, identify the actual failure and display it honestly. Do not simulate a successful AI response.

## Make the AI developer capable of real engineering work

Expose actual authorized tools to the Chief Engineer:

- Inspect the current project.
- List project files.
- Read source files.
- Search source code.
- Understand architecture.
- Inspect dependencies.
- Create engineering missions.
- Assign specialist agents.
- Propose source modifications.
- Show code diffs.
- Apply approved changes.
- Execute builds and tests through a real authorized worker.
- Inspect test failures.
- Propose corrective patches.
- Verify completed changes.
- Generate deliverables.

Use the existing SEF infrastructure, BIG5, project intelligence and workforce services.

Do not create duplicate implementations.

Implement proper conversation/session context so the user does not have to restate the project or previous tasks on every message.

# OBJECTIVE 3 — BUILD A REAL ENGINEERING DASHBOARD

The landing page must immediately communicate what Super Collective actually contains and whether it is operational.

Display live data from existing APIs:

- Current project.
- Current AI provider and availability.
- Chief Engineer status.
- Registered machines.
- Live worker processes.
- Active missions.
- Available specialist roles.
- Active terminal sessions.
- Recent builds and tests.
- Verified artifacts.
- Knowledge packages.
- Security events.
- Failed and blocked operations.

Every number must come from actual backend data.

No fabricated workers, fake connected models, hardcoded success indicators or placeholder metrics.

Make unavailable capabilities visibly distinguishable from operational capabilities.

# OBJECTIVE 4 — MISSIONS & AGENTS WORKSPACE

Create a usable mission management interface.

The user must be able to:

- Create an engineering mission.
- Specify its objective.
- Select an autonomy mode.
- Assign specialist workers.
- Monitor execution.
- See each worker's real status.
- Read progress and logs.
- Inspect generated artifacts.
- Review proposed changes.
- Approve or reject changes.
- Inspect test evidence.
- Recover failed work.

Show meaningful mission lifecycle states.

Make it possible to distinguish local child-process workers from independently deployed remote machines.

Do not represent three roles in one process as three independent machines.

# OBJECTIVE 5 — MAKE PROJECT INTELLIGENCE VISIBLE

Expose the Project Intelligence Engine.

Build usable views for:

- Project Passport.
- Architecture map.
- File inventory.
- Dependency graph.
- API and route inventory.
- Source search.
- Functions and components.
- Change impact analysis.
- Known bugs.
- Engineering decisions.
- Verified fixes.
- Outstanding issues.

Connect the views to the actual existing backend.

# OBJECTIVE 6 — TERMINAL AND MACHINE MANAGEMENT

Expose the existing terminal architecture in a useful interface.

Show available execution targets separately:

- AI Studio development container.
- Cloud Run Sandbox.
- Owned Linux VM.
- Enrolled remote Linux machines.

Show actual connection state.

Provide session management and terminal controls for authorized, operational targets.

Do not hide BACKEND_UNAVAILABLE or represent a disconnected machine as available.

The user must be able to see exactly which execution machine is performing a task.

# OBJECTIVE 7 — MODELS AND KNOWLEDGE

Make model capability states understandable.

Distinguish:

- Discovered.
- Supported.
- Configured.
- Authenticated.
- Available.
- Tested.
- Operational.

Show actual provider errors and missing requirements.

Expose the Knowledge Exchange with provenance, verification status, integrity information, license and artifact retrieval.

Do not imply hundreds of operational models merely because the architecture supports provider adapters.

# OBJECTIVE 8 — PRODUCT QUALITY

The application must be substantially more usable and visually coherent than the previous version.

Requirements:

- Clear information hierarchy.
- Professional engineering-workspace design.
- Responsive layouts.
- Accessible controls.
- Useful empty states.
- Loading states.
- Actionable error states.
- Search and filtering where useful.
- Keyboard-friendly interactions.
- Clear visual differentiation between running, completed, failed and blocked operations.

Use existing design-system components and preserve the current visual identity.

Do not produce another generic dashboard filled with cards that have no meaningful functionality.

# OBJECTIVE 9 — END-TO-END ACCEPTANCE

The user must be able to demonstrate this journey through the actual UI:

1. Open Super Collective.
2. See the engineering dashboard.
3. Open AI Developer.
4. Establish a real Gemini Chief Engineer session through the existing authorized inference route.
5. Ask the agent to inspect the current project.
6. Receive a genuine model-generated analysis.
7. Ask it to propose an actual code improvement.
8. Inspect the proposed diff.
9. Approve the change.
10. Have the authorized engineering worker apply it.
11. Run actual tests and build.
12. See the results and generated artifact in the application.

If the necessary model credential or execution worker is unavailable, clearly report the missing dependency rather than simulating success.

Also test the entire workflow in a real browser at desktop and mobile widths.

# IMPLEMENTATION PRIORITY

Complete this in the following order:

P0 — Functional AI Developer and Gemini integration.

P1 — Main engineering dashboard and navigation.

P2 — Missions, agents and project intelligence interfaces.

P3 — Terminal, machines, models and Knowledge Exchange integration.

P4 — Browser QA, accessibility, regression testing and visual refinement.

Do not spend this build cycle creating additional backend abstractions unless required to make these workflows function.

# IMPORTANT

Preserve:
- BIG5 cryptographic identity.
- SQLite/WAL persistence.
- Existing authentication and authorization.
- Encrypted key storage.
- Tenant isolation.
- Protected workspaces.
- Existing Gemini server-side inference.
- Existing terminal security.
- All passing regression tests.

Do not weaken security to make the UI appear functional.

Do not modify protected release archives.

Do not interact with `SuperCollective.tar`.

# DEFINITION OF DONE

When the user opens Super Collective, they immediately see a functional engineering environment.

They can open the built-in AI Developer, communicate with the actual authorized Gemini Chief Engineer, inspect projects, request engineering work, review code modifications, approve changes, execute tests and monitor the results.

The backend capabilities developed during Project Ascension must become accessible through the application rather than remaining hidden in source files and API routes.

Deliver the actual working interface, not another architectural report.

**THE APPLICATION MUST FINALLY FEEL LIKE SUPER COLLECTIVE.**
