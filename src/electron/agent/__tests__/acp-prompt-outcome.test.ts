import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentConfig } from "../../../shared/types";
import { TaskExecutor } from "../executor";
import { AgentDaemon } from "../daemon";
import { AcpxChangedPathTracker } from "../AcpxRuntimeRunner";
import { classifyAcpPromptResult } from "../runtime/acp-prompt-outcome";

describe("classifyAcpPromptResult", () => {
  const classify = (stopReason: string | undefined, assistantText = "", artifacts: string[] = []) =>
    classifyAcpPromptResult({ stopReason, assistantText, verifiedArtifactPaths: artifacts });

  it("completes end_turn with a response or with only a verified artifact", () => {
    expect(classify("end_turn", "Done.")).toEqual({ kind: "completed" });
    expect(classify("end_turn", "", ["out.md"])).toEqual({ kind: "completed" });
  });

  it("does not treat an empty end_turn as success", () => {
    expect(classify("end_turn", "   ")).toMatchObject({ kind: "needs_user_action" });
  });

  it.each(["max_tokens", "max_turn_requests"])(
    "%s is partial success with usable output, otherwise needs a decision",
    (reason) => {
      expect(classify(reason, "half an answer")).toMatchObject({
        kind: "partial_success",
        failureClass: "budget_exhausted",
      });
      expect(classify(reason, "", ["draft.md"])).toMatchObject({ kind: "partial_success" });
      expect(classify(reason)).toMatchObject({ kind: "needs_user_action" });
    },
  );

  it("fails refusals and missing or unknown stop reasons", () => {
    expect(classify("refusal", "I can't do that")).toMatchObject({
      kind: "failed",
      reason: expect.stringContaining("refused"),
    });
    expect(classify(undefined, "text")).toMatchObject({
      kind: "failed",
      failureClass: "contract_error",
      reason: expect.stringContaining("without reporting a stop reason"),
    });
    expect(classify("made_up_reason", "text")).toMatchObject({
      kind: "failed",
      failureClass: "contract_error",
      reason: expect.stringContaining("unrecognized stop reason"),
    });
  });

  it("reports cancelled as cancelled", () => {
    expect(classify("cancelled", "partial")).toMatchObject({ kind: "cancelled" });
  });
});

describe("AcpxChangedPathTracker", () => {
  it("records only completed edit-kind calls, merging kind and locations across updates", () => {
    const tracker = new AcpxChangedPathTracker();
    tracker.observe({
      sessionUpdate: "tool_call",
      toolCallId: "a",
      kind: "edit",
      locations: [{ path: "notes.md" }],
    });
    tracker.observe({ sessionUpdate: "tool_call_update", toolCallId: "a", status: "completed" });
    tracker.observe({
      sessionUpdate: "tool_call",
      toolCallId: "b",
      kind: "read",
      status: "completed",
      locations: [{ path: "read-only.md" }],
    });
    tracker.observe({
      sessionUpdate: "tool_call",
      toolCallId: "c",
      kind: "edit",
      status: "failed",
      locations: [{ path: "failed.md" }],
    });
    expect(tracker.changedPaths()).toEqual(["notes.md"]);
  });
});

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function acpExecutor() {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "acp-outcome-"));
  tempDirs.push(workspace);
  const executor = Object.create(TaskExecutor.prototype) as Any;
  executor.task = { id: "task-acp", title: "t", prompt: "p", status: "executing" };
  // ACP runs only with an explicitly unrestricted profile (see assertAcpxExecutionAuthority).
  executor.workspace = {
    path: workspace,
    permissions: {
      read: true,
      write: true,
      delete: true,
      shell: true,
      network: true,
      accessSandboxMode: "danger-full-access",
      accessNetworkMode: "enabled",
    },
  };
  executor.cancelled = false;
  executor.emitEvent = vi.fn();
  executor.getAcpxRuntimeAgentDisplayName = () => "Codex";
  executor.finalizeTaskBestEffort = vi.fn();
  executor.capturePlaybookOutcome = vi.fn();
  executor.stopProgressJournal = vi.fn();
  executor.saveConversationSnapshot = vi.fn();
  executor.persistBestKnownOutcome = vi.fn(function (this: Any, summary: string) {
    this.bestKnownOutcome = { resultSummary: summary };
  });
  executor.buildResultSummary = () => "";
  executor.applyRuntimeTaskProjectionToTask = () => ({});
  executor.emitRunSummary = vi.fn();
  executor.emitTerminalFailureOnce = vi.fn();
  executor.closeAcpxRuntimeSession = vi.fn(async () => undefined);
  executor.daemon = {
    updateTask: vi.fn(),
    failTask: vi.fn(() => true),
    recordExternalTaskCancellation: vi.fn(),
  };
  return { executor, workspace };
}

