import { useEffect, useState } from "react";
import { hasHostMethod } from "../host/browser-capabilities";
import type { TodayPrepSettings } from "../../shared/today-prep";
import { SettingsRow, SettingsSwitch } from "./memory/SettingsRow";

/**
 * Morning prep for Today: on/off and its time. Stored in the main process; hidden where the
 * host can't run it (the browser host).
 */
export function TodayPrepSetting({ disabled }: { disabled?: boolean }) {
  const available =
    hasHostMethod("getTodayPrepSettings") &&
    typeof window.electronAPI?.getTodayPrepSettings === "function";
  const [settings, setSettings] = useState<TodayPrepSettings | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!available) return;
    let live = true;
    window.electronAPI
      .getTodayPrepSettings()
      .then((loaded) => live && setSettings(loaded))
      .catch(() => live && setError("Morning prep settings couldn't be read."));
    return () => {
      live = false;
    };
  }, [available]);

  if (!available || !settings) {
    return error ? <p className="settings-description">{error}</p> : null;
  }

  const save = async (patch: Partial<TodayPrepSettings>) => {
    const previous = settings;
    setSettings({ ...settings, ...patch });
    setError(null);
    const result = await window.electronAPI.setTodayPrepSettings(patch).catch(() => null);
    if (result?.ok) {
      setSettings(result.settings);
    } else {
      setSettings(previous);
      setError("That didn't save. Try again.");
    }
  };

  return (
    <SettingsRow
      label="Morning suggestions"
      hint="Prepares up to 3 each morning, read-only and with your model: nothing is changed or sent. Start still runs the prompt shown on the card."
      below={error ? <p className="settings-description">{error}</p> : undefined}
    >
      <input
        type="time"
        className="settings-input"
        aria-label="Prepare morning suggestions at"
        value={settings.time}
        disabled={disabled || !settings.enabled}
        onChange={(event) => {
          if (/^\d{2}:\d{2}$/.test(event.target.value)) void save({ time: event.target.value });
        }}
      />
      <SettingsSwitch
        label="Morning suggestions"
        checked={settings.enabled}
        disabled={disabled}
        onChange={(enabled) => void save({ enabled })}
      />
    </SettingsRow>
  );
}
