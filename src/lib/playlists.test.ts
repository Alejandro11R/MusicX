import { describe, expect, it } from "vitest";
import type { SearchResult } from "@/lib/tauri";
import {
  addTrackToPlaylist,
  createPlaylist,
  deletePlaylist,
  getPlaylistCovers,
  parsePlaylists,
  removeTrackFromPlaylist,
  renamePlaylist,
  shuffleTracks,
} from "./playlists";

const track = (id: string, thumbnail = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`): SearchResult => ({
  id,
  title: `Track ${id}`,
  artist: `Artist ${id}`,
  duration_seconds: 180,
  thumbnail_url: thumbnail,
});

describe("playlists helpers", () => {
  it("parses valid JSON and discards corrupt or empty entries", () => {
    expect(parsePlaylists(null)).toEqual([]);
    expect(parsePlaylists("{broken")).toEqual([]);
    const raw = JSON.stringify([
      {
        id: "pl_1",
        name: "  Roadtrip  ",
        tracks: [track("a"), track("a"), { id: "", title: "bad" }],
        createdAt: 100,
      },
      { id: "pl_1", name: "Duplicate", tracks: [], createdAt: 200 },
      { id: "pl_empty_name", name: "   ", tracks: [], createdAt: 300 },
    ]);
    const parsed = parsePlaylists(raw);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].name).toBe("Roadtrip");
    expect(parsed[0].tracks.map((t) => t.id)).toEqual(["a"]);
  });

  it("creates, renames, updates tracks, and deletes playlists", () => {
    let list = createPlaylist([], "  Gym Mix  ", track("t1"), 10, "pl_gym");
    expect(list).toHaveLength(1);
    expect(list[0].name).toBe("Gym Mix");

    list = addTrackToPlaylist(list, "pl_gym", track("t1"));
    expect(list[0].tracks).toHaveLength(1);

    list = addTrackToPlaylist(list, "pl_gym", track("t2"));
    expect(list[0].tracks.map((t) => t.id)).toEqual(["t1", "t2"]);

    list = renamePlaylist(list, "pl_gym", "Night Run");
    expect(list[0].name).toBe("Night Run");

    list = removeTrackFromPlaylist(list, "pl_gym", "t1");
    expect(list[0].tracks.map((t) => t.id)).toEqual(["t2"]);

    list = deletePlaylist(list, "pl_gym");
    expect(list).toEqual([]);
  });

  it("extracts up to 4 unique cover URLs for 2x2 mosaic", () => {
    const pl = createPlaylist([], "Mix", track("1"), 1, "pl")[0];
    pl.tracks.push(
      track("2", "https://img/1.jpg"),
      track("3", "https://img/1.jpg"),
      track("4", ""),
      track("5", "https://img/2.jpg"),
      track("6", "https://img/3.jpg"),
      track("7", "https://img/4.jpg"),
    );
    expect(getPlaylistCovers(pl)).toEqual([
      "https://i.ytimg.com/vi/1/hqdefault.jpg",
      "https://img/1.jpg",
      "https://img/2.jpg",
      "https://img/3.jpg",
    ]);
  });

  it("shuffles a track list without mutating original", () => {
    const source = [track("a"), track("b"), track("c")];
    const shuffled = shuffleTracks(source, () => 0);
    expect(source.map((t) => t.id)).toEqual(["a", "b", "c"]);
    expect(shuffled).toHaveLength(3);
    expect(shuffled.map((t) => t.id).sort()).toEqual(["a", "b", "c"]);
  });
});
