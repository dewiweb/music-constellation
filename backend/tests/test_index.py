from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest

from app.library.beets import BeetsValidationError, split_tags, validate_beets_database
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

    assert meta["track_count"] == "4"
    assert meta["canonical_album_count"] == "1"
    assert meta["synthetic_album_count"] == "1"
    assert meta["standalone_track_count"] == "1"

    repository = LibraryRepository(index_path)
    stats = repository.stats()
    assert stats["track_count"] == 4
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
    assert alpha["track_count"] == 3
    assert alpha["album_count"] == 2

    alpha_albums, alpha_total = repository.list_albums(0, 10, artist_id=alpha["id"])
    assert alpha_total == 2
    assert {album["title"] for album in alpha_albums} == {"Shared Compilation", "Solo Album"}

    beta = next(
        artist for artist in repository.list_artists(0, 10)[0] if artist["name"] == "Beta"
    )
    beta_albums, beta_total = repository.list_albums(0, 10, artist_id=beta["id"])
    assert beta_total == 1
    assert beta_albums[0]["title"] == "Shared Compilation"

    various = next(
        artist
        for artist in repository.list_artists(0, 10)[0]
        if artist["name"] == "Various Artists"
    )
    various_albums, various_total = repository.list_albums(0, 10, artist_id=various["id"])
    assert various_total == 1
    assert various_albums[0]["title"] == "Shared Compilation"

    rock = next(genre for genre in repository.list_genres(0, 10)[0] if genre["name"] == "Rock")
    assert rock["track_count"] == 4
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

    standalone = repository.search("Alpha Orphan", 1)["tracks"][0]
    standalone_neighborhood = repository.graph_neighborhood("track", standalone["id"], 20)
    assert standalone_neighborhood is not None
    assert any(edge["type"] == "artist-track" for edge in standalone_neighborhood["edges"])


def test_search_folds_accents_apostrophes_and_punctuation(
    beets_database: Path, tmp_path: Path
) -> None:
    with sqlite3.connect(beets_database) as conn:
        conn.execute("UPDATE items SET title=? WHERE id=3", ("Demain, c’est loin",))
        conn.commit()

    index_path = tmp_path / "index.db"
    build_index(beets_database, index_path)
    repository = LibraryRepository(index_path)

    for query in ("demain cest", "Demain, c’est", "démain cest loin"):
        result = repository.search(query, 5)
        assert any(track["title"] == "Demain, c’est loin" for track in result["tracks"])

    cross_field = repository.search("demain alpha", 5)
    assert any(track["title"] == "Demain, c’est loin" for track in cross_field["tracks"])


def test_lyrics_placeholder_is_treated_as_missing(beets_database: Path, tmp_path: Path) -> None:
    with sqlite3.connect(beets_database) as conn:
        conn.execute("UPDATE items SET lyrics='No lyrics found' WHERE id=2")
        conn.commit()

    index_path = tmp_path / "index.db"
    build_index(beets_database, index_path)
    repository = LibraryRepository(index_path)
    track = repository.search("Beta One", 1)["tracks"][0]
    assert track["lyrics_available"] is False
    assert repository.track_lyrics(track["id"]) is None


