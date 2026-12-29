import { hasHostMethods } from "../../host/browser-capabilities";

export interface ContinueChatRequest {
  /** CLAUDE_CODE_CHATS or the id of an added agent, to show first. */
  source?: string;
  /** Show only the chats that ran in this project. */
  project?: { name: string; path: string };
}

const eventName = "cowork:continue-chat";

/** Chats of other programs are on this computer, so the browser app has none to show. */
export const canContinueChats = (): boolean =>
  hasHostMethods("getOutsideChatSources", "listOutsideChats", "openOutsideChat");

export function requestContinueChat(request: ContinueChatRequest = {}): void {
  window.dispatchEvent(new CustomEvent(eventName, { detail: request }));
}

export function listenForContinueChat(open: (request: ContinueChatRequest) => void) {
  const receive = (event: Event) => open((event as CustomEvent<ContinueChatRequest>).detail);
  window.addEventListener(eventName, receive);
  return () => window.removeEventListener(eventName, receive);
}
