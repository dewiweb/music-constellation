# Music Constellation

**Visualize your beets music library as an interactive constellation.**

![Version](https://img.shields.io/badge/version-2.1.0-blue)
![License](https://img.shields.io/badge/license-MIT-green)
![Platform](https://img.shields.io/badge/platform-Linux-orange)

## ✨ Features

- **Interactive visualization** of genres, artists and albums as a force-directed graph
- **Built-in audio player** with queue, shuffle, repeat and synchronized lyrics (LRC)
- **Global search** across your entire library
- **Standalone AppImage** - no installation required
- **Beets import** - upload your `library.db` and explore

## 🚀 Quick Start

### Download the AppImage

1. Download `Music Constellation_2.1.0_amd64.AppImage` from [Releases](../../releases)
2. Make it executable: `chmod +x Music\ Constellation_2.1.0_amd64.AppImage`
3. Run: `./Music\ Constellation_2.1.0_amd64.AppImage`
4. Upload your beets database (`library.db`) via the sidebar button

### Requirements

- Linux x86_64
- A beets database (`library.db`)
- Audio files accessible at the paths stored in the beets database

### Development

```bash
# Clone
git clone https://github.com/your-username/music_constellation.git
cd music_constellation

# Frontend
cd frontend && npm install

# Backend
cd ../backend && pip install -e ".[dev]"

# Lancer en mode dev (Tauri)
cd ../frontend && npm run tauri:dev
```

## 📁 Project Structure

```
music_constellation/
├── backend/                 # FastAPI backend
│   ├── app/
│   │   ├── api/            # API routes
│   │   ├── core/           # Config, cache
│   │   ├── services/       # Business logic
│   │   └── main.py         # Application entry
│   └── pyproject.toml
│
├── frontend/               # Solid.js + Tauri frontend
│   ├── src/
│   │   ├── components/     # UI components (PixiJS visualization)
│   │   ├── lib/            # Types, API client
│   │   └── stores/         # State management
│   ├── src-tauri/          # Tauri desktop app config
│   │   ├── binaries/       # Bundled backend executable
│   │   └── tauri.conf.json # Tauri configuration
│   └── package.json
│
├── CHANGELOG.md            # Version history
├── APPIMAGE_PACKAGING.md   # Build documentation
└── README.md
```

## 🎨 UI Features

### Visualization
- **Interactive force-directed graph** with pan, zoom, and node expansion
- **Node types**: Genres (green), Artists (blue), Albums (purple), Tracks (orange)
- **Dynamic node sizing** based on content count (artists, albums, tracks)
- **Hover tooltips** showing node details and genre associations
- **Search highlighting** with yellow glow on matching nodes
- **Now playing path** visualization with cyan highlight and dimmed background

### Audio Player
- **Full playback controls**: Play, Pause, Next, Previous, Shuffle, Repeat
- **Volume control** with mute toggle
- **Progress bar** with seek support
- **Queue management** panel with clear option
- **Album artwork** display (from beets library)
- **Synchronized lyrics** (LRC format) with auto-scroll and click-to-seek
- **MediaSession API** integration (system media keys, MPRIS bridge on Linux)
- **"Show in graph"** button to highlight current track's ancestry (auto-expands hierarchy)

### Context Menu (Right-click)
- **Écouter**: Replace queue and start playback
- **Ajouter à la file**: Add to existing queue
- **Déployer**: Expand node to show children

### Sidebar
- **Global search** across genres, artists, albums, tracks with clear button
- **Database stats** display
- **Upload beets DB** functionality
- **Legend** for node types
- **Keyboard shortcuts** reference
- **Search results** click to focus on node in visualization

## 📦 Build AppImage

The AppImage includes everything needed:
- Frontend (SolidJS + PixiJS)
- Backend (Python/FastAPI bundled with PyInstaller)
- GStreamer audio plugins (for WebKitGTK audio playback)

**No installation required** - just download and run!

### AppImage Size
- **~189 MB** (with GStreamer audio support)
- **~77 MB** (without audio - not recommended)

### Prerequisites for Building

```bash
# Install Tauri system dependencies
sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file \
  libssl-dev libayatana-appindicator3-dev librsvg2-dev

# Install Rust (if not already installed)
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

# Install PyInstaller for backend bundling
pip install pyinstaller
```

### Build AppImage

```bash
# 1. Bundle the Python backend (creates standalone executable)
cd backend
source ../.venv/bin/activate
pyinstaller --onefile --name music-constellation-backend app/main.py
cp dist/music-constellation-backend ../frontend/src-tauri/binaries/music-constellation-backend-x86_64-unknown-linux-gnu

# 2. Build the AppImage
cd ../frontend
npm run tauri:build
```

The AppImage will be generated in:
```
frontend/src-tauri/target/release/bundle/appimage/Music Constellation_2.0.0_amd64.AppImage
```

### User Data Location

The AppImage stores user data in:
- **Database uploads**: `~/.local/share/music-constellation/`
- **WebKit cache**: `~/.cache/music-constellation/`

### Development Mode (Tauri)

```bash
cd frontend
npm run tauri:dev
```

### Project Structure (Tauri)

```
frontend/
├── src-tauri/
│   ├── Cargo.toml          # Rust dependencies
│   ├── tauri.conf.json     # Tauri configuration
│   ├── src/lib.rs          # Rust app entry point
│   ├── binaries/           # Bundled backend executable
│   └── icons/              # App icons
scripts/
└── bundle-backend.sh       # Backend bundling script
```

## �️ Technologies

- **Frontend**: Solid.js, PixiJS, TailwindCSS, TypeScript
- **Backend**: FastAPI, SQLAlchemy, Pydantic
- **Desktop**: Tauri (Rust), PyInstaller
- **Audio**: GStreamer (via WebKitGTK)

## 📝 License

MIT License - see LICENSE file for details.
