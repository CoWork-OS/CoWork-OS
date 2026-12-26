import { useEffect, useMemo, useState } from "react";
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
 * The tools and read files of a whole session. A long session opens with only its latest events,
 * so what those show is joined with a count of what came before them. Null while that is not
 * known, or when every event is loaded.
 */
export function useSessionToolUsage(
  taskId: string | undefined,
  events: TaskEvent[],
  start: TaskTimelinePageCursor | null,
): SessionToolUsage | null {
  const [earlier, setEarlier] = useState<{ key: string; usage: EarlierToolUsage } | null>(null);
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
    if (!start || !earlier || earlier.key !== key) return null;
    const later = eventsFrom(events, start);
    const readFiles = new Set(deriveReferencedFiles(later));
    for (const file of earlier.usage.readFiles) readFiles.add(file);
    return {
      toolUsage: mergeToolUsage(earlier.usage.tools, deriveToolUsage(later)),
      referencedFiles: [...readFiles],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key stands for task and start.
  }, [earlier, events, key]);
}
