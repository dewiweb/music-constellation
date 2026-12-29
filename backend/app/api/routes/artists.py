"""Artist browsing endpoints."""
from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.api.deps import get_repository
from app.api.pagination import make_page
from app.library.repository import LibraryRepository
from app.schemas import AlbumSummary, ArtistSummary, Page, TrackSummary

router = APIRouter(prefix="/artists", tags=["artists"])


def _artist_or_404(artist_id: str, repository: LibraryRepository) -> None:
    if repository.get_artist(artist_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Artist not found")


@router.get("", response_model=Page[ArtistSummary])
def list_artists(
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=100, ge=1, le=500),
    repository: LibraryRepository = Depends(get_repository),
) -> Page[ArtistSummary]:
    rows, total = repository.list_artists(offset, limit)
    return make_page([ArtistSummary(**row) for row in rows], total, offset, limit)


@router.get("/{artist_id}", response_model=ArtistSummary)
def get_artist(
    artist_id: str, repository: LibraryRepository = Depends(get_repository)
) -> ArtistSummary:
    artist = repository.get_artist(artist_id)
    if artist is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Artist not found")
    return ArtistSummary(**artist)


@router.get("/{artist_id}/albums", response_model=Page[AlbumSummary])
def artist_albums(
    artist_id: str,
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=100, ge=1, le=500),
    repository: LibraryRepository = Depends(get_repository),
) -> Page[AlbumSummary]:
    _artist_or_404(artist_id, repository)
    rows, total = repository.list_albums(offset, limit, artist_id=artist_id)
    return make_page([AlbumSummary(**row) for row in rows], total, offset, limit)


@router.get("/{artist_id}/tracks", response_model=Page[TrackSummary])
def artist_tracks(
    artist_id: str,
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=100, ge=1, le=500),
    repository: LibraryRepository = Depends(get_repository),
) -> Page[TrackSummary]:
    _artist_or_404(artist_id, repository)
    rows, total = repository.list_tracks(offset, limit, artist_id=artist_id)
    return make_page([TrackSummary(**row) for row in rows], total, offset, limit)
