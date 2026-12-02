import { afterEach, describe, expect, it, vi } from "vitest";
import { playbackPosition } from "./playback-position";

describe("playbackPosition", () => {
  afterEach(() => playbackPosition.set(0));

  it("notifies subscribers only when the value changes", () => {
    const listener = vi.fn();
    const unsubscribe = playbackPosition.subscribe(listener);
    playbackPosition.set(12.5);
    playbackPosition.set(12.5);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(playbackPosition.get()).toBe(12.5);
    unsubscribe();
    playbackPosition.set(20);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("ignores non-finite positions", () => {
    playbackPosition.set(30);
    playbackPosition.set(Number.NaN);
    playbackPosition.set(Number.POSITIVE_INFINITY);
    expect(playbackPosition.get()).toBe(30);
  });
});
