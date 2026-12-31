/**
 * Linux stamps file times from the kernel's coarse clock, which only advances on
 * a timer tick (1-10 ms) and falls further behind while the timekeeping CPU is
 * busy. A file written right after a Date.now() reading can therefore carry an
 * earlier mtime than that reading. macOS stamps the exact time.
 *
 * The allowance stays far below the time between two turns, so a file left by
 * an earlier turn still never counts as written by the current one.
 *
 * Some drives (HFS+, many network shares) keep whole seconds only. A stamp on a
 * whole second therefore stands for any moment in that second.
 */
export const FILE_MTIME_SKEW_MS = 50;

/** Whether a file with this mtime can have been written at or after `sinceMs`, a Date.now() reading. */
export function modifiedSince(mtimeMs: number | undefined, sinceMs: number): boolean {
  if (typeof mtimeMs !== "number") return false;
  const resolution = mtimeMs % 1000 === 0 ? 1000 : 0;
  return mtimeMs + resolution + FILE_MTIME_SKEW_MS >= sinceMs;
}
