import { describe, expect, it } from "vitest";
import { BENTO_GENRES, computeMusicalPulse, EXPLORE_MOODS } from "./explore";

describe("explore catalog & musical pulse", () => {
  it("exposes moods and 6 bento genres with non-empty queries", () => {
    expect(EXPLORE_MOODS.length).toBeGreaterThanOrEqual(5);
    expect(BENTO_GENRES).toHaveLength(6);
    for (const item of [...EXPLORE_MOODS, ...BENTO_GENRES]) {
      expect(item.query.trim().length).toBeGreaterThan(0);
    }
  });

  it("computes top artist and counters for Tu Pulso Musical", () => {
    const pulse = computeMusicalPulse(
      [
        { id: "1", title: "A", artist: "Daft Punk", duration_seconds: 100, thumbnail_url: "" },
        { id: "2", title: "B", artist: "Archivo Local", duration_seconds: 100, thumbnail_url: "" },
      ],
      [
        { id: "3", title: "C", artist: "Daft Punk", duration_seconds: 120, thumbnail_url: "" },
        { id: "4", title: "D", artist: "Coldplay", duration_seconds: 120, thumbnail_url: "" },
      ],
      [{ id: "pl1", name: "Focus", tracks: [], createdAt: 1 }],
    );
    expect(pulse).toEqual({
      topArtist: "Daft Punk",
      recentCount: 2,
      favoriteCount: 2,
      playlistCount: 1,
    });
  });
});
