import { describe, expect, it } from "vitest";
import { AtifTrajectoryBuilder, type AtifTrajectory } from "../atif-trajectory";

const at = Date.parse("2026-01-02T03:04:05.000Z");

function builder(prompt = "Write hello.txt") {
  return new AtifTrajectoryBuilder(
    "task-1",
    { version: "1.2.3", modelName: "fixture-model", reasoningEffort: "low" },
    prompt,
  );
}

function usage(inputTokens: number, outputTokens: number, cachedTokens = 0, cost = 0.5) {
  return {
    modelId: "fixture-model",
    delta: { inputTokens, outputTokens, cachedTokens, cost, costKnown: true },
  };
}

/** The rules Harbor's ATIF models enforce that a wrong event order could break. */
function expectValid(trajectory: AtifTrajectory): void {
  expect(trajectory.steps.length).toBeGreaterThan(0);
  trajectory.steps.forEach((step, index) => {
    expect(step.step_id).toBe(index + 1);
    expect(Number.isNaN(Date.parse(step.timestamp))).toBe(false);
    expect(typeof step.message).toBe("string");
    if (step.source !== "agent") {
      for (const field of ["model_name", "reasoning_effort", "tool_calls", "metrics"]) {
        expect(step).not.toHaveProperty(field);
      }
    }
    const ids = new Set(step.tool_calls?.map((call) => call.tool_call_id));
    expect(ids.size).toBe(step.tool_calls?.length ?? 0);
    for (const result of step.observation?.results ?? []) {
      if (result.source_call_id !== undefined) expect(ids).toContain(result.source_call_id);
    }
  });
  const children = trajectory.subagent_trajectories ?? [];
  expect(new Set(children.map((child) => child.trajectory_id)).size).toBe(children.length);
  children.forEach(expectValid);
}

