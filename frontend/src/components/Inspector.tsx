import { createMemo, For, Show } from 'solid-js';

import { api } from '@/lib/api';
import { entityTypeLabel, formatCount, formatDuration } from '@/lib/format';
import type { AlbumSummary, TrackSummary } from '@/lib/types';
import { addEntityToQueue, playEntity, playerStore, playTracks, playTrackNow } from '@/stores/playerStore';
import {
  collapseEntity,
  expandEntity,
  focusGraphNode,
  graphStore,
  selectEntity,
  type EntityRef,
} from '@/stores/graphStore';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Erreur inconnue';
}

interface InspectorDetails {
  status: 'loading' | 'ready' | 'error' | 'empty';
  description: string[];
  tracks: TrackSummary[];
  albums: AlbumSummary[];
  trackTotal: number;
  artworkUrl: string | null;
  error: string | null;
}

const EMPTY_DETAILS: InspectorDetails = {
  status: 'empty',
  description: [],
  tracks: [],
  albums: [],
  trackTotal: 0,
  artworkUrl: null,
  error: null,
};

const LOADING_DETAILS: InspectorDetails = { ...EMPTY_DETAILS, status: 'loading' };

async function albumArtworkUrl(albumId: string | null): Promise<string | null> {
  if (!albumId) return null;
  try {
    const album = await api.albums.get(albumId);
    return album.artworkAvailable ? await api.albums.artworkUrl(albumId) : null;
  } catch {
    return null;
  }
}

async function loadDetails(selection: EntityRef): Promise<InspectorDetails> {
  if (selection.type === 'genre') {
    const [genre, page] = await Promise.all([
      api.genres.get(selection.id),
      api.genres.tracks(selection.id, 1, 30),
    ]);
    return {
      ...EMPTY_DETAILS,
      status: 'ready',
      description: [
        `${formatCount(genre.artistCount)} artistes`,
        `${formatCount(genre.albumCount)} albums`,
        `${formatCount(genre.trackCount)} pistes`,
      ],
      tracks: page.items,
      trackTotal: page.total,
    };
  }

  if (selection.type === 'artist') {
    const [artist, albumPage, trackPage] = await Promise.all([
      api.artists.get(selection.id),
      api.artists.albums(selection.id, 1, 12),
      api.artists.tracks(selection.id, 1, 20),
    ]);
    return {
      ...EMPTY_DETAILS,
      status: 'ready',
      description: [
        `${formatCount(artist.albumCount)} albums`,
        `${formatCount(artist.trackCount)} pistes`,
        artist.genres.length > 0 ? artist.genres.slice(0, 5).join(' · ') : 'Genres non renseignés',
      ],
      albums: albumPage.items,
      tracks: trackPage.items,
      trackTotal: trackPage.total,
    };
  }

  if (selection.type === 'album') {
    const [album, page] = await Promise.all([
      api.albums.get(selection.id),
      api.albums.tracks(selection.id, 1, 80),
    ]);
    return {
      ...EMPTY_DETAILS,
      status: 'ready',
      description: [
        album.artistName ?? 'Artiste inconnu',
        [album.year, `${formatCount(album.trackCount)} pistes`].filter(Boolean).join(' · '),
        album.compilation ? 'Compilation' : album.synthetic ? 'Album reconstitué' : 'Album canonique beets',
      ],
      tracks: page.items,
      trackTotal: page.total,
      artworkUrl: album.artworkAvailable ? await api.albums.artworkUrl(album.id) : null,
    };
  }

  const track = await api.tracks.get(selection.id);
  return {
    ...EMPTY_DETAILS,
    status: 'ready',
    description: [
      track.artistName,
      track.albumTitle ?? 'Sans album',
      [track.year, formatDuration(track.durationSeconds)].filter(Boolean).join(' · '),
    ],
    tracks: [track],
    trackTotal: 1,
    artworkUrl: await albumArtworkUrl(track.albumId),
  };
}

