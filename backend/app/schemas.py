"""Public API v3 schemas.

The API deliberately exposes stable opaque IDs and never exposes local file paths.
"""
from __future__ import annotations

from typing import Generic, Literal, TypeVar

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel


class CamelModel(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        from_attributes=True,
    )


T = TypeVar("T")


class Page(CamelModel, Generic[T]):
    items: list[T]
    total: int
    offset: int
    limit: int
    has_more: bool


class LibraryStats(CamelModel):
    track_count: int
    artist_count: int
    album_count: int
    genre_count: int
    canonical_album_count: int
    synthetic_album_count: int
    standalone_track_count: int


class LibraryStatus(CamelModel):
    state: Literal["empty", "indexing", "ready", "error"]
    source_path: str | None = None
    stats: LibraryStats | None = None
    error: str | None = None
    schema_version: int | None = None
    fingerprint: str | None = None


class GenreSummary(CamelModel):
    id: str
    name: str
    track_count: int
    artist_count: int
    album_count: int
    sources: list[str] = Field(default_factory=list)


class ArtistSummary(CamelModel):
    id: str
    name: str
    track_count: int
    album_count: int
    genres: list[str] = Field(default_factory=list)


class AlbumSummary(CamelModel):
    id: str
    title: str
    artist_id: str
    artist_name: str
    year: int | None
    track_count: int
    compilation: bool
    synthetic: bool
    has_artwork: bool


class TrackSummary(CamelModel):
    id: str
    title: str
    artist_id: str
    artist_name: str
    album_id: str | None
    album_title: str | None
    duration: float | None
    year: int | None
    track_number: int | None
    disc_number: int | None
    format: str | None
    bitrate: int | None


class TrackDetail(TrackSummary):
    genre_ids: list[str] = Field(default_factory=list)
    genre_names: list[str] = Field(default_factory=list)
    lyrics_available: bool = False


class SearchResults(CamelModel):
    query: str
    genres: list[GenreSummary]
    artists: list[ArtistSummary]
    albums: list[AlbumSummary]
    tracks: list[TrackSummary]


EntityType = Literal["genre", "artist", "album", "track"]


class GraphNode(CamelModel):
    id: str
    entity_id: str
    type: EntityType
    label: str
    track_count: int | None = None
    artist_count: int | None = None
    album_count: int | None = None
    year: int | None = None
    artist_name: str | None = None
    album_title: str | None = None
    duration: float | None = None


class GraphEdge(CamelModel):
    source: str
    target: str
    type: Literal["genre-genre", "genre-artist", "artist-album", "album-track", "album-genre"]
    weight: float | None = None


class GraphSnapshot(CamelModel):
    center: str | None = None
    nodes: list[GraphNode]
    edges: list[GraphEdge]


class ErrorResponse(CamelModel):
    detail: str
