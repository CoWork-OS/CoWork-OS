import { describe, expect, it } from "vitest";
import { AgentConfigSchema } from "../../electron/utils/validation";
import { buildDirectTaskArgs, parseArgs } from "../main";
import { assertEffortSupported, resolveRunModelSettings } from "../run-model-options";

describe("resolveRunModelSettings", () => {
  it("changes nothing when no flag is passed", () => {
    expect(resolveRunModelSettings({})).toBeUndefined();
    expect(resolveRunModelSettings({ replayReasoning: false })).toBeUndefined();
  });

  it("turns the flags into task settings the task schema accepts", () => {
    const settings = resolveRunModelSettings({
      effort: " High ",
      contextWindow: "202752",
      maxOutputTokens: "65536",
      replayReasoning: true,
    });

    expect(settings).toEqual({
      modelOptions: { reasoningEffort: "high", contextWindow: 202_752, replayReasoning: true },
      maxTokens: 65_536,
    });
    expect(AgentConfigSchema.parse(settings)).toEqual(settings);
  });

  it("refuses values it cannot read instead of running with the default", () => {
    expect(() => resolveRunModelSettings({ effort: "" })).toThrow("--effort must be one of");
    expect(() => resolveRunModelSettings({ effort: "extreme" })).toThrow("--effort must be one of");
    for (const contextWindow of ["", "200k", "-1", "4095", "1e6", "10000001"]) {
      expect(() => resolveRunModelSettings({ contextWindow })).toThrow("--context-window must be");
    }
    for (const maxOutputTokens of ["", "0", "1.5", "1000001"]) {
      expect(() => resolveRunModelSettings({ maxOutputTokens })).toThrow(
        "--max-output-tokens must be",
      );
    }
  });
});

describe("assertEffortSupported", () => {
  it("refuses an effort only for providers that would ignore it", () => {
    const settings = resolveRunModelSettings({ effort: "low" });
    expect(() => assertEffortSupported(settings, "ollama")).toThrow("not supported");
    expect(() => assertEffortSupported(settings, "openai-compatible")).not.toThrow();
    expect(() =>
      assertEffortSupported(resolveRunModelSettings({ contextWindow: "32768" }), "ollama"),
    ).not.toThrow();
  });
});

describe("cowork run model flags", () => {
  it("passes them to the direct runner, also without a value", () => {
    const args = buildDirectTaskArgs(
      parseArgs(["run", "hi", "--effort", "low", "--replay-reasoning", "--context-window"]),
      "hi",
    );
    expect(args.slice(-5)).toEqual([
      "--effort",
      "low",
      "--context-window",
      "",
      "--replay-reasoning",
    ]);
  });
});

describe("cowork run --no-step-limit", () => {
  it("reaches the direct runner only when asked for", () => {
    expect(buildDirectTaskArgs(parseArgs(["run", "hi"]), "hi")).not.toContain("--no-step-limit");
    expect(buildDirectTaskArgs(parseArgs(["run", "hi", "--no-step-limit"]), "hi")).toContain(
      "--no-step-limit",
    );
    expect(AgentConfigSchema.parse({ noStepLimit: true })).toEqual({ noStepLimit: true });
  });
});

describe("cowork run --keep-background", () => {
  it("reaches the direct runner only when asked for", () => {
    expect(buildDirectTaskArgs(parseArgs(["run", "hi"]), "hi")).not.toContain("--keep-background");
    expect(buildDirectTaskArgs(parseArgs(["run", "hi", "--keep-background"]), "hi")).toContain(
      "--keep-background",
    );
  });
});
