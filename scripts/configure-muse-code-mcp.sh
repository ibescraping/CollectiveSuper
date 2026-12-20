#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "\${BASH_SOURCE[0]}")/.." && pwd)"
LOG="/tmp/configure-muse-code-mcp.log"

{
  python3 "$ROOT/scripts/configure-muse-code-mcp.py" "$@"
  echo
  echo "MUSE CODE MCP CONFIGURATION COMPLETE"
} 2>&1 | tee "$LOG"

if command -v xclip >/dev/null 2>&1; then
  xclip -selection clipboard -i "$LOG" >/dev/null 2>&1 &
fi
