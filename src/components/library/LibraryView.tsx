import React, { useState } from "react";
import {
  ArrowLeft,
  Clock,
  FolderPlus,
  Heart,
  Headphones,
  ListMusic,
  Play,
  Plus,
  Shuffle,
  Sparkles,
  Trash2,
} from "lucide-react";
import { QueuePanel } from "@/components/library/QueuePanel";
import { RecentTrackItem } from "@/components/library/RecentTrackItem";
import { computeMusicalPulse } from "@/lib/explore";
import {
  getPlaylistCovers,
  shuffleTracks,
  type UserPlaylist,
} from "@/lib/playlists";
import type { QueueItem, SearchResult } from "@/lib/tauri";
import { cn } from "@/lib/utils";

export type LibrarySubTab = "favorites" | "playlists" | "recent" | "queue";

export interface LibraryViewProps {
  activeSubTab: LibrarySubTab;
  onChangeSubTab: (tab: LibrarySubTab) => void;
  favorites: SearchResult[];
  playlists: UserPlaylist[];
  recentTracks: SearchResult[];
  queue: QueueItem[];
  currentTrackId?: string;
  loadingTrackId: string | null;
  favoriteIds: Set<string>;
  radioEnabled: boolean;
  shuffleEnabled: boolean;
  onPlayTrack: (track: SearchResult) => void;
  onPlayTrackList: (tracks: SearchResult[], startIndex: number) => void;
  onAddToQueue: (track: SearchResult, e: React.MouseEvent) => void;
  onToggleFavorite: (track: SearchResult) => void;
  onClearRecent: () => void;
  onCreatePlaylist: (name: string) => void;
  onDeletePlaylist: (playlistId: string) => void;
  onAddTrackToPlaylist: (playlistId: string, track: SearchResult) => void;
  onRemoveTrackFromPlaylist: (playlistId: string, trackId: string) => void;
  onPlayQueueItem: (itemId: string) => void;
  onRemoveQueueItem: (itemId: string, e: React.MouseEvent) => void;
  onMoveQueueItem: (fromIndex: number, toIndex: number) => void;
  onClearQueue: () => void;
  onToggleRadio: () => void;
  onToggleShuffle: () => void;
}

