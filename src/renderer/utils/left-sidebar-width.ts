/** Narrower than the automatic 240px, but the Home / Build / Bots tabs still fit. */
export const LEFT_SIDEBAR_MIN_WIDTH = 200;
export const LEFT_SIDEBAR_MAX_WIDTH = 520;
/** The sidebar never takes more of the window than this, so the main view stays usable. */
export const LEFT_SIDEBAR_MAX_WINDOW_SHARE = 0.4;

const STORAGE_KEY = "cowork:leftSidebarWidth";

type WidthStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type WidthStyle = Pick<CSSStyleDeclaration, "setProperty" | "removeProperty">;

export function getLeftSidebarMaxWidth(windowWidth: number): number {
  return Math.max(
    LEFT_SIDEBAR_MIN_WIDTH,
    Math.min(LEFT_SIDEBAR_MAX_WIDTH, Math.round(windowWidth * LEFT_SIDEBAR_MAX_WINDOW_SHARE)),
  );
}

export function clampLeftSidebarWidth(width: number, windowWidth: number): number {
  return Math.min(
    Math.max(Math.round(width), LEFT_SIDEBAR_MIN_WIDTH),
    getLeftSidebarMaxWidth(windowWidth),
  );
}

/** The width the person chose, or null while the sidebar sizes itself. */
export function readLeftSidebarWidth(storage: WidthStorage): number | null {
  try {
    const width = Number(storage.getItem(STORAGE_KEY) || NaN);
    if (!Number.isFinite(width)) return null;
    return Math.min(Math.max(Math.round(width), LEFT_SIDEBAR_MIN_WIDTH), LEFT_SIDEBAR_MAX_WIDTH);
  } catch {
    return null;
  }
}

export function saveLeftSidebarWidth(storage: WidthStorage, width: number | null): void {
  try {
    if (width === null) storage.removeItem(STORAGE_KEY);
    else storage.setItem(STORAGE_KEY, String(width));
  } catch {
    // Storage can be unavailable; the width still applies until the app closes.
  }
}

/**
 * The sidebar, the session header and the tab strip all size themselves from these variables,
 * so setting them on the root moves all three together without re-rendering the app. The window
 * share is left to CSS, so a smaller window narrows the sidebar without losing the chosen width.
 */
export function applyLeftSidebarWidth(style: WidthStyle, width: number | null): void {
  if (width === null) {
    style.removeProperty("--sidebar-width");
    style.removeProperty("--sidebar-width-min");
    style.removeProperty("--sidebar-width-max");
    return;
  }
  style.setProperty("--sidebar-width", `${width}px`);
  style.setProperty("--sidebar-width-min", `${LEFT_SIDEBAR_MIN_WIDTH}px`);
  style.setProperty(
    "--sidebar-width-max",
    `min(${LEFT_SIDEBAR_MAX_WIDTH}px, ${LEFT_SIDEBAR_MAX_WINDOW_SHARE * 100}vw)`,
  );
}
