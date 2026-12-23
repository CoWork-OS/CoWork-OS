import { describe, expect, it } from "vitest";
import { canSaveCompletedTaskAsSkill } from "../../../shared/completed-task-skill";
import { stoppedRunCases } from "../../../shared/__tests__/run-outcome-cases";
import type { Task } from "../../../shared/types";
import { taskCanBecomeRoutineFromFollowUp } from "./task-routine-intent";

describe("automating a finished task", () => {
  it.each(stoppedRunCases)("limits $kind to its supported actions", ({ snapshot, kind }) => {
    const task = { ...snapshot, completedAt: 10 } as Task;
    expect(taskCanBecomeRoutineFromFollowUp(task)).toBe(kind === "verified");
    expect(canSaveCompletedTaskAsSkill(task)).toBe(kind === "verified");
  });

  it("does not capture a conflicting completed record as a skill or routine", () => {
    const task = {
      status: "completed",
      terminalStatus: "ok",
      completedAt: 10,
      verificationVerdict: "FAIL",
    } as Task;
    expect(canSaveCompletedTaskAsSkill(task)).toBe(false);
    expect(taskCanBecomeRoutineFromFollowUp(task)).toBe(false);
  });
});
