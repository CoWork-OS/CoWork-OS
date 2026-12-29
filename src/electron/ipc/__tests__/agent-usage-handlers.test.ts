import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AGENT_USAGE_CHANNELS as names } from "../../../shared/agent-usage";
import { setupAgentUsageHandlers } from "../agent-usage-handlers";

const { handlers, owner } = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, data?: unknown) => Promise<unknown>>(),
  owner: vi.fn(),
}));
vi.mock("electron", () => ({
  ipcMain: {
    handle: (name: string, handler: (event: unknown, data?: unknown) => Promise<unknown>) =>
      handlers.set(name, handler),
  },
}));

const send = (name: string, data?: unknown) => handlers.get(name)!({ sender: { id: 5 } }, data);
const usage = { state: vi.fn(), enable: vi.fn(), read: vi.fn() };
const workspaceId = randomUUID();
const DAY = 24 * 60 * 60 * 1000;

describe("agent usage IPC", () => {
  let root: string;

  beforeEach(() => {
    vi.clearAllMocks();
    owner.mockReturnValue(true);
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agent-usage-ipc-")));
    fs.mkdirSync(path.join(root, "app"));
    fs.symlinkSync(path.join(root, "app"), path.join(root, "link"));
    setupAgentUsageHandlers({
      usage,
      isOwner: owner,
      workspaceFolder: async (id) => (id === workspaceId ? path.join(root, "link") : undefined),
    });
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it("answers only the owner", async () => {
    owner.mockReturnValue(false);
    for (const name of Object.values(names))
      await expect(send(name, { enabled: true })).rejects.toThrow("owner's desktop app");
    for (const call of Object.values(usage)) expect(call).not.toHaveBeenCalled();
  });

  it("refuses requests it doesn't know", async () => {
    const period = { workspaceId: "__all__", periodDays: 7 };
    for (const bad of [
      undefined,
      { ...period, periodDays: 0 },
      { ...period, periodDays: 366 },
      { ...period, workspaceId: "/etc" },
      { ...period, claudeDir: "/etc" },
      { ...period, range: { startMs: 5, endMs: 1 } },
      { ...period, workspaceId: randomUUID() },
    ])
      await expect(send(names.READ, bad)).rejects.toThrow();
    await expect(send(names.ENABLE, { enabled: "yes" })).rejects.toThrow();
    expect(usage.read).not.toHaveBeenCalled();
    expect(usage.enable).not.toHaveBeenCalled();
  });

  it("reads the period, and a project by its folder and where that really is", async () => {
    const before = Date.now();
    await send(names.READ, { workspaceId: "__all__", periodDays: 7 });
    const [all] = usage.read.mock.calls[0];
    expect(all.endMs).toBeGreaterThanOrEqual(before);
    expect(all.endMs - all.startMs).toBe(7 * DAY);
    expect(all.folders).toBeUndefined();

    const range = { startMs: 5 * DAY, endMs: 6 * DAY };
    await send(names.READ, { workspaceId, periodDays: 2, range });
    expect(usage.read).toHaveBeenLastCalledWith({
      ...range,
      folders: [path.join(root, "link"), path.join(root, "app")],
    });
  });

  it("turns it on and off", async () => {
    await send(names.ENABLE, { enabled: false });
    expect(usage.enable).toHaveBeenCalledWith(false);
  });
});
