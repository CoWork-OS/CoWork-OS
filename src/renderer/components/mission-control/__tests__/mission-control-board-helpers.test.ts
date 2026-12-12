import { stoppedRunCases } from "../../../../shared/__tests__/run-outcome-cases";
import { describe, expect, it } from "vitest";

import {
  formatTaskEstimate,
  getTaskDueInfo,
  getTaskPriorityMeta,
  isTaskStaleForUi,
  resolveMissionColumnForTask,
  resolveTaskAttentionReason,
  resolveTaskDueInfo,
} from "../useMissionControlData";

describe("Mission Control board helpers", () => {
  it.each(stoppedRunCases)(
    "routes $label from the durable result even when a board column is stale",
    ({ snapshot, kind }) => {
      const task = { ...snapshot, boardColumn: "done" as const, assignedAgentRoleId: "agent-1" };
      expect(resolveMissionColumnForTask(task)).toBe(kind === "verified" ? "done" : "review");
    },
  );

  it("keeps backlog tasks split between inbox and assigned", () => {
    expect(
      resolveMissionColumnForTask({
        status: "queued",
        boardColumn: "backlog",
        assignedAgentRoleId: undefined,
      }),
    ).toBe("inbox");

    expect(
      resolveMissionColumnForTask({
        status: "queued",
        boardColumn: "backlog",
        assignedAgentRoleId: "agent-1",
      }),
    ).toBe("assigned");
  });

  it("shows actively executing backlog tasks in the working lane", () => {
    expect(
      resolveMissionColumnForTask({
        status: "executing",
        boardColumn: "backlog",
        assignedAgentRoleId: undefined,
      }),
    ).toBe("in_progress");

    expect(
      resolveMissionColumnForTask({
        status: "planning",
        boardColumn: "todo",
        assignedAgentRoleId: "agent-1",
      }),
    ).toBe("in_progress");
  });

  it("formats due dates as overdue or due soon", () => {
    const now = Date.UTC(2026, 2, 30, 12, 0, 0);

    expect(getTaskDueInfo(now - 30 * 60 * 1000, now)).toMatchObject({
      tone: "overdue",
      isOverdue: true,
      label: "30m overdue",
    });

    expect(getTaskDueInfo(now + 2 * 60 * 60 * 1000, now)).toMatchObject({
      tone: "soon",
      isDueSoon: true,
      label: "Due in 2h",
    });
  });

  it("shows finished work's due date without counting it as overdue or due soon", () => {
    const now = Date.UTC(2026, 2, 30, 12, 0, 0);
    const pastDue = now - 5 * 24 * 60 * 60 * 1000;
    const dueSoon = now + 2 * 60 * 60 * 1000;

    for (const status of ["completed", "cancelled"] as const) {
      expect(resolveTaskDueInfo({ status, terminalStatus: "ok", dueDate: pastDue }, now)).toEqual({
        label: new Date(pastDue).toLocaleDateString(),
        tone: "muted",
        isOverdue: false,
        isDueSoon: false,
      });
      expect(
        resolveTaskDueInfo({ status, terminalStatus: "ok", dueDate: dueSoon }, now),
      ).toMatchObject({
        tone: "muted",
        isDueSoon: false,
      });
    }

    expect(resolveTaskDueInfo({ status: "failed", dueDate: pastDue }, now)).toMatchObject({
      tone: "overdue",
      isOverdue: true,
      label: "5d overdue",
    });
    expect(resolveTaskDueInfo({ status: "executing", dueDate: dueSoon }, now)).toMatchObject({
      tone: "soon",
      isDueSoon: true,
    });
    expect(resolveTaskDueInfo({ status: "completed" }, now)).toBeNull();
  });

  it("formats estimates and priority metadata for decision-ready cards", () => {
    expect(formatTaskEstimate(45)).toBe("45m");
    expect(formatTaskEstimate(180)).toBe("3h");
    expect(getTaskPriorityMeta(4)).toMatchObject({ label: "Urgent", shortLabel: "P4" });
  });

  it("marks long-running active work as stale but ignores closed work", () => {
    const now = Date.UTC(2026, 2, 30, 12, 0, 0);

    expect(
      isTaskStaleForUi(
        {
          status: "executing",
          createdAt: now - 8 * 60 * 60 * 1000,
          updatedAt: now - 7 * 60 * 60 * 1000,
        },
        now,
      ),
    ).toBe(true);

    expect(
      isTaskStaleForUi(
        {
          status: "completed",
          createdAt: now - 8 * 60 * 60 * 1000,
          updatedAt: now - 7 * 60 * 60 * 1000,
        },
        now,
      ),
    ).toBe(false);
  });

  describe("attention reasons", () => {
    const now = Date.UTC(2026, 2, 30, 12, 0, 0);
    const base = {
      status: "executing" as const,
      assignedAgentRoleId: "agent-1",
      createdAt: now - 60 * 60 * 1000,
      updatedAt: now - 60 * 60 * 1000,
    };

    it("never flags completed or cancelled work for an owner, due date, review or age", () => {
      for (const status of ["completed", "cancelled"] as const) {
        expect(
          resolveTaskAttentionReason(
            {
              status,
              terminalStatus: "ok",
              assignedAgentRoleId: undefined,
              boardColumn: "review",
              dueDate: now - 2 * 24 * 60 * 60 * 1000,
              createdAt: now - 30 * 24 * 60 * 60 * 1000,
              updatedAt: now - 30 * 24 * 60 * 60 * 1000,
            },
            null,
            now,
          ),
        ).toBeNull();
      }
    });

    it("routes a closed approval to review without implying a live prompt", () => {
      expect(
        resolveTaskAttentionReason(
          { ...base, status: "completed", terminalStatus: "needs_user_action" },
          null,
          now,
        ),
      ).toBe("Needs attention");
      expect(
        resolveTaskAttentionReason(
          { ...base, status: "cancelled", failureClass: "user_blocker" },
          null,
          now,
        ),
      ).toBeNull();
    });

    it("still says failed and interrupted runs need attention", () => {
      expect(
        resolveTaskAttentionReason(
          { ...base, status: "failed", assignedAgentRoleId: undefined },
          null,
          now,
        ),
      ).toBe("Run failed");
      expect(resolveTaskAttentionReason({ ...base, status: "interrupted" }, null, now)).toBe(
        "Interrupted",
      );
    });

    it("lets a pending approval or question from the queue win only on open work", () => {
      expect(resolveTaskAttentionReason(base, "Approval needed", now)).toBe("Approval needed");
      expect(
        resolveTaskAttentionReason(
          { ...base, status: "completed", terminalStatus: "ok" },
          "Approval needed",
          now,
        ),
      ).toBeNull();
      expect(
        resolveTaskAttentionReason({ ...base, status: "failed" }, "Response needed", now),
      ).toBe("Run failed");
    });

    it("flags open work without an owner, past due, in review or stale", () => {
      expect(
        resolveTaskAttentionReason(
          { ...base, status: "queued", assignedAgentRoleId: undefined },
          null,
          now,
        ),
      ).toBe("Needs owner");
      expect(
        resolveTaskAttentionReason({ ...base, dueDate: now - 30 * 60 * 1000 }, null, now),
      ).toBe("Overdue");
      expect(
        resolveTaskAttentionReason(
          { ...base, status: "pending", boardColumn: "review" },
          null,
          now,
        ),
      ).toBe("Needs review");
      expect(
        resolveTaskAttentionReason(
          { ...base, updatedAt: now - 7 * 60 * 60 * 1000, createdAt: now - 8 * 60 * 60 * 1000 },
          null,
          now,
        ),
      ).toBe("Stale");
      expect(resolveTaskAttentionReason(base, null, now)).toBeNull();
    });
  });
});
