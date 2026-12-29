import { createEffect, createSignal, onSettled, Show } from 'solid-js';
import { Application, Container, Graphics, Text, Ticker } from 'pixi.js';
import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
} from 'd3-force';

import { playerStore } from '@/stores/playerStore';
import {
  collapseEntity,
  expandEntity,
  focusGraphNode,
  graphStore,
  nodeByEntityId,
  selectNode,
  type VisualEdge,
  type VisualNode,
} from '@/stores/graphStore';

interface HoverState {
  x: number;
  y: number;
  title: string;
  subtitle: string;
}

interface DragState {
  mode: 'pan' | 'node';
  pointerId: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  moved: boolean;
  node?: VisualNode;
}

interface CameraPose {
  scale: number;
  x: number;
  y: number;
}

interface CameraAnimation {
  started: number;
  duration: number;
  from: CameraPose;
  to: CameraPose;
}

function endpointNode(endpoint: string | number | VisualNode): VisualNode | undefined {
  if (typeof endpoint === 'object') return endpoint;
  return nodeByEntityId(String(endpoint));
}


function metricNumber(node: VisualNode, key: string): number {
  const value = node.metrics[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function metricString(node: VisualNode, key: string): string {
  const value = node.metrics[key];
  return typeof value === 'string' ? value : '';
}

function truncate(value: string, max = 28): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

const STANDARD_MIN_ZOOM = 0.18;
const EXHAUSTIVE_MIN_ZOOM = 0.06;

export function GraphCanvas() {
  let host!: HTMLDivElement;
  const [hovered, setHovered] = createSignal<HoverState | null>(null);
  const [rendererError, setRendererError] = createSignal<string | null>(null);

  let sceneReady = false;
  let world: Container | null = null;
  let linkGraphics: Graphics | null = null;
  let nodeLayer: Container | null = null;
  let simulation: Simulation<VisualNode, VisualEdge> | null = null;
  let pixiApp: Application | null = null;
  let renderFrame: number | null = null;
  const nodeViews = new Map<string, Container>();
  let cameraAnimation: CameraAnimation | null = null;
  let focusTimer: number | null = null;
  let simulationIdleTimer: number | null = null;
  let pixiSystemIdleTimer: number | null = null;
  let pixiSystemsLastWake = 0;
  let pendingAutoFit = false;
  let requestFitView: (() => void) | null = null;
  let lastTopologyNodes: VisualNode[] | null = null;
  let lastTopologyEdges: VisualEdge[] | null = null;

  function scheduleSimulationIdle(delay = 2400): void {
    if (simulationIdleTimer !== null) window.clearTimeout(simulationIdleTimer);
    simulationIdleTimer = window.setTimeout(() => {
      simulationIdleTimer = null;
      const dragging = simulation?.nodes().some((node) => node.fx != null || node.fy != null) ?? false;
      if (dragging) {
        scheduleSimulationIdle(700);
        return;
      }
      simulation?.stop();
      queueRender();
      if (pendingAutoFit) {
        pendingAutoFit = false;
        requestFitView?.();
      }
    }, delay);
  }

  function wakePixiSystems(): void {
    if (!pixiApp) return;
    pixiSystemsLastWake = performance.now();
    if (!Ticker.system.started) Ticker.system.start();
    if (pixiSystemIdleTimer !== null) return;

    const suspendWhenIdle = () => {
      pixiSystemIdleTimer = null;
      const idleFor = performance.now() - pixiSystemsLastWake;
      if (idleFor < 1100) {
        pixiSystemIdleTimer = window.setTimeout(suspendWhenIdle, 1200 - idleFor);
        return;
      }
      Ticker.system.stop();
    };
    pixiSystemIdleTimer = window.setTimeout(suspendWhenIdle, 1200);
  }

  function queueRender(): void {
    if (!pixiApp || renderFrame !== null) return;
    wakePixiSystems();
    renderFrame = window.requestAnimationFrame(() => {
      renderFrame = null;
      if (!pixiApp) return;
      drawFrame();
      pixiApp.render();
      if (cameraAnimation) queueRender();
    });
  }

  function syncScene(nodes: VisualNode[], edges: VisualEdge[], selectedId?: string, playingId?: string): void {
    if (!sceneReady || !nodeLayer) return;

    const activeIds = new Set(nodes.map((node) => node.id));
    for (const [id, view] of nodeViews) {
      if (!activeIds.has(id)) {
        view.destroy({ children: true });
        nodeViews.delete(id);
      }
    }

    for (const node of nodes) {
      let view = nodeViews.get(node.id);
      if (!view) {
        view = new Container();
        view.label = node.id;

        const circle = new Graphics();
        circle.label = 'circle';
        view.addChild(circle);

        const label = new Text({
          text: truncate(node.label),
          style: {
            fontFamily: 'Inter, system-ui, sans-serif',
            fontSize: node.entityType === 'genre' ? 12 : 10,
            fontWeight: node.entityType === 'genre' ? '700' : '500',
            fill: '#dce8f8',
            stroke: { color: '#07101e', width: 3 },
          },
          anchor: { x: 0.5, y: 0 },
        });
        label.label = 'label';
        label.y = node.radius + 5;
        view.addChild(label);

        nodeLayer.addChild(view);
        nodeViews.set(node.id, view);
      }

      const circle = view.getChildByLabel('circle') as Graphics;
      const isSelected = selectedId === node.id;
      const isPlaying = playingId === node.id;
      const strokeColor = isSelected ? '#ffffff' : isPlaying ? '#ffd166' : node.expanded ? '#8be9fd' : '#10243d';
      const strokeWidth = isSelected || isPlaying ? 3 : node.expanded ? 2 : 1.2;
      circle
        .clear()
        .circle(0, 0, node.radius)
        .fill({ color: node.color, alpha: node.entityType === 'track' ? 0.86 : 0.95 })
        .stroke({ color: strokeColor, width: strokeWidth, alpha: 0.95 });

      const label = view.getChildByLabel('label') as Text;
      label.text = truncate(node.label);
      label.y = node.radius + 5;
    }

    if (nodes !== lastTopologyNodes || edges !== lastTopologyEdges) {
      lastTopologyNodes = nodes;
      lastTopologyEdges = edges;
      restartSimulation(nodes, edges);
    }
    queueRender();
  }

  function restartSimulation(nodes: VisualNode[], edges: VisualEdge[]): void {
    if (!sceneReady) return;
    if (!simulation) {
      simulation = forceSimulation<VisualNode>(nodes)
        .force('charge', forceManyBody<VisualNode>().strength((node) => -70 - node.radius * 8))
        .force('center', forceCenter(0, 0))
        .force('x', forceX<VisualNode>(0).strength(0.035))
        .force('y', forceY<VisualNode>(0).strength(0.04))
        .force(
          'collision',
          forceCollide<VisualNode>((node) => node.radius + (node.entityType === 'genre' ? 12 : 8)).strength(0.74),
        )
        .force(
          'link',
          forceLink<VisualNode, VisualEdge>(edges)
            .id((node) => node.id)
            .distance((edge) => {
              if (edge.edgeType === 'genre-genre') return 120 - Math.min(55, edge.weight * 90);
              if (edge.edgeType === 'artist-album') return 52;
              if (edge.edgeType === 'album-track') return 30;
              return 76;
            })
            .strength((edge) => {
              if (edge.edgeType === 'genre-genre') return 0.05 + edge.weight * 0.18;
              if (edge.edgeType === 'album-track') return 0.16;
              return 0.12;
            }),
        )
        .alpha(0.78)
        .alphaDecay(0.028);
      simulation.on('tick', queueRender);
      scheduleSimulationIdle();
      return;
    }

    simulation.nodes(nodes);
    const link = simulation.force('link') as ReturnType<typeof forceLink<VisualNode, VisualEdge>> | null;
    link?.links(edges);
    simulation.alpha(Math.max(simulation.alpha(), 0.48)).restart();
    scheduleSimulationIdle();
    queueRender();
  }

  function currentCameraPose(): CameraPose {
    return {
      scale: world?.scale.x ?? 0.62,
      x: world?.position.x ?? 0,
      y: world?.position.y ?? 0,
    };
  }

  function animateCamera(to: CameraPose, duration = 520): void {
    if (!world) return;
    cameraAnimation = {
      started: performance.now(),
      duration,
      from: currentCameraPose(),
      to,
    };
    queueRender();
  }

  function updateCameraAnimation(): void {
    if (!cameraAnimation || !world) return;
    const progress = Math.min(1, (performance.now() - cameraAnimation.started) / cameraAnimation.duration);
    const eased = 1 - (1 - progress) ** 3;
    const { from, to } = cameraAnimation;
    const scale = from.scale + (to.scale - from.scale) * eased;
    world.scale.set(scale);
    world.position.set(
      from.x + (to.x - from.x) * eased,
      from.y + (to.y - from.y) * eased,
    );
    if (progress >= 1) cameraAnimation = null;
  }

  function drawFrame(): void {
    if (!linkGraphics || !world) return;
    updateCameraAnimation();

    linkGraphics.clear();
    const edges = graphStore.edges();
    for (const edge of edges) {
      const source = endpointNode(edge.source);
      const target = endpointNode(edge.target);
      if (!source || !target || source.x === undefined || source.y === undefined || target.x === undefined || target.y === undefined) {
        continue;
      }
      linkGraphics.moveTo(source.x, source.y).lineTo(target.x, target.y);
    }
    linkGraphics.stroke({ color: '#5f7fa8', width: 1, alpha: 0.34 });

    const zoom = world.scale.x;
    for (const node of graphStore.nodes()) {
      const view = nodeViews.get(node.id);
      if (!view || node.x === undefined || node.y === undefined) continue;
      view.position.set(node.x, node.y);
      const label = view.getChildByLabel('label') as Text | null;
      if (label) {
        const emphasized =
          graphStore.selectedEntity()?.id === node.id || playerStore.currentTrack()?.id === node.id;
        label.visible =
          emphasized ||
          node.expanded ||
          (node.entityType === 'track'
            ? false
            : node.entityType === 'genre'
              ? zoom > 0.78 || node.radius >= 18
              : zoom > 0.72);
        const screenScale = Math.min(1.55, Math.max(0.68, 0.88 / zoom));
        label.scale.set(screenScale);
        label.alpha = Math.min(1, Math.max(0.5, zoom * 1.25));
      }
    }

  }

  function screenToWorld(clientX: number, clientY: number): { x: number; y: number } {
    if (!world || !host) return { x: 0, y: 0 };
    const rect = host.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    return {
      x: (x - world.position.x) / world.scale.x,
      y: (y - world.position.y) / world.scale.y,
    };
  }

  function findNodeAt(clientX: number, clientY: number): VisualNode | undefined {
    const point = screenToWorld(clientX, clientY);
    const nodes = graphStore.nodes();
    for (let index = nodes.length - 1; index >= 0; index -= 1) {
      const node = nodes[index];
      if (node.x === undefined || node.y === undefined) continue;
      const distance = Math.hypot(point.x - node.x, point.y - node.y);
      if (distance <= node.radius + 5 / (world?.scale.x ?? 1)) return node;
    }
    return undefined;
  }

  function updateHover(clientX: number, clientY: number): void {
    const node = findNodeAt(clientX, clientY);
    if (!node) {
      setHovered(null);
      if (host) host.style.cursor = 'grab';
      return;
    }
    const rect = host.getBoundingClientRect();
    const detail =
      node.entityType === 'genre'
        ? `${metricNumber(node, 'artistCount')} artistes · ${metricNumber(node, 'trackCount')} pistes`
        : node.entityType === 'artist'
          ? `${metricNumber(node, 'albumCount')} albums · ${metricNumber(node, 'trackCount')} pistes`
          : node.entityType === 'album'
            ? `${metricString(node, 'artistName') || 'Artiste inconnu'} · ${metricNumber(node, 'trackCount')} pistes`
            : `${metricString(node, 'artistName')} ${metricNumber(node, 'durationSeconds') ? `· ${Math.round(metricNumber(node, 'durationSeconds') / 60)} min` : ''}`;
    setHovered({
      x: clientX - rect.left + 14,
      y: clientY - rect.top + 12,
      title: node.label,
      subtitle: detail,
    });
    host.style.cursor = 'pointer';
  }

  async function setupPixi(): Promise<() => void> {
    const app = new Application();
    await app.init({
      resizeTo: host,
      backgroundAlpha: 0,
      antialias: true,
      resolution: Math.min(2, window.devicePixelRatio || 1),
      autoDensity: true,
      preference: 'webgl',
      autoStart: false,
    });
    pixiApp = app;
    // Pixi registers its interaction/GC services on a shared always-on ticker. The graph
    // uses DOM hit-testing and manual rendering instead, so that ticker is kept asleep
    // except for short bursts around actual rendering work.
    Ticker.system.stop();

    host.innerHTML = '';
    host.appendChild(app.canvas);
    app.canvas.className = 'graph-pixi-canvas';

    world = new Container();
    linkGraphics = new Graphics();
    nodeLayer = new Container();
    world.addChild(linkGraphics);
    world.addChild(nodeLayer);
    app.stage.addChild(world);

    const fitView = () => {
      if (!world) return;
      const visibleNodes = graphStore.nodes().filter(
        (node) => node.x !== undefined && node.y !== undefined,
      );
      if (visibleNodes.length === 0) {
        world.scale.set(0.62);
        world.position.set(host.clientWidth / 2, host.clientHeight / 2);
        queueRender();
        return;
      }
      const padding = 86;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const node of visibleNodes) {
        minX = Math.min(minX, (node.x ?? 0) - node.radius - 24);
        maxX = Math.max(maxX, (node.x ?? 0) + node.radius + 24);
        minY = Math.min(minY, (node.y ?? 0) - node.radius - 24);
        maxY = Math.max(maxY, (node.y ?? 0) + node.radius + 34);
      }

      // Large libraries produce a few weakly connected outliers. When fitting the initial
      // constellation, privilege the dense central percentile instead of letting those
      // outliers make every label microscopic. Users can still pan/zoom to the periphery.
      const exhaustiveBootstrap = graphStore.bootstrapExhaustive();
      if (!exhaustiveBootstrap && visibleNodes.length >= 20) {
        const xs = visibleNodes.map((node) => node.x ?? 0).sort((left, right) => left - right);
        const ys = visibleNodes.map((node) => node.y ?? 0).sort((left, right) => left - right);
        const percentileIndex = (ratio: number) => Math.floor(ratio * (visibleNodes.length - 1));
        minX = xs[percentileIndex(0.09)] - 58;
        maxX = xs[percentileIndex(0.91)] + 58;
        minY = ys[percentileIndex(0.09)] - 58;
        maxY = ys[percentileIndex(0.91)] + 68;
      }
      const graphWidth = Math.max(80, maxX - minX);
      const graphHeight = Math.max(80, maxY - minY);
      const availableWidth = Math.max(160, host.clientWidth - padding * 2);
      const availableHeight = Math.max(160, host.clientHeight - padding * 2);
      const zoom = Math.max(
        exhaustiveBootstrap ? EXHAUSTIVE_MIN_ZOOM : STANDARD_MIN_ZOOM,
        Math.min(1.18, Math.min(availableWidth / graphWidth, availableHeight / graphHeight)),
      );
      const centerX = (minX + maxX) / 2;
      const centerY = (minY + maxY) / 2;
      world.scale.set(zoom);
      world.position.set(
        host.clientWidth / 2 - centerX * zoom,
        host.clientHeight / 2 - centerY * zoom,
      );
      queueRender();
    };
    requestFitView = fitView;
    if (world) {
      world.scale.set(0.62);
      world.position.set(host.clientWidth / 2, host.clientHeight / 2);
      queueRender();
    }

    sceneReady = true;
    syncScene(
      graphStore.nodes(),
      graphStore.edges(),
      graphStore.selectedEntity()?.id,
      playerStore.currentTrack()?.id,
    );

    let drag: DragState | null = null;
    let suppressClick = false;

    const pointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      cameraAnimation = null;
      pendingAutoFit = false;
      const hit = findNodeAt(event.clientX, event.clientY);
      drag = {
        mode: hit ? 'node' : 'pan',
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
        moved: false,
        node: hit,
      };
      app.canvas.setPointerCapture(event.pointerId);
      if (hit) {
        hit.fx = hit.x;
        hit.fy = hit.y;
        simulation?.alphaTarget(0.18).restart();
      }
    };

    const pointerMove = (event: PointerEvent) => {
      if (!drag) {
        updateHover(event.clientX, event.clientY);
        return;
      }

      const dx = event.clientX - drag.lastX;
      const dy = event.clientY - drag.lastY;
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 4) {
        drag.moved = true;
        suppressClick = true;
      }

      if (drag.mode === 'pan' && world) {
        world.position.x += dx;
        world.position.y += dy;
        queueRender();
      } else if (drag.node) {
        const point = screenToWorld(event.clientX, event.clientY);
        drag.node.fx = point.x;
        drag.node.fy = point.y;
        simulation?.alphaTarget(0.16).restart();
      }

      drag.lastX = event.clientX;
      drag.lastY = event.clientY;
      setHovered(null);
    };

    const pointerUp = (event: PointerEvent) => {
      if (!drag || drag.pointerId !== event.pointerId) return;
      const active = drag;
      drag = null;
      app.canvas.releasePointerCapture(event.pointerId);
      if (active.node) {
        active.node.fx = null;
        active.node.fy = null;
        simulation?.alphaTarget(0);
      }
      if (!active.moved && active.node) {
        selectNode(active.node);
      }
      window.setTimeout(() => {
        suppressClick = false;
      }, 0);
    };

    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      if (!world) return;
      cameraAnimation = null;
      pendingAutoFit = false;
      const rect = host.getBoundingClientRect();
      const pointerX = event.clientX - rect.left;
      const pointerY = event.clientY - rect.top;
      const before = {
        x: (pointerX - world.position.x) / world.scale.x,
        y: (pointerY - world.position.y) / world.scale.y,
      };
      const factor = Math.exp(-event.deltaY * 0.0012);
      const minZoom = graphStore.bootstrapExhaustive() ? EXHAUSTIVE_MIN_ZOOM : STANDARD_MIN_ZOOM;
      const nextZoom = Math.max(minZoom, Math.min(4.5, world.scale.x * factor));
      world.scale.set(nextZoom);
      world.position.set(pointerX - before.x * nextZoom, pointerY - before.y * nextZoom);
      queueRender();
    };

    const doubleClick = (event: MouseEvent) => {
      if (suppressClick) return;
      const node = findNodeAt(event.clientX, event.clientY);
      if (!node) return;
      const ref = { type: node.entityType, id: node.id, label: node.label };
      if (node.expanded) {
        collapseEntity(node.id);
      } else {
        void expandEntity(ref).then((expanded) => {
          if (expanded) focusGraphNode(ref.id);
        });
      }
    };

    const leave = () => setHovered(null);
    const centerView = () => fitView();
    const focusNode = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      if (focusTimer !== null) window.clearTimeout(focusTimer);
      focusTimer = window.setTimeout(() => {
        focusTimer = null;
        const node = nodeByEntityId(id);
        if (!node || node.x === undefined || node.y === undefined || !world) return;
        const targetZoom = node.entityType === 'track' ? 1.5 : node.entityType === 'album' ? 1.05 : node.entityType === 'artist' ? 0.95 : 0.82;
        animateCamera({
          scale: targetZoom,
          x: host.clientWidth / 2 - node.x * targetZoom,
          y: host.clientHeight / 2 - node.y * targetZoom,
        });
      }, 280);
    };

    const resizeObserver = new ResizeObserver(() => queueRender());
    resizeObserver.observe(host);

    app.canvas.addEventListener('pointerdown', pointerDown);
    app.canvas.addEventListener('pointermove', pointerMove);
    app.canvas.addEventListener('pointerup', pointerUp);
    app.canvas.addEventListener('pointercancel', pointerUp);
    app.canvas.addEventListener('wheel', wheel, { passive: false });
    app.canvas.addEventListener('dblclick', doubleClick);
    app.canvas.addEventListener('pointerleave', leave);
    window.addEventListener('mc-center-graph', centerView);
    window.addEventListener('mc-focus-graph-node', focusNode);

    return () => {
      sceneReady = false;
      resizeObserver.disconnect();
      if (simulationIdleTimer !== null) {
        window.clearTimeout(simulationIdleTimer);
        simulationIdleTimer = null;
      }
      if (pixiSystemIdleTimer !== null) {
        window.clearTimeout(pixiSystemIdleTimer);
        pixiSystemIdleTimer = null;
      }
      Ticker.system.stop();
      requestFitView = null;
      if (renderFrame !== null) {
        window.cancelAnimationFrame(renderFrame);
        renderFrame = null;
      }
      pixiApp = null;
      app.canvas.removeEventListener('pointerdown', pointerDown);
      app.canvas.removeEventListener('pointermove', pointerMove);
      app.canvas.removeEventListener('pointerup', pointerUp);
      app.canvas.removeEventListener('pointercancel', pointerUp);
      app.canvas.removeEventListener('wheel', wheel);
      app.canvas.removeEventListener('dblclick', doubleClick);
      app.canvas.removeEventListener('pointerleave', leave);
      window.removeEventListener('mc-center-graph', centerView);
      window.removeEventListener('mc-focus-graph-node', focusNode);
      if (focusTimer !== null) window.clearTimeout(focusTimer);
      simulation?.stop();
      simulation = null;
      nodeViews.clear();
      world = null;
      linkGraphics = null;
      nodeLayer = null;
      app.destroy({ removeView: true }, { children: true });
    };
  }

  createEffect(
    () => graphStore.resetCounter(),
    (reset) => {
      if (reset > 0) pendingAutoFit = true;
    },
  );

  createEffect(
    () => ({
      nodes: graphStore.nodes(),
      edges: graphStore.edges(),
      reset: graphStore.resetCounter(),
      selected: graphStore.selectedEntity()?.id,
      playing: playerStore.currentTrack()?.id,
    }),
    (value) => {
      syncScene(value.nodes, value.edges, value.selected, value.playing);
    },
  );

  onSettled(() => {
    let dispose: (() => void) | null = null;
    let cancelled = false;
    setupPixi()
      .then((cleanup) => {
        if (cancelled) cleanup();
        else dispose = cleanup;
      })
      .catch((error: unknown) => {
        setRendererError(error instanceof Error ? error.message : 'Impossible d’initialiser le rendu graphique.');
      });
    return () => {
      cancelled = true;
      dispose?.();
    };
  });

  return (
    <div class="graph-stage">
      <div ref={(element) => { host = element; }} class="graph-canvas" aria-label="Graphe interactif de la bibliothèque" />
      <Show when={hovered()}>
        {(hover) => (
          <div class="graph-tooltip" style={{ left: `${hover().x}px`, top: `${hover().y}px` }}>
            <strong>{hover().title}</strong>
            <span>{hover().subtitle}</span>
          </div>
        )}
      </Show>
      <Show when={rendererError()}>
        {(message) => <div class="graph-render-error">{message()}</div>}
      </Show>
      <div class="graph-help">
        <span>clic : sélectionner</span>
        <span>double-clic : étendre / réduire</span>
        <span>glisser : déplacer</span>
      </div>
      <Show when={graphStore.graphLoading()}>
        <div class="graph-loading">
          <div class="spinner" />
          <span>Construction de la constellation…</span>
        </div>
      </Show>
    </div>
  );
}
