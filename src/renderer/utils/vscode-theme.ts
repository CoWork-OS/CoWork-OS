import JSON5 from "json5";
import {
  cleanColorThemeName,
  type ColorTheme,
  type ColorThemeMode,
} from "../../shared/color-themes";
import { luminance, mix, toHex, toRgb, type Rgb } from "./color-math";

export const MAX_THEME_FILE_BYTES = 2 * 1024 * 1024;

export type ThemeFileProblem = "notATheme" | "needsAnotherFile";

const ANSI = ["Black", "Red", "Green", "Yellow", "Blue", "Magenta", "Cyan", "White"];

/** #rgb, #rgba, #rrggbb or #rrggbbaa as #rrggbb; a see-through color is laid over `under`. */
function solid(value: unknown, under: string): string | null {
  if (typeof value !== "string") return null;
  let hex = value.trim().toLowerCase();
  if (/^#[0-9a-f]{3,4}$/.test(hex)) hex = hex.replace(/[0-9a-f]/g, "$&$&");
  if (!/^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/.test(hex)) return null;
  const alpha = hex.length === 9 ? Number.parseInt(hex.slice(7), 16) / 255 : 1;
  // Fully see-through means "no color here", such as a hidden border.
  return alpha === 0 ? null : mix(hex.slice(0, 7), under, alpha);
}

function isColorful(hex: string): boolean {
  const rgb: Rgb = toRgb(hex);
  return Math.max(...rgb) - Math.min(...rgb) > 40;
}

/** Reads a VS Code color theme file. Only its colors are used, never code or other files. */
export function readVsCodeTheme(
  text: string,
  fileName: string,
  id: string,
): ColorTheme | { problem: ThemeFileProblem } {
  let file: Record<string, unknown>;
  try {
    // Theme files are JSON with comments and trailing commas.
    const parsed: unknown = JSON5.parse(text.replace(/^\uFEFF/, ""));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    file = parsed as Record<string, unknown>;
  } catch {
    return { problem: "notATheme" };
  }
  const colors = (file.colors && typeof file.colors === "object" ? file.colors : {}) as Record<
    string,
    unknown
  >;
  const background = solid(colors["editor.background"], "#000000");
  if (!background) {
    return { problem: typeof file.include === "string" ? "needsAnotherFile" : "notATheme" };
  }
  const first = (under: string, ...names: string[]) => {
    for (const name of names) {
      const color = solid(colors[name], under);
      if (color) return color;
    }
    return null;
  };

  const mode: ColorThemeMode = luminance(background) > 0.18 ? "light" : "dark";
  const end = mode === "light" ? "#000000" : "#ffffff";
  const textColor =
    first(background, "editor.foreground", "foreground", "sideBar.foreground") ??
    mix(end, background, 0.87);
  const accents = [
    "textLink.foreground",
    "button.background",
    "focusBorder",
    "activityBarBadge.background",
    "progressBar.background",
    "editorCursor.foreground",
  ]
    .map((name) => first(background, name))
    .filter((color): color is string => color !== null);
  const ansi = ["terminal.ansi", "terminal.ansiBright"].flatMap((prefix) =>
    ANSI.map((name) => solid(colors[prefix + name], background)),
  );
  const fallbackName = fileName.replace(/(?:[-_ ]color[-_ ]theme)?\.jsonc?$/i, "");

  return {
    id,
    name:
      cleanColorThemeName(file.name) ||
      cleanColorThemeName(fallbackName) ||
      toHex(toRgb(background)),
    mode,
    colors: {
      background,
      sidebar:
        first(background, "sideBar.background", "activityBar.background") ??
        mix(end, background, 0.03),
      raised:
        first(
          background,
          "editorWidget.background",
          "dropdown.background",
          "quickInput.background",
        ) ?? mix(end, background, mode === "light" ? 0 : 0.06),
      text: textColor,
      accent: accents.find(isColorful) ?? accents[0] ?? textColor,
    },
    ...(ansi.every((color): color is string => color !== null) ? { ansi } : {}),
  };
}
