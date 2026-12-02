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
  Clock,
  Heart,
  History,
  Headphones,
  Link2,
  Loader2,
  Maximize2,
  Minus,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { GlassButton, MeshBackground, GlassPanel } from "@/components/ui/liquid-glass";
import {
  FocusNowPlayingDock,
  FocusStudio,
  FocusWidget,
} from "@/components/focus/FocusStudio";
import { QueuePanel } from "@/components/library/QueuePanel";
import { RecentTrackItem } from "@/components/library/RecentTrackItem";
import { SearchResultItem } from "@/components/library/SearchResultItem";
import { LyricsPanel } from "@/components/lyrics/LyricsPanel";
import { AlbumHero } from "@/components/player/AlbumHero";
import { ImmersivePlayer } from "@/components/player/ImmersivePlayer";
import { NowPlaying } from "@/components/player/NowPlaying";
import { NowPlayingMiniDock } from "@/components/player/NowPlayingMiniDock";
import { CommandPalette } from "@/components/ui/CommandPalette";
import { ToastNotification, type ToastMessage } from "@/components/ui/ToastNotification";
import { useAppShortcuts } from "@/hooks/useAppShortcuts";
import { useDesktopWindow } from "@/hooks/useDesktopWindow";
import { UpdateNotice } from "@/components/ui/UpdateNotice";
import { FAVORITES_STORAGE_KEY, parseFavorites, toggleFavorite } from "@/lib/favorites";
import { cn } from "@/lib/utils";
import {
  formatDuration,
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
  clearQueue,
  playQueueItem,
  setRadio,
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
  STARTER_CHIPS,
  shouldShowTrayHint,
  markTrayHintSeen,
} from "./lib/ux";
import { playbackPosition, usePlaybackSelector } from "@/lib/playback-position";

const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
const POLL_INTERVAL_MS = 5000; // Fallback polling every 5s
const RECENT_STORAGE_KEY = "cadence_recent_tracks";
// Tras un seek, ignoramos los `Progress` que aún traen la posición vieja
// (mpv tarda uno o dos ticks en reflejar el salto) para que el thumb no
// rebote visualmente.
const SEEK_GUARD_MS = 1200;

