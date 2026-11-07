@echo off
set "paperNode=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if not exist "%paperNode%" set "paperNode=node"
"%paperNode%" "%~dp0scripts\dev-accounts.mjs"
pause
