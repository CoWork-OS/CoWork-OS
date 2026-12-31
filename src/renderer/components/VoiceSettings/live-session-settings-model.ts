/**
 * Pure helpers for Settings > Voice > Live session: the readiness checklist rows, the status
 * line and number parsing. Kept apart from the component so they can be tested without a DOM.
 */
import type {
  LivePhase,
  LiveReadiness,
  LiveSessionSettings,
  LiveSessionStatus,
} from "../../../shared/live-session";
import type { LiveShortcutStatus } from "../../../shared/live-session-ipc";
import { formatLiveSessionAccelerator } from "../../../shared/live-session-accelerator";

export type LiveSettingsTarget = "microphone" | "accessibility" | "screenRecording";

export interface LiveReadinessRow {
  id: string;
  ok: boolean;
  label: string;
  detail?: string;
  action?: { label: string; target: LiveSettingsTarget };
}

const PHASE_WORDS: Record<LivePhase, string> = {
  starting: "starting",
  listening: "listening",
  thinking: "thinking",
  speaking: "speaking",
  acting: "acting",
  done: "done",
  paused: "paused",
  waiting: "waiting for you",
  ending: "ending",
  ended: "ended",
  error: "stopped",
};

export function formatUsd(value: number): string {
  if (!Number.isFinite(value)) return "$0.00";
  return `$${value.toFixed(2)}`;
}

/** What macOS and the chosen models need, with a plain fix for each part that's missing. */
export function buildLiveReadinessRows(
  readiness: LiveReadiness,
  shortcut: string,
): LiveReadinessRow[] {
  if (!readiness.platformSupported) {
    return [{ id: "platform", ok: false, label: "macOS", detail: "Live session needs macOS." }];
  }
  const rows: LiveReadinessRow[] = [];
  const item = (
    id: string,
    label: string,
    entry: { ok: boolean; hint?: string },
    fallback: string,
    target?: LiveSettingsTarget,
  ) => {
    rows.push({
      id,
      ok: entry.ok,
      label,
      detail: entry.ok ? undefined : entry.hint || fallback,
      action: entry.ok || !target ? undefined : { label: "Open System Settings", target },
    });
  };
  item(
    "microphone",
    "Microphone",
    readiness.microphone,
    "Allow CoWork OS in System Settings > Privacy & Security > Microphone.",
    "microphone",
  );
  item(
    "screenRecording",
    "Screen Recording, to see the app's window",
    readiness.screenRecording,
    "Allow CoWork OS in System Settings > Privacy & Security > Screen Recording.",
    "screenRecording",
  );
  item(
    "accessibility",
    "Accessibility, to act in the app",
    readiness.accessibility,
    "Allow CoWork OS in System Settings > Privacy & Security > Accessibility.",
    "accessibility",
  );
  item(
    "realtimeKey",
    "Voice model key",
    readiness.realtimeKey,
    "Add a key for the voice model in Settings > AI Models.",
  );
  item(
    "realtimePriced",
    "Voice model price, so spending can be capped",
    readiness.realtimePriced,
    "CoWork OS has no price for this model, so it can't cap spending. Pick another model.",
  );
  item(
    "deciderKey",
    "Quick-check key",
    readiness.deciderKey,
    "Add a key for the quick checks, or pick Local rules.",
  );
  if (readiness.enabled) {
    item(
      "shortcut",
      `${formatLiveSessionAccelerator(shortcut)} shortcut`,
      readiness.shortcutRegistered,
      "Another app is using it. Pick another shortcut below.",
    );
  }
  const budget = readiness.budget;
  rows.push({
    id: "budget",
    ok: !budget.blocked,
    label: `Spent so far: ${formatUsd(budget.lifetimeSpentUsd)} of ${formatUsd(budget.lifetimeCapUsd)}`,
    detail: budget.blocked
      ? "The lifetime cap is reached. Raise it below to start new sessions."
      : undefined,
  });
  return rows;
}

/** "Live in Numbers · listening", or null when no session is running. */
export function liveStatusLine(status: LiveSessionStatus | null): string | null {
  if (!status?.active) return null;
  const phase = status.phase ? PHASE_WORDS[status.phase] : "running";
  const app = status.target?.appName?.trim();
  return app ? `Live in ${app} · ${phase}` : `Live session · ${phase}`;
}

/** The hint under "Speak replies" for the chosen voice model. */
export function speakRepliesHint(
  settings: Pick<LiveSessionSettings, "spokenReplies" | "realtime">,
): string {
  const provider = settings.realtime.provider;
  if (settings.spokenReplies)
    return provider === "voice-pipeline"
      ? "CoWork OS reads its replies aloud with the text-to-speech provider in Settings > Voice."
      : "CoWork OS reads its replies aloud in the voice above.";
  const silent =
    "CoWork OS works without talking. Its few replies (an answer you asked for, a question back, or a failure) show in the pill.";
  return provider === "xai" || provider === "gemini"
    ? `${silent} This voice model always answers in audio, so replies are still made as audio and billed, just not played.`
    : silent;
}

/** A plain sentence about the shortcut, or null when it is registered or turned off. */
export function shortcutProblem(status: LiveShortcutStatus | null): string | null {
  if (!status) return null;
  if (status.state === "registered" || status.state === "off") return null;
  return status.message || "The shortcut isn't working.";
}

/** A number typed in a field; null when it isn't one. */
export function parseNumberInput(text: string): number | null {
  const cleaned = text.trim().replace(/^\$/, "").replace(/,/g, "");
  if (!/^-?\d+(?:\.\d+)?$|^-?\.\d+$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}
