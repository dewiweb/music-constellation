"""Global library search."""
from fastapi import APIRouter, Depends, Query

from app.api.deps import get_repository
from app.library.repository import LibraryRepository
from app.schemas import SearchResults

router = APIRouter(tags=["search"])


@router.get("/search", response_model=SearchResults)
def search(
    q: str = Query(min_length=1, max_length=200),
    limit: int = Query(default=8, ge=1, le=25),
    repository: LibraryRepository = Depends(get_repository),
) -> SearchResults:
    return SearchResults(**repository.search(q, limit))
