# Music Constellation maintenance notes

## Verification commands

Backend:

```bash
cd backend
uv sync --frozen --extra dev
uv run pytest
uv run ruff check .
uv run mypy app
```

Frontend:

```bash
cd frontend
npm ci
npm run lint
npm run typecheck
npm test -- --run
npm run build
```

Rust/Tauri compile check requires the Linux WebKit/GTK development packages. Use the
versioned Docker image when the host does not have them:

```bash
docker build -f docker/Dockerfile.appimage -t music-constellation-tauri-build:v3 .
docker run --rm --user "$(id -u):$(id -g)" \
  -e CARGO_HOME=/src/.build/docker-cache/cargo \
  -v "$PWD:/src" -w /src/frontend/src-tauri \
  music-constellation-tauri-build:v3 cargo check
```

Packaging:

```bash
./scripts/bundle-backend.sh   # frozen backend sidecar only
./scripts/build-appimage.sh   # complete reproducible AppImage build
```

## Important architectural constraints

- The backend is desktop-local and loopback-only. Do not expose it on `0.0.0.0`.
- Tauri generates a random backend token for each launch. Development credentials in
  `.env.local` must never be baked into production builds.
- File paths from beets are internal backend data and must not be exposed in API schemas.
- Beets albums are canonical through `album_id`; do not regress to grouping albums by
  title/artist text. Compilations require the `album_artists` relation.
- SQLite is accessed read-only. Uploads must remain atomic with backup/rollback.
- If the normalized index layout changes, increment `INDEX_SCHEMA_VERSION`.
