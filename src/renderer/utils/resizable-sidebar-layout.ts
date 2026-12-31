export const RESIZABLE_SIDEBAR_MIN_WIDTH = 420;
export const RESIZABLE_MAIN_MIN_WIDTH = 390;
export const RESIZABLE_DIVIDER_WIDTH = 8;
/** Enough space to read a table beside the conversation before adding a third column. */
export const WORKBENCH_READING_WIDTH = 580;
export const CONVERSATION_READING_WIDTH = 460;

/**
 * How much of the two-column width is left for the conversation and the sidebar when a docked
 * task panel takes `reservedRightWidth`. A divider position is saved as a two-column width, so
 * the panel takes its room from both columns instead of from the conversation alone.
 */
function getColumnScale(containerWidth: number, reservedRightWidth: number): number {
  const twoColumns = containerWidth - RESIZABLE_DIVIDER_WIDTH;
  const remaining = twoColumns - Math.max(0, reservedRightWidth);
  return twoColumns > 0 && remaining > 0 ? remaining / twoColumns : 1;
}

/** The preference to save for a sidebar that is shown `width` wide right now. */
export function toPreferredSidebarWidth(
  width: number,
  containerWidth: number,
  reservedRightWidth: number,
): number {
  return width / getColumnScale(containerWidth, reservedRightWidth);
}

/** Automatic layout is temporary. Only a deliberate divider adjustment sets a preference. */
export function getWorkbenchSidebarWidth(
  containerWidth: number,
  reservedRightWidth: number,
  preferredWidth: number | null,
  mode: "balanced" | "calm" | "browser" | "side-chat",
): number {
  const available = containerWidth - reservedRightWidth - RESIZABLE_DIVIDER_WIDTH;
  const automatic =
    mode === "calm"
      ? available - 400
      : mode === "browser"
        ? available - CONVERSATION_READING_WIDTH
        : mode === "side-chat"
          ? Math.min(600, Math.round(available * 0.3))
          : Math.min(800, Math.round(available * 0.56));
  return clampResizableSidebarWidth(
    preferredWidth === null
      ? automatic
      : Math.round(preferredWidth * getColumnScale(containerWidth, reservedRightWidth)),
    containerWidth,
    reservedRightWidth,
  );
}

export interface ResizableSidebarWidthConstraints {
  minWidth: number;
  maxWidth: number;
}

/**
 * `reservedRightWidth` is room taken by a column to the sidebar's right (the docked task
 * panel), so the sidebar can never push it or the chat below their minimums. Where the two
 * minimums don't fit, both columns shrink in the same proportion. Keep in step with
 * `.spreadsheet-resizable-sidebar` in styles/index.css.
 */
export function getResizableSidebarWidthConstraints(
  containerWidth: number,
  reservedRightWidth = 0,
): ResizableSidebarWidthConstraints {
  const reserved = Number.isFinite(reservedRightWidth) ? Math.max(0, reservedRightWidth) : 0;
  const availableWidth = Number.isFinite(containerWidth)
    ? Math.max(0, containerWidth - reserved)
    : 0;
  const columns = Math.max(0, availableWidth - RESIZABLE_DIVIDER_WIDTH);
  const mainShare =
    RESIZABLE_MAIN_MIN_WIDTH / (RESIZABLE_MAIN_MIN_WIDTH + RESIZABLE_SIDEBAR_MIN_WIDTH);
  const maxWidth = columns - Math.min(RESIZABLE_MAIN_MIN_WIDTH, Math.round(columns * mainShare));

  return {
    minWidth: Math.min(RESIZABLE_SIDEBAR_MIN_WIDTH, maxWidth),
    maxWidth,
  };
}

export function clampResizableSidebarWidth(
  width: number,
  containerWidth: number,
  reservedRightWidth = 0,
): number {
  const { minWidth, maxWidth } = getResizableSidebarWidthConstraints(
    containerWidth,
    reservedRightWidth,
  );
  const requestedWidth = Number.isFinite(width) ? width : minWidth;
  return Math.min(Math.max(requestedWidth, minWidth), maxWidth);
}

/** False where both columns are at or below their minimums, so the divider cannot move. */
export function canResizeSidebar(containerWidth: number, reservedRightWidth = 0): boolean {
  const { minWidth, maxWidth } = getResizableSidebarWidthConstraints(
    containerWidth,
    reservedRightWidth,
  );
  return maxWidth > minWidth;
}
