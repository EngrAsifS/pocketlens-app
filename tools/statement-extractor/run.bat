@echo off
rem PocketLens statement extractor: double-click to run. Everything stays on this PC.
cd /d "%~dp0"
where py >nul 2>nul && (set PY=py -3) || (set PY=python)
if not exist .venv (
  echo Setting up, first run only...
  %PY% -m venv .venv || (echo Python 3.10+ is needed: run  winget install Python.Python.3.12  then try again. & pause & exit /b 1)
)
call .venv\Scripts\activate.bat
pip install -q -r requirements.txt
echo.
echo Make sure LM Studio is running with a model loaded and the server started (Developer tab).
echo.
set /p FOLDER=Drag your statements folder here and press Enter: 
python extract.py "%FOLDER:"=%"
pause
