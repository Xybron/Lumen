@echo off
rem Rebuild the Lumen Windows installer. Options: -NoPull -Install -Smoke
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0build-windows.ps1" %*
exit /b %errorlevel%
