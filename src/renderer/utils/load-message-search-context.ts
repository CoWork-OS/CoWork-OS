import type { ElectronAPI } from "../../electron/preload";
import type { TaskEvent } from "../../shared/types";
import { eventMatchesDetailId } from "./task-event-detail-cache";
import { mergeTaskEventsByIdentity } from "./task-event-stream";

type TimelineReader = Pick<ElectronAPI, "getTaskTimelinePage" | "getTaskEventDetail">;

export function selectMessageSearchTranscript(
  liveEvents: TaskEvent[],
  context: TaskEvent[],
  taskId: string,
  eventId: string,
) {
  const matches = (event: TaskEvent) =>
    event.taskId === taskId && eventMatchesDetailId(event, eventId);
  const retained = liveEvents.find(matches);
  // Disjoint pages are separate reading windows. Joining them would make messages
  // hundreds of turns apart look like consecutive turns.
  if (!retained) return { events: context, historical: true };
  const full = retained.payload?.__coworkPayloadTruncated ? context.find(matches) : undefined;
  return {
    events: full ? liveEvents.map((event) => (event === retained ? full : event)) : liveEvents,
    historical: false,
  };
}

/** Read the selected message and nearby events without filling the live timeline cache. */
export async function loadMessageSearchContext(
  reader: TimelineReader,
  taskId: string,
  eventId: string,
  isCurrent: () => boolean,
): Promise<TaskEvent[] | null> {
  const request = { taskId, limit: 32, byteLimit: 256 * 1024 };
  let page = await reader.getTaskTimelinePage({ ...request, aroundEventId: eventId });
  const matches = (event: TaskEvent) =>
    event.taskId === taskId && eventMatchesDetailId(event, eventId);
  const visited = new Set<string>();
  while (isCurrent() && page.taskId === taskId && page.resolvedAnchorId !== null) {
    const events = page.events.filter((event) => event.taskId === taskId);
    const target = events.find(matches);
    if (target && !target.payload?.__coworkPayloadTruncated) return events;
    if (target || page.resolvedAnchorId) {
      // Byte limits can truncate the selected message or end the page just before it.
      const { event } = await reader.getTaskEventDetail({ taskId, eventId });
      if (!isCurrent() || !event || !matches(event)) return null;
      return target ? mergeTaskEventsByIdentity(events, [event]) : [event];
    }

    // Older hosts only support cursor paging. Keep a single page in memory while seeking.
    const cursor = page.nextCursor;
    if (!page.hasMoreHistory || !cursor) return null;
    const cursorKey = JSON.stringify(cursor);
    if (visited.has(cursorKey)) return null;
    visited.add(cursorKey);
    page = await reader.getTaskTimelinePage({ ...request, cursor });
  }
  return null;
}
