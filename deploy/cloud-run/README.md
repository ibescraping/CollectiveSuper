# Super Collective — Cloud Run Sandbox Deployment Guide

This guide documents the authoritative deployment procedure to run Super Collective on a Google Cloud Run service with Cloud Run Sandbox support enabled.

---

## 1. Prerequisites

1. **Google Cloud Project**: Active project with billing enabled (`PROJECT_ID`).
2. **Enabled APIs**:
   ```bash
   gcloud services enable \
     run.googleapis.com \
     artifactregistry.googleapis.com \
     cloudbuild.googleapis.com \
     secretmanager.googleapis.com
   ```
3. **Dedicated Service Account**:
   ```bash
   gcloud iam service-accounts create super-collective-runner \
     --description="Service account for Super Collective execution service" \
     --display-name="Super Collective Runner"
   ```
4. **Secret Configuration**:
   Create the session-signing secret once. Keep it stable across deployments and instances; rotating it invalidates all existing operator and external-agent tokens.
   ```bash
   openssl rand -hex 32 | gcloud secrets create sef-session-secret --data-file=-
   OPERATOR_PASSCODE="$(openssl rand -hex 32)"
   printf '%s' "$OPERATOR_PASSCODE" | gcloud secrets create sef-operator-passcode --data-file=-
   printf 'Store this operator passcode in your password manager: %s\\n' "$OPERATOR_PASSCODE"
   unset OPERATOR_PASSCODE
   echo -n "YOUR_GEMINI_API_KEY" | gcloud secrets create gemini-api-key --data-file=-
   gcloud secrets add-iam-policy-binding sef-session-secret \
     --member="serviceAccount:super-collective-runner@${PROJECT_ID}.iam.gserviceaccount.com" \
     --role="roles/secretmanager.secretAccessor"
   gcloud secrets add-iam-policy-binding sef-operator-passcode \
     --member="serviceAccount:super-collective-runner@${PROJECT_ID}.iam.gserviceaccount.com" \
     --role="roles/secretmanager.secretAccessor"
   gcloud secrets add-iam-policy-binding gemini-api-key \
     --member="serviceAccount:super-collective-runner@${PROJECT_ID}.iam.gserviceaccount.com" \
     --role="roles/secretmanager.secretAccessor"
   ```
   The application refuses to start in production when `SEF_SESSION_SECRET` is missing or shorter than 32 bytes, or when `SEF_OPERATOR_PASSCODE` is missing or shorter than 16 bytes. The public first-claim route is disabled in production. Do not generate new secrets during each deployment. For deliberate rotation, add a new Secret Manager version and plan to re-enroll external agents and sign in again. The audience-bound token format change also requires existing operator sessions and external-agent tokens to be reissued once when this branch is deployed.

---

## 2. Container Build & Push

Build the container image using Google Cloud Build:

```bash
export PROJECT_ID=$(gcloud config get-value project)
export REGION=us-central1
export IMAGE="gcr.io/${PROJECT_ID}/super-collective:latest"

gcloud builds submit --tag "${IMAGE}" .
```

---

## 3. Deploy to Cloud Run with Sandbox Launcher

Deploy using `gcloud beta run deploy` with the `--sandbox-launcher` flag and second-generation execution environment (`--execution-environment gen2`):

```bash
gcloud beta run deploy super-collective \
  --image "${IMAGE}" \
  --execution-environment gen2 \
  --sandbox-launcher \
  --region "${REGION}" \
  --platform managed \
  --cpu 2 \
  --memory 4Gi \
  --concurrency 16 \
  --timeout 900 \
  --service-account "super-collective-runner@${PROJECT_ID}.iam.gserviceaccount.com" \
  --set-secrets "GEMINI_API_KEY=gemini-api-key:latest,SEF_SESSION_SECRET=sef-session-secret:latest,SEF_OPERATOR_PASSCODE=sef-operator-passcode:latest" \
  --port 3000 \
  --allow-unauthenticated
```

Alternatively, apply the Knative manifest:

```bash
sed -i "s/YOUR_GCP_PROJECT_ID/${PROJECT_ID}/g" deploy/cloud-run/service.yaml
gcloud run services replace deploy/cloud-run/service.yaml --region "${REGION}"
```

---

## 4. Post-Deployment Verification

Once deployed, access the service URL (`https://super-collective-xxx.run.app`):

1. **Verify Sandbox Executable**:
   The application automatically checks for `/usr/local/gcp/bin/sandbox`.
2. **Backend Status**:
   `GET /api/terminal/backend/status` must transition from `BACKEND_UNAVAILABLE` to `READY` with `executionMode: "in-process-cli"`.
3. **Execute In-Sandbox Verification**:
   The terminal executes:
   - `id`
   - `whoami`
   - `pwd`
   - `node --version`
   - `npm --version`
4. **Agent Coordination**:
   The Gemini Chief Engineer can now delegate task execution (`npm ci`, `npx tsc --noEmit`, `npm run build`, `npm test`) through `/usr/local/gcp/bin/sandbox exec <SANDBOX_ID> -- <COMMAND>`.
