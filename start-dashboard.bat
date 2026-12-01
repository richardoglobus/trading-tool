@echo off
cd /d "%~dp0"

REM ============================================
REM Tickwise dashboard for LOCAL / PHONE testing
REM Demo mode, opens without login (local preview)
REM Ctrl+C or close window to stop.
REM ============================================

if not exist node_modules\.bin\tsx (
  echo Dependencies missing. Run this first:  npm install
  pause
  exit /b 1
)

echo.
echo   Tickwise dashboard starting...
echo   On this PC:   http://localhost:8778
echo   On your phone (same WiFi): http://YOUR-PC-IP:8778
echo.
echo   To find YOUR-PC-IP: open a new cmd window, type  ipconfig
echo   and look for "IPv4 Address" (like 192.168.1.42)
set NODE_ENV=development
set TICKWISE_DEV_BYPASS=1
set PORT=8778
echo.
node node_modules\.bin\tsx server\_core\index.ts
pause
