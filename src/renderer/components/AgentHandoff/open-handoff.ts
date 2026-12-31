import type { HandoffDestination } from "../../../shared/agent-handoff";

export interface HandoffAction {
  taskId: string;
  destination?: HandoffDestination;
  /** A separate, explicit choice to keep the conversation intact in the old session. */
  keepConversation?: () => Promise<void>;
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
