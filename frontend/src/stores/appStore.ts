import { createSignal } from 'solid-js';

import { api } from '@/lib/api';
import type { LibraryStatus } from '@/lib/types';

const emptyStatus: LibraryStatus = {
  state: 'empty',
  trackCount: 0,
  artistCount: 0,
  albumCount: 0,
  canonicalAlbumCount: 0,
  syntheticAlbumCount: 0,
  standaloneTrackCount: 0,
  genreCount: 0,
  schemaVersion: 0,
  fingerprint: null,
  error: null,
};

const [backendReady, setBackendReady] = createSignal(false);
const [backendError, setBackendError] = createSignal<string | null>(null);
const [libraryStatus, setLibraryStatus] = createSignal<LibraryStatus>(emptyStatus);
const [libraryBusy, setLibraryBusy] = createSignal(false);
const [libraryError, setLibraryError] = createSignal<string | null>(null);
const [libraryVersion, setLibraryVersion] = createSignal(0);

export const appStore = {
  backendReady,
  backendError,
  libraryStatus,
  libraryBusy,
  libraryError,
  libraryVersion,
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Erreur inconnue';
}

function markLibraryChanged(): void {
  setLibraryVersion((version) => version + 1);
}

export async function connectBackend(): Promise<void> {
  setBackendError(null);
  try {
    await api.connect();
    setBackendReady(true);
    await refreshLibraryStatus();
  } catch (error) {
    setBackendError(errorMessage(error));
  }
}

export async function refreshLibraryStatus(): Promise<void> {
  try {
    const status = await api.library.status();
    setLibraryStatus(status);
    if (status.state !== 'error') setLibraryError(null);
  } catch (error) {
    setLibraryError(errorMessage(error));
  }
}

async function waitForIndex(): Promise<void> {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    const status = await api.library.status();
    setLibraryStatus(status);
    if (status.state === 'ready' || status.state === 'error' || status.state === 'empty') return;
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  throw new Error('L’indexation de la bibliothèque a dépassé le délai attendu.');
}

export async function uploadLibrary(file: File): Promise<boolean> {
  setLibraryBusy(true);
  setLibraryError(null);
  try {
    await api.library.upload(file);
    await waitForIndex();
    const status = await api.library.status();
    setLibraryStatus(status);
    if (status.state !== 'ready') {
      throw new Error(status.error ?? 'La bibliothèque n’a pas pu être indexée.');
    }
    markLibraryChanged();
    return true;
  } catch (error) {
    const message = errorMessage(error);
    await refreshLibraryStatus().catch(() => undefined);
    // Refreshing a still-ready library clears stale library errors; restore the
    // import failure afterwards so a rejected upload remains visible.
    setLibraryError(message);
    return false;
  } finally {
    setLibraryBusy(false);
  }
}

export async function reindexLibrary(): Promise<boolean> {
  setLibraryBusy(true);
  setLibraryError(null);
  try {
    await api.library.reindex();
    await waitForIndex();
    markLibraryChanged();
    return true;
  } catch (error) {
    setLibraryError(errorMessage(error));
    return false;
  } finally {
    setLibraryBusy(false);
  }
}
