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
import { translate, type CatalogStringKey } from "../../i18n/catalog";
import type { SupportedLanguage } from "../../i18n";

export type LiveSettingsTarget = "microphone" | "accessibility" | "screenRecording";

export interface LiveReadinessRow {
  id: string;
  ok: boolean;
  label: string;
  detail?: string;
  action?: { label: string; target: LiveSettingsTarget };
}

const PHASE_WORD_KEYS: Record<LivePhase, CatalogStringKey> = {
  starting: "settings.voice.liveSession.phase.starting",
  listening: "settings.voice.liveSession.phase.listening",
  thinking: "settings.voice.liveSession.phase.thinking",
  speaking: "settings.voice.liveSession.phase.speaking",
  acting: "settings.voice.liveSession.phase.acting",
  done: "settings.voice.liveSession.phase.done",
  paused: "settings.voice.liveSession.phase.paused",
  waiting: "settings.voice.liveSession.phase.waiting",
  ending: "settings.voice.liveSession.phase.ending",
  ended: "settings.voice.liveSession.phase.ended",
  error: "settings.voice.liveSession.phase.error",
};

export function formatUsd(value: number): string {
  if (!Number.isFinite(value)) return "$0.00";
  return `$${value.toFixed(2)}`;
}

/** What macOS and the chosen models need, with a plain fix for each part that's missing. */
export function buildLiveReadinessRows(
  readiness: LiveReadiness,
  shortcut: string,
  language: SupportedLanguage = "en",
): LiveReadinessRow[] {
  if (!readiness.platformSupported) {
    return [
      {
        id: "platform",
        ok: false,
        label: "macOS",
        detail: translate(language, "settings.voice.liveSession.platformDetail"),
      },
    ];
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
      action:
        entry.ok || !target
          ? undefined
          : {
              label: translate(language, "settings.voice.liveSession.openSystemSettings"),
              target,
            },
    });
  };
  item(
    "microphone",
    translate(language, "settings.voice.microphone.label"),
    readiness.microphone,
    translate(language, "settings.voice.liveSession.microphoneFallback"),
    "microphone",
  );
  item(
    "screenRecording",
    translate(language, "settings.voice.liveSession.screenRecordingLabel"),
    readiness.screenRecording,
    translate(language, "settings.voice.liveSession.screenRecordingFallback"),
    "screenRecording",
  );
  item(
    "accessibility",
    translate(language, "settings.voice.liveSession.accessibilityLabel"),
    readiness.accessibility,
    translate(language, "settings.voice.liveSession.accessibilityFallback"),
    "accessibility",
  );
  item(
    "realtimeKey",
    translate(language, "settings.voice.liveSession.realtimeKeyLabel"),
    readiness.realtimeKey,
    translate(language, "settings.voice.liveSession.realtimeKeyFallback"),
  );
  item(
    "realtimePriced",
    translate(language, "settings.voice.liveSession.realtimePricedLabel"),
    readiness.realtimePriced,
    translate(language, "settings.voice.liveSession.realtimePricedFallback"),
  );
  item(
    "deciderKey",
    translate(language, "settings.voice.liveSession.deciderKeyLabel"),
    readiness.deciderKey,
    translate(language, "settings.voice.liveSession.deciderKeyFallback"),
  );
  if (readiness.enabled) {
    item(
      "shortcut",
      translate(language, "settings.voice.liveSession.shortcutLabelWithKey", {
        shortcut: formatLiveSessionAccelerator(shortcut),
      }),
      readiness.shortcutRegistered,
      translate(language, "settings.voice.liveSession.shortcutFallback"),
    );
  }
  const budget = readiness.budget;
  rows.push({
    id: "budget",
    ok: !budget.blocked,
    label: translate(language, "settings.voice.liveSession.budgetLabel", {
      spent: formatUsd(budget.lifetimeSpentUsd),
      cap: formatUsd(budget.lifetimeCapUsd),
    }),
    detail: budget.blocked
      ? translate(language, "settings.voice.liveSession.budgetBlockedDetail")
      : undefined,
  });
  return rows;
}

/** "Live in Numbers — listening", or null when no session is running. */
export function liveStatusLine(
  status: LiveSessionStatus | null,
  language: SupportedLanguage = "en",
): string | null {
  if (!status?.active) return null;
  const phase = status.phase
    ? translate(language, PHASE_WORD_KEYS[status.phase])
    : translate(language, "settings.voice.liveSession.phase.running");
  const app = status.target?.appName?.trim();
  return app
    ? translate(language, "settings.voice.liveSession.statusInApp", { app, phase })
    : translate(language, "settings.voice.liveSession.statusSession", { phase });
}

/** The hint under "Speak replies" for the chosen voice model. */
export function speakRepliesHint(
  settings: Pick<LiveSessionSettings, "spokenReplies" | "realtime">,
  language: SupportedLanguage = "en",
): string {
  const provider = settings.realtime.provider;
  if (settings.spokenReplies)
    return provider === "voice-pipeline"
      ? translate(language, "settings.voice.liveSession.speakRepliesOnPipeline")
      : translate(language, "settings.voice.liveSession.speakRepliesOnVoice");
  return provider === "xai" || provider === "gemini"
    ? translate(language, "settings.voice.liveSession.speakRepliesOffAlwaysAudio")
    : translate(language, "settings.voice.liveSession.speakRepliesOff");
}

/** A plain sentence about the shortcut, or null when it is registered or turned off. */
export function shortcutProblem(
  status: LiveShortcutStatus | null,
  language: SupportedLanguage = "en",
): string | null {
  if (!status) return null;
  if (status.state === "registered" || status.state === "off") return null;
  return status.message || translate(language, "settings.voice.liveSession.shortcutInvalid");
}

/** A number typed in a field; null when it isn't one. */
export function parseNumberInput(text: string): number | null {
  const cleaned = text.trim().replace(/^\$/, "").replace(/,/g, "");
  if (!/^-?\d+(?:\.\d+)?$|^-?\.\d+$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}