describe("TaskExecutor.applyAcpPromptResult", () => {
  it.each(["initial", "follow_up"] as const)(
    "%s: end_turn with text finalizes best-effort without explicit ok metadata",
    (phase) => {
      const { executor } = acpExecutor();
      executor.applyAcpPromptResult({ assistantText: "All done.", stopReason: "end_turn" }, phase);
      expect(executor.finalizeTaskBestEffort).toHaveBeenCalledTimes(1);
      const [summary, , metadata] = executor.finalizeTaskBestEffort.mock.calls[0];
      expect(summary).toBe("All done.");
      // No forced terminal status: verification requirements still apply.
      expect(metadata).toBeUndefined();
      expect(executor.capturePlaybookOutcome).not.toHaveBeenCalled();
    },
  );

  it.each(["initial", "follow_up"] as const)(
    "%s: tool-only output completes when the reported file exists",
    (phase) => {
      const { executor, workspace } = acpExecutor();
      fs.writeFileSync(path.join(workspace, "report.md"), "# report");
      executor.applyAcpPromptResult(
        { assistantText: "", stopReason: "end_turn", changedPaths: ["report.md"] },
        phase,
      );
      const [summary, , metadata] = executor.finalizeTaskBestEffort.mock.calls[0];
      expect(summary).toContain("report.md");
      expect(metadata).toBeUndefined();
    },
  );

  it("does not call a plan unfinished because its files are not there yet", () => {
    const { executor } = acpExecutor();
    const result = { assistantText: "1. Write report.md", stopReason: "end_turn" };
    const turn = { prompt: "Write the result to report.md", startedAt: Date.now() };
    const ended = (agentConfig: AgentConfig) => {
      executor.task.agentConfig = agentConfig;
      executor.applyAcpPromptResult(result, "initial", turn);
      return executor.finalizeTaskBestEffort.mock.lastCall[2];
    };
    expect(ended({})).toMatchObject({ terminalStatus: "partial_success" });
    expect(ended({ executionMode: "plan", executionModeSource: "user" })).toBeUndefined();
  });

  // macOS keeps folderless sessions under /var, which programs report as /private/var.
  it.skipIf(process.platform === "win32")("finds a file that is reported by its real path", () => {
    const { executor, workspace } = acpExecutor();
    const real = fs.realpathSync(workspace);
    const link = path.join(real, "link");
    fs.mkdirSync(path.join(real, "folder"));
    fs.symlinkSync(path.join(real, "folder"), link);
    executor.workspace.path = link;
    const file = path.join(real, "folder", "report.md");
    fs.writeFileSync(file, "# report");
    executor.applyAcpPromptResult(
      { assistantText: "", stopReason: "end_turn", changedPaths: [file] },
      "initial",
    );
    const [summary, , metadata] = executor.finalizeTaskBestEffort.mock.calls[0];
    expect(summary).toContain("report.md");
    expect(metadata).toBeUndefined();
  });

  it.each(["initial", "follow_up"] as const)(
    "%s: empty output or a missing reported artifact needs user action",
    (phase) => {
      const { executor } = acpExecutor();
      executor.applyAcpPromptResult(
        {
          assistantText: "",
          stopReason: "end_turn",
          changedPaths: ["missing.md", "../outside.md"],
        },
        phase,
      );
      const [, , metadata] = executor.finalizeTaskBestEffort.mock.calls[0];
      expect(metadata).toMatchObject({
        terminalKind: "needs_user_action",
        terminalStatus: "needs_user_action",
      });
    },
  );

  it.each([
    ["initial", "max_tokens"],
    ["follow_up", "max_turn_requests"],
  ] as const)("%s: %s with partial output is budget-exhausted partial success", (phase, reason) => {
    const { executor } = acpExecutor();
    executor.applyAcpPromptResult({ assistantText: "Part one.", stopReason: reason }, phase);
    const [summary, , metadata] = executor.finalizeTaskBestEffort.mock.calls[0];
    expect(summary).toContain("Part one.");
    expect(metadata).toMatchObject({
      terminalKind: "partial_success",
      terminalStatus: "partial_success",
      failureClass: "budget_exhausted",
    });
  });

  it.each(["initial", "follow_up"] as const)(
    "%s: a limit without usable output asks for a continuation decision",
    (phase) => {
      const { executor } = acpExecutor();
      executor.applyAcpPromptResult({ assistantText: "", stopReason: "max_tokens" }, phase);
      expect(executor.finalizeTaskBestEffort.mock.calls[0][2]).toMatchObject({
        terminalKind: "needs_user_action",
      });
    },
  );

  it.each([
    ["initial", "refusal"],
    ["follow_up", undefined],
    ["initial", "unexpected_value"],
  ] as const)("%s: stop reason %s fails the task and keeps output", (phase, reason) => {
    const { executor } = acpExecutor();
    executor.applyAcpPromptResult({ assistantText: "Some text", stopReason: reason }, phase);
    expect(executor.finalizeTaskBestEffort).not.toHaveBeenCalled();
    expect(executor.daemon.failTask).toHaveBeenCalledWith(
      "task-acp",
      expect.any(String),
      expect.objectContaining({
        expectedRunId: "task-acp",
        terminalStatus: "failed",
        failureClass: "contract_error",
        bestKnownOutcome: { resultSummary: "Some text" },
      }),
    );
    expect(executor.emitEvent).toHaveBeenCalledWith(
      "log",
      expect.objectContaining({
        acpStopReason: reason === "unexpected_value" ? "unknown" : (reason ?? null),
        acpOutcome: "failed",
      }),
    );
    expect(JSON.stringify(executor.emitEvent.mock.calls)).not.toContain("unexpected_value");
    expect(executor.capturePlaybookOutcome).not.toHaveBeenCalled();
  });

  it.each(["initial", "follow_up"] as const)(
    "%s: external cancellation persists through the daemon, not best-effort finalization",
    (phase) => {
      const { executor } = acpExecutor();
      executor.applyAcpPromptResult({ assistantText: "partial", stopReason: "cancelled" }, phase);
      expect(executor.finalizeTaskBestEffort).not.toHaveBeenCalled();
      expect(executor.daemon.recordExternalTaskCancellation).toHaveBeenCalledWith(
        "task-acp",
        expect.stringContaining("cancelled"),
      );
      expect(executor.persistBestKnownOutcome).toHaveBeenCalledWith(
        "partial",
        undefined,
        undefined,
        expect.stringContaining("cancelled"),
      );
    },
  );

  it("a turn's outcome does not leak into the next follow-up's finalization", () => {
    const { executor } = acpExecutor();
    executor.terminalStatus = "ok";
    executor.failureClass = undefined;
    executor.applyAcpPromptResult(
      { assistantText: "Part one.", stopReason: "max_tokens" },
      "initial",
    );
    executor.applyAcpPromptResult({ assistantText: "", stopReason: "end_turn" }, "follow_up");
    executor.applyAcpPromptResult({ assistantText: "No.", stopReason: "refusal" }, "follow_up");
    // finalizeTaskBestEffort treats these as the implicit status of the next completion
    // and skips verification when they are set; each ACP outcome is passed explicitly.
    expect(executor.terminalStatus).toBe("ok");
    expect(executor.failureClass).toBeUndefined();
  });

  it("a local cancellation racing a zero-exit result wins", () => {
    const { executor } = acpExecutor();
    executor.cancelled = true;
    executor.applyAcpPromptResult({ assistantText: "Done.", stopReason: "end_turn" }, "initial");
    expect(executor.finalizeTaskBestEffort).not.toHaveBeenCalled();
    expect(executor.daemon.updateTask).not.toHaveBeenCalled();
    expect(executor.daemon.recordExternalTaskCancellation).not.toHaveBeenCalled();
  });

  it.each(["initial", "follow_up"])(
    "%s: requires a fresh, valid file even with a factual final answer",
    async (phase) => {
      const { executor, workspace } = acpExecutor();
      const file = path.join(workspace, "export.pdf");
      fs.writeFileSync(file, "%PDF-1.6\n%%EOF");
      const old = new Date(Date.now() - 3_600_000);
      fs.utimesSync(file, old, old);
      const answer = "The plan only supports CSV. PDF is not supported.";
      const runner = {
        createSession: vi.fn(),
        ensureSession: vi.fn(),
        prompt: vi.fn().mockResolvedValue({
          assistantText: answer,
          stopReason: "end_turn",
          changedPaths: ["export.pdf"],
        }),
      };
      executor.getAcpxRuntimeRunner = () => runner;
      executor.daemon.updateTaskStatus = vi.fn();
      executor.buildQuotedAssistantContextMessage = (prompt: string) => prompt;
      executor.daemon.beginFollowUpRun = vi.fn(() => ({ ...executor.task, runId: "new-turn" }));
      const prompt = "Create a PDF report named export.pdf.";
      if (phase === "initial") await executor.executeWithAcpxRuntime(prompt);
      else
        await executor.sendMessageWithAcpxRuntime(prompt, undefined, undefined, {
          suppressUserMessageEvent: true,
        });
      expect(runner.prompt).toHaveBeenCalledOnce();
      expect(executor.finalizeTaskBestEffort.mock.calls[0][0]).toContain(answer);
      expect(executor.finalizeTaskBestEffort.mock.calls[0][2]).toMatchObject({
        terminalStatus: "partial_success",
        failureClass: "contract_error",
      });
      if (phase === "follow_up") expect(executor.task.runId).toBe("new-turn");
    },
  );

  it("accepts a reported write when the exact expected file can be verified", async () => {
    const { executor, workspace } = acpExecutor();
    const prompt = "Write Next.md.";
    executor.getAcpxRuntimeRunner = () => ({
      createSession: vi.fn(),
      prompt: async () => {
        fs.writeFileSync(path.join(workspace, "Next.md"), "# Next steps");
        return { assistantText: "", stopReason: "end_turn", changedPaths: ["Next.md"] };
      },
    });
    executor.daemon.updateTaskStatus = vi.fn();
    await executor.executeWithAcpxRuntime(prompt);
    expect(executor.finalizeTaskBestEffort.mock.calls[0][0]).toContain("Next.md");
    expect(executor.finalizeTaskBestEffort.mock.calls[0][2]).toBeUndefined();
  });

  it("accepts a reported write whose mtime trails the turn start by a coarse clock tick", async () => {
    const { executor, workspace } = acpExecutor();
    executor.getAcpxRuntimeRunner = () => ({
      createSession: vi.fn(),
      prompt: async () => {
        const file = path.join(workspace, "Next.md");
        fs.writeFileSync(file, "# Next steps");
        // Linux stamps a fresh write from its coarse clock, up to a tick behind Date.now().
        const tick = new Date(Date.now() - 10);
        fs.utimesSync(file, tick, tick);
        return { assistantText: "", stopReason: "end_turn", changedPaths: ["Next.md"] };
      },
    });
    executor.daemon.updateTaskStatus = vi.fn();
    await executor.executeWithAcpxRuntime("Write Next.md.");
    expect(executor.finalizeTaskBestEffort.mock.calls[0][0]).toContain("Next.md");
    expect(executor.finalizeTaskBestEffort.mock.calls[0][2]).toBeUndefined();
  });

  it("does not send a follow-up when the previous run is still stopping", async () => {
    const { executor } = acpExecutor();
    const runner = { ensureSession: vi.fn(), prompt: vi.fn() };
    executor.getAcpxRuntimeRunner = () => runner;
    executor.daemon.beginFollowUpRun = vi.fn(() => undefined);
    executor.daemon.updateTaskStatus = vi.fn();
    executor.buildQuotedAssistantContextMessage = (prompt: string) => prompt;
    await expect(
      executor.sendMessageWithAcpxRuntime("Continue", undefined, undefined, {
        suppressUserMessageEvent: true,
      }),
    ).rejects.toThrow("Run changed");
    expect(runner.ensureSession).not.toHaveBeenCalled();
    expect(runner.prompt).not.toHaveBeenCalled();
  });

  it.each(["initial", "follow_up"])(
    "%s ignores a late external refusal for a prior run",
    async (turn) => {
      const { executor } = acpExecutor();
      executor.task.runId = "first";
      let active = executor.task;
      executor.daemon.getTask = () => active;
      executor.daemon.updateTaskStatus = vi.fn();
      executor.buildQuotedAssistantContextMessage = (prompt: string) => prompt;
      const runner = {
        createSession: vi.fn(),
        ensureSession: vi.fn(),
        prompt: vi.fn(async () => {
          active = { ...executor.task, runId: "second" };
          return { assistantText: "old answer", stopReason: "refusal" };
        }),
      };
      executor.getAcpxRuntimeRunner = () => runner;
      if (turn === "initial") await executor.executeWithAcpxRuntime("Check");
      else
        await executor.sendMessageWithAcpxRuntime("Check", undefined, undefined, {
          suppressUserMessageEvent: true,
        });
      expect(runner.prompt).toHaveBeenCalledOnce();
      expect(executor.daemon.updateTask).not.toHaveBeenCalled();
      expect(executor.daemon.failTask).not.toHaveBeenCalled();
      expect(executor.emitTerminalFailureOnce).not.toHaveBeenCalled();
      expect(executor.task.providerStop).toBeUndefined();
    },
  );

  it("does not send a prompt when cancelled during ACP session setup", async () => {
    const { executor } = acpExecutor();
    executor.daemon.updateTaskStatus = vi.fn();
    const runner = {
      createSession: async () => {
        executor.cancelled = true;
      },
      prompt: vi.fn(),
    };
    executor.getAcpxRuntimeRunner = () => runner;
    await executor.executeWithAcpxRuntime("Check");
    expect(runner.prompt).not.toHaveBeenCalled();
  });

  it("fails an admitted ACP follow-up when the adapter becomes unavailable", async () => {
    const { executor } = acpExecutor();
    executor.daemon.beginFollowUpRun = () => ({ ...executor.task, runId: "next" });
    executor.buildQuotedAssistantContextMessage = (prompt: string) => prompt;
    const runner = {
      ensureSession: vi.fn().mockRejectedValue(new Error("Adapter unavailable")),
      prompt: vi.fn(),
    };
    executor.getAcpxRuntimeRunner = () => runner;
    await expect(
      executor.sendMessageWithAcpxRuntime("Continue", undefined, undefined, {
        suppressUserMessageEvent: true,
      }),
    ).rejects.toThrow("Adapter unavailable");
    expect(executor.daemon.failTask).toHaveBeenCalledWith(
      "task-acp",
      "Adapter unavailable",
      expect.objectContaining({ expectedRunId: "next" }),
    );
    expect(runner.prompt).not.toHaveBeenCalled();
  });

  it("executeWithAcpxRuntime classifies the prompt, not the session create result", async () => {
    const { executor } = acpExecutor();
    const runner = {
      // Session commands legitimately carry no stop reason.
      createSession: vi.fn(async () => ({ assistantText: "" })),
      ensureSession: vi.fn(),
      prompt: vi.fn(async () => ({ assistantText: "Done.", stopReason: "end_turn" })),
    };
    executor.getAcpxRuntimeRunner = () => runner;
    executor.daemon.updateTaskStatus = vi.fn();
    executor.getContractPrompt = () => "do it";
    await executor.executeWithAcpxRuntime("do it");
    // Classifying the create result (no stop reason) would have failed the task.
    expect(executor.finalizeTaskBestEffort).toHaveBeenCalledTimes(1);
    expect(executor.finalizeTaskBestEffort.mock.calls[0][0]).toBe("Done.");
    expect(executor.daemon.updateTask).not.toHaveBeenCalled();
  });
});

