import { describe, expect, it } from "vitest";
import type { AttentionItem } from "../../../shared/attention";
import type { Task, Workspace } from "../../../shared/types";
import {
  DEFAULT_WORK_FILTERS,
  actorInitials,
  buildWorkModel,
  originFactLabel,
  workFailureReason,
  workGroupSummary,
  workRowLabel,
  type WorkFilters,
} from "../work-view";

const NOW = 1_800_000_000_000;
const MIN = 60_000;

function task(id: string, overrides: Partial<Task> = {}): Task {
  return {
    id,
    title: `Session ${id}`,
    prompt: "",
    status: "completed",
    workspaceId: "proj",
    createdAt: NOW - 10 * MIN,
    updatedAt: NOW - 5 * MIN,
    ...overrides,
  } as Task;
}

const workspaces = [
  { id: "proj", name: "Acme launch", path: "/Users/me/acme" } as Workspace,
  { id: "tmp", name: "Scratch", path: "/tmp/scratch", isTemp: true } as Workspace,
];
const context = { localLabel: "This Mac", agentNames: new Map([["role-ops", "Ops bot"]]) };

function build(tasks: Task[], filters: Partial<WorkFilters> = {}, attention: AttentionItem[] = []) {
  return buildWorkModel({
    tasks,
    workspaces,
    attention,
    context,
    filters: { ...DEFAULT_WORK_FILTERS, ...filters },
  });
}

describe("workRowLabel", () => {
  const label = (overrides: Partial<Task>) => {
    const [row] = build([task("one", overrides)]).groups[0].rows;
    return workRowLabel(row);
  };

  it("says nothing about finished work, also from before results were recorded", () => {
    expect(label({ status: "completed", terminalStatus: "ok" })).toBe("");
    expect(label({ status: "completed", terminalStatus: undefined })).toBe("");
  });

  it("says what waits, runs, stopped or is not done", () => {
    expect(label({ status: "paused", terminalStatus: "needs_user_action" })).toBe(
      "Response needed",
    );
    expect(label({ status: "executing" })).toBe("Running");
    expect(label({ status: "failed" })).toBe("Failed");
    expect(label({ status: "cancelled" })).toBe("Cancelled");
    expect(label({ terminalStatus: "partial_success" })).toBe("Partly done");
    expect(label({ terminalStatus: "ok", failureClass: "required_verification" })).toBe(
      "Verification unavailable",
    );
  });

  it("keeps the result of a review check on a finished row", () => {
    const [row] = build([task("one", { terminalStatus: "ok" })]).groups[0].rows;
    const review = { kind: "ready" } as NonNullable<typeof row.review>;
    expect(workRowLabel({ ...row, review, statusLabel: "Checked" })).toBe("Checked");
  });
});

