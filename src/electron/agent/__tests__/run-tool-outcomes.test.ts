import { describe, expect, it } from "vitest";
import { RunToolOutcomes } from "../run-tool-outcomes";

function outcomesOf(...calls: Array<[tool: string, input: Any, result: Any]>) {
  const outcomes = new RunToolOutcomes();
  for (const [tool, input, result] of calls) {
    const succeeded = result?.success !== false;
    outcomes.record({ runId: "run", stepId: "step", tool, input, result, succeeded });
  }
  return outcomes;
}

describe("the recorded tool results of a run", () => {
  it("keeps what a result says and leaves out bytes and look-ups", () => {
    const outcomes = outcomesOf(
      ["read_file", { path: "a.txt" }, { success: true, content: "text" }],
      ["run_command", { command: "ls" }, { success: true, stdout: "a.txt" }],
      [
        "analyze_image",
        { path: "a.png" },
        { success: true, model: "m", text: "A lake.", base64: "x", image: "A".repeat(500) },
      ],
    );
    expect(outcomes.forReview("run")).toEqual([
      {
        stepId: "step",
        tool: "analyze_image",
        outcome: "succeeded",
        call: "path: a.png",
        result: "text: A lake.",
      },
    ]);
    expect(outcomes.succeededIn("run", "step", "run_command")).toBe(true);
  });

  it("keeps the end of a long log", () => {
    const [entry] = outcomesOf([
      "gpu_run_command",
      { command: "render" },
      { success: true, stdout: `start ${"frame ".repeat(2000)}all 144 frames done` },
    ]).forReview("run");
    expect(entry.result).toContain("stdout: start");
    expect(entry.result).toContain("all 144 frames done");
    expect(entry.result.length).toBeLessThan(620);
  });

  it("shows the latest result of a repeated call, and only this run's", () => {
    const outcomes = outcomesOf(
      ["gpu_download", { path: "a.mp4" }, { success: false, error: "No such file" }],
      ["gpu_download", { path: "a.mp4" }, { success: true, files: ["a.mp4"] }],
    );
    expect(outcomes.forReview("run").map((entry) => entry.outcome)).toEqual(["succeeded"]);
    expect(outcomes.forReview("next run")).toEqual([]);
    expect(outcomes.succeededIn("next run", "step", "gpu_download")).toBe(false);
  });

  it("reports a failure as one", () => {
    const outcomes = outcomesOf(["gpu_download", { path: "a.mp4" }, { error: "No such file" }]);
    expect(outcomes.forReview("run")[0].outcome).toBe("failed");
    expect(outcomes.succeededIn("run", "step", "gpu_download")).toBe(false);
  });

  it("counts a sub-agent only once it finished its work", () => {
    const outcomes = outcomesOf(["spawn_agent", {}, { success: true, task_id: "child" }]);
    expect(outcomes.forReview("run")[0]).toMatchObject({
      tool: "sub-agent",
      outcome: "still running",
    });
    expect(outcomes.succeededIn("run", "step", "spawn_agent")).toBe(false);

    const done = { task_id: "child", status: "completed", result_summary: "Looks right." };
    outcomes.record({
      runId: "run",
      stepId: "step",
      tool: "wait_for_agent",
      input: {},
      result: { success: true, ...done },
      succeeded: true,
    });
    expect(outcomes.forReview("run")).toHaveLength(1);
    expect(outcomes.forReview("run")[0]).toMatchObject({
      outcome: "completed",
      result: "Looks right.",
    });
    expect(outcomes.succeededIn("run", "step", "spawn_agent")).toBe(true);
  });

  it("keeps a sub-agent's report that arrived as an event", () => {
    const outcomes = outcomesOf(["spawn_agent", {}, { success: true, task_id: "child" }]);
    outcomes.recordSubAgentMessage("run", "step", "child", "Both frames are fine.");
    expect(outcomes.forReview("run")).toMatchObject([
      { outcome: "reported", result: "Both frames are fine." },
    ]);
  });

  it("leaves out the agent's own words that a recall brings back", () => {
    const recalled = { results: [{ snippet: "assistant: everything is done" }] };
    expect(outcomesOf(["context_recall", { query: "done" }, recalled]).forReview("run")).toEqual(
      [],
    );
  });

  it("keeps a sub-agent at the step where it ended, with its instructions and its report", () => {
    const outcomes = new RunToolOutcomes();
    const record = (stepId: string, tool: string, input: Any, result: Any) =>
      outcomes.record({
        runId: "run",
        stepId,
        tool,
        input,
        result,
        succeeded: result.success !== false,
      });
    const status = (fields: Any) => ({ agents: [{ task_id: "child", title: "Check", ...fields }] });
    const refused = { success: false, task_id: "child", title: "Check", status: "error" };
    const report = {
      success: true,
      id: "child",
      status: "completed",
      completedAt: "2026-01-01T00:00:00Z",
    };
    record("repair", "spawn_agent", { wait: true, prompt: "Look at both frames." }, refused);
    record("repair", "analyze_image", { path: "a.png" }, { success: true, text: "A lake." });
    record(
      "repair",
      "task_get",
      { taskId: "child" },
      { ...report, terminalStatus: "partial_success", summary: "PASS: rain is visible." },
    );
    record("repair", "task_get", { taskId: "other" }, { ...report, id: "other", summary: "Mine." });
    const entry = {
      stepId: "repair",
      tool: "sub-agent",
      outcome: "partial_success",
      call: "Check: Look at both frames.",
      result: "PASS: rain is visible.",
    };
    expect(outcomes.forReview("run")).toMatchObject([entry, { tool: "analyze_image" }]);

    record("recheck", "get_agent_status", {}, status({ status: "completed" }));
    outcomes.recordSubAgentMessage("run", "recheck", "child", "Report again.");
    expect(outcomes.forReview("run")).toMatchObject([entry, { tool: "analyze_image" }]);
  });
});
