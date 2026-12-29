import { createSignal, Show } from 'solid-js';

import { appStore, uploadLibrary } from '@/stores/appStore';

export function EmptyLibrary() {
  const [dragging, setDragging] = createSignal(false);
  let fileInput!: HTMLInputElement;

  async function handleFile(file: File | undefined): Promise<void> {
    if (!file) return;
    await uploadLibrary(file);
    if (fileInput) fileInput.value = '';
  }

  const visible = () => {
    const state = appStore.libraryStatus().state;
    return appStore.backendReady() && (state === 'empty' || state === 'error');
  };

  return (
    <Show when={visible()}>
      <div class="empty-overlay">
        <div
          class={dragging() ? 'empty-card dragging' : 'empty-card'}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            void handleFile(event.dataTransfer?.files?.[0]);
          }}
        >
          <span class="empty-orb">✦</span>
          <h1>Construisez votre constellation musicale</h1>
          <p>
            Importez une base <strong>beets</strong> SQLite. Elle sera validée, copiée localement puis transformée en
            index rapide sans modifier votre bibliothèque d’origine.
          </p>
          <button type="button" class="primary-button large" disabled={appStore.libraryBusy()} onClick={() => fileInput.click()}>
            {appStore.libraryBusy() ? 'Import en cours…' : 'Choisir library.db'}
          </button>
          <span class="drop-hint">ou déposez le fichier ici</span>
          <input
            ref={(element) => { fileInput = element; }}
            type="file"
            accept=".db,.sqlite,.sqlite3,application/vnd.sqlite3,application/x-sqlite3"
            hidden
            onChange={(event) => void handleFile(event.currentTarget.files?.[0])}
          />
          <Show when={appStore.libraryError() || appStore.libraryStatus().error}>
            <div class="panel-error">{appStore.libraryError() ?? appStore.libraryStatus().error}</div>
          </Show>
        </div>
      </div>
    </Show>
  );
}
