import { createSignal } from 'solid-js';

import { formatCount } from '@/lib/format';
import { graphStore, loadBootstrap } from '@/stores/graphStore';

export function GraphControls() {
  const [density, setDensity] = createSignal(80);

  async function reloadWithDensity(value: number): Promise<void> {
    setDensity(value);
    await loadBootstrap(value);
  }

  return (
    <div class="graph-controls">
      <div class="graph-counts">
        <strong>{formatCount(graphStore.nodes().length)}</strong> nœuds
        <span>{formatCount(graphStore.edges().length)} liens</span>
      </div>
      <label>
        Densité
        <select value={density()} onChange={(event) => void reloadWithDensity(Number(event.currentTarget.value))}>
          <option value="45">Sobre</option>
          <option value="80">Équilibrée</option>
          <option value="120">Dense</option>
        </select>
      </label>
      <button type="button" class="ghost-button" onClick={() => window.dispatchEvent(new Event('mc-center-graph'))}>
        Centrer
      </button>
      <button type="button" class="ghost-button" onClick={() => void loadBootstrap(density())}>
        Réinitialiser
      </button>
    </div>
  );
}
