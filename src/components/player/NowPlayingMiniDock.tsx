import React, { useEffect, useState } from "react";
import { ChevronDown, Headphones, Pause, Play, SkipBack, SkipForward, Sparkles } from "lucide-react";
import { GlassButton } from "@/components/ui/liquid-glass";
import { Slider } from "@/components/ui/slider";
import { extractDominantColor } from "@/lib/album-color";
import { formatDuration, safeDuration, safePosition } from "@/lib/playback";
import type { PlayerState } from "@/lib/tauri";
import { usePlaybackPosition } from "@/lib/playback-position";

export interface NowPlayingMiniDockProps {
  playerState: PlayerState | null;
  isTrackLoading: boolean;
  isPlaying: boolean;
  dragPosition: number | null;
  onTogglePlayback: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onSeekPreview: (position: number) => void;
  onSeekCommit: (position: number) => void;
  onCloseLyrics: () => void;
  onOpenImmersive?: () => void;
}

export const NowPlayingMiniDock = React.memo(function NowPlayingMiniDock({
  playerState,
  isTrackLoading,
  isPlaying,
  dragPosition,
  onTogglePlayback,
  onPrevious,
  onNext,
  onSeekPreview,
  onSeekCommit,
  onCloseLyrics,
  onOpenImmersive,
}: NowPlayingMiniDockProps) {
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

  if (!current && !isTrackLoading) return null;

  return (
    <div
      className="liquid-card relative mt-auto flex flex-col overflow-hidden rounded-2xl border border-white/10 shadow-xl backdrop-blur-xl animate-in fade-in slide-in-from-bottom-2 duration-200"
      role="region"
      aria-label="Reproductor compacto de letras"
    >
      {/* Barra de progreso interactiva fina superior */}
      {current && (
        <div className="relative px-2 pt-1 pb-0.5">
          <Slider
            className="h-1 cursor-pointer"
            value={[position]}
            max={Math.max(duration, 1)}
            step={1}
            variant="glass"
            onValueChange={([value]) => onSeekPreview(value)}
            onValueCommit={([value]) => onSeekCommit(value)}
            aria-label="Posición de reproducción"
          />
        </div>
      )}

      <div className="flex items-center gap-2.5 px-3 py-1.5">
        {/* Carátula */}
        <div
          onClick={onOpenImmersive}
          className="relative size-8 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-white/5 cursor-pointer hover:scale-105 active:scale-95 transition-all"
          title="Abrir vista inmersiva Apple Music (I)"
        >
          {current?.thumbnail_url ? (
            <img
              src={current.thumbnail_url}
              alt=""
              className="size-full object-cover"
              onError={(e) => {
                (e.currentTarget as HTMLElement).style.display = "none";
              }}
            />
          ) : (
            <div className="flex size-full items-center justify-center bg-teal-500/10">
              <Headphones className="size-4 text-teal-300" />
            </div>
          )}
        </div>

        {/* Título y Artista */}
        <div className="flex min-w-0 flex-1 flex-col justify-center">
          <div className="flex items-center gap-1.5">
            <span
              className="size-1.5 shrink-0 rounded-full transition-all"
              style={{
                backgroundColor: isPlaying ? (albumColor ?? "#2dd4bf") : undefined,
                boxShadow: isPlaying ? `0 0 6px ${albumColor ?? "#2dd4bf"}` : undefined,
                animation: isPlaying ? "pulse 2s infinite" : undefined,
              }}
            />
            <p
              className="truncate text-xs font-semibold text-white/95"
              title={current?.title || undefined}
            >
              {current?.title || (isTrackLoading ? "Cargando pista..." : "Sin reproducción")}
            </p>
          </div>
          <div className="flex items-center gap-2 pl-3">
            <p
              className="truncate text-[11px] text-white/70"
              title={current?.artist || "Cadence"}
            >
              {current?.artist || "Cadence"}
            </p>
            <span className="text-[11px] tabular-nums text-white/60 shrink-0">
              {formatDuration(position)} / {formatDuration(duration)}
            </span>
          </div>
        </div>

        {/* Controles de reproducción rápida */}
        <div className="flex items-center gap-1 shrink-0">
          <GlassButton
            variant="ghost"
            size="sm"
            aria-label="Pista anterior (P)"
            title="Pista anterior (P)"
            onClick={onPrevious}
            className="border-white/5 hover:bg-white/[0.1] hover:text-white"
          >
            <SkipBack className="size-3 fill-current" />
          </GlassButton>

          <GlassButton
            variant="primary"
            size="sm"
            aria-label={isPlaying ? "Pausar (Espacio)" : "Reproducir (Espacio)"}
            title={isPlaying ? "Pausar (Espacio)" : "Reproducir (Espacio)"}
            onClick={onTogglePlayback}
          >
            {isPlaying ? (
              <Pause className="size-3.5 fill-current" />
            ) : (
              <Play className="size-3.5 ml-0.5 fill-current" />
            )}
          </GlassButton>

          <GlassButton
            variant="ghost"
            size="sm"
            aria-label="Siguiente pista (N)"
            title="Siguiente pista (N)"
            onClick={onNext}
            className="border-white/5 hover:bg-white/[0.1] hover:text-white"
          >
            <SkipForward className="size-3 fill-current" />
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

          <GlassButton
            variant="ghost"
            size="sm"
            aria-label="Cerrar letras y volver a biblioteca (Esc)"
            title="Cerrar letras (Esc)"
            onClick={onCloseLyrics}
            className="border-white/5 hover:bg-white/[0.1] hover:text-white text-indigo-300 ml-0.5"
          >
            <ChevronDown className="size-4" />
          </GlassButton>
        </div>
      </div>
    </div>
  );
});
