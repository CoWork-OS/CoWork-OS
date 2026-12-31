import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TaskFeedRow } from "../components/MainContent/task-feed-logic";
import { getEffectiveTaskEventType } from "../utils/task-event-compat";
import {
  markSessionSeen,
  readSessionLastSeen,
  repliesWhileAway,
  type CatchUpReply,
} from "../utils/session-catch-up";

/** How often an open session's "last seen" is moved forward while you watch it. */
const SEEN_EVERY_MS = 5_000;

/** The replies in the feed, with when each arrived. */
export function catchUpReplies(rows: readonly TaskFeedRow[]): CatchUpReply[] {
  const out: CatchUpReply[] = [];
  for (const row of rows) {
    if (row.kind !== "timeline" || row.item.kind !== "event") continue;
    const event = row.item.event;
    const type = getEffectiveTaskEventType(event);
    const isReply =
      (type === "assistant_message" && event.payload?.internal !== true) ||
      type === "task_completed";
    if (isReply && typeof event.timestamp === "number")
      out.push({ key: row.key, at: event.timestamp });
  }
  return out;
}

/** Writing here means you have caught up, so the banner has nothing left to tell. */
export function hasRepliedSince(rows: readonly TaskFeedRow[], openedAt: number): boolean {
  return rows.some(
    (row) =>
      row.kind === "timeline" &&
      row.item.kind === "event" &&
      getEffectiveTaskEventType(row.item.event) === "user_message" &&
      row.item.event.timestamp > openedAt,
  );
}

/**
 * Replies that came in while you were away from this session, counted once when you open it;
 * while it stays open, it counts as seen.
 */
export function useSessionCatchUp(taskId: string | undefined, rows: readonly TaskFeedRow[]) {
  const [visit, setVisit] = useState<{
    taskId: string;
    lastSeenAt: number | null;
    openedAt: number;
    dismissed: boolean;
  } | null>(null);
  const lastMarkRef = useRef(0);

  useEffect(() => {
    if (!taskId) {
      setVisit(null);
      return;
    }
    const openedAt = Date.now();
    setVisit({ taskId, lastSeenAt: readSessionLastSeen(taskId), openedAt, dismissed: false });
    markSessionSeen(taskId, openedAt);
    lastMarkRef.current = openedAt;
    return () => markSessionSeen(taskId, Date.now());
  }, [taskId]);

  // Watching it counts as seeing it: replies arriving now aren't "while you were away" later.
  useEffect(() => {
    if (!taskId) return;
    const now = Date.now();
    if (now - lastMarkRef.current < SEEN_EVERY_MS) return;
    lastMarkRef.current = now;
    markSessionSeen(taskId, now);
  }, [taskId, rows]);

  const result = useMemo(() => {
    if (
      !visit ||
      visit.taskId !== taskId ||
      visit.dismissed ||
      hasRepliedSince(rows, visit.openedAt)
    ) {
      return { count: 0, firstKey: null };
    }
    return repliesWhileAway(catchUpReplies(rows), visit.lastSeenAt, visit.openedAt);
  }, [rows, taskId, visit]);

  const dismiss = useCallback(
    () => setVisit((current) => (current ? { ...current, dismissed: true } : current)),
    [],
  );
  return { ...result, dismiss };
}
