"""Progressive graph snapshots used by the constellation renderer."""
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.api.deps import get_repository
from app.library.repository import LibraryRepository
from app.schemas import GraphSnapshot

router = APIRouter(prefix="/graph", tags=["graph"])


@router.get("/bootstrap", response_model=GraphSnapshot)
def graph_bootstrap(
    limit: int = Query(default=80, ge=10, le=200),
    max_edges: int = Query(default=240, ge=0, le=800),
    exhaustive: bool = Query(default=False),
    repository: LibraryRepository = Depends(get_repository),
) -> GraphSnapshot:
    return GraphSnapshot(**repository.graph_bootstrap(None if exhaustive else limit, max_edges))


@router.get("/neighborhood/{entity_type}/{entity_id}", response_model=GraphSnapshot)
def graph_neighborhood(
    entity_type: Literal["genre", "artist", "album", "track"],
    entity_id: str,
    limit: int = Query(default=60, ge=10, le=200),
    exhaustive: bool = Query(default=False),
    repository: LibraryRepository = Depends(get_repository),
) -> GraphSnapshot:
    snapshot = repository.graph_neighborhood(entity_type, entity_id, limit, exhaustive=exhaustive)
    if snapshot is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")
    return GraphSnapshot(**snapshot)
