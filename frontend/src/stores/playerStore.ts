import { createSignal } from 'solid-js';

import { api } from '@/lib/api';
import type { EntityType, TrackSummary } from '@/lib/types';

export type RepeatMode = 'none' | 'all' | 'one';

const MAX_QUEUE_BATCH = 200;

const [queue, setQueue] = createSignal<TrackSummary[]>([]);
const [currentIndex, setCurrentIndex] = createSignal(-1);
const [currentTrack, setCurrentTrack] = createSignal<TrackSummary | null>(null);
const [isPlaying, setIsPlaying] = createSignal(false);
const [volume, setVolume] = createSignal(0.82);
const [repeat, setRepeat] = createSignal<RepeatMode>('none');
const [shuffle, setShuffle] = createSignal(false);
const [queueError, setQueueError] = createSignal<string | null>(null);
const [playbackError, setPlaybackError] = createSignal<string | null>(null);
const [loadingQueue, setLoadingQueue] = createSignal(false);
const [positionSeconds, setPositionSeconds] = createSignal(0);
const [durationSeconds, setDurationSeconds] = createSignal(0);
const [seekRequest, setSeekRequest] = createSignal<{ seconds: number; nonce: number } | null>(null);

export const playerStore = {
  queue,
  currentIndex,
  currentTrack,
  isPlaying,
  volume,
  repeat,
  shuffle,
  queueError,
  playbackError,
  loadingQueue,
  positionSeconds,
  durationSeconds,
  seekRequest,
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Erreur inconnue';
}

function dedupeTracks(tracks: TrackSummary[]): TrackSummary[] {
  const seen = new Set<string>();
  return tracks.filter((track) => {
    if (seen.has(track.id)) return false;
    seen.add(track.id);
    return true;
  });
}

function shuffled<T>(items: T[]): T[] {
  const output = [...items];
  for (let index = output.length - 1; index > 0; index -= 1) {
    const other = Math.floor(Math.random() * (index + 1));
    [output[index], output[other]] = [output[other], output[index]];
  }
  return output;
}

function publishQueue(nextQueue: TrackSummary[], nextIndex: number, autoplay: boolean): void {
  const track = nextIndex >= 0 ? nextQueue[nextIndex] : null;
  setQueue(nextQueue);
  setCurrentIndex(nextIndex);
  setCurrentTrack(track);
  setPositionSeconds(0);
  setDurationSeconds(track?.durationSeconds ?? 0);
  setIsPlaying(autoplay && track !== null);
  setPlaybackError(null);
}

export async function fetchTracksForEntity(type: EntityType, id: string): Promise<TrackSummary[]> {
  if (type === 'album') {
    const page = await api.albums.tracks(id, 1, MAX_QUEUE_BATCH);
    return page.items;
  }
  if (type === 'artist') {
    const page = await api.artists.tracks(id, 1, MAX_QUEUE_BATCH);
    return [...page.items].sort((left, right) => {
      const album = (left.albumTitle ?? '').localeCompare(right.albumTitle ?? '', 'fr');
      if (album !== 0) return album;
      const disc = (left.discNumber ?? 1) - (right.discNumber ?? 1);
      if (disc !== 0) return disc;
      return (left.trackNumber ?? 999999) - (right.trackNumber ?? 999999);
    });
  }
  if (type === 'genre') {
    const page = await api.genres.tracks(id, 1, MAX_QUEUE_BATCH);
    return page.items;
  }
  const track = await api.tracks.get(id);
  return [track];
}

export async function playEntity(type: EntityType, id: string, randomize = false): Promise<boolean> {
  setLoadingQueue(true);
  setQueueError(null);
  try {
    let tracks = dedupeTracks(await fetchTracksForEntity(type, id));
    if (randomize) tracks = shuffled(tracks);
    if (tracks.length === 0) {
      setQueueError('Aucune piste lisible pour cette entité.');
      return false;
    }
    publishQueue(tracks, 0, true);
    return true;
  } catch (error) {
    setQueueError(errorMessage(error));
    return false;
  } finally {
    setLoadingQueue(false);
  }
}

