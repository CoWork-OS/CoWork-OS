import type { Task } from "../../../shared/types";

/**
 * The "Needs you" group at the top of the sidebar's session list: every session waiting on the
 * person (an approval, a question, a pause or a block) rises above Pinned on its own, and goes
 * back to its usual place once it stops waiting.
 */

export const NEEDS_YOU_GROUP_LABEL = "Needs you";

export interface NeedsYouSplit<T> {
  /** Sessions that need the person, oldest waiting first. */
  group: T[];
  /** Every other session, in the order given. */
  rest: T[];
}

/**
 * Split root sessions into the "Needs you" group and the rest. Each session lands in exactly one
 * of the two. The rest keep the order they came in, so a session that stops waiting drops back
 * into the place the normal sort gives it.
 *
 * The group is ordered by when each session started waiting, oldest first, so a session that
 * starts waiting joins at the bottom and the rows above it don't move while the person reads.
 * Ties (sessions first seen waiting together, as on launch) fall back to the creation time,
 * which never changes, and then the id.
 */
export function splitNeedsYouSessions<T extends { task: Task }>(
  nodes: readonly T[],
  options: {
    needsYou: (node: T) => boolean;
    /** When the session was first seen waiting; unknown sorts after known. */
    waitingSince: (taskId: string) => number | undefined;
  },
): NeedsYouSplit<T> {
  const group: T[] = [];
  const rest: T[] = [];
  const seen = new Set<string>();
  for (const node of nodes) {
    // A session listed twice (pinned and unpinned lists merged) is placed once.
    if (seen.has(node.task.id)) continue;
    seen.add(node.task.id);
    if (options.needsYou(node)) group.push(node);
    else rest.push(node);
  }
  group.sort((a, b) => {
    const aSince = options.waitingSince(a.task.id) ?? Number.POSITIVE_INFINITY;
    const bSince = options.waitingSince(b.task.id) ?? Number.POSITIVE_INFINITY;
    if (aSince !== bSince) return aSince < bSince ? -1 : 1;
    if (a.task.createdAt !== b.task.createdAt) return a.task.createdAt - b.task.createdAt;
    return a.task.id < b.task.id ? -1 : a.task.id > b.task.id ? 1 : 0;
  });
  return { group, rest };
}

/**
 * When each waiting session was first seen waiting. Sessions still waiting keep their time,
 * new ones get `now`, and sessions that stopped waiting are dropped, so waiting again later
 * counts as new. Returns the previous map unchanged when nothing changed, so callers can
 * compare by identity.
 */
export function trackWaitingSince(
  previous: ReadonlyMap<string, number>,
  waitingTaskIds: Iterable<string>,
  now: number,
): ReadonlyMap<string, number> {
  const next = new Map<string, number>();
  let changed = false;
  for (const id of waitingTaskIds) {
    if (next.has(id)) continue;
    const since = previous.get(id);
    if (since === undefined) changed = true;
    next.set(id, since ?? now);
  }
  if (!changed && next.size === previous.size) return previous;
  return next;
}
