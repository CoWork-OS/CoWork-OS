import type { RightPanelMode } from "../../shared/types";
import {
  RESIZABLE_DIVIDER_WIDTH,
  RESIZABLE_MAIN_MIN_WIDTH,
  RESIZABLE_SIDEBAR_MIN_WIDTH,
} from "./resizable-sidebar-layout";

/** Docked card width; keep in step with `--right-panel-width` in styles/index.css. */
export const RIGHT_PANEL_WIDTH = 280;
/** How close the dragged card's right edge must come to the workspace edge to dock. */
export const RIGHT_PANEL_DOCK_THRESHOLD = 48;
/** How far left a docked panel's grip must travel before the panel lifts out. */
export const RIGHT_PANEL_UNDOCK_THRESHOLD = 32;
/** Space the docked card keeps on its right (matches its CSS margin). */
export const RIGHT_PANEL_DOCK_GAP = 12;

/** True once the card's right edge is near or past the workspace's right edge. */
export function getDockPreviewActive(
  cardRect: Pick<DOMRect, "right">,
  containerRect: Pick<DOMRect, "right">,
  threshold = RIGHT_PANEL_DOCK_THRESHOLD,
): boolean {
  return cardRect.right >= containerRect.right - threshold;
}

/** True once a docked panel has been dragged far enough to the left to float. */
export function shouldUndock(dragDx: number, threshold = RIGHT_PANEL_UNDOCK_THRESHOLD): boolean {
  return dragDx <= -threshold;
}

/** Width a docked panel takes from the row: the card plus its right margin. */
export function getDockedRightPanelReservedWidth(panelWidth: number): number {
  return Math.max(0, panelWidth) + RIGHT_PANEL_DOCK_GAP;
}

/** Whether chat, a workbench sidebar and the docked panel all fit at their minimum widths. */
export function canDockBesideWorkbench(containerWidth: number, panelWidth: number): boolean {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return false;
  return (
    containerWidth >=
    RESIZABLE_MAIN_MIN_WIDTH +
      RESIZABLE_DIVIDER_WIDTH +
      RESIZABLE_SIDEBAR_MIN_WIDTH +
      getDockedRightPanelReservedWidth(panelWidth)
  );
}

/**
 * Where an open task panel is drawn right now. A floating panel always floats. A docked panel
 * keeps its column; next to an open file it needs room for three columns, and without it it
 * floats for the moment. The saved mode is never changed here.
 */
export function resolveRightPanelPlacement(input: {
  savedMode: RightPanelMode;
  workbenchOpen: boolean;
  containerWidth: number;
  panelWidth: number;
}): RightPanelMode {
  if (input.savedMode === "floating") return "floating";
  if (!input.workbenchOpen) return "docked";
  return canDockBesideWorkbench(input.containerWidth, input.panelWidth) ? "docked" : "floating";
}

/** True when a docked panel has no room beside an open file and can only float. */
export function isDockedPanelCrowdedOut(input: {
  savedMode: RightPanelMode;
  workbenchOpen: boolean;
  containerWidth: number;
  panelWidth: number;
}): boolean {
  return input.savedMode === "docked" && resolveRightPanelPlacement(input) === "floating";
}
