import type { LLMMessage, LLMToolResult } from "./llm";
import { hashToolInput } from "./executor-helpers";
import { isReadOnlyHttpRequestInput } from "./security/http-permission-context";
import { MAX_TOKENS_RECOVERY_PROMPT_PREFIX } from "./llm/output-token-policy";
import { canonicalizeToolName, isFileMutationToolName } from "./tool-semantics";

export interface ToolLoopCall {
  tool: string;
  target: string;
  baseTarget?: string;
}

function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value !== "object") return String(value);
  if (Array.isArray(value)) return `[${value.map((entry) => stableStringify(entry)).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((key) => `${key}:${stableStringify(obj[key])}`).join(",")}}`;
}

function isPackagingRelatedToolCall(toolName: string, input: unknown): boolean {
  const normalizedToolName = String(toolName || "")
    .trim()
    .toLowerCase();
  if (
    /^(create_document|generate_document|compile_latex|generate_epub|nano-pdf|nano_pdf)$/i.test(
      normalizedToolName,
    )
  ) {
    return true;
  }
  if (!/^(run_command|execute_code|bash)$/i.test(normalizedToolName)) {
    return false;
  }
  const serializedInput = stableStringify(input).toLowerCase();
  return /\b(pdf|epub|docx|ebook|manuscript|cover|fpdf|pdfkit|pandoc)\b/.test(serializedInput);
}

function extractPackagingTarget(input: unknown): string {
  if (!input || typeof input !== "object") {
    return stableStringify(input).slice(0, 400);
  }
  const obj = input as Record<string, unknown>;
  const prioritizedKeys = [
    "filename",
    "path",
    "outputPath",
    "output_path",
    "file",
    "format",
    "command",
    "cmd",
    "script",
  ];
  const parts: string[] = [];
  for (const key of prioritizedKeys) {
    const value = obj[key];
    if (typeof value === "string" && value.trim().length > 0) {
      parts.push(`${key}:${value.trim()}`);
    }
  }
  if (parts.length === 0) {
    return stableStringify(input).slice(0, 400);
  }
  return parts.join("|").slice(0, 400);
}

function normalizePackagingFailureMessage(message: string): string {
  return String(message || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/\b\d+(?:\.\d+)?s\b/g, "<duration>")
    .replace(/\bcall_[a-z0-9]+\b/g, "<call>")
    .replace(/\bpid[:=]?\d+\b/g, "pid:<id>")
    .trim()
    .slice(0, 400);
}

export function recordPackagingFailureFingerprint(opts: {
  toolName: string;
  input: unknown;
  error: string;
  counts: Map<string, number>;
  threshold?: number;
}): {
  isPackagingFailure: boolean;
  fingerprint?: string;
  count: number;
  thresholdReached: boolean;
} {
  if (!isPackagingRelatedToolCall(opts.toolName, opts.input)) {
    return { isPackagingFailure: false, count: 0, thresholdReached: false };
  }

  const fingerprint = [
    String(opts.toolName || "")
      .trim()
      .toLowerCase(),
    extractPackagingTarget(opts.input),
    normalizePackagingFailureMessage(opts.error),
  ].join("::");
  const count = (opts.counts.get(fingerprint) || 0) + 1;
  opts.counts.set(fingerprint, count);
  const threshold = opts.threshold ?? 2;
  return {
    isPackagingFailure: true,
    fingerprint,
    count,
    thresholdReached: count >= threshold,
  };
}

export function appendRecoveryAssistantMessage(
  messages: LLMMessage[],
  response: Any,
  allowPlaceholder = true,
): void {
  const textBlocks = (response.content || []).filter((c: Any) => c.type === "text");
  if (textBlocks.length > 0) {
    messages.push({ role: "assistant", content: textBlocks });
    return;
  }

  if (!allowPlaceholder) return;

  messages.push({
    role: "assistant",
    content: [{ type: "text", text: "I understand. Let me continue." }],
  });
}

export function appendMaxTokensRecoveryUserMessage(
  messages: LLMMessage[],
  opts: { truncatedToolCall?: boolean } = {},
): void {
  // A truncated tool call is dropped before this prompt, so the model must
  // re-issue the work in smaller calls. For text, "continue where you left off"
  // produced a second fragment that replaced the first in the recorded answer,
  // so the model is asked for the whole answer again (with a larger budget).
  const text = opts.truncatedToolCall
    ? `${MAX_TOKENS_RECOVERY_PROMPT_PREFIX}, so its unfinished tool call was discarded and did not run. ` +
      "Re-issue the work in smaller pieces:\n" +
      "1. Split large file content across MULTIPLE write_file or edit_file calls " +
      "(write the first part now, then append the rest in follow-up calls).\n" +
      "2. Reduce parallel tool calls to only what is necessary.\n" +
      "3. Keep any text before the tool call short."
    : `${MAX_TOKENS_RECOVERY_PROMPT_PREFIX} before it finished. ` +
      "Reply with the complete response again from the beginning, written more concisely so it " +
      "fits in a single message. Do not mention the earlier attempt.";
  messages.push({
    role: "user",
    content: [{ type: "text", text }],
  });
}

/** Visible text for a turn that stopped on max_tokens and could not be retried. */
export function buildMaxTokensExhaustedNotice(response: Any): string {
  const partial = ((response?.content || []) as Any[])
    .filter((block) => block?.type === "text" && typeof block.text === "string")
    .map((block) => String(block.text))
    .join("\n")
    .trim();
  const notice =
    "This response was cut off because it exceeded the output token limit and could not be " +
    "completed in this turn. Ask me to continue, or split the request into smaller parts.";
  return partial ? `${partial}\n\n${notice}` : notice;
}

