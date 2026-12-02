import type { SearchResult } from "@/lib/tauri";

// Favoritos guardados en localStorage (como los recientes): la lista es del
// usuario de este PC y no necesita pasar por el backend.

export const FAVORITES_STORAGE_KEY = "cadence_favorites";
export const MAX_FAVORITES = 500;

function isTrack(value: unknown): value is SearchResult {
  if (!value || typeof value !== "object") return false;
  const t = value as Record<string, unknown>;
  return typeof t.id === "string" && t.id !== "" && typeof t.title === "string";
}

/** Lee la lista guardada; datos corruptos o ajenos se descartan sin romper. */
export function parseFavorites(raw: string | null): SearchResult[] {
  if (!raw) return [];
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    const seen = new Set<string>();
    const out: SearchResult[] = [];
    for (const item of data) {
      if (isTrack(item) && !seen.has(item.id)) {
        seen.add(item.id);
        out.push(item);
      }
    }
    return out.slice(0, MAX_FAVORITES);
  } catch {
    return [];
  }
}

/** Añade al principio si no estaba; lo quita si ya estaba. */
export function toggleFavorite(list: SearchResult[], track: SearchResult): SearchResult[] {
  if (list.some((t) => t.id === track.id)) {
    return list.filter((t) => t.id !== track.id);
  }
  return [track, ...list].slice(0, MAX_FAVORITES);
}
