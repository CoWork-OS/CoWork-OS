import { useEffect, useState } from "react";
import { hasHostMethod } from "../host/browser-capabilities";
import type { TodayPrepSettings } from "../../shared/today-prep";
import { useText } from "../i18n";
import { general } from "../i18n/en/general";
import { SettingsRow, SettingsSwitch } from "./memory/SettingsRow";

/**
 * Morning prep for Today: on/off and its time. Stored in the main process; hidden where the
 * host can't run it (the browser host).
 */
export function TodayPrepSetting({ disabled }: { disabled?: boolean }) {
  const t = useText(general);
  const available =
    hasHostMethod("getTodayPrepSettings") &&
    typeof window.electronAPI?.getTodayPrepSettings === "function";
  const [settings, setSettings] = useState<TodayPrepSettings | null>(null);
  const [error, setError] = useState<"read" | "save" | null>(null);

  useEffect(() => {
    if (!available) return;
    let live = true;
    window.electronAPI
      .getTodayPrepSettings()
      .then((loaded) => live && setSettings(loaded))
      .catch(() => live && setError("read"));
    return () => {
      live = false;
    };
  }, [available]);

  const errorText = error && (
    <p className="settings-description">
      {t(error === "read" ? "morningReadFailed" : "morningSaveFailed")}
    </p>
  );
  if (!available || !settings) return errorText;

  const save = async (patch: Partial<TodayPrepSettings>) => {
    const previous = settings;
    setSettings({ ...settings, ...patch });
    setError(null);
    const result = await window.electronAPI.setTodayPrepSettings(patch).catch(() => null);
    if (result?.ok) {
      setSettings(result.settings);
    } else {
      setSettings(previous);
      setError("save");
    }
  };

  return (
    <SettingsRow label={t("morning")} hint={t("morningHint")} below={errorText}>
      <input
        type="time"
        className="settings-input"
        aria-label={t("morningTime")}
        value={settings.time}
        disabled={disabled || !settings.enabled}
        onChange={(event) => {
          if (/^\d{2}:\d{2}$/.test(event.target.value)) void save({ time: event.target.value });
        }}
      />
      <SettingsSwitch
        label={t("morning")}
        checked={settings.enabled}
        disabled={disabled}
        onChange={(enabled) => void save({ enabled })}
      />
    </SettingsRow>
  );
}
