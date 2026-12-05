import type { SearchResult } from "@/lib/tauri";
import type { UserPlaylist } from "@/lib/playlists";

export interface ExploreMood {
  id: string;
  label: string;
  query: string;
}

export interface BentoGenre {
  id: string;
  title: string;
  subtitle: string;
  query: string;
  gradientClass: string;
  accentColor: string;
}

export const EXPLORE_MOODS: readonly ExploreMood[] = [
  { id: "para-ti", label: "Para Ti", query: "top music mix hits" },
  { id: "tendencias", label: "Tendencias", query: "top 50 global music" },
  { id: "lofi", label: "Lo-Fi Estudio", query: "lofi hip hop study beats" },
  { id: "corridos", label: "Regional & Corridos", query: "corridos tumbados exitos" },
  { id: "urbano", label: "Urbano & Club", query: "reggaeton urbano hits" },
  { id: "nocturno", label: "Nocturno & Chill", query: "late night chill r&b" },
  { id: "gym", label: "Gym & Power", query: "workout phonk electronic" },
];

export const BENTO_GENRES: readonly BentoGenre[] = [
  {
    id: "lofi-focus",
    title: "Lo-Fi & Focus",
    subtitle: "Beats para programar",
    query: "lofi chill beats focus",
    gradientClass: "from-teal-400/35 via-emerald-500/20 to-cyan-500/10",
    accentColor: "#00F5DC",
  },
  {
    id: "latino-urbano",
    title: "Urbano & Flow",
    subtitle: "Ritmo nocturno",
    query: "musica urbana reggaeton exitos",
    gradientClass: "from-fuchsia-500/35 via-purple-500/20 to-indigo-500/10",
    accentColor: "#C084FC",
  },
  {
    id: "synth-electro",
    title: "Synth & Electronic",
    subtitle: "Energía inmersiva",
    query: "synthwave electronic house mix",
    gradientClass: "from-cyan-400/35 via-sky-500/20 to-blue-500/10",
    accentColor: "#38BDF8",
  },
  {
    id: "regional",
    title: "Regional & Acoustic",
    subtitle: "Voces y guitarra",
    query: "musica regional mexicana exitos",
    gradientClass: "from-amber-400/35 via-orange-500/20 to-rose-500/10",
    accentColor: "#FBBF24",
  },
  {
    id: "rock-alt",
    title: "Rock & Indie",
    subtitle: "Clásicos y modernos",
    query: "indie rock alternative hits",
    gradientClass: "from-rose-500/35 via-pink-500/20 to-purple-500/10",
    accentColor: "#FB7185",
  },
  {
    id: "piano-chill",
    title: "Piano & Ambient",
    subtitle: "Calma profunda",
    query: "ambient piano instrumental calm",
    gradientClass: "from-indigo-400/35 via-violet-500/20 to-teal-500/10",
    accentColor: "#818CF8",
  },
];

export interface MusicalPulse {
  topArtist: string | null;
  recentCount: number;
  favoriteCount: number;
  playlistCount: number;
}

/** Resume el pulso de escucha local para la tarjeta "Tu Pulso Musical". */
export function computeMusicalPulse(
  recentTracks: readonly SearchResult[],
  favorites: readonly SearchResult[],
  playlists: readonly UserPlaylist[],
): MusicalPulse {
  const counts = new Map<string, number>();
  for (const track of [...favorites, ...recentTracks]) {
    const artist = track.artist?.trim();
    if (!artist || artist === "Archivo Local") continue;
    counts.set(artist, (counts.get(artist) ?? 0) + 1);
  }
  let topArtist: string | null = null;
  let bestCount = 0;
  for (const [artist, count] of counts) {
    if (count > bestCount) {
      topArtist = artist;
      bestCount = count;
    }
  }
  return {
    topArtist,
    recentCount: recentTracks.length,
    favoriteCount: favorites.length,
    playlistCount: playlists.length,
  };
}
