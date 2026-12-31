import { describe, expect, it, vi } from "vitest";

import { AgentDaemon } from "../daemon";
import type { TaskOutputSummary } from "../../../shared/types";
import { PersonalityManager } from "../../settings/personality-manager";
import { ExecutionEnvironmentController } from "../../environments/ExecutionEnvironmentController";

vi.mock("electron", () => ({
  app: {
    getPath: vi.fn().mockReturnValue("/tmp"),
  },
}));

vi.spyOn(PersonalityManager, "recordTaskCompleted").mockImplementation(() => {});

function createDaemonLike() {
  return Object.assign(Object.create(AgentDaemon.prototype), {
    taskRepo: {
      findById: vi.fn().mockReturnValue({
        id: "task-1",
        title: "Task 1",
        status: "executing",
        workspaceId: "workspace-1",
        // Mark as non top-level so relationship memory side-effects are skipped.
        parentTaskId: "parent-task",
        agentType: "sub",
      }),
      update: vi.fn(),
    },
    eventRepo: {
      findByTaskId: vi.fn().mockReturnValue([]),
      updatePayloadById: vi.fn(),
    },
    approvalStore: {
      update: vi.fn(),
    },
    attemptStore: { openForTask: vi.fn().mockReturnValue([]) },
    clearRetryState: vi.fn(),
    activeTasks: new Map(),
    pendingApprovals: new Map(),
    pendingCompletionVerifications: new Set(),
    activeTimelineStageByTask: new Map(),
    failedPlanStepsByTask: new Map(),
    timelineErrorsByTask: new Map(),
    knownPlanStepIdsByTask: new Map(),
    evidenceRefsByTask: new Map(),
    getUnresolvedFailedSteps: vi.fn().mockReturnValue([]),
    getTaskEventsForReplay: vi.fn(function getTaskEventsForReplayStub(this: Any, taskId: string) {
      return this.eventRepo.findByTaskId(taskId);
    }),
    computeTimelineTelemetryFromEvents: vi.fn().mockReturnValue({
      timeline_event_drop_rate: 0,
      timeline_order_violation_rate: 0,
      step_state_mismatch_rate: 0,
      completion_gate_block_count: 0,
      evidence_gate_fail_count: 0,
    }),
    hasEvidenceForKeyClaims: vi.fn().mockReturnValue({ passed: true, keyClaims: [] }),
    clearTimelineTaskState: vi.fn(),
    timelineMetrics: {
      totalEvents: 0,
      droppedEvents: 0,
      orderViolations: 0,
      stepStateMismatches: 0,
      completionGateBlocks: 0,
      evidenceGateFails: 0,
    },
    logEvent: vi.fn(),
    failTask: AgentDaemon.prototype.failTask,
    runQuickQualityPass: vi.fn().mockReturnValue({
      passed: true,
      issues: [],
    }),
    runPostCompletionVerification: vi.fn().mockResolvedValue(undefined),
    runPostTaskEntropySweep: vi.fn().mockResolvedValue(undefined),
    worktreeManager: {
      getSettings: vi.fn().mockReturnValue({
        autoCommitOnComplete: false,
        commitMessagePrefix: "task: ",
      }),
      commitTaskChanges: vi.fn(),
    },
    workspaceRepo: {
      findById: vi.fn(),
    },
    teamOrchestrator: null,
    queueManager: {
      onTaskFinished: vi.fn(),
    },
    releaseComputerUseSession: vi.fn(),
    finishQueueSlot: vi.fn(function (this: Any, taskId: string) {
      this.releaseComputerUseSession(taskId);
      this.queueManager.onTaskFinished(taskId);
    }),
  }) as Any;
}

describe("task computer completion gate", () => {
  it("parks unresolved work without replaying or releasing its computer", async () => {
    const daemon = createDaemonLike();
    daemon.taskRepo.findById.mockReturnValue({
      agentConfig: {
        executionEnvironmentBinding: {
          id: "computer",
          state: "unknown",
          pending: { id: "original-operation" },
          selection: { lifetime: "task" },
        },
      },
    });
    daemon.updateTask = vi.fn();
    daemon.workSessionContractService = { beginWait: vi.fn() };
    expect(await daemon.prepareTaskComputerCompletion("task-1")).toBe(false);
    expect(daemon.updateTask).toHaveBeenCalledWith("task-1", {
      status: "paused",
      terminalStatus: "needs_user_action",
    });
    expect(daemon.workSessionContractService.beginWait).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({ reason: "execution_environment" }),
    );
  });

  it("keeps the turn open while sub-agents still use the task's computer", async () => {
    vi.useFakeTimers();
    const daemon = createDaemonLike();
    // The turn ended before any sub-agent had started the computer.
    const parent: Any = {
      id: "task-1",
      status: "executing",
      agentConfig: { executionEnvironment: { backend: "bot-desktop", lifetime: "task" } },
    };
    const child: Any = {
      id: "child",
      status: "executing",
      agentConfig: { executionEnvironmentParentTaskId: "task-1" },
    };
    daemon.taskRepo.findById.mockImplementation(() => parent);
    daemon.getChildTasks = async (id: string) => (id === "task-1" ? [child] : []);
    daemon.getEffectiveWorkspaceForTask = () => ({ id: "workspace", path: "/tmp" });
    const finish = vi
      .spyOn(ExecutionEnvironmentController.prototype, "finish")
      .mockResolvedValue({ released: true });
    try {
      const ready = vi.fn();
      const completion = daemon.prepareTaskComputerCompletion("task-1").then(ready);
      await vi.advanceTimersByTimeAsync(5000);
      expect(ready).not.toHaveBeenCalled();
      parent.agentConfig.executionEnvironmentBinding = {
        id: "computer",
        state: "ready",
        selection: { lifetime: "task" },
      };
      child.status = "completed";
      await vi.advanceTimersByTimeAsync(1000);
      await completion;
      expect(ready).toHaveBeenCalledWith(true);
      expect(finish).toHaveBeenCalledOnce();

      // Stopped by the person meanwhile: that decision stands.
      child.status = "executing";
      const stopped = daemon.prepareTaskComputerCompletion("task-1");
      daemon.taskRepo.findById.mockImplementation(() => ({ ...parent, status: "cancelled" }));
      await vi.advanceTimersByTimeAsync(1000);
      expect(await stopped).toBe(false);
      expect(finish).toHaveBeenCalledOnce();
    } finally {
      finish.mockRestore();
      vi.useRealTimers();
    }
  });

  it.each([false, true])("gates completion on export and cleanup (fails=%s)", async (fails) => {
    const daemon = createDaemonLike();
    daemon.taskRepo.findById.mockReturnValue({
      agentConfig: {
        executionEnvironmentBinding: {
          id: "computer",
          state: "ready",
          selection: { lifetime: "task" },
        },
      },
    });
    daemon.updateTask = vi.fn();
    daemon.workSessionContractService = { beginWait: vi.fn() };
    daemon.getEffectiveWorkspaceForTask = () => ({ id: "workspace", path: "/tmp" });
    const finish = vi
      .spyOn(ExecutionEnvironmentController.prototype, "finish")
      .mockImplementation(async () => {
        if (fails) throw new Error("Export readback failed");
        return {} as Any;
      });
    const close = vi
      .spyOn(ExecutionEnvironmentController.prototype, "close")
      .mockResolvedValue(undefined);
    try {
      expect(await daemon.prepareTaskComputerCompletion("task-1")).toBe(!fails);
      expect(finish).toHaveBeenCalledOnce();
      expect(close).toHaveBeenCalledOnce();
      expect(daemon.workSessionContractService.beginWait).toHaveBeenCalledTimes(fails ? 1 : 0);
    } finally {
      finish.mockRestore();
      close.mockRestore();
    }
  });
});

describe("application operation completion gate", () => {
  function withApplicationStatus(status: string) {
    const daemon = createDaemonLike();
    daemon.updateTask = vi.fn();
    daemon.workSessionContractService = { beginWait: vi.fn() };
    daemon.applicationExecutionService = {
      repository: {
        list: vi
          .fn()
          .mockResolvedValue([
            { id: "operation", request: { taskId: "task-1", workspaceId: "workspace-1" } },
          ]),
      },
      projection: vi
        .fn()
        .mockReturnValue({ operationId: "operation", status, objective: "Requested work" }),
    };
    return daemon;
  }
  it("keeps a background job pending without labeling it as a required user decision", async () => {
    const daemon = withApplicationStatus("in_progress");
    await daemon.completeTask("task-1", "done");
    expect(daemon.updateTask).toHaveBeenCalledWith("task-1", {
      status: "paused",
      terminalStatus: undefined,
    });
    expect(daemon.workSessionContractService.beginWait).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({ requestId: "application_completion:task-1" }),
    );
    expect(daemon.finishQueueSlot).toHaveBeenCalledWith("task-1");
    expect(daemon.taskRepo.update).not.toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({ status: "completed" }),
    );
  });
  it("requires reconciliation before an unknown effect can be reported as completed", async () => {
    const daemon = withApplicationStatus("unknown");
    await daemon.completeTask("task-1", "done");
    expect(daemon.updateTask).toHaveBeenCalledWith("task-1", {
      status: "paused",
      terminalStatus: "needs_user_action",
    });
    expect(daemon.taskRepo.update).not.toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({ status: "completed" }),
    );
  });
  it("keeps an unverified application result from becoming an OK task outcome", async () => {
    const daemon = withApplicationStatus("unverified");
    await daemon.completeTask("task-1", "done");
    expect(daemon.taskRepo.update).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({ terminalStatus: "partial_success" }),
    );
  });
});

