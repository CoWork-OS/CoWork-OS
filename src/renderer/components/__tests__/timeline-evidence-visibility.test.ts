import { describe, expect, it } from "vitest";

import type { TaskEvent } from "../../../shared/types";
import { buildTimelineEvidenceCoverage } from "../MainContent/task-feed-logic";

function makeEvidenceEvent(id: string, sources: string[]): TaskEvent {
  return {
    id,
    taskId: "task-1",
    type: "timeline_evidence_attached",
    timestamp: 1,
    payload: {
      evidenceRefs: sources.map((sourceUrlOrPath, index) => ({
        evidenceId: `${id}-${index}`,
        sourceType: "url",
        sourceUrlOrPath,
        capturedAt: 1,
      })),
    },
  } as TaskEvent;
}

describe("timeline evidence visibility", () => {
  it("hides later evidence events that only repeat sources from an earlier larger event", () => {
    const fullEvent = makeEvidenceEvent("event-full", [
      "https://example.com/a",
      "https://example.com/b",
      "https://example.com/c",
    ]);
    const truncatedDuplicate = makeEvidenceEvent("event-truncated", [
      "https://example.com/a",
      "https://example.com/b",
    ]);
    const events = [fullEvent, truncatedDuplicate];

    const covered = buildTimelineEvidenceCoverage(events);
    expect(covered(fullEvent)).toBe(false);
    expect(covered(truncatedDuplicate)).toBe(true);
  });

  it("matches the current evidence event by id when renderer events are normalized copies", () => {
    const fullEvent = makeEvidenceEvent("event-full", [
      "https://example.com/a",
      "https://example.com/b",
    ]);
    const clonedFullEvent = {
      ...fullEvent,
      payload: { ...fullEvent.payload },
    } as TaskEvent;

    expect(buildTimelineEvidenceCoverage([fullEvent])(clonedFullEvent)).toBe(false);
  });

  it("keeps later evidence events when they add a new source", () => {
    const firstEvent = makeEvidenceEvent("event-first", ["https://example.com/a"]);
    const nextEvent = makeEvidenceEvent("event-next", [
      "https://example.com/a",
      "https://example.com/new",
    ]);

    expect(buildTimelineEvidenceCoverage([firstEvent, nextEvent])(nextEvent)).toBe(false);
  });

  it("requires a single earlier superset even when rows are queried in reverse", () => {
    const first = makeEvidenceEvent("a", ["one"]);
    const second = makeEvidenceEvent("b", ["two"]);
    const both = makeEvidenceEvent("c", ["one", " two ", "two"]);
    const repeated = makeEvidenceEvent("d", ["two", "one"]);
    const covered = buildTimelineEvidenceCoverage([first, second, both, repeated]);
    expect(covered(repeated)).toBe(true);
    expect(covered(both)).toBe(false);
    expect(covered({ ...first })).toBe(false);
    expect(covered(makeEvidenceEvent("outside", ["one", "two"]))).toBe(true);
  });

  it("uses the first repeated ID and keeps blank IDs distinct by reference", () => {
    const first = makeEvidenceEvent("a", ["one"]);
    const second = makeEvidenceEvent("", ["two"]);
    const repeated = makeEvidenceEvent("a", ["two"]);
    const last = makeEvidenceEvent("", ["two"]);
    const covered = buildTimelineEvidenceCoverage([first, second, repeated, last]);
    expect(covered(last)).toBe(true);
    expect(covered(repeated)).toBe(false);
    expect(covered(second)).toBe(false);
    expect(covered(makeEvidenceEvent("empty", [" "]))).toBe(false);
  });
});
