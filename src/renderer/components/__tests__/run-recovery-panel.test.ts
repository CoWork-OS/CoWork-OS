import { describe, expect, it } from "vitest";
import type { RecoveryResult } from "../../../shared/run-recovery";
import { currentRecovery } from "../RunRecoveryPanel";

const answer = (runRevision: number): RecoveryResult => ({
  taskId: "task",
  runId: "run",
  runRevision,
  pending: [],
  message: "Decision saved. No action was repeated.",
});

describe("the open list of changes", () => {
  it("stays while the session catches up with a saved decision", () => {
    expect(currentRecovery(answer(4), { runRevision: 3 })).toEqual(answer(4));
    expect(currentRecovery(answer(4), { runRevision: 4 })).toEqual(answer(4));
  });

  it("closes when something else changed the run", () => {
    expect(currentRecovery(answer(4), { runRevision: 5 })).toBeUndefined();
    expect(currentRecovery(undefined, {})).toBeUndefined();
  });
});
