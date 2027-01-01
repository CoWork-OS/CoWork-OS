import { describe, expect, it, vi } from "vitest";
import type { LLMMessage } from "../llm";
import {
  appendAssistantResponseToConversation,
  buildCommandFailureSignature,
  buildLoopTurnLimitWarning,
  buildMaxTokensExhaustedNotice,
  computeToolFailureDecision,
  handleMaxTokensRecovery,
  isForwardLookingIntentOnlyText,
  maybeInjectLowProgressNudge,
  maybeInjectStopReasonNudge,
  nextToolUseStreak,
  recordPackagingFailureFingerprint,
  shouldRetryEmptyFollowUpEndTurn,
  shouldAllowBotMessagingDuringFollowUpToolLock,
  shouldAllowCrewHandoverDuringFollowUpToolLock,
  shouldForceStopAfterSkippedToolOnlyTurns,
  shouldLockFollowUpToolCalls,
  ToolLoopProgressTracker,
  type ToolLoopCall,
  updateSkippedToolOnlyTurnStreak,
} from "../executor-loop-utils";

describe("executor-loop-utils guardrails", () => {
  it("skips max_tokens retry when turn budget is nearly exhausted", () => {
    const messages: LLMMessage[] = [];
    const result = handleMaxTokensRecovery({
      response: {
        stopReason: "max_tokens",
        content: [{ type: "text", text: "partial output" }],
      },
      messages,
      recoveryCount: 0,
      maxRecoveries: 3,
      remainingTurns: 1,
      minTurnsRequiredForRetry: 1,
      log: vi.fn(),
      emitMaxTokensRecovery: vi.fn(),
    });

    expect(result.action).toBe("exhausted");
    expect(messages.length).toBe(1);
    expect(messages[0].role).toBe("assistant");
  });

  it("retries max_tokens when enough turn budget remains", () => {
    const messages: LLMMessage[] = [];
    const result = handleMaxTokensRecovery({
      response: {
        stopReason: "max_tokens",
        content: [{ type: "text", text: "partial output" }],
      },
      messages,
      recoveryCount: 0,
      maxRecoveries: 3,
      remainingTurns: 3,
      minTurnsRequiredForRetry: 1,
      log: vi.fn(),
      emitMaxTokensRecovery: vi.fn(),
    });

    expect(result.action).toBe("retry");
    expect(messages.length).toBe(2);
    expect(messages[0].role).toBe("assistant");
    expect(messages[1].role).toBe("user");
  });

  it("treats unavailable tools with explicit alternatives as recoverable", () => {
    const decision = computeToolFailureDecision({
      toolResults: [
        {
          type: "tool_result",
          tool_use_id: "tool-1",
          content: JSON.stringify({
            error: 'Tool "create_document" is not available.',
            unavailable: true,
            alternatives: ["write_file"],
          }),
          is_error: true,
        },
      ] as Any,
      hasDisabledToolAttempt: false,
      hasDuplicateToolAttempt: false,
      hasUnavailableToolAttempt: true,
      hasHardToolFailureAttempt: false,
      toolRecoveryHintInjected: false,
      iterationCount: 1,
      maxIterations: 6,
      allowRecoveryHint: true,
    });

    expect(decision.shouldStopFromFailures).toBe(false);
    expect(decision.shouldStopFromHardFailure).toBe(false);
    expect(decision.shouldInjectRecoveryHint).toBe(true);
  });

  it("skips continuation retries when adaptive output handling disallows it", () => {
    const messages: LLMMessage[] = [];
    const result = handleMaxTokensRecovery({
      response: {
        stopReason: "max_tokens",
        content: [{ type: "text", text: "partial output" }],
      },
      messages,
      recoveryCount: 0,
      maxRecoveries: 3,
      remainingTurns: 3,
      minTurnsRequiredForRetry: 1,
      allowRetry: false,
      log: vi.fn(),
      emitMaxTokensRecovery: vi.fn(),
    });

    expect(result.action).toBe("exhausted");
    expect(messages).toHaveLength(1);
    expect(messages[0].role).toBe("assistant");
  });

  it("injects low-progress nudge for repeated mixed-tool probing on same target", () => {
    const calls: ToolLoopCall[] = [
      { tool: "read", target: "/tmp/a.html:1-200", baseTarget: "/tmp/a.html" },
      { tool: "search", target: "/tmp/a.html", baseTarget: "/tmp/a.html" },
      { tool: "read", target: "/tmp/a.html:200-400", baseTarget: "/tmp/a.html" },
      { tool: "browser_navigate", target: "/tmp/a.html", baseTarget: "/tmp/a.html" },
      { tool: "search", target: "/tmp/a.html", baseTarget: "/tmp/a.html" },
      { tool: "read", target: "/tmp/a.html:400-600", baseTarget: "/tmp/a.html" },
      { tool: "search", target: "/tmp/a.html", baseTarget: "/tmp/a.html" },
      { tool: "read", target: "/tmp/a.html:600-800", baseTarget: "/tmp/a.html" },
    ];
    const messages: LLMMessage[] = [];

    const injected = maybeInjectLowProgressNudge({
      recentToolCalls: calls,
      messages,
      lowProgressNudgeInjected: false,
      phaseLabel: "step",
      log: vi.fn(),
    });

    expect(injected).toBe(true);
    expect(messages.length).toBe(1);
    const text = String((messages[0].content as Any[])[0]?.text || "");
    expect(text).toContain("repeatedly probing the same target");
  });

  it("does not inject low-progress nudge for diverse targets", () => {
    const calls: ToolLoopCall[] = [
      { tool: "read", target: "/tmp/a.html:1-200", baseTarget: "/tmp/a.html" },
      { tool: "search", target: "/tmp/b.html", baseTarget: "/tmp/b.html" },
      { tool: "read", target: "/tmp/c.html:1-200", baseTarget: "/tmp/c.html" },
      { tool: "search", target: "/tmp/d.html", baseTarget: "/tmp/d.html" },
      { tool: "read", target: "/tmp/e.html:1-200", baseTarget: "/tmp/e.html" },
      { tool: "search", target: "/tmp/f.html", baseTarget: "/tmp/f.html" },
      { tool: "read", target: "/tmp/g.html:1-200", baseTarget: "/tmp/g.html" },
      { tool: "search", target: "/tmp/h.html", baseTarget: "/tmp/h.html" },
    ];
    const messages: LLMMessage[] = [];

    const injected = maybeInjectLowProgressNudge({
      recentToolCalls: calls,
      messages,
      lowProgressNudgeInjected: false,
      phaseLabel: "step",
      log: vi.fn(),
    });

    expect(injected).toBe(false);
    expect(messages.length).toBe(0);
  });

  it("injects an escalation nudge when low-progress looping continues after the first nudge", () => {
    const calls: ToolLoopCall[] = [
      { tool: "read", target: "/tmp/a.html:1-200", baseTarget: "/tmp/a.html" },
      { tool: "search", target: "/tmp/a.html", baseTarget: "/tmp/a.html" },
      { tool: "read", target: "/tmp/a.html:200-400", baseTarget: "/tmp/a.html" },
      { tool: "browser_navigate", target: "/tmp/a.html", baseTarget: "/tmp/a.html" },
      { tool: "search", target: "/tmp/a.html", baseTarget: "/tmp/a.html" },
      { tool: "read", target: "/tmp/a.html:400-600", baseTarget: "/tmp/a.html" },
      { tool: "search", target: "/tmp/a.html", baseTarget: "/tmp/a.html" },
      { tool: "read", target: "/tmp/a.html:600-800", baseTarget: "/tmp/a.html" },
    ];
    const messages: LLMMessage[] = [];

    const injected = maybeInjectLowProgressNudge({
      recentToolCalls: calls,
      messages,
      lowProgressNudgeInjected: true,
      phaseLabel: "step",
      log: vi.fn(),
    });

    expect(injected).toBe(true);
    expect(messages.length).toBe(1);
    const text = String((messages[0].content as Any[])[0]?.text || "");
    expect(text).toContain("[LOW_PROGRESS_ESCALATION]");
  });

  it("injects stop-reason nudge on repeated tool_use stops", () => {
    const messages: LLMMessage[] = [];
    const injected = maybeInjectStopReasonNudge({
      stopReason: "tool_use",
      consecutiveToolUseStops: 6,
      consecutiveMaxTokenStops: 0,
      remainingTurns: 4,
      messages,
      phaseLabel: "follow-up",
      stopReasonNudgeInjected: false,
      log: vi.fn(),
    });

    expect(injected).toBe(true);
    expect(messages.length).toBe(1);
    expect(String((messages[0].content as Any[])[0]?.text || "")).toContain("repeated tool-use");
    expect(String((messages[0].content as Any[])[0]?.text || "")).toContain(
      "planned or prepared is not executed work",
    );
    expect(String((messages[0].content as Any[])[0]?.text || "")).toContain(
      "Never repeat an unknown effect",
    );
  });

  it("injects required-write nudge instead of stop-tools when suppressed", () => {
    const messages: LLMMessage[] = [];
    const injected = maybeInjectStopReasonNudge({
      stopReason: "tool_use",
      consecutiveToolUseStops: 6,
      consecutiveMaxTokenStops: 0,
      remainingTurns: 4,
      messages,
      phaseLabel: "step",
      stopReasonNudgeInjected: false,
      suppressToolUseStopNudge: true,
      requiredToolNames: ["create_document"],
      log: vi.fn(),
    });

    expect(injected).toBe(true);
    expect(messages.length).toBe(1);
    expect(String((messages[0].content as Any[])[0]?.text || "")).toContain(
      "requires an artifact mutation",
    );
    expect(String((messages[0].content as Any[])[0]?.text || "")).toContain("create_document");
  });

  it("locks follow-up tool calls after persistent tool_use streak", () => {
    const shouldLock = shouldLockFollowUpToolCalls({
      stopReason: "tool_use",
      consecutiveToolUseStops: 10,
      followUpToolCallCount: 12,
      stopReasonNudgeInjected: true,
    });
    expect(shouldLock).toBe(true);
  });

  it("only preserves authorized bot messaging during follow-up tool locking", () => {
    expect(
      shouldAllowBotMessagingDuringFollowUpToolLock({
        toolName: "send_agent_message",
        botConversation: true,
        botMessagingAuthorized: true,
      }),
    ).toBe(true);
    expect(
      shouldAllowBotMessagingDuringFollowUpToolLock({
        toolName: "web_search",
        botConversation: true,
        botMessagingAuthorized: true,
      }),
    ).toBe(false);
    expect(
      shouldAllowBotMessagingDuringFollowUpToolLock({
        toolName: "send_agent_message",
        botConversation: true,
        botMessagingAuthorized: false,
      }),
    ).toBe(false);
  });

  it("keeps the handover of a crew agent open for a few calls during a lock", () => {
    const allowed = (toolName: string, hasStudioSeat = true, handoversUsed = 0) =>
      shouldAllowCrewHandoverDuringFollowUpToolLock({ toolName, hasStudioSeat, handoversUsed });
    expect(allowed("studio_send")).toBe(true);
    expect(allowed("studio_submit", true, 2)).toBe(true);
    expect(allowed("studio_send", true, 3)).toBe(false);
    expect(allowed("studio_send", false)).toBe(false);
    expect(allowed("studio_job_start")).toBe(false);
  });

  it("does not lock follow-up tool calls before nudge/streak threshold", () => {
    const shouldLock = shouldLockFollowUpToolCalls({
      stopReason: "tool_use",
      consecutiveToolUseStops: 7,
      followUpToolCallCount: 12,
      stopReasonNudgeInjected: false,
    });
    expect(shouldLock).toBe(false);
  });

  it("locks follow-up tool calls immediately when remaining turn budget is critically low", () => {
    const shouldLock = shouldLockFollowUpToolCalls({
      stopReason: "tool_use",
      consecutiveToolUseStops: 1,
      followUpToolCallCount: 1,
      stopReasonNudgeInjected: false,
      remainingTurns: 2,
      immediateTurnBudgetThreshold: 2,
    });
    expect(shouldLock).toBe(true);
  });

  it("does not lock on low remaining turn budget when immediate budget locking is disabled", () => {
    const shouldLock = shouldLockFollowUpToolCalls({
      stopReason: "tool_use",
      consecutiveToolUseStops: 1,
      followUpToolCallCount: 1,
      stopReasonNudgeInjected: false,
      remainingTurns: 2,
      immediateTurnBudgetThreshold: 2,
      allowImmediateTurnBudgetLock: false,
    });
    expect(shouldLock).toBe(false);
  });

  it("locks follow-up tool calls after repeated identical packaging failures", () => {
    const counts = new Map<string, number>();
    const first = recordPackagingFailureFingerprint({
      toolName: "run_command",
      input: { command: "python3 make_pdf.py --output book.pdf" },
      error: "Command exited with code 1",
      counts,
    });
    const second = recordPackagingFailureFingerprint({
      toolName: "run_command",
      input: { command: "python3 make_pdf.py --output book.pdf" },
      error: "Command exited with code 1",
      counts,
    });

    expect(first.isPackagingFailure).toBe(true);
    expect(first.count).toBe(1);
    expect(second.count).toBe(2);
    expect(second.thresholdReached).toBe(true);

    const shouldLock = shouldLockFollowUpToolCalls({
      stopReason: "tool_use",
      consecutiveToolUseStops: 1,
      followUpToolCallCount: 2,
      stopReasonNudgeInjected: false,
      repeatedPackagingFailureCount: second.count,
    });
    expect(shouldLock).toBe(true);
  });

  it("ignores non-packaging failures for early follow-up locking", () => {
    const counts = new Map<string, number>();
    const result = recordPackagingFailureFingerprint({
      toolName: "read_file",
      input: { path: "notes.txt" },
      error: "ENOENT",
      counts,
    });

    expect(result.isPackagingFailure).toBe(false);
    expect(result.count).toBe(0);
    expect(counts.size).toBe(0);
  });

  it("tracks skipped-tool-only streak and forces stop after threshold", () => {
    let streak = updateSkippedToolOnlyTurnStreak({
      skippedToolCalls: 2,
      hasTextInThisResponse: false,
      previousStreak: 0,
    });
    expect(streak).toBe(1);
    expect(shouldForceStopAfterSkippedToolOnlyTurns(streak, 2)).toBe(false);

    streak = updateSkippedToolOnlyTurnStreak({
      skippedToolCalls: 1,
      hasTextInThisResponse: false,
      previousStreak: streak,
    });
    expect(streak).toBe(2);
    expect(shouldForceStopAfterSkippedToolOnlyTurns(streak, 2)).toBe(true);

    streak = updateSkippedToolOnlyTurnStreak({
      skippedToolCalls: 1,
      hasTextInThisResponse: true,
      previousStreak: streak,
    });
    expect(streak).toBe(0);
  });

  it("does not hard-stop on duplicate-only tool failures and injects one recovery hint", () => {
    const decision = computeToolFailureDecision({
      toolResults: [{ type: "tool_result", tool_use_id: "x", content: "{}", is_error: true }],
      hasDisabledToolAttempt: false,
      hasDuplicateToolAttempt: true,
      hasUnavailableToolAttempt: false,
      hasHardToolFailureAttempt: false,
      toolRecoveryHintInjected: false,
      iterationCount: 1,
      maxIterations: 10,
      allowRecoveryHint: true,
    });

    expect(decision.allToolsFailed).toBe(true);
    expect(decision.shouldStopFromFailures).toBe(false);
    expect(decision.shouldInjectRecoveryHint).toBe(true);
  });

  it("treats a rate limit like a duplicate: no hard stop and one recovery hint", () => {
    const decision = computeToolFailureDecision({
      toolResults: [{ type: "tool_result", tool_use_id: "x", content: "{}", is_error: true }],
      hasDisabledToolAttempt: false,
      hasDuplicateToolAttempt: false,
      hasRateLimitedToolAttempt: true,
      hasUnavailableToolAttempt: false,
      hasHardToolFailureAttempt: false,
      toolRecoveryHintInjected: false,
      iterationCount: 1,
      maxIterations: 10,
      allowRecoveryHint: true,
    });

    expect(decision.shouldStopFromFailures).toBe(false);
    expect(decision.shouldInjectRecoveryHint).toBe(true);
  });

  it("retries empty follow-up end_turn responses instead of silently finalizing", () => {
    expect(
      shouldRetryEmptyFollowUpEndTurn({
        wantsToEnd: true,
        hasTextInThisResponse: false,
        hasProvidedTextResponse: false,
        hadToolCalls: false,
      }),
    ).toBe(true);

    expect(
      shouldRetryEmptyFollowUpEndTurn({
        wantsToEnd: true,
        hasTextInThisResponse: true,
        hasProvidedTextResponse: true,
        hadToolCalls: false,
      }),
    ).toBe(false);
  });

  it("answers an empty response with a user nudge instead of an assistant placeholder", () => {
    const messages: LLMMessage[] = [{ role: "user", content: "Do the task" }];

    const emptyCount = appendAssistantResponseToConversation(
      messages,
      { content: [], stopReason: "end_turn" },
      0,
    );

    expect(emptyCount).toBe(1);
    expect(messages).toHaveLength(2);
    // A trailing assistant turn is an assistant prefill, which Claude 4.6+ rejects.
    expect(messages[1].role).toBe("user");
    expect(JSON.stringify(messages[1].content)).toContain("empty");
  });

  it("appends non-empty assistant content and resets the empty-response count", () => {
    const messages: LLMMessage[] = [{ role: "user", content: "Do the task" }];

    const emptyCount = appendAssistantResponseToConversation(
      messages,
      { content: [{ type: "text", text: "done" }], stopReason: "end_turn" },
      2,
    );

    expect(emptyCount).toBe(0);
    expect(messages[1]).toEqual({ role: "assistant", content: [{ type: "text", text: "done" }] });
  });

  it("retries a truncated tool call with split-the-write instructions", () => {
    const messages: LLMMessage[] = [{ role: "user", content: "Write the report" }];
    const result = handleMaxTokensRecovery({
      response: {
        stopReason: "max_tokens",
        content: [
          { type: "text", text: "Writing the report now." },
          {
            type: "tool_use",
            id: "t1",
            name: "write_file",
            input: { path: "report.md", content: "# Report\npartial" },
          },
        ],
      },
      messages,
      recoveryCount: 0,
      maxRecoveries: 3,
      remainingTurns: 10,
      minTurnsRequiredForRetry: 0,
      log: vi.fn(),
      emitMaxTokensRecovery: vi.fn(),
    });

    expect(result).toEqual({ action: "retry", recoveryCount: 1 });
    // The truncated call is dropped (it never ran); the text is kept.
    expect(messages[1]).toEqual({
      role: "assistant",
      content: [{ type: "text", text: "Writing the report now." }],
    });
    const instruction = JSON.stringify(messages[2]);
    expect(messages[2].role).toBe("user");
    expect(instruction).toMatch(/discarded/);
    expect(instruction).toMatch(/multiple/i);
  });

  it("asks for the complete answer again after a text-only truncation", () => {
    const messages: LLMMessage[] = [{ role: "user", content: "Explain the findings" }];
    handleMaxTokensRecovery({
      response: { stopReason: "max_tokens", content: [{ type: "text", text: "PART-ONE" }] },
      messages,
      recoveryCount: 0,
      maxRecoveries: 3,
      remainingTurns: 10,
      log: vi.fn(),
      emitMaxTokensRecovery: vi.fn(),
    });

    // A "continue where you left off" reply would replace the first part in the
    // recorded output, so the model is asked for the whole answer instead.
    const instruction = JSON.stringify(messages.at(-1));
    expect(instruction).toMatch(/complete response/i);
    expect(instruction).not.toMatch(/continue from where you left off/i);
  });

  it("keeps the partial text visible when a truncated turn cannot be retried", () => {
    expect(
      buildMaxTokensExhaustedNotice({ content: [{ type: "text", text: "Section one" }] }),
    ).toMatch(/^Section one\n\n.*output token limit/s);
    expect(buildMaxTokensExhaustedNotice({ content: [] })).toMatch(/output token limit/);
  });
});

