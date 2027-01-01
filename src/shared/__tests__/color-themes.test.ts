import { describe, expect, it } from "vitest";
import {
  BUILT_IN_COLOR_THEMES,
  cleanColorThemeName,
  findColorTheme,
  MAX_OWN_COLOR_THEMES,
  normalizeColorThemes,
  type ColorTheme,
} from "../color-themes";

const own = (id: string, mode: "light" | "dark" = "dark"): ColorTheme => ({
  id,
  name: "Night",
  mode,
  colors: {
    background: "#101010",
    sidebar: "#0a0a0a",
    raised: "#202020",
    text: "#eeeeee",
    accent: "#88aaff",
  },
});

describe("color theme settings", () => {
  it("keeps valid themes and the choice for each mode", () => {
    const ansi = Array.from({ length: 16 }, () => "#123456");
    const settings = { own: [{ ...own("own-a"), ansi }], light: "paper", dark: "own-a" };
    expect(normalizeColorThemes(settings)).toEqual(settings);
    expect(findColorTheme(normalizeColorThemes(settings), "dark")?.name).toBe("Night");
  });

  it("drops anything that is not a plain color, and a choice that is gone or for the other mode", () => {
    const bad = (colors: object) => ({
      ...own("own-b"),
      colors: { ...own("x").colors, ...colors },
    });
    const result = normalizeColorThemes({
      own: [
        bad({ text: "red; background: url(https://example.com)" }),
        bad({ accent: undefined }),
        { ...own("paper") },
        { ...own("own-c"), name: " \u202e\n" },
        { ...own("own-d"), ansi: ["#123456"], extra: "x" },
        null,
      ],
      light: "own-d",
      dark: "own-b",
    });
    expect(result).toEqual({ own: [own("own-d")], light: null, dark: null });
    expect(normalizeColorThemes(undefined, result)).toBe(result);
  });

  it("limits how many themes and how long a name is stored", () => {
    const many = Array.from({ length: MAX_OWN_COLOR_THEMES + 5 }, (_, i) => own(`own-${i}`));
    expect(normalizeColorThemes({ own: many }).own).toHaveLength(MAX_OWN_COLOR_THEMES);
    expect([...cleanColorThemeName("🌙".repeat(80))]).toHaveLength(60);
  });

  it("gives every built-in theme its own id", () => {
    const ids = BUILT_IN_COLOR_THEMES.map((theme) => theme.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
