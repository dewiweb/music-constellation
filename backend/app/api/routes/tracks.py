"""Track metadata, lyrics, artwork and ranged audio streaming."""
from __future__ import annotations

import mimetypes
import os
from collections.abc import Iterator
from typing import BinaryIO

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import StreamingResponse

from app.api.deps import get_repository
from app.library.repository import LibraryRepository
from app.schemas import TrackDetail

router = APIRouter(prefix="/tracks", tags=["tracks"])
CHUNK_SIZE = 256 * 1024


def _file_chunks(handle: BinaryIO, remaining: int | None = None) -> Iterator[bytes]:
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


def _parse_range(header: str | None, size: int) -> tuple[int, int] | None:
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


def _media_type(path: bytes, fallback: str) -> str:
    guessed, _ = mimetypes.guess_type(os.fsdecode(path))
    return guessed or fallback


def _stream_bytes(path: bytes, request: Request, fallback_type: str) -> StreamingResponse:
    try:
        stat = os.stat(path)
    except OSError:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, "Media file is not available on disk"
        ) from None
    if not os.path.isfile(path) or stat.st_size <= 0:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Media file is empty or not a regular file")

    byte_range = _parse_range(request.headers.get("range"), stat.st_size)
    start = byte_range[0] if byte_range else 0
    end = byte_range[1] if byte_range else stat.st_size - 1
    length = end - start + 1

    def iterator() -> Iterator[bytes]:
        with open(path, "rb") as handle:
            handle.seek(start)
            yield from _file_chunks(handle, length)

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
        media_type=_media_type(path, fallback_type),
    )


@router.get("/{track_id}", response_model=TrackDetail)
def get_track(
    track_id: str, repository: LibraryRepository = Depends(get_repository)
) -> TrackDetail:
    track = repository.get_track(track_id)
    if track is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Track not found")
    return TrackDetail(**track)


@router.get("/{track_id}/stream")
def stream_track(
    track_id: str,
    request: Request,
    repository: LibraryRepository = Depends(get_repository),
) -> StreamingResponse:
    path = repository.track_file_path(track_id)
    if not path:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Track not found")
    return _stream_bytes(path, request, "application/octet-stream")


def _artwork_fallback(track_path: bytes) -> bytes | None:
    directory = os.path.dirname(track_path)
    for stem in ("cover", "folder", "front"):
        for extension in (".jpg", ".jpeg", ".png", ".webp"):
            candidate = os.path.join(directory, os.fsencode(stem + extension))
            if os.path.isfile(candidate):
                return candidate
    return None


@router.get("/{track_id}/artwork")
def track_artwork(
    track_id: str,
    request: Request,
    repository: LibraryRepository = Depends(get_repository),
) -> StreamingResponse:
    artwork = repository.album_artwork_path(track_id)
    if artwork is None:
        track_path = repository.track_file_path(track_id)
        if track_path:
            artwork = _artwork_fallback(track_path)
    if not artwork:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Artwork not found")
    return _stream_bytes(artwork, request, "image/jpeg")


@router.get("/{track_id}/lyrics")
def track_lyrics(
    track_id: str, repository: LibraryRepository = Depends(get_repository)
) -> dict[str, str]:
    lyrics = repository.track_lyrics(track_id)
    if lyrics is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Lyrics not found")
    return {"lyrics": lyrics}
