#!/usr/bin/env bash
set -e

echo "========================================================"
echo "  Smart Vision // Automated Setup & Launch Script"
echo "========================================================"
echo ""

# 1. Check Python
if ! command -v python3 &> /dev/null; then
    echo "[ERROR] python3 not found. Please install Python 3.10+."
    exit 1
fi

# 2. Virtual environment
if [ ! -d ".venv" ]; then
    echo "[*] Creating virtual environment (.venv)..."
    python3 -m venv .venv
fi

# 3. Activate
source .venv/bin/activate

# 4. Install dependencies
echo "[*] Installing dependencies..."
python -m pip install --upgrade pip
python -m pip install -r requirements.txt

# 5. Config
if [ ! -f ".env" ]; then
    echo "[*] Copying default .env configuration..."
    cp .env.example .env
fi

# 6. Launch
echo ""
echo "========================================================"
echo "  [OK] Setup complete! Starting Smart Vision Server..."
echo "  Dashboard will be available at: http://127.0.0.1:8000"
echo "========================================================"
echo ""

python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