describe("unknown tool outcome completion gate", () => {
  const unknownWrite = {
    id: "attempt-1",
    taskId: "task-1",
    toolName: "write_file",
    argsHash: "hash",
    idempotencyKey: "key-1",
    effect: "write",
    target: "report.md",
    status: "unknown",
    startedAt: 1,
  };

  it("ends needing the user and names the unverified call", async () => {
    const daemon = createDaemonLike();
    daemon.attemptStore.openForTask.mockReturnValue([unknownWrite]);
    await daemon.completeTask("task-1", "Report written.");
    expect(daemon.taskRepo.update).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        terminalStatus: "needs_user_action",
        resultSummary: expect.stringContaining("Not verified: write_file on report.md"),
      }),
    );
  });

  it("completes normally once the call was read back", async () => {
    const daemon = createDaemonLike();
    daemon.attemptStore.openForTask.mockReturnValue([]);
    await daemon.completeTask("task-1", "Report written.");
    expect(daemon.taskRepo.update).not.toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({ terminalStatus: "needs_user_action" }),
    );
  });
});

describe("AgentDaemon.completeTask", () => {
  it("fails required verification at the depth limit instead of silently skipping it", async () => {
    const daemonLike = createDaemonLike();
    daemonLike.runReadOnlyChildTaskAndWait = vi.fn();
    const result = await (AgentDaemon.prototype as Any).runPostCompletionVerification.call(
      daemonLike,
      { id: "task-1", agentType: "main", depth: 3 },
      "done",
      undefined,
      120_000,
      { explicit: true },
    );
    expect(result).toMatchObject({ gated: true, ran: false, verdict: "FAIL", shouldBlock: true });
    expect(daemonLike.runReadOnlyChildTaskAndWait).not.toHaveBeenCalled();
    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-1",
      "verification_failed",
      expect.anything(),
    );
  });

  it("carries policy risk into the actual verifier for neutral task wording", async () => {
    const daemonLike = createDaemonLike();
    daemonLike.runReadOnlyChildTaskAndWait = vi.fn().mockResolvedValue({
      childTaskId: "verifier-risk",
      status: "completed",
      summary: "VERDICT: PARTIAL\nRequired evidence unavailable",
    });
    const parentTask = {
      id: "task-1",
      title: "Review the result",
      prompt: "Check it",
      agentType: "main",
      agentConfig: { verificationAgent: false },
    };
    const result = await (AgentDaemon.prototype as Any).runPostCompletionVerification.call(
      daemonLike,
      parentTask,
      "done",
      undefined,
      120_000,
      { explicit: true, highRisk: true },
    );
    expect(daemonLike.runReadOnlyChildTaskAndWait).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ gated: true, verdict: "PARTIAL", shouldBlock: true });
  });

  it("does not emit verification_passed for a timed-out verifier with stale PASS text", async () => {
    const daemonLike = createDaemonLike();
    daemonLike.runReadOnlyChildTaskAndWait = vi.fn().mockResolvedValue({
      childTaskId: "verifier-timeout",
      status: "timeout",
      summary: "VERDICT: PASS\nUnfinished review",
    });
    const result = await (AgentDaemon.prototype as Any).runPostCompletionVerification.call(
      daemonLike,
      { id: "task-1", title: "Review", prompt: "Check", agentType: "main" },
      "done",
      undefined,
      120_000,
      { explicit: true },
    );
    expect(result).toMatchObject({ verdict: "PARTIAL", incomplete: true, shouldBlock: true });
    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-1",
      "verification_failed",
      expect.objectContaining({
        message: expect.stringContaining("did not complete"),
        verificationVerdict: "PARTIAL",
      }),
    );
    expect(daemonLike.logEvent).not.toHaveBeenCalledWith(
      "task-1",
      "verification_passed",
      expect.anything(),
    );
  });

  it("holds terminal persistence until the required verifier returns", async () => {
    const daemonLike = createDaemonLike();
    daemonLike.taskRepo.findById.mockReturnValue({
      id: "task-1",
      title: "Ship production changes",
      prompt: "Deploy and verify the production API",
      status: "executing",
      workspaceId: "workspace-1",
      agentType: "main",
      agentConfig: { reviewPolicy: "strict" },
    });
    daemonLike.eventRepo.findByTaskId.mockReturnValue([
      {
        id: "mutation-1",
        taskId: "task-1",
        timestamp: Date.now(),
        type: "tool_call",
        payload: { tool: "run_command", input: { command: "npm run deploy" } },
      },
      {
        id: "error-1",
        taskId: "task-1",
        timestamp: Date.now(),
        type: "tool_error",
        payload: { tool: "run_command" },
      },
      {
        id: "error-2",
        taskId: "task-1",
        timestamp: Date.now(),
        type: "tool_error",
        payload: { tool: "run_command" },
      },
      {
        id: "error-3",
        taskId: "task-1",
        timestamp: Date.now(),
        type: "tool_error",
        payload: { tool: "run_command" },
      },
    ]);

    let resolveVerification: ((result: Any) => void) | undefined;
    daemonLike.runPostCompletionVerification = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveVerification = resolve;
        }),
    );
    const outputSummary: TaskOutputSummary = {
      created: ["a", "b", "c", "d", "e", "f"],
      outputCount: 6,
    };

    const completion = AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "done", {
      outputSummary,
      verificationEvidenceBundle: {
        entries: [
          {
            kind: "shell_command",
            ok: true,
            detail: "Verification passed: npm test",
            capturedAt: 1_800_000_000_000,
          },
        ],
      },
    });
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
    await Promise.resolve();

    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        status: "blocked",
        terminalStatus: "awaiting_verification",
      }),
    );
    // Permission evaluation reads storage before the approval row is created (DB6).
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
    expect(daemonLike.logEvent).not.toHaveBeenCalledWith(
      "task-1",
      "task_completed",
      expect.anything(),
    );

    resolveVerification?.({
      gated: true,
      ran: true,
      status: "completed",
      verdict: "PASS",
      report: "VERDICT: PASS\nAll required checks passed.",
      shouldBlock: false,
      childTaskId: "verifier-1",
    });
    await completion;

    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        status: "completed",
        terminalStatus: "ok",
        verificationVerdict: "PASS",
      }),
    );
    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-1",
      "task_completed",
      expect.objectContaining({
        verificationVerdict: "PASS",
        memoryExecutionReceipt: {
          version: 1,
          checks: [
            {
              kind: "shell_command",
              detail: "Verification passed: npm test",
              capturedAt: 1_800_000_000_000,
            },
          ],
        },
      }),
    );
    (PersonalityManager.recordTaskCompleted as Any).mockClear();
  });

  it("retains useful work and blocks success if the required verifier times out", async () => {
    const daemonLike = createDaemonLike();
    daemonLike.taskRepo.findById.mockReturnValue({
      id: "task-1",
      title: "Ship production changes",
      prompt: "Deploy and verify the production API",
      status: "executing",
      workspaceId: "workspace-1",
      agentType: "main",
      agentConfig: { reviewPolicy: "strict" },
    });
    daemonLike.eventRepo.findByTaskId.mockReturnValue([
      {
        id: "mutation-1",
        taskId: "task-1",
        timestamp: Date.now(),
        type: "tool_call",
        payload: { tool: "run_command", input: { command: "npm run deploy" } },
      },
      ...["error-1", "error-2", "error-3"].map((id) => ({
        id,
        taskId: "task-1",
        timestamp: Date.now(),
        type: "tool_error",
        payload: { tool: "run_command" },
      })),
    ]);
    daemonLike.runPostCompletionVerification = (
      AgentDaemon.prototype as Any
    ).runPostCompletionVerification;
    daemonLike.runReadOnlyChildTaskAndWait = vi.fn().mockResolvedValue({
      childTaskId: "verifier-timeout",
      status: "timeout",
      summary: "",
    });

    await AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "Deployed and checked.", {
      outputSummary: { created: ["a", "b", "c", "d", "e", "f"], outputCount: 6 },
      verificationEvidenceBundle: {
        entries: [
          {
            kind: "shell_command",
            ok: true,
            detail: "Verification passed: npm test",
            capturedAt: 1_800_000_000_000,
          },
        ],
      },
    });

    expect(daemonLike.runReadOnlyChildTaskAndWait).toHaveBeenCalledOnce();
    expect(daemonLike.taskRepo.update).toHaveBeenLastCalledWith(
      "task-1",
      expect.objectContaining({
        status: "failed",
        terminalStatus: "failed",
        resultSummary: "Deployed and checked.",
        outcomeReason: "verification_unavailable",
        failureClass: "required_verification",
        verificationVerdict: "PARTIAL",
        verificationReport: expect.stringContaining("timed out"),
      }),
    );
    const completionPayload = daemonLike.logEvent.mock.calls.find(
      (call: unknown[]) => call[1] === "task_completed",
    )?.[2];
    expect(completionPayload).toBeUndefined();
    (PersonalityManager.recordTaskCompleted as Any).mockClear();
  });

  it("clears pending approvals before completing the task", () => {
    const daemonLike = createDaemonLike();
    const rejected = vi.fn();
    const timeoutHandle = setTimeout(() => undefined, 60_000);

    daemonLike.pendingApprovals.set("approval-1", {
      taskId: "task-1",
      approval: { id: "approval-1" },
      resolve: vi.fn(),
      reject: rejected,
      resolved: false,
      timeoutHandle,
    });

    AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "done");

    expect(daemonLike.pendingApprovals.size).toBe(0);
    expect(daemonLike.approvalStore.update).toHaveBeenCalledWith("approval-1", "denied");
    // The denial commits on the host before the task's terminal update (storage slice A's
    // ordering gap, closed by writing it through the daemon's store).
    expect(daemonLike.approvalStore.update.mock.invocationCallOrder[0]).toBeLessThan(
      Math.min(...daemonLike.taskRepo.update.mock.invocationCallOrder),
    );
    expect(daemonLike.logEvent).toHaveBeenCalledWith("task-1", "approval_denied", {
      approvalId: "approval-1",
      reason: "task_ended",
    });
    expect(rejected).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "Task ended before the approval request was resolved.",
      }),
    );

    clearTimeout(timeoutHandle);
  });

  it("reconciles a persisted completed bot row before accepting terminal state", async () => {
    const daemonLike = createDaemonLike();
    const completedTask = {
      id: "task-1",
      title: "Atlas",
      status: "completed",
      workspaceId: "workspace-1",
      agentType: "main",
      agentConfig: { botConversation: true, botTeamId: "team-1" },
    };
    daemonLike.taskRepo.findById.mockImplementation((taskId: string) =>
      taskId === "teammate-1"
        ? {
            id: "teammate-1",
            title: "Scribe",
            status: "executing",
            workspaceId: "workspace-1",
            agentType: "main",
            agentConfig: { botConversation: true, botTeamId: "team-1" },
          }
        : completedTask,
    );
    daemonLike.eventRepo.findByTaskId.mockReturnValue([
      {
        id: "handoff-1",
        taskId: "task-1",
        timestamp: 1,
        type: "agent_message",
        payload: {
          messageId: "handoff-1",
          senderType: "agent",
          deliveryMode: "message",
          deliveryStatus: "delivered",
          botTeamId: "team-1",
          targetTaskId: "teammate-1",
          recipientLabel: "Scribe",
          message: "Find current opportunities.",
        },
      },
    ]);

    await AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "Partial result");

    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        status: "blocked",
        error: "Waiting for Scribe to reply before finishing this conversation.",
      }),
    );
    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-1",
      "task_status",
      expect.objectContaining({ botHandoffWaiting: true }),
    );
    expect(daemonLike.logEvent).not.toHaveBeenCalledWith(
      "task-1",
      "task_completed",
      expect.anything(),
    );
  });

  it("ignores late failures after the task is already completed", async () => {
    const taskState: Any = {
      id: "task-1",
      title: "Task 1",
      status: "executing",
      workspaceId: "workspace-1",
      parentTaskId: "parent-task",
      agentType: "sub",
    };
    const daemonLike = createDaemonLike();
    daemonLike.taskRepo.findById = vi.fn(() => taskState);
    daemonLike.taskRepo.update = vi.fn((_taskId: string, updates: Record<string, unknown>) => {
      Object.assign(taskState, updates);
    });

    AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "done");
    await AgentDaemon.prototype.failTask.call(daemonLike, "task-1", "late failure");

    expect(taskState.status).toBe("completed");
    expect(daemonLike.taskRepo.update).not.toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        status: "failed",
      }),
    );
  });

  it("emits task_completed with optional outputSummary when provided", () => {
    const daemonLike = createDaemonLike();
    const outputSummary: TaskOutputSummary = {
      created: ["artifacts/report.md"],
      modifiedFallback: ["README.md"],
      primaryOutputPath: "artifacts/report.md",
      outputCount: 1,
      folders: ["artifacts"],
    };

    AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "done", {
      terminalStatus: "ok",
      outputSummary,
    });

    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-1",
      "task_completed",
      expect.objectContaining({
        outputSummary,
      }),
    );
  });

  it("persists semanticSummary and verification metadata on completion when provided", () => {
    const daemonLike = createDaemonLike();

    AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "done", {
      terminalStatus: "ok",
      semanticSummary: "Read auth config",
      verificationVerdict: "PASS",
      verificationReport: "Verifier confirmed the result.",
    });

    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        semanticSummary: "Read auth config",
        verificationVerdict: "PASS",
        verificationReport: "Verifier confirmed the result.",
      }),
    );

    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-1",
      "task_completed",
      expect.objectContaining({
        semanticSummary: "Read auth config",
        verificationVerdict: "PASS",
        verificationReport: "Verifier confirmed the result.",
      }),
    );
  });

  it("treats strategy-sourced chat as a normal completion path", () => {
    const daemonLike = createDaemonLike();
    daemonLike.taskRepo.findById.mockReturnValue({
      id: "task-1",
      title: "Task 1",
      status: "executing",
      workspaceId: "workspace-1",
      parentTaskId: "parent-task",
      agentType: "sub",
      agentConfig: {
        executionMode: "chat",
        executionModeSource: "strategy",
        conversationMode: "chat",
      },
    });

    AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "done");

    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-1",
      "task_completed",
      expect.objectContaining({
        message: "Task completed successfully",
      }),
    );
    expect(daemonLike.logEvent).not.toHaveBeenCalledWith(
      "task-1",
      "task_status",
      expect.objectContaining({
        message: "Chat turn completed",
      }),
    );
    expect(daemonLike.queueManager.onTaskFinished).toHaveBeenCalledWith("task-1");
  });

  it("only sends persisted task fields when completing a user chat turn", async () => {
    const { TaskStore } = await import("../../database/repositories");
    const allowed = (TaskStore as unknown as { ALLOWED_UPDATE_FIELDS: Set<string> })
      .ALLOWED_UPDATE_FIELDS;
    const daemonLike = createDaemonLike();
    daemonLike.taskRepo.findById.mockReturnValue({
      id: "task-1",
      title: "Task 1",
      status: "executing",
      workspaceId: "workspace-1",
      createdAt: Date.now() - 1000,
      agentConfig: {
        executionMode: "chat",
        executionModeSource: "user",
        conversationMode: "chat",
      },
    });

    AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "done");

    const updates = (daemonLike.taskRepo.update as Any).mock.calls.map(
      (call: Any[]) => call[1] as Record<string, unknown>,
    );
    expect(updates.length).toBeGreaterThan(0);
    for (const update of updates) {
      expect(Object.keys(update).filter((key) => !allowed.has(key))).toEqual([]);
    }
  });

  it.each([
    ["a team synthesis child", "parent-task", "Final handoff: two findings repaired."],
    ["an interactive chat turn", undefined, undefined],
  ])(
    "keeps the result summary of %s chat completion only for child handoff",
    (_l, parentTaskId, kept) => {
      const daemonLike = createDaemonLike();
      daemonLike.taskRepo.findById.mockReturnValue({
        id: "task-1",
        title: "Synthesis",
        status: "executing",
        workspaceId: "workspace-1",
        createdAt: Date.now() - 1000,
        ...(parentTaskId ? { parentTaskId, agentType: "sub" } : {}),
        agentConfig: {
          executionMode: "chat",
          executionModeSource: "user",
          conversationMode: "chat",
        },
      });

      AgentDaemon.prototype.completeTask.call(
        daemonLike,
        "task-1",
        "Final handoff: two findings repaired.",
      );

      expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
        "task-1",
        expect.objectContaining({ status: "completed", resultSummary: kept }),
      );
    },
  );

  it("keeps outputSummary absent when metadata is not provided", () => {
    const daemonLike = createDaemonLike();

    AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "done");

    const payload = (daemonLike.logEvent as Any).mock.calls[0]?.[2] || {};
    expect(payload.outputSummary).toBeUndefined();
  });

  it("stores computed risk level and emits review gate metadata for balanced policy", () => {
    const daemonLike = createDaemonLike();
    daemonLike.taskRepo.findById.mockReturnValue({
      id: "task-1",
      title: "Task 1",
      prompt: "Run tests and apply code changes",
      status: "executing",
      workspaceId: "workspace-1",
      parentTaskId: "parent-task",
      agentType: "sub",
      agentConfig: {
        reviewPolicy: "balanced",
      },
    });
    daemonLike.eventRepo.findByTaskId.mockReturnValue([
      {
        id: "e1",
        taskId: "task-1",
        timestamp: Date.now(),
        type: "tool_call",
        payload: {
          tool: "run_command",
          input: { command: "npm install" },
        },
      },
      {
        id: "e2",
        taskId: "task-1",
        timestamp: Date.now(),
        type: "tool_error",
        payload: { tool: "run_command", error: "failed" },
      },
      {
        id: "e3",
        taskId: "task-1",
        timestamp: Date.now(),
        type: "tool_error",
        payload: { tool: "run_command", error: "failed" },
      },
      {
        id: "e4",
        taskId: "task-1",
        timestamp: Date.now(),
        type: "tool_error",
        payload: { tool: "run_command", error: "failed" },
      },
    ]);

    AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "done");

    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        riskLevel: "medium",
      }),
    );

    const taskCompletedPayload = (daemonLike.logEvent as Any).mock.calls.find(
      (call: unknown[]) => call[1] === "task_completed",
    )?.[2];
    expect(taskCompletedPayload.reviewPolicy).toBe("balanced");
    expect(taskCompletedPayload.reviewGate).toEqual(
      expect.objectContaining({
        tier: "medium",
      }),
    );
  });

  it("auto-applies balanced review to high-risk code tasks without a review policy", () => {
    const highRiskEvents = [
      { tool: "run_command", input: { command: "npm install" } },
      ...["a", "b", "c", "d", "e", "f"].map((name) => ({ path: `${name}.ts` })),
    ]
      .map((entry, index) =>
        "tool" in entry
          ? { id: `c${index}`, type: "tool_call", payload: entry }
          : { id: `f${index}`, type: "file_modified", payload: entry },
      )
      .concat(
        [1, 2, 3].map((index) => ({
          id: `err${index}`,
          type: "tool_error",
          payload: { tool: "run_command", error: "failed" },
        })) as Any[],
      )
      .map((event) => ({ ...event, taskId: "task-1", timestamp: Date.now() }));
    const run = (agentConfig: Record<string, unknown>, events: unknown[]) => {
      const daemonLike = createDaemonLike();
      daemonLike.taskRepo.findById.mockReturnValue({
        id: "task-1",
        title: "Implement feature",
        prompt: "Implement feature and run tests before finishing",
        status: "executing",
        workspaceId: "workspace-1",
        parentTaskId: "parent-task",
        agentType: "sub",
        agentConfig,
      });
      daemonLike.eventRepo.findByTaskId.mockReturnValue(events);
      AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "done");
      const payload = (daemonLike.logEvent as Any).mock.calls.find(
        (call: unknown[]) => call[1] === "task_completed",
      )?.[2];
      return { payload, daemonLike };
    };

    const prevAuto = process.env.COWORK_REVIEW_POLICY_ENABLE_AUTO;
    delete process.env.COWORK_REVIEW_POLICY_ENABLE_AUTO;
    try {
      const high = run({ taskDomain: "code" }, highRiskEvents);
      expect(high.payload.reviewPolicy).toBe("balanced");
      expect(high.payload.reviewGate).toMatchObject({ tier: "high", runVerificationAgent: true });
      // The auto policy is a reviewer, not a post-task entropy sweep.
      expect(high.daemonLike.runPostTaskEntropySweep).not.toHaveBeenCalled();

      const low = run({ taskDomain: "code" }, []);
      expect(low.payload.reviewPolicy).toBe("off");
      expect(low.daemonLike.runQuickQualityPass).not.toHaveBeenCalled();

      const optedOut = run({ taskDomain: "code", reviewPolicy: "off" }, highRiskEvents);
      expect(optedOut.payload.reviewPolicy).toBe("off");

      process.env.COWORK_REVIEW_POLICY_ENABLE_AUTO = "false";
      expect(run({ taskDomain: "code" }, highRiskEvents).payload.reviewPolicy).toBe("off");
    } finally {
      if (prevAuto === undefined) delete process.env.COWORK_REVIEW_POLICY_ENABLE_AUTO;
      else process.env.COWORK_REVIEW_POLICY_ENABLE_AUTO = prevAuto;
    }
  });

  it("emits key-claim evidence attachment event when evidence refs exist", () => {
    const daemonLike = createDaemonLike();
    daemonLike.hasEvidenceForKeyClaims.mockReturnValue({
      passed: true,
      keyClaims: ["Median compensation is higher than the current offer."],
    });
    daemonLike.evidenceRefsByTask.set(
      "task-1",
      new Map([
        [
          "evidence-1",
          {
            evidenceId: "evidence-1",
            sourceType: "url",
            sourceUrlOrPath: "https://example.com/comp-survey",
            snippet: "Median total compensation is $500k.",
            capturedAt: Date.now(),
          },
        ],
      ]),
    );

    AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "done");

    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-1",
      "timeline_evidence_attached",
      expect.objectContaining({
        gate: "key_claim_evidence_gate",
        keyClaims: ["Median compensation is higher than the current offer."],
      }),
    );
  });

  it("ignores numbered section scaffolding when extracting key claims", () => {
    const daemonLike = createDaemonLike();

    const keyClaims = (AgentDaemon.prototype as Any).extractKeyClaimSentences.call(
      daemonLike,
      [
        "1. Fascinations",
        "- Missing owner, next action, and deadline in routine status reports",
        "2. Useful tools",
        "- Tight update template: decision, owner, due date, next action",
        "3. Signals to watch",
        "- More pushback on status updates",
        "4. Next experiment",
        "- Score updates for state change vs. activity log for 7 days",
      ].join("\n"),
    );

    expect(keyClaims).toEqual([]);
  });

  it("keeps factual claims on separate unpunctuated list items independent", () => {
    const daemonLike = createDaemonLike();

    const keyClaims = (AgentDaemon.prototype as Any).extractKeyClaimSentences.call(
      daemonLike,
      ["- The report has 4 files", "- The plan has 2 tasks"].join("\n"),
    );

    expect(keyClaims).toEqual(["The report has 4 files", "The plan has 2 tasks"]);
  });

  it("still extracts concrete dated or measured statements as key claims", () => {
    const daemonLike = createDaemonLike();

    const keyClaims = (AgentDaemon.prototype as Any).extractKeyClaimSentences.call(
      daemonLike,
      "The due date is 2026-04-13 and the exported file is 585 bytes.",
    );

    expect(keyClaims).toEqual(["The due date is 2026-04-13 and the exported file is 585 bytes."]);
  });

  it("keeps markdown table rows from collapsing into one factual claim", () => {
    const daemonLike = createDaemonLike();

    const keyClaims = (AgentDaemon.prototype as Any).extractKeyClaimSentences.call(
      daemonLike,
      [
        "## Validated run-of-show",
        "| Time | Duration | Segment | Owner |",
        "|---|---|---|---|",
        "| 10:00–10:03 | 3 minutes | Welcome | Maya |",
        "| 10:03–10:08 | 5 minutes | Introduction | Maya |",
        "The agenda is 45 minutes long.",
      ].join("\n"),
    );

    expect(keyClaims).toEqual(["The agenda is 45 minutes long."]);
  });

  it("does not downgrade low-risk planning work when explicit evidence is not required", () => {
    const daemonLike = createDaemonLike();
    daemonLike.taskRepo.findById.mockReturnValue({
      id: "task-1",
      title: "Webinar run-of-show",
      prompt: "Create a 45-minute webinar plan using the supplied speaker and topic details.",
      status: "executing",
      workspaceId: "workspace-1",
      parentTaskId: "parent-task",
      agentType: "sub",
      agentConfig: { reviewPolicy: "balanced" },
    });
    daemonLike.hasEvidenceForKeyClaims.mockReturnValue({
      passed: false,
      keyClaims: ["The agenda is 45 minutes long."],
    });

    AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "The agenda is 45 minutes long.");

    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({ status: "completed", terminalStatus: "ok" }),
    );
    expect(daemonLike.logEvent).not.toHaveBeenCalledWith(
      "task-1",
      "timeline_step_updated",
      expect.objectContaining({ stepId: "evidence_gate:key_claims", status: "blocked" }),
    );
    expect(daemonLike.timelineMetrics.evidenceGateFails).toBe(0);
  });

  it("treats successful structured verification evidence as satisfying the key-claim gate", () => {
    const daemonLike = createDaemonLike();

    const evidenceCheck = (AgentDaemon.prototype as Any).hasEvidenceForKeyClaims.call(
      daemonLike,
      "task-1",
      "The exported file is 585 bytes.",
      {
        entries: [
          {
            kind: "file_exists",
            ok: true,
            detail: "deliverables/report.md exists",
            capturedAt: Date.now(),
          },
        ],
      },
    );

    expect(evidenceCheck).toEqual({
      passed: true,
      keyClaims: ["The exported file is 585 bytes."],
    });
  });

  it("accepts exact local file claims backed by a successful complete read", () => {
    const daemonLike = createDaemonLike();
    const evidenceEvents = [
      {
        id: "event-read-file",
        taskId: "task-1",
        timestamp: Date.now(),
        type: "timeline_step_updated",
        legacyType: "tool_result",
        schemaVersion: 2,
        payload: {
          tool: "read_file",
          envelope: {
            toolName: "read_file",
            status: "success",
            structuredData: {
              path: "qa-shell-write-fix-live-20260922.txt",
              content: "SHELL_WRITE_FIXED",
              size: 17,
              truncated: false,
              window: { start: 0, end: 17, total: 17 },
            },
          },
        },
      },
    ];

    const evidenceCheck = (AgentDaemon.prototype as Any).hasEvidenceForKeyClaims.call(
      daemonLike,
      "task-1",
      "The file contains exactly `SHELL_WRITE_FIXED` (17 bytes).",
      undefined,
      evidenceEvents,
    );

    expect(evidenceCheck).toEqual({
      passed: true,
      keyClaims: ["The file contains exactly `SHELL_WRITE_FIXED` (17 bytes)."],
    });
  });

  it("accepts a readback byte-count claim backed by a successful complete read", () => {
    const daemonLike = createDaemonLike();
    const evidenceEvents = [
      {
        id: "event-read-file",
        taskId: "task-1",
        timestamp: Date.now(),
        type: "timeline_step_updated",
        legacyType: "tool_result",
        schemaVersion: 2,
        payload: {
          tool: "read_file",
          envelope: {
            toolName: "read_file",
            status: "success",
            structuredData: {
              path: "shell-only-pass.txt",
              content: "SHELL_ONLY_PASS_OK\n",
              size: 19,
              truncated: false,
              window: { start: 0, end: 19, total: 19 },
            },
          },
        },
      },
    ];

    const evidenceCheck = (AgentDaemon.prototype as Any).hasEvidenceForKeyClaims.call(
      daemonLike,
      "task-1",
      "Readback verified it is **19 bytes**.",
      undefined,
      evidenceEvents,
    );

    expect(evidenceCheck).toEqual({
      passed: true,
      keyClaims: ["Readback verified it is **19 bytes**."],
    });
  });

  it("accepts a rounded calculation when its operands come from a complete file read", () => {
    const daemonLike = createDaemonLike();
    const evidenceEvents = [
      {
        id: "event-read-file",
        taskId: "task-1",
        timestamp: Date.now(),
        type: "timeline_step_updated",
        legacyType: "tool_result",
        schemaVersion: 2,
        payload: {
          tool: "read_file",
          envelope: {
            toolName: "read_file",
            status: "success",
            structuredData: {
              path: "weekly-active-teams.csv",
              content: "week,teams\nSep 1,128\nSep 8,134\nSep 15,131\nSep 22,149\n",
              size: 58,
              truncated: false,
              window: { start: 0, end: 58, total: 58 },
            },
          },
        },
      },
    ];

    const evidenceCheck = (AgentDaemon.prototype as Any).hasEvidenceForKeyClaims.call(
      daemonLike,
      "task-1",
      "Percent change: (149 − 128) / 128 × 100 = 16.4% increase.",
      undefined,
      evidenceEvents,
    );

    expect(evidenceCheck).toEqual({
      passed: true,
      keyClaims: ["Percent change: (149 − 128) / 128 × 100 = 16.4% increase."],
    });
  });

  it("rejects calculations with unsupported operands or a result that does not match", () => {
    const daemonLike = createDaemonLike();
    const evidenceEvent = {
      id: "event-read-file",
      taskId: "task-1",
      timestamp: Date.now(),
      type: "timeline_step_updated",
      legacyType: "tool_result",
      schemaVersion: 2,
      payload: {
        tool: "read_file",
        envelope: {
          toolName: "read_file",
          status: "success",
          structuredData: {
            path: "weekly-active-teams.csv",
            content: "week,teams\nSep 1,128\nSep 8,134\nSep 15,131\nSep 22,149\n",
            size: 58,
            truncated: false,
            window: { start: 0, end: 58, total: 58 },
          },
        },
      },
    };
    const check = (claim: string, read = evidenceEvent) =>
      (AgentDaemon.prototype as Any).hasEvidenceForKeyClaims.call(
        daemonLike,
        "task-1",
        claim,
        undefined,
        [read],
      );

    expect(check("Percent change: (149 − 128) / 128 × 100 = 15.4% increase.").passed).toBe(false);
    expect(check("Percent change: (149 − 127) / 127 × 100 = 17.3% increase.").passed).toBe(false);
    expect(
      check("Percent change: (149 − 128) / 128 × 100 = 16.4% increase.", {
        ...evidenceEvent,
        payload: {
          ...evidenceEvent.payload,
          envelope: {
            ...evidenceEvent.payload.envelope,
            structuredData: {
              ...evidenceEvent.payload.envelope.structuredData,
              truncated: true,
            },
          },
        },
      }).passed,
    ).toBe(false);
  });

  it("matches an implicit output reference and requested trailing newline to its file read", () => {
    const daemonLike = createDaemonLike();
    const evidenceEvents = [
      {
        id: "event-read-file",
        taskId: "task-1",
        timestamp: Date.now(),
        type: "timeline_step_updated",
        legacyType: "tool_result",
        schemaVersion: 2,
        payload: {
          tool: "read_file",
          envelope: {
            toolName: "read_file",
            status: "success",
            structuredData: {
              path: "shell-only-final.txt",
              content: "SHELL_LEDGER_OK\n",
              size: 16,
              truncated: false,
              window: { start: 0, end: 16, total: 16 },
            },
          },
        },
      },
    ];

    const evidenceCheck = (AgentDaemon.prototype as Any).hasEvidenceForKeyClaims.call(
      daemonLike,
      "task-1",
      "Created and verified `shell-only-final.txt`. It contains exactly `SHELL_LEDGER_OK` followed by one newline and is 16 bytes.",
      undefined,
      evidenceEvents,
    );

    expect(evidenceCheck).toEqual({
      passed: true,
      keyClaims: ["It contains exactly `SHELL_LEDGER_OK` followed by one newline and is 16 bytes."],
    });
  });

  it("does not accept local file claims when the read is incomplete or does not match", () => {
    const daemonLike = createDaemonLike();
    const makeReadEvent = (content: string, size: number, truncated = false) => ({
      id: "event-read-file",
      taskId: "task-1",
      timestamp: Date.now(),
      type: "timeline_step_updated",
      legacyType: "tool_result",
      schemaVersion: 2,
      payload: {
        tool: "read_file",
        envelope: {
          toolName: "read_file",
          status: "success",
          structuredData: {
            path: "qa-shell-write-fix-live-20260922.txt",
            content,
            size,
            truncated,
            window: { start: 0, end: content.length, total: size },
          },
        },
      },
    });
    const check = (claim: string, event: ReturnType<typeof makeReadEvent>) =>
      (AgentDaemon.prototype as Any).hasEvidenceForKeyClaims.call(
        daemonLike,
        "task-1",
        claim,
        undefined,
        [event],
      );

    expect(
      check(
        "The file contains exactly `SHELL_WRITE_FIXED` (17 bytes).",
        makeReadEvent("SHELL_WRITE_FIXED", 17, true),
      ).passed,
    ).toBe(false);
    expect(
      check(
        "The file contains exactly `SHELL_WRITE_FIXED` (17 bytes).",
        makeReadEvent("OTHER_CONTENT", 13),
      ).passed,
    ).toBe(false);
    expect(
      check(
        "The file contains exactly `SHELL_WRITE_FIXED` (17 bytes).",
        makeReadEvent("SHELL_WRITE_FIXED\n", 17),
      ).passed,
    ).toBe(false);
    const citedRead = makeReadEvent("hello world", 11);
    expect(
      check(
        "The file `qa-shell-write-fix-live-20260922.txt` contains exactly `hello` and is 11 bytes.",
        citedRead,
      ).passed,
    ).toBe(false);
    expect(
      check(
        "The file `qa-shell-write-fix-live-20260922.txt` contains `hello` and is 999 bytes.",
        citedRead,
      ).passed,
    ).toBe(false);
    expect(
      check(
        "The file `qa-shell-write-fix-live-20260922.txt` contains `hello` and is 11 bytes.",
        citedRead,
      ).passed,
    ).toBe(true);
    expect(check("The due date is 2026-09-22.", makeReadEvent("2026-09-22", 10)).passed).toBe(
      false,
    );
  });

  it("accepts markdown-linked source notes as inline evidence for key claims", () => {
    const daemonLike = createDaemonLike();

    const evidenceCheck = (AgentDaemon.prototype as Any).hasEvidenceForKeyClaims.call(
      daemonLike,
      "task-1",
      [
        "The exported file is 585 bytes.",
        "Sources: [dev log](/Users/alex/Downloads/app/cowork/logs/dev-latest.log:12)",
      ].join("\n"),
    );

    expect(evidenceCheck).toEqual({
      passed: true,
      keyClaims: ["The exported file is 585 bytes."],
    });
  });

  it("passes verification evidence through to the key-claim gate during completion", () => {
    const daemonLike = createDaemonLike();
    const verificationEvidenceBundle = {
      entries: [{ kind: "shell_command", ok: true, detail: "ok", capturedAt: Date.now() }],
    };

    AgentDaemon.prototype.completeTask.call(
      daemonLike,
      "task-1",
      "The exported file is 585 bytes.",
      {
        verificationEvidenceBundle,
      },
    );

    expect(daemonLike.hasEvidenceForKeyClaims).toHaveBeenCalledWith(
      "task-1",
      "The exported file is 585 bytes.",
      verificationEvidenceBundle,
      expect.any(Array),
    );
  });

  it("records a bounded runtime receipt after completion, without learning from summary claims", async () => {
    const daemonLike = createDaemonLike();
    const capturedAt = Date.now();
    await AgentDaemon.prototype.completeTask.call(
      daemonLike,
      "task-1",
      "Everything was deployed and verified.",
      {
        terminalStatus: "ok",
        verificationEvidenceBundle: {
          entries: [
            {
              kind: "http_head",
              ok: true,
              detail: "HTTP 200 for https://example.test/health",
              capturedAt,
            },
          ],
        },
      },
    );
    const payload = daemonLike.logEvent.mock.calls.find(
      (call: unknown[]) => call[1] === "task_completed",
    )?.[2];
    expect(payload?.memoryExecutionReceipt).toEqual({
      version: 1,
      checks: [
        { kind: "http_head", detail: "HTTP 200 for https://example.test/health", capturedAt },
      ],
    });

    const unsupported = createDaemonLike();
    await AgentDaemon.prototype.completeTask.call(
      unsupported,
      "task-1",
      "Everything was deployed and verified.",
    );
    const unsupportedPayload = unsupported.logEvent.mock.calls.find(
      (call: unknown[]) => call[1] === "task_completed",
    )?.[2];
    expect(unsupportedPayload).toBeDefined();
    expect(unsupportedPayload).not.toHaveProperty("memoryExecutionReceipt");
  });

  it("emits final downgraded terminal status after strict quality gate failure", () => {
    const daemonLike = createDaemonLike();
    daemonLike.taskRepo.findById.mockReturnValue({
      id: "task-1",
      title: "Task 1",
      prompt: "Summarize the current task state",
      status: "executing",
      workspaceId: "workspace-1",
      parentTaskId: "parent-task",
      agentType: "sub",
      agentConfig: {
        reviewPolicy: "strict",
      },
    });
    daemonLike.runQuickQualityPass.mockReturnValue({
      passed: false,
      issues: ["strict_mode_requires_more_complete_summary"],
    });

    AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "done");

    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        terminalStatus: "partial_success",
        failureClass: "contract_error",
      }),
    );

    const taskCompletedPayload = (daemonLike.logEvent as Any).mock.calls.find(
      (call: unknown[]) => call[1] === "task_completed",
    )?.[2];
    expect(taskCompletedPayload.terminalStatus).toBe("partial_success");
    expect(taskCompletedPayload.failureClass).toBe("contract_error");
    expect(taskCompletedPayload.message).toContain("partial results");
  });

  it("blocks completion when non-waived failed steps remain", () => {
    const daemonLike = createDaemonLike();
    daemonLike.getUnresolvedFailedSteps.mockReturnValue(["step:verify", "step:build"]);

    AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "done", {
      waiveFailedStepIds: ["step:verify"],
    });

    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        status: "failed",
        error: expect.stringContaining("step:build"),
      }),
    );
    const timelineErrorPayload = (daemonLike.logEvent as Any).mock.calls.find(
      (call: unknown[]) => call[1] === "timeline_error",
    )?.[2];
    expect(timelineErrorPayload.unresolvedFailedSteps).toEqual(["step:build"]);
    expect(timelineErrorPayload.waivedFailedStepIds).toEqual(["step:verify"]);
  });

  it("allows completion when all unresolved failed steps are waived", () => {
    const daemonLike = createDaemonLike();
    daemonLike.getUnresolvedFailedSteps.mockReturnValue(["step:verify"]);

    AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "done", {
      terminalStatus: "partial_success",
      failureClass: "contract_error",
      waiveFailedStepIds: ["step:verify"],
    });

    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        status: "completed",
        terminalStatus: "partial_success",
        failureClass: "contract_error",
      }),
    );
    expect(daemonLike.taskRepo.update).not.toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        status: "failed",
      }),
    );
  });

  it("allows completion when failed steps were recovered by alternate plan steps", () => {
    const daemonLike = createDaemonLike();
    daemonLike.getUnresolvedFailedSteps.mockReturnValue(["step:run-command"]);

    AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "The command succeeded.", {
      recoveredFailedStepIds: ["run-command"],
    });

    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        status: "completed",
        terminalStatus: "ok",
        error: null,
      }),
    );
    expect(daemonLike.taskRepo.update).not.toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        status: "failed",
      }),
    );
    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-1",
      "timeline_step_updated",
      expect.objectContaining({
        stepId: "completion_gate:recovered_failures",
        status: "completed",
        recoveredFailedStepIds: ["step:run-command"],
      }),
    );
  });

  it("does not block completion for failed tool-lane steps", () => {
    const daemonLike = createDaemonLike();
    daemonLike.failedPlanStepsByTask.set("task-1", new Set(["tool_lane:step:use-1"]));
    daemonLike.knownPlanStepIdsByTask.set("task-1", new Set(["tool_lane:step:use-1"]));
    daemonLike.normalizeStepIdForPlanTracking =
      AgentDaemon.prototype["normalizeStepIdForPlanTracking"];
    daemonLike.isSyntheticNonPlanStepId = AgentDaemon.prototype["isSyntheticNonPlanStepId"];
    daemonLike.isKnownPlanStepId = AgentDaemon.prototype["isKnownPlanStepId"];
    daemonLike.getUnresolvedFailedSteps = AgentDaemon.prototype["getUnresolvedFailedSteps"];

    AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "done", {
      terminalStatus: "partial_success",
      failureClass: "contract_error",
    });

    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        status: "completed",
        terminalStatus: "partial_success",
        failureClass: "contract_error",
      }),
    );
    expect(daemonLike.taskRepo.update).not.toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        status: "failed",
      }),
    );
  });

  it("blocks completion when mutation-required failures are reported by executor metadata", () => {
    const daemonLike = createDaemonLike();
    daemonLike.getUnresolvedFailedSteps.mockReturnValue([]);

    AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "done", {
      terminalStatus: "partial_success",
      failedMutationRequiredStepIds: ["step:build"],
      terminalStatusReason: "contract_unmet_write_required",
    });

    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        status: "failed",
        terminalStatus: "failed",
        failureClass: "contract_unmet_write_required",
      }),
    );
    const timelineErrorPayload = (daemonLike.logEvent as Any).mock.calls.find(
      (call: unknown[]) => call[1] === "timeline_error",
    )?.[2];
    expect(timelineErrorPayload.failedMutationRequiredStepIds).toEqual(["step:build"]);
  });

  it("auto-waives non-mutation failed steps for soft-deadline best-effort completion", () => {
    const daemonLike = createDaemonLike();
    daemonLike.failedPlanStepsByTask.set("task-1", new Set(["1"]));
    daemonLike.knownPlanStepIdsByTask.set("task-1", new Set(["1"]));
    daemonLike.normalizeStepIdForPlanTracking =
      AgentDaemon.prototype["normalizeStepIdForPlanTracking"];
    daemonLike.isSyntheticNonPlanStepId = AgentDaemon.prototype["isSyntheticNonPlanStepId"];
    daemonLike.isKnownPlanStepId = AgentDaemon.prototype["isKnownPlanStepId"];
    daemonLike.getUnresolvedFailedSteps = AgentDaemon.prototype["getUnresolvedFailedSteps"];

    AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "partial", {
      terminalStatus: "partial_success",
      failureClass: "optional_enrichment",
      terminalStatusReason:
        "Soft deadline reached during execution. Finalizing with best-effort answer.",
    });

    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        status: "completed",
        terminalStatus: "partial_success",
      }),
    );
    expect(daemonLike.taskRepo.update).not.toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({ status: "failed" }),
    );
  });

  it("preserves explicit failed terminal metadata from executor finalization", () => {
    const daemonLike = createDaemonLike();
    daemonLike.getUnresolvedFailedSteps.mockReturnValue([]);

    AgentDaemon.prototype.completeTask.call(
      daemonLike,
      "task-1",
      "Cannot verify required evidence.",
      {
        terminalStatus: "failed",
        terminalKind: "failed",
        failureClass: "required_verification",
        failedStepIds: ["step:verify"],
        terminalStatusReason: "Task missing required verification evidence.",
        outputSummary: {
          outputCount: 1,
          textOutputCount: 1,
        },
      },
    );

    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        status: "failed",
        terminalStatus: "failed",
        failureClass: "required_verification",
      }),
    );
    expect(daemonLike.taskRepo.update).not.toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        status: "completed",
        terminalStatus: "ok",
      }),
    );
    const terminalPayload = (daemonLike.logEvent as Any).mock.calls.find(
      (call: unknown[]) => call[1] === "task_status",
    )?.[2];
    expect(terminalPayload).toEqual(
      expect.objectContaining({
        status: "failed",
        terminalStatus: "failed",
        terminalKind: "failed",
        failureClass: "required_verification",
        failedStepIds: ["step:verify"],
        message: "Task failed",
      }),
    );
  });

  it("does not downgrade explicit failed terminal metadata when completion gates fail", () => {
    const daemonLike = createDaemonLike();
    daemonLike.taskRepo.findById.mockReturnValue({
      id: "task-1",
      title: "Task 1",
      prompt: "Verify required output evidence",
      status: "executing",
      workspaceId: "workspace-1",
      parentTaskId: "parent-task",
      agentType: "sub",
      agentConfig: {
        reviewPolicy: "strict",
      },
    });
    daemonLike.getUnresolvedFailedSteps.mockReturnValue([]);
    daemonLike.runQuickQualityPass.mockReturnValue({
      passed: false,
      issues: ["strict_mode_requires_more_complete_summary"],
    });
    daemonLike.hasEvidenceForKeyClaims.mockReturnValue({
      passed: false,
      keyClaims: ["The required verification passed."],
    });

    AgentDaemon.prototype.completeTask.call(
      daemonLike,
      "task-1",
      "Cannot verify required evidence.",
      {
        terminalStatus: "failed",
        terminalKind: "failed",
        failureClass: "required_verification",
        failedStepIds: ["step:verify"],
        terminalStatusReason: "Task missing required verification evidence.",
        outputSummary: {
          outputCount: 1,
          textOutputCount: 1,
        },
      },
    );

    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        status: "failed",
        terminalStatus: "failed",
        failureClass: "required_verification",
      }),
    );
    expect(daemonLike.taskRepo.update).not.toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        status: "completed",
        terminalStatus: "partial_success",
        failureClass: "contract_error",
      }),
    );
    const terminalPayload = (daemonLike.logEvent as Any).mock.calls.find(
      (call: unknown[]) => call[1] === "task_status",
    )?.[2];
    expect(terminalPayload).toEqual(
      expect.objectContaining({
        status: "failed",
        terminalStatus: "failed",
        terminalKind: "failed",
        failureClass: "required_verification",
        failedStepIds: ["step:verify"],
        message: "Task failed",
      }),
    );
  });

  it("treats terminalKind failed as an explicit failed terminal outcome", () => {
    const daemonLike = createDaemonLike();
    daemonLike.getUnresolvedFailedSteps.mockReturnValue([]);

    AgentDaemon.prototype.completeTask.call(
      daemonLike,
      "task-1",
      "Cannot verify required evidence.",
      {
        terminalStatus: "ok",
        terminalKind: "failed",
        failureClass: "required_verification",
      },
    );

    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        status: "failed",
        terminalStatus: "failed",
        failureClass: "required_verification",
      }),
    );
    const terminalPayload = (daemonLike.logEvent as Any).mock.calls.find(
      (call: unknown[]) => call[1] === "task_status",
    )?.[2];
    expect(terminalPayload).toEqual(
      expect.objectContaining({
        status: "failed",
        terminalStatus: "failed",
        message: "Task failed",
      }),
    );
  });

  it("does not run completion-only side effects for explicit failed terminal outcomes", async () => {
    const daemonLike = createDaemonLike();
    daemonLike.taskRepo.findById.mockReturnValue({
      id: "task-1",
      title: "Task 1",
      prompt:
        "Run tests, edit files, deploy production changes, verify security, and publish release",
      status: "executing",
      workspaceId: "workspace-1",
      agentType: "main",
      worktreeStatus: "active",
      worktreePath: "/tmp/task-1",
      agentConfig: {
        reviewPolicy: "strict",
        entropySweepPolicy: "strict",
      },
    });
    daemonLike.worktreeManager.getSettings.mockReturnValue({
      autoCommitOnComplete: true,
      commitMessagePrefix: "task: ",
    });
    daemonLike.getUnresolvedFailedSteps.mockReturnValue([]);
    daemonLike.eventRepo.findByTaskId.mockReturnValue([
      {
        id: "e1",
        taskId: "task-1",
        timestamp: Date.now(),
        type: "tool_call",
        payload: { tool: "run_command", input: { command: "npm test" } },
      },
    ]);

    AgentDaemon.prototype.completeTask.call(
      daemonLike,
      "task-1",
      "Cannot verify required evidence.",
      {
        terminalStatus: "failed",
        terminalKind: "failed",
        failureClass: "required_verification",
        failedStepIds: ["step:verify"],
        outputSummary: {
          outputCount: 1,
          textOutputCount: 1,
          created: ["artifacts/report.md"],
          primaryOutputPath: "artifacts/report.md",
        },
      },
    );
    await Promise.resolve();

    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        status: "failed",
        terminalStatus: "failed",
        failureClass: "required_verification",
      }),
    );
    expect(daemonLike.runPostCompletionVerification).not.toHaveBeenCalled();
    expect(daemonLike.runPostTaskEntropySweep).not.toHaveBeenCalled();
    expect(daemonLike.worktreeManager.commitTaskChanges).not.toHaveBeenCalled();
    expect(PersonalityManager.recordTaskCompleted).not.toHaveBeenCalled();
    expect(daemonLike.logEvent).not.toHaveBeenCalledWith(
      "task-1",
      "verification_started",
      expect.anything(),
    );
    expect(daemonLike.logEvent).not.toHaveBeenCalledWith(
      "task-1",
      "entropy_sweep_started",
      expect.anything(),
    );
  });

  it("keeps timeline_error step IDs out of unresolved plan-step gate", () => {
    const daemonLike = createDaemonLike();
    daemonLike.getUnresolvedFailedSteps.mockReturnValue([]);
    daemonLike.timelineErrorsByTask.set("task-1", new Set(["tool:search_files"]));

    AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "done");

    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        status: "completed",
      }),
    );
    const taskCompletedPayload = (daemonLike.logEvent as Any).mock.calls.find(
      (call: unknown[]) => call[1] === "task_completed",
    )?.[2];
    expect(taskCompletedPayload.timelineErrorStepIds).toEqual(["tool:search_files"]);
  });

  it("auto-waives verification-only unresolved failures for partial_success completion", () => {
    const daemonLike = createDaemonLike();
    daemonLike.getUnresolvedFailedSteps.mockReturnValue(["6"]);
    daemonLike.eventRepo.findByTaskId.mockReturnValue([
      {
        id: "event-1",
        taskId: "task-1",
        timestamp: Date.now(),
        type: "timeline_step_finished",
        stepId: "6",
        status: "failed",
        legacyType: "step_failed",
        payload: {
          legacyType: "step_failed",
          step: {
            id: "6",
            description:
              "Verify: run through at least one full test attempt to confirm scoring and results rendering",
          },
        },
      },
    ]);

    AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "done", {
      terminalStatus: "partial_success",
      failureClass: "contract_error",
    });

    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        status: "completed",
        terminalStatus: "partial_success",
      }),
    );
    expect(daemonLike.taskRepo.update).not.toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        status: "failed",
      }),
    );
    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-1",
      "log",
      expect.objectContaining({
        metric: "completion_gate_blocked_partial_success",
        blocked: false,
      }),
    );
  });

  it("auto-waives budget-constrained unresolved failures for partial_success budget exhaustion", () => {
    const daemonLike = createDaemonLike();
    daemonLike.getUnresolvedFailedSteps.mockReturnValue(["4"]);
    daemonLike.eventRepo.findByTaskId.mockReturnValue([
      {
        id: "event-budget-1",
        taskId: "task-1",
        timestamp: Date.now(),
        type: "timeline_step_finished",
        stepId: "4",
        status: "failed",
        legacyType: "step_failed",
        payload: {
          legacyType: "step_failed",
          reason: "web_search budget exhausted: 8/8.",
          step: {
            id: "4",
            description: "Collect tech-news signals from major outlets",
            error: "web_search budget exhausted: 8/8.",
          },
        },
      },
      {
        id: "event-budget-2",
        taskId: "task-1",
        timestamp: Date.now(),
        type: "log",
        payload: {
          metric: "web_search_budget_hit",
          stepId: "4",
          used: 8,
          limit: 8,
        },
      },
    ]);

    AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "done", {
      terminalStatus: "partial_success",
      failureClass: "budget_exhausted",
    });

    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        status: "completed",
        terminalStatus: "partial_success",
        failureClass: "budget_exhausted",
      }),
    );
    expect(daemonLike.taskRepo.update).not.toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        status: "failed",
      }),
    );
    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-1",
      "log",
      expect.objectContaining({
        metric: "completion_gate_auto_waive_budget_steps",
        blocked: false,
      }),
    );
  });

  it("keeps a failed required mutation failed even when another artifact is present", () => {
    const daemonLike = createDaemonLike();
    daemonLike.getUnresolvedFailedSteps.mockReturnValue(["step:build"]);
    daemonLike.eventRepo.findByTaskId.mockReturnValue([
      {
        id: "event-output-1",
        taskId: "task-1",
        timestamp: Date.now(),
        type: "timeline_step_finished",
        stepId: "step:build",
        status: "failed",
        legacyType: "step_failed",
        payload: {
          legacyType: "step_failed",
          step: {
            id: "step:build",
            description: "Write the remaining validation artifact",
            error:
              "Step contract failure [contract_unmet_write_required][artifact_write_checkpoint_failed]: iteration 7 reached without successful file/canvas mutation.",
          },
        },
      },
    ]);

    AgentDaemon.prototype.completeTask.call(
      daemonLike,
      "task-1",
      "Created the main deliverables and documented the remaining blocker for the unfinished validation artifact.",
      {
        terminalStatus: "partial_success",
        failureClass: "contract_unmet_write_required",
        failedMutationRequiredStepIds: ["step:build"],
        outputSummary: {
          created: ["artifacts/report.md"],
          primaryOutputPath: "artifacts/report.md",
          outputCount: 1,
          folders: ["artifacts"],
        },
      },
    );

    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        status: "failed",
        terminalStatus: "failed",
        failureClass: "contract_unmet_write_required",
        resultSummary: expect.stringContaining("main deliverables"),
      }),
    );
    expect(daemonLike.logEvent).not.toHaveBeenCalledWith(
      "task-1",
      "task_completed",
      expect.anything(),
    );
  });

  it("does not auto-waive when latest failure for the step is non-budget", () => {
    const daemonLike = createDaemonLike();
    daemonLike.getUnresolvedFailedSteps.mockReturnValue(["4"]);
    daemonLike.eventRepo.findByTaskId.mockReturnValue([
      {
        id: "event-budget-old",
        taskId: "task-1",
        timestamp: Date.now() - 5000,
        type: "log",
        payload: {
          metric: "web_search_budget_hit",
          stepId: "4",
          used: 8,
          limit: 8,
        },
      },
      {
        id: "event-failure-new",
        taskId: "task-1",
        timestamp: Date.now(),
        type: "timeline_step_finished",
        stepId: "4",
        status: "failed",
        legacyType: "step_failed",
        payload: {
          legacyType: "step_failed",
          reason: "Tool run_command failed: command not found",
          step: {
            id: "4",
            description: "Collect tech-news signals from major outlets",
            error: "Tool run_command failed: command not found",
          },
        },
      },
    ]);

    AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "done", {
      terminalStatus: "partial_success",
      failureClass: "budget_exhausted",
    });

    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        status: "failed",
        error: expect.stringContaining("unresolved failed step"),
      }),
    );
    expect(daemonLike.logEvent).not.toHaveBeenCalledWith(
      "task-1",
      "log",
      expect.objectContaining({
        metric: "completion_gate_auto_waive_budget_steps",
      }),
    );
  });

  it("completes as needs_user_action when only non-blocking verification failures remain", () => {
    const daemonLike = createDaemonLike();
    daemonLike.verificationOutcomeV2Enabled = true;
    daemonLike.getUnresolvedFailedSteps.mockReturnValue(["step:verify"]);

    AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "done", {
      nonBlockingFailedStepIds: ["step:verify"],
      verificationOutcome: "pending_user_action",
      verificationScope: "normal",
      verificationEvidenceMode: "time_blocked",
      pendingChecklist: ["Run final full mock 48-72 hours before the real test."],
      verificationMessage: "Pending user action: final timed mock not yet recorded.",
    });

    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({
        status: "completed",
        terminalStatus: "needs_user_action",
        failureClass: undefined,
      }),
    );
    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-1",
      "verification_pending_user_action",
      expect.objectContaining({
        nonBlockingFailedStepIds: ["step:verify"],
      }),
    );
  });

  it("passes verification evidence bundle into the quality gate and verifier", () => {
    const daemonLike = createDaemonLike();
    daemonLike.taskRepo.findById.mockReturnValue({
      id: "task-1",
      title: "Task 1",
      prompt: "Ship the verified endpoint change",
      status: "executing",
      workspaceId: "workspace-1",
      agentType: "main",
      agentConfig: {
        reviewPolicy: "strict",
      },
    });
    daemonLike.eventRepo.findByTaskId.mockReturnValue([
      {
        id: "e1",
        taskId: "task-1",
        timestamp: Date.now(),
        type: "tool_call",
        payload: {
          tool: "run_command",
          input: { command: "npm install" },
        },
      },
      {
        id: "e2",
        taskId: "task-1",
        timestamp: Date.now(),
        type: "tool_error",
        payload: { tool: "run_command", error: "failed" },
      },
      {
        id: "e3",
        taskId: "task-1",
        timestamp: Date.now(),
        type: "tool_error",
        payload: { tool: "run_command", error: "failed" },
      },
      {
        id: "e4",
        taskId: "task-1",
        timestamp: Date.now(),
        type: "tool_error",
        payload: { tool: "run_command", error: "failed" },
      },
    ]);
    const verificationEvidenceBundle = {
      entries: [{ kind: "shell_command", ok: true, detail: "ok", capturedAt: Date.now() }],
    };

    AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "done", {
      verificationEvidenceBundle,
    });

    expect(daemonLike.runQuickQualityPass).toHaveBeenCalledWith(
      expect.objectContaining({
        verificationEvidenceBundle,
      }),
    );
    expect(daemonLike.runPostCompletionVerification).toHaveBeenCalledWith(
      expect.objectContaining({ id: "task-1" }),
      "done",
      verificationEvidenceBundle,
      undefined,
      expect.objectContaining({ explicit: true }),
    );
  });

  it("starts entropy sweep for top-level mutating tasks when policy allows it", () => {
    const daemonLike = createDaemonLike();
    daemonLike.taskRepo.findById.mockReturnValue({
      id: "task-1",
      title: "Task 1",
      prompt: "Update docs after code changes",
      status: "executing",
      workspaceId: "workspace-1",
      agentType: "main",
      agentConfig: {
        reviewPolicy: "strict",
      },
    });

    AgentDaemon.prototype.completeTask.call(daemonLike, "task-1", "done", {
      outputSummary: {
        created: ["docs/update.md"],
        modifiedFallback: ["README.md"],
        outputCount: 2,
      },
    });

    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-1",
      "entropy_sweep_started",
      expect.objectContaining({
        source: "post_completion_entropy_sweep",
      }),
    );
    expect(daemonLike.runPostTaskEntropySweep).toHaveBeenCalledWith(
      expect.objectContaining({ id: "task-1" }),
      expect.objectContaining({
        parentSummary: "done",
      }),
    );
  });
});

