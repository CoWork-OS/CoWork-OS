import type { ChildSessionEventPayload } from "../../../shared/child-sessions";
import type { Task, TaskEvent } from "../../../shared/types";
import { getEffectiveTaskEventType } from "../../utils/task-event-compat";
import { getSidebarSessionActivity } from "../../utils/sidebar-session-state";
import { sidebarResultSnippet } from "../sidebar/sidebar-activity";
import { workActivity } from "../work/work-activity";

/** A session started from this conversation (start_session). */
export interface StartedChildSession {
  sessionTaskId: string;
  title: string;
  /** Position of the event that records it. */
  eventIndex: number;
}

/** The sessions started from this conversation, oldest first. */
export function collectChildSessions(events: readonly TaskEvent[]): StartedChildSession[] {
  const sessions = new Map<string, StartedChildSession>();
  events.forEach((event, eventIndex) => {
    if (getEffectiveTaskEventType(event) !== "child_session_started") return;
    const { sessionTaskId, title } = (event.payload ?? {}) as Partial<ChildSessionEventPayload>;
    if (typeof sessionTaskId !== "string" || !sessionTaskId || sessions.has(sessionTaskId)) return;
    sessions.set(sessionTaskId, {
      sessionTaskId,
      title: typeof title === "string" && title ? title : "Session",
      eventIndex,
    });
  });
  return [...sessions.values()];
}

/** A page just read, plus the held events that arrived meanwhile. Older ones that no longer fit go. */
export function withNewerEvents(page: TaskEvent[], held: readonly TaskEvent[]): TaskEvent[] {
  const known = new Set(page.map((event) => event.id));
  const newest = page.at(-1)?.timestamp ?? 0;
  return [...page, ...held.filter((event) => !known.has(event.id) && event.timestamp >= newest)];
}

/** The newest thing a session did in its current turn. */
export function childSessionStep(task: Task, events: readonly TaskEvent[]): string | undefined {
  // Next to a call, its batch adds rows that count ("2 succeeded") and name the tool
  // ("read_file completed"). The call itself says what happened.
  const calls = events.filter(
    (event) => !(event.actor === "tool" && getEffectiveTaskEventType(event).startsWith("step_")),
  );
  return workActivity(task, calls).steps[0]?.label;
}

/** Key of the model a session last used, from its own usage records. */
export function childSessionModel(events: readonly TaskEvent[]): string | undefined {
  const used = events.filter((event) => getEffectiveTaskEventType(event) === "llm_usage");
  // Some records name only the provider's id for the model.
  for (const field of ["modelKey", "modelId"]) {
    const names = used.map((event) => event.payload?.[field]);
    const name = names.filter((value) => typeof value === "string" && value).at(-1);
    if (name) return name;
  }
  return undefined;
}

export type ChildSessionTone = "running" | "attention" | "done" | "failed" | "muted";

export interface ChildSessionStatus {
  tone: ChildSessionTone;
  /** What the dot means, for screen readers. */
  label: string;
  /** One line on how it is going: what it does now, what it needs, or what came out. */
  line: string;
}

/** `step` is the newest thing the session did; `task` is null when the session is gone. */
export function childSessionStatus(
  task: Task | null | undefined,
  step?: string,
): ChildSessionStatus {
  const same = (tone: ChildSessionTone, label: string, line = label): ChildSessionStatus => ({
    tone,
    label,
    line,
  });
  if (task === null) return same("muted", "Deleted", "This session was deleted");
  if (!task) return same("muted", "Started");
  const activity = getSidebarSessionActivity(task);
  if (activity?.category === "needs-you") return same("attention", activity.label);
  if (activity?.category === "running") {
    return same("running", activity.label, step ?? activity.label);
  }
  if (activity) return same("muted", activity.label);
  if (task.status === "cancelled") return same("muted", "Stopped");
  const result = sidebarResultSnippet(task);
  if (task.status === "failed") return same("failed", "Failed", result ?? "Failed");
  if (task.status === "completed") return same("done", "Done", result ?? "Done");
  return same("muted", "Started");
}
