import { describe, expect, it } from "vitest";
import {
  DECLINED_COOLDOWN_MS,
  REPEATED_OFFER_INTERVAL_MS,
  similarSuccesses,
  skipBecauseOfEarlierDrafts,
  toolOverlap,
  type PastSuccess,
} from "../skill-draft-triggers";
import type { SkillProposalRecord } from "../SkillProposalService";

const NOW = 1_800_000_000_000;

const success = (taskId: string, change: Partial<PastSuccess> = {}): PastSuccess => ({
  id: `evidence-${taskId}`,
  taskId,
  title: "Reconcile monthly invoices",
  request: "Reconcile the monthly invoices with the ledger",
  toolsUsed: ["read_file", "write_file"],
  ...change,
});

function record(change: Partial<SkillProposalRecord> = {}): SkillProposalRecord {
  return {
    id: "sp_1",
    version: 1,
    status: "pending",
    problemStatement: "",
    evidence: [],
    requiredTools: [],
    riskNote: "",
    draftSkill: {
      id: "reconcile-invoices",
      name: "Reconcile monthly invoices",
      description: "Use for the monthly invoices",
      prompt: "p",
    },
    evidenceStatus: "not_applicable",
    signature: "s",
    taskId: "other-task",
    reason: { kind: "corrected", correction: "no" },
    createdAt: NOW - 1_000,
    updatedAt: NOW - 1_000,
    ...change,
  };
}

const skip = (records: SkillProposalRecord[], change: object = {}) =>
  skipBecauseOfEarlierDrafts({
    taskId: "task-1",
    kind: "corrected",
    topic: "Reconcile monthly invoices",
    records,
    now: NOW,
    ...change,
  });

describe("toolOverlap", () => {
  it("is the shared part of both tool sets", () => {
    expect(toolOverlap(["a", "b"], ["b", "a"])).toBe(1);
    expect(toolOverlap(["a", "b", "c"], ["a", "b", "d"])).toBe(0.5);
    expect(toolOverlap(["a", "b"], ["b", "c"])).toBeCloseTo(1 / 3);
    expect(toolOverlap(["Read_File", "read_file "], ["read_file"])).toBe(1);
  });

  it("never matches tasks without tools", () => {
    expect(toolOverlap([], [])).toBe(0);
    expect(toolOverlap(["a"], [])).toBe(0);
  });
});

describe("similarSuccesses", () => {
  const everyone = () => true;

  it("counts other tasks with a similar request and at least half the same tools", () => {
    const others = [
      success("task-1"),
      success("same"),
      success("half", { toolsUsed: ["read_file"] }),
      success("other-tools", { toolsUsed: ["read_file", "browser_navigate", "browser_click"] }),
      success("other-request", { title: "Plan the offsite", request: "Plan the team offsite" }),
    ];
    expect(similarSuccesses(success("task-1"), others, everyone).map((s) => s.taskId)).toEqual([
      "same",
      "half",
    ]);
  });

  it("leaves out tasks the person did not type, such as scheduled runs", () => {
    const others = [success("typed"), success("scheduled"), success("heartbeat")];
    const typed = (taskId: string) => taskId === "typed";
    expect(similarSuccesses(success("task-1"), others, typed).map((s) => s.taskId)).toEqual([
      "typed",
    ]);
  });

  it("compares requests in other languages", () => {
    const turkish = { title: "Aylık faturaları düzenle", request: "Aylık faturaları düzenle" };
    const others = [
      success("same", { title: "Faturaları düzenle", request: "Aylık faturaları düzenle lütfen" }),
      success("other", { title: "Toplantı özeti", request: "Toplantı notlarını özetle" }),
    ];
    expect(
      similarSuccesses(success("task-1", turkish), others, everyone).map((s) => s.taskId),
    ).toEqual(["same"]);
  });
});

describe("skipBecauseOfEarlierDrafts", () => {
  it("allows a draft when nothing speaks against it", () => {
    expect(skip([])).toBeNull();
    expect(
      skip([
        record({
          request: "Plan the offsite",
          draftSkill: { ...record().draftSkill, name: "Plan an offsite", description: "Offsites" },
        }),
      ]),
    ).toBeNull();
  });

  it("drafts once per task, whatever became of the draft", () => {
    for (const status of ["pending", "approved", "rejected"] as const) {
      const mine = record({ taskId: "task-1", status, rejectedAt: 1, request: "Plan the offsite" });
      expect(skip([mine])).toBe("drafted_for_this_task");
    }
  });

  it("offers a repeated task at most once in 24 hours", () => {
    const repeated = (age: number) =>
      record({
        reason: { kind: "repeated", count: 3 },
        createdAt: NOW - age,
        request: "Plan the offsite",
        draftSkill: { ...record().draftSkill, name: "Plan an offsite" },
      });
    expect(skip([repeated(1_000)], { kind: "repeated" })).toBe("offered_recently");
    expect(skip([repeated(REPEATED_OFFER_INTERVAL_MS)], { kind: "repeated" })).toBeNull();
    // A correction is not held back by it.
    expect(skip([repeated(1_000)])).toBeNull();
  });

  it("stays quiet for 30 days after Not now", () => {
    const declined = (age: number) => record({ status: "rejected", rejectedAt: NOW - age });
    expect(skip([declined(DECLINED_COOLDOWN_MS - 1)])).toBe("declined_recently");
    expect(skip([declined(DECLINED_COOLDOWN_MS)])).toBeNull();
  });

  it("does not repeat a draft that waits or was saved", () => {
    expect(skip([record()])).toBe("already_waiting");
    expect(skip([record({ status: "approved" })])).toBe("already_saved");
  });

  it("ignores the old automatic drafts nobody can approve", () => {
    expect(skip([record({ evidenceStatus: "unverified", taskId: undefined })])).toBeNull();
  });
});
