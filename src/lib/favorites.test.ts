import { describe, expect, it } from "vitest";
import { MAX_FAVORITES, parseFavorites, toggleFavorite } from "./favorites";
import type { SearchResult } from "./tauri";

const track = (id: string): SearchResult => ({
  id,
  title: `Song ${id}`,
  artist: "Artist",
  duration_seconds: 180,
  thumbnail_url: "",
});

describe("favorites", () => {
  it("toggles a track in and out, newest first", () => {
    let list = toggleFavorite([], track("a"));
    list = toggleFavorite(list, track("b"));
    expect(list.map((t) => t.id)).toEqual(["b", "a"]);
    list = toggleFavorite(list, track("a"));
    expect(list.map((t) => t.id)).toEqual(["b"]);
  });

  it("caps the list", () => {
    let list: SearchResult[] = [];
    for (let i = 0; i < MAX_FAVORITES + 5; i++) list = toggleFavorite(list, track(String(i)));
    expect(list).toHaveLength(MAX_FAVORITES);
    expect(list[0].id).toBe(String(MAX_FAVORITES + 4));
  });

  it("parses defensively", () => {
    expect(parseFavorites(null)).toEqual([]);
    expect(parseFavorites("{not json")).toEqual([]);
    expect(parseFavorites('{"a":1}')).toEqual([]);
    const raw = JSON.stringify([track("a"), { id: 3 }, null, track("a"), track("b")]);
    expect(parseFavorites(raw).map((t) => t.id)).toEqual(["a", "b"]);
  });
});
