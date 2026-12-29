import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush } from 'solid-js';

import type { Page, TrackSummary } from '@/lib/types';
import {
  addTracksToQueue,
  clearQueue,
  cycleRepeat,
  fetchTracksForEntity,
  nextTrack,
  playEntity,
  playTracks,
  playerStore,
  previousTrack,
  toggleShuffle,
} from '@/stores/playerStore';

const mocks = vi.hoisted(() => ({
  albumTracks: vi.fn(),
  artistTracks: vi.fn(),
  genreTracks: vi.fn(),
  getTrack: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  api: {
    albums: { tracks: mocks.albumTracks },
    artists: { tracks: mocks.artistTracks },
    genres: { tracks: mocks.genreTracks },
    tracks: { get: mocks.getTrack },
  },
}));

function track(id: string, title = id): TrackSummary {
  return {
    id,
    entityType: 'track',
    title,
    artistId: `artist-${id}`,
    artistName: 'Artist',
    albumId: 'album-1',
    albumTitle: 'Album',
    trackNumber: 1,
    discNumber: 1,
    year: 2020,
    durationSeconds: 120,
    genreNames: [],
    mediaType: 'MP3',
    lyricsAvailable: false,
  };
}

function trackPage(items: TrackSummary[], total: number, page: number, pageSize: number): Page<TrackSummary> {
  return {
    items,
    total,
    page,
    pageSize,
    hasNext: page * pageSize < total,
  };
}

describe('playerStore queue semantics', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearQueue();
    if (playerStore.shuffle()) toggleShuffle();
    for (let step = 0; step < 3 && playerStore.repeat() !== 'none'; step += 1) {
      cycleRepeat();
      flush();
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does not loop when repeat is disabled', () => {
    playTracks([track('one')]);
    flush();
    expect(playerStore.isPlaying()).toBe(true);

    nextTrack(true);
    flush();

    expect(playerStore.currentIndex()).toBe(0);
    expect(playerStore.currentTrack()?.id).toBe('one');
    expect(playerStore.isPlaying()).toBe(false);
  });

  it('moves to the next track while repeat is disabled', () => {
    playTracks([track('one'), track('two')]);
    flush();

    nextTrack(true);
    flush();

    expect(playerStore.currentIndex()).toBe(1);
    expect(playerStore.currentTrack()?.id).toBe('two');
    expect(playerStore.isPlaying()).toBe(true);
  });

  it('appends unique tracks without starting playback', () => {
    addTracksToQueue([track('one'), track('two')]);
    flush();
    addTracksToQueue([track('two'), track('three')]);
    flush();

    expect(playerStore.queue().map((item) => item.id)).toEqual(['one', 'two', 'three']);
    expect(playerStore.currentTrack()?.id).toBe('one');
    expect(playerStore.isPlaying()).toBe(false);
  });

  it('clears the queue and stops playback', () => {
    playTracks([track('one'), track('two')]);
    flush();
    clearQueue();
    flush();

    expect(playerStore.queue()).toEqual([]);
    expect(playerStore.currentTrack()).toBeNull();
    expect(playerStore.currentIndex()).toBe(-1);
    expect(playerStore.isPlaying()).toBe(false);
  });

  it('fetches every paginated track for an entity instead of stopping at the first batch', async () => {
    mocks.artistTracks.mockImplementation((_id: string, page: number, pageSize: number) => {
      const start = (page - 1) * pageSize;
      const count = Math.max(0, Math.min(pageSize, 1100 - start));
      const items = Array.from({ length: count }, (_, index) => track(`track-${start + index}`));
      return Promise.resolve(trackPage(items, 1100, page, pageSize));
    });

    const tracks = await fetchTracksForEntity('artist', 'artist-1');

    expect(tracks).toHaveLength(1100);
    expect(mocks.artistTracks.mock.calls).toEqual([
      ['artist-1', 1, 500],
      ['artist-1', 2, 500],
      ['artist-1', 3, 500],
    ]);
  });

  it('visits every track exactly once during a shuffled pass', () => {
    const values = [0.2, 0.4, 0.2, 0.6];
    let call = 0;
    vi.spyOn(Math, 'random').mockImplementation(() => values[call++ % values.length]);
    const ids = ['one', 'two', 'three', 'four', 'five'];
    playTracks(ids.map((id) => track(id)));
    flush();
    toggleShuffle();
    flush();

    const played = [playerStore.currentTrack()?.id];
    for (let step = 0; step < ids.length - 1; step += 1) {
      nextTrack(true);
      flush();
      played.push(playerStore.currentTrack()?.id);
    }

    expect(new Set(played).size).toBe(ids.length);
    expect([...new Set(played)].sort()).toEqual([...ids].sort());
  });

  it('moves backward through the shuffled playback order', () => {
    playTracks(['one', 'two', 'three', 'four'].map((id) => track(id)));
    flush();
    toggleShuffle();
    flush();
    const first = playerStore.currentTrack()?.id;

    nextTrack(false);
    flush();
    const second = playerStore.currentTrack()?.id;
    previousTrack();
    flush();

    expect(second).not.toBe(first);
    expect(playerStore.currentTrack()?.id).toBe(first);
  });

  it('stops after one complete shuffled pass when repeat is disabled', () => {
    playTracks(['one', 'two', 'three'].map((id) => track(id)));
    flush();
    toggleShuffle();
    flush();

    nextTrack(true);
    flush();
    nextTrack(true);
    flush();
    const last = playerStore.currentTrack()?.id;
    nextTrack(true);
    flush();

    expect(playerStore.currentTrack()?.id).toBe(last);
    expect(playerStore.isPlaying()).toBe(false);
  });

  it('repeats a complete shuffled pass from its first track when repeat-all is enabled', () => {
    playTracks(['one', 'two', 'three'].map((id) => track(id)));
    flush();
    toggleShuffle();
    cycleRepeat();
    flush();
    const first = playerStore.currentTrack()?.id;

    nextTrack(true);
    flush();
    nextTrack(true);
    flush();
    nextTrack(true);
    flush();

    expect(playerStore.currentTrack()?.id).toBe(first);
    expect(playerStore.isPlaying()).toBe(true);
  });

  it('handles shuffle cleanly with a single-track queue', () => {
    playTracks([track('one')]);
    flush();
    toggleShuffle();
    flush();

    nextTrack(true);
    flush();

    expect(playerStore.currentTrack()?.id).toBe('one');
    expect(playerStore.isPlaying()).toBe(false);
  });

  it('includes tracks appended after shuffle was enabled in the shuffled pass', () => {
    const ids = ['one', 'two', 'three', 'four'];
    playTracks(['one', 'two'].map((id) => track(id)));
    flush();
    toggleShuffle();
    flush();

    addTracksToQueue(['three', 'four'].map((id) => track(id)));
    flush();
    const played = [playerStore.currentTrack()?.id];
    for (let step = 0; step < ids.length - 1; step += 1) {
      nextTrack(true);
      flush();
      played.push(playerStore.currentTrack()?.id);
    }

    expect(new Set(played).size).toBe(ids.length);
    expect([...new Set(played)].sort()).toEqual([...ids].sort());
  });

  it('enables shuffle when random playback is requested explicitly', async () => {
    const items = ['one', 'two', 'three'].map((id) => track(id));
    mocks.albumTracks.mockResolvedValue(trackPage(items, items.length, 1, 500));

    const started = await playEntity('album', 'album-1', true);

    expect(started).toBe(true);
    expect(playerStore.shuffle()).toBe(true);
    expect(playerStore.queue()).toHaveLength(3);
  });
});
