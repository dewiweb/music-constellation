import { invoke } from '@tauri-apps/api/core';
import type {
  Album,
  Artist,
  DatabaseStatus,
  GraphData,
  PaginatedResponse,
  Track,
  APIResponse,
} from './types';

const DEFAULT_PORT = 8001;
const MAX_PORT = 8099;
const PORT_SCAN_TIMEOUT_MS = 350;
const BACKEND_STARTUP_TIMEOUT_MS = 8000;

const configuredApiUrl = import.meta.env.VITE_API_URL as string | undefined;

function normalizeBaseUrl(url: string): string {
  return url.replace(/\/+$/, '');
}

function baseUrlForPort(port: number): string {
  return `http://localhost:${port}/api/v2`;
}

let apiBaseUrl = normalizeBaseUrl(configuredApiUrl || baseUrlForPort(DEFAULT_PORT));
let detectionPromise: Promise<string | null> | null = null;

function isTauriRuntime(): boolean {
  return (
    window.location.protocol === 'tauri:' ||
    window.location.hostname === 'tauri.localhost' ||
    Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__)
  );
}

async function getTauriBackendPort(): Promise<number | null> {
  if (!isTauriRuntime()) return null;

  try {
    const port = await invoke<number | null>('get_backend_port');
    return typeof port === 'number' && port > 0 ? port : null;
  } catch {
    return null;
  }
}

async function probeBaseUrl(baseUrl: string): Promise<boolean> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PORT_SCAN_TIMEOUT_MS);

  try {
    const response = await fetch(`${baseUrl}/database/status`, {
      cache: 'no-store',
      signal: controller.signal,
    });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

async function waitForBackend(baseUrl: string): Promise<boolean> {
  const deadline = Date.now() + BACKEND_STARTUP_TIMEOUT_MS;

  while (Date.now() < deadline) {
    if (await probeBaseUrl(baseUrl)) return true;
    await sleep(250);
  }

  return false;
}

async function scanBackendPorts(): Promise<string | null> {
  const candidates: string[] = [];
  for (let port = DEFAULT_PORT; port <= MAX_PORT; port++) {
    candidates.push(baseUrlForPort(port));
  }

  // Probe in small batches so a blocked/non-HTTP listener cannot delay discovery for long.
  const batchSize = 10;
  for (let i = 0; i < candidates.length; i += batchSize) {
    const batch = candidates.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map(async (candidate) => ({ candidate, reachable: await probeBaseUrl(candidate) }))
    );
    const match = results.find((result) => result.reachable);
    if (match) return match.candidate;
  }

  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function detectApiBaseUrl(): Promise<string | null> {
  const tauriPort = await getTauriBackendPort();
  if (tauriPort) {
    apiBaseUrl = baseUrlForPort(tauriPort);
    return (await waitForBackend(apiBaseUrl)) ? apiBaseUrl : null;
  }

  const deadline = Date.now() + BACKEND_STARTUP_TIMEOUT_MS;
  do {
    const detected = await scanBackendPorts();
    if (detected) {
      apiBaseUrl = detected;
      return detected;
    }

    if (Date.now() < deadline) {
      await sleep(400);
    }
  } while (Date.now() < deadline);

  return null;
}

async function resolveApiBaseUrl(): Promise<string> {
  if (configuredApiUrl) return apiBaseUrl;

  if (!detectionPromise) {
    detectionPromise = detectApiBaseUrl();
  }

  const detected = await detectionPromise;
  if (!detected) {
    // Backend startup can fail or be delayed; retry detection on the next API call.
    detectionPromise = null;
  }

  return detected || apiBaseUrl;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const baseUrl = await resolveApiBaseUrl();
  const response = await fetch(`${baseUrl}${path}`, {
    cache: 'no-store',
    ...init,
  });

  if (!response.ok) {
    throw new Error(`API request failed: ${response.status} ${response.statusText}`);
  }

  const payload = (await response.json()) as APIResponse<T>;
  if (!payload.success) {
    throw new Error(payload.error || 'API request failed');
  }

  return payload.data as T;
}

function encode(value: string): string {
  return encodeURIComponent(value);
}

// Start backend discovery immediately; media URLs are generated synchronously later.
void resolveApiBaseUrl();

export const api = {
  graph: {
    getHierarchy: () => request<GraphData>('/graph/hierarchy'),
  },

  genres: {
    getArtists: (genreName: string, limit = 50, offset = 0) =>
      request<PaginatedResponse<Artist>>(
        `/genres/${encode(genreName)}/artists?limit=${limit}&offset=${offset}`
      ),
  },

  artists: {
    search: (query: string, limit = 20) =>
      request<Artist[]>(`/artists/search?q=${encode(query)}&limit=${limit}`),

    get: (artistName: string) => request<Artist>(`/artists/${encode(artistName)}`),

    getAlbums: (artistName: string, limit = 50, offset = 0) =>
      request<PaginatedResponse<Album>>(
        `/artists/${encode(artistName)}/albums?limit=${limit}&offset=${offset}`
      ),
  },

  albums: {
    getTracks: (albumName: string, artist?: string) => {
      const query = artist ? `?artist=${encode(artist)}` : '';
      return request<Track[]>(`/albums/${encode(albumName)}/tracks${query}`);
    },
  },

  tracks: {
    get: (trackId: string) => request<Track>(`/tracks/${encode(trackId)}`),

    getLyrics: (trackId: string) => request<string | null>(`/tracks/${encode(trackId)}/lyrics`),

    getStreamUrl: (trackId: string) => `${apiBaseUrl}/tracks/${encode(trackId)}/stream`,

    getArtworkUrl: (trackId: string) => `${apiBaseUrl}/tracks/${encode(trackId)}/artwork`,
  },

  database: {
    getStatus: () => request<DatabaseStatus>('/database/status'),

    upload: (file: File) => {
      const formData = new FormData();
      formData.append('file', file);
      return request<DatabaseStatus>('/database/upload', {
        method: 'POST',
        body: formData,
      });
    },
  },
};
