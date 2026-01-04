"""Database management API endpoints"""
import os
import shutil
from pathlib import Path

from fastapi import APIRouter, Depends, UploadFile, File, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db, is_db_available, reload_db
from app.models import APIResponse
from app.models.schemas import DatabaseStatus
from app.services import MusicService
from app.core.cache import cache_manager

router = APIRouter()

# Use writable directory in user's home for AppImage compatibility
UPLOAD_DIR = Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local/share")) / "music-constellation"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)


@router.post("/upload", response_model=APIResponse[DatabaseStatus])
async def upload_database(
    file: UploadFile = File(...),
):
    """Upload a new beets database file"""
    if not file.filename:
        raise HTTPException(status_code=400, detail="No file provided")
    
    if not file.filename.endswith(".db"):
        raise HTTPException(status_code=400, detail="File must be a .db file")
    
    # Save uploaded file
    upload_path = UPLOAD_DIR / "library.db"
    
    try:
        # Write file
        with open(upload_path, "wb") as buffer:
            shutil.copyfileobj(file.file, buffer)
        
        # Reload database with new file
        success = await reload_db(upload_path)
        
        if not success:
            raise HTTPException(status_code=500, detail="Failed to connect to uploaded database")
        
        # Clear cache
        await cache_manager.clear_pattern("*")
        
        # Get new status using fresh session
        async with (await get_db().__anext__()) as db:
            service = MusicService(db)
            status = await service.get_database_status()
        
        return APIResponse(
            data=DatabaseStatus(**status),
            message=f"Database uploaded successfully: {file.filename}"
        )
    
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to upload database: {str(e)}")


@router.get("/status", response_model=APIResponse[DatabaseStatus])
async def get_database_status(db: AsyncSession = Depends(get_db)):
    """Get current database status"""
    if not is_db_available():
        return APIResponse(data=DatabaseStatus(
            connected=False,
            path="",
            trackCount=0,
            artistCount=0,
            albumCount=0,
            genreCount=0
        ))
    service = MusicService(db)
    status = await service.get_database_status()
    return APIResponse(data=DatabaseStatus(**status))


@router.post("/switch", response_model=APIResponse[DatabaseStatus])
async def switch_database(
    path: str,
    db: AsyncSession = Depends(get_db),
):
    """Switch to a different database file"""
    db_path = Path(path)
    
    if not db_path.exists():
        raise HTTPException(status_code=404, detail=f"Database not found: {path}")
    
    if not db_path.suffix == ".db":
        raise HTTPException(status_code=400, detail="File must be a .db file")
    
    # Update settings
    settings.database_path = db_path
    
    # Clear cache
    await cache_manager.clear_pattern("*")
    
    # Get new status
    service = MusicService(db)
    status = await service.get_database_status()
    
    return APIResponse(
        data=DatabaseStatus(**status),
        message=f"Switched to database: {path}"
    )
