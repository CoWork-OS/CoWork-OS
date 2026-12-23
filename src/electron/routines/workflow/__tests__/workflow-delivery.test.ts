import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoutineWorkflowDefinition } from "../../../../shared/routine-workflow";
import { MCPClientManager } from "../../../mcp/client/MCPClientManager";
import type { MCPCallResult, MCPToolCallOptions } from "../../../mcp/types";
import { RoutineWorkflowRepository } from "../../routine-repository-facades";
import type { Routine } from "../../types";
import { createRoutineWorkflowActionExecutor } from "../action-executor";
import { RoutineWorkflowEngine } from "../engine";

const routine: Routine = {
  id: "routine-1",
  name: "Record delivery",
  enabled: true,
  workspaceId: "workspace-1",
  instructions: "Post record",
  prompt: "Post record",
  connectors: [],
  executionTarget: { kind: "workspace" },
  contextBindings: {},
  triggers: [{ id: "manual", type: "manual", enabled: true }],
  outputs: [{ kind: "task_only" }],
  approvalPolicy: { mode: "auto_safe" },
  connectorPolicy: { mode: "allowlist", connectorIds: ["fixture"] },
  createdAt: 1,
  updatedAt: 1,
};
function workflow(): RoutineWorkflowDefinition {
  return {
    version: 1,
    starterNodeId: "start",
    nodes: [
      { id: "start", kind: "starter", operation: "starter.manual", name: "Start", config: {} },
      {
        id: "write",
        kind: "custom",
        operation: "custom.mcp_tool",
        name: "Create issue",
        config: { toolName: "fixture.create", arguments: { value: 1 } },
        onError: "continue",
        retry: { maxAttempts: 4 },
      },
      {
        id: "after",
        kind: "agent",
        operation: "agent.run",
        name: "Next action",
        config: { prompt: "Proceed" },
      },
    ],
    edges: [
      { id: "run", sourceNodeId: "start", targetNodeId: "write" },
      { id: "follow", sourceNodeId: "start", targetNodeId: "after" },
    ],
  };
}

