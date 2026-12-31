import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { getPath: vi.fn().mockReturnValue("/tmp"), getName: () => "CoWork OS", isPackaged: false },
}));

import { TaskExecutor } from "../executor";
import { buildStepAlignmentPrompt, parseMisalignedSteps } from "../step-intent-alignment";

type Any = any; // oxlint-disable-line typescript/no-explicit-any

const steps = [
  { id: "1", description: "Inspect the workspace and its conventions", status: "pending" },
  { id: "2", description: "Rewrite the payment webhook", status: "pending" },
  { id: "3", description: "Verify the toggle", status: "pending", kind: "verification" },
];

function createExecutor(reply: string | Error, agentConfig: Any = { deepWorkMode: true }) {
  const executor = Object.create(TaskExecutor.prototype) as Any;
  executor.task = { id: "t", title: "Dark mode", prompt: "Add a dark mode toggle", agentConfig };
  executor.plan = { description: "Plan", steps: steps.map((step) => ({ ...step })) };
  executor.planRevisionCount = 0;
  executor.maxPlanRevisions = 5;
  executor.modelId = "model";
  executor.getNovelistConstraintContext = () => ({ preserveEstablishedUniverse: false });
  executor.getContractPrompt = () => "Add a dark mode toggle";
  executor.emitEvent = vi.fn();
  executor.updateTracking = vi.fn();
  executor.callLLMWithRetry = vi.fn(async (request: Any) => request(0));
  executor.createMessageWithTimeout = vi.fn(async () => {
    if (reply instanceof Error) throw reply;
    return { content: [{ type: "text", text: reply }], stopReason: "end_turn" };
  });
  executor.replaceCurrentStepWithRevision = vi.fn().mockReturnValue(true);
  return executor;
}

const flagged = JSON.stringify([
  { id: "2", reason: "Not asked for", replacements: ["Add the toggle to the settings page"] },
]);

describe("step-intent-alignment", () => {
  it("reviews the plan once and replaces only the step the model flags", async () => {
    const executor = createExecutor(flagged);
    const [first, second] = executor.plan.steps;

    expect(await executor.maybeRealignLowAlignmentStep(first)).toBe(false);
    expect(await executor.maybeRealignLowAlignmentStep(second)).toBe(true);

    expect(executor.createMessageWithTimeout).toHaveBeenCalledTimes(1);
    expect(executor.replaceCurrentStepWithRevision).toHaveBeenCalledExactlyOnceWith(
      second,
      [{ description: "Add the toggle to the settings page", kind: "primary" }],
      "step_intent_realignment",
    );
    const prompt = executor.createMessageWithTimeout.mock.calls[0][0].messages[0].content[0].text;
    expect(prompt).toContain("Add a dark mode toggle");
    expect(prompt).toContain("Rewrite the payment webhook");
    expect(prompt).not.toContain("Verify the toggle");
  });

  it.each([
    ["an empty list", "[]"],
    ["a reply that is not JSON", "All steps look fine."],
    ["a failed call", new Error("rate limited")],
  ])("keeps the plan after %s", async (_name, reply) => {
    const executor = createExecutor(reply);
    for (const step of executor.plan.steps) {
      expect(await executor.maybeRealignLowAlignmentStep(step)).toBe(false);
    }
    expect(executor.createMessageWithTimeout).toHaveBeenCalledTimes(1);
  });

  it("makes no model call when the policy is off", async () => {
    const executor = createExecutor(flagged, {});
    expect(await executor.maybeRealignLowAlignmentStep(executor.plan.steps[1])).toBe(false);
    expect(executor.createMessageWithTimeout).not.toHaveBeenCalled();
    expect(executor.emitEvent).not.toHaveBeenCalled();
  });

  it("ignores ids that are not in the plan and entries without a usable shape", () => {
    const reply = 'Result: [{"id":"9","replacements":["Some other step"]}, null, {"id":2}]';
    expect(parseMisalignedSteps(reply, steps)).toEqual([
      { stepId: "2", reason: "", replacements: [] },
    ]);
  });

  it("includes the step's work only when it is given", () => {
    expect(buildStepAlignmentPrompt("Task", steps, "Touched paths:\na.md")).toContain("a.md");
    expect(buildStepAlignmentPrompt("Task", steps)).not.toContain("has run");
  });
});
