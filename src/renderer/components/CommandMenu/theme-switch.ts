import type { CommandMenuActionSpec } from "./command-menu-model";

/** Names the switch by what it does, given the mode on screen. */
export const themeSwitchTitle = (shown: "light" | "dark"): string =>
  shown === "dark" ? "Switch to light mode" : "Switch to dark mode";

/** The command that switches the color mode. Every word for it finds it in either mode. */
export const themeSwitchAction = (title: string): CommandMenuActionSpec => ({
  id: "theme",
  title,
  keywords: ["theme", "dark", "light", "color mode", "appearance", "night"],
  action: { type: "toggle-theme" },
});
