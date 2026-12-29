import { beforeEach, describe, expect, it } from 'vitest';
import { flush } from 'solid-js';

import type { TrackSummary } from '@/lib/types';
import {
  addTracksToQueue,
  clearQueue,
  nextTrack,
  playTracks,
  playerStore,
} from '@/stores/playerStore';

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

describe('playerStore queue semantics', () => {
  beforeEach(() => {
    clearQueue();
    flush();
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
});
