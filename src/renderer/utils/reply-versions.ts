import type { TaskEvent } from "../../shared/types";
import { getEffectiveTaskEventType } from "./task-event-compat";

/** The ways to redo a reply from its Retry menu. */
export type RetryChoice = "again" | "shorter" | "longer" | "custom";

export const RETRY_CHOICE_LABELS: Record<Exclude<RetryChoice, "custom">, string> = {
  again: "Try again",
  shorter: "Shorter",
  longer: "More detailed",
};

const MAX_CHANGE_CHARS = 500;

/** Cleans the change typed in the Retry menu: one line, at most 500 characters. */
export function cleanRetryChange(value: string): string {
  return value
    .replace(/\p{Cc}|\p{Cf}/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_CHANGE_CHARS);
}

/** The message sent to redo the last reply. */
export function retryReplyMessage(choice: RetryChoice, change = ""): string {
  const base = "Answer my last message again, replacing your previous reply";
  const tail = " Write the whole answer anew and don't mention the earlier version.";
  switch (choice) {
    case "shorter":
      return `${base}: make it noticeably shorter.${tail}`;
    case "longer":
      return `${base}: make it more detailed.${tail}`;
    case "custom": {
      const cleaned = cleanRetryChange(change);
      return cleaned
        ? `${base}, with this change: ${cleaned}.${tail}`
        : `${base}, taking a different approach.${tail}`;
    }
    default:
      return `${base}, taking a different approach.${tail}`;
  }
}

/** What the retry asked for, for the small line that stands in for the retry message. */
export function describeRetryMessage(message: string): string {
  if (/make it noticeably shorter\./.test(message)) return "Shorter";
  if (/make it more detailed\./.test(message)) return "More detailed";
  const change = /with this change: (.*)\. Write the whole answer anew/.exec(message);
  if (change?.[1]) return change[1];
  return "Try again";
}

export interface ReplyVersions {
  /**
   * First reply id → its versions in order; each version lists the reply events of its turn
   * (the reply redone, then each retry's replies), the last one being the reply shown.
   */
  groups: Map<string, string[][]>;
  /** Any version's reply id → its group's first reply id and version number. */
  groupOf: Map<string, { root: string; version: number }>;
  /** Retry message ids, which show as a small line instead of a message. */
  retryMessages: Set<string>;
}

/** A reply: an assistant message the person sees, or a session's completion summary. */
export function isReplyEvent(event: TaskEvent): boolean {
  const type = getEffectiveTaskEventType(event);
  if (type === "assistant_message") return event.payload?.internal !== true;
  return (
    type === "task_completed" &&
    typeof event.payload?.resultSummary === "string" &&
    event.payload.resultSummary.trim() !== ""
  );
}

/**
 * Groups replies with their retries: a message sent from Retry (`retryOfEventId`) starts a turn
 * whose replies become the next version of the reply it redid.
 */
export function buildReplyVersions(events: readonly TaskEvent[]): ReplyVersions {
  const groups = new Map<string, string[][]>();
  const groupOf = new Map<string, { root: string; version: number }>();
  const retryMessages = new Set<string>();
  let pending: { root: string; replies: string[] } | null = null;

  const settle = () => {
    if (pending && pending.replies.length > 0) {
      const root = pending.root;
      const versions = groups.get(root) ?? [[root]];
      versions.push(pending.replies);
      groups.set(root, versions);
      versions.forEach((ids, version) => {
        for (const id of ids) groupOf.set(id, { root, version });
      });
    }
    pending = null;
  };

  for (const event of events) {
    if (getEffectiveTaskEventType(event) === "user_message") {
      settle();
      const retryOf = event.payload?.retryOfEventId;
      if (typeof retryOf === "string" && retryOf) {
        retryMessages.add(event.id);
        pending = { root: groupOf.get(retryOf)?.root ?? retryOf, replies: [] };
      }
      continue;
    }
    if (pending && event.id && isReplyEvent(event)) pending.replies.push(event.id);
  }
  settle();
  return { groups, groupOf, retryMessages };
}
