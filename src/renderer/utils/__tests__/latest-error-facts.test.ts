import { describe, expect, it } from "vitest";
import { diagnoseError } from "../../../shared/error-diagnosis";
import type { Task, TaskEvent } from "../../../shared/types";
import { latestErrorFacts } from "../latest-error-facts";

const REPORT =
  "Independent verification did not complete: the verifier timed out after 120s. The result is unverified. Retry the check to verify this work.";

const task = (overrides: Partial<Task> = {}): Task =>
  ({
    id: "t1",
    title: "Make a video",
    prompt: "Make a video",
    workspaceId: "w1",
    status: "failed",
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  }) as Task;

const errorEvent = (payload: Record<string, unknown>): TaskEvent =>
  ({ id: "e1", taskId: "t1", type: "error", timestamp: 1, payload }) as TaskEvent;

const providerError = errorEvent({
  message: "Request timed out.",
  providerReason: "timeout",
  providerType: "openai",
});

const categoryOf = (...args: Parameters<typeof latestErrorFacts>) =>
  diagnoseError(latestErrorFacts(...args)).category;

describe("latestErrorFacts", () => {
  const unverified = {
    failureClass: "required_verification",
    outcomeReason: "verification_with_incomplete_work",
    verificationReport: REPORT,
  } as Partial<Task>;

  it("is about the check that failed the task, not about an earlier provider error", () => {
    expect(categoryOf(task({ ...unverified, error: REPORT }), [providerError])).toBe(
      "check_timeout",
    );
  });

  it("knows it from the live update too, which carries no error text", () => {
    expect(categoryOf(task(unverified), [])).toBe("check_timeout");
    expect(
      categoryOf(task({ ...unverified, error: "Post-completion verifier did not complete" }), []),
    ).toBe("check_timeout");
  });

  it("does not read words in a failed check's report as the cause", () => {
    const report = "VERDICT: FAIL\nThe page still shows a network timeout.";
    expect(categoryOf(task({ ...unverified, verificationReport: report, error: report }), [])).toBe(
      "unverified",
    );
  });

  it("uses the current run's error, with what the provider said", () => {
    expect(categoryOf(task({ error: "Request timed out." }), [providerError])).toBe("timeout");
    // A later turn that fails keeps its own cause, whatever an older check reported.
    expect(
      categoryOf(
        task({ error: "429", verificationReport: REPORT, outcomeReason: "provider_quota" }),
        [errorEvent({ message: "429 Too Many Requests", providerReason: "rate_limited" })],
      ),
    ).toBe("rate_limited");
  });

  it("leaves out an error from an earlier run", () => {
    const facts = latestErrorFacts(
      task({ runId: "run-2", error: "Tool grep timed out after 30s" }),
      [errorEvent({ ...providerError.payload, taskRunId: "t1" })],
    );
    expect(facts.providerReason).toBeUndefined();
    expect(diagnoseError(facts).category).toBe("step_timeout");
  });

  it("copes without a task", () => {
    expect(latestErrorFacts(null, []).message).toBe("");
  });
});
