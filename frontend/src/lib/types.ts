export type EntityType = 'genre' | 'artist' | 'album' | 'track';
export type LibraryState = 'empty' | 'indexing' | 'ready' | 'error';

export interface GenreSummary {
  id: string;
  entityType: 'genre';
  name: string;
  trackCount: number;
  artistCount: number;
  albumCount: number;
}

export interface ArtistSummary {
  id: string;
  entityType: 'artist';
  name: string;
  trackCount: number;
  albumCount: number;
  genres: string[];
}

export interface AlbumSummary {
  id: string;
  entityType: 'album';
  title: string;
  artistId: string | null;
  artistName: string | null;
  year: number | null;
  trackCount: number;
  compilation: boolean;
  synthetic: boolean;
  genreNames: string[];
  artworkAvailable: boolean;
}

export interface TrackSummary {
  id: string;
  entityType: 'track';
  title: string;
  artistId: string;
  artistName: string;
  albumId: string | null;
  albumTitle: string | null;
  trackNumber: number | null;
  discNumber: number | null;
  year: number | null;
  durationSeconds: number | null;
  genreNames: string[];
  mediaType: string | null;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  hasNext: boolean;
}

export interface LibraryStatus {
  state: LibraryState;
  trackCount: number;
  artistCount: number;
  albumCount: number;
  canonicalAlbumCount: number;
  syntheticAlbumCount: number;
  standaloneTrackCount: number;
  genreCount: number;
  schemaVersion: number;
  fingerprint: string | null;
  updatedAt: string | null;
  error: string | null;
}

export interface GraphNode {
  id: string;
  entityType: EntityType;
  label: string;
  weight: number;
  metrics: Record<string, string | number | boolean | null>;
}

export interface GraphEdge {
  source: string;
  target: string;
  edgeType: string;
  weight: number;
}

export interface GraphSnapshot {
  nodes: GraphNode[];
  edges: GraphEdge[];
  center: string | null;
}

export interface SearchResults {
  genres: GenreSummary[];
  artists: ArtistSummary[];
  albums: AlbumSummary[];
  tracks: TrackSummary[];
}

export interface UploadResult {
  state: LibraryState;
  fingerprint: string;
  trackCount: number;
  message: string;
}

export interface BackendConnectionInfo {
  port: number;
  token: string;
}
