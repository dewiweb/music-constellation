"""Async SQLAlchemy database connection"""
from contextlib import asynccontextmanager
from pathlib import Path
from typing import AsyncGenerator

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.core.config import DEFAULT_DATABASE_PATH, get_user_database_path, settings

# Track if database is available
_db_available = False

def _create_engine():
    """Create database engine"""
    return create_async_engine(
        settings.database_url,
        echo=settings.database_echo,
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )


def _resolve_database_path() -> Path:
    """Use the uploaded user database when no configured database exists."""
    db_path = Path(settings.database_path)
    if db_path.exists() or db_path != DEFAULT_DATABASE_PATH:
        return db_path

    user_db_path = get_user_database_path()
    if user_db_path != db_path and user_db_path.exists():
        settings.database_path = user_db_path
        return user_db_path

    return db_path


_resolve_database_path()
engine = _create_engine()

async_session = async_sessionmaker(
    engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autoflush=False,
)


def is_db_available() -> bool:
    """Check if database is available"""
    return _db_available


async def init_db() -> None:
    """Initialize database connection - gracefully handle missing database"""
    global _db_available, engine, async_session
    
    db_path = _resolve_database_path()
    if not db_path.exists():
        print(f"Database not found at {db_path}. Upload a beets library to get started.")
        _db_available = False
        return
    
    try:
        async with engine.begin() as conn:
            # Test connection
            await conn.execute(text("SELECT 1"))
        _db_available = True
        print(f"Database connected: {db_path}")
    except Exception as e:
        print(f"Database connection failed: {e}")
        _db_available = False


async def reload_db(new_path: Path) -> bool:
    """Reload database with a new path"""
    global _db_available, engine, async_session
    
    # Update settings
    settings.database_path = new_path
    
    # Dispose old engine
    await engine.dispose()
    
    # Create new engine
    engine = _create_engine()
    async_session = async_sessionmaker(
        engine,
        class_=AsyncSession,
        expire_on_commit=False,
        autoflush=False,
    )
    
    # Initialize
    await init_db()
    return _db_available


async def close_db() -> None:
    """Close database connection"""
    await engine.dispose()


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """Dependency for getting database session"""
    async with async_session() as session:
        try:
            yield session
        finally:
            await session.close()


@asynccontextmanager
async def get_db_context() -> AsyncGenerator[AsyncSession, None]:
    """Context manager for database session"""
    async with async_session() as session:
        try:
            yield session
        finally:
            await session.close()
