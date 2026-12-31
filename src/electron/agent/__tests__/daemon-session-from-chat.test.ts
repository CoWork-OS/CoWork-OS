import { describe, expect, it, vi } from "vitest";
import type { NewSessionFromChat } from "../../outside-chats/OutsideChats";
import { findSavedSession } from "../claude-code/history";
import { AgentDaemon } from "../daemon";

const CHAT = "0b9bd2a6-3f0c-4d5e-8a55-6f7c1f3a2b10";
const input: NewSessionFromChat = {
  title: "Fix the build",
  workspaceId: "w1",
  agentConfig: {},
  messages: [
    { role: "user", text: "Fix the build", at: 1_000 },
    { role: "assistant", text: "Fixed.", at: 2_000 },
  ],
  saved: { claudeCodeSession: { id: CHAT, cwd: "/work/app", outside: true } },
};

describe("a session from a chat outside CoWork", () => {
  it("holds the messages at their own times and the conversation's id, and starts nothing", () => {
    const task = { id: "t1", status: "pending", createdAt: 9_000 };
    const createTaskRecord = vi.fn(() => ({ task }));
    const create = vi.fn();
    const logEvent = vi.fn();
    const startTask = vi.fn();
    const update = vi.fn();
    const taskSeqById = new Map<string, number>();
    const daemon = Object.assign(Object.create(AgentDaemon.prototype), {
      createTaskRecord,
      eventRepo: { create },
      taskRepo: { update },
      taskSeqById,
      logEvent,
      startTask,
    }) as AgentDaemon;

    expect(daemon.createSessionFromChat(input)).toBe(task);
    expect(createTaskRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Fix the build",
        prompt: "Fix the build",
        source: "manual",
      }),
    );
    expect(create.mock.calls.map(([event]) => event)).toEqual([
      expect.objectContaining({
        taskId: "t1",
        type: "user_message",
        timestamp: 1_000,
        seq: 1,
        payload: { message: "Fix the build", fromOutsideChat: true },
      }),
      expect.objectContaining({ type: "assistant_message", timestamp: 2_000, seq: 2 }),
    ]);
    expect(taskSeqById.get("t1")).toBe(2);
    // Not "pending", which is shown as work that waits for its turn.
    const done = { status: "completed", terminalStatus: "ok", completedAt: 9_000 };
    expect(update).toHaveBeenCalledWith("t1", done);
    expect(task).toMatchObject(done);
    expect(startTask).not.toHaveBeenCalled();

    // The first message there finds the conversation by what was logged.
    const [, type, payload] = logEvent.mock.calls[0];
    expect(findSavedSession([{ type, payload }] as Any, "/work/app")).toBe(CHAT);
    expect(findSavedSession([{ type, payload }] as Any, "/work/other")).toBeUndefined();
  });
});
