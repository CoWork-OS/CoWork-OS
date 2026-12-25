import { describe, expect, it } from "vitest";
import {
  applyLeftSidebarWidth,
  clampLeftSidebarWidth,
  readLeftSidebarWidth,
  saveLeftSidebarWidth,
} from "../left-sidebar-width";

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}

describe("left sidebar width", () => {
  it("stays between the minimum and the smaller of 520px and 40% of the window", () => {
    expect(clampLeftSidebarWidth(50, 1400)).toBe(200);
    expect(clampLeftSidebarWidth(333.4, 1400)).toBe(333);
    expect(clampLeftSidebarWidth(900, 1400)).toBe(520);
    expect(clampLeftSidebarWidth(900, 1200)).toBe(480);
  });

  it("remembers a chosen width and forgets it on reset", () => {
    const storage = memoryStorage();
    expect(readLeftSidebarWidth(storage)).toBeNull();
    saveLeftSidebarWidth(storage, 410);
    expect(readLeftSidebarWidth(storage)).toBe(410);
    saveLeftSidebarWidth(storage, null);
    expect(readLeftSidebarWidth(storage)).toBeNull();
  });

  it("falls back to the automatic width when the saved value or the storage is broken", () => {
    expect(readLeftSidebarWidth(memoryStorage({ "cowork:leftSidebarWidth": "wide" }))).toBeNull();
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {},
    };
    expect(readLeftSidebarWidth(blocked)).toBeNull();
    expect(() => saveLeftSidebarWidth(blocked, 300)).not.toThrow();
  });

  it("overrides the stylesheet's width variables, and clears them on reset", () => {
    const values = new Map<string, string>();
    const style = {
      setProperty: (name: string, value: string | null) => void values.set(name, value ?? ""),
      removeProperty: (name: string) => {
        values.delete(name);
        return "";
      },
    };
    applyLeftSidebarWidth(style, 410);
    expect(Object.fromEntries(values)).toEqual({
      "--sidebar-width": "410px",
      "--sidebar-width-min": "200px",
      "--sidebar-width-max": "min(520px, 40vw)",
    });
    applyLeftSidebarWidth(style, null);
    expect(values.size).toBe(0);
  });
});
