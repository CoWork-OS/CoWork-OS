import { afterEach, describe, expect, it, vi } from "vitest";

import {
  GROQ_DEFAULT_MODEL,
  getRetiredGroqModel,
  selectGroqModel,
} from "../../../../shared/groq-models";
import { GroqProvider } from "../groq-provider";
import { isModelPriced } from "../pricing";
import { classifyProviderError } from "../provider-error-classifier";
import { LLMProviderFactory, type LLMSettings } from "../provider-factory";
import { GROQ_MODELS, type LLMRequest } from "../types";

const RETIRED = "llama-3.1-8b-instant";

function groq(model = ""): GroqProvider {
  return new GroqProvider({ type: "groq", model, groqApiKey: "test-key" });
}

function request(overrides: Partial<LLMRequest> = {}): LLMRequest {
  return {
    model: "",
    maxTokens: 8192,
    system: "You are helpful.",
    messages: [{ role: "user", content: "Hi" }],
    ...overrides,
  };
}

function mockFetch(status: number, body: unknown) {
  return vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => Response.json(body, { status }));
}

function mockReply() {
  return mockFetch(200, {
    choices: [{ message: { role: "assistant", content: "hi" }, finish_reason: "stop" }],
    usage: { prompt_tokens: 10, completion_tokens: 5 },
  });
}

function mockRefusal(status: number, code: string | undefined, message: string) {
  return mockFetch(status, { error: { message, type: "invalid_request_error", code } });
}

function requestBody(fetchSpy: ReturnType<typeof mockFetch>): Any {
  return JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body));
}

function useSettings(settings: Partial<LLMSettings>): void {
  vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
    providerType: "groq",
    modelKey: "sonnet-5-5",
    ...settings,
  } as LLMSettings);
  vi.spyOn(LLMProviderFactory, "getAvailableProviders").mockReturnValue([]);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Groq defaults and offered models", () => {
  it("offers only priced models that Groq still serves, with the default first", () => {
    const ids = Object.values(GROQ_MODELS).map((model) => model.id);
    expect(ids).toEqual(["openai/gpt-oss-20b", "openai/gpt-oss-120b"]);
    expect(ids[0]).toBe(GROQ_DEFAULT_MODEL);
    expect(ids.filter((id) => getRetiredGroqModel(id) || !isModelPriced(id, "groq"))).toEqual([]);
  });

  it("uses the default everywhere when no model is saved", async () => {
    useSettings({ groq: {} });
    expect(LLMProviderFactory.getConfigStatus().currentModel).toBe(GROQ_DEFAULT_MODEL);
    expect(LLMProviderFactory.getModelId("sonnet-5-5", "groq")).toBe(GROQ_DEFAULT_MODEL);
    expect((await LLMProviderFactory.getGroqModels()).map((model) => model.id)).toEqual([
      "openai/gpt-oss-20b",
      "openai/gpt-oss-120b",
    ]);

    const fetchSpy = mockReply();
    await groq().createMessage(request());
    expect(requestBody(fetchSpy).model).toBe(GROQ_DEFAULT_MODEL);
  });

  it("leaves room for GPT-OSS reasoning on short calls", async () => {
    const fetchSpy = mockReply();
    await groq().createMessage(request({ maxTokens: 100 }));
    expect(requestBody(fetchSpy).max_tokens).toBe(2148);

    fetchSpy.mockClear();
    await groq().createMessage(request({ model: RETIRED, maxTokens: 100 }));
    expect(requestBody(fetchSpy).max_tokens).toBe(100);
  });

  it("marks models that the account's own list includes but only enterprise can use", async () => {
    useSettings({ groq: {} });
    mockFetch(200, { data: [{ id: RETIRED }, { id: GROQ_DEFAULT_MODEL }] });
    expect(await LLMProviderFactory.getGroqModels("test-key")).toEqual([
      { id: RETIRED, name: `${RETIRED} (enterprise accounts only)` },
      { id: GROQ_DEFAULT_MODEL, name: GROQ_DEFAULT_MODEL },
    ]);
  });
});

