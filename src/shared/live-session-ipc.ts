/**
 * What the live session IPC sends to the settings screen. Secrets never appear here: the
 * TypeSafe key is reported as present or not (LiveSessionSettingsView.hasTypesafeApiKey).
 *
 * Kept free of DOM and Node types: src/shared is also compiled by the CLI and daemon configs.
 */
import type {
  LiveDeciderChoice,
  LiveReadiness,
  LiveRealtimeProvider,
  LiveSessionSettings,
  LiveSessionSettingsView,
  LiveSessionStatus,
} from "./live-session";

/** How a realtime model sees the target app's window. */
export type LiveWindowSight = "video" | "pictures" | "on_request";

export interface LiveRealtimeOption {
  id: LiveRealtimeProvider;
  label: string;
  /** The model used when none is entered; null = the chat model picked below (voice pipeline). */
  defaultModel: string | null;
  sight: LiveWindowSight;
  billing: "tokens" | "minutes" | "pipeline";
  /** One plain sentence: what leaves this Mac with this choice. */
  sends: string;
}

export interface LiveDeciderOption {
  id: LiveDeciderChoice;
  label: string;
  description: string;
  defaultModel: string | null;
  /** TypeSafe Jev's default model per route. */
  defaultModelByRoute?: Partial<Record<"typesafe" | "openrouter", string>>;
  /** Whether its requests leave this Mac. */
  network: boolean;
  /** One plain sentence: what leaves this Mac with this choice. */
  sends: string;
}

export interface LiveSessionOptions {
  /** Live sessions run on macOS only. */
  platformSupported: boolean;
  realtime: LiveRealtimeOption[];
  deciders: LiveDeciderOption[];
}

export type LiveShortcutState =
  /** Registered and listening. */
  | "registered"
  /** Live session is turned off, so nothing is registered. */
  | "off"
  /** Not macOS. */
  | "unsupported"
  /** Another app holds the same shortcut. */
  | "in_use"
  /** The saved shortcut can't be used. */
  | "invalid";

export interface LiveShortcutStatus {
  state: LiveShortcutState;
  /** The accelerator, as saved. */
  accelerator: string;
  /** Plain-language reason when it isn't registered. */
  message?: string;
}

export interface LiveSessionSettingsResult {
  view: LiveSessionSettingsView;
  shortcut: LiveShortcutStatus;
}

/**
 * A settings change from the settings screen. `realtime` and `decider` replace the whole
 * group; numbers are clamped to LIVE_SESSION_LIMITS by the main process.
 */
export type LiveSessionSettingsPatch = Partial<LiveSessionSettings>;

export type LiveReadinessResult =
  | { available: true; readiness: LiveReadiness }
  | { available: false; reason: string };

export interface LiveSessionActionResult {
  ok: boolean;
  status: LiveSessionStatus;
  /** Plain-language reason when ok is false. */
  error?: string;
}
