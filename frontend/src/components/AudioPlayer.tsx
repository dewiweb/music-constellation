import { Component, Show, createSignal, createEffect, createMemo, onMount, onCleanup } from 'solid-js';
import { useGraphStore } from '../stores/graphStore';
import { api } from '../lib/api';
import {
  IconPlay,
  IconPause,
  IconSkipNext,
  IconSkipPrev,
  IconShuffle,
  IconRepeat,
  IconVolume,
  IconVolumeOff,
  IconQueue,
  IconMusic,
} from './ui/Icons';

// LRC lyrics line with timestamp
interface LrcLine {
  time: number; // seconds
  text: string;
}

// Parse LRC format lyrics
function parseLrcLyrics(lrcText: string): LrcLine[] | null {
  const lines = lrcText.split('\n');
  const parsed: LrcLine[] = [];
  const timeRegex = /\[(\d{2}):(\d{2})\.(\d{2,3})\]/g;
  
  let hasTimestamps = false;
  
  for (const line of lines) {
    // Skip metadata lines like [ar:Artist]
    if (/^\[[a-z]+:/.test(line)) continue;
    
    const matches = [...line.matchAll(timeRegex)];
    if (matches.length > 0) {
      hasTimestamps = true;
      const text = line.replace(timeRegex, '').trim();
      if (!text) continue;
      
      for (const match of matches) {
        const minutes = parseInt(match[1], 10);
        const seconds = parseInt(match[2], 10);
        const ms = parseInt(match[3].padEnd(3, '0'), 10);
        const time = minutes * 60 + seconds + ms / 1000;
        parsed.push({ time, text });
      }
    }
  }
  
  if (!hasTimestamps) return null;
  
  // Sort by time
  parsed.sort((a, b) => a.time - b.time);
  return parsed;
}

export const AudioPlayer: Component = () => {
  const { currentTrack, playlist, isPlaying, setCurrentTrack, setPlaylist, setIsPlaying, showNowPlaying, nowPlayingPath } =
    useGraphStore();

  let audioRef: HTMLAudioElement | undefined;
  const [currentTime, setCurrentTime] = createSignal(0);
  const [duration, setDuration] = createSignal(0);
  const [volume, setVolume] = createSignal(0.8);
  const [isMuted, setIsMuted] = createSignal(false);
  const [isShuffled, setIsShuffled] = createSignal(false);
  const [repeatMode, setRepeatMode] = createSignal<'none' | 'all' | 'one'>('none');
  const [showQueue, setShowQueue] = createSignal(false);
  const [artworkUrl, setArtworkUrl] = createSignal<string | null>(null);
  const [showLyrics, setShowLyrics] = createSignal(false);
  const [lyrics, setLyrics] = createSignal<string | null>(null);
  const [loadingLyrics, setLoadingLyrics] = createSignal(false);
  let lyricsContainerRef: HTMLDivElement | undefined;

  // Parse lyrics and detect if they have timestamps
  const parsedLyrics = createMemo(() => {
    const lrc = lyrics();
    if (!lrc) return null;
    return parseLrcLyrics(lrc);
  });

  // Find current lyrics line index based on playback time
  const currentLyricIndex = createMemo(() => {
    const parsed = parsedLyrics();
    if (!parsed) return -1;
    const time = currentTime();
    
    // Find the last line that started before current time
    for (let i = parsed.length - 1; i >= 0; i--) {
      if (parsed[i].time <= time) return i;
    }
    return -1;
  });

  // Auto-scroll to current lyric
  createEffect(() => {
    const idx = currentLyricIndex();
    if (idx >= 0 && lyricsContainerRef && showLyrics()) {
      const lineEl = lyricsContainerRef.querySelector(`[data-lyric-idx="${idx}"]`);
      if (lineEl) {
        lineEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  });

  // Create audio element
  onMount(() => {
    audioRef = new Audio();
    audioRef.volume = volume();

    audioRef.addEventListener('timeupdate', () => {
      setCurrentTime(audioRef!.currentTime);
    });

    audioRef.addEventListener('loadedmetadata', () => {
      setDuration(audioRef!.duration);
    });

    audioRef.addEventListener('ended', handleTrackEnd);
    audioRef.addEventListener('play', () => setIsPlaying(true));
    audioRef.addEventListener('pause', () => setIsPlaying(false));
    
    // Handle audio loading errors to prevent infinite retries
    audioRef.addEventListener('error', (e) => {
      console.error('Audio loading error:', e);
      setIsPlaying(false);
    });
  });

  onCleanup(() => {
    if (audioRef) {
      audioRef.pause();
      audioRef.src = '';
    }
  });

  // Watch current track changes
  createEffect(() => {
    const track = currentTrack();
    if (track && audioRef) {
      // Stop any current playback first
      audioRef.pause();
      audioRef.src = '';
      
      // Set new source with cache-busting to prevent excessive caching
      const streamUrl = api.tracks.getStreamUrl(track.id);
      audioRef.src = streamUrl;
      audioRef.load(); // Explicitly load before playing
      audioRef.play().catch((err) => {
        console.error('Playback failed:', err);
        setIsPlaying(false);
      });
      
      // Load artwork
      const artUrl = api.tracks.getArtworkUrl(track.id);
      setArtworkUrl(artUrl);
      
      // Reset lyrics when track changes
      setLyrics(null);
      setShowLyrics(false);
      
      // Update MediaSession metadata (for system media controls / MPRIS bridge)
      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: track.title,
          artist: track.artist || 'Unknown Artist',
          album: track.album || 'Unknown Album',
          artwork: [
            { src: artUrl, sizes: '512x512', type: 'image/jpeg' }
          ]
        });
      }
    } else {
      setArtworkUrl(null);
      setLyrics(null);
    }
  });
  
  // Setup MediaSession action handlers (for media keys)
  onMount(() => {
    if ('mediaSession' in navigator) {
      navigator.mediaSession.setActionHandler('play', () => {
        audioRef?.play();
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        audioRef?.pause();
      });
      navigator.mediaSession.setActionHandler('previoustrack', () => {
        playPrev();
      });
      navigator.mediaSession.setActionHandler('nexttrack', () => {
        playNext();
      });
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (audioRef && details.seekTime !== undefined) {
          audioRef.currentTime = details.seekTime;
        }
      });
    }
  });

  // Load lyrics on demand
  const loadLyrics = async () => {
    const track = currentTrack();
    if (!track) return;
    
    if (lyrics()) {
      setShowLyrics(!showLyrics());
      return;
    }
    
    setLoadingLyrics(true);
    const lyricsText = await api.tracks.getLyrics(track.id);
    setLyrics(lyricsText);
    setLoadingLyrics(false);
    if (lyricsText) {
      setShowLyrics(true);
    }
  };

  // Watch volume changes
  createEffect(() => {
    if (audioRef) {
      audioRef.volume = isMuted() ? 0 : volume();
    }
  });

  const handleTrackEnd = () => {
    if (repeatMode() === 'one') {
      audioRef!.currentTime = 0;
      audioRef!.play();
    } else {
      playNext();
    }
  };

  const togglePlay = () => {
    if (!audioRef) return;
    if (isPlaying()) {
      audioRef.pause();
    } else {
      audioRef.play().catch(console.error);
    }
  };

  const playNext = () => {
    const queue = playlist();
    const track = currentTrack();
    if (queue.length === 0 || !track) return;

    const currentIndex = queue.findIndex((t) => t.id === track.id);
    let nextIndex: number;

    if (isShuffled()) {
      nextIndex = Math.floor(Math.random() * queue.length);
    } else {
      nextIndex = (currentIndex + 1) % queue.length;
    }

    setCurrentTrack(queue[nextIndex]);
  };

  const playPrev = () => {
    if (!audioRef) return;

    // Restart if more than 3 seconds in
    if (audioRef.currentTime > 3) {
      audioRef.currentTime = 0;
      return;
    }

    const queue = playlist();
    const track = currentTrack();
    if (queue.length === 0 || !track) return;

    const currentIndex = queue.findIndex((t) => t.id === track.id);
    const prevIndex = (currentIndex - 1 + queue.length) % queue.length;
    setCurrentTrack(queue[prevIndex]);
  };

  const seek = (e: MouseEvent) => {
    if (!audioRef) return;
    const bar = e.currentTarget as HTMLElement;
    const rect = bar.getBoundingClientRect();
    const percent = (e.clientX - rect.left) / rect.width;
    audioRef.currentTime = percent * duration();
  };

  const formatTime = (seconds: number): string => {
    if (!seconds || isNaN(seconds)) return '0:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const toggleRepeat = () => {
    const modes: Array<'none' | 'all' | 'one'> = ['none', 'all', 'one'];
    const currentIndex = modes.indexOf(repeatMode());
    setRepeatMode(modes[(currentIndex + 1) % modes.length]);
  };

  return (
    <div class="fixed bottom-0 left-0 right-0 h-20 bg-gray-800/95 backdrop-blur-sm border-t border-gray-700 z-50">
      <div class="h-full flex items-center px-4 gap-4">
        {/* Track info with artwork */}
        <div class="flex items-center gap-3 w-72 min-w-0">
          <div class="w-14 h-14 bg-gray-700 rounded-lg flex items-center justify-center overflow-hidden flex-shrink-0">
            <Show when={artworkUrl()} fallback={<IconMusic class="text-gray-400" size={24} />}>
              <img 
                src={artworkUrl()!} 
                alt="Album art" 
                class="w-full h-full object-cover"
                onError={(e) => {
                  (e.target as HTMLImageElement).style.display = 'none';
                  setArtworkUrl(null);
                }}
              />
            </Show>
          </div>
          <div class="min-w-0 flex-1">
            <p class="text-sm font-medium text-white truncate">
              {currentTrack()?.title || 'No track selected'}
            </p>
            <p class="text-xs text-gray-400 truncate">
              {currentTrack()?.artist || '-'}
            </p>
            <p class="text-xs text-gray-500 truncate">
              {currentTrack()?.album || ''}
            </p>
          </div>
          {/* Lyrics button */}
          <Show when={currentTrack()}>
            <button
              class={`btn-icon flex-shrink-0 ${showLyrics() ? 'text-primary-500' : 'text-gray-400'} ${loadingLyrics() ? 'animate-pulse' : ''}`}
              onClick={loadLyrics}
              title="Paroles"
            >
              <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
              </svg>
            </button>
            {/* Show in graph button */}
            <button
              class={`btn-icon flex-shrink-0 ${nowPlayingPath().size > 0 ? 'text-cyan-400' : 'text-gray-400'}`}
              onClick={showNowPlaying}
              title="Voir dans le graphe"
            >
              <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
              </svg>
            </button>
          </Show>
        </div>

        {/* Controls */}
        <div class="flex-1 flex flex-col items-center gap-1">
          <div class="flex items-center gap-4">
            <button
              class={`btn-icon ${isShuffled() ? 'text-primary-500' : 'text-gray-400'}`}
              onClick={() => setIsShuffled(!isShuffled())}
            >
              <IconShuffle size={20} />
            </button>
            <button class="btn-icon text-gray-300" onClick={playPrev}>
              <IconSkipPrev size={24} />
            </button>
            <button
              class="w-10 h-10 rounded-full bg-white flex items-center justify-center hover:scale-105 transition-transform"
              onClick={togglePlay}
            >
              <Show when={isPlaying()} fallback={<IconPlay class="text-gray-900 ml-0.5" size={24} />}>
                <IconPause class="text-gray-900" size={24} />
              </Show>
            </button>
            <button class="btn-icon text-gray-300" onClick={playNext}>
              <IconSkipNext size={24} />
            </button>
            <button
              class={`btn-icon ${repeatMode() !== 'none' ? 'text-primary-500' : 'text-gray-400'}`}
              onClick={toggleRepeat}
            >
              <IconRepeat size={20} />
              <Show when={repeatMode() === 'one'}>
                <span class="absolute text-[8px] font-bold">1</span>
              </Show>
            </button>
          </div>

          {/* Progress bar */}
          <div class="w-full max-w-xl flex items-center gap-2">
            <span class="text-xs text-gray-400 w-10 text-right">
              {formatTime(currentTime())}
            </span>
            <div
              class="flex-1 h-1 bg-gray-600 rounded-full cursor-pointer group"
              onClick={seek}
            >
              <div
                class="h-full bg-primary-500 rounded-full relative group-hover:bg-primary-400"
                style={{ width: `${(currentTime() / duration()) * 100 || 0}%` }}
              >
                <div class="absolute right-0 top-1/2 -translate-y-1/2 w-3 h-3 bg-white rounded-full opacity-0 group-hover:opacity-100 transition-opacity" />
              </div>
            </div>
            <span class="text-xs text-gray-400 w-10">{formatTime(duration())}</span>
          </div>
        </div>

        {/* Volume & Queue */}
        <div class="flex items-center gap-4 w-48 justify-end">
          <div class="flex items-center gap-2">
            <button class="btn-icon text-gray-400" onClick={() => setIsMuted(!isMuted())}>
              <Show when={isMuted() || volume() === 0} fallback={<IconVolume size={20} />}>
                <IconVolumeOff size={20} />
              </Show>
            </button>
            <div
              class="w-20 h-1 bg-gray-600 rounded-full cursor-pointer"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const percent = (e.clientX - rect.left) / rect.width;
                setVolume(Math.max(0, Math.min(1, percent)));
                setIsMuted(false);
              }}
            >
              <div
                class="h-full bg-gray-400 rounded-full"
                style={{ width: `${volume() * 100}%` }}
              />
            </div>
          </div>
          <button
            class={`btn-icon relative ${showQueue() ? 'text-primary-500' : 'text-gray-400'}`}
            onClick={() => setShowQueue(!showQueue())}
          >
            <IconQueue size={20} />
            <Show when={playlist().length > 0}>
              <span class="absolute -top-1 -right-1 w-4 h-4 bg-primary-500 rounded-full text-[10px] flex items-center justify-center">
                {playlist().length}
              </span>
            </Show>
          </button>
        </div>
      </div>

      {/* Queue panel */}
      <Show when={showQueue()}>
        <div class="absolute bottom-full right-4 mb-2 w-80 max-h-96 bg-gray-800 rounded-lg border border-gray-700 shadow-xl overflow-hidden">
          <div class="p-3 border-b border-gray-700 flex items-center justify-between">
            <h3 class="font-medium">Queue</h3>
            <button
              class="text-xs text-gray-400 hover:text-white"
              onClick={() => setPlaylist([])}
            >
              Clear
            </button>
          </div>
          <div class="max-h-72 overflow-y-auto">
            {playlist().map((track, index) => (
              <button
                class={`w-full px-3 py-2 text-left hover:bg-gray-700/50 flex items-center gap-2 ${
                  currentTrack()?.id === track.id ? 'bg-gray-700/50' : ''
                }`}
                onClick={() => setCurrentTrack(track)}
              >
                <span class="w-6 text-xs text-gray-500">{index + 1}</span>
                <div class="min-w-0 flex-1">
                  <p class="text-sm truncate">{track.title}</p>
                  <p class="text-xs text-gray-400 truncate">{track.artist}</p>
                </div>
              </button>
            ))}
          </div>
        </div>
      </Show>

      {/* Lyrics panel */}
      <Show when={showLyrics() && lyrics()}>
        <div class="absolute bottom-full left-4 mb-2 w-96 max-h-96 bg-gray-800 rounded-lg border border-gray-700 shadow-xl overflow-hidden">
          <div class="p-3 border-b border-gray-700 flex items-center justify-between">
            <h3 class="font-medium">Paroles</h3>
            <button
              class="text-xs text-gray-400 hover:text-white"
              onClick={() => setShowLyrics(false)}
            >
              ✕
            </button>
          </div>
          <div ref={lyricsContainerRef} class="p-4 max-h-72 overflow-y-auto">
            <Show when={parsedLyrics()} fallback={
              <pre class="text-sm text-gray-300 whitespace-pre-wrap font-sans">{lyrics()}</pre>
            }>
              {(parsed) => (
                <div class="space-y-2">
                  {parsed().map((line, idx) => (
                    <p
                      data-lyric-idx={idx}
                      class={`text-sm transition-all duration-300 cursor-pointer hover:text-white ${
                        idx === currentLyricIndex()
                          ? 'text-primary-400 font-semibold text-base'
                          : idx < currentLyricIndex()
                          ? 'text-gray-500'
                          : 'text-gray-400'
                      }`}
                      onClick={() => {
                        if (audioRef) {
                          audioRef.currentTime = line.time;
                        }
                      }}
                    >
                      {line.text}
                    </p>
                  ))}
                </div>
              )}
            </Show>
          </div>
        </div>
      </Show>
    </div>
  );
};
