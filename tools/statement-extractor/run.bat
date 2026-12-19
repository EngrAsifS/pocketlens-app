@echo off
rem PocketLens statement extractor: double-click to run. Everything stays on this PC.
cd /d "%~dp0"
where py >nul 2>nul && (set PY=py -3) || (set PY=python)
if not exist .venv (
  echo Setting up (first run only^)...
  %PY% -m venv .venv || (echo Python 3.10+ is needed: run  winget install Python.Python.3.12  then try again. & pause & exit /b 1)
)
call .venv\Scripts\activate.bat
pip install -q -r requirements.txt
if not exist words.txt (
  echo Your name>words.txt
  echo Your street>>words.txt
  echo Your city>>words.txt
  echo Opening words.txt: replace the lines with your name, street, city etc., save and close Notepad.
  notepad words.txt
)
set /p FOLDER=Drag your statements folder (e.g. Downloads\PocketLens) here and press Enter: 
set /p MODEL=Model name (Enter = first model your server lists): 
if "%MODEL%"=="" (python extract.py %FOLDER% --words words.txt) else (python extract.py %FOLDER% --words words.txt --model %MODEL%)
pause
