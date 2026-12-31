import { describe, expect, it, vi } from "vitest";
import type { BrowserWindow } from "electron";
import { SESSION_HANDOFF_RECEIVE } from "../../../shared/session-handoff-receive";
import { setupSessionHandoffReceive } from "../session-handoff-receive-handlers";

const { handlers, show } = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, raw: unknown) => Promise<unknown>>(),
  show: vi.fn(),
}));
vi.mock("electron", () => ({
  ipcMain: { handle: (name: string, handler: never) => handlers.set(name, handler) },
  dialog: { showMessageBox: show },
}));

const inbox = { action: "inbox", environmentId: "local" };
const request = {
  action: "review",
  packageId: "handoff-a123b456",
  environmentId: "local",
  agentId: "reader",
};
const accept = {
  action: "accept",
  reviewId: "50000000-0000-4000-8000-000000000001",
  approved: true,
  reviewDigest: "a".repeat(64),
};

function setup() {
  const mainFrame = {};
  const sender = { id: 20, mainFrame };
  const event = { sender, senderFrame: mainFrame };
  const win = { isDestroyed: () => false, webContents: sender } as unknown as BrowserWindow;
  const receive = vi.fn();
  const authorize = vi.fn();
  show.mockReset();
  setupSessionHandoffReceive({
    getMainWindow: () => win,
    receiver: { receive },
    principals: { principalForClient: () => "owner", authorizeGlobalManage: authorize },
    checkRateLimit: vi.fn(),
  });
  const call = handlers.get(SESSION_HANDOFF_RECEIVE)!;
  return { call, event, win, receive, authorize };
}

describe("desktop handoff entry", () => {
  it("denies other windows, child frames and invited users before looking at a workspace", async () => {
    const { call, event, authorize, receive } = setup();
    await expect(call({ ...event, senderFrame: {} }, inbox)).rejects.toThrow("main desktop");
    await expect(call({ ...event, sender: { ...event.sender } }, inbox)).rejects.toThrow(
      "main desktop",
    );
    authorize.mockImplementation(() => {
      throw new Error("Owner only");
    });
    await expect(call(event, inbox)).rejects.toThrow("Owner only");
    expect(receive).not.toHaveBeenCalled();
  });

  it("rejects caller-supplied paths, network destinations, unreviewed content or extra privileges", async () => {
    const { call, event, receive } = setup();
    for (const raw of [
      { ...inbox, url: "http://127.0.0.1" },
      { ...request, packageId: "../outside" },
      { ...request, manifestPath: "other" },
      { ...request, agentId: "" },
      { ...request, message: "different" },
      { ...accept, approved: false },
      { ...accept, applyCheckout: "other" },
      { ...accept, localAdmin: true },
    ])
      await expect(call(event, raw)).rejects.toThrow();
    expect(receive).not.toHaveBeenCalled();
    await call(event, request);
    expect(receive).toHaveBeenCalledWith(20, request, expect.any(Function));
  });

  it("requires a native confirmation with cancel as default and rechecks ownership afterwards", async () => {
    const { call, event, win, receive, authorize } = setup();
    receive.mockImplementation((_id, _request, confirm) =>
      confirm({
        review: {
          checkout: { files: [{}], targetBranch: "topic" },
          files: [],
          destination: { agentVersion: 2 },
          manifestChecksum: "b".repeat(64),
        },
        agentName: "Reviewer",
        environmentName: "Personal",
        workspacePath: "/example",
        accessLabel: "Ask for approval",
      }),
    );
    show.mockResolvedValue({ response: 0 });
    await expect(call(event, accept)).resolves.toBe(false);
    expect(show).toHaveBeenCalledWith(
      win,
      expect.objectContaining({
        defaultId: 0,
        cancelId: 0,
        buttons: ["Cancel", "Receive and start"],
        detail: expect.stringContaining("1 file(s) on topic"),
      }),
    );
    show.mockImplementation(async () => {
      authorize.mockImplementation(() => {
        throw new Error("No longer owner");
      });
      return { response: 1 };
    });
    await expect(call(event, accept)).rejects.toThrow("No longer owner");
  });
});
