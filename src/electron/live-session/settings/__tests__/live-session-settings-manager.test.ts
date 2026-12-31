import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  let stored: unknown;
  return {
    get stored() {
      return stored;
    },
    set stored(value: unknown) {
      stored = value;
    },
    initialized: true,
    refuse: false,
    save: vi.fn(),
    load: vi.fn(),
  };
});

vi.mock("../../../database/SecureSettingsRepository", () => ({
  SecureSettingsRepository: {
    isInitialized: () => mocks.initialized,
    getInstance: () => ({
      save: (category: string, value: unknown) => {
        mocks.save(category, value);
        if (mocks.refuse) return false;
        mocks.stored = value;
        return true;
      },
      load: (category: string) => {
        mocks.load(category);
        return mocks.stored;
      },
    }),
  },
}));

vi.mock("../../../security/secret-references/resolver", () => ({
  resolveSecretValue: vi.fn(async (value: string) =>
    value.startsWith("op://") ? "resolved-typesafe-key" : value,
  ),
}));

import { DEFAULT_LIVE_SESSION_SETTINGS } from "../../../../shared/live-session";
import { LIVE_PROVIDERS } from "../../adapters";
import { DECIDERS } from "../../deciders";
import {
  LIVE_DECIDER_IDS,
  LIVE_REALTIME_PROVIDER_IDS,
  LiveSessionSettingsManager,
  checkTypesafeApiKeyInput,
  normalizeLiveSessionSettings,
} from "../live-session-settings-manager";
import { buildLiveSessionOptions } from "../live-session-options";

beforeEach(() => {
  mocks.stored = undefined;
  mocks.initialized = true;
  mocks.refuse = false;
  mocks.save.mockClear();
  mocks.load.mockClear();
  LiveSessionSettingsManager.clearCache();
});

describe("provider and quick-check ids", () => {
  it("match the adapter and decider registries", () => {
    expect([...LIVE_REALTIME_PROVIDER_IDS].sort()).toEqual(Object.keys(LIVE_PROVIDERS).sort());
    expect([...LIVE_DECIDER_IDS].sort()).toEqual(Object.keys(DECIDERS).sort());
  });
});

describe("normalizeLiveSessionSettings", () => {
  it("gives the defaults for nothing", () => {
    expect(normalizeLiveSessionSettings(undefined)).toEqual(DEFAULT_LIVE_SESSION_SETTINGS);
    expect(normalizeLiveSessionSettings("junk")).toEqual(DEFAULT_LIVE_SESSION_SETTINGS);
  });

  it("clamps every number to its limits", () => {
    const low = normalizeLiveSessionSettings({
      idleTimeoutSec: 1,
      sessionCapUsd: 0,
      sessionMinutesCap: -5,
      lifetimeCapUsd: -1,
      liveIdleMs: 10,
    });
    expect(low).toMatchObject({
      idleTimeoutSec: 30,
      sessionCapUsd: 0.1,
      sessionMinutesCap: 1,
      lifetimeCapUsd: 0,
      liveIdleMs: 300,
    });
    const high = normalizeLiveSessionSettings({
      idleTimeoutSec: 99_999,
      sessionCapUsd: 1e9,
      sessionMinutesCap: 1e6,
      lifetimeCapUsd: 1e12,
      liveIdleMs: 60_000,
    });
    expect(high).toMatchObject({
      idleTimeoutSec: 900,
      sessionCapUsd: 100,
      sessionMinutesCap: 120,
      lifetimeCapUsd: 10_000,
      liveIdleMs: 5000,
    });
    expect(normalizeLiveSessionSettings({ sessionCapUsd: 2.345 }).sessionCapUsd).toBe(2.35);
    expect(normalizeLiveSessionSettings({ idleTimeoutSec: 61.6 }).idleTimeoutSec).toBe(62);
  });

  it("keeps replies silent unless Speak replies is exactly on", () => {
    expect(DEFAULT_LIVE_SESSION_SETTINGS.spokenReplies).toBe(false);
    expect(normalizeLiveSessionSettings({}).spokenReplies).toBe(false);
    expect(normalizeLiveSessionSettings({ spokenReplies: true }).spokenReplies).toBe(true);
    expect(normalizeLiveSessionSettings({ spokenReplies: "true" }).spokenReplies).toBe(false);
    expect(normalizeLiveSessionSettings({ spokenReplies: 1 }).spokenReplies).toBe(false);
  });

  it("uses the defaults for non-numbers instead of the minimum", () => {
    const value = normalizeLiveSessionSettings({ sessionCapUsd: "5", lifetimeCapUsd: NaN });
    expect(value.sessionCapUsd).toBe(DEFAULT_LIVE_SESSION_SETTINGS.sessionCapUsd);
    expect(value.lifetimeCapUsd).toBe(DEFAULT_LIVE_SESSION_SETTINGS.lifetimeCapUsd);
  });

  it("falls back to the defaults for unknown provider and quick-check ids", () => {
    const value = normalizeLiveSessionSettings({
      realtime: { provider: "someone-else", model: "x" },
      decider: { id: "cloud-magic" },
    });
    expect(value.realtime.provider).toBe("openai");
    expect(value.decider.id).toBe("local");
  });

  it("keeps valid model ids, voices and model refs and drops bad ones", () => {
    const value = normalizeLiveSessionSettings({
      realtime: {
        provider: "voice-pipeline",
        model: "bad model id",
        voice: "marin",
        pipelineModel: { providerType: "openrouter", modelKey: "vendor/model:free" },
      },
      decider: {
        id: "typesafe-jev",
        model: "~typesafe/jev-latest",
        jevRoute: "elsewhere",
        structuredModel: { providerType: "", modelKey: "x" },
      },
    });
    expect(value.realtime).toEqual({
      provider: "voice-pipeline",
      voice: "marin",
      pipelineModel: { providerType: "openrouter", modelKey: "vendor/model:free" },
    });
    expect(value.decider).toEqual({ id: "typesafe-jev", model: "~typesafe/jev-latest" });
  });

  it("replaces a shortcut that can't be used with the default", () => {
    expect(normalizeLiveSessionSettings({ shortcut: "Escape" }).shortcut).toBe("Control+Shift+L");
    expect(normalizeLiveSessionSettings({ shortcut: "Control+Option+Space" }).shortcut).toBe(
      "Control+Shift+L",
    );
    expect(normalizeLiveSessionSettings({ shortcut: "cmd+ctrl+k" }).shortcut).toBe(
      "Control+Command+K",
    );
  });
});

