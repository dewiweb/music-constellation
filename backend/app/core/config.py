"""Application configuration using Pydantic Settings"""
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings with environment variable support"""
    
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
    )
    
    # Application
    app_name: str = "Music Constellation API"
    app_version: str = "2.0.0"
    debug: bool = False
    environment: Literal["development", "production", "test"] = "development"
    
    # Server
    host: str = "0.0.0.0"
    port: int = 8000
    workers: int = 4
    
    # Database
    database_path: Path = Path("./data/library.db")
    database_echo: bool = False
    
    # Redis Cache
    redis_url: str = "redis://localhost:6379/0"
    cache_ttl: int = 300  # 5 minutes default
    cache_enabled: bool = True
    
    # API
    api_prefix: str = "/api/v2"
    cors_origins: list[str] = ["http://localhost:3000", "http://localhost:5173", "tauri://localhost", "https://tauri.localhost", "*"]
    
    # File serving
    music_base_path: Path = Path("/")
    max_upload_size: int = 100 * 1024 * 1024  # 100MB
    
    # Performance
    query_limit_default: int = 100
    query_limit_max: int = 10000
    
    @property
    def database_url(self) -> str:
        return f"sqlite+aiosqlite:///{self.database_path}"


@lru_cache
def get_settings() -> Settings:
    """Cached settings instance"""
    return Settings()


settings = get_settings()