export const LibraryView = React.memo(function LibraryView({
  activeSubTab,
  onChangeSubTab,
  favorites,
  playlists,
  recentTracks,
  queue,
  currentTrackId,
  loadingTrackId,
  favoriteIds,
  radioEnabled,
  shuffleEnabled,
  onPlayTrack,
  onPlayTrackList,
  onAddToQueue,
  onToggleFavorite,
  onClearRecent,
  onCreatePlaylist,
  onDeletePlaylist,
  onAddTrackToPlaylist,
  onRemoveTrackFromPlaylist,
  onPlayQueueItem,
  onRemoveQueueItem,
  onMoveQueueItem,
  onClearQueue,
  onToggleRadio,
  onToggleShuffle,
}: LibraryViewProps) {
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);
  const [newPlaylistName, setNewPlaylistName] = useState("");
  const [showCreateForm, setShowCreateForm] = useState(false);

  const pulse = computeMusicalPulse(recentTracks, favorites, playlists);
  const selectedPlaylist =
    playlists.find((pl) => pl.id === selectedPlaylistId) ?? null;

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPlaylistName.trim()) return;
    onCreatePlaylist(newPlaylistName.trim());
    setNewPlaylistName("");
    setShowCreateForm(false);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3.5 pb-36 pr-1">
      {/* Tarjeta "Tu Pulso Musical" (paridad LibraryView.swift / LibraryScreen.kt) */}
      <div className="glass-row rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-col gap-1 min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#00f5dc]">
            <Sparkles className="size-3.5" />
            <span>Tu Pulso Musical</span>
          </div>
          <p className="text-sm font-bold text-white truncate">
            {pulse.topArtist
              ? `Artista destacado: ${pulse.topArtist}`
              : "Tu biblioteca personal en Cadence"}
          </p>
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-white/70">
            <span className="rounded-full bg-white/[0.06] px-2 py-0.5 border border-white/10">
              {pulse.favoriteCount} favoritas
            </span>
            <span className="rounded-full bg-white/[0.06] px-2 py-0.5 border border-white/10">
              {pulse.playlistCount} playlists
            </span>
            <span className="rounded-full bg-white/[0.06] px-2 py-0.5 border border-white/10">
              {pulse.recentCount} recientes
            </span>
          </div>
        </div>

        {(favorites.length > 0 || recentTracks.length > 0) && (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                const source = favorites.length > 0 ? favorites : recentTracks;
                onPlayTrackList(source, 0);
              }}
              className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-black hover:bg-white/90 active:scale-95 transition-all cursor-pointer"
            >
              <Play className="size-3.5 fill-black" />
              <span>{favorites.length > 0 ? "Sonar favoritas" : "Volver a sonar"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const source = favorites.length > 0 ? favorites : recentTracks;
                onPlayTrackList(shuffleTracks(source), 0);
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-white hover:bg-white/12 transition-colors cursor-pointer"
              title="Mezclar y reproducir"
            >
              <Shuffle className="size-3.5 text-[#00f5dc]" />
              <span>Aleatorio</span>
            </button>
          </div>
        )}
      </div>

      {/* Píldoras de filtro de biblioteca */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
        {([
          ["favorites", `Favoritas (${favorites.length})`, Heart],
          ["playlists", `Playlists (${playlists.length})`, ListMusic],
          ["recent", `Recientes (${recentTracks.length})`, Clock],
          ["queue", `Cola (${queue.length})`, ListMusic],
        ] as const).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              onChangeSubTab(id);
              if (id !== "playlists") setSelectedPlaylistId(null);
            }}
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-all cursor-pointer",
              activeSubTab === id
                ? "border-[#00f5dc]/45 bg-[#00f5dc]/18 text-[#00f5dc]"
                : "border-white/10 bg-white/[0.04] text-white/75 hover:bg-white/[0.08] hover:text-white",
            )}
          >
            <Icon className="size-3.5" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* Contenido de cada sub-pestaña */}
      {activeSubTab === "favorites" && (
        <div className="flex flex-col gap-2">
          {favorites.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
              <Heart className="size-8 text-rose-400/70" />
              <p className="text-xs font-semibold text-white/85">Aún no tienes favoritas</p>
              <p className="text-[11px] text-white/65 max-w-[260px]">
                Pulsa el corazón en cualquier canción para guardarla aquí y reproducirla en lista.
              </p>
            </div>
          ) : (
            <ol className="flex flex-col gap-1.5">
              {favorites.map((track, idx) => (
                <RecentTrackItem
                  key={track.id}
                  track={track}
                  isPlaying={currentTrackId === track.id}
                  isLoading={loadingTrackId === track.id}
                  onPlay={() => onPlayTrackList(favorites, idx)}
                  onAddToQueue={onAddToQueue}
                  isFavorite={favoriteIds.has(track.id)}
                  onToggleFavorite={onToggleFavorite}
                  playlists={playlists}
                  onAddToPlaylist={onAddTrackToPlaylist}
                />
              ))}
            </ol>
          )}
        </div>
      )}

      {activeSubTab === "playlists" && (
        <div className="flex flex-col gap-3">
          {selectedPlaylist ? (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedPlaylistId(null)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1 text-xs font-medium text-white hover:bg-white/10 cursor-pointer"
                >
                  <ArrowLeft className="size-3.5" />
                  <span>Volver</span>
                </button>
                <div className="flex items-center gap-2">
                  {selectedPlaylist.tracks.length > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => onPlayTrackList(selectedPlaylist.tracks, 0)}
                        className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-semibold text-black hover:bg-white/90 cursor-pointer"
                      >
                        <Play className="size-3.5 fill-black" />
                        <span>Reproducir</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onPlayTrackList(shuffleTracks(selectedPlaylist.tracks), 0)}
                        className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.06] px-2.5 py-1 text-xs text-white hover:bg-white/12 cursor-pointer"
                      >
                        <Shuffle className="size-3.5 text-[#00f5dc]" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      onDeletePlaylist(selectedPlaylist.id);
                      setSelectedPlaylistId(null);
                    }}
                    className="rounded-full border border-rose-400/30 bg-rose-500/15 p-1.5 text-rose-300 hover:bg-rose-500/25 cursor-pointer"
                    title="Eliminar playlist"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-3 px-1">
                <PlaylistMosaic covers={getPlaylistCovers(selectedPlaylist)} size="lg" />
                <div className="min-w-0">
                  <h3 className="text-base font-bold text-white truncate">{selectedPlaylist.name}</h3>
                  <p className="text-xs text-white/70">
                    {selectedPlaylist.tracks.length}{" "}
                    {selectedPlaylist.tracks.length === 1 ? "canción" : "canciones"}
                  </p>
                </div>
              </div>

              {selectedPlaylist.tracks.length === 0 ? (
                <p className="py-8 text-center text-xs text-white/65">
                  Playlist vacía. Usa el botón de playlist en cualquier búsqueda o pista reciente para añadir canciones.
                </p>
              ) : (
                <ol className="flex flex-col gap-1.5">
                  {selectedPlaylist.tracks.map((track, idx) => (
                    <RecentTrackItem
                      key={track.id}
                      track={track}
                      isPlaying={currentTrackId === track.id}
                      isLoading={loadingTrackId === track.id}
                      onPlay={() => onPlayTrackList(selectedPlaylist.tracks, idx)}
                      onAddToQueue={onAddToQueue}
                      isFavorite={favoriteIds.has(track.id)}
                      onToggleFavorite={onToggleFavorite}
                      onRemoveFromPlaylist={() =>
                        onRemoveTrackFromPlaylist(selectedPlaylist.id, track.id)
                      }
                    />
                  ))}
                </ol>
              )}
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white/80">Tus Playlists</span>
                <button
                  type="button"
                  onClick={() => setShowCreateForm((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#00f5dc]/40 bg-[#00f5dc]/15 px-3 py-1 text-xs font-semibold text-[#00f5dc] hover:bg-[#00f5dc]/25 transition-colors cursor-pointer"
                >
                  <Plus className="size-3.5" />
                  <span>Nueva playlist</span>
                </button>
              </div>

              {showCreateForm && (
                <form
                  onSubmit={handleCreateSubmit}
                  className="glass-row flex items-center gap-2 rounded-2xl p-2.5"
                >
                  <FolderPlus className="size-4 text-[#00f5dc] shrink-0" />
                  <input
                    type="text"
                    value={newPlaylistName}
                    onChange={(e) => setNewPlaylistName(e.target.value)}
                    placeholder="Nombre de la playlist…"
                    autoFocus
                    className="flex-1 min-w-0 bg-transparent text-xs text-white placeholder:text-white/60 focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="rounded-full bg-[#00f5dc] px-3 py-1 text-xs font-semibold text-black hover:bg-[#00f5dc]/90 cursor-pointer"
                  >
                    Crear
                  </button>
                </form>
              )}

              {playlists.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
                  <ListMusic className="size-8 text-[#00f5dc]/70" />
                  <p className="text-xs font-semibold text-white/85">Sin playlists todavía</p>
                  <p className="text-[11px] text-white/65 max-w-[260px]">
                    Crea una lista con portadas en mosaico 2×2 y reprodúcela de corrido con un clic.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {playlists.map((pl) => {
                    const covers = getPlaylistCovers(pl);
                    return (
                      <div
                        key={pl.id}
                        className="glass-row rounded-2xl p-3 flex items-center gap-3"
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedPlaylistId(pl.id)}
                          className="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
                        >
                          <PlaylistMosaic covers={covers} size="md" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-bold text-white" title={pl.name}>
                              {pl.name}
                            </p>
                            <p className="text-[11px] text-white/65">
                              {pl.tracks.length} {pl.tracks.length === 1 ? "pista" : "pistas"}
                            </p>
                          </div>
                        </button>
                        {pl.tracks.length > 0 && (
                          <button
                            type="button"
                            onClick={() => onPlayTrackList(pl.tracks, 0)}
                            aria-label={`Reproducir ${pl.name}`}
                            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-white text-black hover:bg-white/90 active:scale-95 transition-all cursor-pointer"
                          >
                            <Play className="size-3.5 fill-black ml-0.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {activeSubTab === "recent" && (
        <div className="flex flex-col gap-2">
          {recentTracks.length > 0 && (
            <div className="flex items-center justify-between px-1">
              <button
                type="button"
                onClick={() => onPlayTrackList(recentTracks, 0)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#00f5dc] hover:underline cursor-pointer"
              >
                <Play className="size-3 fill-current" />
                <span>Reproducir historial en cola</span>
              </button>
              <button
                type="button"
                onClick={onClearRecent}
                className="text-[11px] text-white/70 hover:text-rose-300 transition-colors cursor-pointer"
              >
                Limpiar historial
              </button>
            </div>
          )}
          {recentTracks.length === 0 ? (
            <p className="py-12 text-center text-xs text-white/65">
              Aún no has reproducido canciones en este dispositivo.
            </p>
          ) : (
            <ol className="flex flex-col gap-1.5">
              {recentTracks.map((track) => (
                <RecentTrackItem
                  key={track.id}
                  track={track}
                  isPlaying={currentTrackId === track.id}
                  isLoading={loadingTrackId === track.id}
                  onPlay={onPlayTrack}
                  onAddToQueue={onAddToQueue}
                  isFavorite={favoriteIds.has(track.id)}
                  onToggleFavorite={onToggleFavorite}
                  playlists={playlists}
                  onAddToPlaylist={onAddTrackToPlaylist}
                />
              ))}
            </ol>
          )}
        </div>
      )}

      {activeSubTab === "queue" && (
        <QueuePanel
          queue={queue}
          currentTrackId={currentTrackId}
          onPlayItem={onPlayQueueItem}
          onRemoveItem={onRemoveQueueItem}
          onMoveItem={onMoveQueueItem}
          onClearQueue={onClearQueue}
          radioEnabled={radioEnabled}
          onToggleRadio={onToggleRadio}
          shuffleEnabled={shuffleEnabled}
          onToggleShuffle={onToggleShuffle}
        />
      )}
    </div>
  );
});

function PlaylistMosaic({
  covers,
  size,
}: {
  covers: string[];
  size: "md" | "lg";
}) {
  const dim = size === "lg" ? "size-16 rounded-2xl" : "size-12 rounded-xl";
  if (covers.length >= 4) {
    return (
      <div className={cn(dim, "grid grid-cols-2 grid-rows-2 gap-[1px] overflow-hidden border border-white/15 bg-white/10 shrink-0")}>
        {covers.slice(0, 4).map((url, idx) => (
          <img key={idx} src={url} alt="" className="size-full object-cover" loading="lazy" />
        ))}
      </div>
    );
  }
  if (covers.length > 0) {
    return (
      <div className={cn(dim, "overflow-hidden border border-white/15 bg-white/5 shrink-0")}>
        <img src={covers[0]} alt="" className="size-full object-cover" loading="lazy" />
      </div>
    );
  }
  return (
    <div className={cn(dim, "flex items-center justify-center border border-white/15 bg-gradient-to-br from-[#00f5dc]/25 to-[#7c4dff]/25 shrink-0")}>
      <Headphones className={size === "lg" ? "size-6 text-[#00f5dc]" : "size-5 text-[#00f5dc]"} />
    </div>
  );
}
