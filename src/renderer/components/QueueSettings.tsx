import { useState, useEffect } from "react";
import {
  QueueSettings as QueueSettingsType,
  DEFAULT_QUEUE_SETTINGS,
  MAX_QUEUE_TASK_TIMEOUT_MINUTES,
} from "../../shared/types";
import { useText } from "../i18n";
import { queue } from "../i18n/en/queue";
import { WatchdogSettingsSection } from "./WatchdogSettingsSection";

export function QueueSettings() {
  const t = useText(queue);
  const [settings, setSettings] = useState<QueueSettingsType | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    loadSettings();
  }, []);

  const loadSettings = async () => {
    try {
      setLoading(true);
      setLoadError(null);
      const loaded = await window.electronAPI.getQueueSettings();
      setSettings(loaded);
    } catch (error) {
      console.error("Failed to load queue settings:", error);
      setSettings(null);
      setLoadError(error instanceof Error ? error.message : t("loadFailed"));
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    if (!settings) return;
    try {
      setSaving(true);
      setSaveError(null);
      setSaved(false);
      const result = await window.electronAPI.saveQueueSettings(settings);
      if (!result?.success) throw new Error(t("saveNotConfirmed"));
      const confirmed = await window.electronAPI.getQueueSettings();
      if (
        confirmed.maxConcurrentTasks !== settings.maxConcurrentTasks ||
        confirmed.taskTimeoutMinutes !== settings.taskTimeoutMinutes
      ) {
        throw new Error(t("saveMismatch"));
      }
      setSettings(confirmed);
      setSaved(true);
    } catch (error) {
      console.error("Failed to save queue settings:", error);
      setSaveError(error instanceof Error ? error.message : t("saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    setSettings({ ...DEFAULT_QUEUE_SETTINGS });
    setSaveError(null);
    setSaved(false);
  };

  if (loading) {
    return <div className="settings-loading">{t("loading")}</div>;
  }

  if (!settings) {
    return (
      <QueueSettingsLoadFailure
        message={loadError || t("loadFailed")}
        onRetry={() => void loadSettings()}
      />
    );
  }

  const timeoutHours = Math.max(1, Math.round(settings.taskTimeoutMinutes / 60));

  return (
    <>
      {/* Parallel Execution Section */}
      <div className="settings-section">
        <h3>{t("parallel")}</h3>
        <p className="settings-description">{t("parallelHint")}</p>

        <div className="settings-slider-group">
          <label>{t("maxConcurrent")}</label>
          <div className="slider-with-value">
            <input
              type="range"
              className="settings-slider"
              min={1}
              max={20}
              value={settings.maxConcurrentTasks}
              disabled={saving}
              onChange={(e) => {
                setSaved(false);
                setSaveError(null);
                setSettings({ ...settings, maxConcurrentTasks: parseInt(e.target.value) });
              }}
            />
            <span className="slider-value">{settings.maxConcurrentTasks}</span>
          </div>
        </div>

        <p className="settings-hint">{t("maxConcurrentHint", { count: 8 })}</p>
      </div>

      <div className="settings-section">
        <h3>{t("sessionWatchdog")}</h3>
        <p className="settings-description">{t("sessionWatchdogHint")}</p>

        <div className="settings-slider-group">
          <label>{t("watchdogTimeout")}</label>
          <div className="slider-with-value">
            <input
              type="range"
              className="settings-slider"
              min={1}
              max={24}
              value={timeoutHours}
              disabled={saving}
              onChange={(e) => {
                setSaved(false);
                setSaveError(null);
                setSettings({
                  ...settings,
                  taskTimeoutMinutes: Math.min(
                    MAX_QUEUE_TASK_TIMEOUT_MINUTES,
                    parseInt(e.target.value) * 60,
                  ),
                });
              }}
            />
            <span className="slider-value">{t("timeoutHours", { count: timeoutHours })}</span>
          </div>
        </div>

        <p className="settings-hint">{t("watchdogTimeoutHint", { count: 24 })}</p>
      </div>

      <WatchdogSettingsSection />

      {/* Queue Behavior Info Section */}
      <div className="settings-section">
        <h3>{t("behavior")}</h3>
        <p className="settings-description">{t("behaviorHint")}</p>

        <ul className="settings-info-list">
          <li>{t("fifo", { label: <strong>{t("fifoLabel")}</strong> })}</li>
          <li>{t("autoStart", { label: <strong>{t("autoStartLabel")}</strong> })}</li>
          <li>{t("persistence", { label: <strong>{t("persistenceLabel")}</strong> })}</li>
          <li>{t("cancelAnytime", { label: <strong>{t("cancelAnytimeLabel")}</strong> })}</li>
          <li>{t("stuckRecovery", { label: <strong>{t("stuckRecoveryLabel")}</strong> })}</li>
        </ul>
      </div>

      {/* Actions */}
      <div className="settings-actions">
        <button className="button-secondary" onClick={handleReset} disabled={saving}>
          {t("reset")}
        </button>
        <button className="button-primary" onClick={handleSave} disabled={saving}>
          {saving ? t("saving") : t("save")}
        </button>
      </div>
      {(saveError || saved) && <QueueSettingsSaveFeedback error={saveError} saved={saved} />}
    </>
  );
}

export function QueueSettingsLoadFailure({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  const t = useText(queue);
  return (
    <div className="settings-section" role="alert">
      <p className="settings-error">{t("loadFailedWithMessage", { message })}</p>
      <button className="button-secondary" onClick={onRetry}>
        {t("retry")}
      </button>
    </div>
  );
}

export function QueueSettingsSaveFeedback({
  error,
  saved,
}: {
  error: string | null;
  saved: boolean;
}) {
  const t = useText(queue);
  if (error)
    return (
      <p role="alert" className="settings-error">
        {error}
      </p>
    );
  if (saved)
    return (
      <p role="status" className="settings-description">
        {t("saved")}
      </p>
    );
  return null;
}
