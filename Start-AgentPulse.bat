@echo off
setlocal
title Agent Pulse — Launcher
cd /d "%~dp0"

echo.
echo   =============================================
echo     Agent Pulse — Local AI Agent Monitor
echo   =============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo   [!] Node.js 22.5+ is required to run from source.
  echo       Download it at: https://nodejs.org
  echo       Or download the standalone Windows ZIP from GitHub Releases
  echo       (no Node.js or .NET required!).
  echo.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo   [1/3] Installing dependencies ^(first time only^)...
  call npm install
  if errorlevel 1 (
    echo   [!] npm install failed.
    pause
    exit /b 1
  )
)

if not exist "dist\index.html" (
  echo   [2/3] Building dashboard UI ^(first time only^)...
  call npm run build
  if errorlevel 1 (
    echo   [!] Build failed.
    pause
    exit /b 1
  )
)

echo   [3/3] Starting Agent Pulse at http://127.0.0.1:4310 ...
echo         Keep this window open while monitoring, or press Ctrl+C to stop.
echo.
node --max-old-space-size=140 bin/pulse.mjs --open
pause
