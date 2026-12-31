/** The parts of a conversation snapshot a window reads, besides its plain numbers and flags. */
const WINDOW_SNAPSHOT_FIELDS = new Set(["checklist", "usageTotals", "compaction"]);
const MAX_WINDOW_SNAPSHOT_TEXT = 1_000;

function isSmallValue(value: unknown): boolean {
  if (typeof value === "string") return value.length <= MAX_WINDOW_SNAPSHOT_TEXT;
  return value === null || typeof value === "number" || typeof value === "boolean";
}

/**
 * The event as an open window gets it. A conversation snapshot holds the whole conversation and
 * the system prompt so that the main process can restore the session. A window never reads those,
 * and it keeps every event of an open session, so it would keep one full copy per turn. The
 * database, which removes old snapshots, still has the complete event.
 */
export function toWindowTaskEvent<T extends { payload?: unknown }>(
  event: T,
  effectiveType: string,
): T {
  if (effectiveType !== "conversation_snapshot") return event;
  const { payload } = event;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return event;
  return {
    ...event,
    payload: Object.fromEntries(
      Object.entries(payload).filter(
        ([field, value]) => WINDOW_SNAPSHOT_FIELDS.has(field) || isSmallValue(value),
      ),
    ),
  };
}
