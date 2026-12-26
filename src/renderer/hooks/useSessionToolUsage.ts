import { useEffect, useMemo, useRef, useState } from "react";
import {
  mergeToolUsage,
  type EarlierToolUsage,
  type ToolUsage,
} from "../../shared/task-tool-usage";
import type { TaskEvent, TaskTimelinePageCursor } from "../../shared/types";
import { deriveReferencedFiles, deriveToolUsage } from "../utils/task-event-derived";

export interface SessionToolUsage {
  toolUsage: ToolUsage[];
  referencedFiles: string[];
}

/** The loaded events from `start` on; the ones before it are in the counts from the database. */
export function eventsFrom(events: TaskEvent[], start: TaskTimelinePageCursor): TaskEvent[] {
  const index = start.id ? events.findIndex((event) => event.id === start.id) : -1;
  // By place, not by number: a page can hold events from before a session was numbered.
  if (index >= 0) return events.slice(index);
  return events.filter((event) => (event.seq ?? event.timestamp) >= start.order);
}

/**
 * Where the loaded part of a session starts, or null when all of it is loaded. A long run pushes
 * its oldest events out of the window, also the one its history starts with. Any event that is
 * still loaded does then; one from the middle stays loaded for a while, so it rarely changes.
 */
export function findUsageStart(
  events: readonly TaskEvent[],
  cursor: TaskTimelinePageCursor | null,
  windowIsFull: boolean,
  previous: TaskTimelinePageCursor | null,
): TaskTimelinePageCursor | null {
  const isLoaded = (start: TaskTimelinePageCursor) => events.some(({ id }) => id === start.id);
  if (cursor && (!cursor.id || events.length === 0 || isLoaded(cursor))) return cursor;
  if (previous?.id && isLoaded(previous)) return previous;
  const middle = events[Math.floor(events.length / 2)];
  if (!middle || (!cursor && !windowIsFull)) return null;
  return { order: middle.seq ?? middle.timestamp, timestamp: middle.timestamp, id: middle.id };
}

/**
 * The tools and read files of a whole session. A long session has only its latest events loaded,
 * so what those show is joined with a count of what came before them. Null while that is not
 * known, or when every event is loaded.
 */
export function useSessionToolUsage(
  taskId: string | undefined,
  events: TaskEvent[],
  cursor: TaskTimelinePageCursor | null,
  options: { enabled: boolean; windowIsFull: boolean },
): SessionToolUsage | null {
  const { enabled, windowIsFull } = options;
  const [earlier, setEarlier] = useState<{ key: string; usage: EarlierToolUsage } | null>(null);
  const startRef = useRef<{ taskId: string; start: TaskTimelinePageCursor | null } | null>(null);
  const shownRef = useRef<{ taskId: string; usage: SessionToolUsage } | null>(null);
  const start = useMemo(() => {
    if (!enabled || !taskId) return null;
    const previous = startRef.current?.taskId === taskId ? startRef.current.start : null;
    const next = findUsageStart(events, cursor, windowIsFull, previous);
    startRef.current = { taskId, start: next };
    return next;
  }, [cursor, enabled, events, taskId, windowIsFull]);
  const key = taskId && start ? JSON.stringify([taskId, start.order, start.id]) : null;

  useEffect(() => {
    if (!key || !taskId || !start) return;
    let current = true;
    void window.electronAPI
      ?.getEarlierToolUsage?.({ taskId, before: start })
      .then((usage) => {
        if (current) setEarlier({ key, usage });
      })
      // The web app has no such call; the panel then counts what is loaded.
      .catch(() => undefined);
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key stands for task and start.
  }, [key]);

  return useMemo(() => {
    if (!taskId || !start) return null;
    if (!earlier || earlier.key !== key) {
      // Until the count from a new start is there, the last one is closer than the loaded part.
      return shownRef.current?.taskId === taskId ? shownRef.current.usage : null;
    }
    const later = eventsFrom(events, start);
    const readFiles = new Set(deriveReferencedFiles(later));
    for (const file of earlier.usage.readFiles) readFiles.add(file);
    const usage = {
      toolUsage: mergeToolUsage(earlier.usage.tools, deriveToolUsage(later)),
      referencedFiles: [...readFiles],
    };
    shownRef.current = { taskId, usage };
    return usage;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key stands for task and start.
  }, [earlier, events, key]);
}
