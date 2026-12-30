/**
 * Which conversation of the program the next turn on a server goes on with. The crew asks the
 * same question, because an agent in a new conversation needs its briefing again.
 */
import type { StudioTurnEvent } from "../../../shared/studio";
import type { StudioStore } from "../contracts";
import { comesFromOutside, endsConversation } from "./problems";

/** How far back to look for a conversation to resume. Costs use the entire session. */
export const TURNS_SEARCHED = 200;
/** After so many turns in a row that failed without a word, a conversation counts as broken. */
const SILENT_FAILURES = 2;

/** Whether the model said or did anything, so that it has certainly read what the turn brought. */
export function wasHeard(events: readonly StudioTurnEvent[]): boolean {
  return events.some(({ type }) => type === "text" || type === "thinking" || type === "tool");
}

/** Holds the last turn before the person asked for a new conversation. */
export const startOverKey = (seatId: string) => `servers.start-over.${seatId}`;

/** The newest one, as long as it is on this machine and the program can still open it. */
export async function conversationToGoOn(
  store: Pick<StudioStore, "listTurns" | "turnEvents" | "getValue">,
  seatId: string,
  machineId: string | undefined,
): Promise<string | undefined> {
  let session: string | undefined;
  let silent = 0;
  const [turns, endedWith] = await Promise.all([
    store.listTurns(seatId, TURNS_SEARCHED),
    store.getValue(startOverKey(seatId)),
  ]);
  for (const turn of [...turns].reverse()) {
    if (turn.id === endedWith) return session;
    if (turn.machineId !== machineId || endsConversation(turn.error)) return session;
    if (!turn.sessionId) continue;
    if (session && turn.sessionId !== session) return session;
    session = turn.sessionId;
    const failed = turn.state === "failed" && !comesFromOutside(turn.error);
    if (!failed || wasHeard(await store.turnEvents(turn.id))) return session;
    silent += 1;
    if (silent >= SILENT_FAILURES) return undefined;
  }
  return session;
}
