import { describe, expect, it } from "vitest";
import { stoppedRunCases } from "../../../shared/__tests__/run-outcome-cases";
import { classifyRunOutcome } from "../../../shared/run-outcome";
import type { Task, TaskEvent } from "../../../shared/types";
import { deriveReplayTaskSnapshot } from "../task-replay-state";
import {
  changesTaskCheckout,
  checkoutMergedOnGitHub,
  projectTaskCheckout,
  projectTaskRunEvent,
} from "../task-run-update";
import { mergeSidebarInitialPageWithSelectedTask } from "../sidebar-task-summaries";

const active = {
  id: "task",
  runId: "r1",
  runRevision: 2,
  status: "executing",
  updatedAt: 10,
  createdAt: 1,
  prompt: "Write a report",
} as Task;

function event(
  type: TaskEvent["type"],
  payload: Record<string, unknown>,
  timestamp = 20,
): TaskEvent {
  return { id: type, taskId: active.id, schemaVersion: 2, type, timestamp, payload };
}

it("tells a checkout closed by a merge on GitHub from one merged here", () => {
  expect(checkoutMergedOnGitHub([])).toBe(false);
  expect(checkoutMergedOnGitHub([event("worktree_merged", { sha: "a" })])).toBe(false);
  const closed = event("worktree_cleaned", { pullRequest: 42 });
  expect(checkoutMergedOnGitHub([closed, event("assistant_message", {})])).toBe(true);
  expect(checkoutMergedOnGitHub([closed, event("worktree_merged", { pullRequest: 42 })])).toBe(
    true,
  );
});

describe("checkout updates after task completion", () => {
  const done: Task = {
    ...active,
    workspaceId: "w",
    status: "completed",
    worktreeStatus: "committing",
  };
  const saved: Task = {
    ...active,
    workspaceId: "w",
    worktreePath: "/branch",
    worktreeBranch: "fix",
    worktreeStatus: "active",
  };
  it("refreshes checkout metadata independently of the run and its messages", () => {
    expect(changesTaskCheckout(event("worktree_committed", {}))).toBe(true);
    expect(changesTaskCheckout(event("worktree_ready", {}))).toBe(true);
    expect(changesTaskCheckout(event("assistant_message", {}))).toBe(false);
    const updated = projectTaskCheckout(done, saved);
    expect(updated).toEqual({
      ...done,
      worktreeStatus: "active",
      worktreePath: "/branch",
      worktreeBranch: "fix",
    });
    expect(projectTaskCheckout(updated, saved)).toBe(updated);
    expect(
      projectTaskCheckout(updated, { ...saved, worktreeStatus: "cleaned" }).worktreeStatus,
    ).toBe("cleaned");
  });
  it("ignores another session, workspace or prior run", () => {
    for (const other of [
      { id: "other" },
      { workspaceId: "x" },
      { runRevision: 1 },
      { runId: "other" },
    ]) {
      expect(projectTaskCheckout(done, { ...saved, ...other })).toBe(done);
    }
  });
});

describe("task run updates", () => {
  it.each(stoppedRunCases)(
    "agrees with persisted $label on a live update and timeline replay",
    ({ snapshot, kind }) => {
      const update = event("task_status", {
        ...snapshot,
        runId: "r1",
        runRevision: 3,
        resultSummary: "Saved draft",
      });
      const updated = projectTaskRunEvent(active, update);
      expect(updated).toMatchObject({
        ...snapshot,
        runId: "r1",
        runRevision: 3,
        resultSummary: "Saved draft",
      });
      const replay = deriveReplayTaskSnapshot(updated, [update])!;
      expect(classifyRunOutcome(replay).kind).toBe(kind);
      expect(classifyRunOutcome(updated)).toEqual(classifyRunOutcome(replay));
    },
  );

  it("applies a verification retry, ignores stray progress and accepts only the newer result", () => {
    const failed = {
      ...active,
      status: "failed",
      terminalStatus: "failed",
      failureClass: "required_verification",
      outcomeReason: "verification_unavailable",
      verificationVerdict: "FAIL",
      error: "Old error",
      completedAt: 10,
    } as Task;
    const verifying = projectTaskRunEvent(
      failed,
      event("task_status", {
        status: "blocked",
        terminalStatus: "awaiting_verification",
        runId: "r1",
        runRevision: 3,
      }),
    );
    expect(classifyRunOutcome(verifying).label).toBe("Verifying");
    expect(
      projectTaskRunEvent(verifying, event("tool_result", { status: "completed", runId: "tool" })),
    ).toBe(verifying);
    const verified = projectTaskRunEvent(
      verifying,
      event("task_completed", {
        terminalStatus: "ok",
        verificationVerdict: "PASS",
        runId: "r1",
        runRevision: 4,
      }),
    );
    expect(classifyRunOutcome(verified).successful).toBe(true);
    expect(verified.error).toBeUndefined();
    expect(verified.outcomeReason).toBeUndefined();
    expect(
      projectTaskRunEvent(verified, event("task_status", { ...failed, runRevision: 2 }, 100)),
    ).toBe(verified);
  });

  it("rejects older events and an in-flight sidebar page after resuming", () => {
    const closed = projectTaskRunEvent(
      active,
      event("task_status", {
        runRevision: 3,
        runId: "r1",
        status: "completed",
        terminalStatus: "awaiting_approval",
        outcomeReason: "denied",
        resultSummary: "An earlier answer",
      }),
    );
    expect(projectTaskRunEvent(closed, event("approval_requested", {}))).toBe(closed);
    const resumed = projectTaskRunEvent(
      closed,
      event(
        "task_resumed",
        {
          runRevision: 4,
          runId: "r2",
          newRunStarted: true,
        },
        30,
      ),
    );
    expect(resumed.status).toBe("executing");
    expect(resumed.terminalStatus).toBeUndefined();
    expect(resumed.outcomeReason).toBeUndefined();
    expect(resumed.resultSummary).toBeUndefined();
    expect(
      projectTaskRunEvent(
        resumed,
        event("task_completed", { runId: "r1", runRevision: 3, terminalStatus: "ok" }, 80),
      ),
    ).toBe(resumed);
    expect(
      projectTaskRunEvent(resumed, event("task_completed", { terminalStatus: "ok" }, 24)),
    ).toBe(resumed);
    expect(mergeSidebarInitialPageWithSelectedTask([resumed], [closed], active.id)[0]).toBe(
      resumed,
    );
  });

  it("does not copy later verification or output into a prior turn", () => {
    const latest = {
      ...active,
      status: "completed",
      terminalStatus: "ok",
      runId: "r2",
      runRevision: 5,
      resultSummary: "Later work",
      verificationVerdict: "PASS",
      completedAt: 55,
    } as Task;
    const old = event("task_completed", {
      runId: "r1",
      runRevision: 3,
      terminalStatus: "partial_success",
    });
    const snapshot = deriveReplayTaskSnapshot(latest, [old])!;
    expect(classifyRunOutcome(snapshot).kind).toBe("partial");
    expect(snapshot.verificationVerdict).toBeUndefined();
    expect(snapshot.resultSummary).toBeUndefined();
    expect(snapshot.runId).toBe("r1");
    const resume = event("task_resumed", { runId: "r2", runRevision: 4, newRunStarted: true }, 40);
    expect(deriveReplayTaskSnapshot(latest, [old, resume, old])?.status).toBe("executing");
  });
});
