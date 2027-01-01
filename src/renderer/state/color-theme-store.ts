import { useSyncExternalStore } from "react";
import {
  DEFAULT_COLOR_THEMES,
  findColorTheme,
  normalizeColorThemes,
  type ColorTheme,
  type ColorThemeSettings,
} from "../../shared/color-themes";
import { colorThemeVariables } from "../utils/color-theme";

/** The colors on the page changed, also by light and dark, for what paints itself. */
export const COLOR_THEME_CHANGED = "cowork:color-theme-changed";

let settings: ColorThemeSettings = DEFAULT_COLOR_THEMES;
let shown = "";
let applied: string[] = [];
let observer: MutationObserver | null = null;
const listeners = new Set<() => void>();

export function activeColorTheme() {
  const light = document.documentElement.classList.contains("theme-light");
  return findColorTheme(settings, light ? "light" : "dark");
}

function apply(): void {
  const theme = activeColorTheme();
  const { style, classList } = document.documentElement;
  const look = ["theme-light", "visual-calm"].map((name) => classList.contains(name));
  const next = JSON.stringify([look, theme]);
  if (next === shown) return;
  shown = next;
  const variables = theme ? colorThemeVariables(theme) : {};
  for (const name of applied) if (!(name in variables)) style.removeProperty(name);
  for (const [name, value] of Object.entries(variables)) style.setProperty(name, value);
  applied = Object.keys(variables);
  classList.toggle("own-colors", Boolean(theme));
  for (const listener of listeners) listener();
  window.dispatchEvent(new Event(COLOR_THEME_CHANGED));
}

/** Shows saved settings in this window. Saving them is up to the caller. */
export function showColorThemes(value: unknown): void {
  settings = normalizeColorThemes(value);
  // Light and dark switch in several places, and with the system; each has its own theme.
  if (!observer) {
    observer = new MutationObserver(apply);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  }
  apply();
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useColorThemes(): ColorThemeSettings {
  return useSyncExternalStore(
    subscribe,
    () => settings,
    () => settings,
  );
}

/** The theme on the page now, which also changes when light and dark switch. */
export function useActiveColorTheme(): ColorTheme | null {
  return useSyncExternalStore(subscribe, activeColorTheme, () => null);
}
