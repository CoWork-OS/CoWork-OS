import { describe, expect, it } from "vitest";
import {
  buildTaskTitle,
  CliAnswerDisplay,
  formatApproval,
  formatTaskEventFrame,
  isTerminalTaskFrame,
  matchesTask,
} from "../format";

describe("CLI formatting", () => {
  it("keeps a distinct completion note without forgetting the answer already on screen", () => {
    const answers = new CliAnswerDisplay("t");
    const reply = () => answers.event("assistant_message", { message: "Yes." });
    expect(reply()).toBe("Yes.");
    expect(answers.event("task_completed", { message: "Report attached." })).toBe(
      "Report attached.",
    );
    expect(answers.summary("Yes.")).toBeNull();
    expect(reply()).toBe("Yes.");
    expect(
      answers.event("task_completed", { message: "Report attached.", resultSummary: "Yes." }),
    ).toBe("Report attached.");
    expect(answers.summary("Yes.")).toBeNull();
    answers.event("user_message", { message: "Again?" });
    expect(answers.summary("Yes.")).toBe("Yes.");
  });

  it("builds compact task titles from prompts", () => {
    expect(buildTaskTitle("  summarize\n\nthis   repository  ")).toBe("summarize this repository");
    expect(buildTaskTitle("x".repeat(100))).toHaveLength(80);
  });

  it("renders task event messages without raw JSON", () => {
    expect(
      formatTaskEventFrame({
        type: "event",
        event: "task.event",
        payload: {
          taskId: "task-1",
          message: "Reading files",
        },
      }),
    ).toBe("task.event task-1: Reading files");
  });

  it("matches nested task event payloads", () => {
    const frame = {
      type: "event" as const,
      event: "task.event",
      payload: {
        event: {
          taskId: "task-2",
          status: "completed",
        },
      },
    };

    expect(matchesTask(frame, "task-2")).toBe(true);
    expect(isTerminalTaskFrame(frame, "task-2")).toBe(true);
  });

  it("detects terminal top-level task frames", () => {
    expect(
      isTerminalTaskFrame(
        {
          type: "event",
          event: "task.completed",
          payload: { taskId: "task-3" },
        },
        "task-3",
      ),
    ).toBe(true);
  });
});

describe("CLI concrete approval review", () => {
  it("displays exact details and the decision revision without interpreting control characters", () => {
    const hash = "a".repeat(64);
    const result = formatApproval({
      id: "approval-1",
      type: "run_command",
      details: { command: "tool --target draft.md", params: { text: "\u001b[31m" } },
      revisionHash: hash,
    });
    expect(result).toContain("tool --target draft.md");
    expect(result).toContain("\\u001b");
    expect(result).not.toContain("\u001b");
    expect(result).toContain(`--revision-hash ${hash}`);
  });
  it("does not fabricate a missing revision", () => {
    expect(formatApproval({ id: "old" })).toContain("Revision unavailable");
    expect(formatApproval({ id: "old" })).not.toContain("--revision-hash");
  });
});

describe("task lifecycle hints", () => {
  it.each(["tool_result", "step_completed", "timeline_step_finished", "timeline_group_finished"])(
    "ignores %s status when deciding whether the run might have ended",
    (type) => {
      expect(
        isTerminalTaskFrame(
          {
            type: "event",
            event: "task.event",
            payload: {
              taskId: "task-1",
              type,
              status: "completed",
            },
          },
          "task-1",
        ),
      ).toBe(false);
    },
  );

  it("reads a canonical task event and its nested summary", () => {
    const event = {
      type: "event" as const,
      event: "task.event",
      payload: {
        taskId: "task-1",
        type: "timeline_group_finished",
        payload: { legacyType: "task_completed", resultSummary: "Saved draft" },
      },
    };
    expect(isTerminalTaskFrame(event, "task-1")).toBe(true);
    expect(formatTaskEventFrame(event)).toBe("task.event task-1: Saved draft");
  });
});
