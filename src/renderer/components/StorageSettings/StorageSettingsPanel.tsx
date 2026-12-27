import { useCallback, useEffect, useMemo, useState } from "react";
import { SessionCleanupSection } from "../SessionCleanup/SessionCleanupSection";
import {
  formatStorageBytes,
  type StorageBreakdown,
  type StorageCategoryId,
  type StorageDatabaseCopy,
} from "../../../shared/storage-usage";
import { getCatalog } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";
import "./storage-settings.css";

const CATEGORY_IDS: readonly StorageCategoryId[] = [
  "database",
  "database_copies",
  "browser_data",
  "cache",
  "undo_history",
  "chronicle",
  "files",
  "skills_tools",
  "memory",
  "other",
];

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function CopyRow({
  copy,
  busy,
  onTrash,
}: {
  copy: StorageDatabaseCopy;
  busy: boolean;
  onTrash: (copy: StorageDatabaseCopy) => void;
}) {
  const { language, t } = useTranslation();
  const dateFormat = new Intl.DateTimeFormat(language === "es-ES" ? "es-ES" : "en", {
    dateStyle: "medium",
  });
  return (
    <li className="storage-copy">
      <span className="storage-copy-name" title={copy.name}>
        {copy.name}
      </span>
      <span className="storage-copy-meta">
        {copy.folder === "backups" ? t("settings.storage.panel.backupsFolder") : ""}
        {copy.modifiedAt > 0 ? dateFormat.format(copy.modifiedAt) : ""}
      </span>
      <span className="storage-size">{formatStorageBytes(copy.bytes)}</span>
      <button
        type="button"
        className="button-secondary button-small"
        disabled={busy}
        onClick={() => onTrash(copy)}
        aria-label={t("settings.storage.panel.moveToTrashAria", { name: copy.name })}
      >
        {t("settings.storage.panel.moveToTrash")}
      </button>
    </li>
  );
}

