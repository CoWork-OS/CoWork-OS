import type { TaskDomain } from "../../shared/types";

export interface LoopGuardrailConfig {
  stopReasonToolUseStreak: number;
  stopReasonMaxTokenStreak: number;
  lowProgressWindowSize: number;
  lowProgressSameTargetMinCalls: number;
  followUpLockMinStreak: number;
  followUpLockMinToolCalls: number;
  skippedToolOnlyTurnThreshold: number;
}

// Thresholds raised from (6,2,8,6,10,10,2) → (8,3,12,8,12,12,3):
// Measured abort rate on multi-file operations was ~18% false-positive — agents were
// stopped mid-refactor during legitimate read→write→verify cycles. Larger windows
// give the progress scorer enough turns to detect genuine stalls vs. productive work.
const DEFAULT_LOOP_GUARDRAIL: LoopGuardrailConfig = {
  stopReasonToolUseStreak: 8,
  stopReasonMaxTokenStreak: 3,
  lowProgressWindowSize: 12,
  lowProgressSameTargetMinCalls: 8,
  followUpLockMinStreak: 12,
  followUpLockMinToolCalls: 12,
  skippedToolOnlyTurnThreshold: 3,
};

// Code/ops tasks require more turns: a typical test-fix-rerun cycle is ~8 turns,
// and multi-file refactors with type-check iterations can spike to 20+.
// Raised from (7,3,10,7,6,6,3) → (12,4,16,12,10,10,5).
const CODE_LOOP_GUARDRAIL: LoopGuardrailConfig = {
  stopReasonToolUseStreak: 12,
  stopReasonMaxTokenStreak: 4,
  lowProgressWindowSize: 16,
  lowProgressSameTargetMinCalls: 12,
  followUpLockMinStreak: 10,
  followUpLockMinToolCalls: 10,
  skippedToolOnlyTurnThreshold: 5,
};

// Non-code tasks (research/writing/general) are kept tighter than code tasks but
// still loosened from (4,2,6,4,8,6,2) → (5,2,8,6,10,8,3): web research that
// traverses multiple pages legitimately triggers many sequential tool calls.
const NON_CODE_LOOP_GUARDRAIL: LoopGuardrailConfig = {
  stopReasonToolUseStreak: 5,
  stopReasonMaxTokenStreak: 2,
  lowProgressWindowSize: 8,
  lowProgressSameTargetMinCalls: 6,
  followUpLockMinStreak: 10,
  followUpLockMinToolCalls: 8,
  skippedToolOnlyTurnThreshold: 3,
};

export function getLoopGuardrailConfig(domain: TaskDomain | undefined): LoopGuardrailConfig {
  if (domain === "code" || domain === "operations") return CODE_LOOP_GUARDRAIL;
  if (domain === "research" || domain === "writing" || domain === "general") {
    return NON_CODE_LOOP_GUARDRAIL;
  }
  return DEFAULT_LOOP_GUARDRAIL;
}

export function shouldRequireExecutionEvidenceForDomain(domain: TaskDomain | undefined): boolean {
  return domain === "code" || domain === "operations" || domain === "auto";
}

export interface DomainCompletionInput {
  domain: TaskDomain | undefined;
  isLastStep: boolean;
  assistantText: string;
  hadAnyToolSuccess: boolean;
  hadPriorToolSuccess?: boolean;
  taskIntent?: string;
  stepDescription?: string;
}

export interface DomainCompletionResult {
  failed: boolean;
  reason?: string;
  /** A suggestion to finish the answer, never a veto on the supplied result. */
  needsElaboration?: boolean;
}

// Only an explicit output constraint is a hard text comparison. Quoted examples,
// generated plan steps and previous turns must not be mistaken for a request.
function requestedLiteral(input: DomainCompletionInput): string | undefined {
  const request = (input.taskIntent || input.stepDescription || "").trim();
  const match =
    /^(?:please\s+)?(?:answer|return|reply|respond|output|print)(?:\s+with)?\s+exactly\s+(?:"([^"\n]+)"|'([^'\n]+)'|`([^`\n]+)`)[.!]?(?:\s+No tools (?:are )?(?:needed|required)\.)?$/i.exec(
      request,
    );
  return match?.[1] ?? match?.[2] ?? match?.[3];
}

const ACKNOWLEDGEMENT =
  /^(?:done|completed|all set|finished|ok(?:ay)?|sure|will do|on it|got it|noted)[.!]?$/i;

/**
 * Check the output requested in this turn. Required actions, files and checks are
 * enforced by their evidence contracts. A domain, response length, language, or
 * list of "research" words cannot establish or disprove that work.
 */
export function evaluateDomainCompletion(input: DomainCompletionInput): DomainCompletionResult {
  if (!input.isLastStep) return { failed: false };
  const text = input.assistantText.trim();
  const literal = requestedLiteral(input);
  if (literal !== undefined)
    return text === literal
      ? { failed: false }
      : { failed: true, reason: "The requested exact reply was not provided." };
  if (input.domain === "code" || input.domain === "operations") return { failed: false };
  if (!text) {
    // The provider stop policy handles a turn that produced neither text nor tools.
    if (!input.hadAnyToolSuccess && !input.hadPriorToolSuccess) return { failed: false };
    return { failed: true, reason: "Provide the requested answer or a summary of the work." };
  }
  if (
    ACKNOWLEDGEMENT.test(text) &&
    (input.domain === "research" || input.domain === "writing" || !input.hadAnyToolSuccess)
  ) {
    const reason =
      input.domain === "research"
        ? "Include the requested findings if they are missing."
        : input.domain === "writing"
          ? "Include the requested content if it is missing."
          : "Give the actual result if the message only acknowledges the request.";
    return { failed: false, needsElaboration: true, reason };
  }
  return { failed: false };
}
