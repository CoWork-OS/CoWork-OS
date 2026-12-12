import { describe, expect, it } from "vitest";
import { resolveTaskResultText } from "../result-text";
import type { TaskEvent } from "../../../shared/types";

function makeEvent(
  type: TaskEvent["type"],
  payload: Record<string, unknown>,
  timestamp: number,
): TaskEvent {
  return {
    id: `evt-${timestamp}`,
    taskId: "task-1",
    timestamp,
    type,
    payload,
    schemaVersion: 2,
  } as TaskEvent;
}

describe("resolveTaskResultText", () => {
  it("prefers rich artifact preview over failure-like summary text", () => {
    const summary = "Almarion — this is not ready yet. Problems to fix before completion.";
    const events: TaskEvent[] = [
      makeEvent(
        "timeline_step_updated",
        { actor: "agent", message: "Almarion — this is not ready yet. Problems to fix." },
        100,
      ),
      makeEvent(
        "timeline_artifact_emitted",
        {
          path: "research/report.md",
          previewTruncated: false,
          contentPreview:
            "# Report\n\nExecutive summary with evidence-backed trends and detailed source-backed findings for the last 24 hours.\n\n- Trend 1\n- Trend 2\n- Trend 3\n",
        },
        101,
      ),
    ];

    const result = resolveTaskResultText({ summary, events });
    expect(result).toContain("# Report");
    expect(result).not.toContain("not ready yet");
  });

  it("falls back to summary when timeline messages are only progress noise", () => {
    const summary = "Final concise summary.";
    const events: TaskEvent[] = [
      makeEvent(
        "timeline_step_updated",
        { actor: "agent", message: "Executing step 1/7: Collect data" },
        100,
      ),
      makeEvent(
        "timeline_group_finished",
        { actor: "tool", message: "Tool batch: 1 succeeded" },
        101,
      ),
    ];

    const result = resolveTaskResultText({ summary, events });
    expect(result).toBe(summary);
  });

  it("never returns semantic timeline metadata as scheduled-task output", () => {
    const semanticSummary = "Browser Navigate https://web.whatsapp.com/ · List Directory";
    const events: TaskEvent[] = [makeEvent("task_completed", { semanticSummary }, 100)];

    expect(resolveTaskResultText({ semanticSummary, events })).toBeUndefined();
    expect(
      resolveTaskResultText({
        summary: "The user-facing answer.",
        semanticSummary,
      }),
    ).toBe("The user-facing answer.");
  });

  it("uses legacy assistant_message content when available", () => {
    const summary = "Short summary";
    const events: TaskEvent[] = [
      makeEvent(
        "assistant_message",
        { message: "Detailed user-facing completion text with context." },
        100,
      ),
    ];

    const result = resolveTaskResultText({ summary, events });
    expect(result).toBe("Detailed user-facing completion text with context.");
  });

  it("withholds internal assistant messages even when no better candidate exists", () => {
    const events: TaskEvent[] = [
      makeEvent(
        "assistant_message",
        {
          internal: true,
          message:
            "Internal note with details about final output selection and delivery context for downstream channels.",
        },
        100,
      ),
      makeEvent("assistant_message", { message: "Done." }, 101),
    ];

    const result = resolveTaskResultText({ summary: "", events });
    expect(result).toBeUndefined();
  });

  it("only sends output after the matching follow-up start", () => {
    const previous = makeEvent(
      "assistant_message",
      { message: "This belongs to a different run and should not be published." },
      100,
    );
    const task = { id: previous.taskId, runId: "current" };
    const start = makeEvent("task_resumed", { runId: "current", newRunStarted: true }, 101);
    const current = makeEvent("assistant_message", { message: "Current answer." }, 102);
    expect(resolveTaskResultText({ task, events: [previous, start, current] })).toBe(
      "Current answer.",
    );
    expect(resolveTaskResultText({ task, events: [previous] })).toBeUndefined();
    expect(resolveTaskResultText({ task, events: [previous, start] })).toBeUndefined();
  });

  it("never returns progress commentary as the run's result", () => {
    const events: TaskEvent[] = [
      makeEvent(
        "assistant_message",
        { message: "The weekly report is ready: revenue rose 4% and churn held at 2%." },
        100,
      ),
      makeEvent(
        "assistant_message",
        {
          phase: "commentary",
          message:
            "I'll double-check the churn figure against the billing export before wrapping up.",
        },
        101,
      ),
    ];

    const result = resolveTaskResultText({ summary: "", events });
    expect(result).toBe("The weekly report is ready: revenue rose 4% and churn held at 2%.");
  });
});
