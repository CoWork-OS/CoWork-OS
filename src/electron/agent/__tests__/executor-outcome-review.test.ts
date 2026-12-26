import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskExecutor } from "../executor";
import { TurnOutputEvidence } from "../runtime/turn-output-evidence";

const MISSING_WAIT =
  "Step required tool contract was not satisfied. Missing successful calls for: wait_for_agent.";

let dir: string;
beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "outcome-review-")));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

interface StepResult {
  id: string;
  description: string;
  kind?: string;
  error?: string;
  mode?: string;
}

/** An executor whose steps end with the given results, and whose model gives `reply`. */
function executorWithResults(
  results: StepResult[],
  reply: string | Error,
  overrides: Record<string, unknown> = {},
) {
  const executor: Any = Object.create(TaskExecutor.prototype);
  const events: Array<Record<string, Any>> = [];
  const prompts: string[] = [];
  const steps = results.map(({ id, description, kind }) => ({
    id,
    description,
    kind: kind ?? "primary",
    status: "pending",
  }));
  Object.assign(executor, {
    task: { id: "task-1", title: "Marble video", prompt: "Make a marble video.", createdAt: 1 },
    workspace: {
      id: "ws",
      path: dir,
      permissions: { read: true, write: true, delete: true, network: true, shell: true },
    },
    daemon: { getTaskEvents: () => [], updateTask: vi.fn(), logEvent: vi.fn() },
    plan: { description: "Plan", steps },
    modelId: "test-model",
    logTag: "[test]",
    cancelled: false,
    softDeadlineTriggered: false,
    wrapUpRequested: false,
    planRevisionCount: 0,
    maxPlanRevisions: 5,
    globalTurnCount: 0,
    maxGlobalTurns: 100,
    artifactMutationLedger: {},
    stepContractReconciliationLedger: {},
    reliabilityContractReconciliationV3Enabled: true,
    recoveredFailureStepIds: new Set(),
    budgetConstrainedFailedStepIds: new Set(),
    blockingVerificationFailedStepIds: new Set(),
    nonBlockingVerificationFailedStepIds: new Set(),
    commandOutcomes: [],
    stepClosingReports: new Map([["scene", "The test frame is rendered and checked."]]),
    buildTaskOutputSummary: () => ({ created: ["clip.mp4"], outputCount: 1 }),
    buildResultSummary: () => "The finished video is saved as clip.mp4.",
    getSalesforceUpdateAudit: () => "",
    getEffectiveExecutionMode: () => "execute",
    canReadWorkspacePath: () => true,
    updateTracking: () => {},
    emitEvent: (type: string, payload: Record<string, Any>) => events.push({ type, ...payload }),
    resolveStepExecutionContract: (step: { id: string }) => ({
      mode: results.find((result) => result.id === step.id)?.mode ?? "analysis_only",
      targetPaths: [],
      requiredTools: new Set(),
    }),
    executeStep: async (step: Any) => {
      const error = results.find((result) => result.id === step.id)?.error;
      step.status = error ? "failed" : "completed";
      step.error = error;
      step.completedAt = Date.now();
    },
    createMessageWithTimeout: async (request: Any) => {
      prompts.push(String(request.messages[0].content));
      if (reply instanceof Error) throw reply;
      return { content: [{ type: "text", text: reply }] };
    },
    callLLMWithRetry: (call: () => Promise<Any>) => call(),
    ...overrides,
  });
  return { executor, events, prompts };
}

// The marble task of 2026-12-25: a finished, checked video, reported as
// "Completion blocked: unresolved mutation-required step(s): 2, 4".
const marble: StepResult[] = [
  {
    id: "scene",
    description: "Render one test frame",
    error: MISSING_WAIT,
    mode: "mutation_required",
  },
  { id: "render", description: "Render and download the video", mode: "mutation_required" },
  {
    id: "report",
    description: "Write the quality report",
    error: MISSING_WAIT,
    mode: "mutation_required",
  },
  { id: "verify", description: "Verify the video", kind: "verification" },
];

