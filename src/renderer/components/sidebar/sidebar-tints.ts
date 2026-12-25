/**
 * Colours for the icon strip. Each project keeps one tint, in the strip and on its folder icon
 * in the open panel, so the same colour means the same project in both. The CSS for each tint
 * is in sidebar-rail.css (`.sidebar-tint-0` and up).
 */
export const SIDEBAR_TINT_COUNT = 8;

/** Tints in the order projects were added, so a new project never recolours an older one. */
export function getProjectTints(
  projects: readonly { id: string; createdAt: number }[],
): Map<string, number> {
  return new Map(
    [...projects]
      .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))
      .map((project, index) => [project.id, index % SIDEBAR_TINT_COUNT]),
  );
}

function hashTint(id: string): number {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) {
    hash = (hash * 31 + id.charCodeAt(index)) >>> 0;
  }
  return hash % SIDEBAR_TINT_COUNT;
}

/**
 * Tints for a list of sessions, newest first. A session's id picks its tint, moved on when one
 * of the two sessions below has it, so neighbours differ. Going from the oldest up, a new
 * session on top never recolours the ones under it.
 */
export function getSessionTints(ids: readonly string[]): number[] {
  const tints: number[] = [];
  for (let index = ids.length - 1; index >= 0; index -= 1) {
    let tint = hashTint(ids[index]);
    while (tint === tints[index + 1] || tint === tints[index + 2]) {
      tint = (tint + 1) % SIDEBAR_TINT_COUNT;
    }
    tints[index] = tint;
  }
  return tints;
}
