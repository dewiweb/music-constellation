"""FastAPI application entry point"""
from contextlib import asynccontextmanager
from typing import AsyncGenerator

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app.api import api_router
from app.core.config import settings
from app.core.cache import cache_manager
from app.core.port import cleanup_port_file, write_port_file
from app.db import init_db, close_db


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    """Application lifespan events"""
    # Startup
    await init_db()
    if settings.cache_enabled:
        await cache_manager.connect(settings.redis_url)
    
    yield
    
    # Shutdown
    await close_db()
    await cache_manager.disconnect()
    cleanup_port_file()


def create_app() -> FastAPI:
    """Application factory"""
    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        description="Production-ready Music Library Visualization API",
        docs_url="/api/docs" if settings.debug else None,
        redoc_url="/api/redoc" if settings.debug else None,
        openapi_url="/api/openapi.json" if settings.debug else None,
        lifespan=lifespan,
    )
    
    # CORS middleware
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["*"],
    )
    
    # API routes
    app.include_router(api_router, prefix=settings.api_prefix)
    
    # Health check
    @app.get("/health")
    async def health_check():
        return {"status": "healthy", "version": settings.app_version}
    
    return app


app = create_app()


if __name__ == "__main__":
    import sys
    import uvicorn
    from app.core.port import get_server_port
    
    # Check if running as PyInstaller bundle
    is_bundled = getattr(sys, 'frozen', False)
    
    # Find available port and write to port file
    port = get_server_port()
    print(f"Starting server on port {port}")
    
    # Always use 1 worker in bundled mode to avoid port conflicts
    uvicorn.run(
        "app.main:app",
        host=settings.host,
        port=port,
        reload=False if is_bundled else settings.debug,
        workers=1,  # Single worker to avoid multiple port bindings
    )
