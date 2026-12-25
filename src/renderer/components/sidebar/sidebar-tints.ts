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

/** A session's tint comes from its id: it stays the same for as long as the session exists. */
export function getSessionTint(id: string): number {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) {
    hash = (hash * 31 + id.charCodeAt(index)) >>> 0;
  }
  return hash % SIDEBAR_TINT_COUNT;
}

/** The first letters of the first two words, in any script; "·" for a name without letters. */
export function getSidebarInitials(name: string): string {
  const words = name.split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
  const letters = words.slice(0, 2).map((word) => [...word][0].toLocaleUpperCase());
  return letters.join("") || "·";
}
