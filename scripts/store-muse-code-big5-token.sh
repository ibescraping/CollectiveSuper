#!/usr/bin/env bash
set -euo pipefail

TARGET_DIR="\${HOME}/.local/state/muse-android-bridge"
TARGET_FILE="\${TARGET_DIR}/big5-agent.token"
LOG_FILE="/tmp/muse-code-big5-token-store.log"

{
  echo "========== MUSE CODE BIG5 TOKEN INSTALL =========="
  date -Is

  mkdir -p "$TARGET_DIR"
  chmod 700 "$TARGET_DIR"

  if [[ "\${1:-}" == "--clipboard" ]]; then
    command -v xclip >/dev/null 2>&1 || {
      echo "xclip is required for --clipboard mode."
      exit 1
    }
    token="$(xclip -selection clipboard -o 2>/dev/null)"
  elif [[ $# -eq 0 ]]; then
    read -rsp "Paste the one-time Muse Code BIG5 token: " token
    echo
  else
    echo "Usage: bash scripts/store-muse-code-big5-token.sh [--clipboard]"
    exit 2
  fi

  token="\${token//$'\r'/}"
  token="\${token//$'\n'/}"
  [[ \${#token} -ge 40 ]] || {
    unset token
    echo "Token is empty or malformed; the destination file was left unchanged."
    exit 1
  }

  umask 077
  printf '%s' "$token" > "$TARGET_FILE"
  unset token
  chmod 600 "$TARGET_FILE"

  echo "Muse Code BIG5 token stored in the private local state directory."
  echo "Destination: $TARGET_FILE"
  echo "Permissions: directory 700, token file 600"
  echo "Token contents were not printed."
  echo "========== TOKEN INSTALL COMPLETE =========="
} 2>&1 | tee "$LOG_FILE"

if command -v xclip >/dev/null 2>&1; then
  xclip -selection clipboard -i "$LOG_FILE" >/dev/null 2>&1 &
fi
