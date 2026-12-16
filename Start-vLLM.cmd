@rem #@title Printer Care - connect to an existing vLLM service
@rem #@markdown Enable a local vLLM endpoint without starting a cloud VM.
@echo off
rem Keep settings local to this launcher.
setlocal
rem Use an existing server or SSH tunnel on this computer.
if not defined MFP_VLLM_BASE_URL set "MFP_VLLM_BASE_URL=http://127.0.0.1:8000/v1"
rem Run the same local web application.
call "%~dp0Start.cmd"
rem Restore the original settings.
endlocal
