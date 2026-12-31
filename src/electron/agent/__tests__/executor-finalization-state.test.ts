import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { TaskExecutor } from "../executor";
import { TypedMessageLog } from "../executor-skill-drafts";
import { FinishHookGate } from "../executor-finish-hooks";
import { CitationTracker } from "../citation/CitationTracker";
import { createTimelineEmitter } from "../timeline-emitter";
import { decideTaskOutcome } from "../outcome-policy";
import { createTerminalState } from "../runtime/TerminalState";

vi.mock("electron", () => ({
  app: {
    getPath: vi.fn().mockReturnValue("/tmp"),
  },
}));

it("persists the citation mapping beside each answer after an executor restart", () => {
  const logEvent = vi.fn();
  for (const url of ["https://example.com/initial", "https://example.org/follow-up"]) {
    const executor = Object.create(TaskExecutor.prototype) as Any;
    executor.task = { id: "same-task" };
    executor.citationTracker = new CitationTracker(executor.task.id);
    executor.citationTracker.addFromFetch(url, "Saved source");
    executor.timelineEmitter = createTimelineEmitter(executor.task.id, logEvent);
    executor.emitEvent("assistant_message", { message: "A sourced answer [1]." });
  }
  expect(logEvent.mock.calls).toEqual([
    [
      "timeline_step_updated",
      expect.objectContaining({
        legacyType: "assistant_message",
        message: "A sourced answer [1].",
        answerCitations: [
          expect.objectContaining({ index: 1, url: "https://example.com/initial" }),
        ],
      }),
    ],
    [
      "timeline_step_updated",
      expect.objectContaining({
        legacyType: "assistant_message",
        message: "A sourced answer [1].",
        answerCitations: [
          expect.objectContaining({ index: 1, url: "https://example.org/follow-up" }),
        ],
      }),
    ],
  ]);
});

function createExecutorForFinalization(overrides: Partial<Any> = {}): Any {
  const executor = Object.create(TaskExecutor.prototype) as Any;
  executor.task = {
    id: "task-terminal-state",
    title: "Terminal state task",
    prompt: "Do the work",
    status: "executing",
    createdAt: Date.now(),
    agentConfig: { executionMode: "execute" },
  };
  executor.daemon = { completeTask: vi.fn(), updateTask: vi.fn() };
  executor.plan = {
    description: "Plan",
    steps: [
      {
        id: "step-1",
        description: "Collect evidence",
        status: "failed",
        error: "Step soft-deadline reached after 54s",
        completedAt: Date.now(),
        kind: "primary",
      },
      {
        id: "step-2",
        description: "Finish remaining work",
        status: "pending",
        kind: "primary",
      },
    ],
  };
  executor.verificationOutcomeV2Enabled = false;
  executor.softDeadlineTriggered = false;
  executor.wrapUpRequested = false;
  executor.terminalStatus = "ok";
  executor.failureClass = undefined;
  executor.taskFailureDomains = new Set();
  executor.stepStopReasons = new Set();
  executor.stopProgressJournal = vi.fn();
  executor.saveConversationSnapshot = vi.fn();
  executor.endDebugRuntimeSessionIfNeeded = vi.fn();
  executor.getWaivableFailedStepIdsAtCompletion = vi.fn().mockReturnValue([]);
  executor.getNonBlockingFailedStepIdsAtCompletion = vi.fn().mockReturnValue([]);
  executor.getFailedMutationRequiredStepIdsAtCompletion = vi.fn().mockReturnValue([]);
  executor.getVerificationStepIds = vi.fn().mockReturnValue([]);
  executor.applyRuntimeTaskProjectionToTask = vi.fn().mockReturnValue({});
  executor.applyVerificationOutcomeToTerminalStatus = vi
    .fn()
    .mockImplementation((terminalStatus: string, failureClass?: string) => ({
      terminalStatus,
      failureClass,
    }));
  executor.computeReliabilityOutcomes = vi.fn().mockImplementation((terminalStatus: string) => ({
    coreOutcome:
      terminalStatus === "failed" ? "failed" : terminalStatus === "ok" ? "ok" : "partial",
    dependencyOutcome: "healthy",
    failureDomains: [],
    stopReasons: [],
  }));
  executor.buildTaskOutputSummary = vi.fn().mockReturnValue({
    outputCount: 1,
    textOutputCount: 1,
  });
  executor.persistBestKnownOutcome = vi.fn();
  executor.applyGoalTerminalState = vi.fn().mockReturnValue(undefined);
  executor.emitEvent = vi.fn();
  executor.emitRunSummary = vi.fn();
  executor.closeAcpxRuntimeSession = vi.fn().mockResolvedValue(undefined);
  executor.getCompletionProjectionFields = vi.fn().mockReturnValue({});
  executor.getVerificationState = vi.fn().mockReturnValue({ verificationEvidenceEntries: [] });
  executor.buildResultSummary = vi.fn().mockReturnValue("Partial result gathered before stop.");
  executor.getContentFallback = vi.fn().mockReturnValue("");
  executor.hasSubstantivePartialSuccessEvidence = vi.fn().mockReturnValue(true);
  executor.classifyFailure = vi.fn().mockReturnValue("contract_error");
  executor.isBudgetExhaustionError = vi.fn().mockReturnValue(false);
  executor.isSourceValidationGuardError = vi.fn().mockReturnValue(false);
  executor.emitRunSummary = vi.fn();
  executor.capturePlaybookOutcome = vi.fn();
  executor.autoGenerateReport = vi.fn().mockResolvedValue(undefined);

  return Object.assign(executor, overrides);
}

