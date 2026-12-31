import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC_CHANNELS } from "../../../shared/types";

const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => Promise<unknown>>());
vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => Promise<unknown>) =>
      handlers.set(channel, handler),
  },
}));

import { registerTaskToolUsageHandlers } from "../task-tool-usage-handlers";

describe("earlier tool usage", () => {
  const authorizeTaskRead = vi.fn(async () => {});
  const findToolUsageBefore = vi.fn(() => ({ tools: [], readFiles: [] }));
  const ask = (request: unknown) =>
    handlers.get(IPC_CHANNELS.TASK_EARLIER_TOOL_USAGE)!({ sender: { id: 1 } }, request);
  const before = { order: 5, timestamp: 50, id: "event" };

  beforeEach(() => {
    vi.clearAllMocks();
    registerTaskToolUsageHandlers(
      { principalForClient: () => "guest", authorizeTaskRead } as never,
      { findToolUsageBefore },
    );
  });

  it("reads only a session that the caller may view", async () => {
    await ask({ taskId: "task", before });
    expect(authorizeTaskRead).toHaveBeenCalledWith("task", "guest");
    expect(findToolUsageBefore).toHaveBeenCalledWith("task", before);
    findToolUsageBefore.mockClear();
    authorizeTaskRead.mockRejectedValueOnce(new Error("no access"));
    await expect(ask({ taskId: "other", before })).rejects.toThrow("no access");
    expect(findToolUsageBefore).not.toHaveBeenCalled();
  });

  it.each([{ taskId: "task" }, { taskId: "task", before: { order: "1", timestamp: 2 } }])(
    "refuses %j",
    async (request) => {
      await expect(ask(request)).rejects.toThrow();
      expect(findToolUsageBefore).not.toHaveBeenCalled();
    },
  );
});
