import { describe, expect, it } from "vitest";
import type { UserPlaylist } from "./playlists";
import type { SearchResult } from "./tauri";
import { findLocalMatches } from "./local-search";

const track = (id: string, title: string, artist: string | null = "Artista"): SearchResult => ({
  id,
  title,
  artist,
  duration_seconds: 180,
  thumbnail_url: "",
});

describe("findLocalMatches", () => {
  const fav = track("1", "Música Ligera", "Soda Stereo");
  const plTrack = track("2", "Un Verano Sin Ti", "Bad Bunny");
  const recDuplicate = track("1", "Música Ligera", "Soda Stereo");
  const recOther = track("3", "De Música y Café", "Lofi Girl");
  const playlists: UserPlaylist[] = [
    { id: "pl1", name: "Favoritos Verano", tracks: [plTrack], createdAt: 1 },
  ];

  it("matches accents and multi-word tokens across favorites, playlists, and recents with priority deduplication", () => {
    const res = findLocalMatches("musica", {
      favorites: [fav],
      playlists,
      recentTracks: [recDuplicate, recOther],
    });
    expect(res).toHaveLength(2);
    expect(res[0]).toEqual({ track: fav, sourceLabel: "Favorita" });
    expect(res[1]).toEqual({ track: recOther, sourceLabel: "Reciente" });

    const byPlaylistName = findLocalMatches("verano", {
      favorites: [fav],
      playlists,
      recentTracks: [recOther],
    });
    expect(byPlaylistName).toEqual([
      { track: plTrack, sourceLabel: "Playlist · Favoritos Verano" },
    ]);
  });

  it("returns empty for short queries, URLs, local files, or respects limit", () => {
    expect(findLocalMatches("a", { favorites: [fav], playlists, recentTracks: [] })).toEqual([]);
    expect(
      findLocalMatches("https://youtu.be/dQw4w9WgXcQ", {
        favorites: [fav],
        playlists,
        recentTracks: [],
      }),
    ).toEqual([]);
    expect(
      findLocalMatches("/music/song.mp3", {
        favorites: [fav],
        playlists,
        recentTracks: [],
      }),
    ).toEqual([]);
    expect(
      findLocalMatches(
        "musica",
        { favorites: [fav], playlists, recentTracks: [recOther] },
        1,
      ),
    ).toHaveLength(1);
  });
});
