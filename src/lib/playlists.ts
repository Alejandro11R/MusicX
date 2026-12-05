import type { SearchResult } from "@/lib/tauri";

export const PLAYLISTS_STORAGE_KEY = "cadence_playlists";
export const MAX_PLAYLISTS = 100;
export const MAX_TRACKS_PER_PLAYLIST = 500;

export interface UserPlaylist {
  id: string;
  name: string;
  tracks: SearchResult[];
  createdAt: number;
}

function isTrack(value: unknown): value is SearchResult {
  if (!value || typeof value !== "object") return false;
  const t = value as Record<string, unknown>;
  return typeof t.id === "string" && t.id !== "" && typeof t.title === "string";
}

function isPlaylist(value: unknown): value is UserPlaylist {
  if (!value || typeof value !== "object") return false;
  const p = value as Record<string, unknown>;
  return (
    typeof p.id === "string" &&
    p.id !== "" &&
    typeof p.name === "string" &&
    Array.isArray(p.tracks) &&
    typeof p.createdAt === "number"
  );
}

/** Lee playlists desde JSON preservando solo entradas válidas y únicas. */
export function parsePlaylists(raw: string | null): UserPlaylist[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seenIds = new Set<string>();
    const out: UserPlaylist[] = [];
    for (const item of parsed) {
      if (!isPlaylist(item) || seenIds.has(item.id)) continue;
      const name = item.name.trim();
      if (!name) continue;
      seenIds.add(item.id);
      const trackSeen = new Set<string>();
      const tracks: SearchResult[] = [];
      for (const track of item.tracks) {
        if (isTrack(track) && !trackSeen.has(track.id)) {
          trackSeen.add(track.id);
          tracks.push(track);
        }
      }
      out.push({
        id: item.id,
        name,
        tracks: tracks.slice(0, MAX_TRACKS_PER_PLAYLIST),
        createdAt: Number.isFinite(item.createdAt) ? item.createdAt : Date.now(),
      });
    }
    return out.slice(0, MAX_PLAYLISTS);
  } catch {
    return [];
  }
}

export function createPlaylist(
  playlists: UserPlaylist[],
  name: string,
  initialTrack?: SearchResult,
  now = Date.now(),
  id = `pl_${now}_${Math.random().toString(36).slice(2, 7)}`,
): UserPlaylist[] {
  const cleanName = name.trim();
  if (!cleanName) return playlists;
  const next: UserPlaylist = {
    id,
    name: cleanName,
    tracks: initialTrack ? [initialTrack] : [],
    createdAt: now,
  };
  return [next, ...playlists].slice(0, MAX_PLAYLISTS);
}

export function deletePlaylist(
  playlists: UserPlaylist[],
  playlistId: string,
): UserPlaylist[] {
  return playlists.filter((pl) => pl.id !== playlistId);
}

export function renamePlaylist(
  playlists: UserPlaylist[],
  playlistId: string,
  name: string,
): UserPlaylist[] {
  const cleanName = name.trim();
  if (!cleanName) return playlists;
  return playlists.map((pl) => (pl.id === playlistId ? { ...pl, name: cleanName } : pl));
}

export function addTrackToPlaylist(
  playlists: UserPlaylist[],
  playlistId: string,
  track: SearchResult,
): UserPlaylist[] {
  return playlists.map((pl) => {
    if (pl.id !== playlistId) return pl;
    if (pl.tracks.some((t) => t.id === track.id)) return pl;
    return {
      ...pl,
      tracks: [...pl.tracks, track].slice(0, MAX_TRACKS_PER_PLAYLIST),
    };
  });
}

export function removeTrackFromPlaylist(
  playlists: UserPlaylist[],
  playlistId: string,
  trackId: string,
): UserPlaylist[] {
  return playlists.map((pl) => {
    if (pl.id !== playlistId) return pl;
    return {
      ...pl,
      tracks: pl.tracks.filter((t) => t.id !== trackId),
    };
  });
}

/** Devuelve hasta 4 carátulas distintas para construir un mosaico 2×2. */
export function getPlaylistCovers(playlist: UserPlaylist): string[] {
  const covers: string[] = [];
  const seen = new Set<string>();
  for (const track of playlist.tracks) {
    const url = track.thumbnail_url?.trim();
    if (url && !seen.has(url)) {
      seen.add(url);
      covers.push(url);
      if (covers.length === 4) break;
    }
  }
  return covers;
}

/** Devuelve una copia mezclada (Fisher-Yates) para reproducir en aleatorio. */
export function shuffleTracks(
  tracks: readonly SearchResult[],
  randomFn: () => number = Math.random,
): SearchResult[] {
  const copy = [...tracks];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(randomFn() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
