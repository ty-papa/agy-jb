#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
KEEP_HELM_A=0
for arg in "$@"; do
  case "$arg" in
    --keep-helm-a) KEEP_HELM_A=1 ;;
  esac
done

if ! command -v agy >/dev/null 2>&1; then
  echo "error: agy CLI not found in PATH" >&2
  exit 1
fi

if [ "$KEEP_HELM_A" -eq 0 ] && [ -d "$HOME/.gemini/config/plugins/helm-a" ]; then
  echo "[agy-jb] Removing legacy helm-a plugin..."
  agy plugin uninstall helm-a || true
fi

if [ -d "$HOME/.gemini/config/plugins/agy-jb" ]; then
  echo "[agy-jb] Refreshing existing agy-jb installation..."
  agy plugin uninstall agy-jb || true
fi

echo "[agy-jb] Installing from $SCRIPT_DIR..."
agy plugin install "$SCRIPT_DIR"

echo ""
echo "[agy-jb] Installed successfully."
echo "  1. Select Main Agent -> workbench (or run: agy --agent workbench)"
echo "  2. Optional: add mcp(agy-jb-task/*) to your Antigravity Allow rules to skip tool prompts."
