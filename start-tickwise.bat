@echo off
cd /d "%~dp0"

REM ============================================
REM Tickwise LIVE server — reads settings from .env
REM (same folder as this file). Edit .env to add
REM your Deriv API token, then run this file.
REM Close this window or press Ctrl+C to stop.
REM ============================================

if not exist dist\index.js (
  echo Build missing. Run this first:  npm run build
  pause
  exit /b 1
)

if not exist .env (
  echo .env file not found next to this script. Create it first.
  pause
  exit /b 1
)

findstr /b "TICKWISE_DERIV_API_TOKEN= " .env >nul && (
  echo.
  echo   WARNING: your Deriv API token is not set yet!
  echo   Open the .env file in this folder and paste your token
  echo   after TICKWISE_DERIV_API_TOKEN= then run this again.
  echo.
)

echo.
echo   Tickwise is starting...
echo   Open:  http://localhost:8891
echo   Login: admin@tickwise.test  /  testpass123
echo   Then:  Bot Lab  -^>  Live button
echo.
node dist/index.js
pause
