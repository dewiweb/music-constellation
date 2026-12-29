# Changelog

All notable changes to Music Constellation will be documented in this file.

## [Unreleased]

## [3.1.1] - 2026-12-29

### Added
- Global graph density preset that exhaustively loads every genre, uses a wider bounded edge budget and fits the complete genre constellation instead of cropping peripheral nodes

## [3.1.0] - 2026-12-29

### Added
- Explicit exhaustive neighborhood expansion in the inspector: progressive expansion remains the lightweight default, while "Tout afficher" loads every direct neighbor without sampling
- API support for exhaustive graph neighborhoods across genres, artists, albums and tracks

### Fixed
- Entity playback queues are no longer truncated to the first 200 tracks; all result pages are fetched with bounded concurrency
- Track pagination now has a stable unique ordering, preventing duplicate or missing tracks across pages
- Shuffle playback now uses a complete random permutation instead of repeatedly drawing random tracks, and previous/next navigation follows that permutation
- Queue additions and removals preserve shuffle coverage, and repeat/end-of-queue behavior is covered by tests
- The shuffle control now has an explicit icon, tooltip and pressed state

## [3.0.0] - 2026-12-29

### Breaking changes
- Replaced the unauthenticated network-capable v2 backend with a desktop-local, loopback-only authenticated API v3
- Removed the generated PyInstaller sidecar from git; downstream builds must use `scripts/bundle-backend.sh` or the containerized AppImage build

### Changed — v3 desktop rewrite
- Rewrote the backend around a validated, normalized beets index with stable opaque IDs
- Correctly model canonical beets albums, synthetic albums, standalone tracks and compilation participants
- Replaced the overwhelming global graph with progressive neighborhood exploration
- Made Pixi rendering demand-driven and corrected expansion/collapse ownership for shared nodes
- Rebuilt the interface with Solid 2, Vite 8, PixiJS 8 and a French-first desktop layout
- Modernized the player queue semantics, repeat behavior, seeking, artwork and stream authentication
- Added synchronized LRC lyrics with active-line scrolling and click-to-seek
- Added accent- and punctuation-insensitive search, including compact artist queries and cross-field track search
- Versioned the reproducible Docker/Tauri/AppImage build chain and added CI workflows
- Stopped versioning the generated PyInstaller sidecar; it is now rebuilt reproducibly

### Fixed
- Linux AppImage crash on newer Mesa/GLib systems (`EGL_BAD_PARAMETER` and GVFS symbol errors) by rebuilding with the fixed Tauri 2.13 bundler
- Backend sidecar lifecycle: the desktop app now stops the whole backend process tree on exit instead of leaving orphaned servers on port 8001
- Previously uploaded beets databases are reloaded automatically from the XDG data directory
- Uploads are atomic and non-destructive, with validation, backup and rollback
- Artist album lookup for compilations is indexed explicitly instead of using a slow correlated query
- Repeat-disabled playback now stops at the end of the queue instead of looping

### Security
- Backend is loopback-only and requires a random per-session bearer token
- Removed wildcard CORS and broad shell permissions
- Added a restrictive production CSP; development-only exceptions are isolated in `devCsp`
- SQLite access is read-only and file paths are not exposed in API schemas
- Media file streaming is restricted to known audio/artwork extensions
- Development backend credentials are not baked into production frontend builds

## [2.1.0] - 2026-01-04

### Added

#### Desktop Application (AppImage)
- **Standalone AppImage packaging** with Tauri - no installation required
- **Bundled Python backend** as sidecar executable (PyInstaller)
- **GStreamer audio support** embedded in AppImage (`bundleMediaFramework: true`)
- **Auto-start backend** when launching the AppImage

#### Audio Player
- **Synchronized lyrics** (LRC format) with auto-scroll and current line highlighting
- **Click-to-seek** on lyrics - click any line to jump to that timestamp
- **Improved error handling** to prevent playback loops on load failures

#### Visualization
- **Better node spacing** - increased force repulsion for clearer layout with large libraries
- **Mouse-centered zoom** - zoom now correctly centers on cursor position
- **Smart label priority** - larger nodes get labels first (no more top-left bias)
- **Delayed resize** on mount to ensure correct canvas dimensions

#### Now Playing Highlighting
- **Auto-update on track change** - highlighting follows playback automatically
- **Expand artist to show albums** - clicking "Show in graph" now expands the full hierarchy
- **Correct node colors** - dynamically added artists now have the correct blue color

#### Search
- **Clear button (X)** in search input for quick clearing
- **Fixed focus on node** - clicking search results now correctly centers the visualization

### Fixed
- Backend binary naming in AppImage (Tauri strips architecture suffix)
- Read-only filesystem issue - uploads now stored in `~/.local/share/music-constellation/`
- Multiple backend instances spawning (forced single worker mode)
- CORS issues with Tauri origins (`tauri://localhost`, `https://tauri.localhost`)
- CSP disabled to allow localhost API calls from Tauri webview

### Changed
- Force simulation parameters for better spacing:
  - Charge strength: -300 → -800 (genres)
  - Link distance: 50 → 120
  - Center force: 0.02 → 0.005
  - Collision buffer: +2 → +8
- API limits for genre playlists to prevent memory issues:
  - MAX_ARTISTS_TO_FETCH: 10
  - MAX_ALBUMS_PER_ARTIST: 2
  - MAX_PLAYLIST_SIZE: 100

### Technical
- Added `bundleMediaFramework: true` in `tauri.conf.json` for GStreamer
- Backend uses writable directory `~/.local/share/music-constellation/` for uploads
- Viewport centering formula accounts for scale: `x = width/2 - node.x * scale`

---

## [2.0.0] - Previous Release

Initial v2 release with:
- PixiJS-based visualization (replacing D3/SVG)
- Solid.js reactive UI
- FastAPI async backend
- Full audio playback with queue management
- Docker deployment support
