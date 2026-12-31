import type { TaskEvent } from "../../../shared/types";
import type { CommandOutputSession } from "../../utils/task-event-derived";

/**
 * Groups commands by the index of the last event at or before their start, or -1 when there is
 * none. The events are read once however many commands there are: a long task has hundreds.
 */
export function groupCommandsByInsertIndex(
  events: readonly TaskEvent[],
  sessions: readonly CommandOutputSession[],
  /** A result that is part of its call's row has no place of its own to hang a card on. */
  skippedEventIds: ReadonlySet<string>,
): Map<number, CommandOutputSession[]> {
  const grouped = new Map<number, CommandOutputSession[]>();
  if (sessions.length === 0) return grouped;
  // From the end, only an event earlier than every event after it can be the last one at or
  // before some moment. Kept in that order, their timestamps fall, so they can be searched.
  const places: Array<{ index: number; timestamp: number }> = [];
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const { id, timestamp, payload } = events[index];
    // The player of a new video moves below the answer; the commands after it stay where they ran.
    if (skippedEventIds.has(id) || payload?.generatedBy === "media_preview") continue;
    const later = places[places.length - 1];
    if (!later || timestamp < later.timestamp) places.push({ index, timestamp });
  }
  for (const session of sessions) {
    let low = 0;
    let high = places.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (places[middle].timestamp <= session.startTimestamp) high = middle;
      else low = middle + 1;
    }
    const insertIndex = places[low]?.index ?? -1;
    const existing = grouped.get(insertIndex);
    if (existing) existing.push(session);
    else grouped.set(insertIndex, [session]);
  }
  return grouped;
}
