@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  py -3 -m venv .venv || goto :end
)
".venv\Scripts\python.exe" -m pip install -r requirements-mt.txt || goto :end
".venv\Scripts\python.exe" -X utf8 -m server.install_mt
:end
pause
