from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest

from app.config import BackendConfig


def create_beets_database(path: Path, music_dir: Path) -> None:
    """Create a small but representative beets-shaped database."""
    music_dir.mkdir(parents=True, exist_ok=True)
    audio1 = music_dir / "alpha-one.mp3"
    audio2 = music_dir / "beta-one.mp3"
    audio3 = music_dir / "alpha-single.flac"
    audio4 = music_dir / "alpha-orphan.mp3"
    cover = music_dir / "cover.jpg"
    audio1.write_bytes(b"a" * 1024)
    audio2.write_bytes(b"b" * 2048)
    audio3.write_bytes(b"c" * 4096)
    audio4.write_bytes(b"d" * 1024)
    cover.write_bytes(b"\xff\xd8fakejpeg\xff\xd9")

    conn = sqlite3.connect(path)
    conn.execute(
        """
        CREATE TABLE items(
            id INTEGER PRIMARY KEY,
            path BLOB,
            title TEXT,
            artist TEXT,
            albumartist TEXT,
            album TEXT,
            album_id INTEGER,
            genre TEXT,
            style TEXT,
            year INTEGER,
            track INTEGER,
            disc INTEGER,
            length REAL,
            format TEXT,
            bitrate INTEGER,
            lyrics TEXT
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE albums(
            id INTEGER PRIMARY KEY,
            artpath BLOB,
            albumartist TEXT,
            album TEXT,
            genre TEXT,
            style TEXT,
            year INTEGER,
            comp INTEGER
        )
        """
    )
    conn.execute(
        "INSERT INTO albums VALUES(?,?,?,?,?,?,?,?)",
        (1, bytes(cover), "Various Artists", "Shared Compilation", "Rock", "Indie", 2020, 1),
    )
    conn.executemany(
        "INSERT INTO items VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [
            (
                1,
                bytes(audio1),
                "Alpha One",
                "Alpha",
                "Various Artists",
                "Shared Compilation",
                1,
                "Rock; Alternative",
                "Indie, Dream Pop",
                2020,
                1,
                1,
                100.0,
                "MP3",
                320000,
                "[00:01.00] hello",
            ),
            (
                2,
                bytes(audio2),
                "Beta One",
                "Beta",
                "Various Artists",
                "Shared Compilation",
                1,
                "Rock",
                "",
                2020,
                2,
                1,
                200.0,
                "MP3",
                320000,
                "",
            ),
            (
                3,
                bytes(audio3),
                "Alpha Single",
                "Alpha",
                "Alpha",
                "Solo Album",
                None,
                "Rock",
                "Shoegaze",
                2021,
                1,
                1,
                300.0,
                "FLAC",
                900000,
                "",
            ),
            (
                4,
                bytes(audio4),
                "Alpha Orphan",
                "Alpha",
                "Alpha",
                "",
                None,
                "Rock",
                "",
                2022,
                None,
                None,
                150.0,
                "MP3",
                320000,
                "",
            ),
        ],
    )
    conn.commit()
    conn.close()


@pytest.fixture
def backend_config(tmp_path: Path) -> BackendConfig:
    data_dir = tmp_path / "data"
    return BackendConfig(
        host="127.0.0.1",
        port=0,
        data_dir=data_dir,
        library_path=data_dir / "library.db",
        index_path=data_dir / "index-v3.db",
        auth_token="test-token",
        generated_auth_token=False,
    )


@pytest.fixture
def beets_database(tmp_path: Path) -> Path:
    source = tmp_path / "source-beets.db"
    create_beets_database(source, tmp_path / "music")
    return source
