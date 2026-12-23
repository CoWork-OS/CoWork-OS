/**
 * Live session: talk to CoWork while it works in one app in the background.
 *
 * Shared types for the settings screen, the main-process controller and the floating
 * live pill. Kept free of DOM and Node types: src/shared is also compiled by the CLI and
 * daemon configs.
 */

export type LiveRealtimeProvider = "openai" | "azure-openai" | "xai" | "gemini" | "voice-pipeline";

export type LiveDeciderChoice =
  | "local"
  | "openai-decisions"
  | "typesafe-jev"
  | "gemini"
  | "structured";

/** A CoWork chat model, for the voice pipeline and the "any model" quick checks. */
export interface LiveModelRef {
  providerType: string;
  modelKey: string;
}

export interface LiveSessionSettings {
  /** Off until the person turns it on. */
  enabled: boolean;
  /** Electron accelerator that starts and ends a session. */
  shortcut: string;
  realtime: {
    provider: LiveRealtimeProvider;
    /** Provider model id; the provider's default when unset. */
    model?: string;
    voice?: string;
    /** Only for "voice-pipeline": the chat model that sees the window and calls tools. */
    pipelineModel?: LiveModelRef;
  };
  decider: {
    id: LiveDeciderChoice;
    model?: string;
    /** Only for "typesafe-jev". */
    jevRoute?: "typesafe" | "openrouter";
    /** Only for "structured". */
    structuredModel?: LiveModelRef;
  };
  /** Hold each reply until the quick check says the speech was meant for CoWork. */
  ignoreSpeechNotForCoWork: boolean;
  /**
   * Say replies out loud. Off by default: CoWork works silently and shows its few short
   * replies (an answer, a question back, a failure) in the pill.
   */
  spokenReplies: boolean;
  /**
   * When an action can't be done in the background (a click in a web page, a drag), ask once
   * per session to use the person's mouse and keyboard. Off: the session never asks.
   */
  askToUseMouse: boolean;
  /** Ends the session after this long with no speech and no action. */
  idleTimeoutSec: number;
  sessionCapUsd: number;
  sessionMinutesCap: number;
  lifetimeCapUsd: number;
  /** How long your keyboard and mouse must be still before CoWork acts in the app in front. */
  liveIdleMs: number;
}

export const LIVE_SESSION_LIMITS = {
  idleTimeoutSec: { min: 30, max: 900 },
  sessionCapUsd: { min: 0.1, max: 100 },
  sessionMinutesCap: { min: 1, max: 120 },
  lifetimeCapUsd: { min: 0, max: 10_000 },
  liveIdleMs: { min: 300, max: 5000 },
} as const;

export const DEFAULT_LIVE_SESSION_SETTINGS: LiveSessionSettings = {
  enabled: false,
  shortcut: "Control+Shift+L",
  realtime: { provider: "openai" },
  decider: { id: "local" },
  ignoreSpeechNotForCoWork: false,
  spokenReplies: false,
  askToUseMouse: true,
  idleTimeoutSec: 120,
  sessionCapUsd: 2,
  sessionMinutesCap: 15,
  lifetimeCapUsd: 20,
  liveIdleMs: 800,
};

/** What the settings screen may read: secrets are reported as present or not, never returned. */
export interface LiveSessionSettingsView {
  settings: LiveSessionSettings;
  hasTypesafeApiKey: boolean;
}

export type LivePhase =
  | "starting"
  | "listening"
  | "thinking"
  | "speaking"
  | "acting"
  /** Briefly, after a request is finished; then listening again. */
  | "done"
  | "paused"
  | "waiting"
  | "ending"
  | "ended"
  | "error";

export type LivePendingPrompt =
  /** Allow for this session / Deny. "Always allow" is offered only in the main window. */
  | { id: string; kind: "approval"; title: string; detail: string }
  /** A risky action waits for Do it / Cancel. Speech never answers it. */
  | { id: string; kind: "confirm"; title: string; detail: string }
  /** A suggested task: Open in CoWork (where it is read in full and started) / Dismiss. */
  | { id: string; kind: "task_draft"; title: string; prompt: string };

export type LivePillChoice = "allow" | "deny" | "do_it" | "cancel" | "start" | "dismiss";

export type LivePillAction =
  | { type: "stop" }
  | { type: "answer"; promptId: string; choice: LivePillChoice };

export interface LiveSessionViewState {
  sessionId: string;
  phase: LivePhase;
  target?: { appName: string; bundleId?: string };
  /** The latest line said by the person or by CoWork. */
  caption?: { role: "user" | "agent"; text: string };
  spendUsd: number;
  capUsd: number;
  /** False when some of the session's spend couldn't be counted (a model without a price). */
  spendFullyTracked?: boolean;
  pending?: LivePendingPrompt;
  /** Plain-language status or error. */
  message?: string;
}

/** Audio for the pill to play. "encoded" is anything decodeAudioData accepts (mp3, wav). */
export interface LiveAudioOut {
  itemId: string;
  data: Uint8Array;
  format: "pcm16" | "encoded";
  sampleRate?: number;
}

/** Screen rectangle in points, top-left origin. */
export interface LiveScreenRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type LiveEndReason =
  | "user_stop"
  | "shortcut"
  | "escape_twice"
  | "idle"
  | "cap"
  | "error"
  | "window_gone"
  | "provider_closed"
  | "app_quit";

export interface LiveReadinessItem {
  ok: boolean;
  /** Plain-language fix when not ok. */
  hint?: string;
}

export interface LiveReadiness {
  enabled: boolean;
  platformSupported: boolean;
  microphone: LiveReadinessItem;
  screenRecording: LiveReadinessItem;
  accessibility: LiveReadinessItem;
  realtimeKey: LiveReadinessItem;
  /** The chosen realtime model has a current reviewed price, so spending can be capped. */
  realtimePriced: LiveReadinessItem;
  deciderKey: LiveReadinessItem;
  shortcutRegistered: LiveReadinessItem;
  budget: { lifetimeSpentUsd: number; lifetimeCapUsd: number; blocked: boolean };
}

export interface LiveSessionStatus {
  active: boolean;
  sessionId?: string;
  taskId?: string;
  phase?: LivePhase;
  target?: { appName: string; bundleId?: string };
}
