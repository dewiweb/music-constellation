"""Validation and parsing helpers for beets SQLite databases."""
from __future__ import annotations

import hashlib
import os
import re
import sqlite3
import unicodedata
from contextlib import closing
from pathlib import Path
from typing import Any
from urllib.parse import quote

SQLITE_HEADER = b"SQLite format 3\x00"

REQUIRED_ITEM_COLUMNS = {
    "id",
    "path",
    "title",
    "artist",
    "albumartist",
    "album",
    "album_id",
    "genre",
    "style",
    "year",
    "track",
    "disc",
    "length",
    "format",
    "bitrate",
    "lyrics",
}

REQUIRED_ALBUM_COLUMNS = {
    "id",
    "album",
    "albumartist",
    "artpath",
    "year",
    "comp",
}

_WHITESPACE_RE = re.compile(r"\s+")
_TAG_SEPARATOR_RE = re.compile(r"\s*[;,|]\s*")


class BeetsValidationError(ValueError):
    """Raised when a file is not a usable beets library database."""


def sqlite_readonly_uri(path: Path) -> str:
    """Build a SQLite read-only URI while escaping path characters correctly."""
    resolved = path.absolute()
    return "file:" + quote(str(resolved), safe="/") + "?mode=ro"


def connect_readonly(path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(sqlite_readonly_uri(path), uri=True)
    conn.row_factory = sqlite3.Row
    return conn


def file_sha256(path: Path, chunk_size: int = 1024 * 1024) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        while chunk := handle.read(chunk_size):
            digest.update(chunk)
    return digest.hexdigest()


def validate_beets_database(path: Path) -> None:
    """Validate that *path* is a readable SQLite database with the beets schema."""
    if not path.exists():
        raise BeetsValidationError(f"Database file does not exist: {path}")
    if not path.is_file():
        raise BeetsValidationError(f"Database path is not a file: {path}")
    if path.stat().st_size < 100:
        raise BeetsValidationError("File is too small to be a SQLite database")

    try:
        with open(path, "rb") as handle:
            if handle.read(16) != SQLITE_HEADER:
                raise BeetsValidationError("File is not a SQLite database")
    except OSError as exc:
        raise BeetsValidationError(f"Cannot read database file: {exc}") from exc

    try:
        with closing(connect_readonly(path)) as conn:
            tables = {
                str(row[0]).lower()
                for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
            }
            if "items" not in tables or "albums" not in tables:
                raise BeetsValidationError("SQLite file does not contain beets items/albums tables")

            item_columns = {str(row[1]) for row in conn.execute("PRAGMA table_info(items)")}
            album_columns = {str(row[1]) for row in conn.execute("PRAGMA table_info(albums)")}
            missing_items = sorted(REQUIRED_ITEM_COLUMNS - item_columns)
            missing_albums = sorted(REQUIRED_ALBUM_COLUMNS - album_columns)
            if missing_items or missing_albums:
                parts: list[str] = []
                if missing_items:
                    parts.append("items missing " + ", ".join(missing_items))
                if missing_albums:
                    parts.append("albums missing " + ", ".join(missing_albums))
                raise BeetsValidationError("Unsupported beets schema: " + "; ".join(parts))

            # Force SQLite to read the schema and at least one row/page. SELECT 1 alone is
            # not a validation because it never touches the database file.
            conn.execute("SELECT COUNT(*) FROM items").fetchone()
            conn.execute("SELECT COUNT(*) FROM albums").fetchone()
    except sqlite3.Error as exc:
        if isinstance(exc, BeetsValidationError):
            raise
        raise BeetsValidationError(f"Cannot read SQLite database: {exc}") from exc


def clean_text(value: Any, default: str = "") -> str:
    """Convert beets text-ish values to safe display text."""
    if value is None:
        return default
    if isinstance(value, bytes):
        text = value.decode("utf-8", "replace")
    else:
        text = str(value)
    return _WHITESPACE_RE.sub(" ", text).strip()


def normalize_text(value: str) -> str:
    """Unicode-insensitive but punctuation-preserving normalization."""
    normalized = unicodedata.normalize("NFKC", value).casefold()
    return _WHITESPACE_RE.sub(" ", normalized).strip()


def stable_id(prefix: str, value: str) -> str:
    digest = hashlib.sha256(value.encode("utf-8")).hexdigest()[:20]
    return f"{prefix}_{digest}"


def split_tags(*values: Any) -> list[tuple[str, str, str]]:
    """Split beets genre/style fields.

    Returns tuples of `(normalized_name, display_name, source)`. Beets installations use
    semicolons, pipes and commas as multi-value separators in practice. Slash is kept
    because names such as `Funk / Soul` are meaningful single tags.
    """
    result: list[tuple[str, str, str]] = []
    seen: set[tuple[str, str]] = set()
    for source_index, value in enumerate(values):
        source = "genre" if source_index == 0 else "style"
        text = clean_text(value)
        if not text:
            continue
        for part in _TAG_SEPARATOR_RE.split(text):
            display = clean_text(part)
            if not display:
                continue
            normalized = normalize_text(display)
            key = (normalized, source)
            if normalized and key not in seen:
                seen.add(key)
                result.append((normalized, display, source))
    return result


def bytes_path(value: Any) -> bytes | None:
    """Preserve filesystem paths as bytes so unusual filenames keep working."""
    if value is None or value == "" or value == b"":
        return None
    if isinstance(value, bytes):
        return value
    if isinstance(value, memoryview):
        return bytes(value)
    return os.fsencode(str(value))


def optional_int(value: Any) -> int | None:
    if value is None or value == "":
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def optional_float(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None