export function handleMaxTokensRecovery(opts: {
  response: Any;
  messages: LLMMessage[];
  recoveryCount: number;
  maxRecoveries: number;
  remainingTurns?: number;
  minTurnsRequiredForRetry?: number;
  allowRetry?: boolean;
  logPrefix?: string;
  eventPayload?: Record<string, unknown>;
  log: (message: string) => void;
  emitMaxTokensRecovery: (payload: Record<string, unknown>) => void;
}): { action: "none" | "retry" | "exhausted"; recoveryCount: number } {
  if (opts.response.stopReason !== "max_tokens") {
    return { action: "none", recoveryCount: 0 };
  }

  const nextRecoveryCount = opts.recoveryCount + 1;
  const prefix = opts.logPrefix || "";
  const messagePrefix = prefix ? `${prefix} ` : "";

  opts.log(
    `${messagePrefix}max_tokens hit (recovery ${nextRecoveryCount}/${opts.maxRecoveries}), ` +
      "stripping truncated tool calls",
  );

  opts.emitMaxTokensRecovery({
    attempt: nextRecoveryCount,
    maxAttempts: opts.maxRecoveries,
    ...opts.eventPayload,
  });

  if (nextRecoveryCount > opts.maxRecoveries) {
    opts.log(`${messagePrefix}max_tokens recovery exhausted after ${opts.maxRecoveries} attempts`);
    appendRecoveryAssistantMessage(opts.messages, opts.response, false);
    return { action: "exhausted", recoveryCount: nextRecoveryCount };
  }

  const minTurnsRequiredForRetry = opts.minTurnsRequiredForRetry ?? 1;
  const remainingTurns =
    typeof opts.remainingTurns === "number" && Number.isFinite(opts.remainingTurns)
      ? opts.remainingTurns
      : Number.POSITIVE_INFINITY;
  if (opts.allowRetry === false) {
    opts.log(`${messagePrefix}max_tokens retry skipped: adaptive continuation disabled`);
    appendRecoveryAssistantMessage(opts.messages, opts.response, false);
    return { action: "exhausted", recoveryCount: nextRecoveryCount };
  }
  if (remainingTurns <= minTurnsRequiredForRetry) {
    opts.log(
      `${messagePrefix}max_tokens retry skipped: only ${remainingTurns} turn(s) remaining ` +
        `(need > ${minTurnsRequiredForRetry})`,
    );
    appendRecoveryAssistantMessage(opts.messages, opts.response, false);
    return { action: "exhausted", recoveryCount: nextRecoveryCount };
  }

  appendRecoveryAssistantMessage(opts.messages, opts.response);
  appendMaxTokensRecoveryUserMessage(opts.messages, {
    truncatedToolCall: (opts.response.content || []).some((c: Any) => c?.type === "tool_use"),
  });
  return { action: "retry", recoveryCount: nextRecoveryCount };
}

export const EMPTY_RESPONSE_NUDGE =
  "Your last response was empty. Continue the task: call the next tool or give your final answer.";

export function appendAssistantResponseToConversation(
  messages: LLMMessage[],
  response: Any,
  emptyResponseCount: number,
): number {
  if (response.content && response.content.length > 0) {
    messages.push({
      role: "assistant",
      content: response.content,
      ...(response.providerContext ? { providerContext: response.providerContext } : {}),
      ...(Array.isArray(response.reasoning) && response.reasoning.length > 0
        ? { reasoning: response.reasoning }
        : {}),
    });
    return 0;
  }

  // Answer an empty reply with a user nudge. A synthetic assistant placeholder
  // would leave the transcript ending on an assistant turn (a prefill), which
  // Claude 4.6+ models reject with HTTP 400 on the next request.
  messages.push({
    role: "user",
    content: [{ type: "text", text: EMPTY_RESPONSE_NUDGE }],
  });
  return emptyResponseCount + 1;
}

/**
 * How many times one follow-up asks the model for a fuller answer after a completion check
 * fails. A model that keeps answering briefly is not helped by more of the same request, and
 * each one is a paid model call; after the cap its answer stands.
 */
export const MAX_FOLLOW_UP_COMPLETION_NUDGES = 2;

export function shouldNudgeForFullerFollowUpAnswer(opts: {
  completionFailed: boolean;
  nudgesSoFar: number;
}): boolean {
  return opts.completionFailed && opts.nudgesSoFar < MAX_FOLLOW_UP_COMPLETION_NUDGES;
}

export function shouldRetryEmptyFollowUpEndTurn(opts: {
  wantsToEnd: boolean;
  hasTextInThisResponse: boolean;
  hasProvidedTextResponse: boolean;
  hadToolCalls: boolean;
}): boolean {
  return (
    opts.wantsToEnd &&
    !opts.hasTextInThisResponse &&
    !opts.hasProvidedTextResponse &&
    !opts.hadToolCalls
  );
}

