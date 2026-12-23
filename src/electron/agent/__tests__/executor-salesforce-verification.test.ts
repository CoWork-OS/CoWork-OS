import { describe, expect, it } from "vitest";
import {
  needsSalesforceVerdictReview,
  salesforceUpdateAudit,
  scopeSalesforceReadback,
} from "../executor-salesforce-verification";

const id = "001000000000001AAA";
const prompt = `In Salesforce, update only the Description of Account ${id} to exactly "Test record".`;
const check = "Verify the read-back matches Description.";
const draft = "The built-in read-back confirmed the Description matches.\n\nOK";

function evidence() {
  const tool = "mcp_salesforce.update_record";
  const input = { object: "Account", id, fields: { Description: "Test record" } };
  const shared = { tool, taskRunId: "current", toolUseId: "one" };
  const claim = "Read-back matched 1 requested field.";
  const receipt = {
    status: "verified",
    checkedAt: 100,
    evidence: [{ source: `salesforce:Account:${id}`, claim }],
    summary: `Salesforce Account ${id}: ${claim}`,
  };
  return [
    { type: "tool_call" as const, payload: { ...shared, input } },
    {
      type: "tool_receipt_recorded" as const,
      payload: {
        ...receipt,
        taskRunId: "current",
        tool: "salesforce.update_record",
        observed: true,
        attemptId: "attempt",
      },
    },
    {
      type: "tool_result" as const,
      payload: {
        ...shared,
        envelope: { status: "success" },
        result: JSON.stringify({ ok: true, status: "created", receipt }),
      },
    },
  ];
}

describe("Salesforce read-back verdict recovery", () => {
  it("limits the final update claim to what this turn's receipt establishes", () => {
    const audit = () => salesforceUpdateAudit(evidence(), "current", prompt);
    const draft =
      'Description contains **"Test record"**, confirmed via the built-in read-back from the `update_record` call — all other fields were left untouched. [[1]]';
    const corrected = scopeSalesforceReadback(draft, audit);
    expect(corrected).toContain('**"Test record"**');
    expect(corrected).toContain("the read-back covered only the submitted fields. [[1]]");
    expect(scopeSalesforceReadback(corrected, audit)).toBe(corrected);
    expect(scopeSalesforceReadback("No other fields changed.", audit)).toBe(
      "The read-back covered only the submitted fields.",
    );
    expect(scopeSalesforceReadback(draft, () => "")).toBe(draft);
    for (const text of [
      'Description: "No other fields changed."',
      "I cannot confirm all other fields were unchanged.",
      "Other fields were changed. FAIL_BLOCKING",
    ]) {
      expect(scopeSalesforceReadback(text, audit)).toBe(text);
    }
  });

  it("binds a malformed verdict to this turn's verified update without exposing field values", () => {
    const audit = salesforceUpdateAudit(evidence(), "current", prompt);
    expect(audit).toContain("Description");
    expect(audit).not.toContain("Test record");
    expect(needsSalesforceVerdictReview(audit, check, draft)).toBe(true);
    expect(needsSalesforceVerdictReview(audit, "Verify the deck", draft)).toBe(false);
    expect(needsSalesforceVerdictReview("", check, draft)).toBe(false);
  });
  it("leaves other runs, targets, failed outcomes, stale evidence and multiple attempts alone", () => {
    const run = evidence();
    expect(salesforceUpdateAudit(run, "other", prompt)).toBe("");
    expect(salesforceUpdateAudit(run, "current", prompt.replace(id, "001000000000002AAA"))).toBe(
      "",
    );
    expect(
      salesforceUpdateAudit(run, "current", prompt.replace("Test record", "Other record")),
    ).toBe("");
    expect(salesforceUpdateAudit([...run, ...run], "current", prompt)).toBe("");
    expect(salesforceUpdateAudit(run.slice(1), "current", prompt)).toBe("");
    for (const [index, patch] of [
      [1, { observed: false }],
      [1, { checkedAt: 101 }],
      [1, { status: "contradicted" }],
      [1, { status: "unavailable" }],
      [1, { expiresAt: 0 }],
      [1, { taskRunId: "other" }],
      [2, { result: "not JSON" }],
      [2, { envelope: { status: "unknown" } }],
      [2, { toolUseId: "other" }],
    ] as const) {
      const bad = evidence();
      Object.assign(bad[index].payload, patch);
      expect(salesforceUpdateAudit(bad, "current", prompt)).toBe("");
    }
  });
  it.each([
    "FAIL_BLOCKING",
    "WARN_NON_BLOCKING",
    "PENDING_USER_ACTION",
    "read-back mismatch",
    "couldn't verify",
    "read-back failed",
    "unverified",
  ])("does not recheck %s even with a trailing OK", (failure) => {
    expect(needsSalesforceVerdictReview("receipt", check, failure + " " + draft)).toBe(false);
  });
});
