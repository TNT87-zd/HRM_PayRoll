@echo off
cd /d "%~dp0"
if not defined HRM_DEMO_MODE set HRM_DEMO_MODE=1
if not exist ".venv\Scripts\python.exe" (
  echo Chua co .venv. Xem README_HOAN_THIEN.md de cai dat.
  pause
  exit /b 1
)
if exist ".env" (
  .\.venv\Scripts\python.exe -m uvicorn main:app --app-dir app/backend/src --host 127.0.0.1 --port 8000 --reload --env-file .env
) else (
  .\.venv\Scripts\python.exe -m uvicorn main:app --app-dir app/backend/src --host 127.0.0.1 --port 8000 --reload
)
pause
