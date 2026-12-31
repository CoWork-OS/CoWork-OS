import path from "node:path";
import { randomUUID } from "node:crypto";
import type { ControlPlaneServer } from "./server";
import type { ControlPlaneClient } from "./client";
import { ErrorCodes } from "./protocol";
import { getUserDataDir } from "../utils/user-data-dir";
import { VoiceBudget } from "../voice/live/budget";
import { LiveVoiceSession } from "../voice/live/session";
import { connectOpenAIVoice } from "../voice/live/openai-transport";

export async function loadConfiguredVoiceKey(): Promise<string | undefined> {
  // Read the already-initialized host repository directly: the Node daemon does
  // not initialize the desktop voice settings manager. Never expose this to RPC.
  const { SecureSettingsRepository } = await import("../database/SecureSettingsRepository");
  if (SecureSettingsRepository.isInitialized()) {
    const voiceKey = SecureSettingsRepository.getInstance().load<{ openaiApiKey?: string }>(
      "voice",
    )?.openaiApiKey;
    if (voiceKey?.trim()) return voiceKey;
  }
  const { LLMProviderFactory } = await import("../agent/llm/provider-factory");
  return LLMProviderFactory.loadSettings().openai?.apiKey;
}

export function registerLiveVoiceMethods(options: {
  server: Pick<ControlPlaneServer, "registerMethod">;
  listTasks: () => Promise<Array<{ id: string; title: string; status: string }>>;
  budget?: VoiceBudget;
  getKey?: () => string | undefined | Promise<string | undefined>;
  connect?: typeof connectOpenAIVoice;
}): void {
  const { server } = options;
  const budget =
    options.budget ?? new VoiceBudget(path.join(getUserDataDir(), "live-voice-budget.json"));
  const sessions = new Map<
    string,
    { id: string; session: LiveVoiceSession; cleanup: () => void }
  >();
  const starting = new Map<string, symbol>();
  let generation = 0;
  const authorize = (c: ControlPlaneClient, write = false) =>
    c.isAuthenticated && c.isConnected && c.hasScope(write ? "admin" : "read");
  const requireAccess = (c: ControlPlaneClient, write = false) => {
    if (!authorize(c, write))
      throw { code: ErrorCodes.UNAUTHORIZED, message: "Voice permission denied" };
  };
  const get = (c: ControlPlaneClient, params: unknown) => {
    requireAccess(c);
    const entry = sessions.get(c.id);
    if (!entry || entry.id !== (params as { sessionId?: unknown } | null)?.sessionId)
      throw new Error("Voice session unavailable; reconnect voice");
    return entry.session;
  };
  server.registerMethod("voice.status", async (c) => {
    requireAccess(c);
    return budget.status();
  });
  server.registerMethod("voice.configure", async (c, params) => {
    requireAccess(c, true);
    const p = params as { enabled?: unknown; capUsd?: unknown } | null;
    if (typeof p?.enabled !== "boolean" || typeof p?.capUsd !== "number")
      throw { code: ErrorCodes.INVALID_PARAMS, message: "USD cap and enabled are required" };
    generation++;
    starting.clear();
    for (const entry of sessions.values()) entry.cleanup();
    await budget.configure(p.capUsd, p.enabled);
    return budget.status();
  });
  server.registerMethod("voice.start", async (c) => {
    requireAccess(c);
    if (sessions.has(c.id) || starting.has(c.id))
      throw new Error("Voice already started; stop before reconnecting");
    const attempt = Symbol();
    starting.set(c.id, attempt);
    const version = generation;
    const check = () => {
      requireAccess(c);
      if (version !== generation || starting.get(c.id) !== attempt)
        throw new Error("Voice start cancelled");
    };
    try {
      const key = await (options.getKey ?? loadConfiguredVoiceKey)();
      check();
      if (!key?.trim())
        throw new Error("Configure your OpenAI API key on the CoWork OS host first");
      const tasks = (await options.listTasks())
        .filter((t) =>
          [
            "pending",
            "queued",
            "planning",
            "executing",
            "paused",
            "blocked",
            "interrupted",
          ].includes(t.status),
        )
        .slice(0, 200)
        .map((t) => ({ id: t.id, title: t.title.slice(0, 200), status: t.status }));
      check();
      const reservation = await budget.reserve();
      check(); // Cancellation after reservation keeps the hold; no speculative refund.
      const id = randomUUID();
      const session = new LiveVoiceSession(
        budget,
        reservation,
        (write) => authorize(c, write) && version === generation,
        (event) => {
          c.sendEvent("voice.event", { ...event, sessionId: id });
        },
      );
      let terminate: () => void;
      try {
        terminate = (options.connect ?? connectOpenAIVoice)(key, session, tasks);
      } catch {
        session.close("Voice connection failed");
        throw new Error("Voice connection failed");
      }
      const cleanup = () => {
        session.close();
        terminate();
        if (sessions.get(c.id)?.id === id) sessions.delete(c.id);
        c.info.socket.off("close", cleanup);
      };
      sessions.set(c.id, { id, session, cleanup });
      c.info.socket.once("close", cleanup);
      return { started: true, sessionId: id };
    } finally {
      if (starting.get(c.id) === attempt) starting.delete(c.id);
    }
  });
  server.registerMethod("voice.begin", async (c, p) => {
    await get(c, p).begin();
    return {};
  });
  server.registerMethod("voice.audio", async (c, p) => {
    get(c, p).audio((p as { audio?: unknown } | null)?.audio);
    return {};
  });
  server.registerMethod("voice.commit", async (c, p) => {
    get(c, p).commit();
    return {};
  });
  server.registerMethod("voice.interrupt", async (c, p) => {
    get(c, p).interrupt();
    return {};
  });
  server.registerMethod("voice.stop", async (c, p) => {
    requireAccess(c);
    const id = (p as { sessionId?: unknown } | null)?.sessionId;
    const entry = sessions.get(c.id);
    if (id === undefined) {
      starting.delete(c.id);
      entry?.cleanup();
    } else if (entry?.id === id) entry.cleanup();
    return {};
  });
  server.registerMethod("voice.draft.review", async (c, p) => {
    requireAccess(c, true);
    return { draft: get(c, p).reviewDraft((p as { id?: unknown } | null)?.id), executed: false };
  });
}
