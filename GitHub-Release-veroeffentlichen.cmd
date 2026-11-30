@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0release\publish-github-release.ps1" %*
if errorlevel 1 (
  echo.
  echo GitHub-Veröffentlichung fehlgeschlagen. Details stehen oben.
  pause
  exit /b 1
)
echo.
echo GitHub-Release erfolgreich veröffentlicht.
pause