describe("buildWorkModel", () => {
  it("lists a session stopped at a usage limit as waiting, not as failed", () => {
    const limit = { provider: "chatgpt", hitAt: NOW, continued: 0, resetsAt: NOW + 60 * MIN };
    const next = { at: NOW + 61 * MIN, how: "continue" as const };
    const model = buildWorkModel({
      tasks: [
        task("asks", { status: "failed" }),
        task("waits", { status: "failed" }),
        task("works", { status: "executing" }),
      ],
      limits: [
        { ...limit, taskId: "asks" },
        { ...limit, taskId: "waits", next },
        { ...limit, taskId: "works" },
      ],
      workspaces,
      attention: [],
      context,
      filters: DEFAULT_WORK_FILTERS,
      now: NOW,
    });
    const rows = new Map(model.groups[0].rows.map((row) => [row.task.id, row]));
    expect(rows.get("asks")).toMatchObject({ status: "needs", nextAction: "Open session" });
    expect(rows.get("asks")?.statusLabel).toMatch(/^Limit resets at /);
    expect(rows.get("waits")).toMatchObject({ status: "later" });
    expect(rows.get("waits")?.statusLabel).toMatch(/^Continues at /);
    expect(rows.get("works")?.status).toBe("running");
    expect(model.counts.failed).toBe(0);
  });

  it("names each session's status from the shared rules", () => {
    const model = build([
      task("waiting", { status: "paused", terminalStatus: "needs_user_action" }),
      task("running", { status: "executing" }),
      task("failed", { status: "failed" }),
      task("partial", { terminalStatus: "partial_success" }),
      task("cancelled", { status: "cancelled" }),
      task("done", { terminalStatus: "ok" }),
    ]);
    const rows = model.groups[0].rows.map((row) => [row.title, row.status, row.statusLabel]);
    expect(rows).toEqual([
      ["Session waiting", "needs", "Response needed"],
      ["Session running", "running", "Running"],
      ["Session failed", "failed", "Failed"],
      ["Session partial", "partial", "Partly done"],
      ["Session cancelled", "cancelled", "Cancelled"],
      ["Session done", "done", "Completed"],
    ]);
    expect(model.counts).toEqual({
      all: 6,
      needs: 1,
      later: 0,
      running: 1,
      done: 1,
      review: 0,
      partial: 1,
      cancelled: 1,
      failed: 1,
    });
  });

  it("lists finished work by time, so old failures do not push today's work down", () => {
    const model = build([
      task("old-failure", { status: "failed", updatedAt: NOW - 90 * 24 * 60 * MIN }),
      task("today", { terminalStatus: "ok", updatedAt: NOW - MIN }),
      task("running", { status: "executing", updatedAt: NOW - 60 * MIN }),
      task("waiting", { status: "paused", updatedAt: NOW - 120 * MIN }),
      task("new-failure", { status: "failed", updatedAt: NOW }),
    ]);
    expect(model.groups[0].rows.map((row) => row.task.id)).toEqual([
      "waiting",
      "running",
      "new-failure",
      "today",
      "old-failure",
    ]);
  });

  it("shows a schedule's runs as one row, apart from other schedules and branch runs", () => {
    const agentConfig = { scheduledJobId: "drift" };
    const model = build([
      task("latest", { agentConfig, terminalStatus: "ok", updatedAt: NOW }),
      task("earlier", { agentConfig, status: "failed", updatedAt: NOW - MIN }),
      task("other", { agentConfig: { scheduledJobId: "news" }, updatedAt: NOW - 2 * MIN }),
      task("branch", { agentConfig, worktreeBranch: "fix/docs", updatedAt: NOW - 3 * MIN }),
    ]);
    const rows = model.groups[0].rows;
    expect(rows.map((row) => row.runs.map((run) => run.task.id))).toEqual([
      ["latest", "earlier"],
      ["other"],
      ["branch"],
    ]);
    expect(rows[0].status).toBe("done");
    expect(rows[0].isComparison).toBe(false);
  });

  it("filters completed, partially completed, and cancelled work separately", () => {
    const tasks = [
      task("done", { terminalStatus: "ok" }),
      task("partial", { terminalStatus: "partial_success" }),
      task("cancelled", { status: "cancelled" }),
    ];
    for (const status of ["done", "partial", "cancelled"] as const) {
      expect(build(tasks, { status }).groups[0].rows.map((row) => row.task.id)).toEqual([status]);
    }
  });

  it("collapses repeated runs of the same work and leads with the one that needs you", () => {
    const model = build([
      task("a", { title: "Banner test", sessionId: "banner", updatedAt: NOW - 1 * MIN }),
      task("b", {
        title: "banner  test",
        sessionId: "banner",
        updatedAt: NOW - 3 * MIN,
        status: "failed",
      }),
      task("c", {
        title: "Banner test",
        sessionId: "banner",
        updatedAt: NOW - 2 * MIN,
        status: "paused",
      }),
    ]);
    const [row] = model.groups[0].rows;
    expect(model.groups[0].rows).toHaveLength(1);
    expect(row.runs.map((run) => run.task.id)).toEqual(["a", "c", "b"]);
    expect(row.task.id).toBe("c");
    expect(row.status).toBe("needs");
    expect(row.at).toBe(NOW - 1 * MIN);
  });

  it("archives only independent idle sessions and keeps all tasks in the shown session", () => {
    const title = "Weekly rollup";
    const agentConfig = { compareGroupId: "weekly" };
    const tasks = [
      task("shown", { title, agentConfig, sessionId: "retained", updatedAt: NOW }),
      task("shown-companion", { title, agentConfig, sessionId: "retained", updatedAt: NOW - MIN }),
      task("other", { title, agentConfig, sessionId: "older", updatedAt: NOW - 2 * MIN }),
      task("other-companion", { title, agentConfig, sessionId: "older", updatedAt: NOW - 3 * MIN }),
      task("busy", { title, agentConfig, sessionId: "active", updatedAt: NOW - 4 * MIN }),
      task("pending-review", {
        title,
        agentConfig,
        worktreeBranch: "review",
        worktreeStatus: "active",
        updatedAt: NOW - 4 * MIN,
      }),
      task("busy-child", { parentTaskId: "busy", sessionId: "active", status: "executing" }),
      task("legacy", { title, agentConfig, updatedAt: NOW - 5 * MIN }),
    ];
    const [row] = build(tasks).groups[0].rows;
    expect(row.task.id).toBe("shown");
    expect(row.archivableTaskIds).toEqual(["other", "legacy"]);
  });

  it("keeps same-title branches and unrelated sessions separate while grouping explicit comparisons", () => {
    const title = "Fix CSV";
    const tasks = [
      task("a", { title, worktreeBranch: "fix/set" }),
      task("b", { title, worktreeBranch: "fix/filter", sidebarAgentLabel: "Codex" }),
      task("c", { title }),
      task("d", { title }),
      task("first", {
        title,
        worktreeBranch: "compare/set",
        agentConfig: { compareGroupId: "csv", compareVariant: 1 },
      }),
      task("second", {
        title: "Another name",
        worktreeBranch: "compare/filter",
        agentConfig: { compareGroupId: "csv", compareVariant: 2 },
      }),
    ];
    const rows = build(tasks).groups[0].rows;
    expect(rows).toHaveLength(5);
    expect(rows.find(({ isComparison }) => isComparison)?.runs).toHaveLength(2);
    expect(rows.every((row) => row.archivableTaskIds.length === 0)).toBe(true);
    expect(build(tasks, { query: "compare/filter" }).groups[0].rows[0].task.id).toBe("second");
    expect(build(tasks, { query: "codex" }).groups[0].rows[0].task.id).toBe("b");
  });

  it("finds a failed variant even after its sibling finished, without counting past attempts as active variants", () => {
    const tasks = [
      task("passed", {
        terminalStatus: "ok",
        updatedAt: NOW,
        agentConfig: { compareGroupId: "orders", compareVariant: 1 },
      }),
      task("failed", {
        status: "failed",
        updatedAt: NOW - MIN,
        agentConfig: { compareGroupId: "orders", compareVariant: 2 },
      }),
      task("previous", {
        status: "cancelled",
        updatedAt: NOW - 2 * MIN,
        agentConfig: { compareGroupId: "orders", compareVariant: 1 },
      }),
    ];
    const all = build(tasks);
    expect(all.counts).toMatchObject({ all: 1, failed: 1, done: 1, cancelled: 0 });
    expect(all.groups[0].rows[0].task.id).toBe("failed");
    expect(all.groups[0].rows[0].variantCount).toBe(2);
    const done = build(tasks, { status: "done" });
    expect(done.groups[0].rows[0].task.id).toBe("passed");
    expect(done.groups[0].rows[0].runs).toHaveLength(3);
    expect(build(tasks, { status: "failed" }).groups[0].rows[0].task.id).toBe("failed");
    expect(build(tasks, { query: "Session passed" }).counts.failed).toBe(0);
    const pending = task("waiting", {
      status: "paused",
      terminalStatus: "needs_user_action",
      agentConfig: { compareGroupId: "orders", compareVariant: 1 },
    });
    const waiting = build([...tasks, pending]);
    expect(waiting.groups[0].rows[0].task.id).toBe("waiting");
    expect(waiting.counts).toMatchObject({ all: 1, needs: 1, done: 1, failed: 1 });
  });

  it("brings decisions before more recent projects and snoozes only a matching question", () => {
    const tasks = [
      task("recent", { updatedAt: NOW }),
      task("waiting", { workspaceId: "tmp", status: "paused" }),
    ];
    const question = {
      id: "question:1",
      kind: "question",
      taskId: "waiting",
      title: "Which column?",
      state: "Question",
    } as AttentionItem;
    const [first] = build(tasks, {}, [question]).groups;
    expect(first.label).toBe("No project");
    expect(first.rows[0].nextAction).toBe("Answer question");
    const model = buildWorkModel({
      tasks,
      workspaces,
      context,
      attention: [question],
      filters: DEFAULT_WORK_FILTERS,
      deferred: new Map([["waiting", NOW + MIN]]),
    });
    expect(model.counts.later).toBe(1);
    expect(model.counts.needs).toBe(0);
    expect(model.groups[1].rows[0].deferredUntil).toBe(NOW + MIN);
  });

  it("keeps matching titles in different workspaces separate while project details load", () => {
    const tasks = [
      task("report", { title: "Weekly rollup", workspaceId: "proj" }),
      task("scratch", { title: "Weekly rollup", workspaceId: "tmp" }),
    ];
    const loading = buildWorkModel({
      tasks,
      workspaces: [],
      attention: [],
      context,
      filters: DEFAULT_WORK_FILTERS,
    });
    const loaded = build(tasks);
    const getRows = (model: typeof loaded) => model.groups.flatMap((group) => group.rows);
    expect(getRows(loading).map((row) => row.id)).toEqual(getRows(loaded).map((row) => row.id));
    expect(getRows(loading).map((row) => row.archivableTaskIds)).toEqual([[], []]);
  });

  it("groups by project, newest first, with sessions outside a project last", () => {
    const model = build([
      task("scratch", { workspaceId: "tmp", updatedAt: NOW }),
      task("old", { updatedAt: NOW - 60 * MIN }),
    ]);
    expect(model.groups.map((group) => group.label)).toEqual(["Acme launch", "No project"]);
  });

  it("leaves out sub-agents, side chats, agent panel turns and project run records", () => {
    const model = build([
      task("child", { parentTaskId: "root" }),
      task("side", { source: "side_chat" }),
      task("panel", { source: "managed_agent_panel" }),
      task("run", { agentConfig: { workspaceProjectRun: { projectId: "p", runId: "run" } } }),
      task("root"),
    ]);
    expect(model.groups[0].rows.map((row) => row.task.id)).toEqual(["root"]);
  });

  it("takes the next decision from the queue and marks the session as needing you", () => {
    const decision = {
      id: "approval:a1",
      kind: "approval",
      state: "Approval needed",
      title: "Delete 14 build folders",
      createdAt: NOW,
      urgent: true,
      actor: { kind: "you", name: "You" },
      origin: { kind: "you", label: "" },
      place: { kind: "local", label: "" },
      taskId: "t1",
      ref: { type: "approval", approvalId: "a1", taskId: "t1" },
    } as AttentionItem;
    const [row] = build([task("t1", { status: "executing" })], {}, [decision]).groups[0].rows;
    expect(row.status).toBe("needs");
    expect(row.statusLabel).toBe("Approval needed");
    expect(row.decision?.title).toBe("Delete 14 build folders");
  });

  it("filters by status, search, origin and owner, counting before the status filter", () => {
    const tasks = [
      task("mine", { title: "Write the memo", status: "executing" }),
      task("cron", { title: "Weekly metrics", source: "cron", assignedAgentRoleId: "role-ops" }),
    ];
    const needsOnly = build(tasks, { status: "needs" });
    expect(needsOnly.groups).toEqual([]);
    expect(needsOnly.counts.all).toBe(2);

    expect(build(tasks, { query: "memo" }).groups[0].rows.map((row) => row.task.id)).toEqual([
      "mine",
    ]);
    expect(build(tasks, { origin: "schedule" }).groups[0].rows.map((row) => row.task.id)).toEqual([
      "cron",
    ]);
    const ops = build(tasks, { actor: "Ops bot" });
    expect(ops.groups[0].rows.map((row) => row.task.id)).toEqual(["cron"]);
    expect(ops.actors).toEqual(["You", "Ops bot"]);
  });
});