describe("a finished run with failed step checks", () => {
  it("completes when the evidence shows the work was delivered", async () => {
    fs.writeFileSync(path.join(dir, "clip.mp4"), "video bytes");
    const { executor, events, prompts } = executorWithResults(
      marble,
      "DELIVERED\nThe video exists and its check passed.",
    );

    await expect(executor.executePlan()).resolves.toBeUndefined();

    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("Missing successful calls for: wait_for_agent");
    expect(prompts[0]).toContain("clip.mp4 (11 bytes)");
    expect(prompts[0]).toContain("The test frame is rendered and checked.");
    // Nothing is left for the daemon's completion gate to block on.
    expect(executor.getRecoveredStepIdsForCompletion().sort()).toEqual(["report", "scene"]);
    expect(executor.getFailedMutationRequiredStepIdsAtCompletion()).toEqual([]);
    expect(executor.getWaivableFailedStepIdsAtCompletion()).toEqual([]);
    expect(executor.planCompletedEffectively).toBe(true);
    expect(events).toContainEqual(
      expect.objectContaining({ metric: "outcome_review", verdict: "delivered" }),
    );
  });

  it("still fails when the work was not delivered, and keeps the reason", async () => {
    const { executor } = executorWithResults(
      marble,
      "NOT_DELIVERED\nThe video was never rendered.",
    );

    await expect(executor.executePlan()).rejects.toThrow("mutation-required contract unmet");
    expect(executor.getFailedMutationRequiredStepIdsAtCompletion()).toEqual(["scene", "report"]);
    expect(executor.deliveredAnswerShortfall).toBe("The video was never rendered.");
  });

  it.each([
    ["the review can't run", new Error("provider down")],
    ["the reply has no verdict", "It seems fine."],
  ])("still fails when %s", async (_case, reply) => {
    const { executor } = executorWithResults(marble, reply);
    await expect(executor.executePlan()).rejects.toThrow("Task failed");
  });

  it.each([
    [
      "a checker's finding",
      {
        kind: "verification",
        error: "Verification failed: FAIL_BLOCKING — the score is 59, not 75.",
      },
    ],
    ["a refused permission", { error: "Tool run_command failed: User denied approval" }],
    ["a path outside the workspace", { error: "Path is outside workspace boundary" }],
    ["Plan mode", { error: "Plan contract conflict: writes are off", mode: "mutation_required" }],
  ])("never overrules %s", async (_case, failure) => {
    const { executor, prompts } = executorWithResults(
      [
        { id: "work", description: "Do the work" },
        { id: "failed", description: "Check the work", ...failure },
      ],
      "DELIVERED\nAll done.",
    );
    await expect(executor.executePlan()).rejects.toThrow();
    expect(prompts).toEqual([]);
  });

  it("does not ask when no step failed", async () => {
    const { executor, prompts } = executorWithResults(
      [{ id: "work", description: "Do the work" }],
      "NOT_DELIVERED\nNo.",
    );
    await executor.executePlan();
    expect(prompts).toEqual([]);
  });
});

describe("a finished run that a completion check would fail", () => {
  const guardError =
    "Task missing artifact evidence: expected an output artifact (.txt) but no matching created file was detected.";
  const done = [{ id: "work", description: "Do the work" }];

  it("completes when the evidence shows the work was delivered", async () => {
    const { executor } = executorWithResults(done, "DELIVERED\nThe file is there.", {
      getFinalResponseGuardError: () => guardError,
    });
    await executor.reviewCompletionGuard();
    expect(executor.overruledCompletionGuard).toBe(guardError);
  });

  it("still fails when it was not", async () => {
    const { executor } = executorWithResults(done, "NOT_DELIVERED\nThe file is missing.", {
      getFinalResponseGuardError: () => guardError,
    });
    await executor.reviewCompletionGuard();
    expect(executor.overruledCompletionGuard).toBeUndefined();
    expect(() => executor.finalizeTask("Done")).toThrow("Task missing artifact evidence");
  });

  it("leaves checks of sources and sums alone", async () => {
    const { executor, prompts } = executorWithResults(done, "DELIVERED\nFine.", {
      getFinalResponseGuardError: () => "Task missing source validation: read a dated source page.",
    });
    await executor.reviewCompletionGuard();
    expect(prompts).toEqual([]);
    expect(executor.overruledCompletionGuard).toBeUndefined();
  });
});

describe("a requested file that a command wrote", () => {
  const request = "Merge the sources and save the result as merged.json.";

  function executorAfterCommand(ranCommand: boolean) {
    const { executor } = executorWithResults([], "MET", {
      commandOutcomes: ranCommand
        ? [{ runId: "task-1", command: "python3 merge.py", passed: true }]
        : [],
    });
    const outputs = new TurnOutputEvidence(executor.workspace, request);
    return { executor, outputs };
  }

  it("counts as saved in this turn", () => {
    const { executor, outputs } = executorAfterCommand(true);
    const since = Date.now();
    fs.writeFileSync(path.join(dir, "merged.json"), '{"ok":true}');
    executor.observeCommandWrittenOutputs(outputs, since);
    expect(outputs.missing()).toEqual([]);
  });

  it("does not count when it is older than the turn", () => {
    const { executor, outputs } = executorAfterCommand(true);
    fs.writeFileSync(path.join(dir, "merged.json"), '{"ok":true}');
    executor.observeCommandWrittenOutputs(outputs, Date.now() + 60_000);
    expect(outputs.missing()).toEqual(["merged.json"]);
  });

  it("does not count when no command ran", () => {
    const { executor, outputs } = executorAfterCommand(false);
    fs.writeFileSync(path.join(dir, "merged.json"), '{"ok":true}');
    executor.observeCommandWrittenOutputs(outputs, 0);
    expect(outputs.missing()).toEqual(["merged.json"]);
  });
});
