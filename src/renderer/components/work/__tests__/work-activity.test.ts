import { describe, expect, it } from "vitest";
import type { Task, TaskEvent } from "../../../../shared/types";
import { workActivity } from "../work-activity";

const task = { id: "task", runId: "current", status: "completed" } as Task;
function event(type: string, payload: Record<string, unknown> = {}): TaskEvent {
  return { id: type, taskId: task.id, timestamp: 100, type, payload } as TaskEvent;
}

describe("Work history", () => {
  it("uses only the selected run and turn, with the most recent named activity first", () => {
    const result = workActivity(task, [
      event("file_created", { path: "old.md" }),
      event("task_resumed", { newRunStarted: true, runId: "current" }),
      event("file_created", { path: "last-turn.md" }),
      event("user_message", { message: "new turn" }),
      event("file_created", { path: "foreign.md", taskRunId: "other" }),
      { ...event("file_modified", { path: "another.md" }), taskId: "another" },
      event("file_created", { path: "orders.csv" }),
      event("file_modified", { path: "orders.csv" }),
      event("file_modified", { path: "summary.md" }),
      event("tool_result", { tool: "run_command", result: { stdout: "private input" } }),
      event("verification_passed"),
      event("assistant_message", { message: "private message" }),
      event("task_completed", { resultSummary: "Done" }),
    ]);
    expect(result.paths).toEqual(["orders.csv", "summary.md"]);
    expect(result.steps[0].label).toBe("Verification passed");
    expect(result.steps.filter((step) => step.label === "Saved orders.csv")).toHaveLength(1);
    expect(JSON.stringify(result.steps)).not.toContain("private");
  });

  it("does not list a reverted path until there is another write", () => {
    const written = event("file_modified", { path: "old.md" });
    const undone = event("turn_changes_undone", { files: ["old.md"] });
    expect(workActivity(task, [written, undone]).paths).toEqual([]);
    expect(workActivity(task, [written, undone, written]).paths).toEqual(["old.md"]);
  });
});
