import { createEffect, createMemo, For, Show } from 'solid-js';

import { api } from '@/lib/api';
import { activeLyricIndex, parseLyrics, type LyricsLine } from '@/lib/lyrics';
import { playerStore, requestSeek } from '@/stores/playerStore';

interface LyricsPanelProps {
  onClose: () => void;
}

interface LyricsState {
  status: 'loading' | 'ready' | 'empty';
  lines: LyricsLine[];
}

const LOADING_STATE: LyricsState = { status: 'loading', lines: [] };
const EMPTY_STATE: LyricsState = { status: 'empty', lines: [] };

export function LyricsPanel(props: LyricsPanelProps) {
  let listElement: HTMLDivElement | undefined;
  let lastScrolledIndex = -2;
  let lastTrackId: string | undefined;

  const lyricsState = createMemo<LyricsState>(
    async () => {
      const track = playerStore.currentTrack();
      if (!track || !track.lyricsAvailable) return EMPTY_STATE;
      const trackId = track.id;
      try {
        const lines = parseLyrics(await api.tracks.lyrics(trackId));
        return lines.length > 0 ? { status: 'ready', lines } : EMPTY_STATE;
      } catch {
        return EMPTY_STATE;
      }
    },
    { loadingValue: LOADING_STATE },
  );

  const activeIndex = createMemo(() =>
    activeLyricIndex(lyricsState().lines, playerStore.positionSeconds()),
  );

  createEffect(
    () => [activeIndex(), playerStore.currentTrack()?.id] as const,
    ([active, trackId]) => {
      if (trackId !== lastTrackId) {
        lastTrackId = trackId;
        lastScrolledIndex = -2;
      }
      if (active === lastScrolledIndex) return;
      lastScrolledIndex = active;
      if (active < 0 || !listElement) return;
      listElement
        .querySelector(`[data-lyric-index="${active}"]`)
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    },
  );

  return (
    <div class="lyrics-panel">
      <div class="queue-header">
        <strong>Paroles</strong>
        <button type="button" class="icon-button" aria-label="Fermer les paroles" onClick={props.onClose}>
          ×
        </button>
      </div>
      <div ref={(element) => { listElement = element; }} class="lyrics-list">
        <Show
          when={lyricsState().status !== 'loading'}
          fallback={<div class="queue-empty">Chargement des paroles…</div>}
        >
          <Show
            when={lyricsState().lines.length > 0}
            fallback={<div class="queue-empty">Aucune parole disponible pour cette piste.</div>}
          >
            <For each={lyricsState().lines}>
              {(line, index) => (
                <button
                  type="button"
                  data-lyric-index={index()}
                  class={activeIndex() === index() ? 'lyric-line active' : 'lyric-line'}
                  disabled={line.timeSeconds === null}
                  onClick={() => {
                    if (line.timeSeconds !== null) requestSeek(line.timeSeconds);
                  }}
                >
                  {line.text}
                </button>
              )}
            </For>
          </Show>
        </Show>
      </div>
    </div>
  );
}
