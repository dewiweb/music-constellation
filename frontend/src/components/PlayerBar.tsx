import { createEffect, createSignal, For, Show } from 'solid-js';

import { api } from '@/lib/api';
import { formatDuration } from '@/lib/format';
import {
  clearQueue,
  cycleRepeat,
  nextTrack,
  pausePlayback,
  playQueueIndex,
  playerStore,
  previousTrack,
  removeQueueIndex,
  reportPlaybackError,
  requestSeek,
  setPlaybackDuration,
  setPlaybackPosition,
  setPlaybackVolume,
  togglePlayback,
  toggleShuffle,
} from '@/stores/playerStore';

export function PlayerBar() {
  let audio!: HTMLAudioElement;
  const [artworkUrl, setArtworkUrl] = createSignal<string | null>(null);
  const [queueOpen, setQueueOpen] = createSignal(false);
  let streamSequence = 0;
  let artworkSequence = 0;

  async function loadStream(trackId: string, sequence: number): Promise<void> {
    try {
      const url = await api.tracks.streamUrl(trackId);
      if (sequence !== streamSequence || !audio) return;
      audio.src = url;
      audio.load();
      if (playerStore.isPlaying()) {
        audio.play().catch(() => reportPlaybackError('Lecture impossible pour ce fichier audio.'));
      }
    } catch {
      if (sequence === streamSequence) reportPlaybackError('Impossible de préparer le flux audio.');
    }
  }

  createEffect(
    () => playerStore.currentTrack(),
    (track) => {
      const sequence = ++streamSequence;
      reportPlaybackError(null);
      artworkSequence += 1;
      setArtworkUrl(null);
      if (!audio) return;
      if (!track) {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
        return;
      }
      void loadStream(track.id, sequence);
    },
  );

  createEffect(
    () => playerStore.currentTrack()?.albumId,
    (albumId) => {
      if (!albumId) return;
      const sequence = ++artworkSequence;
      void (async () => {
        try {
          const album = await api.albums.get(albumId);
          if (!album.artworkAvailable) return;
          const url = await api.albums.artworkUrl(albumId);
          if (sequence === artworkSequence) setArtworkUrl(url);
        } catch {
          // Cover art is optional.
        }
      })();
    },
  );

  createEffect(
    () => playerStore.isPlaying(),
    (playing) => {
      if (!audio || !audio.src) return;
      if (playing) {
        audio.play().catch(() => reportPlaybackError('Lecture impossible pour ce fichier audio.'));
      } else {
        audio.pause();
      }
    },
  );

  createEffect(
    () => playerStore.volume(),
    (volume) => {
      if (audio) audio.volume = volume;
    },
  );

  createEffect(
    () => playerStore.repeat(),
    (mode) => {
      if (audio) audio.loop = mode === 'one';
    },
  );

  createEffect(
    () => playerStore.seekRequest(),
    (seek) => {
      if (!seek || !audio) return;
      audio.currentTime = seek.seconds;
    },
  );

  function seekFromEvent(event: MouseEvent): void {
    const duration = playerStore.durationSeconds();
    if (!duration) return;
    const bounds = (event.currentTarget as HTMLDivElement).getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
    requestSeek(duration * ratio);
  }

  function progressKeydown(event: KeyboardEvent): void {
    const duration = playerStore.durationSeconds();
    if (!duration) return;
    const position = playerStore.positionSeconds();
    if (event.key === 'ArrowRight') requestSeek(Math.min(duration, position + 5));
    if (event.key === 'ArrowLeft') requestSeek(Math.max(0, position - 5));
  }

  const repeatTitle = () => {
    const mode = playerStore.repeat();
    return mode === 'none' ? 'Répétition désactivée' : mode === 'all' ? 'Répéter la file' : 'Répéter la piste';
  };

  return (
    <footer class="player-shell">
      <audio
        ref={(element) => { audio = element; }}
        preload="metadata"
        onTimeUpdate={(event) => setPlaybackPosition(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => setPlaybackDuration(event.currentTarget.duration)}
        onDurationChange={(event) => setPlaybackDuration(event.currentTarget.duration)}
        onEnded={() => nextTrack(true)}
        onPause={() => pausePlayback()}
        onError={() => reportPlaybackError('Le fichier audio est illisible ou introuvable.')}
      />

      <div class="now-playing">
        <div class="cover-frame">
          <Show when={artworkUrl()} fallback={<span class="cover-placeholder">♪</span>}>
            {(url) => <img src={url()} alt="" />}
          </Show>
        </div>
        <div class="track-meta">
          <strong>{playerStore.currentTrack()?.title ?? 'Aucune lecture'}</strong>
          <span>{playerStore.currentTrack()?.artistName ?? 'Sélectionnez une entité dans la constellation'}</span>
        </div>
      </div>

      <div class="transport">
        <div class="transport-buttons">
          <button
            type="button"
            class={playerStore.shuffle() ? 'control-button active' : 'control-button'}
            aria-label="Lecture aléatoire"
            onClick={toggleShuffle}
          >
            ⇄
          </button>
          <button type="button" class="control-button" aria-label="Piste précédente" onClick={previousTrack}>
            ⏮
          </button>
          <button
            type="button"
            class="play-button"
            aria-label={playerStore.isPlaying() ? 'Pause' : 'Lecture'}
            disabled={!playerStore.currentTrack()}
            onClick={togglePlayback}
          >
            {playerStore.isPlaying() ? 'Ⅱ' : '▶'}
          </button>
          <button type="button" class="control-button" aria-label="Piste suivante" onClick={() => nextTrack(false)}>
            ⏭
          </button>
          <button
            type="button"
            class={playerStore.repeat() !== 'none' ? 'control-button active' : 'control-button'}
            aria-label={repeatTitle()}
            title={repeatTitle()}
            onClick={cycleRepeat}
          >
            {playerStore.repeat() === 'one' ? '↻1' : '↻'}
          </button>
        </div>
        <div class="progress-row">
          <span>{formatDuration(playerStore.positionSeconds())}</span>
          <div
            class="progress-track"
            role="slider"
            tabindex="0"
            aria-label="Position de lecture"
            aria-valuemin="0"
            aria-valuemax={Math.round(playerStore.durationSeconds())}
            aria-valuenow={Math.round(playerStore.positionSeconds())}
            onClick={seekFromEvent}
            onKeyDown={progressKeydown}
          >
            <div
              class="progress-fill"
              style={{
                width: `${Math.min(100, (playerStore.positionSeconds() / Math.max(1, playerStore.durationSeconds())) * 100)}%`,
              }}
            />
          </div>
          <span>{formatDuration(playerStore.durationSeconds())}</span>
        </div>
      </div>

      <div class="player-right">
        <Show when={playerStore.playbackError() || playerStore.queueError()}>
          <div class="playback-error">{playerStore.playbackError() ?? playerStore.queueError()}</div>
        </Show>
        <input
          class="volume-slider"
          type="range"
          min="0"
          max="1"
          step="0.01"
          value={playerStore.volume()}
          aria-label="Volume"
          onInput={(event) => setPlaybackVolume(Number(event.currentTarget.value))}
        />
        <button
          type="button"
          class={queueOpen() ? 'ghost-button active' : 'ghost-button'}
          onClick={() => setQueueOpen(!queueOpen())}
        >
          File ({playerStore.queue().length})
        </button>
      </div>

      <Show when={queueOpen()}>
        <div class="queue-panel">
          <div class="queue-header">
            <strong>File de lecture</strong>
            <button type="button" class="ghost-button" onClick={clearQueue} disabled={playerStore.queue().length === 0}>
              Vider
            </button>
          </div>
          <div class="queue-list">
            <For
              each={playerStore.queue()}
              fallback={<div class="queue-empty">La file est vide.</div>}
            >
              {(track, index) => (
                <div class={index() === playerStore.currentIndex() ? 'queue-row current' : 'queue-row'}>
                  <button type="button" class="queue-main" onClick={() => playQueueIndex(index())}>
                    <span>{track.title}</span>
                    <small>{track.artistName}</small>
                  </button>
                  <span>{formatDuration(track.durationSeconds)}</span>
                  <button
                    type="button"
                    class="icon-button"
                    aria-label={`Retirer ${track.title}`}
                    onClick={() => removeQueueIndex(index())}
                  >
                    ×
                  </button>
                </div>
              )}
            </For>
          </div>
        </div>
      </Show>
    </footer>
  );
}
