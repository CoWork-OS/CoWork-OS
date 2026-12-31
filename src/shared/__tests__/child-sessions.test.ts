import { describe, expect, it } from "vitest";
import { buildChildSessionPrompt, splitChildSessionPrompt, startedFromOf } from "../child-sessions";

describe("child session prompts", () => {
  it("splits back into the task and its context", () => {
    const prompt = buildChildSessionPrompt(
      " Compare them.\n\nThen write it up. ",
      "See a.md\nand b.md ",
    );
    expect(splitChildSessionPrompt(prompt)).toEqual({
      task: "Compare them.\n\nThen write it up.",
      context: "See a.md\nand b.md",
    });
  });

  it("leaves a prompt without context whole", () => {
    expect(buildChildSessionPrompt("Compare them.", "  ")).toBe("Compare them.");
    expect(splitChildSessionPrompt("Compare them.")).toEqual({ task: "Compare them." });
  });
});

describe("startedFromOf", () => {
  it("accepts only a complete link", () => {
    const startedFrom = { taskId: "parent", kind: "asked" as const };
    expect(startedFromOf({ agentConfig: { startedFrom } })).toEqual(startedFrom);
    expect(
      startedFromOf({ agentConfig: { startedFrom: { taskId: "", kind: "asked" } } }),
    ).toBeUndefined();
    expect(
      startedFromOf({ agentConfig: { startedFrom: { taskId: "p", kind: "x" } } }),
    ).toBeUndefined();
    expect(startedFromOf(null)).toBeUndefined();
  });
});
