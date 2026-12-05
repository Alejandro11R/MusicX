import React, { useState } from "react";
import { Headphones, ListPlus, Loader2, Plus, Trash2 } from "lucide-react";
import { FavoriteButton } from "@/components/ui/FavoriteButton";
import { EqualizerBars } from "@/components/ui/EqualizerBars";
import { formatDuration } from "@/lib/playback";
import type { UserPlaylist } from "@/lib/playlists";
import type { SearchResult } from "@/lib/tauri";
import { cn } from "@/lib/utils";

export interface RecentTrackItemProps {
  track: SearchResult;
  isPlaying: boolean;
  isLoading: boolean;
  // Handlers estables (reciben el track) para que React.memo funcione.
  onPlay: (track: SearchResult) => void;
  onAddToQueue?: (track: SearchResult, e: React.MouseEvent) => void;
  isFavorite?: boolean;
  onToggleFavorite?: (track: SearchResult) => void;
  playlists?: UserPlaylist[];
  onAddToPlaylist?: (playlistId: string, track: SearchResult) => void;
  onRemoveFromPlaylist?: () => void;
}

export const RecentTrackItem = React.memo(function RecentTrackItem({
  track,
  isPlaying,
  isLoading,
  onPlay,
  onAddToQueue,
  isFavorite,
  onToggleFavorite,
  playlists,
  onAddToPlaylist,
  onRemoveFromPlaylist,
}: RecentTrackItemProps) {
  const [showPlaylistMenu, setShowPlaylistMenu] = useState(false);

  return (
    <li
      className={cn(
        "group relative flex w-full items-center gap-2 rounded-[14px] p-2 transition-all duration-150",
        isPlaying ? "glass-row-active" : "glass-row",
      )}
    >
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left disabled:cursor-wait cursor-pointer"
        onClick={() => onPlay(track)}
        disabled={isLoading}
      >
        <div className="relative size-11 shrink-0 overflow-hidden rounded-[10px] bg-white/5 border border-white/10 flex items-center justify-center">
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
            <Headphones className="size-5 text-[#00f5dc]/80" />
          )}
          {isLoading ? (
            <div className="absolute inset-0 flex items-center justify-center bg-black/65">
              <Loader2 className="size-4 animate-spin text-[#00f5dc]" />
            </div>
          ) : isPlaying ? (
            <div className="absolute inset-0 flex items-center justify-center bg-black/50 animate-in fade-in duration-150">
              <EqualizerBars />
            </div>
          ) : null}
        </div>
        <div className="flex min-w-0 flex-1 flex-col justify-center">
          <span
            title={track.title}
            className={cn(
              "truncate text-xs font-semibold leading-tight",
              isPlaying ? "text-[#00f5dc]" : "text-white",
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

      {playlists && playlists.length > 0 && onAddToPlaylist && (
        <div className="relative shrink-0">
          <button
            type="button"
            aria-label={`Guardar ${track.title} en playlist`}
            title="Añadir a playlist"
            onClick={(e) => {
              e.stopPropagation();
              setShowPlaylistMenu((v) => !v);
            }}
            className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-white/8 text-white/70 opacity-60 transition-all hover:bg-[#00f5dc]/20 hover:text-[#00f5dc] hover:opacity-100 focus-visible:opacity-100 group-hover:opacity-100 cursor-pointer"
          >
            <ListPlus className="size-3.5" />
          </button>
          {showPlaylistMenu && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="liquid-glass-chrome absolute right-0 bottom-8 z-30 w-44 rounded-xl p-1.5 flex flex-col gap-0.5"
            >
              <span className="px-2 py-1 text-[11px] font-semibold text-white/60">
                Añadir a playlist
              </span>
              {playlists.map((pl) => (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => {
                    onAddToPlaylist(pl.id, track);
                    setShowPlaylistMenu(false);
                  }}
                  className="rounded-lg px-2 py-1 text-left text-xs text-white/90 hover:bg-white/10 truncate cursor-pointer"
                >
                  {pl.name}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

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
          className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-white/8 text-white/75 opacity-60 transition-all hover:bg-[#00f5dc]/20 hover:text-[#00f5dc] hover:opacity-100 focus-visible:opacity-100 group-hover:opacity-100 cursor-pointer"
        >
          <Plus className="size-3.5" />
        </button>
      )}
      {onRemoveFromPlaylist && (
        <button
          type="button"
          aria-label={`Quitar ${track.title} de la playlist`}
          title="Quitar de esta playlist"
          onClick={(e) => {
            e.stopPropagation();
            onRemoveFromPlaylist();
          }}
          className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-white/8 text-white/65 opacity-60 transition-all hover:bg-rose-500/20 hover:text-rose-300 hover:opacity-100 group-hover:opacity-100 cursor-pointer"
        >
          <Trash2 className="size-3.5" />
        </button>
      )}
    </li>
  );
});
