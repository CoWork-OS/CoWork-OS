import type { HandoffDestination } from "../../../shared/agent-handoff";
import { isClaudeCodeRuntime } from "../../../shared/claude-code-runtime";
import { getConnectedAgentRuntime } from "../../../shared/connected-agents";
import type { AgentConfig } from "../../../shared/types";

export interface HandoffAction {
  taskId: string;
  destination?: HandoffDestination;
  /** A separate, explicit choice to keep the conversation intact in the old session. */
  keepConversation?: () => Promise<void>;
  /** The program whose plan is used up, from programOfTask: it is offered last. */
  leaving?: string;
}

/** The person's own program behind a session: "claude-code", an added agent's id, or undefined. */
export function programOfTask(config: AgentConfig | undefined): string | undefined {
  return isClaudeCodeRuntime(config) ? "claude-code" : getConnectedAgentRuntime(config)?.agentId;
}

/** The same choices, with the ones in the program being left at the end. */
export function leavingLast<T extends { value: HandoffDestination }>(
  options: T[],
  leaving: string | undefined,
): T[] {
  const stays = ({ value }: T) =>
    leaving !== undefined && (value.kind === "agent" ? value.agentId : value.kind) === leaving;
  return [...options.filter((option) => !stays(option)), ...options.filter(stays)];
}

const eventName = "cowork:preview-agent-handoff";
export function requestAgentHandoff(action: HandoffAction) {
  window.dispatchEvent(new CustomEvent(eventName, { detail: action }));
}
export function listenForHandoff(open: (action: HandoffAction) => void) {
  const receive = (event: Event) => open((event as CustomEvent<HandoffAction>).detail);
  window.addEventListener(eventName, receive);
  return () => window.removeEventListener(eventName, receive);
}
