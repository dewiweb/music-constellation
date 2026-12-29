"""Runtime configuration for the local desktop backend."""
from __future__ import annotations

import secrets
import socket
from dataclasses import dataclass
from pathlib import Path

APP_NAME = "Music Constellation"
APP_VERSION = "3.1.0"
API_PREFIX = "/api/v3"
INDEX_SCHEMA_VERSION = 8
DEFAULT_PORT = 8001
MAX_PORT_ATTEMPTS = 100
DEFAULT_MAX_UPLOAD_BYTES = 500 * 1024 * 1024


def get_user_data_dir() -> Path:
    """Return the per-user writable data directory for the desktop application."""
    import os

    xdg_data_home = os.environ.get("XDG_DATA_HOME")
    base = Path(xdg_data_home) if xdg_data_home else Path.home() / ".local" / "share"
    return base / "music-constellation"


def _int_env(name: str, default: int) -> int:
    import os

    raw = os.environ.get(name)
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError:
        return default


def find_free_port(host: str, preferred: int = DEFAULT_PORT) -> int:
    """Find a currently free loopback port, preferring the traditional development port."""
    for port in range(preferred, preferred + MAX_PORT_ATTEMPTS):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                sock.bind((host, port))
            except OSError:
                continue
            return port

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind((host, 0))
        return int(sock.getsockname()[1])


@dataclass(frozen=True)
class BackendConfig:
    host: str
    port: int
    data_dir: Path
    library_path: Path
    index_path: Path
    auth_token: str
    generated_auth_token: bool
    max_upload_bytes: int = DEFAULT_MAX_UPLOAD_BYTES
    cors_origins: tuple[str, ...] = (
        "tauri://localhost",
        "http://tauri.localhost",
        "https://tauri.localhost",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    )

    @classmethod
    def from_env(cls) -> BackendConfig:
        import os

        host = os.environ.get("MUSIC_CONSTELLATION_HOST", "127.0.0.1")
        if host not in {"127.0.0.1", "localhost", "::1"}:
            # The desktop product is intentionally loopback-only. A future explicit
            # server mode can relax this, but it should never happen accidentally.
            host = "127.0.0.1"

        configured_port = _int_env("MUSIC_CONSTELLATION_PORT", 0)
        port = configured_port if 1024 <= configured_port <= 65535 else find_free_port(host)

        data_dir = Path(os.environ.get("MUSIC_CONSTELLATION_DATA_DIR", str(get_user_data_dir())))
        token = os.environ.get("MUSIC_CONSTELLATION_AUTH_TOKEN", "")
        generated = not token
        if generated:
            token = secrets.token_urlsafe(32)

        return cls(
            host=host,
            port=port,
            data_dir=data_dir,
            library_path=data_dir / "library.db",
            index_path=data_dir / "index-v3.db",
            auth_token=token,
            generated_auth_token=generated,
            max_upload_bytes=_int_env(
                "MUSIC_CONSTELLATION_MAX_UPLOAD_BYTES", DEFAULT_MAX_UPLOAD_BYTES
            ),
        )


config = BackendConfig.from_env()
