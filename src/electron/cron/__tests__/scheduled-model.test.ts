import { afterEach, expect, it, vi } from "vitest";
import { LLMProviderFactory } from "../../agent/llm/provider-factory";
import { scheduledModelProblem } from "../scheduled-model";

afterEach(() => vi.restoreAllMocks());

it("names the provider that is missing, and nothing when it is connected", () => {
  vi.spyOn(LLMProviderFactory, "getAvailableProviders").mockReturnValue([
    { type: "openai", name: "OpenAI", configured: true },
    { type: "gemini", name: "Google Gemini", configured: false },
  ]);
  expect(scheduledModelProblem({ providerType: "openai", modelKey: "gpt-a" })).toBeUndefined();
  expect(scheduledModelProblem({ providerType: "gemini", modelKey: "flash" })).toContain(
    "Google Gemini isn't connected, so flash can't run",
  );
});