export function computeToolFailureDecision(opts: {
  toolResults: LLMToolResult[];
  hasDisabledToolAttempt: boolean;
  hasDuplicateToolAttempt: boolean;
  hasRateLimitedToolAttempt?: boolean;
  hasUnavailableToolAttempt: boolean;
  hasHardToolFailureAttempt: boolean;
  toolRecoveryHintInjected: boolean;
  iterationCount: number;
  maxIterations: number;
  allowRecoveryHint: boolean;
}): {
  allToolsFailed: boolean;
  shouldStopFromFailures: boolean;
  shouldStopFromHardFailure: boolean;
  shouldInjectRecoveryHint: boolean;
} {
  const hasRecoverableUnavailableAlternative =
    opts.hasUnavailableToolAttempt &&
    opts.toolResults.some((result) => {
      if (!result?.is_error || typeof result.content !== "string") return false;
      try {
        const parsed = JSON.parse(result.content);
        return (
          parsed?.unavailable === true &&
          Array.isArray(parsed?.alternatives) &&
          parsed.alternatives.length > 0
        );
      } catch {
        return false;
      }
    });
  const allToolsFailed = opts.toolResults.every((r) => r.is_error);
  const duplicateOnlyFailure =
    opts.hasDuplicateToolAttempt &&
    !opts.hasDisabledToolAttempt &&
    !opts.hasUnavailableToolAttempt &&
    !opts.hasHardToolFailureAttempt;
  const shouldStopFromFailures =
    allToolsFailed &&
    !hasRecoverableUnavailableAlternative &&
    (opts.hasDisabledToolAttempt ||
      opts.hasUnavailableToolAttempt ||
      opts.hasHardToolFailureAttempt ||
      (opts.hasDuplicateToolAttempt && !duplicateOnlyFailure));
  const shouldStopFromHardFailure = opts.hasHardToolFailureAttempt && allToolsFailed;
  const onlyHardFailures =
    opts.hasHardToolFailureAttempt &&
    !opts.hasDisabledToolAttempt &&
    !opts.hasDuplicateToolAttempt &&
    !opts.hasRateLimitedToolAttempt &&
    !opts.hasUnavailableToolAttempt;
  const shouldInjectRecoveryHint =
    allToolsFailed &&
    opts.allowRecoveryHint &&
    !opts.toolRecoveryHintInjected &&
    opts.iterationCount < opts.maxIterations &&
    (hasRecoverableUnavailableAlternative ||
      opts.hasDisabledToolAttempt ||
      opts.hasDuplicateToolAttempt ||
      opts.hasRateLimitedToolAttempt ||
      opts.hasUnavailableToolAttempt ||
      (opts.hasHardToolFailureAttempt && !onlyHardFailures));

  return {
    allToolsFailed,
    shouldStopFromFailures,
    shouldStopFromHardFailure,
    shouldInjectRecoveryHint,
  };
}

export function injectToolRecoveryHint(opts: {
  messages: LLMMessage[];
  toolResults: LLMToolResult[];
  hasDisabledToolAttempt: boolean;
  hasDuplicateToolAttempt: boolean;
  hasRateLimitedToolAttempt?: boolean;
  hasUnavailableToolAttempt: boolean;
  hasHardToolFailureAttempt: boolean;
  eventPayload?: Record<string, unknown>;
  extractErrorSummaries: (toolResults: LLMToolResult[]) => string[];
  buildRecoveryInstruction: (opts: {
    disabled: boolean;
    duplicate: boolean;
    rateLimited: boolean;
    unavailable: boolean;
    hardFailure: boolean;
    errors: string[];
  }) => string;
  emitToolRecoveryPrompted: (payload: Record<string, unknown>) => void;
}): void {
  const errorSummaries = opts.extractErrorSummaries(opts.toolResults);
  const recoveryInstruction = opts.buildRecoveryInstruction({
    disabled: opts.hasDisabledToolAttempt,
    duplicate: opts.hasDuplicateToolAttempt,
    rateLimited: opts.hasRateLimitedToolAttempt === true,
    unavailable: opts.hasUnavailableToolAttempt,
    hardFailure: opts.hasHardToolFailureAttempt,
    errors: errorSummaries,
  });

  opts.emitToolRecoveryPrompted({
    disabled: opts.hasDisabledToolAttempt,
    duplicate: opts.hasDuplicateToolAttempt,
    rateLimited: opts.hasRateLimitedToolAttempt === true,
    unavailable: opts.hasUnavailableToolAttempt,
    hardFailure: opts.hasHardToolFailureAttempt,
    ...opts.eventPayload,
  });

  opts.messages.push({
    role: "user",
    content: [{ type: "text", text: recoveryInstruction }],
  });
}

export function maybeInjectToolLoopBreak(opts: {
  responseContent: Any[] | undefined;
  recentToolCalls: ToolLoopCall[];
  messages: LLMMessage[];
  loopBreakInjected: boolean;
  mutationRequired?: boolean;
  mutationSatisfied?: boolean;
  requiredActionText?: string;
  sanitizeMessageText?: (text: string) => string;
  detectToolLoop: (
    recentToolCalls: ToolLoopCall[],
    toolName: string,
    input: Any,
    threshold?: number,
  ) => boolean;
  log: (message: string) => void;
}): boolean {
  if (opts.loopBreakInjected) return true;

  for (const content of opts.responseContent || []) {
    if (content.type !== "tool_use") continue;
    const isLoop = opts.detectToolLoop(opts.recentToolCalls, content.name, content.input, 5);
    if (!isLoop) continue;

    opts.log(
      `  │ ⚠ Loop detected: ${content.name} called ${5}+ times on same target — injecting break message`,
    );
    const messageText =
      opts.mutationRequired && !opts.mutationSatisfied
        ? opts.requiredActionText ||
          "You are stuck retrying the same target. Switch approach and perform the required write/canvas mutation now."
        : "You are stuck in a loop calling the same tool repeatedly on the same target without making progress. " +
          "STOP using this tool and respond directly with what you have found so far. " +
          "If you need different information, try a completely different approach or tool.";
    opts.messages.push({
      role: "user",
      content: [
        {
          type: "text",
          text: opts.sanitizeMessageText ? opts.sanitizeMessageText(messageText) : messageText,
        },
      ],
    });
    return true;
  }

  return false;
}

