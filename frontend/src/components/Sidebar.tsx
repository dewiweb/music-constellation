import { Component, Show, createSignal, onMount, onCleanup } from 'solid-js';
import { useGraphStore } from '../stores/graphStore';
import { IconSearch, IconMenu, IconReset, IconDatabase, IconFolder } from './ui/Icons';
import { LoadingSpinner } from './ui/LoadingSpinner';
import { api } from '../lib/api';

interface SidebarProps {
  width: number;
  collapsed: boolean;
  onToggle: () => void;
  onResize: (width: number) => void;
}

export const Sidebar: Component<SidebarProps> = (props) => {
  const {
    searchQuery,
    setSearchQuery,
    searchResults,
    isLoading,
    loadGraph,
    focusNode,
    resetViewport,
    addArtistToGraph,
  } = useGraphStore();

  const [isResizing, setIsResizing] = createSignal(false);
  const [isUploading, setIsUploading] = createSignal(false);
  const [dbStatus, setDbStatus] = createSignal<{ connected: boolean; trackCount: number } | null>(null);
  let fileInputRef: HTMLInputElement | undefined;

  const handleFileSelect = async (e: Event) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    setIsUploading(true);
    try {
      const status = await api.database.upload(file);
      setDbStatus({ connected: status.connected, trackCount: status.trackCount });
      // Reload the graph with new data
      await loadGraph();
    } catch (err) {
      console.error('Upload failed:', err);
      alert(`Upload failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally {
      setIsUploading(false);
      input.value = ''; // Reset input
    }
  };

  const loadDbStatus = async () => {
    try {
      const status = await api.database.getStatus();
      setDbStatus({ connected: status.connected, trackCount: status.trackCount });
    } catch (err) {
      setDbStatus({ connected: false, trackCount: 0 });
    }
  };

  // Handle resize drag
  const handleMouseDown = (e: MouseEvent) => {
    e.preventDefault();
    setIsResizing(true);
  };

  const handleMouseMove = (e: MouseEvent) => {
    if (!isResizing()) return;
    const newWidth = Math.max(200, Math.min(500, e.clientX));
    props.onResize(newWidth);
  };

  const handleMouseUp = () => {
    setIsResizing(false);
  };

  onMount(() => {
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
    
    // Load graph and DB status on mount
    loadGraph();
    loadDbStatus();
  });

  onCleanup(() => {
    document.removeEventListener('mousemove', handleMouseMove);
    document.removeEventListener('mouseup', handleMouseUp);
  });

  return (
    <>
      <aside
        class="sidebar transition-all duration-200"
        style={{ width: props.collapsed ? '48px' : `${props.width}px` }}
      >
        {/* Header */}
        <div class="flex items-center justify-between p-4 border-b border-gray-700">
          <Show when={!props.collapsed}>
            <h1 class="text-lg font-semibold text-white">Music Constellation</h1>
          </Show>
          <button
            class="btn-icon"
            onClick={props.onToggle}
            title={props.collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            <IconMenu size={20} />
          </button>
        </div>

        <Show when={!props.collapsed}>
          {/* Search */}
          <div class="p-4">
            <div class="relative">
              <IconSearch
                class="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
                size={18}
              />
              <input
                type="text"
                class="input pl-10 pr-8"
                placeholder="Search music..."
                value={searchQuery()}
                onInput={(e) => setSearchQuery(e.currentTarget.value)}
              />
              <Show when={searchQuery().length > 0}>
                <button
                  class="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white p-1"
                  onClick={() => setSearchQuery('')}
                  title="Effacer"
                >
                  ✕
                </button>
              </Show>
            </div>

            {/* Search Results */}
            <Show when={searchResults().length > 0}>
              <div class="mt-2 max-h-60 overflow-y-auto rounded-lg bg-gray-700/50">
                {searchResults().map((node) => (
                  <button
                    class={`w-full px-3 py-2 text-left hover:bg-gray-600/50 transition-colors flex items-center gap-2 ${
                      node.notInGraph ? 'opacity-70' : ''
                    }`}
                    onClick={() => {
                      if (node.notInGraph) {
                        addArtistToGraph(node);
                      } else {
                        focusNode(node.id);
                      }
                    }}
                  >
                    <span
                      class="w-2 h-2 rounded-full flex-shrink-0"
                      style={{
                        'background-color':
                          node.type === 'genre'
                            ? '#4CAF50'
                            : node.type === 'artist'
                            ? '#2196F3'
                            : node.type === 'album'
                            ? '#9C27B0'
                            : '#FF9800',
                      }}
                    />
                    <span class="truncate text-sm flex-1">{node.name}</span>
                    <Show when={node.notInGraph}>
                      <span class="text-xs text-blue-400 flex-shrink-0">→ voir</span>
                    </Show>
                    <Show when={!node.notInGraph}>
                      <span class="text-xs text-gray-400 flex-shrink-0">{node.type}</span>
                    </Show>
                  </button>
                ))}
              </div>
            </Show>
            <Show when={searchQuery().length > 0 && searchQuery().length < 2}>
              <p class="mt-2 text-xs text-gray-500">Tapez au moins 2 caractères pour rechercher des artistes</p>
            </Show>
          </div>

          {/* Database Upload */}
          <div class="p-4 border-t border-gray-700">
            <h3 class="text-sm font-medium text-gray-400 mb-3">Database</h3>
            
            {/* Status */}
            <div class="mb-3 p-2 rounded-lg bg-gray-700/50">
              <div class="flex items-center gap-2">
                <span
                  class={`w-2 h-2 rounded-full ${
                    dbStatus()?.connected ? 'bg-green-500' : 'bg-red-500'
                  }`}
                />
                <span class="text-xs text-gray-300">
                  {dbStatus()?.connected
                    ? `${dbStatus()?.trackCount?.toLocaleString() || 0} tracks`
                    : 'No database loaded'}
                </span>
              </div>
            </div>

            {/* Upload button */}
            <input
              ref={fileInputRef}
              type="file"
              accept=".db"
              class="hidden"
              onChange={handleFileSelect}
            />
            <button
              class="btn btn-primary w-full flex items-center justify-center gap-2"
              onClick={() => fileInputRef?.click()}
              disabled={isUploading()}
            >
              <Show when={isUploading()} fallback={<IconFolder size={18} />}>
                <LoadingSpinner size="sm" />
              </Show>
              <span>{isUploading() ? 'Uploading...' : 'Upload Beets DB'}</span>
            </button>
          </div>

          {/* Controls */}
          <div class="p-4 border-t border-gray-700">
            <div class="flex gap-2">
              <button
                class="btn btn-secondary flex-1 flex items-center justify-center gap-2"
                onClick={resetViewport}
                title="Reset view"
              >
                <IconReset size={18} />
                <span>Reset</span>
              </button>
              <button
                class="btn btn-secondary flex-1 flex items-center justify-center gap-2"
                onClick={loadGraph}
                disabled={isLoading()}
                title="Reload data"
              >
                <Show when={isLoading()} fallback={<IconDatabase size={18} />}>
                  <LoadingSpinner size="sm" />
                </Show>
                <span>Reload</span>
              </button>
            </div>
          </div>

          {/* Legend */}
          <div class="p-4 border-t border-gray-700">
            <h3 class="text-sm font-medium text-gray-400 mb-3">Legend</h3>
            <div class="space-y-2">
              {[
                { type: 'Genre', color: '#4CAF50' },
                { type: 'Artist', color: '#2196F3' },
                { type: 'Album', color: '#9C27B0' },
                { type: 'Track', color: '#FF9800' },
              ].map((item) => (
                <div class="flex items-center gap-2">
                  <span
                    class="w-3 h-3 rounded-full"
                    style={{ 'background-color': item.color }}
                  />
                  <span class="text-sm text-gray-300">{item.type}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Keyboard shortcuts */}
          <div class="p-4 border-t border-gray-700 mt-auto">
            <h3 class="text-sm font-medium text-gray-400 mb-3">Shortcuts</h3>
            <div class="space-y-1 text-xs text-gray-400">
              <div class="flex justify-between">
                <span>Zoom</span>
                <span class="text-gray-500">Scroll</span>
              </div>
              <div class="flex justify-between">
                <span>Pan</span>
                <span class="text-gray-500">Drag</span>
              </div>
              <div class="flex justify-between">
                <span>Expand</span>
                <span class="text-gray-500">Click</span>
              </div>
              <div class="flex justify-between">
                <span>Search</span>
                <span class="text-gray-500">Ctrl+K</span>
              </div>
            </div>
          </div>
        </Show>
      </aside>

      {/* Resize handle */}
      <Show when={!props.collapsed}>
        <div
          class="fixed top-0 bottom-0 w-1 cursor-col-resize hover:bg-primary-500/50 transition-colors z-50"
          style={{ left: `${props.width - 2}px` }}
          onMouseDown={handleMouseDown}
        />
      </Show>
    </>
  );
};
