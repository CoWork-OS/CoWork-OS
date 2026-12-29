import { useState, useEffect, type ReactNode } from "react";
import { DictationSetupChecklist } from "./DictationSetupChecklist";
import { SettingsRow, SettingsSwitch } from "./memory/SettingsRow";
import { hasHostMethod } from "../host/browser-capabilities";
import "./memory-hub-settings.css";
import {
  NOTIFICATION_SOUND_NAMES,
  type CompletionNotificationMode,
  type NotificationSound,
  TraySettings as TraySettingsType,
} from "../../shared/types";

const COMPLETION_MODE_LABELS: Array<[CompletionNotificationMode, string]> = [
  ["never", "Never"],
  ["unfocused", "When CoWork is in the background"],
  ["always", "Always"],
];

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
  const [platform] = useState(detectPlatform);
  const isMacOS = platform === "darwin";
  const isLinux = platform === "linux";
  // In a browser these belong to the computer CoWork runs on, which may have no desktop.
  const supported =
    (isMacOS || isLinux || platform === "win32") && hasHostMethod("getTraySettings");
  const [settings, setSettings] = useState<TraySettingsType | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      setSettings(await window.electronAPI.getTraySettings());
      setError(null);
    } catch {
      setSettings(null);
      setError("These settings couldn't be read. Close and reopen Settings to try again.");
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
      setError("That didn't save. Try again.");
    } finally {
      setSaving(false);
    }
  };

  if (!supported) {
    if (section === "shortcuts") return null;
    return (
      <p className="settings-description">These settings aren't available on this system yet.</p>
    );
  }

  // Rows show at once, with their controls off until the saved values arrive.
  const locked = saving || !settings;
  const trayIconOn = settings?.enabled ?? false;
  const alertsOn = settings?.showNotifications ?? true;
  const trayLabel = isMacOS ? "menu bar" : "system tray";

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
            label: isMacOS ? "Show menu bar icon" : "Show system tray icon",
            hint: `Adds the CoWork leopard to the ${trayLabel}, with your channels, workspaces and a quick task. Quick Task works without it.${isLinux ? " GNOME shows it only with the AppIndicator extension, which Ubuntu includes." : ""}`,
            fallback: false,
          })}
          {isMacOS &&
            switchRow({
              setting: "showDockIcon",
              label: "Show Dock icon",
              hint: trayIconOn
                ? "Turn off to work from the menu bar only. The icon can still appear briefly when you open the app."
                : "Stays on while the menu bar icon is off, so you can always reopen CoWork.",
              fallback: true,
              forced: trayIconOn ? undefined : true,
              disabled: !trayIconOn,
            })}
          {switchRow({
            setting: "startMinimized",
            label: "Start with window closed",
            hint: `CoWork starts in the background. Open its window from the ${trayLabel}${isMacOS ? " or the Dock" : isLinux ? ", or by opening CoWork again" : ""}.`,
            fallback: false,
          })}
          {switchRow({
            setting: "closeToTray",
            label: "Close button hides, does not quit",
            hint:
              isMacOS || trayIconOn
                ? "Closing the window keeps CoWork running in the background."
                : "Needs the system tray icon, which is how you reopen a hidden window.",
            fallback: true,
            forced: isMacOS || trayIconOn ? undefined : false,
            disabled: !isMacOS && !trayIconOn,
          })}
          {switchRow({
            setting: "confirmQuitWhileRunning",
            label: "Ask before quitting while tasks run",
            hint: "Quitting stops any task that is still running.",
            fallback: true,
          })}
          {switchRow({
            setting: "preventSleepWhileRunning",
            label: "Keep the computer awake while tasks run",
            hint: "The display can still sleep, and closing the lid still puts the computer to sleep.",
            fallback: true,
          })}
        </>
      )}

      {section === "notifications" && (
        <>
          {switchRow({
            setting: "showNotifications",
            label: "Banner notifications",
            hint: "Short alerts for task updates, finished work and things that need you.",
            fallback: true,
          })}
          <SettingsRow
            label="When a task finishes"
            hint="For tasks you start. Scheduled tasks and bots have their own notification settings."
          >
            <select
              className="settings-select"
              value={settings?.completionNotifications ?? "unfocused"}
              onChange={(e) =>
                void save({ completionNotifications: e.target.value as CompletionNotificationMode })
              }
              disabled={locked || !alertsOn}
              aria-label="When a task finishes"
            >
              {COMPLETION_MODE_LABELS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </SettingsRow>
          {switchRow({
            setting: "showApprovalNotifications",
            label: "Approval alerts",
            hint: "When a task waits for your approval. The request stays in your inbox either way.",
            fallback: true,
            forced: alertsOn ? undefined : false,
            disabled: !alertsOn,
          })}
          {switchRow({
            setting: "showQuestionNotifications",
            label: "Question alerts",
            hint: "When a task asks you something. The question stays in your inbox either way.",
            fallback: true,
            forced: alertsOn ? undefined : false,
            disabled: !alertsOn,
          })}
          {switchRow({
            setting: "showApprovalSavedNotifications",
            label: "Approval saved notifications",
            hint: "When an approval is saved for reuse, for example after “Always allow”.",
            fallback: false,
          })}
          <SettingsRow
            label="Alert sound"
            hint={
              isMacOS
                ? "System default follows your macOS notification settings."
                : "Whether an alert plays the system notification sound."
            }
          >
            <select
              className="settings-select"
              value={settings?.notificationSound ?? "default"}
              onChange={(e) =>
                void save({ notificationSound: e.target.value as NotificationSound })
              }
              disabled={locked || !alertsOn}
              aria-label="Alert sound"
            >
              <option value="default">System default</option>
              <option value="none">None</option>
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
            label: "Capture the window in front with ⌘⇧2",
            hint: "Attaches a picture of the window, its title and page address to your message. Nothing is sent until you send the message. Needs Screen Recording permission.",
            fallback: true,
          })}
          {switchRow({
            setting: "dictationShortcut",
            label: "Dictate into any app with ⌃⇧Space",
            hint: "Press it, speak, and press it again: CoWork pastes what you said where your cursor is. Esc cancels. Your speech goes to the speech-to-text provider in Settings > Voice Mode, even when voice mode is off. Needs Microphone and Accessibility permission; without Accessibility the text is copied for you to paste.",
            fallback: false,
            below: settings?.dictationShortcut ? <DictationSetupChecklist enabled /> : undefined,
          })}
          {switchRow({
            setting: "voiceTaskShortcut",
            label: "Start or steer a session by voice with ⌃⇧Return",
            hint: "Say what you want done. After 3 seconds (Esc cancels) CoWork starts a session in the background, in your most recent workspace; click the pill's “To:” chip to send your words to a running session instead. Spoken requests can't change CoWork's own settings or personality. Speech goes to the provider in Settings > Voice Mode. Needs Microphone permission.",
            fallback: false,
            below: settings?.voiceTaskShortcut ? (
              <DictationSetupChecklist enabled kind="voice_task" />
            ) : undefined,
          })}
        </>
      )}
      {error && (
        <p className="settings-description" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
