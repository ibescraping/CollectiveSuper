#!/usr/bin/env bash
set -uo pipefail
LOG="/tmp/muse-android-frida-preflight.txt"
{
  echo "========== MUSE ANDROID / FRIDA PREFLIGHT =========="
  date -Is
  echo
  echo "=== HOST ==="
  uname -srm
  python3 --version 2>&1
  echo
  echo "=== ADB ==="
  if command -v adb >/dev/null 2>&1; then adb version; adb devices -l; else echo "adb: not installed"; fi
  echo
  echo "=== FRIDA ==="
  if command -v frida >/dev/null 2>&1; then frida --version; command -v frida; else echo "frida: not installed"; fi
  if command -v frida-ps >/dev/null 2>&1; then command -v frida-ps; fi
  echo
  echo "=== DEVICE DETAILS ==="
  if command -v adb >/dev/null 2>&1; then
    while read -r serial state rest; do
      [ "\${state:-}" = "device" ] || continue
      echo "DEVICE=$serial"
      for prop in ro.product.model ro.product.cpu.abilist ro.build.version.release ro.build.version.sdk ro.build.type ro.debuggable; do
        printf '%s=' "$prop"
        adb -s "$serial" shell getprop "$prop" 2>/dev/null | tr -d '\r'
      done
      echo "--- Frida server process ---"
      adb -s "$serial" shell ps -A 2>/dev/null | grep -i '[f]rida-server' || true
    done < <(adb devices | tail -n +2)
  fi
  echo
  echo "=== TEST TARGET POLICY ==="
  echo "Only explicitly allowlisted apps owned by the operator are eligible."
  echo "Meta consumer apps and Android/Google system packages are blocked."
  echo
  echo "========== PREFLIGHT COMPLETE =========="
} 2>&1 | tee "$LOG"
if command -v xclip >/dev/null 2>&1; then xclip -selection clipboard -i "$LOG" >/dev/null 2>&1 || true; fi
