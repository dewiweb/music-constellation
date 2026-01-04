"""Artist API endpoints"""
from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import Artist, Album, APIResponse, PaginatedResponse
from app.services import MusicService
from app.core.config import settings

router = APIRouter()


@router.get("/search", response_model=APIResponse[list[Artist]])
async def search_artists(
    q: str = Query(..., min_length=1),
    limit: int = Query(default=20, le=100),
    db: AsyncSession = Depends(get_db),
):
    """Search artists by name"""
    service = MusicService(db)
    artists = await service.search_artists(q, limit)
    return APIResponse(data=artists)


@router.get("/{artist_name}", response_model=APIResponse[Artist])
async def get_artist(
    artist_name: str,
    db: AsyncSession = Depends(get_db),
):
    """Get artist details including genres"""
    service = MusicService(db)
    artist = await service.get_artist_by_name(artist_name)
    return APIResponse(data=artist)


@router.get("/{artist_name}/albums", response_model=APIResponse[PaginatedResponse[Album]])
async def get_artist_albums(
    artist_name: str,
    limit: int = Query(default=50, le=settings.query_limit_max),
    offset: int = Query(default=0, ge=0),
    db: AsyncSession = Depends(get_db),
):
    """Get albums for a specific artist"""
    service = MusicService(db)
    albums, total = await service.get_albums_by_artist(artist_name, limit, offset)
    
    return APIResponse(
        data=PaginatedResponse(
            data=albums,
            total=total,
            limit=limit,
            offset=offset,
            has_more=offset + limit < total,
        )
    )
