import { useState, useEffect, useRef } from "react";
import type { InstallSecurityOutcome } from "../../shared/types";
import { isGitPluginUrl } from "../utils/plugin-store-install";
import { hasHostMethod, hasHostMethods } from "../host/browser-capabilities";
import { useTranslation } from "../i18n/useTranslation";
import { ModalDialog } from "./ModalDialog";

interface PackRegistryEntry {
  id: string;
  name: string;
  displayName: string;
  description: string;
  version: string;
  author: string;
  icon?: string;
  category?: string;
  tags?: string[];
  downloadUrl?: string;
  gitUrl?: string;
  skillCount?: number;
  agentCount?: number;
  downloads?: number;
}

interface PluginStoreProps {
  onClose: () => void;
  onInstalled?: () => void;
  initialQuery?: string;
  initialPackId?: string;
}

function installMessage(outcome: InstallSecurityOutcome | undefined, fallback: string): string {
  if (!outcome) {
    return fallback;
  }

  return outcome.summary || fallback;
}

export function PluginStore({
  onClose,
  onInstalled,
  initialQuery = "",
  initialPackId,
}: PluginStoreProps) {
  const { language, t } = useTranslation();
  const [query, setQuery] = useState(initialQuery);
  const [category, setCategory] = useState<string | null>(null);
  const [categories, setCategories] = useState<string[]>([]);
  const [results, setResults] = useState<PackRegistryEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [installing, setInstalling] = useState<string | null>(null);
  const [installResult, setInstallResult] = useState<{
    id: string;
    success: boolean;
    message: string;
  } | null>(null);

  // Install from git URL or URL
  const [showInstallUrl, setShowInstallUrl] = useState(false);
  const [installUrl, setInstallUrl] = useState("");

  // Scaffold new pack
  const [showScaffold, setShowScaffold] = useState(false);
  const [scaffoldName, setScaffoldName] = useState("");
  const [scaffoldDisplayName, setScaffoldDisplayName] = useState("");
  const [scaffoldCategory, setScaffoldCategory] = useState("Custom");
  const [scaffoldIcon, setScaffoldIcon] = useState("📦");
  const focusedPackId = useRef<string | null>(null);
  // A press that starts on the backdrop; a drag that ends there (selecting
  // text in a field) still clicks the overlay but must not close the store.
  const backdropPressed = useRef(false);
  const canInstallFromGit = hasHostMethod("installPluginPackFromGit");
  const canInstallFromUrl = hasHostMethod("installPluginPackFromUrl");
  const canImportFromUrl = hasHostMethods("installPluginPackFromGit", "installPluginPackFromUrl");
  const canScaffoldPack = hasHostMethod("scaffoldPluginPack");

  // Load categories on mount
  useEffect(() => {
    async function loadCategories() {
      try {
        const cats = await window.electronAPI.getPackRegistryCategories();
        setCategories(cats);
      } catch {
        // Categories not available
      }
    }
    loadCategories();
  }, []);

  // Search when query/category/page changes
  useEffect(() => {
    let cancelled = false;

    async function doSearch() {
      setLoading(true);
      setError(null);
      try {
        const data = await window.electronAPI.searchPackRegistry(query, {
          page,
          pageSize: 12,
          category: category || undefined,
        });
        if (cancelled) return;
        setResults(data.results);
        setTotal(data.total);
      } catch (err) {
        if (cancelled) return;
        setError(
          err instanceof Error ? err.message : t("settings.extensions.skillHub.error.searchFailed"),
        );
        setResults([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    const debounce = setTimeout(doSearch, 300);
    return () => {
      cancelled = true;
      clearTimeout(debounce);
    };
  }, [query, category, page]);

  useEffect(() => {
    if (!initialPackId || focusedPackId.current === initialPackId) return;
    if (!results.some((entry) => entry.id === initialPackId)) return;
    focusedPackId.current = initialPackId;
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(`[data-pack-id="${CSS.escape(initialPackId)}"]`)
        ?.scrollIntoView({ block: "center" });
    });
  }, [initialPackId, results]);

  const handleInstall = async (entry: PackRegistryEntry) => {
    const installMethod = entry.gitUrl
      ? "installPluginPackFromGit"
      : entry.downloadUrl
        ? "installPluginPackFromUrl"
        : null;
    if (!installMethod || !hasHostMethod(installMethod)) {
      setInstallResult({
        id: entry.id,
        success: false,
        message:
          window.coworkBrowserHost === true
            ? t("settings.extensions.pluginStore.error.installBrowserHost")
            : t("settings.extensions.pluginStore.error.noInstaller"),
      });
      return;
    }

    setInstalling(entry.id);
    setInstallResult(null);

    try {
      let result: {
        success: boolean;
        packName?: string;
        error?: string;
        security?: InstallSecurityOutcome;
      };

      if (entry.gitUrl) {
        result = await window.electronAPI.installPluginPackFromGit(entry.gitUrl);
      } else if (entry.downloadUrl) {
        result = await window.electronAPI.installPluginPackFromUrl(entry.downloadUrl);
      } else {
        result = {
          success: false,
          error: t("settings.extensions.pluginStore.error.noDownloadUrl"),
        };
      }

      setInstallResult({
        id: entry.id,
        success: result.success,
        message: result.success
          ? installMessage(
              result.security,
              t("settings.extensions.pluginStore.result.installedNamed", {
                name: result.packName || entry.displayName,
              }),
            )
          : installMessage(
              result.security,
              result.error || t("settings.extensions.pluginStore.error.installFailed"),
            ),
      });

      if (result.success) {
        onInstalled?.();
      }
    } catch (err) {
      setInstallResult({
        id: entry.id,
        success: false,
        message:
          err instanceof Error
            ? err.message
            : t("settings.extensions.pluginStore.error.installFailed"),
      });
    } finally {
      setInstalling(null);
    }
  };

  const handleUrlInstall = async () => {
    if (!installUrl.trim()) return;
    if (!canImportFromUrl) {
      setInstallResult({
        id: "url",
        success: false,
        message: t("settings.extensions.pluginStore.error.importUrlDesktop"),
      });
      return;
    }
    setInstalling("url");
    setInstallResult(null);

    try {
      const isGit = isGitPluginUrl(installUrl);
      let result: {
        success: boolean;
        packName?: string;
        error?: string;
        security?: InstallSecurityOutcome;
      };

      if (isGit) {
        result = await window.electronAPI.installPluginPackFromGit(installUrl);
      } else {
        result = await window.electronAPI.installPluginPackFromUrl(installUrl);
      }

      setInstallResult({
        id: "url",
        success: result.success,
        message: result.success
          ? installMessage(
              result.security,
              t("settings.extensions.pluginStore.result.installedNamed", {
                name: result.packName || t("settings.extensions.pluginStore.fallback.pack"),
              }),
            )
          : installMessage(
              result.security,
              result.error || t("settings.extensions.pluginStore.error.installFailed"),
            ),
      });

      if (result.success) {
        setInstallUrl("");
        setShowInstallUrl(false);
        onInstalled?.();
      }
    } catch (err) {
      setInstallResult({
        id: "url",
        success: false,
        message:
          err instanceof Error
            ? err.message
            : t("settings.extensions.pluginStore.error.installFailed"),
      });
    } finally {
      setInstalling(null);
    }
  };

  const handleScaffold = async () => {
    if (!scaffoldName.trim() || !scaffoldDisplayName.trim()) return;
    if (!canScaffoldPack) {
      setInstallResult({
        id: "scaffold",
        success: false,
        message: t("settings.extensions.pluginStore.error.createDesktop"),
      });
      return;
    }
    setInstalling("scaffold");
    setInstallResult(null);

    try {
      const result = await window.electronAPI.scaffoldPluginPack({
        name: scaffoldName.trim().toLowerCase().replace(/\s+/g, "-"),
        displayName: scaffoldDisplayName.trim(),
        category: scaffoldCategory,
        icon: scaffoldIcon,
      });

      setInstallResult({
        id: "scaffold",
        success: result.success,
        message: result.success
          ? t("settings.extensions.pluginStore.result.createdAt", { path: result.path ?? "" })
          : result.error || t("settings.extensions.pluginStore.error.scaffoldFailed"),
      });

      if (result.success) {
        setScaffoldName("");
        setScaffoldDisplayName("");
        setShowScaffold(false);
        onInstalled?.();
      }
    } catch (err) {
      setInstallResult({
        id: "scaffold",
        success: false,
        message:
          err instanceof Error
            ? err.message
            : t("settings.extensions.pluginStore.error.scaffoldFailed"),
      });
    } finally {
      setInstalling(null);
    }
  };

  const pageCount = Math.ceil(total / 12);
  const normalizeAuthor = (author?: string): string => {
    const trimmed = typeof author === "string" ? author.trim() : "";
    if (!trimmed) return t("settings.extensions.pluginStore.author.unknown");
    return /^cowork-oss$/i.test(trimmed) ? "CoWork OS" : trimmed;
  };
  const scaffoldCategories = [
    ["Custom", "custom"],
    ["Engineering", "engineering"],
    ["Sales", "sales"],
    ["Finance", "finance"],
    ["HR", "hr"],
    ["Design", "design"],
    ["Data", "data"],
    ["Marketing", "marketing"],
    ["Operations", "operations"],
    ["Security", "security"],
    ["Productivity", "productivity"],
    ["Management", "management"],
    ["Product", "product"],
  ] as const;

  return (
    <div
      className="ps-overlay"
      lang={language}
      onMouseDown={(event) => {
        backdropPressed.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        const pressedBackdrop = backdropPressed.current;
        backdropPressed.current = false;
        if (pressedBackdrop && event.target === event.currentTarget) onClose();
      }}
    >
      <ModalDialog
        onClose={onClose}
        aria-label={t("settings.extensions.pluginStore.title")}
        className="ps-container"
      >
        {/* Header */}
        <div className="ps-header">
          <h2>{t("settings.extensions.pluginStore.title")}</h2>
          <div className="ps-header-actions">
            <button
              className="ps-btn ps-btn--secondary"
              onClick={() => {
                setShowScaffold(true);
                setShowInstallUrl(false);
              }}
              disabled={!canScaffoldPack}
              title={
                !canScaffoldPack
                  ? t("settings.extensions.pluginStore.actions.createPackDesktop")
                  : undefined
              }
            >
              {t("settings.extensions.pluginStore.actions.createPack")}
            </button>
            <button
              className="ps-btn ps-btn--secondary"
              onClick={() => {
                setShowInstallUrl(true);
                setShowScaffold(false);
              }}
              disabled={!canImportFromUrl}
              title={
                !canImportFromUrl
                  ? t("settings.extensions.pluginStore.actions.importPacksDesktop")
                  : undefined
              }
            >
              {t("settings.extensions.pluginStore.actions.installFromUrl")}
            </button>
            <button
              className="ps-close"
              onClick={onClose}
              aria-label={t("settings.extensions.common.close")}
            >
              &times;
            </button>
          </div>
        </div>

        {window.coworkBrowserHost === true &&
          (!canInstallFromGit || !canInstallFromUrl || !canScaffoldPack) && (
            <p className="ps-hint" role="status">
              {t("settings.extensions.pluginStore.browserHint")}
            </p>
          )}

        {/* Install from URL panel */}
        {showInstallUrl && (
          <div className="ps-action-panel">
            <h4>{t("settings.extensions.pluginStore.installUrl.heading")}</h4>
            <p className="ps-hint">{t("settings.extensions.pluginStore.installUrl.hint")}</p>
            <div className="ps-input-row">
              <input
                type="text"
                className="ps-input"
                placeholder={t("settings.extensions.pluginStore.installUrl.placeholder")}
                value={installUrl}
                disabled={!canImportFromUrl}
                onChange={(e) => setInstallUrl(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleUrlInstall()}
              />
              <button
                className="ps-btn ps-btn--primary"
                onClick={handleUrlInstall}
                disabled={!canImportFromUrl || !installUrl.trim() || installing === "url"}
                title={
                  !canImportFromUrl
                    ? t("settings.extensions.pluginStore.actions.importPacksDesktop")
                    : undefined
                }
              >
                {installing === "url"
                  ? t("settings.extensions.common.installing")
                  : t("settings.extensions.common.install")}
              </button>
              <button className="ps-btn ps-btn--ghost" onClick={() => setShowInstallUrl(false)}>
                {t("settings.extensions.common.cancel")}
              </button>
            </div>
            {installResult?.id === "url" && (
              <div
                className={`ps-result ${installResult.success ? "ps-result--success" : "ps-result--error"}`}
              >
                {installResult.message}
              </div>
            )}
          </div>
        )}

        {/* Create new pack panel */}
        {showScaffold && (
          <div className="ps-action-panel">
            <h4>{t("settings.extensions.pluginStore.scaffold.heading")}</h4>
            <p className="ps-hint">{t("settings.extensions.pluginStore.scaffold.hint")}</p>
            <div className="ps-scaffold-form">
              <div className="ps-input-row">
                <input
                  type="text"
                  className="ps-input"
                  placeholder={t("settings.extensions.pluginStore.scaffold.namePlaceholder")}
                  value={scaffoldName}
                  onChange={(e) => setScaffoldName(e.target.value)}
                />
                <input
                  type="text"
                  className="ps-input"
                  placeholder={t("settings.extensions.pluginStore.scaffold.displayNamePlaceholder")}
                  value={scaffoldDisplayName}
                  onChange={(e) => setScaffoldDisplayName(e.target.value)}
                />
              </div>
              <div className="ps-input-row">
                <select
                  className="ps-input ps-select"
                  value={scaffoldCategory}
                  onChange={(e) => setScaffoldCategory(e.target.value)}
                >
                  {scaffoldCategories.map(([value, key]) => (
                    <option key={value} value={value}>
                      {t(`settings.extensions.pluginStore.scaffold.categories.${key}`)}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  className="ps-input ps-icon-input"
                  placeholder="📦"
                  value={scaffoldIcon}
                  onChange={(e) => setScaffoldIcon(e.target.value)}
                  maxLength={4}
                />
                <button
                  className="ps-btn ps-btn--primary"
                  onClick={handleScaffold}
                  disabled={
                    !canScaffoldPack ||
                    !scaffoldName.trim() ||
                    !scaffoldDisplayName.trim() ||
                    installing === "scaffold"
                  }
                  title={
                    !canScaffoldPack
                      ? t("settings.extensions.pluginStore.actions.createPackDesktop")
                      : undefined
                  }
                >
                  {installing === "scaffold"
                    ? t("settings.extensions.pluginStore.actions.creating")
                    : t("settings.extensions.pluginStore.actions.create")}
                </button>
                <button className="ps-btn ps-btn--ghost" onClick={() => setShowScaffold(false)}>
                  {t("settings.extensions.common.cancel")}
                </button>
              </div>
            </div>
            {installResult?.id === "scaffold" && (
              <div
                className={`ps-result ${installResult.success ? "ps-result--success" : "ps-result--error"}`}
              >
                {installResult.message}
              </div>
            )}
          </div>
        )}

        {/* Search + Category filter */}
        <div className="ps-search-bar">
          <input
            type="text"
            className="ps-input ps-search-input"
            placeholder={t("settings.extensions.pluginStore.search.placeholder")}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
          />
          {categories.length > 0 && (
            <div className="ps-category-chips">
              <button
                className={`ps-chip ${!category ? "ps-chip--active" : ""}`}
                onClick={() => {
                  setCategory(null);
                  setPage(1);
                }}
              >
                {t("settings.extensions.pluginStore.search.all")}
              </button>
              {categories.map((c) => (
                <button
                  key={c}
                  className={`ps-chip ${category === c ? "ps-chip--active" : ""}`}
                  onClick={() => {
                    setCategory(c);
                    setPage(1);
                  }}
                >
                  {c}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Results */}
        <div className="ps-results">
          {loading && <div className="ps-empty">{t("settings.extensions.common.searching")}</div>}
          {error && <div className="ps-empty ps-error">{error}</div>}
          {!loading && !error && results.length === 0 && (
            <div className="ps-empty">
              {query
                ? t("settings.extensions.pluginStore.empty.noMatch")
                : t("settings.extensions.pluginStore.empty.none")}
            </div>
          )}

          <div className="ps-grid">
            {results.map((entry) => {
              const canInstallEntry = entry.gitUrl
                ? canInstallFromGit
                : entry.downloadUrl
                  ? canInstallFromUrl
                  : false;
              return (
                <div key={entry.id} className="ps-card" data-pack-id={entry.id}>
                  <div className="ps-card-header">
                    <span className="ps-card-icon">{entry.icon || "📦"}</span>
                    <div className="ps-card-meta">
                      <span className="ps-card-name">{entry.displayName}</span>
                      <span className="ps-card-author">
                        {t("settings.extensions.pluginStore.card.byAuthor", {
                          author: normalizeAuthor(entry.author),
                        })}
                      </span>
                    </div>
                  </div>
                  <p className="ps-card-desc">{entry.description}</p>
                  <div className="ps-card-footer">
                    <div className="ps-card-stats">
                      {entry.skillCount != null && (
                        <span>
                          {entry.skillCount === 1
                            ? t("settings.extensions.pluginStore.card.skillCount.one", {
                                count: entry.skillCount,
                              })
                            : t("settings.extensions.pluginStore.card.skillCount.many", {
                                count: entry.skillCount,
                              })}
                        </span>
                      )}
                      {entry.agentCount != null && (
                        <span>
                          {entry.agentCount === 1
                            ? t("settings.extensions.pluginStore.card.agentCount.one", {
                                count: entry.agentCount,
                              })
                            : t("settings.extensions.pluginStore.card.agentCount.many", {
                                count: entry.agentCount,
                              })}
                        </span>
                      )}
                      {entry.category && <span className="ps-card-category">{entry.category}</span>}
                    </div>
                    <button
                      className="ps-btn ps-btn--primary ps-btn--sm"
                      onClick={() => handleInstall(entry)}
                      disabled={!canInstallEntry || installing === entry.id}
                      title={
                        !canInstallEntry
                          ? window.coworkBrowserHost === true
                            ? t("settings.extensions.pluginStore.card.installDesktop")
                            : t("settings.extensions.pluginStore.error.noInstaller")
                          : undefined
                      }
                    >
                      {installing === entry.id
                        ? t("settings.extensions.common.installing")
                        : t("settings.extensions.common.install")}
                    </button>
                  </div>
                  {installResult?.id === entry.id && (
                    <div
                      className={`ps-result ${installResult.success ? "ps-result--success" : "ps-result--error"}`}
                    >
                      {installResult.message}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Pagination */}
          {pageCount > 1 && (
            <div className="ps-pagination">
              <button
                className="ps-btn ps-btn--ghost"
                onClick={() => setPage(Math.max(1, page - 1))}
                disabled={page <= 1}
              >
                {t("settings.extensions.pluginStore.pagination.previous")}
              </button>
              <span className="ps-page-info">
                {t("settings.extensions.pluginStore.pagination.pageOf", { page, pageCount })}
              </span>
              <button
                className="ps-btn ps-btn--ghost"
                onClick={() => setPage(Math.min(pageCount, page + 1))}
                disabled={page >= pageCount}
              >
                {t("settings.extensions.pluginStore.pagination.next")}
              </button>
            </div>
          )}
        </div>
      </ModalDialog>

      <style>{`
        .ps-overlay {
          position: fixed;
          inset: 0;
          background: rgba(0, 0, 0, 0.5);
          display: flex;
          align-items: center;
          justify-content: center;
          z-index: 1000;
        }

        .ps-container {
          background: var(--color-bg-primary);
          border-radius: 12px;
          width: 90%;
          max-width: 800px;
          max-height: 85vh;
          display: flex;
          flex-direction: column;
          overflow: hidden;
          box-shadow: 0 20px 60px rgba(0, 0, 0, 0.3);
        }

        .ps-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 16px 20px;
          border-bottom: 1px solid var(--color-border-subtle);
        }

        .ps-header h2 {
          font-size: 18px;
          font-weight: 600;
          margin: 0;
          color: var(--color-text-primary);
        }

        .ps-header-actions {
          display: flex;
          align-items: center;
          gap: 8px;
        }

        .ps-close {
          background: none;
          border: none;
          font-size: 20px;
          color: var(--color-text-muted);
          cursor: pointer;
          padding: 4px 8px;
          border-radius: 4px;
        }

        .ps-close:hover {
          color: var(--color-text-primary);
          background: var(--color-bg-hover);
        }

        /* Action panels (install from URL, scaffold) */
        .ps-action-panel {
          padding: 16px 20px;
          border-bottom: 1px solid var(--color-border-subtle);
          background: var(--color-bg-secondary);
        }

        .ps-action-panel h4 {
          font-size: 14px;
          font-weight: 600;
          margin: 0 0 4px;
          color: var(--color-text-primary);
        }

        .ps-hint {
          font-size: 12px;
          color: var(--color-text-muted);
          margin: 0 0 10px;
        }

        .ps-input-row {
          display: flex;
          gap: 8px;
          margin-bottom: 8px;
        }

        .ps-input-row:last-child {
          margin-bottom: 0;
        }

        .ps-input {
          flex: 1;
          padding: 7px 10px;
          border: 1px solid var(--color-border-subtle);
          border-radius: 6px;
          background: var(--color-bg-primary);
          color: var(--color-text-primary);
          font-size: 13px;
          outline: none;
        }

        .ps-input:focus {
          border-color: var(--color-accent);
        }

        .ps-select {
          max-width: 160px;
        }

        .ps-icon-input {
          max-width: 60px;
          text-align: center;
        }

        .ps-scaffold-form {
          display: flex;
          flex-direction: column;
          gap: 8px;
        }

        /* Buttons */
        .ps-btn {
          padding: 7px 14px;
          border: none;
          border-radius: 6px;
          font-size: 13px;
          font-weight: 500;
          cursor: pointer;
          white-space: nowrap;
          transition: opacity 0.15s;
        }

        .ps-btn:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }

        .ps-btn--primary {
          background: var(--color-accent, #22d3ee);
          color: #000;
        }

        .ps-btn--primary:hover:not(:disabled) {
          filter: brightness(1.1);
        }

        .ps-btn--secondary {
          background: var(--color-bg-tertiary);
          color: var(--color-text-primary);
        }

        .ps-btn--secondary:hover:not(:disabled) {
          background: var(--color-bg-hover);
        }

        .ps-btn--ghost {
          background: none;
          color: var(--color-text-secondary);
        }

        .ps-btn--ghost:hover:not(:disabled) {
          color: var(--color-text-primary);
          background: var(--color-bg-hover);
        }

        .ps-btn--sm {
          padding: 5px 10px;
          font-size: 12px;
        }

        /* Result messages */
        .ps-result {
          margin-top: 8px;
          padding: 6px 10px;
          border-radius: 4px;
          font-size: 12px;
        }

        .ps-result--success {
          background: rgba(34, 197, 94, 0.1);
          color: #22c55e;
        }

        .ps-result--error {
          background: rgba(239, 68, 68, 0.1);
          color: #ef4444;
        }

        /* Search */
        .ps-search-bar {
          padding: 12px 20px;
          border-bottom: 1px solid var(--color-border-subtle);
        }

        .ps-search-input {
          width: 100%;
          margin-bottom: 8px;
        }

        .ps-category-chips {
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
        }

        .ps-chip {
          padding: 4px 10px;
          border: 1px solid var(--color-border-subtle);
          border-radius: 12px;
          background: none;
          color: var(--color-text-muted);
          font-size: 11px;
          cursor: pointer;
          transition: color 0.15s, border-color 0.15s;
        }

        .ps-chip:hover {
          border-color: var(--color-text-secondary);
          color: var(--color-text-secondary);
        }

        .ps-chip--active {
          background: var(--color-accent, #22d3ee);
          color: #000;
          border-color: var(--color-accent, #22d3ee);
        }

        /* Results grid */
        .ps-results {
          flex: 1;
          overflow-y: auto;
          padding: 16px 20px;
        }

        .ps-empty {
          text-align: center;
          color: var(--color-text-muted);
          font-size: 14px;
          padding: 40px 0;
        }

        .ps-error {
          color: var(--color-text-danger, #ef4444);
        }

        .ps-grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
          gap: 12px;
        }

        .ps-card {
          border: 1px solid var(--color-border-subtle);
          border-radius: 8px;
          padding: 14px 16px;
          background: var(--color-bg-secondary);
          transition: border-color 0.15s;
        }

        .ps-card:hover {
          border-color: var(--color-border);
        }

        .ps-card-header {
          display: flex;
          align-items: center;
          gap: 10px;
          margin-bottom: 8px;
        }

        .ps-card-icon {
          font-size: 24px;
          flex-shrink: 0;
        }

        .ps-card-meta {
          display: flex;
          flex-direction: column;
          min-width: 0;
        }

        .ps-card-name {
          font-size: 14px;
          font-weight: 600;
          color: var(--color-text-primary);
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .ps-card-author {
          font-size: 11px;
          color: var(--color-text-muted);
        }

        .ps-card-desc {
          font-size: 12px;
          color: var(--color-text-secondary);
          margin: 0 0 10px;
          line-height: 1.4;
          display: -webkit-box;
          -webkit-line-clamp: 2;
          -webkit-box-orient: vertical;
          overflow: hidden;
        }

        .ps-card-footer {
          display: flex;
          align-items: center;
          justify-content: space-between;
        }

        .ps-card-stats {
          display: flex;
          gap: 8px;
          font-size: 11px;
          color: var(--color-text-muted);
        }

        .ps-card-category {
          padding: 1px 6px;
          border-radius: 4px;
          background: var(--color-bg-tertiary);
        }

        /* Pagination */
        .ps-pagination {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 12px;
          padding: 16px 0 4px;
        }

        .ps-page-info {
          font-size: 12px;
          color: var(--color-text-muted);
        }
      `}</style>
    </div>
  );
}
