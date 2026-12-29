import { invoke } from '@tauri-apps/api/core';

import type {
  AlbumSummary,
  ArtistSummary,
  BackendConnectionInfo,
  EntityType,
  GenreSummary,
  GraphSnapshot,
  LibraryState,
  LibraryStatus,
  Page,
  SearchResults,
  TrackSummary,
} from './types';

interface Connection {
  baseUrl: string;
  token: string;
}

interface WirePage<T> {
  items: T[];
  total: number;
  offset: number;
  limit: number;
  hasMore: boolean;
}

interface WireLibraryStatus {
  state: LibraryState;
  stats: {
    trackCount: number;
    artistCount: number;
    albumCount: number;
    genreCount: number;
    canonicalAlbumCount: number;
    syntheticAlbumCount: number;
    standaloneTrackCount: number;
  } | null;
  error: string | null;
  schemaVersion: number | null;
  fingerprint: string | null;
}

interface WireGenre {
  id: string;
  name: string;
  trackCount: number;
  artistCount: number;
  albumCount: number;
  sources: string[];
}

interface WireArtist {
  id: string;
  name: string;
  trackCount: number;
  albumCount: number;
  genres?: string[];
}

interface WireAlbum {
  id: string;
  title: string;
  artistId: string;
  artistName: string;
  year: number | null;
  trackCount: number;
  compilation: boolean;
  synthetic: boolean;
  hasArtwork: boolean;
}

interface WireTrack {
  id: string;
  title: string;
  artistId: string;
  artistName: string;
  albumId: string | null;
  albumTitle: string | null;
  duration: number | null;
  year: number | null;
  trackNumber: number | null;
  discNumber: number | null;
  format: string | null;
  bitrate: number | null;
  genreNames?: string[];
  lyricsAvailable?: boolean;
}

interface WireGraphNode {
  id: string;
  entityId: string;
  type: EntityType;
  label: string;
  trackCount: number | null;
  artistCount: number | null;
  albumCount: number | null;
  year: number | null;
  artistName?: string | null;
  albumTitle?: string | null;
  duration?: number | null;
}

interface WireGraphEdge {
  source: string;
  target: string;
  type: string;
  weight: number | null;
}

interface WireGraphSnapshot {
  center: string | null;
  nodes: WireGraphNode[];
  edges: WireGraphEdge[];
}

interface WireSearchResults {
  query: string;
  genres: WireGenre[];
  artists: WireArtist[];
  albums: WireAlbum[];
  tracks: WireTrack[];
}

let connection: Connection | null = null;
let connectionPromise: Promise<Connection> | null = null;

function isTauriRuntime(): boolean {
  return '__TAURI_INTERNALS__' in window;
}

async function resolveConnection(): Promise<Connection> {
  if (connection) return connection;
  if (connectionPromise) return connectionPromise;

  connectionPromise = (async () => {
    let baseUrl = import.meta.env.DEV
      ? (import.meta.env.VITE_API_URL as string | undefined)
      : undefined;
    let token = import.meta.env.DEV
      ? (import.meta.env.VITE_AUTH_TOKEN as string | undefined)
      : undefined;

    if (isTauriRuntime()) {
      const info = await invoke<BackendConnectionInfo | null>('get_backend_config');
      if (!info) {
        throw new Error('Le backend local n’a pas pu démarrer.');
      }
      baseUrl = `http://127.0.0.1:${info.port}`;
      token = info.token;
    }

    if (!baseUrl || !token) {
      throw new Error(
        'Configuration backend absente. Définissez VITE_API_URL et VITE_AUTH_TOKEN pour le développement navigateur.',
      );
    }

    const candidate: Connection = { baseUrl: baseUrl.replace(/\/$/, ''), token };
    await waitForBackend(candidate);
    connection = candidate;
    return candidate;
  })();

  try {
    return await connectionPromise;
  } finally {
    connectionPromise = null;
  }
}

