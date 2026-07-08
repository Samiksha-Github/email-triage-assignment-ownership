#!/usr/bin/env bash
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$SCRIPT_DIR/backend"

# Prefer the project venv (like run.bat), but only if it actually has the deps —
# an empty .venv would otherwise shadow a working system Python.
if [ -x "$SCRIPT_DIR/.venv/bin/python" ] && "$SCRIPT_DIR/.venv/bin/python" -c "import uvicorn" 2>/dev/null; then
  PYTHON="$SCRIPT_DIR/.venv/bin/python"
else
  PYTHON="python3"
fi

cd "$BACKEND_DIR"

if [ ! -f "token.json" ]; then
  if [ -f "client_secret.json" ]; then
    echo "No token.json found. Running one-time OAuth setup..."
    "$PYTHON" setup_auth.py
  else
    echo "No client_secret.json found — starting in demo mode."
  fi
fi

echo "Starting email triage server at http://localhost:8080"
"$PYTHON" -m uvicorn main:app --reload --port 8080
