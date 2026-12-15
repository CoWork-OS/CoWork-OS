import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, raw?: unknown) => unknown>(),
}));

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, raw?: unknown) => unknown) => {
      mocks.handlers.set(channel, handler);
    },
  },
}));

vi.mock("../../database/SecureSettingsRepository", () => ({
  SecureSettingsRepository: { isInitialized: () => false, getInstance: () => null },
}));

import {
  DEFAULT_LIVE_SESSION_SETTINGS,
  type LiveReadiness,
  type LiveSessionSettingsView,
} from "../../../shared/live-session";
import type { LiveShortcutStatus } from "../../../shared/live-session-ipc";
import { IPC_CHANNELS } from "../../../shared/types";
import type { LiveSessionHost } from "../../live-session/host";
import { rateLimiter } from "../../utils/rate-limiter";
import {
  LIVE_SESSION_UNAVAILABLE,
  createLiveSessionIpcHandlers,
  setupLiveSessionHandlers,
  type LiveSessionIpcDeps,
} from "../live-session-handlers";

const VIEW: LiveSessionSettingsView = {
  settings: DEFAULT_LIVE_SESSION_SETTINGS,
  hasTypesafeApiKey: false,
};
const SHORTCUT: LiveShortcutStatus = { state: "off", accelerator: "Control+Shift+L" };

const READINESS: LiveReadiness = {
  enabled: true,
  platformSupported: true,
  microphone: { ok: true },
  screenRecording: { ok: true },
  accessibility: { ok: true },
  realtimeKey: { ok: true },
  realtimePriced: { ok: true },
  deciderKey: { ok: true },
  shortcutRegistered: { ok: true },
  budget: { lifetimeSpentUsd: 0, lifetimeCapUsd: 20, blocked: false },
};

function fakeHost(overrides: Partial<LiveSessionHost> = {}): LiveSessionHost {
  return {
    status: vi.fn(() => ({ active: false })),
    isActive: vi.fn(() => false),
    toggle: vi.fn(async () => {}),
    start: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    readiness: vi.fn(async () => READINESS),
    onStatus: vi.fn(() => () => {}),
    dispose: vi.fn(async () => {}),
    ...overrides,
  };
}

function deps(overrides: Partial<LiveSessionIpcDeps> = {}) {
  const host = fakeHost();
  const value: LiveSessionIpcDeps = {
    settings: {
      getView: vi.fn(() => VIEW),
      saveSettings: vi.fn(() => VIEW),
      setTypesafeApiKey: vi.fn(() => ({ ...VIEW, hasTypesafeApiKey: true })),
      clearTypesafeApiKey: vi.fn(() => VIEW),
    },
    getHost: vi.fn(async () => host),
    applySettings: vi.fn(async () => SHORTCUT),
    shortcutStatus: vi.fn(async () => SHORTCUT),
    options: vi.fn(async () => ({ platformSupported: true, realtime: [], deciders: [] })),
    checkRateLimit: vi.fn(),
    ...overrides,
  };
  return { deps: value, host };
}

