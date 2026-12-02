export const RESIZABLE_SIDEBAR_MIN_WIDTH = 420;
export const RESIZABLE_MAIN_MIN_WIDTH = 390;
export const RESIZABLE_DIVIDER_WIDTH = 8;

export interface ResizableSidebarWidthConstraints {
  minWidth: number;
  maxWidth: number;
}

/**
 * `reservedRightWidth` is room taken by a column to the sidebar's right (the docked task
 * panel), so the sidebar can never push it or the chat below their minimums.
 */
export function getResizableSidebarWidthConstraints(
  containerWidth: number,
  reservedRightWidth = 0,
): ResizableSidebarWidthConstraints {
  const reserved = Number.isFinite(reservedRightWidth) ? Math.max(0, reservedRightWidth) : 0;
  const availableWidth = Number.isFinite(containerWidth)
    ? Math.max(0, containerWidth - reserved)
    : 0;
  const maxWidth = Math.max(0, availableWidth - RESIZABLE_MAIN_MIN_WIDTH - RESIZABLE_DIVIDER_WIDTH);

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
