@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -Command "try {if((Invoke-RestMethod -Uri 'http://127.0.0.1:5190/healthz' -TimeoutSec 2).mode -eq 'local-beta-020'){ Start-Process 'http://127.0.0.1:5190/'; exit 0 }} catch {}; exit 1"
if not errorlevel 1 exit /b 0
node scripts/dev-accounts.mjs --beta
if errorlevel 1 pause