describe("AgentDaemon.recordExternalTaskCancellation", () => {
  it("persists cancelled status, releases the queue slot, and is not a user cancel", async () => {
    const task = { id: "task-ext", status: "executing", workspaceId: "w" };
    const executorCancel = vi.fn();
    const cancelRunForRootTask = vi.fn(async () => ({
      runIds: ["graph-run-ext"],
      acknowledgedNodeIds: [],
      terminalNodeIds: [],
      unresolvedNodeIds: [],
    }));
    const daemonLike = Object.assign(Object.create(AgentDaemon.prototype), {
      pendingContinuationTaskIds: new Set(["task-ext"]),
      pendingTaskImages: new Map(),
      activeTasks: new Map([["task-ext", { executor: { cancel: executorCancel } }]]),
      orchestrationGraphEngine: { cancelRunForRootTask },
      taskRepo: { findByParent: vi.fn(() => []) },
      cancelTaskRecord: vi.fn(),
      logEvent: vi.fn(),
      finishQueueSlot: vi.fn(),
    }) as Any;
    daemonLike.recordExternalTaskCancellation(task.id, "The external agent cancelled.");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(daemonLike.cancelTaskRecord).toHaveBeenCalledWith(
      "task-ext",
      "The external agent cancelled.",
    );
    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-ext",
      "agent_interrupt_confirmed",
      expect.objectContaining({ actor: "external_runtime", status: "cancelled" }),
    );
    expect(daemonLike.finishQueueSlot).toHaveBeenCalledWith("task-ext");
    expect(cancelRunForRootTask).toHaveBeenCalledWith("task-ext");
    expect(daemonLike.pendingContinuationTaskIds.has("task-ext")).toBe(false);
    expect(executorCancel).not.toHaveBeenCalled();
  });
});