describe("saved Groq models that were shut down", () => {
  it("keeps a model saved with a key and stops offering the other retired ones", () => {
    const settings = {
      providerType: "groq",
      modelKey: "sonnet-5-5",
      groq: { apiKey: "test-key", model: RETIRED, strongModelKey: RETIRED },
      cachedGroqModels: [RETIRED, "llama-3.3-70b-versatile", GROQ_DEFAULT_MODEL].map((key) => ({
        key,
        displayName: key,
        description: "Groq model",
      })),
    } as LLMSettings;

    LLMProviderFactory.migrateGroqSettings(settings);

    expect(settings.groq).toMatchObject({ model: RETIRED, strongModelKey: RETIRED });
    expect(settings.cachedGroqModels?.map((model) => model.key)).toEqual([
      RETIRED,
      GROQ_DEFAULT_MODEL,
    ]);
  });

  it("keeps offering retired models that Groq listed for this account", () => {
    const settings = {
      groq: { apiKey: "test-key", model: GROQ_DEFAULT_MODEL },
      cachedGroqModels: [
        { key: RETIRED, displayName: `${RETIRED} (enterprise accounts only)`, description: "" },
      ],
    } as LLMSettings;
    LLMProviderFactory.migrateGroqSettings(settings);
    expect(settings.cachedGroqModels?.map((model) => model.key)).toEqual([RETIRED]);
  });

  it("replaces the old default that was saved without a key", () => {
    const settings = {
      providerType: "anthropic",
      modelKey: "sonnet-5-5",
      groq: { model: RETIRED, cheapModelKey: "llama-3.3-70b-versatile" },
    } as LLMSettings;

    LLMProviderFactory.migrateGroqSettings(settings);

    expect(settings.groq).toMatchObject({
      model: "openai/gpt-oss-20b",
      cheapModelKey: "openai/gpt-oss-120b",
    });
  });

  it("still sends a retired model, because an enterprise account may have it", async () => {
    const fetchSpy = mockReply();
    await groq(RETIRED).createMessage(request({ model: RETIRED }));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(requestBody(fetchSpy).model).toBe(RETIRED);
  });

  it.each([
    [400, "model_decommissioned"],
    [404, "model_not_found"],
    [404, undefined],
  ])("names the replacement once Groq refuses the model (%s %s)", async (status, code) => {
    mockRefusal(status, code, `The model \`${RETIRED}\` does not exist or you do not have access.`);

    const error = await groq(RETIRED)
      .createMessage(request({ model: RETIRED }))
      .catch((caught: unknown) => caught as Error & { status?: number });

    expect(error).toMatchObject({
      status,
      message:
        'Groq shut down "llama-3.1-8b-instant" for free and developer accounts on 2026-08-16. ' +
        'Choose "openai/gpt-oss-20b" in Settings > AI & Models.',
    });
    expect(classifyProviderError(error)).toMatchObject({
      retryable: false,
      reason: "invalid_request",
    });
    expect(await groq(RETIRED).testConnection()).toEqual({
      success: false,
      error: expect.stringContaining('Choose "openai/gpt-oss-20b"'),
    });
  });

  it("leaves other failures as Groq reported them", async () => {
    mockRefusal(401, "invalid_api_key", "Invalid API Key");
    await expect(groq(RETIRED).createMessage(request({ model: RETIRED }))).rejects.toThrow(
      "Invalid API Key",
    );
    expect(await groq(RETIRED).testConnection()).toEqual({
      success: false,
      error: "Invalid API Key",
    });

    vi.restoreAllMocks();
    const rateLimit = `Rate limit reached for model \`${RETIRED}\``;
    mockRefusal(429, "rate_limit_exceeded", rateLimit);
    expect(await groq(RETIRED).testConnection()).toEqual({ success: false, error: rateLimit });

    vi.restoreAllMocks();
    mockRefusal(404, "model_not_found", "The model `made-up` does not exist.");
    await expect(groq().createMessage(request({ model: "made-up" }))).rejects.toThrow(
      "The model `made-up` does not exist.",
    );
  });
});

describe("selectGroqModel", () => {
  const live = [{ id: "whisper-large-v3" }, { id: GROQ_DEFAULT_MODEL }];

  it("keeps a listed or retired choice and otherwise prefers the default", () => {
    expect(selectGroqModel(live, "whisper-large-v3")).toBe("whisper-large-v3");
    expect(selectGroqModel(live, RETIRED)).toBe(RETIRED);
    expect(selectGroqModel(live, "gone")).toBe(GROQ_DEFAULT_MODEL);
    expect(selectGroqModel([{ id: "only" }], "gone")).toBe("only");
    expect(selectGroqModel([], "gone")).toBe("gone");
  });
});
