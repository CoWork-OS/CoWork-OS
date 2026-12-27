import { translate } from "../i18n/catalog";
/**
 * Find in session (Cmd/Ctrl+F): matches are counted from the conversation's messages, not the
 * page, because the feed only keeps the rows near the viewport in the DOM. The page is then
 * scrolled to the matching row and its text highlighted with the CSS Custom Highlight API.
 */

import type { SupportedLanguage } from "../i18n";
import { conversationCopy } from "../i18n/conversation";

/** A message that can be searched: a feed row key (or the opening prompt's root) and its text. */
export interface SessionFindTarget {
  key: string;
  text: string;
}

/** One match: the target it is in and which occurrence inside that target it is. */
export interface SessionFindMatch {
  key: string;
  occurrence: number;
}

export const SESSION_FIND_MAX_MATCHES = 1000;
export const SESSION_FIND_EVENT = "cowork:session-find";
/** Highlight names; main-content.css styles them with ::highlight(). */
export const SESSION_FIND_HIGHLIGHT = "cowork-session-find";
export const SESSION_FIND_CURRENT_HIGHLIGHT = "cowork-session-find-current";
/** The opening prompt sits outside the feed rows; it carries this attribute instead. */
export const SESSION_FIND_PROMPT_KEY = "initial-prompt";

/** Opens the find bar of the session on screen (from the command menu, for one). */
export function requestSessionFind(): void {
  window.dispatchEvent(new CustomEvent(SESSION_FIND_EVENT));
}

/** Non-overlapping, case-insensitive occurrences of `query` in `text`. */
export function countOccurrences(text: string, query: string): number {
  const needle = query.toLocaleLowerCase();
  if (!needle) return 0;
  const haystack = text.toLocaleLowerCase();
  let count = 0;
  for (
    let at = haystack.indexOf(needle);
    at !== -1;
    at = haystack.indexOf(needle, at + needle.length)
  ) {
    count += 1;
  }
  return count;
}

/** Every occurrence across the targets, in order, up to {@link SESSION_FIND_MAX_MATCHES}. */
export function findSessionMatches(
  targets: readonly SessionFindTarget[],
  query: string,
): { matches: SessionFindMatch[]; capped: boolean } {
  const trimmed = query.trim();
  const matches: SessionFindMatch[] = [];
  if (!trimmed) return { matches, capped: false };
  for (const target of targets) {
    const count = countOccurrences(target.text, trimmed);
    for (let occurrence = 0; occurrence < count; occurrence += 1) {
      if (matches.length >= SESSION_FIND_MAX_MATCHES) return { matches, capped: true };
      matches.push({ key: target.key, occurrence });
    }
  }
  return { matches, capped: false };
}

/** The "3 of 17" label; empty while there is nothing to search for. */
export function formatSessionFindCount(
  query: string,
  matchCount: number,
  index: number,
  capped: boolean,
  language: SupportedLanguage = "en",
): string {
  if (!query.trim()) return "";
  const copy = conversationCopy[language].find;
  if (matchCount === 0) return translate(language, "conversation.find.noResults");
  return copy.countOf(index, matchCount, capped);
}

/** Index after moving one match forward or back, wrapping at either end. */
export function stepSessionFindIndex(index: number, matchCount: number, forward: boolean): number {
  if (matchCount === 0) return 0;
  return (index + (forward ? 1 : -1) + matchCount) % matchCount;
}

/** Controls and hidden text inside a message are not part of what the reader searches. */
const SKIPPED_ANCESTORS = "button, script, style, textarea, input, [aria-hidden='true']";

/**
 * Ranges for each case-insensitive occurrence of `query` inside `root`'s text. An occurrence
 * that spans two text nodes (part of it bold, say) is not found here; the row still scrolls
 * into view.
 */
export function collectTextRanges(root: Node, query: string): Range[] {
  const needle = query.trim().toLocaleLowerCase();
  const ranges: Range[] = [];
  if (!needle || typeof document === "undefined") return ranges;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue;
    if (!text || text.length < needle.length) continue;
    if (node.parentElement?.closest(SKIPPED_ANCESTORS)) continue;
    const haystack = text.toLocaleLowerCase();
    for (
      let at = haystack.indexOf(needle);
      at !== -1;
      at = haystack.indexOf(needle, at + needle.length)
    ) {
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + needle.length);
      ranges.push(range);
    }
  }
  return ranges;
}

type HighlightRegistry = Map<string, unknown>;
type HighlightConstructor = new (...ranges: Range[]) => unknown;

function getHighlightApi(): {
  registry: HighlightRegistry;
  Highlight: HighlightConstructor;
} | null {
  const css = (globalThis as { CSS?: { highlights?: HighlightRegistry } }).CSS;
  const Highlight = (globalThis as { Highlight?: HighlightConstructor }).Highlight;
  if (!css?.highlights || !Highlight) return null;
  return { registry: css.highlights, Highlight };
}

/** Clears both find highlights. */
export function clearSessionFindHighlights(): void {
  const api = getHighlightApi();
  api?.registry.delete(SESSION_FIND_HIGHLIGHT);
  api?.registry.delete(SESSION_FIND_CURRENT_HIGHLIGHT);
}

/**
 * Highlights the matches in the rendered rows of `container` whose key is in `keys`, and
 * returns the range of `current` when that row is rendered. Rows are the feed's
 * `[data-task-feed-row]` wrappers and the opening prompt's `[data-session-find-root]`.
 */
export function paintSessionFindHighlights(
  container: HTMLElement,
  keys: ReadonlySet<string>,
  query: string,
  current: SessionFindMatch | null,
): Range | null {
  const others: Range[] = [];
  let currentRange: Range | null = null;
  const roots = container.querySelectorAll<HTMLElement>(
    "[data-task-feed-row], [data-session-find-root]",
  );
  for (const root of roots) {
    const key = root.dataset.taskFeedRow ?? root.dataset.sessionFindRoot;
    if (!key || !keys.has(key)) continue;
    const ranges = collectTextRanges(root, query);
    if (current && current.key === key && ranges.length > 0) {
      const chosen = ranges[Math.min(current.occurrence, ranges.length - 1)];
      currentRange = chosen;
      others.push(...ranges.filter((range) => range !== chosen));
    } else {
      others.push(...ranges);
    }
  }
  const api = getHighlightApi();
  if (api) {
    api.registry.set(SESSION_FIND_HIGHLIGHT, new api.Highlight(...others));
    if (currentRange) {
      api.registry.set(SESSION_FIND_CURRENT_HIGHLIGHT, new api.Highlight(currentRange));
    } else {
      api.registry.delete(SESSION_FIND_CURRENT_HIGHLIGHT);
    }
  }
  return currentRange;
}

/** Cmd+F on macOS, Ctrl+F elsewhere, with no other modifier. */
export function isSessionFindShortcut(event: KeyboardEvent, isMac: boolean): boolean {
  if (event.key.toLowerCase() !== "f" || event.shiftKey || event.altKey) return false;
  return isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}
