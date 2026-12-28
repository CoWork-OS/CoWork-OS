import { beforeEach, describe, expect, it, vi } from "vitest";
import { ONBOARDING_IPC_CHANNELS } from "../../../shared/onboarding";

const { registered } = vi.hoisted(() => ({
  registered: new Map<string, (event: unknown, raw?: unknown) => Promise<unknown>>(),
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
const window = { sender: webContents, senderFrame: mainFrame };
const project = (path: string) => ({ path, name: "app", lastUsedAt: 1, agents: ["claude"] });
const find = vi.fn(async (_options: unknown) => ({
  projects: [project("/work/app"), project("/work/old")],
  alreadyAdded: 0,
  incomplete: false,
  usage: [],
}));
const workspaces = {
  findAll: vi.fn(async () => [{ id: "old", path: "/work/old" }]),
  create: vi.fn(async () => ({ id: "new" })),
};
const add = (raw: unknown) => registered.get(ONBOARDING_IPC_CHANNELS.ADD_PROJECTS)!(window, raw);
const search = (raw: unknown) =>
  registered.get(ONBOARDING_IPC_CHANNELS.FIND_PROJECTS)!(window, raw);

describe("first screen checks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupOnboardingHandlers({
      getMainWindow: () => ({ isDestroyed: () => false, webContents }) as Any,
      checkCodex,
      find: find as Any,
      workspaces: workspaces as Any,
    });
  });

  it("adds only folders the last search found, each once", async () => {
    await expect(add({ paths: ["/work/app"] })).rejects.toThrow("Search for your projects");
    await search({ includeUsage: false });
    expect(find).toHaveBeenCalledWith({ includeUsage: false, known: ["/work/old"] });
    await expect(add({ paths: ["/work/app", "/etc"] })).rejects.toThrow("Search for");
    expect(workspaces.create).not.toHaveBeenCalled();
    await expect(add({ paths: ["/work/old", "/work/app", "/work/app"] })).resolves.toEqual([
      "old",
      "new",
    ]);
    expect(workspaces.create).toHaveBeenCalledExactlyOnceWith(
      "app",
      "/work/app",
      expect.objectContaining({ shell: false }),
    );
  });

  it("refuses malformed requests", async () => {
    await expect(search({})).rejects.toThrow();
    await expect(search({ includeUsage: true, home: "/other" })).rejects.toThrow();
    await expect(add({ paths: [] })).rejects.toThrow();
  });

  it("answers the main window only", async () => {
    await expect(call({ sender: webContents, senderFrame: mainFrame })).resolves.toBe("chatgpt");
    await expect(call({ sender: webContents, senderFrame: {} })).rejects.toThrow("main window");
    await expect(call({ sender: {}, senderFrame: mainFrame })).rejects.toThrow("main window");
    expect(checkCodex).toHaveBeenCalledOnce();
  });
});
