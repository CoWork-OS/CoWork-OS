import { beforeEach, describe, expect, it, vi } from "vitest";
const settings = vi.hoisted(() => ({ load: vi.fn(), provider: vi.fn(), initialized: vi.fn() }));
vi.mock("../../database/SecureSettingsRepository", () => ({
  SecureSettingsRepository: {
    isInitialized: settings.initialized,
    getInstance: () => ({ load: settings.load }),
  },
}));
vi.mock("../../agent/llm/provider-factory", () => ({
  LLMProviderFactory: { loadSettings: settings.provider },
}));
import { loadConfiguredVoiceKey } from "../registerLiveVoiceMethods";
beforeEach(() => {
  vi.clearAllMocks();
  settings.initialized.mockReturnValue(true);
  settings.provider.mockReturnValue({ openai: { apiKey: "mock-provider-key" } });
});
describe("configured voice credentials on desktop and Node hosts", () => {
  it("loads an existing encrypted voice key without initializing a desktop manager", async () => {
    settings.load.mockReturnValue({ openaiApiKey: "mock-voice-key" });
    expect(await loadConfiguredVoiceKey()).toBe("mock-voice-key");
    expect(settings.load).toHaveBeenCalledWith("voice");
    expect(settings.provider).not.toHaveBeenCalled();
  });
  it("falls back only to the configured OpenAI API provider key", async () => {
    settings.load.mockReturnValue(undefined);
    expect(await loadConfiguredVoiceKey()).toBe("mock-provider-key");
    settings.provider.mockReturnValue({ openai: {}, codex: { token: "mock-subscription-token" } });
    expect(await loadConfiguredVoiceKey()).toBeUndefined();
  });
});
