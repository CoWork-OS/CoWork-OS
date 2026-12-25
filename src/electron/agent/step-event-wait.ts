import type { TaskEvent } from "../../shared/types";

/** The task events `findStepWorkBeforeWait` reads. "step_started" also marks tool groups and phases. */
export const STEP_WAIT_EVENT_TYPES = ["step_started", "event_wait_parked", "tool_result"];

/** What a plan step had done when the task paused for an event. */
export interface StepWorkBeforeWait {
  /** When the step first started. */
  startedAt: number;
  /** Tools that succeeded since then, also in the turn that handled the event. */
  tools: string[];
}

/**
 * A step that is not finished when its task pauses for an event (gpu_job_wait, wait_for_event)
 * runs again after the event. Without this it would look as if it had done nothing, and the plan
 * would ask it to start its job a second time. Read from the task's events, oldest first, because
 * the app can be restarted during the wait. `planStepIds` tells the plan's steps from the tool
 * groups and phases that the timeline also starts as steps.
 */
export function findStepWorkBeforeWait(
  stepId: string,
  events: readonly TaskEvent[],
  planStepIds: ReadonlySet<string>,
): StepWorkBeforeWait | undefined {
  let startedAt: number | undefined;
  let waited = false;
  let tools = new Set<string>();
  for (const event of events) {
    const type = event.legacyType || event.type;
    if (type === "step_started") {
      const startedId = String(event.payload?.step?.id ?? "");
      if (!planStepIds.has(startedId)) continue;
      const sameStep = startedId === stepId;
      // Going on after the wait is one stretch of work; any other start begins a new one.
      if (sameStep && waited) continue;
      startedAt = sameStep ? event.timestamp : undefined;
      waited = false;
      tools = new Set();
    } else if (startedAt === undefined) {
      continue;
    } else if (type === "event_wait_parked") {
      waited = true;
    } else if (type === "tool_result") {
      const tool = String(event.payload?.tool || "").trim();
      if (tool && event.payload?.result?.success !== false) tools.add(tool);
    }
  }
  return startedAt !== undefined && waited ? { startedAt, tools: [...tools] } : undefined;
}

/** What the model is told when the step goes on. */
export function describeStepWorkBeforeWait(work: StepWorkBeforeWait): string {
  return (
    `\n\nCONTINUING AFTER A WAIT:\n` +
    `- This step already ran, and the task paused until an event arrived. It goes on from there.\n` +
    `- Tools already used in it: ${work.tools.join(", ") || "(none)"}.\n` +
    `- Do not start that work again. Look at what it produced and do only what is left.`
  );
}