describe("live session IPC handlers", () => {
  it("reads settings and never takes arguments where none are expected", async () => {
    const { deps: d } = deps();
    const handlers = createLiveSessionIpcHandlers(d);
    await expect(handlers[IPC_CHANNELS.LIVE_SESSION_GET_SETTINGS](undefined)).resolves.toEqual({
      view: VIEW,
      shortcut: SHORTCUT,
    });
    await expect(handlers[IPC_CHANNELS.LIVE_SESSION_GET_SETTINGS]({ x: 1 })).rejects.toThrow(
      /no arguments/,
    );
    await expect(handlers[IPC_CHANNELS.LIVE_SESSION_START]("Numbers")).rejects.toThrow(
      /no arguments/,
    );
    await expect(handlers[IPC_CHANNELS.LIVE_SESSION_STOP]({ taskId: "abc" })).rejects.toThrow(
      /no arguments/,
    );
  });

  it("saves a valid patch and applies it", async () => {
    const { deps: d } = deps();
    const handlers = createLiveSessionIpcHandlers(d);
    const patch = {
      enabled: true,
      shortcut: "Control+Option+K",
      realtime: { provider: "gemini", model: "gemini-4-live", voice: "" },
      decider: { id: "typesafe-jev", jevRoute: "openrouter", model: "~typesafe/jev-latest" },
      sessionCapUsd: 3.5,
      liveIdleMs: 1200,
      spokenReplies: true,
    };
    await handlers[IPC_CHANNELS.LIVE_SESSION_SAVE_SETTINGS](patch);
    expect(d.settings.saveSettings).toHaveBeenCalledWith(patch);
    expect(d.applySettings).toHaveBeenCalled();
  });

  it("rejects bad settings input before saving", async () => {
    const { deps: d } = deps();
    const handlers = createLiveSessionIpcHandlers(d);
    const save = handlers[IPC_CHANNELS.LIVE_SESSION_SAVE_SETTINGS];
    for (const bad of [
      null,
      "enabled",
      [],
      { enabled: "yes" },
      { spokenReplies: "yes" },
      { spokenReplies: 1 },
      { unknownField: 1 },
      { typesafeApiKey: "sneaky" },
      { realtime: { provider: "someone-else" } },
      { realtime: { provider: "openai", model: "bad id with spaces" } },
      { realtime: { provider: "openai", extra: true } },
      { decider: { id: "cloud" } },
      { decider: { id: "structured", structuredModel: { providerType: "x", modelKey: "a\nb" } } },
      { sessionCapUsd: Number.POSITIVE_INFINITY },
      { sessionCapUsd: "5" },
      { shortcut: "x".repeat(200) },
    ]) {
      await expect(save(bad)).rejects.toThrow(/Invalid live session settings/);
    }
    expect(d.settings.saveSettings).not.toHaveBeenCalled();
  });

  it("takes the TypeSafe key only as { apiKey } and never returns it", async () => {
    const { deps: d } = deps();
    const handlers = createLiveSessionIpcHandlers(d);
    const set = handlers[IPC_CHANNELS.LIVE_SESSION_SET_TYPESAFE_KEY];
    await expect(set("ts_plain_string")).rejects.toThrow(/Invalid TypeSafe key/);
    await expect(set({ apiKey: "" })).rejects.toThrow(/Invalid TypeSafe key/);
    await expect(set({ apiKey: "k".repeat(2000) })).rejects.toThrow(/Invalid TypeSafe key/);
    const result = await set({ apiKey: "ts_secret_value_123" });
    expect(d.settings.setTypesafeApiKey).toHaveBeenCalledWith("ts_secret_value_123");
    expect(JSON.stringify(result)).not.toContain("ts_secret_value_123");
    await handlers[IPC_CHANNELS.LIVE_SESSION_CLEAR_TYPESAFE_KEY](undefined);
    expect(d.settings.clearTypesafeApiKey).toHaveBeenCalled();
  });

  it("starts and stops through the host, with plain errors", async () => {
    const { deps: d, host } = deps();
    const handlers = createLiveSessionIpcHandlers(d);
    await expect(handlers[IPC_CHANNELS.LIVE_SESSION_START](undefined)).resolves.toMatchObject({
      ok: true,
    });
    expect(host.start).toHaveBeenCalled();
    vi.mocked(host.start).mockRejectedValueOnce(new Error("Turn on Live session first."));
    await expect(handlers[IPC_CHANNELS.LIVE_SESSION_START](undefined)).resolves.toEqual({
      ok: false,
      status: { active: false },
      error: "Turn on Live session first.",
    });
    await handlers[IPC_CHANNELS.LIVE_SESSION_STOP](undefined);
    expect(host.stop).toHaveBeenCalledWith("user_stop");
  });

  it("says when this build can't run sessions", async () => {
    const { deps: d } = deps({ getHost: vi.fn(async () => null) });
    const handlers = createLiveSessionIpcHandlers(d);
    await expect(handlers[IPC_CHANNELS.LIVE_SESSION_GET_READINESS](undefined)).resolves.toEqual({
      available: false,
      reason: LIVE_SESSION_UNAVAILABLE,
    });
    await expect(handlers[IPC_CHANNELS.LIVE_SESSION_START](undefined)).resolves.toMatchObject({
      ok: false,
      error: LIVE_SESSION_UNAVAILABLE,
    });
    await expect(handlers[IPC_CHANNELS.LIVE_SESSION_STATUS](undefined)).resolves.toEqual({
      active: false,
    });
  });

  it("checks the rate limit of every channel", async () => {
    const { deps: d } = deps();
    const handlers = createLiveSessionIpcHandlers(d);
    for (const [channel, handle] of Object.entries(handlers)) {
      vi.mocked(d.checkRateLimit!).mockClear();
      await handle(channel === IPC_CHANNELS.LIVE_SESSION_SAVE_SETTINGS ? {} : undefined).catch(
        () => {},
      );
      expect(d.checkRateLimit).toHaveBeenCalledWith(channel);
    }
  });

  it("stops at the rate limit", async () => {
    const { deps: d } = deps({
      checkRateLimit: vi.fn(() => {
        throw new Error("Rate limit exceeded.");
      }),
    });
    const handlers = createLiveSessionIpcHandlers(d);
    await expect(handlers[IPC_CHANNELS.LIVE_SESSION_START](undefined)).rejects.toThrow(/Rate/);
    expect(d.getHost).not.toHaveBeenCalled();
  });
});

