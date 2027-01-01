import type { TaskEvent } from "../../shared/types";
import { detectsCorrection, detectsCorrectionAfterAnswer } from "./correction-detection";
import type { SkillDraftOpportunity } from "./skills/SkillDraftService";
import type { DraftToolCall, WorkPart } from "./skills/skill-draft-writer";

/**
 * What the executor gives to skill drafts (skills/SkillDraftService.ts): the words the person
 * typed in this session, whether they corrected the agent in the turn under way, and the work
 * of the whole session, read from its stored events.
 */

const MESSAGES_KEPT = 20;

/** A finished turn, taken when it completes. */
export type SkillDraftTurn = Pick<
  SkillDraftOpportunity,
  "correction" | "messages" | "usedSkill"
> & { runId: string | undefined; correctedAt?: number; endedAt: number };

export class TypedMessageLog {
  private messages: string[] = [];
  private correction?: { text: string; at: number };
  /** Whether the agent answered in this session before the turn under way. */
  private answered = false;

  /**
   * A message that opens a turn. `typed` is empty for one the person did not type. A reply that
   * continues a paused turn keeps the correction made earlier in it.
   *
   * The task's own prompt doesn't come here, so a new turn follows an answer, also in a session
   * that was opened again after a restart. (The exception is a first message that is edited and
   * run again: a wish in it can cost one model request.) A reply to a paused turn answers the
   * agent's question ("No, the blue one"), so only clear corrections count in it.
   */
  startTurn(typed: string, options: { continues: boolean }): void {
    if (!options.continues) {
      this.correction = undefined;
      this.answered = true;
    }
    this.record(typed, !options.continues);
  }

  /** A message the person typed while the turn was running. */
  add(typed: string): void {
    this.record(typed, this.answered);
  }

  private record(typed: string, followsAnswer: boolean): void {
    const text = typed.trim();
    if (!text) return;
    // A message that is sent again after a turn limit counts once.
    if (this.messages.at(-1) !== text) this.messages.push(text);
    if (this.messages.length > MESSAGES_KEPT) this.messages.shift();
    // A wish typed later in the turn does not replace the correction it already has.
    const wishCounts = followsAnswer && !this.correction;
    if (detectsCorrection(text) || (wishCounts && detectsCorrectionAfterAnswer(text))) {
      // Sent again after a turn limit, it still dates from the first time.
      if (this.correction?.text !== text) this.correction = { text, at: Date.now() };
    }
  }

  /** The turn's correction, if it had one, and everything else the person typed. Once per turn. */
  takeTurn(): { correction?: string; correctedAt?: number; messages: string[] } {
    const { correction } = this;
    this.correction = undefined;
    return {
      ...(correction ? { correction: correction.text, correctedAt: correction.at } : {}),
      messages: this.messages.filter((message) => message !== correction?.text),
    };
  }
}

/**
 * The events a record of the work is made from. None of them holds what a tool answered.
 *
 * The conversation can't be the source: each plan step starts a new one. Nor can a log in memory:
 * only the last few finished sessions keep their executor, and a correction often comes later.
 */
export const WORK_EVENT_TYPES = ["step_started", "step_failed", "tool_call", "tool_error"] as const;
/** More than this is read from the end. A tool call has about four of these events. */
export const WORK_EVENTS_READ = 20_000;

/** Of a step with very many calls, this many from its start and from its end. */
const CALLS_KEPT_AT_EACH_END = 30;

/** One line of an error, which is enough to say why a call failed. */
export const firstLine = (error: unknown): string =>
  String(error ?? "")
    .trim()
    .split("\n", 1)[0]
    .slice(0, 300);

/** What the agent did up to the end of a turn: its tool calls by plan step, oldest first. */
export function workFromEvents(
  events: TaskEvent[],
  turn: { endedAt: number; correctedAt?: number },
): Array<WorkPart<DraftToolCall>> {
  const parts: Array<WorkPart<DraftToolCall> & { run: unknown }> = [];
  const calls = new Map<unknown, DraftToolCall>();
  let run: unknown;
  let planStep: string | undefined;

  const add = (event: TaskEvent, call: DraftToolCall) => {
    const step = event.payload.toolBatchPhase === "follow_up" ? undefined : planStep;
    const afterCorrection = turn.correctedAt !== undefined && event.timestamp >= turn.correctedAt;
    let part = parts.at(-1);
    if (part?.run !== run || part?.step !== step || part?.afterCorrection !== afterCorrection) {
      part = { run, step, afterCorrection, calls: [], leftOut: 0 };
      parts.push(part);
    }
    part.calls.push(call);
    if (part.calls.length > 2 * CALLS_KEPT_AT_EACH_END) {
      part.calls.splice(CALLS_KEPT_AT_EACH_END, 1);
      part.leftOut += 1;
    }
  };

  for (const event of events) {
    const { payload } = event;
    if (!payload || event.timestamp > turn.endedAt) continue;
    if (payload.taskRunId && payload.taskRunId !== run) {
      run = payload.taskRunId;
      planStep = undefined;
    }
    const step = payload.step as { id?: unknown; description?: unknown } | undefined;
    // A tool call has a "step" of its own on the timeline, named after the call.
    const lane = /^tool_lane:[a-z_]+:(.+)$/.exec(String(step?.id ?? ""));
    switch (event.legacyType || event.type) {
      case "step_started":
        if (!lane && typeof step?.description === "string") planStep = step.description;
        break;
      case "step_failed": {
        const call = lane && calls.get(lane[1]);
        if (call) {
          call.failed = true;
          // A tool_error for the same call, if there was one, came first.
          if (payload.toolFailureReason) call.error ??= firstLine(payload.toolFailureReason);
        }
        break;
      }
      case "tool_call": {
        // Some tools log their own call too, without an id.
        if (!payload.toolUseId) break;
        const call: DraftToolCall = { tool: String(payload.tool), input: payload.input };
        calls.set(payload.toolUseId, call);
        add(event, call);
        break;
      }
      case "tool_error": {
        if (!payload.toolUseId) break;
        const failure = { failed: true, error: firstLine(payload.error) };
        const call = calls.get(payload.toolUseId);
        if (call) Object.assign(call, failure);
        // Refused before it ran.
        else add(event, { tool: String(payload.tool), input: undefined, ...failure });
        break;
      }
    }
  }
  return parts.map(({ run: _run, ...part }) => part);
}
