/**
 * Bookmarks on turns of a long session: the messages you marked, to jump back to from the
 * session's "…" menu. Kept in this window's storage, like when you last saw each session.
 */

export interface TurnBookmark {
  /** The id of the user message that opens the turn. */
  eventId: string;
  /** The message's first words. */
  label: string;
  at: number;
}

const STORAGE_KEY = "cowork:turn-bookmarks:v1";
export const TURN_BOOKMARKS_CHANGED_EVENT = "cowork:turn-bookmarks-changed";
export const JUMP_TO_TURN_EVENT = "cowork:jump-to-turn";
/** The id a bookmark on a session's first message uses (that message isn't an event). */
export const INITIAL_PROMPT_TURN_ID = "initial-prompt";
const MAX_PER_SESSION = 50;
const MAX_SESSIONS = 300;
const MAX_LABEL_CHARS = 80;

type BookmarkStorage = Pick<Storage, "getItem" | "setItem">;

function storageOrNull(storage?: BookmarkStorage): BookmarkStorage | null {
  if (storage) return storage;
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function readAll(storage?: BookmarkStorage): Record<string, TurnBookmark[]> {
  const store = storageOrNull(storage);
  if (!store) return {};
  try {
    const parsed = JSON.parse(store.getItem(STORAGE_KEY) || "{}") as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, TurnBookmark[]> = {};
    for (const [taskId, list] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(list)) continue;
      const items = list.filter(
        (item): item is TurnBookmark =>
          !!item &&
          typeof item === "object" &&
          typeof (item as TurnBookmark).eventId === "string" &&
          typeof (item as TurnBookmark).label === "string" &&
          typeof (item as TurnBookmark).at === "number",
      );
      if (items.length) out[taskId] = items.slice(0, MAX_PER_SESSION);
    }
    return out;
  } catch {
    return {};
  }
}

function writeAll(all: Record<string, TurnBookmark[]>, storage?: BookmarkStorage): void {
  const store = storageOrNull(storage);
  if (!store) return;
  const entries = Object.entries(all)
    .filter(([, list]) => list.length > 0)
    .sort((a, b) => Math.max(...b[1].map((x) => x.at)) - Math.max(...a[1].map((x) => x.at)))
    .slice(0, MAX_SESSIONS);
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // A convenience: storage that is full or off just doesn't keep bookmarks.
  }
}

/** A short label from a message: its first line, trimmed. */
export function bookmarkLabel(message: string): string {
  const line =
    message
      .split(/\r?\n/)
      .map((part) => part.trim())
      .find(Boolean) ?? "";
  const clean = line.replace(/\p{Cc}|\p{Cf}/gu, " ").replace(/\s+/g, " ");
  return clean.length > MAX_LABEL_CHARS
    ? `${clean.slice(0, MAX_LABEL_CHARS - 1)}…`
    : clean || "Message";
}

/** The session's bookmarks, in the order the turns happened (by when they were bookmarked). */
export function readTurnBookmarks(taskId: string, storage?: BookmarkStorage): TurnBookmark[] {
  return readAll(storage)[taskId] ?? [];
}

/** Adds or removes a bookmark; returns whether the turn is bookmarked now. */
export function toggleTurnBookmark(
  taskId: string,
  eventId: string,
  message: string,
  now = Date.now(),
  storage?: BookmarkStorage,
): boolean {
  const all = readAll(storage);
  const list = all[taskId] ?? [];
  const exists = list.some((item) => item.eventId === eventId);
  all[taskId] = exists
    ? list.filter((item) => item.eventId !== eventId)
    : [...list, { eventId, label: bookmarkLabel(message), at: now }].slice(-MAX_PER_SESSION);
  writeAll(all, storage);
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new CustomEvent(TURN_BOOKMARKS_CHANGED_EVENT, { detail: { taskId } }));
    } catch {
      // No window events (tests).
    }
  }
  return !exists;
}

/** Asks the open conversation to scroll to a bookmarked turn. */
export function requestJumpToTurn(taskId: string, eventId: string): void {
  window.dispatchEvent(new CustomEvent(JUMP_TO_TURN_EVENT, { detail: { taskId, eventId } }));
}
