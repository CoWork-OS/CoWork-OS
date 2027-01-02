import { afterEach, describe, expect, it, vi } from "vitest";
import type { Task } from "../../../shared/types";
import { TaskExecutor } from "../executor";
import { LLMProviderFactory } from "../llm/provider-factory";
import {
  effectiveTaskModelConfig,
  effectiveTaskModelConfigFor,
  ownTaskModelConfigFor,
  taskModelConfig,
} from "../task-model-config";

describe("effectiveTaskModelConfig", () => {
  it("keeps the conversation's own pick over the bot's model", () => {
    const config = { providerType: "openai" as const, modelKey: "gpt-4o", modelPinned: true };
    expect(
      effectiveTaskModelConfig(config, { modelKey: "opus-4-5", providerType: "anthropic" }),
    ).toBe(config);
  });

  it("applies the bot's model as an unsaved pin, without touching the stored config", () => {
    const config = { botConversation: true, modelKey: "stale-copy" };
    expect(
      effectiveTaskModelConfig(config, { modelKey: " opus-4-5 ", providerType: "anthropic" }),
    ).toEqual({
      botConversation: true,
      providerType: "anthropic",
      modelKey: "opus-4-5",
      modelPinned: true,
    });
    expect(config).toEqual({ botConversation: true, modelKey: "stale-copy" });
  });

  it("ignores a bot model that names no provider, and an empty one", () => {
    // A bare key would be forced onto whichever provider is current after a global switch.
    expect(effectiveTaskModelConfig(undefined, { modelKey: "fake-beta" })).toBeUndefined();
    const config = { botConversation: true };
    expect(effectiveTaskModelConfig(config, { modelKey: "  " })).toBe(config);
    expect(effectiveTaskModelConfig(config, null)).toBe(config);
  });

  it("looks the bot up for a task, for callers outside the executor", async () => {
    const lookup = async (id: string) =>
      id === "role-1" ? { modelKey: "opus-4-5", providerType: "anthropic" as const } : null;
    expect(
      await effectiveTaskModelConfigFor(
        { agentConfig: { botConversation: true }, assignedAgentRoleId: "role-1" },
        lookup,
      ),
    ).toMatchObject({ providerType: "anthropic", modelKey: "opus-4-5", modelPinned: true });
    expect(await effectiveTaskModelConfigFor({ agentConfig: undefined }, lookup)).toBeUndefined();
    expect(
      await effectiveTaskModelConfigFor({ assignedAgentRoleId: "role-1" }, () => {
        throw new Error("db down");
      }),
    ).toBeUndefined();
  });
});

describe("taskModelConfig", () => {
  afterEach(() => vi.restoreAllMocks());

  const settings = (routing: Record<string, unknown>) =>
    vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
      providerType: "openai",
      modelKey: "gpt-main",
      openai: { apiKey: "test-key", model: "gpt-main", ...routing },
    } as Any);
  const task = (over: Partial<Task>) => ({ title: "Digest", source: "cron", ...over }) as Task;
  const chosen = { profileRoutingEnabled: true, automatedTaskModelKey: "gpt-small" };

  it("runs scheduled and heartbeat tasks on the model Settings names for them", () => {
    settings(chosen);
    const config = taskModelConfig(task({}), undefined);
    expect(config).toEqual({ providerType: "openai", modelKey: "gpt-small", modelPinned: true });
    expect(LLMProviderFactory.resolveTaskModelSelection(config).modelId).toBe("gpt-small");
    const heartbeat = task({ source: "api", heartbeatRunId: "run-1" });
    expect(taskModelConfig(heartbeat, undefined)?.modelKey).toBe("gpt-small");
  });

  it("keeps the fallback providers from Settings, which a pinned model gives up", () => {
    settings({
      ...chosen,
      fallbackProviders: [{ providerType: "openai", modelKey: "gpt-spare" }],
    });
    const chainFor = (over: Partial<Task>) => {
      const executor = Object.create(TaskExecutor.prototype) as Any;
      executor.task = task(over);
      executor.rebuildProviderFailoverSelections(
        LLMProviderFactory.resolveTaskModelSelection(executor.modelSelectionConfig()),
      );
      return executor.providerFailoverSelections.map((entry: Any) => entry.modelId);
    };
    expect(chainFor({})).toEqual(["gpt-small", "gpt-spare"]);
    const pin = { providerType: "openai" as const, modelKey: "gpt-main", modelPinned: true };
    expect(chainFor({ agentConfig: pin })).toEqual(["gpt-main"]);
  });

  it("leaves the person's own sessions alone", () => {
    settings(chosen);
    expect(taskModelConfig(task({ source: "manual" }), undefined)).toBeUndefined();
  });

  it("keeps a task's own model, then its bot's", () => {
    settings(chosen);
    const own = { providerType: "gemini" as const, modelKey: "flash", modelPinned: true };
    expect(taskModelConfig(task({ agentConfig: own }), undefined)).toBe(own);
    const bot = { providerType: "anthropic" as const, modelKey: "opus-4-5" };
    expect(taskModelConfig(task({}), bot)).toMatchObject(bot);
  });

  it("is followed by sub-agents, and not handed to them as their own model", async () => {
    settings(chosen);
    const parent = await ownTaskModelConfigFor(task({}), () => undefined);
    expect(LLMProviderFactory.resolveDelegatedModelConfig(parent)).toEqual({});
    const child = task({ source: undefined, agentConfig: { automatedTaskModel: true } });
    expect(taskModelConfig(child, undefined)?.modelKey).toBe("gpt-small");
  });

  it("does nothing without a choice, or while Settings hides it", () => {
    settings({ profileRoutingEnabled: true });
    expect(taskModelConfig(task({}), undefined)).toBeUndefined();
    settings({ ...chosen, profileRoutingEnabled: false });
    expect(taskModelConfig(task({}), undefined)).toBeUndefined();
  });
});
