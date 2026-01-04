"""Track API endpoints"""
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import Track, APIResponse
from app.services import MusicService
from app.core.config import settings

router = APIRouter()


@router.get("/{track_id}", response_model=APIResponse[Track])
async def get_track(
    track_id: str,
    db: AsyncSession = Depends(get_db),
):
    """Get track details by ID"""
    service = MusicService(db)
    track = await service.get_track_by_id(track_id)
    
    if not track:
        raise HTTPException(status_code=404, detail="Track not found")
    
    return APIResponse(data=track)


@router.get("/{track_id}/lyrics", response_model=APIResponse[str | None])
async def get_track_lyrics(
    track_id: str,
    db: AsyncSession = Depends(get_db),
):
    """Get lyrics for a track if available"""
    service = MusicService(db)
    lyrics = await service.get_track_lyrics(track_id)
    return APIResponse(data=lyrics)


@router.get("/{track_id}/artwork")
async def get_track_artwork(
    track_id: str,
    db: AsyncSession = Depends(get_db),
):
    """Get album artwork for a track"""
    service = MusicService(db)
    artwork_path = await service.get_track_artwork(track_id)
    
    if not artwork_path:
        raise HTTPException(status_code=404, detail="Artwork not found")
    
    file_path = Path(artwork_path)
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="Artwork file not found")
    
    suffix = file_path.suffix.lower()
    media_types = {
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".png": "image/png",
        ".gif": "image/gif",
        ".webp": "image/webp",
    }
    media_type = media_types.get(suffix, "image/jpeg")
    
    return FileResponse(path=file_path, media_type=media_type)


@router.get("/{track_id}/stream")
async def stream_track(
    track_id: str,
    db: AsyncSession = Depends(get_db),
):
    """Stream audio file for a track"""
    service = MusicService(db)
    track = await service.get_track_by_id(track_id)
    
    if not track:
        raise HTTPException(status_code=404, detail="Track not found")
    
    if not track.path:
        raise HTTPException(status_code=404, detail="Track path not found")
    
    # Resolve the file path
    file_path = Path(track.path)
    if not file_path.is_absolute():
        file_path = settings.music_base_path / file_path
    
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="Audio file not found")
    
    # Determine media type
    suffix = file_path.suffix.lower()
    media_types = {
        ".mp3": "audio/mpeg",
        ".flac": "audio/flac",
        ".ogg": "audio/ogg",
        ".m4a": "audio/mp4",
        ".wav": "audio/wav",
        ".opus": "audio/opus",
    }
    media_type = media_types.get(suffix, "audio/mpeg")
    
    return FileResponse(
        path=file_path,
        media_type=media_type,
        filename=file_path.name,
    )
