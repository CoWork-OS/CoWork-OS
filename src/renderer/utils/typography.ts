import {
  DEFAULT_TYPOGRAPHY,
  INTERFACE_FONTS,
  MONOSPACE_FONTS,
  type Typography,
} from "../../shared/typography";

export const TYPOGRAPHY_CHANGED = "cowork:typography-changed";

export function applyTypography(settings: Typography) {
  const style = document.documentElement.style;
  const { interfaceFont, interfaceSize, monospaceFont, monospaceSize } = settings;
  if (interfaceFont === "theme") {
    style.removeProperty("--font-ui");
    style.removeProperty("--font-content");
    style.removeProperty("--cw-transcript-font");
  } else {
    const family =
      interfaceFont === "system"
        ? "-apple-system, system-ui, sans-serif"
        : `"${INTERFACE_FONTS[interfaceFont]}", system-ui, sans-serif`;
    style.setProperty("--font-ui", family);
    style.setProperty("--font-content", family);
    style.setProperty("--cw-transcript-font", family);
  }
  const mono =
    monospaceFont === "system"
      ? "ui-monospace, monospace"
      : `"${MONOSPACE_FONTS[monospaceFont]}", ui-monospace, monospace`;
  const monoChanged =
    style.getPropertyValue("--font-mono") !== mono ||
    style.getPropertyValue("--cw-mono-size") !== `${monospaceSize}px`;
  style.setProperty("--font-mono", mono);
  style.setProperty("--cw-ui-scale", String(interfaceSize / DEFAULT_TYPOGRAPHY.interfaceSize));
  style.setProperty("--cw-mono-scale", String(monospaceSize / DEFAULT_TYPOGRAPHY.monospaceSize));
  style.setProperty("--cw-mono-size", `${monospaceSize}px`);
  style.setProperty("--cw-code-white-space", settings.wordWrap ? "pre-wrap" : "pre");
  style.setProperty("--cw-diff-min-width", settings.wordWrap ? "0" : "max-content");
  if (monoChanged) window.dispatchEvent(new Event(TYPOGRAPHY_CHANGED));
}
