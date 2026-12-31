import { describe, expect, it, vi } from "vitest";
import type { Task } from "../../../shared/types";
import { AgentDaemon } from "../daemon";

function startFollowUp() {
  let task = {
    id: "session",
    runId: "run",
    runRevision: 7,
    workspaceId: "project",
    status: "completed",
    worktreeStatus: "committing",
    worktreeBranch: "review/orders",
    worktreePath: "/sample/orders",
  } as Task;
  let finish!: (ok: boolean) => void;
  const save = new Promise<boolean>((resolve) => {
    finish = resolve;
  });
  const admissionGuard = vi.fn(() => {
    throw new Error("caller withdrew");
  });
  const host = {
    taskRepo: { findById: () => task },
    checkoutSaves: new Map([[task.id, save]]),
  } as unknown as AgentDaemon;
  const result = AgentDaemon.prototype.sendMessage.call(
    host,
    task.id,
    "Check the output",
    undefined,
    undefined,
    { admissionGuard },
  );
  expect(admissionGuard).not.toHaveBeenCalled();
  return {
    result,
    admissionGuard,
    settle(change: Partial<Task>, ok = true) {
      task = { ...task, worktreeStatus: "active", ...change };
      finish(ok);
    },
  };
}

describe("sending during the completed turn's checkout save", () => {
  it("rechecks the caller before any further dispatch", async () => {
    const { settle, admissionGuard, result } = startFollowUp();
    settle({});
    await expect(result).rejects.toThrow("caller withdrew");
    expect(admissionGuard).toHaveBeenCalledTimes(1);
  });
  it("preserves the draft on a failed commit", async () => {
    const { settle, admissionGuard, result } = startFollowUp();
    settle({}, false);
    await expect(result).rejects.toThrow(/could not be saved/);
    expect(admissionGuard).not.toHaveBeenCalled();
  });
  it.each([
    { runId: "another" },
    { runRevision: 8 },
    { worktreePath: "/different" },
    { worktreeBranch: "main" },
    { worktreeStatus: "merged" },
    { workspaceId: "other" },
  ] satisfies Partial<Task>[])("refuses a changed owner %#", async (change) => {
    const { settle, admissionGuard, result } = startFollowUp();
    settle(change);
    await expect(result).rejects.toThrow(/changed while saving/);
    expect(admissionGuard).not.toHaveBeenCalled();
  });
});
