import { useEffect, useState } from "react";
import { hasHostMethod } from "../host/browser-capabilities";
import type { TodayPrepSettings } from "../../shared/today-prep";
import { translate } from "../i18n/catalog";
import { getLanguage } from "../i18n";
import { useTranslation } from "../i18n/useTranslation";

/**
 * Morning prep for Today: on/off and its time. Stored in the main process; hidden where the
 * host can't run it (the browser host).
 */
export function TodayPrepSetting({ disabled }: { disabled?: boolean }) {
  const { t } = useTranslation();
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
      .catch(
        () =>
          live && setError(translate(getLanguage(), "settings.appearance.todayPrep.readFailed")),
      );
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
      setError(translate(getLanguage(), "settings.appearance.todayPrep.saveFailed"));
    }
  };

  return (
    <>
      <label className="settings-checkbox">
        <input
          type="checkbox"
          checked={settings.enabled}
          disabled={disabled}
          onChange={(event) => void save({ enabled: event.target.checked })}
        />
        <span>{t("settings.appearance.todayPrep.description")}</span>
      </label>
      <div className="settings-inline-input">
        <label htmlFor="today-prep-time">{t("settings.appearance.todayPrep.prepareAt")}</label>
        <input
          id="today-prep-time"
          type="time"
          className="settings-input"
          value={settings.time}
          disabled={disabled || !settings.enabled}
          onChange={(event) => {
            if (/^\d{2}:\d{2}$/.test(event.target.value)) void save({ time: event.target.value });
          }}
        />
      </div>
      {error && <p className="settings-description">{error}</p>}
    </>
  );
}
