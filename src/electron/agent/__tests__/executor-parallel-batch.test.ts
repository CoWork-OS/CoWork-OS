import { describe, expect, it, vi } from "vitest";

import type { LLMToolResult } from "../llm";
import { TaskExecutor } from "../executor";
import { createToolBatchSummaryGenerator } from "../runtime/ToolBatchSummaryGenerator";

type ParallelExecutorFixture = {
  executor: Any;
  events: Array<{ type: string; payload: Any }>;
};

function createParallelExecutorFixture(
  overrides: Record<string, unknown> = {},
): ParallelExecutorFixture {
  const executor = Object.create(TaskExecutor.prototype) as Any;
  const events: Array<{ type: string; payload: Any }> = [];

  executor.task = {
    id: "task-parallel",
    prompt: "Run read-only tools",
  };
  executor.currentToolBatchGroupId = "tools:step:test:1";
  executor.emitEvent = vi.fn((type: string, payload: Any) => {
    events.push({ type, payload });
  });
  executor.emitToolLaneStarted = vi.fn();
  executor.emitToolLaneFinished = vi.fn();

  Object.assign(executor, overrides);

  return { executor, events };
}

function makeToolUse(id: string, name: string, input: Record<string, unknown>): Any {
  return {
    type: "tool_use",
    id,
    name,
    input,
  };
}

describe("TaskExecutor parallel tool batches", () => {
  it("emits terminal cancellation metadata for a queued sibling lane", () => {
    const { executor, events } = createParallelExecutorFixture();
    executor.cancelled = true;

    const result = (executor as Any).finalizeCancelledToolExecution({
      toolName: "web_search",
      toolUseId: "use-2",
      correlation: {
        toolUseId: "use-2",
        toolCallIndex: 2,
        toolBatchPhase: "step",
        groupId: "tools:step:test:1",
      },
    }) as { toolResult: LLMToolResult };

    expect(result.toolResult.tool_use_id).toBe("use-2");
    expect(result.toolResult.is_error).toBe(true);
    expect(result.toolResult.content).toContain("Task was cancelled");
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "tool_error",
        payload: expect.objectContaining({
          tool: "web_search",
          toolUseId: "use-2",
          cancelled: true,
        }),
      }),
    );
    expect(executor.emitToolLaneFinished).toHaveBeenCalledWith(
      "web_search",
      expect.objectContaining({ toolUseId: "use-2" }),
      "cancelled",
      "Task was cancelled",
    );
  });

  it("treats abort-like image results on a cancelled task as cancellation", () => {
    const { executor } = createParallelExecutorFixture();
    executor.cancelled = true;

    expect(
      (executor as Any).isCancelledToolOutcome({
        result: { success: false, error: "This operation was aborted" },
      }),
    ).toBe(true);
  });
});

describe("TaskExecutor tool batch labels", () => {
  it("labels a finished batch synchronously from the batch itself", () => {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.toolBatchSummaryGenerator = createToolBatchSummaryGenerator();
    const reports = ["read_file", "list_directory"].map((name, index) => ({
      call: { index, toolUse: makeToolUse(`use-${index}`, name, { path: "src" }) },
      effectiveToolName: name,
      status: "executed" as const,
      toolResult: { type: "tool_result" as const, tool_use_id: `use-${index}`, content: "ok" },
    }));

    const label = executor.summarizeToolBatch("step", reports, "Inspect the workspace layout");

    expect(label).not.toBeInstanceOf(Promise);
    expect(label).toEqual({ semanticSummary: "Inspect The Workspace Layout", source: "fallback" });
  });
});
