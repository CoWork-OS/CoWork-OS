import { describe, expect, it } from "vitest";
import type { EventType, Task, TaskEvent } from "../../../../shared/types";
import { getEffectiveTaskEventType } from "../../../utils/task-event-compat";
import { deriveSharedTaskEventUiState } from "../../../utils/task-event-derived";
import { applyTurnDisclosures, type TaskFeedRow } from "../task-feed-logic";
import {
  findInitialPromptEventId,
  getAssistantOrCompletionText,
  shouldSuppressInitialPromptUserEvent,
} from "../task-event-presentation";

const CREATED_AT = 1_000_000;
const PROMPT = "Show the ticket board";
const BOARD = "Three tickets are open. The oldest is the badge printer.";
const FIRST_TO_CLOSE = "Start with the second projector, because room B can't open without it.";

/** The events the app stores for a session in which each question is asked after the last answer. */
function storedEvents(turns: Array<[question: string, answer: string]>): TaskEvent[] {
  return turns.flatMap(([question, answer], turn) => {
    const store = (offset: number, type: string, payload: Record<string, unknown>): TaskEvent => ({
      id: `${turn + 1}-${type}`,
      taskId: "task-1",
      timestamp: CREATED_AT + turn * 1_500 + offset,
      type: (type === "task_completed"
        ? "timeline_step_finished"
        : "timeline_step_updated") as EventType,
      payload: { ...payload, legacyType: type },
      schemaVersion: 2,
    });
    const sentToSession = { deliveryMode: "follow_up", messageId: `message-${turn + 1}` };
    return [
      store(30, "user_message", { message: question, ...(turn > 0 ? sentToSession : {}) }),
      store(300, "assistant_message", { message: answer }),
      store(400, "task_completed", { message: "Completed", resultSummary: answer }),
    ];
  });
}

/** What the conversation shows, top to bottom, with every finished turn folded. */
function shownMessages(events: TaskEvent[]): string[] {
  const { baseTimelineItems } = deriveSharedTaskEventUiState({
    rawEvents: events,
    task: { id: "task-1", status: "completed", prompt: PROMPT } as Task,
    workspace: null,
    verboseSteps: false,
    projectionMode: "live",
  });
  const initialPromptEventId = findInitialPromptEventId(events, PROMPT);
  const rows = baseTimelineItems.flatMap((item, timelineIndex): TaskFeedRow[] => {
    if (item.kind !== "event") return [];
    const hidden = shouldSuppressInitialPromptUserEvent({
      event: item.event,
      initialPromptEventId,
      trimmedPrompt: PROMPT,
      taskCreatedAt: CREATED_AT,
    });
    const key = `event:${item.event.id}`;
    const row = { key, estimatedHeight: 40, revision: key, visiblePerfEventId: null };
    return hidden ? [] : [{ ...row, kind: "timeline", timelineIndex, item }];
  });
  const projected = applyTurnDisclosures(rows, {
    isTaskWorking: false,
    taskStartedAt: CREATED_AT,
    isTurnExpanded: () => false,
  });
  const messages = projected.rows.flatMap((row) => {
    if (row.kind !== "timeline" || row.item.kind !== "event") return [];
    const event = row.item.event as TaskEvent;
    return getEffectiveTaskEventType(event) === "user_message"
      ? [String(event.payload?.message)]
      : [getAssistantOrCompletionText(event)];
  });
  // The opening message shows as the session's prompt, above these rows.
  return [PROMPT, ...messages];
}

describe("a session with several questions", () => {
  it("shows a follow-up that starts with the opening prompt and an answer given before", () => {
    const turns: Array<[string, string]> = [
      [PROMPT, BOARD],
      ["Which ticket should we close first?", FIRST_TO_CLOSE],
      ["Show the ticket board twice", BOARD],
    ];
    expect(shownMessages(storedEvents(turns))).toEqual(turns.flat());
  });

  it("shows a follow-up that starts with the opening prompt and gets a new answer", () => {
    const turns: Array<[string, string]> = [
      [PROMPT, BOARD],
      ["Which ticket should we close first?", FIRST_TO_CLOSE],
      ["Show the ticket board twice", "Here it is again, two times."],
    ];
    expect(shownMessages(storedEvents(turns))).toEqual(turns.flat());
  });

  it("shows the opening question again when the person repeats it", () => {
    const turns: Array<[string, string]> = [
      [PROMPT, BOARD],
      [PROMPT, BOARD],
    ];
    expect(shownMessages(storedEvents(turns))).toEqual(turns.flat());
  });
});
