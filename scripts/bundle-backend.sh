#!/bin/bash
# Bundle the Python backend for AppImage distribution

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
BACKEND_DIR="$PROJECT_DIR/backend"
BUNDLE_DIR="$PROJECT_DIR/frontend/src-tauri/binaries"
VENV_DIR="$PROJECT_DIR/.venv-bundle"

echo "==> Bundling Music Constellation Backend"

# Create bundle directory
mkdir -p "$BUNDLE_DIR"

# Create virtual environment if it doesn't exist
if [ ! -d "$VENV_DIR" ]; then
    echo "==> Creating virtual environment..."
    python3 -m venv "$VENV_DIR"
fi

# Activate virtual environment
source "$VENV_DIR/bin/activate"

# Install dependencies
echo "==> Installing dependencies..."
pip install --quiet --upgrade pip
pip install --quiet pyinstaller
pip install --quiet -e "$BACKEND_DIR"

# Create the PyInstaller spec
cd "$BACKEND_DIR"

pyinstaller \
    --onefile \
    --name "music-constellation-backend-x86_64-unknown-linux-gnu" \
    --hidden-import=uvicorn.logging \
    --hidden-import=uvicorn.loops \
    --hidden-import=uvicorn.loops.auto \
    --hidden-import=uvicorn.protocols \
    --hidden-import=uvicorn.protocols.http \
    --hidden-import=uvicorn.protocols.http.auto \
    --hidden-import=uvicorn.protocols.websockets \
    --hidden-import=uvicorn.protocols.websockets.auto \
    --hidden-import=uvicorn.lifespan \
    --hidden-import=uvicorn.lifespan.on \
    --hidden-import=aiosqlite \
    --hidden-import=sqlalchemy.dialects.sqlite \
    --add-data "app:app" \
    --distpath "$BUNDLE_DIR" \
    -y \
    app/main.py

# Deactivate virtual environment
deactivate

echo "==> Backend bundled to: $BUNDLE_DIR"
echo "==> Done!"