describe("run decisions across asynchronous boundaries", () => {
  function strictDaemon() {
    const daemon = createDaemonLike();
    const task = {
      id: "task-1",
      runId: "run-1",
      runRevision: 0,
      title: "Check the report",
      prompt: "Review the report",
      status: "executing",
      workspaceId: "workspace-1",
      agentType: "main",
      agentConfig: { verificationAgent: true, reviewPolicy: "strict" },
    };
    daemon.taskRepo.findById.mockReturnValue(task);
    daemon.taskRepo.update.mockImplementation((_id: string, updates: object) =>
      Object.assign(task, updates, { runRevision: task.runRevision + 1 }),
    );
    return { daemon, task };
  }
  it.each([159, 160, 800])(
    "keeps a failed required write at %i characters, including with a previous result",
    async (length) => {
      const daemon = createDaemonLike();
      daemon.taskRepo.findById.mockReturnValue({
        id: "task-1",
        status: "executing",
        title: "Report",
        bestKnownOutcome: {
          resultSummary: "previous".repeat(80),
          outputSummary: { created: ["old.pdf"], outputCount: 1 },
        },
      });
      const result = "a".repeat(length);
      await daemon.completeTask("task-1", result, {
        terminalStatus: "partial_success",
        failedMutationRequiredStepIds: ["step:write"],
        waiveFailedStepIds: ["step:write"],
      });
      expect(daemon.taskRepo.update).toHaveBeenLastCalledWith(
        "task-1",
        expect.objectContaining({
          status: "failed",
          resultSummary: result,
          failureClass: "contract_unmet_write_required",
        }),
      );
      expect(daemon.logEvent).not.toHaveBeenCalledWith(
        "task-1",
        "task_completed",
        expect.anything(),
      );
    },
  );
  it.each(["missing", "throw", "blocking", "missing-report"] as const)(
    "withholds success on %s required verification",
    async (mode) => {
      const { daemon, task } = strictDaemon();
      if (mode === "throw")
        daemon.runPostCompletionVerification.mockRejectedValue(new Error("worker unavailable"));
      if (mode === "blocking")
        daemon.runPostCompletionVerification.mockResolvedValue({
          status: "completed",
          gated: true,
          ran: true,
          verdict: "PARTIAL",
          shouldBlock: true,
          report: "Insufficient evidence",
        });
      if (mode === "missing-report")
        daemon.runPostCompletionVerification.mockResolvedValue({
          status: "completed",
          gated: true,
          ran: true,
          verdict: "PASS",
          shouldBlock: false,
          report: " ",
        });
      await daemon.completeTask(task.id, "Usable report");
      expect(task).toMatchObject({
        status: "failed",
        terminalStatus: "failed",
        failureClass: "required_verification",
        resultSummary: "Usable report",
        outcomeReason: mode === "blocking" ? "verification_failed" : "verification_unavailable",
      });
      expect(daemon.logEvent).not.toHaveBeenCalledWith(
        task.id,
        "task_completed",
        expect.anything(),
      );
      expect(daemon.runPostTaskEntropySweep).not.toHaveBeenCalled();
    },
  );
  it.each(["application", "verification"] as const)(
    "honors a cancellation while awaiting %s",
    async (boundary) => {
      const { daemon, task } = strictDaemon();
      const result = Promise.withResolvers<unknown>();
      if (boundary === "application")
        daemon.applicationExecutionService = { repository: { list: vi.fn(() => result.promise) } };
      else daemon.runPostCompletionVerification.mockReturnValue(result.promise);
      const completion = daemon.completeTask(task.id, "finished");
      daemon.cancelTaskRecord(task.id, "Stopped");
      result.resolve(
        boundary === "application"
          ? []
          : {
              gated: true,
              status: "completed",
              ran: true,
              verdict: "PASS",
              report: "VERDICT: PASS",
              shouldBlock: false,
            },
      );
      await completion;
      expect(task.status).toBe("cancelled");
      expect(daemon.logEvent).not.toHaveBeenCalledWith(
        task.id,
        "task_completed",
        expect.anything(),
      );
      expect(daemon.runPostTaskEntropySweep).not.toHaveBeenCalled();
      expect(daemon.worktreeManager.commitTaskChanges).not.toHaveBeenCalled();
    },
  );
  it("publishes checks only after independent verification and withholds stale success", async () => {
    const { daemon, task } = strictDaemon();
    const result = Promise.withResolvers<unknown>();
    daemon.runPostCompletionVerification.mockReturnValue(result.promise);
    const changed = {
      version: 1,
      path: "report.pdf",
      kind: "pdf",
      scope: "Saved revision",
      limit: "changed",
      findings: [],
    };
    const resolveArtifactReviews = vi.fn(async () => [changed]);
    const completion = daemon.completeTask(task.id, "Report saved", { resolveArtifactReviews });
    expect(daemon.runPostCompletionVerification).toHaveBeenCalledOnce();
    expect(resolveArtifactReviews).not.toHaveBeenCalled();
    result.resolve({
      gated: true,
      status: "completed",
      ran: true,
      verdict: "PASS",
      report: "VERDICT: PASS",
      shouldBlock: false,
    });
    await completion;
    expect(resolveArtifactReviews).toHaveBeenCalledOnce();
    const recorded = daemon.logEvent.mock.calls.filter(
      ([, , payload]: Any[]) => payload?.artifactReviews,
    );
    expect(recorded).toEqual([
      [
        task.id,
        "task_completed",
        expect.objectContaining({ terminalStatus: "partial_success", artifactReviews: [changed] }),
      ],
    ]);
  });
  it("allows only one concurrent completion to claim the verifier", async () => {
    const { daemon, task } = strictDaemon();
    daemon.applicationExecutionService = { repository: { list: vi.fn().mockResolvedValue([]) } };
    daemon.runPostCompletionVerification.mockResolvedValue({
      gated: true,
      status: "completed",
      ran: true,
      verdict: "PASS",
      report: "VERDICT: PASS",
      shouldBlock: false,
    });
    await Promise.all([daemon.completeTask(task.id, "one"), daemon.completeTask(task.id, "two")]);
    expect(daemon.runPostCompletionVerification).toHaveBeenCalledOnce();
    expect(
      daemon.logEvent.mock.calls.filter(([, type]: string[]) => type === "task_completed"),
    ).toHaveLength(1);
    expect(daemon.finishQueueSlot).toHaveBeenCalledOnce();
  });
  it("distinguishes ledger failure from an empty ledger even in chat", async () => {
    const daemon = createDaemonLike();
    daemon.taskRepo.findById.mockReturnValue({
      id: "task-1",
      title: "Chat",
      workspaceId: "w",
      status: "executing",
      agentConfig: { executionMode: "chat", executionModeSource: "user" },
    });
    daemon.attemptStore.openForTask.mockImplementation(() => {
      throw new Error("offline");
    });
    await daemon.completeTask("task-1", "42");
    expect(daemon.taskRepo.update).toHaveBeenLastCalledWith(
      "task-1",
      expect.objectContaining({
        terminalStatus: "needs_user_action",
        outcomeReason: "ledger_unavailable",
      }),
    );
  });
  it("accepts a short factual answer without a tool or verification", async () => {
    const daemon = createDaemonLike();
    await daemon.completeTask("task-1", "42");
    expect(daemon.taskRepo.update).toHaveBeenLastCalledWith(
      "task-1",
      expect.objectContaining({ status: "completed", terminalStatus: "ok", resultSummary: "42" }),
    );
    expect(daemon.runPostCompletionVerification).not.toHaveBeenCalled();
  });
  it("never treats a provider safety stop or incomplete plan as verified", async () => {
    const { daemon, task } = strictDaemon();
    Object.assign(task, { providerStop: "refusal", agentConfig: { reviewPolicy: "off" } });
    await daemon.completeTask(task.id, "I can't complete that");
    expect(task).toMatchObject({ status: "failed", outcomeReason: "provider_refusal" });
    const other = createDaemonLike();
    await other.completeTask("task-1", "Draft", { incompleteStepIds: ["remaining"] });
    expect(other.taskRepo.update).toHaveBeenLastCalledWith(
      "task-1",
      expect.objectContaining({ terminalStatus: "partial_success" }),
    );
  });
});
