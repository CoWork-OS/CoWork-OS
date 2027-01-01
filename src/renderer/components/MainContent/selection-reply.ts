import type { QuotedAssistantMessage } from "../../../shared/types";

/** Elements whose text can be selected and replied to; carries the quote's source event. */
export const REPLY_SOURCE_SELECTOR = "[data-reply-source]";
const MAX_QUOTE_CHARS = 2000;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Some desktop hosts leave the caret of a read-only field fixed on arrow keys. */
export function movePassageCaret(
  field: Pick<
    HTMLTextAreaElement,
    "value" | "selectionStart" | "selectionEnd" | "selectionDirection"
  >,
  key: "ArrowLeft" | "ArrowRight",
  extend: boolean,
) {
  const { value, selectionStart: start, selectionEnd: end, selectionDirection } = field;
  const right = key === "ArrowRight";
  const backward = selectionDirection === "backward";
  const anchor = backward ? end : start;
  const caret = backward ? start : end;
  const segment = graphemes.segment(value).containing(right ? caret : caret - 1);
  const next =
    !extend && start !== end
      ? right
        ? end
        : start
      : segment
        ? segment.index + (right ? segment.segment.length : 0)
        : caret;
  return {
    start: extend ? Math.min(anchor, next) : next,
    end: extend ? Math.max(anchor, next) : next,
    backward: extend && next < anchor,
  };
}

/**
 * Returns the reply source shared by both ends of the current selection, or null when the
 * selection is empty or spans more than one message.
 */
export function getSelectionReplySource(
  selection: Selection | null,
  container: HTMLElement,
): { range: Range; text: string; source: HTMLElement } | null {
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const text = selection.toString().replace(/\s+\n/g, "\n").trim();
  if (!text) return null;
  const range = selection.getRangeAt(0).cloneRange();
  const elementOf = (node: Node | null): Element | null =>
    node?.nodeType === 1 ? (node as Element) : (node?.parentElement ?? null);
  const startSource = elementOf(range.startContainer)?.closest<HTMLElement>(REPLY_SOURCE_SELECTOR);
  if (!startSource || !container.contains(startSource)) return null;
  const endSource = elementOf(range.endContainer)?.closest<HTMLElement>(REPLY_SOURCE_SELECTOR);
  if (startSource !== endSource) {
    // A triple click on the last paragraph ends before the first letter of what comes next.
    if (range.endOffset !== 0) return null;
    range.setEnd(startSource, startSource.childNodes.length);
    const letters = (words: string) => words.replace(/\s+/g, "");
    if (letters(range.toString()) !== letters(text)) return null;
  }
  return { range, text, source: startSource };
}

export function createSelectionQuote(text: string, source: HTMLElement): QuotedAssistantMessage {
  const truncated = text.length > MAX_QUOTE_CHARS;
  const eventId = source.dataset.replyEventId;
  const taskId = source.dataset.replyTaskId;
  return {
    ...(eventId ? { eventId } : {}),
    ...(taskId ? { taskId } : {}),
    message: truncated ? `${text.slice(0, MAX_QUOTE_CHARS - 1).trimEnd()}…` : text,
    ...(truncated ? { truncated: true } : {}),
  };
}
