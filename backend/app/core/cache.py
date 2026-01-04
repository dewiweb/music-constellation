"""Redis cache manager with fallback to in-memory"""
import json
import hashlib
from functools import wraps
from typing import Any, Callable, TypeVar, ParamSpec
from datetime import timedelta

P = ParamSpec("P")
T = TypeVar("T")


class CacheManager:
    """Unified cache interface with Redis + memory fallback"""
    
    def __init__(self) -> None:
        self._redis: Any = None
        self._memory_cache: dict[str, tuple[Any, float]] = {}
        self._connected = False
    
    async def connect(self, redis_url: str) -> bool:
        """Connect to Redis, return False if unavailable"""
        try:
            import redis.asyncio as aioredis
            self._redis = aioredis.from_url(
                redis_url,
                encoding="utf-8",
                decode_responses=True,
            )
            await self._redis.ping()
            self._connected = True
            return True
        except Exception:
            self._connected = False
            return False
    
    async def disconnect(self) -> None:
        """Close Redis connection"""
        if self._redis:
            await self._redis.close()
    
    async def get(self, key: str) -> Any | None:
        """Get value from cache"""
        if self._connected and self._redis:
            try:
                data = await self._redis.get(key)
                return json.loads(data) if data else None
            except Exception:
                pass
        
        # Fallback to memory
        if key in self._memory_cache:
            value, expires = self._memory_cache[key]
            import time
            if expires > time.time():
                return value
            del self._memory_cache[key]
        return None
    
    async def set(self, key: str, value: Any, ttl: int = 300) -> None:
        """Set value in cache with TTL"""
        if self._connected and self._redis:
            try:
                await self._redis.setex(key, ttl, json.dumps(value))
                return
            except Exception:
                pass
        
        # Fallback to memory
        import time
        self._memory_cache[key] = (value, time.time() + ttl)
    
    async def delete(self, key: str) -> None:
        """Delete key from cache"""
        if self._connected and self._redis:
            try:
                await self._redis.delete(key)
            except Exception:
                pass
        
        self._memory_cache.pop(key, None)
    
    async def clear_pattern(self, pattern: str) -> None:
        """Clear all keys matching pattern"""
        if self._connected and self._redis:
            try:
                keys = await self._redis.keys(pattern)
                if keys:
                    await self._redis.delete(*keys)
            except Exception:
                pass
        
        # Clear matching memory keys
        to_delete = [k for k in self._memory_cache if pattern.replace("*", "") in k]
        for k in to_delete:
            del self._memory_cache[k]


cache_manager = CacheManager()


def cache_key(*args: Any, **kwargs: Any) -> str:
    """Generate cache key from arguments"""
    key_data = json.dumps({"args": args, "kwargs": kwargs}, sort_keys=True, default=str)
    return hashlib.md5(key_data.encode()).hexdigest()


def cached(ttl: int = 300, prefix: str = ""):
    """Decorator for caching async function results"""
    def decorator(func: Callable[P, T]) -> Callable[P, T]:
        @wraps(func)
        async def wrapper(*args: P.args, **kwargs: P.kwargs) -> T:
            key = f"{prefix}:{func.__name__}:{cache_key(*args[1:], **kwargs)}"  # Skip self
            
            # Try cache
            result = await cache_manager.get(key)
            if result is not None:
                return result
            
            # Execute and cache
            result = await func(*args, **kwargs)
            await cache_manager.set(key, result, ttl)
            return result
        
        return wrapper
    return decorator
