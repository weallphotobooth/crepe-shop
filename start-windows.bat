@echo off
title La Creperie - local test server
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required. Please install the LTS version from https://nodejs.org
  pause
  exit /b 1
)
echo [1/3] Installing dependencies (first run can take a minute)...
call npm install --no-audit --no-fund
if errorlevel 1 ( echo npm install failed & pause & exit /b 1 )
echo [2/3] Preparing the local database...
call npx wrangler d1 execute crepe-shop-db --local --file=migrations/0001_init.sql -y
echo [3/3] Starting the shop at http://localhost:8799  (close this window to stop)
start "" cmd /c "timeout /t 6 >nul & start http://localhost:8799"
call npx wrangler dev --port 8799
pause
