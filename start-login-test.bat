@echo off
cd /d "%~dp0"

REM ============================================
REM Tickwise TEST server (safe test credentials)
REM Login: admin@tickwise.test / testpass123
REM Close this window or press Ctrl+C to stop.
REM ============================================

if not exist dist\index.js (
  echo Build missing. Run this first:  npm run build
  pause
  exit /b 1
)

set NODE_ENV=production
set PORT=8890
set TICKWISE_ADMIN_EMAIL=admin@tickwise.test
set TICKWISE_ADMIN_PASSWORD=testpass123
set TICKWISE_SESSION_SECRET=local-test-secret-change-me

echo.
echo   Tickwise test server starting...
echo   Open:  http://localhost:8890
echo   Login: admin@tickwise.test  /  testpass123
echo   NOTE: if port 8777 has an old stale server, close that old terminal.
echo.
node dist/index.js
pause
