import { describe, expect, it } from "vitest";
import type { Task, TaskEvent } from "../../../shared/types";
import {
  getFollowUpHold,
  hasArtifactFollowUpSettled,
  isTaskActivelyWorking,
} from "../task-working-state";

describe("follow-ups at a run boundary", () => {
  it("allows explicit sends during a save and keeps holds for checks and closed branches", () => {
    const saving = { status: "completed", worktreeStatus: "committing" } as const;
    expect(getFollowUpHold(saving)).toBeNull();
    expect(getFollowUpHold({ ...saving, outcomeReason: "worktree_check_pending" })).toMatch(
      /check/,
    );
    expect(getFollowUpHold({ ...saving, worktreeStatus: "merged" })).toMatch(/closed/);
    expect(getFollowUpHold({ ...saving, status: "interrupted" })).toMatch(/Resume/);
  });
  it("offers recovery instead of stopping or steering an interrupted turn", () => {
    const interrupted = { id: "run", status: "interrupted" } as Task;
    expect(isTaskActivelyWorking(interrupted, [], false)).toBe(false);
    expect(getFollowUpHold(interrupted)).toMatch(/Resume or discard/);
    expect(getFollowUpHold({ ...interrupted, outcomeReason: "tool_outcome_unknown" })).toMatch(
      /Review/,
    );
  });
  it("keeps the composer available for normal pauses, stopped tasks and live steering", () => {
    expect(getFollowUpHold({ status: "paused" })).toBeNull();
    expect(getFollowUpHold({ status: "cancelled" })).toBeNull();
    expect(getFollowUpHold({ status: "executing" })).toBeNull();
    expect(getFollowUpHold({ status: "completed", terminalStatus: "ok" })).toBeNull();
  });
  it("explains the next step when the host cannot accept another turn", () => {
    expect(getFollowUpHold({ status: "blocked", terminalStatus: "awaiting_verification" })).toMatch(
      /verification/,
    );
    expect(getFollowUpHold({ status: "cancelled", outcomeReason: "ledger_unavailable" })).toMatch(
      /Review/,
    );
    expect(getFollowUpHold({ status: "executing", outcomeReason: "cancelling" })).toMatch(/stop/);
  });
  it("clears fullscreen optimism on a pause, terminal signal, error or question in this turn", () => {
    for (const type of [
      "task_paused",
      "task_cancelled",
      "task_interrupted",
      "task_completed",
      "follow_up_completed",
      "follow_up_failed",
      "approval_requested",
      "input_request_created",
      "task_failed",
      "llm_error",
      "step_timeout",
      "error",
    ]) {
      const row = { taskId: "run", type, timestamp: 200, payload: {} } as TaskEvent;
      expect(hasArtifactFollowUpSettled([row], "run", 200)).toBe(true);
      expect(hasArtifactFollowUpSettled([row], "run", 201)).toBe(false);
      expect(hasArtifactFollowUpSettled([row], "other", 200)).toBe(false);
    }
  });
  it("distinguishes a live status update from a stopped fullscreen turn", () => {
    const status = (status: string) =>
      ({
        type: "task_status",
        taskId: "run",
        timestamp: 200,
        payload: { status },
      }) as TaskEvent;
    expect(hasArtifactFollowUpSettled([status("executing")], "run", 200)).toBe(false);
    expect(hasArtifactFollowUpSettled([status("interrupted")], "run", 200)).toBe(true);
  });
});
