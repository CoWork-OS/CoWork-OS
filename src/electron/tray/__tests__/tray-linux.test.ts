import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listeners: new Map<string, () => void>(),
  setContextMenu: vi.fn(),
  popUpContextMenu: vi.fn(),
}));

vi.mock("electron", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Tray: class {
    setToolTip = vi.fn();
    setContextMenu = mocks.setContextMenu;
    popUpContextMenu = mocks.popUpContextMenu;
    on(event: string, listener: () => void) {
      mocks.listeners.set(event, listener);
    }
  },
  Menu: { buildFromTemplate: (template: unknown) => template },
}));
vi.mock("../../branding", () => ({ getTrayIconImage: () => ({}) }));

import { TrayManager } from "../TrayManager";

function manager(platform: NodeJS.Platform) {
  vi.spyOn(process, "platform", "get").mockReturnValue(platform);
  const tray = new (TrayManager as Any)();
  const window = { show: vi.fn(), focus: vi.fn(), isVisible: () => true };
  tray.mainWindow = window;
  tray.gateway = { getChannels: async () => tray.channels ?? [] };
  tray.createTray();
  return { tray, window };
}

describe("the tray icon on Linux", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listeners.clear();
  });
  afterEach(() => vi.restoreAllMocks());

  it("opens the window on a click, since the desktop shows the menu itself", () => {
    const { window } = manager("linux");
    mocks.listeners.get("click")!();
    expect(window.show).toHaveBeenCalledOnce();
    expect(mocks.popUpContextMenu).not.toHaveBeenCalled();
  });

  it("opens the menu on a click elsewhere", () => {
    const { window } = manager("win32");
    mocks.listeners.get("click")!();
    expect(mocks.popUpContextMenu).toHaveBeenCalledOnce();
    expect(window.show).not.toHaveBeenCalled();
  });

  it("leaves an unchanged menu alone, so an open one is not closed", async () => {
    const { tray } = manager("linux");
    await vi.waitFor(() => expect(mocks.setContextMenu).toHaveBeenCalledOnce());
    tray.updateContextMenu();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mocks.setContextMenu).toHaveBeenCalledOnce();

    tray.channels = [{ name: "Team", type: "slack", status: "connected" }];
    tray.updateContextMenu();
    await vi.waitFor(() => expect(mocks.setContextMenu).toHaveBeenCalledTimes(2));
  });
});
