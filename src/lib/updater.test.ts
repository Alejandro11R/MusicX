import { describe, expect, it } from "vitest";
import { downloadPercent } from "./updater";

describe("downloadPercent", () => {
  it("is null when the size is unknown", () => {
    expect(downloadPercent(100, undefined)).toBeNull();
    expect(downloadPercent(100, 0)).toBeNull();
  });
  it("floors and clamps to 0-100", () => {
    expect(downloadPercent(0, 200)).toBe(0);
    expect(downloadPercent(199, 200)).toBe(99);
    expect(downloadPercent(250, 200)).toBe(100);
  });
});
