import { useState, useEffect, type ReactNode } from "react";
import { DictationSetupChecklist } from "./DictationSetupChecklist";
import { SettingsRow, SettingsSwitch } from "./memory/SettingsRow";
import { hasHostMethod } from "../host/browser-capabilities";
import { useText } from "../i18n";
import { tray } from "../i18n/en/tray";
import "./memory-hub-settings.css";
import {
  NOTIFICATION_SOUND_NAMES,
  type CompletionNotificationMode,
  type NotificationSound,
  TraySettings as TraySettingsType,
} from "../../shared/types";

const COMPLETION_MODES: CompletionNotificationMode[] = ["never", "unfocused", "always"];

type SwitchKey = {
  [K in keyof TraySettingsType]-?: NonNullable<TraySettingsType[K]> extends boolean ? K : never;
}[keyof TraySettingsType];

interface TraySettingsProps {
  /**
   * Which rows to show. They are saved together but belong to different settings pages: the app
   * window (General), alerts (Notifications) and the keys that work in any app (Keyboard
   * shortcuts).
   */
  section: "app" | "notifications" | "shortcuts";
}

function detectPlatform(): string {
  if (window.electronAPI?.getPlatform) {
    return window.electronAPI.getPlatform();
  }
  if (typeof navigator === "undefined") {
    return "unknown";
  }
  const platform = navigator.platform.toLowerCase();
  if (platform.includes("win")) return "win32";
  if (platform.includes("mac")) return "darwin";
  return "linux";
}

