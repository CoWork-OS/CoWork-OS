import { estimateTokens } from "./context-manager";
import type { LLMMessage } from "./llm";
import {
  assertOutputBudgetAvailable,
  outputBudgetDiagnostics,
  buildReasoningExhaustedGuidance,
  classifyOutputTruncation,
  inferOutputBudgetRequestKind,
  isAdaptiveOutputTokenPolicyEnabled,
  responseHasToolUse,
  resolveOutputTokenBudget,
  type OutputBudgetLimits,
  type OutputTruncationClassification,
} from "./llm/output-token-policy";
import { isQualityRewriteFaithful } from "./quality-pass-output";

/** Longer drafts are where rewrites truncate at max_tokens or condense away detail. */
export const QUALITY_PASS_MAX_DRAFT_TOKENS = 1_000;
const QUALITY_PASS_MIN_REWRITE_TOKENS = 1_600;
const QUALITY_PASS_REWRITE_TOKEN_HEADROOM = 1.3;

export interface QualityPassDraftResult {
  text: string;
  accepted: boolean;
}

export interface AdaptiveOutputBudgetState {
  mode: "legacy" | "adaptive";
  requestKind: "agentic_main" | "tool_followup" | "continuation";
  providerFamily: string;
  routedFamily: string | null;
  initialBudget: number;
  finalBudget: number;
  capSource: "task" | "env" | "policy";
  escalationAttempted: boolean;
  truncationClassification: OutputTruncationClassification | null;
  continuationAllowed: boolean;
  localProfileId?: string;
  localProfileVersion?: number;
  localProfileTraceKey?: string;
  guidanceMessage?: string;
}

