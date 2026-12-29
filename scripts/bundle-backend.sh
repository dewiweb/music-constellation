#!/usr/bin/env bash
# Build the frozen Python backend sidecar using the locked backend dependency set.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
BACKEND_DIR="$PROJECT_DIR/backend"
BUNDLE_DIR="$PROJECT_DIR/frontend/src-tauri/binaries"

if ! command -v uv >/dev/null 2>&1; then
    echo "error: uv is required to reproduce the locked backend build" >&2
    exit 1
fi

case "$(uname -m)" in
    x86_64|amd64) TARGET_TRIPLE="x86_64-unknown-linux-gnu" ;;
    aarch64|arm64) TARGET_TRIPLE="aarch64-unknown-linux-gnu" ;;
    *)
        echo "error: unsupported Linux architecture: $(uname -m)" >&2
        exit 1
        ;;
esac

BINARY_NAME="music-constellation-backend-${TARGET_TRIPLE}"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

echo "==> Exporting locked backend dependencies"
(
    cd "$BACKEND_DIR"
    uv export --frozen --no-dev --extra packaging --no-emit-project \
        --format requirements-txt --output-file "$TMP_DIR/requirements.txt"
)

echo "==> Creating an isolated packaging environment"
uv venv --seed "$TMP_DIR/venv" >/dev/null
uv pip install --python "$TMP_DIR/venv/bin/python" \
    --requirement "$TMP_DIR/requirements.txt"
PACKAGE_SOURCE="$TMP_DIR/backend-source"
mkdir -p "$PACKAGE_SOURCE"
cp -a "$BACKEND_DIR/app" "$PACKAGE_SOURCE/app"
cp "$BACKEND_DIR/pyproject.toml" "$BACKEND_DIR/README.md" "$PACKAGE_SOURCE/"
uv pip install --python "$TMP_DIR/venv/bin/python" \
    --no-deps --no-build-isolation "$PACKAGE_SOURCE"

mkdir -p "$BUNDLE_DIR"

echo "==> Bundling $BINARY_NAME"
(
    cd "$BACKEND_DIR"
    "$TMP_DIR/venv/bin/pyinstaller" \
        --onefile \
        --name "$BINARY_NAME" \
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
        --distpath "$BUNDLE_DIR" \
        --workpath "$TMP_DIR/pyinstaller-build" \
        --specpath "$TMP_DIR" \
        --noconfirm \
        app/main.py
)

chmod +x "$BUNDLE_DIR/$BINARY_NAME"
echo "==> Backend bundled to: $BUNDLE_DIR/$BINARY_NAME"