describe("AtifTrajectoryBuilder", () => {
  it("turns each model reply into one step with its calls, results and tokens", () => {
    const b = builder();
    b.add("user_message", { message: "Write hello.txt" }, at);
    b.add("llm_usage", usage(1_000, 50, 200), at);
    b.add("assistant_message", { message: "Writing it." }, at);
    b.add("tool_call", { tool: "write_file", toolUseId: "a", input: { path: "hello.txt" } }, at);
    b.add("tool_call", { tool: "read_file", toolUseId: "b", input: { path: "x" } }, at);
    b.add("tool_result", { tool: "read_file", toolUseId: "b", result: { content: "x" } }, at);
    b.add(
      "tool_result",
      { tool: "write_file", toolUseId: "a", envelope: { modelPayload: '{"success":true}' } },
      at,
    );
    b.add("llm_usage", usage(1_100, 20), at);
    b.add("assistant_message", { message: "Done." }, at);

    const trajectory = b.build("task-1");
    expectValid(trajectory);
    expect(trajectory.steps).toHaveLength(3);
    expect(trajectory.steps[0]).toMatchObject({ source: "user", message: "Write hello.txt" });
    expect(trajectory.steps[1]).toEqual({
      step_id: 2,
      timestamp: "2026-01-02T03:04:05.000Z",
      source: "agent",
      message: "Writing it.",
      model_name: "fixture-model",
      reasoning_effort: "low",
      tool_calls: [
        { tool_call_id: "a", function_name: "write_file", arguments: { path: "hello.txt" } },
        { tool_call_id: "b", function_name: "read_file", arguments: { path: "x" } },
      ],
      observation: {
        results: [
          { source_call_id: "b", content: '{"content":"x"}' },
          { source_call_id: "a", content: '{"success":true}' },
        ],
      },
      metrics: { prompt_tokens: 1_000, completion_tokens: 50, cached_tokens: 200, cost_usd: 0.5 },
      llm_call_count: 1,
    });
    expect(trajectory.final_metrics).toEqual({
      total_prompt_tokens: 2_100,
      total_completion_tokens: 70,
      total_cached_tokens: 200,
      total_cost_usd: 1,
      total_steps: 3,
    });
  });

  it("matches a call id that comes back in a later reply to the newest call", () => {
    const b = builder();
    for (const content of ["first", "second"]) {
      b.add("llm_usage", usage(1, 1), at);
      b.add("tool_call", { tool: "run_command", toolUseId: "call_0", input: {} }, at);
      b.add("tool_result", { tool: "run_command", toolUseId: "call_0", result: content }, at);
    }

    const trajectory = b.build("task-1");
    expectValid(trajectory);
    expect(trajectory.steps.slice(1).map((s) => s.observation?.results[0].content)).toEqual([
      "first",
      "second",
    ]);
  });

  it("keeps what the model was given when a failure is reported twice", () => {
    const b = builder();
    b.add("llm_usage", usage(1, 1), at);
    b.add("tool_call", { tool: "run_command", toolUseId: "a", input: "ls" }, at);
    b.add("tool_error", { tool: "run_command", toolUseId: "a", error: "exit 1" }, at);
    b.add("tool_result", { tool: "run_command", toolUseId: "a", result: "exit 1: no file" }, at);
    b.add("tool_error", { tool: "run_command", toolUseId: "a", error: "exit 1" }, at);
    b.add("tool_error", { tool: "web_fetch", error: "blocked" }, at);

    const trajectory = b.build("task-1");
    expectValid(trajectory);
    expect(trajectory.steps[1].tool_calls?.[0].arguments).toEqual({ input: "ls" });
    expect(trajectory.steps[1].observation?.results).toEqual([
      { source_call_id: "a", content: "exit 1: no file" },
      { content: "web_fetch: Error: blocked" },
    ]);
  });

  it("leaves out what a tool reports about its own call", () => {
    const b = builder();
    b.add("llm_usage", usage(1, 1), at);
    b.add("tool_call", { tool: "run_command", toolUseId: "a", input: { command: "ls" } }, at);
    b.add("tool_call", { tool: "run_command", command: "ls", cwd: "/work" }, at);
    b.add("tool_result", { tool: "run_command", success: true }, at);
    b.add("tool_error", { tool: "run_command", error: "slow disk" }, at);
    b.add("tool_result", { tool: "run_command", toolUseId: "a", result: "hello.txt" }, at);
    b.add("tool_error", { tool: "run_command", toolUseId: "a", error: "late" }, at);
    // Without a model call: a command the person typed.
    b.add("tool_call", { tool: "schedule_task", input: { when: "9:00" } }, at);
    b.add("tool_result", { tool: "schedule_task", result: "scheduled" }, at);

    const trajectory = b.build("task-1");
    expectValid(trajectory);
    expect(trajectory.steps[1].tool_calls).toEqual([
      { tool_call_id: "a", function_name: "run_command", arguments: { command: "ls" } },
      { tool_call_id: "call_2_2", function_name: "schedule_task", arguments: { when: "9:00" } },
    ]);
    expect(trajectory.steps[1].observation?.results).toEqual([
      { source_call_id: "a", content: "hello.txt" },
      { source_call_id: "call_2_2", content: "scheduled" },
    ]);
  });

  it("counts a reply with nothing in it toward the next one", () => {
    const b = builder();
    b.add("llm_usage", usage(10, 5), at);
    b.add("llm_usage", usage(20, 6), at);
    b.add("assistant_message", { message: "Answer" }, at);

    const [, step] = b.build("task-1").steps;
    expect(step.llm_call_count).toBe(2);
    expect(step.metrics).toMatchObject({ prompt_tokens: 30, completion_tokens: 11, cost_usd: 1 });
  });

  it("splits replies from a server that reports no usage", () => {
    const b = builder();
    b.add("assistant_message", { message: "Reading." }, at);
    b.add("tool_call", { tool: "read_file", input: {} }, at);
    b.add("tool_result", { tool: "read_file", result: "text" }, at);
    b.add("assistant_message", { message: "Done." }, at);

    const trajectory = b.build("task-1");
    expectValid(trajectory);
    expect(trajectory.steps.map((step) => step.message)).toEqual([
      "Write hello.txt",
      "Reading.",
      "Done.",
    ]);
    expect(trajectory.final_metrics).not.toHaveProperty("total_cost_usd");
  });

  it("links a sub-agent's trajectory from the call that started it", () => {
    const child = new AtifTrajectoryBuilder("task-2", { version: "1.2.3" }, "Look it up");
    child.add("llm_usage", usage(7, 3), at);
    child.add("assistant_message", { message: "Found it." }, at);
    const b = builder();
    b.add("llm_usage", usage(1, 1), at);
    b.add("tool_call", { tool: "spawn_agent", toolUseId: "a", input: {} }, at);
    b.add("tool_result", { tool: "spawn_agent", toolUseId: "a", result: { task_id: "task-2" } });

    const trajectory = b.build("task-1", [child.build("task-1")]);
    expectValid(trajectory);
    expect(trajectory.steps[1].observation?.results[0].subagent_trajectory_ref).toEqual([
      { trajectory_id: "task-2" },
    ]);
    expect(trajectory.final_metrics).toMatchObject({ total_prompt_tokens: 1, total_cost_usd: 1 });
    expect(b.build("task-1").steps[1].observation?.results[0]).not.toHaveProperty(
      "subagent_trajectory_ref",
    );
  });
});
