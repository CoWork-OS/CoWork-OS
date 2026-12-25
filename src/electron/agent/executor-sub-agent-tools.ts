import {
  hasAffirmativeDelegationAction,
  hasEnglishDelegationAction,
} from "../../shared/delegation-intent";
import { AGENT_DISPATCH_STEP_DESCRIPTION } from "../../shared/generated-plan-steps";
import type { Task } from "../../shared/types";
import { TaskStrategyService } from "./strategy/TaskStrategyService";

/** The tools that start sub-agents and collect their results. */
export const SUB_AGENT_TOOLS: ReadonlySet<string> = new Set([
  "spawn_agent",
  "orchestrate_agents",
  "wait_for_agent",
  "get_agent_status",
]);

/**
 * Whether the person asked this task to use sub-agents. `request` is their own words for this turn.
 *
 * A bot has no sub-agent tools: a request limits it to messaging its team, or makes it report that
 * it can't delegate. Only the English verbs in `hasEnglishDelegationAction` do that. Asked to "start
 * two sub-agents" or for an "alt ajan", a bot keeps its tools and does the work itself.
 */
export function requestsSubAgents(
  task: Pick<Task, "parentTaskId" | "agentConfig">,
  request: string,
): boolean {
  if (task.parentTaskId) return false;
  return TaskStrategyService.hasExplicitDelegationRequest(
    request,
    task.agentConfig?.botConversation === true
      ? hasEnglishDelegationAction
      : hasAffirmativeDelegationAction,
  );
}

/**
 * Whether the filters that match tools to a step's wording must leave the sub-agent tools in,
 * because the person asked for sub-agents. `request` is the person's own words for this turn.
 *
 * What the planner writes in a step does not count: a step that needs one of these tools
 * declares it in `requiredTools`. The dispatch step does count, since the executor adds it only
 * when the person asked, and it must keep its tools when a paused plan resumes on a short reply.
 *
 * Sub-agents and bots are left out: a bot hands work to its team with send_agent_message.
 */
export function keepsSubAgentTools(
  task: Pick<Task, "parentTaskId" | "agentConfig">,
  request: string,
  currentStepDescription?: string,
): boolean {
  if (task.parentTaskId || task.agentConfig?.botConversation === true) return false;
  return (
    currentStepDescription === AGENT_DISPATCH_STEP_DESCRIPTION || requestsSubAgents(task, request)
  );
}

/** Puts back the sub-agent tools a filter left out. `permitted` is what that filter was given. */
export function withSubAgentTools<T extends { name: string }>(kept: T[], permitted: T[]): T[] {
  const missing = permitted.filter(
    (tool) => SUB_AGENT_TOOLS.has(tool.name) && !kept.includes(tool),
  );
  return missing.length > 0 ? [...kept, ...missing] : kept;
}
