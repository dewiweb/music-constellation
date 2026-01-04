/**
 * Graph state store using Solid.js signals
 */
import { createSignal, createRoot, createEffect, batch } from 'solid-js';
import type { GraphNode, GraphLink, Viewport, Track, Album } from '../lib/types';
import { api } from '../lib/api';

// Create all signals inside a root to prevent disposal warnings
const store = createRoot(() => {
  // State signals
  const [nodes, setNodes] = createSignal<GraphNode[]>([]);
  const [links, setLinks] = createSignal<GraphLink[]>([]);
  const [selectedNode, setSelectedNode] = createSignal<GraphNode | null>(null);
  const [hoveredNode, setHoveredNode] = createSignal<GraphNode | null>(null);
  const [expandedNodes, setExpandedNodes] = createSignal<Set<string>>(new Set());
  const [isLoading, setIsLoading] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  // Viewport state
  const [viewport, setViewport] = createSignal<Viewport>({
    x: 0,
    y: 0,
    width: window.innerWidth,
    height: window.innerHeight,
    scale: 1,
  });

  // Search state
  const [searchQuery, setSearchQuery] = createSignal('');
  const [searchResults, setSearchResults] = createSignal<GraphNode[]>([]);

  // Audio player state
  const [currentTrack, setCurrentTrack] = createSignal<Track | null>(null);
  const [playlist, setPlaylist] = createSignal<Track[]>([]);
  const [isPlaying, setIsPlaying] = createSignal(false);

  // Node lookup map for O(1) access
  const nodeMap = new Map<string, GraphNode>();

  function rebuildNodeMap(nodeList: GraphNode[]) {
    nodeMap.clear();
    for (const node of nodeList) {
      nodeMap.set(node.id, node);
    }
  }

  // Now playing path - nodes that form the ancestry of the current track
  const [nowPlayingPath, setNowPlayingPath] = createSignal<Set<string>>(new Set());
  // Track if now playing highlighting is active (user toggled it on)
  const [nowPlayingActive, setNowPlayingActive] = createSignal(false);

  return {
    nodes, setNodes,
    links, setLinks,
    selectedNode, setSelectedNode,
    hoveredNode, setHoveredNode,
    expandedNodes, setExpandedNodes,
    isLoading, setIsLoading,
    error, setError,
    viewport, setViewport,
    nowPlayingActive, setNowPlayingActive,
    searchQuery, setSearchQuery,
    searchResults, setSearchResults,
    currentTrack, setCurrentTrack,
    playlist, setPlaylist,
    isPlaying, setIsPlaying,
    nowPlayingPath, setNowPlayingPath,
    nodeMap,
    rebuildNodeMap,
  };
});

// Destructure for easier access
const {
  nodes, setNodes,
  links, setLinks,
  selectedNode, setSelectedNode,
  hoveredNode, setHoveredNode,
  expandedNodes, setExpandedNodes,
  isLoading, setIsLoading,
  error, setError,
  viewport, setViewport,
  nowPlayingActive, setNowPlayingActive,
  searchQuery, setSearchQuery,
  searchResults, setSearchResults,
  currentTrack, setCurrentTrack,
  playlist, setPlaylist,
  isPlaying, setIsPlaying,
  nowPlayingPath, setNowPlayingPath,
  nodeMap,
  rebuildNodeMap,
} = store;

// Track ID for effect to detect changes
let lastTrackedTrackId: string | null = null;

// Effect to auto-update now playing path when track changes
createEffect(() => {
  const track = currentTrack();
  const isActive = nowPlayingActive();
  
  if (isActive && track && track.id !== lastTrackedTrackId) {
    lastTrackedTrackId = track.id;
    // Delay to avoid blocking
    setTimeout(() => updateNowPlayingPath(), 50);
  } else if (!track) {
    lastTrackedTrackId = null;
  }
});

