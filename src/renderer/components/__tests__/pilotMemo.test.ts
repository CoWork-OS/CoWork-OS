import { describe, it, expect } from "vitest";
import type { PilotSnapshot } from "../../../shared/pilot-report";
import {
  initialNotes,
  initialScenario,
  project,
  pilotMemo,
  measuredUnitCost,
  sampleSummary,
} from "../pilotMemo";

const snapshot: PilotSnapshot = {
  startMs: 1,
  endMs: 2,
  generatedAt: 3,
  taskCount: 2,
  contractVerified: 1,
  statusOnly: 1,
  workflows: [],
  totals: {
    intents: 14,
    cases: 10,
    returning: 0,
    unlinked: 0,
    repeatVerified: 0,
    attempts: 16,
    closures: 2,
    confirmed: 2,
    unknown: 3,
    manualObserved: 1,
    manualNotApplied: 0,
    blocked: 1,
    mismatched: 1,
    failed: 0,
  },
  knownCost: 1,
  calls: 4,
  failedCalls: 1,
  unpricedCalls: 0,
  tasksWithoutCalls: 0,
  costPerClosure: 0.5,
};
const input = {
  volume: "1000",
  rate: "75",
  saved: "4",
  review: "2",
  wage: "45",
  other: "250",
  model: "",
};
describe("pilot decision memo", () => {
  it("charges every distinct case and models a full minute more of review per case", () => {
    expect(project(snapshot, input)).toEqual({
      model: 0.1,
      modelSpend: 100,
      laborValue: 750,
      net: 400,
      extraMinute: -350,
      delta: 750,
    });
    expect(project(snapshot, { ...input, rate: "0" })?.net).toBe(-1850);
  });
  it("leaves missing measurements absent and labels an explicit override", () => {
    for (const value of [
      { unpricedCalls: 1 },
      { tasksWithoutCalls: 1 },
      { calls: 0 },
      { totals: { ...snapshot.totals, returning: 10 } },
      { totals: { ...snapshot.totals, unlinked: 1 } },
      { totals: { ...snapshot.totals, cases: 0 } },
    ]) {
      const incomplete = { ...snapshot, ...value };
      expect(measuredUnitCost(incomplete)).toBeNull();
      expect(project(incomplete, input)).toBeNull();
      expect(project(incomplete, { ...input, model: "0" })?.net).toBe(500);
      expect(pilotMemo(incomplete, { ...input, model: "0" }, [], "Hold", initialNotes)).toContain(
        "(assumed)",
      );
    }
    for (const override of [
      { rate: "101" },
      { rate: "-5" },
      { review: "" },
      { volume: "2.5" },
      { saved: "NaN" },
      { other: "Infinity" },
      initialScenario,
    ])
      expect(project(snapshot, { ...input, ...override })).toBeNull();
  });
  it("keeps timings independent of assumptions and exports only escaped, selected text", () => {
    const sample = [{ seconds: 90, at: 1 }];
    expect(sampleSummary(sample)).toContain("1.50 min average · n = 1");
    const text = pilotMemo(snapshot, input, sample, "Draft only", {
      ...initialNotes,
      scope: "<script>alert(1)</script>",
    });
    expect(text).toContain("&lt;script&gt;");
    expect(text).not.toContain("<script>");
    expect(text).toContain("Draft only");
    expect(text).toContain("2 min review per case");
    expect(text).toContain("1 by task status alone");
    expect(text).toContain("-$350.00");
  });
});
