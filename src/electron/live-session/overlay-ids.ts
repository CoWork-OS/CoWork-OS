/**
 * The macOS window numbers of the live session's own click-through overlays (the highlight
 * ring and the agent cursor). They never take mouse events, so the helper may treat them as
 * not covering the point the person's pointer clicks. Main-process memory only; the helper
 * still checks that CoWork owns each window before it looks through it.
 */
const ids = new Set<number>();

export const LiveOverlayWindows = {
  add(id: number): void {
    if (Number.isInteger(id) && id > 0) ids.add(id);
  },
  remove(id: number): void {
    ids.delete(id);
  },
  /** At most 8 ids; the overlays are two windows. */
  ids(): number[] {
    return [...ids].slice(0, 8);
  },
};

/** The CGWindowID in an Electron media source id ("window:<id>:0"), if any. */
export function windowNumberFromMediaSourceId(sourceId: unknown): number | undefined {
  if (typeof sourceId !== "string") return undefined;
  const match = /^window:(\d{1,10}):\d+$/.exec(sourceId);
  const id = match ? Number(match[1]) : NaN;
  return Number.isInteger(id) && id > 0 && id <= 2 ** 32 - 1 ? id : undefined;
}
