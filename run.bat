
@echo off
setlocal

set SCRIPT_DIR=%~dp0
set BACKEND_DIR=%SCRIPT_DIR%backend
set PYTHON=%SCRIPT_DIR%.venv\Scripts\python.exe
set UVICORN=%SCRIPT_DIR%.venv\Scripts\uvicorn.exe

cd /d "%BACKEND_DIR%"

if not exist "token.json" (
    if exist "client_secret.json" (
        echo No token.json found. Running one-time OAuth setup...
        "%PYTHON%" setup_auth.py
    ) else (
        echo No client_secret.json found — starting in demo mode.
    )
)

echo Starting email triage server at http://localhost:8080
"%PYTHON%" -m uvicorn main:app --reload --port 8080
