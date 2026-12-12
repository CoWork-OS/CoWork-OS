import { expect, it, vi } from "vitest";
import type { ToolRegistry } from "../../tools/registry";
import { ToolExecutionCoordinator } from "../ToolExecutionCoordinator";
import { ApplicationNotDispatchedError } from "../../../applications/ApplicationAdapterCatalog";

it("hands the executor's tool attempt to the registry, which forwards it to MCP", async () => {
  const registry = {
    executeToolWithRuntime: vi.fn().mockResolvedValue({ result: { success: true } }),
  } as unknown as ToolRegistry;
  await new ToolExecutionCoordinator(registry).executeTool(
    "mcp_jira.create_issue",
    { projectKey: "OPS" },
    {
      taskId: "task",
      phase: "step",
      toolAttempt: { idempotencyKey: "a".repeat(32), attemptId: "attempt-1" },
    },
  );
  expect(registry.executeToolWithRuntime).toHaveBeenCalledWith(
    "mcp_jira.create_issue",
    { projectKey: "OPS" },
    expect.objectContaining({
      toolAttempt: { idempotencyKey: "a".repeat(32), attemptId: "attempt-1" },
    }),
  );
});

it("never uses workspace recovery to work around an application dispatch boundary", async () => {
  const denied = new ApplicationNotDispatchedError("Reconcile the original effect");
  const registry = {
    executeToolWithRuntime: vi.fn().mockRejectedValue(denied),
  } as unknown as ToolRegistry;
  const outcome = await new ToolExecutionCoordinator(registry).executeTool(
    "write_file",
    { path: "record" },
    {
      taskId: "task",
      phase: "step",
    },
  );
  expect(outcome.error).toBe(denied);
  expect(outcome.envelope.status).toBe("error");
});

it.each([
  [undefined, "unknown"],
  [{ status: "timeout", success: false }, "unknown"],
  [{ status: "failed", success: true }, "error"],
  [{ status: "denied" }, "blocked"],
  [{ status: "cancelled" }, "cancelled"],
  [{ status: "accepted", jobId: "queue-1" }, "queued"],
  [
    { status: "running", background: true, process_id: "proc", running: true, success: true },
    "running",
  ],
  [{ success: false, error: "The socket timed out" }, "unknown"],
  [{ success: true, structuredContent: { status: "rejected" } }, "blocked"],
  [{ success: true }, "success"],
] as const)("classifies a write response %j before reporting it", async (result, expected) => {
  const registry = {
    executeToolWithRuntime: vi.fn().mockResolvedValue({ result }),
  } as unknown as ToolRegistry;
  const output = await new ToolExecutionCoordinator(registry).executeTool(
    "write_file",
    {},
    { taskId: "t", phase: "step" },
  );
  expect(output.envelope.status).toBe(expected);
  if (expected !== "success") {
    expect(output.envelope.userSummary).not.toContain("completed");
    expect(JSON.parse(output.resultJson).success).toBe(false);
  }
});

it("classifies each attempt independently without replaying on another target", async () => {
  const registry = {
    executeToolWithRuntime: vi
      .fn()
      .mockRejectedValueOnce(new Error("timed out"))
      .mockRejectedValue(new Error("invalid path")),
  } as unknown as ToolRegistry;
  const run = () =>
    new ToolExecutionCoordinator(registry).executeTool(
      "write_file",
      {},
      { taskId: "t", phase: "step" },
    );
  expect((await run()).envelope.status).toBe("unknown");
  expect((await run()).envelope.status).toBe("error");
  expect(registry.executeToolWithRuntime).toHaveBeenCalledTimes(2);
});
