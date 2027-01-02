import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskExecutor } from "../executor";
import { LLMProviderFactory } from "../llm/provider-factory";

/** Profile-based routing: the strong model plans and verifies, the cheap one does the steps. */
describe("TaskExecutor profile-based routing", () => {
  const routing = {
    profileRoutingEnabled: true,
    strongModelKey: "gpt-strong",
    cheapModelKey: "gpt-cheap",
    preferStrongForVerification: true,
  };
  let openai: Record<string, unknown>;

  beforeEach(() => {
    openai = { apiKey: "test-key", model: "gpt-main", ...routing };
    vi.spyOn(LLMProviderFactory, "loadSettings").mockImplementation(
      () => ({ providerType: "openai", modelKey: "gpt-main", openai }) as Any,
    );
    vi.spyOn(LLMProviderFactory, "createProvider").mockImplementation(
      (config) => ({ type: config?.type }) as Any,
    );
  });
  afterEach(() => vi.restoreAllMocks());

  const executorFor = (agentConfig: Any = {}, title = "Tides") =>
    Object.assign(Object.create(TaskExecutor.prototype), {
      task: { id: "task-1", title, agentConfig },
      daemon: {},
      provider: { type: "openai" },
      modelId: "gpt-main",
      modelKey: "gpt-main",
      llmProfileUsed: "cheap",
      providerFailoverIndex: 0,
      providerFailoverPreserveUntil: 0,
      emitEvent: vi.fn(),
      refreshProviderConnectionIfChanged: vi.fn(),
    }) as Any;
  const modelFor = (executor: Any, profile: "strong" | "cheap") => {
    executor.refreshProviderIfSettingsChanged(profile);
    return executor.modelId;
  };
  const stepModel = (executor: Any, verifying = false) =>
    modelFor(executor, executor.workProfile(verifying));

  it("plans with the strong model and carries out steps with the cheap one", () => {
    const executor = executorFor();
    expect(modelFor(executor, "strong")).toBe("gpt-strong");
    expect(stepModel(executor)).toBe("gpt-cheap");
    expect(executor.lastRoutingState.routeReason).toBe("profile_routing");
  });

  it("verifies with the strong model, unless that is turned off", () => {
    expect(stepModel(executorFor(), true)).toBe("gpt-strong");
    expect(stepModel(executorFor({}, "Verify: Tides"))).toBe("gpt-strong");
    openai.preferStrongForVerification = false;
    expect(stepModel(executorFor(), true)).toBe("gpt-cheap");
  });

  it("keeps the profile a helper was given for its steps", () => {
    expect(stepModel(executorFor({ llmProfile: "strong" }))).toBe("gpt-strong");
  });

  it("leaves a session with its own model alone", () => {
    const own = { providerType: "openai", modelKey: "gpt-own", modelPinned: true };
    expect(modelFor(executorFor(own), "strong")).toBe("gpt-own");
    expect(stepModel(executorFor(own))).toBe("gpt-own");
  });

  it("uses the selected model while routing is off or both models are the same", () => {
    openai.profileRoutingEnabled = false;
    expect(modelFor(executorFor(), "strong")).toBe("gpt-main");
    openai = { ...openai, profileRoutingEnabled: true, strongModelKey: "gpt-cheap" };
    expect(modelFor(executorFor(), "strong")).toBe("gpt-main");
    expect(stepModel(executorFor())).toBe("gpt-main");
  });

  it.each([false, true])("stays on the fallback in the next phase (picture: %s)", (picture) => {
    openai.fallbackProviders = [{ providerType: "openai", modelKey: "gpt-4o" }];
    const executor = executorFor();
    modelFor(executor, "strong");
    executor.ensureProviderFailoverSelectionsContext(picture);
    executor.providerFailoverIndex = 1;
    executor.providerFailoverPreserveUntil = Date.now() + 60_000;
    executor.modelId = "gpt-4o";
    expect(executor.providerFailoverSelections[1].modelId).toBe("gpt-4o");
    expect(stepModel(executor)).toBe("gpt-4o");
    executor.providerFailoverPreserveUntil = 0;
    expect(stepModel(executor)).toBe("gpt-cheap");
  });

  it("keeps asking for a picture-capable fallback after a change of phase", () => {
    const executor = executorFor();
    executor.ensureProviderFailoverSelectionsContext(true);
    modelFor(executor, "strong");
    expect(executor.providerFailoverRequiresImageInput).toBe(true);
  });
});
