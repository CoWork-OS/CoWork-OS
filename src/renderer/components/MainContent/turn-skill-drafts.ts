import type { SkillDraftEventPayload } from "../../../shared/skill-drafts";
import type { TaskEvent } from "../../../shared/types";
import { getEffectiveTaskEventType } from "../../utils/task-event-compat";

/** A skill draft and the part of the event stream, [startIndex, endIndex], it is shown under. */
export interface TurnSkillDraft {
  draftId: string;
  startIndex: number;
  endIndex: number;
}

/** What a `skill_draft_created` / `skill_draft_updated` event says, or null for other events. */
export function getSkillDraftNotice(event: TaskEvent): SkillDraftEventPayload | null {
  const type = getEffectiveTaskEventType(event);
  if (type !== "skill_draft_created" && type !== "skill_draft_updated") return null;
  const payload = event.payload as Partial<SkillDraftEventPayload> | null | undefined;
  return typeof payload?.draftId === "string" && payload.draftId
    ? {
        draftId: payload.draftId,
        ...(typeof payload.turnEndedAt === "number" ? { turnEndedAt: payload.turnEndedAt } : {}),
      }
    : null;
}

/** Changes whenever a draft of the task was offered, saved or declined. Empty without drafts. */
export function skillDraftRevision(events: TaskEvent[]): string {
  let count = 0;
  let last = "";
  for (const event of events) {
    if (!getSkillDraftNotice(event)) continue;
    count += 1;
    last = event.id;
  }
  return count > 0 ? `${count}:${last}` : "";
}

/**
 * Where each draft in `shown` belongs: under the turn it is about, also when it was ready only
 * after the person had sent the next message. The turn still running shows none, so the card
 * never jumps while the agent keeps working.
 */
export function placeSkillDrafts(
  events: TaskEvent[],
  options: { isTaskWorking: boolean; shown: ReadonlySet<string> },
): TurnSkillDraft[] {
  if (options.shown.size === 0) return [];
  // A user message opens a turn; the task prompt opens the first.
  const turnStarts = [0];
  events.forEach((event, index) => {
    if (index > 0 && getEffectiveTaskEventType(event) === "user_message") turnStarts.push(index);
  });
  const placed = new Map<string, TurnSkillDraft>();
  events.forEach((event, eventIndex) => {
    if (getEffectiveTaskEventType(event) !== "skill_draft_created") return;
    const notice = getSkillDraftNotice(event);
    if (!notice || !options.shown.has(notice.draftId) || placed.has(notice.draftId)) return;
    const { turnEndedAt } = notice;
    let turn = 0;
    turnStarts.forEach((start, index) => {
      if (index === 0 || start > eventIndex) return;
      if (turnEndedAt === undefined || events[start].timestamp <= turnEndedAt) turn = index;
    });
    const isLastTurn = turn === turnStarts.length - 1;
    if (isLastTurn && options.isTaskWorking) return;
    placed.set(notice.draftId, {
      draftId: notice.draftId,
      startIndex: turnStarts[turn],
      endIndex: isLastTurn ? events.length - 1 : turnStarts[turn + 1] - 1,
    });
  });
  return [...placed.values()];
}

/**
 * For each group, the last timeline item that has one of its events. The group's card goes
 * after that item. Returned by item: which groups follow it.
 */
export function groupsByLastTimelineItem(
  groups: ReadonlyArray<{ startIndex: number; endIndex: number }>,
  events: TaskEvent[],
  itemEvents: ReadonlyArray<ReadonlyArray<TaskEvent | null | undefined>>,
): Map<number, number[]> {
  const byItem = new Map<number, number[]>();
  if (groups.length === 0) return byItem;
  const indexByEventId = new Map(events.map((event, index) => [event.id, index]));
  const lastItem = groups.map(() => -1);
  itemEvents.forEach((itemsEvents, item) => {
    for (const event of itemsEvents) {
      const index = event?.id ? indexByEventId.get(event.id) : undefined;
      if (index === undefined) continue;
      groups.forEach((group, groupIndex) => {
        if (index >= group.startIndex && index <= group.endIndex) lastItem[groupIndex] = item;
      });
    }
  });
  lastItem.forEach((item, groupIndex) => {
    if (item < 0) return;
    byItem.set(item, [...(byItem.get(item) ?? []), groupIndex]);
  });
  return byItem;
}
