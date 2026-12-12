import { describe, expect, it } from "vitest";
import { stoppedRunCases } from "../../../shared/__tests__/run-outcome-cases";
import type { Task, TaskEvent } from "../../../shared/types";
import type { AttentionItem } from "../../../shared/attention";
import { getAssistantBubbleStatusLabel } from "../../components/MainContent/task-event-presentation";
import { buildHomeSessions } from "../home-sessions";
import { withAttentionOverlay } from "../sidebar-session-state";
import { deriveTaskStatusStrip } from "../task-status-projection";
import { buildWorkModel, DEFAULT_WORK_FILTERS } from "../work-view";

const task = (snapshot: Partial<Task>): Task =>
  ({
    id: "task-1",
    title: "Check scheduled report",
    workspaceId: "workspace-1",
    prompt: "Check scheduled report",
    createdAt: 100,
    updatedAt: 200,
    source: "cron",
    status: "completed",
    ...snapshot,
  }) as Task;

const staleApproval: TaskEvent = {
  id: "approval-1",
  taskId: "task-1",
  type: "approval_requested",
  schemaVersion: 2,
  timestamp: 120,
  payload: { approval: { id: "approval-1", type: "send_email" } },
};
function project(row: Task) {
  const outputSummary = {
    created: ["draft.md"],
    primaryOutputPath: "draft.md",
    outputCount: 1,
    folders: [],
  };
  const strip = deriveTaskStatusStrip({
    task: row,
    events: [staleApproval],
    planSteps: [],
    activityGroups: [],
    outcomeMetrics: [],
    outputSummary,
  });
  const work = buildWorkModel({
    tasks: [row],
    workspaces: [],
    context: { localLabel: "Here", agentNames: new Map() },
    filters: DEFAULT_WORK_FILTERS,
    attention: [{ kind: "approval", taskId: row.id, state: "Approval needed" } as AttentionItem],
  }).groups[0].rows[0];
  const home = buildHomeSessions([row], 300);
  const sidebar = withAttentionOverlay(new Map([[row.id, "Approval needed"]]))(row);
  return { strip, work, home, sidebar };
}

describe("current and restored results", () => {
  it.each(stoppedRunCases)(
    "presents $label consistently without reopening an approval",
    ({ snapshot, kind, label }) => {
      const row = task(snapshot);
      const { strip, work, home, sidebar } = project(row);
      expect(strip.primaryLabel).toBe(label);
      expect(strip.tone === "success").toBe(kind === "verified");
      expect(strip.blockingEventId).toBeUndefined();
      expect(strip.outputs?.created).toEqual(["draft.md"]);
      expect(work.statusLabel).toBe(label);
      expect(work.status === "done").toBe(kind === "verified");
      expect(work.decision).toBeUndefined();
      expect(sidebar?.label).not.toBe("Approval needed");
      expect(home.handled).toHaveLength(kind === "verified" ? 1 : 0);
      const needsInspection =
        "outcomeReason" in snapshot &&
        ["tool_outcome_unknown", "ledger_unavailable"].includes(snapshot.outcomeReason);
      expect(home.needsYou).toHaveLength(kind === "interrupted" || needsInspection ? 1 : 0);
      if (needsInspection) expect(sidebar?.label).toBe("Check result");
      expect(getAssistantBubbleStatusLabel(row)).toBe(kind === "verified" ? "" : label);
      expect(project(JSON.parse(JSON.stringify(row)))).toEqual(project(row));
      if (kind === "needs_action") expect(strip.phaseLabel).toContain("took effect");
    },
  );
  it.each(["tool_outcome_unknown", "ledger_unavailable", "cancelling"])(
    "keeps stale requests closed while %s",
    (outcomeReason) => {
      const { work, strip, home, sidebar } = project(
        task({ status: "paused", terminalStatus: "awaiting_approval", outcomeReason }),
      );
      const stopping = outcomeReason === "cancelling";
      expect(strip.primaryLabel).toBe(stopping ? "Stopping" : "Needs attention");
      expect(strip.blockingEventId).toBeUndefined();
      expect(work.statusLabel).toBe(strip.primaryLabel);
      expect(work.decision).toBeUndefined();
      expect(home.handled).toHaveLength(0);
      expect(home.needsYou).toHaveLength(stopping ? 0 : 1);
      expect(sidebar?.label).toBe(stopping ? "Stopping" : "Check result");
    },
  );

  it("keeps live approval waits distinct from automatic verification", () => {
    const waiting = project(task({ status: "blocked", terminalStatus: "awaiting_approval" }));
    expect(waiting.strip.state).toBe("waiting_for_approval");
    expect(waiting.work.decision?.kind).toBe("approval");
    expect(waiting.home.needsYou).toHaveLength(1);
    const automatic = project(task({ status: "blocked", terminalStatus: "awaiting_verification" }));
    expect(automatic.strip.primaryLabel).toBe("Verifying");
    expect(automatic.work.statusLabel).toBe("Verifying");
    expect(automatic.work.decision).toBeUndefined();
    expect(automatic.home.needsYou).toHaveLength(0);
    expect(automatic.home.handled).toHaveLength(0);
    expect(automatic.sidebar?.category).toBe("running");
  });
});