/** Keep execute's routing and finalizers real; isolate provider, storage and runtime I/O. */
function createExecutorForEarlyCompletion(prompt: string) {
  const executor = createExecutorForFinalization({ plan: undefined });
  executor.task.prompt = prompt;
  executor.task.semanticSummary = "  Verified completion projection  ";
  executor.workspace = { id: "workspace-finalization", path: "/tmp" };
  executor.daemon.updateTaskStatus = vi.fn();
  executor.getContractPrompt = vi.fn(() => prompt);
  executor.getSessionRuntime = vi.fn(() => ({ resetVerificationState: vi.fn() }));
  executor.ensureVerificationOutcomeSets = vi.fn();
  executor.getBudgetConstrainedFailureStepIdSet = vi.fn(() => new Set());
  executor.buildIntegrationMentionEventPayload = vi.fn(() => ({}));
  executor.buildUserMessageAttachmentEventPayload = vi.fn(() => ({}));
  executor.shouldHandleInitialPromptAsCompanion = vi.fn(() => false);
  executor.isAcpxExternalRuntimeTask = vi.fn(() => false);
  executor.getEffectiveExecutionMode = vi.fn(() => "execute");
  executor.getFinalResponseGuardError = vi.fn(() => null);
  executor.buildCompletionContract = vi.fn(() => ({ requiresDirectAnswer: true }));
  executor.responseDirectlyAddressesPrompt = vi.fn(() => true);
  executor.getResolvedRecoveredFailureStepIds = vi.fn(() => []);
  executor.updateConversationHistory = vi.fn();
  executor.createPlan = vi.fn();
  executor.provider = { generate: vi.fn() };
  executor.toolRegistry = { cleanup: vi.fn().mockResolvedValue(undefined) };
  executor.applyRuntimeTaskProjectionToTask.mockReturnValue({ currentAttempt: 3 });
  // These projections and verification decisions must come from the real finalizer.
  delete executor.getCompletionProjectionFields;
  delete executor.applyVerificationOutcomeToTerminalStatus;
  return executor;
}

