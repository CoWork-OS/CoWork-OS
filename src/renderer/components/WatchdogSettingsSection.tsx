import { useEffect, useState } from "react";
import type { WatchdogSettings } from "../../shared/types";
import { useText } from "../i18n";
import { queue } from "../i18n/en/queue";

/**
 * Settings > Automations > Queue: the watchdog control loop. Each toggle saves at once; the
 * section stays hidden on hosts that do not offer the watchdog settings.
 */
export function WatchdogSettingsSection() {
  const t = useText(queue);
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
          setError(loadError instanceof Error ? loadError.message : t("watchdogLoadFailed"));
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
      if (!result?.success) throw new Error(t("watchdogSaveNotConfirmed"));
      setSettings(result.settings);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : t("watchdogSaveFailed"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="settings-section">
      <h3>{t("progressWatchdog")}</h3>
      <p className="settings-description">
        {t("progressWatchdogHint", { count: settings?.intervalMinutes ?? 5 })}
      </p>

      {settings && (
        <>
          <div className="settings-field">
            <div className="settings-checkbox-label">
              <span>{t("watchRunning")}</span>
              <label className="settings-toggle">
                <input
                  type="checkbox"
                  aria-label={t("watchRunning")}
                  checked={settings.enabled}
                  disabled={saving}
                  onChange={(event) => void save({ enabled: event.target.checked })}
                />
                <span className="toggle-slider" />
              </label>
            </div>
            <p className="settings-hint">
              {t("watchRunningHint", {
                progressMinutes: settings.progressCheckAfterMinutes,
                stallMinutes: settings.stallMinutes,
              })}
            </p>
          </div>

          <div className="settings-field">
            <div className="settings-checkbox-label">
              <span>{t("allowCancelling")}</span>
              <label className="settings-toggle">
                <input
                  type="checkbox"
                  aria-label={t("allowCancelling")}
                  checked={settings.allowCancel}
                  disabled={saving || !settings.enabled}
                  onChange={(event) => void save({ allowCancel: event.target.checked })}
                />
                <span className="toggle-slider" />
              </label>
            </div>
            <p className="settings-hint">{t("allowCancellingHint")}</p>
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
