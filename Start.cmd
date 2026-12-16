@rem #@title Printer Care - Node.js 22.13+
@rem #@markdown Checks Node.js and opens the local app in your browser.
@echo off
rem Use this folder even if the shortcut was opened elsewhere.
cd /d "%~dp0"
rem Require the built-in SQLite module.
node -e "require('node:sqlite')" >nul 2>&1
rem Show installation help if the runtime is missing.
if errorlevel 1 (
  echo Install Node.js 24 LTS from https://nodejs.org/ and retry.
  pause
  exit /b 1
)
rem Open the offline choice app only.
node server.cjs --open
rem Keep errors on screen for troubleshooting.
if errorlevel 1 pause
