@echo off
cd /d "%~dp0"
if not exist "node_modules\electron\dist\electron.exe" call npm install
if not exist "target\release\polydon.exe" node build.js
if not exist "target\release\drop_target.exe" node build.js
if not exist "ui\bundle.js" node build.js
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."

