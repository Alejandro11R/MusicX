import type { UserPlaylist } from "@/lib/playlists";
import type { SearchResult } from "@/lib/tauri";

export interface LocalMatch {
  track: SearchResult;
  sourceLabel: string;
}

function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("es")
    .trim();
}

function looksLikeLinkOrFile(trimmed: string): boolean {
  const lower = trimmed.toLowerCase();
  if (lower.includes("youtube.com") || lower.includes("youtu.be") || lower.startsWith("http")) {
    return true;
  }
  return [".mp3", ".flac", ".wav", ".m4a", ".opus", ".ogg", ".aac"].some((ext) =>
    lower.endsWith(ext),
  );
}

/** Busca coincidencias locales instantáneas (0 ms) en Favoritas, Playlists y Recientes. */
export function findLocalMatches(
  query: string,
  sources: {
    favorites: readonly SearchResult[];
    playlists: readonly UserPlaylist[];
    recentTracks: readonly SearchResult[];
  },
  limit = 6,
): LocalMatch[] {
  const trimmed = query.trim();
  if (trimmed.length < 2 || limit <= 0 || looksLikeLinkOrFile(trimmed)) {
    return [];
  }

  const tokens = normalizeText(trimmed).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];

  const seenIds = new Set<string>();
  const matches: LocalMatch[] = [];

  const tryAdd = (track: SearchResult, sourceLabel: string, extraHaystack = "") => {
    if (matches.length >= limit || seenIds.has(track.id)) return;
    const haystack = normalizeText(
      `${track.title} ${track.artist ?? ""} ${extraHaystack}`,
    );
    if (tokens.every((token) => haystack.includes(token))) {
      seenIds.add(track.id);
      matches.push({ track, sourceLabel });
    }
  };

  for (const track of sources.favorites) {
    tryAdd(track, "Favorita");
    if (matches.length >= limit) return matches;
  }

  for (const playlist of sources.playlists) {
    for (const track of playlist.tracks) {
      tryAdd(track, `Playlist · ${playlist.name}`, playlist.name);
      if (matches.length >= limit) return matches;
    }
  }

  for (const track of sources.recentTracks) {
    tryAdd(track, "Reciente");
    if (matches.length >= limit) return matches;
  }

  return matches;
}
