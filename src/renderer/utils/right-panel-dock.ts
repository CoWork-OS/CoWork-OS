import type { RightPanelMode } from "../../shared/types";
import {
  RESIZABLE_DIVIDER_WIDTH,
  CONVERSATION_READING_WIDTH,
  WORKBENCH_READING_WIDTH,
} from "./resizable-sidebar-layout";

/** Docked card width; keep in step with `--right-panel-width` in styles/index.css. */
export const RIGHT_PANEL_WIDTH = 280;
/** How close the dragged card's right edge must come to the workspace edge to dock. */
export const RIGHT_PANEL_DOCK_THRESHOLD = 48;
/** How far right the card must travel inside that zone before the column opens. */
export const RIGHT_PANEL_DOCK_INTENT = 16;
/** How far left a docked panel's grip must travel before the panel lifts out. */
export const RIGHT_PANEL_UNDOCK_THRESHOLD = 32;
/** Space the docked card keeps on its right (matches its CSS margin). */
export const RIGHT_PANEL_DOCK_GAP = 12;

/** True once the card's right edge is near or past the workspace's right edge. */
export function isInDockZone(
  cardRight: number,
  containerRight: number,
  threshold = RIGHT_PANEL_DOCK_THRESHOLD,
): boolean {
  return cardRight >= containerRight - threshold;
}

/**
 * Whether the dock column is open during a drag. A floating panel opens under its title-bar
 * button, already inside the dock zone, so being there is not enough: the card must also head
 * for the edge. Once open, the column stays open until the card leaves the zone.
 */
export function getDockPreviewActive(input: {
  cardRight: number;
  /** The furthest left the card's right edge has been in this drag. */
  leftmostRight: number;
  containerRight: number;
  open: boolean;
}): boolean {
  if (!isInDockZone(input.cardRight, input.containerRight)) return false;
  return input.open || input.cardRight - input.leftmostRight >= RIGHT_PANEL_DOCK_INTENT;
}

/**
 * The furthest right a floating card may start without reaching over the in-app browser: over the
 * conversation, right beside the browser.
 */
export function getRestLimitBesideBrowser(cardWidth: number, browserLeft: number): number {
  return Math.max(RIGHT_PANEL_DOCK_GAP, browserLeft - RIGHT_PANEL_DOCK_GAP - cardWidth);
}

/** True once a docked panel has been dragged far enough to the left to float. */
export function shouldUndock(dragDx: number, threshold = RIGHT_PANEL_UNDOCK_THRESHOLD): boolean {
  return dragDx <= -threshold;
}

/** Width a docked panel takes from the row: the card plus its right margin. */
export function getDockedRightPanelReservedWidth(panelWidth: number): number {
  return Math.max(0, panelWidth) + RIGHT_PANEL_DOCK_GAP;
}

/** Keep room to read both the conversation and the file before adding a third column. */
export function canDockBesideWorkbench(containerWidth: number, panelWidth: number): boolean {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return false;
  return (
    containerWidth >=
    CONVERSATION_READING_WIDTH +
      RESIZABLE_DIVIDER_WIDTH +
      WORKBENCH_READING_WIDTH +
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
