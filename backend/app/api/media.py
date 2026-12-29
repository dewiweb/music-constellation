"""Shared local-media streaming helpers."""
from __future__ import annotations

import mimetypes
import os
from collections.abc import Iterator
from typing import BinaryIO

from fastapi import HTTPException, Request, status
from fastapi.responses import StreamingResponse

CHUNK_SIZE = 256 * 1024

AUDIO_EXTENSIONS = {
    ".aac",
    ".aif",
    ".aiff",
    ".ape",
    ".dsf",
    ".flac",
    ".m4a",
    ".m4b",
    ".mka",
    ".mp2",
    ".mp3",
    ".mp4",
    ".oga",
    ".ogg",
    ".opus",
    ".wav",
    ".wma",
    ".wv",
}
ARTWORK_EXTENSIONS = {".jpeg", ".jpg", ".png", ".webp"}


def ensure_allowed_media(path: bytes, kind: str) -> None:
    extension = os.path.splitext(os.fsdecode(path))[1].lower()
    allowed = ARTWORK_EXTENSIONS if kind == "artwork" else AUDIO_EXTENSIONS
    if extension not in allowed:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unsupported media file type")


def file_chunks(handle: BinaryIO, remaining: int | None = None) -> Iterator[bytes]:
    while True:
        size = CHUNK_SIZE if remaining is None else min(CHUNK_SIZE, remaining)
        if size <= 0:
            break
        chunk = handle.read(size)
        if not chunk:
            break
        yield chunk
        if remaining is not None:
            remaining -= len(chunk)


def parse_range(header: str | None, size: int) -> tuple[int, int] | None:
    if not header:
        return None
    if not header.startswith("bytes=") or "," in header:
        raise HTTPException(status.HTTP_416_RANGE_NOT_SATISFIABLE, "Unsupported Range header")

    spec = header.removeprefix("bytes=").strip()
    if "-" not in spec:
        raise HTTPException(status.HTTP_416_RANGE_NOT_SATISFIABLE, "Invalid Range header")
    start_text, end_text = spec.split("-", 1)
    try:
        if start_text == "":
            suffix = int(end_text)
            if suffix <= 0:
                raise ValueError
            start = max(0, size - suffix)
            end = size - 1
        else:
            start = int(start_text)
            end = int(end_text) if end_text else size - 1
    except ValueError as exc:
        raise HTTPException(status.HTTP_416_RANGE_NOT_SATISFIABLE, "Invalid Range header") from exc

    if start < 0 or end < start or start >= size:
        raise HTTPException(status.HTTP_416_RANGE_NOT_SATISFIABLE, "Range outside file size")
    return start, min(end, size - 1)


def media_type(path: bytes, fallback: str) -> str:
    guessed, _ = mimetypes.guess_type(os.fsdecode(path))
    return guessed or fallback


def stream_bytes(path: bytes, request: Request, fallback_type: str) -> StreamingResponse:
    try:
        stat = os.stat(path)
    except OSError:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, "Media file is not available on disk"
        ) from None
    if not os.path.isfile(path) or stat.st_size <= 0:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Media file is empty or not a regular file")

    byte_range = parse_range(request.headers.get("range"), stat.st_size)
    start = byte_range[0] if byte_range else 0
    end = byte_range[1] if byte_range else stat.st_size - 1
    length = end - start + 1

    def iterator() -> Iterator[bytes]:
        with open(path, "rb") as handle:
            handle.seek(start)
            yield from file_chunks(handle, length)

    headers = {
        "Accept-Ranges": "bytes",
        "Content-Length": str(length),
        "Cache-Control": "private, max-age=3600",
    }
    response_status = status.HTTP_200_OK
    if byte_range:
        headers["Content-Range"] = f"bytes {start}-{end}/{stat.st_size}"
        response_status = status.HTTP_206_PARTIAL_CONTENT

    return StreamingResponse(
        iterator(),
        status_code=response_status,
        headers=headers,
        media_type=media_type(path, fallback_type),
    )
