import { beforeEach, describe, expect, it, vi } from "vitest";
import { ONBOARDING_IPC_CHANNELS } from "../../../shared/onboarding";

const { registered } = vi.hoisted(() => ({
  registered: new Map<string, (event: unknown) => Promise<unknown>>(),
}));
vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn((channel, handler) => registered.set(channel, handler)) },
}));

import { setupOnboardingHandlers } from "../onboarding-handlers";

const mainFrame = {};
const webContents = { mainFrame };
const checkCodex = vi.fn(async () => "chatgpt" as const);
const call = (event: unknown) =>
  registered.get(ONBOARDING_IPC_CHANNELS.CHECK_CODEX_SIGN_IN)!(event);

describe("first screen checks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupOnboardingHandlers({
      getMainWindow: () => ({ isDestroyed: () => false, webContents }) as Any,
      checkCodex,
    });
  });

  it("answers the main window only", async () => {
    await expect(call({ sender: webContents, senderFrame: mainFrame })).resolves.toBe("chatgpt");
    await expect(call({ sender: webContents, senderFrame: {} })).rejects.toThrow("main window");
    await expect(call({ sender: {}, senderFrame: mainFrame })).rejects.toThrow("main window");
    expect(checkCodex).toHaveBeenCalledOnce();
  });
});
