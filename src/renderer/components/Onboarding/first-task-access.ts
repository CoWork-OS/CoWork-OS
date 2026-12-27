import {
  CLAUDE_CODE_RUNTIME_CONFIG,
  isClaudeCodeReady,
  withClaudeCodeOptions,
  type ClaudeCodeState,
} from "../../../shared/claude-code-runtime";
import type { AgentConfig } from "../../../shared/types";
import { claudeCodeAvailable, keepClaudeCodeNewSession } from "../../claude-code/use-claude-code";
import { firstTaskRoute, type FirstTaskRoute } from "./first-task-submission";

async function chosenClaudeCode(): Promise<ClaudeCodeState | null> {
  if (!claudeCodeAvailable()) return null;
  const state = await window.electronAPI.getClaudeCodeState!().catch(() => null);
  return state?.enabled && state.newSession.chosen ? state : null;
}

/** What the first task runs with now, and whether that is ready to take it. */
export async function readFirstTaskAccess(): Promise<{ ready: boolean; route: FirstTaskRoute }> {
  const chosen = await chosenClaudeCode();
  if (chosen) {
    const state = chosen.status ? chosen : await window.electronAPI.checkClaudeCode!();
    return { ready: isClaudeCodeReady(state), route: { runtime: "claude-code" } };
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
  const state = await chosenClaudeCode();
  return {
    externalRuntime: withClaudeCodeOptions(CLAUDE_CODE_RUNTIME_CONFIG, state?.newSession ?? {}),
  };
}

/** A model provider was picked instead, so new sessions no longer start in Claude Code. */
export async function leaveClaudeCode(): Promise<void> {
  const chosen = await chosenClaudeCode();
  if (chosen) await keepClaudeCodeNewSession(chosen, { chosen: false });
}
