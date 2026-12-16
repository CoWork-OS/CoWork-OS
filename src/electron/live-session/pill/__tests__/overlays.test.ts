import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ BrowserWindow: class {}, screen: {}, session: {} }));

import {
  LIVE_CONFIRM_LABEL_HEIGHT,
  LIVE_CONFIRM_MIN_WIDTH,
  LIVE_CURSOR_SIZE,
  buildCursorHtml,
  buildHighlightHtml,
  confirmLayoutFor,
  cursorBoundsFor,
  highlightBoundsFor,
} from "../highlight-window";
import { LiveOverlayWindows, windowNumberFromMediaSourceId } from "../../overlay-ids";

const displays = [{ x: 0, y: 0, width: 1440, height: 900 }];

describe("the live overlays", () => {
  it("makes a confirmation window wide enough for its label, ring kept in place", () => {
    const small = { x: 560, y: 236, width: 54, height: 55 };
    expect(confirmLayoutFor(small, displays)).toEqual({
      bounds: { ...small, width: LIVE_CONFIRM_MIN_WIDTH },
      ringLeft: 0,
      ringWidth: 54,
    });
    const atEdge = { x: 1400, y: 236, width: 40, height: 40 };
    expect(confirmLayoutFor(atEdge, displays)).toEqual({
      bounds: { ...atEdge, x: 1440 - LIVE_CONFIRM_MIN_WIDTH, width: LIVE_CONFIRM_MIN_WIDTH },
      ringLeft: 1400 - (1440 - LIVE_CONFIRM_MIN_WIDTH),
      ringWidth: 40,
    });
    const wide = { x: 100, y: 100, width: 300, height: 40 };
    expect(confirmLayoutFor(wide, displays)).toEqual({ bounds: wide, ringLeft: 0, ringWidth: 300 });
    const html = buildHighlightHtml("confirm", { left: 12, width: 54 });
    expect(html).toContain("left: 14px; width: 50px;");
  });

  it("centres the agent cursor on its point, only on a display", () => {
    expect(cursorBoundsFor({ x: 300, y: 200 }, displays)).toEqual({
      x: 300 - LIVE_CURSOR_SIZE / 2,
      y: 200 - LIVE_CURSOR_SIZE / 2,
      width: LIVE_CURSOR_SIZE,
      height: LIVE_CURSOR_SIZE,
    });
    expect(cursorBoundsFor({ x: 5000, y: 200 }, displays)).toBeNull();
    expect(cursorBoundsFor({ x: Number.NaN, y: 1 }, displays)).toBeNull();
    expect(cursorBoundsFor(null, displays)).toBeNull();
  });

  it("makes room above a confirmation ring for its label", () => {
    const rect = { x: 100, y: 300, width: 60, height: 30 };
    const act = highlightBoundsFor(rect, displays);
    const confirm = highlightBoundsFor(rect, displays, LIVE_CONFIRM_LABEL_HEIGHT);
    expect(confirm?.y).toBe((act?.y ?? 0) - LIVE_CONFIRM_LABEL_HEIGHT);
    expect(confirm?.height).toBe((act?.height ?? 0) + LIVE_CONFIRM_LABEL_HEIGHT);
  });

  it("uses static markup with no script and no network", () => {
    for (const html of [
      buildHighlightHtml("act"),
      buildHighlightHtml("confirm"),
      buildCursorHtml(),
    ]) {
      expect(html).toContain("default-src 'none'");
      expect(html).not.toMatch(/<script|src=|href=/i);
    }
    expect(buildHighlightHtml("confirm")).toContain("Waiting for you");
  });

  it("reads window numbers from media source ids and keeps at most 8", () => {
    expect(windowNumberFromMediaSourceId("window:1234:0")).toBe(1234);
    for (const bad of ["screen:1:0", "window:0:0", "window:x:0", "window:99999999999:0", 7])
      expect(windowNumberFromMediaSourceId(bad)).toBeUndefined();
    for (let id = 1; id <= 10; id += 1) LiveOverlayWindows.add(id);
    LiveOverlayWindows.add(-1);
    expect(LiveOverlayWindows.ids()).toHaveLength(8);
    for (let id = 1; id <= 10; id += 1) LiveOverlayWindows.remove(id);
    expect(LiveOverlayWindows.ids()).toEqual([]);
  });
});
