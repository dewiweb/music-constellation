"""Library status, upload and reindex endpoints."""
from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, UploadFile, status

from app.api.deps import get_manager
from app.library import BeetsValidationError, LibraryManager
from app.schemas import LibraryStatus

router = APIRouter(prefix="/library", tags=["library"])


@router.get("/status", response_model=LibraryStatus)
async def library_status(manager: LibraryManager = Depends(get_manager)) -> LibraryStatus:
    return manager.status()


@router.post("/reindex", response_model=LibraryStatus)
async def reindex_library(manager: LibraryManager = Depends(get_manager)) -> LibraryStatus:
    await manager.rebuild()
    return manager.status()


@router.post("/upload", response_model=LibraryStatus)
async def upload_library(
    file: UploadFile,
    manager: LibraryManager = Depends(get_manager),
) -> LibraryStatus:
    if not file.filename:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "No file provided")
    if not file.filename.lower().endswith((".db", ".sqlite", ".sqlite3")):
        raise HTTPException(422, "File must have a .db, .sqlite or .sqlite3 extension")

    manager.config.data_dir.mkdir(parents=True, exist_ok=True)
    temporary = manager.config.data_dir / f".upload-{uuid.uuid4().hex}.db"
    written = 0
    try:
        with open(temporary, "wb") as output:
            while chunk := await file.read(1024 * 1024):
                written += len(chunk)
                if written > manager.config.max_upload_bytes:
                    raise HTTPException(
                        status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                        f"Database exceeds the "
                            f"{manager.config.max_upload_bytes // (1024 * 1024)} MiB limit",
                    )
                output.write(chunk)

        await manager.install_upload(temporary)
        return manager.status()
    except BeetsValidationError as exc:
        temporary.unlink(missing_ok=True)
        raise HTTPException(422, str(exc)) from exc
    except HTTPException:
        temporary.unlink(missing_ok=True)
        raise
    except Exception as exc:
        temporary.unlink(missing_ok=True)
        raise HTTPException(
            status.HTTP_500_INTERNAL_SERVER_ERROR, f"Failed to install database: {exc}"
        ) from exc
    finally:
        await file.close()
