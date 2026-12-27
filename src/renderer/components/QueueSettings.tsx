import { useState, useEffect } from "react";
import {
  QueueSettings as QueueSettingsType,
  DEFAULT_QUEUE_SETTINGS,
  MAX_QUEUE_TASK_TIMEOUT_MINUTES,
} from "../../shared/types";
import { settingsChannelsCommonCopy } from "../i18n/settings/channels-common";
import { useTranslation } from "../i18n/useTranslation";
import { WatchdogSettingsSection } from "./WatchdogSettingsSection";

/**
 * Stable save-failure codes mapped to the catalog key each one renders. The codes stay
 * stable because they cross the async save boundary; only this mapping ties them to
 * copy, so the error class never depends on a language.
 */
const QUEUE_SAVE_FAILURE_KEYS = {
  saveFailed: "settings.queue.saveFailed",
  saveUnconfirmed: "settings.queue.saveUnconfirmed",
  saveMismatch: "settings.queue.saveMismatch",
} as const;

type QueueSaveFailureCode = keyof typeof QUEUE_SAVE_FAILURE_KEYS;

class QueueSaveConfirmationError extends Error {
  constructor(readonly code: "saveUnconfirmed" | "saveMismatch") {
    super(QUEUE_SAVE_FAILURE_KEYS[code]);
    this.name = "QueueSaveConfirmationError";
  }
}

export function QueueSettings() {
  const { t, language } = useTranslation();
  const common = settingsChannelsCommonCopy[language];
  const [settings, setSettings] = useState<QueueSettingsType | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<
    { message: string } | { code: QueueSaveFailureCode } | null
  >(null);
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
      setLoadError(error instanceof Error ? error.message : null);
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
      if (!result?.success) {
        throw new QueueSaveConfirmationError("saveUnconfirmed");
      }
      const confirmed = await window.electronAPI.getQueueSettings();
      if (
        confirmed.maxConcurrentTasks !== settings.maxConcurrentTasks ||
        confirmed.taskTimeoutMinutes !== settings.taskTimeoutMinutes
      ) {
        throw new QueueSaveConfirmationError("saveMismatch");
      }
      setSettings(confirmed);
      setSaved(true);
    } catch (error) {
      console.error("Failed to save queue settings:", error);
      setSaveError(
        error instanceof QueueSaveConfirmationError
          ? { code: error.code }
          : error instanceof Error
            ? { message: error.message }
            : { code: "saveFailed" },
      );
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
    return (
      <div className="settings-loading" lang={language}>
        {t("settings.queue.loading")}
      </div>
    );
  }

  if (!settings) {
    return (
      <QueueSettingsLoadFailure
        message={(language === "en" && loadError) || t("settings.queue.loadFailed")}
        onRetry={() => void loadSettings()}
      />
    );
  }

  const timeoutHours = Math.max(1, Math.round(settings.taskTimeoutMinutes / 60));

  return (
    <>
      {/* Parallel Execution Section */}
      <div className="settings-section" lang={language}>
        <h3>{t("settings.queue.parallelTitle")}</h3>
        <p className="settings-description">{t("settings.queue.parallelDescription")}</p>

        <div className="settings-slider-group">
          <label>{t("settings.queue.concurrency")}</label>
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

        <p className="settings-hint">{t("settings.queue.concurrencyHint")}</p>
      </div>

      <div className="settings-section" lang={language}>
        <h3>{t("settings.queue.watchdogTitle")}</h3>
        <p className="settings-description">{t("settings.queue.watchdogDescription")}</p>

        <div className="settings-slider-group">
          <label>{t("settings.queue.watchdogTimeout")}</label>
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
            <span className="slider-value">
              {timeoutHours}{" "}
              {timeoutHours === 1 ? t("settings.queue.hour") : t("settings.queue.hours")}
            </span>
          </div>
        </div>

        <p className="settings-hint">{t("settings.queue.watchdogHint")}</p>
      </div>

      <WatchdogSettingsSection />

      {/* Queue Behavior Info Section */}
      <div className="settings-section" lang={language}>
        <h3>{t("settings.queue.behaviorTitle")}</h3>
        <p className="settings-description">{t("settings.queue.behaviorDescription")}</p>

        <ul className="settings-info-list">
          <li>
            <strong>{t("settings.queue.fifoTitle")}</strong> {t("settings.queue.fifoDescription")}
          </li>
          <li>
            <strong>{t("settings.queue.autoStartTitle")}</strong>{" "}
            {t("settings.queue.autoStartDescription")}
          </li>
          <li>
            <strong>{t("settings.queue.persistenceTitle")}</strong>{" "}
            {t("settings.queue.persistenceDescription")}
          </li>
          <li>
            <strong>{t("settings.queue.cancelTitle")}</strong>{" "}
            {t("settings.queue.cancelDescription")}
          </li>
          <li>
            <strong>{t("settings.queue.recoveryTitle")}</strong>{" "}
            {t("settings.queue.recoveryDescription")}
          </li>
        </ul>
      </div>

      {/* Actions */}
      <div className="settings-actions" lang={language}>
        <button className="button-secondary" onClick={handleReset} disabled={saving}>
          {t("settings.queue.reset")}
        </button>
        <button className="button-primary" onClick={handleSave} disabled={saving}>
          {saving ? common.saving : common.saveSettings}
        </button>
      </div>
      {(saveError || saved) && (
        <QueueSettingsSaveFeedback
          error={
            saveError &&
            ("code" in saveError
              ? t(QUEUE_SAVE_FAILURE_KEYS[saveError.code])
              : language === "en"
                ? saveError.message
                : t("settings.queue.saveFailed"))
          }
          saved={saved}
        />
      )}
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
  const { t, language } = useTranslation();
  return (
    <div className="settings-section" role="alert" lang={language}>
      <p className="settings-error">{t("settings.queue.loadFailure", { message })}</p>
      <button className="button-secondary" onClick={onRetry}>
        {t("settings.queue.retry")}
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
  const { t, language } = useTranslation();
  if (error)
    return (
      <p role="alert" className="settings-error" lang={language}>
        {error}
      </p>
    );
  if (saved)
    return (
      <p role="status" className="settings-description" lang={language}>
        {t("settings.queue.saved")}
      </p>
    );
  return null;
}
