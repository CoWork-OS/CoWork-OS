import { describe, expect, it } from "vitest";

import type { TaskEvent } from "../types";
import {
  extractTimelineEvidenceRefs,
  formatTimelineActivityLabel,
  inferTimelineStageForLegacyType,
  inferTimelineSubStageLabel,
  isToolBatchLabel,
  normalizeTaskEventToTimelineV2,
  projectTimelineEventToLegacy,
} from "../timeline-v2";
import { AGENT_DISPATCH_STEP_DESCRIPTION } from "../generated-plan-steps";

describe("timeline v2 helpers", () => {
  it("formats internal activity labels for user-facing progress", () => {
    expect(formatTimelineActivityLabel("DISCOVER")).toBe("Discovering");
    expect(formatTimelineActivityLabel("BUILD")).toBe("Building");
    expect(formatTimelineActivityLabel("FIX")).toBe("Fixing issues");
    expect(formatTimelineActivityLabel("Inspect repository")).toBe("Inspecting repository");
    expect(formatTimelineActivityLabel("Working on: BUILD")).toBe("Building");
  });

  it("names a step the executor wrote by its short label", () => {
    expect(formatTimelineActivityLabel(AGENT_DISPATCH_STEP_DESCRIPTION)).toBe(
      "Hand the separate parts to sub-agents",
    );
  });

  it("keeps stage identifiers out of completed and running status labels", () => {
    expect(formatTimelineActivityLabel("Starting DELIVER")).toBe("Preparing final response");
    expect(formatTimelineActivityLabel("Completed DELIVER")).toBe("Response ready");
    expect(formatTimelineActivityLabel("Completed VERIFY")).toBe("Checks complete");
    expect(formatTimelineActivityLabel("Completed BUILD")).toBe("Work complete");
    expect(formatTimelineActivityLabel("Completed the shopping spreadsheet")).toBe(
      "Completed the shopping spreadsheet",
    );
  });

  it("renders model-authored markdown emphasis as plain header text", () => {
    expect(formatTimelineActivityLabel("**Collect the required details**")).toBe(
      "Collect the required details",
    );
    expect(formatTimelineActivityLabel("Run `npm run build`")).toBe("Running npm run build");
    expect(formatTimelineActivityLabel("Update snake_case_name")).toBe("Updating snake_case_name");
  });

  it("collapses a duplicated progressive verb prefix", () => {
    expect(formatTimelineActivityLabel("Starting Adjusting the plan")).toBe("Adjusting the plan");
    expect(formatTimelineActivityLabel("Starting the work")).toBe("Starting the work");
  });

  it("normalizes legacy step events into timeline step lifecycle events", () => {
    const normalized = normalizeTaskEventToTimelineV2({
      taskId: "task-1",
      type: "step_completed",
      payload: {
        step: { id: "step-1", description: "Run verification" },
      },
      timestamp: 1_700_000_000_000,
      eventId: "event-1",
      seq: 12,
    });

    expect(normalized.type).toBe("timeline_step_finished");
    expect(normalized.schemaVersion).toBe(2);
    expect(normalized.status).toBe("completed");
    expect(normalized.stepId).toBe("step-1");
    expect(normalized.legacyType).toBe("step_completed");
  });

  it("projects timeline events back to legacy shape for compatibility consumers", () => {
    const projected = projectTimelineEventToLegacy({
      id: "event-2",
      taskId: "task-2",
      timestamp: 1_700_000_000_100,
      type: "timeline_step_finished",
      payload: {
        legacyType: "task_completed",
        message: "Task completed successfully",
      },
      schemaVersion: 2,
      eventId: "event-2",
      seq: 22,
      ts: 1_700_000_000_100,
      status: "completed",
      stepId: "step:deliver",
      actor: "system",
    } as TaskEvent);

    expect(projected.type).toBe("task_completed");
    expect(projected.payload.message).toBe("Task completed successfully");
  });

  it("promotes legacy tool_error payload.error into timeline_error payload.message", () => {
    const normalized = normalizeTaskEventToTimelineV2({
      taskId: "task-tool-error",
      type: "tool_error",
      payload: {
        tool: "click",
        error: "ModuleNotFoundError: No module named 'Quartz'",
      },
      timestamp: 1_700_000_000_150,
      eventId: "event-tool-error",
      seq: 23,
    });

    expect(normalized.type).toBe("timeline_error");
    expect(normalized.status).toBe("failed");
    expect(normalized.legacyType).toBe("tool_error");
    expect(normalized.payload.message).toBe("ModuleNotFoundError: No module named 'Quartz'");
  });

  it("maps key legacy lifecycle events to timeline stages", () => {
    expect(inferTimelineStageForLegacyType("task_created")).toBe("DISCOVER");
    expect(inferTimelineStageForLegacyType("tool_call")).toBe("BUILD");
    expect(inferTimelineStageForLegacyType("verification_passed")).toBe("VERIFY");
    expect(inferTimelineStageForLegacyType("task_list_created")).toBe("BUILD");
    expect(inferTimelineStageForLegacyType("task_list_updated")).toBe("BUILD");
    expect(inferTimelineStageForLegacyType("task_list_verification_nudged")).toBe("VERIFY");
    expect(inferTimelineStageForLegacyType("step_failed")).toBe("FIX");
    expect(inferTimelineStageForLegacyType("verification_mode_selected")).toBe("FIX");
    expect(inferTimelineStageForLegacyType("verification_preflight_policy_applied")).toBe("FIX");
    expect(inferTimelineStageForLegacyType("verification_text_checklist_evaluated")).toBe("FIX");
    expect(inferTimelineStageForLegacyType("workspace_path_alias_normalized")).toBe("FIX");
    expect(inferTimelineStageForLegacyType("workspace_path_alias_recovery_attempted")).toBe("FIX");
    expect(inferTimelineStageForLegacyType("workspace_path_alias_recovery_failed")).toBe("FIX");
    expect(inferTimelineStageForLegacyType("task_path_root_pinned")).toBe("FIX");
    expect(inferTimelineStageForLegacyType("task_path_rewrite_applied")).toBe("FIX");
    expect(inferTimelineStageForLegacyType("task_path_recovery_attempted")).toBe("FIX");
    expect(inferTimelineStageForLegacyType("task_path_recovery_failed")).toBe("FIX");
    expect(inferTimelineStageForLegacyType("tool_disable_suppressed_recoverable_path_drift")).toBe(
      "FIX",
    );
    expect(inferTimelineStageForLegacyType("mutation_checkpoint_retry_applied")).toBe("FIX");
    expect(inferTimelineStageForLegacyType("tool_protocol_violation")).toBe("FIX");
    expect(inferTimelineStageForLegacyType("turn_window_soft_exhausted")).toBe("FIX");
    expect(inferTimelineStageForLegacyType("safety_stop_triggered")).toBe("FIX");
    expect(inferTimelineStageForLegacyType("turn_policy_selected")).toBeUndefined();
    expect(inferTimelineStageForLegacyType("task_completed")).toBe("DELIVER");
  });

  it("returns sub-stage labels for BUILD-stage file events", () => {
    expect(inferTimelineSubStageLabel("file_created")).toBe("Creating file");
    expect(inferTimelineSubStageLabel("file_modified")).toBe("Modifying file");
    expect(inferTimelineSubStageLabel("file_deleted")).toBe("Deleting file");
  });

  it("returns sub-stage labels for FIX-stage events", () => {
    expect(inferTimelineSubStageLabel("workspace_path_alias_normalized")).toBe(
      "Preparing workspace",
    );
    expect(inferTimelineSubStageLabel("task_path_root_pinned")).toBe("Preparing workspace");
    expect(inferTimelineSubStageLabel("task_list_created")).toBe("Updating checklist");
    expect(inferTimelineSubStageLabel("task_list_verification_nudged")).toBe(
      "Preparing verification",
    );
    expect(inferTimelineSubStageLabel("verification_preflight_policy_applied")).toBe(
      "Preparing verification",
    );
    expect(inferTimelineSubStageLabel("step_failed")).toBe("Applying fixes");
    expect(inferTimelineSubStageLabel("retry_started")).toBe("Retrying");
    expect(inferTimelineSubStageLabel("context_compaction_started")).toBe(
      "Context automatically compacting",
    );
    expect(inferTimelineSubStageLabel("verification_failed")).toBe("Verifying results");
    expect(inferTimelineSubStageLabel("plan_contract_conflict")).toBe("Adjusting approach");
    expect(inferTimelineSubStageLabel("task_created")).toBeUndefined();
    expect(inferTimelineSubStageLabel("tool_call")).toBeUndefined();
  });

  it("maps workflow_detected to a timeline group start event", () => {
    const normalized = normalizeTaskEventToTimelineV2({
      taskId: "task-wf",
      type: "workflow_detected",
      payload: {
        phaseCount: 3,
        phases: [{ type: "research" }, { type: "build" }, { type: "verify" }],
      },
      timestamp: 1_700_000_000_200,
      eventId: "event-workflow",
      seq: 33,
    });

    expect(normalized.type).toBe("timeline_group_started");
    expect(normalized.status).toBe("in_progress");
    expect(normalized.legacyType).toBe("workflow_detected");
  });
});

