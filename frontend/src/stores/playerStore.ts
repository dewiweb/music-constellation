import { createSignal } from 'solid-js';

import { api } from '@/lib/api';
import type { EntityType, Page, TrackSummary } from '@/lib/types';

export type RepeatMode = 'none' | 'all' | 'one';

const QUEUE_PAGE_SIZE = 500;
const QUEUE_FETCH_CONCURRENCY = 4;

const [queue, setQueue] = createSignal<TrackSummary[]>([]);
const [currentIndex, setCurrentIndex] = createSignal(-1);
const [currentTrack, setCurrentTrack] = createSignal<TrackSummary | null>(null);
const [isPlaying, setIsPlaying] = createSignal(false);
const [volume, setVolume] = createSignal(0.82);
const [repeat, setRepeat] = createSignal<RepeatMode>('none');
const [shuffle, setShuffle] = createSignal(false);
const [shuffleOrder, setShuffleOrder] = createSignal<number[]>([]);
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

function createShuffleOrder(trackCount: number, firstIndex: number): number[] {
  if (trackCount <= 0 || firstIndex < 0 || firstIndex >= trackCount) return [];
  const rest = Array.from({ length: trackCount }, (_, index) => index).filter((index) => index !== firstIndex);
  return [firstIndex, ...shuffled(rest)];
}

function validShuffleOrder(order: number[], trackCount: number): boolean {
  return (
    order.length === trackCount &&
    new Set(order).size === trackCount &&
    order.every((index) => Number.isInteger(index) && index >= 0 && index < trackCount)
  );
}

function activeShuffleOrder(trackCount: number, current: number): number[] {
  const existing = shuffleOrder();
  if (validShuffleOrder(existing, trackCount) && existing.includes(current)) return existing;
  const regenerated = createShuffleOrder(trackCount, current);
  setShuffleOrder(regenerated);
  return regenerated;
}

function remapShuffleOrderAfterRemoval(removedIndex: number): void {
  setShuffleOrder(
    shuffleOrder()
      .filter((index) => index !== removedIndex)
      .map((index) => (index > removedIndex ? index - 1 : index)),
  );
}

function publishQueue(
  nextQueue: TrackSummary[],
  nextIndex: number,
  autoplay: boolean,
  shuffleEnabled = shuffle(),
): void {
  const queueChanged = nextQueue !== queue();
  const track = nextIndex >= 0 ? nextQueue[nextIndex] : null;
  setQueue(nextQueue);
  setCurrentIndex(nextIndex);
  setCurrentTrack(track);
  if (!shuffleEnabled) {
    setShuffleOrder([]);
  } else if (queueChanged || !validShuffleOrder(shuffleOrder(), nextQueue.length)) {
    setShuffleOrder(createShuffleOrder(nextQueue.length, nextIndex));
  }
  setPositionSeconds(0);
  setDurationSeconds(track?.durationSeconds ?? 0);
  setIsPlaying(autoplay && track !== null);
  setPlaybackError(null);
}

type TrackPageLoader = (id: string, page: number, pageSize: number) => Promise<Page<TrackSummary>>;

async function fetchAllTrackPages(loadPage: TrackPageLoader, id: string): Promise<TrackSummary[]> {
  const first = await loadPage(id, 1, QUEUE_PAGE_SIZE);
  if (!first.hasNext) return first.items;

  const pageSize = Math.max(1, first.pageSize);
  const pageCount = Math.ceil(first.total / pageSize);
  const remaining: Page<TrackSummary>[] = [];
  for (let page = 2; page <= pageCount; page += QUEUE_FETCH_CONCURRENCY) {
    const batchSize = Math.min(QUEUE_FETCH_CONCURRENCY, pageCount - page + 1);
    const batch = await Promise.all(
      Array.from({ length: batchSize }, (_, index) => loadPage(id, page + index, pageSize)),
    );
    remaining.push(...batch);
  }
  return [first, ...remaining].flatMap((page) => page.items);
}

export async function fetchTracksForEntity(type: EntityType, id: string): Promise<TrackSummary[]> {
  if (type === 'album') {
    return fetchAllTrackPages(api.albums.tracks, id);
  }
  if (type === 'artist') {
    const tracks = await fetchAllTrackPages(api.artists.tracks, id);
    return [...tracks].sort((left, right) => {
      const album = (left.albumTitle ?? '').localeCompare(right.albumTitle ?? '', 'fr');
      if (album !== 0) return album;
      const disc = (left.discNumber ?? 1) - (right.discNumber ?? 1);
      if (disc !== 0) return disc;
      return (left.trackNumber ?? 999999) - (right.trackNumber ?? 999999);
    });
  }
  if (type === 'genre') {
    return fetchAllTrackPages(api.genres.tracks, id);
  }
  const track = await api.tracks.get(id);
  return [track];
}

export async function playEntity(type: EntityType, id: string, randomize = false): Promise<boolean> {
  setLoadingQueue(true);
  setQueueError(null);
  try {
    const tracks = dedupeTracks(await fetchTracksForEntity(type, id));
    if (tracks.length === 0) {
      setQueueError('Aucune piste lisible pour cette entité.');
      return false;
    }
    const shuffleEnabled = randomize || shuffle();
    if (randomize) setShuffle(true);
    const startIndex = shuffleEnabled ? Math.floor(Math.random() * tracks.length) : 0;
    publishQueue(tracks, startIndex, true, shuffleEnabled);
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

  const nextQueue = [...existing, ...additions];
  setQueue(nextQueue);
  if (shuffle()) {
    const baseOrder = validShuffleOrder(shuffleOrder(), existing.length)
      ? shuffleOrder()
      : createShuffleOrder(existing.length, currentIndex());
    const additionIndexes = shuffled(
      Array.from({ length: additions.length }, (_, index) => existing.length + index),
    );
    setShuffleOrder([...baseOrder, ...additionIndexes]);
  }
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
  let reachedEnd = false;
  if (shuffle() && tracks.length > 1) {
    const order = activeShuffleOrder(tracks.length, index);
    const position = Math.max(0, order.indexOf(index));
    if (position + 1 >= order.length) {
      reachedEnd = true;
      nextIndex = order[0] ?? 0;
    } else {
      nextIndex = order[position + 1];
    }
  } else {
    nextIndex = index + 1;
    reachedEnd = nextIndex >= tracks.length;
    if (reachedEnd) nextIndex = 0;
  }

  if (reachedEnd) {
    if (repeat() !== 'all' && (auto || repeat() === 'none')) {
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
  let previous: number;
  if (shuffle() && tracks.length > 1) {
    const order = activeShuffleOrder(tracks.length, index);
    const position = Math.max(0, order.indexOf(index));
    previous = position > 0 ? order[position - 1] : repeat() === 'all' ? order[order.length - 1] : index;
  } else {
    previous = index > 0 ? index - 1 : repeat() === 'all' ? tracks.length - 1 : 0;
  }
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
    remapShuffleOrderAfterRemoval(index);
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
  if (shuffle()) {
    setShuffle(false);
    setShuffleOrder([]);
    return;
  }
  setShuffle(true);
  setShuffleOrder(createShuffleOrder(queue().length, currentIndex()));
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
