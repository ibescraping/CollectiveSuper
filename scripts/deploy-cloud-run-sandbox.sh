#!/usr/bin/env bash
# Deploy Super Collective to Cloud Run with Sandbox Launcher
set -euo pipefail

echo "=========================================================="
echo "Super Collective — Cloud Run Sandbox Deployment Script"
echo "=========================================================="

if ! command -v gcloud &> /dev/null; then
    echo "ERROR: gcloud CLI is not found in PATH."
    echo "Please install the Google Cloud SDK or run this script inside Google Cloud Shell."
    exit 1
fi

PROJECT_ID=$(gcloud config get-value project 2>/dev/null || echo "")
if [[ -z "${PROJECT_ID}" || "${PROJECT_ID}" == "(unset)" ]]; then
    echo "ERROR: No active Google Cloud project selected."
    echo "Set your project using: gcloud config set project YOUR_PROJECT_ID"
    exit 1
fi

REGION="${REGION:-us-central1}"
SERVICE_NAME="${SERVICE_NAME:-super-collective}"
IMAGE="gcr.io/${PROJECT_ID}/${SERVICE_NAME}:$(git rev-parse --short HEAD 2>/dev/null || date +%s)"

echo "Project ID:    ${PROJECT_ID}"
echo "Region:        ${REGION}"
echo "Service Name:  ${SERVICE_NAME}"
echo "Image Target:  ${IMAGE}"
echo ""

echo "==> Step 1: Building container with Google Cloud Build..."
gcloud builds submit --tag "${IMAGE}" .

echo "==> Step 2: Deploying to Cloud Run with --sandbox-launcher..."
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
  --set-secrets "GEMINI_API_KEY=gemini-api-key:latest,SEF_SESSION_SECRET=sef-session-secret:latest,SEF_OPERATOR_PASSCODE=sef-operator-passcode:latest" \
  --port 3000 \
  --allow-unauthenticated

SERVICE_URL=$(gcloud run services describe "${SERVICE_NAME}" --region "${REGION}" --format="value(status.url)")

echo ""
echo "=========================================================="
echo "DEPLOYMENT COMPLETED"
echo "Service URL: ${SERVICE_URL}"
echo "Verify Sandbox Status:"
echo "curl -s ${SERVICE_URL}/api/terminal/backend/status"
echo "=========================================================="
