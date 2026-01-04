"""Pydantic v2 schemas for API models"""
from typing import Any, Generic, Literal, TypeVar
from pydantic import BaseModel, Field, ConfigDict

T = TypeVar("T")


def to_camel(string: str) -> str:
    """Convert snake_case to camelCase"""
    components = string.split('_')
    return components[0] + ''.join(x.title() for x in components[1:])


class BaseSchema(BaseModel):
    """Base schema with common config - outputs camelCase JSON"""
    model_config = ConfigDict(
        from_attributes=True,
        populate_by_name=True,
        str_strip_whitespace=True,
        alias_generator=to_camel,
        serialize_by_alias=True,  # Output camelCase in JSON
    )


class Genre(BaseSchema):
    """Genre model"""
    id: str
    name: str
    type: Literal["genre", "subgenre"] = "genre"
    track_count: int = 0
    artist_count: int = 0
    children: list[str] = Field(default_factory=list)


class Artist(BaseSchema):
    """Artist model"""
    id: str
    name: str
    genre_ids: list[str] = Field(default_factory=list)
    track_count: int = 0
    album_count: int = 0


class Album(BaseSchema):
    """Album model"""
    id: str
    title: str
    artist_id: str | None = None
    artist_ids: list[str] = Field(default_factory=list)
    year: int | None = None
    track_count: int = 0


class Track(BaseSchema):
    """Track model"""
    id: str
    title: str
    artist: str | None = None
    artist_id: str | None = None
    album: str | None = None
    album_id: str | None = None
    genre_ids: list[str] = Field(default_factory=list)
    track_number: int | None = None
    year: int | None = None
    duration: float | None = None
    path: str | None = None


class Node(BaseSchema):
    """Graph node for visualization"""
    id: str
    name: str
    type: Literal["genre", "subgenre", "artist", "album", "track"]
    track_count: int | None = None
    artist_count: int | None = None
    album_count: int | None = None
    year: int | None = None
    children: list[str] = Field(default_factory=list)
    parent_ids: list[str] = Field(default_factory=list)


class Link(BaseSchema):
    """Graph link for visualization"""
    source: str
    target: str
    type: Literal["subgenre_of", "genre-artist", "artist-album", "album-track"]


class GraphData(BaseSchema):
    """Complete graph data for visualization"""
    nodes: list[Node]
    links: list[Link]
    total_genres: int = 0
    total_artists: int = 0
    total_albums: int = 0
    total_tracks: int = 0


class PaginatedResponse(BaseSchema, Generic[T]):
    """Paginated API response"""
    data: list[T]
    total: int
    limit: int
    offset: int
    has_more: bool


class APIResponse(BaseSchema, Generic[T]):
    """Standard API response wrapper"""
    success: bool = True
    data: T | None = None
    error: str | None = None
    message: str | None = None


class DatabaseStatus(BaseSchema):
    """Database status info"""
    connected: bool
    path: str | None = None
    track_count: int = 0
    artist_count: int = 0
    album_count: int = 0
    genre_count: int = 0
