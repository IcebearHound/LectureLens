@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  py -3 -m venv .venv || goto :end
)
".venv\Scripts\python.exe" -m pip install -r requirements-mt.txt || goto :end
echo QuickMT CPU runtime is ready. No model was downloaded.
echo Choose a model in the LectureLens translation panel to download it.
:end
pause
