import type { MenuItemConstructorOptions } from "electron";
import { translate } from "./catalog";
import type { SupportedLanguage } from "./language";

/**
 * Actions the application menu triggers. Wired by `main.ts`; keeping them as
 * injected handlers lets the template be built and tested without Electron.
 */
export interface ApplicationMenuHandlers {
  checkForUpdates: () => void;
  openSettings: () => void;
  newTask: () => void;
  openProjectPage: () => void;
}

/**
 * The macOS application menu. Items with a `role` stay roles so macOS
 * localizes and wires them itself; only the app's own labels are translated.
 * Accelerators, roles, separators and actions are identical in every language.
 */
export function buildApplicationMenuTemplate(
  language: SupportedLanguage,
  appDisplayName: string,
  handlers: ApplicationMenuHandlers,
): MenuItemConstructorOptions[] {
  return [
    {
      label: appDisplayName,
      submenu: [
        { role: "about" },
        {
          label: translate(language, "menu.app.checkForUpdates"),
          click: handlers.checkForUpdates,
        },
        { type: "separator" },
        {
          label: translate(language, "menu.app.settings"),
          accelerator: "Command+,",
          click: handlers.openSettings,
        },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: translate(language, "menu.file"),
      submenu: [
        {
          label: translate(language, "menu.file.newTask"),
          accelerator: "Command+N",
          click: handlers.newTask,
        },
        { role: "close" },
      ],
    },
    {
      label: translate(language, "menu.edit"),
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "pasteAndMatchStyle" },
        { role: "delete" },
        { role: "selectAll" },
      ],
    },
    {
      label: translate(language, "menu.view"),
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: translate(language, "menu.window"),
      submenu: [{ role: "minimize" }, { role: "zoom" }, { type: "separator" }, { role: "front" }],
    },
    {
      role: "help",
      submenu: [
        {
          label: translate(language, "menu.help.github"),
          click: handlers.openProjectPage,
        },
      ],
    },
  ];
}
