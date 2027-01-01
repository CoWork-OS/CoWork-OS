export const STUDIO_CHANNEL_DEFAULT_WIDTH = 340;
/** The message box and the names above it still fit. */
export const STUDIO_CHANNEL_MIN_WIDTH = 280;
export const STUDIO_CHANNEL_MAX_WIDTH = 720;
/** The tabs beside the channel always keep this much. */
export const STUDIO_TABS_MIN_WIDTH = 560;

const STORAGE_KEY = "cowork:studioChannelWidth";

type WidthStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type WidthStyle = Pick<CSSStyleDeclaration, "setProperty" | "removeProperty">;

/** `pageWidth` is the width the tabs and the channel share. */
export function getStudioChannelMaxWidth(pageWidth: number): number {
  return Math.max(
    STUDIO_CHANNEL_MIN_WIDTH,
    Math.min(STUDIO_CHANNEL_MAX_WIDTH, Math.round(pageWidth) - STUDIO_TABS_MIN_WIDTH),
  );
}

export function clampStudioChannelWidth(width: number, pageWidth: number): number {
  return Math.min(
    Math.max(Math.round(width), STUDIO_CHANNEL_MIN_WIDTH),
    getStudioChannelMaxWidth(pageWidth),
  );
}

/** The width the person chose, or null for the default one. */
export function readStudioChannelWidth(storage: WidthStorage): number | null {
  try {
    const width = Number(storage.getItem(STORAGE_KEY) || NaN);
    if (!Number.isFinite(width)) return null;
    return Math.min(
      Math.max(Math.round(width), STUDIO_CHANNEL_MIN_WIDTH),
      STUDIO_CHANNEL_MAX_WIDTH,
    );
  } catch {
    return null;
  }
}

export function saveStudioChannelWidth(storage: WidthStorage, width: number | null): void {
  try {
    if (width === null) storage.removeItem(STORAGE_KEY);
    else storage.setItem(STORAGE_KEY, String(width));
  } catch {
    // Storage can be unavailable; the width still applies until the page is left.
  }
}

/**
 * Sets the column of the channel without drawing the page again. The stylesheet keeps room for
 * the tabs, so a smaller window narrows the channel without losing the chosen width.
 */
export function applyStudioChannelWidth(style: WidthStyle, width: number | null): void {
  if (width === null) style.removeProperty("--fs-channel-width");
  else style.setProperty("--fs-channel-width", `${width}px`);
}
