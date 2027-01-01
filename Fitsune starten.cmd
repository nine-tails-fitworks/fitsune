@echo off
rem Starts Fitsune with a double click. A finished package brings its own Node in the folder "node".
chcp 65001 >nul
title Fitsune
cd /d "%~dp0"
if exist "node\node.exe" set "PATH=%~dp0node;%PATH%"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js fehlt. Installiere die LTS-Fassung von https://nodejs.org und starte diese Datei dann noch einmal.
  echo Node.js is missing. Install the LTS version from https://nodejs.org and start this file again.
  pause
  exit /b 1
)
node -e "const [a, b] = process.versions.node.split('.'); process.exit(a > 24 || (a == 24 && b >= 2) ? 0 : 1)"
if errorlevel 1 (
  echo Fitsune braucht Node.js 24.2 oder neuer. Hier ist diese Version:
  echo Fitsune needs Node.js 24.2 or newer. This is the version here:
  node --version
  echo https://nodejs.org
  pause
  exit /b 1
)
if not exist "node_modules" (
  call npm ci --omit=dev
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
node tools\start.ts
if errorlevel 1 pause
