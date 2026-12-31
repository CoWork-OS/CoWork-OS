import { describe, expect, it } from "vitest";
import {
  canResizeSidebar,
  clampResizableSidebarWidth,
  getResizableSidebarWidthConstraints,
  getWorkbenchSidebarWidth,
  toPreferredSidebarWidth,
} from "../resizable-sidebar-layout";

describe("resizable sidebar layout", () => {
  it("keeps side chat narrow unless the user has resized it", () => {
    expect(getWorkbenchSidebarWidth(1808, 0, null, "side-chat")).toBe(540);
    expect(getWorkbenchSidebarWidth(1112, 0, null, "side-chat")).toBe(420);
    expect(getWorkbenchSidebarWidth(1808, 0, 670, "side-chat")).toBe(670);
  });

  it("balances the chat and file on laptops and leaves room for a third column on wide screens", () => {
    expect(getWorkbenchSidebarWidth(1112, 0, null, "balanced")).toBe(618);
    expect(getWorkbenchSidebarWidth(1112, 0, null, "calm")).toBe(704);
    expect(getWorkbenchSidebarWidth(1340, 292, null, "balanced")).toBe(582);
    expect(getWorkbenchSidebarWidth(912, 0, null, "balanced")).toBe(506);
  });

  it("clamps an explicit preference for a narrow window and restores it when there is room", () => {
    expect(getWorkbenchSidebarWidth(920, 0, 640, "balanced")).toBe(522);
    expect(getWorkbenchSidebarWidth(1112, 0, 640, "balanced")).toBe(640);
    expect(getWorkbenchSidebarWidth(1112, 0, 640, "calm")).toBe(640);
  });

  it("shrinks both columns in proportion when their minimums don't fit", () => {
    expect(getResizableSidebarWidthConstraints(817)).toEqual({ minWidth: 419, maxWidth: 419 });
    // The smallest window: 680px less the 48px rail.
    expect(getResizableSidebarWidthConstraints(632)).toEqual({ minWidth: 324, maxWidth: 324 });
    expect(clampResizableSidebarWidth(720, 632)).toBe(324);
  });

  it("lets the divider move only when a column has room to spare", () => {
    expect(canResizeSidebar(632)).toBe(false);
    expect(canResizeSidebar(818)).toBe(false);
    expect(canResizeSidebar(819)).toBe(true);
    expect(canResizeSidebar(1100, 292)).toBe(false);
  });

  it("retains the standard sidebar minimum when the container has room", () => {
    expect(getResizableSidebarWidthConstraints(818)).toEqual({ minWidth: 420, maxWidth: 420 });
    expect(clampResizableSidebarWidth(720, 1200)).toBe(720);
  });

  it("does not allocate width to the sidebar when only the divider fits", () => {
    expect(getResizableSidebarWidthConstraints(8)).toEqual({ minWidth: 0, maxWidth: 0 });
    expect(clampResizableSidebarWidth(420, 0)).toBe(0);
  });
});

describe("resizable sidebar layout beside a docked panel", () => {
  it("takes the reserved width off the sidebar's maximum", () => {
    expect(getResizableSidebarWidthConstraints(1400, 292)).toEqual({
      minWidth: 420,
      maxWidth: 710,
    });
    expect(clampResizableSidebarWidth(900, 1400, 292)).toBe(710);
  });

  it("lets the minimum shrink with the maximum when the reserved column leaves little room", () => {
    expect(getResizableSidebarWidthConstraints(1000, 292)).toEqual({
      minWidth: 363,
      maxWidth: 363,
    });
  });

  it("ignores a negative or invalid reservation", () => {
    expect(getResizableSidebarWidthConstraints(1200, -40)).toEqual(
      getResizableSidebarWidthConstraints(1200),
    );
    expect(getResizableSidebarWidthConstraints(1200, Number.NaN)).toEqual(
      getResizableSidebarWidthConstraints(1200),
    );
  });

  it("takes the panel's room from the conversation and the sidebar, not from one of them", () => {
    const width = 1721;
    const conversation = (sidebar: number, reserved: number) => width - 8 - reserved - sidebar;
    const before = getWorkbenchSidebarWidth(width, 0, 1017, "browser");
    const docked = getWorkbenchSidebarWidth(width, 292, 1017, "browser");
    expect([conversation(before, 0), before]).toEqual([696, 1017]);
    expect([conversation(docked, 292), docked]).toEqual([577, 844]);
  });

  it("saves a divider moved beside a docked panel so that it stays where it was put", () => {
    const preferred = toPreferredSidebarWidth(700, 1721, 292);
    expect(getWorkbenchSidebarWidth(1721, 292, preferred, "browser")).toBe(700);
    // Without the panel the same position keeps the same share.
    expect(getWorkbenchSidebarWidth(1721, 0, preferred, "browser")).toBe(844);
    expect(toPreferredSidebarWidth(640, 1112, 0)).toBe(640);
  });
});
