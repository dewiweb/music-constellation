"""Album browsing endpoints."""
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse

from app.api.deps import get_repository
from app.api.media import ensure_allowed_media, stream_bytes
from app.api.pagination import make_page
from app.library.repository import LibraryRepository
from app.schemas import AlbumSummary, Page, TrackSummary

router = APIRouter(prefix="/albums", tags=["albums"])


def _album_or_404(album_id: str, repository: LibraryRepository) -> None:
    if repository.get_album(album_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Album not found")


@router.get("", response_model=Page[AlbumSummary])
def list_albums(
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=100, ge=1, le=500),
    repository: LibraryRepository = Depends(get_repository),
) -> Page[AlbumSummary]:
    rows, total = repository.list_albums(offset, limit)
    return make_page([AlbumSummary(**row) for row in rows], total, offset, limit)


@router.get("/{album_id}", response_model=AlbumSummary)
def get_album(
    album_id: str, repository: LibraryRepository = Depends(get_repository)
) -> AlbumSummary:
    album = repository.get_album(album_id)
    if album is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Album not found")
    return AlbumSummary(**album)


@router.get("/{album_id}/artwork")
def album_artwork(
    album_id: str,
    request: Request,
    repository: LibraryRepository = Depends(get_repository),
) -> StreamingResponse:
    artwork = repository.album_artwork_file_path(album_id)
    if artwork is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Artwork not found")
    ensure_allowed_media(artwork, "artwork")
    return stream_bytes(artwork, request, "image/jpeg")


@router.get("/{album_id}/tracks", response_model=Page[TrackSummary])
def album_tracks(
    album_id: str,
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=100, ge=1, le=500),
    repository: LibraryRepository = Depends(get_repository),
) -> Page[TrackSummary]:
    _album_or_404(album_id, repository)
    rows, total = repository.list_tracks(offset, limit, album_id=album_id)
    return make_page([TrackSummary(**row) for row in rows], total, offset, limit)