describe("workflow write receipts", () => {
  let db: Database.Database;
  let repository: RoutineWorkflowRepository;
  let engine: RoutineWorkflowEngine;
  let definition: RoutineWorkflowDefinition;
  let manager: MCPClientManager;
  const deliver = vi.fn<() => Promise<MCPCallResult>>();
  const queued = vi.fn<(options: MCPToolCallOptions) => Promise<void>>();
  const createAgentTask = vi.fn();
  const assertAutomationOwner = vi.fn();
  const start = () =>
    engine.start({
      routine,
      workflow: definition,
      workflowVersionId: "version",
      trigger: {},
      idempotencyKey: "event",
    });
  const approve = async () => {
    const run = await start();
    expect(run.status).toBe("waiting_for_approval");
    const step = (await repository.findStep(run.id, "write"))!;
    return engine.respondToApproval({
      routine,
      workflow: definition,
      runId: run.id,
      stepId: step.id,
      approved: true,
      reviewDigest: step.reviewDigest,
      approvalId: step.approvalId,
    });
  };
  beforeEach(() => {
    db = new Database(":memory:");
    repository = new RoutineWorkflowRepository(db);
    definition = workflow();
    manager = MCPClientManager.getInstance();
    vi.spyOn(manager, "getServerIdForTool").mockReturnValue("fixture");
    vi.spyOn(manager, "getConnectorIdForTool").mockReturnValue("fixture");
    vi.spyOn(manager, "getAllTools").mockReturnValue([
      { name: "fixture.create", inputSchema: { type: "object" } },
    ]);
    deliver.mockReset().mockResolvedValue({
      content: [{ type: "text", text: "Issue created" }],
      structuredContent: { status: "created", data: { id: "record-1" } },
    });
    queued.mockReset().mockResolvedValue(undefined);
    vi.spyOn(manager, "callTool").mockImplementation(async (_name, _args, options) => {
      await queued(options!);
      await options?.beforeSend?.();
      return deliver();
    });
    createAgentTask.mockReset().mockResolvedValue({ id: "next" });
    assertAutomationOwner.mockReset().mockResolvedValue(undefined);
    engine = new RoutineWorkflowEngine(repository, {
      executeAction: createRoutineWorkflowActionExecutor({
        stepAgentConfig: () => ({}),
        createAgentTask,
        assertAutomationOwner,
        getTaskSnapshot: () => ({
          status: "completed",
          terminalStatus: "ok",
          resultSummary: "Done",
        }),
      }),
      sleep: async () => undefined,
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    db.close();
  });

  it("uses the saved trigger when a queued run resumes before initialization", async () => {
    const queuedRun = await repository.createRun({
      routineId: routine.id,
      workflowVersionId: "version",
      triggerNodeId: "start",
      idempotencyKey: "event",
      context: { trigger: { receipt: "original" } },
    });
    const resumed = await engine.continueRun(routine, definition, queuedRun.id);
    expect(resumed.status).toBe("waiting_for_approval");
    expect(await repository.findStep(queuedRun.id, "start")).toMatchObject({
      status: "completed",
      output: { receipt: "original" },
    });
    expect(deliver).not.toHaveBeenCalled();
    expect(createAgentTask).not.toHaveBeenCalled();
  });

  it.each([{ success: false }, { ok: true, isError: true }, { pending: true, jobId: "remote" }])(
    "checks a direct action reply independently of connector formatting %#",
    async (response) => {
      definition.nodes.splice(1, 1);
      definition.edges.splice(0, 1);
      const executeAction = vi.fn().mockResolvedValue(response);
      engine = new RoutineWorkflowEngine(repository, { executeAction });
      const run = await start();
      expect(run.status).toBe("failed");
      expect(await repository.findStep(run.id, "after")).toMatchObject({ status: "failed" });
      expect(executeAction).toHaveBeenCalledOnce();
    },
  );

  it("sends a different idempotency key for each nested action even with identical arguments", async () => {
    const child = definition.nodes[1];
    definition.nodes[1] = {
      id: "write",
      name: "Items",
      kind: "foreach",
      operation: "control.foreach",
      config: { items: [1, 1] },
      children: [{ ...child, id: "send" }],
    };
    const run = await approve();
    expect(run.status).toBe("completed");
    expect(deliver).toHaveBeenCalledTimes(2);
    expect(new Set(queued.mock.calls.map(([options]) => options.idempotencyKey)).size).toBe(2);
    expect(new Set(queued.mock.calls.map(([options]) => options.attemptId)).size).toBe(2);
  });

  it("saves the claim before delivery, ignores another worker and carries the receipt into context", async () => {
    let claim: unknown;
    let duplicate: unknown;
    queued.mockImplementationOnce(async () => {
      const [run] = await repository.listRuns();
      claim = await repository.findStep(run.id, "write");
      duplicate = await new RoutineWorkflowEngine(repository, { executeAction: vi.fn() }).start({
        routine,
        workflow: definition,
        workflowVersionId: "version",
        trigger: {},
        idempotencyKey: "event",
      });
    });
    const run = await approve();
    expect(duplicate).toMatchObject({ id: run.id, status: "running" });
    expect(claim).toMatchObject({ status: "running", attemptCount: 1 });
    expect(deliver).toHaveBeenCalledOnce();
    expect(createAgentTask).toHaveBeenCalledOnce();
    expect(run).toMatchObject({
      status: "completed",
      context: { nodes: { write: { data: { id: "record-1" } } } },
    });
    const step = (await repository.findStep(run.id, "write"))!;
    expect(step).toMatchObject({
      status: "completed",
      output: { status: "created", data: { id: "record-1" } },
    });
    expect(queued.mock.calls[0][0]).toMatchObject({
      attemptId: step.id + ":write",
      idempotencyKey: expect.stringMatching(/^[a-f0-9]{32}$/),
      signal: expect.any(AbortSignal),
    });
    expect((await start()).id).toBe(run.id);
    expect(deliver).toHaveBeenCalledOnce();
  });

  it.each([
    { content: [] },
    { content: [{ type: "text", text: "{}" }] },
    { content: [{ type: "text", text: '{"status":"queued","jobId":"waiting"}' }] },
    { content: [{ type: "text", text: "Saved" }], structuredContent: { status: "unknown" } },
    { content: [], structuredContent: { status: "preview" } },
    {
      content: [],
      structuredContent: {
        status: "created",
        receipt: { status: "unavailable", summary: "No readback", evidence: [], checkedAt: 1 },
      },
    },
    { content: [{ type: "text", text: "Timed out" }], isError: true },
  ] as MCPCallResult[])(
    "stops a run with an unconfirmed action despite onError continue %#",
    async (response) => {
      deliver.mockResolvedValueOnce(response);
      const run = await approve();
      expect(run).toMatchObject({ status: "failed", error: expect.stringMatching(/unconfirmed/i) });
      expect(await repository.findStep(run.id, "write")).toMatchObject({
        status: "failed",
        attemptCount: 1,
        output: { outcome: "unknown" },
      });
      expect(await repository.findStep(run.id, "after")).toMatchObject({ status: "pending" });
      expect(createAgentTask).not.toHaveBeenCalled();
      expect(deliver).toHaveBeenCalledOnce();
      expect((await start()).status).toBe("failed");
      expect(deliver).toHaveBeenCalledOnce();
    },
  );

  it.each([
    { content: [{ type: "text", text: "Created" }], isError: true },
    {
      content: [{ type: "text", text: "Created" }],
      structuredContent: { success: true, ok: false },
    },
    { content: [{ type: "text", text: '{"error":"rejected","success":true}' }] },
    { content: [], structuredContent: { status: "blocked" } },
  ] as MCPCallResult[])(
    "records a known error instead of following the success edge %#",
    async (response) => {
      definition.edges[1].sourceNodeId = "write";
      deliver.mockResolvedValueOnce(response);
      const run = await approve();
      expect(run.status).not.toBe("completed");
      expect(await repository.findStep(run.id, "write")).toMatchObject({
        status: "failed",
        output: { __port: "error" },
      });
      expect(deliver).toHaveBeenCalledOnce();
      expect(createAgentTask).not.toHaveBeenCalled();
    },
  );

  it("never dispatches if the SQLite claim could not be saved", async () => {
    db.exec(`CREATE TRIGGER lose_claim BEFORE UPDATE OF status ON routine_run_steps
      WHEN NEW.node_id='write' AND NEW.status='running' BEGIN SELECT RAISE(IGNORE); END`);
    const run = await approve();
    expect(run.status).toBe("failed");
    expect(await repository.findStep(run.id, "write")).toMatchObject({
      status: "failed",
      attemptCount: 0,
      error: expect.stringMatching(/was not sent/),
    });
    expect(manager.callTool).not.toHaveBeenCalled();
    expect(deliver).not.toHaveBeenCalled();
    expect(createAgentTask).not.toHaveBeenCalled();
  });

  it("rolls back context and does not retry when persisting a sent action's receipt fails", async () => {
    db.exec(`CREATE TRIGGER lose_receipt BEFORE UPDATE OF status ON routine_run_steps
      WHEN NEW.node_id='write' AND NEW.status='completed' BEGIN SELECT RAISE(ABORT,'storage failed'); END`);
    const run = await approve();
    expect(run.status).toBe("failed");
    expect(run.context.nodes).not.toHaveProperty("write");
    expect(await repository.findStep(run.id, "write")).toMatchObject({
      status: "failed",
      output: { outcome: "unknown" },
    });
    expect(deliver).toHaveBeenCalledOnce();
    expect(createAgentTask).not.toHaveBeenCalled();
  });

  it.each(["local", "other worker"] as const)(
    "checks cancellation immediately before a queued connector sends (%s)",
    async (owner) => {
      queued.mockImplementationOnce(async () => {
        const [run] = await repository.listRuns();
        const worker = owner === "local" ? engine : new RoutineWorkflowEngine(repository);
        await worker.cancel(run.id);
      });
      const run = await approve();
      expect(run.status).toBe("cancelled");
      expect(deliver).not.toHaveBeenCalled();
      expect(createAgentTask).not.toHaveBeenCalled();
      expect(queued.mock.calls[0][0].signal?.aborted).toBe(owner === "local");
      expect(await repository.findStep(run.id, "write")).toMatchObject({ status: "cancelled" });
    },
  );

  it("does not deliver after a connector changes during the queue", async () => {
    definition.nodes[1].onError = "fail";
    queued.mockImplementationOnce(async () => {
      vi.mocked(manager.getServerIdForTool).mockReturnValue("replacement");
    });
    const run = await approve();
    expect(run.status).toBe("failed");
    expect(deliver).not.toHaveBeenCalled();
  });

  it("does not start a second agent after an unconfirmed local write", async () => {
    definition.nodes.splice(1, 1);
    definition.edges.splice(0, 1);
    definition.nodes[1].retry = { maxAttempts: 3, initialDelayMs: 0 };
    createAgentTask.mockRejectedValue(new Error("Connection reset"));
    const run = await start();
    expect(run.status).toBe("failed");
    expect(await repository.findStep(run.id, "after")).toMatchObject({
      status: "failed",
      output: { outcome: "unknown" },
    });
    expect(createAgentTask).toHaveBeenCalledOnce();
  });
});
