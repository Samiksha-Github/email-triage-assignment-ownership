
@echo off
setlocal

set SCRIPT_DIR=%~dp0
set BACKEND_DIR=%SCRIPT_DIR%backend

cd /d "%BACKEND_DIR%"

if not exist "token.json" (
    echo No token.json found. Running one-time OAuth setup...
    python setup_auth.py
)

echo Starting email triage server at http://localhost:8080
uvicorn main:app --reload --port 8080
