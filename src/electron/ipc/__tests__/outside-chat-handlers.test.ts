import { beforeEach, describe, expect, it, vi } from "vitest";
import { OUTSIDE_CHAT_IPC_CHANNELS as CHANNELS } from "../../../shared/outside-chats";

const { registered } = vi.hoisted(() => ({
  registered: new Map<string, (event: unknown, raw?: unknown) => Promise<unknown>>(),
}));
vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn((channel, handler) => registered.set(channel, handler)) },
}));

import { setupOutsideChatHandlers } from "../outside-chat-handlers";

const AGENT = "6c1f9f0e-7a35-4a08-9c53-2f6f0d8b7c11";
const mainFrame = {};
const webContents = { mainFrame };
const fromMainWindow = { sender: webContents, senderFrame: mainFrame };
const isOwner = vi.fn(() => true);
const chats = {
  sources: vi.fn(async () => ({ sources: [], agentsNeedFullAccess: true })),
  list: vi.fn(async () => ({ chats: [], more: false })),
  open: vi.fn(async () => ({ task: { id: "t1" }, shows: "all" })),
};
const call = (channel: string, raw?: unknown, event: unknown = fromMainWindow) =>
  registered.get(channel)!(event, raw);

describe("chats from other programs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isOwner.mockReturnValue(true);
    setupOutsideChatHandlers({
      getMainWindow: () => ({ isDestroyed: () => false, webContents }) as Any,
      isOwner,
      chats: chats as Any,
    });
  });

  it("answers only the owner in the app's main window", async () => {
    const others = [
      { sender: { mainFrame }, senderFrame: mainFrame },
      { sender: webContents, senderFrame: {} },
    ];
    for (const channel of Object.values(CHANNELS)) {
      for (const event of others) {
        await expect(call(channel, { source: "claude", id: "1" }, event)).rejects.toThrow(
          "main window",
        );
      }
      isOwner.mockReturnValueOnce(false);
      await expect(call(channel, { source: "claude", id: "1" })).rejects.toThrow("main window");
    }
    for (const run of Object.values(chats)) expect(run).not.toHaveBeenCalled();
  });

  it("takes a program and an id, and never a file, a folder or a command", async () => {
    await call(CHANNELS.LIST, { source: "claude" });
    await call(CHANNELS.LIST, { source: AGENT });
    await call(CHANNELS.OPEN, { source: AGENT, id: "s1", fullAccess: true });
    expect(chats.list.mock.calls).toEqual([["claude"], [AGENT]]);
    expect(chats.open).toHaveBeenCalledWith({ source: AGENT, id: "s1", fullAccess: true });

    for (const raw of [undefined, {}, { source: "codex" }, { source: "/bin/sh" }]) {
      await expect(call(CHANNELS.LIST, raw)).rejects.toThrow("Invalid program");
    }
    for (const more of [{ id: "" }, { id: "x".repeat(501) }, { id: "s1", folder: "/etc" }]) {
      await expect(call(CHANNELS.OPEN, { source: "claude", ...more })).rejects.toThrow(
        "Invalid chat",
      );
    }
    expect(chats.list).toHaveBeenCalledTimes(2);
    expect(chats.open).toHaveBeenCalledTimes(1);
  });
});