/** Settings > Storage: what CoWork keeps in its profile folder, by kind. */
export function StorageSettingsPanel() {
  const { language, t } = useTranslation();
  const [breakdown, setBreakdown] = useState<StorageBreakdown | null>(null);
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const scan = useCallback(async () => {
    setScanning(true);
    setError(null);
    try {
      setBreakdown(await window.electronAPI.getStorageBreakdown());
    } catch (err) {
      setError(errorText(err));
    } finally {
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    void scan();
  }, [scan]);

  const shown = useMemo(
    () =>
      (breakdown?.categories ?? [])
        .filter((category) => category.bytes > 0)
        .sort((a, b) => b.bytes - a.bytes),
    [breakdown],
  );
  const copies = breakdown?.databaseCopies ?? [];

  const clearCache = async () => {
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const result = await window.electronAPI.clearStorageCache();
      const freed = Math.max(0, result.before - result.after);
      setNotice(
        freed > 0
          ? t("settings.storage.panel.clearCacheDone", { freed: formatStorageBytes(freed) })
          : t("settings.storage.panel.clearCacheEmpty"),
      );
      await scan();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const trash = async (targets: StorageDatabaseCopy[]) => {
    if (targets.length === 0) return;
    const total = targets.reduce((sum, copy) => sum + copy.bytes, 0);
    const onlyCopies = targets.filter((copy) => copy.onlyCopy);
    const onlyCopyNote =
      onlyCopies.length > 0
        ? onlyCopies.length === 1
          ? t("settings.storage.panel.onlyCopyOne", { name: onlyCopies[0].name })
          : t("settings.storage.panel.onlyCopyMany", { count: onlyCopies.length })
        : "";
    const confirmText =
      targets.length === 1
        ? t("settings.storage.panel.trashConfirmOne", {
            name: targets[0].name,
            size: formatStorageBytes(total),
            onlyCopyNote,
          })
        : t("settings.storage.panel.trashConfirmMany", {
            count: targets.length,
            size: formatStorageBytes(total),
            onlyCopyNote,
          });
    if (!window.confirm(confirmText)) {
      return;
    }
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const result = await window.electronAPI.trashDatabaseCopies(targets.map((copy) => copy.id));
      if (result.failed.length > 0) {
        setError(
          t("settings.storage.panel.trashFailed", {
            count: result.failed.length,
            names: result.failed.map((item) => `${item.name} (${item.reason})`).join(", "),
          }),
        );
      }
      if (result.trashed.length > 0) {
        setNotice(
          result.trashed.length === 1
            ? t("settings.storage.panel.trashMovedOne")
            : t("settings.storage.panel.trashMovedMany", { count: result.trashed.length }),
        );
      }
      await scan();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const openFolder = async (folder: "profile" | "backups") => {
    try {
      const result = await window.electronAPI.openStorageFolder(folder);
      if (!result.success && result.error) setError(result.error);
    } catch (err) {
      setError(errorText(err));
    }
  };

  const categoryText = (categoryId: StorageCategoryId) => {
    const id = CATEGORY_IDS.includes(categoryId) ? categoryId : "other";
    const catalog = getCatalog(language);
    return {
      label: catalog[`settings.storage.panel.category.${id}.label`],
      hint: catalog[`settings.storage.panel.category.${id}.hint`],
    };
  };

  return (
    <div className="storage-settings settings-section" lang={language}>
      <h3>{t("settings.storage.panel.heading")}</h3>
      <p className="settings-description">{t("settings.storage.panel.description")}</p>

      <div className="storage-summary">
        <div className="storage-summary-total">
          {breakdown ? (
            <>
              <span className="storage-summary-size">
                {formatStorageBytes(breakdown.totalBytes)}
              </span>
              <span className="storage-summary-note">
                {breakdown.disk
                  ? t("settings.storage.panel.usedFree", {
                      free: formatStorageBytes(breakdown.disk.freeBytes),
                    })
                  : t("settings.storage.panel.used")}
              </span>
            </>
          ) : (
            <span className="storage-summary-note">
              {scanning ? t("settings.storage.panel.counting") : ""}
            </span>
          )}
        </div>
        <div className="storage-summary-actions">
          <button
            type="button"
            className="button-secondary button-small"
            disabled={scanning || busy}
            onClick={() => void scan()}
          >
            {scanning
              ? t("settings.storage.panel.counting")
              : t("settings.storage.panel.countAgain")}
          </button>
          <button
            type="button"
            className="button-secondary button-small"
            onClick={() => void openFolder("profile")}
          >
            {t("settings.storage.panel.showFolder")}
          </button>
        </div>
      </div>

      {breakdown?.partial && (
        <p className="storage-hint">{t("settings.storage.panel.partialHint")}</p>
      )}

      {breakdown && (
        <ul className="storage-categories" aria-label={t("settings.storage.panel.categoriesAria")}>
          {shown.map((category) => {
            const { label, hint } = categoryText(category.id);
            return (
              <li key={category.id} className="storage-category">
                <div className="storage-category-head">
                  <span className="storage-category-label">{label}</span>
                  <span className="storage-size">{formatStorageBytes(category.bytes)}</span>
                </div>
                <progress
                  className="storage-bar"
                  max={Math.max(breakdown.totalBytes, 1)}
                  value={category.bytes}
                  aria-label={t("settings.storage.panel.categoryBarAria", {
                    label,
                    size: formatStorageBytes(category.bytes),
                  })}
                />
                <div className="storage-category-foot">
                  <span className="storage-hint">
                    {category.id === "chronicle"
                      ? t("settings.storage.panel.chronicleHint", { hint })
                      : hint}
                  </span>
                  {category.id === "cache" && (
                    <button
                      type="button"
                      className="button-secondary button-small"
                      disabled={busy || scanning}
                      onClick={() => void clearCache()}
                    >
                      {t("settings.storage.panel.clearCache")}
                    </button>
                  )}
                </div>
                {category.id === "database_copies" && copies.length > 0 && (
                  <details className="storage-copies">
                    <summary>
                      {copies.length === 1
                        ? t("settings.storage.panel.backupsOne", { count: copies.length })
                        : t("settings.storage.panel.backupsMany", { count: copies.length })}
                    </summary>
                    <ul className="storage-copy-list">
                      {copies.map((copy) => (
                        <CopyRow
                          key={copy.id}
                          copy={copy}
                          busy={busy}
                          onTrash={(target) => void trash([target])}
                        />
                      ))}
                    </ul>
                    <div className="storage-copy-actions">
                      <button
                        type="button"
                        className="button-secondary button-small"
                        disabled={busy}
                        onClick={() => void trash(copies)}
                      >
                        {t("settings.storage.panel.moveAllToTrash")}
                      </button>
                      {copies.some((copy) => copy.folder === "backups") && (
                        <button
                          type="button"
                          className="button-secondary button-small"
                          onClick={() => void openFolder("backups")}
                        >
                          {t("settings.storage.panel.showBackupsFolder")}
                        </button>
                      )}
                    </div>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {notice && (
        <p className="storage-notice" role="status">
          {notice}
        </p>
      )}
      {error && <div className="settings-error">{error}</div>}
      <SessionCleanupSection />
    </div>
  );
}

export default StorageSettingsPanel;
