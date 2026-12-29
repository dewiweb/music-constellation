"""Track metadata, lyrics, artwork and ranged audio streaming."""
from __future__ import annotations

import os

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import StreamingResponse

from app.api.deps import get_repository
from app.api.media import ensure_allowed_media, stream_bytes
from app.library.repository import LibraryRepository
from app.schemas import TrackDetail

router = APIRouter(prefix="/tracks", tags=["tracks"])


def _artwork_fallback(track_path: bytes) -> bytes | None:
    directory = os.path.dirname(track_path)
    for stem in ("cover", "folder", "front"):
        for extension in (".jpg", ".jpeg", ".png", ".webp"):
            candidate = os.path.join(directory, os.fsencode(stem + extension))
            if os.path.isfile(candidate):
                return candidate
    return None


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
    ensure_allowed_media(path, "audio")
    return stream_bytes(path, request, "application/octet-stream")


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
    ensure_allowed_media(artwork, "artwork")
    return stream_bytes(artwork, request, "image/jpeg")


@router.get("/{track_id}/lyrics")
def track_lyrics(
    track_id: str, repository: LibraryRepository = Depends(get_repository)
) -> dict[str, str]:
    lyrics = repository.track_lyrics(track_id)
    if lyrics is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Lyrics not found")
    return {"lyrics": lyrics}
