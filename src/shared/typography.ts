export const INTERFACE_FONTS = {
  theme: "Theme default",
  system: "System",
  times: "Times New Roman",
  arial: "Arial",
  georgia: "Georgia",
  verdana: "Verdana",
} as const;

export const MONOSPACE_FONTS = {
  system: "System monospace",
  menlo: "Menlo",
  sfMono: "SF Mono",
  consolas: "Consolas",
  courier: "Courier New",
  dejavu: "DejaVu Sans Mono",
} as const;

export const INTERFACE_SIZES = [13, 14, 15, 16, 17, 18, 19, 20];
export const MONOSPACE_SIZES = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];

export interface Typography {
  interfaceFont: keyof typeof INTERFACE_FONTS;
  interfaceSize: number;
  monospaceFont: keyof typeof MONOSPACE_FONTS;
  monospaceSize: number;
  wordWrap: boolean;
}

const PLATFORM =
  globalThis.navigator?.platform || (typeof process === "undefined" ? "" : process.platform);

/** A code font that comes with the computer. Menlo and SF Mono only come with macOS. */
export function defaultMonospaceFont(platform = PLATFORM): Typography["monospaceFont"] {
  if (/^(?:mac|darwin)/i.test(platform)) return "menlo";
  return /^win/i.test(platform) ? "consolas" : "system";
}

export const DEFAULT_TYPOGRAPHY: Typography = {
  interfaceFont: "theme",
  interfaceSize: 16,
  monospaceFont: defaultMonospaceFont(),
  monospaceSize: 13,
  wordWrap: true,
};

/** Menlo used to be the default everywhere, so it is saved on computers that don't have it. */
function availableMonospaceFont(font: Typography["monospaceFont"], platform: string) {
  const own = defaultMonospaceFont(platform);
  return own !== "menlo" && (font === "menlo" || font === "sfMono") ? own : font;
}

// Only persist known identifiers. A font name from storage never becomes arbitrary CSS.
export function normalizeTypography(
  value: unknown,
  fallback = DEFAULT_TYPOGRAPHY,
  platform = PLATFORM,
): Typography {
  if (!value || typeof value !== "object") return fallback;
  const { interfaceFont, interfaceSize, monospaceFont, monospaceSize, wordWrap } =
    value as Typography;
  return {
    wordWrap: typeof wordWrap === "boolean" ? wordWrap : fallback.wordWrap,
    interfaceFont:
      typeof interfaceFont === "string" && Object.hasOwn(INTERFACE_FONTS, interfaceFont)
        ? interfaceFont
        : fallback.interfaceFont,
    interfaceSize: INTERFACE_SIZES.includes(interfaceSize) ? interfaceSize : fallback.interfaceSize,
    monospaceFont: availableMonospaceFont(
      typeof monospaceFont === "string" && Object.hasOwn(MONOSPACE_FONTS, monospaceFont)
        ? monospaceFont
        : fallback.monospaceFont,
      platform,
    ),
    monospaceSize: MONOSPACE_SIZES.includes(monospaceSize) ? monospaceSize : fallback.monospaceSize,
  };
}