export function Inspector() {
  const details = createMemo<InspectorDetails>(
    async () => {
      const selection = graphStore.selectedEntity();
      if (!selection) return EMPTY_DETAILS;
      try {
        return await loadDetails(selection);
      } catch (error) {
        return { ...EMPTY_DETAILS, status: 'error', error: errorMessage(error) };
      }
    },
    { loadingValue: LOADING_DETAILS },
  );

  function toggleExpansion(selection: EntityRef): void {
    if (graphStore.expandedIds().includes(selection.id)) {
      collapseEntity(selection.id);
    } else {
      void expandEntity(selection).then((expanded) => {
        if (expanded) focusGraphNode(selection.id);
      });
    }
  }

  function expandExhaustively(selection: EntityRef): void {
    void expandEntity(selection, { exhaustive: true }).then((expanded) => {
      if (expanded) focusGraphNode(selection.id);
    });
  }

  return (
    <aside class="inspector" aria-label="Détails de la sélection">
      <Show
        when={graphStore.selectedEntity()}
        fallback={
          <div class="inspector-empty">
            <span class="inspector-empty-icon">✦</span>
            <h2>Explorez la constellation</h2>
            <p>
              Sélectionnez un nœud ou utilisez la recherche globale. Double-cliquez sur un nœud pour révéler son
              voisinage.
            </p>
          </div>
        }
      >
        {(selection) => (
          <div class="inspector-content">
            <div class="inspector-header">
              <span class={`entity-badge entity-${selection().type}`}>{entityTypeLabel(selection().type)}</span>
              <button type="button" class="icon-button" aria-label="Fermer" onClick={() => selectEntity(null)}>
                ×
              </button>
            </div>

            <Show when={details().artworkUrl}>
              {(url) => <img class="inspector-artwork" src={url()} alt="Pochette" loading="lazy" />}
            </Show>

            <h1>{selection().label}</h1>
            <div class="description-lines">
              <For each={details().description}>{(line) => <span>{line}</span>}</For>
            </div>

            <div class="inspector-actions">
              <button
                type="button"
                class="primary-button"
                disabled={playerStore.loadingQueue()}
                onClick={() => void playEntity(selection().type, selection().id)}
              >
                Lecture
              </button>
              <button
                type="button"
                class="ghost-button"
                disabled={playerStore.loadingQueue()}
                onClick={() => void addEntityToQueue(selection().type, selection().id)}
              >
                + File
              </button>
              <button
                type="button"
                class="ghost-button"
                title="Révèle un échantillon progressif du voisinage, adapté à la navigation rapide."
                disabled={graphStore.loadingExpansion() === selection().id}
                onClick={() => toggleExpansion(selection())}
              >
                {graphStore.loadingExpansion() === selection().id
                  ? 'Extension…'
                  : graphStore.expandedIds().includes(selection().id)
                    ? 'Réduire'
                    : 'Étendre'}
              </button>
              <button
                type="button"
                class="ghost-button"
                title="Affiche tous les voisins directs de ce nœud, sans échantillonnage. Peut produire un graphe très dense."
                disabled={
                  graphStore.loadingExpansion() === selection().id ||
                  graphStore.exhaustiveIds().includes(selection().id)
                }
                onClick={() => expandExhaustively(selection())}
              >
                {graphStore.exhaustiveIds().includes(selection().id) ? 'Vue exhaustive' : 'Tout afficher'}
              </button>
            </div>

            <Show when={details().error}>
              {(message) => <div class="panel-error">{message()}</div>}
            </Show>
            <Show when={details().status === 'loading'}>
              <div class="panel-loading">
                <div class="spinner" />
                Chargement des détails…
              </div>
            </Show>

            <Show when={details().albums.length > 0}>
              <section class="inspector-section">
                <h2>Albums</h2>
                <div class="album-list">
                  <For each={details().albums}>
                    {(album) => (
                      <button
                        type="button"
                        class="album-row"
                        onClick={() => selectEntity({ type: 'album', id: album.id, label: album.title })}
                      >
                        <span>{album.title}</span>
                        <small>{[album.year, `${formatCount(album.trackCount)} pistes`].filter(Boolean).join(' · ')}</small>
                      </button>
                    )}
                  </For>
                </div>
              </section>
            </Show>

            <Show when={details().tracks.length > 0}>
              <section class="inspector-section">
                <h2>
                  Pistes <small>{formatCount(details().trackTotal)} au total</small>
                </h2>
                <div class="track-list">
                  <For each={details().tracks}>
                    {(track, index) => (
                      <div class="track-row">
                        <button
                          type="button"
                          class="track-main"
                          onClick={() =>
                            selection().type === 'track' ? playTrackNow(track) : playTracks(details().tracks, index())
                          }
                        >
                          <span class="track-number">{track.trackNumber ?? index() + 1}</span>
                          <span class="track-title">{track.title}</span>
                          <span class="track-duration">{formatDuration(track.durationSeconds)}</span>
                        </button>
                        <button
                          type="button"
                          class="track-select"
                          aria-label={`Sélectionner ${track.title}`}
                          onClick={() => selectEntity({ type: 'track', id: track.id, label: track.title })}
                        >
                          •
                        </button>
                      </div>
                    )}
                  </For>
                </div>
              </section>
            </Show>
          </div>
        )}
      </Show>
    </aside>
  );
}
