import type { Task } from "../../shared/types";

export type RunFence = Pick<Task, "id" | "status" | "terminalStatus" | "runId" | "runRevision">;

export function sameRunState(current: RunFence | undefined, expected: RunFence): boolean {
  return (
    !!current &&
    current.id === expected.id &&
    (current.runId ?? current.id) === (expected.runId ?? expected.id) &&
    (current.runRevision ?? 0) === (expected.runRevision ?? 0) &&
    current.status === expected.status &&
    current.terminalStatus === expected.terminalStatus
  );
}
