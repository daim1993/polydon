@echo off
cd /d "%~dp0"
if not exist "node_modules\electron\dist\electron.exe" call npm install
if not exist "node_modules\electron-updater" call npm install
node build.js --if-needed
if errorlevel 1 (
  echo.
  echo Polydon could not be built. Close any open Polydon window, check that Rust is installed, then try again.
  pause
  exit /b 1
)
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
