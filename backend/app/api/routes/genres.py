"""Genre browsing endpoints."""
from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.api.deps import get_repository
from app.api.pagination import make_page
from app.library.repository import LibraryRepository
from app.schemas import AlbumSummary, ArtistSummary, GenreSummary, Page, TrackSummary

router = APIRouter(prefix="/genres", tags=["genres"])


def _genre_or_404(genre_id: str, repository: LibraryRepository) -> None:
    if repository.get_genre(genre_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Genre not found")


@router.get("", response_model=Page[GenreSummary])
def list_genres(
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=100, ge=1, le=500),
    repository: LibraryRepository = Depends(get_repository),
) -> Page[GenreSummary]:
    rows, total = repository.list_genres(offset, limit)
    return make_page([GenreSummary(**row) for row in rows], total, offset, limit)


@router.get("/{genre_id}", response_model=GenreSummary)
def get_genre(
    genre_id: str, repository: LibraryRepository = Depends(get_repository)
) -> GenreSummary:
    genre = repository.get_genre(genre_id)
    if genre is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Genre not found")
    return GenreSummary(**genre)


@router.get("/{genre_id}/artists", response_model=Page[ArtistSummary])
def genre_artists(
    genre_id: str,
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=100, ge=1, le=500),
    repository: LibraryRepository = Depends(get_repository),
) -> Page[ArtistSummary]:
    _genre_or_404(genre_id, repository)
    rows, total = repository.list_artists(offset, limit, genre_id=genre_id)
    return make_page([ArtistSummary(**row) for row in rows], total, offset, limit)


@router.get("/{genre_id}/albums", response_model=Page[AlbumSummary])
def genre_albums(
    genre_id: str,
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=100, ge=1, le=500),
    repository: LibraryRepository = Depends(get_repository),
) -> Page[AlbumSummary]:
    _genre_or_404(genre_id, repository)
    rows, total = repository.list_albums(offset, limit, genre_id=genre_id)
    return make_page([AlbumSummary(**row) for row in rows], total, offset, limit)


@router.get("/{genre_id}/tracks", response_model=Page[TrackSummary])
def genre_tracks(
    genre_id: str,
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=100, ge=1, le=500),
    repository: LibraryRepository = Depends(get_repository),
) -> Page[TrackSummary]:
    _genre_or_404(genre_id, repository)
    rows, total = repository.list_tracks(offset, limit, genre_id=genre_id)
    return make_page([TrackSummary(**row) for row in rows], total, offset, limit)
