import { useCallback, useEffect, useState } from "react";
import { Check, CircleAlert } from "lucide-react";
import type { DictationSetupStatus } from "../../shared/types";
import { hasHostMethod } from "../host/browser-capabilities";
import { translate } from "../i18n/catalog";
import type { SupportedLanguage } from "../i18n";
import { useTranslation } from "../i18n/useTranslation";
import { MicrophonePicker } from "./MicrophonePicker/MicrophonePicker";

interface ChecklistRow {
  id: string;
  ok: boolean;
  label: string;
  detail?: string;
  action?: { label: string; run: () => void | Promise<void> };
}

/** Dictation into other apps, or voice tasks (which share the microphone and provider). */
export type VoiceSetupKind = "dictation" | "voice_task";

/** The rows of the dictation or voice task checklist, from what the main process reports. */
export function buildDictationChecklist(
  status: DictationSetupStatus,
  actions: {
    allowMicrophone: () => void | Promise<void>;
    openSettings: (target: "microphone" | "accessibility") => void | Promise<void>;
  },
  kind: VoiceSetupKind = "dictation",
  language: SupportedLanguage = "en",
): ChecklistRow[] {
  const rows: ChecklistRow[] = [
    {
      id: "transcription",
      ok: status.transcriptionReady,
      label: translate(language, "settings.system.tray.dictation.speechToTextProvider"),
      detail: status.transcriptionReady
        ? undefined
        : translate(language, "settings.system.tray.dictation.setUpInVoice"),
    },
  ];
  const microphoneOk = status.microphone === "granted";
  rows.push({
    id: "microphone",
    ok: microphoneOk,
    label: translate(language, "settings.system.tray.dictation.microphone"),
    detail: microphoneOk
      ? undefined
      : status.microphone === "not-determined"
        ? translate(language, "settings.system.tray.dictation.macosNotAsked")
        : translate(language, "settings.system.tray.dictation.turnedOffInSettings"),
    action: microphoneOk
      ? undefined
      : status.microphone === "not-determined"
        ? {
            label: translate(language, "settings.system.tray.dictation.allow"),
            run: actions.allowMicrophone,
          }
        : {
            label: translate(language, "settings.system.tray.dictation.openSystemSettings"),
            run: () => actions.openSettings("microphone"),
          },
  });
  if (kind === "voice_task") {
    // Voice tasks never paste, so Accessibility isn't needed.
    if (status.voiceTask?.enabled) {
      rows.push({
        id: "shortcut",
        ok: status.voiceTask.shortcutRegistered,
        label: translate(language, "settings.system.tray.dictation.returnShortcut"),
        detail: status.voiceTask.shortcutRegistered
          ? undefined
          : translate(language, "settings.system.tray.dictation.shortcutInUse"),
      });
    }
    return rows;
  }
  rows.push({
    id: "accessibility",
    ok: status.accessibility,
    label: translate(language, "settings.system.tray.dictation.accessibilityLabel"),
    detail: status.accessibility
      ? undefined
      : translate(language, "settings.system.tray.dictation.accessibilityDetail"),
    action: status.accessibility
      ? undefined
      : {
          label: translate(language, "settings.system.tray.dictation.openSystemSettings"),
          run: () => actions.openSettings("accessibility"),
        },
  });
  if (status.enabled) {
    rows.push({
      id: "shortcut",
      ok: status.shortcutRegistered,
      label: translate(language, "settings.system.tray.dictation.spaceShortcut"),
      detail: status.shortcutRegistered
        ? undefined
        : translate(language, "settings.system.tray.dictation.shortcutInUse"),
    });
  }
  return rows;
}

/** What dictation into other apps needs, checked live, with a way to fix each part. */
export function DictationSetupChecklist({
  enabled,
  kind = "dictation",
}: {
  enabled: boolean;
  kind?: VoiceSetupKind;
}) {
  const { t, language } = useTranslation();
  const [status, setStatus] = useState<DictationSetupStatus | null>(null);
  const available = hasHostMethod("getDictationStatus");

  const refresh = useCallback(async () => {
    if (!available) return;
    try {
      setStatus(await window.electronAPI.getDictationStatus());
    } catch {
      setStatus(null);
    }
  }, [available]);

  // Read again when the setting changes and when the window comes back from System Settings.
  useEffect(() => {
    void refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [enabled, refresh]);

  if (!available || !status?.supported) return null;

  const rows = buildDictationChecklist(
    status,
    {
      allowMicrophone: async () => setStatus(await window.electronAPI.requestDictationMicrophone()),
      openSettings: async (target) => {
        await window.electronAPI.openSystemSettings(target);
      },
    },
    kind,
    language,
  );

  return (
    <div
      className="dictation-checklist"
      lang={language}
      aria-label={
        kind === "voice_task"
          ? t("settings.system.tray.dictation.voiceTaskSetupAria")
          : t("settings.system.tray.dictation.dictationSetupAria")
      }
    >
      <ul>
        {rows.map((row) => (
          <li key={row.id} className={row.ok ? "is-ok" : "is-missing"}>
            {row.ok ? (
              <Check size={14} aria-label={t("settings.system.tray.dictation.readyAria")} />
            ) : (
              <CircleAlert
                size={14}
                aria-label={t("settings.system.tray.dictation.needsAttentionAria")}
              />
            )}
            <span className="dictation-checklist-text">
              <span className="dictation-checklist-label">{row.label}</span>
              {row.detail && <span className="dictation-checklist-detail">{row.detail}</span>}
            </span>
            {row.action && (
              <button type="button" className="dictation-checklist-action" onClick={row.action.run}>
                {row.action.label}
              </button>
            )}
          </li>
        ))}
      </ul>
      <MicrophonePicker compact />
      <button type="button" className="dictation-checklist-recheck" onClick={() => void refresh()}>
        {t("settings.system.tray.dictation.checkAgain")}
      </button>
    </div>
  );
}