export async function addEntityToQueue(type: EntityType, id: string): Promise<boolean> {
  setLoadingQueue(true);
  setQueueError(null);
  try {
    const tracks = dedupeTracks(await fetchTracksForEntity(type, id));
    if (tracks.length === 0) {
      setQueueError('Aucune piste lisible pour cette entité.');
      return false;
    }
    addTracksToQueue(tracks);
    return true;
  } catch (error) {
    setQueueError(errorMessage(error));
    return false;
  } finally {
    setLoadingQueue(false);
  }
}

export function playTracks(tracks: TrackSummary[], startIndex = 0): void {
  const deduped = dedupeTracks(tracks);
  if (deduped.length === 0) return;
  publishQueue(deduped, Math.max(0, Math.min(startIndex, deduped.length - 1)), true);
}

export function playTrackNow(track: TrackSummary): void {
  playTracks([track], 0);
}

export function addTracksToQueue(tracks: TrackSummary[]): void {
  const existing = queue();
  const known = new Set(existing.map((track) => track.id));
  const additions = tracks.filter((track) => !known.has(track.id));
  if (additions.length === 0) return;

  if (existing.length === 0) {
    publishQueue(additions, 0, false);
    return;
  }

  setQueue([...existing, ...additions]);
}

export function playQueueIndex(index: number): void {
  const tracks = queue();
  if (index < 0 || index >= tracks.length) return;
  publishQueue(tracks, index, true);
}

export function togglePlayback(): void {
  if (!currentTrack()) return;
  setIsPlaying(!isPlaying());
}

export function pausePlayback(): void {
  setIsPlaying(false);
}

export function stopPlayback(): void {
  setIsPlaying(false);
  setPositionSeconds(0);
}

function stoppedAtEnd(): void {
  setIsPlaying(false);
  const tracks = queue();
  if (tracks.length > 0) {
    requestSeek(0);
  }
}

export function nextTrack(auto = false): void {
  const tracks = queue();
  if (tracks.length === 0) return;
  const index = currentIndex();

  let nextIndex: number;
  if (shuffle() && tracks.length > 1) {
    do {
      nextIndex = Math.floor(Math.random() * tracks.length);
    } while (nextIndex === index);
  } else {
    nextIndex = index + 1;
  }

  if (nextIndex >= tracks.length) {
    if (repeat() === 'all' || (!auto && repeat() !== 'none')) {
      nextIndex = 0;
    } else {
      stoppedAtEnd();
      return;
    }
  }

  publishQueue(tracks, nextIndex, true);
}

export function previousTrack(): void {
  const tracks = queue();
  if (tracks.length === 0) return;
  const index = currentIndex();
  const previous = index > 0 ? index - 1 : repeat() === 'all' ? tracks.length - 1 : 0;
  publishQueue(tracks, previous, true);
}

export function removeQueueIndex(index: number): void {
  const tracks = queue();
  if (index < 0 || index >= tracks.length) return;
  const next = tracks.filter((_, itemIndex) => itemIndex !== index);
  const current = currentIndex();

  if (next.length === 0) {
    publishQueue([], -1, false);
    return;
  }

  let nextIndex = current;
  if (index === current) {
    nextIndex = Math.min(index, next.length - 1);
    publishQueue(next, nextIndex, isPlaying());
  } else {
    if (index < current) nextIndex = current - 1;
    setQueue(next);
    setCurrentIndex(nextIndex);
  }
}

export function clearQueue(): void {
  publishQueue([], -1, false);
}

export function cycleRepeat(): void {
  const order: RepeatMode[] = ['none', 'all', 'one'];
  const next = order[(order.indexOf(repeat()) + 1) % order.length];
  setRepeat(next);
}

export function toggleShuffle(): void {
  setShuffle(!shuffle());
}

export function setPlaybackPosition(seconds: number): void {
  setPositionSeconds(seconds);
}

export function setPlaybackDuration(seconds: number): void {
  if (Number.isFinite(seconds)) setDurationSeconds(seconds);
}

export function requestSeek(seconds: number): void {
  setSeekRequest({ seconds, nonce: Date.now() });
  setPositionSeconds(seconds);
}

export function setPlaybackVolume(value: number): void {
  setVolume(Math.max(0, Math.min(1, value)));
}

export function reportPlaybackError(message: string | null): void {
  setPlaybackError(message);
  if (message) setIsPlaying(false);
}
