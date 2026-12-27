import { useEffect, useState } from "react";
import {
  SESSION_CLEANUP_DAY_CHOICES,
  type SessionCleanupResult,
  type SessionCleanupSettings,
} from "../../../shared/session-cleanup";
import { getLanguage, type SupportedLanguage } from "../../i18n";
import { translate } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";
import "./session-cleanup.css";

/** What a cleanup would do, or did. */
export function describeCleanup(
  result: SessionCleanupResult,
  language: SupportedLanguage = getLanguage(),
): string {
  const c = (key: string, count: number) =>
    translate(language, key as never, { count } as never) as string;
  if (result.archived === 0 && result.deleted === 0) {
    return result.dryRun
      ? (translate(language, "settings.storage.panel.cleanup.nothingToClean") as string)
      : (translate(language, "settings.storage.panel.cleanup.nothingNeeded") as string);
  }
  const parts: string[] = [];
  if (result.archived > 0) {
    parts.push(
      c(
        result.dryRun
          ? result.archived === 1
            ? "settings.storage.panel.cleanup.previewArchivesOne"
            : "settings.storage.panel.cleanup.previewArchivesMany"
          : result.archived === 1
            ? "settings.storage.panel.cleanup.resultArchivedOne"
            : "settings.storage.panel.cleanup.resultArchivedMany",
        result.archived,
      ),
    );
  }
  if (result.deleted > 0) {
    parts.push(
      c(
        result.dryRun
          ? result.deleted === 1
            ? "settings.storage.panel.cleanup.previewDeletesOne"
            : "settings.storage.panel.cleanup.previewDeletesMany"
          : result.deleted === 1
            ? "settings.storage.panel.cleanup.resultDeletedOne"
            : "settings.storage.panel.cleanup.resultDeletedMany",
        result.deleted,
      ),
    );
  }
  const text = parts.join(translate(language, "settings.storage.panel.partsJoin") as string);
  if (result.dryRun) {
    return translate(language, "settings.storage.panel.preview", { text }) as string;
  }
  const sentence = translate(language, "settings.storage.panel.done", { text }) as string;
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}

/**
 * Settings > Storage: archive sessions with no activity for a while, delete sessions archived
 * long ago, and do both now after seeing how many. Pinned and running sessions are never touched.
 */
export function SessionCleanupSection() {
  const { language, t } = useTranslation();
  const emit = (key: string) => (translate as (l: string, k: string) => string)(getLanguage(), key);
  const [settings, setSettings] = useState<SessionCleanupSettings | null>(null);
  const [preview, setPreview] = useState<SessionCleanupResult | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const available = typeof window.electronAPI?.getSessionCleanupSettings === "function";

  useEffect(() => {
    if (!available) return;
    void Promise.resolve(window.electronAPI.getSessionCleanupSettings())
      .then(setSettings)
      .catch(() => setError(emit("settings.storage.panel.cleanup.readSettingsFailed")));
  }, [available]);

  if (!available || !settings) return null;

  const save = async (next: SessionCleanupSettings) => {
    setSettings(next);
    setPreview(null);
    setDone(null);
    setError(null);
    try {
      setSettings(await window.electronAPI.saveSessionCleanupSettings(next));
    } catch {
      setError(emit("settings.storage.panel.cleanup.saveSettingsFailed"));
    }
  };

  const run = async (dryRun: boolean) => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const result = await window.electronAPI.runSessionCleanup({ ...settings, dryRun });
      if (dryRun) setPreview(result);
      else {
        setPreview(null);
        setDone(describeCleanup(result, language));
      }
    } catch {
      setError(emit("settings.storage.panel.cleanup.cleanupFailed"));
    } finally {
      setBusy(false);
    }
  };

  const nothingChosen = !settings.archiveAfterDays && !settings.deleteArchivedAfterDays;
  const dayOptions = (off: string) => [
    <option key={0} value={0}>
      {off}
    </option>,
    ...SESSION_CLEANUP_DAY_CHOICES.map((days) => (
      <option key={days} value={days}>
        {t("settings.storage.panel.cleanup.afterDays", { days })}
      </option>
    )),
  ];

  return (
    <div className="session-cleanup" lang={language}>
      <h3>{t("settings.storage.panel.cleanup.heading")}</h3>
      <p className="settings-description">{t("settings.storage.panel.cleanup.description")}</p>
      <label className="session-cleanup-field">
        <span>{t("settings.storage.panel.cleanup.archiveLabel")}</span>
        <select
          className="settings-select"
          value={settings.archiveAfterDays}
          onChange={(event) =>
            void save({ ...settings, archiveAfterDays: Number(event.target.value) })
          }
        >
          {dayOptions(t("settings.storage.panel.cleanup.never"))}
        </select>
      </label>
      <label className="session-cleanup-field">
        <span>{t("settings.storage.panel.cleanup.deleteLabel")}</span>
        <select
          className="settings-select"
          value={settings.deleteArchivedAfterDays}
          onChange={(event) =>
            void save({ ...settings, deleteArchivedAfterDays: Number(event.target.value) })
          }
        >
          {dayOptions(t("settings.storage.panel.cleanup.never"))}
        </select>
      </label>
      <p className="settings-description">{t("settings.storage.panel.cleanup.scheduleNote")}</p>
      <div className="session-cleanup-actions">
        <button
          type="button"
          className="button-secondary button-small"
          disabled={busy || nothingChosen}
          onClick={() => void run(true)}
        >
          {t("settings.storage.panel.cleanup.runNow")}
        </button>
      </div>
      {preview && (
        <div
          className="session-cleanup-preview"
          role="group"
          aria-label={t("settings.storage.panel.cleanup.cleanUpGroupAria")}
        >
          <p>{describeCleanup(preview, language)}</p>
          {(preview.archived > 0 || preview.deleted > 0) && (
            <div className="session-cleanup-actions">
              <button
                type="button"
                className={`button-small ${preview.deleted > 0 ? "button-danger" : "button-primary"}`}
                disabled={busy}
                onClick={() => void run(false)}
              >
                {preview.deleted > 0
                  ? t("settings.storage.panel.cleanup.cleanUpAndDelete")
                  : t("settings.storage.panel.cleanup.archiveThem")}
              </button>
              <button
                type="button"
                className="button-small button-secondary"
                disabled={busy}
                onClick={() => setPreview(null)}
              >
                {t("settings.storage.panel.cleanup.cancel")}
              </button>
            </div>
          )}
        </div>
      )}
      {done && (
        <p className="storage-notice" role="status">
          {done}
        </p>
      )}
      {error && <div className="settings-error">{error}</div>}
    </div>
  );
}
