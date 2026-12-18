@echo off
rem Double-click to play. Installs dependencies and builds on first run.
cd /d "%~dp0"
if not exist node_modules (
  echo Installing dependencies, this happens once...
  call npm install || goto :fail
)
if not exist dist\index.html (
  echo Building the game...
  call npm run build || goto :fail
)
start "" "node_modules\electron\dist\electron.exe" .
exit /b 0
:fail
echo.
echo Something went wrong. Node.js 20 or newer is required: https://nodejs.org
pause
