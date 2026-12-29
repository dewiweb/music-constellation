"""Read-only query layer over the normalized library index."""
from __future__ import annotations

import sqlite3
from contextlib import closing
from pathlib import Path
from typing import Any, Literal, cast

from app.library.beets import connect_readonly, search_text


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


class LibraryRepository:
    """Small synchronous repository.

    SQLite connections are cheap and each query gets its own read-only connection. That
    avoids shared-connection threading problems and keeps the desktop backend simple.
    """

    def __init__(self, index_path: Path):
        self.index_path = index_path

    def _connect(self) -> sqlite3.Connection:
        return connect_readonly(self.index_path)

    def _rows(self, sql: str, parameters: tuple[Any, ...] = ()) -> list[sqlite3.Row]:
        with closing(self._connect()) as conn:
            return conn.execute(sql, parameters).fetchall()

    def _row(self, sql: str, parameters: tuple[Any, ...] = ()) -> sqlite3.Row | None:
        with closing(self._connect()) as conn:
            return cast(sqlite3.Row | None, conn.execute(sql, parameters).fetchone())

    @staticmethod
    def _genre(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": row["id"],
            "name": row["name"],
            "track_count": row["track_count"],
            "artist_count": row["artist_count"],
            "album_count": row["album_count"],
            "sources": [part for part in str(row["sources"]).split(",") if part],
        }

    @staticmethod
    def _artist(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": row["id"],
            "name": row["name"],
            "track_count": row["track_count"],
            "album_count": row["album_count"],
        }

    @staticmethod
    def _album(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": row["id"],
            "title": row["title"],
            "artist_id": row["artist_id"],
            "artist_name": row["artist_name"],
            "year": row["year"],
            "track_count": row["track_count"],
            "compilation": bool(row["compilation"]),
            "synthetic": bool(row["synthetic"]),
            "has_artwork": row["artpath"] is not None,
        }

    @staticmethod
    def _lyrics_available(value: Any) -> bool:
        if not value:
            return False
        return str(value).strip().casefold() not in {"no lyrics found", "no lyrics found."}

    @staticmethod
    def _track(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": row["id"],
            "title": row["title"],
            "artist_id": row["artist_id"],
            "artist_name": row["artist_name"],
            "album_id": row["album_id"],
            "album_title": row["album_title"],
            "duration": row["duration"],
            "year": row["year"],
            "track_number": row["track_number"],
            "disc_number": row["disc_number"],
            "format": row["format"],
            "bitrate": row["bitrate"],
            "lyrics_available": LibraryRepository._lyrics_available(row["lyrics"]),
        }

    def stats(self) -> dict[str, int]:
        row = self._row(
            """
            SELECT
              (SELECT COUNT(*) FROM tracks) AS track_count,
              (SELECT COUNT(*) FROM artists) AS artist_count,
              (SELECT COUNT(*) FROM albums) AS album_count,
              (SELECT COUNT(*) FROM genres) AS genre_count,
              (SELECT COUNT(*) FROM albums WHERE synthetic=0) AS canonical_album_count,
              (SELECT COUNT(*) FROM albums WHERE synthetic=1) AS synthetic_album_count,
              (SELECT COUNT(*) FROM tracks WHERE album_id IS NULL) AS standalone_track_count
            """
        )
        assert row is not None
        return {key: int(row[key]) for key in row.keys()}

    def meta(self) -> dict[str, str]:
        try:
            rows = self._rows("SELECT key, value FROM meta")
        except sqlite3.Error:
            return {}
        return {str(row["key"]): str(row["value"]) for row in rows}

    def list_genres(
        self, offset: int = 0, limit: int | None = 100
    ) -> tuple[list[dict[str, Any]], int]:
        sql_limit = limit if limit is not None else -1
        rows = self._rows(
            """
            SELECT * FROM genres
            ORDER BY track_count DESC, normalized_name ASC
            LIMIT ? OFFSET ?
            """,
            (sql_limit, offset),
        )
        total = int(self._row("SELECT COUNT(*) AS c FROM genres")["c"])  # type: ignore[index]
        return [self._genre(row) for row in rows], total

    def get_genre(self, genre_id: str) -> dict[str, Any] | None:
        row = self._row("SELECT * FROM genres WHERE id=?", (genre_id,))
        return self._genre(row) if row else None

    def list_artists(
        self,
        offset: int = 0,
        limit: int | None = 100,
        genre_id: str | None = None,
    ) -> tuple[list[dict[str, Any]], int]:
        sql_limit = limit if limit is not None else -1
        if genre_id:
            rows = self._rows(
                """
                SELECT a.* FROM artists a
                JOIN artist_genres ag ON ag.artist_id=a.id
                WHERE ag.genre_id=?
                ORDER BY ag.track_count DESC, a.normalized_name ASC
                LIMIT ? OFFSET ?
                """,
                (genre_id, sql_limit, offset),
            )
            total_row = self._row(
                "SELECT COUNT(*) AS c FROM artist_genres WHERE genre_id=?", (genre_id,)
            )
        else:
            rows = self._rows(
                """
                SELECT * FROM artists
                ORDER BY track_count DESC, normalized_name ASC
                LIMIT ? OFFSET ?
                """,
                (sql_limit, offset),
            )
            total_row = self._row("SELECT COUNT(*) AS c FROM artists")
        return [self._artist(row) for row in rows], int(total_row["c"])  # type: ignore[index]

    def get_artist(self, artist_id: str) -> dict[str, Any] | None:
        row = self._row("SELECT * FROM artists WHERE id=?", (artist_id,))
        if row is None:
            return None
        artist = self._artist(row)
        genre_rows = self._rows(
            """
            SELECT g.name FROM artist_genres ag
            JOIN genres g ON g.id=ag.genre_id
            WHERE ag.artist_id=?
            ORDER BY ag.track_count DESC, g.name COLLATE NOCASE
            LIMIT 8
            """,
            (artist_id,),
        )
        artist["genres"] = [str(genre["name"]) for genre in genre_rows]
        return artist

    def list_albums(
        self,
        offset: int = 0,
        limit: int | None = 100,
        artist_id: str | None = None,
        genre_id: str | None = None,
    ) -> tuple[list[dict[str, Any]], int]:
        sql_limit = limit if limit is not None else -1
        where: list[str] = []
        joins: list[str] = []
        params: list[Any] = []
        if artist_id:
            joins.append("JOIN album_artists aa ON aa.album_id=albums.id")
            where.append("aa.artist_id=?")
            params.append(artist_id)
        if genre_id:
            joins.append("JOIN album_genres ag ON ag.album_id=albums.id")
            where.append("ag.genre_id=?")
            params.append(genre_id)

        where_sql = "WHERE " + " AND ".join(f"({part})" for part in where) if where else ""
        join_sql = "\n".join(joins)
        rows = self._rows(
            f"""
            SELECT DISTINCT albums.* FROM albums
            {join_sql}
            {where_sql}
            ORDER BY CASE WHEN albums.year IS NULL THEN 1 ELSE 0 END,
                     albums.year DESC, albums.normalized_title ASC
            LIMIT ? OFFSET ?
            """,
            (*params, sql_limit, offset),
        )
        count_row = self._row(
            f"""
            SELECT COUNT(DISTINCT albums.id) AS c FROM albums
            {join_sql}
            {where_sql}
            """,
            tuple(params),
        )
        return [self._album(row) for row in rows], int(count_row["c"])  # type: ignore[index]

    def get_album(self, album_id: str) -> dict[str, Any] | None:
        row = self._row("SELECT * FROM albums WHERE id=?", (album_id,))
        return self._album(row) if row else None

    def list_tracks(
        self,
        offset: int = 0,
        limit: int | None = 100,
        artist_id: str | None = None,
        album_id: str | None = None,
        genre_id: str | None = None,
    ) -> tuple[list[dict[str, Any]], int]:
        sql_limit = limit if limit is not None else -1
        where: list[str] = []
        joins: list[str] = []
        params: list[Any] = []
        if artist_id:
            where.append("tracks.artist_id=?")
            params.append(artist_id)
        if album_id:
            where.append("tracks.album_id=?")
            params.append(album_id)
        if genre_id:
            joins.append("JOIN track_genres tg ON tg.track_id=tracks.id")
            where.append("tg.genre_id=?")
            params.append(genre_id)

        where_sql = "WHERE " + " AND ".join(where) if where else ""
        join_sql = "\n".join(joins)
        order_sql = (
            """
            COALESCE(tracks.disc_number, 1),
            COALESCE(tracks.track_number, 999999),
            tracks.normalized_title ASC,
            tracks.id ASC
            """
            if album_id
            else """
            CASE WHEN tracks.year IS NULL THEN 1 ELSE 0 END,
            tracks.year DESC,
            tracks.normalized_title ASC,
            tracks.id ASC
            """
        )
        rows = self._rows(
            f"""
            SELECT DISTINCT tracks.* FROM tracks
            {join_sql}
            {where_sql}
            ORDER BY {order_sql}
            LIMIT ? OFFSET ?
            """,
            (*params, sql_limit, offset),
        )
        count_row = self._row(
            f"SELECT COUNT(DISTINCT tracks.id) AS c FROM tracks {join_sql} {where_sql}",
            tuple(params),
        )
        return [self._track(row) for row in rows], int(count_row["c"])  # type: ignore[index]

    def get_track(self, track_id: str) -> dict[str, Any] | None:
        row = self._row("SELECT * FROM tracks WHERE id=?", (track_id,))
        if row is None:
            return None
        result = self._track(row)
        genre_rows = self._rows(
            """
            SELECT g.id, g.name FROM genres g
            JOIN track_genres tg ON tg.genre_id=g.id
            WHERE tg.track_id=?
            ORDER BY g.name COLLATE NOCASE
            """,
            (track_id,),
        )
        result.update(
            {
                "genre_ids": [row2["id"] for row2 in genre_rows],
                "genre_names": [row2["name"] for row2 in genre_rows],
                "lyrics_available": LibraryRepository._lyrics_available(row["lyrics"]),
            }
        )
        return result

    def search(self, query: str, limit_per_type: int = 8) -> dict[str, Any]:
        normalized = search_text(query)
        if not normalized:
            return {"query": query, "genres": [], "artists": [], "albums": [], "tracks": []}
        escaped = _escape_like(normalized)
        pattern = f"%{escaped}%"
        compact = normalized.replace(" ", "")
        compact_pattern = f"%{escaped.replace(' ', '')}%"
        prefix_pattern = f"{escaped}%"

        genres = self._rows(
            """
            SELECT * FROM genres
            WHERE search_name LIKE ? ESCAPE '\\'
               OR replace(search_name, ' ', '') LIKE ? ESCAPE '\\'
            ORDER BY CASE
                WHEN search_name = ? OR replace(search_name, ' ', '') = ? THEN 0
                WHEN search_name LIKE ? ESCAPE '\\' THEN 1
                ELSE 2
            END, track_count DESC LIMIT ?
            """,
            (pattern, compact_pattern, normalized, compact, prefix_pattern, limit_per_type),
        )
        artists = self._rows(
            """
            SELECT * FROM artists
            WHERE search_name LIKE ? ESCAPE '\\'
               OR replace(search_name, ' ', '') LIKE ? ESCAPE '\\'
            ORDER BY CASE
                WHEN search_name = ? OR replace(search_name, ' ', '') = ? THEN 0
                WHEN search_name LIKE ? ESCAPE '\\' THEN 1
                ELSE 2
            END, track_count DESC LIMIT ?
            """,
            (pattern, compact_pattern, normalized, compact, prefix_pattern, limit_per_type),
        )
        albums = self._rows(
            """
            SELECT * FROM albums
            WHERE search_title LIKE ? ESCAPE '\\'
               OR replace(search_title, ' ', '') LIKE ? ESCAPE '\\'
               OR search_artist_name LIKE ? ESCAPE '\\'
               OR replace(search_artist_name, ' ', '') LIKE ? ESCAPE '\\'
            ORDER BY CASE
                WHEN search_title = ? OR search_artist_name = ?
                  OR replace(search_title, ' ', '') = ?
                  OR replace(search_artist_name, ' ', '') = ? THEN 0
                WHEN search_title LIKE ? ESCAPE '\\' OR search_artist_name LIKE ? ESCAPE '\\' THEN 1
                ELSE 2
            END, track_count DESC LIMIT ?
            """,
            (
                pattern,
                compact_pattern,
                pattern,
                compact_pattern,
                normalized,
                normalized,
                compact,
                compact,
                prefix_pattern,
                prefix_pattern,
                limit_per_type,
            ),
        )
        tracks = self._rows(
            """
            SELECT * FROM tracks
            WHERE search_title LIKE ? ESCAPE '\\'
               OR replace(search_title, ' ', '') LIKE ? ESCAPE '\\'
               OR search_artist_name LIKE ? ESCAPE '\\'
               OR replace(search_artist_name, ' ', '') LIKE ? ESCAPE '\\'
               OR search_album_title LIKE ? ESCAPE '\\'
               OR replace(search_album_title, ' ', '') LIKE ? ESCAPE '\\'
            ORDER BY CASE
                WHEN search_title = ? OR search_artist_name = ? OR search_album_title = ?
                  OR replace(search_title, ' ', '') = ?
                  OR replace(search_artist_name, ' ', '') = ?
                  OR replace(search_album_title, ' ', '') = ? THEN 0
                WHEN search_title LIKE ? ESCAPE '\\'
                  OR search_artist_name LIKE ? ESCAPE '\\'
                  OR search_album_title LIKE ? ESCAPE '\\' THEN 1
                ELSE 2
            END, year DESC, normalized_title ASC LIMIT ?
            """,
            (
                pattern,
                compact_pattern,
                pattern,
                compact_pattern,
                pattern,
                compact_pattern,
                normalized,
                normalized,
                normalized,
                compact,
                compact,
                compact,
                prefix_pattern,
                prefix_pattern,
                prefix_pattern,
                limit_per_type,
            ),
        )

        tokens = [token for token in normalized.split() if token]
        if not tracks and len(tokens) > 1:
            # People often search with fragments from several fields, such as
            # “single alpha” or “christine wampas”. Require every token somewhere in the
            # normalized track/title/artist/album document instead of requiring the whole
            # query to be contiguous in a single field.
            document_sql = (
                "tracks.search_title || ' ' || tracks.search_artist_name || ' ' || "
                "COALESCE(tracks.search_album_title, '')"
            )
            token_where = " AND ".join(f"instr({document_sql}, ?) > 0" for _ in tokens)
            tracks = self._rows(
                f"""
                SELECT tracks.* FROM tracks
                WHERE {token_where}
                ORDER BY CASE WHEN tracks.year IS NULL THEN 1 ELSE 0 END,
                         tracks.year DESC, tracks.normalized_title ASC
                LIMIT ?
                """,
                (*tokens, limit_per_type),
            )

        return {
            "query": query,
            "genres": [self._genre(row) for row in genres],
            "artists": [self._artist(row) for row in artists],
            "albums": [self._album(row) for row in albums],
            "tracks": [self._track(row) for row in tracks],
        }

    @staticmethod
    def _node_from_genre(genre: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": genre["id"],
            "entity_id": genre["id"],
            "type": "genre",
            "label": genre["name"],
            "track_count": genre["track_count"],
            "artist_count": genre["artist_count"],
            "album_count": genre["album_count"],
        }

    @staticmethod
    def _node_from_artist(artist: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": artist["id"],
            "entity_id": artist["id"],
            "type": "artist",
            "label": artist["name"],
            "track_count": artist["track_count"],
            "album_count": artist["album_count"],
        }

    @staticmethod
    def _node_from_album(album: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": album["id"],
            "entity_id": album["id"],
            "type": "album",
            "label": album["title"],
            "track_count": album["track_count"],
            "year": album["year"],
            "artist_name": album["artist_name"],
        }

    @staticmethod
    def _node_from_track(track: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": track["id"],
            "entity_id": track["id"],
            "type": "track",
            "label": track["title"],
            "track_count": None,
            "year": track["year"],
            "artist_name": track["artist_name"],
            "album_title": track["album_title"],
            "duration": track["duration"],
        }

    def graph_bootstrap(self, limit: int | None = 80, max_edges: int = 240) -> dict[str, Any]:
        genres, _ = self.list_genres(0, limit)
        ids = [genre["id"] for genre in genres]
        edges: list[sqlite3.Row] = []
        if ids:
            placeholders = ",".join("?" for _ in ids)
            edges = self._rows(
                f"""
                SELECT * FROM genre_edges
                WHERE genre_id IN ({placeholders}) AND related_genre_id IN ({placeholders})
                ORDER BY weight DESC, shared_artists DESC
                LIMIT ?
                """,
                (*ids, *ids, max_edges),
            )
        return {
            "center": None,
            "nodes": [self._node_from_genre(genre) for genre in genres],
            "edges": [
                {
                    "source": row["genre_id"],
                    "target": row["related_genre_id"],
                    "type": "genre-genre",
                    "weight": row["weight"],
                }
                for row in edges
            ],
        }

    def graph_neighborhood(
        self,
        entity_type: Literal["genre", "artist", "album", "track"],
        entity_id: str,
        limit: int = 60,
        exhaustive: bool = False,
    ) -> dict[str, Any] | None:
        nodes: dict[str, dict[str, Any]] = {}
        edges: list[dict[str, Any]] = []

        def add_node(node: dict[str, Any]) -> None:
            nodes[str(node["id"])] = node

        def add_edge(source: str, target: str, edge_type: str, weight: float | None = None) -> None:
            if source in nodes and target in nodes and source != target:
                edges.append(
                    {"source": source, "target": target, "type": edge_type, "weight": weight}
                )

        def sql_limit(value: int) -> int:
            return -1 if exhaustive else value

        def remaining_limit() -> int | None:
            if exhaustive:
                return None
            return max(1, limit - len(nodes))

        third = max(5, limit // 3)

        if entity_type == "genre":
            genre = self.get_genre(entity_id)
            if genre is None:
                return None
            add_node(self._node_from_genre(genre))

            related_rows = self._rows(
                """
                SELECT g.*, e.weight FROM genre_edges e
                JOIN genres g ON g.id = CASE
                    WHEN e.genre_id=? THEN e.related_genre_id ELSE e.genre_id END
                WHERE e.genre_id=? OR e.related_genre_id=?
                ORDER BY e.weight DESC, e.shared_artists DESC
                LIMIT ?
                """,
                (entity_id, entity_id, entity_id, sql_limit(third)),
            )
            for row in related_rows:
                add_node(self._node_from_genre(self._genre(row)))
                add_edge(entity_id, row["id"], "genre-genre", row["weight"])

            artists, _ = self.list_artists(0, remaining_limit(), genre_id=entity_id)
            for artist in artists:
                add_node(self._node_from_artist(artist))
                add_edge(entity_id, artist["id"], "genre-artist")

            if exhaustive:
                albums, _ = self.list_albums(0, None, genre_id=entity_id)
                for album in albums:
                    add_node(self._node_from_album(album))
                    add_edge(album["id"], entity_id, "album-genre")

        elif entity_type == "artist":
            artist_entity = self.get_artist(entity_id)
            if artist_entity is None:
                return None
            add_node(self._node_from_artist(artist_entity))

            genre_rows = self._rows(
                """
                SELECT g.*, ag.track_count AS affinity FROM artist_genres ag
                JOIN genres g ON g.id=ag.genre_id
                WHERE ag.artist_id=?
                ORDER BY affinity DESC LIMIT ?
                """,
                (entity_id, sql_limit(max(3, limit // 4))),
            )
            for row in genre_rows:
                add_node(self._node_from_genre(self._genre(row)))
                add_edge(row["id"], entity_id, "genre-artist")

            albums, _ = self.list_albums(0, remaining_limit(), artist_id=entity_id)
            for album in albums:
                add_node(self._node_from_album(album))
                add_edge(entity_id, album["id"], "artist-album")

            if exhaustive:
                tracks, _ = self.list_tracks(0, None, artist_id=entity_id)
                for track in tracks:
                    add_node(self._node_from_track(track))
                    add_edge(entity_id, track["id"], "artist-track")
                    album_id = track.get("album_id")
                    if album_id and str(album_id) in nodes:
                        add_edge(str(album_id), track["id"], "album-track")

        elif entity_type == "album":
            album_entity = self.get_album(entity_id)
            if album_entity is None:
                return None
            add_node(self._node_from_album(album_entity))
            if exhaustive:
                artist_rows = self._rows(
                    """
                    SELECT a.*, aa.track_count AS affinity FROM album_artists aa
                    JOIN artists a ON a.id=aa.artist_id
                    WHERE aa.album_id=?
                    ORDER BY affinity DESC, a.normalized_name ASC
                    """,
                    (entity_id,),
                )
                for row in artist_rows:
                    artist = self._artist(row)
                    add_node(self._node_from_artist(artist))
                    add_edge(artist["id"], entity_id, "artist-album")
            else:
                owner = self.get_artist(str(album_entity["artist_id"]))
                if owner:
                    add_node(self._node_from_artist(owner))
                    add_edge(owner["id"], entity_id, "artist-album")

            genre_rows = self._rows(
                """
                SELECT g.*, ag.track_count AS affinity FROM album_genres ag
                JOIN genres g ON g.id=ag.genre_id
                WHERE ag.album_id=?
                ORDER BY affinity DESC LIMIT ?
                """,
                (entity_id, sql_limit(max(2, limit // 6))),
            )
            for row in genre_rows:
                add_node(self._node_from_genre(self._genre(row)))
                add_edge(entity_id, row["id"], "album-genre")

            tracks, _ = self.list_tracks(0, remaining_limit(), album_id=entity_id)
            for track in tracks:
                add_node(self._node_from_track(track))
                add_edge(entity_id, track["id"], "album-track")
                if exhaustive:
                    track_artist_id = str(track["artist_id"])
                    if track_artist_id in nodes:
                        add_edge(track_artist_id, track["id"], "artist-track")

        elif entity_type == "track":
            track_entity = self.get_track(entity_id)
            if track_entity is None:
                return None
            add_node(self._node_from_track(track_entity))
            track_artist = self.get_artist(str(track_entity["artist_id"]))
            if track_artist:
                add_node(self._node_from_artist(track_artist))
            album_id = track_entity.get("album_id")
            if album_id:
                track_album = self.get_album(str(album_id))
                if track_album:
                    add_node(self._node_from_album(track_album))
                    add_edge(str(album_id), entity_id, "album-track")
            if track_artist:
                add_edge(str(track_artist["id"]), entity_id, "artist-track")
            if track_artist and album_id and str(album_id) in nodes:
                add_edge(str(track_artist["id"]), str(album_id), "artist-album")
            genre_ids = [str(genre_id) for genre_id in track_entity.get("genre_ids", [])]
            if not exhaustive:
                genre_ids = genre_ids[:third]
            for genre_id in genre_ids:
                genre = self.get_genre(genre_id)
                if genre:
                    add_node(self._node_from_genre(genre))
                    if track_artist:
                        add_edge(genre_id, str(track_artist["id"]), "genre-artist")
        else:
            return None

        # Deduplicate edges after all insertions.
        unique_edges: dict[tuple[str, str, str], dict[str, Any]] = {}
        for edge in edges:
            unique_edges[(str(edge["source"]), str(edge["target"]), str(edge["type"]))] = edge
        return {
            "center": entity_id,
            "nodes": list(nodes.values()),
            "edges": list(unique_edges.values()),
        }

    def track_file_path(self, track_id: str) -> bytes | None:
        row = self._row("SELECT path FROM tracks WHERE id=?", (track_id,))
        if row is None or row["path"] is None:
            return None
        return bytes(row["path"])

    def album_artwork_path(self, track_id: str) -> bytes | None:
        row = self._row(
            """
            SELECT a.artpath FROM tracks t
            JOIN albums a ON a.id=t.album_id
            WHERE t.id=?
            """,
            (track_id,),
        )
        if row is None or row["artpath"] is None:
            return None
        return bytes(row["artpath"])

    def album_artwork_file_path(self, album_id: str) -> bytes | None:
        row = self._row("SELECT artpath FROM albums WHERE id=?", (album_id,))
        if row is None or row["artpath"] is None:
            return None
        return bytes(row["artpath"])

    def track_lyrics(self, track_id: str) -> str | None:
        row = self._row("SELECT lyrics FROM tracks WHERE id=?", (track_id,))
        if row is None or not row["lyrics"]:
            return None
        if not self._lyrics_available(row["lyrics"]):
            return None
        return str(row["lyrics"])
