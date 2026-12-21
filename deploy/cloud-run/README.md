# Super Collective — Cloud Run Sandbox Deployment

## Release gate

The production container is now defined in the root `Dockerfile` and is built and smoke-tested by GitHub Actions. That closes the missing-container-build gap; it does **not** make the current control plane production-safe on Cloud Run. The application itself also checks the Cloud Run runtime environment and refuses production startup without the explicit disposable-state flag.

The application stores its SQLite database in WAL mode, Ed25519 identity material, task state, worktrees, and artifacts under `.data/sef`. Cloud Run service-instance storage is ephemeral and instance-local. The service manifest allows multiple instances, while this SQLite database and filesystem-backed identity store are not a shared multi-instance datastore.

**Production release remains blocked by PERSIST-01** until durable shared persistence, signing-key management, artifact storage, restart recovery, and multi-replica consistency have been implemented and tested. The deployment script refuses to deploy by default. Its explicit opt-in is limited to a disposable, single-instance evaluation deployment.

## 1. Runtime and image

The root `Dockerfile` defines the production image:

- Bun `1.5.0` runs the TypeScript server and matches the CI toolchain.
- Node.js `22.24.0` is available for Node-based sandbox tasks and npm tooling.
- Bash, Git, Python 3, curl, unzip, and CA certificates are installed for the supported local tooling.
- The image installs locked dependencies, builds the Vite frontend, and prunes development dependencies before the runtime stage.
- `.dockerignore` excludes local `.data`, `.env` files, `node_modules`, and the host's `dist` directory.

The CI workflow builds this Dockerfile and starts the resulting production container with synthetic test secrets. It checks the HTTP response and verifies the pinned Bun/Node runtimes, SQLite compatibility, and required command-line tools.

## 2. Google Cloud prerequisites

Use an authenticated Google Cloud SDK session and select the intended project:

```bash
gcloud config set project PROJECT_ID
gcloud services enable \
  run.googleapis.com \
  artifactregistry.googleapis.com \
  cloudbuild.googleapis.com \
  secretmanager.googleapis.com
```

Create the dedicated runtime service account:

```bash
gcloud iam service-accounts create super-collective-runner \
  --description="Service account for Super Collective execution service" \
  --display-name="Super Collective Runner"
```

Create the required secrets once. Keep `sef-session-secret` stable across ordinary releases; changing it invalidates existing signed operator and external-agent credentials.

```bash
openssl rand -hex 32 | gcloud secrets create sef-session-secret --data-file=-
OPERATOR_PASSCODE="$(openssl rand -hex 32)"
printf '%s' "$OPERATOR_PASSCODE" | gcloud secrets create sef-operator-passcode --data-file=-
printf 'Store this operator passcode in your password manager: %s\\n' "$OPERATOR_PASSCODE"
unset OPERATOR_PASSCODE
```

Add the Gemini provider key:

```bash
gcloud secrets create gemini-api-key --data-file=/secure/path/gemini-api-key
```

Grant the runtime identity access to the required secrets:

```bash
PROJECT_ID="$(gcloud config get-value project)"
SERVICE_ACCOUNT="super-collective-runner@${PROJECT_ID}.iam.gserviceaccount.com"
for secret in sef-session-secret sef-operator-passcode gemini-api-key; do
  gcloud secrets add-iam-policy-binding "$secret" \
    --member="serviceAccount:${SERVICE_ACCOUNT}" \
    --role="roles/secretmanager.secretAccessor"
done
```

Optional integrations use separate credentials:

- **Meta Realtime Voice relay:** create a Secret Manager secret for the server-side model key, grant the runtime service account access, then set `MODEL_API_KEY_SECRET=model-api-key` when invoking the evaluation deployment script. The secret is injected only into the server process; it is never a browser configuration value.
- **Persistent private-key wrapping:** set up a stable Secret Manager secret and pass its ID as `SEF_KEY_ENCRYPTION_SECRET_NAME`. This only protects key material at rest; it does not solve the underlying instance-local database and filesystem design.

