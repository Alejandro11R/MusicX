"use client";

import { useEffect, useRef, useState, useMemo } from "react";
import { Dialog } from "radix-ui";
import {
  Search,
  Play,
  Pause,
  SkipForward,
  SkipBack,
  Volume2,
  Volume1,
  VolumeX,
  Sparkles,
  Music2,
  Mic2,
  Timer,
  Layers,
  Repeat,
  Radio,
  Shuffle,
  Moon,
  Sliders,
  X,
  History,
  type LucideIcon,
} from "lucide-react";
import type { AudioPreset, PlayerState, SearchResult } from "@/lib/tauri";
import { formatCommandShortcut } from "@/lib/ux";
import { cn } from "@/lib/utils";

export interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onSearch: (q: string) => void;
  onPlayTrack: (track: SearchResult) => void;
  onTogglePlayback: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onToggleMute: () => void;
  onToggleLoop: () => void;
  onSetVolume: (vol: number) => void;
  onSelectPreset: (preset: AudioPreset) => void;
  onToggleFocus: () => void;
  onToggleImmersive: () => void;
  onToggleLyrics?: () => void;
  isLyricsOpen?: boolean;
  onToggleQueue: () => void;
  onToggleRadio?: () => void;
  onToggleShuffle?: () => void;
  onSetSleepMinutes?: (minutes: number | null) => void;
  onFocusSearch?: () => void;
  isMac?: boolean;
  recentTracks: SearchResult[];
  playerState: PlayerState | null;
}

type Category =
  | "Búsqueda Directa"
  | "Comandos de Reproducción"
  | "Vistas y Modos"
  | "Presets de Audio"
  | "Historial Reciente";

interface CommandItem {
  id: string;
  category: Category;
  label: string;
  description?: string;
  keywords?: string;
  shortcut?: string;
  icon: LucideIcon;
  active?: boolean;
  execute: () => void;
}

const CATEGORIES: readonly Category[] = [
  "Búsqueda Directa",
  "Comandos de Reproducción",
  "Vistas y Modos",
  "Presets de Audio",
  "Historial Reciente",
];

const PRESETS: ReadonlyArray<{
  value: AudioPreset;
  label: string;
  description: string;
  icon: LucideIcon;
}> = [
  {
    value: "normal",
    label: "Sonido Original / Plano",
    description: "Audio sin ecualizaciones añadidas",
    icon: Sliders,
  },
  {
    value: "lofi",
    label: "Lofi Chill & Warmth",
    description: "Filtro cálido y suave para relajación",
    icon: Sparkles,
  },
  {
    value: "bass_boost",
    label: "Bass Boost Intenso",
    description: "Realce potente de frecuencias bajas",
    icon: Volume2,
  },
  {
    value: "loudnorm",
    label: "Normalización EBU R128",
    description: "Nivela el volumen constante",
    icon: Radio,
  },
  {
    value: "slowed_reverb",
    label: "Slowed + Reverb",
    description: "Atmósfera espaciosa y ritmo pausado",
    icon: Music2,
  },
  {
    value: "nightcore",
    label: "Nightcore Enérgico",
    description: "Acelera el pitch y tempo +25%",
    icon: Sparkles,
  },
];

function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("es")
    .trim();
}

