#!/usr/bin/env bash
# TerraFleet quick start on macOS/Linux (needs Python 3.11+)
set -e
cd "$(dirname "$0")/backend"
[ -d .venv ] || python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
echo "Open http://localhost:8000"
uvicorn app.main:app --port 8000
