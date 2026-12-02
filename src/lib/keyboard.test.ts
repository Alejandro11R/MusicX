import { describe, expect, it } from "vitest";
import { isBrowserAccelerator, type KeyLike } from "./keyboard";

const k = (key: string, mods: Partial<KeyLike> = {}): KeyLike => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

describe("isBrowserAccelerator", () => {
  it("blocks reload, print, find and history navigation", () => {
    expect(isBrowserAccelerator(k("F5"))).toBe(true);
    expect(isBrowserAccelerator(k("r", { ctrlKey: true }))).toBe(true);
    expect(isBrowserAccelerator(k("R", { ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(isBrowserAccelerator(k("p", { ctrlKey: true }))).toBe(true);
    expect(isBrowserAccelerator(k("f", { metaKey: true }))).toBe(true);
    expect(isBrowserAccelerator(k("ArrowLeft", { altKey: true }))).toBe(true);
  });

  it("lets app shortcuts through", () => {
    expect(isBrowserAccelerator(k("p"))).toBe(false); // pista anterior
    expect(isBrowserAccelerator(k("k", { ctrlKey: true }))).toBe(false); // comandos
    expect(isBrowserAccelerator(k("q", { ctrlKey: true }))).toBe(false); // salir
    expect(isBrowserAccelerator(k("ArrowLeft"))).toBe(false); // retroceder 5 s
    expect(isBrowserAccelerator(k(" "))).toBe(false);
  });
});