export function CommandPalette({
  isOpen,
  onClose,
  onSearch,
  onPlayTrack,
  onTogglePlayback,
  onNext,
  onPrevious,
  onToggleMute,
  onToggleLoop,
  onSetVolume,
  onSelectPreset,
  onToggleFocus,
  onToggleImmersive,
  onToggleLyrics,
  isLyricsOpen,
  onToggleQueue,
  onToggleRadio,
  onToggleShuffle,
  onSetSleepMinutes,
  onFocusSearch,
  isMac = false,
  recentTracks,
  playerState,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const isPlaying = playerState?.status === "Playing";
  const isMuted = (playerState?.volume ?? 100) === 0;
  const isLooping = playerState?.looping ?? false;
  const commandShortcut = formatCommandShortcut(isMac);

  const systemCommands = useMemo<CommandItem[]>(() => {
    return [
      {
        id: "toggle-playback",
        category: "Comandos de Reproducción",
        label: isPlaying ? "Pausar reproducción" : "Reanudar música",
        description: isPlaying ? "Detener temporalmente el audio" : "Seguir reproduciendo la pista",
        keywords: "play pause pausar continuar espacio",
        shortcut: "Espacio",
        icon: isPlaying ? Pause : Play,
        execute: onTogglePlayback,
      },
      ...(onToggleRadio
        ? [
            {
              id: "toggle-radio",
              category: "Comandos de Reproducción" as const,
              label: playerState?.radio_enabled ? "Desactivar radio infinita" : "Activar radio infinita",
              description: "Al acabarse la cola, seguir con canciones parecidas",
              keywords: "radio infinita mix autoplay parecidas continuar",
              icon: Radio,
              active: !!playerState?.radio_enabled,
              execute: onToggleRadio,
            },
          ]
        : []),
      ...(onToggleShuffle
        ? [
            {
              id: "toggle-shuffle",
              category: "Comandos de Reproducción" as const,
              label: playerState?.shuffle_enabled ? "Desactivar aleatorio" : "Mezclar cola siguiente",
              description: "Reordenar aleatoriamente las próximas pistas",
              keywords: "shuffle aleatorio mezclar cola",
              icon: Shuffle,
              active: !!playerState?.shuffle_enabled,
              execute: onToggleShuffle,
            },
          ]
        : []),
      ...(onSetSleepMinutes
        ? [
            {
              id: "sleep-30",
              category: "Comandos de Reproducción" as const,
              label: "Temporizador de sueño (30 min)",
              description: "Pausar reproducción automáticamente tras 30 minutos",
              keywords: "sleep sueno dormir temporizador 30",
              icon: Moon,
              execute: () => onSetSleepMinutes(30),
            },
            {
              id: "sleep-off",
              category: "Comandos de Reproducción" as const,
              label: "Cancelar temporizador de sueño",
              description: "Desactivar el apagado programado",
              keywords: "sleep sueno cancelar apagar temporizador",
              icon: Moon,
              execute: () => onSetSleepMinutes(null),
            },
          ]
        : []),
      {
        id: "next-track",
        category: "Comandos de Reproducción",
        label: "Siguiente canción",
        description: "Avanzar a la próxima pista de la cola",
        keywords: "siguiente next avanzar saltar",
        shortcut: "N",
        icon: SkipForward,
        execute: onNext,
      },
      {
        id: "prev-track",
        category: "Comandos de Reproducción",
        label: "Canción anterior",
        description: "Volver a reproducir la pista anterior",
        keywords: "anterior prev atras volver",
        shortcut: "P",
        icon: SkipBack,
        execute: onPrevious,
      },
      {
        id: "toggle-mute",
        category: "Comandos de Reproducción",
        label: isMuted ? "Activar sonido" : "Silenciar audio (Mute)",
        description: isMuted ? "Restaurar nivel de volumen anterior" : "Poner volumen en cero",
        keywords: "mute silencio desilenciar volumen audio",
        shortcut: "M",
        icon: isMuted ? VolumeX : Volume2,
        execute: onToggleMute,
      },
      {
        id: "toggle-loop",
        category: "Comandos de Reproducción",
        label: isLooping ? "Desactivar repetición continua" : "Repetir canción en bucle",
        description: isLooping ? "Reproducción secuencial de la cola" : "Repetir el track actual indefinidamente",
        keywords: "loop bucle repetir repeticion",
        shortcut: "L",
        icon: Repeat,
        active: isLooping,
        execute: onToggleLoop,
      },
      {
        id: "vol-50",
        category: "Comandos de Reproducción",
        label: "Volumen al 50%",
        description: "Ajustar volumen a nivel medio cómodo",
        keywords: "volumen 50 mitad medio",
        icon: Volume1,
        execute: () => onSetVolume(50),
      },
      {
        id: "vol-100",
        category: "Comandos de Reproducción",
        label: "Volumen al 100%",
        description: "Ajustar volumen al máximo",
        keywords: "volumen 100 maximo full",
        icon: Volume2,
        execute: () => onSetVolume(100),
      },
      {
        id: "toggle-lyrics",
        category: "Vistas y Modos",
        label: "Abrir / Cerrar panel de letras",
        description: "Mostrar letras sincronizadas junto a la biblioteca",
        keywords: "letras lyrics sincronizadas karaoke panel",
        shortcut: "Y",
        icon: Mic2,
        active: isLyricsOpen,
        execute: () => onToggleLyrics?.(),
      },
      {
        id: "toggle-immersive",
        category: "Vistas y Modos",
        label: "Modo Inmersivo & Letras",
        description: "Abrir vista a pantalla completa con letras sincronizadas",
        keywords: "letras lyrics inmersivo karaoke pantalla",
        shortcut: "I",
        icon: Music2,
        execute: onToggleImmersive,
      },
      {
        id: "toggle-focus",
        category: "Vistas y Modos",
        label: "Alternar Focus Studio (Pomodoro)",
        description: "Espacio de trabajo sin distracciones con temporizador",
        keywords: "focus pomodoro estudio concentracion tiempo",
        shortcut: "Shift+F",
        icon: Timer,
        execute: onToggleFocus,
      },
      {
        id: "toggle-queue",
        category: "Vistas y Modos",
        label: "Abrir / Cerrar Cola de Reproducción",
        description: "Ver pistas en cola y añadir o reordenar",
        keywords: "cola queue lista reproduccion",
        shortcut: "Q",
        icon: Layers,
        execute: onToggleQueue,
      },
      {
        id: "focus-search",
        category: "Vistas y Modos",
        label: "Enfocar buscador",
        description: "Ir al campo de búsqueda o pegar un enlace",
        keywords: "buscar search lupa filtro",
        shortcut: "/",
        icon: Search,
        execute: () => onFocusSearch?.(),
      },
      {
        id: "toggle-palette",
        category: "Vistas y Modos",
        label: "Alternar Paleta de Comandos",
        description: "Abrir o cerrar esta paleta de comandos",
        keywords: "paleta comandos atajos ctrl k cmd k",
        shortcut: commandShortcut,
        icon: Sparkles,
        execute: onClose,
      },
      ...PRESETS.map((p) => ({
        id: `preset-${p.value}`,
        category: "Presets de Audio" as Category,
        label: `Preset: ${p.label}`,
        description: p.description,
        keywords: `preset ecualizador eq audio ${p.value}`,
        icon: p.icon,
        active: playerState?.audio_preset === p.value,
        execute: () => onSelectPreset(p.value),
      })),
      ...recentTracks.map((track, idx) => ({
        id: `recent-${track.id}-${idx}`,
        category: "Historial Reciente" as Category,
        label: track.title,
        description: track.artist ?? "Pista reciente",
        keywords: `reciente historia ${track.title} ${track.artist ?? ""}`,
        icon: History,
        execute: () => onPlayTrack(track),
      })),
    ];
  }, [
    isPlaying,
    isMuted,
    isLooping,
    isLyricsOpen,
    commandShortcut,
    playerState?.audio_preset,
    playerState?.radio_enabled,
    playerState?.shuffle_enabled,
    recentTracks,
    onTogglePlayback,
    onNext,
    onPrevious,
    onToggleMute,
    onToggleLoop,
    onSetVolume,
    onToggleLyrics,
    onToggleImmersive,
    onToggleFocus,
    onToggleQueue,
    onToggleRadio,
    onToggleShuffle,
    onSetSleepMinutes,
    onFocusSearch,
    onClose,
    onSelectPreset,
    onPlayTrack,
  ]);

  const filteredCommands = useMemo<CommandItem[]>(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      return systemCommands;
    }

    const tokens = normalize(trimmed).split(/\s+/);
    const matched = systemCommands.filter((cmd) => {
      const text = normalize(
        `${cmd.label} ${cmd.description ?? ""} ${cmd.keywords ?? ""} ${cmd.shortcut ?? ""}`,
      );
      return tokens.every((tok) => text.includes(tok));
    });

    const directSearch: CommandItem = {
      id: "direct-search",
      category: "Búsqueda Directa",
      label: `Buscar canciones: "${trimmed}"`,
      description: "Buscar resultados en YouTube y biblioteca",
      keywords: "buscar search youtube",
      icon: Search,
      execute: () => onSearch(trimmed),
    };

    return [directSearch, ...matched];
  }, [query, systemCommands, onSearch]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    if (isOpen) {
      setQuery("");
      setSelectedIndex(0);
      window.setTimeout(() => {
        inputRef.current?.focus();
      }, 20);
    }
  }, [isOpen]);

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopPropagation();
      onClose();
      return;
    }

    if (filteredCommands.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % filteredCommands.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((prev) => (prev - 1 + filteredCommands.length) % filteredCommands.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const current = filteredCommands[selectedIndex];
      if (current) {
        current.execute();
        onClose();
      }
    }
  }

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const selectedEl = list.querySelector(`[data-index="${selectedIndex}"]`) as HTMLElement | null;
    if (selectedEl) {
      selectedEl.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [selectedIndex]);

  return (
    <Dialog.Root
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xl animate-in fade-in duration-150" />
        <Dialog.Content
          role="dialog"
          aria-modal="true"
          aria-label="Paleta de comandos"
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            inputRef.current?.focus();
          }}
          onEscapeKeyDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }}
          onKeyDown={handleKeyDown}
          className="fixed left-1/2 top-[10vh] z-50 w-[calc(100vw-1.5rem)] max-w-xl -translate-x-1/2 rounded-2xl bg-neutral-950/95 border border-white/15 p-3.5 sm:p-4 shadow-2xl shadow-black/80 flex flex-col gap-3 text-white animate-in fade-in zoom-in-95 duration-150 overflow-hidden outline-none"
        >
          <Dialog.Title className="sr-only">Paleta de comandos</Dialog.Title>

          {/* Cabecera con campo de búsqueda */}
          <div className="relative flex items-center gap-2.5 border-b border-white/10 pb-3">
            <Search className="size-4 sm:size-5 text-teal-300 shrink-0" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Comando o canción…"
              className="w-full min-w-0 bg-transparent text-sm font-medium text-white placeholder-white/60 focus:outline-none focus-visible:outline-none"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Limpiar búsqueda de comandos"
                className="text-white/70 hover:text-white p-1.5 rounded-md transition-colors cursor-pointer"
              >
                <X className="size-4" />
              </button>
            ) : (
              <kbd className="inline-block px-2 py-0.5 rounded text-[11px] font-mono font-semibold bg-white/10 text-white/70 border border-white/15 shrink-0">
                ESC
              </kbd>
            )}
          </div>

          {/* Lista de comandos agrupada por categoría */}
          <div
            ref={listRef}
            className="max-h-[50vh] overflow-y-auto space-y-4 pr-1 scrollbar-thin scrollbar-thumb-white/20"
          >
            {filteredCommands.length === 0 ? (
              <div className="py-8 text-center text-sm text-white/70">
                No se encontraron comandos o canciones coincidentes.
              </div>
            ) : (
              CATEGORIES.map((category) => {
                const items = filteredCommands.filter((cmd) => cmd.category === category);
                if (items.length === 0) return null;

                return (
                  <div key={category} className="space-y-1">
                    <div className="px-2 text-[11px] font-semibold uppercase tracking-wider text-teal-300/85">
                      {category}
                    </div>
                    {items.map((cmd) => {
                      const idx = filteredCommands.indexOf(cmd);
                      const isSelected = idx === selectedIndex;
                      const Icon = cmd.icon;

                      return (
                        <button
                          key={cmd.id}
                          type="button"
                          data-index={idx}
                          onClick={() => {
                            cmd.execute();
                            onClose();
                          }}
                          onMouseEnter={() => setSelectedIndex(idx)}
                          className={cn(
                            "w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl cursor-pointer select-none transition-all duration-100 text-left",
                            isSelected
                              ? "bg-white/15 text-white border border-white/20 shadow-md"
                              : "text-white/80 hover:bg-white/5 hover:text-white border border-transparent",
                          )}
                        >
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <div
                              className={cn(
                                "p-1.5 rounded-lg shrink-0",
                                isSelected ? "bg-teal-500/20 text-teal-300" : "bg-white/5 text-white/70",
                              )}
                            >
                              <Icon className="size-4" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-medium truncate" title={cmd.label}>
                                {cmd.label}
                              </p>
                              {cmd.description && (
                                <p className="text-[11px] text-white/70 truncate">
                                  {cmd.description}
                                </p>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {cmd.active && (
                              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-teal-500/20 text-teal-300 border border-teal-500/30 shrink-0">
                                Activo
                              </span>
                            )}
                            {cmd.shortcut && (
                              <kbd className="px-1.5 py-0.5 rounded text-[11px] font-mono bg-white/10 text-white/80 border border-white/15 shrink-0">
                                {cmd.shortcut}
                              </kbd>
                            )}
                            {isSelected && (
                              <kbd className="hidden sm:inline-block px-1.5 py-0.5 rounded text-[11px] font-mono bg-white/20 text-white shrink-0">
                                ↵
                              </kbd>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                );
              })
            )}
          </div>

          {/* Pie de paleta con tips de navegación */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2 text-[11px] text-white/60 px-1">
            <div className="flex flex-wrap items-center gap-3">
              <span>
                <kbd className="font-mono text-white/80">↑ ↓</kbd> navegar
              </span>
              <span>
                <kbd className="font-mono text-white/80">↵</kbd> ejecutar
              </span>
              <span>
                <kbd className="font-mono text-white/80">esc</kbd> cerrar
              </span>
              <span>
                <kbd className="font-mono text-white/80">{commandShortcut}</kbd> abrir/cerrar
              </span>
            </div>
            <div className="hidden sm:flex items-center gap-1.5 text-teal-300/80 font-medium">
              <Sparkles className="size-3" />
              <span>Cadence Command Center</span>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export default CommandPalette;
