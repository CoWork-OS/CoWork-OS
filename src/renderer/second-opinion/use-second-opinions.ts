import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { whyNoSecondOpinion, type SecondOpinionView } from "../../shared/second-opinion";
import type { Task, TaskEvent } from "../../shared/types";
import { hasHostMethods } from "../host/browser-capabilities";
import { getEffectiveTaskEventType } from "../utils/task-event-compat";
import type { SecondOpinionActions, SecondOpinionPanelState } from "./context";
import type { SessionModel } from "./reviewers";

/** Reviews write many events; the list is read again at most this often. */
const REFRESH_MS = 500;
/** Events of the reviewed session after which a review may be out of date. */
const SESSION_EVENTS = new Set<string>([
  "file_created",
  "file_modified",
  "file_deleted",
  "task_completed",
  "follow_up_completed",
  "task_cancelled",
]);

export function secondOpinionsAvailable(): boolean {
  return hasHostMethods("startSecondOpinion", "listSecondOpinions", "previewSecondOpinion");
}

const NONE: readonly SecondOpinionView[] = [];

/** The reviews of the open session, and what its side panel shows of them. */
export function useSecondOpinions(
  task: Pick<Task, "id" | "source" | "agentConfig"> | undefined,
  session: SessionModel,
  { enabled, onOpen }: { enabled: boolean; onOpen: () => void },
) {
  const taskId =
    enabled && task && secondOpinionsAvailable() && !whyNoSecondOpinion(task) ? task.id : null;
  const [loaded, setLoaded] = useState<{ taskId: string; reviews: SecondOpinionView[] } | null>(
    null,
  );
  const [shown, setShown] = useState<{ taskId: string; panel: SecondOpinionPanelState } | null>(
    null,
  );
  const reviews = loaded && loaded.taskId === taskId ? loaded.reviews : NONE;
  const panel = shown && shown.taskId === taskId ? shown.panel : null;

  const reviewIds = useRef<ReadonlySet<string>>(new Set());
  reviewIds.current = new Set(reviews.map((review) => review.id));
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;

  const request = useRef(0);
  const load = useCallback(async () => {
    if (!taskId) return;
    const mine = (request.current += 1);
    const next = await window.electronAPI.listSecondOpinions({ taskId }).catch(() => null);
    // An older answer must not undo a newer one.
    if (next && mine === request.current) setLoaded({ taskId, reviews: next });
  }, [taskId]);

  const timer = useRef<number | null>(null);
  const refresh = useCallback(() => {
    if (timer.current !== null) return;
    timer.current = window.setTimeout(() => {
      timer.current = null;
      void load();
    }, REFRESH_MS);
  }, [load]);

  useEffect(() => {
    if (!taskId) return;
    void load();
    const stop = window.electronAPI.onTaskEvent((event: TaskEvent) => {
      const ofReview = reviewIds.current.has(event.taskId);
      const ofSession =
        event.taskId === taskId &&
        reviewIds.current.size > 0 &&
        SESSION_EVENTS.has(getEffectiveTaskEventType(event));
      if (ofReview || ofSession) refresh();
    });
    return () => {
      stop();
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
    };
  }, [load, refresh, taskId]);

  const { provider, model } = session;
  const actions = useMemo<SecondOpinionActions | null>(() => {
    if (!taskId) return null;
    const show = (next: SecondOpinionPanelState) => {
      onOpenRef.current();
      setShown({ taskId, panel: next });
    };
    return {
      taskId,
      session: { provider, model },
      ask: (eventId, question = "") => show({ kind: "ask", eventId, question }),
      open: (id) => show({ kind: "review", id }),
      close: () => setShown(null),
      start: async (input) => {
        const review = await window.electronAPI.startSecondOpinion({ taskId, ...input });
        request.current += 1;
        setLoaded((current) => ({
          taskId,
          reviews: [
            ...(current?.taskId === taskId
              ? current.reviews.filter((entry) => entry.id !== review.id)
              : []),
            review,
          ],
        }));
        show({ kind: "review", id: review.id });
        refresh();
      },
      refresh,
    };
  }, [model, provider, refresh, taskId]);

  const close = useCallback(() => setShown(null), []);
  return { actions, reviews, panel, close };
}
