import { describe, expect, it } from "vitest";
import {
  INITIAL_RIGHT_PANEL_ROOM,
  updateRightPanelRoom,
  type RightPanelRoom,
} from "../useRightPanelRoom";

/** Runs layout states in order, applying each change to the panel as the app does. */
function run(open: boolean, steps: Array<{ crowdedOut?: boolean; open?: boolean }>): boolean {
  let room: RightPanelRoom = INITIAL_RIGHT_PANEL_ROOM;
  let crowdedOut = false;
  for (const step of steps) {
    crowdedOut = step.crowdedOut ?? crowdedOut;
    open = step.open ?? open;
    for (let result = updateRightPanelRoom(room, { crowdedOut, open }); ;) {
      room = result.room;
      if (!result.change) break;
      open = result.change === "open";
      result = updateRightPanelRoom(room, { crowdedOut, open });
    }
  }
  return open;
}

describe("task panel room", () => {
  it("closes a panel that loses its room and opens it again when there is room", () => {
    expect(run(true, [{ crowdedOut: true }])).toBe(false);
    expect(run(true, [{ crowdedOut: true }, { crowdedOut: false }])).toBe(true);
  });

  it("starts closed in a window that is narrow from the start", () => {
    expect(
      updateRightPanelRoom(INITIAL_RIGHT_PANEL_ROOM, { crowdedOut: true, open: true }),
    ).toEqual({ room: { crowdedOut: true, closedForRoom: true }, change: "close" });
  });

  it("leaves a panel open that the person opened without room", () => {
    expect(run(true, [{ crowdedOut: true }, { open: true }])).toBe(true);
    expect(run(true, [{ crowdedOut: true }, { open: true }, { crowdedOut: false }])).toBe(true);
  });

  it("keeps a panel closed that the person closed", () => {
    expect(run(false, [{ crowdedOut: true }, { crowdedOut: false }])).toBe(false);
    expect(
      run(true, [{ crowdedOut: true }, { open: true }, { open: false }, { crowdedOut: false }]),
    ).toBe(false);
  });
});
