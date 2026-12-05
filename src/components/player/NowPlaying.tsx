import React, { useEffect, useState } from "react";
import {
  Headphones,
  ListMusic,
  Loader2,
  Mic2,
  Moon,
  Pause,
  Play,
  Radio,
  Repeat,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
} from "lucide-react";
import { FavoriteButton } from "@/components/ui/FavoriteButton";
import { InteractiveTimeline } from "@/components/ui/InteractiveTimeline";
import { GlassButton, SpecularRing } from "@/components/ui/liquid-glass";
import { Slider } from "@/components/ui/slider";
import { extractDominantColor } from "@/lib/album-color";
import { safeDuration, safePosition } from "@/lib/playback";
import {
  formatSleepBadge,
  SLEEP_TIMER_MINUTES,
  SLEEP_TIMER_OFF,
  startEndOfTrackSleepTimer,
  startMinutesSleepTimer,
  type SleepTimerState,
} from "@/lib/sleep-timer";
import type { AudioPreset, LyricsDoc, PlayerState, SearchResult } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { usePlaybackPosition } from "@/lib/playback-position";

const AUDIO_PRESETS: { id: AudioPreset; label: string; icon: string }[] = [
  { id: "normal", label: "Normal", icon: "✨" },
  { id: "lofi", label: "Lo-Fi", icon: "☕" },
  { id: "bass_boost", label: "Bass", icon: "🔊" },
  { id: "loudnorm", label: "Loudnorm", icon: "⚖️" },
  { id: "slowed_reverb", label: "Slowed", icon: "🌙" },
  { id: "nightcore", label: "Nightcore", icon: "⚡" },
];

export interface NowPlayingProps {
  playerState: PlayerState | null;
  lyricsDoc?: LyricsDoc | null;
  isTrackLoading: boolean;
  isPlaying: boolean;
  isLooping: boolean;
  radioEnabled?: boolean;
  shuffleEnabled?: boolean;
  isFavorite?: boolean;
  dragPosition: number | null;
  sleepTimer?: SleepTimerState;
  onSetSleepTimer?: (next: SleepTimerState) => void;
  onTogglePlayback: () => void;
  onToggleLoop: () => void;
  onToggleRadio?: () => void;
  onToggleShuffle?: () => void;
  onToggleFavorite?: (track: SearchResult) => void;
  onStop: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onToggleQueue: () => void;
  isQueueOpen: boolean;
  queueCount: number;
  onToggleLyrics?: () => void;
  isLyricsOpen?: boolean;
  onSelectPreset: (preset: AudioPreset) => void;
  onCycleSpeed: () => void;
  onSeekPreview: (position: number) => void;
  onSeekCommit: (position: number) => void;
  onVolumePreview: (level: number) => void;
  onVolumeCommit: (level: number) => void;
  onToggleMute: () => void;
  volume: number;
  liveLyric?: string | null;
  onOpenImmersive?: () => void;
}

