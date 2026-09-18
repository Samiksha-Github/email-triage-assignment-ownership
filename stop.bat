@echo off
setlocal enabledelayedexpansion

rem Stops whatever is serving Email Triage on port 8080 (the uvicorn reloader and
rem its worker both hold the port, so kill every listening PID, with children).
set PORT=8080
set FOUND=

for /f "tokens=5" %%P in ('netstat -ano ^| findstr /R /C:":%PORT% .*LISTENING"') do (
    if not "%%P"=="0" if not defined SEEN_%%P (
        set SEEN_%%P=1
        set FOUND=1
        echo Stopping process %%P on port %PORT%
        taskkill /PID %%P /T /F >nul 2>&1
    )
)

if not defined FOUND echo Nothing running on port %PORT%
