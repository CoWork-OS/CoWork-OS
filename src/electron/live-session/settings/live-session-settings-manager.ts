/**
 * Settings > Voice > Live session, stored in their own encrypted SecureSettingsRepository
 * category ("live-session").
 *
 * Every field is normalized on the way in and on the way out: unknown provider or quick-check
 * ids fall back to the defaults and numbers are clamped to LIVE_SESSION_LIMITS, so a damaged or
 * hand-edited row can't widen a cap. The only secret is an optional TypeSafe API key (or a
 * vault reference to one, read with resolveSecretValue). It is kept in the encrypted row and
 * never returned to the renderer: the settings screen gets `hasTypesafeApiKey` only.
 */
import { SecureSettingsRepository } from "../../database/SecureSettingsRepository";
import { createLogger } from "../../utils/logger";
import {
  DEFAULT_LIVE_SESSION_SETTINGS,
  LIVE_SESSION_LIMITS,
  type LiveDeciderChoice,
  type LiveModelRef,
  type LiveRealtimeProvider,
  type LiveSessionSettings,
  type LiveSessionSettingsView,
} from "../../../shared/live-session";
import type { LiveSessionSettingsPatch } from "../../../shared/live-session-ipc";
import { checkLiveSessionAccelerator } from "../../../shared/live-session-accelerator";
import { parseSecretReference } from "../../../shared/secret-references";

const logger = createLogger("LiveSessionSettings");

const CATEGORY = "live-session";

/**
 * The realtime providers and quick checks a setting may name. Kept here rather than read from
 * the adapter and decider registries so loading settings at startup doesn't load them; a test
 * keeps these lists equal to LIVE_PROVIDERS and DECIDERS.
 */
export const LIVE_REALTIME_PROVIDER_IDS = [
  "openai",
  "azure-openai",
  "xai",
  "gemini",
  "voice-pipeline",
] as const satisfies readonly LiveRealtimeProvider[];

export const LIVE_DECIDER_IDS = [
  "local",
  "openai-decisions",
  "typesafe-jev",
  "gemini",
  "structured",
] as const satisfies readonly LiveDeciderChoice[];

/** Provider model ids, Azure deployment names and OpenRouter slugs (which may start with "~"). */
export const LIVE_MODEL_ID_PATTERN = /^~?[A-Za-z0-9][A-Za-z0-9._:/@+~-]{0,127}$/;
export const LIVE_VOICE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const PROVIDER_TYPE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const MODEL_KEY_MAX = 200;
const CONTROL_CHARACTERS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/** A pasted TypeSafe key: printable, no spaces. Vault references are checked separately. */
export const TYPESAFE_KEY_MIN = 8;
export const TYPESAFE_KEY_MAX = 512;

interface StoredLiveSessionSettings extends LiveSessionSettings {
  /** TypeSafe API key or a vault reference to it. Encrypted at rest, main process only. */
  typesafeApiKey?: string;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

function clamp(
  value: unknown,
  limits: { min: number; max: number },
  fallback: number,
  step: "integer" | "cents",
): number {
  const number = typeof value === "number" ? value : Number.NaN;
  if (!Number.isFinite(number)) return fallback;
  const bounded = Math.min(limits.max, Math.max(limits.min, number));
  return step === "integer" ? Math.round(bounded) : Math.round(bounded * 100) / 100;
}

function modelId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return LIVE_MODEL_ID_PATTERN.test(trimmed) ? trimmed : undefined;
}

function voiceName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return LIVE_VOICE_PATTERN.test(trimmed) ? trimmed : undefined;
}

export function normalizeLiveModelRef(value: unknown): LiveModelRef | undefined {
  const raw = asRecord(value);
  const providerType = typeof raw.providerType === "string" ? raw.providerType.trim() : "";
  const modelKey = typeof raw.modelKey === "string" ? raw.modelKey.trim() : "";
  if (!PROVIDER_TYPE_PATTERN.test(providerType)) return undefined;
  if (!modelKey || modelKey.length > MODEL_KEY_MAX || CONTROL_CHARACTERS.test(modelKey)) {
    return undefined;
  }
  return { providerType, modelKey };
}

