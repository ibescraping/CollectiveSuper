#!/usr/bin/env bash
# Build and deploy a disposable, single-instance Cloud Run evaluation service.
# Production deployment is gated until the control-plane state has a durable shared backend.
set -euo pipefail

if [[ "${ALLOW_EPHEMERAL_CLOUD_RUN_STATE:-}" != "true" ]]; then
    echo "BLOCKED: the current control plane stores SQLite WAL data, signing-key material, worktrees, and artifacts on the instance filesystem." >&2
    echo "Cloud Run instance storage is ephemeral and is not shared across replicas." >&2
    echo "Production deployment requires the PERSIST-01 durable-state migration and its restart/replica tests." >&2
    echo "For a disposable single-instance evaluation only, explicitly set ALLOW_EPHEMERAL_CLOUD_RUN_STATE=true." >&2
    exit 1
fi

echo "=========================================================="
echo "Super Collective — Cloud Run Sandbox Evaluation Deployment"
echo "=========================================================="

if ! command -v gcloud &> /dev/null; then
    echo "ERROR: gcloud CLI is not found in PATH."
    echo "Run this script from an authenticated Google Cloud SDK environment."
    exit 1
fi

PROJECT_ID="$(gcloud config get-value project 2>/dev/null || true)"
if [[ -z "${PROJECT_ID}" || "${PROJECT_ID}" == "(unset)" ]]; then
    echo "ERROR: No active Google Cloud project selected."
    echo "Set your project using: gcloud config set project PROJECT_ID"
    exit 1
fi

REGION="${REGION:-us-central1}"
SERVICE_NAME="${SERVICE_NAME:-super-collective}"
SERVICE_ACCOUNT="${SERVICE_ACCOUNT:-super-collective-runner@${PROJECT_ID}.iam.gserviceaccount.com}"
IMAGE="gcr.io/${PROJECT_ID}/${SERVICE_NAME}:$(git rev-parse --short HEAD 2>/dev/null || date +%s)"

SECRETS="GEMINI_API_KEY=gemini-api-key:latest,SEF_SESSION_SECRET=sef-session-secret:latest,SEF_OPERATOR_PASSCODE=sef-operator-passcode:latest"

if [[ -n "${MODEL_API_KEY_SECRET:-}" ]]; then
    if [[ ! "${MODEL_API_KEY_SECRET}" =~ ^[A-Za-z0-9_-]{1,255}$ ]]; then
        echo "ERROR: MODEL_API_KEY_SECRET must be a valid Secret Manager secret ID." >&2
        exit 1
    fi
    SECRETS+=",MODEL_API_KEY=${MODEL_API_KEY_SECRET}:latest"
fi

if [[ -n "${SEF_KEY_ENCRYPTION_SECRET_NAME:-}" ]]; then
    if [[ ! "${SEF_KEY_ENCRYPTION_SECRET_NAME}" =~ ^[A-Za-z0-9_-]{1,255}$ ]]; then
        echo "ERROR: SEF_KEY_ENCRYPTION_SECRET_NAME must be a valid Secret Manager secret ID." >&2
        exit 1
    fi
    SECRETS+=",SEF_KEY_ENCRYPTION_SECRET=${SEF_KEY_ENCRYPTION_SECRET_NAME}:latest"
fi

echo "Project ID:      ${PROJECT_ID}"
echo "Region:          ${REGION}"
echo "Service Name:    ${SERVICE_NAME}"
echo "Service Account: ${SERVICE_ACCOUNT}"
echo "Image Target:    ${IMAGE}"
echo "State mode:      disposable / single instance"
echo ""

echo "==> Step 1: Building the pinned production container with Google Cloud Build..."
gcloud builds submit --tag "${IMAGE}" .

echo "==> Step 2: Deploying one disposable Cloud Run instance..."
gcloud beta run deploy "${SERVICE_NAME}" \
  --image "${IMAGE}" \
  --execution-environment gen2 \
  --sandbox-launcher \
  --region "${REGION}" \
  --platform managed \
  --cpu 2 \
  --memory 4Gi \
  --concurrency 16 \
  --timeout 900 \
  --min 1 \
  --max 1 \
  --service-account "${SERVICE_ACCOUNT}" \
  --set-secrets "${SECRETS}" \
  --set-env-vars "SEF_ALLOW_EPHEMERAL_STATE=true" \
  --port 3000 \
  --allow-unauthenticated

SERVICE_URL="$(gcloud run services describe "${SERVICE_NAME}" --region "${REGION}" --format="value(status.url)")"

echo ""
echo "=========================================================="
echo "DISPOSABLE EVALUATION DEPLOYMENT COMPLETED"
echo "Service URL: ${SERVICE_URL}"
echo "Verify backend status: curl -fsS ${SERVICE_URL}/api/terminal/backend/status"
echo "This instance uses ephemeral local state; do not use it for production data."
echo "=========================================================="
