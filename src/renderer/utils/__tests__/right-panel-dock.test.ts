import { describe, expect, it } from "vitest";
import {
  canDockBesideWorkbench,
  getDockedRightPanelReservedWidth,
  getDockPreviewActive,
  isDockedPanelCrowdedOut,
  resolveRightPanelPlacement,
  RIGHT_PANEL_WIDTH,
  shouldUndock,
} from "../right-panel-dock";

// 460 conversation + 8 divider + 580 file + 280 panel + 12 gap
const THREE_COLUMN_MIN = 1340;

describe("right panel dock", () => {
  it("turns the dock preview on once the card's right edge is within 48px of the edge", () => {
    const container = { right: 1400 };
    expect(getDockPreviewActive({ right: 1351 }, container)).toBe(false);
    expect(getDockPreviewActive({ right: 1352 }, container)).toBe(true);
    expect(getDockPreviewActive({ right: 1500 }, container)).toBe(true);
  });

  it("lifts a docked panel out only after a 32px drag to the left", () => {
    expect(shouldUndock(-31)).toBe(false);
    expect(shouldUndock(-32)).toBe(true);
    expect(shouldUndock(80)).toBe(false);
  });

  it("reserves the card width plus its right margin", () => {
    expect(getDockedRightPanelReservedWidth(RIGHT_PANEL_WIDTH)).toBe(292);
    expect(getDockedRightPanelReservedWidth(-5)).toBe(12);
  });

  it("leaves two usable columns when a panel would squeeze the file to its minimum", () => {
    expect(canDockBesideWorkbench(1112, RIGHT_PANEL_WIDTH)).toBe(false);
    expect(canDockBesideWorkbench(THREE_COLUMN_MIN - 1, RIGHT_PANEL_WIDTH)).toBe(false);
    expect(canDockBesideWorkbench(THREE_COLUMN_MIN, RIGHT_PANEL_WIDTH)).toBe(true);
    expect(canDockBesideWorkbench(Number.NaN, RIGHT_PANEL_WIDTH)).toBe(false);
  });

  it("keeps a floating panel floating whatever else is open", () => {
    for (const workbenchOpen of [false, true]) {
      expect(
        resolveRightPanelPlacement({
          savedMode: "floating",
          workbenchOpen,
          containerWidth: 600,
          panelWidth: RIGHT_PANEL_WIDTH,
        }),
      ).toBe("floating");
    }
  });

  it("docks beside an open file when it fits and floats for the moment when it does not", () => {
    const base = { savedMode: "docked" as const, panelWidth: RIGHT_PANEL_WIDTH };
    expect(resolveRightPanelPlacement({ ...base, workbenchOpen: false, containerWidth: 600 })).toBe(
      "docked",
    );
    expect(
      resolveRightPanelPlacement({
        ...base,
        workbenchOpen: true,
        containerWidth: THREE_COLUMN_MIN,
      }),
    ).toBe("docked");
    expect(
      resolveRightPanelPlacement({
        ...base,
        workbenchOpen: true,
        containerWidth: THREE_COLUMN_MIN - 1,
      }),
    ).toBe("floating");
    expect(
      isDockedPanelCrowdedOut({
        ...base,
        workbenchOpen: true,
        containerWidth: THREE_COLUMN_MIN - 1,
      }),
    ).toBe(true);
    expect(
      isDockedPanelCrowdedOut({ ...base, workbenchOpen: true, containerWidth: THREE_COLUMN_MIN }),
    ).toBe(false);
    expect(
      isDockedPanelCrowdedOut({
        savedMode: "floating",
        panelWidth: RIGHT_PANEL_WIDTH,
        workbenchOpen: true,
        containerWidth: 600,
      }),
    ).toBe(false);
  });
});
