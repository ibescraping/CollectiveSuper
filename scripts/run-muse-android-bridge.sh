#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "\${BASH_SOURCE[0]}")" && pwd)"
BRIDGE="\${SCRIPT_DIR}/../tools/muse_android_bridge.py"
LOG="\${HOME}/.local/state/muse-android-bridge/server.log"
TOKEN_FILE="\${HOME}/.local/state/muse-android-bridge/operator.token"
mkdir -p "$(dirname "$LOG")"
chmod 700 "$(dirname "$LOG")"
if [[ ! -f "$BRIDGE" ]]; then echo "Bridge script missing: $BRIDGE" >&2; exit 1; fi
if [[ -z "\${MUSE_ALLOWED_PACKAGES:-}" ]]; then
  echo "Set MUSE_ALLOWED_PACKAGES to package IDs of apps you own or are authorized to test." >&2
  echo "Example: MUSE_ALLOWED_PACKAGES=app.yourcompany.museclient" >&2
  exit 2
fi
if [[ -f "$TOKEN_FILE" ]]; then echo "Existing operator token file: $TOKEN_FILE"; else echo "A random operator token will be generated."; fi
python3 "$BRIDGE" 2>&1 | tee "$LOG"
if command -v xclip >/dev/null 2>&1; then xclip -selection clipboard -i "$LOG" >/dev/null 2>&1 || true; fi