export async function requestLLMResponseWithAdaptiveBudget(opts: {
  messages: LLMMessage[];
  retryLabel: string;
  operation: string;
  forceNoTools?: boolean;
  llmTimeoutMs: number;
  providerType: string;
  modelId: string;
  getRoute?: () => { providerType: string; modelId: string };
  getBudgetLimits?: () => OutputBudgetLimits;
  systemPrompt: string;
  getTaskMaxTokens: () => number | null;
  getContextManager: () => Any;
  getAvailableTools: () => Any[];
  applyRetryTokenCap: (
    baseMaxTokens: number,
    attempt: number,
    timeoutMs: number,
    hasTools?: boolean,
  ) => number;
  getRetryTimeoutMs: (
    baseTimeoutMs: number,
    attempt: number,
    hasTools?: boolean,
    maxTokensBudget?: number,
  ) => number;
  callLLMWithRetry: (
    requestFn: (attempt: number) => Promise<Any>,
    operation: string,
  ) => Promise<Any>;
  createMessageWithTimeout: (
    request: {
      model: string;
      maxTokens: number;
      outputTokenCap: number;
      system: string;
      tools: Any[];
      messages: LLMMessage[];
      systemBlocks?: Any[];
      promptCache?: Any;
    },
    timeoutMs: number,
    operation: string,
  ) => Promise<Any>;
  buildPromptCacheRequestExtras?: (args: { systemPrompt: string; tools: Any[] }) => {
    systemBlocks?: Any[];
    promptCache?: Any;
  };
  updateTracking: (
    inputTokens: number,
    outputTokens: number,
    cachedTokens?: number,
    cacheWriteTokens?: number,
    cacheWriteTtl?: "5m" | "1h",
  ) => void;
  emitEvent?: (type: string, payload: Record<string, unknown>) => void;
  log: (message: string) => void;
}): Promise<{ response: Any; availableTools: Any[]; outputBudget: AdaptiveOutputBudgetState }> {
  const availableTools = opts.forceNoTools ? [] : opts.getAvailableTools();
  const promptCacheExtras = opts.buildPromptCacheRequestExtras
    ? opts.buildPromptCacheRequestExtras({
        systemPrompt: opts.systemPrompt,
        tools: availableTools,
      })
    : {};
  const requestKind = inferOutputBudgetRequestKind(opts.messages);
  const resolveBudget = (phase: "initial" | "escalated") => {
    const { providerType, modelId } = opts.getRoute?.() ?? opts;
    const budget = resolveOutputTokenBudget({
      ...opts.getBudgetLimits?.(),
      providerType,
      modelId,
      messages: opts.messages,
      system: opts.systemPrompt,
      contextManager: opts.getContextManager(),
      taskMaxTokens: opts.getTaskMaxTokens(),
      requestKind,
      phase,
      tools: availableTools,
    });
    return { budget, modelId, phase };
  };
  const adaptiveMode = isAdaptiveOutputTokenPolicyEnabled();
  const hasTools = availableTools.length > 0;
  const recordUsage = (response: Any) => {
    if (!response?.usage) return;
    opts.updateTracking(
      response.usage.inputTokens,
      response.usage.outputTokens,
      response.usage.cachedTokens,
      response.usage.cacheWriteTokens,
      response.usage.cacheWriteTtl,
    );
  };

  const issueRequest = async (initial: ReturnType<typeof resolveBudget>, labelSuffix: string) => {
    const retryLabel = labelSuffix ? `${opts.retryLabel} ${labelSuffix}` : opts.retryLabel;
    let budget = initial.budget;
    const response = await opts.callLLMWithRetry((attempt) => {
      // Failover can change the model, rate, available context and subscription on a retry.
      const current = attempt === 0 ? initial : resolveBudget(initial.phase);
      budget = current.budget;
      const effectiveMaxTokens = adaptiveMode
        ? budget.chosenBudget
        : Math.min(
            budget.chosenBudget,
            opts.applyRetryTokenCap(budget.chosenBudget, attempt, opts.llmTimeoutMs, hasTools),
          );
      const requestTimeoutMs = opts.getRetryTimeoutMs(
        opts.llmTimeoutMs,
        attempt,
        hasTools,
        effectiveMaxTokens,
      );
      opts.emitEvent?.("llm_output_budget", {
        ...outputBudgetDiagnostics(budget),
        phase: current.phase,
        attempt,
        effectiveMaxTokens,
      });
      assertOutputBudgetAvailable(budget);
      opts.log(
        `  │ LLM call start | family=${budget.providerFamily}` +
          `${budget.routedFamily ? `/${budget.routedFamily}` : ""} | ` +
          `kind=${requestKind} | budget=${budget.chosenBudget} | ` +
          `tokenParam=${budget.transport.paramName} | ` +
          `effectiveMaxTokens=${effectiveMaxTokens} | capSource=${budget.capSource} | ` +
          `limit=${budget.limitingFactor} | timeout=${(requestTimeoutMs / 1000).toFixed(0)}s | tools=${availableTools.length} | msgCount=${opts.messages.length}`,
      );
      return opts.createMessageWithTimeout(
        {
          model: current.modelId,
          maxTokens: effectiveMaxTokens,
          outputTokenCap: effectiveMaxTokens,
          system: opts.systemPrompt,
          tools: availableTools,
          messages: opts.messages,
          ...promptCacheExtras,
        },
        requestTimeoutMs,
        labelSuffix ? `${opts.operation} ${labelSuffix}` : opts.operation,
      );
    }, retryLabel);
    return { response, budget };
  };

  const llmCallStart = Date.now();
  const firstAttempt = await issueRequest(resolveBudget("initial"), "");
  const initialBudget = firstAttempt.budget;
  recordUsage(firstAttempt.response);

  let response = firstAttempt.response;
  let finalBudget = initialBudget.transport.value;
  let escalationAttempted = false;
  let truncationClassification: OutputTruncationClassification | null = null;
  let continuationAllowed = true;
  let guidanceMessage: string | undefined;

  if (adaptiveMode && response?.stopReason === "max_tokens") {
    truncationClassification = classifyOutputTruncation(response.content);
    const escalation = resolveBudget("escalated");
    const escalatedBudget = escalation.budget;
    if (escalatedBudget.transport.value > initialBudget.transport.value) {
      escalationAttempted = true;
      opts.log(
        `  │ Adaptive output escalation | from=${initialBudget.transport.value} to=${escalatedBudget.transport.value} | classification=${truncationClassification}`,
      );
      opts.emitEvent?.("llm_output_budget_escalation", {
        ...outputBudgetDiagnostics(escalatedBudget),
        fromBudget: initialBudget.transport.value,
        toBudget: escalatedBudget.transport.value,
        classification: truncationClassification,
      });
      const secondAttempt = await issueRequest(escalation, "[adaptive-escalation]");
      recordUsage(secondAttempt.response);
      response = secondAttempt.response;
      finalBudget = secondAttempt.budget.chosenBudget;
      if (response?.stopReason === "max_tokens") {
        truncationClassification = classifyOutputTruncation(response.content);
        const hasToolUse = responseHasToolUse(response.content);
        continuationAllowed = truncationClassification === "visible_partial_output" && !hasToolUse;
        if (!continuationAllowed && truncationClassification === "reasoning_exhausted") {
          guidanceMessage = buildReasoningExhaustedGuidance();
        }
        opts.log(
          `  │ Adaptive output escalation incomplete | finalBudget=${finalBudget} | classification=${truncationClassification} | continuation=${continuationAllowed ? "allowed" : "skipped"}`,
        );
      }
    } else if (truncationClassification === "reasoning_exhausted") {
      continuationAllowed = false;
      guidanceMessage = buildReasoningExhaustedGuidance();
      opts.log(
        `  │ Adaptive output escalation unavailable | budget=${initialBudget.transport.value} | classification=${truncationClassification} | continuation=skipped`,
      );
    }
  }

  const llmCallDuration = ((Date.now() - llmCallStart) / 1000).toFixed(1);
  const toolUseBlocks = (response.content || []).filter((c: Any) => c.type === "tool_use");
  const textBlocksLog = (response.content || []).filter((c: Any) => c.type === "text");
  const textLen = textBlocksLog.reduce(
    (sum: number, block: Any) => sum + (block.text?.length || 0),
    0,
  );
  opts.log(
    `  │ LLM call done | duration=${llmCallDuration}s | stopReason=${response.stopReason} | ` +
      `toolUseBlocks=${toolUseBlocks.length} | textLen=${textLen} | ` +
      `inputTokens=${response.usage?.inputTokens ?? "?"} | outputTokens=${response.usage?.outputTokens ?? "?"} | cachedTokens=${response.usage?.cachedTokens ?? 0}`,
  );

  return {
    response,
    availableTools,
    outputBudget: {
      mode: initialBudget.mode,
      requestKind,
      providerFamily: initialBudget.providerFamily,
      routedFamily: initialBudget.routedFamily,
      initialBudget: initialBudget.transport.value,
      finalBudget,
      capSource: initialBudget.capSource,
      escalationAttempted,
      truncationClassification,
      continuationAllowed,
      ...(initialBudget.localProfileId
        ? {
            localProfileId: initialBudget.localProfileId,
            localProfileVersion: initialBudget.localProfileVersion,
            localProfileTraceKey: initialBudget.localProfileTrace?.traceKey,
          }
        : {}),
      ...(guidanceMessage ? { guidanceMessage } : {}),
    },
  };
}