export function maybeInjectLowProgressNudge(opts: {
  recentToolCalls: ToolLoopCall[];
  messages: LLMMessage[];
  lowProgressNudgeInjected: boolean;
  phaseLabel: "step" | "follow-up";
  mutationRequired?: boolean;
  mutationSatisfied?: boolean;
  requiredActionText?: string;
  sanitizeMessageText?: (text: string) => string;
  windowSize?: number;
  minCallsOnSameTarget?: number;
  log: (message: string) => void;
  emitLowProgressEvent?: (payload: {
    target: string;
    callCount: number;
    windowSize: number;
    phase: "step" | "follow-up";
    escalated?: boolean;
  }) => void;
}): boolean {
  const windowSize = opts.windowSize ?? 8;
  const minCallsOnSameTarget = opts.minCallsOnSameTarget ?? 6;
  if (opts.recentToolCalls.length < windowSize) return false;

  const recent = opts.recentToolCalls.slice(-windowSize);
  const byTarget = new Map<
    string,
    { count: number; tools: Set<string>; signatures: Set<string>; rawTarget: string }
  >();

  for (const call of recent) {
    const targetKey = (call.baseTarget || call.target || "").trim();
    if (!targetKey) continue;

    const bucket = byTarget.get(targetKey) ?? {
      count: 0,
      tools: new Set<string>(),
      signatures: new Set<string>(),
      rawTarget: call.baseTarget || call.target,
    };
    bucket.count += 1;
    bucket.tools.add(call.tool);
    bucket.signatures.add(call.target);
    byTarget.set(targetKey, bucket);
  }

  let topTarget = "";
  let topCount = 0;
  let topTools = 0;
  let topSignatures = 0;

  for (const [target, bucket] of byTarget) {
    if (bucket.count > topCount) {
      topTarget = target;
      topCount = bucket.count;
      topTools = bucket.tools.size;
      topSignatures = bucket.signatures.size;
    }
  }

  const detected =
    topCount >= minCallsOnSameTarget &&
    // Mixed-tool probing on the same target is a common low-progress churn pattern.
    topTools >= 2 &&
    topSignatures >= 3;

  if (!detected) return false;

  const escalationTag = "[LOW_PROGRESS_ESCALATION]";
  const escalationAlreadyInjected = opts.messages.some((message) => {
    if (!Array.isArray(message.content)) return false;
    return message.content.some(
      (block: Any) =>
        block?.type === "text" &&
        typeof block?.text === "string" &&
        block.text.includes(escalationTag),
    );
  });

  if (opts.lowProgressNudgeInjected) {
    if (escalationAlreadyInjected) return true;

    opts.log(
      `  │ ⚠ Low-progress loop persists: ${topCount}/${windowSize} recent calls target "${topTarget}"`,
    );
    opts.emitLowProgressEvent?.({
      target: topTarget,
      callCount: topCount,
      windowSize,
      phase: opts.phaseLabel,
      escalated: true,
    });
    opts.messages.push({
      role: "user",
      content: [
        {
          type: "text",
          text: (() => {
            if (opts.mutationRequired && !opts.mutationSatisfied) {
              const message =
                `${escalationTag}\n` +
                `Low-progress looping is still occurring on "${topTarget}". ` +
                (opts.requiredActionText ||
                  "This step cannot complete with text-only output. Perform the required write/canvas mutation now.");
              return opts.sanitizeMessageText ? opts.sanitizeMessageText(message) : message;
            }
            const message =
              `${escalationTag}\n` +
              `Low-progress looping is still occurring on "${topTarget}". ` +
              "This is your final warning: stop all additional probing and provide the best final answer now, with a blocker list for anything still unknown.";
            return opts.sanitizeMessageText ? opts.sanitizeMessageText(message) : message;
          })(),
        },
      ],
    });
    return true;
  }

  opts.log(
    `  │ ⚠ Low-progress loop: ${topCount}/${windowSize} recent calls target "${topTarget}" ` +
      `across ${topTools} tool categories`,
  );
  opts.emitLowProgressEvent?.({
    target: topTarget,
    callCount: topCount,
    windowSize,
    phase: opts.phaseLabel,
  });
  opts.messages.push({
    role: "user",
    content: [
      {
        type: "text",
        text: (() => {
          const message =
            opts.mutationRequired && !opts.mutationSatisfied
              ? opts.requiredActionText ||
                `You are repeatedly probing the same target ("${topTarget}") without meaningful progress. ` +
                  "Stop probing and perform the required write/canvas mutation now."
              : `You are repeatedly probing the same target ("${topTarget}") without meaningful progress. ` +
                "Stop additional probing now. Synthesize the best answer from current evidence, and explicitly list any missing data as blockers.";
          return opts.sanitizeMessageText ? opts.sanitizeMessageText(message) : message;
        })(),
      },
    ],
  });
  return true;
}

