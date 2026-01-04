import { Component, createSignal, Show } from 'solid-js';
import { Sidebar } from './components/Sidebar';
import { Visualization } from './components/Visualization';
import { AudioPlayer } from './components/AudioPlayer';
import { useGraphStore } from './stores/graphStore';
import { LoadingSpinner } from './components/ui/LoadingSpinner';

const App: Component = () => {
  const [sidebarWidth, setSidebarWidth] = createSignal(280);
  const [sidebarCollapsed, setSidebarCollapsed] = createSignal(false);
  const { isLoading, error } = useGraphStore();

  return (
    <div class="h-screen w-screen flex overflow-hidden">
      {/* Sidebar */}
      <Sidebar
        width={sidebarWidth()}
        collapsed={sidebarCollapsed()}
        onToggle={() => setSidebarCollapsed(!sidebarCollapsed())}
        onResize={setSidebarWidth}
      />

      {/* Main content */}
      <main
        class="flex-1 relative h-full"
        style={{ "margin-left": sidebarCollapsed() ? "48px" : `${sidebarWidth()}px`, height: "100vh" }}
      >
        {/* Loading overlay */}
        <Show when={isLoading()}>
          <div class="absolute inset-0 bg-gray-900/80 backdrop-blur-sm z-50 flex items-center justify-center">
            <div class="text-center">
              <LoadingSpinner size="lg" />
              <p class="mt-4 text-gray-300">Loading music library...</p>
            </div>
          </div>
        </Show>

        {/* Error display */}
        <Show when={error()}>
          <div class="absolute top-4 left-1/2 -translate-x-1/2 z-50">
            <div class="bg-red-500/90 text-white px-6 py-3 rounded-lg shadow-lg">
              {error()}
            </div>
          </div>
        </Show>

        {/* Visualization canvas - takes full height minus player */}
        <div class="absolute inset-0" style={{ bottom: "80px" }}>
          <Visualization />
        </div>
      </main>

      {/* Audio player */}
      <AudioPlayer />
    </div>
  );
};

export default App;