/** Settings as stored or sent, made safe: defaults for anything unknown, numbers clamped. */
export function normalizeLiveSessionSettings(value: unknown): LiveSessionSettings {
  const raw = asRecord(value);
  const defaults = DEFAULT_LIVE_SESSION_SETTINGS;
  const shortcut = checkLiveSessionAccelerator(raw.shortcut);

  const realtimeRaw = asRecord(raw.realtime);
  const provider = oneOf(
    realtimeRaw.provider,
    LIVE_REALTIME_PROVIDER_IDS,
    defaults.realtime.provider,
  );
  const realtimeModel = modelId(realtimeRaw.model);
  const voice = voiceName(realtimeRaw.voice);
  const pipelineModel = normalizeLiveModelRef(realtimeRaw.pipelineModel);

  const deciderRaw = asRecord(raw.decider);
  const deciderId = oneOf(deciderRaw.id, LIVE_DECIDER_IDS, defaults.decider.id);
  const deciderModel = modelId(deciderRaw.model);
  const jevRoute =
    deciderRaw.jevRoute === "typesafe" || deciderRaw.jevRoute === "openrouter"
      ? deciderRaw.jevRoute
      : undefined;
  const structuredModel = normalizeLiveModelRef(deciderRaw.structuredModel);

  const limits = LIVE_SESSION_LIMITS;
  return {
    enabled: raw.enabled === true,
    shortcut: shortcut.ok ? shortcut.accelerator : defaults.shortcut,
    realtime: {
      provider,
      ...(realtimeModel ? { model: realtimeModel } : {}),
      ...(voice ? { voice } : {}),
      ...(pipelineModel ? { pipelineModel } : {}),
    },
    decider: {
      id: deciderId,
      ...(deciderModel ? { model: deciderModel } : {}),
      ...(jevRoute ? { jevRoute } : {}),
      ...(structuredModel ? { structuredModel } : {}),
    },
    ignoreSpeechNotForCoWork: raw.ignoreSpeechNotForCoWork === true,
    spokenReplies: raw.spokenReplies === true,
    askToUseMouse: raw.askToUseMouse !== false,
    idleTimeoutSec: clamp(
      raw.idleTimeoutSec,
      limits.idleTimeoutSec,
      defaults.idleTimeoutSec,
      "integer",
    ),
    sessionCapUsd: clamp(raw.sessionCapUsd, limits.sessionCapUsd, defaults.sessionCapUsd, "cents"),
    sessionMinutesCap: clamp(
      raw.sessionMinutesCap,
      limits.sessionMinutesCap,
      defaults.sessionMinutesCap,
      "integer",
    ),
    lifetimeCapUsd: clamp(
      raw.lifetimeCapUsd,
      limits.lifetimeCapUsd,
      defaults.lifetimeCapUsd,
      "cents",
    ),
    liveIdleMs: clamp(raw.liveIdleMs, limits.liveIdleMs, defaults.liveIdleMs, "integer"),
  };
}

/** A stored key or reference, or undefined when it is missing or malformed. */
function readStoredKey(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const reference = parseSecretReference(trimmed);
  if (reference) return reference.ok ? trimmed : undefined;
  return trimmed.length >= TYPESAFE_KEY_MIN &&
    trimmed.length <= TYPESAFE_KEY_MAX &&
    /^[\x21-\x7e]+$/.test(trimmed)
    ? trimmed
    : undefined;
}

/**
 * Checks a TypeSafe key or vault reference from the settings screen. Returns the value to
 * store, or throws an Error whose message can be shown as is.
 */
