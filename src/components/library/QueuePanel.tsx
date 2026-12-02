import React from "react";
import { ListMusic, Radio, X } from "lucide-react";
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
  onClearQueue: () => void;
  onClose: () => void;
  /** Radio infinita: al acabarse la cola, añade canciones parecidas. */
  radioEnabled?: boolean;
  onToggleRadio?: () => void;
}

export const QueuePanel = React.memo(function QueuePanel({
  queue,
  currentTrackId,
  onPlayItem,
  onRemoveItem,
  onClearQueue,
  onClose,
  radioEnabled = false,
  onToggleRadio,
}: QueuePanelProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 p-1">
      <div className="flex items-center justify-between px-1">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-white/80">
          <ListMusic className="size-3.5 text-teal-400" />
          Cola de reproducción ({queue.length})
        </span>
        <div className="flex items-center gap-2">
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
                "flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer",
                radioEnabled
                  ? "border-teal-400/40 bg-teal-400/15 text-teal-200"
                  : "border-white/10 text-white/70 hover:text-white hover:bg-white/10",
              )}
            >
              <Radio className="size-3" />
              Radio
            </button>
          )}
          {queue.length > 0 && (
            <button
              type="button"
              onClick={onClearQueue}
              className="text-[11px] text-white/70 hover:text-rose-300 transition-colors"
            >
              Limpiar
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="text-[11px] text-white/70 hover:text-white transition-colors"
          >
            Cerrar
          </button>
        </div>
      </div>

      {queue.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center p-6 select-none">
          <div className="size-10 rounded-xl liquid-pill flex items-center justify-center text-white/60 shadow-sm">
            <ListMusic className="size-5" />
          </div>
          <p className="text-xs text-white/75">La cola está vacía</p>
          <p className="text-[11px] text-white/60">
            {radioEnabled
              ? "La radio añadirá canciones parecidas cuando termine la actual"
              : "Usa el botón + en cualquier canción para encolarla"}
          </p>
        </div>
      ) : (
        <ScrollArea className="min-h-0 flex-1 pr-1">
          <ol className="flex flex-col gap-1.5 pb-32">
            {queue.map((item) => {
              const isCurrent = currentTrackId === item.track.id;
              return (
                <li key={item.id}>
                  <div
                    className={cn(
                      "group relative flex w-full items-center gap-3 rounded-xl p-2 text-left transition-all duration-200",
                      "bg-white/[0.02] hover:bg-white/[0.08] border border-transparent hover:border-white/10",
                      isCurrent && "bg-teal-500/10 border-teal-500/30 shadow-[0_0_15px_-3px_rgba(45,212,191,0.2)]",
                    )}
                  >
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      onClick={() => onPlayItem(item.id)}
                    >
                      <div className="relative size-10 shrink-0 overflow-hidden rounded-lg bg-white/5 border border-white/10 shadow-sm">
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
                          <div className="absolute inset-0 flex items-center justify-center bg-black/60 backdrop-blur-xs">
                            <EqualizerBars />
                          </div>
                        )}
                      </div>
                      <div className="flex min-w-0 flex-1 flex-col justify-center">
                        <span
                          title={item.track.title}
                          className={cn(
                            "truncate text-xs font-medium leading-tight",
                            isCurrent ? "text-teal-300" : "text-white/90",
                          )}
                        >
                          {item.track.title}
                        </span>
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
                    <button
                      type="button"
                      onClick={(e) => onRemoveItem(item.id, e)}
                      className="size-6 shrink-0 rounded-lg flex items-center justify-center text-white/60 hover:text-rose-300 hover:bg-rose-500/10 transition-colors"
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
