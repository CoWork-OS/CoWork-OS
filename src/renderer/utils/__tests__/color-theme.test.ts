import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BUILT_IN_COLOR_THEMES, type ColorTheme } from "../../../shared/color-themes";
import { contrast } from "../color-math";
import { colorThemeVariables } from "../color-theme";
import { readVsCodeTheme } from "../vscode-theme";

function expectReadable(theme: ColorTheme) {
  const colors = colorThemeVariables(theme);
  const surfaces = ["--calm-page", "--calm-sidebar", "--calm-surface", "--calm-surface-raised"];
  for (const surface of surfaces) {
    for (const ink of [
      "--calm-text",
      "--calm-text-secondary",
      "--calm-text-muted",
      "--calm-accent",
    ]) {
      expect(
        contrast(colors[ink], colors[surface]),
        `${theme.name} ${ink} ${surface}`,
      ).toBeGreaterThan(4.45);
    }
  }
  expect(contrast(colors["--calm-accent-contrast"], colors["--calm-accent"])).toBeGreaterThan(4.5);
}

it("sets every background variable, so no standard gray is left behind", () => {
  const colors = colorThemeVariables(BUILT_IN_COLOR_THEMES[0]);
  const css = readFileSync(new URL("../../styles/index.css", import.meta.url), "utf8");
  const names = new Set(css.match(/--color-bg(?:-[a-z-]+)?(?=:)/g));
  expect([...names].filter((name) => !(name in colors))).toEqual([]);
});

const read = (text: string, name = "night-color-theme.json") => {
  const theme = readVsCodeTheme(text, name, "own-x");
  if ("problem" in theme) throw new Error(theme.problem);
  return theme;
};

describe("color themes", () => {
  it("keeps every text readable in the built-in themes", () => {
    for (const theme of BUILT_IN_COLOR_THEMES) expectReadable(theme);
  });

  it("keeps text readable when a file has faint colors or a dark sidebar beside a light editor", () => {
    const light = read(
      JSON.stringify({
        colors: {
          "editor.background": "#fdf6e3",
          "editor.foreground": "#c0b8a0",
          "sideBar.background": "#101010",
          "editorWidget.background": "#222",
          "button.background": "#ffee88",
        },
      }),
    );
    expect(light.mode).toBe("light");
    expectReadable(light);
    const grey = read(JSON.stringify({ colors: { "editor.background": "#4a4a4a" } }));
    expect(grey.mode).toBe("dark");
    expectReadable(grey);
  });
});

describe("reading a VS Code theme file", () => {
  it("reads comments, trailing commas, short and see-through colors", () => {
    const theme = read(`\uFEFF{
      // "editor.background": "#ffffff",
      "name": "Night // Owl",
      "colors": {
        "editor.background": "#012", /* short */
        "editor.foreground": "#FFFFFF80",
        "sideBar.background": "#00000000",
        "activityBar.background": "#000000",
        "focusBorder": "#888888",
        "button.background": "#3366ffff",
      },
    }`);
    expect(theme).toMatchObject({
      name: "Night // Owl",
      mode: "dark",
      colors: {
        background: "#001122",
        sidebar: "#000000",
        text: "#808891",
        accent: "#3366ff",
      },
    });
    expect(theme).not.toHaveProperty("ansi");
  });

  it("takes the terminal colors when all 16 are there, and the file name without a name", () => {
    const names = ["Black", "Red", "Green", "Yellow", "Blue", "Magenta", "Cyan", "White"];
    const colors: Record<string, string> = { "editor.background": "#101010" };
    for (const [i, name] of names.entries()) {
      colors[`terminal.ansi${name}`] = `#00000${i}`;
      colors[`terminal.ansiBright${name}`] = `#00001${i}`;
    }
    const theme = read(JSON.stringify({ colors }));
    expect(theme.name).toBe("night");
    expect(theme.ansi?.[1]).toBe("#000001");
    expect(theme.ansi?.[8]).toBe("#000010");
  });

  it("says why a file cannot be used", () => {
    const problem = (text: string) => readVsCodeTheme(text, "a.json", "own-x");
    expect(problem("not json")).toEqual({ problem: "notATheme" });
    expect(problem("[]")).toEqual({ problem: "notATheme" });
    expect(problem('{"colors": {"editor.background": "red"}}')).toEqual({ problem: "notATheme" });
    expect(problem('{"include": "./base.json", "colors": {}}')).toEqual({
      problem: "needsAnotherFile",
    });
  });
});
