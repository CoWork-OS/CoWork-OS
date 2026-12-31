import { describe, expect, it } from "vitest";
import type { Task } from "../../../shared/types";
import { reviewAgentLabel } from "../review-agent-label";

const label = (agentConfig: object) => reviewAgentLabel({ agentConfig } as Task);
const claude = { kind: "acpx", agent: "claude" };

describe("the name of the agent behind a candidate", () => {
  it("uses the names from the model picker", () => {
    expect(label({ providerType: "openai", modelKey: "gpt-6.3-astra" })).toBe(
      "GPT-6.3 Astra · OpenAI",
    );
    expect(label({ providerType: "anthropic", modelKey: "opus-5-6" })).toBe("Claude Opus 5.6");
  });
  it("keeps the ID of a model it does not know", () => {
    expect(label({ providerType: "openrouter", modelKey: "lab/new-model-9" })).toBe(
      "lab/new-model-9 · OpenRouter",
    );
  });
  it("says which model Claude Code used, or that it used its default", () => {
    expect(label({ externalRuntime: { ...claude, model: "opus" } })).toBe("Claude Code · Opus 5.6");
    expect(label({ externalRuntime: claude })).toBe("Claude Code · default model");
  });
  it("has no label without a model or agent", () => {
    expect(label({})).toBeUndefined();
  });
});
