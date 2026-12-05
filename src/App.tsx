import React, {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useCallback,
  useMemo,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { Dialog } from "radix-ui";
import {
  ArrowLeft,
  Compass,
  Headphones,
  Heart,
  Library,
  Link2,
  ListMusic,
  Loader2,
  Maximize2,
  Minus,
  Play,
  Radio,
  Search,
  Sparkles,
  Timer,
  X,
  Zap,
} from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { CadenceLogo } from "@/components/ui/CadenceLogo";
import { GlassButton, MeshBackground, GlassPanel } from "@/components/ui/liquid-glass";
import { ExploreView } from "@/components/explore/ExploreView";
import {
  FocusNowPlayingDock,
  FocusStudio,
  FocusWidget,
} from "@/components/focus/FocusStudio";
import { LibraryView, type LibrarySubTab } from "@/components/library/LibraryView";
import { QueuePanel } from "@/components/library/QueuePanel";
import { SearchResultItem } from "@/components/library/SearchResultItem";
import { LyricsPanel } from "@/components/lyrics/LyricsPanel";
import { ImmersivePlayer } from "@/components/player/ImmersivePlayer";
import { NowPlaying } from "@/components/player/NowPlaying";
import { NowPlayingMiniDock } from "@/components/player/NowPlayingMiniDock";
import { CommandPalette } from "@/components/ui/CommandPalette";
import { ToastNotification, type ToastMessage } from "@/components/ui/ToastNotification";
import { UpdateNotice } from "@/components/ui/UpdateNotice";
import { useAppShortcuts } from "@/hooks/useAppShortcuts";
import { useDesktopWindow } from "@/hooks/useDesktopWindow";
import { computeMusicalPulse } from "@/lib/explore";
import { FAVORITES_STORAGE_KEY, parseFavorites, toggleFavorite } from "@/lib/favorites";
import { findLocalMatches } from "@/lib/local-search";
import {
  addTrackToPlaylist,
  createPlaylist,
  deletePlaylist,
  parsePlaylists,
  PLAYLISTS_STORAGE_KEY,
  removeTrackFromPlaylist,
  type UserPlaylist,
} from "@/lib/playlists";
import {
  SLEEP_TIMER_OFF,
  startMinutesSleepTimer,
  type SleepTimerState,
} from "@/lib/sleep-timer";
import { cn } from "@/lib/utils";
import {
  formatHealthDiagnostic,
  safePosition,
  seekTarget,
} from "@/lib/playback";
import { LyricsCoordinator } from "./lib/async-ownership";
import { SearchOwnership } from "./lib/search-ownership";
import { FocusOwnership } from "./lib/action-ownership";
import { useAlbumPalette } from "@/lib/palette";
import { findActiveLineIndex } from "@/lib/lyrics";
import {
  search,
  play,
  playTracks,
  pause,
  resume,
  stop,
  setVolume,
  seek,
  setLoop,
  nextTrack,
  previousTrack,
  getQueue,
  addToQueue,
  removeFromQueue,
  moveQueueItem,
  clearQueue,
  playQueueItem,
  setRadio,
  setShuffle,
  getLastSession,
  resumeSession,
  type LastSession,
  setAudioPreset,
  setSpeed,
  startFocus,
  pauseFocus,
  resetFocus,
  skipFocus,
  setFocusAutoPause,
  setFocusDurations,
  getFocusState,
  listenFocusEvents,
  getState,
  health,
  quit,
  subscribeEvents,
  listenOrchestratorEvents,
  getLyrics,
  listenLyricsEvents,
  type PlayerState,
  type SearchResult,
  type OrchestratorEvent,
  type QueueItem,
  type AudioPreset,
  type FocusState,
  type LyricsDoc,
  type LyricsEvent,
} from "./lib/tauri";
import {
  shouldShowTrayHint,
  markTrayHintSeen,
  readLowPowerMode,
  saveLowPowerMode,
} from "./lib/ux";
import { playbackPosition, usePlaybackSelector } from "@/lib/playback-position";

const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
const POLL_INTERVAL_MS = 5000;
const RECENT_STORAGE_KEY = "cadence_recent_tracks";
const SEEK_GUARD_MS = 1200;

function App() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [resultsQuery, setResultsQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [loadingTrackId, setLoadingTrackId] = useState<string | null>(null);
  const playGenerationRef = useRef(0);
  const [playerState, setPlayerState] = useState<PlayerState | null>(null);

  const applyPlayerState = useCallback((state: PlayerState) => {
    playbackPosition.set(state.position_seconds);
    setPlayerState(state);
  }, []);

  const [dragPosition, setDragPosition] = useState<number | null>(null);
  const [recentTracks, setRecentTracks] = useState<SearchResult[]>([]);
  const [favorites, setFavorites] = useState<SearchResult[]>(() => {
    try {
      return parseFavorites(localStorage.getItem(FAVORITES_STORAGE_KEY));
    } catch {
      return [];
    }
  });
  const [playlists, setPlaylists] = useState<UserPlaylist[]>(() => {
    try {
      return parsePlaylists(localStorage.getItem(PLAYLISTS_STORAGE_KEY));
    } catch {
      return [];
    }
  });
  const [mainTab, setMainTab] = useState<"explore" | "library">("explore");
  const [librarySubTab, setLibrarySubTab] = useState<LibrarySubTab>("favorites");
  const [lastSession, setLastSession] = useState<LastSession | null>(null);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [isQueueOpen, setIsQueueOpen] = useState(false);
  const [isLyricsOpen, setIsLyricsOpen] = useState(false);
  const [isImmersiveOpen, setIsImmersiveOpen] = useState(false);
  const [lyricsDoc, setLyricsDoc] = useState<LyricsDoc | null>(null);
  const [isLyricsLoading, setIsLyricsLoading] = useState(false);
  const [prevVolume, setPrevVolume] = useState<number>(100);
  const [focusState, setFocusState] = useState<FocusState | null>(null);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isTrayHintOpen, setIsTrayHintOpen] = useState(false);
  const [retrySearchQuery, setRetrySearchQuery] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [lowPowerMode, setLowPowerMode] = useState<boolean>(() => {
    try {
      return readLowPowerMode(window.localStorage);
    } catch {
      return false;
    }
  });
  const [sleepTimer, setSleepTimer] = useState<SleepTimerState>(SLEEP_TIMER_OFF);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const playerStateRef = useRef<PlayerState | null>(null);
  const sleepTimerRef = useRef<SleepTimerState>(SLEEP_TIMER_OFF);
  const prevVolumeRef = useRef<number>(100);
  const prevSearchingRef = useRef(false);
  const lastSearchedQueryRef = useRef("");
  const searchOwner = useRef(new SearchOwnership(setIsSearching));
  const focusOwner = useRef(new FocusOwnership(setFocusState));
  const unlistenRef = useRef<(() => void) | null>(null);
  const seekGuardRef = useRef<{ target: number; at: number } | null>(null);
  const lyricsAttemptedTrackIdRef = useRef<string | null>(null);
  const lyricsOwner = useRef(new LyricsCoordinator<LyricsDoc>(setLyricsDoc, setIsLyricsLoading));
  const requestLyrics = useCallback((load: () => Promise<LyricsDoc>, alive: () => boolean, trackId: string) =>
    lyricsOwner.current.request(load, alive, trackId), []);
  const readPlayerState = useCallback((authoritative = false) =>
    lyricsOwner.current.readState(getState, applyPlayerState, authoritative), []);
  useEffect(() => () => lyricsOwner.current.dispose(), []);

  useEffect(() => {
    document.documentElement.setAttribute("data-low-power", lowPowerMode ? "true" : "false");
    try {
      saveLowPowerMode(lowPowerMode, window.localStorage);
    } catch {
      // Ignorar errores de almacenamiento.
    }
  }, [lowPowerMode]);

  useEffect(() => {
    sleepTimerRef.current = sleepTimer;
    if (sleepTimer.mode !== "countdown" || sleepTimer.endsAtMs === null) return;
    const interval = window.setInterval(() => {
      if (sleepTimer.endsAtMs !== null && Date.now() >= sleepTimer.endsAtMs) {
        window.clearInterval(interval);
        setSleepTimer(SLEEP_TIMER_OFF);
        pause().catch(console.error);
        setToast({
          id: `sleep-${Date.now()}`,
          text: "Temporizador completado: música en pausa",
        });
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [sleepTimer]);

  // Desvanecimiento automático del Toast
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => {
      setToast(null);
    }, 4500);
    return () => clearTimeout(timer);
  }, [toast]);

  // Rastrea la última búsqueda fallida para habilitar el botón "Reintentar"
  useEffect(() => {
    if (isSearching) {
      const trimmed = query.trim();
      if (trimmed) lastSearchedQueryRef.current = trimmed;
      setRetrySearchQuery(null);
    } else if (prevSearchingRef.current) {
      if (error && lastSearchedQueryRef.current) {
        setRetrySearchQuery(lastSearchedQueryRef.current);
      }
    }
    prevSearchingRef.current = isSearching;
  }, [isSearching, error, query]);

  useEffect(() => {
    if (!error) setRetrySearchQuery(null);
  }, [error]);

  // Seguimiento suave del cursor para brillo especular Liquid Glass 2.0
  useEffect(() => {
    if (lowPowerMode) return;
    let rafId: number | null = null;
    const handlePointerMove = (e: MouseEvent) => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        document.documentElement.style.setProperty("--pointer-x", `${e.clientX}px`);
        document.documentElement.style.setProperty("--pointer-y", `${e.clientY}px`);
      });
    };
    window.addEventListener("pointermove", handlePointerMove);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", handlePointerMove);
    };
  }, [lowPowerMode]);

  const { isWide, isMaximized, handleToggleMaximize, isDragOver } = useDesktopWindow(handlePlay);

  useEffect(() => {
    playerStateRef.current = playerState;
  }, [playerState]);

  useEffect(() => {
    prevVolumeRef.current = prevVolume;
  }, [prevVolume]);

  useEffect(() => {
    searchInputRef.current?.focus();

    try {
      const stored = localStorage.getItem(RECENT_STORAGE_KEY);
      if (stored) {
        setRecentTracks(JSON.parse(stored));
      }
    } catch (e) {
      console.error("Error al cargar historial:", e);
    }

    getLastSession()
      .then(setLastSession)
      .catch((e) => console.warn("No se pudo leer la última sesión:", e));

    getQueue().then(setQueue).catch(console.error);
    focusOwner.current.read(getFocusState).catch(console.error);
    const unlistenFocusPromise = listenFocusEvents((state) => focusOwner.current.event(state));

    health()
      .then((h) => {
        const diagnostic = formatHealthDiagnostic(h);
        if (diagnostic) {
          setError(diagnostic);
        }
      })
      .catch((err) => console.error("health() check failed:", err));

    let isMounted = true;

    const unlistenOrchPromise = listenOrchestratorEvents(handleOrchestratorEvent);
    unlistenOrchPromise
      .then((unlisten) => {
        if (!isMounted) {
          unlisten();
        } else {
          unlistenRef.current = unlisten;
        }
      })
      .catch(console.error);

    subscribeEvents().catch((err) => console.error("subscribeEvents failed:", err));

    const unlistenLyricsPromise = listenLyricsEvents((event: LyricsEvent) => {
      lyricsOwner.current.event(event);
    });

    const poll = async () => {
      try {
        await readPlayerState(true);
      } catch (err) {
        console.error("state() poll failed:", err);
      }
    };
    poll();
    const interval = setInterval(poll, POLL_INTERVAL_MS);

    return () => {
      isMounted = false;
      clearInterval(interval);
      unlistenRef.current?.();
      unlistenOrchPromise.then((unlisten) => unlisten()).catch(() => {});
      unlistenFocusPromise.then((unlisten) => unlisten()).catch(() => {});
      unlistenLyricsPromise.then((unlisten) => unlisten()).catch(() => {});
    };
  }, []);

  const handleOrchestratorEvent = useCallback((event: OrchestratorEvent) => {
    switch (event.type) {
      case "Progress":
        {
          const guard = seekGuardRef.current;
          let position = event.data.position_seconds;
          if (guard) {
            if (Date.now() - guard.at > SEEK_GUARD_MS) {
              seekGuardRef.current = null;
            } else if (Math.abs(position - guard.target) > 1.5) {
              position = playbackPosition.get();
            } else {
              seekGuardRef.current = null;
            }
          }
          playbackPosition.set(position);
          const duration = event.data.duration_seconds;
          setPlayerState((prev) =>
            prev && prev.duration_seconds !== duration
              ? { ...prev, duration_seconds: duration }
              : prev,
          );
        }
        break;
      case "ConnectionChanged":
        setPlayerState((prev) =>
          prev ? { ...prev, connected: event.data.connected } : prev,
        );
        if (event.data.connected) {
          readPlayerState(true).catch(console.error);
        }
        break;
      case "QueueUpdated":
        setQueue(event.data);
        break;
      case "AudioPresetChanged":
        setPlayerState((prev) => (prev ? { ...prev, audio_preset: event.data } : prev));
        break;
      case "RadioChanged":
        setPlayerState((prev) => (prev ? { ...prev, radio_enabled: event.data } : prev));
        break;
      case "ShuffleChanged":
        setPlayerState((prev) => (prev ? { ...prev, shuffle_enabled: event.data } : prev));
        break;
      case "SpeedChanged":
        setPlayerState((prev) => (prev ? { ...prev, speed: event.data } : prev));
        break;
      case "PlaybackError":
        setError(event.data);
        readPlayerState().catch(console.error);
        break;
      case "TrackStarted":
        if (lyricsOwner.current.matches(event.data.id)) {
          readPlayerState().catch(console.error);
          break;
        }
        lyricsOwner.current.startTrack(event.data.id);
        lyricsAttemptedTrackIdRef.current = null;
        setLyricsDoc(null);
        setIsLyricsLoading(true);
        readPlayerState().catch(console.error);
        break;
      case "TrackEnded":
        if (event.data.reason === "eof" && sleepTimerRef.current.mode === "end_of_track") {
          setSleepTimer(SLEEP_TIMER_OFF);
          pause().catch(console.error);
          setToast({
            id: `sleep-eot-${Date.now()}`,
            text: "Temporizador completado al finalizar la pista",
          });
        }
        readPlayerState().catch(console.error);
        break;
      case "StateChanged":
        readPlayerState().catch(console.error);
        break;
    }
  }, []);

  const handleNext = useCallback(async () => {
    try {
      await nextTrack();
    } catch (err) {
      console.error("nextTrack error:", err);
    }
  }, []);

  const handlePrevious = useCallback(async () => {
    try {
      await previousTrack();
    } catch (err) {
      console.error("previousTrack error:", err);
    }
  }, []);

  const handleAddToQueue = useCallback(async (track: SearchResult, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const added = await addToQueue(track);
      setToast({
        id: Math.random().toString(),
        text: `Añadida a la cola: ${track.title}`,
        onUndo: async () => {
          try {
            const currentQueue = await getQueue();
            if (currentQueue.some((item) => item.id === added.id)) {
              await removeFromQueue(added.id);
            }
          } catch (err) {
            console.error("Error al deshacer:", err);
          }
        },
      });
    } catch (err) {
      setError(String(err));
    }
  }, []);

  const handleRemoveFromQueue = useCallback(async (itemId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await removeFromQueue(itemId);
      setToast({
        id: Math.random().toString(),
        text: "Pista retirada de la cola",
      });
    } catch (err) {
      setError(String(err));
    }
  }, []);

  const handleMoveQueueItem = useCallback(async (fromIndex: number, toIndex: number) => {
    try {
      await moveQueueItem(fromIndex, toIndex);
    } catch (err) {
      setError(String(err));
    }
  }, []);

  const handleClearQueue = useCallback(async () => {
    try {
      await clearQueue();
    } catch (err) {
      setError(String(err));
    }
  }, []);

  const handleToggleLyrics = useCallback(() => {
    setIsLyricsOpen((prev) => {
      const next = !prev;
      if (next) setIsQueueOpen(false);
      return next;
    });
  }, []);

  const handleToggleQueue = useCallback(() => {
    setIsQueueOpen((prev) => {
      const next = !prev;
      if (next) setIsLyricsOpen(false);
      return next;
    });
  }, []);

  // Auto-cargar letra si el modo inmersivo o el panel de letras se abren sin letra cargada
  useEffect(() => {
    const current = playerState?.current;
    if (!current?.id || !lyricsOwner.current.matches(current.id)) return;

    if (
      (isImmersiveOpen || isLyricsOpen) &&
      !lyricsDoc &&
      lyricsAttemptedTrackIdRef.current !== current.id
    ) {
      lyricsAttemptedTrackIdRef.current = current.id;
      requestLyrics(() => getLyrics({
        track_id: current.id,
        title: current.title,
        artist: current.artist,
        duration_seconds: current.duration_seconds,
      }), () => true, current.id);
    }
  }, [isImmersiveOpen, isLyricsOpen, playerState?.current?.id, lyricsDoc]);

  const handlePlayQueueItem = useCallback(async (itemId: string) => {
    try {
      await playQueueItem(itemId);
    } catch (err) {
      setError(String(err));
    }
  }, []);

  const handleStartFocus = useCallback(async () => {
    try {
      await startFocus();
    } catch (err) {
      setError(String(err));
    }
  }, []);

  const handlePauseFocus = useCallback(async () => {
    try {
      await pauseFocus();
    } catch (err) {
      setError(String(err));
    }
  }, []);

  const handleResetFocus = useCallback(async () => {
    try {
      await resetFocus();
    } catch (err) {
      setError(String(err));
    }
  }, []);

  const handleSkipFocus = useCallback(async () => {
    try {
      await skipFocus();
    } catch (err) {
      setError(String(err));
    }
  }, []);

  const handleSelectPreset = useCallback(async (preset: AudioPreset) => {
    setPlayerState((prev) => (prev ? { ...prev, audio_preset: preset } : prev));
    try {
      await setAudioPreset(preset);
    } catch (err) {
      setError(String(err));
      readPlayerState().catch(console.error);
    }
  }, []);

  const handleCycleSpeed = useCallback(async () => {
    const curSpeed = playerStateRef.current?.speed ?? 1.0;
    const nextSpeed =
      curSpeed === 1.0 ? 1.15 : curSpeed === 1.15 ? 1.25 : curSpeed === 1.25 ? 0.85 : 1.0;
    setPlayerState((prev) => (prev ? { ...prev, speed: nextSpeed } : prev));
    try {
      await setSpeed(nextSpeed);
    } catch (err) {
      setError(String(err));
      readPlayerState().catch(console.error);
    }
  }, []);

  const isYoutubeUrl = useMemo(() => {
    const t = query.trim();
    return (
      t.includes("youtube.com") ||
      t.includes("youtu.be") ||
      (t.length === 11 && !t.includes(" "))
    );
  }, [query]);

  const isLocalAudioPath = useMemo(() => {
    const t = query.trim();
    const audioExts = [".mp3", ".flac", ".wav", ".m4a", ".opus", ".ogg", ".aac"];
    return audioExts.some((ext) => t.toLowerCase().endsWith(ext));
  }, [query]);

  const [isFocusView, setIsFocusView] = useState(false);

  const handleSelectFocusDuration = useCallback(async (focusMins: number, breakMins: number) => {
    const owns = focusOwner.current.begin();
    try {
      await setFocusDurations(focusMins * 60, breakMins * 60, (breakMins * 2) * 60);
      await focusOwner.current.read(getFocusState, owns);
    } catch (err) {
      if (owns()) setError(String(err));
    }
  }, []);

  const handleToggleAutoPause = useCallback(async (enabled: boolean) => {
    const owns = focusOwner.current.begin();
    try {
      await setFocusAutoPause(enabled);
      await focusOwner.current.read(getFocusState, owns);
    } catch (err) {
      if (owns()) setError(String(err));
    }
  }, []);

  useAppShortcuts({
    searchInputRef,
    focusState,
    isFocusView,
    isLyricsOpen,
    isImmersiveOpen,
    isCommandPaletteOpen,
    setIsFocusView,
    setIsLyricsOpen,
    setIsImmersiveOpen,
    setIsCommandPaletteOpen,
    setIsQueueOpen,
    handleNext,
    handlePauseFocus,
    handlePrevious,
    handleSeekBy,
    handleStartFocus,
    handleToggleLoop,
    handleToggleMute,
    handleTogglePlayback,
    handleToggleLyrics,
    quit,
  });

  function saveToRecent(track: SearchResult) {
    setRecentTracks((prev) => {
      const filtered = prev.filter((t) => t.id !== track.id);
      const updated = [track, ...filtered].slice(0, 12);
      try {
        localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(updated));
      } catch (e) {
        console.error("Error al guardar historial:", e);
      }
      return updated;
    });
  }

  const handleToggleFavorite = useCallback((track: SearchResult) => {
    setFavorites((prev) => toggleFavorite(prev, track));
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(favorites));
    } catch (e) {
      console.error("Error al guardar favoritos:", e);
    }
  }, [favorites]);

  useEffect(() => {
    try {
      localStorage.setItem(PLAYLISTS_STORAGE_KEY, JSON.stringify(playlists));
    } catch (e) {
      console.error("Error al guardar playlists:", e);
    }
  }, [playlists]);

  const favoriteIds = useMemo(() => new Set(favorites.map((t) => t.id)), [favorites]);

  const handleCreatePlaylist = useCallback((name: string) => {
    setPlaylists((prev) => createPlaylist(prev, name));
    setToast({
      id: `pl-create-${Date.now()}`,
      text: `Playlist creada: ${name}`,
    });
  }, []);

  const handleDeletePlaylist = useCallback((playlistId: string) => {
    setPlaylists((prev) => deletePlaylist(prev, playlistId));
  }, []);

  const handleAddTrackToPlaylist = useCallback((playlistId: string, track: SearchResult) => {
    setPlaylists((prev) => addTrackToPlaylist(prev, playlistId, track));
    setToast({
      id: `pl-add-${Date.now()}`,
      text: `Añadida a playlist: ${track.title}`,
    });
  }, []);

  const handleRemoveTrackFromPlaylist = useCallback((playlistId: string, trackId: string) => {
    setPlaylists((prev) => removeTrackFromPlaylist(prev, playlistId, trackId));
  }, []);

  const handleToggleRadio = useCallback(async () => {
    const next = !(playerStateRef.current?.radio_enabled ?? false);
    setPlayerState((prev) => (prev ? { ...prev, radio_enabled: next } : prev));
    try {
      await setRadio(next);
      setToast({
        id: `radio-${Date.now()}`,
        text: next ? "Radio infinita activada" : "Radio infinita desactivada",
      });
    } catch (err) {
      setError(String(err));
      readPlayerState().catch(console.error);
    }
  }, [readPlayerState]);

  const handleToggleShuffle = useCallback(async () => {
    const next = !(playerStateRef.current?.shuffle_enabled ?? false);
    setPlayerState((prev) => (prev ? { ...prev, shuffle_enabled: next } : prev));
    try {
      await setShuffle(next);
      setToast({
        id: `shuffle-${Date.now()}`,
        text: next ? "Modo aleatorio activado" : "Modo aleatorio desactivado",
      });
    } catch (err) {
      setError(String(err));
      readPlayerState().catch(console.error);
    }
  }, [readPlayerState]);

  useEffect(() => {
    if (playerState?.current) setLastSession(null);
  }, [playerState?.current]);

  async function handleResumeSession() {
    const session = lastSession;
    if (!session) return;
    setError(null);
    setLoadingTrackId(session.track.id);
    try {
      await resumeSession();
      saveToRecent(session.track);
      setLastSession(null);
    } catch (err) {
      setError(String(err));
    } finally {
      setLoadingTrackId(null);
    }
  }

  function clearRecent() {
    setRecentTracks([]);
    try {
      localStorage.removeItem(RECENT_STORAGE_KEY);
    } catch (e) {
      console.error("Error al borrar historial:", e);
    }
  }

  async function runSearch(q: string) {
    const ownsSearch = searchOwner.current.begin();
    if (!q.trim()) return;

    const audioExts = [".mp3", ".flac", ".wav", ".m4a", ".opus", ".ogg", ".aac"];
    if (audioExts.some((ext) => q.trim().toLowerCase().endsWith(ext))) {
      const path = q.trim();
      const name =
        path.split("/").pop()?.split("\\").pop()?.replace(/\.[^/.]+$/, "") ??
        "Pista Local";
      const localTrack: SearchResult = {
        id: path,
        title: name,
        artist: "Archivo Local",
        duration_seconds: 0,
        thumbnail_url: "",
      };
      setResults([localTrack]);
      setResultsQuery(q);
      setSelectedIndex(0);
      return;
    }

    setError(null);
    setIsSearching(true);
    try {
      const found = await search(q, 10);
      if (!ownsSearch()) return;
      setResults(found);
      setResultsQuery(q);
      setSelectedIndex(null);
    } catch (err) {
      if (!ownsSearch() || (err instanceof Error && err.name === "AbortError")) return;
      setError(String(err));
    } finally {
      if (ownsSearch()) {
        setIsSearching(false);
      }
    }
  }

  const handlePlayRef = useRef<(track: SearchResult) => Promise<void>>(async () => {});
  const playTrack = useCallback((track: SearchResult) => {
    void handlePlayRef.current(track);
  }, []);

  async function handlePlay(track: SearchResult) {
    const generation = ++playGenerationRef.current;
    const isCurrent = () => generation === playGenerationRef.current;
    setError(null);
    setLoadingTrackId(track.id);
    setDragPosition(null);
    seekGuardRef.current = null;
    saveToRecent(track);
    try {
      await play(track);
    } catch (err) {
      if (isCurrent()) setError(String(err));
    } finally {
      if (isCurrent()) setLoadingTrackId(null);
    }
  }
  useLayoutEffect(() => {
    handlePlayRef.current = handlePlay;
  });

  const handlePlayTrackList = useCallback(async (tracks: SearchResult[], startIndex: number) => {
    if (!tracks.length) return;
    const idx = Math.max(0, Math.min(startIndex, tracks.length - 1));
    const chosen = tracks[idx];
    const generation = ++playGenerationRef.current;
    const isCurrent = () => generation === playGenerationRef.current;
    setError(null);
    setLoadingTrackId(chosen.id);
    setDragPosition(null);
    seekGuardRef.current = null;
    saveToRecent(chosen);
    try {
      await playTracks(tracks, idx);
    } catch (err) {
      if (isCurrent()) setError(String(err));
    } finally {
      if (isCurrent()) setLoadingTrackId(null);
    }
  }, []);

  const handleQuickSearch = useCallback((q: string) => {
    setIsFocusView(false);
    setQuery(q);
    void runSearch(q);
  }, []);

  const clearSearchView = useCallback(() => {
    searchOwner.current.invalidate();
    setQuery("");
    setResults([]);
    setResultsQuery("");
    setSelectedIndex(null);
  }, []);

  function handleSearchKeyDown(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      const resultsAreFresh = results.length > 0 && query === resultsQuery;
      if (resultsAreFresh) {
        handlePlay(results[selectedIndex ?? 0]);
      } else {
        runSearch(query);
      }
    } else if (e.key === "ArrowDown") {
      if (results.length === 0) return;
      e.preventDefault();
      setSelectedIndex((current) =>
        current === null ? 0 : Math.min(current + 1, results.length - 1),
      );
    } else if (e.key === "ArrowUp") {
      if (results.length === 0) return;
      e.preventDefault();
      setSelectedIndex((current) =>
        current === null ? 0 : Math.max(current - 1, 0),
      );
    } else if (e.key === "Escape") {
      e.preventDefault();
      searchOwner.current.invalidate();
      setQuery("");
      setResults([]);
      setResultsQuery("");
      setSelectedIndex(null);
    }
  }

  async function handleTogglePlayback() {
    const state = playerStateRef.current;
    if (!state?.current) return;

    const wasPlaying = state.status === "Playing";
    setError(null);
    setPlayerState((prev) =>
      prev ? { ...prev, status: wasPlaying ? "Paused" : "Playing" } : prev,
    );
    try {
      if (wasPlaying) {
        await pause();
      } else {
        await resume();
      }
    } catch (err) {
      setError(String(err));
      getState().then(applyPlayerState).catch(console.error);
    }
  }

  async function handleToggleLoop() {
    const state = playerStateRef.current;
    if (!state) return;

    const next = !state.looping;
    setPlayerState((prev) => (prev ? { ...prev, looping: next } : prev));
    try {
      await setLoop(next);
    } catch (err) {
      setError(String(err));
      getState().then(applyPlayerState).catch(console.error);
    }
  }

  async function handleStop() {
    setError(null);
    seekGuardRef.current = null;
    try {
      await stop();
      playbackPosition.set(0);
      setPlayerState((prev) =>
        prev
          ? { ...prev, status: "Stopped", current: null, position_seconds: 0 }
          : prev,
      );
      setDragPosition(null);
    } catch (err) {
      setError(String(err));
    }
  }

  function handleVolumePreview(level: number) {
    const volume = Math.round(level);
    if (volume > 0) {
      setPrevVolume(volume);
    }
    setPlayerState((prev) => (prev ? { ...prev, volume } : prev));
  }

  async function handleVolumeCommit(level: number) {
    const volume = Math.round(level);
    handleVolumePreview(volume);
    try {
      await setVolume(volume);
    } catch (err) {
      setError(String(err));
      getState().then(applyPlayerState).catch(console.error);
    }
  }

  async function handleToggleMute() {
    const curVol = playerStateRef.current?.volume ?? 100;
    const next = curVol === 0 ? (prevVolumeRef.current > 0 ? prevVolumeRef.current : 100) : 0;
    if (next > 0) {
      setPrevVolume(next);
    }
    setPlayerState((prev) => (prev ? { ...prev, volume: next } : prev));
    try {
      await setVolume(next);
    } catch (err) {
      setError(String(err));
      getState().then(applyPlayerState).catch(console.error);
    }
  }

  async function handleSeekCommit(positionSeconds: number) {
    const state = playerStateRef.current;
    const target = safePosition(positionSeconds, state?.duration_seconds ?? 0);

    seekGuardRef.current = { target, at: Date.now() };
    setDragPosition(null);
    playbackPosition.set(target);
    try {
      await seek(target);
    } catch (err) {
      setError(String(err));
      getState().then(applyPlayerState).catch(console.error);
    }
  }

  function handleSeekBy(deltaSeconds: number) {
    const state = playerStateRef.current;
    if (!state?.current) return;
    const target = seekTarget(
      playbackPosition.get(),
      deltaSeconds,
      state.duration_seconds,
    );
    handleSeekCommit(target);
  }

  const volume = playerState?.volume ?? 100;
  const isPlaying = playerState?.status === "Playing";
  const isLooping = playerState?.looping ?? false;
  const radioEnabled = playerState?.radio_enabled ?? false;
  const shuffleEnabled = playerState?.shuffle_enabled ?? false;
  const isTrackLoading = loadingTrackId !== null;

  const searchResults = useMemo(() => results, [results]);
  const recentTracksMemo = useMemo(() => recentTracks, [recentTracks]);
  const localMatches = useMemo(
    () =>
      findLocalMatches(query, {
        favorites,
        playlists,
        recentTracks: recentTracksMemo,
      }),
    [query, favorites, playlists, recentTracksMemo],
  );
  const albumPalette = useAlbumPalette(playerState?.current?.thumbnail_url);
  const pulse = useMemo(
    () => computeMusicalPulse(recentTracksMemo, favorites, playlists),
    [recentTracksMemo, favorites, playlists],
  );
  const currentHeroLyric = usePlaybackSelector((positionSeconds) => {
    const lines = lyricsDoc?.lines ?? [];
    if (!lines.length || !lyricsDoc?.synced) return null;
    const idx = findActiveLineIndex(lines, positionSeconds, lyricsDoc?.offset_ms ?? 0);
    return idx >= 0 && lines[idx]?.text?.trim() ? lines[idx].text : null;
  });

  const hasActiveSearch =
    isSearching || results.length > 0 || resultsQuery !== "";

  return (
    <main className="flex h-screen w-screen">
      <MeshBackground playing={isPlaying} palette={albumPalette} />
      <GlassPanel
        pressed={false}
        className="relative flex h-full w-full flex-col gap-2.5 rounded-none border-0 px-3 sm:px-4 pt-2 pb-2.5 overflow-hidden bg-transparent shadow-none"
      >
        {isDragOver && (
          <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black/85 backdrop-blur-md border-2 border-dashed border-[#00f5dc] select-none animate-in fade-in duration-150">
            <Headphones className="size-12 text-[#00f5dc] animate-bounce" />
            <div className="text-center">
              <p className="text-sm font-semibold text-white">Suelta canciones aquí</p>
              <p className="text-xs text-white/70">Reproducción instantánea (.mp3, .flac, .wav, .m4a, .opus)</p>
            </div>
          </div>
        )}

        {/* Barra superior de escritorio: Marca + Buscador Liquid Glass + Controles de ventana */}
        <header
          data-tauri-drag-region
          className="flex shrink-0 items-center justify-between gap-2 pt-0.5 pb-0.5 select-none"
        >
          <div className="flex items-center gap-2 shrink-0" data-tauri-drag-region>
            <CadenceLogo size={24} />
            <span className="hidden sm:inline text-xs font-bold tracking-wider uppercase text-white/90">
              Cadence
            </span>
            {radioEnabled && (
              <span
                className="hidden lg:inline-flex items-center gap-1 rounded-full bg-[#00f5dc]/15 border border-[#00f5dc]/35 px-2 py-0.5 text-[11px] font-medium text-[#00f5dc]"
                title="Radio Infinita activa"
              >
                <Radio className="size-3" />
                Radio
              </span>
            )}
          </div>

          {/* Buscador integrado Tier-1 en barra superior */}
          <div className="relative flex flex-1 max-w-lg items-center gap-1.5">
            <div className="relative flex-1 min-w-0">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-white/60" />
              <Input
                ref={searchInputRef}
                value={query}
                onChange={(e) => {
                  searchOwner.current.invalidate();
                  setQuery(e.currentTarget.value);
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder="Buscar canción o pegar enlace…"
                autoComplete="off"
                className={cn(
                  "h-9 pl-8 rounded-full liquid-glass-chrome border-white/15 focus-visible:border-[#00f5dc]/60 focus-visible:ring-2 focus-visible:ring-[#00f5dc]/25 text-xs transition-all placeholder:text-white/60",
                  isYoutubeUrl || isLocalAudioPath ? "pr-24" : "pr-8",
                )}
              />
              {isYoutubeUrl && (
                <div className="absolute right-8 top-1/2 -translate-y-1/2 flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[#00f5dc]/20 border border-[#00f5dc]/35 text-[11px] text-[#00f5dc] pointer-events-none select-none">
                  <Link2 className="size-3" />
                  <span>Enlace</span>
                </div>
              )}
              {isLocalAudioPath && (
                <div className="absolute right-8 top-1/2 -translate-y-1/2 flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-400/20 border border-emerald-400/30 text-[11px] text-emerald-300 pointer-events-none select-none">
                  <Headphones className="size-3" />
                  <span>Local</span>
                </div>
              )}
              {query.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    searchOwner.current.invalidate();
                    setQuery("");
                    setResults([]);
                    setResultsQuery("");
                    setSelectedIndex(null);
                    searchInputRef.current?.focus();
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-white/60 hover:text-white transition-colors cursor-pointer"
                  aria-label="Limpiar búsqueda"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
            <GlassButton
              type="button"
              size="md"
              aria-label="Buscar"
              onClick={() => runSearch(query)}
              disabled={isSearching}
              className="rounded-full shrink-0"
            >
              {isSearching ? (
                <Loader2 className="size-3.5 animate-spin text-[#00f5dc]" />
              ) : (
                <Search className="size-3.5 text-white/85" />
              )}
            </GlassButton>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <div className="hidden lg:flex">
              <FocusWidget
                focusState={focusState}
                isActive={isFocusView}
                onOpen={() => setIsFocusView(true)}
                onStart={handleStartFocus}
                onPause={handlePauseFocus}
              />
            </div>

            <button
              type="button"
              onClick={() => setIsCommandPaletteOpen(true)}
              className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/12 text-[11px] font-medium text-white/80 hover:text-white transition-all cursor-pointer"
              title={IS_MAC ? "Abrir comandos (⌘K)" : "Abrir comandos (Ctrl+K)"}
            >
              <Sparkles className="size-3 text-[#00f5dc]" />
              <kbd className="text-[11px] font-mono text-white/80">
                {IS_MAC ? "⌘K" : "Ctrl+K"}
              </kbd>
            </button>

            <GlassButton
              variant="ghost"
              size="sm"
              aria-label={lowPowerMode ? "Activar efectos completos" : "Activar modo ligero"}
              aria-pressed={lowPowerMode}
              title={lowPowerMode ? "Modo ligero activo (clic para efectos completos)" : "Modo ligero (reduce blur y animaciones)"}
              onClick={() => setLowPowerMode((v) => !v)}
              className={cn(
                lowPowerMode && "bg-amber-400/20 text-amber-300 border-amber-400/40",
              )}
            >
              <Zap className="size-3" />
            </GlassButton>

            <GlassButton
              variant="ghost"
              size="sm"
              aria-label="Minimizar"
              title="Minimizar"
              onClick={() => getCurrentWindow().minimize().catch(console.error)}
            >
              <Minus className="size-3" />
            </GlassButton>
            <GlassButton
              variant="ghost"
              size="sm"
              aria-label={isMaximized ? "Restaurar ventana" : "Maximizar"}
              title={isMaximized ? "Restaurar" : "Maximizar"}
              onClick={handleToggleMaximize}
            >
              <Maximize2 className="size-3" />
            </GlassButton>
            <GlassButton
              variant="ghost"
              size="sm"
              aria-label="Ocultar en la bandeja (la música sigue sonando)"
              title="Ocultar en la bandeja — la música sigue sonando. Para salir: clic derecho en el icono de la bandeja → Salir"
              className="hover:bg-rose-500/70 hover:text-white"
              onClick={() => {
                if (shouldShowTrayHint(window.localStorage)) {
                  setIsTrayHintOpen(true);
                } else {
                  getCurrentWindow().hide().catch(console.error);
                }
              }}
            >
              <X className="size-3" />
            </GlassButton>
          </div>
        </header>

        {/* Banners globales de error / reconexión */}
        {error && (
          <div
            className="flex shrink-0 items-center justify-between gap-2 rounded-xl bg-rose-500/15 border border-rose-500/30 px-3 py-1.5 text-xs text-rose-200"
            role="alert"
          >
            <span className="flex-1 min-w-0 break-words">{error}</span>
            <div className="flex items-center gap-1.5 shrink-0">
              {retrySearchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery(retrySearchQuery);
                    runSearch(retrySearchQuery);
                  }}
                  className="rounded-md bg-rose-400/20 hover:bg-rose-400/30 border border-rose-300/30 px-2 py-0.5 text-[11px] font-semibold text-rose-100 transition-colors cursor-pointer"
                >
                  Reintentar
                </button>
              )}
              <button
                type="button"
                onClick={() => setError(null)}
                className="text-rose-200/80 hover:text-white p-0.5 transition-colors cursor-pointer"
                aria-label="Cerrar mensaje de error"
              >
                <X className="size-3.5" />
              </button>
            </div>
          </div>
        )}

        {playerState?.connected === false && (
          <div
            className="flex shrink-0 items-center gap-2 rounded-xl bg-amber-400/15 border border-amber-400/30 px-3 py-1.5 text-xs text-amber-200"
            role="status"
            aria-live="polite"
          >
            <Loader2 className="size-3.5 shrink-0 animate-spin" />
            <span className="flex-1">
              Reconectando con el reproductor… la reproducción se reanudará sola.
            </span>
          </div>
        )}

        {/* Cuerpo Principal: Rail izquierdo (desktop >= 768px) + Contenido + Split Panel derecho */}
        {isFocusView ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {focusState ? (
              <FocusStudio
                focusState={focusState}
                currentTrack={playerState?.current ?? null}
                isPlaying={isPlaying}
                onStart={handleStartFocus}
                onPause={handlePauseFocus}
                onReset={handleResetFocus}
                onSkip={handleSkipFocus}
                onSelectDuration={handleSelectFocusDuration}
                onToggleAutoPause={handleToggleAutoPause}
                onOpenLibrary={() => setIsFocusView(false)}
                onClose={() => setIsFocusView(false)}
              />
            ) : (
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 rounded-[22px] border border-white/10 bg-white/[0.02] text-center">
                <Loader2 className="size-5 animate-spin text-[#00f5dc]" />
                <p className="text-xs text-white/70">Preparando Focus Studio…</p>
              </div>
            )}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 gap-3 overflow-hidden">
            {/* Rail Lateral Liquid Glass en escritorio (>= 768px) */}
            {isWide && (
              <aside
                aria-label="Navegación principal"
                className="liquid-glass-chrome hidden md:flex w-[212px] shrink-0 flex-col justify-between gap-3 rounded-2xl p-3 overflow-y-auto no-scrollbar"
              >
                <div className="flex flex-col gap-4">
                  <div className="flex flex-col gap-1">
                    <span className="px-2 text-[11px] font-semibold uppercase tracking-wider text-white/60">
                      Descubrir
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        clearSearchView();
                        setMainTab("explore");
                      }}
                      className={cn(
                        "flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-semibold transition-all cursor-pointer",
                        mainTab === "explore" && !hasActiveSearch
                          ? "bg-[#00f5dc]/18 text-[#00f5dc] border border-[#00f5dc]/35"
                          : "text-white/80 hover:bg-white/[0.07] hover:text-white border border-transparent",
                      )}
                    >
                      <Compass className="size-4" />
                      <span>Explorar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        clearSearchView();
                        setMainTab("library");
                      }}
                      className={cn(
                        "flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-semibold transition-all cursor-pointer",
                        mainTab === "library" && !hasActiveSearch
                          ? "bg-[#00f5dc]/18 text-[#00f5dc] border border-[#00f5dc]/35"
                          : "text-white/80 hover:bg-white/[0.07] hover:text-white border border-transparent",
                      )}
                    >
                      <Library className="size-4" />
                      <span>Mi Música</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsFocusView(true)}
                      className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-semibold text-white/80 hover:bg-white/[0.07] hover:text-white border border-transparent transition-all cursor-pointer"
                    >
                      <Timer className="size-4 text-amber-300" />
                      <span>Focus Studio</span>
                    </button>
                  </div>

                  <div className="flex flex-col gap-1">
                    <span className="px-2 text-[11px] font-semibold uppercase tracking-wider text-white/60">
                      Biblioteca
                    </span>
                    {([
                      ["favorites", "Favoritas", favorites.length, Heart],
                      ["playlists", "Playlists", playlists.length, ListMusic],
                      ["recent", "Recientes", recentTracksMemo.length, Headphones],
                      ["queue", "Cola", queue.length, Radio],
                    ] as const).map(([sub, label, count, Icon]) => (
                      <button
                        key={sub}
                        type="button"
                        onClick={() => {
                          clearSearchView();
                          setMainTab("library");
                          setLibrarySubTab(sub);
                        }}
                        className={cn(
                          "flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-xs transition-all cursor-pointer",
                          mainTab === "library" && librarySubTab === sub && !hasActiveSearch
                            ? "bg-white/10 text-white font-semibold"
                            : "text-white/75 hover:bg-white/[0.06] hover:text-white",
                        )}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <Icon className="size-3.5 shrink-0 text-[#00f5dc]/85" />
                          <span className="truncate">{label}</span>
                        </span>
                        <span className="text-[11px] tabular-nums text-white/60">
                          {count}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Tarjeta compacta de estado / Pulso */}
                <div className="glass-row rounded-xl p-2.5 flex flex-col gap-1.5">
                  <span className="text-[11px] font-semibold text-[#00f5dc]">
                    Tu Pulso Musical
                  </span>
                  <p className="truncate text-xs font-medium text-white">
                    {pulse.topArtist || "Listo para sonar"}
                  </p>
                  <button
                    type="button"
                    onClick={handleToggleRadio}
                    className={cn(
                      "mt-0.5 flex items-center justify-between rounded-lg px-2 py-1 text-[11px] font-medium border transition-colors cursor-pointer",
                      radioEnabled
                        ? "border-[#00f5dc]/40 bg-[#00f5dc]/15 text-[#00f5dc]"
                        : "border-white/10 bg-white/[0.04] text-white/70 hover:text-white",
                    )}
                  >
                    <span>Radio Infinita</span>
                    <span>{radioEnabled ? "ON" : "OFF"}</span>
                  </button>
                </div>
              </aside>
            )}

            {/* Columna Central (Explorar / Mi Música / Búsqueda / Panel compacto) */}
            {(isWide || (!isLyricsOpen && !isQueueOpen)) && (
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                {localMatches.length > 0 && (hasActiveSearch || query.trim().length >= 2) && (
                  <div
                    aria-label="Resultados locales instantáneos"
                    className="mb-2.5 flex shrink-0 flex-col gap-1.5 rounded-2xl border border-[#00f5dc]/20 bg-[#00f5dc]/[0.05] p-2.5"
                  >
                    <div className="flex items-center justify-between gap-2 px-0.5">
                      <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#00f5dc]">
                        <Zap className="size-3" />
                        <span>En tu biblioteca · 0 ms</span>
                      </span>
                      {!hasActiveSearch && (
                        <span className="text-[11px] text-white/65">
                          Pulsa Enter para buscar en YouTube
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {localMatches.map(({ track, sourceLabel }) => {
                        const active = playerState?.current?.id === track.id;
                        return (
                          <button
                            key={track.id}
                            type="button"
                            onClick={() => playTrack(track)}
                            title={`${track.title} (${sourceLabel})`}
                            className={cn(
                              "flex max-w-full sm:max-w-[260px] items-center gap-2 rounded-xl px-2.5 py-1.5 text-left transition-all cursor-pointer",
                              active ? "glass-row-active" : "glass-row",
                            )}
                          >
                            <div className="size-7 shrink-0 overflow-hidden rounded-md bg-white/10">
                              {track.thumbnail_url ? (
                                <img src={track.thumbnail_url} alt="" className="size-full object-cover" />
                              ) : (
                                <div className="size-full flex items-center justify-center">
                                  <Headphones className="size-3.5 text-[#00f5dc]" />
                                </div>
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-semibold text-white">{track.title}</p>
                              <p className="truncate text-[11px] text-white/65">{sourceLabel}</p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
                {hasActiveSearch ? (
                  <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
                    <div className="flex items-center justify-between gap-2 px-1 shrink-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <button
                          type="button"
                          onClick={clearSearchView}
                          className="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-white/85 hover:bg-white/12 cursor-pointer shrink-0"
                        >
                          <ArrowLeft className="size-3" />
                          <span>Volver</span>
                        </button>
                        <span className="truncate text-xs font-semibold text-white/85">
                          {resultsQuery ? `Resultados: "${resultsQuery}"` : "Buscando…"}
                        </span>
                      </div>
                      {results.length > 0 && (
                        <button
                          type="button"
                          onClick={() => handlePlayTrackList(results, 0)}
                          className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-[11px] font-semibold text-black hover:bg-white/90 active:scale-95 transition-all cursor-pointer shrink-0"
                        >
                          <Play className="size-3 fill-black" />
                          <span>Reproducir todos</span>
                        </button>
                      )}
                    </div>

                    {isSearching && results.length === 0 && (
                      <div
                        className="flex min-h-0 flex-1 flex-col gap-1.5 pr-1 animate-in fade-in duration-150"
                        aria-label="Buscando pistas"
                      >
                        {Array.from({ length: 5 }).map((_, idx) => (
                          <div
                            key={idx}
                            className="flex w-full items-center gap-3 rounded-[14px] p-2 bg-white/[0.04] border border-white/[0.08] animate-pulse"
                            style={{ animationDelay: `${idx * 75}ms` }}
                          >
                            <div className="size-11 shrink-0 rounded-[10px] bg-white/10" />
                            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                              <div className="h-3 w-3/4 rounded-md bg-white/10" />
                              <div className="h-2.5 w-2/5 rounded-md bg-white/[0.06]" />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {results.length > 0 && (
                      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden">
                        {isSearching && (
                          <div
                            className="flex items-center gap-2 px-1 text-xs text-[#00f5dc]"
                            role="status"
                            aria-live="polite"
                          >
                            <Loader2 className="size-3.5 animate-spin shrink-0" />
                            <span>Buscando nuevos resultados…</span>
                          </div>
                        )}
                        <ScrollArea
                          className={cn(
                            "min-h-0 flex-1 pr-1 transition-opacity duration-150",
                            isSearching && "opacity-50 pointer-events-none",
                          )}
                        >
                          <ol className="flex flex-col gap-1.5 pb-6">
                            {searchResults.map((track, index) => (
                              <SearchResultItem
                                key={track.id}
                                track={track}
                                isSelected={index === selectedIndex}
                                isPlaying={playerState?.current?.id === track.id}
                                isLoading={loadingTrackId === track.id}
                                index={index}
                                onPlay={playTrack}
                                onAddToQueue={handleAddToQueue}
                                isFavorite={favoriteIds.has(track.id)}
                                onToggleFavorite={handleToggleFavorite}
                                playlists={playlists}
                                onAddToPlaylist={handleAddTrackToPlaylist}
                                onHover={setSelectedIndex}
                              />
                            ))}
                          </ol>
                        </ScrollArea>
                      </div>
                    )}

                    {!isSearching && resultsQuery !== "" && results.length === 0 && (
                      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center p-6 select-none">
                        <div className="size-12 rounded-2xl liquid-pill flex items-center justify-center text-white/60 shadow-md">
                          <Search className="size-6 text-white/60" />
                        </div>
                        <div className="flex flex-col gap-1 max-w-[260px]">
                          <p className="text-xs font-semibold text-white/90">Sin resultados</p>
                          <p className="text-[11px] text-white/70">
                            No se encontró nada para "{resultsQuery}". Intenta con otras palabras clave.
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                ) : mainTab === "library" ? (
                  <ScrollArea className="min-h-0 flex-1 pr-1">
                    <LibraryView
                      activeSubTab={librarySubTab}
                      onChangeSubTab={setLibrarySubTab}
                      favorites={favorites}
                      playlists={playlists}
                      recentTracks={recentTracksMemo}
                      queue={queue}
                      currentTrackId={playerState?.current?.id}
                      loadingTrackId={loadingTrackId}
                      favoriteIds={favoriteIds}
                      radioEnabled={radioEnabled}
                      shuffleEnabled={shuffleEnabled}
                      onPlayTrack={playTrack}
                      onPlayTrackList={handlePlayTrackList}
                      onAddToQueue={handleAddToQueue}
                      onToggleFavorite={handleToggleFavorite}
                      onClearRecent={clearRecent}
                      onCreatePlaylist={handleCreatePlaylist}
                      onDeletePlaylist={handleDeletePlaylist}
                      onAddTrackToPlaylist={handleAddTrackToPlaylist}
                      onRemoveTrackFromPlaylist={handleRemoveTrackFromPlaylist}
                      onPlayQueueItem={handlePlayQueueItem}
                      onRemoveQueueItem={handleRemoveFromQueue}
                      onMoveQueueItem={handleMoveQueueItem}
                      onClearQueue={handleClearQueue}
                      onToggleRadio={handleToggleRadio}
                      onToggleShuffle={handleToggleShuffle}
                    />
                  </ScrollArea>
                ) : (
                  <ScrollArea className="min-h-0 flex-1 pr-1">
                    <ExploreView
                      currentTrack={playerState?.current ?? null}
                      isPlaying={isPlaying}
                      isLyricsOpen={isLyricsOpen}
                      radioEnabled={radioEnabled}
                      palette={albumPalette}
                      currentLyric={currentHeroLyric}
                      lastSession={lastSession}
                      recentTracks={recentTracksMemo}
                      favoriteIds={favoriteIds}
                      loadingTrackId={loadingTrackId}
                      isFavorite={
                        !!playerState?.current && favoriteIds.has(playerState.current.id)
                      }
                      onQuickSearch={handleQuickSearch}
                      onPlayTrack={playTrack}
                      onPlayTrackList={handlePlayTrackList}
                      onTogglePlayback={handleTogglePlayback}
                      onToggleLyrics={handleToggleLyrics}
                      onOpenImmersive={() => setIsImmersiveOpen(true)}
                      onToggleFavorite={handleToggleFavorite}
                      onResumeSession={handleResumeSession}
                      onDismissSession={() => setLastSession(null)}
                    />
                  </ScrollArea>
                )}
              </div>
            )}

            {/* Panel derecho dividido en Desktop o Pantalla completa en compacto: Cola / Letras */}
            {isQueueOpen && (
              <div
                className={cn(
                  "liquid-glass-chrome min-h-0 flex flex-col rounded-2xl p-3 overflow-hidden",
                  isWide ? "w-[330px] lg:w-[370px] shrink-0" : "flex-1 w-full",
                )}
              >
                <QueuePanel
                  queue={queue}
                  currentTrackId={playerState?.current?.id}
                  onPlayItem={handlePlayQueueItem}
                  onRemoveItem={handleRemoveFromQueue}
                  onMoveItem={handleMoveQueueItem}
                  onClearQueue={handleClearQueue}
                  onClose={() => setIsQueueOpen(false)}
                  radioEnabled={radioEnabled}
                  onToggleRadio={handleToggleRadio}
                  shuffleEnabled={shuffleEnabled}
                  onToggleShuffle={handleToggleShuffle}
                />
              </div>
            )}

            {isLyricsOpen && !isQueueOpen && (
              <div
                className={cn(
                  "min-h-0 flex flex-col overflow-hidden",
                  isWide ? "w-[340px] lg:w-[390px] shrink-0" : "flex-1 w-full",
                )}
              >
                <LyricsPanel
                  currentTrack={playerState?.current ?? null}
                  lyricsDoc={lyricsDoc}
                  isLoading={isLyricsLoading}
                  isPlaying={isPlaying}
                  speed={playerState?.speed ?? 1.0}
                  onClose={() => setIsLyricsOpen(false)}
                  onSeek={handleSeekCommit}
                  requestLyrics={requestLyrics}
                />
              </div>
            )}
          </div>
        )}

        {/* Stack inferior flotante: Reproductor + Navegación móvil compacta (<768px) */}
        <div className="shrink-0 z-30 flex flex-col gap-2 pt-0.5">
          {isFocusView ? (
            <FocusNowPlayingDock
              playerState={playerState}
              isTrackLoading={isTrackLoading}
              isPlaying={isPlaying}
              onTogglePlayback={handleTogglePlayback}
              onNext={handleNext}
              onOpenLibrary={() => setIsFocusView(false)}
            />
          ) : isLyricsOpen && !isWide ? (
            <NowPlayingMiniDock
              playerState={playerState}
              isTrackLoading={isTrackLoading}
              isPlaying={isPlaying}
              dragPosition={dragPosition}
              onTogglePlayback={handleTogglePlayback}
              onPrevious={handlePrevious}
              onNext={handleNext}
              onSeekPreview={setDragPosition}
              onSeekCommit={handleSeekCommit}
              onCloseLyrics={() => setIsLyricsOpen(false)}
              onOpenImmersive={() => setIsImmersiveOpen(true)}
            />
          ) : (
            (isTrackLoading || playerState?.current) && (
              <NowPlaying
                playerState={playerState}
                lyricsDoc={lyricsDoc}
                isTrackLoading={isTrackLoading}
                isPlaying={isPlaying}
                isLooping={isLooping}
                radioEnabled={radioEnabled}
                shuffleEnabled={shuffleEnabled}
                isFavorite={!!playerState?.current && favoriteIds.has(playerState.current.id)}
                dragPosition={dragPosition}
                sleepTimer={sleepTimer}
                onSetSleepTimer={setSleepTimer}
                onTogglePlayback={handleTogglePlayback}
                onToggleLoop={handleToggleLoop}
                onToggleRadio={handleToggleRadio}
                onToggleShuffle={handleToggleShuffle}
                onToggleFavorite={handleToggleFavorite}
                onStop={handleStop}
                onNext={handleNext}
                onPrevious={handlePrevious}
                onToggleQueue={handleToggleQueue}
                isQueueOpen={isQueueOpen}
                queueCount={queue.length}
                onToggleLyrics={handleToggleLyrics}
                isLyricsOpen={isLyricsOpen}
                onSeekPreview={setDragPosition}
                onSeekCommit={handleSeekCommit}
                onVolumePreview={handleVolumePreview}
                onVolumeCommit={handleVolumeCommit}
                onToggleMute={handleToggleMute}
                volume={volume}
                liveLyric={currentHeroLyric}
                onSelectPreset={handleSelectPreset}
                onCycleSpeed={handleCycleSpeed}
                onOpenImmersive={() => setIsImmersiveOpen(true)}
              />
            )
          )}

          {/* Barra inferior Liquid Glass 2-Tabs + Focus para ventana compacta (<768px) */}
          {!isWide && !isFocusView && (
            <nav
              aria-label="Navegación compacta"
              className="liquid-glass-chrome mx-auto flex w-full max-w-sm items-center justify-around rounded-full p-1"
            >
              <button
                type="button"
                onClick={() => {
                  clearSearchView();
                  setIsLyricsOpen(false);
                  setIsQueueOpen(false);
                  setMainTab("explore");
                }}
                className={cn(
                  "flex flex-1 items-center justify-center gap-1.5 rounded-full py-1.5 text-xs font-semibold transition-all cursor-pointer",
                  mainTab === "explore" && !isLyricsOpen && !isQueueOpen
                    ? "bg-[#00f5dc]/20 text-[#00f5dc]"
                    : "text-white/75 hover:text-white",
                )}
              >
                <Compass className="size-3.5" />
                <span>Explorar</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  clearSearchView();
                  setIsLyricsOpen(false);
                  setIsQueueOpen(false);
                  setMainTab("library");
                }}
                className={cn(
                  "flex flex-1 items-center justify-center gap-1.5 rounded-full py-1.5 text-xs font-semibold transition-all cursor-pointer",
                  mainTab === "library" && !isLyricsOpen && !isQueueOpen
                    ? "bg-[#00f5dc]/20 text-[#00f5dc]"
                    : "text-white/75 hover:text-white",
                )}
              >
                <Library className="size-3.5" />
                <span>Mi Música</span>
              </button>
              <button
                type="button"
                onClick={() => setIsFocusView(true)}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-full py-1.5 text-xs font-semibold text-white/75 hover:text-white transition-all cursor-pointer"
              >
                <Timer className="size-3.5 text-amber-300" />
                <span>Focus</span>
              </button>
            </nav>
          )}
        </div>
      </GlassPanel>

      {/* Modo Inmersivo Teatro a Pantalla Completa estilo Apple Music */}
      {isImmersiveOpen && (
        <ImmersivePlayer
          currentTrack={playerState?.current ?? null}
          playerState={playerState}
          lyricsDoc={lyricsDoc}
          isLyricsLoading={isLyricsLoading}
          isPlaying={isPlaying}
          isLooping={isLooping}
          radioEnabled={radioEnabled}
          shuffleEnabled={shuffleEnabled}
          isFavorite={!!playerState?.current && favoriteIds.has(playerState.current.id)}
          dragPosition={dragPosition}
          volume={volume}
          onTogglePlayback={handleTogglePlayback}
          onToggleLoop={handleToggleLoop}
          onToggleRadio={handleToggleRadio}
          onToggleShuffle={handleToggleShuffle}
          onToggleFavorite={handleToggleFavorite}
          onPrevious={handlePrevious}
          onNext={handleNext}
          onSeekPreview={setDragPosition}
          onSeekCommit={handleSeekCommit}
          onVolumePreview={handleVolumePreview}
          onVolumeCommit={handleVolumeCommit}
          onToggleMute={handleToggleMute}
          onSelectPreset={handleSelectPreset}
          onClose={() => setIsImmersiveOpen(false)}
          requestLyrics={requestLyrics}
        />
      )}

      {/* Centro de Comandos y Atajos Spotlight */}
      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        onSearch={runSearch}
        onPlayTrack={handlePlay}
        onTogglePlayback={handleTogglePlayback}
        onNext={handleNext}
        onPrevious={handlePrevious}
        onToggleMute={handleToggleMute}
        onToggleLoop={handleToggleLoop}
        onSetVolume={handleVolumeCommit}
        onSelectPreset={handleSelectPreset}
        onToggleFocus={() => setIsFocusView((prev) => !prev)}
        onToggleImmersive={() => setIsImmersiveOpen((prev) => !prev)}
        onToggleLyrics={handleToggleLyrics}
        isLyricsOpen={isLyricsOpen}
        onToggleQueue={handleToggleQueue}
        onToggleRadio={handleToggleRadio}
        onToggleShuffle={handleToggleShuffle}
        onSetSleepMinutes={(mins) =>
          setSleepTimer(mins === null ? SLEEP_TIMER_OFF : startMinutesSleepTimer(mins))
        }
        onFocusSearch={() => {
          if (isFocusView) setIsFocusView(false);
          window.setTimeout(() => searchInputRef.current?.focus(), 0);
        }}
        isMac={IS_MAC}
        recentTracks={recentTracks}
        playerState={playerState}
      />

      {/* Diálogo de primera vez al ocultar en la bandeja del sistema */}
      <Dialog.Root open={isTrayHintOpen} onOpenChange={setIsTrayHintOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md animate-in fade-in duration-150" />
          <Dialog.Content
            role="dialog"
            aria-modal="true"
            aria-label="Cadence en la bandeja del sistema"
            className="fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-[360px] -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-white/15 bg-[#0e141f]/95 p-4 text-white shadow-2xl outline-none flex flex-col gap-3.5 animate-in fade-in zoom-in-95 duration-150"
          >
            <Dialog.Title className="text-sm font-semibold text-white">
              Minimizar a la bandeja del sistema
            </Dialog.Title>
            <Dialog.Description className="text-xs leading-relaxed text-white/75">
              Cadence seguirá sonando en la bandeja del sistema. Para cerrarla del todo: clic derecho en el icono de la bandeja → Salir de Cadence
            </Dialog.Description>
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  markTrayHintSeen(window.localStorage);
                  setIsTrayHintOpen(false);
                  quit().catch(console.error);
                }}
                className="min-h-8 rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-white/80 hover:bg-rose-500/20 hover:border-rose-400/40 hover:text-rose-200 transition-colors cursor-pointer"
              >
                Salir ahora
              </button>
              <button
                type="button"
                onClick={() => {
                  markTrayHintSeen(window.localStorage);
                  setIsTrayHintOpen(false);
                  getCurrentWindow().hide().catch(console.error);
                }}
                className="min-h-8 rounded-xl bg-[#00f5dc] px-3 py-1.5 text-xs font-semibold text-[#022c22] hover:bg-[#00f5dc]/90 transition-colors cursor-pointer"
              >
                Entendido, ocultar
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Notificación Toast con Deshacer */}
      <ToastNotification toast={toast} onClose={() => setToast(null)} />

      {/* Aviso de nueva versión (solo en la app instalada) */}
      <UpdateNotice />
    </main>
  );
}

export default App;
