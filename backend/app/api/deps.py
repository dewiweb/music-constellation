"""Shared API dependencies."""
from __future__ import annotations

from typing import cast

from fastapi import HTTPException, Request, status

from app.library.manager import LibraryManager
from app.library.repository import LibraryRepository


def get_manager(request: Request) -> LibraryManager:
    return cast(LibraryManager, request.app.state.library_manager)


def get_repository(request: Request) -> LibraryRepository:
    manager = get_manager(request)
    if manager.state == "indexing":
        raise HTTPException(status.HTTP_409_CONFLICT, "Library is being indexed")
    if manager.state == "error":
        raise HTTPException(
            status.HTTP_500_INTERNAL_SERVER_ERROR, manager._error or "Library error"
        )
    if not manager.ready:
        raise HTTPException(status.HTTP_409_CONFLICT, "No beets library is loaded")
    return manager.repository
