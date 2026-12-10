import { describe, expect, it } from "vitest";
import type { TaskEvent } from "../../../../shared/types";
import {
  findTranscriptSearchEvent,
  projectTranscriptSearchRow,
  transcriptSearchPassages,
} from "../transcript-search-jump";

const event = (
  id: string,
  timestamp: number,
  type: TaskEvent["type"] = "assistant_message",
): TaskEvent => ({
  id,
  eventId: `source-${id}`,
  schemaVersion: 2,
  taskId: "chat",
  timestamp,
  type,
  payload: { message: "Same text" },
});
const first = event("old", 1);
const last = event("new", 2000);
const jump = { taskId: "chat", requestId: 1, eventId: "source-old", query: "Same text" };

describe("transcript search navigation", () => {
  it("uses a stable source or database ID scoped to the selected chat", () => {
    const events = [{ ...first, taskId: "other" }, last, first];
    expect(findTranscriptSearchEvent(events, jump)).toBe(first);
    expect(findTranscriptSearchEvent(events, { ...jump, eventId: "old" })).toBe(first);
    expect(findTranscriptSearchEvent(events, { ...jump, eventId: "gone" })).toBeUndefined();
  });

  it("restores the original position of an omitted message and leaves existing rows intact", () => {
    const initial = projectTranscriptSearchRow([], last, "Same text").rows;
    const restored = projectTranscriptSearchRow(initial, first, "Same text");
    expect(restored.rows.map((row) => row.key)).toEqual(["event:old", "event:new"]);
    expect(restored.key).toBe("event:old");
    expect(projectTranscriptSearchRow(restored.rows, first, "Same text").rows).toBe(restored.rows);
    expect(projectTranscriptSearchRow(initial, undefined, "Same text")).toEqual({
      rows: initial,
      key: null,
    });
  });

  it("targets the opening prompt only for the confirmed task creation event", () => {
    const created = event("created", 1, "task_created");
    expect(projectTranscriptSearchRow([], created, "Same text").key).toBe("initial-prompt");
    expect(projectTranscriptSearchRow([], created, "").key).toBe("event:created");
    expect(
      projectTranscriptSearchRow([], event("repeat", 2, "user_message"), "Same text").key,
    ).toBe("event:repeat");
  });

  it("keeps a workflow creation receipt separate from its opening prompt", () => {
    const receipt = {
      ...event("workflow", 1, "task_created"),
      payload: { message: "Created a Mission Board workflow." },
    };
    expect(projectTranscriptSearchRow([], receipt, "Translate this document").key).toBe(
      "event:workflow",
    );
  });

  it("finds literal passages and relaxed search terms at their original offsets", () => {
    expect(transcriptSearchPassages("A **literal** answer", "**literal**")).toEqual([[2, 13]]);
    const text = "İlk önce bütçeyi kontrol et. Sonra raporu oku.";
    expect(
      transcriptSearchPassages(text, "butce rapor missing").map(([start, end]) =>
        text.slice(start, end),
      ),
    ).toEqual(["bütçeyi", "raporu"]);
  });
});
