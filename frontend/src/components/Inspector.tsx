import { createEffect, createSignal, For, Show } from 'solid-js';

import { api } from '@/lib/api';
import { entityTypeLabel, formatCount, formatDuration } from '@/lib/format';
import type { AlbumSummary, TrackSummary } from '@/lib/types';
import { addEntityToQueue, playEntity, playTracks, playTrackNow } from '@/stores/playerStore';
import {
  collapseEntity,
  expandEntity,
  graphStore,
  selectEntity,
  type EntityRef,
} from '@/stores/graphStore';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Erreur inconnue';
}

export function Inspector() {
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [tracks, setTracks] = createSignal<TrackSummary[]>([]);
  const [albums, setAlbums] = createSignal<AlbumSummary[]>([]);
  const [trackTotal, setTrackTotal] = createSignal(0);
  const [artworkUrl, setArtworkUrl] = createSignal<string | null>(null);
  const [description, setDescription] = createSignal<string[]>([]);
  let loadSequence = 0;

  async function resolveArtwork(albumId: string | null, sequence: number): Promise<void> {
    if (!albumId) return;
    try {
      const album = await api.albums.get(albumId);
      if (!album.artworkAvailable) return;
      const url = await api.albums.artworkUrl(albumId);
      if (sequence === loadSequence) setArtworkUrl(url);
    } catch {
      // Artwork is optional.
    }
  }

  async function loadSelection(selection: EntityRef, sequence: number): Promise<void> {
    setLoading(true);
    setError(null);
    setTracks([]);
    setAlbums([]);
    setTrackTotal(0);
    setArtworkUrl(null);
    setDescription([]);

    try {
      if (selection.type === 'genre') {
        const [genre, page] = await Promise.all([
          api.genres.get(selection.id),
          api.genres.tracks(selection.id, 1, 30),
        ]);
        if (sequence !== loadSequence) return;
        setDescription([
          `${formatCount(genre.artistCount)} artistes`,
          `${formatCount(genre.albumCount)} albums`,
          `${formatCount(genre.trackCount)} pistes`,
        ]);
        setTracks(page.items);
        setTrackTotal(page.total);
      } else if (selection.type === 'artist') {
        const [artist, albumPage, trackPage] = await Promise.all([
          api.artists.get(selection.id),
          api.artists.albums(selection.id, 1, 12),
          api.artists.tracks(selection.id, 1, 20),
        ]);
        if (sequence !== loadSequence) return;
        setDescription([
          `${formatCount(artist.albumCount)} albums`,
          `${formatCount(artist.trackCount)} pistes`,
          artist.genres.length > 0 ? artist.genres.slice(0, 5).join(' · ') : 'Genres non renseignés',
        ]);
        setAlbums(albumPage.items);
        setTracks(trackPage.items);
        setTrackTotal(trackPage.total);
      } else if (selection.type === 'album') {
        const [album, page] = await Promise.all([
          api.albums.get(selection.id),
          api.albums.tracks(selection.id, 1, 80),
        ]);
        if (sequence !== loadSequence) return;
        setDescription([
          album.artistName ?? 'Artiste inconnu',
          [album.year, `${formatCount(album.trackCount)} pistes`].filter(Boolean).join(' · '),
          album.compilation ? 'Compilation' : album.synthetic ? 'Album reconstitué' : 'Album canonique beets',
        ]);
        setTracks(page.items);
        setTrackTotal(page.total);
        void resolveArtwork(album.id, sequence);
      } else {
        const track = await api.tracks.get(selection.id);
        if (sequence !== loadSequence) return;
        setDescription([
          track.artistName,
          track.albumTitle ?? 'Sans album',
          [track.year, formatDuration(track.durationSeconds)].filter(Boolean).join(' · '),
        ]);
        setTracks([track]);
        setTrackTotal(1);
        void resolveArtwork(track.albumId, sequence);
      }
    } catch (loadError) {
      if (sequence === loadSequence) setError(errorMessage(loadError));
    } finally {
      if (sequence === loadSequence) setLoading(false);
    }
  }

  createEffect(
    () => graphStore.selectedEntity(),
    (selection) => {
      const sequence = ++loadSequence;
      if (!selection) {
        setTracks([]);
        setAlbums([]);
        setArtworkUrl(null);
        setDescription([]);
        setError(null);
        setLoading(false);
        return;
      }
      void loadSelection(selection, sequence);
    },
  );

  function toggleExpansion(selection: EntityRef): void {
    if (graphStore.expandedIds().includes(selection.id)) collapseEntity(selection.id);
    else void expandEntity(selection);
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

            <Show when={artworkUrl()}>
              {(url) => <img class="inspector-artwork" src={url()} alt="Pochette" loading="lazy" />}
            </Show>

            <h1>{selection().label}</h1>
            <div class="description-lines">
              <For each={description()}>{(line) => <span>{line}</span>}</For>
            </div>

            <div class="inspector-actions">
              <button type="button" class="primary-button" onClick={() => void playEntity(selection().type, selection().id)}>
                Lecture
              </button>
              <button type="button" class="ghost-button" onClick={() => void addEntityToQueue(selection().type, selection().id)}>
                + File
              </button>
              <button
                type="button"
                class="ghost-button"
                disabled={graphStore.loadingExpansion() === selection().id}
                onClick={() => toggleExpansion(selection())}
              >
                {graphStore.loadingExpansion() === selection().id
                  ? 'Extension…'
                  : graphStore.expandedIds().includes(selection().id)
                    ? 'Réduire'
                    : 'Étendre'}
              </button>
            </div>

            <Show when={error()}>
              {(message) => <div class="panel-error">{message()}</div>}
            </Show>
            <Show when={loading()}>
              <div class="panel-loading">
                <div class="spinner" />
                Chargement des détails…
              </div>
            </Show>

            <Show when={albums().length > 0}>
              <section class="inspector-section">
                <h2>Albums</h2>
                <div class="album-list">
                  <For each={albums()}>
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

            <Show when={tracks().length > 0}>
              <section class="inspector-section">
                <h2>
                  Pistes <small>{formatCount(trackTotal())} au total</small>
                </h2>
                <div class="track-list">
                  <For each={tracks()}>
                    {(track, index) => (
                      <div class="track-row">
                        <button
                          type="button"
                          class="track-main"
                          onClick={() =>
                            selection().type === 'track' ? playTrackNow(track) : playTracks(tracks(), index())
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
