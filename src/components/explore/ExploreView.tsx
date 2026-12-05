import React from "react";
import {
  Disc3,
  Headphones,
  History,
  Mic2,
  Pause,
  Play,
  Radio,
  Sparkles,
  X,
} from "lucide-react";
import { FavoriteButton } from "@/components/ui/FavoriteButton";
import { BENTO_GENRES, EXPLORE_MOODS } from "@/lib/explore";
import { formatDuration } from "@/lib/playback";
import type { LastSession, SearchResult } from "@/lib/tauri";
import { STARTER_CHIPS } from "@/lib/ux";
import { cn } from "@/lib/utils";

export interface ExploreViewProps {
  currentTrack: SearchResult | null;
  isPlaying: boolean;
  isLyricsOpen: boolean;
  radioEnabled: boolean;
  palette?: { primary: string; secondary: string; ambient: string };
  currentLyric: string | null;
  lastSession: LastSession | null;
  recentTracks: SearchResult[];
  favoriteIds: Set<string>;
  loadingTrackId: string | null;
  isFavorite: boolean;
  onQuickSearch: (query: string) => void;
  onPlayTrack: (track: SearchResult) => void;
  onPlayTrackList: (tracks: SearchResult[], startIndex: number) => void;
  onTogglePlayback: () => void;
  onToggleLyrics: () => void;
  onOpenImmersive: () => void;
  onToggleFavorite: (track: SearchResult) => void;
  onResumeSession: () => void;
  onDismissSession: () => void;
}

