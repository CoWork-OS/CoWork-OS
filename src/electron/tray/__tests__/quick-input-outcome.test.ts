import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { stoppedRunCases } from "../../../shared/__tests__/run-outcome-cases";
import { TrayManager } from "../TrayManager";

function quickTask(snapshot: Record<string, unknown>) {
  const agentDaemon = Object.assign(new EventEmitter(), {
    getTask: () => ({ id: "task", runId: "current", runRevision: 4, ...snapshot }),
  });
  const updateResponse = vi.fn();
  const tray = Object.assign(Object.create(TrayManager.prototype), {
    agentDaemon,
    quickTaskAccumulatedResponse: "Saved <draft>",
    currentQuickTaskId: "task",
    quickInputWindow: { getCurrentQuestion: () => "Show result", updateResponse },
  });
  tray.setupTaskEventListener();
  return { agentDaemon, updateResponse };
}

describe("quick input result", () => {
  it.each(stoppedRunCases)("retains $label with a safe preview", ({ snapshot, kind, label }) => {
    const { agentDaemon, updateResponse } = quickTask(snapshot);
    agentDaemon.emit("task_completed", { taskId: "task", runId: "old", runRevision: 2 });
    expect(updateResponse).not.toHaveBeenCalled();
    agentDaemon.emit("task_status", { taskId: "task", runId: "current", runRevision: 4 });
    agentDaemon.emit("task_completed", { taskId: "task", runId: "current", runRevision: 4 });
    expect(updateResponse).toHaveBeenCalledOnce();
    const [content, finished] = updateResponse.mock.calls[0];
    expect(finished).toBe(true);
    expect(content).toContain("&lt;draft&gt;");
    if (kind !== "verified") expect(content).toContain(label);
  });

  it("does not finalize a tool error or an automatic verification wait", () => {
    const { agentDaemon, updateResponse } = quickTask({
      status: "blocked",
      terminalStatus: "awaiting_verification",
    });
    agentDaemon.emit("error", { taskId: "task", message: "Recoverable" });
    agentDaemon.emit("task_status", { taskId: "task", runId: "current", runRevision: 4 });
    expect(updateResponse).not.toHaveBeenCalled();
  });
});