describe("isForwardLookingIntentOnlyText", () => {
  it.each([
    "I'll start by listing the project files.",
    "Let me check the project structure first.",
    "First, I will read the README.",
    "Sure! Let me take a look at the config.",
    "I'm going to search for the failing test. Then I'll fix it.",
    "Now I'll run the tests.",
    "Let me fetch https://example.com/docs and summarize it.",
  ])("treats a stated next action with no result as intent-only: %s", (text) => {
    expect(isForwardLookingIntentOnlyText(text)).toBe(true);
  });

  it.each([
    "",
    "The project has three main modules: api, core and ui.",
    "I'll summarize: the main modules are api, core and ui.",
    "Here are the main modules:\n- api\n- core",
    "Let me know if you need more detail.",
    "I'll note that the build passes on main.",
    "Let me explain the structure. The api module handles HTTP. The core module holds the logic. The ui module renders it.",
    "I checked the files. Let me know if you want me to change anything.",
  ])("does not treat an answer as intent-only: %s", (text) => {
    expect(isForwardLookingIntentOnlyText(text)).toBe(false);
  });
});

describe("progress-aware tool-use streak", () => {
  // Drives the stop nudge and the follow-up lock the way the follow-up loop
  // does, returning the turn at which tool calls get locked (or -1).
  const lockTurn = (turnMadeProgress: (turn: number) => boolean, turns = 30): number => {
    let streak = 0;
    let nudged = false;
    let toolCalls = 0;
    let previousTurnMadeProgress = false;
    for (let turn = 1; turn <= turns; turn += 1) {
      streak = nextToolUseStreak({
        stopReason: "tool_use",
        previousStreak: streak,
        previousTurnMadeProgress,
      });
      toolCalls += 1;
      nudged = maybeInjectStopReasonNudge({
        stopReason: "tool_use",
        consecutiveToolUseStops: streak,
        consecutiveMaxTokenStops: 0,
        remainingTurns: 1_000,
        messages: [],
        phaseLabel: "follow-up",
        stopReasonNudgeInjected: nudged,
        minToolUseStreak: 5,
        log: () => undefined,
      });
      if (
        shouldLockFollowUpToolCalls({
          stopReason: "tool_use",
          consecutiveToolUseStops: streak,
          followUpToolCallCount: toolCalls,
          stopReasonNudgeInjected: nudged,
          remainingTurns: 1_000,
          allowImmediateTurnBudgetLock: false,
          minStreak: 10,
          minToolCalls: 8,
        })
      ) {
        return turn;
      }
      previousTurnMadeProgress = turnMadeProgress(turn);
    }
    return -1;
  };

  it("restarts the streak after a turn that made progress and resets it on a non-tool stop", () => {
    expect(
      nextToolUseStreak({
        stopReason: "tool_use",
        previousStreak: 7,
        previousTurnMadeProgress: false,
      }),
    ).toBe(8);
    expect(
      nextToolUseStreak({
        stopReason: "tool_use",
        previousStreak: 7,
        previousTurnMadeProgress: true,
      }),
    ).toBe(1);
    expect(
      nextToolUseStreak({
        stopReason: "end_turn",
        previousStreak: 7,
        previousTurnMadeProgress: false,
      }),
    ).toBe(0);
  });

  it("does not lock follow-up tool calls while turns keep editing files or fixing tests", () => {
    expect(lockTurn((turn) => turn % 3 === 0)).toBe(-1);
  });

  it("still locks tool calls when tool use stops converging", () => {
    expect(lockTurn(() => false)).toBe(10);
    // Progress early on does not exempt a later run of non-converging turns.
    expect(lockTurn((turn) => turn === 4)).toBe(14);
  });
});