export const ExploreView = React.memo(function ExploreView({
  currentTrack,
  isPlaying,
  isLyricsOpen,
  radioEnabled,
  palette,
  currentLyric,
  lastSession,
  recentTracks,
  favoriteIds,
  loadingTrackId,
  isFavorite,
  onQuickSearch,
  onPlayTrack,
  onPlayTrackList,
  onTogglePlayback,
  onToggleLyrics,
  onOpenImmersive,
  onToggleFavorite,
  onResumeSession,
  onDismissSession,
}: ExploreViewProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 pb-36 pr-1">
      {/* Banner Continuar última sesión */}
      {!currentTrack && lastSession && (
        <div className="glass-row flex shrink-0 items-center gap-3 rounded-2xl border-teal-400/30 bg-[#00f5dc]/[0.07] p-3 animate-in fade-in duration-200">
          <div className="relative size-11 shrink-0 overflow-hidden rounded-xl border border-white/15 bg-white/5 flex items-center justify-center">
            {lastSession.track.thumbnail_url ? (
              <img src={lastSession.track.thumbnail_url} alt="" className="size-full object-cover" />
            ) : (
              <History className="size-4 text-[#00f5dc]" />
            )}
          </div>
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#00f5dc]">
              Continuar sesión
            </span>
            <span className="truncate text-xs font-semibold text-white" title={lastSession.track.title}>
              {lastSession.track.title}
            </span>
            {lastSession.position_seconds >= 5 && (
              <span className="text-[11px] text-white/70 tabular-nums">
                en {formatDuration(lastSession.position_seconds)}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onResumeSession}
            disabled={loadingTrackId !== null}
            className="shrink-0 rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-black transition-all hover:bg-white/90 active:scale-95 disabled:opacity-60 cursor-pointer"
          >
            Continuar
          </button>
          <button
            type="button"
            onClick={onDismissSession}
            aria-label="Descartar la última sesión"
            className="shrink-0 rounded-full p-1 text-white/60 hover:text-white transition-colors cursor-pointer"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {/* Tira horizontal de estados de ánimo (estilo Cadence iOS/Android) */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
        {EXPLORE_MOODS.map((mood) => (
          <button
            key={mood.id}
            type="button"
            onClick={() => onQuickSearch(mood.query)}
            className="shrink-0 rounded-full border border-white/12 bg-white/[0.06] px-3.5 py-1.5 text-xs font-medium text-white/85 transition-all hover:border-[#00f5dc]/45 hover:bg-[#00f5dc]/15 hover:text-[#00f5dc] active:scale-95 cursor-pointer"
          >
            {mood.label}
          </button>
        ))}
      </div>

      {/* Tarjeta Editorial Hero */}
      {currentTrack ? (
        <section
          aria-label="Pista en reproducción"
          className="relative overflow-hidden rounded-[20px] border border-white/15 bg-[#0e141f]/80 p-4 sm:p-5 shadow-2xl"
        >
          {currentTrack.thumbnail_url && (
            <img
              src={currentTrack.thumbnail_url}
              alt=""
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 size-full scale-110 object-cover opacity-30 blur-2xl"
            />
          )}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              background: palette
                ? `linear-gradient(125deg, ${palette.primary} 0%, rgba(5,7,11,0.72) 48%, rgba(5,7,11,0.92) 100%)`
                : "linear-gradient(125deg, rgba(0,245,220,0.22) 0%, rgba(5,7,11,0.82) 55%, rgba(5,7,11,0.94) 100%)",
            }}
          />

          <div className="relative z-10 flex flex-col sm:flex-row items-center sm:items-end gap-4">
            <button
              type="button"
              onClick={onOpenImmersive}
              className="relative size-28 sm:size-32 shrink-0 overflow-hidden rounded-[18px] border border-white/20 shadow-[0_14px_28px_rgba(0,0,0,0.6)] group cursor-pointer"
              title="Abrir vista inmersiva (I)"
            >
              {currentTrack.thumbnail_url ? (
                <img
                  src={currentTrack.thumbnail_url}
                  alt=""
                  className="size-full object-cover transition-transform duration-300 group-hover:scale-105"
                />
              ) : (
                <div className="size-full flex items-center justify-center bg-white/5">
                  <Headphones className="size-10 text-[#00f5dc]" />
                </div>
              )}
            </button>

            <div className="flex min-w-0 flex-1 flex-col gap-1.5 text-center sm:text-left w-full">
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                <span className="text-[11px] font-bold uppercase tracking-widest text-[#00f5dc]">
                  {isPlaying ? "En reproducción" : "En pausa"}
                </span>
                {radioEnabled && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#00f5dc]/15 border border-[#00f5dc]/35 px-2 py-0.5 text-[11px] font-medium text-[#00f5dc]">
                    <Radio className="size-3" />
                    Radio infinita
                  </span>
                )}
              </div>

              <h2
                className="text-lg sm:text-xl font-bold tracking-tight text-white leading-snug line-clamp-2"
                title={currentTrack.title}
              >
                {currentTrack.title}
              </h2>
              <p
                className="text-xs font-medium text-white/75 truncate"
                title={currentTrack.artist || "Cadence Music"}
              >
                {currentTrack.artist || "Cadence Music"}
              </p>

              {currentLyric && !isLyricsOpen && (
                <button
                  type="button"
                  onClick={onToggleLyrics}
                  className="mt-0.5 inline-flex max-w-full items-center justify-center sm:justify-start gap-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 px-2.5 py-1 text-[11px] font-medium text-[#00f5dc] transition-colors cursor-pointer"
                  title="Abrir panel de letras (Y)"
                >
                  <Mic2 className="size-3 shrink-0" />
                  <span className="truncate">{currentLyric}</span>
                </button>
              )}

              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1.5">
                <button
                  type="button"
                  onClick={onTogglePlayback}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-bold text-black shadow-[0_6px_20px_rgba(255,255,255,0.22)] hover:bg-white/90 active:scale-95 transition-all cursor-pointer"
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

                <FavoriteButton
                  variant="pill"
                  isFavorite={isFavorite}
                  title={currentTrack.title}
                  onToggle={() => onToggleFavorite(currentTrack)}
                />

                <button
                  type="button"
                  onClick={onToggleLyrics}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-all cursor-pointer",
                    isLyricsOpen
                      ? "border-[#00f5dc]/45 bg-[#00f5dc]/20 text-[#00f5dc]"
                      : "border-white/15 bg-white/[0.05] text-white/80 hover:bg-white/10 hover:text-white",
                  )}
                >
                  <Mic2 className="size-3.5" />
                  <span>Letras</span>
                </button>

                <button
                  type="button"
                  onClick={onOpenImmersive}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.05] px-3 py-1.5 text-xs font-medium text-white/85 hover:bg-white/10 hover:text-white transition-all cursor-pointer"
                >
                  <Sparkles className="size-3.5 text-[#00f5dc]" />
                  <span>Inmersivo</span>
                </button>
              </div>
            </div>
          </div>
        </section>
      ) : (
        <section
          aria-label="Inicio rápido"
          className="relative overflow-hidden rounded-[20px] border border-white/15 bg-gradient-to-br from-[#00f5dc]/15 via-[#0e141f]/90 to-[#7c4dff]/15 p-5 shadow-xl"
        >
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest text-[#00f5dc]">
              <Disc3 className="size-4" />
              <span>Explora en Liquid Glass</span>
            </div>
            <h1 className="text-lg sm:text-xl font-bold tracking-tight text-white">
              ¿Qué quieres escuchar hoy?
            </h1>
            <p className="text-xs text-white/75 max-w-md leading-relaxed">
              Escribe un artista, canción o pega un enlace de YouTube arriba y pulsa{" "}
              <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[11px] text-white/90 border border-white/15">
                Enter
              </kbd>
              . Con Radio Infinita activa, la música no se detiene al terminar cada pista.
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {STARTER_CHIPS.map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => onQuickSearch(chip.query)}
                  className="min-h-8 rounded-full border border-white/15 bg-white/[0.08] px-3.5 py-1.5 text-xs font-medium text-white transition-all hover:border-[#00f5dc]/50 hover:bg-[#00f5dc]/20 hover:text-[#00f5dc] active:scale-95 cursor-pointer"
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Escuchado recientemente (Carrusel horizontal estilo iOS/Android) */}
      {recentTracks.length > 0 && (
        <section aria-label="Escuchado recientemente" className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between px-0.5">
            <h2 className="text-sm font-bold tracking-tight text-white">
              Escuchado recientemente
            </h2>
            <button
              type="button"
              onClick={() => onPlayTrackList(recentTracks, 0)}
              className="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-1 text-[11px] font-semibold text-[#00f5dc] hover:bg-[#00f5dc]/15 transition-colors cursor-pointer"
            >
              <Play className="size-3 fill-current" />
              <span>Reproducir todo</span>
            </button>
          </div>
          <div className="flex gap-3 overflow-x-auto pb-2 no-scrollbar">
            {recentTracks.slice(0, 8).map((track, idx) => {
              const active = currentTrack?.id === track.id;
              return (
                <div
                  key={track.id}
                  className={cn(
                    "group glass-row w-[132px] shrink-0 rounded-2xl p-2 flex flex-col gap-2",
                    active && "glass-row-active",
                  )}
                >
                  <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-white/5 border border-white/10">
                    {track.thumbnail_url ? (
                      <img
                        src={track.thumbnail_url}
                        alt=""
                        loading="lazy"
                        className="size-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    ) : (
                      <div className="size-full flex items-center justify-center">
                        <Headphones className="size-6 text-[#00f5dc]/70" />
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => onPlayTrack(track)}
                      aria-label={`Reproducir ${track.title}`}
                      className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer"
                    >
                      <span className="flex size-9 items-center justify-center rounded-full bg-white text-black shadow-lg">
                        <Play className="size-4 fill-black ml-0.5" />
                      </span>
                    </button>
                    <div className="absolute right-1.5 top-1.5">
                      <FavoriteButton
                        isFavorite={favoriteIds.has(track.id)}
                        title={track.title}
                        onToggle={(e) => {
                          e.stopPropagation();
                          onToggleFavorite(track);
                        }}
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onPlayTrackList(recentTracks, idx)}
                    className="flex flex-col text-left min-w-0 cursor-pointer"
                  >
                    <span
                      title={track.title}
                      className={cn(
                        "truncate text-xs font-semibold",
                        active ? "text-[#00f5dc]" : "text-white",
                      )}
                    >
                      {track.title}
                    </span>
                    <span
                      title={track.artist || "Cadence"}
                      className="truncate text-[11px] text-white/65"
                    >
                      {track.artist || "Cadence"}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Bento Grid de Géneros (paridad Android SearchScreen & iOS SearchView) */}
      <section aria-label="Explorar por género" className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between px-0.5">
          <h2 className="text-sm font-bold tracking-tight text-white">
            Explorar por vibra y género
          </h2>
          <span className="text-[11px] text-white/60">Toca para descubrir</span>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5">
          {BENTO_GENRES.map((genre) => (
            <button
              key={genre.id}
              type="button"
              onClick={() => onQuickSearch(genre.query)}
              className={cn(
                "group relative overflow-hidden rounded-2xl border border-white/15 bg-gradient-to-br p-3.5 text-left transition-all hover:scale-[1.01] hover:border-white/25 active:scale-[0.98] cursor-pointer",
                genre.gradientClass,
              )}
            >
              <div className="flex flex-col gap-0.5">
                <span className="text-xs font-bold text-white leading-tight">
                  {genre.title}
                </span>
                <span className="text-[11px] text-white/75 truncate">
                  {genre.subtitle}
                </span>
              </div>
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -right-3 -bottom-3 size-12 rounded-full opacity-35 blur-lg transition-opacity group-hover:opacity-60"
                style={{ backgroundColor: genre.accentColor }}
              />
            </button>
          ))}
        </div>
      </section>
    </div>
  );
});