describe("TaskExecutor terminal finalization state", () => {
  describe("a verifier whose step noted a non-blocking issue", () => {
    const finalize = (answer: string, changes: (executor: Any) => void = () => {}) => {
      const executor = createExecutorForEarlyCompletion("Check both frames.");
      executor.task.workerRole = "verifier";
      executor.daemon.getTaskEvents = vi.fn(() => []);
      executor.getBestFinalResponseCandidate = vi.fn(() => answer);
      executor.buildResultSummary.mockReturnValue(answer);
      executor.plan = {
        description: "Plan",
        steps: [
          {
            id: "1",
            description: "Verify the frames",
            kind: "verification",
            status: "completed",
            checkFindings: "Minor issue: The sky in frame 2 is slightly dark.",
          },
        ],
      };
      executor.completionVerificationMetadata = {
        verificationOutcome: "warn_non_blocking",
        verificationMessage: "The sky in frame 2 is slightly dark.",
      };
      changes(executor);
      executor.finalizeTask(answer);
      const [, summary, metadata] = executor.daemon.completeTask.mock.calls[0];
      return { summary, metadata };
    };
    const pass = "VERDICT: PASS\nBoth frames show the rain.";

    it("succeeds on an explicit PASS and keeps the warning in its report", () => {
      const { summary, metadata } = finalize(pass);
      expect(metadata).toMatchObject({ terminalStatus: "ok", failureClass: undefined });
      expect(summary).toBe(
        `${pass}\n\nCompletion notes:\n- Verification warning: The sky in frame 2 is slightly dark.`,
      );
    });

    it.each<[string, string, (executor: Any) => void]>([
      ["FAIL", "VERDICT: FAIL\nFrame 2 is dry.", () => {}],
      ["PARTIAL", "VERDICT: PARTIAL\nFrame 2 is missing.", () => {}],
      ["another role", pass, (executor) => (executor.task.workerRole = "implementer")],
      ["a step that never ran", pass, (executor) => (executor.plan.steps[0].status = "pending")],
      [
        "a refused look at a frame",
        pass,
        (executor) =>
          executor.daemon.getTaskEvents.mockReturnValue([
            {
              type: "tool_error",
              payload: { tool: "analyze_image", error: "Not allowed", toolUseId: "look-1" },
            },
          ]),
      ],
      [
        "tool events that cannot be read",
        pass,
        (executor) =>
          executor.daemon.getTaskEvents.mockImplementation(() => {
            throw new Error("database is closed");
          }),
      ],
    ])("stays partly done with %s", (_name, answer, changes) => {
      const { summary, metadata } = finalize(answer, changes);
      expect(metadata).toMatchObject({
        terminalStatus: "partial_success",
        failureClass: "contract_error",
      });
      expect(summary).toContain("Verification warning: The sky in frame 2 is slightly dark.");
    });

    it("still needs the user when only they can finish the check", () => {
      const { metadata } = finalize(pass, (executor) => {
        executor.completionVerificationMetadata.verificationOutcome = "pending_user_action";
      });
      expect(metadata.terminalStatus).toBe("needs_user_action");
    });
  });

  it.each(["plan", "follow-up"])(
    "doesn't report a clean success while a finish hook still fails (%s)",
    async (mode) => {
      const executor = createExecutorForEarlyCompletion("Fix the sum helper.");
      executor.buildResultSummary.mockReturnValue("Fixed the sum helper in sum.ts.");
      executor.failedFinishHookStepIds = ["fix-1"];
      executor.finishHookGate = new FinishHookGate();
      await executor.finishHookGate.check(
        {
          hasFinishHooks: () => true,
          takeWorkspaceChanged: () => true,
          runFinishHooks: async () => [
            {
              hook: { event: "before_finish", command: "npm test", timeoutSeconds: 30 },
              exitCode: 1,
              timedOut: false,
              output: "1 failed",
            },
          ],
        },
        { signal: new AbortController().signal, canFix: () => false },
      );
      if (mode === "plan") executor.finalizeTask("Fixed the sum helper in sum.ts.");
      else {
        executor.currentArtifactReviews = () => ({});
        await executor.finalizeFollowUpCompletion("Follow-up completed", {
          chatAnswer: "Fixed the sum helper in sum.ts.",
        });
      }
      expect(executor.daemon.completeTask).toHaveBeenCalledWith(
        executor.task.id,
        expect.stringMatching(/Fixed the sum helper[\s\S]*`npm test` failed: it exited with 1/),
        expect.objectContaining({
          terminalStatus: "partial_success",
          failureClass: "required_verification",
          ...(mode === "plan" ? { recoveredFailedStepIds: ["fix-1"] } : {}),
        }),
      );
    },
  );

  it.each(["strict", "best effort", "explicit success"])(
    "keeps the native result partial when no requested file was written (%s)",
    async (mode) => {
      const executor = createExecutorForEarlyCompletion("Create a PDF report named export.pdf.");
      const answer = "I prepared a draft based on the 3 sources.";
      executor.getBestFinalResponseCandidate = vi.fn(() => answer);
      executor.maybeHandleSkillSlashCommandOrInlineChain = vi.fn(() => {
        if (mode === "strict") executor.finalizeTask(answer);
        else
          executor.finalizeTaskBestEffort(
            answer,
            "Done",
            mode === "explicit success" ? createTerminalState("success") : undefined,
          );
        executor.paused = true;
        return true;
      });

      await executor.execute();

      expect(executor.daemon.completeTask).toHaveBeenCalledWith(
        executor.task.id,
        expect.stringContaining(answer),
        expect.objectContaining({
          terminalStatus: "partial_success",
          failureClass: "contract_error",
        }),
      );
      expect(executor.task.resultSummary).toContain("export.pdf");
      expect(executor.daemon.completeTask.mock.calls[0][2].terminalKind).not.toBe("success");
      expect(executor.capturePlaybookOutcome).not.toHaveBeenCalledWith("success");
    },
  );
  it("takes the turn for a skill draft before the completion is stored", async () => {
    const executor = createExecutorForFinalization();
    executor.typedMessages = new TypedMessageLog();
    executor.typedMessages.startTurn("No, use day first", { continues: false });
    executor.appliedSkills = [];
    executor.conversationHistory = [];
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");
    executor.getFinalResponseGuardError = vi.fn().mockReturnValue(null);
    executor.getResolvedRecoveredFailureStepIds = vi.fn().mockReturnValue([]);
    const task = executor.task;
    let correctionLeft: string | undefined = "not asked";
    executor.daemon.completeTask = vi.fn(async () => {
      correctionLeft = executor.typedMessages.takeTurn().correction;
      return { id: task.id, runId: task.runId, status: "completed", terminalStatus: "ok" };
    });
    (TaskExecutor as Any).prototype.finalizeTask.call(executor, "The report is ready.");
    await vi.waitFor(() => expect(executor.capturePlaybookOutcome).toHaveBeenCalled());
    expect(correctionLeft).toBeUndefined();
    expect(executor.capturePlaybookOutcome).toHaveBeenCalledWith(
      "success",
      undefined,
      expect.objectContaining({ correction: "No, use day first" }),
    );
  });
  it("persists the substantive response candidate validated by the completion guard", () => {
    const answer =
      "Shared team inbox ranked first with 42 votes; total feature votes were 132. Active teams rose from 128 to 149, a change of 21 or 16.4% based on the observed baseline and latest week.";
    const executor = createExecutorForFinalization();
    executor.getEffectiveExecutionMode = vi.fn().mockReturnValue("execute");
    executor.getFinalResponseGuardError = vi.fn().mockReturnValue(null);
    executor.getBestFinalResponseCandidate = vi.fn().mockReturnValue(answer);
    executor.buildCompletionContract = vi.fn().mockReturnValue({ requiresDirectAnswer: true });
    executor.responseDirectlyAddressesPrompt = vi.fn().mockReturnValue(true);
    executor.getResolvedRecoveredFailureStepIds = vi.fn().mockReturnValue([]);
    executor.capturePlaybookOutcome = vi.fn();
    executor.autoGenerateReport = vi.fn().mockResolvedValue(undefined);
    executor.closeAcpxRuntimeSession = vi.fn().mockResolvedValue(undefined);

    (TaskExecutor as Any).prototype.finalizeTask.call(
      executor,
      "Read-only and no-memory constraints preserved.",
    );

    expect(executor.task.resultSummary).toBe(answer);
    expect(executor.daemon.completeTask).toHaveBeenCalledWith(
      "task-terminal-state",
      answer,
      expect.objectContaining({ terminalStatus: "ok" }),
    );
  });

  it("preserves explicit failed terminal status through completed daemon outcome normalization", () => {
    const outcome = decideTaskOutcome({
      requestedStatus: "completed",
      terminalStatus: "failed",
      failureClass: "required_verification",
      resultSummary: "Cannot verify required evidence.",
      outputSummary: {
        outputCount: 1,
        textOutputCount: 1,
      },
    });

    expect(outcome).toEqual({
      status: "failed",
      terminalStatus: "failed",
      failureClass: "required_verification",
    });
  });

  it("maps soft timeout to partial timed_out terminal state instead of ordinary ok completion", () => {
    const executor = createExecutorForFinalization({
      softDeadlineTriggered: true,
      stepStopReasons: new Set(["max_turns"]),
    });
    const terminalState = createTerminalState("timed_out", {
      reason: "Soft deadline reached during execution. Finalizing with best-effort answer.",
      failedStepIds: ["step-1"],
    });

    (TaskExecutor as Any).prototype.finalizeTaskBestEffort.call(
      executor,
      "Partial result gathered before stop.",
      terminalState.reason,
      terminalState,
    );

    expect(executor.task.terminalStatus).toBe("partial_success");
    expect(executor.task.failureClass).toBe("budget_exhausted");
    expect(executor.task.coreOutcome).toBe("partial");
    expect(executor.daemon.completeTask).toHaveBeenCalledWith(
      "task-terminal-state",
      expect.stringMatching(/^Partial result gathered before stop\.\n\nCompletion notes:\n/),
      expect.objectContaining({
        terminalStatus: "partial_success",
        failureClass: "budget_exhausted",
        terminalKind: "timed_out",
        terminalStatusReason:
          "Soft deadline reached during execution. Finalizing with best-effort answer.",
        failedStepIds: ["step-1"],
      }),
    );
    const summary = executor.daemon.completeTask.mock.calls[0][1];
    expect(summary).toContain(
      '- Step "Collect evidence" failed: Step soft-deadline reached after 54s',
    );
    expect(summary).toContain('- Not finished: "Finish remaining work".');
  });

  it("forwards recovered failed step IDs so the daemon completion gate can resolve them", () => {
    const executor = createExecutorForFinalization({
      recoveredFailureStepIds: new Set(["step-1"]),
      plan: {
        description: "Plan",
        steps: [
          {
            id: "step-1",
            description: "Collect evidence",
            status: "failed",
            error: "Original attempt failed",
            completedAt: Date.now(),
            kind: "primary",
          },
          {
            id: "recovery-1",
            description: "Try an alternative toolchain",
            status: "completed",
            completedAt: Date.now(),
            kind: "recovery",
          },
        ],
      },
    });

    (TaskExecutor as Any).prototype.finalizeTaskBestEffort.call(
      executor,
      "Recovered result.",
      "Recovery completed.",
      createTerminalState("partial_success", {
        reason: "Recovery completed.",
        failureClass: "contract_error",
        failedStepIds: ["step-1"],
      }),
    );

    expect(executor.daemon.completeTask).toHaveBeenCalledWith(
      "task-terminal-state",
      expect.stringMatching(/^Recovered result\./),
      expect.objectContaining({
        recoveredFailedStepIds: ["step-1"],
      }),
    );
    expect(executor.daemon.completeTask.mock.calls[0][1]).not.toContain("Original attempt failed");
  });

  it("does not waive a recovery that was planned but never completed", () => {
    const executor = createExecutorForFinalization({
      recoveredFailureStepIds: new Set(["step-1"]),
    });

    (TaskExecutor as Any).prototype.finalizeTaskBestEffort.call(
      executor,
      "Partial result.",
      "Recovery stopped before completion.",
      createTerminalState("partial_success", {
        reason: "Recovery stopped before completion.",
        failureClass: "contract_error",
        failedStepIds: ["step-1"],
      }),
    );

    expect(executor.daemon.completeTask).not.toHaveBeenCalledWith(
      "task-terminal-state",
      "Partial result.",
      expect.objectContaining({
        recoveredFailedStepIds: expect.anything(),
      }),
    );
  });

  describe("a failed write step at completion", () => {
    const evidence = (reported_path: string) => ({
      tool_success: true,
      canonical_tool: "run_command",
      reported_path,
      artifact_registered: false,
      fs_exists: true,
      mtime_after_step_start: true,
      size_bytes: 12,
    });
    const stillBlocking = (opts: {
      root?: string;
      targetPaths?: string[];
      recovery?: "completed" | "failed";
      secondRecovery?: "completed" | "failed";
      wrote?: { path: string; stepId: string };
      reconciled?: boolean;
    }) => {
      const executor = createExecutorForFinalization({
        workspace: {
          id: "workspace-finalization",
          path: opts.root ?? "/tmp",
          permissions: { read: true },
        },
        plan: {
          description: "Plan",
          steps: [
            { id: "write", description: "Write it", status: "failed", kind: "primary" },
            {
              id: "recovery-1",
              description: "Try an alternative toolchain",
              status: opts.recovery ?? "completed",
              kind: "recovery",
            },
            ...(opts.secondRecovery
              ? [
                  {
                    id: "recovery-2",
                    description: "Complete the original step",
                    status: opts.secondRecovery,
                    kind: "recovery",
                  },
                ]
              : []),
          ],
        },
        recoveredFailureStepIds: new Set(["write"]),
        stepContractReconciliationLedger: opts.reconciled ? { write: { reconciledBy: "x" } } : {},
        resolveStepExecutionContract: (step: Any) =>
          step.id === "write"
            ? { mode: "mutation_required", targetPaths: opts.targetPaths ?? [] }
            : { mode: "analysis_only", targetPaths: [] },
      });
      if (opts.wrote) {
        executor.recordArtifactMutationLedgerEntry(opts.wrote.path, {
          stepId: opts.wrote.stepId,
          tool: "run_command",
          evidence: evidence(opts.wrote.path),
        });
      }
      return (TaskExecutor.prototype as Any).getFailedMutationRequiredStepIdsAtCompletion.call(
        executor,
      );
    };

    it("no longer blocks once a recovery step made the change", () => {
      const wrote = { path: "/tmp/out/report.txt", stepId: "recovery-1" };
      expect(stillBlocking({ wrote })).toEqual([]);
      expect(stillBlocking({ wrote, targetPaths: ["/tmp/out/report.txt"] })).toEqual([]);
      expect(stillBlocking({ wrote, targetPaths: ["/tmp/out"] })).toEqual([]);
      expect(stillBlocking({ reconciled: true })).toEqual([]);
    });

    it("recognises a folder whose name looks like a file name", () => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-recovered-"));
      try {
        const folder = path.join(root, "povray-2.2");
        fs.mkdirSync(folder);
        const wrote = { path: path.join(folder, "Makefile"), stepId: "recovery-1" };
        expect(stillBlocking({ root, wrote, targetPaths: [folder] })).toEqual([]);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("still blocks when a later recovery step did not finish the work", () => {
      const marker = { path: "/tmp/out/.started", stepId: "recovery-1" };
      const folder = { wrote: marker, targetPaths: ["/tmp/out"] };
      expect(stillBlocking({ ...folder, secondRecovery: "failed" })).toEqual(["write"]);
      expect(stillBlocking({ wrote: marker, secondRecovery: "failed" })).toEqual(["write"]);
      expect(stillBlocking({ ...folder, secondRecovery: "completed" })).toEqual([]);
    });

    it("still blocks without proof of the change", () => {
      const wrote = { path: "/tmp/out/notes.txt", stepId: "recovery-1" };
      expect(stillBlocking({})).toEqual(["write"]);
      expect(stillBlocking({ wrote, recovery: "failed" })).toEqual(["write"]);
      expect(stillBlocking({ wrote, targetPaths: ["/tmp/out/report.txt"] })).toEqual(["write"]);
      expect(stillBlocking({ wrote: { ...wrote, stepId: "earlier" } })).toEqual(["write"]);
    });
  });

  it("maps user input pause to needs_user_action terminal state", () => {
    const executor = createExecutorForFinalization();
    const terminalState = createTerminalState("needs_user_action", {
      reason: "Task paused pending user approval or input.",
    });

    (TaskExecutor as Any).prototype.finalizeTaskBestEffort.call(
      executor,
      "Current answer is blocked on approval.",
      terminalState.reason,
      terminalState,
    );

    expect(executor.task.terminalStatus).toBe("needs_user_action");
    expect(executor.task.failureClass).toBeUndefined();
    expect(executor.daemon.completeTask).toHaveBeenCalledWith(
      "task-terminal-state",
      "Current answer is blocked on approval.",
      expect.objectContaining({
        terminalKind: "needs_user_action",
        terminalStatus: "needs_user_action",
        failureClass: undefined,
      }),
    );
  });

  it("maps failed required evidence to failed rather than best-effort completed", () => {
    const executor = createExecutorForFinalization();
    const terminalState = createTerminalState("failed", {
      reason: "Task missing required verification evidence.",
      failureClass: "required_verification",
      failedStepIds: ["step-1"],
    });

    (TaskExecutor as Any).prototype.finalizeTaskBestEffort.call(
      executor,
      "Cannot verify required evidence.",
      terminalState.reason,
      terminalState,
    );

    expect(executor.task.terminalStatus).toBe("failed");
    expect(executor.task.failureClass).toBe("required_verification");
    expect(executor.daemon.completeTask).toHaveBeenCalledWith(
      "task-terminal-state",
      "Cannot verify required evidence.",
      expect.objectContaining({
        terminalKind: "failed",
        terminalStatus: "failed",
        failureClass: "required_verification",
        failedStepIds: ["step-1"],
      }),
    );
  });

  it.each([
    { verificationOutcome: undefined, terminalStatus: "ok", failureClass: undefined },
    {
      verificationOutcome: "warn_non_blocking",
      terminalStatus: "partial_success",
      failureClass: "contract_error",
    },
    {
      verificationOutcome: "pending_user_action",
      terminalStatus: "needs_user_action",
      failureClass: undefined,
    },
  ])(
    "finalizes external ACP completion with $terminalStatus and retains verification/projections",
    async ({ verificationOutcome, terminalStatus, failureClass }) => {
      const prompt = "Summarize the inspected runtime evidence.";
      const answer = "The runtime evidence confirms all three inspected services are healthy.";
      const executor = createExecutorForEarlyCompletion(prompt);
      executor.verificationOutcomeV2Enabled = true;
      executor.task.agentConfig.externalRuntime = { kind: "acpx", agent: "codex" };
      delete executor.isAcpxExternalRuntimeTask;
      executor.getAcpxRuntimeAgentDisplayName = vi.fn(() => "Codex");
      const verificationMetadata = verificationOutcome
        ? {
            verificationOutcome,
            verificationScope: "normal",
            verificationEvidenceMode: "agent_observable",
            pendingChecklist: ["Review external verification evidence."],
            verificationMessage: "External verification needs review.",
          }
        : undefined;
      const runner = {
        createSession: vi.fn().mockResolvedValue(undefined),
        prompt: vi.fn(async () => {
          // execute() resets old verification state before the runtime starts.
          executor.completionVerificationMetadata = verificationMetadata;
          return { assistantText: `  ${answer}  `, stopReason: "end_turn", changedPaths: [] };
        }),
      };
      executor.getAcpxRuntimeRunner = vi.fn(() => runner);

      await executor.execute();

      expect(runner.createSession).toHaveBeenCalledOnce();
      expect(runner.prompt).toHaveBeenCalledWith(prompt);
      expect(executor.taskCompleted).toBe(true);
      expect(executor.task).toMatchObject({ status: "completed", terminalStatus });
      expect(executor.task.failureClass).toBe(failureClass);
      expect(executor.task.completedAt).toEqual(expect.any(Number));
      expect(executor.lastNonVerificationOutput).toBe(answer);
      expect(executor.daemon.completeTask).toHaveBeenCalledOnce();
      expect(executor.daemon.completeTask).toHaveBeenCalledWith(
        "task-terminal-state",
        expect.stringContaining(answer),
        expect.objectContaining({
          terminalStatus,
          failureClass,
          terminalStatusReason: "acpx runtime completed",
          currentAttempt: 3,
          semanticSummary: "Verified completion projection",
          ...verificationMetadata,
        }),
      );
      expect(executor.task.resultSummary).toBe(executor.daemon.completeTask.mock.calls[0][1]);
      expect(executor.capturePlaybookOutcome).not.toHaveBeenCalled();
      expect(executor.stopProgressJournal).toHaveBeenCalledOnce();
      expect(executor.saveConversationSnapshot).toHaveBeenCalledOnce();
      expect(executor.closeAcpxRuntimeSession).toHaveBeenCalledWith("best-effort completion");
      expect(executor.createPlan).not.toHaveBeenCalled();
      expect(executor.provider.generate).not.toHaveBeenCalled();
      expect(executor.toolRegistry.cleanup).toHaveBeenCalledOnce();
      expect(executor.daemon.updateTask).not.toHaveBeenCalled();
    },
  );

  it.each(["/onboard", "/start", "/begin"])(
    "routes %s through deterministic completion with the substantive answer and projections",
    async (command) => {
      const executor = createExecutorForEarlyCompletion(command);
      executor.daemon.completeTask.mockResolvedValue({
        ...executor.task,
        status: "completed",
        terminalStatus: "ok",
      });

      await executor.execute();

      const answer =
        `${command} opens the onboarding flow in the desktop UI.\n\n` +
        "Use it from the main composer or Settings > Appearance > Run onboarding again. " +
        "That flow updates your assistant profile, priorities, tools, response style, and workspace kit notes.";
      expect(executor.updateConversationHistory).toHaveBeenCalledWith([
        { role: "user", content: [{ type: "text", text: command }] },
        { role: "assistant", content: [{ type: "text", text: answer }] },
      ]);
      expect(executor.emitEvent).toHaveBeenCalledWith("assistant_message", { message: answer });
      expect(executor.taskCompleted).toBe(true);
      expect(executor.task).toMatchObject({
        status: "completed",
        terminalStatus: "ok",
        resultSummary: answer,
        completedAt: expect.any(Number),
      });
      expect(executor.daemon.completeTask).toHaveBeenCalledOnce();
      expect(executor.daemon.completeTask).toHaveBeenCalledWith(
        "task-terminal-state",
        answer,
        expect.objectContaining({
          terminalStatus: "ok",
          terminalStatusReason: "executor_terminal_ok",
          currentAttempt: 3,
          semanticSummary: "Verified completion projection",
        }),
      );
      expect(executor.capturePlaybookOutcome.mock.calls[0][0]).toBe("success");
      expect(executor.stopProgressJournal).toHaveBeenCalledOnce();
      expect(executor.saveConversationSnapshot).toHaveBeenCalledOnce();
      expect(executor.closeAcpxRuntimeSession).toHaveBeenCalledWith("completion");
      expect(executor.createPlan).not.toHaveBeenCalled();
      expect(executor.provider.generate).not.toHaveBeenCalled();
      expect(executor.toolRegistry.cleanup).toHaveBeenCalledOnce();
      expect(executor.daemon.updateTask).not.toHaveBeenCalled();
    },
  );
});
