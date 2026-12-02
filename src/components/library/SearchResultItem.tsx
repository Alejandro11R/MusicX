import React from "react";
import { Headphones, Loader2, Plus } from "lucide-react";
import { FavoriteButton } from "@/components/ui/FavoriteButton";
import { EqualizerBars } from "@/components/ui/EqualizerBars";
import { formatDuration } from "@/lib/playback";
import type { SearchResult } from "@/lib/tauri";
import { cn } from "@/lib/utils";

export interface SearchResultItemProps {
  track: SearchResult;
  isSelected: boolean;
  isPlaying: boolean;
  isLoading: boolean;
  index: number;
  // Handlers estables (reciben track/índice) para que React.memo no se
  // invalide en cada tick de progreso.
  onPlay: (track: SearchResult) => void;
  onAddToQueue?: (track: SearchResult, e: React.MouseEvent) => void;
  isFavorite?: boolean;
  onToggleFavorite?: (track: SearchResult) => void;
  onHover: (index: number) => void;
}

export const SearchResultItem = React.memo(function SearchResultItem({
  track,
  isSelected,
  isPlaying,
  isLoading,
  index,
  onPlay,
  onAddToQueue,
  isFavorite,
  onToggleFavorite,
  onHover,
}: SearchResultItemProps) {
  return (
    <li
      className={cn(
        "group relative flex w-full items-center gap-2 rounded-xl p-2 transition-all duration-200",
        "bg-white/[0.02] hover:bg-white/[0.08] border border-transparent hover:border-white/10",
        isSelected && "bg-white/[0.09] border-white/15",
        isPlaying &&
          "bg-teal-500/10 border-teal-500/30 shadow-[0_0_15px_-3px_rgba(45,212,191,0.2)]",
      )}
    >
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left disabled:cursor-wait"
        onClick={() => onPlay(track)}
        onMouseEnter={() => onHover(index)}
        disabled={isLoading}
      >
        <div className="relative size-10 shrink-0 overflow-hidden rounded-lg bg-white/5 border border-white/10 shadow-sm flex items-center justify-center">
          {track.thumbnail_url ? (
            <img
              src={track.thumbnail_url}
              alt=""
              className="size-full object-cover transition-transform duration-300 group-hover:scale-105"
              loading="lazy"
              onError={(e) => {
                (e.currentTarget as HTMLElement).style.display = "none";
              }}
            />
          ) : (
            <Headphones className="size-5 text-teal-300/80" />
          )}
          {isLoading ? (
            <div className="absolute inset-0 flex items-center justify-center bg-black/70 backdrop-blur-xs">
              <Loader2 className="size-4 animate-spin text-teal-300" />
            </div>
          ) : isPlaying ? (
            <div className="absolute inset-0 flex items-center justify-center bg-black/55 backdrop-blur-[1px] animate-in fade-in duration-150">
              <EqualizerBars />
            </div>
          ) : null}
        </div>
        <div className="flex min-w-0 flex-1 flex-col justify-center">
          <span
            title={track.title}
            className={cn(
              "truncate text-xs font-medium leading-tight",
              isPlaying ? "text-teal-300" : "text-white/90",
            )}
          >
            {track.title}
          </span>
          {track.artist && (
            <span
              className="truncate text-[11px] text-white/70"
              title={track.artist}
            >
              {track.artist}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-[11px] tabular-nums text-white/60">
            {formatDuration(track.duration_seconds)}
          </span>
        </div>
      </button>
      {onToggleFavorite && (
        <FavoriteButton
          isFavorite={!!isFavorite}
          title={track.title}
          onToggle={(e) => {
            e.stopPropagation();
            onToggleFavorite(track);
          }}
        />
      )}
      {onAddToQueue && (
        <button
          type="button"
          aria-label={`Añadir ${track.title} a la cola`}
          title="Añadir a la cola"
          onClick={(e) => onAddToQueue(track, e)}
          className="flex size-7 shrink-0 items-center justify-center rounded-md bg-white/10 text-white/75 opacity-60 transition-all hover:bg-teal-400/20 hover:text-teal-300 hover:opacity-100 focus-visible:opacity-100 group-hover:opacity-100 cursor-pointer"
        >
          <Plus className="size-3.5" />
        </button>
      )}
    </li>
  );
});
