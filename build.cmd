@echo off
setlocal
cd /d "%~dp0"
echo Read NOTICE.md before installing third-party dependencies.
choice /M "Install dependencies from npm and build locally"
if errorlevel 2 exit /b 1
call npm.cmd ci --ignore-scripts --include=dev --no-audit --no-fund
if errorlevel 1 goto failed
call npm.cmd run build
if errorlevel 1 goto failed
explorer.exe "%~dp0dist"
exit /b 0
:failed
echo Build failed. Check Node.js, npm and network access.
pause
exit /b 1
