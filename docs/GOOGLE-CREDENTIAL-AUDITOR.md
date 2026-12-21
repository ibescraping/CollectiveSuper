# Google Credential Privilege Auditor

**Location:** Machines & Terminal → Google Key Audit  
**Purpose:** Compare up to five owner-authorized Google API keys against a standard Gemini API-key control and identify credential-type, API restriction, model-catalogue and direct project-IAM differences.

## Security model

The audit performs only these operations:

1. One GET request to the fixed Google Gemini models endpoint per supplied key, with the key sent in the x-goog-api-key header.
2. Optional read-only gcloud services api-keys describe for each supplied API-key resource ID.
3. Optional read-only gcloud projects get-iam-policy for the bound service account's direct project role bindings.

The application does not call generateContent, create or delete API keys, change IAM policy, launch containers, deploy Cloud Run resources, or attempt to bypass quota/rate limits. The key values are validated in memory, are never added to URLs or command arguments, are not written to the database, and are omitted from reports and logs. The API route is operator-authenticated and uses a small route-local JSON body limit before the generic parser.

The optional gcloud commands execute under the application runtime's existing authenticated identity. They do not authenticate as the submitted candidate key. The key string is never passed to gcloud; only the separately supplied project ID and API key resource ID are passed as arguments.

## Google credential semantics

Google documents two API-key types:

- **Standard key:** identifies a project for quota and billing and does not authenticate an IAM principal.
- **Authorization key:** is bound to a service account; calls to supported APIs are processed as that service account.

Google documents authorization-key support for the Gemini API (generativelanguage.googleapis.com) and Vertex AI (aiplatform.googleapis.com). The current support list does not establish Cloud Run Admin API authorization. A role such as roles/run.admin found on the bound service account is a sensitive IAM finding, but this tool does not claim that the submitted API key can call Cloud Run resource-management APIs.

Key type is confirmed only when the Google Cloud API Keys metadata lookup returns serviceAccountEmail. A prefix such as AQ. or AIza is not used as proof of key type.

## What the report proves

- Whether the key can reach the Gemini models.list endpoint.
- Which model resource names and supported generation methods the endpoint returned.
- Whether Google Cloud metadata identifies the key as standard or service-account-bound.
- Which API targets and application restriction classes Google returned.
- Which direct project-level IAM roles are bound to the service account.
- Whether those direct roles include sensitive roles such as Owner, Editor, Cloud Run Admin, Service Account User/Token Creator, Service Usage Admin, or Vertex AI Admin.
- Model-catalogue differences between each candidate and the baseline control.

## What the report does not prove

A successful models.list does not prove an actual generation request will succeed, a paid model entitlement exists, or a specific RPM/TPM/RPD quota is available. The report intentionally makes zero inference requests. A 429 response is classified from Google's response and may include quota metric/ID signals, but it is not interpreted as evidence that another credential should be used to evade the limit.

The IAM report contains direct project-level role bindings only. It does not resolve inherited organization/folder bindings, resource-level IAM policies, IAM Conditions at evaluation time, org policies, service perimeters, billing state, or quota overrides. Metadata and IAM results depend on the application runtime's gcloud identity and its read permissions.

Cloud Run create/deploy privileges are IAM permissions normally evaluated for an OAuth-authenticated principal. They are not inferred from Gemini API-key model access. No Cloud Run resource operation is attempted.

## Native platform baseline captured 2026-12-21

| Surface | Documented native capability | Entitlement boundary |
|---|---|---|
| AI Studio Build Mode | Full-stack web apps with React, Node.js runtime, npm packages, server-side secrets and live preview; native Android apps with Kotlin/Jetpack Compose and browser-based emulator preview. Firebase Auth/Firestore and GitHub sync are supported. | Web-app deployment to Cloud Run is a separate step and subject to Cloud Run quotas. Google support describes a daily Build allowance separate from standard Gemini API limits; exact entitlements can change. Android emulator preview is a development environment, not a Cloud Run resource entitlement. |
| Antigravity Individual | Free plan includes parallel background agents, subagents, browser use, scheduled tasks, app/CLI/IDE and included Gemini models. | Individual hosted-agent quota refreshes weekly. Personal Gemini API key in desktop app v2.38+ covers local conversations and commit-message generation only; cloud conversations and other features continue to use Antigravity plan quota. |
| Cloud Run | Services, jobs and container instances are provisioned through Cloud Run and its project/region resource APIs. | Resource and capacity quotas apply; quota increases require Google's supported process. API-key catalogue access does not create unlimited container capacity. |

## Interpreting extra privileges

- AUTHORIZATION_KEY means the key is a bearer credential for its bound service account on APIs that support authorization keys.
- Sensitive direct project roles indicate a potentially overprivileged service-account binding. This is a risk finding, not an exploitation result.
- STANDARD_KEY means the key itself has no IAM principal. It may still expose project quota/billing if leaked.
- Model catalogue differences are useful for provider routing diagnostics but do not prove a paid tier or generation entitlement.

## Safe architecture recommendations

1. Use a dedicated least-privilege service account for Gemini/Vertex inference and restrict authorization keys to the exact API service required.
2. Keep Cloud Run deployment on a separate, short-lived IAM-backed deploy identity with narrowly scoped permissions and explicit operator approval.
3. Build a bounded agent pool with per-agent scopes, lease expiry/fencing and a durable task ledger. Use the existing BIG5 message bus for signed agent coordination.
4. Keep routine coding and analysis on local Ollama where appropriate; use hosted Gemini for selected planning/review operations with explicit rate and spend budgets.
5. Avoid key rotation or project pooling as a response to quota exhaustion. Use documented quota adjustments or an approved paid plan.

## Read-only metadata prerequisites

For the optional metadata pass, the application runtime needs:
- Google Cloud CLI installed and authenticated.
- apikeys.keys.get (for example, via roles/serviceusage.apiKeysViewer) on the project.
- Permission to read the project's IAM policy if role inspection is required (resourcemanager.projects.getIamPolicy).

The UI accepts a project ID and API key resource ID for each credential. The API key resource ID is not the API key string.

## Official references

- https://docs.cloud.google.com/docs/authentication/api-keys
- https://discuss.ai.google.dev/t/ai-studio-build-quota-issue-is-blocking-an-active-platform-development-project/183399
- https://docs.cloud.google.com/docs/authentication/api-keys-best-practices
- https://docs.cloud.google.com/api-keys/docs/reference/rest/v2/projects.locations.keys
- https://docs.cloud.google.com/sdk/gcloud/reference/services/api-keys/describe
- https://ai.google.dev/gemini-api/docs/aistudio-build-mode
- https://antigravity.google/docs/plans/?app=antigravity
- https://antigravity.google/docs/models/?app=antigravity
- https://docs.cloud.google.com/run/quotas
