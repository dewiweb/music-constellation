"""Dynamic port discovery for backend server."""

import socket
import os
from pathlib import Path

# Port file location - shared between frontend and backend
PORT_FILE = Path(__file__).parent.parent.parent.parent / ".backend_port"
DEFAULT_PORT = 8001
PORT_RANGE = (8001, 8099)


def find_available_port(start: int = PORT_RANGE[0], end: int = PORT_RANGE[1]) -> int:
    """Find an available port in the given range."""
    for port in range(start, end + 1):
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
                s.bind(('127.0.0.1', port))
                return port
        except OSError:
            continue
    raise RuntimeError(f"No available port found in range {start}-{end}")


def write_port_file(port: int) -> None:
    """Write the port number to a file for frontend discovery."""
    PORT_FILE.write_text(str(port))


def read_port_file() -> int | None:
    """Read the port number from the file."""
    if PORT_FILE.exists():
        try:
            return int(PORT_FILE.read_text().strip())
        except (ValueError, IOError):
            return None
    return None


def cleanup_port_file() -> None:
    """Remove the port file on shutdown."""
    if PORT_FILE.exists():
        PORT_FILE.unlink()


def get_server_port() -> int:
    """Get the configured port, or find an available one, and write it to the port file."""
    configured_port = os.environ.get("MUSIC_CONSTELLATION_PORT")
    if configured_port:
        try:
            port = int(configured_port)
            if not 1 <= port <= 65535:
                raise ValueError
        except ValueError:
            raise RuntimeError(f"Invalid MUSIC_CONSTELLATION_PORT: {configured_port}")
    else:
        port = find_available_port()

    write_port_file(port)
    return port
