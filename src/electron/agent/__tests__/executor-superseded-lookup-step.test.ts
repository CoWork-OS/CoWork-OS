import { describe, expect, it } from "vitest";
import { TaskExecutor } from "../executor";

type PlanStepStub = { id: string; description: string; status: string; kind?: string };

function executorWithPlan(
  steps: PlanStepStub[],
  mode: "mutation_required" | "analysis_only" = "analysis_only",
  recoveredIds: string[] = [],
): Any {
  const executor = Object.create(TaskExecutor.prototype) as Any;
  executor.plan = { description: "Plan", steps };
  executor.resolveStepExecutionContract = () => ({ mode, targetPaths: [] });
  executor.getRecoveredFailureStepIdSet = () => new Set(recoveredIds);
  return executor;
}

function isSuperseded(
  steps: PlanStepStub[],
  stepId: string,
  mode: "mutation_required" | "analysis_only" = "analysis_only",
  recoveredIds: string[] = [],
): boolean {
  return executorWithPlan(steps, mode, recoveredIds).isFailedLookupStepSupersededByVerification(
    steps.find((step) => step.id === stepId),
  );
}

const plan = (firstStatus: string, verificationStatus = "completed") => [
  {
    id: "1",
    description: "Inspect `/app/code.png` and extract the pseudocode",
    status: firstStatus,
    kind: "primary",
  },
  {
    id: "2",
    description: "Write the computed value to `/app/output.txt`",
    status: "completed",
    kind: "primary",
  },
  {
    id: "3",
    description: "Verify: `/app/output.txt` holds the value. (verification only).",
    status: verificationStatus,
    kind: "verification",
  },
];

describe("a failed lookup step the later check made good", () => {
  it("stops counting when every later step finished and a check passed", () => {
    expect(isSuperseded(plan("failed"), "1")).toBe(true);
  });

  it("still counts when a later step did not finish", () => {
    expect(isSuperseded(plan("failed", "failed"), "1")).toBe(false);
  });

  it("still counts when the step had to write a file", () => {
    expect(isSuperseded(plan("failed"), "1", "mutation_required")).toBe(false);
  });

  it("does not apply to the check itself", () => {
    expect(isSuperseded(plan("completed", "failed"), "3")).toBe(false);
  });

  it("does not apply when no later step checks anything", () => {
    expect(
      isSuperseded(
        [
          { id: "1", description: "Inspect the image", status: "failed", kind: "primary" },
          { id: "2", description: "Write the value", status: "completed", kind: "primary" },
        ],
        "1",
      ),
    ).toBe(false);
  });

  const repairedPlan = (recheckStatus: string) => [
    { id: "1", description: "Inspect the decoder", status: "failed", kind: "primary" },
    { id: "2", description: "Write `/app/data.comp`", status: "completed", kind: "primary" },
    { id: "3", description: "Verify: the output matches", status: "failed", kind: "verification" },
    { id: "4", description: "Repair the delivered work", status: "completed", kind: "recovery" },
    {
      id: "5",
      description: "Verify the repaired deliverable",
      status: recheckStatus,
      kind: "verification",
    },
    { id: "6", description: "Summarize the work", status: "completed", kind: "primary" },
  ];

  it("stops counting when a failed check was repaired and the recheck passed", () => {
    expect(isSuperseded(repairedPlan("completed"), "1", "analysis_only", ["3"])).toBe(true);
  });

  it("still counts when the failed check was not recovered", () => {
    expect(isSuperseded(repairedPlan("completed"), "1")).toBe(false);
  });

  it("still counts when the recheck failed", () => {
    expect(isSuperseded(repairedPlan("failed"), "1", "analysis_only", ["3", "5"])).toBe(false);
  });

  it("stops counting for two failed lookups before the same passing check", () => {
    const steps = [
      { id: "0", description: "Locate the program", status: "failed", kind: "primary" },
      ...plan("failed"),
    ];
    expect(isSuperseded(steps, "0")).toBe(true);
  });

  it("no longer makes the finished task a partial result", () => {
    const executor = executorWithPlan(plan("failed"), "analysis_only", ["1"]);
    expect(executor.getResolvedRecoveredFailureStepIds()).toEqual(["1"]);
    expect(executor.getWaivableFailedStepIdsAtCompletion()).toEqual([]);
  });
});
