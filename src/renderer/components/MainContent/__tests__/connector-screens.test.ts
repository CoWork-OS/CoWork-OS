import { describe, expect, it } from "vitest";
import type { TaskEvent } from "../../../../shared/types";
import {
  filterVerboseTimelineNoise,
  shouldShowTaskEventInStepFeed,
} from "../../../utils/task-event-visibility";
import { collectConnectorScreens, connectorScreenStatus } from "../connector-screens";

const event = (id: string, type: string, payload: Record<string, unknown> = {}): TaskEvent =>
  ({ id, taskId: "task-1", timestamp: 1, type, payload }) as unknown as TaskEvent;
const shown = (screenId: string, resourceUri = "ui://t/board", serverId = "tickets") =>
  event(`event-${screenId}`, "connector_screen_created", {
    screenId,
    serverId,
    serverName: "Tickets",
    title: "Board",
    resourceUri,
  });

describe("collectConnectorScreens", () => {
  it("folds an older showing of the same page in the same turn", () => {
    const screens = collectConnectorScreens([
      event("u1", "user_message"),
      shown("a"),
      shown("b"),
      shown("c", "ui://t/other"),
      shown("d", "ui://t/board", "another-server"),
      event("u2", "user_message"),
      shown("e"),
    ]);
    expect(screens.map((screen) => [screen.screenId, screen.superseded])).toEqual([
      ["a", true],
      ["b", false],
      ["c", false],
      ["d", false],
      ["e", false],
    ]);
    expect(screens[0].eventIndex).toBe(1);
  });

  it("reads the timeline's own form of the event, once, and skips a broken one", () => {
    const timeline = event("t1", "timeline_step_updated", {
      ...shown("a").payload,
      legacyType: "connector_screen_created",
    });
    const broken = event("x", "connector_screen_created", {});
    expect(collectConnectorScreens([timeline, shown("a"), broken])).toHaveLength(1);
  });
});

it("shows screen events as the screen only, never as rows of their own", () => {
  const events = [shown("a"), event("c1", "connector_screen_call", { tool: "close_ticket" })];
  expect(filterVerboseTimelineNoise(events)).toEqual([]);
  expect(events.some(shouldShowTaskEventInStepFeed)).toBe(false);
});

it("says first of all that a copy's screen is there to look at", () => {
  const view = { own: true, hosts: ["a.example.com", "b.example.com"] };
  expect(connectorScreenStatus(view, true)).toBe("Can reach a.example.com and 1 more");
  expect(connectorScreenStatus({ ...view, hosts: [] }, true)).toBe("No internet access");
  expect(connectorScreenStatus(view, false)).toMatch(/connector is off/);
  for (const connected of [true, false])
    expect(connectorScreenStatus({ ...view, own: false }, connected)).toBe(
      "View only in this copy",
    );
});
