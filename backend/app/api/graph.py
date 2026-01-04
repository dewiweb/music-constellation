"""Graph visualization API endpoints"""
from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db, is_db_available
from app.models import GraphData, APIResponse
from app.models.schemas import DatabaseStatus
from app.services import MusicService

router = APIRouter()


@router.get("/hierarchy", response_model=APIResponse[GraphData])
async def get_graph_hierarchy(db: AsyncSession = Depends(get_db)):
    """Get complete genre hierarchy for visualization"""
    if not is_db_available():
        return APIResponse(data=GraphData(nodes=[], links=[]))
    service = MusicService(db)
    graph = await service.get_genre_hierarchy()
    return APIResponse(data=graph)


@router.get("/status", response_model=APIResponse[DatabaseStatus])
async def get_database_status(db: AsyncSession = Depends(get_db)):
    """Get database connection status and statistics"""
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
