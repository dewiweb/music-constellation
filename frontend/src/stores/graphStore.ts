import { createSignal } from 'solid-js';
import type { SimulationLinkDatum, SimulationNodeDatum } from 'd3-force';

import { api } from '@/lib/api';
import type { EntityType, GraphEdge, GraphNode, GraphSnapshot } from '@/lib/types';

export interface VisualNode extends GraphNode, SimulationNodeDatum {
  radius: number;
  color: string;
  expanded: boolean;
  permanent: boolean;
}

export interface VisualEdge extends SimulationLinkDatum<VisualNode> {
  id: string;
  edgeType: string;
  weight: number;
}

export interface EntityRef {
  type: EntityType;
  id: string;
  label: string;
}

export interface ExpandEntityOptions {
  limit?: number;
  exhaustive?: boolean;
}

export interface LoadBootstrapOptions {
  limit?: number;
  exhaustive?: boolean;
  maxEdges?: number;
}

const TYPE_PALETTES: Record<EntityType, string[]> = {
  genre: ['#43e6a0', '#35d6c3', '#69df82', '#2fcba5', '#7be495'],
  artist: ['#58a6ff', '#6f8fff', '#38bdf8', '#82aaff'],
  album: ['#b983ff', '#c77dff', '#9d7bea', '#d788ff'],
  track: ['#ffb454', '#ff9f6e', '#ffc857', '#f4a261'],
};

const TYPE_RADIUS: Record<EntityType, number> = {
  genre: 10,
  artist: 7,
  album: 5.5,
  track: 4.4,
};

const [nodes, setNodes] = createSignal<VisualNode[]>([]);
const [edges, setEdges] = createSignal<VisualEdge[]>([]);
const [selectedEntity, setSelectedEntity] = createSignal<EntityRef | null>(null);
const [expandedIds, setExpandedIds] = createSignal<string[]>([]);
const [exhaustiveIds, setExhaustiveIds] = createSignal<string[]>([]);
const [loadingExpansion, setLoadingExpansion] = createSignal<string | null>(null);
const [graphLoading, setGraphLoading] = createSignal(false);
const [graphError, setGraphError] = createSignal<string | null>(null);
const [resetCounter, setResetCounter] = createSignal(0);
const [bootstrapExhaustive, setBootstrapExhaustive] = createSignal(false);

export const graphStore = {
  nodes,
  edges,
  selectedEntity,
  expandedIds,
  exhaustiveIds,
  loadingExpansion,
  graphLoading,
  graphError,
  resetCounter,
  bootstrapExhaustive,
};

const expandedSet = new Set<string>();
const exhaustiveSet = new Set<string>();
const nodeOwners = new Map<string, Set<string>>();
const edgeOwners = new Map<string, Set<string>>();
const nodeById = new Map<string, VisualNode>();
const edgeById = new Map<string, VisualEdge>();
let graphGeneration = 0;
let expansionSequence = 0;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Erreur inconnue';
}


function endpointId(endpoint: string | number | VisualNode): string {
  return typeof endpoint === 'object' ? endpoint.id : String(endpoint);
}

function edgeId(edge: GraphEdge): string {
  return `${edge.source}|${edge.target}|${edge.edgeType}`;
}

function stableHash(value: string): number {
  let hash = 5381;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 33) ^ value.charCodeAt(index);
  }
  return hash >>> 0;
}

function colorFor(node: GraphNode): string {
  const palette = TYPE_PALETTES[node.entityType];
  return palette[stableHash(node.id) % palette.length];
}

function radiusFor(node: GraphNode): number {
  const base = TYPE_RADIUS[node.entityType];
  const logarithmic = Math.log10(Math.max(node.weight, 1) + 1);
  const caps: Record<EntityType, number> = { genre: 11, artist: 7, album: 5, track: 2.5 };
  return base + Math.min(caps[node.entityType], logarithmic * 3.2);
}

function toVisualNode(node: GraphNode, originX: number, originY: number): VisualNode {
  const angle = Math.random() * Math.PI * 2;
  const distance = 45 + Math.random() * 130;
  return {
    ...node,
    x: originX + Math.cos(angle) * distance,
    y: originY + Math.sin(angle) * distance,
    radius: radiusFor(node),
    color: colorFor(node),
    expanded: false,
    permanent: false,
  };
}

function publishGraph(): void {
  for (const node of nodeById.values()) {
    node.expanded = expandedSet.has(node.id);
  }
  setNodes([...nodeById.values()]);
  setEdges([...edgeById.values()]);
}

function clearInternalGraph(): void {
  expandedSet.clear();
  exhaustiveSet.clear();
  nodeOwners.clear();
  edgeOwners.clear();
  nodeById.clear();
  edgeById.clear();
  setNodes([]);
  setEdges([]);
  setExpandedIds([]);
  setExhaustiveIds([]);
  setSelectedEntity(null);
}