describe("evidence refs keep citation details", () => {
  it("keeps [N], title, tool and connector, bounded, and drops bad values", () => {
    const refs = extractTimelineEvidenceRefs({
      id: "e1",
      taskId: "t",
      timestamp: 1,
      type: "timeline_evidence_attached",
      payload: {
        evidenceRefs: [
          {
            evidenceId: "citation-1",
            sourceType: "url",
            sourceUrlOrPath: "https://calendar.google.com/e/1",
            citationIndex: 2,
            title: "Proposal review",
            sourceTool: "calendar_action",
            sourceLabel: "Google Calendar",
          },
          {
            sourceUrlOrPath: "https://example.com",
            citationIndex: -1,
            title: "x".repeat(500),
            sourceLabel: 7,
          },
        ],
      },
    } as never);
    expect(refs[0]).toMatchObject({
      citationIndex: 2,
      title: "Proposal review",
      sourceTool: "calendar_action",
      sourceLabel: "Google Calendar",
    });
    expect(refs[1].citationIndex).toBeUndefined();
    expect(refs[1].title).toHaveLength(300);
    expect(refs[1].sourceLabel).toBeUndefined();
  });
});

describe("isToolBatchLabel", () => {
  it.each(["Tool batch", "Tool batch (1)", "Follow-up tool batch (12)", "Starting tool batch (2)"])(
    "recognizes %s",
    (label) => expect(isToolBatchLabel(label)).toBe(true),
  );

  it("leaves labels written for people alone", () => {
    expect(isToolBatchLabel("Compare the tool batch sizes")).toBe(false);
  });
});