export const NowPlaying = React.memo(function NowPlaying({
  playerState,
  lyricsDoc,
  isTrackLoading,
  isPlaying,
  isLooping,
  radioEnabled = false,
  shuffleEnabled = false,
  isFavorite = false,
  dragPosition,
  sleepTimer = SLEEP_TIMER_OFF,
  onSetSleepTimer,
  onTogglePlayback,
  onToggleLoop,
  onToggleRadio,
  onToggleShuffle,
  onToggleFavorite,
  onStop,
  onNext,
  onPrevious,
  onToggleQueue,
  isQueueOpen,
  queueCount,
  onToggleLyrics,
  isLyricsOpen,
  onSeekPreview,
  onSeekCommit,
  onVolumePreview,
  onVolumeCommit,
  onToggleMute,
  volume,
  liveLyric,
  onSelectPreset,
  onCycleSpeed,
  onOpenImmersive,
}: NowPlayingProps) {
  const [showAudioFx, setShowAudioFx] = useState(false);
  const [showSleepMenu, setShowSleepMenu] = useState(false);
  const current = playerState?.current;
  const duration = safeDuration(
    playerState?.duration_seconds && playerState.duration_seconds > 0
      ? playerState.duration_seconds
      : current?.duration_seconds ?? 0,
  );
  const livePosition = usePlaybackPosition();
  const position = safePosition(dragPosition ?? livePosition, duration);
  const [albumColor, setAlbumColor] = useState<string | null>(null);
  const sleepBadge = formatSleepBadge(sleepTimer);

  useEffect(() => {
    const url = current?.thumbnail_url;
    if (!url) {
      setAlbumColor(null);
      return;
    }
    extractDominantColor(url).then(setAlbumColor);
  }, [current?.thumbnail_url]);

  return (
    <div
      className="liquid-glass-chrome relative flex flex-col gap-2 rounded-[20px] p-2.5 sm:px-3.5 sm:py-2.5"
      role="region"
      aria-label="Reproductor flotante"
    >
      {isTrackLoading && !current && (
        <div className="flex items-center gap-2 py-1 text-xs text-[#00f5dc]" role="status">
          <Loader2 className="size-3.5 animate-spin" />
          <span>Cargando pista de audio...</span>
        </div>
      )}

      {current && (
        <>
          {/* Ventana estrecha (<640px): 2 filas -> [info · utilidades] / [transporte · volumen].
              Ventana ancha (>=640px): 1 fila -> info · transporte · utilidades · volumen. */}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 sm:flex-nowrap">
            {/* Info de la pista */}
            <div className="order-1 flex items-center gap-2.5 min-w-0 flex-1 sm:flex-none sm:w-[30%] lg:w-[32%]">
              <SpecularRing
                className="size-10 sm:size-11 shrink-0 cursor-pointer hover:scale-105 active:scale-95 transition-transform"
                onClick={onOpenImmersive}
                title="Abrir Modo Inmersivo Apple Music (I)"
              >
                <div
                  className={cn(
                    "overflow-hidden rounded-[10px] bg-white/10 transition-all duration-300 size-full",
                    isPlaying && "shadow-[0_4px_16px_-2px_rgba(0,245,220,0.35)]",
                  )}
                  style={{
                    borderColor: albumColor ?? undefined,
                    borderWidth: albumColor ? "1px" : undefined,
                    borderStyle: albumColor ? "solid" : undefined,
                  }}
                >
                  {current.thumbnail_url ? (
                    <img
                      src={current.thumbnail_url}
                      alt=""
                      className="size-full object-cover"
                      onError={(e) => {
                        (e.currentTarget as HTMLElement).style.display = "none";
                      }}
                    />
                  ) : (
                    <div className="size-full flex items-center justify-center bg-[#00f5dc]/10">
                      <Headphones className="size-4 text-[#00f5dc]" />
                    </div>
                  )}
                </div>
              </SpecularRing>
              <div className="flex min-w-0 flex-1 flex-col justify-center">
                <div className="flex items-center gap-1.5">
                  <span
                    className="size-1.5 shrink-0 rounded-full transition-all"
                    style={{
                      backgroundColor: isPlaying ? (albumColor ?? "#00f5dc") : undefined,
                      boxShadow: isPlaying ? `0 0 6px ${albumColor ?? "#00f5dc"}` : undefined,
                      animation: isPlaying ? "pulse 2s infinite" : undefined,
                    }}
                  />
                  <p className="truncate text-xs font-semibold text-white" title={current.title}>
                    {current.title}
                  </p>
                </div>
                {current.artist && (
                  <p className="truncate pl-3 text-[11px] text-white/70" title={current.artist}>
                    {current.artist}
                  </p>
                )}
                {liveLyric && !isLyricsOpen && (
                  <p
                    className="truncate pl-3 text-[11px] leading-tight text-[#00f5dc]/90"
                    title={liveLyric}
                  >
                    {liveLyric}
                  </p>
                )}
              </div>
              {onToggleFavorite && (
                <FavoriteButton
                  isFavorite={isFavorite}
                  title={current.title}
                  onToggle={(e) => {
                    e.stopPropagation();
                    onToggleFavorite(current);
                  }}
                />
              )}
            </div>

            {/* Salto de fila solo en ventana estrecha */}
            <div className="order-3 basis-full h-0 sm:hidden" aria-hidden="true" />

            {/* Controles Principales de Transporte */}
            <div className="order-4 flex flex-1 items-center justify-center gap-1.5 shrink-0 sm:order-2 sm:flex-none">
              {onToggleShuffle && (
                <GlassButton
                  variant="ghost"
                  size="sm"
                  aria-label={shuffleEnabled ? "Desactivar aleatorio" : "Mezclar cola siguiente"}
                  title={shuffleEnabled ? "Aleatorio activo" : "Mezclar cola siguiente"}
                  onClick={onToggleShuffle}
                  className={cn(
                    shuffleEnabled
                      ? "bg-[#00f5dc]/20 text-[#00f5dc] border-[#00f5dc]/45"
                      : "border-white/5 hover:bg-white/[0.1] hover:text-white",
                  )}
                >
                  <Shuffle className="size-3" />
                </GlassButton>
              )}

              <GlassButton
                variant="ghost"
                size="sm"
                aria-label="Pista anterior (P)"
                title="Pista anterior (P)"
                onClick={onPrevious}
                className="border-white/5 hover:bg-white/[0.1] hover:text-white"
              >
                <SkipBack className="size-3.5 fill-current" />
              </GlassButton>

              <button
                type="button"
                aria-label={isPlaying ? "Pausar (Espacio)" : "Reproducir (Espacio)"}
                title={isPlaying ? "Pausar (Espacio)" : "Reproducir (Espacio)"}
                onClick={onTogglePlayback}
                className="flex size-9 shrink-0 items-center justify-center rounded-full bg-white text-black shadow-[0_4px_18px_rgba(255,255,255,0.28)] transition-all hover:scale-105 active:scale-95 cursor-pointer"
              >
                {isPlaying ? (
                  <Pause className="size-4 fill-black text-black" />
                ) : (
                  <Play className="size-4 ml-0.5 fill-black text-black" />
                )}
              </button>

              <GlassButton
                variant="ghost"
                size="sm"
                aria-label="Siguiente pista (N)"
                title="Siguiente pista (N)"
                onClick={onNext}
                className="border-white/5 hover:bg-white/[0.1] hover:text-white"
              >
                <SkipForward className="size-3.5 fill-current" />
              </GlassButton>

              <GlassButton
                variant="ghost"
                size="sm"
                aria-label={isLooping ? "Desactivar bucle (L)" : "Activar bucle (L)"}
                title={isLooping ? "Bucle activo (L)" : "Bucle inactivo (L)"}
                onClick={onToggleLoop}
                className={cn(
                  isLooping
                    ? "bg-[#00f5dc]/20 text-[#00f5dc] border-[#00f5dc]/45"
                    : "border-white/5 hover:bg-white/[0.1] hover:text-white",
                )}
              >
                <Repeat className={cn("size-3", isLooping && "stroke-[2.5]")} />
              </GlassButton>

              <GlassButton
                variant="ghost"
                size="sm"
                aria-label="Detener"
                title="Detener"
                onClick={onStop}
                className="hidden min-[440px]:inline-flex border-white/5 hover:bg-white/[0.1] hover:text-white"
              >
                <Square className="size-3 fill-current" />
              </GlassButton>
            </div>

            {/* Utilidades */}
            <div className="order-2 flex items-center gap-1 shrink-0 justify-end sm:order-3">
              {onToggleRadio && (
                <GlassButton
                  variant="ghost"
                  size="sm"
                  aria-label={radioEnabled ? "Radio infinita activa" : "Activar radio infinita"}
                  title={
                    radioEnabled
                      ? "Radio Infinita ON — continúa al terminar"
                      : "Radio Infinita OFF"
                  }
                  onClick={onToggleRadio}
                  className={cn(
                    "border-white/5",
                    radioEnabled
                      ? "bg-[#00f5dc]/20 text-[#00f5dc] border-[#00f5dc]/45"
                      : "hover:bg-white/[0.1] hover:text-white",
                  )}
                >
                  <Radio className="size-3" />
                </GlassButton>
              )}

              <GlassButton
                variant="ghost"
                size="sm"
                aria-label="Cola de reproducción (Q)"
                title={`Cola de reproducción (${queueCount}) (Q)`}
                onClick={onToggleQueue}
                className={cn(
                  "relative border-white/5 hover:bg-white/[0.1] hover:text-white",
                  isQueueOpen && "bg-[#00f5dc]/20 text-[#00f5dc] border-[#00f5dc]/45",
                )}
              >
                <ListMusic className="size-3" />
                {queueCount > 0 && (
                  <span className="absolute -top-1 -right-1 flex size-3.5 items-center justify-center rounded-full bg-[#00f5dc] text-[10px] font-bold text-black shadow-xs">
                    {queueCount > 9 ? "9+" : queueCount}
                  </span>
                )}
              </GlassButton>

              {onToggleLyrics && (
                <GlassButton
                  variant="ghost"
                  size="sm"
                  aria-label="Letras sincronizadas (Y)"
                  title="Letras en tiempo real (Y)"
                  onClick={onToggleLyrics}
                  className={cn(
                    "relative border-white/5 hover:bg-white/[0.1] hover:text-white",
                    isLyricsOpen && "bg-indigo-500/25 text-indigo-300 border-indigo-400/45",
                  )}
                >
                  <Mic2 className="size-3" />
                </GlassButton>
              )}

              {onSetSleepTimer && (
                <div className="relative">
                  <GlassButton
                    variant="ghost"
                    size="sm"
                    aria-label="Temporizador de sueño"
                    title={sleepBadge ? `Sueño: ${sleepBadge}` : "Temporizador de sueño"}
                    onClick={() => setShowSleepMenu((v) => !v)}
                    className={cn(
                      "border-white/5",
                      sleepBadge
                        ? "w-auto px-2 gap-1 bg-indigo-500/25 text-indigo-200 border-indigo-400/45"
                        : "hover:bg-white/[0.1] hover:text-white",
                    )}
                  >
                    <Moon className="size-3" />
                    {sleepBadge && (
                      <span className="text-[11px] font-mono tabular-nums">{sleepBadge}</span>
                    )}
                  </GlassButton>
                  {showSleepMenu && (
                    <div className="liquid-glass-chrome absolute right-0 bottom-9 z-40 w-40 rounded-xl p-1.5 flex flex-col gap-0.5">
                      <span className="px-2 py-1 text-[11px] font-semibold text-white/65">
                        Temporizador
                      </span>
                      {SLEEP_TIMER_MINUTES.map((mins) => (
                        <button
                          key={mins}
                          type="button"
                          onClick={() => {
                            onSetSleepTimer(startMinutesSleepTimer(mins));
                            setShowSleepMenu(false);
                          }}
                          className="rounded-lg px-2 py-1 text-left text-xs text-white/90 hover:bg-white/10 cursor-pointer"
                        >
                          {mins} minutos
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => {
                          onSetSleepTimer(startEndOfTrackSleepTimer());
                          setShowSleepMenu(false);
                        }}
                        className="rounded-lg px-2 py-1 text-left text-xs text-white/90 hover:bg-white/10 cursor-pointer"
                      >
                        Al terminar esta pista
                      </button>
                      {sleepTimer.mode !== "off" && (
                        <button
                          type="button"
                          onClick={() => {
                            onSetSleepTimer(SLEEP_TIMER_OFF);
                            setShowSleepMenu(false);
                          }}
                          className="rounded-lg px-2 py-1 text-left text-xs text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                        >
                          Desactivar
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              <GlassButton
                variant="ghost"
                size="sm"
                aria-label={showAudioFx ? "Ocultar efectos de audio" : "Mostrar efectos de audio"}
                title="Efectos de audio y velocidad (EQ)"
                onClick={() => setShowAudioFx((prev) => !prev)}
                className={cn(
                  "relative border-white/5 hover:bg-white/[0.1] hover:text-white",
                  (showAudioFx ||
                    (playerState?.audio_preset ?? "normal") !== "normal" ||
                    (playerState?.speed ?? 1.0) !== 1.0) &&
                    "bg-purple-500/20 text-purple-300 border-purple-400/45",
                )}
              >
                <Sliders className="size-3" />
              </GlassButton>

              {onOpenImmersive && (
                <GlassButton
                  variant="ghost"
                  size="sm"
                  aria-label="Modo Inmersivo (I)"
                  title="Modo Inmersivo (I)"
                  onClick={onOpenImmersive}
                  className="border-white/5 hover:bg-white/[0.1] hover:text-white text-[#00f5dc]"
                >
                  <Sparkles className="size-3" />
                </GlassButton>
              )}
            </div>

            {/* Volumen */}
            <div className="order-5 flex items-center gap-1 pl-1 shrink-0 sm:order-4 sm:border-l sm:border-white/10">
              <button
                type="button"
                onClick={onToggleMute}
                className="text-white/70 hover:text-white transition-colors p-0.5 cursor-pointer"
                aria-label={volume === 0 ? "Activar sonido (M)" : "Silenciar (M)"}
                title={volume === 0 ? "Activar sonido (M)" : "Silenciar (M)"}
              >
                {volume === 0 ? (
                  <VolumeX className="size-3.5 shrink-0 text-rose-300" />
                ) : (
                  <Volume2 className="size-3.5 shrink-0 text-white/70" />
                )}
              </button>
              <div className="w-16 md:w-20">
                <Slider
                  className="cursor-pointer"
                  value={[volume]}
                  max={100}
                  step={1}
                  variant="glass"
                  onValueChange={([level]) => onVolumePreview(level)}
                  onValueCommit={([level]) => onVolumeCommit(level)}
                  aria-label="Volumen"
                  aria-valuetext={`${volume}%`}
                />
              </div>
            </div>
          </div>

          {/* Barra de progreso con Lyric-Lens */}
          <div className="px-1">
            <InteractiveTimeline
              position={position}
              duration={duration}
              lyricsDoc={lyricsDoc}
              onSeekPreview={onSeekPreview}
              onSeekCommit={onSeekCommit}
            />
          </div>
        </>
      )}

      {/* Audio FX Presets & Velocidad colapsable */}
      {showAudioFx && (
        <div className="flex items-center justify-between gap-1 pt-1.5 border-t border-white/10 text-[11px] animate-in fade-in duration-200">
          <div className="flex items-center gap-1 overflow-x-auto py-0.5 no-scrollbar">
            {AUDIO_PRESETS.map((p) => {
              const active = (playerState?.audio_preset ?? "normal") === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelectPreset?.(p.id)}
                  className={cn(
                    "flex items-center gap-1 px-2 py-0.5 rounded-lg transition-all duration-150 border whitespace-nowrap cursor-pointer",
                    active
                      ? "bg-[#00f5dc]/20 border-[#00f5dc]/45 text-[#00f5dc] font-medium"
                      : "bg-white/[0.04] border-white/10 text-white/70 hover:text-white hover:bg-white/[0.08]",
                  )}
                  title={`Preset ${p.label}`}
                >
                  <span>{p.icon}</span>
                  <span>{p.label}</span>
                </button>
              );
            })}
          </div>

          {onCycleSpeed && (
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={onCycleSpeed}
                className={cn(
                  "px-2 py-0.5 rounded-lg border text-[11px] font-mono transition-all cursor-pointer",
                  (playerState?.speed ?? 1.0) !== 1.0
                    ? "bg-purple-500/20 border-purple-400/40 text-purple-200"
                    : "bg-white/[0.04] border-white/10 text-white/70 hover:text-white",
                )}
                title="Cambiar velocidad de reproducción"
              >
                {(playerState?.speed ?? 1.0).toFixed(2)}x
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
});
