import {
  agentPlan,
  CLAUDE_CODE_PLAN,
  USAGE_LIMIT_TEXT,
  type UsageLimitHit,
} from "../../shared/usage-limit-wait";
import { ClaudeCodeError } from "./claude-code/errors";
import { ConnectedAgentError } from "./connected-agents/errors";
import { agentPlanLimits } from "./connected-agents/plan-limits";
import { readLimitReset } from "./llm/usage-limit";

/**
 * The plan limit behind a failed turn of the person's own program, or null for any other failure.
 * Claude Code states it. The Agent Client Protocol has no code for it, so an added agent's own
 * words have to say that a usage limit was reached.
 */
export function ownAgentLimit(
  error: unknown,
  agentName: string,
  agentId = "",
): UsageLimitHit | null {
  if (error instanceof ClaudeCodeError)
    return error.reason === "limit_reached"
      ? { provider: CLAUDE_CODE_PLAN, resetsAt: error.limitResetsAt }
      : null;
  if (
    !(error instanceof ConnectedAgentError) ||
    error.reason !== "agent" ||
    !USAGE_LIMIT_TEXT.test(error.message)
  )
    return null;
  // Codex says "try again at 3:05 PM", but reports the exact time beside it.
  const resetsAt = readLimitReset(error.message) ?? agentPlanLimits.resetsAt(agentId);
  return { provider: agentPlan(agentName), ...(resetsAt === undefined ? {} : { resetsAt }) };
}
