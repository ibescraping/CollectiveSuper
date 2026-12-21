#!/usr/bin/env bash
set -Eeuo pipefail

MODEL_ID="${OLLAMA_MODEL_ID:-qwen2.5:1.5b}"
OLLAMA_HOST_VALUE="${OLLAMA_HOST:-127.0.0.1:11434}"
MIN_MEMORY_MB="${ANTIGRAVITY_OLLAMA_MIN_MEMORY_MB:-4096}"
MIN_DISK_MB="${ANTIGRAVITY_OLLAMA_MIN_DISK_MB:-5120}"
LOG_DIR="${HOME}/.cache/super-collective-antigravity"
MODEL_DIR="${HOME}/.ollama/models"

mkdir -p "$LOG_DIR" "$MODEL_DIR"
chmod 700 "$LOG_DIR" "$HOME/.ollama"
case "$OLLAMA_HOST_VALUE" in
  127.0.0.1:*|localhost:*) ;;
  *) fail "Ollama must bind to loopback inside the Remote Agent workspace. Use 127.0.0.1 or localhost." ;;
esac

export OLLAMA_HOST="$OLLAMA_HOST_VALUE"
export OLLAMA_MODELS="$MODEL_DIR"
export OLLAMA_CONTEXT_LENGTH="${OLLAMA_CONTEXT_LENGTH:-8192}"

log() {
  printf '[antigravity-ollama-setup] %s\n' "$*"
}

fail() {
  log "ERROR: $*"
  exit 1
}

[[ "$(uname -s)" == "Linux" ]] || fail "This bootstrap requires a Linux Antigravity Remote Agent environment."
[[ "$(uname -m)" == "x86_64" || "$(uname -m)" == "aarch64" ]] || fail "Unsupported architecture: $(uname -m)."
command -v curl >/dev/null 2>&1 || fail "curl is required."
command -v df >/dev/null 2>&1 || fail "df is required."

MEMORY_MB="$(awk '/MemTotal:/ {print int($2 / 1024)}' /proc/meminfo)"
AVAILABLE_MEMORY_MB="$(awk '/MemAvailable:/ {print int($2 / 1024)}' /proc/meminfo)"
DISK_MB="$(df -Pm "$HOME" | awk 'NR == 2 {print $4}')"
[[ "$MEMORY_MB" =~ ^[0-9]+$ ]] || fail "Could not read total memory."
[[ "$AVAILABLE_MEMORY_MB" =~ ^[0-9]+$ ]] || fail "Could not read available memory."
[[ "$DISK_MB" =~ ^[0-9]+$ ]] || fail "Could not read free disk space."

log "Detected architecture=$(uname -m) total_memory=${MEMORY_MB}MiB available_memory=${AVAILABLE_MEMORY_MB}MiB home_free_disk=${DISK_MB}MiB model=$MODEL_ID"
(( MEMORY_MB >= MIN_MEMORY_MB )) || fail "Only ${MEMORY_MB}MiB total RAM is available; this setup requires at least ${MIN_MEMORY_MB}MiB."
(( AVAILABLE_MEMORY_MB >= 3072 )) || fail "Only ${AVAILABLE_MEMORY_MB}MiB RAM is currently available; at least 3072MiB is required before pulling a local model."
(( DISK_MB >= MIN_DISK_MB )) || fail "Only ${DISK_MB}MiB disk is available; this setup requires at least ${MIN_DISK_MB}MiB."

if ! command -v ollama >/dev/null 2>&1; then
  log "Installing Ollama using the official Linux installer."
  INSTALLER="$(mktemp)"
  trap 'rm -f "$INSTALLER"' EXIT
  curl --fail --silent --show-error --location https://ollama.com/install.sh -o "$INSTALLER"
  bash "$INSTALLER"
  rm -f "$INSTALLER"
  trap - EXIT
fi

command -v ollama >/dev/null 2>&1 || fail "Ollama installer completed without placing ollama on PATH."
ollama --version

if ! curl --fail --silent --show-error --max-time 2 "http://${OLLAMA_HOST_VALUE}/api/tags" >/dev/null 2>&1; then
  log "Starting the local Ollama server."
  nohup env OLLAMA_HOST="$OLLAMA_HOST_VALUE" OLLAMA_MODELS="$MODEL_DIR" OLLAMA_CONTEXT_LENGTH="$OLLAMA_CONTEXT_LENGTH" ollama serve >"$LOG_DIR/ollama.log" 2>&1 </dev/null &
  printf '%s\n' "$!" >"$LOG_DIR/ollama.pid"
fi

READY=0
for attempt in $(seq 1 60); do
  if curl --fail --silent --show-error --max-time 3 "http://${OLLAMA_HOST_VALUE}/api/tags" >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 2
done
(( READY == 1 )) || fail "Ollama API failed to become ready. See $LOG_DIR/ollama.log."

if ! ollama list | awk 'NR > 1 {print $1}' | grep -Fxq "$MODEL_ID"; then
  log "Pulling $MODEL_ID into this Remote Agent workspace."
  ollama pull "$MODEL_ID"
fi

ollama list | tee "$LOG_DIR/models.txt"
curl --fail --silent --show-error "http://${OLLAMA_HOST_VALUE}/api/tags" >"$LOG_DIR/tags.json"
log "Ollama is ready at http://${OLLAMA_HOST_VALUE}; model=$MODEL_ID."
log "Inference runs locally inside this Remote Agent environment. Model files are workspace-local and may need to be pulled again in a fresh Remote Agent conversation."
