import { useEffect, useState } from "react";
import type { WatchdogSettings } from "../../shared/types";
import { useTranslation } from "../i18n/useTranslation";

/**
 * Settings > Automations > Queue: the watchdog control loop. Each toggle saves at once; the
 * section stays hidden on hosts that do not offer the watchdog settings.
 */
export function WatchdogSettingsSection() {
  const { t, language } = useTranslation();
  const api = window.electronAPI;
  const supported =
    typeof api?.getWatchdogSettings === "function" &&
    typeof api?.saveWatchdogSettings === "function";
  const [settings, setSettings] = useState<WatchdogSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!supported) return;
    let cancelled = false;
    api
      .getWatchdogSettings()
      .then((loaded) => {
        if (!cancelled) setSettings(loaded);
      })
      .catch((loadError: unknown) => {
        if (!cancelled) {
          setError(
            loadError instanceof Error ? loadError.message : t("settings.queue.watchdog.loadError"),
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [api, supported, t]);

  if (!supported) return null;

  const save = async (patch: Partial<WatchdogSettings>) => {
    if (!settings) return;
    setSaving(true);
    setError(null);
    try {
      const result = await api.saveWatchdogSettings(patch);
      if (!result?.success) {
        throw new Error(t("settings.queue.watchdog.saveNotConfirmed"));
      }
      setSettings(result.settings);
    } catch (saveError) {
      setError(
        saveError instanceof Error ? saveError.message : t("settings.queue.watchdog.saveError"),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="settings-section" lang={language}>
      <h3>{t("settings.queue.watchdog.heading")}</h3>
      <p className="settings-description">
        {t("settings.queue.watchdog.description", {
          minutes: settings?.intervalMinutes ?? 5,
        })}
      </p>

      {settings && (
        <>
          <div className="settings-field">
            <div className="settings-checkbox-label">
              <span>{t("settings.queue.watchdog.watchRunningLabel")}</span>
              <label className="settings-toggle">
                <input
                  type="checkbox"
                  aria-label={t("settings.queue.watchdog.watchRunningLabel")}
                  checked={settings.enabled}
                  disabled={saving}
                  onChange={(event) => void save({ enabled: event.target.checked })}
                />
                <span className="toggle-slider" />
              </label>
            </div>
            <p className="settings-hint">
              {t("settings.queue.watchdog.watchRunningHint", {
                after: settings.progressCheckAfterMinutes,
                stall: settings.stallMinutes,
              })}
            </p>
          </div>

          <div className="settings-field">
            <div className="settings-checkbox-label">
              <span>{t("settings.queue.watchdog.allowCancelLabel")}</span>
              <label className="settings-toggle">
                <input
                  type="checkbox"
                  aria-label={t("settings.queue.watchdog.allowCancelLabel")}
                  checked={settings.allowCancel}
                  disabled={saving || !settings.enabled}
                  onChange={(event) => void save({ allowCancel: event.target.checked })}
                />
                <span className="toggle-slider" />
              </label>
            </div>
            <p className="settings-hint">{t("settings.queue.watchdog.allowCancelHint")}</p>
          </div>
        </>
      )}

      {error && (
        <p role="alert" className="settings-error">
          {error}
        </p>
      )}
    </div>
  );
}
