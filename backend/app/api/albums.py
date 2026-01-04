"""Album API endpoints"""
from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import Track, APIResponse
from app.services import MusicService

router = APIRouter()


@router.get("/{album_name}/tracks", response_model=APIResponse[list[Track]])
async def get_album_tracks(
    album_name: str,
    artist: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    """Get tracks for a specific album"""
    service = MusicService(db)
    tracks = await service.get_tracks_by_album(album_name, artist)
    return APIResponse(data=tracks)
