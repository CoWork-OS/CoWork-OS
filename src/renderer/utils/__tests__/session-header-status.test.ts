import { describe, expect, it } from "vitest";
import type { Task } from "../../../shared/types";
import {
  describeSessionHeaderAgents,
  formatSessionHeaderAgentCount,
  getSessionHeaderStatus,
} from "../session-header-status";
import { getSidebarSessionActivity, withAttentionOverlay } from "../sidebar-session-state";

const task = (id: string, overrides: Partial<Task> = {}): Task => ({
  id,
  title: id,
  prompt: id,
  workspaceId: "workspace",
  createdAt: 100,
  updatedAt: 100,
  status: "completed",
  ...overrides,
});

const sub = (id: string, overrides: Partial<Task> = {}): Task =>
  task(id, { parentTaskId: "parent", agentType: "sub", ...overrides });

describe("getSessionHeaderStatus", () => {
  it("shows the running word for a running session", () => {
    expect(
      getSessionHeaderStatus({ task: task("parent", { status: "executing" }), childTasks: [] }),
    ).toEqual({ state: { label: "Running", needsYou: false }, agents: null });
    expect(
      getSessionHeaderStatus({ task: task("parent", { status: "planning" }), childTasks: [] })
        ?.state,
    ).toEqual({ label: "Planning", needsYou: false });
  });

  it("shows the waiting reasons the sidebar row shows", () => {
    const cases: Array<[Partial<Task>, string]> = [
      [{ status: "executing", terminalStatus: "awaiting_approval" }, "Approval needed"],
      [{ status: "executing", terminalStatus: "needs_user_action" }, "Response needed"],
      [{ status: "paused", stopReasons: ["awaiting_user_input"] }, "Response needed"],
      [{ status: "paused" }, "Paused"],
      [{ status: "blocked" }, "Action needed"],
      [{ status: "interrupted" }, "Resume available"],
    ];
    for (const [overrides, label] of cases) {
      const value = task("parent", overrides);
      expect(getSessionHeaderStatus({ task: value, childTasks: [] })?.state).toEqual({
        label,
        needsYou: true,
      });
      expect(getSidebarSessionActivity(value)?.label).toBe(label);
    }
  });

  it("takes the shared queue's reason over a running status, as the sidebar row does", () => {
    const value = task("parent", { status: "executing" });
    const queueLabel = "Approval needed";
    expect(getSessionHeaderStatus({ task: value, childTasks: [], queueLabel })?.state).toEqual({
      label: queueLabel,
      needsYou: true,
    });
    expect(withAttentionOverlay(new Map([["parent", queueLabel]]))(value)?.label).toBe(queueLabel);
  });

  it("says nothing for a finished or idle session without agents", () => {
    for (const status of ["completed", "failed", "cancelled"] as const) {
      expect(getSessionHeaderStatus({ task: task("parent", { status }), childTasks: [] })).toBe(
        null,
      );
    }
    expect(
      getSessionHeaderStatus({
        task: task("parent", { status: "pending", branchFromTaskId: "source" }),
        childTasks: [],
      }),
    ).toBe(null);
    expect(getSessionHeaderStatus({ task: undefined, childTasks: [] })).toBe(null);
  });

  it("keeps a plain count for a finished session that used agents", () => {
    expect(
      getSessionHeaderStatus({
        task: task("parent"),
        childTasks: [sub("a"), sub("b", { status: "failed" })],
      }),
    ).toEqual({ state: null, agents: { total: 2, running: 0 } });
  });

  it("counts every subagent and how many of them still run", () => {
    expect(
      getSessionHeaderStatus({
        task: task("parent", { status: "executing" }),
        childTasks: [
          sub("a", { status: "executing" }),
          sub("b", { status: "planning" }),
          sub("c"),
          sub("d", { status: "executing", terminalStatus: "awaiting_approval" }),
        ],
      })?.agents,
    ).toEqual({ total: 4, running: 2 });
  });

  it("ignores children that are not this session's subagents", () => {
    expect(
      getSessionHeaderStatus({
        task: task("parent", { status: "executing" }),
        childTasks: [
          sub("other", { parentTaskId: "someone-else" }),
          task("fork", { parentTaskId: "parent" }),
        ],
      })?.agents,
    ).toBe(null);
  });

  it("shows nothing for a bot conversation", () => {
    const bot = task("parent", {
      status: "executing",
      agentConfig: { botConversation: true },
    });
    expect(getSessionHeaderStatus({ task: bot, childTasks: [sub("a")] })).toBe(null);
    expect(
      getSessionHeaderStatus({
        task: task("parent", { status: "executing" }),
        childTasks: [sub("a")],
        isBotConversation: true,
      }),
    ).toBe(null);
  });
});

describe("session header agent wording", () => {
  it("formats the count and the control's label", () => {
    expect(formatSessionHeaderAgentCount(1)).toBe("1 agent");
    expect(formatSessionHeaderAgentCount(3)).toBe("3 agents");
    expect(describeSessionHeaderAgents({ total: 3, running: 2 })).toBe(
      "3 subagents, 2 running. Show them in the side panel",
    );
    expect(describeSessionHeaderAgents({ total: 1, running: 0 })).toBe(
      "1 subagent. Show it in the side panel",
    );
  });
});