export async function maybeApplyQualityPasses(opts: {
  response: Any;
  enabled: boolean;
  /** Follow-up replies skip quality passes: the extra calls double reply latency. */
  phase?: "step" | "follow_up";
  contextLabel: string;
  userIntent: string;
  getQualityPassCount: () => number;
  extractTextFromLLMContent: (content: Any) => string;
  applyQualityPassesToDraft: (args: {
    passes: 2 | 3;
    contextLabel: string;
    userIntent: string;
    draft: string;
    maxTokens: number;
  }) => Promise<QualityPassDraftResult>;
}): Promise<Any> {
  if (!opts.enabled || opts.phase === "follow_up") return opts.response;

  const qualityPasses = opts.getQualityPassCount();
  if (qualityPasses <= 1 || opts.response.stopReason !== "end_turn") {
    return opts.response;
  }

  const hasToolUse = (opts.response.content || []).some((c: Any) => c && c.type === "tool_use");
  if (hasToolUse) return opts.response;

  const draftText = opts.extractTextFromLLMContent(opts.response.content).trim();
  if (!draftText) return opts.response;
  const draftTokens = estimateTokens(draftText);
  if (draftTokens > QUALITY_PASS_MAX_DRAFT_TOKENS) return opts.response;

  const passes: 2 | 3 = qualityPasses === 2 ? 2 : 3;
  const improved = await opts.applyQualityPassesToDraft({
    passes,
    contextLabel: opts.contextLabel,
    userIntent: opts.userIntent,
    draft: draftText,
    maxTokens: Math.max(
      QUALITY_PASS_MIN_REWRITE_TOKENS,
      Math.ceil(draftTokens * QUALITY_PASS_REWRITE_TOKEN_HEADROOM),
    ),
  });
  if (!improved.accepted) {
    return opts.response;
  }
  const improvedTrimmed = String(improved.text || "").trim();
  if (!improvedTrimmed || improvedTrimmed === draftText) {
    return opts.response;
  }
  if (!isQualityRewriteFaithful(improvedTrimmed, draftText)) {
    return opts.response;
  }

  return {
    ...opts.response,
    content: [{ type: "text", text: improvedTrimmed }],
    stopReason: "end_turn",
  };
}
