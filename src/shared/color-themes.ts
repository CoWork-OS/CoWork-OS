/**
 * Color themes: the handful of colors a person's own look is made of. Everything else the
 * interface needs is derived from them in the window (`src/renderer/utils/color-theme.ts`).
 */

export type ColorThemeMode = "light" | "dark";

export interface ColorTheme {
  id: string;
  name: string;
  mode: ColorThemeMode;
  /** Lowercase #rrggbb. */
  colors: {
    background: string;
    sidebar: string;
    raised: string;
    text: string;
    accent: string;
  };
  /** The terminal's 16 colors, black to white and then their bright versions. */
  ansi?: string[];
}

export interface ColorThemeSettings {
  /** Themes the person imported. */
  own: ColorTheme[];
  /** The theme for each mode, by id; null is the standard look. */
  light: string | null;
  dark: string | null;
}

export const MAX_OWN_COLOR_THEMES = 30;
export const MAX_COLOR_THEME_NAME_LENGTH = 60;
export const DEFAULT_COLOR_THEMES: ColorThemeSettings = { own: [], light: null, dark: null };

function builtIn<Id extends string>(
  id: Id,
  name: string,
  mode: ColorThemeMode,
  [background, sidebar, raised, text, accent]: [string, string, string, string, string],
): ColorTheme & { id: Id } {
  return { id, name, mode, colors: { background, sidebar, raised, text, accent } };
}

export const BUILT_IN_COLOR_THEMES = [
  builtIn("paper", "Paper", "light", ["#fbf7ef", "#f3ecdf", "#fffdf8", "#2e2a24", "#9a4a1f"]),
  builtIn("mist", "Mist", "light", ["#f5f8fa", "#e8eef2", "#ffffff", "#1d2b36", "#0f6a80"]),
  builtIn("contrast-light", "High contrast", "light", [
    "#ffffff",
    "#ffffff",
    "#ffffff",
    "#000000",
    "#0037b3",
  ]),
  builtIn("harbor", "Harbor", "dark", ["#101a28", "#0b131f", "#1a2739", "#dde6f0", "#7fb4f5"]),
  builtIn("ember", "Ember", "dark", ["#1f1a17", "#171310", "#2b2420", "#efe6dc", "#f0a066"]),
  builtIn("contrast-dark", "High contrast", "dark", [
    "#000000",
    "#000000",
    "#141414",
    "#ffffff",
    "#8fd0ff",
  ]),
] as const;

const HEX = /^#[0-9a-f]{6}$/;

/** Invisible and control characters never reach a name that is shown in the interface. */
export function cleanColorThemeName(value: unknown): string {
  if (typeof value !== "string") return "";
  const name = value
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return [...name].slice(0, MAX_COLOR_THEME_NAME_LENGTH).join("").trim();
}

function normalizeColorTheme(value: unknown): ColorTheme | null {
  if (!value || typeof value !== "object") return null;
  const { id, name: rawName, mode, colors, ansi } = value as Partial<ColorTheme>;
  const name = cleanColorThemeName(rawName);
  if (typeof id !== "string" || !/^own-[a-z0-9-]{1,60}$/.test(id) || !name) return null;
  if (mode !== "light" && mode !== "dark") return null;
  if (!colors || typeof colors !== "object") return null;
  const { background, sidebar, raised, text, accent } = colors;
  const all = [background, sidebar, raised, text, accent];
  if (!all.every((color) => typeof color === "string" && HEX.test(color))) return null;
  const terminal =
    Array.isArray(ansi) &&
    ansi.length === 16 &&
    ansi.every((color) => typeof color === "string" && HEX.test(color));
  return {
    id,
    name,
    mode,
    colors: { background, sidebar, raised, text, accent },
    ...(terminal ? { ansi: [...ansi] } : {}),
  };
}

export function findColorTheme(
  settings: ColorThemeSettings,
  mode: ColorThemeMode,
): ColorTheme | null {
  const id = settings[mode];
  if (!id) return null;
  return (
    [...BUILT_IN_COLOR_THEMES, ...settings.own].find(
      (theme) => theme.id === id && theme.mode === mode,
    ) ?? null
  );
}

/** Keeps only plain colors: nothing from a theme file or from storage becomes arbitrary CSS. */
export function normalizeColorThemes(
  value: unknown,
  fallback: ColorThemeSettings = DEFAULT_COLOR_THEMES,
): ColorThemeSettings {
  if (!value || typeof value !== "object") return fallback;
  const input = value as Partial<ColorThemeSettings>;
  const own = new Map<string, ColorTheme>();
  for (const entry of Array.isArray(input.own) ? input.own.slice(0, MAX_OWN_COLOR_THEMES) : []) {
    const theme = normalizeColorTheme(entry);
    if (theme) own.set(theme.id, theme);
  }
  const settings: ColorThemeSettings = {
    own: [...own.values()],
    light: typeof input.light === "string" ? input.light : null,
    dark: typeof input.dark === "string" ? input.dark : null,
  };
  return {
    own: settings.own,
    light: findColorTheme(settings, "light")?.id ?? null,
    dark: findColorTheme(settings, "dark")?.id ?? null,
  };
}
