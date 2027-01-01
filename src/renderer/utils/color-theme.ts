import type { ColorTheme } from "../../shared/color-themes";
import { contrast, mix, readable, withAlpha } from "./color-math";

const TEXT_CONTRAST = 4.5;

/** Every color variable the interface takes from a color theme. */
export function colorThemeVariables(theme: ColorTheme): Record<string, string> {
  const { background, accent: wantedAccent } = theme.colors;
  const light = theme.mode === "light";
  const strongest = light ? "#000000" : "#ffffff";
  // One text color has to work everywhere, so a sidebar of the opposite brightness is replaced.
  const fits = (surface: string) => contrast(strongest, surface) >= 7;
  const sidebar = fits(theme.colors.sidebar)
    ? theme.colors.sidebar
    : mix(strongest, background, 0.04);
  const raised = fits(theme.colors.raised) ? theme.colors.raised : background;
  const surfaces = [background, sidebar, raised];

  const text = readable(theme.colors.text, surfaces, 7);
  const secondary = readable(mix(text, background, 0.76), surfaces, TEXT_CONTRAST);
  const muted = readable(mix(text, background, 0.58), surfaces, TEXT_CONTRAST);
  const accent = readable(wantedAccent, surfaces, TEXT_CONTRAST);
  const accentHover = mix(text, accent, 0.25);
  const onAccent = ["#ffffff", "#000000"].sort(
    (a, b) => contrast(b, accent) - contrast(a, accent),
  )[0];
  const border = withAlpha(text, light ? 0.1 : 0.09);
  const borderStrong = withAlpha(text, light ? 0.18 : 0.16);
  const hover = withAlpha(text, 0.07);
  const quiet = withAlpha(text, 0.05);

  return {
    "--calm-page": background,
    "--calm-sidebar": sidebar,
    "--calm-surface": mix(raised, background, 0.5),
    "--calm-surface-raised": raised,
    "--calm-surface-muted": quiet,
    "--calm-surface-hover": hover,
    "--calm-border": border,
    "--calm-border-strong": borderStrong,
    "--calm-text": text,
    "--calm-text-secondary": secondary,
    "--calm-text-muted": muted,
    "--calm-ink": text,
    "--calm-ink-contrast": background,
    "--calm-sky": withAlpha(accent, 0.1),
    "--calm-sky-2": withAlpha(accent, 0.06),
    "--calm-accent": accent,
    "--calm-accent-hover": accentHover,
    "--calm-accent-subtle": withAlpha(accent, 0.14),
    "--calm-accent-contrast": onAccent,
    // The Modern style reads these directly; Calm maps them to the ones above.
    "--color-bg": sidebar,
    "--color-bg-primary": background,
    "--color-bg-darker": sidebar,
    "--color-bg-sidebar": sidebar,
    "--color-bg-elevated": raised,
    "--color-bg-glass": raised,
    "--color-bg-glass-hover": mix(text, raised, 0.07),
    "--color-bg-input": raised,
    "--color-bg-secondary": quiet,
    "--color-bg-tertiary": hover,
    "--color-bg-hover": hover,
    "--color-border": borderStrong,
    "--color-border-subtle": border,
    "--color-border-light": borderStrong,
    "--color-text": text,
    "--color-text-primary": text,
    "--color-text-secondary": secondary,
    "--color-text-muted": muted,
    "--color-accent": accent,
    "--color-accent-hover": accentHover,
    "--color-accent-subtle": withAlpha(accent, 0.14),
    "--color-accent-dark": accent,
    "--color-on-accent": onAccent,
    "--dp-dropdown-bg": raised,
  };
}
