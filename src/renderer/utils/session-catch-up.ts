/**
 * "While you were away": when you open a session that got replies since you last looked at it,
 * a banner says how many and jumps to the first. When you last looked is kept per session in
 * this window's storage; a session never opened before shows no banner.
 */

const STORAGE_KEY = "cowork:session-last-seen:v1";
/** Sessions remembered; the ones seen longest ago are dropped past this. */
const MAX_SESSIONS = 500;

type LastSeenMap = Record<string, number>;

function readMap(storage: Pick<Storage, "getItem"> | undefined): LastSeenMap {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: LastSeenMap = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

function defaultStorage(): Storage | undefined {
  try {
    return typeof window !== "undefined" ? window.localStorage : undefined;
  } catch {
    return undefined;
  }
}

/** When this session was last on screen, or null when it never was (in this window). */
export function readSessionLastSeen(
  taskId: string,
  storage: Pick<Storage, "getItem"> | undefined = defaultStorage(),
): number | null {
  return readMap(storage)[taskId] ?? null;
}

/** Remember that this session was on screen at `at`. */
export function markSessionSeen(
  taskId: string,
  at: number,
  storage: Pick<Storage, "getItem" | "setItem"> | undefined = defaultStorage(),
): void {
  if (!storage) return;
  const map = readMap(storage);
  if ((map[taskId] ?? 0) >= at) return;
  map[taskId] = at;
  const entries = Object.entries(map);
  const kept =
    entries.length > MAX_SESSIONS
      ? Object.fromEntries(entries.sort((a, b) => b[1] - a[1]).slice(0, MAX_SESSIONS))
      : map;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(kept));
  } catch {
    // Storage full or blocked: no banner next time, nothing else changes.
  }
}

/** A reply in the feed: its row key and when it arrived. */
export interface CatchUpReply {
  key: string;
  at: number;
}

/**
 * The replies that arrived while you were away: after you last saw the session and before you
 * opened it now (replies arriving while you watch don't count).
 */
export function repliesWhileAway(
  replies: readonly CatchUpReply[],
  lastSeenAt: number | null,
  openedAt: number,
): { count: number; firstKey: string | null } {
  if (lastSeenAt === null) return { count: 0, firstKey: null };
  const missed = replies
    .filter((reply) => reply.at > lastSeenAt && reply.at <= openedAt)
    .sort((a, b) => a.at - b.at);
  return { count: missed.length, firstKey: missed[0]?.key ?? null };
}
