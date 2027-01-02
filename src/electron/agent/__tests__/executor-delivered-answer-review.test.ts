import { describe, expect, it } from "vitest";

import { TaskExecutor } from "../executor";

interface ReviewStub {
  replies: string[];
  calls: number;
  lastPrompt: string;
  events: Array<Record<string, unknown>>;
}

function executorForReview(
  overrides: Record<string, unknown> = {},
  reply = "MET",
): { executor: Any; stub: ReviewStub } {
  const stub: ReviewStub = { replies: [], calls: 0, lastPrompt: "", events: [] };
  const executor: Any = Object.create(TaskExecutor.prototype);
  Object.assign(executor, {
    cancelled: false,
    softDeadlineTriggered: false,
    wrapUpRequested: false,
    task: { id: "task-1", agentConfig: {} },
    plan: { steps: [{ id: "1", status: "completed", description: "Do the work" }] },
    modelId: "test-model",
    logTag: "[test]",
    getEffectiveExecutionMode: () => "execute",
    getUnmetVerificationRequirements: () => [],
    buildResultSummary: () => "Saved one candidate value.",
    getContractPrompt: () => "Recover the password and save it.",
    collectRunToolFailures: () => [],
    describeRunFiles: () => ["recovered_passwords.txt (22 bytes)"],
    extractTextFromLLMContent: () => stub.replies.shift() ?? reply,
    updateTracking: () => {},
    emitEvent: (type: string, payload: Record<string, unknown>) => {
      stub.events.push({ type, ...payload });
    },
    createMessageWithTimeout: async (request: Any) => {
      stub.lastPrompt = String(request.messages[0].content);
      return { content: [{ type: "text", text: reply }] };
    },
    callLLMWithRetry: async (requestFn: () => Promise<Any>) => {
      stub.calls += 1;
      return requestFn();
    },
    ...overrides,
  });
  return { executor, stub };
}

describe("reviewing the answer before a task completes", () => {
  it("records what the answer does not do", async () => {
    const { executor, stub } = executorForReview(
      {},
      "NOT_MET\nThe password was not recovered; the saved value was made up.",
    );

    await executor.reviewDeliveredAnswer();

    expect(stub.calls).toBe(1);
    expect(executor.deliveredAnswerShortfall).toBe(
      "The password was not recovered; the saved value was made up.",
    );
    expect(stub.lastPrompt).toContain("Recover the password and save it.");
    expect(stub.events).toContainEqual(
      expect.objectContaining({ metric: "final_answer_review", verdict: "not_met" }),
    );
  });

  it("shows the review that a failed command was followed by one that worked", async () => {
    const { executor, stub } = executorForReview({
      collectRunToolFailures: () => ["run_command: Python was not found"],
      commandOutcomes: [
        { runId: "other-run", command: "echo earlier", passed: true, output: "earlier" },
        { runId: "task-1", command: "python3 sum.py", passed: false, output: "not found" },
        { runId: "task-1", command: "Import-Csv orders.csv", passed: true, output: "TOTAL: 12" },
      ],
    });

    await executor.reviewDeliveredAnswer();

    expect(stub.lastPrompt).toContain("[failed] python3 sum.py");
    expect(stub.lastPrompt).toContain('[passed] Import-Csv orders.csv Output ends: "TOTAL: 12"');
    expect(stub.lastPrompt).not.toContain("echo earlier");
  });

  it("records nothing when the answer does what was asked", async () => {
    const { executor } = executorForReview({}, "MET");

    await executor.reviewDeliveredAnswer();

    expect(executor.deliveredAnswerShortfall).toBe("");
  });

  it("runs once per run", async () => {
    const { executor, stub } = executorForReview({}, "MET");

    await executor.reviewDeliveredAnswer();
    await executor.reviewDeliveredAnswer();

    expect(stub.calls).toBe(1);
  });

  it("leaves a run that already reports failed work alone", async () => {
    const { executor, stub } = executorForReview({
      plan: { steps: [{ id: "1", status: "failed", description: "Do the work" }] },
    });

    await executor.reviewDeliveredAnswer();

    expect(stub.calls).toBe(0);
    expect(executor.deliveredAnswerShortfall).toBeUndefined();
  });

  it("leaves a run whose final check already reported a problem alone", async () => {
    const { executor, stub } = executorForReview({
      getUnmetVerificationRequirements: () => [{ stepId: "2", finding: "The totals disagree" }],
    });

    await executor.reviewDeliveredAnswer();

    expect(stub.calls).toBe(0);
  });

  it("does not review a sub-agent's work", async () => {
    const { executor, stub } = executorForReview({
      task: { id: "task-1", agentConfig: { temporary: true } },
    });

    await executor.reviewDeliveredAnswer();

    expect(stub.calls).toBe(0);
  });

  it("does not review a run that is finishing early", async () => {
    const { executor, stub } = executorForReview({ wrapUpRequested: true });

    await executor.reviewDeliveredAnswer();

    expect(stub.calls).toBe(0);
  });

  it("finishes the run as before when the review itself fails", async () => {
    const { executor } = executorForReview({
      callLLMWithRetry: async () => {
        throw new Error("provider is down");
      },
    });

    await executor.reviewDeliveredAnswer();

    expect(executor.deliveredAnswerShortfall).toBe("");
  });

  describe("the run's own provider stop", () => {
    /** The review goes through the real retry loop, and its request ends as given. */
    async function stopAfterReview(before: string | undefined, request: () => Promise<Any>) {
      const task: Any = { id: "task-1", agentConfig: {}, providerStop: before };
      const { executor } = executorForReview({
        task,
        provider: { type: "openrouter" },
        reportUsageLimit: () => {},
        recordObservedOutputThroughput: () => {},
        failoverToNextProvider: () => false,
        createMessageWithTimeout: request,
      });
      delete executor.callLLMWithRetry;
      await executor.reviewDeliveredAnswer();
      return task.providerStop;
    }
    const timeOut = async () => {
      throw new Error("LLM request timed out after 120000ms");
    };

    it.each([undefined, "end_turn", "max_tokens"])(
      "stays %s when the review times out",
      async (before) => {
        expect(await stopAfterReview(before, timeOut)).toBe(before);
      },
    );

    it("is not replaced by a review that was cut off", async () => {
      const cutOff = async () => ({
        content: [{ type: "text", text: "MET" }],
        stopReason: "max_tokens",
      });
      expect(await stopAfterReview("end_turn", cutOff)).toBe("end_turn");
    });

    it("still records a refusal", async () => {
      const refused = async () => ({ content: [], stopReason: "refusal" });
      expect(await stopAfterReview("end_turn", refused)).toBe("refusal");
    });
  });
});

describe("what the user is told about a shortfall", () => {
  function notesFor(shortfall: string): string {
    const executor: Any = Object.create(TaskExecutor.prototype);
    Object.assign(executor, {
      deliveredAnswerShortfall: shortfall,
      completionVerificationMetadata: undefined,
      plan: { steps: [{ id: "1", status: "completed", description: "Do the work" }] },
      getUnmetVerificationRequirements: () => [],
      getResolvedRecoveredFailureStepIds: () => [],
    });
    return executor.buildCompletionNotes({
      terminalStatus: "partial_success",
      waivedStepIds: [],
    });
  }

  it("opens the notes with what the delivered work does not do", () => {
    expect(notesFor("The saved password was made up.")).toContain(
      "- The saved password was made up.",
    );
  });

  it("adds nothing when the review found nothing", () => {
    expect(notesFor("")).toBe("");
  });
});
