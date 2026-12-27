import { getLanguage } from "../i18n";
import { translate } from "../i18n/catalog";

/**
 * The files open in the side panel, as tabs. One file shows at a time; the tabs let you go back
 * to the others without finding them in the conversation again.
 */

export type ArtifactTabKind =
  | "spreadsheet"
  | "document"
  | "presentation"
  | "webpage"
  | "security-findings";

export interface ArtifactTab {
  kind: ArtifactTabKind;
  path: string;
}

/** Opening more drops the least recently opened tab that isn't showing. */
export const MAX_ARTIFACT_TABS = 8;

/** Open a file: its tab if it has one, else a new tab at the end. */
export function addArtifactTab(
  tabs: readonly ArtifactTab[],
  tab: ArtifactTab,
  activePath?: string | null,
): ArtifactTab[] {
  if (tabs.some((existing) => existing.path === tab.path)) {
    return tabs.map((existing) => (existing.path === tab.path ? tab : existing));
  }
  const next = [...tabs, tab];
  while (next.length > MAX_ARTIFACT_TABS) {
    const dropAt = next.findIndex((entry) => entry.path !== activePath && entry !== tab);
    if (dropAt < 0) break;
    next.splice(dropAt, 1);
  }
  return next;
}

/** Close a tab; `neighbor` is the tab to show instead (the one to its right, else its left). */
export function removeArtifactTab(
  tabs: readonly ArtifactTab[],
  path: string,
): { tabs: ArtifactTab[]; neighbor: ArtifactTab | null } {
  const index = tabs.findIndex((tab) => tab.path === path);
  if (index < 0) return { tabs: [...tabs], neighbor: null };
  const next = tabs.filter((_, position) => position !== index);
  return { tabs: next, neighbor: next[index] ?? next[index - 1] ?? null };
}

function splitPath(filePath: string): string[] {
  return filePath.split(/[\\/]/).filter(Boolean);
}

/**
 * Use the shortest unambiguous suffix in tabs, the conversation and the Files panel.
 * Count only colliding suffixes on subsequent passes. File lists can be much larger
 * than the set of open tabs.
 */
export function artifactTabLabels<T extends { path: string }>(
  tabs: readonly T[],
): Map<string, string> {
  const labels = new Map<string, string>();
  let pending = Array.from(new Set(tabs.map((tab) => tab.path)), (path) => ({
    path,
    parts: splitPath(path),
  }));
  for (let depth = 1; pending.length; depth++) {
    const counts = new Map<string, number>();
    for (const { path, parts } of pending) {
      const label = parts.slice(-depth).join("/") || path;
      labels.set(path, label);
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    pending = pending.filter(
      ({ path, parts }) => parts.length > depth && (counts.get(labels.get(path)!) ?? 0) > 1,
    );
  }
  return labels;
}

/** Asks before leaving a file with unsaved changes; true when it's fine to leave. */
export function confirmLeaveArtifact(filePath: string, hasUnsavedChanges: boolean): boolean {
  if (!hasUnsavedChanges) return true;
  const name = splitPath(filePath).at(-1) || filePath;
  return window.confirm(translate(getLanguage(), "artifactViewer.confirmLeave", { name }));
}
