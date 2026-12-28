import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RoutineWorkflowDefinition } from "../../../../shared/routine-workflow";
import { WORKFLOW_REVIEW_LINK_TTL_MS } from "../../../../shared/routine-workflow";
import type { Routine } from "../../types";

const nativeSqliteAvailable = await import("better-sqlite3")
  .then((module) => {
    try {
      const probe = new module.default(":memory:");
      probe.close();
      return true;
    } catch {
      return false;
    }
  })
  .catch(() => false);

const describeWithSqlite = nativeSqliteAvailable ? describe : describe.skip;

describeWithSqlite("RoutineWorkflowEngine", () => {
  let db: import("better-sqlite3").Database;
  let Repository: typeof import("../repository").RoutineWorkflowStore;
  let Engine: typeof import("../engine").RoutineWorkflowEngine;
  let routine: Routine;

  beforeEach(async () => {
    const Database = (await import("better-sqlite3")).default;
    db = new Database(":memory:");
    ({ RoutineWorkflowStore: Repository } = await import("../repository"));
    ({ RoutineWorkflowEngine: Engine } = await import("../engine"));
    routine = {
      id: "routine-1",
      name: "Workflow",
      enabled: true,
      workspaceId: "workspace-1",
      instructions: "Run workflow",
      prompt: "Run workflow",
      connectors: [],
      executionTarget: { kind: "workspace" },
      contextBindings: {},
      triggers: [{ id: "manual", type: "manual", enabled: true }],
      outputs: [{ kind: "task_only" }],
      approvalPolicy: { mode: "auto_safe" },
      connectorPolicy: { mode: "prefer", connectorIds: [] },
      createdAt: 1,
      updatedAt: 1,
    };
  });

  it("executes a sequence with typed output references", async () => {
    const executeAction = vi.fn(async ({ node, input }) =>
      node.operation === "ai.summarize"
        ? { text: `Summary: ${input.input}` }
        : { received: input.text },
    );
    const repository = new Repository(db);
    const engine = new Engine(repository, { executeAction });
    const definition = sequenceWorkflow();

    const run = await engine.start({
      routine,
      workflow: definition,
      workflowVersionId: "version-1",
      trigger: { body: "Quarterly details" },
      idempotencyKey: "sequence-1",
    });

    expect(run.status).toBe("completed");
    expect(executeAction).toHaveBeenCalledTimes(2);
    expect(executeAction.mock.calls[1][0].input.text).toBe("Summary: Quarterly details");
  });

  it("tells an action where the text substituted into its input came from", async () => {
    const executeAction = vi.fn(async ({ node, input }) =>
      node.operation === "ai.summarize"
        ? { text: `Summary: ${input.input}`, taskId: "summary-task" }
        : node.operation === "sheets.get_contents"
          ? { values: [["A row from a shared sheet."]] }
          : { received: input.text },
    );
    const engine = new Engine(new Repository(db), { executeAction });
    const workflow = sequenceWorkflow();
    // A connector step whose output a later agent step quotes, and one nobody quotes.
    workflow.nodes.push(
      {
        id: "sheet",
        kind: "action",
        operation: "sheets.get_contents",
        name: "Sheet",
        config: { spreadsheetId: "sheet-1", range: "Sheet1!A:B" },
      },
      {
        id: "unused",
        kind: "action",
        operation: "sheets.get_contents",
        name: "Unused",
        config: { spreadsheetId: "sheet-2", range: "Sheet1!A:B" },
      },
      {
        id: "digest",
        kind: "agent",
        operation: "agent.run",
        name: "Digest",
        config: {
          prompt: { $template: "Digest {{sheet.values}} with {{summary.text}}" },
          fixed: "Text the routine's author wrote.",
        },
      },
    );
    workflow.edges.push(
      { id: "third", sourceNodeId: "agent", targetNodeId: "sheet" },
      { id: "fourth", sourceNodeId: "sheet", targetNodeId: "unused" },
      { id: "fifth", sourceNodeId: "unused", targetNodeId: "digest" },
    );

    const run = await engine.start({
      routine,
      workflow,
      workflowVersionId: "version-1",
      trigger: { body: "Quarterly details" },
      idempotencyKey: "sequence-sources",
    });
    expect(run.status).toBe("completed");
    const textFrom = (nodeId: string) =>
      executeAction.mock.calls.find(([call]) => call.node.id === nodeId)![0].textFrom;

    // The first agent step quotes the trigger's payload, and nothing else.
    expect(textFrom("summary")).toEqual({
      taskIds: [],
      stepKinds: [],
      triggerKind: "starter.manual",
    });
    // The second quotes the first step's task.
    expect(textFrom("agent")).toEqual({ taskIds: ["summary-task"], stepKinds: [] });
    // The last quotes an agent step and a connector step, by kind; not the step it never
    // refers to, and not the trigger.
    expect(textFrom("digest")).toEqual({
      taskIds: ["summary-task"],
      stepKinds: ["sheets.get_contents"],
    });
  });

  it("routes condition branches and skips the inactive branch", async () => {
    const executeAction = vi.fn(async ({ node }) => ({ chosen: node.id }));
    const repository = new Repository(db);
    const engine = new Engine(repository, { executeAction });
    const definition: RoutineWorkflowDefinition = {
      version: 1,
      starterNodeId: "starter",
      nodes: [
        { id: "starter", kind: "starter", operation: "starter.manual", name: "Manual", config: {} },
        {
          id: "check",
          kind: "condition",
          operation: "control.condition",
          name: "Check",
          config: { left: { $ref: "trigger.priority" }, operator: "equals", right: "high" },
        },
        {
          id: "yes",
          kind: "agent",
          operation: "agent.run",
          name: "High",
          config: { prompt: "High" },
        },
        {
          id: "no",
          kind: "agent",
          operation: "agent.run",
          name: "Normal",
          config: { prompt: "Normal" },
        },
      ],
      edges: [
        { id: "one", sourceNodeId: "starter", targetNodeId: "check" },
        { id: "two", sourceNodeId: "check", targetNodeId: "yes", sourcePort: "true" },
        { id: "three", sourceNodeId: "check", targetNodeId: "no", sourcePort: "false" },
      ],
    };

    const run = await engine.start({
      routine,
      workflow: definition,
      workflowVersionId: "version-1",
      trigger: { priority: "normal" },
    });
    const steps = repository.listSteps(run.id);

    expect(steps.find((step) => step.nodeId === "yes")?.status).toBe("skipped");
    expect(steps.find((step) => step.nodeId === "no")?.status).toBe("completed");
  });

  it("pauses an external write for approval and resumes once", async () => {
    routine.approvalPolicy = { mode: "confirm_external" };
    const executeAction = vi.fn(async () => ({ messageId: "message-1" }));
    const repository = new Repository(db);
    const engine = new Engine(repository, { executeAction });
    const definition: RoutineWorkflowDefinition = {
      version: 1,
      starterNodeId: "starter",
      nodes: [
        { id: "starter", kind: "starter", operation: "starter.manual", name: "Manual", config: {} },
        {
          id: "email",
          kind: "action",
          operation: "gmail.notify",
          name: "Email",
          config: { to: "ops@example.com", subject: "Review", body: "Ready" },
        },
      ],
      edges: [{ id: "edge", sourceNodeId: "starter", targetNodeId: "email" }],
    };

    const waiting = await engine.start({
      routine,
      workflow: definition,
      workflowVersionId: "version-1",
      trigger: {},
    });
    const step = repository.findStep(waiting.id, "email")!;
    const completed = await engine.respondToApproval({
      routine,
      workflow: definition,
      runId: waiting.id,
      stepId: step.id,
      approved: true,
      reviewDigest: step.reviewDigest,
    });

    expect(waiting.status).toBe("waiting_for_approval");
    expect(completed.status).toBe("completed");
    expect(executeAction).toHaveBeenCalledTimes(1);
  });

  it("pins a browser shortcut to one pending approval and checks expiry server-side on either decision", async () => {
    let clock = 50_000;
    const now = () => clock;
    const executeAction = vi.fn(async () => ({ message: { name: "spaces/ops/messages/one" } }));
    const repository = new Repository(db, now);
    const engine = new Engine(repository, { executeAction, now });
    const workflow = chatDeliveryWorkflow();
    const waiting = await engine.start({ routine, workflow, workflowVersionId: "v1", trigger: {} });
    const step = repository.findStep(waiting.id, "notify")!;
    const decision = {
      routine,
      workflow,
      runId: waiting.id,
      stepId: step.id,
      approvalId: step.approvalId,
      reviewDigest: step.reviewDigest,
      linkedReviewUpdatedAt: step.updatedAt,
      approved: true,
    };
    for (const change of [
      { approvalId: "another" },
      { reviewDigest: "a".repeat(64) },
      { linkedReviewUpdatedAt: clock + 1 },
    ]) {
      await expect(
        engine.respondToApproval({ ...decision, ...change, approved: false }),
      ).rejects.toThrow(/link expired or changed/);
    }
    clock += WORKFLOW_REVIEW_LINK_TTL_MS;
    for (const approved of [false, true]) {
      await expect(engine.respondToApproval({ ...decision, approved })).rejects.toThrow(
        /link expired or changed/,
      );
    }
    expect(repository.getStep(step.id)?.status).toBe("waiting_for_approval");
    expect(executeAction).not.toHaveBeenCalled();
    // The local review itself has no such deadline.
    expect(
      (await engine.respondToApproval({ ...decision, linkedReviewUpdatedAt: undefined })).status,
    ).toBe("completed");
    await expect(engine.respondToApproval(decision)).rejects.toThrow(/link expired or changed/);
    expect(executeAction).toHaveBeenCalledTimes(1);
  });

  it("records one late decision and replays its result after the response is lost", async () => {
    let clock = 10_000;
    const now = () => clock;
    const executeAction = vi.fn(async () => ({ message: { name: "spaces/ops/messages/one" } }));
    const repository = new Repository(db, now);
    const engine = new Engine(repository, { executeAction, now });
    const peer = new Engine(repository, { executeAction, now });
    const definition = chatDeliveryWorkflow();

    const waiting = await engine.start({
      routine,
      workflow: definition,
      workflowVersionId: "v1",
      trigger: {},
    });
    const step = repository.findStep(waiting.id, "notify")!;
    const decision = {
      routine,
      workflow: definition,
      runId: waiting.id,
      stepId: step.id,
      approvalId: step.approvalId,
      reviewDigest: step.reviewDigest,
      approved: true,
    };
    clock += 8 * 60 * 60 * 1_000;
    const results = await Promise.allSettled([
      engine.respondToApproval(decision),
      peer.respondToApproval({ ...decision, approved: false }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((await peer.respondToApproval(decision)).status).toBe("completed");
    expect(executeAction).toHaveBeenCalledTimes(1);
    expect(repository.findStep(waiting.id, "notify")?.output?.message).toEqual({
      name: "spaces/ops/messages/one",
    });
  });

  it("requires a fresh decision to recover a Chat delivery with no receipt", async () => {
    const { WorkflowChatDeliveryUnconfirmedError } = await import("../engine");
    const executeAction = vi
      .fn()
      .mockRejectedValueOnce(new WorkflowChatDeliveryUnconfirmedError("lost connection"))
      .mockResolvedValueOnce({ message: { name: "spaces/ops/messages/one" } });
    const repository = new Repository(db);
    const engine = new Engine(repository, { executeAction });
    const definition = chatDeliveryWorkflow();
    const waiting = await engine.start({
      routine,
      workflow: definition,
      workflowVersionId: "v1",
      trigger: {},
    });
    const step = repository.findStep(waiting.id, "notify")!;
    const decision = {
      routine,
      workflow: definition,
      runId: waiting.id,
      stepId: step.id,
      approvalId: step.approvalId,
      reviewDigest: step.reviewDigest,
      approved: true,
    };

    expect((await engine.respondToApproval(decision)).status).toBe("waiting_for_approval");
    const refreshed = repository.getStep(step.id)!;
    expect(refreshed.approvalId).not.toBe(step.approvalId);
    await expect(engine.respondToApproval(decision)).rejects.toThrow("review changed");
    expect(
      (await engine.respondToApproval({ ...decision, approvalId: refreshed.approvalId })).status,
    ).toBe("completed");
    expect(executeAction.mock.calls.map(([params]) => params.stepId)).toEqual([step.id, step.id]);
  });

  it("shows the resolved action input and refreshes approval when that input changes", async () => {
    routine.approvalPolicy = { mode: "confirm_external" };
    const executeAction = vi.fn(async ({ input }) => ({ messageId: input.to }));
    const repository = new Repository(db);
    const engine = new Engine(repository, { executeAction });
    const definition: RoutineWorkflowDefinition = {
      version: 1,
      starterNodeId: "starter",
      nodes: [
        { id: "starter", kind: "starter", operation: "starter.manual", name: "Manual", config: {} },
        {
          id: "email",
          kind: "action",
          operation: "gmail.notify",
          name: "Email",
          config: {
            to: { $ref: "trigger.recipient" },
            subject: "Review",
            body: "Ready",
          },
        },
      ],
      edges: [{ id: "edge", sourceNodeId: "starter", targetNodeId: "email" }],
    };

    const waiting = await engine.start({
      routine,
      workflow: definition,
      workflowVersionId: "version-1",
      trigger: { recipient: "first@example.com" },
    });
    const initialStep = repository.findStep(waiting.id, "email")!;
    expect(initialStep.input).toMatchObject({ to: "first@example.com", body: "Ready" });
    expect(initialStep.reviewDigest).toMatch(/^[a-f0-9]{64}$/);

    repository.updateRun(waiting.id, {
      context: {
        ...waiting.context,
        trigger: { recipient: "second@example.com" },
        nodes: { starter: { recipient: "second@example.com" } },
      },
    });
    const refreshed = await engine.respondToApproval({
      routine,
      workflow: definition,
      runId: waiting.id,
      stepId: initialStep.id,
      approved: true,
      reviewDigest: initialStep.reviewDigest,
    });
    const refreshedStep = repository.findStep(waiting.id, "email")!;

    expect(refreshed.status).toBe("waiting_for_approval");
    expect(refreshedStep.input).toMatchObject({ to: "second@example.com", body: "Ready" });
    expect(refreshedStep.reviewDigest).not.toBe(initialStep.reviewDigest);
    expect(refreshedStep.error).toMatch(/changed after this review/i);
    expect(executeAction).not.toHaveBeenCalled();

    await expect(
      engine.respondToApproval({
        routine,
        workflow: definition,
        runId: waiting.id,
        stepId: initialStep.id,
        approved: true,
        reviewDigest: initialStep.reviewDigest,
      }),
    ).rejects.toThrow(/review changed/i);
    expect(executeAction).not.toHaveBeenCalled();

    const completed = await engine.respondToApproval({
      routine,
      workflow: definition,
      runId: waiting.id,
      stepId: initialStep.id,
      approved: true,
      reviewDigest: refreshedStep.reviewDigest,
    });
    expect(completed.status).toBe("completed");
    expect(executeAction).toHaveBeenCalledTimes(1);
    expect(executeAction.mock.calls[0][0].input.to).toBe("second@example.com");
  });

  it("blocks approval when review details would be truncated", async () => {
    routine.approvalPolicy = { mode: "confirm_external" };
    const executeAction = vi.fn(async () => ({ ok: true }));
    const repository = new Repository(db);
    const engine = new Engine(repository, { executeAction });
    const definition: RoutineWorkflowDefinition = {
      version: 1,
      starterNodeId: "starter",
      nodes: [
        { id: "starter", kind: "starter", operation: "starter.manual", name: "Manual", config: {} },
        {
          id: "labels",
          kind: "action",
          operation: "gmail.add_labels",
          name: "Apply labels",
          config: {
            messageIds: Array.from({ length: 201 }, (_, index) => `message-${index}`),
            labels: ["archive"],
          },
        },
      ],
      edges: [{ id: "edge", sourceNodeId: "starter", targetNodeId: "labels" }],
    };

    const run = await engine.start({
      routine,
      workflow: definition,
      workflowVersionId: "version-1",
      trigger: {},
    });
    const step = repository.findStep(run.id, "labels")!;

    expect(run.status).toBe("failed");
    expect(step.status).toBe("failed");
    expect(step.error).toMatch(/exceed the review limit/i);
    expect(executeAction).not.toHaveBeenCalled();
  });

  it("requires approval for external writes under auto-safe", async () => {
    const executeAction = vi.fn(async () => ({ messageId: "message-1" }));
    const repository = new Repository(db);
    const engine = new Engine(repository, { executeAction });
    const definition = externalWriteWorkflow();

    const run = await engine.start({
      routine,
      workflow: definition,
      workflowVersionId: "version-1",
      trigger: {},
    });

    expect(run.status).toBe("waiting_for_approval");
    expect(executeAction).not.toHaveBeenCalled();
  });

  it("does not automatically retry external writes", async () => {
    routine.approvalPolicy = { mode: "confirm_external" };
    const executeAction = vi.fn(async () => {
      throw new Error("outcome unknown");
    });
    const repository = new Repository(db);
    const engine = new Engine(repository, { executeAction, sleep: async () => undefined });
    const definition = externalWriteWorkflow();
    definition.nodes[1].retry = { maxAttempts: 3, initialDelayMs: 1 };
    const waiting = await engine.start({
      routine,
      workflow: definition,
      workflowVersionId: "version-1",
      trigger: {},
    });
    const step = repository.findStep(waiting.id, "email")!;

    const failed = await engine.respondToApproval({
      routine,
      workflow: definition,
      runId: waiting.id,
      stepId: step.id,
      approved: true,
      reviewDigest: step.reviewDigest,
    });

    expect(failed.status).toBe("failed");
    expect(executeAction).toHaveBeenCalledTimes(1);
  });

  it("aborts an active action when the run is cancelled", async () => {
    routine.approvalPolicy = { mode: "auto_safe" };
    let observedSignal: AbortSignal | undefined;
    const executeAction = vi.fn(
      ({ signal }: Any) =>
        new Promise<Record<string, unknown>>((_resolve, reject) => {
          observedSignal = signal;
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        }),
    );
    const repository = new Repository(db);
    const engine = new Engine(repository, { executeAction });
    const definition = sequenceWorkflow();
    definition.nodes = definition.nodes.slice(0, 2);
    definition.edges = definition.edges.slice(0, 1);
    const startPromise = engine.start({
      routine,
      workflow: definition,
      workflowVersionId: "version-1",
      trigger: { body: "cancel" },
    });
    await vi.waitFor(() => expect(repository.listRuns()[0]?.status).toBe("running"));

    await engine.cancel(repository.listRuns()[0].id);
    const run = await startPromise;

    expect(observedSignal?.aborted).toBe(true);
    expect(run.status).toBe("cancelled");
  });

  it("redacts sensitive action output from durable run context", async () => {
    const repository = new Repository(db);
    const engine = new Engine(repository, {
      executeAction: vi.fn(async () => ({ apiKey: "secret-value", text: "safe" })),
    });
    const definition = sequenceWorkflow();
    definition.nodes = definition.nodes.slice(0, 2);
    definition.edges = definition.edges.slice(0, 1);

    const run = await engine.start({
      routine,
      workflow: definition,
      workflowVersionId: "version-1",
      trigger: { body: "redact" },
    });

    expect((run.output?.summary as Any)?.apiKey).toBe("[redacted]");
  });

  it("recovers an interrupted step into explicit outcome verification", async () => {
    const repository = new Repository(db);
    const engine = new Engine(repository);
    const definition = externalWriteWorkflow();
    const run = repository.createRun({
      routineId: routine.id,
      workflowVersionId: "version-1",
      triggerNodeId: "starter",
      context: { trigger: {}, nodes: {}, approvedStepIds: ["unused"], dryRun: false },
    });
    repository.initializeSteps(run.id, routine.id, definition.nodes);
    const step = repository.findStep(run.id, "email")!;
    repository.updateStep(step.id, { status: "running", attemptCount: 1 });
    repository.updateRun(run.id, { status: "running", startedAt: 1 });

    const recovered = await engine.recoverInterruptedRun(definition, run.id);

    expect(recovered?.status).toBe("waiting_for_approval");
    expect(repository.getStep(step.id)?.status).toBe("waiting_for_approval");
  });

  it("filters out an item a slow matches pattern cannot finish and keeps the rest", async () => {
    const repository = new Repository(db);
    const engine = new Engine(repository, { executeAction: vi.fn(async () => ({ ok: true })) });
    const crafted = `${"a".repeat(40)}!`;
    const definition: RoutineWorkflowDefinition = {
      version: 1,
      starterNodeId: "starter",
      nodes: [
        { id: "starter", kind: "starter", operation: "starter.manual", name: "Manual", config: {} },
        {
          id: "keep",
          kind: "filter",
          operation: "control.filter",
          name: "Keep",
          // Saved before patterns were checked; runs still accept it.
          config: { items: { $ref: "trigger.lines" }, operator: "matches", value: "(a+)+$" },
        },
      ],
      edges: [{ id: "edge", sourceNodeId: "starter", targetNodeId: "keep" }],
    };

    const started = performance.now();
    const run = await engine.start({
      routine,
      workflow: definition,
      workflowVersionId: "version-1",
      trigger: { lines: ["aaa", crafted, "aaaa"] },
    });

    expect(performance.now() - started).toBeLessThan(2_000);
    expect(run.status).toBe("completed");
    const step = repository.listSteps(run.id).find((candidate) => candidate.nodeId === "keep");
    expect(step?.output).toMatchObject({ items: ["aaa", "aaaa"], count: 2 });
  });

  it("stops a run whose matches checks use up the run's time budget", async () => {
    const repository = new Repository(db);
    const engine = new Engine(repository, { executeAction: vi.fn(async () => ({ ok: true })) });
    const crafted = `${"a".repeat(40)}!`;
    const definition: RoutineWorkflowDefinition = {
      version: 1,
      starterNodeId: "starter",
      nodes: [
        { id: "starter", kind: "starter", operation: "starter.manual", name: "Manual", config: {} },
        {
          id: "loop",
          kind: "foreach",
          operation: "control.foreach",
          name: "Loop",
          config: { items: { $ref: "trigger.lines" } },
          children: [
            {
              id: "check",
              kind: "condition",
              operation: "control.condition",
              name: "Check",
              // The pattern comes from run data, so no save-time check can see it.
              config: {
                left: { $ref: "item" },
                operator: "matches",
                right: { $ref: "trigger.pattern" },
              },
            },
          ],
        },
      ],
      edges: [{ id: "edge", sourceNodeId: "starter", targetNodeId: "loop" }],
    };

    const started = performance.now();
    const run = await engine.start({
      routine,
      workflow: definition,
      workflowVersionId: "version-1",
      trigger: { lines: Array.from({ length: 60 }, () => crafted), pattern: "(a+)+$" },
    });

    // 60 slow checks at 50 ms each would hold the main process for 3 s.
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(run.status).toBe("failed");
    const step = repository.listSteps(run.id).find((candidate) => candidate.nodeId === "loop");
    expect(step?.error).toMatch(/"matches" checks took more than 500 ms in total/);
  });

  it("counts nested loop actions against the total operation budget", async () => {
    const executeAction = vi.fn(async () => ({ ok: true }));
    const repository = new Repository(db);
    const engine = new Engine(repository, { executeAction });
    const definition: RoutineWorkflowDefinition = {
      version: 1,
      starterNodeId: "starter",
      settings: { maxStepCount: 3 },
      nodes: [
        { id: "starter", kind: "starter", operation: "starter.manual", name: "Manual", config: {} },
        {
          id: "loop",
          kind: "foreach",
          operation: "control.foreach",
          name: "Loop",
          config: { items: [1, 2, 3] },
          children: [
            {
              id: "summarize-child",
              kind: "ai",
              operation: "ai.summarize",
              name: "Summarize child",
              config: { input: { $ref: "item" } },
            },
          ],
        },
      ],
      edges: [{ id: "edge", sourceNodeId: "starter", targetNodeId: "loop" }],
    };

    const run = await engine.start({
      routine,
      workflow: definition,
      workflowVersionId: "version-1",
      trigger: {},
    });

    expect(run.status).toBe("failed");
    expect(executeAction).toHaveBeenCalledTimes(2);
  });

  it("retries a failed read action and preserves idempotency", async () => {
    let attempts = 0;
    const executeAction = vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("temporary");
      return { ok: true };
    });
    const repository = new Repository(db);
    const engine = new Engine(repository, { executeAction, sleep: async () => undefined });
    const definition = sequenceWorkflow();
    definition.nodes = definition.nodes.slice(0, 2);
    definition.edges = definition.edges.slice(0, 1);
    definition.nodes[1].retry = { maxAttempts: 2, initialDelayMs: 1 };

    const first = await engine.start({
      routine,
      workflow: definition,
      workflowVersionId: "version-1",
      trigger: { body: "retry" },
      idempotencyKey: "same-event",
    });
    const duplicate = await engine.start({
      routine,
      workflow: definition,
      workflowVersionId: "version-1",
      trigger: { body: "retry" },
      idempotencyKey: "same-event",
    });

    expect(first.status).toBe("completed");
    expect(duplicate.id).toBe(first.id);
    expect(executeAction).toHaveBeenCalledTimes(2);
  });
});

function sequenceWorkflow(): RoutineWorkflowDefinition {
  return {
    version: 1,
    starterNodeId: "starter",
    nodes: [
      { id: "starter", kind: "starter", operation: "starter.manual", name: "Manual", config: {} },
      {
        id: "summary",
        kind: "ai",
        operation: "ai.summarize",
        name: "Summarize",
        config: { input: { $ref: "trigger.body" } },
      },
      {
        id: "agent",
        kind: "agent",
        operation: "agent.run",
        name: "Continue",
        config: { prompt: "Continue", text: { $ref: "summary.text" } },
      },
    ],
    edges: [
      { id: "first", sourceNodeId: "starter", targetNodeId: "summary" },
      { id: "second", sourceNodeId: "summary", targetNodeId: "agent" },
    ],
  };
}

function externalWriteWorkflow(): RoutineWorkflowDefinition {
  return {
    version: 1,
    starterNodeId: "starter",
    nodes: [
      { id: "starter", kind: "starter", operation: "starter.manual", name: "Manual", config: {} },
      {
        id: "email",
        kind: "action",
        operation: "gmail.notify",
        name: "Email",
        config: { to: "ops@example.com", subject: "Review", body: "Ready" },
      },
    ],
    edges: [{ id: "edge", sourceNodeId: "starter", targetNodeId: "email" }],
  };
}

function chatDeliveryWorkflow(): RoutineWorkflowDefinition {
  return {
    version: 1,
    starterNodeId: "starter",
    nodes: [
      { id: "starter", kind: "starter", operation: "starter.manual", name: "Manual", config: {} },
      {
        id: "notify",
        kind: "action",
        operation: "chat.notify",
        name: "Send brief",
        config: { spaceName: "spaces/ops", text: "Unread inbox brief" },
      },
    ],
    edges: [{ id: "one", sourceNodeId: "starter", targetNodeId: "notify" }],
  };
}
