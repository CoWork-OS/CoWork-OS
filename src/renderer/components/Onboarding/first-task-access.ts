import {
  CLAUDE_CODE_RUNTIME_CONFIG,
  isClaudeCodeReady,
  withClaudeCodeOptions,
  type ClaudeCodeState,
} from "../../../shared/claude-code-runtime";
import { canAskFirst, type ConnectedAgentView } from "../../../shared/connected-agents";
import type { AgentConfig } from "../../../shared/types";
import { claudeCodeAvailable, keepClaudeCodeNewSession } from "../../claude-code/use-claude-code";
import {
  announceConnectedAgents,
  connectedAgentsAvailable,
  describeAgentProblem,
} from "../../connected-agents/use-connected-agents";
import { firstTaskRoute, type FirstTaskRoute } from "./first-task-submission";

export interface FirstTaskAccess {
  ready: boolean;
  route: FirstTaskRoute;
  /** The person's own agent, when one was chosen. */
  agent?: string;
  /** Why the chosen agent can't take the first task. */
  problem?: string;
}

async function chosenClaudeCode(): Promise<ClaudeCodeState | null> {
  if (!claudeCodeAvailable()) return null;
  const state = await window.electronAPI.getClaudeCodeState!().catch(() => null);
  return state?.enabled && state.newSession.chosen ? state : null;
}

async function chosenAgent(): Promise<ConnectedAgentView | null> {
  if (!connectedAgentsAvailable()) return null;
  const state = await window.electronAPI.getConnectedAgents!().catch(() => null);
  return state?.agents.find((agent) => agent.id === state.chosen && agent.enabled) ?? null;
}

/** The first task always asks for approval, which not every agent can keep to. */
function firstTaskAgentProblem(agent: ConnectedAgentView): string | null {
  const problem = describeAgentProblem(agent);
  if (problem) return problem;
  if (!canAskFirst(agent.program)) {
    return `${agent.name} needs Full access, which you choose in the workspace.`;
  }
  const { cannotAsk } = agent.status;
  return cannotAsk ? `${agent.name} can't work with Ask for approval here: ${cannotAsk}` : null;
}

/** What the first task runs with now, and whether that is ready to take it. */
export async function readFirstTaskAccess(): Promise<FirstTaskAccess> {
  const chosen = await chosenClaudeCode();
  if (chosen) {
    const state = chosen.status ? chosen : await window.electronAPI.checkClaudeCode!();
    return {
      ready: isClaudeCodeReady(state),
      route: { runtime: "claude-code" },
      agent: "Claude Code",
    };
  }
  const agent = await chosenAgent();
  if (agent) {
    const problem = firstTaskAgentProblem(agent);
    return {
      ready: problem === null,
      route: { runtime: "agent", agentId: agent.id },
      agent: agent.name,
      ...(problem ? { problem } : {}),
    };
  }
  const config = await window.electronAPI.getLLMConfigStatus();
  return {
    ready: config.providers.some(
      (provider) => provider.type === config.currentProvider && provider.configured,
    ),
    route: firstTaskRoute(config),
  };
}

/** The first task's configuration for a route. */
export async function firstTaskAgentConfig(route?: FirstTaskRoute): Promise<Partial<AgentConfig>> {
  if (!route || !("runtime" in route)) return { ...route };
  if (route.runtime === "agent") {
    const agent = await chosenAgent();
    if (agent?.id !== route.agentId) throw new Error("The chosen agent changed. Start it again.");
    return {
      externalRuntime: {
        kind: "agent",
        agentId: agent.id,
        name: agent.name,
        options: agent.choices,
      },
    };
  }
  const state = await chosenClaudeCode();
  return {
    externalRuntime: withClaudeCodeOptions(CLAUDE_CODE_RUNTIME_CONFIG, state?.newSession ?? {}),
  };
}

/** Something else was picked, so new sessions no longer start in Claude Code. */
export async function leaveClaudeCode(): Promise<void> {
  const chosen = await chosenClaudeCode();
  if (chosen) await keepClaudeCodeNewSession(chosen, { chosen: false });
}

/** A model provider was picked, so new sessions no longer start in one of the person's agents. */
export async function leaveOwnAgents(): Promise<void> {
  await leaveClaudeCode();
  if (await chosenAgent()) await chooseAgent(null);
}

/** New sessions start in this agent from now on, or in a model again. */
export async function chooseAgent(agentId: string | null): Promise<void> {
  await window.electronAPI.setConnectedAgentNewSession!({ agentId });
  announceConnectedAgents(await window.electronAPI.getConnectedAgents!());
}
