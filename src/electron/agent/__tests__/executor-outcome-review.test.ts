import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskExecutor } from "../executor";
import {
  VERIFICATION_RECHECK_STEP_DESCRIPTION,
  VERIFICATION_REPAIR_STEP_DESCRIPTION,
} from "../../../shared/generated-plan-steps";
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
  targetPaths?: string[];
  requiredTools?: string[];
  /** What the step's tools did. */
  run?: (executor: Any, stepId: string) => void;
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
    resolveStepExecutionContract: (step: { id: string }) => {
      const result = results.find((candidate) => candidate.id === step.id);
      return {
        mode: result?.mode ?? "analysis_only",
        targetPaths: result?.targetPaths ?? [],
        requiredTools: new Set(result?.requiredTools),
      };
    },
    executeStep: async (step: Any) => {
      const planned = results.find((result) => result.id === step.id);
      const error = planned?.error;
      planned?.run?.(executor, step.id);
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

// Early steps failed because their input did not exist yet, and the repair after the final check
// did all of their work.
describe("work that the repair step did", () => {
  const callTool = (
    executor: Any,
    stepId: string,
    tool: string,
    input: Any,
    result: Any = { success: true },
  ) =>
    executor.recordToolVerificationOutcome(tool, input, result, result?.success !== false, stepId);
  const saveFile = (executor: Any, stepId: string, tool: string, file: string) => {
    const saved = path.join(dir, file);
    fs.writeFileSync(saved, "bytes");
    executor.recordArtifactMutationLedgerEntry(saved, {
      stepId,
      tool,
      evidence: {
        tool_success: true,
        canonical_tool: tool,
        reported_path: saved,
        artifact_registered: true,
        fs_exists: true,
        mtime_after_step_start: true,
        size_bytes: 5,
      },
    });
  };
  const doTheWork = (executor: Any, stepId: string) => {
    callTool(
      executor,
      stepId,
      "gpu_preview",
      { machine: "gpu", path: "test.png" },
      { success: true, shown_to_user: ["previews/test.png"] },
    );
    callTool(
      executor,
      stepId,
      "gpu_run_command",
      { machine: "gpu", command: "python render.py" },
      { success: true, exitCode: 0, stdout: "144 frames rendered" },
    );
    callTool(
      executor,
      stepId,
      "gpu_download",
      { machine: "gpu", path: "lake.mp4" },
      { success: true, files: ["lake.mp4"] },
    );
    saveFile(executor, stepId, "gpu_download", "lake.mp4");
    callTool(
      executor,
      stepId,
      "run_command",
      { command: "ffmpeg -i lake.mp4 first.png" },
      { success: true, exitCode: 0 },
    );
    saveFile(executor, stepId, "run_command", "first.png");
    callTool(
      executor,
      stepId,
      "wait_for_agent",
      { task_id: "child" },
      {
        success: true,
        task_id: "child",
        title: "Frame checker",
        status: "completed",
        result_summary: "Both frames show rain on a lake.",
      },
    );
    callTool(
      executor,
      stepId,
      "analyze_image",
      { path: "first.png", prompt: "What does it show?" },
      { success: true, text: "A lake in the rain." },
    );
  };
  const failedEarly = "Missing successful calls for: gpu_download.";

  function planWith(overrides: Record<string, Partial<StepResult>> = {}): StepResult[] {
    const steps: StepResult[] = [
      {
        id: "render",
        description: "Render lake.mp4 on the GPU machine and download it",
        error: failedEarly,
        mode: "mutation_required",
        targetPaths: ["lake.mp4"],
        requiredTools: ["gpu_run_command", "gpu_download"],
      },
      {
        id: "frames",
        description: "Extract first.png and have a sub-agent and analyze_image check it",
        error: "Missing successful calls for: analyze_image.",
        mode: "mutation_required",
        targetPaths: ["first.png"],
        requiredTools: ["spawn_agent", "analyze_image"],
      },
      {
        id: "check",
        description: "Verify the video",
        kind: "verification",
        error: "Verification failed: FAIL_BLOCKING — lake.mp4 is missing.",
      },
      {
        id: "repair",
        description: VERIFICATION_REPAIR_STEP_DESCRIPTION,
        kind: "recovery",
        run: doTheWork,
      },
      { id: "recheck", description: VERIFICATION_RECHECK_STEP_DESCRIPTION, kind: "verification" },
    ];
    return steps.map((step) => ({ ...step, ...overrides[step.id] }));
  }
  const afterFinalCheck = () => ({ recoveredFailureStepIds: new Set(["check"]) });

  it("completes on the records alone when they show all of it", async () => {
    const { executor, prompts } = executorWithResults(
      planWith(),
      new Error("no model"),
      afterFinalCheck(),
    );

    await expect(executor.executePlan()).resolves.toBeUndefined();

    expect(prompts).toEqual([]);
    expect(executor.getRecoveredStepIdsForCompletion().sort()).toEqual([
      "check",
      "frames",
      "render",
    ]);
    expect(executor.getFailedMutationRequiredStepIdsAtCompletion()).toEqual([]);
  });

  it("accepts a render that did not run as the planned background job", async () => {
    const requiredTools = ["gpu_job_start", "gpu_job_wait", "gpu_download"];
    const { executor, prompts } = executorWithResults(
      planWith({ render: { requiredTools } }),
      new Error("no model"),
      afterFinalCheck(),
    );
    await expect(executor.executePlan()).resolves.toBeUndefined();
    expect(prompts).toEqual([]);
  });

  it("lets the review judge a refused upload that the repair went around, and other file names", async () => {
    const { executor, prompts } = executorWithResults(
      planWith({
        render: {
          targetPaths: [],
          error:
            "Tool gpu_upload failed: .cowork may hold keys or sign-ins, so it was not uploaded.",
        },
        frames: { targetPaths: ["frame-024.png"] },
      }),
      "DELIVERED: the results show it.",
      afterFinalCheck(),
    );
    await expect(executor.executePlan()).resolves.toBeUndefined();
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("so it was not uploaded");
  });

  it("shows the review the recorded results when the records can't settle it", async () => {
    // Steps that name no file: nothing ties the repair to them but the evidence as a whole.
    const { executor, prompts } = executorWithResults(
      planWith({ render: { targetPaths: [] }, frames: { targetPaths: [] } }),
      "DELIVERED: the video was rendered and both checks saw the scene.",
      afterFinalCheck(),
    );

    await expect(executor.executePlan()).resolves.toBeUndefined();

    expect(prompts).toHaveLength(1);
    const shown = [
      "step 4 [succeeded] gpu_preview",
      "144 frames rendered",
      "step 4 [succeeded] gpu_download",
      "step 4 [passed] ffmpeg -i lake.mp4 first.png",
      'step 4 [completed] sub-agent "Frame checker" Returned: "Both frames show rain on a lake."',
      "A lake in the rain.",
      "5. [completed check]",
    ];
    for (const text of shown) expect(prompts[0]).toContain(text);
    expect(prompts[0].indexOf("gpu_preview")).toBeLessThan(prompts[0].indexOf("gpu_run_command"));
    expect(executor.getFailedMutationRequiredStepIdsAtCompletion()).toEqual([]);
  });

  it.each<[string, Record<string, Partial<StepResult>>, Record<string, unknown>?]>([
    ["the repair did nothing", { repair: { run: undefined } }],
    ["the repair failed", { repair: { error: "Ran out of turns." } }],
    ["the re-check failed", { recheck: { error: "Verification failed: FAIL_BLOCKING — no." } }],
    [
      "a file is gone again",
      { recheck: { run: () => fs.rmSync(path.join(dir, "lake.mp4"), { force: true }) } },
    ],
    [
      "a required tool never ran in the repair",
      { render: { requiredTools: ["gpu_run_command", "send_email"] } },
    ],
    [
      "a planned background job never ran and no file came back from the machine",
      { frames: { requiredTools: ["gpu_job_start"] } },
    ],
    [
      "the sub-agent did not finish its work",
      {
        repair: {
          run: (executor, stepId) => {
            doTheWork(executor, stepId);
            executor.runToolOutcomes.succeeded.delete(`task-1|${stepId}|sub-agent`);
          },
        },
      },
    ],
    [
      "a check left a warning",
      {},
      { completionVerificationMetadata: { verificationOutcome: "warn_non_blocking" } },
    ],
  ])("still fails when %s", async (_case, changed, extra) => {
    const { executor } = executorWithResults(planWith(changed), "NOT_DELIVERED: not shown.", {
      ...afterFinalCheck(),
      ...extra,
    });
    await expect(executor.executePlan()).rejects.toThrow("Task failed");
    expect(executor.getFailedMutationRequiredStepIdsAtCompletion()).not.toEqual([]);
  });

  it.each([
    ["a refused permission", "Tool gpu_run_command failed: User denied approval"],
    ["a path outside the workspace", "Path is outside workspace boundary"],
  ])("never makes good %s", async (_case, error) => {
    const { executor, prompts } = executorWithResults(
      planWith({ render: { error } }),
      "DELIVERED: all done.",
      afterFinalCheck(),
    );
    await expect(executor.executePlan()).rejects.toThrow("Task failed");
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
