import { useSyncExternalStore } from "react";

// Posición de reproducción fuera del estado de React.
//
// mpv emite `Progress` a 2 Hz. Si la posición viviera en `playerState`, cada
// tick re-renderizaría todo App (cabecera, fondo, paleta, listas...). Aquí solo
// se suscriben los componentes que muestran la posición.

type Listener = () => void;

let position = 0;
const listeners = new Set<Listener>();

export const playbackPosition = {
  get(): number {
    return position;
  },
  set(next: number) {
    if (!Number.isFinite(next) || next === position) return;
    position = next;
    for (const listener of listeners) listener();
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

/** Posición actual en segundos; re-renderiza en cada cambio. */
export function usePlaybackPosition(): number {
  return useSyncExternalStore(playbackPosition.subscribe, playbackPosition.get);
}

/**
 * Valor derivado de la posición; re-renderiza solo cuando cambia el resultado.
 * `select` debe devolver un primitivo (string, número, null), no un objeto nuevo.
 */
export function usePlaybackSelector<T>(select: (positionSeconds: number) => T): T {
  return useSyncExternalStore(playbackPosition.subscribe, () => select(position));
}