describe("setupLiveSessionHandlers", () => {
  beforeEach(() => {
    mocks.handlers.clear();
    for (const [name, channel] of Object.entries(IPC_CHANNELS)) {
      if (name.startsWith("LIVE_SESSION_")) rateLimiter.reset(channel);
    }
  });

  it("registers every channel and allows only the main window's top frame", async () => {
    const assertTrustedSender = vi.fn((event: { sender: string }) => {
      if (event.sender !== "main")
        throw new Error("Live session is restricted to the main app window");
    });
    const { deps: d } = deps({
      checkRateLimit: undefined,
      assertTrustedSender:
        assertTrustedSender as unknown as LiveSessionIpcDeps["assertTrustedSender"],
    });
    setupLiveSessionHandlers(d);
    const channels = [...mocks.handlers.keys()].sort();
    expect(channels).toEqual(
      [
        IPC_CHANNELS.LIVE_SESSION_GET_SETTINGS,
        IPC_CHANNELS.LIVE_SESSION_SAVE_SETTINGS,
        IPC_CHANNELS.LIVE_SESSION_SET_TYPESAFE_KEY,
        IPC_CHANNELS.LIVE_SESSION_CLEAR_TYPESAFE_KEY,
        IPC_CHANNELS.LIVE_SESSION_GET_READINESS,
        IPC_CHANNELS.LIVE_SESSION_GET_OPTIONS,
        IPC_CHANNELS.LIVE_SESSION_START,
        IPC_CHANNELS.LIVE_SESSION_STOP,
        IPC_CHANNELS.LIVE_SESSION_STATUS,
      ].sort(),
    );
    const start = mocks.handlers.get(IPC_CHANNELS.LIVE_SESSION_START)!;
    const top = { parent: null };
    await expect(
      Promise.resolve().then(() => start({ sender: "pill", senderFrame: top })),
    ).rejects.toThrow(/main app window/);
    await expect(
      Promise.resolve().then(() =>
        start({ sender: "main", senderFrame: { parent: { parent: null } } }),
      ),
    ).rejects.toThrow(/app window/);
    await expect(
      Promise.resolve().then(() => start({ sender: "main", senderFrame: null })),
    ).rejects.toThrow(/app window/);
    await expect(start({ sender: "main", senderFrame: top })).resolves.toMatchObject({ ok: true });
  });

  it("limits starts to a few a minute", async () => {
    const { deps: d } = deps({ checkRateLimit: undefined });
    setupLiveSessionHandlers(d);
    const start = mocks.handlers.get(IPC_CHANNELS.LIVE_SESSION_START)!;
    const event = { sender: "main", senderFrame: { parent: null } };
    const results: string[] = [];
    for (let i = 0; i < 12; i += 1) {
      try {
        await start(event);
        results.push("ok");
      } catch (error) {
        results.push(error instanceof Error ? error.message : String(error));
      }
    }
    expect(results.filter((value) => value === "ok").length).toBeLessThanOrEqual(10);
    expect(results.some((value) => /Rate limit/.test(value))).toBe(true);
  });
});
