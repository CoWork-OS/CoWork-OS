import { useCallback, useEffect, useState } from "react";
import {
  readTurnBookmarks,
  toggleTurnBookmark,
  TURN_BOOKMARKS_CHANGED_EVENT,
  type TurnBookmark,
} from "../utils/turn-bookmarks";

/** A session's turn bookmarks, kept in step across the conversation and the "…" menu. */
export function useTurnBookmarks(taskId: string | undefined) {
  const [bookmarks, setBookmarks] = useState<TurnBookmark[]>(() =>
    taskId ? readTurnBookmarks(taskId) : [],
  );
  useEffect(() => {
    setBookmarks(taskId ? readTurnBookmarks(taskId) : []);
    if (!taskId) return;
    const onChange = (event: Event) => {
      const detail = (event as CustomEvent<{ taskId?: string }>).detail;
      if (!detail?.taskId || detail.taskId === taskId) setBookmarks(readTurnBookmarks(taskId));
    };
    window.addEventListener(TURN_BOOKMARKS_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(TURN_BOOKMARKS_CHANGED_EVENT, onChange);
  }, [taskId]);

  const toggle = useCallback(
    (eventId: string, message: string) => {
      if (taskId) toggleTurnBookmark(taskId, eventId, message);
    },
    [taskId],
  );
  const isBookmarked = useCallback(
    (eventId: string) => bookmarks.some((item) => item.eventId === eventId),
    [bookmarks],
  );
  return { bookmarks, toggle, isBookmarked };
}
