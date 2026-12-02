@echo off
setlocal
set "LUMEN_CHECK_APP=%~1"
if not defined LUMEN_CHECK_APP set "LUMEN_CHECK_APP=%LOCALAPPDATA%\Programs\Lumen\Lumen.exe"
if not exist "%LUMEN_CHECK_APP%" (
  echo Install the supplied Lumen test installer first.
  echo For a custom installation, drag its installed Lumen.exe onto this file.
  pause
  exit /b 1
)
for %%I in ("%LUMEN_CHECK_APP%") do set "LUMEN_CHECK_ROOT=%%~dpI"
if not exist "%LUMEN_CHECK_ROOT%resources\runtime\node.exe" (
  echo The installation is missing its bundled Node runtime.
  pause
  exit /b 1
)
"%LUMEN_CHECK_ROOT%resources\runtime\node.exe" "%~dp0windows-hardware-test.mjs" "%LUMEN_CHECK_APP%"
set "LUMEN_CHECK_EXIT=%errorlevel%"
echo.
pause
exit /b %LUMEN_CHECK_EXIT%
