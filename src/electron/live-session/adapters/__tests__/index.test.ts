import { describe, expect, it } from "vitest";
import {
  GeminiLiveAdapter,
  LIVE_PROVIDERS,
  OpenAIRealtimeAdapter,
  VoicePipelineAdapter,
  createLiveModelAdapter,
  type LiveProviderId,
} from "../index";

const pipelineDeps = {
  transcribe: async () => "",
  speak: async () => ({ data: Buffer.alloc(2), format: "pcm16" as const }),
  complete: async () => ({ text: "", toolCalls: [] }),
};

function adapterFor(id: LiveProviderId) {
  const info = LIVE_PROVIDERS[id];
  if (id === "voice-pipeline") return createLiveModelAdapter(id, pipelineDeps);
  return createLiveModelAdapter(id, {
    apiKey: "k",
    model: info.defaultModel as string,
    endpoint: id === "azure-openai" ? "https://contoso.openai.azure.com" : undefined,
  });
}

describe("live provider registry", () => {
  it("creates the right adapter for every provider", () => {
    expect(adapterFor("openai")).toBeInstanceOf(OpenAIRealtimeAdapter);
    expect(adapterFor("azure-openai")).toBeInstanceOf(OpenAIRealtimeAdapter);
    expect(adapterFor("xai")).toBeInstanceOf(OpenAIRealtimeAdapter);
    expect(adapterFor("gemini")).toBeInstanceOf(GeminiLiveAdapter);
    expect(adapterFor("voice-pipeline")).toBeInstanceOf(VoicePipelineAdapter);
  });

  it.each(Object.keys(LIVE_PROVIDERS) as LiveProviderId[])(
    "advertises the capabilities the %s adapter reports",
    (id) => {
      const adapter = adapterFor(id);
      expect(adapter.provider).toBe(id);
      expect(LIVE_PROVIDERS[id].capabilities).toEqual(adapter.capabilities);
      expect(LIVE_PROVIDERS[id].id).toBe(id);
    },
  );

  it("refuses unknown providers and missing keys", () => {
    expect(() => createLiveModelAdapter("nope" as LiveProviderId, pipelineDeps)).toThrow(
      "Unknown Live provider",
    );
    expect(() =>
      createLiveModelAdapter("openai", { apiKey: " ", model: "gpt-realtime-2.1" }),
    ).toThrow("API key");
    expect(() => createLiveModelAdapter("voice-pipeline", {} as never)).toThrow();
  });
});
