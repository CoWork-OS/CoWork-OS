import { describe, expect, it } from "vitest";
import type { AttentionItem } from "../../../shared/attention";
import { activeDeferrals, deferrableQuestions, DEFER_MINUTES } from "../useDeferredQuestions";

const now = 1_800_000_000_000;
const until = now + DEFER_MINUTES * 60_000;
const question = {
  taskId: "task",
  id: "question:1",
  kind: "question",
  urgent: true,
} as AttentionItem;
const saved = new Map([[question.id, until]]);

describe("work question deferral", () => {
  it("expires at the displayed time and does not apply to a new question in the same task", () => {
    const active = deferrableQuestions([question], now);
    expect(activeDeferrals(active, saved, now).get("task")).toBe(until);
    expect(activeDeferrals(active, saved, until).size).toBe(0);
    const changed = deferrableQuestions([{ ...question, id: "question:2" }], now);
    expect(activeDeferrals(changed, saved, now).size).toBe(0);
    expect(activeDeferrals(new Map(), saved, now).size).toBe(0);
  });

  it("does not suppress an approval, other concurrent question, high-risk or imminent decision", () => {
    const approval: AttentionItem = { ...question, id: "approval:2", kind: "approval" };
    for (const items of [
      [approval],
      [question, approval],
      [approval, question],
      [question, { ...question, id: "question:2" }],
      [{ ...question, approvalDecision: true }],
      [{ ...question, risk: "high" }],
      [{ ...question, dueAt: until }],
    ] as AttentionItem[][]) {
      expect(deferrableQuestions(items, now).size).toBe(0);
    }
  });
});
