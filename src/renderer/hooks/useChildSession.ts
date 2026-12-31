import { useEffect, useState } from "react";
import type { Task, TaskEvent } from "../../shared/types";
import { isStartedTaskStatusEvent } from "../components/MainContent/SuggestedTasksCard";
import { getEffectiveTaskEventType } from "../utils/task-event-compat";
import { childSessionModel, childSessionStep } from "../components/MainContent/child-sessions";

/** Enough to find what the session did last; the whole history stays in the session. */
const RECENT_EVENTS = 60;

interface ChildSessionState {
  /** Undefined until it is read, null when the session no longer exists. */
  task: Task | null | undefined;
  /** The newest thing it did in its current turn. */
  step?: string;
  /** Key of the model it last used. */
  modelKey?: string;
}

/** Another session as a card needs it: read once, then kept current from its live events. */
export function useChildSession(taskId: string): ChildSessionState {
  const [state, setState] = useState<ChildSessionState>({ task: undefined });

  useEffect(() => {
    setState({ task: undefined });
    const api = window.electronAPI;
    if (typeof api?.getTask !== "function") return;
    let open = true;
    let events: TaskEvent[] = [];
    let task: Task | null | undefined;
    let modelKey: string | undefined;
    const show = () => {
      if (!open) return;
      modelKey = childSessionModel(events) ?? modelKey;
      const step = task ? childSessionStep(task, events) : undefined;
      setState((prev) =>
        prev.task === task && prev.step === step && prev.modelKey === modelKey
          ? prev
          : { task, step, modelKey },
      );
    };
    const readTask = () =>
      api
        .getTask(taskId)
        .then((found: Task | null | undefined) => {
          task = found ?? null;
          show();
        })
        .catch(() => undefined);

    const readEvents = () =>
      api
        .getTaskTimelinePage?.({ taskId, limit: RECENT_EVENTS })
        .then((page) => {
          // Events that arrived while the page was read are newer than it.
          const known = new Set(page.events.map((event) => event.id));
          events = [...page.events, ...events.filter((event) => !known.has(event.id))];
          show();
        })
        .catch(() => undefined);

    void readTask();
    void readEvents();
    let lookedForModel = false;
    const unsubscribe = api.onTaskEvent?.((event: TaskEvent) => {
      if (event?.taskId !== taskId) return;
      events = [...events, event].slice(-RECENT_EVENTS);
      if (isStartedTaskStatusEvent(event) || event.type === "approval_requested") void readTask();
      else show();
      // Usage records are stored but not sent live. The first call means there is one by now.
      if (!modelKey && !lookedForModel && getEffectiveTaskEventType(event) === "tool_call") {
        lookedForModel = true;
        void readEvents();
      }
    });
    return () => {
      open = false;
      unsubscribe?.();
    };
  }, [taskId]);

  return state;
}