function mergeSnapshot(snapshot: GraphSnapshot, mode: 'bootstrap' | 'expansion', expansionKey?: string): void {
  const centerNode = snapshot.center ? nodeById.get(snapshot.center) : undefined;
  const originX = centerNode?.x ?? 0;
  const originY = centerNode?.y ?? 0;
  const ownerKey = mode === 'bootstrap' ? 'bootstrap' : (expansionKey ?? snapshot.center ?? 'expansion');

  for (const node of snapshot.nodes) {
    let visual = nodeById.get(node.id);
    if (!visual) {
      visual = toVisualNode(node, originX, originY);
      nodeById.set(node.id, visual);
    } else {
      visual.label = node.label;
      visual.weight = node.weight;
      visual.metrics = node.metrics;
      visual.radius = radiusFor(node);
    }

    if (mode === 'bootstrap') {
      visual.permanent = true;
    }

    const isCenter = snapshot.center === node.id;
    if (mode === 'bootstrap' || !isCenter) {
      let owners = nodeOwners.get(node.id);
      if (!owners) {
        owners = new Set();
        nodeOwners.set(node.id, owners);
      }
      owners.add(ownerKey);
    }
  }

  for (const edge of snapshot.edges) {
    if (!nodeById.has(edge.source) || !nodeById.has(edge.target)) continue;
    const id = edgeId(edge);
    let visual = edgeById.get(id);
    if (!visual) {
      visual = {
        id,
        source: edge.source,
        target: edge.target,
        edgeType: edge.edgeType,
        weight: edge.weight,
      };
      edgeById.set(id, visual);
    } else {
      visual.weight = Math.max(visual.weight, edge.weight);
    }

    let owners = edgeOwners.get(id);
    if (!owners) {
      owners = new Set();
      edgeOwners.set(id, owners);
    }
    owners.add(ownerKey);
  }

  publishGraph();
}

export function selectEntity(ref: EntityRef | null): void {
  setSelectedEntity(ref);
}

export function selectNode(node: VisualNode): void {
  setSelectedEntity({ type: node.entityType, id: node.id, label: node.label });
}

export async function loadBootstrap(options: LoadBootstrapOptions = {}): Promise<void> {
  const { limit = 80, ...requestOptions } = options;
  const generation = ++graphGeneration;
  expansionSequence += 1;
  setLoadingExpansion(null);
  setGraphLoading(true);
  setGraphError(null);
  clearInternalGraph();
  try {
    const snapshot = await api.graph.bootstrap(limit, requestOptions);
    if (generation !== graphGeneration) return;
    mergeSnapshot(snapshot, 'bootstrap');
    setBootstrapExhaustive(Boolean(options.exhaustive));
    setResetCounter((value) => value + 1);
  } catch (error) {
    if (generation === graphGeneration) setGraphError(errorMessage(error));
  } finally {
    if (generation === graphGeneration) setGraphLoading(false);
  }
}

export async function expandEntity(ref: EntityRef, options: ExpandEntityOptions = {}): Promise<boolean> {
  const generation = graphGeneration;
  const sequence = ++expansionSequence;
  setLoadingExpansion(ref.id);
  setGraphError(null);
  try {
    const expansionLimit = options.limit ?? (ref.type === 'album' ? 36 : ref.type === 'artist' ? 28 : 24);
    const exhaustive = options.exhaustive ?? false;
    const snapshot = await api.graph.neighborhood(ref.type, ref.id, expansionLimit, exhaustive);
    if (generation !== graphGeneration) return false;
    mergeSnapshot(snapshot, 'expansion', ref.id);
    expandedSet.add(ref.id);
    if (exhaustive) {
      exhaustiveSet.add(ref.id);
      setExhaustiveIds([...exhaustiveSet]);
    }
    setExpandedIds([...expandedSet]);
    setSelectedEntity(ref);
    publishGraph();
    return true;
  } catch (error) {
    if (generation === graphGeneration) setGraphError(errorMessage(error));
    return false;
  } finally {
    if (sequence === expansionSequence) setLoadingExpansion(null);
  }
}

export function collapseEntity(id: string): void {
  const removedNodeIds = new Set<string>();
  const removeNode = (nodeId: string): void => {
    if (!nodeById.has(nodeId)) return;
    nodeById.delete(nodeId);
    nodeOwners.delete(nodeId);
    removedNodeIds.add(nodeId);
  };

  for (const [nodeId, owners] of nodeOwners) {
    owners.delete(id);
    if (owners.size === 0) {
      const node = nodeById.get(nodeId);
      if (node && !node.permanent && nodeId !== id) {
        removeNode(nodeId);
      }
    }
  }

  for (const [idOfEdge, owners] of edgeOwners) {
    owners.delete(id);
    const edge = edgeById.get(idOfEdge);
    const sourceId = edge ? endpointId(edge.source) : undefined;
    const targetId = edge ? endpointId(edge.target) : undefined;
    const broken = !sourceId || !targetId || !nodeById.has(sourceId) || !nodeById.has(targetId);
    if (owners.size === 0 || broken) {
      edgeById.delete(idOfEdge);
      edgeOwners.delete(idOfEdge);
    }
  }

  // Remove orphan nodes whose incident edges disappeared.
  const connected = new Set<string>();
  for (const edge of edgeById.values()) {
    const sourceId = endpointId(edge.source);
    const targetId = endpointId(edge.target);
    connected.add(sourceId);
    connected.add(targetId);
  }
  for (const node of [...nodeById.values()]) {
    if (!node.permanent && !connected.has(node.id) && node.id !== id) {
      removeNode(node.id);
    }
  }

  expandedSet.delete(id);
  exhaustiveSet.delete(id);
  const nestedExpandedIds = [...removedNodeIds].filter((nodeId) => expandedSet.has(nodeId));
  for (const nodeId of nestedExpandedIds) {
    collapseEntity(nodeId);
  }

  setExpandedIds([...expandedSet]);
  setExhaustiveIds([...exhaustiveSet]);
  const selected = selectedEntity();
  if (selected && !nodeById.has(selected.id)) setSelectedEntity(null);
  publishGraph();
}


export function focusGraphNode(id: string): void {
  window.dispatchEvent(new CustomEvent<string>('mc-focus-graph-node', { detail: id }));
}

export function nodeByEntityId(id: string): VisualNode | undefined {
  return nodeById.get(id);
}
