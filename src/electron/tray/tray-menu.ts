import type { MenuItemConstructorOptions, NativeImage } from "electron";
import { translate } from "../i18n/catalog";
import { DEFAULT_LANGUAGE, type SupportedLanguage } from "../i18n/language";

/**
 * Pure builders for the tray menu and its status line, extracted from
 * `TrayManager` so the labels can be tested in every language without Electron.
 * User data (workspace names, channel names and types) passes through
 * verbatim; only the app's own labels are translated.
 */

export interface TrayMenuChannel {
  name: string;
  type: string;
  status: string;
}

export interface TrayMenuWorkspace {
  id: string;
  name: string;
}

export interface TrayMenuHandlers {
  showQuickInput: () => void;
  newTask: () => void;
  selectWorkspace: (workspaceId: string) => void;
  toggleWindow: () => void;
  openSettings: () => void;
  openAbout: () => void;
  checkForUpdates: () => void;
  quit: () => void;
  setChroniclePaused: (paused: boolean) => void;
}

export interface TrayMenuInput {
  language?: SupportedLanguage;
  statusText: string;
  statusIcon?: NativeImage;
  workspaces: TrayMenuWorkspace[];
  channels: TrayMenuChannel[];
  windowVisible: boolean;
  /** Null when Chronicle is disabled (its menu item is hidden then). */
  chroniclePaused: boolean | null;
  handlers: TrayMenuHandlers;
}

/** Status line at the top of the tray menu, with singular/plural variants. */
export function trayStatusText(
  language: SupportedLanguage = DEFAULT_LANGUAGE,
  input: { activeTaskCount: number; connectedChannels: number; chroniclePaused: boolean },
): string {
  const prefix = input.chroniclePaused
    ? translate(language, "tray.status.chroniclePausedPrefix")
    : "";
  if (input.activeTaskCount > 0) {
    return (
      prefix +
      (input.activeTaskCount === 1
        ? translate(language, "tray.status.working.one", { count: input.activeTaskCount })
        : translate(language, "tray.status.working.many", { count: input.activeTaskCount }))
    );
  }
  if (input.connectedChannels > 0) {
    return (
      prefix +
      (input.connectedChannels === 1
        ? translate(language, "tray.status.channelsConnected.one", {
            count: input.connectedChannels,
          })
        : translate(language, "tray.status.channelsConnected.many", {
            count: input.connectedChannels,
          }))
    );
  }
  if (input.chroniclePaused) {
    return translate(language, "tray.status.chroniclePaused");
  }
  return translate(language, "tray.status.ready");
}

function channelStatusIcon(status: string): string {
  return status === "connected"
    ? "🟢"
    : status === "connecting"
      ? "🟡"
      : status === "error"
        ? "🔴"
        : "⚪";
}

function buildChannelsSubmenu(
  language: SupportedLanguage,
  channels: TrayMenuChannel[],
): MenuItemConstructorOptions[] {
  if (channels.length === 0) {
    return [{ label: translate(language, "tray.noChannels"), enabled: false }];
  }
  return channels.map((channel) => ({
    label: `${channelStatusIcon(channel.status)} ${channel.name} (${channel.type})`,
    enabled: false,
  }));
}

/** The full tray context menu. Accelerators and actions never change with language. */
export function buildTrayMenuTemplate(input: TrayMenuInput): MenuItemConstructorOptions[] {
  const language = input.language ?? DEFAULT_LANGUAGE;
  const { handlers } = input;
  const template: MenuItemConstructorOptions[] = [
    // Status section
    {
      label: input.statusText,
      enabled: false,
      ...(input.statusIcon ? { icon: input.statusIcon } : {}),
    },
    { type: "separator" },

    // Quick actions
    {
      label: translate(language, "tray.quickTask"),
      accelerator: "CmdOrCtrl+Shift+Space",
      click: handlers.showQuickInput,
    },
    {
      label: translate(language, "tray.newTask"),
      accelerator: "CmdOrCtrl+N",
      click: handlers.newTask,
    },
    { type: "separator" },

    // Workspaces submenu
    {
      label: translate(language, "tray.workspaces"),
      submenu:
        input.workspaces.length > 0
          ? input.workspaces.map((workspace) => ({
              label: workspace.name,
              click: () => handlers.selectWorkspace(workspace.id),
            }))
          : [{ label: translate(language, "tray.noWorkspaces"), enabled: false }],
    },

    // Channels submenu
    {
      label: translate(language, "tray.channels"),
      submenu: buildChannelsSubmenu(language, input.channels),
    },
    { type: "separator" },

    // Window controls
    {
      label: input.windowVisible
        ? translate(language, "tray.hideWindow")
        : translate(language, "tray.showWindow"),
      accelerator: "CmdOrCtrl+H",
      click: handlers.toggleWindow,
    },
    {
      label: translate(language, "tray.settings"),
      accelerator: "CmdOrCtrl+,",
      click: handlers.openSettings,
    },
    ...(input.chroniclePaused !== null
      ? [
          {
            label: input.chroniclePaused
              ? translate(language, "tray.chronicle.resume")
              : translate(language, "tray.chronicle.pause"),
            click: () => handlers.setChroniclePaused(!input.chroniclePaused),
          },
          { type: "separator" as const },
        ]
      : []),

    // App controls
    {
      label: translate(language, "tray.about"),
      click: handlers.openAbout,
    },
    {
      label: translate(language, "tray.checkForUpdates"),
      click: handlers.checkForUpdates,
    },
    { type: "separator" },
    {
      label: translate(language, "tray.quit"),
      accelerator: "CmdOrCtrl+Q",
      click: handlers.quit,
    },
  ];
  return template;
}