export function maybeInjectStopReasonNudge(opts: {
  stopReason: string | undefined;
  consecutiveToolUseStops: number;
  consecutiveMaxTokenStops: number;
  remainingTurns: number;
  messages: LLMMessage[];
  phaseLabel: "step" | "follow-up";
  stopReasonNudgeInjected: boolean;
  suppressToolUseStopNudge?: boolean;
  requiredToolNames?: string[];
  sanitizeMessageText?: (text: string) => string;
  minToolUseStreak?: number;
  minMaxTokenStreak?: number;
  log: (message: string) => void;
  emitStopReasonEvent?: (payload: {
    phase: "step" | "follow-up";
    stopReason: string;
    consecutiveCount: number;
    remainingTurns: number;
  }) => void;
}): boolean {
  if (opts.stopReasonNudgeInjected) return true;

  const stopReason = String(opts.stopReason || "");
  if (!stopReason) return false;

  const minToolUseStreak = opts.minToolUseStreak ?? 6;
  const minMaxTokenStreak = opts.minMaxTokenStreak ?? 2;
  const toolUseStreakTriggered =
    stopReason === "tool_use" &&
    (opts.consecutiveToolUseStops >= minToolUseStreak || opts.remainingTurns <= 1);
  const maxTokenStreakTriggered =
    stopReason === "max_tokens" && opts.consecutiveMaxTokenStops >= minMaxTokenStreak;
  if (!toolUseStreakTriggered && !maxTokenStreakTriggered) {
    return false;
  }

  const consecutiveCount =
    stopReason === "tool_use" ? opts.consecutiveToolUseStops : opts.consecutiveMaxTokenStops;
  opts.log(
    `  │ ⚠ Stop-reason nudge (${opts.phaseLabel}): ${stopReason} x${consecutiveCount}, ` +
      `remainingTurns=${opts.remainingTurns}`,
  );
  opts.emitStopReasonEvent?.({
    phase: opts.phaseLabel,
    stopReason,
    consecutiveCount,
    remainingTurns: opts.remainingTurns,
  });

  if (stopReason === "tool_use") {
    if (opts.suppressToolUseStopNudge) {
      const requiredTools =
        Array.isArray(opts.requiredToolNames) && opts.requiredToolNames.length > 0
          ? opts.requiredToolNames.map((name) => `"${name}"`).join(", ")
          : "required write/mutation tool(s)";
      opts.messages.push({
        role: "user",
        content: [
          {
            type: "text",
            text: (() => {
              const message =
                "This step requires an artifact mutation and it has not happened yet. " +
                `Do not stop tool calls yet. Perform ${requiredTools} now, then continue.`;
              return opts.sanitizeMessageText ? opts.sanitizeMessageText(message) : message;
            })(),
          },
        ],
      });
      return true;
    }

    opts.messages.push({
      role: "user",
      content: [
        {
          type: "text",
          text: (() => {
            const message =
              "You have been in repeated tool-use turns. Stop calling tools unless absolutely required for correctness. " +
              "A required application operation that is merely planned or prepared is not executed work: continue its necessary governed execution and verification before wrapping up. " +
              "Never repeat an unknown effect; reconcile it through the original operation. " +
              "When the requested outcome is satisfied or genuinely blocked, produce a concise, direct answer from gathered evidence and list unresolved gaps explicitly.";
            return opts.sanitizeMessageText ? opts.sanitizeMessageText(message) : message;
          })(),
        },
      ],
    });
    return true;
  }

  opts.messages.push({
    role: "user",
    content: [
      {
        type: "text",
        text: (() => {
          const message =
            "Your recent responses keep hitting output limits. Keep the next response compact: no long dumps, no repeated context, and only the essential final result.";
          return opts.sanitizeMessageText ? opts.sanitizeMessageText(message) : message;
        })(),
      },
    ],
  });
  return true;
}

/**
 * Consecutive tool-use turns since the last turn that made progress. A turn
 * that edited a file, got a previously failing command to pass, or returned
 * fresh evidence starts a new streak, so the stop nudge and the follow-up
 * tool lock respond to tool use that is not converging rather than to any
 * long run of tool calls.
 */
export function nextToolUseStreak(opts: {
  stopReason: string | undefined;
  previousStreak: number;
  previousTurnMadeProgress: boolean;
}): number {
  if (opts.stopReason !== "tool_use") return 0;
  return opts.previousTurnMadeProgress ? 1 : opts.previousStreak + 1;
}

function normalizeCommandText(input: unknown): string {
  const command = (input as { command?: unknown } | null | undefined)?.command;
  return typeof command === "string" ? command.replace(/\s+/g, " ").trim() : "";
}

function materializedReadTargets(tool: string, input: unknown, result: unknown) {
  const args = (input ?? {}) as Record<string, unknown>;
  const read = (typeof result === "string" ? { content: result } : (result ?? {})) as Record<
    string,
    unknown
  >;
  // read_files takes globs; only files actually delivered by the tool count.
  const files = tool === "read_files" ? read.files : [read];
  if (!Array.isArray(files)) return [];
  const targets: Array<{ path: string; start: number }> = [];
  for (const file of files) {
    if (
      !file ||
      file.success === false ||
      file.error ||
      typeof file.content !== "string" ||
      !file.content.trim()
    )
      continue;
    const path =
      file.path ??
      (tool === "read_file" ? (args.path ?? args.file_path ?? args.filePath) : undefined);
    if (typeof path !== "string" || !path.trim()) continue;
    const start = typeof file.window?.start === "number" ? file.window.start : 0;
    if (typeof file.window?.end === "number" && file.window.end <= start) continue;
    targets.push({ path: path.trim(), start });
  }
  return targets;
}

