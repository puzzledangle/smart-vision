@echo off
setlocal enabledelayedexpansion

echo ========================================================
echo   Smart Vision // Automated Setup ^& Launch Script
echo ========================================================
echo.

:: 1. Check Python installation
where python >nul 2>nul
if %ERRORLEVEL% neq 0 (
    echo [ERROR] Python was not found in your system PATH.
    echo Please install Python 3.10, 3.11, or 3.12 from https://python.org
    pause
    exit /b 1
)

:: 2. Create virtual environment if not present
if not exist ".venv" (
    echo [*] Creating virtual environment (.venv)...
    python -m venv .venv
    if %ERRORLEVEL% neq 0 (
        echo [ERROR] Failed to create virtual environment.
        pause
        exit /b 1
    )
)

:: 3. Activate virtual environment
call .venv\Scripts\activate.bat

:: 4. Upgrade pip and install requirements
echo [*] Upgrading pip...
python -m pip install --upgrade pip

echo [*] Installing dependencies from requirements.txt...
python -m pip install -r requirements.txt
if %ERRORLEVEL% neq 0 (
    echo [WARNING] Encountered issues installing some packages. Retrying core dependencies...
    python -m pip install ultralytics fastapi "uvicorn[standard]" python-multipart opencv-python numpy pydantic-settings websockets imageio-ffmpeg pytest
)

:: 5. Copy environment file if not present
if not exist ".env" (
    echo [*] Generating default .env configuration...
    copy .env.example .env >nul
)

:: 6. Launch web dashboard
echo.
echo ========================================================
echo   [OK] Setup complete! Starting Smart Vision Server...
echo   Dashboard will be available at: http://127.0.0.1:8000
echo ========================================================
echo.

python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload

pause
