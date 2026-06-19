#!/usr/bin/env bash
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$SCRIPT_DIR/backend"

cd "$BACKEND_DIR"

if [ ! -f "token.json" ]; then
  echo "No token.json found. Running one-time OAuth setup..."
  python3 setup_auth.py
fi

echo "Starting email triage server at http://localhost:8080"
uvicorn main:app --reload --port 8080
