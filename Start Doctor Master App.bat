@echo off
REM Doctor Master: rebuilds the database from the "Doctors Master" folder, then starts the server.
REM Settings (test / production, this PC / hospital network, HTTPS): config.json - see docs\DEPLOYMENT.md
cd /d "%~dp0"
python --version >nul 2>&1 || (echo Python 3.10 or newer is not installed or not on PATH - see docs\DEPLOYMENT.md & pause & exit /b 1)
echo Building database from the Doctors Master folder...
python tools\build_database.py || (echo Database build failed & pause & exit /b 1)
for /f "usebackq delims=" %%u in (`python -c "import json,os;c=json.load(open('config.json')) if os.path.exists('config.json') else {};print(('https' if c.get('certfile') else 'http')+'://127.0.0.1:'+str(c.get('port',8765))+'/')"`) do set APPURL=%%u
start "" %APPURL%
echo App running - close this window to stop it.
python tools\serve.py