// ===== Main App =====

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
  // Estado completo leído del backend: su posición es la autoritativa.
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
  const [homeTab, setHomeTab] = useState<"recent" | "favorites">("recent");
  // Última sesión guardada por el backend: se ofrece "Continuar" sin reproducir solo.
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

  const searchInputRef = useRef<HTMLInputElement>(null);
  const playerStateRef = useRef<PlayerState | null>(null);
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
  }, []);

  const { isWide, isMaximized, handleToggleMaximize, isDragOver } = useDesktopWindow(handlePlay);

  useEffect(() => {
    playerStateRef.current = playerState;
  }, [playerState]);

  useEffect(() => {
    prevVolumeRef.current = prevVolume;
  }, [prevVolume]);

  useEffect(() => {
    searchInputRef.current?.focus();

    // Cargar historial reciente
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

    // Cargar cola inicial y focus
    getQueue().then(setQueue).catch(console.error);
    focusOwner.current.read(getFocusState).catch(console.error);
    const unlistenFocusPromise = listenFocusEvents((state) => focusOwner.current.event(state));

    // Health check inicial
    health()
      .then((h) => {
        const diagnostic = formatHealthDiagnostic(h);
        if (diagnostic) {
          setError(diagnostic);
        }
      })
      .catch((err) => console.error("health() check failed:", err));

    let isMounted = true;

    // Suscribirse a eventos del orquestador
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

    // Suscribirse a eventos Tauri (para que el backend emita)
    subscribeEvents().catch((err) => console.error("subscribeEvents failed:", err));

    // Suscribirse a eventos de letras
    const unlistenLyricsPromise = listenLyricsEvents((event: LyricsEvent) => {
      lyricsOwner.current.event(event);
    });

    // Fallback polling (cada 5s) solo para recovery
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

  // Manejar eventos del orquestador
  const handleOrchestratorEvent = useCallback((event: OrchestratorEvent) => {
    switch (event.type) {
      case "Progress":
        // La posición va a `playbackPosition` (fuera del estado de React) para
        // que el tick de 2 Hz no re-renderice toda la app. Mientras se arrastra
        // el slider, NowPlaying ignora esto y usa `dragPosition`.
        {
          const guard = seekGuardRef.current;
          let position = event.data.position_seconds;
          if (guard) {
            if (Date.now() - guard.at > SEEK_GUARD_MS) {
              seekGuardRef.current = null;
            } else if (Math.abs(position - guard.target) > 1.5) {
              // mpv todavía reporta la posición anterior al seek.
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
      case "SpeedChanged":
        setPlayerState((prev) => (prev ? { ...prev, speed: event.data } : prev));
        break;
      case "PlaybackError":
        setError(event.data);
        readPlayerState().catch(console.error);
        break;
      case "TrackStarted":
        // Recuperación del mismo stream (orchestrator recovery): el backend no
        // pide letras otra vez, así que reiniciar aquí dejaba el spinner girando
        // para siempre. Se conserva el estado de letras de esa pista.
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
      return next;
    });
  }, [lyricsDoc, playerState?.current]);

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
      // mpv lo rechazó: el backend sigue informando el valor aplicado de
      // verdad, así que se re-lee para quitar el resaltado optimista.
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
      // mpv lo rechazó: el backend sigue informando el valor aplicado de
      // verdad, así que se re-lee para quitar el resaltado optimista.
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
      const updated = [track, ...filtered].slice(0, 8);
      try {
        localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(updated));
      } catch (e) {
        console.error("Error al guardar historial:", e);
      }
      return updated;
    });
  }

  // Favoritos: estable para que las filas memoizadas no se re-rendericen.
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
  const favoriteIds = useMemo(() => new Set(favorites.map((t) => t.id)), [favorites]);

  const handleToggleRadio = useCallback(async () => {
    const next = !(playerStateRef.current?.radio_enabled ?? false);
    setPlayerState((prev) => (prev ? { ...prev, radio_enabled: next } : prev));
    try {
      await setRadio(next);
      setToast({
        id: `radio-${Date.now()}`,
        text: next ? "Radio activada" : "Radio desactivada",
      });
    } catch (err) {
      setError(String(err));
      readPlayerState().catch(console.error);
    }
  }, [readPlayerState]);

  // En cuanto suena algo, la tarjeta "Continuar" deja de tener sentido.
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

  // Referencia estable a la última versión de handlePlay: las filas
  // memoizadas la reciben sin re-renderizarse en cada tick de progreso.
  const handlePlayRef = useRef<(track: SearchResult) => Promise<void>>(async () => {});
  const playTrack = useCallback((track: SearchResult) => {
    void handlePlayRef.current(track);
  }, []);

  async function handlePlay(track: SearchResult) {
    // Cada clic invalida los anteriores: si A termina después de pedir B, A no
    // debe quitar el spinner de B ni mostrar su error.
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
    // Optimista: el icono responde al instante; el evento/estado confirma.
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

  /** Preview local: el slider se mueve sin saturar el IPC de mpv. */
  function handleVolumePreview(level: number) {
    const volume = Math.round(level);
    if (volume > 0) {
      setPrevVolume(volume);
    }
    setPlayerState((prev) => (prev ? { ...prev, volume } : prev));
  }

  /** Commit al soltar el slider: aquí sí hablamos con mpv. */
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
  const isTrackLoading = loadingTrackId !== null;

  // Memoized derived values
  const searchResults = useMemo(() => results, [results]);
  const recentTracksMemo = useMemo(() => recentTracks, [recentTracks]);
  // Sin recientes, la pestaña "Recientes" no tendría nada: se muestran favoritos.
  const libraryTab = homeTab === "recent" && recentTracksMemo.length === 0 ? "favorites" : homeTab;
  const libraryList = libraryTab === "favorites" ? favorites : recentTracksMemo;
  const albumPalette = useAlbumPalette(playerState?.current?.thumbnail_url);
  // Selector: App solo se re-renderiza cuando cambia la línea, no a 2 Hz.
  const currentHeroLyric = usePlaybackSelector((positionSeconds) => {
    const lines = lyricsDoc?.lines ?? [];
    if (!lines.length || !lyricsDoc?.synced) return null;
    const idx = findActiveLineIndex(lines, positionSeconds, lyricsDoc?.offset_ms ?? 0);
    return idx >= 0 && lines[idx]?.text?.trim() ? lines[idx].text : null;
  });

  return (
    <main className="flex h-screen w-screen">
      <MeshBackground playing={isPlaying} palette={albumPalette} />
      <GlassPanel pressed={false} className="relative flex h-full w-full flex-col gap-3 rounded-none border-0 px-4 pt-2 pb-4 overflow-hidden">
        {isDragOver && (
          <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black/85 backdrop-blur-md border-2 border-dashed border-teal-400 select-none animate-in fade-in duration-150">
            <Headphones className="size-12 text-teal-300 animate-bounce" />
            <div className="text-center">
              <p className="text-sm font-semibold text-white">Suelta canciones aquí</p>
              <p className="text-xs text-white/70">Reproducción instantánea (.mp3, .flac, .wav, .m4a, .opus)</p>
            </div>
          </div>
        )}
        {/* Barra superior con arrastre nativo y controles Apple Glass */}
        <header
          data-tauri-drag-region
          className="flex items-center justify-between pt-0.5 pb-1 cursor-grab active:cursor-grabbing select-none"
        >
          <div className="flex items-center gap-2" data-tauri-drag-region>
            <div className="flex items-center gap-1.5">
              <span
                className={cn(
                  "size-2 rounded-full transition-all duration-300",
                  isPlaying
                    ? "bg-teal-400 shadow-[0_0_8px_#2dd4bf] animate-pulse"
                    : "bg-white/25",
                )}
              />
              <span className="text-xs font-semibold tracking-wider uppercase text-foreground/85">
                Cadence
              </span>
            </div>
            {isLooping && (
              <span className="liquid-pill px-2 py-0.5 text-[11px] font-medium text-teal-300">
                Loop
              </span>
            )}

            {/* Acceso rápido a Command Palette */}
            <button
              type="button"
              onClick={() => setIsCommandPaletteOpen(true)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/5 hover:bg-white/10 active:scale-95 border border-white/10 text-[11px] font-medium text-white/75 hover:text-white transition-all cursor-pointer"
              title={IS_MAC ? "Abrir comandos (⌘K)" : "Abrir comandos (Ctrl+K)"}
            >
              <Sparkles className="size-3 text-teal-300" />
              <span className="hidden sm:inline">Comandos</span>
              <kbd className="hidden min-[460px]:inline text-[11px] font-mono text-white/80 border border-white/20 rounded px-1">{IS_MAC ? "⌘K" : "Ctrl+K"}</kbd>
            </button>
          </div>

          <FocusWidget
            focusState={focusState}
            isActive={isFocusView}
            onOpen={() => setIsFocusView(true)}
            onStart={handleStartFocus}
            onPause={handlePauseFocus}
          />

          <div className="flex items-center gap-1 shrink-0">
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

        {isFocusView ? (
          focusState ? (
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
              <Loader2 className="size-5 animate-spin text-teal-300" />
              <p className="text-xs text-white/70">Preparando Focus Studio…</p>
            </div>
          )
        ) : (
          /* Layout Principal: Modo Compacto (< 768px) o Split View Apple Music (>= 768px) */
          <div className="flex-1 min-h-0 flex flex-col md:flex-row gap-3.5 overflow-hidden">
            {/* Columna Biblioteca / Búsqueda (Visible en modo ancho o cuando las letras no están activas) */}
            {(!isLyricsOpen || isWide) && (
              <div className={cn(
                "flex flex-col min-h-0 gap-3 overflow-hidden transition-all duration-300",
                isWide && isLyricsOpen ? "flex-1 md:w-[54%] lg:w-[56%]" : "flex-1 w-full"
              )}>
                {/* Buscador de vidrio líquido */}
                <div className="relative flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-white/60" />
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
                        "h-10 pl-9 rounded-xl bg-white/[0.06] backdrop-blur-md border-white/10 hover:border-white/20 focus-visible:border-teal-400/50 focus-visible:ring-2 focus-visible:ring-teal-400/20 text-xs transition-all placeholder:text-white/60",
                        isYoutubeUrl || isLocalAudioPath ? "pr-24" : "pr-9",
                      )}
                    />
                    {isYoutubeUrl && (
                      <div className="absolute right-9 top-1/2 -translate-y-1/2 flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-teal-400/20 border border-teal-400/30 text-[11px] text-teal-300 pointer-events-none select-none">
                        <Link2 className="size-3" />
                        <span>Enlace</span>
                      </div>
                    )}
                    {isLocalAudioPath && (
                      <div className="absolute right-9 top-1/2 -translate-y-1/2 flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-400/20 border border-emerald-400/30 text-[11px] text-emerald-300 pointer-events-none select-none">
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
                        className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-white/60 hover:text-white transition-colors"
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
                  >
                    {isSearching ? (
                      <Loader2 className="size-4 animate-spin text-teal-300" />
                    ) : (
                      <Search className="size-4 text-white/80" />
                    )}
                  </GlassButton>
                </div>

                {error && (
                  <div className="flex items-center justify-between gap-2 rounded-lg bg-rose-500/15 border border-rose-500/30 px-3 py-1.5 text-xs text-rose-200" role="alert">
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
                    className="flex items-center gap-2 rounded-lg bg-amber-400/15 border border-amber-400/30 px-3 py-1.5 text-xs text-amber-200"
                    role="status"
                    aria-live="polite"
                  >
                    <Loader2 className="size-3.5 shrink-0 animate-spin" />
                    <span className="flex-1">
                      Reconectando con el reproductor… la reproducción se reanudará sola.
                    </span>
                  </div>
                )}

                {isQueueOpen ? (
                  <QueuePanel
                    queue={queue}
                    currentTrackId={playerState?.current?.id}
                    onPlayItem={handlePlayQueueItem}
                    onRemoveItem={handleRemoveFromQueue}
                    onClearQueue={handleClearQueue}
                    onClose={() => setIsQueueOpen(false)}
                    radioEnabled={playerState?.radio_enabled ?? false}
                    onToggleRadio={handleToggleRadio}
                  />
                ) : (
                  <>
                    {/* Skeleton Shimmer mientras busca sin resultados previos */}
                    {isSearching && results.length === 0 && (
                      <div
                        className="flex min-h-0 flex-1 flex-col gap-1.5 pr-1 animate-in fade-in duration-150"
                        aria-label="Buscando pistas"
                      >
                        {Array.from({ length: 5 }).map((_, idx) => (
                          <div
                            key={idx}
                            className="flex w-full items-center gap-3 rounded-xl p-2 bg-white/[0.03] border border-white/[0.06] animate-pulse"
                            style={{ animationDelay: `${idx * 75}ms` }}
                          >
                            <div className="size-10 shrink-0 rounded-lg bg-white/10" />
                            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                              <div className="h-3 w-3/4 rounded-md bg-white/10" />
                              <div className="h-2.5 w-2/5 rounded-md bg-white/[0.06]" />
                            </div>
                            <div className="h-2.5 w-8 shrink-0 rounded-md bg-white/[0.06]" />
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Resultados de Búsqueda */}
                    {results.length > 0 && (
                      <div className="flex min-h-0 flex-1 flex-col gap-2">
                        {isSearching && (
                          <div
                            className="flex items-center gap-2 px-1 text-xs text-teal-300"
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
                          <ol className="flex flex-col gap-1.5 pb-32">
                            {searchResults.map((track, index) => {
                              const isCurrentItemLoading = loadingTrackId === track.id;
                              const isCurrentTrackPlaying = playerState?.current?.id === track.id;

                              return (
                                <SearchResultItem
                                  key={track.id}
                                  track={track}
                                  isSelected={index === selectedIndex}
                                  isPlaying={isCurrentTrackPlaying}
                                  isLoading={isCurrentItemLoading}
                                  index={index}
                                  onPlay={playTrack}
                                  onAddToQueue={handleAddToQueue}
                                  isFavorite={favoriteIds.has(track.id)}
                                  onToggleFavorite={handleToggleFavorite}
                                  onHover={setSelectedIndex}
                                />
                              );
                            })}
                          </ol>
                        </ScrollArea>

                        <footer className="flex flex-wrap items-center gap-3 pt-1 text-[11px] text-white/70">
                          <span className="flex items-center gap-1">
                            <kbd className="rounded bg-white/10 px-1 py-0.2 font-mono text-[11px] text-white/80">
                              ↑↓
                            </kbd>
                            Navegar
                          </span>
                          <span className="flex items-center gap-1">
                            <kbd className="rounded bg-white/10 px-1 py-0.2 font-mono text-[11px] text-white/80">
                              Enter
                            </kbd>
                            Reproducir
                          </span>
                          <span className="flex items-center gap-1">
                            <kbd className="rounded bg-white/10 px-1 py-0.2 font-mono text-[11px] text-white/80">
                              Espacio
                            </kbd>
                            Play/Pausa
                          </span>
                          <span className="flex items-center gap-1">
                            <kbd className="rounded bg-white/10 px-1 py-0.2 font-mono text-[11px] text-white/80">
                              N / P
                            </kbd>
                            Sig/Ant
                          </span>
                          <span className="flex items-center gap-1">
                            <kbd className="rounded bg-white/10 px-1 py-0.2 font-mono text-[11px] text-white/80">
                              Q
                            </kbd>
                            Cola
                          </span>
                          <span className="flex items-center gap-1">
                            <kbd className="rounded bg-white/10 px-1 py-0.2 font-mono text-[11px] text-white/80">
                              Esc
                            </kbd>
                            Limpiar
                          </span>
                        </footer>
                      </div>
                    )}

                    {/* Album Hero banner estilo Apple Music cuando hay pista activa y no hay búsqueda */}
                    {!isSearching && results.length === 0 && resultsQuery === "" && playerState?.current && (
                      <AlbumHero
                        currentTrack={playerState.current}
                        isPlaying={isPlaying}
                        isLooping={isLooping}
                        isLyricsOpen={isLyricsOpen}
                        palette={albumPalette}
                        currentLyric={currentHeroLyric}
                        onTogglePlayback={handleTogglePlayback}
                        onToggleLoop={handleToggleLoop}
                        onToggleLyrics={handleToggleLyrics}
                        onOpenImmersive={() => setIsImmersiveOpen(true)}
                        isFavorite={favoriteIds.has(playerState.current.id)}
                        onToggleFavorite={handleToggleFavorite}
                      />
                    )}

                    {/* Continuar la última sesión (no se reproduce sola al abrir) */}
                    {!isSearching && results.length === 0 && resultsQuery === "" && !playerState?.current && lastSession && (
                      <div className="flex shrink-0 items-center gap-3 rounded-2xl border border-teal-400/25 bg-teal-400/[0.06] p-2.5 animate-in fade-in duration-200">
                        <div className="relative size-10 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-white/5 flex items-center justify-center">
                          {lastSession.track.thumbnail_url ? (
                            <img src={lastSession.track.thumbnail_url} alt="" className="size-full object-cover" />
                          ) : (
                            <History className="size-4 text-teal-300" />
                          )}
                        </div>
                        <div className="flex min-w-0 flex-1 flex-col">
                          <span className="text-[11px] font-medium text-teal-300">Última sesión</span>
                          <span className="truncate text-xs font-medium text-white/90" title={lastSession.track.title}>
                            {lastSession.track.title}
                          </span>
                          {lastSession.position_seconds >= 5 && (
                            <span className="text-[11px] text-white/65">
                              en {formatDuration(lastSession.position_seconds)}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={handleResumeSession}
                          disabled={loadingTrackId !== null}
                          className="shrink-0 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-black transition-all hover:bg-white/90 active:scale-95 disabled:opacity-60 cursor-pointer"
                        >
                          Continuar
                        </button>
                        <button
                          type="button"
                          onClick={() => setLastSession(null)}
                          aria-label="Descartar la última sesión"
                          className="shrink-0 rounded-full p-1 text-white/60 hover:text-white transition-colors cursor-pointer"
                        >
                          <X className="size-3.5" />
                        </button>
                      </div>
                    )}

                    {/* Historial Reciente (cuando no hay búsqueda activa) */}
                    {!isSearching && results.length === 0 && resultsQuery === "" && (recentTracksMemo.length > 0 || favorites.length > 0) && (
                      <div className="flex min-h-0 flex-1 flex-col gap-2">
                        <div className="flex items-center justify-between px-1">
                          <div role="tablist" aria-label="Biblioteca" className="flex items-center gap-1">
                            {([
                              ["recent", "Recientes", Clock, "text-teal-400"],
                              ["favorites", `Favoritos${favorites.length ? ` (${favorites.length})` : ""}`, Heart, "text-rose-400"],
                            ] as const).map(([tab, label, Icon, iconColor]) => (
                              <button
                                key={tab}
                                type="button"
                                role="tab"
                                aria-selected={libraryTab === tab}
                                onClick={() => setHomeTab(tab)}
                                className={cn(
                                  "flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer",
                                  libraryTab === tab
                                    ? "bg-white/10 text-white"
                                    : "text-white/65 hover:text-white",
                                )}
                              >
                                <Icon className={cn("size-3.5", iconColor)} />
                                {label}
                              </button>
                            ))}
                          </div>
                          {libraryTab === "recent" && recentTracksMemo.length > 0 && (
                            <button
                              type="button"
                              onClick={clearRecent}
                              className="text-[11px] text-white/70 hover:text-white transition-colors cursor-pointer"
                            >
                              Limpiar
                            </button>
                          )}
                        </div>
                        {libraryList.length === 0 ? (
                          <p className="px-2 pt-6 text-center text-[11px] text-white/65">
                            {libraryTab === "favorites"
                              ? "Pulsa el corazón de una canción para guardarla aquí."
                              : "Aún no has escuchado nada."}
                          </p>
                        ) : (
                        <ScrollArea className="min-h-0 flex-1 pr-1">
                          <ol className="flex flex-col gap-1.5 pb-32">
                            {libraryList.map((track) => {
                              const isCurrentItemLoading = loadingTrackId === track.id;
                              const isCurrentTrackPlaying = playerState?.current?.id === track.id;

                              return (
                                <RecentTrackItem
                                  key={track.id}
                                  track={track}
                                  isPlaying={isCurrentTrackPlaying}
                                  isLoading={isCurrentItemLoading}
                                  onPlay={playTrack}
                                  onAddToQueue={handleAddToQueue}
                                  isFavorite={favoriteIds.has(track.id)}
                                  onToggleFavorite={handleToggleFavorite}
                                />
                              );
                            })}
                          </ol>
                        </ScrollArea>
                        )}
                      </div>
                    )}

                    {/* Sin resultados de búsqueda */}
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

                    {/* Pantalla vacía inicial accionable cuando no hay nada en reproducción ni historial */}
                    {!isSearching && results.length === 0 && resultsQuery === "" && !playerState?.current && recentTracksMemo.length === 0 && favorites.length === 0 && (
                      <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center px-4 py-6 select-none">
                        <div className="size-12 rounded-2xl liquid-pill flex items-center justify-center text-teal-300 shadow-lg">
                          <Headphones className="size-6" />
                        </div>
                        <div className="flex flex-col gap-1.5">
                          <h1 className="text-sm font-semibold text-white">
                            ¿Qué quieres escuchar hoy?
                          </h1>
                          <p className="text-xs text-white/70 max-w-[270px] leading-relaxed">
                            Escribe un artista o pega un enlace de YouTube y pulsa{" "}
                            <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[11px] text-white/85 border border-white/15">
                              Enter
                            </kbd>
                          </p>
                        </div>
                        <div className="flex max-w-[320px] flex-wrap items-center justify-center gap-2">
                          {STARTER_CHIPS.map((chip) => (
                            <button
                              key={chip.id}
                              type="button"
                              onClick={() => {
                                setQuery(chip.query);
                                runSearch(chip.query);
                              }}
                              className="min-h-8 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-white/90 transition-colors hover:border-teal-400/40 hover:bg-teal-400/15 hover:text-teal-200 cursor-pointer"
                            >
                              {chip.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Columna Derecha / Split View de Letras (Visible cuando las letras estén activas) */}
            {isLyricsOpen && (
              <div className={cn(
                "min-h-0 flex flex-col transition-all duration-300",
                isWide ? "flex-1 md:w-[46%] lg:w-[44%] animate-in fade-in slide-in-from-right-4 duration-300" : "flex-1 w-full"
              )}>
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

        {/* Dock Flotante de Música: Superpuesto e isla de vidrio sobre las canciones */}
        {isFocusView ? (
          <FocusNowPlayingDock
            playerState={playerState}
            isTrackLoading={isTrackLoading}
            isPlaying={isPlaying}
            onTogglePlayback={handleTogglePlayback}
            onNext={handleNext}
            onOpenLibrary={() => setIsFocusView(false)}
          />
        ) : (isLyricsOpen && !isWide) ? (
          <div className="pointer-events-none absolute bottom-3.5 inset-x-0 z-30 flex justify-center px-3 sm:px-4">
            <div className="pointer-events-auto w-full max-w-lg transition-all duration-300">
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
            </div>
          </div>
        ) : (
          (isTrackLoading || playerState?.current) && (
            <div className="pointer-events-none absolute bottom-3.5 inset-x-0 z-30 flex justify-center px-3 sm:px-4">
              <div className="pointer-events-auto w-full max-w-2xl transition-all duration-300">
                <NowPlaying
                  playerState={playerState}
                  isTrackLoading={isTrackLoading}
                  isPlaying={isPlaying}
                  isLooping={isLooping}
                  dragPosition={dragPosition}
                  onTogglePlayback={handleTogglePlayback}
                  onToggleLoop={handleToggleLoop}
                  onStop={handleStop}
                  onNext={handleNext}
                  onPrevious={handlePrevious}
                  onToggleQueue={() => setIsQueueOpen((prev) => !prev)}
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
              </div>
            </div>
          )
        )}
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
          dragPosition={dragPosition}
          volume={volume}
          onTogglePlayback={handleTogglePlayback}
          onToggleLoop={handleToggleLoop}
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
        onToggleQueue={() => setIsQueueOpen((prev) => !prev)}
        onToggleRadio={handleToggleRadio}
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
                className="min-h-8 rounded-xl bg-teal-400 px-3 py-1.5 text-xs font-semibold text-[#022c22] hover:bg-teal-300 transition-colors cursor-pointer"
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