describe("checkTypesafeApiKeyInput", () => {
  it("accepts a key and a vault reference", () => {
    expect(checkTypesafeApiKeyInput("  ts_live_abcdefgh1234  ")).toBe("ts_live_abcdefgh1234");
    expect(checkTypesafeApiKeyInput("op://Private/TypeSafe/credential")).toBe(
      "op://Private/TypeSafe/credential",
    );
  });

  it("refuses empty, short, spaced and malformed values", () => {
    expect(() => checkTypesafeApiKeyInput("")).toThrow(/Paste/);
    expect(() => checkTypesafeApiKeyInput(42)).toThrow(/Paste/);
    expect(() => checkTypesafeApiKeyInput("short")).toThrow();
    expect(() => checkTypesafeApiKeyInput("has a space in it")).toThrow();
    expect(() => checkTypesafeApiKeyInput("x".repeat(600))).toThrow();
    expect(() => checkTypesafeApiKeyInput("op://")).toThrow();
  });
});

describe("LiveSessionSettingsManager", () => {
  it("is off with the default shortcut until saved", () => {
    expect(LiveSessionSettingsManager.loadSettings()).toEqual(DEFAULT_LIVE_SESSION_SETTINGS);
    expect(LiveSessionSettingsManager.getView().hasTypesafeApiKey).toBe(false);
  });

  it("saves a patch into the encrypted live-session category, clamped", () => {
    const view = LiveSessionSettingsManager.saveSettings({ enabled: true, sessionCapUsd: 500 });
    expect(view.settings.enabled).toBe(true);
    expect(view.settings.sessionCapUsd).toBe(100);
    expect(mocks.save).toHaveBeenCalledWith(
      "live-session",
      expect.objectContaining({ enabled: true }),
    );
    LiveSessionSettingsManager.clearCache();
    expect(LiveSessionSettingsManager.loadSettings().sessionCapUsd).toBe(100);
  });

  it("refuses a shortcut that can't be used, with its reason", () => {
    expect(() => LiveSessionSettingsManager.saveSettings({ shortcut: "Escape" })).toThrow();
    expect(() =>
      LiveSessionSettingsManager.saveSettings({ shortcut: "Control+Option+Space" }),
    ).toThrow();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("stores the TypeSafe key but never returns it in the view or the settings", () => {
    const view = LiveSessionSettingsManager.setTypesafeApiKey("ts_secret_value_123");
    expect(view.hasTypesafeApiKey).toBe(true);
    expect(JSON.stringify(view)).not.toContain("ts_secret_value_123");
    expect(JSON.stringify(LiveSessionSettingsManager.loadSettings())).not.toContain(
      "ts_secret_value_123",
    );
    expect(LiveSessionSettingsManager.loadTypesafeApiKey()).toBe("ts_secret_value_123");
    expect((mocks.stored as { typesafeApiKey?: string }).typesafeApiKey).toBe(
      "ts_secret_value_123",
    );
  });

  it("keeps the key when other settings are saved, and removes it when cleared", () => {
    LiveSessionSettingsManager.setTypesafeApiKey("ts_secret_value_123");
    LiveSessionSettingsManager.saveSettings({ liveIdleMs: 1200 });
    expect(LiveSessionSettingsManager.loadTypesafeApiKey()).toBe("ts_secret_value_123");
    const view = LiveSessionSettingsManager.clearTypesafeApiKey();
    expect(view.hasTypesafeApiKey).toBe(false);
    expect(LiveSessionSettingsManager.loadTypesafeApiKey()).toBeUndefined();
    expect(mocks.stored).not.toHaveProperty("typesafeApiKey");
  });

  it("ignores a damaged stored key", () => {
    mocks.stored = { enabled: true, typesafeApiKey: "bad key with spaces" };
    expect(LiveSessionSettingsManager.loadTypesafeApiKey()).toBeUndefined();
    expect(LiveSessionSettingsManager.getView().hasTypesafeApiKey).toBe(false);
  });

  it("reads a vault reference only when resolving", async () => {
    LiveSessionSettingsManager.setTypesafeApiKey("op://Private/TypeSafe/credential");
    expect(LiveSessionSettingsManager.loadTypesafeApiKey()).toBe(
      "op://Private/TypeSafe/credential",
    );
    await expect(LiveSessionSettingsManager.resolveTypesafeApiKey()).resolves.toBe(
      "resolved-typesafe-key",
    );
  });

  it("doesn't keep the defaults read before storage opened", () => {
    mocks.initialized = false;
    expect(LiveSessionSettingsManager.loadSettings().enabled).toBe(false);
    mocks.initialized = true;
    mocks.stored = { enabled: true, typesafeApiKey: "ts_secret_value_123" };
    expect(LiveSessionSettingsManager.loadSettings().enabled).toBe(true);
    LiveSessionSettingsManager.saveSettings({ liveIdleMs: 900 });
    expect(LiveSessionSettingsManager.loadTypesafeApiKey()).toBe("ts_secret_value_123");
  });

  it("reports storage that isn't ready or refuses the write", () => {
    mocks.initialized = false;
    expect(() => LiveSessionSettingsManager.saveSettings({ enabled: true })).toThrow(/isn't ready/);
    mocks.initialized = true;
    mocks.refuse = true;
    expect(() => LiveSessionSettingsManager.saveSettings({ enabled: true })).toThrow(/refused/);
    LiveSessionSettingsManager.clearCache();
    expect(LiveSessionSettingsManager.loadSettings().enabled).toBe(false);
  });
});

describe("buildLiveSessionOptions", () => {
  it("lists every provider and quick check in order with what each sends", () => {
    const options = buildLiveSessionOptions(LIVE_PROVIDERS, DECIDERS, "darwin");
    expect(options.platformSupported).toBe(true);
    expect(options.realtime.map((entry) => entry.id)).toEqual([...LIVE_REALTIME_PROVIDER_IDS]);
    expect(options.deciders.map((entry) => entry.id)).toEqual([...LIVE_DECIDER_IDS]);
    for (const entry of [...options.realtime, ...options.deciders]) {
      expect(entry.label.length).toBeGreaterThan(0);
      expect(entry.sends.length).toBeGreaterThan(0);
    }
    const pipeline = options.realtime.find((entry) => entry.id === "voice-pipeline");
    expect(pipeline?.label).toBe("Any CoWork OS model (voice pipeline)");
    expect(pipeline?.defaultModel).toBeNull();
    expect(options.realtime.find((entry) => entry.id === "xai")?.sight).toBe("on_request");
    expect(options.realtime.find((entry) => entry.id === "gemini")?.sight).toBe("video");
    const local = options.deciders.find((entry) => entry.id === "local");
    expect(local?.label).toBe("Local rules (default)");
    expect(local?.network).toBe(false);
    const jev = options.deciders.find((entry) => entry.id === "typesafe-jev");
    expect(jev?.defaultModelByRoute?.typesafe).toBeTruthy();
    expect(jev?.defaultModelByRoute?.openrouter).toBeTruthy();
  });

  it("says when the platform can't run sessions", () => {
    expect(buildLiveSessionOptions(LIVE_PROVIDERS, DECIDERS, "win32").platformSupported).toBe(
      false,
    );
  });
});
