import { describe, expect, it } from "vitest";
import type { LLMSettings } from "../../agent/llm/provider-factory";
import { withLocalModel, withoutLocalModel } from "../selection";

const small = { id: "small", name: "Small", summary: "Quick" };
const large = { id: "large", name: "Large", summary: "Capable" };
const before = {
  providerType: "anthropic",
  modelKey: "sonnet",
  anthropic: { apiKey: "key" },
  customProviders: { "hf-agents": { baseUrl: "http://127.0.0.1:1", model: "x" } },
} as unknown as LLMSettings;
const saved = (settings: LLMSettings) => settings.customProviders?.["this-computer"];

describe("downloaded models in the model settings", () => {
  it("selects the new model and keeps every other setting", () => {
    const after = withLocalModel(before, small);
    expect(after).toMatchObject({ ...before, providerType: "this-computer" });
    expect(saved(after)).toEqual({
      model: "small",
      strongModelKey: "small",
      cheapModelKey: "small",
      cachedModels: [{ key: "small", displayName: "Small", description: "Quick" }],
    });
  });

  it("lists each downloaded model once", () => {
    const after = withLocalModel(withLocalModel(withLocalModel(before, small), large), small);
    expect(saved(after)?.model).toBe("small");
    expect(saved(after)?.cachedModels?.map((model) => model.key)).toEqual(["large", "small"]);
  });

  it("goes on with another downloaded model when the selected one is removed", () => {
    const both = withLocalModel(withLocalModel(before, small), large);
    const after = withoutLocalModel(both, "large", () => "anthropic");
    expect(after.providerType).toBe("this-computer");
    expect(saved(after)).toMatchObject({ model: "small", cheapModelKey: "small" });
  });

  it("goes back to another provider when the last one is removed", () => {
    const after = withoutLocalModel(withLocalModel(before, small), "small", () => "anthropic");
    expect(after.providerType).toBe("anthropic");
    expect(after.customProviders).toEqual(before.customProviders);
  });

  it("leaves another selected provider alone", () => {
    const settings = { ...withLocalModel(before, small), providerType: "anthropic" } as LLMSettings;
    const after = withoutLocalModel(settings, "small", () => {
      throw new Error("not asked");
    });
    expect(after.providerType).toBe("anthropic");
    expect(withoutLocalModel(before, "small", () => null)).toBe(before);
  });
});
