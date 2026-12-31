import { describe, expect, it } from "vitest";
import {
  canDockBesideWorkbench,
  getDockedRightPanelReservedWidth,
  getDockPreviewActive,
  getRestLimitBesideBrowser,
  isDockedPanelCrowdedOut,
  isInDockZone,
  resolveRightPanelPlacement,
  RIGHT_PANEL_WIDTH,
  shouldUndock,
} from "../right-panel-dock";

// 460 conversation + 8 divider + 580 file + 280 panel + 12 gap
const THREE_COLUMN_MIN = 1340;

describe("right panel dock", () => {
  it("puts the last 48px before the workspace's right edge in the dock zone", () => {
    expect(isInDockZone(1351, 1400)).toBe(false);
    expect(isInDockZone(1352, 1400)).toBe(true);
    expect(isInDockZone(1500, 1400)).toBe(true);
  });

  it("opens the dock column only for a card that heads for the edge", () => {
    const containerRight = 1400;
    // A floating panel opens under its button, inside the zone: starting a drag there, or moving
    // away from the edge, must not open the column.
    for (const cardRight of [1388, 1380, 1360]) {
      expect(
        getDockPreviewActive({ cardRight, leftmostRight: cardRight, containerRight, open: false }),
      ).toBe(false);
    }
    const push = { leftmostRight: 1370, containerRight, open: false };
    expect(getDockPreviewActive({ ...push, cardRight: 1385 })).toBe(false);
    expect(getDockPreviewActive({ ...push, cardRight: 1386 })).toBe(true);
    // Coming from the conversation it only has to reach the zone.
    expect(
      getDockPreviewActive({ cardRight: 1352, leftmostRight: 900, containerRight, open: false }),
    ).toBe(true);
  });

  it("keeps an open dock column until the card leaves the zone", () => {
    const drag = { leftmostRight: 1352, containerRight: 1400, open: true };
    expect(getDockPreviewActive({ ...drag, cardRight: 1352 })).toBe(true);
    expect(getDockPreviewActive({ ...drag, cardRight: 1351 })).toBe(false);
  });

  it("ends a floating card just before the browser", () => {
    expect(getRestLimitBesideBrowser(280, 700)).toBe(408);
    // Too little room beside the browser: stay on screen.
    expect(getRestLimitBesideBrowser(280, 200)).toBe(12);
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

  it("docks beside the conversation only while the conversation stays usable", () => {
    const base = {
      savedMode: "docked" as const,
      panelWidth: RIGHT_PANEL_WIDTH,
      workbenchOpen: false,
    };
    expect(resolveRightPanelPlacement({ ...base, containerWidth: 682 })).toBe("docked");
    expect(isDockedPanelCrowdedOut({ ...base, containerWidth: 682 })).toBe(false);
    expect(resolveRightPanelPlacement({ ...base, containerWidth: 681 })).toBe("floating");
    expect(isDockedPanelCrowdedOut({ ...base, containerWidth: 681 })).toBe(true);
  });

  it("docks beside an open file when it fits and floats for the moment when it does not", () => {
    const base = { savedMode: "docked" as const, panelWidth: RIGHT_PANEL_WIDTH };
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
