import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LOCAL_MODEL_EXECUTION_PROFILE_ID,
  isLocalInferenceProvider,
  resolveLocalModelExecutionProfile,
} from "../../runtime/local-model-execution-profile";
import { LLMProviderFactory, type LLMSettings } from "../provider-factory";
import { isTraceEnginePlanModel } from "../trace-engine-models";

const planModels = ["cloud/claude-code/sonnet", "cloud/codex/default", "cloud/sonnet"];
const otherModels = ["gemma4:e4b", "cloud/openai/gpt-4.1", "cloud/other-2/org/model"];

const reply = () => Response.json({ choices: [{ message: { content: "ok" } }] });
const create = (model: string) =>
  LLMProviderFactory.createProviderFromConfig({
    type: "trace-engine",
    model,
    providerApiKey: "test-key",
  });
const request = (model: string) => ({
  model,
  maxTokens: 64,
  system: "",
  messages: [{ role: "user" as const, content: "Hello" }],
});

afterEach(() => {
  vi.restoreAllMocks();
  LLMProviderFactory.clearCache();
});

describe("Trace Engine provider", () => {
  it("leaves Claude and ChatGPT plan models out of the model list", async () => {
    const settings: LLMSettings = {
      providerType: "trace-engine",
      modelKey: "default",
      customProviders: { "trace-engine": { apiKey: "test-key" } },
    };
    vi.spyOn(LLMProviderFactory, "loadSettings").mockImplementation(() =>
      structuredClone(settings),
    );
    vi.spyOn(LLMProviderFactory, "saveSettings").mockImplementation(() => undefined);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ data: [...otherModels, ...planModels].map((id) => ({ id })) }),
    );

    const models = await LLMProviderFactory.getCustomProviderModels("trace-engine");
    expect(models.map((model) => model.key)).toEqual([...otherModels, "default"]);
  });

  it.each(planModels)("refuses %s before anything is sent", async (model) => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(create(model).testConnection()).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining("Claude or ChatGPT plans"),
    });
    // The model of a single request counts, not only the one the client was made for.
    await expect(create("gemma4:e4b").createMessage(request(model))).rejects.toThrow(
      "Claude or ChatGPT plans",
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([...otherModels, "default"])("still sends %s", async (model) => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(reply());
    await create(model).createMessage(request(model));
    expect(JSON.parse(String(fetchSpy.mock.calls[0][1]?.body)).model).toBe(model);
    expect(isTraceEnginePlanModel(model)).toBe(false);
  });

  it("treats its models as local, except online ones and a server elsewhere", () => {
    const local = "http://127.0.0.1:47631/v1";
    expect(isLocalInferenceProvider("trace-engine")).toBe(true);
    expect(isLocalInferenceProvider("trace-engine", local, "gemma4:e4b")).toBe(true);
    expect(isLocalInferenceProvider("trace-engine", local, "default")).toBe(true);
    expect(isLocalInferenceProvider("trace-engine", local, "cloud/openai/gpt-4.1")).toBe(false);
    expect(isLocalInferenceProvider("trace-engine", "https://example.test/v1", "gemma4:e4b")).toBe(
      false,
    );
    const profile = (modelId: string) =>
      resolveLocalModelExecutionProfile({
        providerType: "trace-engine",
        modelId,
        baseUrl: local,
        requestedProfile: LOCAL_MODEL_EXECUTION_PROFILE_ID,
      }).profile;
    expect(profile("gemma4:e4b")).not.toBeNull();
    expect(profile("cloud/openai/gpt-4.1")).toBeNull();
  });

  it("sends local requests one at a time and online ones together", async () => {
    const started = async (model: string) => {
      const release: Array<() => void> = [];
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(() => new Promise((resolve) => release.push(() => resolve(reply()))));
      const provider = create(model);
      const both = [provider.createMessage(request(model)), provider.createMessage(request(model))];
      await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalled());
      await new Promise((resolve) => setTimeout(resolve, 20));
      const count = fetchSpy.mock.calls.length;
      release[0]();
      await vi.waitFor(() => expect(release).toHaveLength(2));
      release[1]();
      await Promise.all(both);
      fetchSpy.mockRestore();
      return count;
    };
    expect(await started("gemma4:e4b")).toBe(1);
    expect(await started("cloud/openai/gpt-4.1")).toBe(2);
  });
});
