import { describe, expect, it } from "vitest";
import { taskModelOptionsFor } from "../task-model-options";

const modelOptions = { reasoningEffort: "low" as const, contextWindow: 65_536 };
const pinned = {
  providerType: "openai-compatible" as const,
  modelKey: "glm-5.3-flash",
  modelPinned: true,
  modelOptions,
};

describe("taskModelOptionsFor", () => {
  it("returns the options for the pinned model only", () => {
    expect(
      taskModelOptionsFor(pinned, { providerType: "openai-compatible", modelKey: "glm-5.3-flash" }),
    ).toBe(modelOptions);
    expect(
      taskModelOptionsFor(pinned, { providerType: "openrouter", modelKey: "glm-5.3-flash" }),
    ).toBeUndefined();
    expect(
      taskModelOptionsFor(pinned, { providerType: "openai-compatible", modelKey: "other" }),
    ).toBeUndefined();
  });

  it("ignores options on a task without a pin", () => {
    expect(
      taskModelOptionsFor(
        { ...pinned, modelPinned: undefined },
        { providerType: "openai-compatible", modelKey: "glm-5.3-flash" },
      ),
    ).toBeUndefined();
    expect(taskModelOptionsFor(undefined, pinned)).toBeUndefined();
  });
});
