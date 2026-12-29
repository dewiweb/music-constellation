"""Build the normalized local library index from a beets database.

The beets database remains the source of truth, but it is optimized for music tagging,
not for graph queries. The index gives the application stable entity IDs, canonical
album grouping, compilation handling and precomputed genre similarity edges.
"""
from __future__ import annotations

import os
import sqlite3
import time
import uuid
from collections import Counter, defaultdict
from itertools import combinations
from pathlib import Path
from typing import Any

from app.config import INDEX_SCHEMA_VERSION
from app.library.beets import (
    bytes_path,
    clean_text,
    connect_readonly,
    file_sha256,
    normalize_text,
    optional_float,
    optional_int,
    search_text,
    split_tags,
    stable_id,
    validate_beets_database,
)

UNKNOWN_ARTIST = "Unknown Artist"
UNKNOWN_ALBUM = "Unknown Album"


def read_index_meta(index_path: Path) -> dict[str, str]:
    if not index_path.exists():
        return {}
    try:
        with connect_readonly(index_path) as conn:
            rows = conn.execute("SELECT key, value FROM meta").fetchall()
            return {str(row["key"]): str(row["value"]) for row in rows}
    except sqlite3.Error:
        return {}


def _schema() -> str:
    return """
    PRAGMA journal_mode=DELETE;
    PRAGMA synchronous=NORMAL;

    CREATE TABLE meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );

    CREATE TABLE genres (
        id TEXT PRIMARY KEY,
        normalized_name TEXT NOT NULL UNIQUE,
        search_name TEXT NOT NULL,
        name TEXT NOT NULL,
        sources TEXT NOT NULL,
        track_count INTEGER NOT NULL,
        artist_count INTEGER NOT NULL,
        album_count INTEGER NOT NULL
    );

    CREATE TABLE artists (
        id TEXT PRIMARY KEY,
        normalized_name TEXT NOT NULL UNIQUE,
        search_name TEXT NOT NULL,
        name TEXT NOT NULL,
        track_count INTEGER NOT NULL,
        album_count INTEGER NOT NULL
    );

    CREATE TABLE albums (
        id TEXT PRIMARY KEY,
        source_album_id INTEGER,
        title TEXT NOT NULL,
        normalized_title TEXT NOT NULL,
        search_title TEXT NOT NULL,
        artist_id TEXT NOT NULL,
        artist_name TEXT NOT NULL,
        normalized_artist_name TEXT NOT NULL,
        search_artist_name TEXT NOT NULL,
        year INTEGER,
        compilation INTEGER NOT NULL,
        artpath BLOB,
        track_count INTEGER NOT NULL,
        synthetic INTEGER NOT NULL
    );

    CREATE TABLE tracks (
        id TEXT PRIMARY KEY,
        item_id INTEGER NOT NULL UNIQUE,
        title TEXT NOT NULL,
        normalized_title TEXT NOT NULL,
        search_title TEXT NOT NULL,
        artist_id TEXT NOT NULL,
        artist_name TEXT NOT NULL,
        normalized_artist_name TEXT NOT NULL,
        search_artist_name TEXT NOT NULL,
        album_id TEXT,
        album_title TEXT,
        normalized_album_title TEXT,
        search_album_title TEXT,
        path BLOB NOT NULL,
        duration REAL,
        year INTEGER,
        track_number INTEGER,
        disc_number INTEGER,
        format TEXT,
        bitrate INTEGER,
        lyrics TEXT
    );

    CREATE TABLE track_genres (
        track_id TEXT NOT NULL,
        genre_id TEXT NOT NULL,
        PRIMARY KEY (track_id, genre_id)
    );

    CREATE TABLE artist_genres (
        artist_id TEXT NOT NULL,
        genre_id TEXT NOT NULL,
        track_count INTEGER NOT NULL,
        PRIMARY KEY (artist_id, genre_id)
    );

    CREATE TABLE album_genres (
        album_id TEXT NOT NULL,
        genre_id TEXT NOT NULL,
        track_count INTEGER NOT NULL,
        PRIMARY KEY (album_id, genre_id)
    );

    CREATE TABLE album_artists (
        album_id TEXT NOT NULL,
        artist_id TEXT NOT NULL,
        track_count INTEGER NOT NULL,
        PRIMARY KEY (album_id, artist_id)
    );

    CREATE TABLE genre_edges (
        genre_id TEXT NOT NULL,
        related_genre_id TEXT NOT NULL,
        shared_artists INTEGER NOT NULL,
        weight REAL NOT NULL,
        PRIMARY KEY (genre_id, related_genre_id)
    );

    CREATE INDEX idx_tracks_artist ON tracks(artist_id);
    CREATE INDEX idx_tracks_album ON tracks(album_id);
    CREATE INDEX idx_tracks_normalized_title ON tracks(normalized_title);
    CREATE INDEX idx_albums_artist ON albums(artist_id);
    CREATE INDEX idx_albums_normalized_title ON albums(normalized_title);
    CREATE INDEX idx_track_genres_genre ON track_genres(genre_id);
    CREATE INDEX idx_artist_genres_genre ON artist_genres(genre_id);
    CREATE INDEX idx_album_genres_genre ON album_genres(genre_id);
    CREATE INDEX idx_album_artists_artist ON album_artists(artist_id);
    """


