"""Music Constellation local backend entry point."""
from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import uvicorn
from fastapi import Depends, FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.base import RequestResponseEndpoint

from app.api.routes import albums, artists, genres, graph, library, search, tracks
from app.config import API_PREFIX, APP_NAME, APP_VERSION, config
from app.library.manager import LibraryManager
from app.security import require_auth

logger = logging.getLogger("music-constellation")
logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")

library_manager = LibraryManager(config)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    app.state.config = config
    app.state.library_manager = library_manager
    await library_manager.initialize()
    if config.generated_auth_token:
        logger.warning(
            "No MUSIC_CONSTELLATION_AUTH_TOKEN was provided; API clients cannot use "
            "the ephemeral token unless it is injected by the desktop shell"
        )
    logger.info("Library state: %s", library_manager.status().state)
    yield


app = FastAPI(
    title=f"{APP_NAME} API",
    version=APP_VERSION,
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=list(config.cors_origins),
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Authorization", "Content-Type"],
    max_age=600,
)


@app.middleware("http")
async def security_headers(
    request: Request, call_next: RequestResponseEndpoint
) -> Response:
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    if request.url.path.startswith(API_PREFIX):
        response.headers.setdefault("Cache-Control", "no-store")
    return response


@app.get("/health")
def health() -> dict[str, str]:
    return {
        "status": "ok",
        "version": APP_VERSION,
        "libraryState": library_manager.status().state,
    }


authenticated = [Depends(require_auth)]
for router in (
    library.router,
    search.router,
    genres.router,
    artists.router,
    albums.router,
    tracks.router,
    graph.router,
):
    app.include_router(router, prefix=API_PREFIX, dependencies=authenticated)


def main() -> None:
    uvicorn.run(
        app,
        host=config.host,
        port=config.port,
        log_level="info",
        access_log=False,
    )


if __name__ == "__main__":
    main()
