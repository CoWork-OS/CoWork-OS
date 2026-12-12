import { describe, expect, it, vi } from "vitest";
import { ToolExecutionCoordinator } from "../runtime/ToolExecutionCoordinator";
import { TaskExecutor } from "../executor";
import { executeWithWorkspaceRecovery } from "../runtime/workspace-recovery";
import { testToolAttemptStore } from "./helpers/tool-attempt-store";

vi.mock("electron", () => ({ app: { getPath: () => "/tmp" } }));

function harness() {
  const store = testToolAttemptStore();
  const invoke = vi.fn().mockResolvedValue({ result: { success: true, path: "a.md" } });
  const emitEvent = vi.fn();
  const executor = Object.assign(Object.create(TaskExecutor.prototype), {
    daemon: { getToolAttemptRepository: () => store },
    task: { id: "t1", runId: "turn" },
    toolExecutionCoordinator: new ToolExecutionCoordinator({
      executeToolWithRuntime: invoke,
    } as Any),
    abortController: new AbortController(),
    getSchedulerSpecForTool: () => ({ concurrencyClass: "exclusive" }),
    getToolPolicyContext: () => ({}),
    beginToolExecutionHeartbeat: vi.fn(),
    emitEvent,
    getOuterToolTimeoutMs: () => 5_000,
    hasPendingUserDecisionForTask: () => false,
    getAppliedSkillPackReadGrants: () => [],
  });
  const call = () =>
    executor.runToolWithHeartbeat("write_file", { path: "a.md", content: "hello" }, 5_000);
  const traces = () =>
    emitEvent.mock.calls
      .filter(([, p]) => p.metric === "tool_runtime_trace")
      .map(([, p]) => p.envelope);
  executor.workspace = { path: process.cwd() };
  executor.reliabilityWorkspaceAliasRewriteV5Enabled = true;
  executor.reliabilityAliasRecoveryRetryV5Enabled = true;
  executor.workspacePathAliasPolicy = "rewrite_and_retry";
  executor.executeToolWithHeartbeat = executor.runToolWithHeartbeat.bind(executor);
  const alias = () => {
    const request = {
      toolName: "write_file",
      input: { path: "/workspace/a.md", content: "hello" },
      toolTimeoutMs: 5000,
    };
    return executeWithWorkspaceRecovery(
      request,
      () => executor.runToolWithHeartbeat(request.toolName, request.input, request.toolTimeoutMs),
      (args) => executor.tryWorkspaceBoundaryRecovery(args),
    );
  };
  return { store, invoke, traces, call, alias };
}
describe("tool verdicts at the executor boundary", () => {
  const aliasFailure = () =>
    new Error("Failed to write file: ENOENT: no such file or directory, mkdir '/workspace'");
  it("keeps a rejected original separate from the recovered path and its receipt", async () => {
    const h = harness();
    h.invoke.mockRejectedValueOnce(aliasFailure());
    await expect(h.alias()).resolves.toMatchObject({
      outcome: { success: true },
      recoveredInput: { path: "a.md" },
    });
    expect([...h.store.rows.values()]).toMatchObject([
      { status: "failed", target: "/workspace/a.md" },
      { status: "completed", target: "a.md" },
    ]);
    expect(h.traces().map((trace: Any) => trace.status)).toEqual(["error", "success"]);
  });
  it("surfaces the alternate's exact unknown attempt and never attempts a third write", async () => {
    const h = harness();
    h.invoke.mockRejectedValueOnce(aliasFailure()).mockRejectedValueOnce(new Error("timed out"));
    await expect(h.alias()).rejects.toMatchObject({ outcome: "unknown", target: "a.md" });
    expect([...h.store.rows.values()].map((row) => row.status)).toEqual(["failed", "unknown"]);
    expect(h.invoke).toHaveBeenCalledTimes(2);
  });
  it("propagates failure to record the alternate intent", async () => {
    const h = harness();
    const begin = h.store.begin;
    vi.spyOn(h.store, "begin")
      .mockImplementationOnce(begin)
      .mockRejectedValueOnce(new Error("offline"));
    h.invoke.mockRejectedValueOnce(aliasFailure());
    await expect(h.alias()).rejects.toThrow("not dispatched");
    expect([...h.store.rows.values()].map((row) => row.status)).toEqual(["failed"]);
    expect(h.invoke).toHaveBeenCalledOnce();
  });
  it("does not recover a timed out original even when it mentions a workspace path", async () => {
    const h = harness();
    h.invoke.mockRejectedValueOnce(new Error("timed out: " + aliasFailure().message));
    await expect(h.alias()).rejects.toMatchObject({
      outcome: "unknown",
      target: "/workspace/a.md",
    });
    expect(h.invoke).toHaveBeenCalledOnce();
  });
  it("stops before dispatch if intent cannot be persisted", async () => {
    const h = harness();
    vi.spyOn(h.store, "begin").mockRejectedValue(new Error("offline"));
    await expect(h.call()).rejects.toThrow("not dispatched");
    expect(h.invoke).not.toHaveBeenCalled();
    expect(h.traces()).toHaveLength(0);
  });
  it("only emits a final trace once the receipt has been stored", async () => {
    const h = harness();
    const recorded = Promise.withResolvers<void>();
    const finish = h.store.finish;
    vi.spyOn(h.store, "finish").mockImplementation(async (...args) => {
      await recorded.promise;
      return finish(...args);
    });
    const result = h.call();
    await vi.waitFor(() => expect(h.store.finish).toHaveBeenCalledOnce());
    expect(h.traces()).toHaveLength(0);
    recorded.resolve();
    await expect(result).resolves.toMatchObject({ outcome: { status: "success" } });
    expect(h.traces()).toEqual([expect.objectContaining({ status: "success" })]);
    expect(h.invoke).toHaveBeenCalledOnce();
  });
  it("withdraws optimistic evidence when saving the receipt fails", async () => {
    const h = harness();
    vi.spyOn(h.store, "finish").mockRejectedValue(new Error("storage offline"));
    await expect(h.call()).rejects.toMatchObject({ outcome: "unknown" });
    expect(h.traces()).toEqual([
      expect.objectContaining({
        status: "unknown",
        retryable: false,
        evidence: [],
        structuredData: expect.objectContaining({ success: false, status: "unknown" }),
      }),
    ]);
    expect(h.invoke).toHaveBeenCalledOnce();
    expect([...h.store.rows.values()][0].status).toBe("started");
  });
});
