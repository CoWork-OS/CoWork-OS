import { describe, expect, it } from "vitest";
import {
  OUTPUT_STRIP_COLLAPSED_LIMIT,
  OUTPUT_STRIP_ROW_GAP,
  OUTPUT_STRIP_TILE_HEIGHT,
  estimateOutputStripHeight,
  estimateOutputStripTilesHeight,
  getOutputGalleryPaths,
  getOutputStripColumns,
  getOutputTileLabel,
  getVisibleOutputStripItems,
} from "../output-strip-logic";
import {
  estimateGeneratedImageStackHeight,
  getVisibleGeneratedImageCards,
  type GeneratedImageCard,
} from "../artifact-logic";

const range = (count: number) => Array.from({ length: count }, (_, index) => index);

describe("getOutputTileLabel", () => {
  it("drops the folder and the last extension", () => {
    expect(getOutputTileLabel("/work/out/hero-v2.png")).toBe("hero-v2");
    expect(getOutputTileLabel("C:\\renders\\Final Cut.webm")).toBe("Final Cut");
    expect(getOutputTileLabel("archive.tar.gz")).toBe("archive.tar");
  });

  it("keeps names without an extension, dotfiles and trailing separators", () => {
    expect(getOutputTileLabel("poster")).toBe("poster");
    expect(getOutputTileLabel("images/.thumb")).toBe(".thumb");
    expect(getOutputTileLabel("  shots/frame-1.jpg  ")).toBe("frame-1");
    expect(getOutputTileLabel("exports/sheet/")).toBe("sheet");
  });
});

describe("getOutputGalleryPaths", () => {
  it("keeps every image in strip order and leaves videos out", () => {
    const items: GeneratedImageCard[] = range(10).map((index) => ({
      path: `shot-${index}.png`,
      eventIndex: index,
    }));
    items[3] = { path: "clip.mp4", eventIndex: 3, kind: "video" };
    const paths = getOutputGalleryPaths(items);
    expect(paths).toHaveLength(9);
    expect(paths).not.toContain("clip.mp4");
    expect(paths.slice(2, 4)).toEqual(["shot-2.png", "shot-4.png"]);
  });
});

describe("getVisibleOutputStripItems", () => {
  it("shows every item up to the cap", () => {
    const items = range(OUTPUT_STRIP_COLLAPSED_LIMIT);
    expect(getVisibleOutputStripItems(items, false)).toEqual({ visible: items, hiddenCount: 0 });
  });

  it("past the cap, gives the last slot to a +N more tile that counts the rest", () => {
    const items = range(12);
    const { visible, hiddenCount } = getVisibleOutputStripItems(items, false);
    expect(visible).toEqual(items.slice(0, OUTPUT_STRIP_COLLAPSED_LIMIT - 1));
    expect(hiddenCount).toBe(12 - (OUTPUT_STRIP_COLLAPSED_LIMIT - 1));
    expect(visible.length + hiddenCount).toBe(items.length);
  });

  it("shows everything once expanded, and honours a custom cap", () => {
    expect(getVisibleOutputStripItems(range(12), true).hiddenCount).toBe(0);
    expect(getVisibleOutputStripItems(range(5), false, 3)).toEqual({
      visible: [0, 1],
      hiddenCount: 3,
    });
    expect(getVisibleOutputStripItems(range(3), false, 0).visible).toEqual([]);
  });
});

describe("strip height estimate", () => {
  it("fits whole tiles per line and never fewer than one", () => {
    expect(getOutputStripColumns(640)).toBe(5);
    expect(getOutputStripColumns(120)).toBe(1);
    expect(getOutputStripColumns(0)).toBe(1);
    expect(getOutputStripColumns(Number.NaN)).toBe(1);
  });

  it("adds a row and a gap per wrapped line", () => {
    expect(estimateOutputStripTilesHeight(0)).toBe(0);
    expect(estimateOutputStripTilesHeight(5, 640)).toBe(OUTPUT_STRIP_TILE_HEIGHT);
    expect(estimateOutputStripTilesHeight(6, 640)).toBe(
      2 * OUTPUT_STRIP_TILE_HEIGHT + OUTPUT_STRIP_ROW_GAP,
    );
  });

  it("counts the +N more tile when collapsed and all tiles when expanded", () => {
    const items = range(20);
    // Collapsed: 7 tiles + the overflow tile = 8 tiles = 2 lines at 5 per line.
    expect(estimateOutputStripHeight(items, false, 640)).toBe(
      2 * OUTPUT_STRIP_TILE_HEIGHT + OUTPUT_STRIP_ROW_GAP,
    );
    // Expanded: 20 tiles = 4 lines.
    expect(estimateOutputStripHeight(items, true, 640)).toBe(
      4 * OUTPUT_STRIP_TILE_HEIGHT + 3 * OUTPUT_STRIP_ROW_GAP,
    );
  });
});

describe("generated output stack rows", () => {
  const cards = (count: number, kind: GeneratedImageCard["kind"] = "image") =>
    range(count).map((index) => ({ path: `out/img-${index}.png`, eventIndex: index, kind }));

  it("keeps the large preview height for one output and a much shorter strip for several", () => {
    const single = estimateGeneratedImageStackHeight(cards(1), false);
    const singleVideo = estimateGeneratedImageStackHeight(cards(1, "video"), false);
    const five = estimateGeneratedImageStackHeight(cards(5), false);
    expect(single).toBeGreaterThanOrEqual(300);
    expect(singleVideo).toBeGreaterThan(single);
    expect(five).toBeLessThan(single);
    expect(estimateGeneratedImageStackHeight([], false)).toBe(0);
  });

  it("grows when the strip expands past the cap", () => {
    expect(estimateGeneratedImageStackHeight(cards(20), true)).toBeGreaterThan(
      estimateGeneratedImageStackHeight(cards(20), false),
    );
    expect(getVisibleGeneratedImageCards(cards(20), false).hiddenCount).toBe(13);
  });
});