describe("helpers", () => {
  it("summarizes a group and makes avatar initials", () => {
    const group = build([
      task("w", { status: "paused", terminalStatus: "needs_user_action" }),
      task("r", { status: "executing" }),
    ]).groups[0];
    expect(workGroupSummary(group)).toBe("1 needs you · 1 running");
    expect(workGroupSummary(build([task("d")]).groups[0])).toBe("1 session");
    expect(actorInitials("Ops bot")).toBe("OB");
    expect(actorInitials("You")).toBe("Y");
    expect(originFactLabel({ kind: "schedule", label: "Started by a schedule" })).toBe(
      "A schedule",
    );
    expect(originFactLabel({ kind: "background", label: "Started by Heartbeat" })).toBe(
      "Heartbeat",
    );
  });
});

describe("workFailureReason", () => {
  it("says what the error says, without the raw response around it", () => {
    expect(workFailureReason("fetch failed")).toBe("fetch failed");
    expect(
      workFailureReason(
        'Token refresh failed (401): {\n  "error": {\n    "message": "Your session has ended. Please log in again.",\n    "type": "x"',
      ),
    ).toBe("Token refresh failed (401): Your session has ended. Please log in again.");
    expect(workFailureReason('Bad request: {"code": 7}')).toBe("Bad request");
    expect(workFailureReason(undefined)).toBe("");
  });

  it("cuts a long error at a word", () => {
    const reason = workFailureReason("word ".repeat(100));
    expect(reason.length).toBeLessThanOrEqual(241);
    expect(reason.endsWith("word…")).toBe(true);
  });
});