/**
 * Outcome signature of a failed command: exit code plus the tail of its
 * output, with timings normalized so two identical failing runs match.
 */
export function buildCommandFailureSignature(result: unknown, fallbackMessage = ""): string {
  const obj = (result && typeof result === "object" ? result : {}) as Record<string, unknown>;
  const output =
    [obj.stderr, obj.stdout, obj.error]
      .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
      .join("\n") || fallbackMessage;
  const normalized = output
    .replace(/\b\d+(?:\.\d+)?\s*(?:ms|s|sec|secs|seconds)\b/gi, "<duration>")
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?\b/g, "<time>")
    .replace(/\s+/g, " ")
    .trim();
  const exitCode = typeof obj.exitCode === "number" ? String(obj.exitCode) : "";
  return `${exitCode}|${normalized.slice(-600)}`;
}

/**
 * Tracks new observations, successful mutations and red-to-green command runs
 * across tool turns. Failed test/build runs also carry diagnostic evidence for
 * the first write, while repeated failures still count toward the failure guard.
 */
export class ToolLoopProgressTracker {
  private readonly readTargets = new Set<string>();
  private readonly evidenceTargets = new Set<string>();
  private readonly evidenceResults = new Set<string>();
  private readonly failedCommands = new Set<string>();
  private readonly lastCommandFailure = new Map<
    string,
    { signature: string; mutationEpoch: number }
  >();
  private mutationEpoch = 0;
  private turnMadeProgress = false;
  turnInvestigated = false;

  // Keep only fingerprints, bounded even when a model batches many calls per turn.
  private remember(set: Set<string>, value: unknown): boolean {
    const key = hashToolInput(value);
    if (set.has(key)) return false;
    if (set.size >= 128) set.delete(set.values().next().value!);
    set.add(key);
    return true;
  }

