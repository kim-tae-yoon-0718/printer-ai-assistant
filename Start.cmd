@rem #@title Printer Care - Windows launcher
@rem #@markdown Check Node.js, then open this local app in the default browser.
@echo off
rem Resolve files from the extracted project folder.
cd /d "%~dp0"
rem Check for a compatible Node.js installation before starting.
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 ? 0 : 1)" >nul 2>&1
if errorlevel 1 (
  echo Install Node.js LTS ^(22 or newer^) from https://nodejs.org/ and restart Start.cmd.
  pause
  exit /b 1
)
rem Keep the local web app running while this window is open.
node server.cjs --open
rem Keep startup errors visible.
if errorlevel 1 pause
