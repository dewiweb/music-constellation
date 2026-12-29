import { createEffect, onSettled, Show } from 'solid-js';

import { EmptyLibrary } from '@/components/EmptyLibrary';
import { GraphCanvas } from '@/components/GraphCanvas';
import { GraphControls } from '@/components/GraphControls';
import { Inspector } from '@/components/Inspector';
import { PlayerBar } from '@/components/PlayerBar';
import { TopBar } from '@/components/TopBar';
import { appStore, connectBackend } from '@/stores/appStore';
import { loadBootstrap } from '@/stores/graphStore';

export function App() {
  let loadedLibraryVersion = -1;

  onSettled(() => {
    void connectBackend();
  });

  createEffect(
    () => ({
      ready: appStore.backendReady(),
      state: appStore.libraryStatus().state,
      version: appStore.libraryVersion(),
    }),
    ({ ready, state, version }) => {
      if (!ready) return;
      if (state === 'ready' && version !== loadedLibraryVersion) {
        loadedLibraryVersion = version;
        void loadBootstrap();
      }
      if (state === 'empty') loadedLibraryVersion = -1;
    },
  );

  return (
    <main class="app-frame">
      <TopBar />
      <section class="workspace">
        <div class="graph-pane">
          <GraphCanvas />
          <GraphControls />
          <EmptyLibrary />
          <Show when={appStore.libraryStatus().state === 'indexing'}>
            <div class="indexing-overlay">
              <div class="spinner large-spinner" />
              <strong>Indexation de la bibliothèque</strong>
              <span>Validation de beets, normalisation des entités et préparation du graphe…</span>
            </div>
          </Show>
        </div>
        <Inspector />
      </section>
      <PlayerBar />
      <Show when={appStore.backendError()}>
        {(message) => (
          <div class="backend-error-overlay">
            <div>
              <h1>Backend local indisponible</h1>
              <p>{message()}</p>
              <button type="button" class="primary-button" onClick={() => void connectBackend()}>
                Réessayer
              </button>
            </div>
          </div>
        )}
      </Show>
    </main>
  );
}
