import type { TaskEvent } from "../../../shared/types";
import { getEffectiveTaskEventType } from "../../utils/task-event-compat";
import type { FoldedAgentMessage } from "../../utils/task-event-derived";
import type { TaskFeedRow } from "./task-feed-logic";

/** Rows that record a message or follow-up handed to another agent. */
const AGENT_MESSAGE_EVENT_TYPES: ReadonlySet<string> = new Set([
  "agent_message",
  "agent_follow_up_scheduled",
  "agent_follow_up_started",
]);

/** Names listed on the folded row before the rest become "+N". */
const MAX_LISTED_AGENTS = 3;

type AgentMessageRow = Extract<TaskFeedRow, { kind: "timeline" }> & {
  item: { kind: "event"; event: TaskEvent };
};

function isAgentMessageRow(row: TaskFeedRow | undefined): row is AgentMessageRow {
  if (!row || row.kind !== "timeline" || row.item.kind !== "event") return false;
  return AGENT_MESSAGE_EVENT_TYPES.has(getEffectiveTaskEventType(row.item.event as TaskEvent));
}

/**
 * Joins a run of agent-message rows into the first one, so back-and-forth between agents
 * reads as a single "3 agent messages" line that opens to the individual rows. The joined row
 * stays an ordinary event row for its first message (same key, same place in the timeline);
 * it only gains the list of messages it stands for. A message on its own is left alone.
 */
export function foldAdjacentAgentMessageRows(feedRows: TaskFeedRow[]): TaskFeedRow[] {
  const folded: TaskFeedRow[] = [];
  for (const row of feedRows) {
    const previous = folded[folded.length - 1];
    if (
      isAgentMessageRow(row) &&
      isAgentMessageRow(previous) &&
      previous.item.event.taskId === row.item.event.taskId
    ) {
      const earlier: FoldedAgentMessage[] = previous.item.foldedAgentMessages ?? [
        { event: previous.item.event, eventIndex: previous.item.eventIndex },
      ];
      folded[folded.length - 1] = {
        ...previous,
        item: {
          ...previous.item,
          foldedAgentMessages: [
            ...earlier,
            { event: row.item.event, eventIndex: row.item.eventIndex },
          ],
        },
        revision: `${previous.revision}+${row.revision}`,
        visiblePerfEventId: row.visiblePerfEventId ?? previous.visiblePerfEventId,
      };
      continue;
    }
    folded.push(row);
  }
  return folded;
}

export interface AgentMessageGroupSummary {
  /** "3 agent messages · Ares, Anansi". */
  title: string;
  /** Every agent the messages went to, in the order first messaged. */
  recipients: string[];
  failedCount: number;
}

/** The one-line headline for a folded run of agent messages. */
export function summarizeAgentMessageGroup(events: readonly TaskEvent[]): AgentMessageGroupSummary {
  const recipients: string[] = [];
  let failedCount = 0;
  for (const event of events) {
    const payload =
      event.payload && typeof event.payload === "object"
        ? (event.payload as Record<string, unknown>)
        : {};
    const recipient =
      typeof payload.recipientLabel === "string" ? payload.recipientLabel.trim() : "";
    if (recipient && !recipients.includes(recipient)) recipients.push(recipient);
    if (payload.status === "failed") failedCount += 1;
  }
  const listed = recipients.slice(0, MAX_LISTED_AGENTS).join(", ");
  const extra = recipients.length - MAX_LISTED_AGENTS;
  const names = extra > 0 ? `${listed} +${extra}` : listed;
  const parts = [`${events.length} agent messages`];
  if (names) parts.push(names);
  if (failedCount > 0) parts.push(`${failedCount} not delivered`);
  return { title: parts.join(" · "), recipients, failedCount };
}
