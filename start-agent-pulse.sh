#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 22.5+ is required. Install from https://nodejs.org"
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "[1/3] Installing dependencies (first run only)..."
  npm install
fi

if [ ! -f "dist/index.html" ]; then
  echo "[2/3] Building dashboard UI (first run only)..."
  npm run build
fi

echo "[3/3] Starting Agent Pulse at http://127.0.0.1:4310 ..."
exec node --max-old-space-size=140 bin/pulse.mjs --open
