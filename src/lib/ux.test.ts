import { describe, expect, it } from "vitest";
import {
  formatCommandShortcut,
  LOW_POWER_STORAGE_KEY,
  markTrayHintSeen,
  readLowPowerMode,
  resolveImmersivePanels,
  saveLowPowerMode,
  shouldShowTrayHint,
  STARTER_CHIPS,
  TRAY_HINT_STORAGE_KEY,
} from "./ux";

describe("STARTER_CHIPS", () => {
  it("exposes the four starter quick-search chips in order", () => {
    expect(STARTER_CHIPS.map((c) => c.label)).toEqual([
      "Lo-Fi Estudio",
      "Éxitos",
      "Piano Focus",
      "Chill Nocturno",
    ]);
    for (const chip of STARTER_CHIPS) {
      expect(chip.query.trim().length).toBeGreaterThan(0);
    }
  });
});

describe("tray hint storage helpers", () => {
  it("shows the hint until cadence_tray_hint_seen is marked", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    };

    expect(shouldShowTrayHint(storage)).toBe(true);
    markTrayHintSeen(storage);
    expect(store.get(TRAY_HINT_STORAGE_KEY)).toBe("1");
    expect(shouldShowTrayHint(storage)).toBe(false);
  });

  it("handles null or throwing storage gracefully", () => {
    expect(shouldShowTrayHint(null)).toBe(false);
    expect(
      shouldShowTrayHint({
        getItem: () => {
          throw new Error("storage blocked");
        },
      }),
    ).toBe(false);
    expect(() =>
      markTrayHintSeen({
        setItem: () => {
          throw new Error("quota exceeded");
        },
      }),
    ).not.toThrow();
    expect(() => markTrayHintSeen(null)).not.toThrow();
  });
});

describe("formatCommandShortcut", () => {
  it("uses Ctrl+K on Windows/Linux and ⌘K on macOS", () => {
    expect(formatCommandShortcut(false)).toBe("Ctrl+K");
    expect(formatCommandShortcut(true)).toBe("⌘K");
  });
});

describe("resolveImmersivePanels", () => {
  it("switches cleanly between Portada and Letras below 768px", () => {
    expect(resolveImmersivePanels(360, "cover")).toEqual({
      isCompact: true,
      showCover: true,
      showLyrics: false,
    });
    expect(resolveImmersivePanels(430, "lyrics")).toEqual({
      isCompact: true,
      showCover: false,
      showLyrics: true,
    });
    expect(resolveImmersivePanels(767, "cover")).toEqual({
      isCompact: true,
      showCover: true,
      showLyrics: false,
    });
  });

  it("shows both columns simultaneously from 768px upward", () => {
    expect(resolveImmersivePanels(768, "cover")).toEqual({
      isCompact: false,
      showCover: true,
      showLyrics: true,
    });
    expect(resolveImmersivePanels(1280, "lyrics")).toEqual({
      isCompact: false,
      showCover: true,
      showLyrics: true,
    });
  });
});

describe("low power mode helpers", () => {
  it("reads and writes low power flag safely", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    };
    expect(readLowPowerMode(storage)).toBe(false);
    saveLowPowerMode(true, storage);
    expect(store.get(LOW_POWER_STORAGE_KEY)).toBe("1");
    expect(readLowPowerMode(storage)).toBe(true);
    saveLowPowerMode(false, storage);
    expect(readLowPowerMode(storage)).toBe(false);
    expect(readLowPowerMode(null)).toBe(false);
  });
});
