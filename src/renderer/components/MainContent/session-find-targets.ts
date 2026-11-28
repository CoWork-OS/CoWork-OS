import { formatAgentMessageProtocolForDisplay } from "../../utils/agent-message-receipt";
import { SESSION_FIND_PROMPT_KEY, type SessionFindTarget } from "../../utils/session-find";
import { getEffectiveTaskEventType } from "../../utils/task-event-compat";
import {
  getAssistantOrCompletionText,
  getUserEventDisplayMessage,
} from "./task-event-presentation";
import type { TaskFeedRow } from "./task-feed-logic";

/** The searchable text of a feed row: your messages and the replies; steps are left out. */
export function getTaskFeedRowFindText(row: TaskFeedRow): string {
  if (row.kind !== "timeline" || row.item.kind !== "event") return "";
  const event = row.item.event;
  const type = getEffectiveTaskEventType(event);
  if (type === "user_message") return getUserEventDisplayMessage(event);
  if (
    (type === "assistant_message" && event.payload?.internal !== true) ||
    type === "task_completed"
  ) {
    return formatAgentMessageProtocolForDisplay(getAssistantOrCompletionText(event));
  }
  return "";
}

/** The opening prompt (drawn above the feed) and then each message row, in reading order. */
export function buildSessionFindTargets(
  rows: readonly TaskFeedRow[],
  prompt: string | null | undefined,
): SessionFindTarget[] {
  const targets: SessionFindTarget[] = [];
  const promptText = prompt?.trim();
  if (promptText) targets.push({ key: SESSION_FIND_PROMPT_KEY, text: promptText });
  for (const row of rows) {
    const text = getTaskFeedRowFindText(row);
    if (text) targets.push({ key: row.key, text });
  }
  return targets;
}