export function checkTypesafeApiKeyInput(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new Error("Paste a TypeSafe API key.");
  const trimmed = value.trim();
  // parseSecretReference is null for a pasted key and checks the shape of a vault reference.
  const reference = parseSecretReference(trimmed);
  if (reference) {
    if (!reference.ok) throw new Error(reference.error);
    return trimmed;
  }
  if (!/^[\x21-\x7e]+$/.test(trimmed)) {
    throw new Error("A TypeSafe key has no spaces or special characters.");
  }
  if (trimmed.length < TYPESAFE_KEY_MIN || trimmed.length > TYPESAFE_KEY_MAX) {
    throw new Error("That doesn't look like a TypeSafe API key.");
  }
  return trimmed;
}

function storedFrom(value: unknown): StoredLiveSessionSettings {
  const settings = normalizeLiveSessionSettings(value);
  const key = readStoredKey(asRecord(value).typesafeApiKey);
  return key ? { ...settings, typesafeApiKey: key } : settings;
}

export class LiveSessionSettingsManager {
  private static cached: StoredLiveSessionSettings | null = null;

  private static loadStored(): StoredLiveSessionSettings {
    if (this.cached) return this.cached;
    // Defaults until storage is open, but never cached: a later save must not replace the
    // stored settings (and key) with them.
    if (!SecureSettingsRepository.isInitialized()) return { ...DEFAULT_LIVE_SESSION_SETTINGS };
    try {
      this.cached = storedFrom(SecureSettingsRepository.getInstance().load(CATEGORY));
      return this.cached;
    } catch (error) {
      logger.error("Failed to load live session settings:", error);
      return { ...DEFAULT_LIVE_SESSION_SETTINGS };
    }
  }

  private static write(next: StoredLiveSessionSettings): void {
    if (!SecureSettingsRepository.isInitialized()) {
      throw new Error("Settings storage isn't ready yet. Try again in a moment.");
    }
    if (!SecureSettingsRepository.getInstance().save(CATEGORY, next)) {
      throw new Error("Live session settings were not saved: secure storage refused the write.");
    }
    this.cached = next;
  }

  /** The settings, without the key. */
  static loadSettings(): LiveSessionSettings {
    const { typesafeApiKey: _key, ...settings } = this.loadStored();
    return settings;
  }

  /** What the settings screen may read. */
  static getView(): LiveSessionSettingsView {
    const stored = this.loadStored();
    return { settings: this.loadSettings(), hasTypesafeApiKey: Boolean(stored.typesafeApiKey) };
  }

  /**
   * Saves a change. `realtime` and `decider` replace their whole group. A shortcut that can't
   * be used is refused with its reason rather than quietly replaced.
   */
  static saveSettings(patch: LiveSessionSettingsPatch): LiveSessionSettingsView {
    if (patch.shortcut !== undefined) {
      const check = checkLiveSessionAccelerator(patch.shortcut);
      if (!check.ok) throw new Error(check.reason);
    }
    const current = this.loadStored();
    const next = storedFrom({ ...current, ...patch, typesafeApiKey: current.typesafeApiKey });
    this.write(next);
    return this.getView();
  }

  static setTypesafeApiKey(value: string): LiveSessionSettingsView {
    const key = checkTypesafeApiKeyInput(value);
    this.write({ ...this.loadStored(), typesafeApiKey: key });
    return this.getView();
  }

  static clearTypesafeApiKey(): LiveSessionSettingsView {
    const { typesafeApiKey: _key, ...rest } = this.loadStored();
    this.write(rest);
    return this.getView();
  }

  /**
   * Main process only: the stored TypeSafe key, or a vault reference (op://, bws://, bw://)
   * that must go through resolveTypesafeApiKey before use.
   */
  static loadTypesafeApiKey(): string | undefined {
    return this.loadStored().typesafeApiKey;
  }

  /** Main process only: the TypeSafe key with any vault reference read. */
  static async resolveTypesafeApiKey(): Promise<string | undefined> {
    const stored = this.loadTypesafeApiKey();
    if (!stored) return undefined;
    // Loaded on use: settings are read at startup, vault references only when a session starts.
    const { resolveSecretValue } = await import("../../security/secret-references/resolver");
    return (await resolveSecretValue(stored))?.trim() || undefined;
  }

  static clearCache(): void {
    this.cached = null;
  }
}
