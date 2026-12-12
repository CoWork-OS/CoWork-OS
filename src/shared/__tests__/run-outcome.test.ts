import { describe, expect, it } from "vitest";
import { classifyRunOutcome, decideRunOutcome } from "../run-outcome";
import { describeOutcomeFollowUp } from "../run-outcome-presentation";

describe("run outcome contract", () => {
  it("explains how to continue after a change was saved before the worker stopped", () => {
    const task = {
      status: "completed",
      terminalStatus: "needs_user_action",
      outcomeReason: "review_before_replay",
    };
    const outcome = classifyRunOutcome(task);
    expect(outcome).toMatchObject({ nextAction: "review", exitCode: 3, canAdvance: false });
    expect(describeOutcomeFollowUp(task, outcome)).toBe(
      "A change was recorded before the task stopped. Check it, then send a follow-up for any remaining work.",
    );
  });
  it.each([
    ["completed", "ok", "verified", 0],
    ["completed", undefined, "legacy", 0],
    ["completed", "unexpected", "failed", 1],
    ["completed", "partial_success", "partial", 1],
    ["completed", "needs_user_action", "needs_action", 3],
    ["completed", "failed", "failed", 1],
    ["cancelled", "ok", "cancelled", 1],
    ["failed", "ok", "failed", 1],
    ["interrupted", "resume_available", "interrupted", 1],
    ["blocked", "awaiting_verification", "waiting", null],
    ["completed", "awaiting_verification", "waiting", null],
    ["paused", "needs_user_action", "waiting", null],
    ["executing", undefined, "active", null],
  ] as const)("projects %s / %s", (status, terminalStatus, kind, exitCode) => {
    expect(classifyRunOutcome({ status, terminalStatus })).toMatchObject({
      kind,
      exitCode,
      canAdvance: kind === "verified",
      successful: kind === "verified",
    });
  });
  it("keeps a closed decision distinct from a wait", () => {
    expect(
      classifyRunOutcome({ status: "completed", terminalStatus: "needs_user_action" }).nextAction,
    ).toBe("review");
    expect(
      classifyRunOutcome({ status: "paused", terminalStatus: "needs_user_action" }).nextAction,
    ).toBe("respond");
  });
  it("never verifies unmet checks, unobserved writes or an explicit stop", () => {
    const input = { requestedStatus: "completed", terminalStatus: "ok" } as const;
    expect(
      decideRunOutcome({ ...input, checks: [{ id: "report", state: "missing", required: true }] }),
    ).toMatchObject({ status: "failed", failureClass: "required_contract", remaining: ["report"] });
    expect(decideRunOutcome({ ...input, unresolvedEffects: ["send"] })).toMatchObject({
      terminalStatus: "needs_user_action",
      remaining: ["send"],
      nextAction: "reconcile",
    });
    expect(
      decideRunOutcome({ ...input, requestedStatus: "cancelled", unresolvedEffects: ["send"] }),
    ).toMatchObject({
      status: "cancelled",
      remaining: ["send"],
    });
    expect(decideRunOutcome({ ...input, providerStop: "refusal" }).status).toBe("failed");
    expect(decideRunOutcome({ ...input, providerStop: "max_tokens" }).terminalStatus).toBe(
      "partial_success",
    );
    expect(
      decideRunOutcome({
        ...input,
        checks: [{ id: "optional", state: "missing", required: false }],
      }).terminalStatus,
    ).toBe("partial_success");
  });
  it("treats a missing mandatory verifier as a retryable verification failure", () => {
    const result = decideRunOutcome({ requestedStatus: "completed", verification: "unavailable" });
    expect(result).toMatchObject({
      status: "failed",
      terminalStatus: "failed",
      failureClass: "required_verification",
      nextAction: "retry_verification",
    });
    expect(classifyRunOutcome(result).kind).toBe("verification_failed");
  });
  it("offers only actions the saved run can accept", () => {
    const failed = {
      status: "failed",
      terminalStatus: "failed",
      failureClass: "required_verification",
      outcomeReason: "verification_failed",
    };
    expect(classifyRunOutcome(failed).nextAction).toBe("retry_verification");
    expect(classifyRunOutcome({ ...failed, parentTaskId: "another" }).nextAction).toBe("review");
    expect(classifyRunOutcome({ ...failed, providerStop: "refusal" }).nextAction).toBe("review");
    expect(classifyRunOutcome({ ...failed, outcomeReason: undefined }).nextAction).toBe("review");
    expect(
      decideRunOutcome({ requestedStatus: "cancelled", unresolvedEffects: ["send"] }).nextAction,
    ).toBe("reconcile");
    expect(
      decideRunOutcome({ requestedStatus: "failed", unresolvedEffects: ["send"] }).nextAction,
    ).toBe("reconcile");
  });

  it("does not mark an invalidated result as clean even when the stored flag says ok", () => {
    for (const fields of [
      { outcomeReason: "tool_outcome_unknown" },
      { outcomeReason: "ledger_unavailable" },
      { verificationVerdict: "FAIL" },
      { verificationVerdict: "PARTIAL" },
      { failureClass: "contract_unmet_write_required" },
      { providerStop: "refusal" },
      { providerStop: "transport_error" },
      { providerStop: "empty" },
      { providerStop: "malformed" },
      { providerStop: "max_tokens" },
    ]) {
      expect(
        classifyRunOutcome({ status: "completed", terminalStatus: "ok", ...fields }).canAdvance,
      ).toBe(false);
    }
  });
});
