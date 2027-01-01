import { describe, expect, it } from "vitest";
import {
  applyStudioChannelWidth,
  clampStudioChannelWidth,
  readStudioChannelWidth,
  saveStudioChannelWidth,
} from "../studio-channel-width";

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}

describe("Studio channel width", () => {
  it("stays between 280px and 720px and leaves 560px for the tabs", () => {
    expect(clampStudioChannelWidth(50, 1600)).toBe(280);
    expect(clampStudioChannelWidth(433.4, 1600)).toBe(433);
    expect(clampStudioChannelWidth(900, 1600)).toBe(720);
    expect(clampStudioChannelWidth(900, 1100)).toBe(540);
  });

  it("remembers a chosen width and forgets it on reset", () => {
    const storage = memoryStorage();
    expect(readStudioChannelWidth(storage)).toBeNull();
    saveStudioChannelWidth(storage, 480);
    expect(readStudioChannelWidth(storage)).toBe(480);
    saveStudioChannelWidth(storage, null);
    expect(readStudioChannelWidth(storage)).toBeNull();
  });

  it("uses the default width when the saved value or the storage is broken", () => {
    const saved = (value: string) => memoryStorage({ "cowork:studioChannelWidth": value });
    expect(readStudioChannelWidth(saved("wide"))).toBeNull();
    expect(readStudioChannelWidth(saved("9000"))).toBe(720);
    const refuse = () => {
      throw new Error("blocked");
    };
    const blocked = { getItem: refuse, setItem: refuse, removeItem: refuse };
    expect(readStudioChannelWidth(blocked)).toBeNull();
    expect(() => saveStudioChannelWidth(blocked, 300)).not.toThrow();
  });

  it("sets the column's variable, and clears it on reset", () => {
    const values = new Map<string, string>();
    const style = {
      setProperty: (name: string, value: string | null) => void values.set(name, value ?? ""),
      removeProperty: (name: string) => {
        values.delete(name);
        return "";
      },
    };
    applyStudioChannelWidth(style, 480);
    expect(Object.fromEntries(values)).toEqual({ "--fs-channel-width": "480px" });
    applyStudioChannelWidth(style, null);
    expect(values.size).toBe(0);
  });
});
