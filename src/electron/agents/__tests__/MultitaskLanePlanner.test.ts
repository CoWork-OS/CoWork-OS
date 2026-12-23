import { beforeEach, describe, expect, it, vi } from "vitest";
import { MultitaskLanePlanner } from "../MultitaskLanePlanner";
import type { LLMProvider } from "../../agent/llm/types";
import { DecisionService, type DecisionProvider } from "../../agent/decisions";

describe("MultitaskLanePlanner", () => {
  it("uses explicit bullet lanes before calling the LLM", async () => {
    const provider: LLMProvider = {
      type: "openai",
      createMessage: vi.fn(),
      testConnection: vi.fn(),
    };

    const lanes = await MultitaskLanePlanner.plan(
      "- Frontend - implement the UI\n- Backend - add the API",
      { requestedLaneCount: 4, provider, modelId: "gpt-test" },
    );

    expect(provider.createMessage).not.toHaveBeenCalled();
    expect(lanes).toEqual([
      { title: "Frontend", description: "implement the UI" },
      { title: "Backend", description: "add the API" },
    ]);
  });

  it("uses LLM JSON lanes when no explicit list is present", async () => {
    const provider: LLMProvider = {
      type: "openai",
      createMessage: vi.fn(async () => ({
        id: "msg",
        content: [
          {
            type: "text",
            text: JSON.stringify([
              { title: "Inspect", description: "Inspect the current flow" },
              { title: "Implement", description: "Make the change" },
            ]),
          },
        ],
      })),
      testConnection: vi.fn(),
    };

    const lanes = await MultitaskLanePlanner.plan("fix the onboarding flow", {
      requestedLaneCount: 2,
      provider,
      modelId: "gpt-test",
    });

    expect(provider.createMessage).toHaveBeenCalledOnce();
    expect(lanes).toEqual([
      { title: "Inspect", description: "Inspect the current flow" },
      { title: "Implement", description: "Make the change" },
    ]);
  });

  it("falls back to bounded deterministic lanes when LLM planning fails", async () => {
    const provider: LLMProvider = {
      type: "openai",
      createMessage: vi.fn(async () => {
        throw new Error("offline");
      }),
      testConnection: vi.fn(),
    };

    const lanes = await MultitaskLanePlanner.plan("audit the repo", {
      requestedLaneCount: 3,
      provider,
      modelId: "gpt-test",
    });

    expect(lanes).toHaveLength(3);
    expect(lanes[0].title).toBe("Context and Scope");
  });

  it("uses active Jev to select bounded lane candidates without the LLM", async () => {
    const decisionProvider: DecisionProvider = {
      decide: vi.fn(async () => ({
        model: "jev-latest",
        usage: { input_tokens: 1, output_tokens: 1 },
        answers: {
          include_0: { type: "noul" as const, noul: 0.1 },
          include_1: { type: "noul" as const, noul: 0.1 },
          include_2: { type: "noul" as const, noul: 0.95 },
          include_3: { type: "noul" as const, noul: 0.9 },
          include_4: { type: "noul" as const, noul: 0.1 },
          include_5: { type: "noul" as const, noul: 0.1 },
          include_6: { type: "noul" as const, noul: 0.1 },
          include_7: { type: "noul" as const, noul: 0.1 },
        },
      })),
      testConnection: vi.fn(),
      health: vi.fn(),
    };
    const llmProvider: LLMProvider = {
      type: "openai",
      createMessage: vi.fn(),
      testConnection: vi.fn(),
    };

    const lanes = await MultitaskLanePlanner.plan("audit and verify the release", {
      requestedLaneCount: 2,
      provider: llmProvider,
      modelId: "gpt-test",
      decisionProvider,
      decisionModel: "jev-latest",
    });

    expect(lanes.map((lane) => lane.title)).toEqual(["Risk Review", "Verification"]);
    expect(decisionProvider.decide).toHaveBeenCalledOnce();
    expect(llmProvider.createMessage).not.toHaveBeenCalled();
  });
});

