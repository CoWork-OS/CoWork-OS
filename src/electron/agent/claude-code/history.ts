/** What a task's saved events say about its Claude Code conversation. */
import { FIRST_TURN_KEY } from "../../../shared/turn-changes";
import type { Task, TaskEvent } from "../../../shared/types";
import { CLAUDE_CODE_SESSION_FIELD } from "../saved-session-fields";
import { isClaudeSessionId } from "./runner";

/** The conversation id is Claude Code's own; CoWork keeps it in the task's history. */
export const SESSION_EVENT_TYPE = "log";
export const SESSION_FIELD = CLAUDE_CODE_SESSION_FIELD;
/** Marks the point where a session that ran on one of CoWork's own models moved to Claude Code. */
export const ENTERED_CLAUDE_CODE_FIELD = "enteredClaudeCode";

/** The events after the last move to the program; all of them for a session that began there. */
export function eventsSinceEntry(
  events: readonly TaskEvent[],
  field = ENTERED_CLAUDE_CODE_FIELD,
): {
  entered: boolean;
  events: readonly TaskEvent[];
} {
  const index = events.findLastIndex(
    (event) => (event.payload as Record<string, unknown> | undefined)?.[field] === true,
  );
  return { entered: index >= 0, events: events.slice(index + 1) };
}

/** The newest conversation id saved for this folder; one from another folder can't be continued. */
export function findSavedSession(events: readonly TaskEvent[], cwd: string): string | undefined {
  let newest: { id: string; at: number } | undefined;
  for (const event of events) {
    const saved = (event.payload as Record<string, unknown> | undefined)?.[SESSION_FIELD] as
      | { id?: unknown; cwd?: unknown }
      | undefined;
    if (!saved || saved.cwd !== cwd || !isClaudeSessionId(saved.id)) continue;
    if (!newest || event.timestamp >= newest.at) newest = { id: saved.id, at: event.timestamp };
  }
  return newest?.id;
}

/**
 * The session a forked task's opening message came from. A session that runs an edited opening
 * message has its own: the first one's was replaced, so it is not part of the conversation.
 */
export const openingSourceOf = (
  task: Task,
  getTask: ((taskId: string) => Task | undefined) | undefined,
): Task | undefined =>
  task.branchFromTaskId && task.branchFromEventId !== FIRST_TURN_KEY
    ? getTask?.(task.branchFromTaskId)
    : undefined;

/** The task's first message as the person wrote it. */
export const firstPromptOf = (task: Task | undefined): string | undefined =>
  task?.rawPrompt || task?.userPrompt || task?.prompt;

/** The end of a long conversation matters most, so the start is what gets left out. */
const MAX_HISTORY = 40_000;

/**
 * The messages copied into a forked task; its own are not part of this. The first prompt of the
 * task it came from is not stored as a message, so it is given separately.
 */
export function forkedConversation(events: readonly TaskEvent[], firstPrompt = ""): string {
  return conversationText(
    events.filter((event) =>
      Boolean((event.payload as Record<string, unknown> | undefined)?.forkedFromTaskId),
    ),
    firstPrompt,
  );
}

/**
 * The current message is sent separately. The daemon records waiting messages immediately,
 * even before the previous answer, so remove undelivered receipts before finding that message.
 */
export function earlierConversation(events: readonly TaskEvent[], firstPrompt = ""): string {
  const delivered = events.filter((event) => {
    if ((event.legacyType ?? event.type) !== "user_message") return true;
    const payload = event.payload as Record<string, unknown> | undefined;
    const status = payload?.deliveryStatus ?? payload?.status;
    return (
      status !== "queued" && status !== "started" && status !== "failed" && status !== "quarantined"
    );
  });
  const last = delivered.at(-1);
  const pending = last && (last.legacyType ?? last.type) === "user_message";
  return conversationText(pending ? delivered.slice(0, -1) : delivered, firstPrompt);
}

function conversationText(events: readonly TaskEvent[], firstPrompt: string): string {
  const lines: string[] = [];
  for (const event of events) {
    const payload = event.payload as Record<string, unknown> | undefined;
    const message = typeof payload?.message === "string" ? payload.message.trim() : "";
    if (!payload || payload.internal === true || !message) continue;
    const speaker = (event.legacyType ?? event.type) === "user_message" ? "User" : "Assistant";
    lines.push(`${speaker}: ${message}`);
  }
  const opening = firstPrompt.trim() ? `User: ${firstPrompt.trim()}` : "";
  if (opening && !lines.includes(opening)) lines.unshift(opening);
  const text = lines.join("\n\n");
  return text.length > MAX_HISTORY
    ? `[Earlier messages left out]\n\n${text.slice(-MAX_HISTORY)}`
    : text;
}
