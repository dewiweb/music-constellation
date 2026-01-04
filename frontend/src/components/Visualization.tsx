import { Component, onMount, onCleanup, createEffect, createSignal, Show } from 'solid-js';
import * as PIXI from 'pixi.js';
import { forceSimulation, forceManyBody, forceLink, forceCenter, forceCollide, type Simulation } from 'd3-force';
import { quadtree } from 'd3-quadtree';
import { useGraphStore } from '../stores/graphStore';
import type { GraphNode, GraphLink } from '../lib/types';

// Performance constants
const TARGET_FPS = 30; // Limit to 30fps to reduce GPU load
const FRAME_TIME = 1000 / TARGET_FPS;
const SIMULATION_COOLDOWN = 3000; // Stop simulation after 3s of stability

export const Visualization: Component = () => {
  let containerRef: HTMLDivElement | undefined;
  let app: PIXI.Application | undefined;
  let simulation: Simulation<GraphNode, GraphLink> | undefined;
  let nodesContainer: PIXI.Container | undefined;
  let linksContainer: PIXI.Container | undefined;
  let linksGraphics: PIXI.Graphics | undefined;
  let isDragging = false;
  let draggedNode: GraphNode | null = null;
  
  // Performance tracking
  let lastFrameTime = 0;
  let needsRender = true;
  let simulationStableTime = 0;
  let animationFrameId: number | null = null;
  
  // Object pool for node graphics to prevent memory leaks
  const nodeGraphicsPool: PIXI.Graphics[] = [];
  const textPool: PIXI.Text[] = [];
  let activeNodeCount = 0;
  let activeTextCount = 0;

  const {
    nodes,
    links,
    viewport,
    setViewport,
    expandNode,
    setSelectedNode,
    setHoveredNode,
    addToQueue,
    replaceQueue,
    searchResults,
    searchQuery,
    nowPlayingPath,
    clearNowPlayingPath,
  } = useGraphStore();

  // Context menu state
  const [contextMenu, setContextMenu] = createSignal<{ x: number; y: number; node: GraphNode } | null>(null);
  
  // Tooltip state for hover info
  const [tooltip, setTooltip] = createSignal<{ x: number; y: number; node: GraphNode } | null>(null);

  onMount(() => {
    if (!containerRef) return;

    // Initialize PixiJS (v7 API) with optimized settings
    app = new PIXI.Application({
      width: containerRef.clientWidth,
      height: containerRef.clientHeight,
      backgroundColor: 0x111827,
      antialias: true,
      resolution: window.devicePixelRatio || 1,
      autoDensity: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false, // Reduces GPU ReadPixels stalls
    });

    containerRef.appendChild(app.view as HTMLCanvasElement);

    // Handle WebGL context lost/restored (prevents permanent freeze)
    const canvas = app.view as HTMLCanvasElement;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      console.warn('WebGL context lost - pausing render');
      if (simulation) simulation.stop();
    });
    canvas.addEventListener('webglcontextrestored', () => {
      console.log('WebGL context restored - resuming');
      needsRender = true;
      if (simulation) simulation.alpha(0.1).restart();
    });

    // Create containers for links and nodes (links behind nodes)
    linksContainer = new PIXI.Container();
    nodesContainer = new PIXI.Container();
    app.stage.addChild(linksContainer);
    app.stage.addChild(nodesContainer);
    
    // Create persistent graphics for links (reused every frame)
    linksGraphics = new PIXI.Graphics();
    linksContainer.addChild(linksGraphics);

    // Enable interactivity
    app.stage.eventMode = 'static';
    app.stage.hitArea = app.screen;

    // Pan and zoom
    setupPanZoom();

    // Initialize simulation
    initSimulation();

    // Handle window resize
    window.addEventListener('resize', handleResize);
    
    // Trigger initial resize after a short delay to ensure container has proper dimensions
    setTimeout(() => {
      handleResize();
      // Also reset viewport to center
      if (app) {
        setViewport(prev => ({
          ...prev,
          width: app!.screen.width,
          height: app!.screen.height,
        }));
      }
    }, 100);
  });

  onCleanup(() => {
    // Cancel animation frame
    if (animationFrameId) {
      cancelAnimationFrame(animationFrameId);
      animationFrameId = null;
    }
    
    if (simulation) simulation.stop();
    
    // Destroy pooled objects to prevent memory leaks
    for (const g of nodeGraphicsPool) {
      g.destroy(true);
    }
    for (const t of textPool) {
      t.destroy(true);
    }
    nodeGraphicsPool.length = 0;
    textPool.length = 0;
    
    if (linksGraphics) linksGraphics.destroy(true);
    if (app) app.destroy(true);
    window.removeEventListener('resize', handleResize);
  });

  // Watch for node/link changes
  createEffect(() => {
    const nodeList = nodes();
    const linkList = links();
    if (nodeList.length > 0) {
      updateSimulation(nodeList, linkList);
    }
  });

  // Watch for search/highlight changes to update rendering
  createEffect(() => {
    searchResults(); // Track dependency
    searchQuery();   // Track dependency
    nowPlayingPath(); // Track dependency
    needsRender = true;
    // Force immediate render when highlight changes
    if (app) {
      renderFrame();
    }
  });

  function initSimulation() {
    simulation = forceSimulation<GraphNode, GraphLink>([])
      .force('charge', forceManyBody<GraphNode>()
        .strength((d) => (d.type === 'genre' ? -800 : d.type === 'artist' ? -200 : -50)) // Stronger repulsion
        .distanceMax(600) // Larger influence range
      )
      .force('link', forceLink<GraphNode, GraphLink>([]).id((d) => d.id).distance(120).strength(0.05)) // Longer links, weaker pull
      .force('center', forceCenter(app!.screen.width / 2, app!.screen.height / 2).strength(0.005)) // Very weak center
      .force('collision', forceCollide<GraphNode>().radius((d) => (d.radius || 10) + 8).iterations(2)) // Larger collision buffer
      .alphaDecay(0.05) // Slower decay for better spreading
      .velocityDecay(0.4) // Less friction
      .on('tick', throttledRender)
      .on('end', () => {
        simulationStableTime = Date.now();
        needsRender = false;
      });
    
    // Start the render loop
    startRenderLoop();
  }

  // Throttled render - only render at TARGET_FPS
  function throttledRender() {
    needsRender = true;
  }

  // Main render loop with frame limiting
  function startRenderLoop() {
    const loop = (currentTime: number) => {
      animationFrameId = requestAnimationFrame(loop);
      
      // Frame rate limiting
      const deltaTime = currentTime - lastFrameTime;
      if (deltaTime < FRAME_TIME) return;
      lastFrameTime = currentTime;
      
      // Only render if needed
      if (needsRender || isDragging) {
        renderFrame();
        
        // Auto-stop simulation after cooldown
        if (!isDragging && simulation && simulation.alpha() < 0.01) {
          const timeSinceStable = Date.now() - simulationStableTime;
          if (timeSinceStable > SIMULATION_COOLDOWN) {
            simulation.stop();
          }
        }
      }
    };
    
    animationFrameId = requestAnimationFrame(loop);
  }

  function updateSimulation(nodeList: GraphNode[], linkList: GraphLink[]) {
    if (!simulation) return;

    // Update simulation nodes
    simulation.nodes(nodeList);

    // Update link force
    const linkForce = simulation.force('link') as ReturnType<typeof forceLink<GraphNode, GraphLink>>;
    if (linkForce) {
      linkForce.links(linkList);
    }

    // Restart simulation with lower alpha for smoother updates
    needsRender = true;
    simulationStableTime = Date.now() + 10000; // Reset cooldown
    simulation.alpha(0.3).restart();
  }

  // Helper: Get or create node graphics from pool
  function getNodeGraphics(): PIXI.Graphics {
    if (activeNodeCount < nodeGraphicsPool.length) {
      const g = nodeGraphicsPool[activeNodeCount];
      g.visible = true;
      activeNodeCount++;
      return g;
    }
    const g = new PIXI.Graphics();
    nodeGraphicsPool.push(g);
    activeNodeCount++;
    return g;
  }

  // Helper: Get or create text from pool
  function getText(): PIXI.Text {
    if (activeTextCount < textPool.length) {
      const t = textPool[activeTextCount];
      t.visible = true;
      activeTextCount++;
      return t;
    }
    const t = new PIXI.Text('', { fontSize: 12, fill: 0xffffff, fontFamily: 'Inter, sans-serif' });
    textPool.push(t);
    activeTextCount++;
    return t;
  }

  function renderFrame() {
    if (!app || !nodesContainer || !linksContainer || !linksGraphics) return;

    const nodeList = nodes();
    const linkList = links();
    const vp = viewport();

    // Reset pool counters - hide unused objects instead of destroying
    for (let i = 0; i < activeNodeCount; i++) {
      nodeGraphicsPool[i].visible = false;
      nodeGraphicsPool[i].removeAllListeners();
    }
    for (let i = 0; i < activeTextCount; i++) {
      textPool[i].visible = false;
    }
    activeNodeCount = 0;
    activeTextCount = 0;

    // Clear links graphics (reuse same object)
    linksGraphics.clear();
    linksGraphics.lineStyle(1, 0x4b5563, 0.6);

    // Get visible bounds for culling
    const visibleBounds = {
      left: -vp.x / vp.scale - 100,
      right: (-vp.x + app.screen.width) / vp.scale + 100,
      top: -vp.y / vp.scale - 100,
      bottom: (-vp.y + app.screen.height) / vp.scale + 100,
    };

    // Build quadtree for efficient visibility culling
    const tree = quadtree<GraphNode>()
      .x((d) => d.x || 0)
      .y((d) => d.y || 0)
      .addAll(nodeList);

    // Find visible nodes
    const visibleNodes: GraphNode[] = [];
    tree.visit((node, x0, y0, x1, y1) => {
      if (x1 < visibleBounds.left || x0 > visibleBounds.right ||
          y1 < visibleBounds.top || y0 > visibleBounds.bottom) {
        return true; // Skip this branch
      }
      if (!node.length && node.data) {
        visibleNodes.push(node.data);
      }
      return false;
    });

    // Create node ID set for link filtering
    const visibleNodeIds = new Set(visibleNodes.map((n) => n.id));

    // Draw links (only between visible nodes)
    for (const link of linkList) {
      const sourceId = typeof link.source === 'string' ? link.source : link.source.id;
      const targetId = typeof link.target === 'string' ? link.target : link.target.id;

      if (!visibleNodeIds.has(sourceId) && !visibleNodeIds.has(targetId)) continue;

      const source = typeof link.source === 'string' 
        ? nodeList.find((n) => n.id === link.source) 
        : link.source;
      const target = typeof link.target === 'string' 
        ? nodeList.find((n) => n.id === link.target) 
        : link.target;

      if (!source || !target || source.x === undefined || target.x === undefined) continue;
      if (source.y === undefined || target.y === undefined) continue;

      linksGraphics.moveTo(source.x * vp.scale + vp.x, source.y * vp.scale + vp.y);
      linksGraphics.lineTo(target.x * vp.scale + vp.x, target.y * vp.scale + vp.y);
    }

    // Get search result IDs for highlighting
    const searchResultIds = new Set(searchResults().map(r => r.id));
    const isSearching = searchQuery().length > 0;
    
    // Get now playing path for highlighting
    const playingPath = nowPlayingPath();

    // Sort visible nodes by size (largest first) so important nodes get labels first
    visibleNodes.sort((a, b) => (b.radius || 10) - (a.radius || 10));

    // Draw nodes using object pool
    for (const node of visibleNodes) {
      if (node.x === undefined || node.y === undefined) continue;

      const x = node.x * vp.scale + vp.x;
      const y = node.y * vp.scale + vp.y;
      const radius = (node.radius || 10) * vp.scale;

      // Skip if too small
      if (radius < 2) continue;

      // Check if this node matches search or now playing path
      const isMatch = searchResultIds.has(node.id);
      const isNowPlaying = playingPath.has(node.id);
      const hasPlayingPath = playingPath.size > 0;
      const shouldDim = (isSearching && !isMatch) || (hasPlayingPath && !isNowPlaying);

      // Get graphics from pool (reuses existing objects)
      const nodeGraphics = getNodeGraphics();
      nodeGraphics.clear();
      
      // Highlight nodes based on state
      if (isNowPlaying && hasPlayingPath) {
        // Now playing path - bright cyan glow, larger
        nodeGraphics.lineStyle(6, 0x00ffff, 1);
        nodeGraphics.beginFill(0x00ffff, 0.3);
        nodeGraphics.drawCircle(0, 0, radius * 1.4);
        nodeGraphics.endFill();
        nodeGraphics.beginFill(node.color || 0x888888);
        nodeGraphics.drawCircle(0, 0, radius * 1.2);
        nodeGraphics.endFill();
      } else if (isMatch && isSearching) {
        // Search match - yellow glow
        nodeGraphics.lineStyle(4, 0xffff00, 0.8);
        nodeGraphics.beginFill(node.color || 0x888888);
        nodeGraphics.drawCircle(0, 0, radius * 1.1);
        nodeGraphics.endFill();
      } else {
        // Dim significantly when playing path is active
        const dimLevel = hasPlayingPath ? 0.15 : (shouldDim ? 0.3 : 1);
        nodeGraphics.lineStyle(2, 0xffffff, hasPlayingPath ? 0.05 : (shouldDim ? 0.1 : 0.3));
        nodeGraphics.beginFill(node.color || 0x888888, dimLevel);
        nodeGraphics.drawCircle(0, 0, radius);
        nodeGraphics.endFill();
      }

      nodeGraphics.position.set(x, y);
      nodeGraphics.scale.set(1);
      nodeGraphics.eventMode = 'static';
      nodeGraphics.cursor = 'pointer';

      // Store node reference
      (nodeGraphics as any).nodeData = node;

      // Event handlers (re-attach since we removed them)
      nodeGraphics.on('pointerdown', (e: PIXI.FederatedPointerEvent) => {
        isDragging = true;
        draggedNode = node;
        node.fx = node.x;
        node.fy = node.y;
        e.stopPropagation();
      });

      nodeGraphics.on('pointerover', (e: PIXI.FederatedPointerEvent) => {
        setHoveredNode(node);
        setTooltip({ x: e.global.x + 15, y: e.global.y + 15, node });
        nodeGraphics.scale.set(1.1);
      });

      nodeGraphics.on('pointermove', (e: PIXI.FederatedPointerEvent) => {
        if (tooltip()) {
          setTooltip({ x: e.global.x + 15, y: e.global.y + 15, node });
        }
      });

      nodeGraphics.on('pointerout', () => {
        setHoveredNode(null);
        setTooltip(null);
        nodeGraphics.scale.set(1);
      });

      nodeGraphics.on('click', () => {
        if (!isDragging) {
          setSelectedNode(node);
          setContextMenu(null); // Close context menu on click
          if (node.type === 'genre' || node.type === 'subgenre' || node.type === 'artist') {
            expandNode(node.id);
          }
        }
      });

      nodeGraphics.on('rightclick', (e: PIXI.FederatedPointerEvent) => {
        e.preventDefault?.();
        setContextMenu({ x: e.global.x, y: e.global.y, node });
      });

      // Add to container if not already there
      if (!nodeGraphics.parent) {
        nodesContainer.addChild(nodeGraphics);
      }

      // Add label for nodes - show labels based on node type and zoom level
      // Limit total labels for performance with large graphs
      const maxLabels = 200;
      const showLabel = activeTextCount < maxLabels && (
        (node.type === 'genre' || node.type === 'subgenre') && radius > 10 ||
        (node.type === 'artist') && vp.scale > 0.8 && radius > 6 ||
        (node.type === 'album') && vp.scale > 1.2 && radius > 5
      );
      
      if (showLabel && vp.scale > 0.4) {
        const label = getText();
        const maxLen = node.type === 'album' ? 10 : 12;
        const labelText = node.name.length > maxLen ? node.name.slice(0, maxLen) + '…' : node.name;
        label.text = labelText;
        label.style.fontSize = Math.max(8, 10 * vp.scale);
        label.anchor.set(0.5, 0);
        label.position.set(x, y + radius + 2);
        
        if (!label.parent) {
          nodesContainer.addChild(label);
        }
      }
    }
  }

  function setupPanZoom() {
    if (!app) return;

    let isPanning = false;
    let panStart = { x: 0, y: 0 };

    app.stage.on('pointerdown', (e: PIXI.FederatedPointerEvent) => {
      if (isDragging) return;
      isPanning = true;
      panStart = { x: e.global.x, y: e.global.y };
    });

    app.stage.on('pointermove', (e: PIXI.FederatedPointerEvent) => {
      if (isDragging && draggedNode) {
        const vp = viewport();
        draggedNode.fx = (e.global.x - vp.x) / vp.scale;
        draggedNode.fy = (e.global.y - vp.y) / vp.scale;
        needsRender = true;
        simulation?.alpha(0.3).restart();
      } else if (isPanning) {
        const dx = e.global.x - panStart.x;
        const dy = e.global.y - panStart.y;
        setViewport((prev) => ({ ...prev, x: prev.x + dx, y: prev.y + dy }));
        panStart = { x: e.global.x, y: e.global.y };
        needsRender = true; // Trigger render on pan
      }
    });

    app.stage.on('pointerup', () => {
      isPanning = false;
      if (draggedNode) {
        draggedNode.fx = null;
        draggedNode.fy = null;
        draggedNode = null;
      }
      isDragging = false;
    });

    app.stage.on('wheel', (e: WheelEvent) => {
      e.preventDefault();
      const scaleFactor = e.deltaY > 0 ? 0.9 : 1.1;
      const vp = viewport();
      const newScale = Math.max(0.1, Math.min(4, vp.scale * scaleFactor));

      // Zoom toward mouse position - get position relative to canvas
      const rect = (app!.view as HTMLCanvasElement).getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;
      
      // Calculate new viewport position to keep mouse point fixed
      const worldX = (mouseX - vp.x) / vp.scale;
      const worldY = (mouseY - vp.y) / vp.scale;
      const newX = mouseX - worldX * newScale;
      const newY = mouseY - worldY * newScale;

      setViewport({ ...vp, x: newX, y: newY, scale: newScale });
      needsRender = true;
    });
  }

  function handleResize() {
    if (!app || !containerRef) return;
    app.renderer.resize(containerRef.clientWidth, containerRef.clientHeight);
  }

  const handleAddToQueue = async () => {
    const menu = contextMenu();
    if (menu) {
      await addToQueue(menu.node.id);
      setContextMenu(null);
    }
  };

  const handleReplaceQueue = async () => {
    const menu = contextMenu();
    if (menu) {
      await replaceQueue(menu.node.id);
      setContextMenu(null);
    }
  };

  return (
    <>
      <div
        ref={containerRef}
        class="w-full h-full absolute inset-0"
        onClick={() => {
          setContextMenu(null);
          clearNowPlayingPath(); // Clear highlight on background click
        }}
        onContextMenu={(e) => e.preventDefault()}
      />
      
      {/* Context Menu */}
      <Show when={contextMenu()}>
        {(menu) => (
          <div
            class="fixed bg-gray-800 rounded-lg shadow-xl border border-gray-700 py-1 z-50 min-w-[180px]"
            style={{ left: `${menu().x}px`, top: `${menu().y}px` }}
          >
            <div class="px-3 py-2 border-b border-gray-700">
              <div class="text-sm font-medium text-white truncate">{menu().node.name}</div>
              <div class="text-xs text-gray-400 capitalize">{menu().node.type}</div>
            </div>
            <button
              class="w-full px-3 py-2 text-left text-sm text-gray-300 hover:bg-gray-700 hover:text-white flex items-center gap-2"
              onClick={handleReplaceQueue}
            >
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              Écouter
            </button>
            <button
              class="w-full px-3 py-2 text-left text-sm text-gray-300 hover:bg-gray-700 hover:text-white flex items-center gap-2"
              onClick={handleAddToQueue}
            >
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
              </svg>
              Ajouter à la file
            </button>
            <Show when={menu().node.type === 'genre' || menu().node.type === 'artist'}>
              <button
                class="w-full px-3 py-2 text-left text-sm text-gray-300 hover:bg-gray-700 hover:text-white flex items-center gap-2"
                onClick={() => {
                  expandNode(menu().node.id);
                  setContextMenu(null);
                }}
              >
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
                </svg>
                Déployer
              </button>
            </Show>
          </div>
        )}
      </Show>

      {/* Tooltip on hover */}
      <Show when={tooltip()}>
        {(tip) => (
          <div
            class="fixed bg-gray-900/95 rounded-lg shadow-xl border border-gray-600 px-3 py-2 z-40 pointer-events-none max-w-[250px]"
            style={{ left: `${tip().x}px`, top: `${tip().y}px` }}
          >
            <div class="text-sm font-semibold text-white truncate">{tip().node.name}</div>
            <div class="flex items-center gap-2 mt-1">
              <span
                class="w-2 h-2 rounded-full"
                style={{
                  'background-color':
                    tip().node.type === 'genre' || tip().node.type === 'subgenre'
                      ? '#4CAF50'
                      : tip().node.type === 'artist'
                      ? '#2196F3'
                      : tip().node.type === 'album'
                      ? '#9C27B0'
                      : '#FF9800',
                }}
              />
              <span class="text-xs text-gray-400 capitalize">{tip().node.type}</span>
            </div>
            <Show when={tip().node.artistCount}>
              <div class="text-xs text-gray-300 mt-1">{tip().node.artistCount} artistes</div>
            </Show>
            <Show when={tip().node.albumCount}>
              <div class="text-xs text-gray-300 mt-1">{tip().node.albumCount} albums</div>
            </Show>
            <Show when={tip().node.trackCount}>
              <div class="text-xs text-gray-300 mt-1">{tip().node.trackCount} pistes</div>
            </Show>
            <Show when={tip().node.type === 'artist' && (tip().node.parentIds?.length ?? 0) > 0}>
              <div class="text-xs text-gray-400 mt-2 border-t border-gray-700 pt-1">
                <span class="text-gray-500">Genres:</span>{' '}
                {(tip().node.parentIds ?? []).map(id => {
                  const genre = nodes().find(n => n.id === id);
                  return genre?.name;
                }).filter(Boolean).join(', ')}
              </div>
            </Show>
          </div>
        )}
      </Show>
    </>
  );
};
