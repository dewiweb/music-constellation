import { createSignal } from 'solid-js';

import { formatCount } from '@/lib/format';
import { graphStore, loadBootstrap } from '@/stores/graphStore';

type DensityPresetKey = 'sober' | 'balanced' | 'dense' | 'global';

interface DensityPreset {
  label: string;
  limit?: number;
  exhaustive?: boolean;
  maxEdges?: number;
  description: string;
}

const DENSITY_PRESETS: Record<DensityPresetKey, DensityPreset> = {
  sober: {
    label: 'Sobre',
    limit: 45,
    description: '45 genres principaux, pour une vue très lisible',
  },
  balanced: {
    label: 'Équilibrée',
    limit: 80,
    description: '80 genres principaux, compromis entre lisibilité et couverture',
  },
  dense: {
    label: 'Dense',
    limit: 120,
    description: '120 genres principaux, pour une vue plus couvrante',
  },
  global: {
    label: 'Globale',
    exhaustive: true,
    maxEdges: 800,
    description: 'Tous les genres de la bibliothèque, avec jusqu’à 800 liens principaux',
  },
};

export function GraphControls() {
  const [density, setDensity] = createSignal<DensityPresetKey>('balanced');

  function selectedPreset(): DensityPreset {
    return DENSITY_PRESETS[density()];
  }

  async function loadPreset(preset: DensityPreset): Promise<void> {
    await loadBootstrap({
      limit: preset.limit,
      exhaustive: preset.exhaustive,
      maxEdges: preset.maxEdges,
    });
  }

  async function reloadWithDensity(value: DensityPresetKey): Promise<void> {
    setDensity(value);
    await loadPreset(DENSITY_PRESETS[value]);
  }

  async function resetGraph(): Promise<void> {
    await loadPreset(selectedPreset());
  }

  return (
    <div class="graph-controls">
      <div class="graph-counts">
        <strong>{formatCount(graphStore.nodes().length)}</strong> nœuds
        <span>{formatCount(graphStore.edges().length)} liens</span>
      </div>
      <label title={selectedPreset().description}>
        Densité
        <select
          value={density()}
          onChange={(event) => void reloadWithDensity(event.currentTarget.value as DensityPresetKey)}
        >
          <option value="sober">{DENSITY_PRESETS.sober.label}</option>
          <option value="balanced">{DENSITY_PRESETS.balanced.label}</option>
          <option value="dense">{DENSITY_PRESETS.dense.label}</option>
          <option value="global">{DENSITY_PRESETS.global.label}</option>
        </select>
      </label>
      <button type="button" class="ghost-button" onClick={() => window.dispatchEvent(new Event('mc-center-graph'))}>
        Centrer
      </button>
      <button type="button" class="ghost-button" onClick={() => void resetGraph()}>
        Réinitialiser
      </button>
    </div>
  );
}
