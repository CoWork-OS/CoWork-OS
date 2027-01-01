import type { Task } from "../../shared/types";
import type { LLMToolResult } from "./llm";

export interface WebFetchPolicyCheck {
  blocked: boolean;
  reason?: string;
  failureClass?: NonNullable<Task["failureClass"]>;
  scope?: "mode";
}

export interface WebSearchBudgetCheck {
  blocked: boolean;
  reason?: string;
  failureClass?: NonNullable<Task["failureClass"]>;
  scope?: "mode" | "task" | "step";
  used: number;
  limit: number;
  remaining: number;
  stepUsed: number;
  stepLimit: number;
  stepRemaining: number;
}

/**
 * Says that only the allowance of this step is used. With the bare counts a model took the
 * refusal for the end of all searching and looked nothing up in later steps. The words up to the
 * colon are matched elsewhere (`OWN_ERROR_TEXT`, budget-constrained steps).
 */
export function stepSearchLimitReason(count: {
  stepUsed: number;
  stepLimit: number;
  taskRemaining: number;
  taskLimit: number;
}): string {
  return (
    `web_search step budget exhausted: ${count.stepUsed}/${count.stepLimit}. ` +
    `This limit is for the current step only. ${count.taskRemaining} of ${count.taskLimit} searches ` +
    "remain for the task, and a later step can use them. Go on here with what was found."
  );
}

export interface WebToolLimitsHost {
  /** The step the calls belong to, for the log events. */
  stepId: string;
  checkFetch(input: Any): WebFetchPolicyCheck;
  /** `reserved` counts searches already allowed in this batch that have not started yet. */
  checkSearch(input: Any, stepUsed: number, reserved: number): WebSearchBudgetCheck;
  /** Adds one search to the task's count. */
  countSearch(): void;
  recordBlockedSearch(input: Any, reason: string): void;
  emitEvent(type: "log" | "tool_error", payload: Record<string, unknown>): void;
}

export interface BlockedWebTool {
  reason: string;
  toolResult: LLMToolResult;
}

/**
 * The web search mode and the search limits, for one plan step or one follow-up turn. Both tool
 * loops use it, so a search counts the same in each. The per-step limit covers the lifetime of
 * this object; the per-task count is the host's: it carries over between
 * steps and starts again with each new message.
 */
export class WebToolLimits {
  private searches = 0;
  /**
   * The scheduler checks every call of a batch before it starts the first one, so searches that
   * were allowed but not yet counted have to be held against the limits too.
   */
  private reserved = 0;
  private budgetHit = false;

  constructor(private readonly host: WebToolLimitsHost) {}

  get searchCount(): number {
    return this.searches;
  }

  get hitSearchBudget(): boolean {
    return this.budgetHit;
  }

  /** Call before each batch: a search that was allowed but never started frees its place. */
  startBatch(): void {
    this.reserved = 0;
  }

  /** The refusal to send back, or null when the call may run (or is not a web tool). */
  check(call: { id: string; name: string; input: Any }): BlockedWebTool | null {
    if (call.name === "web_fetch") return this.checkFetch(call);
    if (call.name === "web_search") return this.checkSearch(call);
    return null;
  }

  /** Call when a tool call starts. Counts it if it is a search. */
  onDispatched(call: { name: string; input: Any }): void {
    if (call.name !== "web_search") return;
    this.reserved = Math.max(0, this.reserved - 1);
    this.host.countSearch();
    this.searches += 1;
    this.logRemaining(this.host.checkSearch(call.input, this.searches, 0), "task");
  }

  private checkFetch(call: { id: string; name: string; input: Any }): BlockedWebTool | null {
    const check = this.host.checkFetch(call.input);
    if (!check.blocked) return null;
    const reason = check.reason || "web_fetch blocked by current web search policy mode.";
    return this.block(call, check, reason, { reason: "web_fetch_policy_mode" });
  }

  private checkSearch(call: { id: string; name: string; input: Any }): BlockedWebTool | null {
    const check = this.host.checkSearch(call.input, this.searches, this.reserved);
    if (!check.blocked) {
      this.reserved += 1;
      return null;
    }
    const reason = check.reason || "web_search blocked by web search policy.";
    const exhausted = check.failureClass === "budget_exhausted";
    this.host.recordBlockedSearch(call.input, reason);
    if (exhausted) {
      this.budgetHit = true;
      this.host.emitEvent("log", {
        metric: "web_search_budget_hit",
        stepId: this.host.stepId,
        scope: check.scope,
        used: check.used,
        limit: check.limit,
        stepUsed: check.stepUsed,
        stepLimit: check.stepLimit,
      });
    }
    this.logRemaining(check, check.scope || "task");
    return this.block(call, check, reason, {
      reason: exhausted ? "web_search_budget_exhausted" : "web_search_policy_mode",
      budget: {
        used: check.used,
        limit: check.limit,
        remaining: check.remaining,
        stepUsed: check.stepUsed,
        stepLimit: check.stepLimit,
        stepRemaining: check.stepRemaining,
      },
    });
  }

  private logRemaining(check: WebSearchBudgetCheck, scope: string): void {
    this.host.emitEvent("log", {
      metric: "web_search_budget_remaining",
      stepId: this.host.stepId,
      scope,
      remaining: check.remaining,
      limit: check.limit,
      used: check.used,
      stepRemaining: check.stepRemaining,
      stepLimit: check.stepLimit,
      stepUsed: check.stepUsed,
    });
  }

  private block(
    call: { id: string; name: string },
    check: WebFetchPolicyCheck | WebSearchBudgetCheck,
    reason: string,
    details: Record<string, unknown>,
  ): BlockedWebTool {
    this.host.emitEvent("tool_error", {
      tool: call.name,
      error: reason,
      blocked: true,
      failureClass: check.failureClass,
      scope: check.scope,
    });
    return {
      reason,
      toolResult: {
        type: "tool_result",
        tool_use_id: call.id,
        content: JSON.stringify({
          error: reason,
          blocked: true,
          ...details,
          failureClass: check.failureClass,
        }),
        is_error: true,
      },
    };
  }
}
