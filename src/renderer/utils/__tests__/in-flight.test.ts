import { describe, expect, it } from "vitest";
import type { AttentionItem } from "../../../shared/attention";
import type { Task } from "../../../shared/types";
import {
  EMPTY_IN_FLIGHT,
  WAITING_COPY,
  buildInFlight,
  sameInFlight,
  type InFlightAgent,
} from "../in-flight";

const NOW = 1_800_000_000_000;
const MIN = 60_000;

function task(id: string, overrides: Partial<Task> = {}): Task {
  return {
    id,
    title: `Session ${id}`,
    prompt: "",
    status: "executing",
    workspaceId: "proj",
    createdAt: NOW - 10 * MIN,
    updatedAt: NOW - 5 * MIN,
    ...overrides,
  } as Task;
}

function approval(taskId: string): AttentionItem {
  return {
    id: `approval:${taskId}`,
    kind: "approval",
    state: "Approval needed",
    title: "Run a command",
    createdAt: NOW,
    urgent: true,
    actor: { kind: "you", name: "You" },
    origin: { kind: "you", label: "You started it" },
    place: { kind: "local", label: "This Mac" },
    taskId,
    ref: { type: "approval", approvalId: `a-${taskId}`, taskId },
  };
}

const agents = new Map<string, InFlightAgent>([
  ["role-ops", { name: "Ops bot", icon: "mascot:scout" }],
  ["role-ada", { name: "Ada" }],
]);

function build(tasks: Task[], attention: AttentionItem[] = []) {
  return buildInFlight({ tasks, attention, agents });
}

