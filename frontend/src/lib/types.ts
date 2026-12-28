import type { SimulationLinkDatum, SimulationNodeDatum } from 'd3-force';

export type NodeType = 'genre' | 'subgenre' | 'artist' | 'album' | 'track';

export interface GraphNode extends SimulationNodeDatum {
  id: string;
  name: string;
  type: NodeType;
  trackCount?: number | null;
  artistCount?: number | null;
  albumCount?: number | null;
  year?: number | null;
  children?: string[];
  parentIds?: string[];
  expanded?: boolean;
  hidden?: boolean;
  radius?: number;
  color?: number;
  notInGraph?: boolean;
}

export interface GraphLink extends SimulationLinkDatum<GraphNode> {
  source: string | GraphNode;
  target: string | GraphNode;
  type: 'subgenre_of' | 'genre-artist' | 'artist-album' | 'album-track';
}

export interface GraphData {
  nodes: GraphNode[];
  links: GraphLink[];
  totalGenres?: number;
  totalArtists?: number;
  totalAlbums?: number;
  totalTracks?: number;
}

export interface Genre {
  id: string;
  name: string;
  type: 'genre' | 'subgenre';
  trackCount: number;
  artistCount: number;
  children: string[];
}

export interface Artist {
  id: string;
  name: string;
  genreIds: string[];
  trackCount: number;
  albumCount: number;
}

export interface Album {
  id: string;
  title: string;
  artistId: string | null;
  artistIds: string[];
  year: number | null;
  trackCount: number;
}

export interface Track {
  id: string;
  title: string;
  artist: string | null;
  artistId: string | null;
  album: string | null;
  albumId: string | null;
  genreIds: string[];
  trackNumber: number | null;
  year: number | null;
  duration: number | null;
  path: string | null;
}

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

export interface APIResponse<T> {
  success: boolean;
  data: T | null;
  error: string | null;
  message: string | null;
}

export interface DatabaseStatus {
  connected: boolean;
  path: string | null;
  trackCount: number;
  artistCount: number;
  albumCount: number;
  genreCount: number;
}

export interface Viewport {
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
}