const route = vi.hoisted(() => ({
  createProvider: vi.fn(),
  resolveTaskModelSelection: vi.fn(),
  recordLlmCallSuccess: vi.fn(),
  recordLlmCallError: vi.fn(),
}));
vi.mock("../../agent/llm/provider-factory", () => ({ LLMProviderFactory: route }));
vi.mock("../../agent/llm/usage-telemetry", () => route);

describe("task-scoped lane planning", () => {
  const agentConfig = {
    providerType: "ollama" as const,
    modelKey: "team-local",
    modelPinned: true,
  };
  const options = { requestedLaneCount: 2, agentConfig };
  const prompt = "Compare drafts";
  const lanes = [
    { title: "First", description: "Read draft one" },
    { title: "Second", description: "Read draft two" },
  ];
  const content = [{ type: "text", text: JSON.stringify(lanes) }];
  const createMessage = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    route.resolveTaskModelSelection.mockReturnValue({
      providerType: "ollama",
      modelKey: "team-local",
      modelId: "local-weights",
      modelSource: "explicit_override",
    });
    createMessage.mockReset().mockResolvedValue({ stopReason: "end_turn", content });
    route.createProvider.mockReturnValue({ type: "ollama", createMessage });
  });

  it("resolves the selected provider exactly once and only after checking explicit lanes", async () => {
    expect((await MultitaskLanePlanner.plan("1. A\n2. B", options)).map((l) => l.title)).toEqual([
      "A",
      "B",
    ]);
    expect(route.resolveTaskModelSelection).not.toHaveBeenCalled();
    expect(await MultitaskLanePlanner.plan(prompt, options)).toEqual(lanes);
    expect(route.createProvider).toHaveBeenCalledExactlyOnceWith({
      type: "ollama",
      model: "local-weights",
    });
    expect(createMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ model: "local-weights" }),
    );
  });

  it("keeps a stale selected route local", async () => {
    route.resolveTaskModelSelection.mockReturnValue({
      providerType: "openai",
      modelKey: "global",
      modelId: "global",
    });
    expect((await MultitaskLanePlanner.plan(prompt, options))[0].title).toBe("Context and Scope");
    expect(route.createProvider).not.toHaveBeenCalled();
  });

  it.each(["not an array", "[{},{}]"])(
    "keeps malformed %s on a deterministic route",
    async (data) => {
      createMessage.mockResolvedValue({
        stopReason: "end_turn",
        content: [{ type: "text", text: data }],
      });
      expect((await MultitaskLanePlanner.plan(prompt, options))[0].title).toBe("Context and Scope");
      expect(createMessage).toHaveBeenCalledOnce();
    },
  );

  it("ignores incomplete model output even if its JSON parses", async () => {
    createMessage.mockResolvedValue({ stopReason: "malformed", content });
    expect((await MultitaskLanePlanner.plan(prompt, options))[0].title).toBe("Context and Scope");
    expect(createMessage).toHaveBeenCalledOnce();
  });

  it("does not use model-proposed lanes or deterministic ones after a typed refusal", async () => {
    createMessage.mockResolvedValue({
      stopReason: "refusal",
      providerStopReason: "content_filter",
      providerBlock: "response",
      content,
    });
    await expect(MultitaskLanePlanner.plan(prompt, options)).rejects.toMatchObject({
      code: "model_refusal",
      providerCode: "content_filter",
      providerBlock: "response",
    });
    expect(createMessage).toHaveBeenCalledOnce();
    expect(route.recordLlmCallSuccess).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "stops a decision block before planning with a model or a fallback (service %s)",
    async (useService) => {
      const decide = vi.fn().mockRejectedValue({ status: 429, error: { code: "content_filter" } });
      const provider = { decide, testConnection: vi.fn(), health: vi.fn() };
      await expect(
        MultitaskLanePlanner.plan(prompt, {
          ...options,
          decisionProvider: provider,
          decisionService: useService ? new DecisionService({ provider }) : undefined,
          decisionModel: "jev-test",
        }),
      ).rejects.toMatchObject({ code: "model_refusal" });
      expect(decide).toHaveBeenCalledOnce();
      expect(route.createProvider).not.toHaveBeenCalled();
    },
  );
});
