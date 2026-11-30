import { describe, expect, it } from "vitest";
import type { Task } from "../../../shared/types";
import { isVoiceTaskSteerable, voiceTaskTargets, voiceTaskTitle } from "../voice-task-sessions";

function task(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    title: "Fix the login bug",
    prompt: "Fix the login bug",
    status: "executing",
    workspaceId: "ws-1",
    createdAt: 1,
    updatedAt: 10,
    promptProvenance: "user_typed",
    ...overrides,
  } as Task;
}

describe("voiceTaskTargets", () => {
  it("lists your working sessions, most recently active first", () => {
    const targets = voiceTaskTargets([
      task({ id: "old", title: "Old", updatedAt: 5 }),
      task({ id: "new", title: "New", updatedAt: 50, status: "planning" }),
      task({ id: "spoken", title: "  Spoken  ", updatedAt: 20, promptProvenance: "user_spoken" }),
    ]);
    expect(targets).toEqual([
      { taskId: "new", title: "New" },
      { taskId: "spoken", title: "Spoken" },
      { taskId: "old", title: "Old" },
    ]);
  });

  it("keeps at most three", () => {
    const tasks = Array.from({ length: 5 }, (_, index) =>
      task({ id: `t-${index}`, updatedAt: index }),
    );
    expect(voiceTaskTargets(tasks)).toHaveLength(3);
  });

  it.each([
    ["a finished session", { status: "completed" as const }],
    ["a paused session", { status: "paused" as const }],
    ["a sub-agent", { parentTaskId: "parent" }],
    ["a session nobody typed or said", { promptProvenance: undefined }],
    ["a scheduled task", { source: "cron" as const }],
    ["a bot conversation", { agentConfig: { botConversation: true } }],
    ["a bot's session", { assignedAgentRoleId: "role-1" }],
    ["a channel session", { agentConfig: { originChannel: "whatsapp" } }],
    ["a Mission Board worker", { agentConfig: { missionBoardWorkflow: { boardId: "b" } } }],
    ["a session that never asks a person", { agentConfig: { humanInputPolicy: "none" } }],
    ["a CLI run", { agentConfig: { cli: { owner: "cowork-run" } } }],
  ])("leaves out %s", (_label, overrides) => {
    expect(voiceTaskTargets([task(overrides as Partial<Task>)])).toEqual([]);
  });

  it("checks a session again whatever its status", () => {
    expect(isVoiceTaskSteerable(task({ status: "completed" }))).toBe(true);
    expect(isVoiceTaskSteerable(task({ parentTaskId: "p" }))).toBe(false);
  });
});

describe("voiceTaskTitle", () => {
  it("keeps a short request as it is", () => {
    expect(voiceTaskTitle("  Book the  venue ")).toBe("Book the venue");
  });

  it("cuts a long request at a word", () => {
    const title = voiceTaskTitle(
      "Go through the sales call notes from this week, pull out every follow up, and draft emails",
    );
    expect(title.length).toBeLessThanOrEqual(61);
    expect(title.endsWith("…")).toBe(true);
    expect(title).not.toMatch(/[\s,]…$/);
  });
});
