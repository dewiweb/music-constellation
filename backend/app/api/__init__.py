"""API routes"""
from fastapi import APIRouter

from .genres import router as genres_router
from .artists import router as artists_router
from .albums import router as albums_router
from .tracks import router as tracks_router
from .graph import router as graph_router
from .database import router as database_router

api_router = APIRouter()

api_router.include_router(genres_router, prefix="/genres", tags=["genres"])
api_router.include_router(artists_router, prefix="/artists", tags=["artists"])
api_router.include_router(albums_router, prefix="/albums", tags=["albums"])
api_router.include_router(tracks_router, prefix="/tracks", tags=["tracks"])
api_router.include_router(graph_router, prefix="/graph", tags=["graph"])
api_router.include_router(database_router, prefix="/database", tags=["database"])
