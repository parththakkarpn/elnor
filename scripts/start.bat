@echo off
setlocal enabledelayedexpansion

set SCRIPT_DIR=%~dp0
for %%I in ("%SCRIPT_DIR%..") do set ROOT_DIR=%%~fI
set BACKEND_DIR=%ROOT_DIR%\backend
set FRONTEND_DIR=%ROOT_DIR%\frontend
set VENV_DIR=%BACKEND_DIR%\.venv
set ELNOR_DEV_MODE=1

if not exist "%VENV_DIR%" (
    echo [Elnor] Creating Python virtual environment in backend\.venv...
    python -m venv "%VENV_DIR%"
    if errorlevel 1 (
        echo Error: Failed to create Python virtual environment. Ensure Python 3.11+ is installed.
        exit /b 1
    )
    "%VENV_DIR%\Scripts\python.exe" -m pip install --upgrade pip
    "%VENV_DIR%\Scripts\pip.exe" install -r "%BACKEND_DIR%\requirements.txt"
    if errorlevel 1 exit /b 1
)

if not exist "%FRONTEND_DIR%\node_modules" (
    echo [Elnor] Installing frontend dependencies...
    pushd "%FRONTEND_DIR%"
    call npm install
    if errorlevel 1 (
        popd
        exit /b 1
    )
    popd
)

echo [Elnor] Starting FastAPI backend on http://127.0.0.1:8000...
start "Elnor Backend" /D "%BACKEND_DIR%" cmd /k "set ELNOR_DEV_MODE=1 && .venv\Scripts\uvicorn.exe main:app --host 127.0.0.1 --port 8000"

echo [Elnor] Starting Vite frontend on http://localhost:5173...
start "Elnor Frontend" /D "%FRONTEND_DIR%" cmd /k "npm run dev"

echo Elnor running at http://localhost:5173
endlocal
