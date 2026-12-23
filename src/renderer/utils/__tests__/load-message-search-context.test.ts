import { describe, expect, it, vi } from "vitest";
import type { TaskEvent, TaskTimelinePageResult } from "../../../shared/types";
import {
  loadMessageSearchContext,
  selectMessageSearchTranscript,
} from "../load-message-search-context";

const taskId = "review";
const row = {
  taskId,
  id: "row",
  eventId: "uuid",
  payload: { message: "Earlier decision" },
} as TaskEvent;
function page(overrides: Partial<TaskTimelinePageResult>): TaskTimelinePageResult {
  return {
    taskId,
    events: [],
    nextCursor: null,
    hasMoreHistory: false,
    summary: {
      eventCount: 0,
      payloadBytes: 0,
      truncatedEventCount: 0,
      largestEventPayloadBytes: 0,
    },
    ...overrides,
  };
}
const detail = () => vi.fn().mockResolvedValue({ event: row, payloadBytes: 48 });

describe("loadMessageSearchContext", () => {
  it("keeps disjoint history separate and uses the ordinary timeline for a current match", () => {
    const tail = [{ ...row, eventId: "new", id: "latest" }];
    expect(selectMessageSearchTranscript(tail, [row], taskId, "uuid")).toEqual({
      events: [row],
      historical: true,
    });
    const live = [row, ...tail];
    expect(selectMessageSearchTranscript(live, [row], taskId, "uuid").events).toBe(live);
    const preview = { ...row, payload: { __coworkPayloadTruncated: true } };
    expect(selectMessageSearchTranscript([preview, ...tail], [row], taskId, "uuid")).toEqual({
      events: live,
      historical: false,
    });
  });
  it("uses one bounded read and scopes every returned event to the matched task", async () => {
    const reader = {
      getTaskTimelinePage: vi.fn().mockResolvedValue(
        page({
          resolvedAnchorId: row.id,
          events: [row, { ...row, taskId: "other" }],
        }),
      ),
      getTaskEventDetail: detail(),
    };
    expect(await loadMessageSearchContext(reader, taskId, "uuid", () => true)).toEqual([row]);
    expect(reader.getTaskTimelinePage).toHaveBeenCalledExactlyOnceWith({
      taskId,
      aroundEventId: "uuid",
      limit: 32,
      byteLimit: 256 * 1024,
    });
    expect(reader.getTaskEventDetail).not.toHaveBeenCalled();
  });

  it("hydrates a target that the page byte budget omitted or truncated", async () => {
    const preview = { ...row, payload: { __coworkPayloadTruncated: true } };
    for (const events of [[], [preview]]) {
      const reader = {
        getTaskTimelinePage: vi.fn().mockResolvedValue(page({ resolvedAnchorId: row.id, events })),
        getTaskEventDetail: detail(),
      };
      expect(await loadMessageSearchContext(reader, taskId, "row", () => true)).toEqual([row]);
      expect(reader.getTaskEventDetail).toHaveBeenCalledWith({ taskId, eventId: "row" });
    }
  });

  it("stops immediately on a missing or superseded anchor", async () => {
    const reader = {
      getTaskTimelinePage: vi.fn().mockResolvedValue(page({ resolvedAnchorId: null })),
      getTaskEventDetail: detail(),
    };
    expect(await loadMessageSearchContext(reader, taskId, "row", () => true)).toBeNull();
    reader.getTaskTimelinePage.mockResolvedValue(page({ events: [row] }));
    expect(await loadMessageSearchContext(reader, taskId, "row", () => false)).toBeNull();
    expect(reader.getTaskEventDetail).not.toHaveBeenCalled();
  });

  it("follows older host cursors and aborts a repeated cursor", async () => {
    const older = page({
      nextCursor: { id: "newer", order: 84, timestamp: 84 },
      hasMoreHistory: true,
    });
    const reader = {
      getTaskTimelinePage: vi
        .fn()
        .mockResolvedValueOnce(older)
        .mockResolvedValueOnce(page({ events: [row] })),
      getTaskEventDetail: detail(),
    };
    expect(await loadMessageSearchContext(reader, taskId, "row", () => true)).toEqual([row]);
    reader.getTaskTimelinePage.mockClear().mockResolvedValue(older);
    expect(await loadMessageSearchContext(reader, taskId, "row", () => true)).toBeNull();
    expect(reader.getTaskTimelinePage).toHaveBeenCalledTimes(2);
  });
});
