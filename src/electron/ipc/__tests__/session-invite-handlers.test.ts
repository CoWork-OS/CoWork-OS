import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const handlers = new Map<string, (event: unknown, request?: unknown) => Promise<unknown>>();
vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, request?: unknown) => Promise<unknown>) =>
      handlers.set(channel, handler),
  },
}));

import { IPC_CHANNELS } from "../../../shared/types";
import { setupSessionInviteAcceptHandler } from "../session-invite-handlers";

class FakeContents extends EventEmitter {
  readonly id = 7;
  readonly log: string[] = [];
  destroyed = false;
  isDestroyed = () => this.destroyed;
  reload = () => this.log.push("reload");
  send = (channel: string, taskId: string) => this.log.push(`${channel} ${taskId}`);
}

const REQUEST = { token: " token ", displayName: " Guest " };
const accepted = { member: { contextId: "context-1" }, principal: { principalId: "guest-1" } };
const nextTick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("accepting a session invite", () => {
  let contents: FakeContents;
  const memberships = { acceptInvite: vi.fn(), registerClientPrincipal: vi.fn() };
  const workContexts = { get: vi.fn() };
  const accept = (request: unknown = REQUEST) =>
    handlers.get(IPC_CHANNELS.SESSION_INVITE_ACCEPT_IPC)!({ sender: contents }, request);

  beforeEach(() => {
    vi.resetAllMocks();
    contents = new FakeContents();
    memberships.acceptInvite.mockResolvedValue(accepted);
    memberships.registerClientPrincipal.mockImplementation(() => contents.log.push("guest"));
    workContexts.get.mockResolvedValue({ activeTaskId: "task-2", taskIds: ["task-1", "task-2"] });
    setupSessionInviteAcceptHandler({ memberships, workContexts } as never);
  });

  it("makes the window a guest, answers, then reloads it", async () => {
    await expect(accept()).resolves.toBe(accepted);
    expect(memberships.acceptInvite).toHaveBeenCalledWith({ token: "token", displayName: "Guest" });
    expect(memberships.registerClientPrincipal).toHaveBeenCalledWith(7, "guest-1");
    expect(contents.log).toEqual(["guest"]);
    await nextTick();
    expect(contents.log).toEqual(["guest", "reload"]);
  });

  it("opens the shared session once the page is back, and only once", async () => {
    await accept();
    await nextTick();
    contents.emit("did-finish-load");
    contents.emit("did-finish-load");
    expect(contents.log.slice(2)).toEqual([`${IPC_CHANNELS.NAVIGATE_TO_TASK} task-2`]);
  });

  it("falls back to the session's first task, and still reloads when it has none", async () => {
    workContexts.get.mockResolvedValueOnce({ taskIds: ["task-1"] });
    await accept();
    await nextTick();
    contents.emit("did-finish-load");
    expect(contents.log.at(-1)).toBe(`${IPC_CHANNELS.NAVIGATE_TO_TASK} task-1`);

    contents = new FakeContents();
    workContexts.get.mockRejectedValueOnce(new Error("Database is busy"));
    await expect(accept()).resolves.toBe(accepted);
    await nextTick();
    contents.emit("did-finish-load");
    expect(contents.log).toEqual(["guest", "reload"]);
  });

  it("neither binds nor reloads the window when the invite is refused", async () => {
    memberships.acceptInvite.mockRejectedValue(new Error("Invite token has expired."));
    await expect(accept()).rejects.toThrow("Invite token has expired.");
    await expect(accept({ token: " ", displayName: "Guest" })).rejects.toThrow(/token/);
    await expect(accept(null)).rejects.toThrow();
    await nextTick();
    expect(contents.log).toEqual([]);
  });

  it("leaves a window that closed in the meantime alone", async () => {
    await accept();
    contents.destroyed = true;
    await nextTick();
    expect(contents.log).toEqual(["guest"]);
  });
});
