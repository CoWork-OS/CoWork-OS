import { describe, expect, it } from "vitest";
import { TaskExecutor } from "../executor";

function isSuperseded(
  steps: Array<{ id: string; description: string; status: string; kind?: string }>,
  stepId: string,
  mode: "mutation_required" | "analysis_only" = "analysis_only",
): boolean {
  const executor = Object.create(TaskExecutor.prototype) as Any;
  executor.plan = { description: "Plan", steps };
  executor.resolveStepExecutionContract = () => ({ mode, targetPaths: [] });
  return (TaskExecutor as Any).prototype.isFailedLookupStepSupersededByVerification.call(
    executor,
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
});
