import { afterEach, describe, expect, it, vi } from "vitest";
import type { AttentionItem } from "../../../../shared/attention";
import type { ReviewAttention } from "../../../../shared/review-attention";
import type { Task } from "../../../../shared/types";
import {
  buildWorkModel,
  DEFAULT_WORK_FILTERS,
  workReviewBatch,
  workReviewCandidates,
  workReviewDetail,
  type WorkFilters,
} from "../../../utils/work-view";
import {
  listenForNextWorkReview,
  nextReviewDestination,
  reviewDestination,
  tryNextWorkReview,
  workReviewKey,
  workReviewLocation,
  workReviewReturn,
} from "../../../utils/work-review-navigation";
import {
  indexReviews,
  mergeReviewBatch,
  nextReviewBatch,
  resumeReviewBatch,
} from "../useWorkReviews";

const now = 1_800_000_000_000;
function session(id: string, changes: Partial<Task> = {}) {
  return {
    id,
    title: "CSV fix",
    workspaceId: "app",
    prompt: "Keep one row per order",
    createdAt: now - 60_000,
    updatedAt: now,
    status: "completed",
    terminalStatus: "ok",
    worktreeBranch: `review/${id}`,
    worktreeStatus: "active",
    ...changes,
  } as Task;
}

const alerts: ReviewAttention[] = [
  {
    taskId: "set",
    kind: "changed",
    summary: "Changed after check",
    action: "Inspect branch",
    at: now,
  },
  {
    taskId: "filter",
    kind: "ready",
    summary: "Tests passed · a15d4534",
    action: "Review patch",
    at: now - 1,
  },
  {
    taskId: "review",
    kind: "opinion",
    summary: "Second opinion · 2 findings to review",
    action: "Select findings",
    at: now - 2,
  },
  {
    taskId: "note",
    kind: "release",
    summary: "Export or source changed · check withdrawn",
    action: "Inspect total",
    at: now - 3,
  },
  {
    taskId: "pr",
    kind: "remote",
    summary: "Merged · required checks unconfirmed",
    action: "Review GitHub status",
    at: now - 4,
  },
];
function model(
  tasks: Task[],
  items: ReviewAttention[] = alerts,
  filters: Partial<WorkFilters> = {},
  attention: AttentionItem[] = [],
) {
  return buildWorkModel({
    tasks,
    workspaces: [],
    attention,
    context: { localLabel: "This Mac" },
    filters: { ...DEFAULT_WORK_FILTERS, ...filters },
    reviews: indexReviews(
      tasks.map((task) => task.id),
      items,
    ),
  });
}