describe("buildInFlight", () => {
  it("returns the shared empty model for no input", () => {
    expect(build([])).toBe(EMPTY_IN_FLIGHT);
    expect(build([])).toEqual({ total: 0, groups: [] });
  });

  it("groups sessions by the agent doing them, with the user's own sessions in one group", () => {
    const model = build([
      task("mine", { status: "executing" }),
      task("ops-1", { status: "executing", assignedAgentRoleId: "role-ops" }),
      task("ops-2", { status: "planning", assignedAgentRoleId: "role-ops" }),
      task("ada-1", { status: "executing", assignedAgentRoleId: "role-ada" }),
    ]);
    expect(model.total).toBe(4);
    expect(model.groups.map((group) => [group.id, group.name, group.count])).toEqual([
      ["you", "You", 1],
      ["role-ada", "Ada", 1],
      ["role-ops", "Ops bot", 2],
    ]);
    expect(model.groups.find((group) => group.id === "role-ops")?.icon).toBe("mascot:scout");
    expect(model.groups.find((group) => group.id === "role-ops")?.kind).toBe("agent");
  });

  it("puts sessions whose agent is unknown with the user's own", () => {
    const model = build([task("orphan", { assignedAgentRoleId: "role-gone" })]);
    expect(model.groups.map((group) => group.id)).toEqual(["you"]);
  });

  it("nests sub-agents under their top-level session, in that session's group", () => {
    const model = build([
      task("parent", { status: "executing", assignedAgentRoleId: "role-ops" }),
      task("child", { status: "executing", parentTaskId: "parent", agentType: "sub" }),
      task("grandchild", { status: "executing", parentTaskId: "child", agentType: "sub" }),
    ]);
    expect(model.total).toBe(1);
    expect(model.groups).toHaveLength(1);
    const [parent] = model.groups[0].items;
    expect(model.groups[0].id).toBe("role-ops");
    expect(parent.taskId).toBe("parent");
    expect(parent.children.map((child) => child.taskId).sort()).toEqual(["child", "grandchild"]);
  });

  it("keeps a session in flight while its sub-agents still work after its own turn ended", () => {
    const model = build([
      task("parent", { status: "completed", completedAt: NOW - MIN }),
      task("child", { status: "executing", parentTaskId: "parent" }),
    ]);
    expect(model.total).toBe(1);
    const [item] = model.groups[0].items;
    expect(item).toMatchObject({ taskId: "parent", state: "running" });
    expect(item.detail).toBeUndefined();
    expect(item.children.map((child) => child.taskId)).toEqual(["child"]);
  });

  it("drops finished sub-agents and lists a sub-agent alone when its parent is unknown", () => {
    const model = build([
      task("parent", { status: "executing" }),
      task("done-child", { status: "completed", parentTaskId: "parent" }),
      task("lost-child", { status: "executing", parentTaskId: "missing" }),
    ]);
    const items = model.groups[0].items;
    expect(items.map((item) => item.taskId).sort()).toEqual(["lost-child", "parent"]);
    expect(items.find((item) => item.taskId === "parent")?.children).toEqual([]);
  });

  it("says what blocked work waits for, in the existing wording", () => {
    const model = build(
      [
        task("approval-queue", { status: "executing" }),
        task("approval-status", { status: "blocked", terminalStatus: "awaiting_approval" }),
        task("paused", { status: "paused" }),
        task("interrupted", { status: "interrupted" }),
        task("decision", {
          status: "paused",
          awaitingUserInputReasonCode: "required_decision",
        }),
        task("teammate", {
          status: "paused",
          assignedAgentRoleId: "role-ops",
          agentConfig: { botConversation: true },
          error: "Waiting for Ada to reply.",
        }),
        task("running", { status: "executing" }),
      ],
      [approval("approval-queue")],
    );
    const byId = new Map(
      model.groups.flatMap((group) => group.items).map((item) => [item.taskId, item]),
    );
    expect(byId.get("approval-queue")).toMatchObject({
      state: "needs-you",
      detail: WAITING_COPY.approval,
    });
    expect(byId.get("approval-status")).toMatchObject({
      state: "needs-you",
      detail: "Waiting for your approval",
    });
    expect(byId.get("paused")?.detail).toBe("Paused — waiting for you");
    expect(byId.get("interrupted")?.detail).toBe("Interrupted — needs a decision to continue");
    expect(byId.get("decision")?.detail).toBe("It needs a decision from you before it can go on.");
    expect(byId.get("teammate")).toMatchObject({
      state: "blocked",
      detail: "Waiting on a teammate",
      needsYou: false,
    });
    expect(byId.get("running")).toMatchObject({ state: "running" });
    expect(byId.get("running")?.detail).toBeUndefined();
  });

  it("uses an agent's question from the queue", () => {
    const question: AttentionItem = {
      ...approval("asks"),
      id: "question:q1",
      kind: "question",
      state: "Question",
      ref: { type: "input_request", requestId: "q1", taskId: "asks" },
    };
    const model = build([task("asks", { status: "executing" })], [question]);
    expect(model.groups[0].items[0]).toMatchObject({
      state: "needs-you",
      detail: "Has a question for you",
    });
  });

  it("leaves out finished, scheduled, archived and other surfaces' work", () => {
    const model = build([
      task("done", { status: "completed", completedAt: NOW }),
      task("failed", { status: "failed" }),
      task("cancelled", { status: "cancelled" }),
      task("queued", { status: "queued" }),
      task("pending", { status: "pending" }),
      task("idle-fork", { status: "pending", branchFromTaskId: "x" }),
      task("archived", { status: "executing", sessionArchived: true }),
      task("side", { status: "executing", source: "side_chat" }),
      task("panel", { status: "executing", source: "managed_agent_panel" }),
      task("live", { status: "executing" }),
    ]);
    expect(model.total).toBe(1);
    expect(model.groups[0].items.map((item) => item.taskId)).toEqual(["live"]);
  });

  it("ignores queue items for tasks that are not in flight", () => {
    const model = build(
      [task("done", { status: "completed", completedAt: NOW })],
      [approval("done"), approval("unknown")],
    );
    expect(model).toBe(EMPTY_IN_FLIGHT);
  });

  it("sorts what needs the user first, within groups and across them", () => {
    const model = build(
      [
        task("mine-running", { status: "executing", updatedAt: NOW }),
        task("ops-running", {
          status: "executing",
          assignedAgentRoleId: "role-ops",
          updatedAt: NOW,
        }),
        task("ops-blocked", {
          status: "paused",
          assignedAgentRoleId: "role-ops",
          agentConfig: { botConversation: true },
          error: "Waiting for Ada to reply",
          updatedAt: NOW - 2 * MIN,
        }),
        task("ops-waiting", {
          status: "executing",
          assignedAgentRoleId: "role-ops",
          updatedAt: NOW - 3 * MIN,
        }),
        task("ops-child-parent", {
          status: "executing",
          assignedAgentRoleId: "role-ops",
          updatedAt: NOW - 4 * MIN,
        }),
        task("ops-child", {
          status: "paused",
          parentTaskId: "ops-child-parent",
          updatedAt: NOW - 4 * MIN,
        }),
      ],
      [approval("ops-waiting")],
    );
    expect(model.groups.map((group) => group.id)).toEqual(["role-ops", "you"]);
    const ops = model.groups[0];
    expect(ops.needsYou).toBe(2);
    expect(ops.items.map((item) => item.taskId)).toEqual([
      "ops-waiting",
      "ops-child-parent",
      "ops-blocked",
      "ops-running",
    ]);
  });
});

describe("sameInFlight", () => {
  it("is true for equal content and false when a visible field changes", () => {
    const tasks = [task("a", { status: "executing" })];
    const first = build(tasks);
    const second = build([task("a", { status: "executing", updatedAt: NOW })]);
    expect(first).not.toBe(second);
    expect(sameInFlight(first, second)).toBe(true);
    expect(sameInFlight(first, build([task("a", { status: "paused" })]))).toBe(false);
    expect(sameInFlight(first, EMPTY_IN_FLIGHT)).toBe(false);
  });
});
