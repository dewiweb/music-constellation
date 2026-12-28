# Changelog

All notable changes to Music Constellation will be documented in this file.

## [Unreleased]

### Fixed
- Linux AppImage crash on newer Mesa/GLib systems (`EGL_BAD_PARAMETER` and GVFS symbol errors) by rebuilding with the fixed Tauri 2.13 bundler
- Backend sidecar lifecycle: the desktop app now stops the whole backend process tree on exit instead of leaving orphaned servers on port 8001
- Frontend/backend port coordination, including backend startup waiting in the webview
- Previously uploaded beets databases are now reloaded automatically from `~/.local/share/music-constellation/library.db` when no local `./data/library.db` exists
- Restored the missing frontend API client/type sources and removed the generated `.backend_port` artifact from version control

### Security
- Removed unused broad shell permissions and the unused shell `open` plugin configuration from the desktop webview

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