export function TraySettings({ section }: TraySettingsProps) {
  const t = useText(tray);
  const [platform] = useState(detectPlatform);
  const isMacOS = platform === "darwin";
  const isLinux = platform === "linux";
  const os = isMacOS ? "mac" : isLinux ? "linux" : "windows";
  // In a browser these belong to the computer CoWork runs on, which may have no desktop.
  const supported =
    (isMacOS || isLinux || platform === "win32") && hasHostMethod("getTraySettings");
  const [settings, setSettings] = useState<TraySettingsType | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<"read" | "save" | null>(null);

  const load = async () => {
    try {
      setSettings(await window.electronAPI.getTraySettings());
      setError(null);
    } catch {
      setSettings(null);
      setError("read");
    }
  };

  useEffect(() => {
    if (supported) void load();
  }, [supported]);

  const save = async (patch: Partial<TraySettingsType>) => {
    setSaving(true);
    try {
      const result = await window.electronAPI.saveTraySettings(patch);
      if (result.settings) setSettings(result.settings);
      setError(null);
    } catch {
      await load();
      setError("save");
    } finally {
      setSaving(false);
    }
  };

  if (!supported) {
    if (section === "shortcuts") return null;
    return <p className="settings-description">{t("unavailable")}</p>;
  }

  // Rows show at once, with their controls off until the saved values arrive.
  const locked = saving || !settings;
  const trayIconOn = settings?.enabled ?? false;
  const alertsOn = settings?.showNotifications ?? true;

  const switchRow = (row: {
    setting: SwitchKey;
    label: string;
    hint: ReactNode;
    /** The value before anything is saved. */
    fallback: boolean;
    /** Shown instead of the saved value while the row does not apply. */
    forced?: boolean;
    disabled?: boolean;
    below?: ReactNode;
  }) => (
    <SettingsRow label={row.label} hint={row.hint} below={row.below}>
      <SettingsSwitch
        label={row.label}
        checked={row.forced ?? settings?.[row.setting] ?? row.fallback}
        disabled={locked || row.disabled}
        onChange={(checked) => void save({ [row.setting]: checked } as Partial<TraySettingsType>)}
      />
    </SettingsRow>
  );

  return (
    <div className="tray-settings" aria-busy={!settings && !error}>
      {section === "app" && (
        <>
          {switchRow({
            setting: "enabled",
            label: t(isMacOS ? "menuBarIcon" : "trayIcon"),
            hint: t(`iconHint.${os}`),
            fallback: false,
          })}
          {isMacOS &&
            switchRow({
              setting: "showDockIcon",
              label: t("dockIcon"),
              hint: t(trayIconOn ? "dockIconHint" : "dockIconHintLocked"),
              fallback: true,
              forced: trayIconOn ? undefined : true,
              disabled: !trayIconOn,
            })}
          {switchRow({
            setting: "startMinimized",
            label: t("startClosed"),
            hint: t(`startClosedHint.${os}`),
            fallback: false,
          })}
          {switchRow({
            setting: "closeToTray",
            label: t("closeHides"),
            hint: t(isMacOS || trayIconOn ? "closeHidesHint" : "closeHidesHintLocked"),
            fallback: true,
            forced: isMacOS || trayIconOn ? undefined : false,
            disabled: !isMacOS && !trayIconOn,
          })}
          {switchRow({
            setting: "confirmQuitWhileRunning",
            label: t("confirmQuit"),
            hint: t("confirmQuitHint"),
            fallback: true,
          })}
          {switchRow({
            setting: "preventSleepWhileRunning",
            label: t("keepAwake"),
            hint: t("keepAwakeHint"),
            fallback: true,
          })}
        </>
      )}

      {section === "notifications" && (
        <>
          {switchRow({
            setting: "showNotifications",
            label: t("banners"),
            hint: t("bannersHint"),
            fallback: true,
          })}
          <SettingsRow label={t("completion")} hint={t("completionHint")}>
            <select
              className="settings-select"
              value={settings?.completionNotifications ?? "unfocused"}
              onChange={(e) =>
                void save({ completionNotifications: e.target.value as CompletionNotificationMode })
              }
              disabled={locked || !alertsOn}
              aria-label={t("completion")}
            >
              {COMPLETION_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {t(`completion.${mode}`)}
                </option>
              ))}
            </select>
          </SettingsRow>
          {switchRow({
            setting: "showApprovalNotifications",
            label: t("approvalAlerts"),
            hint: t("approvalAlertsHint"),
            fallback: true,
            forced: alertsOn ? undefined : false,
            disabled: !alertsOn,
          })}
          {switchRow({
            setting: "showQuestionNotifications",
            label: t("questionAlerts"),
            hint: t("questionAlertsHint"),
            fallback: true,
            forced: alertsOn ? undefined : false,
            disabled: !alertsOn,
          })}
          {switchRow({
            setting: "showApprovalSavedNotifications",
            label: t("approvalSaved"),
            hint: t("approvalSavedHint"),
            fallback: false,
          })}
          <SettingsRow label={t("sound")} hint={t(isMacOS ? "soundHintMac" : "soundHint")}>
            <select
              className="settings-select"
              value={settings?.notificationSound ?? "default"}
              onChange={(e) =>
                void save({ notificationSound: e.target.value as NotificationSound })
              }
              disabled={locked || !alertsOn}
              aria-label={t("sound")}
            >
              <option value="default">{t("soundDefault")}</option>
              <option value="none">{t("soundNone")}</option>
              {isMacOS &&
                NOTIFICATION_SOUND_NAMES.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
            </select>
          </SettingsRow>
        </>
      )}

      {section === "shortcuts" && isMacOS && (
        <>
          {switchRow({
            setting: "windowCaptureShortcut",
            label: t("windowCapture"),
            hint: t("windowCaptureHint"),
            fallback: true,
          })}
          {switchRow({
            setting: "dictationShortcut",
            label: t("dictation"),
            hint: t("dictationHint"),
            fallback: false,
            below: settings?.dictationShortcut ? <DictationSetupChecklist enabled /> : undefined,
          })}
          {switchRow({
            setting: "voiceTaskShortcut",
            label: t("voiceTask"),
            hint: t("voiceTaskHint"),
            fallback: false,
            below: settings?.voiceTaskShortcut ? (
              <DictationSetupChecklist enabled kind="voice_task" />
            ) : undefined,
          })}
        </>
      )}
      {error && (
        <p className="settings-description" role="alert">
          {t(error === "read" ? "readFailed" : "saveFailed")}
        </p>
      )}
    </div>
  );
}
