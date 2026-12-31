import { describe, expect, it, vi } from "vitest";
import type { ReleaseBoard } from "../../../shared/release-review";
import { reviewAttention, releaseAlerts } from "../attention";

type Sources = Parameters<typeof reviewAttention>[1];
type Access = Parameters<typeof reviewAttention>[2];
const taskId = "csv";
const opinion = (id: string, revision = "latest", sent: number[] = []) => ({
  id,
  reviewer: { label: "Local reviewer", providerType: "local" },
  patch: { revision, paths: ["private.js"], omitted: 1 },
  result: {
    points: [
      { number: 1, text: "A private finding" },
      { number: 2, text: "Other" },
    ],
  },
  status: "done",
  createdAt: 123,
  sent,
});
const opinions = [
  opinion("first", "latest", [2]),
  opinion("second"),
  opinion("historical", "older"),
  opinion("answered", "latest", [1, 2]),
  { ...opinion("unfinished"), status: "running" },
];
function fixture(state = "unchecked", checked?: string, reviews = opinions) {
  const check = { taskId, revision: checked, kind: "command", checkedAt: 55, head: "abcd1234" };
  const inspectCandidate = vi.fn(async () => ({ candidate: { revision: "latest", state } }));
  const list = vi.fn(async () => reviews);
  const authorize = vi.fn(async () => {});
  const tasks = vi.fn(() => ({ id: taskId, worktreeBranch: "review", worktreeStatus: "active" }));
  const sources = {
    host: {
      getTask: tasks,
      getSecondOpinions: () => ({ hasPatchReviews: () => reviews.length > 0, list }),
      getWorktreeManager: () => ({ getWorktreeInfo: async () => ({ taskId }), inspectCandidate }),
    },
    events: {
      findByTaskIdAndTypes: async () => (checked ? [{ payload: { worktreeCheck: check } }] : []),
    },
  } as unknown as Sources;
  const run = () =>
    reviewAttention(
      [taskId, taskId],
      sources,
      { authorize } as unknown as Access,
      () => false,
      vi.fn(),
    );
  return { run, inspectCandidate, list, authorize, tasks };
}

describe("branch attention for Work", () => {
  it.each([
    ["unchecked", undefined, undefined],
    ["failed", "latest", "changed"],
    ["unchecked", "older", "changed"],
    ["passed", "latest", "ready"],
  ] as const)(
    "keeps every current unanswered review when %s (%s)",
    async (state, checked, kind) => {
      const { run, inspectCandidate, list, authorize } = fixture(state, checked);
      const items = await run();
      expect(authorize).toHaveBeenCalledExactlyOnceWith(taskId, "manage");
      expect(inspectCandidate).toHaveBeenCalledOnce();
      expect(list).toHaveBeenCalledExactlyOnceWith(taskId, "latest");
      const pending = items.filter((item) => item.kind === "opinion");
      expect(pending.map((item) => item.reviewId)).toEqual(["first", "second"]);
      expect(pending[0].summary).toContain("1 finding to review");
      expect(pending[1].summary).toContain("2 findings to review");
      expect(JSON.stringify(items)).not.toMatch(/private|historical|answered|unfinished/i);
      expect(items.filter((item) => item.kind !== "opinion").map((item) => item.kind)).toEqual(
        kind ? [kind] : [],
      );
    },
  );

  it("avoids Git and transcript reads on untouched sessions, and hides inaccessible tasks", async () => {
    const untouched = fixture("unchecked", undefined, []);
    expect(await untouched.run()).toEqual([]);
    expect(untouched.list).not.toHaveBeenCalled();
    expect(untouched.inspectCandidate).not.toHaveBeenCalled();
    const denied = fixture();
    denied.authorize.mockRejectedValueOnce(new Error("No access"));
    expect(await denied.run()).toEqual([]);
    expect(denied.tasks).not.toHaveBeenCalled();
  });

  it("retains a changed export and an open reviewer request even though both are release actions", () => {
    const board = {
      taskId,
      comparison: { passed: true },
      comparisonCurrent: false,
      history: [{ at: 4 }],
      draft: { criteria: { remote: "local" } },
      invitations: [{ reply: { text: "Private request" } }],
    } as unknown as ReleaseBoard;
    const rows = releaseAlerts(board);
    expect(rows.map((item) => [item.kind, item.section])).toEqual([
      ["release", "exports"],
      ["release", "limited"],
    ]);
    expect(JSON.stringify(rows)).not.toContain("Private request");
    board.invitations[0].revoked = true;
    expect(releaseAlerts(board).map((item) => item.section)).toEqual(["exports"]);
  });
});
