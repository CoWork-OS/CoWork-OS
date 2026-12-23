import type { TaskEvent } from "../../../shared/types";
import { SESSION_FIND_PROMPT_KEY } from "../../utils/session-find";
import { getEffectiveTaskEventType } from "../../utils/task-event-compat";
import { normalizeInitialPromptText } from "./task-event-presentation";
import { getTaskFeedRowEvent, type TaskFeedRow } from "./task-feed-logic";

export interface TranscriptSearchJump {
  requestId: number;
  taskId: string;
  eventId: string;
  query: string;
  snippet?: string;
}

export function findTranscriptSearchEvent(events: TaskEvent[], jump: TranscriptSearchJump) {
  return events.find(
    (event) =>
      event.taskId === jump.taskId && (event.id === jump.eventId || event.eventId === jump.eventId),
  );
}

export function isTranscriptOpeningPrompt(event: TaskEvent, openingPrompt: string) {
  if (!openingPrompt || getEffectiveTaskEventType(event) !== "task_created") return false;
  const source = [event.payload?.prompt, event.payload?.message, event.payload?.text].find(
    (value): value is string => typeof value === "string" && Boolean(value.trim()),
  );
  return Boolean(
    source && normalizeInitialPromptText(source) === normalizeInitialPromptText(openingPrompt),
  );
}

/** During inspection, restore the selected event even if the ordinary feed folded or deduplicated it. */
export function projectTranscriptSearchRow(
  rows: TaskFeedRow[],
  event: TaskEvent | undefined,
  openingPrompt: string,
): { rows: TaskFeedRow[]; key: string | null } {
  if (!event) return { rows, key: null };
  if (isTranscriptOpeningPrompt(event, openingPrompt)) {
    return { rows, key: SESSION_FIND_PROMPT_KEY };
  }
  const existing = rows.find((row) => {
    const candidate = getTaskFeedRowEvent(row);
    return (
      candidate?.taskId === event.taskId &&
      (candidate.id === event.id || (Boolean(event.eventId) && candidate.eventId === event.eventId))
    );
  });
  if (existing) return { rows, key: existing.key };

  const key = `event:${event.id}`;
  const at = rows.findIndex(
    (row) => row.kind === "timeline" && row.item.timestamp > event.timestamp,
  );
  const position = at === -1 ? rows.length : at;
  const row: TaskFeedRow = {
    kind: "timeline",
    key,
    estimatedHeight: 120,
    timelineIndex: -1,
    item: { kind: "event", event, timestamp: event.timestamp },
    revision: `search:${event.id}`,
    visiblePerfEventId: event.id,
  };
  return { rows: [...rows.slice(0, position), row, ...rows.slice(position)], key };
}

/** Find the contiguous passage first, falling back to the prefix terms of a relaxed search. */
export function transcriptSearchPassages(text: string, query: string): Array<[number, number]> {
  const words = query.slice(0, 4000).trim().split(/\s+/u).filter(Boolean);
  if (!words.length) return [];
  const pattern = words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
  const phrase = new RegExp(pattern, "iu").exec(text);
  if (phrase) return [[phrase.index, phrase.index + phrase[0].length]];

  // Keep the original UTF-16 offsets for the DOM Range while comparing case and diacritics.
  const fold = (word: string) =>
    word
      .normalize("NFKD")
      .replace(/\p{M}+/gu, "")
      .toLowerCase();
  const word = /[\p{L}\p{M}\p{N}]+/gu;
  const terms = [
    ...new Set((query.slice(0, 4000).match(word) ?? []).map(fold).filter(Boolean)),
  ].slice(0, 12);
  const ranges: Array<[number, number]> = [];
  for (const token of text.matchAll(word)) {
    const value = fold(token[0]);
    if (terms.some((term) => value.startsWith(term))) {
      ranges.push([token.index, token.index + token[0].length]);
      if (ranges.length === 128) break;
    }
  }
  return ranges;
}
