from __future__ import annotations

from pathlib import Path

import pytest

from app.library.beets import BeetsValidationError, validate_beets_database
from app.library.index import build_index
from app.library.repository import LibraryRepository


def test_validate_rejects_non_sqlite(tmp_path: Path) -> None:
    invalid = tmp_path / "bad.db"
    invalid.write_text("not sqlite")
    with pytest.raises(BeetsValidationError):
        validate_beets_database(invalid)


def test_index_uses_canonical_albums_and_tag_sources(beets_database: Path, tmp_path: Path) -> None:
    index_path = tmp_path / "index.db"
    meta = build_index(beets_database, index_path)

    assert meta["track_count"] == "3"
    assert meta["canonical_album_count"] == "1"
    assert meta["synthetic_album_count"] == "1"
    assert meta["standalone_track_count"] == "0"

    repository = LibraryRepository(index_path)
    stats = repository.stats()
    assert stats["track_count"] == 3
    assert stats["album_count"] == 2

    albums, total = repository.list_albums(0, 10)
    assert total == 2
    compilation = next(album for album in albums if album["title"] == "Shared Compilation")
    assert compilation["track_count"] == 2
    assert compilation["compilation"] is True
    assert compilation["synthetic"] is False
    assert compilation["has_artwork"] is True

    alpha = next(
        artist for artist in repository.list_artists(0, 10)[0] if artist["name"] == "Alpha"
    )
    assert alpha["track_count"] == 2
    assert alpha["album_count"] == 2

    rock = next(genre for genre in repository.list_genres(0, 10)[0] if genre["name"] == "Rock")
    assert rock["track_count"] == 3
    assert rock["sources"] == ["genre"]
    dream_pop = next(
        genre for genre in repository.list_genres(0, 20)[0] if genre["name"] == "Dream Pop"
    )
    assert dream_pop["sources"] == ["style"]


def test_repository_search_graph_and_track_details(beets_database: Path, tmp_path: Path) -> None:
    index_path = tmp_path / "index.db"
    build_index(beets_database, index_path)
    repository = LibraryRepository(index_path)

    result = repository.search("alpha", 10)
    assert any(artist["name"] == "Alpha" for artist in result["artists"])
    assert any(track["title"] == "Alpha One" for track in result["tracks"])
    assert any(track["title"] == "Alpha Single" for track in result["tracks"])

    bootstrap = repository.graph_bootstrap(10, 20)
    assert len(bootstrap["nodes"]) >= 3
    assert all(node["type"] == "genre" for node in bootstrap["nodes"])

    rock = next(genre for genre in repository.list_genres(0, 10)[0] if genre["name"] == "Rock")
    neighborhood = repository.graph_neighborhood("genre", rock["id"], 30)
    assert neighborhood is not None
    assert any(node["type"] == "artist" for node in neighborhood["nodes"])

    track = repository.search("Alpha Single", 1)["tracks"][0]
    detail = repository.get_track(track["id"])
    assert detail is not None
    assert detail["genre_names"] == ["Rock", "Shoegaze"]
    assert repository.track_file_path(track["id"]) is not None
