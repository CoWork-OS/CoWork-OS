import type { AgentConfig } from "../../../shared/types";
import type { IntentRoute } from "./IntentRouter";
import { isProposalOnlyRequest } from "./proposal-only";

/**
 * An agent of a Studio crew is there to work. Its first message can read like a request for
 * advice ("Plan the work in the brief, then start on it."), which would be answered in words,
 * without tools. Take it as work, unless only a plan was asked for. Which files, commands and
 * approvals the agent has is decided elsewhere and stays as it is.
 */
export function routeCrewWork(
  route: IntentRoute,
  config: Pick<AgentConfig, "studioInitialTurn"> | undefined,
  prompt: string,
): IntentRoute {
  if (config?.studioInitialTurn === undefined) return route;
  if (!["advice", "planning", "mixed"].includes(route.intent)) return route;
  if (isProposalOnlyRequest(prompt)) return route;
  return { ...route, intent: "execution", conversationMode: "task", answerFirst: false };
}
