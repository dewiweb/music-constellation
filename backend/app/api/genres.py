"""Genre API endpoints"""
from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import Genre, Artist, APIResponse, PaginatedResponse
from app.services import MusicService
from app.core.config import settings

router = APIRouter()


@router.get("", response_model=APIResponse[list[Genre]])
async def list_genres(db: AsyncSession = Depends(get_db)):
    """Get all genres"""
    service = MusicService(db)
    genres = await service.get_genres()
    return APIResponse(data=genres)


@router.get("/{genre_name}/artists", response_model=APIResponse[PaginatedResponse[Artist]])
async def get_genre_artists(
    genre_name: str,
    limit: int = Query(default=50, le=settings.query_limit_max),
    offset: int = Query(default=0, ge=0),
    db: AsyncSession = Depends(get_db),
):
    """Get artists for a specific genre"""
    service = MusicService(db)
    artists, total = await service.get_artists_by_genre(genre_name, limit, offset)
    
    return APIResponse(
        data=PaginatedResponse(
            data=artists,
            total=total,
            limit=limit,
            offset=offset,
            has_more=offset + limit < total,
        )
    )
