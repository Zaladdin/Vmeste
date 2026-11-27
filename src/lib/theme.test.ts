import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyTheme,
  parseTheme,
  readTheme,
  THEME_BOOT_SCRIPT,
  THEME_STORAGE_KEY,
} from "./theme";

function fakePage() {
  const attributes = new Map<string, string>();
  const stored = new Map<string, string>();
  vi.stubGlobal("document", {
    documentElement: {
      setAttribute: (name: string, value: string) =>
        attributes.set(name, value),
      removeAttribute: (name: string) => attributes.delete(name),
    },
  });
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
  return { attributes, stored };
}

afterEach(() => vi.unstubAllGlobals());

describe("theme choice", () => {
  it("accepts only known themes and falls back to the device setting", () => {
    expect(parseTheme("dark")).toBe("dark");
    expect(parseTheme("light")).toBe("light");
    expect(parseTheme("purple")).toBe("system");
    expect(parseTheme(null)).toBe("system");
  });
  it("applies and remembers a picked theme, and clears it for system", () => {
    const { attributes, stored } = fakePage();
    applyTheme("dark");
    expect(attributes.get("data-theme")).toBe("dark");
    expect(readTheme()).toBe("dark");
    applyTheme("system");
    expect(attributes.has("data-theme")).toBe(false);
    expect(stored.has(THEME_STORAGE_KEY)).toBe(false);
    expect(readTheme()).toBe("system");
  });
  it("keeps working when storage is blocked", () => {
    fakePage();
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    });
    expect(readTheme()).toBe("system");
    expect(() => applyTheme("light")).not.toThrow();
  });
  it("boot script reads the same key and sets only valid themes", () => {
    expect(THEME_BOOT_SCRIPT).toContain(THEME_STORAGE_KEY);
    expect(THEME_BOOT_SCRIPT).toContain('t==="light"||t==="dark"');
  });
});
