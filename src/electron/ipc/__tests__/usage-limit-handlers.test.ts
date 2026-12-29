import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { USAGE_LIMIT_CHANNELS as names, USAGE_LIMIT_EVENT } from "../../../shared/usage-limit-wait";
import type { UsageLimitService } from "../../agent/usage-limit-service";
import { setupUsageLimitHandlers } from "../usage-limit-handlers";

const { handlers, access, owner } = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, data?: unknown) => Promise<unknown>>(),
  access: vi.fn(),
  owner: vi.fn(),
}));
vi.mock("electron", () => ({
  ipcMain: {
    handle: (name: string, handler: (event: unknown, data?: unknown) => Promise<unknown>) =>
      handlers.set(name, handler),
  },
}));

const taskId = randomUUID();
const childId = randomUUID();
const event = { sender: { id: 5 } };
const send = (name: string, data?: unknown) => handlers.get(name)!(event, data);
const hit = { provider: "chatgpt", resetsAt: Date.now() + 60 * 60_000 };

describe("usage limit IPC", () => {
  let daemon: EventEmitter;
  let service: UsageLimitService;

  beforeEach(() => {
    vi.clearAllMocks();
    owner.mockReturnValue(true);
    access.mockResolvedValue(undefined);
    daemon = Object.assign(new EventEmitter(), {
      getTask: (id: string) => ({
        id,
        status: "failed",
        ...(id === childId ? { parentTaskId: taskId } : {}),
      }),
      getWatchdogTaskRuntime: () => ({}),
    });
    service = setupUsageLimitHandlers({
      agentDaemon: daemon as never,
      settings: { load: () => undefined, save: () => true } as never,
      getNotifications: () => null,
      getMainWindow: () => null,
      isOwner: owner,
      authorizeTask: access,
    });
    daemon.emit(USAGE_LIMIT_EVENT, taskId, hit);
    return () => service.stop();
  });

  it("refuses everyone but the owner's own window", async () => {
    owner.mockReturnValue(false);
    await expect(send(names.GET)).rejects.toThrow("desktop app");
    await expect(send(names.WAIT, { taskId })).rejects.toThrow("desktop app");
    await expect(send(names.CANCEL, { taskId })).rejects.toThrow("desktop app");
    await expect(send(names.SET_ALWAYS, { always: true })).rejects.toThrow("desktop app");
    expect(service.state()).toMatchObject({ always: false });
    expect(service.find(taskId)?.next).toBeUndefined();
  });

  it("asks for manage access before it schedules or cancels", async () => {
    access.mockRejectedValue(new Error("No access"));
    await expect(send(names.WAIT, { taskId })).rejects.toThrow("No access");
    await expect(send(names.CANCEL, { taskId })).rejects.toThrow("No access");
    expect(access).toHaveBeenCalledWith(event, taskId, "manage");
    expect(service.find(taskId)?.next).toBeUndefined();
  });

  it("takes only what it knows", async () => {
    await expect(send(names.WAIT, { taskId: "task" })).rejects.toThrow();
    await expect(send(names.WAIT, { taskId, at: "soon" })).rejects.toThrow();
    await expect(send(names.WAIT, { taskId, message: "Delete it" })).rejects.toThrow();
    await expect(send(names.SET_ALWAYS, { always: "yes" })).rejects.toThrow();
    await send(names.WAIT, { taskId });
    expect(service.find(taskId)?.next?.how).toBe("continue");
    await send(names.CANCEL, { taskId });
    expect(service.find(taskId)?.next).toBeUndefined();
  });

  it("leaves a sub-agent to its parent session", () => {
    daemon.emit(USAGE_LIMIT_EVENT, childId, hit);
    expect(service.find(childId)).toBeUndefined();
  });
});
