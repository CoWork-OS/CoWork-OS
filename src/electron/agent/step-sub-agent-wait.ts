import type { BackgroundCompletionNotice } from "./background-process-notifications";
import { STARTS_SUB_AGENTS } from "./executor-sub-agent-tools";
import { sleepUnlessAborted } from "./orchestration/stopped-wait";

/**
 * How long one plan step waits for its sub-agents in total. A sub-agent has time limits of its own;
 * this one is for a sub-agent that hangs. Time in which a person has to answer does not count.
 */
export const STEP_SUB_AGENT_WAIT_LIMIT_MS = 60 * 60 * 1000;

/** The result is on its way as an event. If the event has not come by then, it is handed over. */
const RESULT_EVENT_GRACE_MS = 5_000;
const TICK_MS = 1_000;

/**
 * The sub-agents that a step needs before it can end, when the model ends its turn. It needs the
 * ones it asked about (`wait_for_agent`), and all of them when the plan says it has to collect a
 * result or when it still owes work it could not do yet. A step that only started a sub-agent needs
 * none: it ends, and the plan goes on beside the sub-agent.
 */
export function subAgentsNeededByStep(step: {
  /** The task's sub-agents without a final result. */
  unfinished: ReadonlySet<string>;
  /** Asked about in this step, and started in this step. */
  asked: ReadonlySet<string>;
  started: ReadonlySet<string>;
  requiredTools: ReadonlySet<string>;
  /** Required tools the step has not used yet. */
  missingTools: readonly string[];
  /** The step has to write something and has not. */
  owesMutation: boolean;
  /** The step was told to write it now, as often as it is told that. */
  remindersUsedUp: boolean;
}): string[] {
  const unfinished = [...step.unfinished];
  if (step.requiredTools.has("wait_for_agent")) return unfinished;
  const own = unfinished.filter((id) => step.asked.has(id) || step.started.has(id));
  // Starting a sub-agent is not work that another sub-agent holds up.
  const owesWork =
    step.owesMutation || step.missingTools.some((tool) => !STARTS_SUB_AGENTS.has(tool));
  // Work that may have nothing to do with a sub-agent of an earlier step is asked for first.
  if (owesWork && (own.length > 0 || !step.owesMutation || step.remindersUsedUp)) {
    return unfinished;
  }
  return unfinished.filter((id) => step.asked.has(id));
}

/** Whether a sub-agent that the step asked about or started still runs. */
export function hasRunningSubAgent(
  unfinished: ReadonlySet<string> | undefined,
  asked: ReadonlySet<string>,
  started: ReadonlySet<string>,
): boolean {
  return [...(unfinished ?? [])].some((id) => asked.has(id) || started.has(id));
}

/** What one look at a sub-agent found; undefined when no result of it will come to this task. */
export type SubAgentLook = "running" | BackgroundCompletionNotice | undefined;

export interface StepSubAgentWaitHost {
  /** Ends the wait at once: stop, cancel, Wrap up. */
  signal: AbortSignal;
  /** Looks for up to about a second while the sub-agent runs. */
  look: (handle: string) => Promise<SubAgentLook>;
  /** Something the step has to see first: a result, a message, a stop. */
  hasNews: () => boolean;
  /** The person paused the task, so no event reaches it until it goes on. */
  isPaused: () => Promise<boolean>;
  /** A sub-agent waits for a person's answer. */
  isAnswerPending: () => boolean;
  /** Hands over the result of a sub-agent whose event did not arrive. */
  deliver: (notice: BackgroundCompletionNotice) => void;
  limitMs: number;
}

export interface StepSubAgentWaitEnd {
  /** `news`: the step goes on. `limit`: they still run. `gone`: no result will come. */
  reason: "news" | "limit" | "gone";
  /** The part of the wait that counts toward the limit. */
  countedMs: number;
}

/** Waits until one of the sub-agents has a result, or something else needs the step. */
export async function waitForStepSubAgents(
  handles: readonly string[],
  host: StepSubAgentWaitHost,
): Promise<StepSubAgentWaitEnd> {
  let countedMs = 0;
  const endedSince = new Map<string, number>();
  const hasNews = () => host.signal.aborted || host.hasNews();
  for (;;) {
    if (hasNews()) return { reason: "news", countedMs };
    const tickStartedAt = Date.now();
    const paused = await host.isPaused();
    const looks = await Promise.all(handles.map((handle) => host.look(handle)));
    if (hasNews()) return { reason: "news", countedMs };
    if (looks.every((look) => look === undefined)) return { reason: "gone", countedMs };

    if (paused) endedSince.clear();
    for (const look of looks) {
      if (paused || look === undefined || look === "running") continue;
      const since = endedSince.get(look.id) ?? Date.now();
      endedSince.set(look.id, since);
      if (Date.now() - since < RESULT_EVENT_GRACE_MS) continue;
      host.deliver(look);
      return { reason: "news", countedMs };
    }

    await sleepUnlessAborted(TICK_MS - (Date.now() - tickStartedAt), host.signal);
    // A tick that took much longer is a computer that was asleep.
    if (!paused && !host.isAnswerPending()) {
      countedMs += Math.min(Date.now() - tickStartedAt, 5 * TICK_MS);
    }
    if (countedMs >= host.limitMs) return { reason: hasNews() ? "news" : "limit", countedMs };
  }
}

/** Told to the model when the step stops waiting. */
export function describeSubAgentWaitLimit(limitMs = STEP_SUB_AGENT_WAIT_LIMIT_MS): string {
  return (
    `The sub-agent is still running after ${Math.round(limitMs / 60_000)} minutes, so this step no longer waits for it. ` +
    "Do now what can be done without its result, and say plainly what is missing. " +
    "Do not start the same work a second time."
  );
}