def _artist_record(records: dict[str, dict[str, Any]], name: str) -> dict[str, Any]:
    normalized = normalize_text(name) or normalize_text(UNKNOWN_ARTIST)
    record = records.get(normalized)
    if record is None:
        record = {
            "id": stable_id("art", normalized),
            "normalized": normalized,
            "names": Counter(),
            "track_count": 0,
            "albums": set(),
        }
        records[normalized] = record
    record["names"][clean_text(name) or UNKNOWN_ARTIST] += 1
    return record


def _genre_record(
    records: dict[str, dict[str, Any]], normalized: str, display: str
) -> dict[str, Any]:
    record = records.get(normalized)
    if record is None:
        record = {
            "id": stable_id("gen", normalized),
            "normalized": normalized,
            "names": Counter(),
            "sources": set(),
            "track_count": 0,
            "artists": set(),
            "albums": set(),
        }
        records[normalized] = record
    record["names"][display] += 1
    return record


def _most_common(counter: Counter[str], fallback: str) -> str:
    if not counter:
        return fallback
    return counter.most_common(1)[0][0]


def _existing_file(path: bytes | None) -> bytes | None:
    return path if path and os.path.isfile(path) else None


def build_index(source_path: Path, index_path: Path) -> dict[str, str]:
    """Build and atomically install a normalized index for *source_path*.

    The source is validated before any existing index is touched. The temporary index is
    removed if construction fails.
    """
    validate_beets_database(source_path)
    fingerprint = file_sha256(source_path)
    index_path.parent.mkdir(parents=True, exist_ok=True)
    temporary = index_path.with_name(f".{index_path.name}.tmp-{uuid.uuid4().hex}")
    temporary.unlink(missing_ok=True)

    started = time.monotonic()
    try:
        source = connect_readonly(source_path)
        target = sqlite3.connect(temporary)
        try:
            target.executescript(_schema())

            album_rows = {
                int(row["id"]): row
                for row in source.execute("SELECT * FROM albums WHERE id IS NOT NULL")
            }

            # Orphaned items sometimes have correct album/albumartist tags but a missing
            # album_id. When exactly one canonical beets album has the same identity, use
            # that album instead of creating a duplicate synthetic album. Ambiguous title
            # collisions remain synthetic rather than guessing.
            canonical_key_counts: Counter[tuple[str, str]] = Counter()
            canonical_key_to_source_id: dict[tuple[str, str], int] = {}
            for source_album_row_id, album_row in album_rows.items():
                title_key = normalize_text(clean_text(album_row["album"]))
                owner_key = normalize_text(clean_text(album_row["albumartist"]))
                if not title_key or not owner_key:
                    continue
                key = (title_key, owner_key)
                canonical_key_counts[key] += 1
                canonical_key_to_source_id[key] = source_album_row_id
            unique_canonical_keys = {
                key: source_id
                for key, source_id in canonical_key_to_source_id.items()
                if canonical_key_counts[key] == 1
            }

            artists: dict[str, dict[str, Any]] = {}
            genres: dict[str, dict[str, Any]] = {}
            albums: dict[str, dict[str, Any]] = {}
            track_rows: list[tuple[Any, ...]] = []
            track_genre_pairs: set[tuple[str, str]] = set()
            artist_genre_counts: Counter[tuple[str, str]] = Counter()
            album_genre_counts: Counter[tuple[str, str]] = Counter()
            album_artist_counts: Counter[tuple[str, str]] = Counter()
            standalone_tracks = 0

            item_rows = source.execute(
                """
                SELECT id, path, title, artist, albumartist, album, album_id, genre, style,
                       year, track, disc, length, format, bitrate, lyrics
                FROM items ORDER BY id
                """
            )

            for item in item_rows:
                item_id = int(item["id"])
                track_id = f"trk_{item_id}"
                track_artist_name = clean_text(item["artist"], UNKNOWN_ARTIST) or UNKNOWN_ARTIST
                track_artist = _artist_record(artists, track_artist_name)
                track_artist_id = str(track_artist["id"])
                track_artist["track_count"] += 1

                item_album_title = clean_text(item["album"])
                item_album_artist = clean_text(item["albumartist"])
                source_album_id = optional_int(item["album_id"])
                canonical_album = (
                    album_rows.get(source_album_id) if source_album_id is not None else None
                )
                if canonical_album is None and item_album_title:
                    owner_name_for_lookup = item_album_artist or track_artist_name
                    lookup_key = (
                        normalize_text(item_album_title),
                        normalize_text(owner_name_for_lookup),
                    )
                    inferred_source_id = unique_canonical_keys.get(lookup_key)
                    if inferred_source_id is not None:
                        source_album_id = inferred_source_id
                        canonical_album = album_rows[inferred_source_id]

                album_id: str | None = None
                album_title: str | None = None
                album_record: dict[str, Any] | None = None

                if canonical_album is not None and source_album_id is not None:
                    album_id = f"alb_{source_album_id}"
                    album_record = albums.get(album_id)
                    if album_record is None:
                        compilation = bool(optional_int(canonical_album["comp"]) or 0)
                        title = (
                            clean_text(canonical_album["album"])
                            or item_album_title
                            or UNKNOWN_ALBUM
                        )
                        owner_name = (
                            clean_text(canonical_album["albumartist"])
                            or item_album_artist
                            or ("Various Artists" if compilation else track_artist_name)
                        )
                        owner = _artist_record(artists, owner_name)
                        album_record = {
                            "id": album_id,
                            "source_album_id": source_album_id,
                            "title": title,
                            "normalized_title": normalize_text(title),
                            "artist_id": owner["id"],
                            "owner_record": owner,
                            "year": optional_int(canonical_album["year"]),
                            "compilation": compilation,
                            "artpath": _existing_file(bytes_path(canonical_album["artpath"])),
                            "track_count": 0,
                            "synthetic": False,
                        }
                        albums[album_id] = album_record
                elif item_album_title:
                    owner_name = item_album_artist or track_artist_name
                    synthetic_key = (
                        normalize_text(item_album_title) + "\x00" + normalize_text(owner_name)
                    )
                    album_id = stable_id("sal", synthetic_key)
                    album_record = albums.get(album_id)
                    if album_record is None:
                        owner = _artist_record(artists, owner_name)
                        album_record = {
                            "id": album_id,
                            "source_album_id": None,
                            "title": item_album_title,
                            "normalized_title": normalize_text(item_album_title),
                            "artist_id": owner["id"],
                            "owner_record": owner,
                            "year": optional_int(item["year"]),
                            "compilation": False,
                            "artpath": None,
                            "track_count": 0,
                            "synthetic": True,
                        }
                        albums[album_id] = album_record

                if album_record is not None and album_id is not None:
                    album_title = str(album_record["title"])
                    album_record["track_count"] += 1
                    # Owner and track artist both get the album association. This keeps
                    # compilations discoverable from every performer while retaining the
                    # canonical album artist as display metadata.
                    album_record["owner_record"]["albums"].add(album_id)
                    track_artist["albums"].add(album_id)
                else:
                    standalone_tracks += 1

                tag_infos = split_tags(item["genre"], item["style"])
                merged_tags: dict[str, tuple[str, set[str]]] = {}
                for normalized, display, tag_source in tag_infos:
                    entry = merged_tags.setdefault(normalized, (display, set()))
                    entry[1].add(tag_source)

                for normalized, (display, sources) in merged_tags.items():
                    genre = _genre_record(genres, normalized, display)
                    genre["sources"].update(sources)
                    genre_id = str(genre["id"])
                    genre["track_count"] += 1
                    genre["artists"].add(track_artist_id)
                    if album_id:
                        genre["albums"].add(album_id)
                    track_genre_pairs.add((track_id, genre_id))
                    artist_genre_counts[(track_artist_id, genre_id)] += 1
                    if album_id:
                        album_genre_counts[(album_id, genre_id)] += 1

                if album_id:
                    album_artist_counts[(album_id, track_artist_id)] += 1

                title = clean_text(item["title"], "Untitled") or "Untitled"
                track_rows.append(
                    (
                        track_id,
                        item_id,
                        title,
                        normalize_text(title),
                        search_text(title),
                        track_artist_id,
                        track_artist_name,
                        normalize_text(track_artist_name),
                        search_text(track_artist_name),
                        album_id,
                        album_title,
                        normalize_text(album_title or ""),
                        search_text(album_title or ""),
                        bytes_path(item["path"]) or b"",
                        optional_float(item["length"]),
                        optional_int(item["year"]),
                        optional_int(item["track"]),
                        optional_int(item["disc"]),
                        clean_text(item["format"]) or None,
                        optional_int(item["bitrate"]),
                        clean_text(item["lyrics"]) or None,
                    )
                )

            target.executemany(
                """
                INSERT INTO tracks (
                    id, item_id, title, normalized_title, search_title, artist_id, artist_name,
                    normalized_artist_name, search_artist_name, album_id, album_title,
                    normalized_album_title, search_album_title, path, duration, year,
                    track_number, disc_number, format, bitrate, lyrics
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                track_rows,
            )
            target.executemany(
                "INSERT INTO track_genres(track_id, genre_id) VALUES (?, ?)",
                sorted(track_genre_pairs),
            )

            # album_artists represents both performers and the canonical album owner.
            # Without the owner relation, a compilation could report an album count for
            # “Various Artists” while the album endpoint returned no album for that artist.
            for album_record in albums.values():
                owner_relation_key = (
                    str(album_record["id"]),
                    str(album_record["owner_record"]["id"]),
                )
                album_artist_counts[owner_relation_key] = max(
                    album_artist_counts.get(owner_relation_key, 0),
                    int(album_record["track_count"]),
                )

            artist_rows = []
            artist_id_to_row_id: dict[str, str] = {}
            for record in artists.values():
                name = _most_common(record["names"], UNKNOWN_ARTIST)
                artist_rows.append(
                    (
                        record["id"],
                        record["normalized"],
                        search_text(name),
                        name,
                        record["track_count"],
                        len(record["albums"]),
                    )
                )
                artist_id_to_row_id[str(record["id"])] = name
            target.executemany(
                """
                INSERT INTO artists(
                    id, normalized_name, search_name, name, track_count, album_count
                )
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                artist_rows,
            )

            genre_rows = []
            for record in genres.values():
                name = _most_common(record["names"], "Unknown")
                genre_rows.append(
                    (
                        record["id"],
                        record["normalized"],
                        search_text(name),
                        name,
                        ",".join(sorted(record["sources"])),
                        record["track_count"],
                        len(record["artists"]),
                        len(record["albums"]),
                    )
                )
            target.executemany(
                """
                INSERT INTO genres(
                    id, normalized_name, search_name, name, sources, track_count,
                    artist_count, album_count
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                genre_rows,
            )

            album_rows_insert = []
            for record in albums.values():
                owner_id = str(record["artist_id"])
                owner_name = artist_id_to_row_id.get(owner_id, UNKNOWN_ARTIST)
                album_rows_insert.append(
                    (
                        record["id"],
                        record["source_album_id"],
                        record["title"],
                        record["normalized_title"],
                        search_text(str(record["title"])),
                        owner_id,
                        owner_name,
                        normalize_text(owner_name),
                        search_text(owner_name),
                        record["year"],
                        int(bool(record["compilation"])),
                        record["artpath"],
                        record["track_count"],
                        int(bool(record["synthetic"])),
                    )
                )
            target.executemany(
                """
                INSERT INTO albums(
                    id, source_album_id, title, normalized_title, search_title, artist_id,
                    artist_name, normalized_artist_name, search_artist_name, year, compilation,
                    artpath, track_count, synthetic
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                album_rows_insert,
            )

            target.executemany(
                """
                INSERT INTO artist_genres(artist_id, genre_id, track_count)
                VALUES (?, ?, ?)
                """,
                [(a, g, count) for (a, g), count in sorted(artist_genre_counts.items())],
            )
            target.executemany(
                """
                INSERT INTO album_genres(album_id, genre_id, track_count)
                VALUES (?, ?, ?)
                """,
                [(a, g, count) for (a, g), count in sorted(album_genre_counts.items())],
            )

            target.executemany(
                """
                INSERT INTO album_artists(album_id, artist_id, track_count)
                VALUES (?, ?, ?)
                """,
                [(a, ar, count) for (a, ar), count in sorted(album_artist_counts.items())],
            )

            # Precompute a sparse genre similarity graph. Artists with many tags are
            # capped to prevent very broad taggers from connecting the entire map.
            artist_genres: dict[str, list[tuple[str, int]]] = defaultdict(list)
            for (artist_id, genre_id), count in artist_genre_counts.items():
                artist_genres[artist_id].append((genre_id, count))

            pair_counts: Counter[tuple[str, str]] = Counter()
            for values in artist_genres.values():
                top = sorted(values, key=lambda pair: pair[1], reverse=True)[:12]
                for left, right in combinations(sorted(g for g, _ in top), 2):
                    pair_counts[(left, right)] += 1

            genre_artist_counts = {
                row[0]: row[1] for row in target.execute("SELECT id, artist_count FROM genres")
            }
            candidate_edges: dict[str, list[tuple[str, str, int, float]]] = defaultdict(list)
            for (left, right), shared in pair_counts.items():
                if shared < 2:
                    continue
                denominator = (
                    genre_artist_counts.get(left, 1) * genre_artist_counts.get(right, 1)
                ) ** 0.5
                weight = shared / max(denominator, 1.0)
                if weight < 0.03:
                    continue
                candidate_edges[left].append((left, right, shared, weight))
                candidate_edges[right].append((left, right, shared, weight))

            selected: set[tuple[str, str, int, float]] = set()
            for edge_candidates in candidate_edges.values():
                for edge in sorted(
                    edge_candidates, key=lambda item: (item[3], item[2]), reverse=True
                )[:8]:
                    selected.add(edge)

            target.executemany(
                """
                INSERT INTO genre_edges(genre_id, related_genre_id, shared_artists, weight)
                VALUES (?, ?, ?, ?)
                """,
                sorted(selected),
            )

            canonical_count = sum(1 for row in album_rows_insert if row[13] == 0)
            synthetic_count = len(album_rows_insert) - canonical_count
            meta_values = {
                "schema_version": str(INDEX_SCHEMA_VERSION),
                "source_fingerprint": fingerprint,
                "source_size": str(source_path.stat().st_size),
                "built_at": str(int(time.time())),
                "track_count": str(len(track_rows)),
                "artist_count": str(len(artist_rows)),
                "album_count": str(len(album_rows_insert)),
                "genre_count": str(len(genre_rows)),
                "canonical_album_count": str(canonical_count),
                "synthetic_album_count": str(synthetic_count),
                "standalone_track_count": str(standalone_tracks),
                "build_seconds": f"{time.monotonic() - started:.3f}",
            }
            target.executemany(
                "INSERT INTO meta(key, value) VALUES (?, ?)", sorted(meta_values.items())
            )
            target.commit()
            target.execute("PRAGMA optimize")
            target.close()
            source.close()
            os.replace(temporary, index_path)
            return meta_values
        except Exception:
            target.close()
            source.close()
            raise
    except Exception:
        temporary.unlink(missing_ok=True)
        raise