describe("returning to Work", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("keeps all successful scan pages, preserves blockers on refocus and never exceeds 20", () => {
    const tasks = Array.from({ length: 43 }, (_, index) =>
      session("branch-" + index, { updatedAt: now - index }),
    );
    tasks.push(tasks[7], session("hidden", { source: "side_chat" }));
    const candidates = workReviewCandidates(tasks, null, "");
    expect(candidates).toHaveLength(43);
    const first = nextReviewBatch(candidates, new Map());
    const newest = { ...alerts[0], taskId: first[0] };
    const page1 = mergeReviewBatch(new Map(), first, [newest]);
    const second = nextReviewBatch(candidates, page1);
    const page2 = mergeReviewBatch(page1, second, []);
    const third = nextReviewBatch(candidates, page2);
    expect([first.length, second.length, third.length]).toEqual([20, 20, 3]);
    expect(new Set([...first, ...second, ...third]).size).toBe(43);
    const older = { ...alerts[3], taskId: third[2] };
    const all = mergeReviewBatch(page2, third, [older, { ...older, taskId: "foreign" }]);
    expect(nextReviewBatch(candidates, all)).toEqual([]);
    expect(all.get(older.taskId)).toEqual([older]);
    expect(all.get(newest.taskId)).toEqual([newest]);
    expect(all.has("foreign")).toBe(false);
    expect(resumeReviewBatch(first, all, [third[0]]).slice(0, 3)).toEqual([
      third[0],
      newest.taskId,
      older.taskId,
    ]);
    expect(resumeReviewBatch(first, all, [])).toHaveLength(20);
    const failed = mergeReviewBatch(all, third);
    expect(nextReviewBatch(candidates, failed)).toEqual(third);
    expect(failed.get(newest.taskId)).toEqual([newest]);
  });
  it("requests at most 20 root branch owners, including selected or searched older results after merge", () => {
    const old = session("pr", {
      updatedAt: now - 1000,
      worktreeStatus: "merged",
      worktreePath: undefined,
    });
    const tasks = [
      session("no-branch", { worktreeBranch: undefined }),
      session("side", { source: "side_chat" }),
      session("temp", { agentConfig: { temporary: true } }),
      session("child", { parentTaskId: "another" }),
      ...Array.from({ length: 25 }, (_, i) => session("branch-" + i, { updatedAt: now - i })),
      old,
    ];
    const ids = (selected: string | null, query = "") =>
      workReviewBatch(tasks, selected, query).map((task) => task.id);
    const latest = ids(null);
    expect(latest).toHaveLength(20);
    expect(latest.every((id) => id.startsWith("branch-"))).toBe(true);
    expect(latest).not.toContain("pr");
    const current = model(tasks).groups[0].rows.find((row) => row.task.id === "branch-2")!;
    expect(ids(current.id)).toEqual(latest);
    expect(ids(null, "review/PR")).toContain("pr");
    expect(ids(model([old]).groups[0].rows[0].id)).toContain("pr");
  });

  it("routes each outstanding decision and the checked version to its own evidence", () => {
    const tasks = alerts.map(({ taskId }, i) =>
      session(taskId, {
        updatedAt: now - i,
        worktreeStatus: taskId === "pr" ? "merged" : "active",
      }),
    );
    const result = model(tasks);
    expect(result.counts).toMatchObject({ all: 5, needs: 4, done: 1 });
    const rows = result.groups[0].rows;
    expect(rows.map((row) => row.nextAction)).toEqual([
      "Inspect branch",
      "Select findings",
      "Inspect total",
      "Review GitHub status",
      "Review patch",
    ]);
    expect(rows.map((row) => reviewDestination(row.task, row.review!))).toEqual([
      { workspaceId: "app", taskId: "set", view: "patch" },
      { workspaceId: "app", taskId: "review", view: "opinion" },
      { workspaceId: "app", taskId: "note", view: "release" },
      { workspaceId: "app", taskId: "pr", view: "release" },
      { workspaceId: "app", taskId: "filter", view: "patch" },
    ]);
    for (const item of alerts) {
      expect(model(tasks, alerts, { query: item.summary }).groups[0].rows[0].task.id).toBe(
        item.taskId,
      );
      expect(model(tasks, alerts, { query: item.action }).groups[0].rows[0].task.id).toBe(
        item.taskId,
      );
    }
  });

  it("keeps actionable siblings visible and prevents archiving a branch with release work", () => {
    const tasks = ["filter", "set", "pr"].map((id, i) =>
      session(id, {
        agentConfig: { compareGroupId: "exports", compareVariant: i + 1 },
        updatedAt: now - i,
        worktreeStatus: id === "pr" ? "merged" : "active",
      }),
    );
    const result = model(tasks);
    expect(result.counts).toMatchObject({ all: 1, needs: 1, done: 1 });
    const [row] = result.groups[0].rows;
    expect(row.task.id).toBe("set");
    expect(row.reviews.map(({ task }) => task.id)).toEqual(["set", "filter", "pr"]);
    expect(row.archivableTaskIds).toEqual([]);
    const [verified] = model(tasks, alerts, { status: "done" }).groups[0].rows;
    expect(verified.task.id).toBe("filter");
    expect(verified.reviews).toHaveLength(1);
    expect(verified.archivableTaskIds).toEqual([]);
  });

  it("does not override a live question or a running turn with earlier evidence", () => {
    const tasks = [
      session("note", { updatedAt: now + 60_000 }),
      session("set", { status: "paused", terminalStatus: "needs_user_action" }),
      session("filter", { status: "executing", terminalStatus: undefined }),
    ];
    const question = {
      id: "q",
      taskId: "set",
      kind: "question",
      title: "Which ID?",
      state: "Question",
    } as AttentionItem;
    const [asking, review, running] = model(tasks, alerts, {}, [question]).groups[0].rows;
    expect(asking.nextAction).toBe("Answer question");
    expect(asking.review).toBeUndefined();
    expect(asking.reviews[0].item.kind).toBe("changed");
    expect(review.nextAction).toBe("Inspect total");
    expect(running.nextAction).toBe("View progress");
  });

  it("snoozes a question without snoozing a release obligation on the same task", () => {
    const until = now + 20 * 60_000;
    const review = (filters: Partial<WorkFilters> = {}) =>
      buildWorkModel({
        tasks: [session("note", { status: "paused", terminalStatus: "needs_user_action" })],
        workspaces: [],
        context: { localLabel: "This Mac" },
        attention: [
          {
            id: "q",
            taskId: "note",
            kind: "question",
            title: "Which ID?",
            state: "Question",
          } as AttentionItem,
        ],
        deferred: new Map([["note", until]]),
        reviews: indexReviews(["note"], alerts),
        filters: { ...DEFAULT_WORK_FILTERS, ...filters },
      });
    expect(review().counts).toMatchObject({ all: 1, later: 1, needs: 1 });
    expect(review().groups[0].rows[0]).toMatchObject({
      nextAction: "Inspect total",
      deferredUntil: until,
    });
    expect(review({ status: "later" }).groups[0].rows[0]).toMatchObject({
      nextAction: "Answer question",
      deferredUntil: until,
      status: "later",
    });
    expect(review({ status: "needs" }).groups[0].rows[0].nextAction).toBe("Inspect total");
  });

  it("does not offer bulk archive until the merged sibling has been checked for obligations", () => {
    const tasks = ["filter", "pr"].map((id, i) =>
      session(id, {
        agentConfig: { compareGroupId: "exports", compareVariant: i + 1 },
        updatedAt: now - i,
        worktreeStatus: "merged",
      }),
    );
    const loading = buildWorkModel({
      tasks,
      workspaces: [],
      context: { localLabel: "This Mac" },
      attention: [],
      reviews: indexReviews(["filter"], []),
      filters: DEFAULT_WORK_FILTERS,
    });
    expect(loading.groups[0].rows[0].archivableTaskIds).toEqual([]);
    expect(model(tasks, []).groups[0].rows[0].archivableTaskIds).toEqual(["pr"]);
  });

  it("rejects foreign IDs, deduplicates per kind and never lets a check mask a decision", () => {
    const rows = indexReviews(
      ["review"],
      [
        { ...alerts[1], taskId: "review" },
        ...alerts,
        { ...alerts[2], at: now - 500, summary: "Old review" },
      ],
    );
    expect([...rows.keys()]).toEqual(["review"]);
    expect(rows.get("review")?.map((item) => item.summary)).toEqual([
      "Second opinion · 2 findings to review",
      "Tests passed · a15d4534",
    ]);
  });

  it("opens each release obligation in its own section, including when both belong to one branch", () => {
    const { groups } = model(
      [session("note")],
      [
        { ...alerts[3], section: "exports" },
        { ...alerts[3], section: "limited", action: "Review request" },
        { ...alerts[4], taskId: "note", section: "remote" },
      ],
    );
    const first = nextReviewDestination(groups);
    const second = nextReviewDestination(groups, first);
    expect(first).toMatchObject({ taskId: "note", view: "release", section: "exports" });
    expect(second).toMatchObject({ taskId: "note", view: "release", section: "limited" });
    const third = nextReviewDestination(groups, second);
    expect(third).toMatchObject({ taskId: "note", view: "release", section: "remote" });
    expect(nextReviewDestination(groups, third)).toEqual(first);
    const key = workReviewLocation(groups, second)!.key;
    expect(workReviewReturn(groups, key, third)?.destination).toEqual(second);
    const refreshed = model(
      [session("note")],
      [
        { ...alerts[3], section: "exports" },
        { ...alerts[4], taskId: "note", section: "remote" },
      ],
    );
    expect(workReviewReturn(refreshed.groups, key, third)?.destination).toEqual(third);
  });

  it("opens the exact reviewer in the selected variant without changing the lead or archive scope", () => {
    const tasks = ["set", "review"].map((id, i) =>
      session(id, {
        updatedAt: now - i,
        agentConfig: { compareGroupId: "pair", compareVariant: i + 1 },
      }),
    );
    const first = { ...alerts[2], reviewId: "earlier" };
    const second = { ...alerts[2], reviewId: "latest", summary: "Check missing IDs" };
    const { groups } = model(tasks, [alerts[0], first, second, { ...first, at: now - 60 }]);
    const row = groups[0].rows[0];
    expect(row.task.id).toBe("set");
    expect(row.reviews).toHaveLength(3);
    const earlier = nextReviewDestination(groups, nextReviewDestination(groups));
    const latest = nextReviewDestination(groups, earlier);
    expect(earlier?.reviewId).toBe("earlier");
    expect(latest?.reviewId).toBe("latest");
    expect(workReviewLocation(groups, latest)).toMatchObject({
      rowId: row.id,
      key: workReviewKey(second),
    });
    const detail = workReviewDetail(row, workReviewKey(second), { localLabel: "This Mac" });
    expect(detail).toMatchObject({
      task: { id: "review" },
      review: { reviewId: "latest" },
      nextAction: "Select findings",
      archivableTaskIds: [],
    });
    expect(row.task.id).toBe("set");
    expect(workReviewDetail(row, "gone", { localLabel: "This Mac" })).toBe(row);
  });

  it("reveals folded rows and falls back to a surviving row after the last decision", () => {
    const tasks = Array.from({ length: 10 }, (_, i) =>
      session("item-" + i, { updatedAt: now - i }),
    );
    const items = tasks.map((task) => ({ ...alerts[0], taskId: task.id, at: task.updatedAt! }));
    const { groups } = model(tasks, items);
    const key = workReviewKey(items[9]);
    expect(workReviewLocation(groups, key)?.index).toBe(9);
    const checkedOnly = model(tasks, [{ ...alerts[1], taskId: tasks[9].id }]);
    expect(
      workReviewReturn(checkedOnly.groups, key, reviewDestination(tasks[9], items[9])),
    ).toBeUndefined();
  });

  it("cycles unresolved destinations once each and leaves verified-only rows to normal attention handling", () => {
    const { groups } = model(
      [session("note"), session("review"), session("filter")],
      [...alerts, { ...alerts[4], taskId: "note" }],
    );
    const first = nextReviewDestination(groups);
    const second = nextReviewDestination(groups, first);
    expect(first?.view).toBe("release");
    expect(second?.view).toBe("opinion");
    expect(nextReviewDestination(groups, second)).toEqual(first);
    expect(nextReviewDestination(model([session("filter")]).groups)).toBeUndefined();
    vi.stubGlobal("window", new EventTarget());
    expect(tryNextWorkReview()).toBe(false);
    const dismiss = listenForNextWorkReview(() => true);
    expect(tryNextWorkReview()).toBe(true);
    dismiss();
    expect(tryNextWorkReview()).toBe(false);
  });
});
