import React from "react";
import { ChevronDown, ChevronUp, ListMusic, Radio, Shuffle, X } from "lucide-react";
import { EqualizerBars } from "@/components/ui/EqualizerBars";
import { ScrollArea } from "@/components/ui/scroll-area";
import { formatDuration } from "@/lib/playback";
import type { QueueItem } from "@/lib/tauri";
import { cn } from "@/lib/utils";

export interface QueuePanelProps {
  queue: QueueItem[];
  currentTrackId?: string;
  /** Recibe el ID del elemento (no el índice: la cola puede cambiar entre el render y el clic). */
  onPlayItem: (itemId: string) => void;
  onRemoveItem: (id: string, e: React.MouseEvent) => void;
  onMoveItem?: (fromIndex: number, toIndex: number) => void;
  onClearQueue: () => void;
  onClose?: () => void;
  /** Radio infinita: al acabarse la cola, añade canciones parecidas. */
  radioEnabled?: boolean;
  onToggleRadio?: () => void;
  shuffleEnabled?: boolean;
  onToggleShuffle?: () => void;
}

export const QueuePanel = React.memo(function QueuePanel({
  queue,
  currentTrackId,
  onPlayItem,
  onRemoveItem,
  onMoveItem,
  onClearQueue,
  onClose,
  radioEnabled = false,
  onToggleRadio,
  shuffleEnabled = false,
  onToggleShuffle,
}: QueuePanelProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5 p-1">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-white/85">
          <ListMusic className="size-3.5 text-[#00f5dc]" />
          Hilo de escucha ({queue.length})
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {onToggleShuffle && (
            <button
              type="button"
              onClick={onToggleShuffle}
              aria-pressed={shuffleEnabled}
              title={shuffleEnabled ? "Aleatorio activo" : "Mezclar cola siguiente"}
              className={cn(
                "flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer",
                shuffleEnabled
                  ? "border-[#00f5dc]/45 bg-[#00f5dc]/18 text-[#00f5dc]"
                  : "border-white/10 text-white/70 hover:text-white hover:bg-white/10",
              )}
            >
              <Shuffle className="size-3" />
              Mezclar
            </button>
          )}
          {onToggleRadio && (
            <button
              type="button"
              onClick={onToggleRadio}
              aria-pressed={radioEnabled}
              title={
                radioEnabled
                  ? "Radio activa: al acabarse la cola sigue con canciones parecidas"
                  : "Activar radio: al acabarse la cola sigue con canciones parecidas"
              }
              className={cn(
                "flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors cursor-pointer",
                radioEnabled
                  ? "border-[#00f5dc]/45 bg-[#00f5dc]/18 text-[#00f5dc]"
                  : "border-white/10 text-white/70 hover:text-white hover:bg-white/10",
              )}
            >
              <Radio className="size-3" />
              Radio {radioEnabled ? "ON" : "OFF"}
            </button>
          )}
          {queue.length > 0 && (
            <button
              type="button"
              onClick={onClearQueue}
              className="text-[11px] text-white/70 hover:text-rose-300 transition-colors px-1 cursor-pointer"
            >
              Limpiar
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="text-[11px] text-white/70 hover:text-white transition-colors px-1 cursor-pointer"
            >
              Cerrar
            </button>
          )}
        </div>
      </div>

      {queue.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center p-6 select-none">
          <div className="size-10 rounded-xl liquid-pill flex items-center justify-center text-white/60 shadow-sm">
            <ListMusic className="size-5" />
          </div>
          <p className="text-xs text-white/75">La cola está vacía</p>
          <p className="text-[11px] text-white/60 max-w-[260px]">
            {radioEnabled
              ? "Radio Infinita añadirá canciones parecidas automáticamente al reproducir o terminar una pista"
              : "Usa el botón + en cualquier canción para encolarla"}
          </p>
        </div>
      ) : (
        <ScrollArea className="min-h-0 flex-1 pr-1">
          <ol className="flex flex-col gap-1.5 pb-32">
            {queue.map((item, idx) => {
              const isCurrent = currentTrackId === item.track.id;
              return (
                <li key={item.id}>
                  <div
                    className={cn(
                      "group relative flex w-full items-center gap-2 rounded-[14px] p-2 text-left transition-all duration-150",
                      isCurrent ? "glass-row-active" : "glass-row",
                    )}
                  >
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
                      onClick={() => onPlayItem(item.id)}
                    >
                      <div className="relative size-10 shrink-0 overflow-hidden rounded-[10px] bg-white/5 border border-white/10">
                        <img
                          src={item.track.thumbnail_url}
                          alt=""
                          className="size-full object-cover"
                          loading="lazy"
                          onError={(e) => {
                            (e.currentTarget as HTMLElement).style.display = "none";
                          }}
                        />
                        {isCurrent && (
                          <div className="absolute inset-0 flex items-center justify-center bg-black/55">
                            <EqualizerBars />
                          </div>
                        )}
                      </div>
                      <div className="flex min-w-0 flex-1 flex-col justify-center">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            title={item.track.title}
                            className={cn(
                              "truncate text-xs font-semibold leading-tight",
                              isCurrent ? "text-[#00f5dc]" : "text-white/95",
                            )}
                          >
                            {item.track.title}
                          </span>
                          {isCurrent && (
                            <span className="shrink-0 rounded-full bg-[#00f5dc]/20 px-1.5 py-0.2 text-[10px] font-semibold text-[#00f5dc]">
                              Sonando
                            </span>
                          )}
                        </div>
                        {item.track.artist && (
                          <span
                            className="truncate text-[11px] text-white/70"
                            title={item.track.artist}
                          >
                            {item.track.artist}
                          </span>
                        )}
                      </div>
                      <span className="shrink-0 text-[11px] tabular-nums text-white/60">
                        {formatDuration(item.track.duration_seconds)}
                      </span>
                    </button>

                    {onMoveItem && queue.length > 1 && (
                      <div className="flex items-center gap-0.5 shrink-0 opacity-60 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={(e) => {
                            e.stopPropagation();
                            onMoveItem(idx, idx - 1);
                          }}
                          aria-label="Subir en la cola"
                          title="Subir"
                          className="size-6 rounded-md flex items-center justify-center text-white/70 hover:text-white hover:bg-white/10 disabled:opacity-30 cursor-pointer"
                        >
                          <ChevronUp className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === queue.length - 1}
                          onClick={(e) => {
                            e.stopPropagation();
                            onMoveItem(idx, idx + 1);
                          }}
                          aria-label="Bajar en la cola"
                          title="Bajar"
                          className="size-6 rounded-md flex items-center justify-center text-white/70 hover:text-white hover:bg-white/10 disabled:opacity-30 cursor-pointer"
                        >
                          <ChevronDown className="size-3.5" />
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={(e) => onRemoveItem(item.id, e)}
                      className="size-6 shrink-0 rounded-lg flex items-center justify-center text-white/60 hover:text-rose-300 hover:bg-rose-500/10 transition-colors cursor-pointer"
                      title="Quitar de la cola"
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
        </ScrollArea>
      )}
    </div>
  );
});
