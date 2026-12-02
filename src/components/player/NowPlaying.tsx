import React, { useEffect, useState } from "react";
import {
  Headphones,
  ListMusic,
  Loader2,
  Mic2,
  Pause,
  Play,
  Repeat,
  SkipBack,
  SkipForward,
  Sliders,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
} from "lucide-react";
import { InteractiveTimeline } from "@/components/ui/InteractiveTimeline";
import { GlassButton, SpecularRing } from "@/components/ui/liquid-glass";
import { Slider } from "@/components/ui/slider";
import { extractDominantColor } from "@/lib/album-color";
import { safeDuration, safePosition } from "@/lib/playback";
import type { AudioPreset, PlayerState } from "@/lib/tauri";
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
  isTrackLoading: boolean;
  isPlaying: boolean;
  isLooping: boolean;
  dragPosition: number | null;
  onTogglePlayback: () => void;
  onToggleLoop: () => void;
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
  /** Solo mueve el thumb; no llama al backend hasta soltar. */
  onSeekPreview: (position: number) => void;
  /** Confirma el seek al soltar el slider. */
  onSeekCommit: (position: number) => void;
  /** Mueve el volumen en la UI sin llamar a mpv todavía. */
  onVolumePreview: (level: number) => void;
  /** Aplica el volumen definitivo al soltar el slider. */
  onVolumeCommit: (level: number) => void;
  onToggleMute: () => void;
  volume: number;
  liveLyric?: string | null;
  onOpenImmersive?: () => void;
}

