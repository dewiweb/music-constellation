import { createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js';

import { api } from '@/lib/api';
import { formatCount } from '@/lib/format';
import type { EntityType, SearchResults } from '@/lib/types';
import { appStore, reindexLibrary, uploadLibrary } from '@/stores/appStore';
import { expandEntity, focusGraphNode, graphStore, selectEntity } from '@/stores/graphStore';

interface SearchEntry {
  type: EntityType;
  id: string;
  label: string;
  detail: string;
}

function flattenResults(results: SearchResults | null): SearchEntry[] {
  if (!results) return [];
  return [
    ...results.genres.map((item) => ({
      type: 'genre' as const,
      id: item.id,
      label: item.name,
      detail: `Genre · ${formatCount(item.artistCount)} artistes`,
    })),
    ...results.artists.map((item) => ({
      type: 'artist' as const,
      id: item.id,
      label: item.name,
      detail: `Artiste · ${formatCount(item.trackCount)} pistes`,
    })),
    ...results.albums.map((item) => ({
      type: 'album' as const,
      id: item.id,
      label: item.title,
      detail: `Album · ${item.artistName ?? 'Artiste inconnu'}`,
    })),
    ...results.tracks.map((item) => ({
      type: 'track' as const,
      id: item.id,
      label: item.title,
      detail: `Piste · ${item.artistName}`,
    })),
  ];
}

export function TopBar() {
  let searchInput!: HTMLInputElement;
  let fileInput!: HTMLInputElement;
  const [query, setQuery] = createSignal('');
  const [results, setResults] = createSignal<SearchResults | null>(null);
  const [searching, setSearching] = createSignal(false);
  const [open, setOpen] = createSignal(false);
  const [activeIndex, setActiveIndex] = createSignal(0);
  let searchSequence = 0;

  const entries = createMemo(() => flattenResults(results()).slice(0, 24));

  createEffect(
    () => query().trim(),
    (value) => {
      const sequence = ++searchSequence;
      if (value.length < 2) {
        setResults(null);
        setSearching(false);
        setOpen(false);
        return;
      }
      setSearching(true);
      const timer = window.setTimeout(() => {
        api
          .search(value, 6)
          .then((found) => {
            if (sequence !== searchSequence) return;
            setResults(found);
            setActiveIndex(0);
            setOpen(true);
          })
          .catch(() => {
            if (sequence !== searchSequence) return;
            setResults(null);
            setOpen(false);
          })
          .finally(() => {
            if (sequence === searchSequence) setSearching(false);
          });
      }, 180);
      return () => window.clearTimeout(timer);
    },
  );

  onSettled(() => {
    const keydown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchInput?.focus();
        searchInput?.select();
      }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  });

  async function openEntry(entry: SearchEntry): Promise<void> {
    const ref = { type: entry.type, id: entry.id, label: entry.label };
    selectEntity(ref);
    setOpen(false);
    setQuery('');
    setResults(null);
    if (await expandEntity(ref)) focusGraphNode(ref.id);
  }

  function searchKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      setOpen(false);
      searchInput.blur();
      return;
    }
    const items = entries();
    if (items.length === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((activeIndex() + 1) % items.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((activeIndex() - 1 + items.length) % items.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      void openEntry(items[Math.min(activeIndex(), items.length - 1)]);
    }
  }

  async function handleUpload(file: File | undefined): Promise<void> {
    if (!file) return;
    await uploadLibrary(file);
    if (fileInput) fileInput.value = '';
  }

  const statusLabel = createMemo(() => {
    const status = appStore.libraryStatus();
    if (status.state === 'ready') return `${formatCount(status.trackCount)} pistes`;
    if (status.state === 'indexing') return 'Indexation…';
    if (status.state === 'error') return 'Erreur bibliothèque';
    return 'Bibliothèque vide';
  });

  return (
    <header class="topbar">
      <div class="brand" aria-label="Music Constellation">
        <span class="brand-mark">✦</span>
        <div>
          <strong>Music Constellation</strong>
          <span>exploration locale</span>
        </div>
      </div>

      <div class="searchbox" role="search">
        <input
          ref={(element) => { searchInput = element; }}
          type="search"
          value={query()}
          placeholder="Rechercher un genre, artiste, album ou piste…"
          aria-label="Recherche globale"
          aria-expanded={open() ? 'true' : 'false'}
          aria-controls="global-search-results"
          onInput={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={searchKeydown}
          onFocus={() => {
            if (entries().length > 0) setOpen(true);
          }}
        />
        <kbd>Ctrl K</kbd>
        <Show when={searching()}>
          <span class="search-spinner" aria-label="Recherche en cours" />
        </Show>
        <Show when={open() && entries().length > 0}>
          <div class="search-results" id="global-search-results" role="listbox">
            <For each={entries()}>
              {(entry, index) => (
                <button
                  type="button"
                  role="option"
                  aria-selected={index() === activeIndex() ? 'true' : 'false'}
                  class={index() === activeIndex() ? 'active' : ''}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => void openEntry(entry)}
                >
                  <strong>{entry.label}</strong>
                  <span>{entry.detail}</span>
                </button>
              )}
            </For>
          </div>
        </Show>
      </div>

      <div class="topbar-actions">
        <span class={appStore.libraryStatus().state === 'ready' ? 'status-chip ready' : 'status-chip'}>
          {statusLabel()}
        </span>
        <button
          type="button"
          class="ghost-button"
          disabled={appStore.libraryBusy() || appStore.libraryStatus().state !== 'ready'}
          onClick={() => void reindexLibrary()}
          title="Reconstruire l’index local"
        >
          Réindexer
        </button>
        <button type="button" class="primary-button" disabled={appStore.libraryBusy()} onClick={() => fileInput.click()}>
          {appStore.libraryBusy() ? 'Import…' : 'Importer beets'}
        </button>
        <input
          ref={(element) => { fileInput = element; }}
          type="file"
          accept=".db,.sqlite,.sqlite3,application/vnd.sqlite3,application/x-sqlite3"
          hidden
          onChange={(event) => void handleUpload(event.currentTarget.files?.[0])}
        />
      </div>
      <Show when={appStore.libraryError()}>
        {(message) => <div class="topbar-error">{message()}</div>}
      </Show>
      <Show when={graphStore.graphError()}>
        {(message) => <div class="topbar-error">{message()}</div>}
      </Show>
    </header>
  );
}
