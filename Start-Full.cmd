@rem #@title Printer Care - Full mode with local Python backend 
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
rem Verify that Python is available before launching the full app.
python -c "import sys; sys.exit(sys.version_info < (3,10))" >nul 2>&1
rem Explain the required tool if it is missing.
if errorlevel 1 (
  echo Install Python 3.10+ from https://www.python.org/ and add Python to PATH.
  pause
  exit /b 1
)
rem Install the local runtime if needed and prompt for optional Sol credentials.
python -B -X utf8 scripts/start_full.py
rem Leave the diagnosis visible if a dependency failed.
if errorlevel 1 pause
