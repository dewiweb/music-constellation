#!/usr/bin/env bash
# Build the Linux AppImage in the versioned Docker toolchain.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
IMAGE_NAME="${APPIMAGE_BUILD_IMAGE:-music-constellation-tauri-build:v3}"
CACHE_DIR="$PROJECT_DIR/.build/docker-cache"

mkdir -p "$CACHE_DIR/cargo" "$CACHE_DIR/npm" "$CACHE_DIR/uv" "$CACHE_DIR/home/.cache"

echo "==> Building the reproducible Docker toolchain"
docker build \
    --file "$PROJECT_DIR/docker/Dockerfile.appimage" \
    --tag "$IMAGE_NAME" \
    "$PROJECT_DIR"

echo "==> Building the backend sidecar, frontend, and AppImage"
docker run --rm \
    --user "$(id -u):$(id -g)" \
    --env CARGO_HOME=/src/.build/docker-cache/cargo \
    --env npm_config_cache=/src/.build/docker-cache/npm \
    --env UV_CACHE_DIR=/src/.build/docker-cache/uv \
    --env HOME=/src/.build/docker-cache/home \
    --env XDG_CACHE_HOME=/src/.build/docker-cache/home/.cache \
    --volume "$PROJECT_DIR:/src" \
    --workdir /src \
    "$IMAGE_NAME" \
    bash -lc '
        set -euo pipefail
        ./scripts/bundle-backend.sh
        cd frontend
        npm ci
        npx tauri build --bundles appimage
    '

echo "==> AppImage artifacts"
find "$PROJECT_DIR/frontend/src-tauri/target/release/bundle/appimage" -maxdepth 1 -type f -print