  private recordEvidence(
    tool: string,
    input: unknown,
    result: unknown,
    verification: boolean,
  ): boolean {
    const args = (input ?? {}) as Record<string, unknown>;
    const data = (result ?? {}) as Record<string, unknown>;
    let target: unknown = args;
    let output: unknown;
    switch (tool) {
      case "http_request":
        if (!isReadOnlyHttpRequestInput(input)) return false;
        target = args.url;
        output = data.body;
        break;
      case "web_fetch":
      case "browser_get_content":
      case "browser_snapshot":
      case "browser_get_text": {
        const address = data.url ?? args.url;
        const url = typeof address === "string" && URL.canParse(address) ? new URL(address) : null;
        if (url) url.hash = "";
        output = data.text ?? data.content;
        if (!output && Array.isArray(data.nodes)) {
          output = data.nodes
            .filter((node) => node && (node.name || node.text || node.value))
            .map(({ role, name, text, value }) => [role, name, text, value]);
        }
        // Some browser text readers omit the current URL. The same selector can
        // then refer to a different document after navigation.
        target = [
          url?.href ?? address ?? output,
          args.startChar ?? args.offset ?? 0,
          args.selector ?? args.ref ?? args.query,
        ];
        break;
      }
      case "web_search":
        target = [args.query, args.searchType, args.provider];
        output = data.results;
        break;
      case "analyze_image":
      case "read_pdf_visual":
        // Without the question: another one about the same picture always gets new words back.
        target = [args.path, args.pages];
        output = data.text ?? data.pages;
        break;
      case "studio_send":
      case "studio_submit":
      case "studio_claim":
      case "studio_item_update":
      case "studio_shot_update":
      case "studio_job_start":
      case "studio_inbox":
      case "studio_job_status":
        // What an agent of a crew does for the others, and what it learns from them.
        output = result;
        break;
      case "grep":
      case "glob":
      case "search_files":
        output = data.matches ?? data.results;
        break;
      case "list_directory":
      case "list_directory_with_sizes":
        output = data.files ?? data.items;
        break;
      case "git_status":
      case "git_diff":
        if (result === "This workspace is not a git repository.") return false;
        output = result;
        break;
      case "run_command": {
        const command = normalizeCommandText(input);
        const inspection =
          /^(?:git\s+(?:status|diff|log|show|grep|ls-files|blame)|rg|grep|ls|cat|head|tail|wc)\b/.test(
            command,
          ) && !/[;&|`<>\n\r]|\$\(/.test(String(args.command));
        if (!verification && !inspection) return false;
        target = command;
        output = verification
          ? buildCommandFailureSignature(result)
          : [data.stdout, data.stderr].filter(Boolean).join("\n");
        break;
      }
      default:
        // MCP results can carry text from an already executed read. This accounting
        // happens after dispatch and never changes which tools may run.
        if (
          !tool.startsWith("mcp_") ||
          !/(?:^|_)(?:read|get|list|search|fetch|query|describe)(?:_|$)/.test(tool)
        )
          return false;
        output = typeof result === "string" ? result : data.structuredContent;
    }
    if (typeof output === "string") output = output.trim();
    if (!output || (typeof output === "object" && Object.keys(output).length === 0)) return false;
    // Both a new resource/range and a new result are required. Changing a query
    // or a URL cannot turn the same response into additional evidence.
    const newTarget = this.remember(this.evidenceTargets, [tool, target]);
    const newOutput = this.remember(
      this.evidenceResults,
      Array.isArray(output) ? output.map(stableStringify).sort() : output,
    );
    return newTarget && newOutput;
  }

  /** Record a finished tool call; returns whether the call made progress. */
  recordOutcome(
    toolName: string,
    input: unknown,
    succeeded: boolean,
    result?: unknown,
    completedVerification = false,
  ): boolean {
    const canonicalToolName = canonicalizeToolName(String(toolName || ""));
    let madeProgress = false;
    const foundEvidence =
      (succeeded || completedVerification) &&
      this.recordEvidence(canonicalToolName, input, result, completedVerification);
    if (foundEvidence) this.turnInvestigated = true;
    if (canonicalToolName === "run_command") {
      const command = normalizeCommandText(input);
      if (!command) return false;
      if (!succeeded) {
        this.failedCommands.add(command);
      } else if (this.failedCommands.delete(command)) {
        madeProgress = true;
        if (completedVerification) this.turnInvestigated = true;
      }
    } else if (succeeded && isFileMutationToolName(canonicalToolName)) {
      this.mutationEpoch += 1;
      madeProgress = true;
    } else if (succeeded && canonicalToolName === "native_app") {
      // Native UI work takes one action per fresh snapshot, so a multi-step
      // entry is a long run of tool turns. Each dispatched action is progress;
      // observation alone is not.
      const action = (input as { action?: unknown } | null | undefined)?.action;
      madeProgress = typeof action === "string" && action !== "observe" && action !== "windows";
    } else if (
      succeeded &&
      (canonicalToolName === "read_file" || canonicalToolName === "read_files")
    ) {
      for (const target of materializedReadTargets(canonicalToolName, input, result)) {
        if (this.remember(this.readTargets, target)) {
          madeProgress = true;
          this.turnInvestigated = true;
        }
      }
    }
    madeProgress ||= succeeded && foundEvidence;
    if (madeProgress) this.turnMadeProgress = true;
    return madeProgress;
  }

  /** Whether calls since the previous check made progress; clears the flag. */
  consumeTurnProgress(): boolean {
    const madeProgress = this.turnMadeProgress;
    this.turnMadeProgress = false;
    this.turnInvestigated = false;
    return madeProgress;
  }

  /**
   * Whether a failing test/build run repeats the previous failure of the same
   * command unchanged (same output, no successful edit since). A red run after
   * a change is the normal fix-and-retest cycle, not a retry loop.
   */
  isIdenticalRepeatFailure(command: string, failureSignature: string): boolean {
    const key = String(command || "")
      .replace(/\s+/g, " ")
      .trim();
    const previous = this.lastCommandFailure.get(key);
    this.lastCommandFailure.set(key, {
      signature: failureSignature,
      mutationEpoch: this.mutationEpoch,
    });
    return Boolean(
      previous &&
      previous.signature === failureSignature &&
      previous.mutationEpoch === this.mutationEpoch,
    );
  }
}

/**
 * Warning shown a couple of turns before a step or follow-up reaches its own
 * turn cap, so the model can land the current change and report what is left
 * instead of being cut off mid-edit.
 */
export function buildLoopTurnLimitWarning(turnsLeft: number, scope: "step" | "follow-up"): string {
  const turns = Math.max(1, Math.floor(turnsLeft));
  return (
    `[TURN_LIMIT] You have ${turns} turn${turns === 1 ? "" : "s"} left in this ${scope}. ` +
    "Finish the current change, then summarize what is done and what remains."
  );
}

export function shouldLockFollowUpToolCalls(opts: {
  stopReason: string | undefined;
  consecutiveToolUseStops: number;
  followUpToolCallCount: number;
  stopReasonNudgeInjected: boolean;
  repeatedPackagingFailureCount?: number;
  repeatedPackagingFailureThreshold?: number;
  remainingTurns?: number;
  immediateTurnBudgetThreshold?: number;
  allowImmediateTurnBudgetLock?: boolean;
  minStreak?: number;
  minToolCalls?: number;
}): boolean {
  const minStreak = opts.minStreak ?? 10;
  const minToolCalls = opts.minToolCalls ?? 10;
  const immediateTurnBudgetThreshold = opts.immediateTurnBudgetThreshold ?? 2;
  const allowImmediateTurnBudgetLock = opts.allowImmediateTurnBudgetLock ?? true;
  const repeatedPackagingFailureThreshold = opts.repeatedPackagingFailureThreshold ?? 2;
  const forceByTurnBudget =
    allowImmediateTurnBudgetLock &&
    opts.stopReason === "tool_use" &&
    typeof opts.remainingTurns === "number" &&
    opts.remainingTurns <= immediateTurnBudgetThreshold &&
    opts.followUpToolCallCount > 0;
  if (forceByTurnBudget) return true;
  if (
    opts.stopReason === "tool_use" &&
    (opts.repeatedPackagingFailureCount || 0) >= repeatedPackagingFailureThreshold
  ) {
    return true;
  }
  return (
    opts.stopReason === "tool_use" &&
    opts.stopReasonNudgeInjected &&
    opts.consecutiveToolUseStops >= minStreak &&
    opts.followUpToolCallCount >= minToolCalls
  );
}

/**
 * A bot teammate must be able to return a durable handoff reply even when the
 * follow-up loop is being forced to finalize after repeated tool use. Keep the
 * exception narrow: only the verified bot-team messaging primitive may pass;
 * the executor limits it to one escape call per follow-up.
 */
export function shouldAllowBotMessagingDuringFollowUpToolLock(opts: {
  toolName: string | undefined;
  botConversation: boolean;
  botMessagingAuthorized: boolean;
}): boolean {
  return (
    opts.botConversation === true &&
    opts.botMessagingAuthorized === true &&
    String(opts.toolName || "")
      .trim()
      .toLowerCase() === "send_agent_message"
  );
}

/** Enough for a result and a few messages about it, too few to go on with the work. */
const MAX_CREW_HANDOVERS_DURING_LOCK = 3;

/**
 * Colleagues and the director of a Studio crew read the channel, not the final text of a turn. An
 * agent whose tools were locked could not tell anyone what it found, so these two stay open for a
 * few calls. Each still passes the usual policy and duplicate checks.
 */
export function shouldAllowCrewHandoverDuringFollowUpToolLock(opts: {
  toolName: string | undefined;
  hasStudioSeat: boolean;
  handoversUsed: number;
}): boolean {
  return (
    opts.hasStudioSeat &&
    opts.handoversUsed < MAX_CREW_HANDOVERS_DURING_LOCK &&
    ["studio_send", "studio_submit"].includes(canonicalizeToolName(String(opts.toolName || "")))
  );
}

export const CREW_HANDOVER_DURING_LOCK_NOTE =
  "Only studio_send and studio_submit still work, for a few calls: if your result is not in the channel yet, hand it over with them first.";

export function updateSkippedToolOnlyTurnStreak(opts: {
  skippedToolCalls: number;
  hasTextInThisResponse: boolean;
  previousStreak: number;
}): number {
  if (opts.skippedToolCalls <= 0 || opts.hasTextInThisResponse) {
    return 0;
  }
  return opts.previousStreak + 1;
}

export function shouldForceStopAfterSkippedToolOnlyTurns(
  skippedToolOnlyTurnStreak: number,
  threshold = 2,
): boolean {
  return skippedToolOnlyTurnStreak >= threshold;
}

export function maybeInjectVariedFailureNudge(opts: {
  persistentToolFailures: Map<string, number>;
  variedFailureNudgeInjected: boolean;
  threshold: number;
  messages: LLMMessage[];
  phaseLabel: "step" | "follow-up";
  emitVariedFailureEvent: (tool: string, failureCount: number) => void;
  log: (message: string) => void;
}): boolean {
  if (opts.variedFailureNudgeInjected) return true;

  for (const [failedToolName, failCount] of opts.persistentToolFailures) {
    if (failCount < opts.threshold) continue;

    opts.log(
      `  │ ⚠ Varied failure loop: ${failedToolName} failed ${failCount} times this ${opts.phaseLabel} — injecting nudge`,
    );
    opts.emitVariedFailureEvent(failedToolName, failCount);

    opts.messages.push({
      role: "user",
      content: [
        {
          type: "text",
          text:
            `IMPORTANT: The tool "${failedToolName}" has now failed ${failCount} times during this ${opts.phaseLabel}, each time with different inputs. ` +
            "You are stuck in a retry loop with variations that are not working. " +
            `STOP retrying "${failedToolName}" for this goal. Instead:\n` +
            "1) Accept that this specific approach is not working in the current environment.\n" +
            "2) Try a FUNDAMENTALLY different approach (different tool, different strategy, or skip this sub-goal).\n" +
            "3) If no alternative exists, report the blocker to the user and move on to the next part of the task.",
        },
      ],
    });
    return true;
  }

  return false;
}

const INTENT_ACTION_VERB = String.raw`(?:start|begin|check|look|read|list|search|inspect|explore|examine|review|open|run|execute|fetch|find|gather|collect|retrieve|analy[sz]e|investigate|scan|browse|query|call|use|grep|view|see|try|take a (?:look|peek)|dig|go through|walk through|compare|load|pull|download|navigate|visit|create|write|edit|update|fix|implement|build|install|test|verify|confirm|get|identify|locate|figure out|map|trace|debug|reproduce)`;
const INTENT_SENTENCE = new RegExp(
  String.raw`^(?:(?:first(?:ly)?|now|next|then|so|to (?:start|begin))[,]?\s+)?` +
    String.raw`(?:i(?:'ll|’ll| will| am going to|'m going to|’m going to| need to| want to)|let me|let's|let’s)\s+` +
    String.raw`(?:(?:go ahead and|quickly|first|now|also|then)\s+)*${INTENT_ACTION_VERB}\b`,
  "i",
);
const INTERJECTION_SENTENCE =
  /^(?:ok(?:ay)?|sure|alright|great|got it|understood|of course|absolutely|certainly|perfect)[.!]?$/i;

/**
 * True when a reply only announces what the model is about to do ("I'll start
 * by listing the project files.") and carries no result. A turn that ends on
 * such text without a tool call has not done the work it describes. Lists,
 * code, tables or a colon introducing content are treated as results.
 */
export function isForwardLookingIntentOnlyText(text: string): boolean {
  const trimmed = String(text || "").trim();
  if (!trimmed || trimmed.length > 320) return false;
  if (/```|:\s+\S|\n\s*(?:[-*•]|\d+[.)])\s|\|/.test(trimmed)) return false;
  const sentences = trimmed
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0 && !INTERJECTION_SENTENCE.test(sentence));
  if (sentences.length === 0 || sentences.length > 3) return false;
  return sentences.every((sentence) => INTENT_SENTENCE.test(sentence));
}