def test_exhaustive_genre_neighborhood_is_not_budgeted(
    beets_database: Path, tmp_path: Path
) -> None:
    extra_artist_count = 183
    with sqlite3.connect(beets_database) as conn:
        for index in range(extra_artist_count):
            artist = f"Extra {index:02d}"
            conn.execute(
                "INSERT INTO items VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    100 + index,
                    f"/tmp/extra-{index}.mp3".encode(),
                    f"Extra Track {index:02d}",
                    artist,
                    artist,
                    f"Extra Album {index:02d}",
                    None,
                    "Rock",
                    "",
                    2023,
                    1,
                    1,
                    60.0,
                    "MP3",
                    320000,
                    "",
                ),
            )
        conn.commit()

    index_path = tmp_path / "index.db"
    build_index(beets_database, index_path)
    repository = LibraryRepository(index_path)
    rock = next(genre for genre in repository.list_genres(0, 20)[0] if genre["name"] == "Rock")

    sampled = repository.graph_neighborhood("genre", rock["id"], 10)
    exhaustive = repository.graph_neighborhood("genre", rock["id"], 10, exhaustive=True)

    assert sampled is not None
    assert exhaustive is not None
    expected_artists = {
        "Alpha",
        "Beta",
        *(f"Extra {index:02d}" for index in range(extra_artist_count)),
    }
    exhaustive_artists = {
        node["label"] for node in exhaustive["nodes"] if node["type"] == "artist"
    }
    sampled_artists = {
        node["label"] for node in sampled["nodes"] if node["type"] == "artist"
    }
    assert exhaustive_artists == expected_artists
    assert len(sampled_artists) < len(exhaustive_artists)

    exhaustive_albums = {
        node["label"] for node in exhaustive["nodes"] if node["type"] == "album"
    }
    assert "Shared Compilation" in exhaustive_albums
    assert "Solo Album" in exhaustive_albums
    assert all(
        f"Extra Album {index:02d}" in exhaustive_albums for index in range(extra_artist_count)
    )
    assert len(exhaustive_artists) == 185
    assert len(exhaustive_albums) == 185
    assert any(edge["type"] == "album-genre" for edge in exhaustive["edges"])


def test_track_pagination_has_a_stable_unique_order(beets_database: Path, tmp_path: Path) -> None:
    extra_track_count = 510
    with sqlite3.connect(beets_database) as conn:
        for index in range(extra_track_count):
            conn.execute(
                "INSERT INTO items VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    500 + index,
                    f"/tmp/paging-{index}.mp3".encode(),
                    "Same Song",
                    "Paging Artist",
                    "Paging Artist",
                    "Paging Album",
                    None,
                    "Rock",
                    "",
                    2023,
                    1,
                    1,
                    60.0,
                    "MP3",
                    320000,
                    "",
                ),
            )
        conn.commit()

    index_path = tmp_path / "index.db"
    build_index(beets_database, index_path)
    repository = LibraryRepository(index_path)
    rock = next(genre for genre in repository.list_genres(0, 20)[0] if genre["name"] == "Rock")

    first, total = repository.list_tracks(0, 500, genre_id=rock["id"])
    second, _ = repository.list_tracks(500, 500, genre_id=rock["id"])
    paginated = [*first, *second]
    paginated_ids = [track["id"] for track in paginated]
    duplicate_title_ids = [track["id"] for track in paginated if track["title"] == "Same Song"]

    assert total == extra_track_count + 4
    assert len(paginated_ids) == total
    assert len(set(paginated_ids)) == len(paginated_ids)
    assert duplicate_title_ids == sorted(duplicate_title_ids)


def test_exhaustive_album_neighborhood_includes_every_album_artist(
    beets_database: Path, tmp_path: Path
) -> None:
    index_path = tmp_path / "index.db"
    build_index(beets_database, index_path)
    repository = LibraryRepository(index_path)
    album = next(
        album
        for album in repository.list_albums(0, 10)[0]
        if album["title"] == "Shared Compilation"
    )

    sampled = repository.graph_neighborhood("album", album["id"], 20)
    exhaustive = repository.graph_neighborhood("album", album["id"], 20, exhaustive=True)

    assert sampled is not None
    assert exhaustive is not None
    exhaustive_artists = {
        node["label"] for node in exhaustive["nodes"] if node["type"] == "artist"
    }
    assert exhaustive_artists == {"Alpha", "Beta", "Various Artists"}
    assert len(exhaustive_artists) > len(
        {node["label"] for node in sampled["nodes"] if node["type"] == "artist"}
    )


def test_genre_identity_merges_spelling_variants() -> None:
    tags = split_tags("Hip-Hop", "hip hop")
    assert len(tags) == 2  # genre and style provenance are preserved
    assert len({normalized for normalized, _, _ in tags}) == 1
    assert tags[0][0] == "hiphop"
