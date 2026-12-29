import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush } from 'solid-js';

import type { GraphSnapshot } from '@/lib/types';
import { collapseEntity, expandEntity, graphStore, loadBootstrap } from '@/stores/graphStore';

const mocks = vi.hoisted(() => ({
  bootstrap: vi.fn(),
  neighborhood: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  api: {
    graph: {
      bootstrap: mocks.bootstrap,
      neighborhood: mocks.neighborhood,
    },
  },
}));

function node(id: string, type: 'genre' | 'artist' | 'album' | 'track', weight = 10) {
  return {
    id,
    entityType: type,
    label: id.toUpperCase(),
    weight,
    metrics: {},
  };
}

function snapshot(nodes: ReturnType<typeof node>[], edges: Partial<GraphSnapshot['edges'][number]>[], center: string | null = null): GraphSnapshot {
  return {
    center,
    nodes,
    edges: edges.map((edge) => ({
      source: String(edge.source),
      target: String(edge.target),
      edgeType: edge.edgeType ?? 'genre-artist',
      weight: edge.weight ?? 0.5,
    })),
  };
}

describe('graphStore progressive ownership', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.bootstrap.mockResolvedValue(
      snapshot(
        [node('g1', 'genre'), node('g2', 'genre')],
        [{ source: 'g1', target: 'g2', edgeType: 'genre-genre' }],
      ),
    );
    mocks.neighborhood.mockResolvedValue(
      snapshot(
        [node('g1', 'genre'), node('a1', 'artist'), node('a2', 'artist')],
        [
          { source: 'g1', target: 'a1' },
          { source: 'g1', target: 'a2' },
        ],
        'g1',
      ),
    );
  });

  it('removes only nodes owned by a collapsed expansion', async () => {
    await loadBootstrap();
    flush();
    expect(graphStore.nodes().map((item) => item.id).sort()).toEqual(['g1', 'g2']);

    const expanded = await expandEntity({ type: 'genre', id: 'g1', label: 'G1' });
    flush();
    expect(expanded).toBe(true);
    expect(graphStore.nodes().map((item) => item.id).sort()).toEqual(['a1', 'a2', 'g1', 'g2']);
    expect(graphStore.edges()).toHaveLength(3);

    collapseEntity('g1');
    flush();

    expect(graphStore.nodes().map((item) => item.id).sort()).toEqual(['g1', 'g2']);
    expect(graphStore.edges()).toHaveLength(1);
    expect(graphStore.edges()[0]?.edgeType).toBe('genre-genre');
  });

  it('keeps shared nodes when they belong to another expansion', async () => {
    await loadBootstrap();
    flush();
    await expandEntity({ type: 'genre', id: 'g1', label: 'G1' });

    mocks.neighborhood.mockResolvedValueOnce(
      snapshot(
        [node('g2', 'genre'), node('a2', 'artist')],
        [{ source: 'g2', target: 'a2' }],
        'g2',
      ),
    );
    await expandEntity({ type: 'genre', id: 'g2', label: 'G2' });
    flush();

    collapseEntity('g1');
    flush();

    expect(graphStore.nodes().some((item) => item.id === 'a1')).toBe(false);
    expect(graphStore.nodes().some((item) => item.id === 'a2')).toBe(true);
  });

  it('collapses nested expansions whose centers disappeared', async () => {
    await loadBootstrap();
    flush();
    await expandEntity({ type: 'genre', id: 'g1', label: 'G1' });

    mocks.neighborhood.mockResolvedValueOnce(
      snapshot(
        [node('a1', 'artist'), node('al1', 'album')],
        [{ source: 'a1', target: 'al1', edgeType: 'artist-album' }],
        'a1',
      ),
    );
    await expandEntity({ type: 'artist', id: 'a1', label: 'A1' });
    flush();
    expect(graphStore.expandedIds()).toContain('a1');
    expect(graphStore.nodes().some((item) => item.id === 'al1')).toBe(true);

    collapseEntity('g1');
    flush();

    expect(graphStore.nodes().map((item) => item.id).sort()).toEqual(['g1', 'g2']);
    expect(graphStore.expandedIds()).not.toContain('a1');
    expect(graphStore.edges()).toHaveLength(1);
  });

  it('forwards exhaustive bootstrap options for the global density preset', async () => {
    await loadBootstrap({ exhaustive: true, maxEdges: 800 });
    flush();

    expect(mocks.bootstrap).toHaveBeenLastCalledWith(80, { exhaustive: true, maxEdges: 800 });
    expect(graphStore.nodes()).toHaveLength(2);
    expect(graphStore.bootstrapExhaustive()).toBe(true);

    await loadBootstrap();
    flush();
    expect(graphStore.bootstrapExhaustive()).toBe(false);
  });

  it('requests and tracks an exhaustive expansion explicitly', async () => {
    await loadBootstrap();
    flush();

    const expanded = await expandEntity({ type: 'genre', id: 'g1', label: 'G1' }, { exhaustive: true });
    flush();

    expect(expanded).toBe(true);
    expect(mocks.neighborhood).toHaveBeenLastCalledWith('genre', 'g1', 24, true);
    expect(graphStore.exhaustiveIds()).toContain('g1');

    collapseEntity('g1');
    flush();
    expect(graphStore.exhaustiveIds()).not.toContain('g1');
  });

  it('discards an expansion superseded by a graph reset', async () => {
    let resolveNeighborhood: ((value: GraphSnapshot) => void) | undefined;
    mocks.neighborhood.mockImplementationOnce(
      () => new Promise<GraphSnapshot>((resolve) => { resolveNeighborhood = resolve; }),
    );

    const expansion = expandEntity({ type: 'genre', id: 'g1', label: 'G1' });
    await loadBootstrap();
    resolveNeighborhood?.(
      snapshot(
        [node('g1', 'genre'), node('stale-artist', 'artist')],
        [{ source: 'g1', target: 'stale-artist' }],
        'g1',
      ),
    );

    expect(await expansion).toBe(false);
    flush();
    expect(graphStore.loadingExpansion()).toBeNull();
    expect(graphStore.nodes().map((item) => item.id).sort()).toEqual(['g1', 'g2']);
  });
});
