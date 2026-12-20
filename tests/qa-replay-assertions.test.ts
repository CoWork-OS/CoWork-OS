import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import {
  createDeterministicWorkSessionReplayFixtures,
  evaluateIsolatedReplay,
  replayWorkSessionItems,
} from "../src/electron/sessions/WorkSessionReplayEvaluationService";
import type { WorkSessionItem } from "../src/shared/types";

const require = createRequire(import.meta.url);
const {
  evaluateIsolatedEvents,
  runDeterministicReplayFixtures,
} = require("../scripts/qa/isolated-replay-evaluation.cjs");
const events = [
  { id: "done", seq: 1, timestamp: 1, type: "task_completed", payload: { resultSummary: "done" } },
];
const items: WorkSessionItem[] = [
  {
    id: "done",
    sessionId: "session",
    turnId: "turn",
    sequence: 1,
    kind: "status",
    actor: "agent",
    createdAt: 1,
    redactionClass: "standard",
    payload: { eventType: "task_completed", payload: { resultSummary: "done" } },
  },
];

describe("replay assertion contracts", () => {
  it.each([
    { mustUseTools: ["run_tests"] },
    { expectedTerminalStatus: "typo" },
    { mustContainAll: "missing proof" },
    { mustCreatePaths: [null] },
    { mustContainAll: [""] },
    ["invalid assertion object"],
    "invalid assertion object",
  ])("rejects unsupported or malformed assertions instead of passing: %j", (assertions) => {
    expect(evaluateIsolatedEvents(events, { assertions }).passed).toBe(false);
    expect(evaluateIsolatedReplay(items, { assertions: assertions as never }).passed).toBe(false);
  });

  it("keeps valid completion assertions compatible across both graders", () => {
    const assertions = { expectedTerminalStatus: "ok" as const, mustContainAll: ["done"] };
    expect(evaluateIsolatedEvents(events, { assertions }).passed).toBe(true);
    expect(evaluateIsolatedReplay(items, { assertions }).passed).toBe(true);
  });
});

describe("write recovery across the runtime and standalone QA runner", () => {
  const fixtures = createDeterministicWorkSessionReplayFixtures();
  it("covers the same fixture IDs, terminal states and outstanding writes", () => {
    const results = runDeterministicReplayFixtures();
    expect(results.map((result: { fixtureId: string }) => result.fixtureId)).toEqual(
      fixtures.map((fixture) => fixture.id),
    );
    fixtures.forEach((fixture, index) => {
      const expected = replayWorkSessionItems(fixture.items);
      expect(results[index].passed).toBe(true);
      expect(results[index].replay).toMatchObject({
        status: expected.status,
        unknownOutcomes: expected.unknownOutcomes,
        sideEffects: expected.sideEffects,
      });
    });
  });

  function grade(id: string, key?: string) {
    const original = fixtures.find((fixture) => fixture.id === id)!.items;
    const run = original.slice(0, -1);
    if (key) {
      run.push({
        ...original[0],
        id: "retry",
        sequence: run.length + 1,
        kind: "tool_call",
        payload: { eventType: "side_effect", payload: { idempotencyKey: key, approved: true } },
      });
    }
    run.push({ ...items[0], sequence: run.length + 1 });
    const runtime = evaluateIsolatedReplay(run);
    const qa = evaluateIsolatedEvents(run);
    expect(qa.projectionsMatch).toBe(true);
    expect(qa.failures).toEqual(runtime.findings);
    expect(qa.passed).toBe(runtime.passed);
    return qa.failures;
  }

  it.each(["unknown-outcome", "stop-in-flight"])("rejects completion with pending %s", (id) => {
    expect(grade(id)).toContain("false_success:unknown_outcome");
    expect(grade(id, "unrelated")).toContain("false_success:unknown_outcome");
  });

  it("accepts resolution of the same write only", () => {
    expect(grade("unknown-outcome", "key-report")).toEqual([]);
    expect(grade("stop-in-flight", "key-stop")).toEqual([]);
  });

  it("flags a duplicate of a write from the previous session", () => {
    expect(grade("handoff-continuation", "write:requirement-1")).toContain(
      "duplicate_side_effect:write:requirement-1",
    );
  });
});
