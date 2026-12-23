import { describe, expect, it } from "vitest";
import { decideTaskOutcome } from "../outcome-policy";

describe("evidence belongs to the current requirement", () => {
  it.each([0, 159, 160, 800])("keeps a failed write failed with %i characters", (length) => {
    expect(
      decideTaskOutcome({
        requestedStatus: "failed",
        failureClass: "contract_unmet_write_required",
        resultSummary: "x".repeat(length),
        bestKnownOutcome: { capturedAt: 1, confidence: "high", resultSummary: "y".repeat(900) },
      }),
    ).toMatchObject({ status: "failed", terminalStatus: "failed" });
  });
  it("accepts a short factual answer and preserves a declared partial result", () => {
    expect(
      decideTaskOutcome({ requestedStatus: "completed", resultSummary: "Yes." }).terminalStatus,
    ).toBe("ok");
    expect(
      decideTaskOutcome({
        requestedStatus: "completed",
        terminalStatus: "partial_success",
        resultSummary: "Draft.",
      }).terminalStatus,
    ).toBe("partial_success");
  });
});