describe("ToolLoopProgressTracker", () => {
  it("counts only returned nonempty files in a mixed read_files batch, across single and batched reads", () => {
    const tracker = new ToolLoopProgressTracker();
    const input = { path: "src", patterns: ["*.ts"] };
    const first = { path: "src/a.ts", content: "export const a = 1;" };
    const empty = { path: "src/b.ts", content: "" };
    const batch = {
      success: true,
      files: [first, empty],
      skippedFiles: [{ path: "src/c.ts", reason: "missing" }],
    };
    expect(tracker.recordOutcome("read_files", input, true, batch)).toBe(true);
    tracker.consumeTurnProgress();
    expect(tracker.recordOutcome("read_files", { ...input, path: "." }, true, batch)).toBe(false);
    expect(tracker.recordOutcome("read_file", { path: first.path }, true, first)).toBe(false);
    expect(tracker.recordOutcome("read_files", input, true, { files: [empty] })).toBe(false);
    expect(tracker.recordOutcome("read_files", input, true, { ...batch, files: [] })).toBe(false);
    expect(tracker.consumeTurnProgress()).toBe(false);
    expect(
      tracker.recordOutcome("read_files", input, true, {
        files: [{ ...empty, content: "Now readable" }],
      }),
    ).toBe(true);
  });

  it("counts pictures looked at and messages of a crew, but not the same ones again", () => {
    const tracker = new ToolLoopProgressTracker();
    const look = (path: string, prompt: string, text: string) =>
      tracker.recordOutcome("analyze_image", { path, prompt }, true, { success: true, text });
    expect(look("s1/0125.png", "Any banding?", "No banding.")).toBe(true);
    expect(look("s1/0165.png", "Any banding?", "Some banding at the top.")).toBe(true);
    expect(look("s1/0165.png", "Is it banded?", "Yes, near the top.")).toBe(false);
    const send = (body: string) =>
      tracker.recordOutcome("studio_send", { to: ["ship"], body }, true, "Sent to @ship.");
    expect(send("s1 passes")).toBe(true);
    expect(send("s1 passes, as I said")).toBe(false);
    expect(tracker.recordOutcome("stop_process", { process_id: "p1" }, true, { ok: 1 })).toBe(
      false,
    );
  });

  it("credits new pages and ranges, while excluding mirrors, failures, empty bodies and fragment changes", () => {
    const tracker = new ToolLoopProgressTracker();
    const fetch = (url: string, content: string, startChar = 0, succeeded = true) =>
      tracker.recordOutcome("web_fetch", { url, startChar }, succeeded, { url, content });
    expect(fetch("https://a.test/docs", "")).toBe(false);
    expect(fetch("https://a.test/docs", "first", 0, false)).toBe(false);
    expect(fetch("https://a.test/docs", "first")).toBe(true);
    expect(fetch("https://a.test/docs#heading", "different navigation label")).toBe(false);
    expect(fetch("https://b.test/mirror", "first")).toBe(false);
    expect(fetch("https://a.test/docs", "second", 100)).toBe(true);
    expect(tracker.consumeTurnProgress()).toBe(true);
    expect(tracker.turnInvestigated).toBe(false);
  });

  it("credits successful search, browser and connector results without counting reordered matches or rotating UI refs", () => {
    const tracker = new ToolLoopProgressTracker();
    const documents = [
      { url: "https://a.test", snippet: "One" },
      { url: "https://b.test", snippet: "Two" },
    ];
    expect(
      tracker.recordOutcome("web_search", { query: "first" }, true, { results: documents }),
    ).toBe(true);
    expect(
      tracker.recordOutcome("web_search", { query: "synonym" }, true, {
        results: [...documents].reverse(),
      }),
    ).toBe(false);
    const snapshot = (url: string, ref: string) => ({
      url,
      nodes: [{ ref, role: "heading", name: "Company report" }],
    });
    expect(
      tracker.recordOutcome("browser_snapshot", {}, true, snapshot("https://a.test", "r1")),
    ).toBe(true);
    expect(
      tracker.recordOutcome("browser_snapshot", {}, true, snapshot("https://b.test", "r2")),
    ).toBe(false);
    expect(
      tracker.recordOutcome("browser_get_text", { selector: "h1" }, true, {
        text: "After navigation",
      }),
    ).toBe(true);
    expect(tracker.recordOutcome("mcp_read_record", { id: 1 }, true, "Record contents")).toBe(true);
    expect(tracker.recordOutcome("mcp_read_record", { id: 2 }, true, "Record contents")).toBe(
      false,
    );
    expect(tracker.recordOutcome("mcp_update_record", { id: 3 }, true, "receipt")).toBe(false);
    expect(
      tracker.recordOutcome("http_request", { url: "https://a.test", method: "POST" }, true, {
        body: "receipt",
      }),
    ).toBe(false);
  });

  it("credits fresh diagnostic output before the first write without resetting a failed tool-use streak", () => {
    const tracker = new ToolLoopProgressTracker();
    const input = { command: "npm test" };
    const red = { exitCode: 1, stderr: "Expected 2, got 1" };
    expect(tracker.recordOutcome("run_command", input, false, red, true)).toBe(false);
    expect(tracker.turnInvestigated).toBe(true);
    expect(tracker.consumeTurnProgress()).toBe(false);
    tracker.recordOutcome("run_command", input, false, red, true);
    expect(tracker.turnInvestigated).toBe(false);
    expect(tracker.recordOutcome("run_command", input, true, { exitCode: 0 }, true)).toBe(true);
    expect(tracker.turnInvestigated).toBe(true);
  });
  it("counts each dispatched native_app action as progress, but not observation", () => {
    const tracker = new ToolLoopProgressTracker();
    tracker.recordOutcome("native_app", { action: "observe", pid: 1, windowId: 2 }, true);
    expect(tracker.consumeTurnProgress()).toBe(false);
    tracker.recordOutcome("native_app", { action: "press", pid: 1, windowId: 2 }, false);
    expect(tracker.consumeTurnProgress()).toBe(false);
    tracker.recordOutcome("native_app", { action: "press", pid: 1, windowId: 2 }, true);
    expect(tracker.consumeTurnProgress()).toBe(true);
  });
  it("treats edits, a failing command that now passes and first reads of a file as progress", () => {
    const tracker = new ToolLoopProgressTracker();
    tracker.recordOutcome(
      "edit_file",
      { file_path: "a.ts", old_string: "a", new_string: "b" },
      true,
    );
    expect(tracker.consumeTurnProgress()).toBe(true);
    expect(tracker.consumeTurnProgress()).toBe(false);

    tracker.recordOutcome("run_command", { command: "npm test" }, false);
    expect(tracker.consumeTurnProgress()).toBe(false);
    tracker.recordOutcome("run_command", { command: "npm  test" }, true);
    expect(tracker.consumeTurnProgress()).toBe(true);
    tracker.recordOutcome("run_command", { command: "npm test" }, true);
    expect(tracker.consumeTurnProgress()).toBe(false);

    expect(
      tracker.recordOutcome("read_file", { path: "src/a.ts" }, true, { content: "file data" }),
    ).toBe(true);
    expect(tracker.consumeTurnProgress()).toBe(true);
    expect(
      tracker.recordOutcome("read_file", { path: "src/a.ts" }, true, { content: "file data" }),
    ).toBe(false);
    expect(tracker.consumeTurnProgress()).toBe(false);
    tracker.recordOutcome("read_file", { path: "src/b.ts" }, false);
    expect(tracker.consumeTurnProgress()).toBe(false);
  });

  it("counts a failing run toward repeated failures only when it repeats unchanged", () => {
    const tracker = new ToolLoopProgressTracker();
    expect(tracker.isIdenticalRepeatFailure("pytest tests/test_login.py", "1|1 failed")).toBe(
      false,
    );
    expect(tracker.isIdenticalRepeatFailure("pytest  tests/test_login.py", "1|1 failed")).toBe(
      true,
    );
    // A different failure is progress, not a repeat.
    expect(tracker.isIdenticalRepeatFailure("pytest tests/test_login.py", "1|2 failed")).toBe(
      false,
    );
    // An edit between runs makes the next red run part of a fix cycle.
    tracker.recordOutcome("edit_file", { file_path: "app/login.py" }, true);
    expect(tracker.isIdenticalRepeatFailure("pytest tests/test_login.py", "1|2 failed")).toBe(
      false,
    );
    expect(tracker.isIdenticalRepeatFailure("pytest tests/test_login.py", "1|2 failed")).toBe(true);
  });

  it("builds a failure signature that ignores timings but keeps the outcome", () => {
    const first = buildCommandFailureSignature({ exitCode: 1, stdout: "1 failed in 0.42s" });
    const second = buildCommandFailureSignature({ exitCode: 1, stdout: "1 failed in 0.57s" });
    const different = buildCommandFailureSignature({ exitCode: 1, stdout: "2 failed in 0.57s" });
    expect(first).toBe(second);
    expect(first).not.toBe(different);
  });
});

describe("buildLoopTurnLimitWarning", () => {
  it("tells the model how many turns are left and to land the current change", () => {
    expect(buildLoopTurnLimitWarning(2, "step")).toBe(
      "[TURN_LIMIT] You have 2 turns left in this step. Finish the current change, then summarize what is done and what remains.",
    );
    expect(buildLoopTurnLimitWarning(1, "follow-up")).toContain(
      "You have 1 turn left in this follow-up.",
    );
  });
});