async function waitForBackend(candidate: Connection): Promise<void> {
  const deadline = Date.now() + 30_000;
  let lastError: unknown = null;

  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${candidate.baseUrl}/health`, {
        signal: AbortSignal.timeout(1200),
      });
      if (response.ok) return;
      lastError = new Error(`Backend health HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 180));
  }

  throw new Error(
    `Le backend local ne répond pas (${lastError instanceof Error ? lastError.message : 'erreur inconnue'}).`,
  );
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const active = await resolveConnection();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${active.token}`);

  const response = await fetch(`${active.baseUrl}/api/v3${path}`, {
    ...init,
    headers,
  });

  if (!response.ok) {
    let message = `Erreur HTTP ${response.status}`;
    try {
      const body = (await response.json()) as { detail?: unknown };
      if (typeof body.detail === 'string') message = body.detail;
      else if (Array.isArray(body.detail) && body.detail.length > 0) {
        const first = body.detail[0] as { msg?: unknown };
        if (typeof first.msg === 'string') message = first.msg;
      }
    } catch {
      // Keep the HTTP status message.
    }
    throw new Error(message);
  }

  return (await response.json()) as T;
}

function queryString(params: Record<string, string | number | boolean | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  const value = query.toString();
  return value ? `?${value}` : '';
}

function normalizePage<TInput, TOutput>(
  page: WirePage<TInput>,
  normalize: (item: TInput) => TOutput,
): Page<TOutput> {
  const pageSize = Math.max(1, page.limit);
  return {
    items: page.items.map(normalize),
    total: page.total,
    page: Math.floor(page.offset / pageSize) + 1,
    pageSize,
    hasNext: page.hasMore,
  };
}

function normalizeGenre(genre: WireGenre): GenreSummary {
  return {
    id: genre.id,
    entityType: 'genre',
    name: genre.name,
    trackCount: genre.trackCount,
    artistCount: genre.artistCount,
    albumCount: genre.albumCount,
  };
}

function normalizeArtist(artist: WireArtist): ArtistSummary {
  return {
    id: artist.id,
    entityType: 'artist',
    name: artist.name,
    trackCount: artist.trackCount,
    albumCount: artist.albumCount,
    genres: artist.genres ?? [],
  };
}

function normalizeAlbum(album: WireAlbum): AlbumSummary {
  return {
    id: album.id,
    entityType: 'album',
    title: album.title,
    artistId: album.artistId,
    artistName: album.artistName,
    year: album.year,
    trackCount: album.trackCount,
    compilation: album.compilation,
    synthetic: album.synthetic,
    genreNames: [],
    artworkAvailable: album.hasArtwork,
  };
}

function normalizeTrack(track: WireTrack): TrackSummary {
  return {
    id: track.id,
    entityType: 'track',
    title: track.title,
    artistId: track.artistId,
    artistName: track.artistName,
    albumId: track.albumId,
    albumTitle: track.albumTitle,
    trackNumber: track.trackNumber,
    discNumber: track.discNumber,
    year: track.year,
    durationSeconds: track.duration,
    genreNames: track.genreNames ?? [],
    mediaType: track.format,
    lyricsAvailable: track.lyricsAvailable ?? false,
  };
}

function normalizeLibraryStatus(status: WireLibraryStatus): LibraryStatus {
  const stats = status.stats;
  return {
    state: status.state,
    trackCount: stats?.trackCount ?? 0,
    artistCount: stats?.artistCount ?? 0,
    albumCount: stats?.albumCount ?? 0,
    canonicalAlbumCount: stats?.canonicalAlbumCount ?? 0,
    syntheticAlbumCount: stats?.syntheticAlbumCount ?? 0,
    standaloneTrackCount: stats?.standaloneTrackCount ?? 0,
    genreCount: stats?.genreCount ?? 0,
    schemaVersion: status.schemaVersion ?? 0,
    fingerprint: status.fingerprint,
    error: status.error,
  };
}

function normalizeGraph(snapshot: WireGraphSnapshot): GraphSnapshot {
  return {
    center: snapshot.center,
    nodes: snapshot.nodes.map((node) => {
      const weight = node.trackCount ?? node.artistCount ?? node.albumCount ?? 1;
      return {
        id: node.id,
        entityType: node.type,
        label: node.label,
        weight,
        metrics: {
          trackCount: node.trackCount,
          artistCount: node.artistCount,
          albumCount: node.albumCount,
          year: node.year,
          artistName: node.artistName ?? null,
          albumTitle: node.albumTitle ?? null,
          durationSeconds: node.duration ?? null,
        },
      };
    }),
    edges: snapshot.edges.map((edge) => ({
      source: edge.source,
      target: edge.target,
      edgeType: edge.type,
      weight: edge.weight ?? 0.1,
    })),
  };
}

async function listPage<TInput, TOutput>(
  route: string,
  page: number,
  pageSize: number,
  normalize: (item: TInput) => TOutput,
): Promise<Page<TOutput>> {
  const offset = Math.max(0, page - 1) * pageSize;
  const wire = await request<WirePage<TInput>>(`${route}${queryString({ offset, limit: pageSize })}`);
  return normalizePage(wire, normalize);
}

export async function mediaUrl(path: string): Promise<string> {
  const active = await resolveConnection();
  const separator = path.includes('?') ? '&' : '?';
  return `${active.baseUrl}/api/v3${path}${separator}token=${encodeURIComponent(active.token)}`;
}

export const api = {
  async connect(): Promise<void> {
    await resolveConnection();
  },

  library: {
    status: async () => normalizeLibraryStatus(await request<WireLibraryStatus>('/library/status')),
    reindex: async () =>
      normalizeLibraryStatus(await request<WireLibraryStatus>('/library/reindex', { method: 'POST' })),
    async upload(file: File): Promise<LibraryStatus> {
      const form = new FormData();
      form.append('file', file, file.name);
      const status = await request<WireLibraryStatus>('/library/upload', {
        method: 'POST',
        body: form,
      });
      return normalizeLibraryStatus(status);
    },
  },

  graph: {
    bootstrap: async (limit = 80, options: { exhaustive?: boolean; maxEdges?: number } = {}) =>
      normalizeGraph(
        await request<WireGraphSnapshot>(
          `/graph/bootstrap${queryString({
            limit: options.exhaustive ? undefined : limit,
            max_edges: options.maxEdges,
            exhaustive: options.exhaustive ? true : undefined,
          })}`,
        ),
      ),
    neighborhood: async (entityType: EntityType, entityId: string, limit = 24, exhaustive = false) => {
      return normalizeGraph(
        await request<WireGraphSnapshot>(
          `/graph/neighborhood/${entityType}/${encodeURIComponent(entityId)}${queryString({
            limit: Math.max(10, limit),
            exhaustive: exhaustive ? true : undefined,
          })}`,
        ),
      );
    },
  },

  search: async (query: string, limit = 8): Promise<SearchResults> => {
    const results = await request<WireSearchResults>(`/search${queryString({ q: query, limit })}`);
    return {
      genres: results.genres.map(normalizeGenre),
      artists: results.artists.map(normalizeArtist),
      albums: results.albums.map(normalizeAlbum),
      tracks: results.tracks.map(normalizeTrack),
    };
  },

  genres: {
    list: (page = 1, pageSize = 40) => listPage('/genres', page, pageSize, normalizeGenre),
    get: async (id: string) => normalizeGenre(await request<WireGenre>(`/genres/${encodeURIComponent(id)}`)),
    tracks: (id: string, page = 1, pageSize = 100) =>
      listPage(`/genres/${encodeURIComponent(id)}/tracks`, page, pageSize, normalizeTrack),
  },

  artists: {
    list: (page = 1, pageSize = 40) => listPage('/artists', page, pageSize, normalizeArtist),
    get: async (id: string) => normalizeArtist(await request<WireArtist>(`/artists/${encodeURIComponent(id)}`)),
    albums: (id: string, page = 1, pageSize = 100) =>
      listPage(`/artists/${encodeURIComponent(id)}/albums`, page, pageSize, normalizeAlbum),
    tracks: (id: string, page = 1, pageSize = 100) =>
      listPage(`/artists/${encodeURIComponent(id)}/tracks`, page, pageSize, normalizeTrack),
  },

  albums: {
    list: (page = 1, pageSize = 40) => listPage('/albums', page, pageSize, normalizeAlbum),
    get: async (id: string) => normalizeAlbum(await request<WireAlbum>(`/albums/${encodeURIComponent(id)}`)),
    tracks: (id: string, page = 1, pageSize = 200) =>
      listPage(`/albums/${encodeURIComponent(id)}/tracks`, page, pageSize, normalizeTrack),
    artworkUrl: (id: string) => mediaUrl(`/albums/${encodeURIComponent(id)}/artwork`),
  },

  tracks: {
    get: async (id: string) => normalizeTrack(await request<WireTrack>(`/tracks/${encodeURIComponent(id)}`)),
    streamUrl: (id: string) => mediaUrl(`/tracks/${encodeURIComponent(id)}/stream`),
    artworkUrl: (id: string) => mediaUrl(`/tracks/${encodeURIComponent(id)}/artwork`),
    lyrics: async (id: string) => {
      const response = await request<{ lyrics: string }>(`/tracks/${encodeURIComponent(id)}/lyrics`);
      return response.lyrics;
    },
  },
};
