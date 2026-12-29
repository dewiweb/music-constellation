from __future__ import annotations

import shutil
import sqlite3
from pathlib import Path

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from app.api.routes import albums, artists, genres, graph, library, search, tracks
from app.config import API_PREFIX, BackendConfig
from app.library.manager import LibraryManager
from app.security import require_auth


def make_client(manager: LibraryManager) -> TestClient:
    app = FastAPI()
    app.state.config = manager.config
    app.state.library_manager = manager
    for router in (
        albums.router,
        artists.router,
        genres.router,
        graph.router,
        library.router,
        search.router,
        tracks.router,
    ):
        app.include_router(router, prefix=API_PREFIX, dependencies=[Depends(require_auth)])
    return TestClient(app)


def auth() -> dict[str, str]:
    return {"Authorization": "Bearer test-token"}


def test_api_requires_token(backend_config: BackendConfig) -> None:
    client = make_client(LibraryManager(backend_config))
    response = client.get(f"{API_PREFIX}/library/status")
    assert response.status_code == 401


def test_api_upload_valid_then_invalid_is_atomic(
    backend_config: BackendConfig, beets_database: Path, tmp_path: Path
) -> None:
    manager = LibraryManager(backend_config)
    client = make_client(manager)

    empty = client.get(f"{API_PREFIX}/library/status", headers=auth())
    assert empty.status_code == 200
    assert empty.json()["state"] == "empty"
    assert "sourcePath" not in empty.json()

    with open(beets_database, "rb") as handle:
        response = client.post(
            f"{API_PREFIX}/library/upload",
            headers=auth(),
            files={"file": ("library.db", handle, "application/octet-stream")},
        )
    assert response.status_code == 200, response.text
    assert response.json()["state"] == "ready"
    assert response.json()["stats"]["trackCount"] == 4

    invalid = tmp_path / "bad.db"
    invalid.write_text("not sqlite")
    with open(invalid, "rb") as handle:
        response = client.post(
            f"{API_PREFIX}/library/upload",
            headers=auth(),
            files={"file": ("bad.db", handle, "application/octet-stream")},
        )
    assert response.status_code == 422

    status = client.get(f"{API_PREFIX}/library/status", headers=auth())
    assert status.json()["state"] == "ready"
    assert status.json()["stats"]["trackCount"] == 4


def test_stream_supports_ranges_with_media_token(
    backend_config: BackendConfig, beets_database: Path, tmp_path: Path
) -> None:
    manager = LibraryManager(backend_config)
    upload = tmp_path / "upload.db"
    shutil.copy2(beets_database, upload)

    import asyncio

    asyncio.run(manager.install_upload(upload))
    client = make_client(manager)

    result = client.get(
        f"{API_PREFIX}/search?q=Alpha One",
        headers=auth(),
    )
    assert result.status_code == 200, result.text
    track_id = result.json()["tracks"][0]["id"]

    artist_search = client.get(f"{API_PREFIX}/search?q=Beta", headers=auth())
    assert artist_search.status_code == 200, artist_search.text
    assert any(track["artistName"] == "Beta" for track in artist_search.json()["tracks"])

    album_search = client.get(f"{API_PREFIX}/search?q=Shared Compilation", headers=auth())
    assert album_search.status_code == 200, album_search.text
    assert album_search.json()["albums"]
    assert album_search.json()["tracks"]

    lyrics = client.get(f"{API_PREFIX}/tracks/{track_id}/lyrics", headers=auth())
    assert lyrics.status_code == 200
    assert lyrics.json()["lyrics"] == "[00:01.00] hello"

    response = client.get(
        f"{API_PREFIX}/tracks/{track_id}/stream?token=test-token",
        headers={"Range": "bytes=0-9"},
    )
    assert response.status_code == 206
    assert response.content == b"a" * 10
    assert response.headers["content-range"].startswith("bytes 0-9/")

    album_id = album_search.json()["albums"][0]["id"]
    artwork = client.get(f"{API_PREFIX}/albums/{album_id}/artwork?token=test-token")
    assert artwork.status_code == 200
    assert artwork.content.startswith(b"\xff\xd8")


def test_graph_neighborhood_accepts_exhaustive_mode(
    backend_config: BackendConfig, beets_database: Path, tmp_path: Path
) -> None:
    manager = LibraryManager(backend_config)
    upload = tmp_path / "upload.db"
    shutil.copy2(beets_database, upload)

    import asyncio

    asyncio.run(manager.install_upload(upload))
    client = make_client(manager)

    search = client.get(f"{API_PREFIX}/search?q=Rock", headers=auth())
    assert search.status_code == 200, search.text
    genre_id = search.json()["genres"][0]["id"]

    sampled = client.get(
        f"{API_PREFIX}/graph/neighborhood/genre/{genre_id}?limit=10",
        headers=auth(),
    )
    exhaustive = client.get(
        f"{API_PREFIX}/graph/neighborhood/genre/{genre_id}?limit=10&exhaustive=true",
        headers=auth(),
    )

    assert sampled.status_code == 200, sampled.text
    assert exhaustive.status_code == 200, exhaustive.text
    assert any(node["type"] == "artist" for node in exhaustive.json()["nodes"])
    assert any(node["type"] == "album" for node in exhaustive.json()["nodes"])
    assert not any(node["type"] == "album" for node in sampled.json()["nodes"])


def test_graph_bootstrap_exhaustive_mode_returns_every_genre(
    backend_config: BackendConfig, beets_database: Path, tmp_path: Path
) -> None:
    extra_genre_count = 230
    genre_tags = "; ".join(f"Genre {index:03d}" for index in range(extra_genre_count))
    with sqlite3.connect(beets_database) as conn:
        conn.execute(
            "INSERT INTO items VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                900,
                b"/tmp/genre-density.mp3",
                "Genre Density",
                "Genre Artist",
                "Genre Artist",
                "",
                None,
                genre_tags,
                "",
                2023,
                None,
                None,
                60.0,
                "MP3",
                320000,
                "",
            ),
        )
        conn.commit()

    manager = LibraryManager(backend_config)
    upload = tmp_path / "upload.db"
    shutil.copy2(beets_database, upload)

    import asyncio

    asyncio.run(manager.install_upload(upload))
    client = make_client(manager)

    status = client.get(f"{API_PREFIX}/library/status", headers=auth())
    assert status.status_code == 200, status.text
    genre_total = status.json()["stats"]["genreCount"]
    assert genre_total > 200

    sampled = client.get(
        f"{API_PREFIX}/graph/bootstrap?limit=10&max_edges=800",
        headers=auth(),
    )
    exhaustive = client.get(
        f"{API_PREFIX}/graph/bootstrap?limit=10&max_edges=800&exhaustive=true",
        headers=auth(),
    )

    assert sampled.status_code == 200, sampled.text
    assert exhaustive.status_code == 200, exhaustive.text
    assert len(sampled.json()["nodes"]) == 10
    assert len(exhaustive.json()["nodes"]) == genre_total
    assert len(exhaustive.json()["edges"]) <= 800
