@echo off
chcp 65001 >nul
cd /d "%~dp0"
python app.py --host 127.0.0.1 --port 8899 --open %*
pause
