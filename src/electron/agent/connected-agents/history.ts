/** What a task's saved events say about its conversation in an added agent. */
import type { TaskEvent } from "../../../shared/types";
import { CONNECTED_AGENT_SESSION_FIELD } from "../saved-session-fields";
import { isRecord, text } from "./rpc";

export const SAVED_SESSION_FIELD = CONNECTED_AGENT_SESSION_FIELD;
/** Marks the point where the session moved to an agent, so an older conversation isn't used. */
export const ENTERED_AGENT_FIELD = "enteredConnectedAgent";

const MAX_SESSION_ID = 500;

/** The newest conversation of this agent in this folder; one from elsewhere can't be continued. */
export function findSavedAgentSession(
  events: readonly TaskEvent[],
  agentId: string,
  cwd: string,
): string | undefined {
  let newest: { id: string; at: number } | undefined;
  for (const event of events) {
    const saved = isRecord(event.payload) ? event.payload[SAVED_SESSION_FIELD] : undefined;
    if (!isRecord(saved) || saved.agentId !== agentId || saved.cwd !== cwd) continue;
    const id = text(saved.id);
    if (!id || id.length > MAX_SESSION_ID) continue;
    if (!newest || event.timestamp >= newest.at) newest = { id, at: event.timestamp };
  }
  return newest?.id;
}
