import React from "react";
import { Headphones, Mic2, Pause, Play, Repeat, Sparkles } from "lucide-react";
import type { SearchResult } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { FavoriteButton } from "@/components/ui/FavoriteButton";

export interface AlbumHeroProps {
  currentTrack: SearchResult | null;
  isPlaying: boolean;
  isLooping: boolean;
  isLyricsOpen: boolean;
  palette?: { primary: string; secondary: string; ambient: string };
  currentLyric?: string | null;
  onTogglePlayback: () => void;
  onToggleLoop: () => void;
  onToggleLyrics: () => void;
  onOpenImmersive?: () => void;
  isFavorite?: boolean;
  onToggleFavorite?: (track: SearchResult) => void;
}

export const AlbumHero = React.memo(function AlbumHero({
  currentTrack,
  isPlaying,
  isLooping,
  isLyricsOpen,
  palette,
  currentLyric,
  onTogglePlayback,
  onToggleLoop,
  onToggleLyrics,
  onOpenImmersive,
  isFavorite,
  onToggleFavorite,
}: AlbumHeroProps) {
  if (!currentTrack) return null;

  return (
    <div className="relative flex flex-col sm:flex-row items-center sm:items-end gap-4 p-4 rounded-2xl bg-white/[0.03] border border-white/10 shadow-lg backdrop-blur-md overflow-hidden animate-in fade-in duration-200">
      {palette && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-45 transition-all duration-700"
          style={{
            background: `radial-gradient(110% 100% at 15% 20%, ${palette.primary}, transparent 65%), radial-gradient(80% 90% at 90% 80%, ${palette.secondary}, transparent 70%)`,
          }}
        />
      )}
      <div
        onClick={onOpenImmersive}
        className="relative z-10 size-28 sm:size-32 shrink-0 overflow-hidden rounded-xl border border-white/15 shadow-[0_12px_28px_rgba(0,0,0,0.6)] cursor-pointer hover:scale-102 active:scale-98 transition-all group"
        title="Abrir vista inmersiva (I)"
      >
        {currentTrack.thumbnail_url ? (
          <img
            src={currentTrack.thumbnail_url}
            alt=""
            className="size-full object-cover group-hover:scale-105 transition-transform duration-300"
          />
        ) : (
          <div className="size-full flex items-center justify-center bg-teal-500/10">
            <Headphones className="size-10 text-teal-300" />
          </div>
        )}
      </div>

      <div className="relative z-10 flex min-w-0 flex-1 flex-col gap-1 text-center sm:text-left">
        <span className="text-[11px] uppercase tracking-wider font-semibold text-teal-400">
          En reproducción
        </span>
        <h2
          className="text-base sm:text-lg font-bold text-white leading-tight truncate"
          title={currentTrack.title}
        >
          {currentTrack.title}
        </h2>
        <p
          className="text-xs text-white/70 truncate"
          title={currentTrack.artist || "Cadence Music"}
        >
          {currentTrack.artist || "Cadence Music"}
        </p>

        {currentLyric && !isLyricsOpen && (
          <button
            type="button"
            onClick={onToggleLyrics}
            className="mt-1 inline-flex max-w-full items-center justify-center sm:justify-start gap-1.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 px-2.5 py-1 text-[11px] font-medium text-teal-200/95 transition-colors cursor-pointer"
            title="Abrir panel de letras (Y)"
          >
            <Mic2 className="size-3 shrink-0 text-teal-300 animate-pulse" />
            <span className="truncate">{currentLyric}</span>
          </button>
        )}

        <div className="flex items-center justify-center sm:justify-start gap-2 pt-2">
          <button
            type="button"
            onClick={onTogglePlayback}
            className="px-4 py-1.5 rounded-full bg-white text-black font-semibold text-xs hover:bg-white/90 active:scale-95 transition-all flex items-center gap-1.5 shadow-md cursor-pointer"
          >
            {isPlaying ? (
              <>
                <Pause className="size-3.5 fill-black text-black" />
                <span>Pausar</span>
              </>
            ) : (
              <>
                <Play className="size-3.5 fill-black text-black ml-0.5" />
                <span>Reproducir</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onToggleLoop}
            className={cn(
              "p-1.5 rounded-full border transition-all text-xs cursor-pointer",
              isLooping
                ? "bg-teal-400/20 text-teal-300 border-teal-400/40 shadow-sm"
                : "border-white/10 text-white/70 hover:text-white hover:bg-white/10"
            )}
            title={isLooping ? "Bucle activo" : "Activar bucle"}
          >
            <Repeat className="size-3.5" />
          </button>

          {onToggleFavorite && (
            <FavoriteButton
              variant="pill"
              isFavorite={!!isFavorite}
              title={currentTrack.title}
              onToggle={() => onToggleFavorite(currentTrack)}
            />
          )}

          <button
            type="button"
            onClick={onToggleLyrics}
            className={cn(
              "px-3 py-1.5 rounded-full border transition-all text-xs flex items-center gap-1.5 cursor-pointer",
              isLyricsOpen
                ? "bg-indigo-500/25 text-indigo-300 border-indigo-400/40 shadow-sm"
                : "border-white/10 text-white/70 hover:text-white hover:bg-white/10"
            )}
            title="Ver letras sincronizadas"
          >
            <Mic2 className="size-3.5" />
            <span>Letras</span>
          </button>

          {onOpenImmersive && (
            <button
              type="button"
              onClick={onOpenImmersive}
              className="px-3 py-1.5 rounded-full border border-white/10 text-white/75 hover:text-white hover:bg-white/10 transition-all text-xs flex items-center gap-1.5 cursor-pointer shadow-sm"
              title="Abrir vista inmersiva Apple Music (I)"
            >
              <Sparkles className="size-3.5 text-amber-300" />
              <span className="hidden sm:inline">Inmersivo</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
});
