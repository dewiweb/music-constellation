"""Music library service with optimized queries"""
import re
from collections import defaultdict
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.cache import cached
from app.core.config import settings
from app.models.schemas import (
    Genre, Artist, Album, Track, Node, Link, GraphData
)


def normalize_id(type_prefix: str, name: str) -> str:
    """Generate consistent node ID"""
    if not name:
        return ""
    normalized = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return f"{type_prefix}_{normalized}"


class MusicService:
    """Optimized music library queries"""
    
    def __init__(self, db: AsyncSession):
        self.db = db
    
    @cached(ttl=600, prefix="genres")
    async def get_genres(self) -> list[Genre]:
        """Get all genres with counts, splitting on delimiters"""
        query = text("""
            SELECT genre, artist, COUNT(*) as track_count
            FROM items 
            WHERE genre IS NOT NULL AND genre != ''
            GROUP BY genre, artist
        """)
        
        result = await self.db.execute(query)
        rows = result.fetchall()
        
        genre_data: dict[str, dict[str, Any]] = {}
        
        for row in rows:
            genres = re.split(r"[|,;]", row[0])
            artist = row[1]
            count = row[2]
            
            for g in genres:
                g_clean = g.strip()
                if not g_clean:
                    continue
                g_key = g_clean.lower()
                
                if g_key not in genre_data:
                    genre_data[g_key] = {
                        "display": g_clean,
                        "track_count": 0,
                        "artists": set(),
                    }
                
                genre_data[g_key]["track_count"] += count
                if artist:
                    genre_data[g_key]["artists"].add(artist)
        
        return [
            Genre(
                id=f"genre_{data['display']}",
                name=data["display"],
                track_count=data["track_count"],
                artist_count=len(data["artists"]),
            )
            for data in genre_data.values()
        ]
    
    @cached(ttl=600, prefix="hierarchy")
    async def get_genre_hierarchy(self) -> GraphData:
        """Build genre hierarchy with subgenre detection"""
        genres = await self.get_genres()
        
        nodes: list[Node] = []
        links: list[Link] = []
        child_ids: set[str] = set()
        
        # Detect subgenres (parent is substring of child)
        for parent in genres:
            parent_name = parent.name.lower()
            parent_id = parent.id.lower()
            
            for child in genres:
                child_name = child.name.lower()
                child_id = child.id.lower()
                
                if parent_id == child_id:
                    continue
                
                if len(child_name) > len(parent_name) and parent_name in child_name:
                    if len(parent_name) >= 4 or re.search(r"[-_/ ]", child_name):
                        links.append(Link(
                            source=parent.id,
                            target=child.id,
                            type="subgenre_of",
                        ))
                        child_ids.add(child_id)
        
        # Create nodes
        for genre in genres:
            node_type = "subgenre" if genre.id.lower() in child_ids else "genre"
            nodes.append(Node(
                id=genre.id,
                name=genre.name,
                type=node_type,
                track_count=genre.track_count,
                artist_count=genre.artist_count,
            ))
        
        # Get totals
        totals = await self._get_totals()
        
        return GraphData(
            nodes=nodes,
            links=links,
            total_genres=len(genres),
            **totals,
        )
    
    async def get_artists_by_genre(
        self, 
        genre_name: str, 
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[Artist], int]:
        """Get artists for a genre with pagination"""
        genre_lower = genre_name.lower()
        
        # Get all artist-genre mappings
        query = text("""
            SELECT artist, genre, album, COUNT(*) as track_count
            FROM items 
            WHERE genre IS NOT NULL AND genre != '' 
              AND artist IS NOT NULL AND artist != ''
            GROUP BY artist, genre, album
        """)
        
        result = await self.db.execute(query)
        rows = result.fetchall()
        
        artist_data: dict[str, dict[str, Any]] = {}
        artist_genres: dict[str, set[str]] = defaultdict(set)
        
        for row in rows:
            artist = row[0]
            genres = [g.strip().lower() for g in re.split(r"[|,;]", row[1])]
            album = row[2]
            count = row[3]
            
            # Track all genres for each artist
            for g in genres:
                if g:
                    artist_genres[artist].add(g)
            
            # Check if this artist belongs to requested genre
            if genre_lower in genres:
                if artist not in artist_data:
                    artist_data[artist] = {
                        "track_count": 0,
                        "albums": set(),
                    }
                artist_data[artist]["track_count"] += count
                if album:
                    artist_data[artist]["albums"].add(album)
        
        total = len(artist_data)
        
        # Apply pagination
        sorted_artists = sorted(artist_data.keys())
        paginated = sorted_artists[offset:offset + limit]
        
        artists = [
            Artist(
                id=normalize_id("artist", name),
                name=name,
                genre_ids=[f"genre_{g}" for g in artist_genres.get(name, set())],
                track_count=artist_data[name]["track_count"],
                album_count=len(artist_data[name]["albums"]),
            )
            for name in paginated
        ]
        
        return artists, total
    
    async def get_albums_by_artist(
        self, 
        artist_name: str,
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[Album], int]:
        """Get albums for an artist"""
        query = text("""
            SELECT album, year, COUNT(*) as track_count
            FROM items
            WHERE artist = :artist AND album IS NOT NULL AND album != ''
            GROUP BY album, year
            ORDER BY year DESC, album
            LIMIT :limit OFFSET :offset
        """)
        
        result = await self.db.execute(
            query, 
            {"artist": artist_name, "limit": limit, "offset": offset}
        )
        rows = result.fetchall()
        
        # Get total count
        count_query = text("""
            SELECT COUNT(DISTINCT album) FROM items 
            WHERE artist = :artist AND album IS NOT NULL AND album != ''
        """)
        count_result = await self.db.execute(count_query, {"artist": artist_name})
        total = count_result.scalar() or 0
        
        albums = [
            Album(
                id=normalize_id("album", row[0]),
                title=row[0],
                artist_id=normalize_id("artist", artist_name),
                year=row[1],
                track_count=row[2],
            )
            for row in rows
            if row[0]
        ]
        
        return albums, total
    
    async def get_tracks_by_album(
        self,
        album_name: str,
        artist_name: str | None = None,
    ) -> list[Track]:
        """Get tracks for an album"""
        if artist_name:
            query = text("""
                SELECT id, title, artist, album, track, year, genre, length, path
                FROM items
                WHERE album = :album AND artist = :artist
                ORDER BY track, title
            """)
            result = await self.db.execute(
                query, 
                {"album": album_name, "artist": artist_name}
            )
        else:
            query = text("""
                SELECT id, title, artist, album, track, year, genre, length, path
                FROM items
                WHERE album = :album
                ORDER BY track, title
            """)
            result = await self.db.execute(query, {"album": album_name})
        
        rows = result.fetchall()
        
        return [
            Track(
                id=f"track_{row[0]}",
                title=row[1],
                artist=row[2],
                artist_id=normalize_id("artist", row[2]),
                album=row[3],
                album_id=normalize_id("album", row[3]),
                track_number=row[4],
                year=row[5],
                genre_ids=[f"genre_{g.strip()}" for g in (row[6] or "").split("|") if g.strip()],
                duration=row[7],
                path=row[8],
            )
            for row in rows
        ]
    
    async def get_track_by_id(self, track_id: str) -> Track | None:
        """Get single track by ID"""
        # Extract numeric ID
        numeric_id = track_id.replace("track_", "")
        
        query = text("""
            SELECT id, title, artist, album, track, year, genre, length, path
            FROM items
            WHERE id = :id
        """)
        
        result = await self.db.execute(query, {"id": numeric_id})
        row = result.fetchone()
        
        if not row:
            return None
        
        return Track(
            id=f"track_{row[0]}",
            title=row[1],
            artist=row[2],
            artist_id=normalize_id("artist", row[2]),
            album=row[3],
            album_id=normalize_id("album", row[3]),
            track_number=row[4],
            year=row[5],
            genre_ids=[f"genre_{g.strip()}" for g in (row[6] or "").split("|") if g.strip()],
            duration=row[7],
            path=row[8],
        )
    
    async def get_track_lyrics(self, track_id: str) -> str | None:
        """Get lyrics for a track"""
        numeric_id = track_id.replace("track_", "")
        
        query = text("SELECT lyrics FROM items WHERE id = :id")
        result = await self.db.execute(query, {"id": numeric_id})
        row = result.fetchone()
        
        if row and row[0]:
            return row[0]
        return None
    
    async def get_track_artwork(self, track_id: str) -> str | None:
        """Get album artwork path for a track"""
        numeric_id = track_id.replace("track_", "")
        
        # Get the album_id from the track, then get artpath from albums table
        query = text("""
            SELECT a.artpath 
            FROM items i
            JOIN albums a ON i.album_id = a.id
            WHERE i.id = :id
        """)
        result = await self.db.execute(query, {"id": numeric_id})
        row = result.fetchone()
        
        if row and row[0]:
            # artpath is stored as bytes in beets
            artpath = row[0]
            if isinstance(artpath, bytes):
                artpath = artpath.decode('utf-8')
            return artpath
        return None
    
    async def search_artists(self, query: str, limit: int = 20) -> list[Artist]:
        """Search artists by name"""
        search_query = text("""
            SELECT DISTINCT artist, COUNT(*) as track_count
            FROM items
            WHERE artist LIKE :query AND artist IS NOT NULL AND artist != ''
            GROUP BY artist
            ORDER BY track_count DESC
            LIMIT :limit
        """)
        
        result = await self.db.execute(
            search_query, 
            {"query": f"%{query}%", "limit": limit}
        )
        rows = result.fetchall()
        
        return [
            Artist(
                id=normalize_id("artist", row[0]),
                name=row[0],
                track_count=row[1],
            )
            for row in rows
        ]
    
    async def get_artist_by_name(self, artist_name: str) -> Artist | None:
        """Get artist details including genres"""
        # Get artist info with genres
        query = text("""
            SELECT artist, genre, COUNT(*) as track_count, COUNT(DISTINCT album) as album_count
            FROM items
            WHERE artist = :artist AND artist IS NOT NULL
            GROUP BY artist, genre
        """)
        
        result = await self.db.execute(query, {"artist": artist_name})
        rows = result.fetchall()
        
        if not rows:
            return None
        
        # Collect all genres for this artist
        genre_ids = set()
        total_tracks = 0
        album_count = 0
        
        for row in rows:
            total_tracks += row[2]
            album_count = max(album_count, row[3])
            if row[1]:
                # Split multi-genre strings
                for g in re.split(r"[|,;]", row[1]):
                    g = g.strip()
                    if g:
                        genre_ids.add(f"genre_{g.lower()}")
        
        return Artist(
            id=normalize_id("artist", artist_name),
            name=artist_name,
            genre_ids=list(genre_ids),
            track_count=total_tracks,
            album_count=album_count,
        )
    
    async def _get_totals(self) -> dict[str, int]:
        """Get total counts for all entity types"""
        queries = {
            "total_artists": "SELECT COUNT(DISTINCT artist) FROM items WHERE artist IS NOT NULL",
            "total_albums": "SELECT COUNT(DISTINCT album) FROM items WHERE album IS NOT NULL",
            "total_tracks": "SELECT COUNT(*) FROM items",
        }
        
        totals = {}
        for key, query in queries.items():
            result = await self.db.execute(text(query))
            totals[key] = result.scalar() or 0
        
        return totals
    
    async def get_database_status(self) -> dict[str, Any]:
        """Get database connection status and stats"""
        try:
            totals = await self._get_totals()
            genres = await self.get_genres()
            
            return {
                "connected": True,
                "path": str(settings.database_path),
                "track_count": totals["total_tracks"],
                "artist_count": totals["total_artists"],
                "album_count": totals["total_albums"],
                "genre_count": len(genres),
            }
        except Exception as e:
            return {
                "connected": False,
                "error": str(e),
            }
