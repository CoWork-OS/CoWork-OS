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

export const DEFAULT_TYPOGRAPHY: Typography = {
  interfaceFont: "theme",
  interfaceSize: 16,
  monospaceFont: "menlo",
  monospaceSize: 13,
  wordWrap: true,
};

// Only persist known identifiers. A font name from storage never becomes arbitrary CSS.
export function normalizeTypography(value: unknown, fallback = DEFAULT_TYPOGRAPHY): Typography {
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
    monospaceFont:
      typeof monospaceFont === "string" && Object.hasOwn(MONOSPACE_FONTS, monospaceFont)
        ? monospaceFont
        : fallback.monospaceFont,
    monospaceSize: MONOSPACE_SIZES.includes(monospaceSize) ? monospaceSize : fallback.monospaceSize,
  };
}