// Internal function to update path without toggling active state
async function updateNowPlayingPath(): Promise<void> {
  const track = currentTrack();
  if (!track || !track.artist) return;
  
  try {
    const pathIds = new Set<string>();
    const artistId = track.artistId || `artist_${track.artist.toLowerCase().replace(/\s+/g, '_')}`;
    let artistNode = nodeMap.get(artistId);
    
    if (!artistNode) {
      const tempArtist: GraphNode = {
        id: artistId,
        name: track.artist,
        type: 'artist',
        color: getNodeColor({ type: 'artist' }),
        notInGraph: true,
      };
      await addArtistToGraph(tempArtist);
      artistNode = nodeMap.get(artistId);
    }
    
    if (artistNode) {
      pathIds.add(artistId);
      if (artistNode.parentIds) {
        for (const genreId of artistNode.parentIds) {
          pathIds.add(genreId);
        }
      }
      
      // Expand artist to show albums if not already expanded
      const expanded = expandedNodes();
      if (!expanded.has(artistId)) {
        await expandNode(artistId);
      }
      
      // Find album node
      const albumId = track.albumId || `album_${track.album?.toLowerCase().replace(/\s+/g, '_')}`;
      let albumNode = nodeMap.get(albumId);
      
      // Try alternative ID format
      if (!albumNode && track.album) {
        const altAlbumId = `album_${track.album.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
        albumNode = nodeMap.get(altAlbumId);
        if (albumNode) {
          pathIds.add(altAlbumId);
        }
      }
      
      if (albumNode) {
        pathIds.add(albumId);
      }
    }
    
    setNowPlayingPath(pathIds);
  } catch {
    // Silently fail
  }
}

/**
 * Load initial graph data
 */
async function loadGraph(): Promise<void> {
  setIsLoading(true);
  setError(null);

  try {
    const data = await api.graph.getHierarchy();
    
    // Get viewport dimensions for initial positioning
    const vp = viewport();
    const centerX = vp.width / 2;
    const centerY = vp.height / 2;
    
    batch(() => {
      setNodes(data.nodes.map((node) => ({
        ...node,
        // Spread nodes in a circle around center for d3-force to work with
        x: centerX + (Math.random() - 0.5) * Math.min(vp.width, 800),
        y: centerY + (Math.random() - 0.5) * Math.min(vp.height, 600),
        expanded: false,
        hidden: false,
        radius: getNodeRadius(node),
        color: getNodeColor(node),
      })));
      setLinks(data.links);
    });
  } catch (err) {
    setError(err instanceof Error ? err.message : 'Failed to load graph');
  } finally {
    setIsLoading(false);
  }
}

/**
 * Expand a genre/artist node to show children
 */
async function expandNode(nodeId: string): Promise<void> {
  const node = nodeMap.get(nodeId);
  if (!node) return;

  const expanded = expandedNodes();
  if (expanded.has(nodeId)) {
    // Collapse
    collapseNode(nodeId);
    return;
  }

  setIsLoading(true);

  try {
    if (node.type === 'genre' || node.type === 'subgenre') {
      const { data: artists } = await api.genres.getArtists(node.name, 10000);
      
      // Check which artists already exist in the graph
      const existingNodeIds = new Set(nodes().map(n => n.id));
      const newNodes: GraphNode[] = [];
      const newLinks: GraphLink[] = [];

      // Get all existing genre nodes to link artists to all their genres
      const existingGenreNodes = nodes().filter(n => n.type === 'genre' || n.type === 'subgenre');
      const genreNodeIds = new Set(existingGenreNodes.map(n => n.id));

      for (const artist of artists) {
        if (existingNodeIds.has(artist.id)) {
          // Artist already exists - just add a link to it and update parentIds
          const existingNode = nodeMap.get(artist.id);
          if (existingNode && !existingNode.parentIds?.includes(nodeId)) {
            existingNode.parentIds = [...(existingNode.parentIds || []), nodeId];
          }
        } else {
          // New artist - create node with all genre parentIds
          const artistGenreIds = (artist.genreIds || []).filter(gid => genreNodeIds.has(gid));
          if (!artistGenreIds.includes(nodeId)) {
            artistGenreIds.push(nodeId);
          }
          
          newNodes.push({
            id: artist.id,
            name: artist.name,
            type: 'artist' as const,
            trackCount: artist.trackCount,
            albumCount: artist.albumCount,
            parentIds: artistGenreIds,
            x: node.x! + (Math.random() - 0.5) * 100,
            y: node.y! + (Math.random() - 0.5) * 100,
            expanded: false,
            hidden: false,
            radius: getNodeRadius({ type: 'artist', albumCount: artist.albumCount }),
            color: getNodeColor({ type: 'artist' }),
          });
          
          // Create links to ALL existing genre nodes this artist belongs to
          for (const genreId of artistGenreIds) {
            if (genreId !== nodeId) { // Will add current genre link below
              newLinks.push({
                source: genreId,
                target: artist.id,
                type: 'genre-artist' as const,
              });
            }
          }
        }
        
        // Always add the link to the expanded genre
        newLinks.push({
          source: nodeId,
          target: artist.id,
          type: 'genre-artist' as const,
        });
      }

      batch(() => {
        if (newNodes.length > 0) {
          setNodes(prev => [...prev, ...newNodes]);
        }
        // Filter out duplicate links
        setLinks(prev => {
          const existingLinkKeys = new Set(prev.map(l => {
            const srcId = typeof l.source === 'string' ? l.source : l.source.id;
            const tgtId = typeof l.target === 'string' ? l.target : l.target.id;
            return `${srcId}-${tgtId}`;
          }));
          const uniqueNewLinks = newLinks.filter(l => !existingLinkKeys.has(`${l.source}-${l.target}`));
          return [...prev, ...uniqueNewLinks];
        });
        setExpandedNodes(prev => new Set([...prev, nodeId]));
      });
      

    } else if (node.type === 'artist') {
      const { data: albums } = await api.artists.getAlbums(node.name, 10000);

      // Check which albums already exist
      const existingNodeIds = new Set(nodes().map(n => n.id));
      const newNodes: GraphNode[] = [];
      const newLinks: GraphLink[] = [];

      for (const album of albums) {
        if (!existingNodeIds.has(album.id)) {
          newNodes.push({
            id: album.id,
            name: album.title,
            type: 'album' as const,
            trackCount: album.trackCount,
            year: album.year,
            parentIds: [nodeId],
            x: node.x! + (Math.random() - 0.5) * 50,
            y: node.y! + (Math.random() - 0.5) * 50,
            expanded: false,
            hidden: false,
            radius: getNodeRadius({ type: 'album', trackCount: album.trackCount }),
            color: getNodeColor({ type: 'album' }),
          });
        }
        
        newLinks.push({
          source: nodeId,
          target: album.id,
          type: 'artist-album' as const,
        });
      }

      batch(() => {
        if (newNodes.length > 0) {
          setNodes(prev => [...prev, ...newNodes]);
        }
        setLinks(prev => {
          const existingLinkKeys = new Set(prev.map(l => {
            const srcId = typeof l.source === 'string' ? l.source : l.source.id;
            const tgtId = typeof l.target === 'string' ? l.target : l.target.id;
            return `${srcId}-${tgtId}`;
          }));
          const uniqueNewLinks = newLinks.filter(l => !existingLinkKeys.has(`${l.source}-${l.target}`));
          return [...prev, ...uniqueNewLinks];
        });
        setExpandedNodes(prev => new Set([...prev, nodeId]));
      });
      
    }
  } catch (err) {
    setError(err instanceof Error ? err.message : 'Failed to expand node');
  } finally {
    setIsLoading(false);
  }
}

/**
 * Collapse a node and remove its children
 */
function collapseNode(nodeId: string): void {
  const childIds = new Set<string>();
  
  // Find all descendant nodes
  function findDescendants(id: string) {
    for (const node of nodes()) {
      if (node.parentIds?.includes(id)) {
        childIds.add(node.id);
        findDescendants(node.id);
      }
    }
  }
  
  findDescendants(nodeId);

  batch(() => {
    setNodes(prev => prev.filter(n => !childIds.has(n.id)));
    setLinks(prev => prev.filter(l => {
      const sourceId = typeof l.source === 'string' ? l.source : l.source.id;
      const targetId = typeof l.target === 'string' ? l.target : l.target.id;
      return !childIds.has(sourceId) && !childIds.has(targetId);
    }));
    setExpandedNodes(prev => {
      const next = new Set(prev);
      next.delete(nodeId);
      childIds.forEach(id => next.delete(id));
      return next;
    });
  });
  
}

/**
 * Get node radius based on POTENTIAL children count from database
 * Larger radius = more potential children (artistCount, albumCount, trackCount)
 */
function getNodeRadius(node: Partial<GraphNode>): number {
  switch (node.type) {
    case 'genre':
    case 'subgenre': {
      // artistCount = number of artists in this genre
      const count = Math.max(1, node.artistCount || 1);
      return Math.max(12, Math.min(45, 12 + Math.sqrt(count) * 3));
    }
    case 'artist': {
      // albumCount = number of albums by this artist
      const count = Math.max(1, node.albumCount || 1);
      return Math.max(8, Math.min(25, 8 + Math.sqrt(count) * 2));
    }
    case 'album': {
      // trackCount = number of tracks in this album
      const count = Math.max(1, node.trackCount || 1);
      return Math.max(5, Math.min(15, 5 + Math.sqrt(count)));
    }
    default:
      return 4;
  }
}

/**
 * Get node color based on type
 */
function getNodeColor(node: Partial<GraphNode>): number {
  switch (node.type) {
    case 'genre':
    case 'subgenre':
      return 0x4CAF50;
    case 'artist':
      return 0x2196F3;
    case 'album':
      return 0x9C27B0;
    case 'track':
      return 0xFF9800;
    default:
      return 0x888888;
  }
}

/**
 * Search visible nodes by name
 */
function searchVisibleNodes(query: string): GraphNode[] {
  if (!query.trim()) return [];
  
  const lowerQuery = query.toLowerCase();
  return nodes().filter(node => 
    node.name.toLowerCase().includes(lowerQuery)
  ).slice(0, 20);
}

/**
 * Search all artists via API (not just visible)
 */
async function searchAllArtists(query: string): Promise<GraphNode[]> {
  if (!query.trim() || query.length < 2) return [];
  
  try {
    const artists = await api.artists.search(query, 20);
    return artists.map(artist => ({
      id: artist.id,
      name: artist.name,
      type: 'artist' as const,
      trackCount: artist.trackCount,
      albumCount: artist.albumCount,
      parentIds: [],
      expanded: false,
      hidden: false,
      radius: getNodeRadius({ type: 'artist', albumCount: artist.albumCount }),
      color: getNodeColor({ type: 'artist' }),
      // Mark as not in graph yet
      notInGraph: true,
    } as GraphNode & { notInGraph?: boolean }));
  } catch {
    return [];
  }
}

/**
 * Combined search - visible nodes + API artists
 */
let searchDebounceTimer: ReturnType<typeof setTimeout> | null = null;

async function performSearch(query: string): Promise<void> {
  // Immediate: search visible nodes
  const visibleResults = searchVisibleNodes(query);
  setSearchResults(visibleResults);
  
  // Debounced: search API for all artists
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer);
  }
  
  if (query.length >= 2) {
    searchDebounceTimer = setTimeout(async () => {
      const apiResults = await searchAllArtists(query);
      
      // Merge results: visible nodes first, then API results not already in graph
      const existingIds = new Set(nodes().map(n => n.id));
      const newApiResults = apiResults.filter(r => !existingIds.has(r.id));
      
      // Combine and dedupe
      const combined = [...visibleResults, ...newApiResults];
      setSearchResults(combined.slice(0, 30));
    }, 300);
  }
}

// Watch search query - wrapped in createRoot to prevent disposal warning
createRoot(() => {
  createEffect(() => {
    performSearch(searchQuery());
  });
  createEffect(() => {
    rebuildNodeMap(nodes());
  });
});

/**
 * Add an artist from search results to the graph with links to their genres
 */
async function addArtistToGraph(artist: GraphNode): Promise<void> {
  const existingIds = new Set(nodes().map(n => n.id));
  if (existingIds.has(artist.id)) {
    // Already exists - just focus on it
    focusNode(artist.id);
    return;
  }
  
  setIsLoading(true);
  
  try {
    // Fetch artist details with genres from API
    const artistDetails = await api.artists.get(artist.name);
    
    // Find matching genre nodes in the graph
    const genreNodes = nodes().filter(n => n.type === 'genre' || n.type === 'subgenre');
    const genreNodeMap = new Map(genreNodes.map(n => [n.id.toLowerCase(), n]));
    
    // Match artist's genres with visible genre nodes
    const linkedGenres: GraphNode[] = [];
    for (const genreId of artistDetails.genreIds || []) {
      const genreNode = genreNodeMap.get(genreId.toLowerCase());
      if (genreNode) {
        linkedGenres.push(genreNode);
      }
    }
    
    // Position near first matching genre or center
    let x = viewport().width / 2;
    let y = viewport().height / 2;
    
    if (linkedGenres.length > 0 && linkedGenres[0].x !== undefined) {
      x = linkedGenres[0].x + (Math.random() - 0.5) * 100;
      y = linkedGenres[0].y! + (Math.random() - 0.5) * 100;
    }
    
    const newArtist: GraphNode = {
      ...artist,
      x,
      y,
      parentIds: linkedGenres.map(g => g.id),
      albumCount: artistDetails.albumCount,
      trackCount: artistDetails.trackCount,
      radius: getNodeRadius({ type: 'artist', albumCount: artistDetails.albumCount }),
      color: getNodeColor({ type: 'artist' }),
      notInGraph: false,
    };
    
    // Create links to all matching genres
    const newLinks: GraphLink[] = linkedGenres.map(genre => ({
      source: genre.id,
      target: artist.id,
      type: 'genre-artist' as const,
    }));
    
    batch(() => {
      setNodes(prev => [...prev, newArtist]);
      if (newLinks.length > 0) {
        setLinks(prev => [...prev, ...newLinks]);
      }
    });
    
    // Center view on the new artist
    setTimeout(() => focusNode(artist.id), 100);
    
  } catch (err) {
    // Fallback: add without genre links
    const vp = viewport();
    const newArtist: GraphNode = {
      ...artist,
      x: vp.width / 2,
      y: vp.height / 2,
      notInGraph: false,
    };
    setNodes(prev => [...prev, newArtist]);
    setTimeout(() => focusNode(artist.id), 100);
  } finally {
    setIsLoading(false);
  }
}

/**
 * Focus on a specific node - follows the node as simulation moves it
 */
function focusNode(nodeId: string): void {
  const node = nodeMap.get(nodeId);
  if (!node) return;
  
  // Pin the node temporarily to stop it from moving
  const originalFx = node.fx;
  const originalFy = node.fy;
  
  if (node.x !== undefined && node.y !== undefined) {
    node.fx = node.x;
    node.fy = node.y;
  }
  
  setSelectedNode(node);
  
  // Follow the node position for a short time to ensure we stay centered
  let followCount = 0;
  const maxFollows = 10;
  
  const followNode = () => {
    const currentNode = nodeMap.get(nodeId);
    if (!currentNode || currentNode.x === undefined || currentNode.y === undefined) return;
    
    setViewport(prev => {
      const targetScale = Math.max(prev.scale, 1.2);
      // Center the node on screen, accounting for scale
      const newX = prev.width / 2 - currentNode.x! * targetScale;
      const newY = prev.height / 2 - currentNode.y! * targetScale;
      return {
        ...prev,
        x: newX,
        y: newY,
        scale: targetScale,
      };
    });
    
    followCount++;
    if (followCount < maxFollows) {
      setTimeout(followNode, 100);
    } else {
      // Release the pin after following
      if (currentNode) {
        currentNode.fx = originalFx;
        currentNode.fy = originalFy;
      }
    }
  };
  
  // Start following immediately
  followNode();
}

/**
 * Reset viewport to center
 */
function resetViewport(): void {
  setViewport(prev => ({
    ...prev,
    x: 0,
    y: 0,
    scale: 1,
  }));
  setSelectedNode(null);
}

/**
 * Show the current track's position in the graph
 * Highlights the path: genre -> artist -> album -> track
 * Will add the artist node if not already in graph
 */
async function showNowPlaying(): Promise<void> {
  const track = currentTrack();
  if (!track || !track.artist) return;
  
  // Enable auto-tracking for future track changes
  setNowPlayingActive(true);
  lastTrackedTrackId = track.id;
  
  setIsLoading(true);
  
  try {
    // Build the path of node IDs
    const pathIds = new Set<string>();
    
    // Find or create artist node
    const artistId = track.artistId || `artist_${track.artist.toLowerCase().replace(/\s+/g, '_')}`;
    let artistNode = nodeMap.get(artistId);
    
    // If artist not in graph, add it (this will also create links to genres)
    if (!artistNode) {
      const tempArtist: GraphNode = {
        id: artistId,
        name: track.artist,
        type: 'artist',
        color: getNodeColor({ type: 'artist' }),
        notInGraph: true,
      };
      await addArtistToGraph(tempArtist);
      artistNode = nodeMap.get(artistId);
    }
    
    if (artistNode) {
      pathIds.add(artistId);
      
      // Add parent genres
      if (artistNode.parentIds) {
        for (const genreId of artistNode.parentIds) {
          pathIds.add(genreId);
        }
      }
      
      // Expand artist to show albums if not already expanded
      const expanded = expandedNodes();
      if (!expanded.has(artistId)) {
        await expandNode(artistId);
      }
      
      // Find or wait for album node
      const albumId = track.albumId || `album_${track.album?.toLowerCase().replace(/\s+/g, '_')}`;
      let albumNode = nodeMap.get(albumId);
      
      // If album not found, try alternative ID format
      if (!albumNode && track.album) {
        const altAlbumId = `album_${track.album.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
        albumNode = nodeMap.get(altAlbumId);
        if (albumNode) {
          pathIds.add(altAlbumId);
        }
      }
      
      if (albumNode) {
        pathIds.add(albumId);
      }
    }
    
    // Set the now playing path for visualization
    setNowPlayingPath(pathIds);
    
    // Focus on album if found, otherwise artist
    if (artistNode) {
      const albumId = track.albumId || `album_${track.album?.toLowerCase().replace(/\s+/g, '_')}`;
      const albumNode = nodeMap.get(albumId);
      setTimeout(() => focusNode(albumNode ? albumId : artistId), 100);
    }
    
  } finally {
    setIsLoading(false);
  }
}

/**
 * Clear the now playing highlight
 */
function clearNowPlayingPath(): void {
  setNowPlayingActive(false);
  lastTrackedTrackId = null;
  if (nowPlayingPath().size > 0) {
    setNowPlayingPath(new Set<string>());
  }
}

const MAX_PLAYLIST_SIZE = 100; // Reduced to prevent memory issues
const MAX_ARTISTS_TO_FETCH = 10; // Max artists to process for genres
const MAX_ALBUMS_PER_ARTIST = 2; // Max albums per artist

/**
 * Sample tracks to get a diverse representative selection
 * Distributes picks across artists/albums using round-robin
 */
function sampleDiverseTracks(tracksByArtist: Map<string, Track[]>, maxTracks: number): Track[] {
  const result: Track[] = [];
  const artists = Array.from(tracksByArtist.keys());
  
  if (artists.length === 0) return result;
  
  // Shuffle artists for randomness
  for (let i = artists.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [artists[i], artists[j]] = [artists[j], artists[i]];
  }
  
  // Round-robin pick from each artist
  let round = 0;
  while (result.length < maxTracks) {
    let addedThisRound = false;
    
    for (const artist of artists) {
      if (result.length >= maxTracks) break;
      
      const artistTracks = tracksByArtist.get(artist)!;
      if (round < artistTracks.length) {
        result.push(artistTracks[round]);
        addedThisRound = true;
      }
    }
    
    if (!addedThisRound) break; // No more tracks available
    round++;
  }
  
  // Shuffle final result for variety
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  
  return result;
}

/**
 * Add all tracks from a node to the playlist queue
 */
async function addToQueue(nodeId: string): Promise<void> {
  const node = nodeMap.get(nodeId);
  if (!node) return;

  setIsLoading(true);
  try {
    let tracks: Track[] = [];

    if (node.type === 'album') {
      // Get tracks from album
      tracks = await api.albums.getTracks(node.name);
    } else if (node.type === 'artist') {
      // Get all albums then all tracks
      const albumsResponse = await api.artists.getAlbums(node.name, 10000);
      for (const album of albumsResponse.data) {
        try {
          const albumTracks = await api.albums.getTracks(album.title, node.name);
          tracks.push(...albumTracks);
        } catch {
          console.warn(`Skipping album: ${album.title}`);
        }
      }
      // Limit artist tracks if too many
      if (tracks.length > MAX_PLAYLIST_SIZE) {
        // Shuffle and take max
        for (let i = tracks.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [tracks[i], tracks[j]] = [tracks[j], tracks[i]];
        }
        tracks = tracks.slice(0, MAX_PLAYLIST_SIZE);
      }
    } else if (node.type === 'genre' || node.type === 'subgenre') {
      // Collect tracks grouped by artist for diverse sampling - PARALLEL loading
      const tracksByArtist = new Map<string, Track[]>();
      const artistsResponse = await api.genres.getArtists(node.name, 10000);
      
      // Limit artists to prevent memory issues
      let artistsToProcess = artistsResponse.data;
      if (artistsToProcess.length > MAX_ARTISTS_TO_FETCH) {
        // Shuffle and take limited
        for (let i = artistsToProcess.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [artistsToProcess[i], artistsToProcess[j]] = [artistsToProcess[j], artistsToProcess[i]];
        }
        artistsToProcess = artistsToProcess.slice(0, MAX_ARTISTS_TO_FETCH);
      }
      
      // Fetch artists' albums sequentially to avoid memory spikes
      const albumResponses: { data: Album[] }[] = [];
      for (const artist of artistsToProcess) {
        try {
          const albums = await api.artists.getAlbums(artist.name, MAX_ALBUMS_PER_ARTIST);
          albumResponses.push(albums);
        } catch {
          albumResponses.push({ data: [] });
        }
      }
      
      // Fetch album tracks sequentially
      const trackPromises: Promise<{ artist: string; tracks: Track[] }>[] = [];
      
      albumResponses.forEach((albumResponse, idx) => {
        const artist = artistsToProcess[idx];
        const albums = albumResponse.data.slice(0, MAX_ALBUMS_PER_ARTIST);
        
        albums.forEach(album => {
          trackPromises.push(
            api.albums.getTracks(album.title, artist.name)
              .then(tracks => ({ artist: artist.name, tracks }))
              .catch(() => ({ artist: artist.name, tracks: [] }))
          );
        });
      });
      
      const trackResults = await Promise.all(trackPromises);
      
      // Group by artist
      for (const result of trackResults) {
        if (result.tracks.length > 0) {
          const existing = tracksByArtist.get(result.artist) || [];
          tracksByArtist.set(result.artist, [...existing, ...result.tracks]);
        }
      }
      
      // Shuffle each artist's tracks
      for (const [, artistTracks] of tracksByArtist) {
        for (let i = artistTracks.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [artistTracks[i], artistTracks[j]] = [artistTracks[j], artistTracks[i]];
        }
      }
      
      // Sample diverse tracks across all artists
      tracks = sampleDiverseTracks(tracksByArtist, MAX_PLAYLIST_SIZE);
    }

    if (tracks.length > 0) {
      setPlaylist(prev => [...prev, ...tracks]);
      // If nothing is playing, start with the first track
      if (!currentTrack()) {
        setCurrentTrack(tracks[0]);
      }
    }
  } catch (err) {
    setError(err instanceof Error ? err.message : 'Failed to add to queue');
  } finally {
    setIsLoading(false);
  }
}

/**
 * Replace the playlist queue with tracks from a node
 */
async function replaceQueue(nodeId: string): Promise<void> {
  const node = nodeMap.get(nodeId);
  if (!node) return;

  setIsLoading(true);
  try {
    let tracks: Track[] = [];

    if (node.type === 'album') {
      tracks = await api.albums.getTracks(node.name);
    } else if (node.type === 'artist') {
      const albumsResponse = await api.artists.getAlbums(node.name, 10000);
      for (const album of albumsResponse.data) {
        try {
          const albumTracks = await api.albums.getTracks(album.title, node.name);
          tracks.push(...albumTracks);
        } catch {
          console.warn(`Skipping album: ${album.title}`);
        }
      }
      // Limit artist tracks if too many
      if (tracks.length > MAX_PLAYLIST_SIZE) {
        for (let i = tracks.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [tracks[i], tracks[j]] = [tracks[j], tracks[i]];
        }
        tracks = tracks.slice(0, MAX_PLAYLIST_SIZE);
      }
    } else if (node.type === 'genre' || node.type === 'subgenre') {
      // Collect tracks grouped by artist - sequential to prevent memory spikes
      const tracksByArtist = new Map<string, Track[]>();
      const artistsResponse = await api.genres.getArtists(node.name, 100);
      
      // Limit artists to prevent memory issues
      let artistsToProcess = artistsResponse.data;
      if (artistsToProcess.length > MAX_ARTISTS_TO_FETCH) {
        for (let i = artistsToProcess.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [artistsToProcess[i], artistsToProcess[j]] = [artistsToProcess[j], artistsToProcess[i]];
        }
        artistsToProcess = artistsToProcess.slice(0, MAX_ARTISTS_TO_FETCH);
      }
      
      // Fetch artists' albums sequentially to avoid memory spikes
      const albumResponses: { data: Album[] }[] = [];
      for (const artist of artistsToProcess) {
        try {
          const albums = await api.artists.getAlbums(artist.name, MAX_ALBUMS_PER_ARTIST);
          albumResponses.push(albums);
        } catch {
          albumResponses.push({ data: [] });
        }
      }
      
      // Fetch album tracks sequentially
      const trackPromises: Promise<{ artist: string; tracks: Track[] }>[] = [];
      
      albumResponses.forEach((albumResponse, idx) => {
        const artist = artistsToProcess[idx];
        const albums = albumResponse.data.slice(0, MAX_ALBUMS_PER_ARTIST);
        
        albums.forEach(album => {
          trackPromises.push(
            api.albums.getTracks(album.title, artist.name)
              .then(tracks => ({ artist: artist.name, tracks }))
              .catch(() => ({ artist: artist.name, tracks: [] }))
          );
        });
      });
      
      const trackResults = await Promise.all(trackPromises);
      
      for (const result of trackResults) {
        if (result.tracks.length > 0) {
          const existing = tracksByArtist.get(result.artist) || [];
          tracksByArtist.set(result.artist, [...existing, ...result.tracks]);
        }
      }
      
      for (const [, artistTracks] of tracksByArtist) {
        for (let i = artistTracks.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [artistTracks[i], artistTracks[j]] = [artistTracks[j], artistTracks[i]];
        }
      }
      
      tracks = sampleDiverseTracks(tracksByArtist, MAX_PLAYLIST_SIZE);
    }

    if (tracks.length > 0) {
      setPlaylist(tracks);
      setCurrentTrack(tracks[0]);
      setIsPlaying(true);
    }
  } catch (err) {
    setError(err instanceof Error ? err.message : 'Failed to replace queue');
  } finally {
    setIsLoading(false);
  }
}

/**
 * Clear the playlist queue
 */
function clearQueue(): void {
  setPlaylist([]);
  setCurrentTrack(null);
  setIsPlaying(false);
}

export function useGraphStore() {
  return {
    // State
    nodes,
    links,
    selectedNode,
    hoveredNode,
    expandedNodes,
    isLoading,
    error,
    viewport,
    searchQuery,
    searchResults,
    currentTrack,
    playlist,
    isPlaying,
    nowPlayingPath,

    // Setters
    setSelectedNode,
    setHoveredNode,
    setViewport,
    setSearchQuery,
    setCurrentTrack,
    setPlaylist,
    setIsPlaying,

    // Actions
    loadGraph,
    expandNode,
    collapseNode,
    focusNode,
    resetViewport,
    addToQueue,
    replaceQueue,
    clearQueue,
    addArtistToGraph,
    showNowPlaying,
    clearNowPlayingPath,

    // Utils
    getNodeById: (id: string) => nodeMap.get(id),
  };
}
