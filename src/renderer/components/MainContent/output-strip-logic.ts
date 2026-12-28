/**
 * Tile model for the transcript's thumbnail strip: when a turn produces several images or
 * videos, they draw as one wrapping row of small labelled tiles instead of a stack of
 * full-size previews. Pure functions only, so the layout numbers stay testable.
 */

/** Tiles a folded strip shows; a "+N earlier" tile for the rest takes one slot. */
export const OUTPUT_STRIP_COLLAPSED_LIMIT = 8;

/** Keep in sync with `.output-strip-*` sizes in output-thumbnail-strip.css. */
export const OUTPUT_STRIP_TILE_WIDTH = 120;
export const OUTPUT_STRIP_THUMB_HEIGHT = 90;
export const OUTPUT_STRIP_LABEL_HEIGHT = 18;
export const OUTPUT_STRIP_LABEL_GAP = 6;
export const OUTPUT_STRIP_COLUMN_GAP = 10;
export const OUTPUT_STRIP_ROW_GAP = 12;
export const OUTPUT_STRIP_TILE_HEIGHT =
  OUTPUT_STRIP_THUMB_HEIGHT + OUTPUT_STRIP_LABEL_GAP + OUTPUT_STRIP_LABEL_HEIGHT;

/** Pictures the agent looked at keep their shape: one height, as wide as each needs. */
export const PICTURE_ROW_HEIGHT = 140;
const PICTURE_ROW_ASSUMED_PER_LINE = 3;

/**
 * Typical transcript column width, used when the real width is not known yet (measured at
 * 780 px in a 1440 px window in both the standard and Calm themes; six tiles per line).
 */
export const OUTPUT_STRIP_ASSUMED_WIDTH = 780;

/** File name without its folder or last extension: "out/hero-v2.png" -> "hero-v2". */
export function getOutputTileLabel(filePath: string): string {
  const trimmed = (filePath || "").trim().replace(/[\\/]+$/, "");
  const baseName = trimmed.split(/[\\/]/).pop() || trimmed;
  const dot = baseName.lastIndexOf(".");
  // A leading dot is part of the name (".env"), not an extension.
  return dot > 0 ? baseName.slice(0, dot) : baseName;
}

/**
 * The items the strip draws and how many fold behind the "+N earlier" tile. Folding happens
 * only past the limit and keeps the newest; the overflow tile takes the first slot, so a
 * collapsed strip never draws more than `limit` tiles in all.
 */
export function getVisibleOutputStripItems<T>(
  items: readonly T[],
  expanded: boolean,
  limit = OUTPUT_STRIP_COLLAPSED_LIMIT,
): { visible: T[]; hiddenCount: number } {
  const cap = Math.max(1, Math.floor(limit));
  if (expanded || items.length <= cap) {
    return { visible: [...items], hiddenCount: 0 };
  }
  const shown = cap - 1;
  return { visible: items.slice(items.length - shown), hiddenCount: items.length - shown };
}

/**
 * The images the viewer steps through when one of a strip's tiles opens, in strip order and
 * including those folded behind "+N earlier". Videos are left out: their player uses the arrow
 * keys to seek.
 */
export function getOutputGalleryPaths(
  items: readonly { path: string; kind?: "image" | "video" }[],
): string[] {
  return items.filter((item) => item.kind !== "video").map((item) => item.path);
}

/** Tiles that fit on one line of a strip `availableWidth` px wide (at least one). */
export function getOutputStripColumns(availableWidth = OUTPUT_STRIP_ASSUMED_WIDTH): number {
  const width = Number.isFinite(availableWidth) ? Math.max(0, availableWidth) : 0;
  return Math.max(
    1,
    Math.floor(
      (width + OUTPUT_STRIP_COLUMN_GAP) / (OUTPUT_STRIP_TILE_WIDTH + OUTPUT_STRIP_COLUMN_GAP),
    ),
  );
}

/** Height of a strip of `tileCount` tiles (the "+N earlier" tile included), without margins. */
export function estimateOutputStripTilesHeight(
  tileCount: number,
  availableWidth = OUTPUT_STRIP_ASSUMED_WIDTH,
): number {
  if (tileCount <= 0) return 0;
  const rows = Math.ceil(tileCount / getOutputStripColumns(availableWidth));
  return rows * OUTPUT_STRIP_TILE_HEIGHT + (rows - 1) * OUTPUT_STRIP_ROW_GAP;
}

/** Height estimate for the virtualized feed row that draws `items` as a strip. */
export function estimateOutputStripHeight<T>(
  items: readonly T[],
  expanded: boolean,
  availableWidth = OUTPUT_STRIP_ASSUMED_WIDTH,
): number {
  const { visible, hiddenCount } = getVisibleOutputStripItems(items, expanded);
  return estimateOutputStripTilesHeight(visible.length + (hiddenCount > 0 ? 1 : 0), availableWidth);
}

/** Height estimate for a row of pictures the agent looked at. */
export function estimatePictureRowHeight<T>(items: readonly T[], expanded: boolean): number {
  const { visible, hiddenCount } = getVisibleOutputStripItems(items, expanded);
  const lines = Math.ceil(
    (visible.length + (hiddenCount > 0 ? 1 : 0)) / PICTURE_ROW_ASSUMED_PER_LINE,
  );
  return lines * PICTURE_ROW_HEIGHT + Math.max(0, lines - 1) * OUTPUT_STRIP_COLUMN_GAP;
}
