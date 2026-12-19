@echo off
REM TerraFleet quick start on Windows (needs Python 3.11+ installed)
cd /d %~dp0backend
if not exist .venv ( python -m venv .venv )
call .venv\Scripts\activate
pip install -r requirements.txt
start "" http://localhost:8000
uvicorn app.main:app --port 8000