For each optional secret, grant `roles/secretmanager.secretAccessor` to the same runtime service account. Never put secret values in the repository, image, command-line arguments, or browser configuration.

## 3. Disposable single-instance evaluation

The deployment script creates a commit-tagged image, selects the dedicated service account, configures the three required secrets, and constrains the service to one instance. Because local state is ephemeral, deployment requires an explicit opt-in:

```bash
export ALLOW_EPHEMERAL_CLOUD_RUN_STATE=true
export REGION=us-central1
export SERVICE_NAME=super-collective
export SERVICE_ACCOUNT="super-collective-runner@$(gcloud config get-value project).iam.gserviceaccount.com"
./scripts/deploy-cloud-run-sandbox.sh
```

Set `MODEL_API_KEY_SECRET` and/or `SEF_KEY_ENCRYPTION_SECRET_NAME` only after the corresponding Secret Manager secret exists and the runtime service account has access.

The shell opt-in enables the one-instance evaluation deployment and sets `SEF_ALLOW_EPHEMERAL_STATE=true` for the runtime startup gate. The runtime flag is intentionally absent from the Knative manifest. A service restart, replacement, or revision change can discard local database and file state. A single-instance limit avoids replica divergence during this temporary evaluation; it does not provide durability.

The Knative manifest at `deploy/cloud-run/service.yaml` is a configuration template. It still contains project-specific image and service-account fields and must not be applied as a production release while PERSIST-01 is open.

## MCP browser-origin allowlist

The Antigravity Streamable HTTP endpoint accepts origin-less native MCP clients. When an `Origin` header is present, the server requires an exact match against the origin derived from `APP_URL` or one of the comma-separated origins in `MCP_ALLOWED_ORIGINS`. Production browser origins must use HTTPS. Development mode additionally permits loopback origins on the configured `PORT` and Vite port 5173.

For a browser client hosted on a separate HTTPS origin, configure `MCP_ALLOWED_ORIGINS` with exact serialized origins such as `https://operator.example.com,https://console.example.com`. Wildcards, suffix matching, lookalike domains, credentials in URLs, and non-HTTPS production origins are rejected. Requests without an `Origin` header remain available to native MCP clients authenticated by bearer token.

Malformed JSON, oversized frames, and unsupported request encodings are returned as bounded JSON-RPC errors; Express parser internals are not exposed to callers.

## 4. Post-deployment checks

For a disposable evaluation, confirm the service URL and backend status:

```bash
SERVICE_URL="$(gcloud run services describe super-collective --region us-central1 --format='value(status.url)')"
curl --fail --show-error "${SERVICE_URL}/"
curl --fail --show-error "${SERVICE_URL}/api/terminal/backend/status"
```

The container runtime includes:

```bash
node --version
npm --version
bun --version
python3 --version
git --version
bash --version
```

The repository uses `bun.lock` and does not provide an npm `package-lock.json`. Use `bun install --frozen-lockfile`, `bun run lint`, `bun run test`, and `bun run build` for repository validation. The production image intentionally omits development dependencies; install them in a separate validation worktree before running TypeScript test commands inside a sandbox.

## 5. PERSIST-01 production requirements

Before production traffic or a multi-instance rollout:

1. Move the relational control-plane state to a transactional, shared database with an explicit schema-migration and backup/restore strategy.
2. Move artifacts and worktree outputs to durable storage with integrity checks and tenant-aware access control.
3. Replace the instance-local wrapping-key fallback with managed, stable key encryption and a tested rotation/recovery procedure.
4. Make worker leases, identity revocation, replay watermarks, and usage-ledger writes consistent across replicas.
5. Test restart, replacement, rollback, concurrent replica operation, and disaster recovery using synthetic identities and data.
6. Record the deployed image digest, runtime versions, migration level, backend health, and storage verification in release evidence.

Cloud Storage FUSE or any network-mounted filesystem must not be assumed to provide SQLite WAL locking semantics. Select a database designed for shared concurrent access instead of placing the current WAL database on an unverified file mount.

Until these checks pass, keep the PR in draft and use only disposable evaluation deployments.
