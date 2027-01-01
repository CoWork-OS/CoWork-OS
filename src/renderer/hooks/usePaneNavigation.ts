import { useEffect, useRef, useSyncExternalStore } from "react";
import type { LibraryKind } from "../../shared/library-kinds";
import type { FileHubSource, UnifiedFile } from "../../shared/file-hub";
import type { SessionTabsStore } from "./useSessionTabs";
import { NAVIGATION_HISTORY_LIMIT } from "../utils/navigation-history";

type ComposerPosition = { revision: number; length: number; anchor: number; focus: number };
export type FileDisclosure = { open: boolean; all: boolean };
export interface LibraryPosition {
  workspaceId?: string;
  source: FileHubSource;
  /** Lists only what this project's sessions made; every project without it. */
  project?: { id: string; name: string };
  query: string;
  kind?: LibraryKind;
  recent: boolean;
  folders: UnifiedFile[];
  output?: { id: string; control: string; index: number };
}
/** Window only. Never copy a draft, preview content or search terms to persisted tab history. */
export interface PaneNavigation {
  id: string;
  positions: Map<string, ComposerPosition>;
  files: Map<string, FileDisclosure>;
  library?: LibraryPosition;
}

export function rememberPosition(pane: PaneNavigation, taskId: string, position: ComposerPosition) {
  rememberPaneValue(pane.positions, taskId, position);
}

export function rememberPaneValue<T>(values: Map<string, T>, taskId: string, value: T) {
  values.delete(taskId);
  values.set(taskId, value);
  if (values.size > NAVIGATION_HISTORY_LIMIT) {
    const oldest = values.keys().next().value;
    if (oldest !== undefined) values.delete(oldest);
  }
}

export function libraryPosition(pane: PaneNavigation | undefined, workspaceId?: string) {
  const saved = pane?.library;
  if (!saved) return;
  if (saved.workspaceId === workspaceId) return saved;
  // Created files don't depend on the open workspace: one may lead to a session in another.
  if (saved.source === "artifacts" && !saved.recent) return { ...saved, folders: [] };
}

export function usePaneNavigation(tabs: SessionTabsStore): PaneNavigation {
  const panes = useRef(new Map<string, PaneNavigation>()).current;
  const id = useSyncExternalStore(tabs.subscribe, () => tabs.getState().activeId);
  useEffect(
    () =>
      tabs.subscribe(() => {
        const open = new Set(tabs.getState().tabs.map((tab) => tab.id));
        for (const key of panes.keys()) if (!open.has(key)) panes.delete(key);
      }),
    [panes, tabs],
  );
  const existing = panes.get(id);
  if (existing) return existing;
  const pane: PaneNavigation = { id, positions: new Map(), files: new Map() };
  panes.set(id, pane);
  return pane;
}

export function navigationModalOpen() {
  return Array.from(
    document.querySelectorAll('dialog[open], [aria-modal="true"], .modal-overlay, [role="menu"]'),
  ).some((node) => node.getClientRects().length > 0);
}

/** Async content should never take focus from a dialog, an editor or a new selection. */
export function mayRestoreFocus() {
  const active = document.activeElement;
  return (
    !navigationModalOpen() &&
    (!active ||
      active === document.body ||
      active.matches(
        '.title-bar-history-btn, nav[aria-label="Main"] button, .cli-task-select-btn, .session-tab',
      ))
  );
}