export const NowPlaying = React.memo(function NowPlaying({
  playerState,
  isTrackLoading,
  isPlaying,
  isLooping,
  dragPosition,
  onTogglePlayback,
  onToggleLoop,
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
  const current = playerState?.current;
  const duration = safeDuration(
    playerState?.duration_seconds && playerState.duration_seconds > 0
      ? playerState.duration_seconds
      : current?.duration_seconds ?? 0
  );
  const livePosition = usePlaybackPosition();
  const position = safePosition(
    dragPosition ?? livePosition,
    duration,
  );
  const [albumColor, setAlbumColor] = useState<string | null>(null);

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
      className="relative flex flex-col gap-2 rounded-2xl p-2.5 sm:p-3 border border-white/15 bg-black/70 backdrop-blur-2xl shadow-[0_16px_40px_rgba(0,0,0,0.65)]"
      role="region"
      aria-label="Reproductor flotante"
    >
      {isTrackLoading && !current && (
        <div className="flex items-center gap-2 py-1 text-xs text-teal-300" role="status">
          <Loader2 className="size-3.5 animate-spin" />
          <span>Cargando pista de audio...</span>
        </div>
      )}

      {current && (
        <>
          {/* Ventana estrecha (<640px): 2 filas → [info · utilidades] / [transporte · volumen].
              Ventana ancha: 1 fila → info · transporte · utilidades · volumen. */}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 sm:flex-nowrap">
            {/* Info de la pista */}
            <div className="order-1 flex items-center gap-2.5 min-w-0 flex-1 sm:flex-none sm:max-w-[34%]">
              <SpecularRing
                className="size-9 sm:size-10 shrink-0 cursor-pointer hover:scale-105 active:scale-95 transition-transform"
                onClick={onOpenImmersive}
                title="Abrir Modo Inmersivo Apple Music (I)"
              >
                <div
                  className={cn(
                    "overflow-hidden rounded-xl bg-white/10 transition-all duration-300 size-full",
                    isPlaying && "shadow-[0_4px_16px_-2px_rgba(45,212,191,0.35)]",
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
                    <div className="size-full flex items-center justify-center bg-teal-500/10">
                      <Headphones className="size-4 text-teal-300" />
                    </div>
                  )}
                </div>
              </SpecularRing>
              <div className="flex min-w-0 flex-1 flex-col justify-center">
                <div className="flex items-center gap-1.5">
                  <span
                    className="size-1.5 shrink-0 rounded-full transition-all"
                    style={{
                      backgroundColor: isPlaying
                        ? (albumColor ?? "#2dd4bf")
                        : undefined,
                      boxShadow: isPlaying
                        ? `0 0 6px ${albumColor ?? "#2dd4bf"}`
                        : undefined,
                      animation: isPlaying ? "pulse 2s infinite" : undefined,
                    }}
                  />
                  <p className="truncate text-xs font-semibold text-white/95" title={current.title}>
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
                    className="truncate pl-3 text-[11px] leading-tight text-teal-200/80"
                    title={liveLyric}
                  >
                    {liveLyric}
                  </p>
                )}
              </div>
            </div>

            {/* Salto de fila solo en ventana estrecha */}
            <div className="order-3 basis-full h-0 sm:hidden" aria-hidden="true" />

            {/* Controles Principales de Transporte */}
            <div className="order-4 flex flex-1 items-center justify-center gap-1.5 shrink-0 sm:order-2 sm:flex-none sm:gap-1.5">
              <GlassButton
                variant="ghost"
                size="sm"
                aria-label={isLooping ? "Desactivar bucle (L)" : "Activar bucle (L)"}
                title={isLooping ? "Bucle activo (L)" : "Bucle inactivo (L)"}
                onClick={onToggleLoop}
                className={cn(
                  isLooping
                    ? "bg-teal-400/20 text-teal-300 border-teal-400/40 shadow-[0_0_12px_rgba(45,212,191,0.3)]"
                    : "border-white/5 hover:bg-white/[0.1] hover:text-white",
                )}
              >
                <Repeat className={cn("size-3", isLooping && "stroke-[2.5]")} />
              </GlassButton>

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

              <GlassButton
                variant="primary"
                size="md"
                aria-label={isPlaying ? "Pausar (Espacio)" : "Reproducir (Espacio)"}
                title={isPlaying ? "Pausar (Espacio)" : "Reproducir (Espacio)"}
                onClick={onTogglePlayback}
                className="shadow-[0_0_16px_rgba(45,212,191,0.35)]"
              >
                {isPlaying ? <Pause className="size-4 fill-current" /> : <Play className="size-4 ml-0.5 fill-current" />}
              </GlassButton>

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
                aria-label="Detener"
                title="Detener"
                onClick={onStop}
                className="border-white/5 hover:bg-white/[0.1] hover:text-white"
              >
                <Square className="size-3 fill-current" />
              </GlassButton>
            </div>

            {/* Utilidades */}
            <div className="order-2 flex items-center gap-1 sm:gap-1.5 shrink-0 justify-end sm:order-3">
              <GlassButton
                variant="ghost"
                size="sm"
                aria-label="Cola de reproducción (Q)"
                title={`Cola de reproducción (${queueCount}) (Q)`}
                onClick={onToggleQueue}
                className={cn(
                  "relative border-white/5 hover:bg-white/[0.1] hover:text-white",
                  isQueueOpen && "bg-teal-400/20 text-teal-300 border-teal-400/40 shadow-[0_0_12px_rgba(45,212,191,0.3)]",
                )}
              >
                <ListMusic className="size-3" />
                {queueCount > 0 && (
                  <span className="absolute -top-1 -right-1 flex size-3.5 items-center justify-center rounded-full bg-teal-400 text-[10px] font-bold text-black shadow-xs">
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
                    isLyricsOpen && "bg-indigo-500/25 text-indigo-300 border-indigo-400/40 shadow-[0_0_12px_rgba(99,102,241,0.35)]",
                  )}
                >
                  <Mic2 className="size-3" />
                </GlassButton>
              )}

              <GlassButton
                variant="ghost"
                size="sm"
                aria-label={showAudioFx ? "Ocultar efectos de audio" : "Mostrar efectos de audio"}
                title="Efectos de audio y velocidad (EQ)"
                onClick={() => setShowAudioFx((prev) => !prev)}
                className={cn(
                  "relative border-white/5 hover:bg-white/[0.1] hover:text-white",
                  (showAudioFx || (playerState?.audio_preset ?? "normal") !== "normal" || (playerState?.speed ?? 1.0) !== 1.0) &&
                    "bg-purple-500/20 text-purple-300 border-purple-400/40 shadow-[0_0_10px_rgba(168,85,247,0.3)]",
                )}
              >
                <Sliders className="size-3" />
              </GlassButton>

              {onOpenImmersive && (
                <GlassButton
                  variant="ghost"
                  size="sm"
                  aria-label="Modo Inmersivo (I)"
                  title="Modo Inmersivo Apple Music (I)"
                  onClick={onOpenImmersive}
                  className="border-white/5 hover:bg-white/[0.1] hover:text-white text-amber-300"
                >
                  <Sparkles className="size-3" />
                </GlassButton>
              )}

            </div>

            {/* Volumen: siempre visible (antes se ocultaba por debajo de 640px y la ventana mide 430) */}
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

          {/* Fila 2: Barra de Progreso Fina e Integrada con Hover Preview */}
          <div className="px-1 pt-0.5">
            <InteractiveTimeline
              position={position}
              duration={duration}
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
                    "flex items-center gap-1 px-2 py-0.5 rounded-lg transition-all duration-200 border whitespace-nowrap",
                    active
                      ? "bg-teal-400/25 border-teal-300/50 text-teal-200 font-medium shadow-[0_0_8px_rgba(45,212,191,0.25)]"
                      : "bg-white/[0.03] border-white/10 text-white/70 hover:text-white hover:bg-white/[0.08]"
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
                  "px-2 py-0.5 rounded-lg border text-[11px] font-mono transition-all",
                  (playerState?.speed ?? 1.0) !== 1.0
                    ? "bg-purple-500/20 border-purple-400/40 text-purple-200 shadow-[0_0_8px_rgba(168,85,247,0.25)]"
                    : "bg-white/[0.03] border-white/10 text-white/70 hover:text-white"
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
