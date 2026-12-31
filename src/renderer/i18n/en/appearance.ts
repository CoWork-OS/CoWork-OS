import { defineMessages } from "../messages";

/** Settings > Appearance: AppearanceSettings.tsx and TypographySettings.tsx. */
export const appearance = defineMessages("appearance", {
  colorMode: "Color mode",
  colorModeLight: "Light",
  colorModeDark: "Dark",
  colorModeSystem: "System {auto}",
  colorModeSystemAuto: "(Auto)",

  visualStyle: "Visual style",
  visualStyleTerminal: "Terminal",
  visualStyleModern: "Modern",
  visualStyleCalm: "Calm",

  accentColor: "Accent color",
  "accent.cyan": "Cyan",
  "accent.blue": "Blue",
  "accent.purple": "Purple",
  "accent.pink": "Pink",
  "accent.rose": "Rose",
  "accent.orange": "Orange",
  "accent.green": "Green",
  "accent.teal": "Teal",
  "accent.coral": "Coral",

  typography: "Typography",
  typographyReset: "Reset typography",
  typographySaveFailed: "Couldn’t save typography. Changes apply to this window only.",
  interfaceFont: "Interface font",
  interfaceFontSize: "Interface font size",
  interfaceFontHint: "Menus and controls scale with this size. Chat uses {size} px.",
  interfaceFontPreview: "Review the {report} and summarize the changes for the team.",
  interfaceFontPreviewReport: "April report",
  monospaceFont: "Monospace font",
  monospaceFontSize: "Monospace font size",
  monospaceFontHint: "Code blocks, diffs, plain text previews and the terminal.",
  fontTheme: "Theme default",
  fontSystem: "System",
  fontSystemMonospace: "System monospace",
  fontSizeOption: "{size} px",
  wordWrap: "Word wrap",
  wordWrapHint: "Wrap long lines in code blocks, diffs and file previews.",

  interface: "Interface",
  density: "Interface density",
  densityHint:
    "Focused keeps to the essentials, Full adds the standard controls and Power shows everything.",
  densityFocused: "Focused",
  densityFull: "Full",
  densityPower: "Power",
  transparency: "Transparency effects",
  transparencyHint: "Translucent macOS materials and blur. Turn off if dark mode looks washed out.",
});
