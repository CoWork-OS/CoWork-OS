import { useState, useEffect, useCallback, useRef } from "react";
import { hasHostMethod, hasHostMethods } from "../host/browser-capabilities";
import type { AddToolsSelection } from "./AddToolsPanel";
import { useTranslation } from "../i18n/useTranslation";
import {
  CapabilitySecurityReport,
  CustomSkill,
  InstallSecurityOutcome,
  QuarantinedImportRecord,
  SkillRegistryEntry,
  SkillStatusReport,
  SkillStatusEntry,
} from "../../shared/types";

const compactNumberFormatter = new Intl.NumberFormat("en", {
  notation: "compact",
  maximumFractionDigits: 1,
});

function isLikelyGitSkillSource(rawValue: string): boolean {
  const value = rawValue.trim();
  if (!value) {
    return false;
  }

  if (/^git@/i.test(value) || /^github:/i.test(value)) {
    return true;
  }

  if (!/^https?:\/\//i.test(value)) {
    return false;
  }

  try {
    const parsed = new URL(value);
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    const pathParts = parsed.pathname.replace(/\/+$/g, "").split("/").filter(Boolean);
    const lastSegment = pathParts[pathParts.length - 1]?.toLowerCase() || "";
    return lastSegment.endsWith(".git") || host === "github.com" || host.endsWith(".github.com");
  } catch {
    return false;
  }
}

function formatCompactCount(value?: number): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }
  return compactNumberFormatter.format(value);
}

function isClawHubSkillSource(rawValue: string): boolean {
  const value = rawValue.trim();
  if (!value) {
    return false;
  }

  if (/^clawhub:/i.test(value)) {
    return true;
  }

  if (!/^https?:\/\//i.test(value)) {
    return false;
  }

  try {
    const parsed = new URL(value);
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    const pathParts = parsed.pathname.replace(/\/+$/g, "").split("/").filter(Boolean);
    return host === "clawhub.ai" && pathParts.length >= 2 && pathParts[0] !== "skills";
  } catch {
    return false;
  }
}

function getClawHubSlug(rawValue: string): string | null {
  const value = rawValue.trim();
  if (!value) {
    return null;
  }

  if (/^clawhub:/i.test(value)) {
    const slug = value.slice("clawhub:".length).trim().toLowerCase();
    return slug || null;
  }

  if (!/^https?:\/\//i.test(value)) {
    return null;
  }

  try {
    const parsed = new URL(value);
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    if (host !== "clawhub.ai") {
      return null;
    }
    const pathParts = parsed.pathname.replace(/\/+$/g, "").split("/").filter(Boolean);
    if (pathParts.length === 0 || pathParts[0] === "skills") {
      return null;
    }
    return pathParts[pathParts.length - 1]?.toLowerCase() || null;
  } catch {
    return null;
  }
}

interface SkillHubBrowserProps {
  onSkillInstalled?: (skill: CustomSkill) => void;
  onClose?: () => void;
  initialSelection?: AddToolsSelection;
}

type BrowserSkillInstallProgress = {
  status: "starting" | "downloading" | "checking" | "installing" | "completed" | "failed";
  progress: number;
  message: string;
};

type BrowserSkillInstallApi = {
  getSkillInstallProgress?: () => Promise<BrowserSkillInstallProgress | null>;
};

type SkillCatalog = "browse" | "clawhub";
type CatalogSearch = { query: string } & (
  | { status: "loading" }
  | { status: "done"; results: SkillRegistryEntry[] }
  | { status: "error"; message: string }
);

export function SkillHubBrowser({
  onSkillInstalled,
  onClose,
  initialSelection,
}: SkillHubBrowserProps) {
  const { language, t } = useTranslation();
  const [searchQuery, setSearchQuery] = useState("");
  const [clawHubQuery, setClawHubQuery] = useState("");
  const [searches, setSearches] = useState<Partial<Record<SkillCatalog, CatalogSearch>>>({});
  const searchRequests = useRef<Partial<Record<SkillCatalog, { query: string }>>>({});
  const [selectedSkill, setSelectedSkill] = useState<SkillRegistryEntry | null>(null);
  const [installedSkills, setInstalledSkills] = useState<Set<string>>(new Set());
  const [skillStatus, setSkillStatus] = useState<SkillStatusReport | null>(null);
  const [installing, setInstalling] = useState<string | null>(null);
  const [installProgress, setInstallProgress] = useState<BrowserSkillInstallProgress | null>(null);
  const [externalSource, setExternalSource] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [quarantinedSkills, setQuarantinedSkills] = useState<QuarantinedImportRecord[]>([]);
  const [expandedReportId, setExpandedReportId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"browse" | "clawhub" | "installed" | "status">(
    "installed",
  );
  const [isLoadingStatus, setIsLoadingStatus] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const focusedSelection = useRef<string | null>(null);

  useEffect(() => {
    if (!installing || !hasHostMethod("getSkillInstallProgress")) {
      setInstallProgress(null);
      return;
    }
    let cancelled = false;
    const poll = async () => {
      try {
        const progress = await (
          window.electronAPI as unknown as BrowserSkillInstallApi
        ).getSkillInstallProgress?.();
        if (!cancelled && progress) setInstallProgress(progress);
      } catch {
        // The install call reports the final outcome; progress polling is optional.
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 750);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [installing]);

  useEffect(() => {
    loadSkillStatus();
  }, []);

  const loadSkillStatus = async (showRefreshing = false) => {
    if (showRefreshing) {
      setIsRefreshing(true);
    }
    try {
      const status = await window.electronAPI.getSkillStatus();
      const quarantine = await window.electronAPI.listQuarantinedImports();
      setSkillStatus(status);
      setQuarantinedSkills(quarantine.filter((entry) => entry.bundleKind === "skill"));

      const installed = new Set<string>();
      status.skills.forEach((skill) => {
        if (skill.source === "managed") {
          installed.add(skill.id);
          const clawHubSlug =
            getClawHubSlug(skill.metadata?.homepage || "") ||
            getClawHubSlug(skill.metadata?.repository || "");
          if (clawHubSlug) {
            installed.add(clawHubSlug);
          }
        }
      });
      setInstalledSkills(installed);
    } catch (err) {
      console.error("Failed to load skill status:", err);
      setError(t("settings.extensions.skillHub.error.loadStatus"));
    } finally {
      setIsLoadingStatus(false);
      setIsRefreshing(false);
    }
  };

  const handleRefresh = () => {
    loadSkillStatus(true);
  };

  const installMessageForOutcome = (
    outcome: InstallSecurityOutcome | undefined,
    fallback: string,
  ): string => {
    if (!outcome) {
      return fallback;
    }

    switch (outcome.state) {
      case "installed_with_warning":
        return outcome.summary || t("settings.extensions.skillHub.outcome.installedWithWarning");
      case "quarantined":
        return outcome.summary || t("settings.extensions.skillHub.outcome.importQuarantined");
      case "installed":
        return outcome.summary || fallback;
      default:
        return fallback;
    }
  };

  const getSecurityBadge = (report?: CapabilitySecurityReport) => {
    if (!report) {
      return null;
    }
    if (report.verdict === "quarantined") {
      return (
        <span className="settings-badge settings-badge--error">
          {t("settings.extensions.common.quarantined")}
        </span>
      );
    }
    if (report.verdict === "warning") {
      return (
        <span className="settings-badge settings-badge--warning">
          {t("settings.extensions.common.securityWarning")}
        </span>
      );
    }
    return null;
  };

  const searchCatalog = useCallback(
    async (catalog: SkillCatalog, input: string, targetId?: string) => {
      const query = input.trim();
      if (!query && catalog === "browse") return;
      if (!targetId && searchRequests.current[catalog]?.query === query) return;

      const request = { query };
      searchRequests.current[catalog] = request;
      setSearches((current) => ({ ...current, [catalog]: { query, status: "loading" } }));

      let search: CatalogSearch;
      try {
        const { results } =
          catalog === "browse"
            ? await window.electronAPI.searchSkillRegistry(query)
            : await window.electronAPI.searchClawHubSkills(
                query,
                query ? undefined : { pageSize: 10 },
              );
        search = { query, status: "done", results };
      } catch (error: unknown) {
        search = {
          query,
          status: "error",
          message:
            error instanceof Error
              ? error.message
              : t("settings.extensions.skillHub.error.searchFailed"),
        };
      }

      if (searchRequests.current[catalog] !== request) return;
      delete searchRequests.current[catalog];
      setSearches((current) => ({ ...current, [catalog]: search }));
      if (targetId && search.status === "done") {
        setSelectedSkill(
          search.results.find(
            (skill) => skill.id === targetId || skill.name.toLowerCase() === query.toLowerCase(),
          ) || null,
        );
      }
    },
    [t],
  );

  const trimmedClawHubQuery = clawHubQuery.trim();
  const registrySearch = searches.browse?.query === searchQuery.trim() ? searches.browse : null;
  const clawHubSearch = searches.clawhub?.query === trimmedClawHubQuery ? searches.clawhub : null;
  const isSearching = registrySearch?.status === "loading";
  const isSearchingClawHub = clawHubSearch?.status === "loading";

  useEffect(() => {
    if (!initialSelection || focusedSelection.current === initialSelection.id) return;
    const targetId = initialSelection.targetId || initialSelection.id;
    const source = initialSelection.source.toLowerCase();
    const isClawHub = source.includes("clawhub");
    const isInstalled = ["bundled", "managed", "workspace", "local"].some((value) =>
      source.includes(value),
    );
    if (isInstalled) {
      setActiveTab("installed");
      if (!skillStatus) return;
      focusedSelection.current = initialSelection.id;
      requestAnimationFrame(() => {
        document
          .querySelector<HTMLElement>(`[data-skill-id="${CSS.escape(targetId)}"]`)
          ?.scrollIntoView({ block: "center" });
      });
      return;
    }

    focusedSelection.current = initialSelection.id;
    setActiveTab(isClawHub ? "clawhub" : "browse");
    (isClawHub ? setClawHubQuery : setSearchQuery)(initialSelection.name);
    void searchCatalog(isClawHub ? "clawhub" : "browse", initialSelection.name, targetId);
  }, [initialSelection, skillStatus, searchCatalog]);

  useEffect(() => {
    if (activeTab === "clawhub" && !trimmedClawHubQuery) {
      void searchCatalog("clawhub", "");
    }
  }, [activeTab, trimmedClawHubQuery, searchCatalog]);

  const renderStatsLine = (skill: SkillRegistryEntry) => {
    const stars = formatCompactCount(skill.stars);
    const downloads = formatCompactCount(skill.downloads);
    const installsCurrent = formatCompactCount(skill.installsCurrent);
    const installsAllTime = formatCompactCount(skill.installsAllTime);
    const parts = [
      stars ? `⭐ ${stars}` : null,
      downloads ? t("settings.extensions.skillHub.stats.downloads", { count: downloads }) : null,
      installsCurrent
        ? t("settings.extensions.skillHub.stats.currentInstalls", { count: installsCurrent })
        : null,
      installsAllTime
        ? t("settings.extensions.skillHub.stats.allTimeInstalls", { count: installsAllTime })
        : null,
    ].filter((value): value is string => Boolean(value));

    if (parts.length === 0) {
      return null;
    }

    return <p className="skillhub-meta">{parts.join(" · ")}</p>;
  };

  const installSucceeded = async (skill: CustomSkill) => {
    setInstalledSkills((prev) => new Set([...prev, skill.id]));
    onSkillInstalled?.(skill);
    await loadSkillStatus();
  };

  const handleInstall = async (skillId: string) => {
    setInstalling(skillId);
    setError(null);

    try {
      const result = await window.electronAPI.installSkillFromRegistry(skillId);

      if (result.success && result.skill) {
        await installSucceeded(result.skill);
      } else {
        setError(
          installMessageForOutcome(
            result.security,
            result.error || t("settings.extensions.skillHub.error.installFailed"),
          ),
        );
        await loadSkillStatus();
      }
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : t("settings.extensions.skillHub.error.installFailed");
      setError(message);
    } finally {
      setInstalling(null);
    }
  };

  const handleClawHubInstall = async (skillId: string) => {
    setInstalling(skillId);
    setError(null);

    try {
      const result = await window.electronAPI.installSkillFromClawHub(skillId);

      if (result.success && result.skill) {
        await installSucceeded(result.skill);
      } else {
        setError(
          installMessageForOutcome(
            result.security,
            result.error || t("settings.extensions.skillHub.error.installFailed"),
          ),
        );
        await loadSkillStatus();
      }
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : t("settings.extensions.skillHub.error.installFailed");
      setError(message);
    } finally {
      setInstalling(null);
    }
  };

  const handleExternalInstall = async () => {
    if (!hasHostMethods("installSkillFromClawHub", "installSkillFromGit", "installSkillFromUrl")) {
      setError(t("settings.extensions.skillHub.error.importSkillsDesktop"));
      return;
    }
    const source = externalSource.trim();
    if (!source) {
      setError(t("settings.extensions.skillHub.error.pasteSourceFirst"));
      return;
    }

    setInstalling("__external__");
    setError(null);

    try {
      const result = isClawHubSkillSource(source)
        ? await window.electronAPI.installSkillFromClawHub(source)
        : isLikelyGitSkillSource(source)
          ? await window.electronAPI.installSkillFromGit(source)
          : await window.electronAPI.installSkillFromUrl(source);

      if (result.success && result.skill) {
        setExternalSource("");
        await installSucceeded(result.skill);
        setActiveTab("installed");
        // A multi-skill Git repository can install partially; say which skills were skipped.
        if (result.error) {
          setError(result.error);
        }
      } else {
        setError(
          installMessageForOutcome(
            result.security,
            result.error || t("settings.extensions.skillHub.error.importFailed"),
          ),
        );
        await loadSkillStatus();
      }
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : t("settings.extensions.skillHub.error.importFailed");
      setError(message);
    } finally {
      setInstalling(null);
    }
  };

  const handleUninstall = async (skillId: string) => {
    if (!confirm(t("settings.extensions.skillHub.confirmUninstall", { skillId }))) {
      return;
    }

    setInstalling(skillId);
    setError(null);

    try {
      const result = await window.electronAPI.uninstallSkill(skillId);

      if (result.success) {
        setInstalledSkills((prev) => {
          const next = new Set(prev);
          next.delete(skillId);
          return next;
        });
        await loadSkillStatus();
      } else {
        setError(result.error || t("settings.extensions.skillHub.error.uninstallFailed"));
      }
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : t("settings.extensions.skillHub.error.uninstallFailed");
      setError(message);
    } finally {
      setInstalling(null);
    }
  };

  const handleOpenFolder = async () => {
    await window.electronAPI.openCustomSkillsFolder();
  };

  const handleRetryQuarantined = async (recordId: string) => {
    setInstalling(recordId);
    setError(null);
    try {
      const result = await window.electronAPI.retryQuarantinedImport(recordId);
      if (!result.success) {
        setError(
          result.outcome.summary ||
            result.error ||
            t("settings.extensions.skillHub.error.retryScanFailed"),
        );
      }
      await loadSkillStatus();
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : t("settings.extensions.skillHub.error.retryScanFailed"),
      );
    } finally {
      setInstalling(null);
    }
  };

  const handleRemoveQuarantined = async (recordId: string) => {
    setInstalling(recordId);
    setError(null);
    try {
      const result = await window.electronAPI.removeQuarantinedImport(recordId);
      if (!result.success) {
        setError(result.error || t("settings.extensions.skillHub.error.removeQuarantined"));
      }
      await loadSkillStatus();
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : t("settings.extensions.skillHub.error.removeQuarantined"),
      );
    } finally {
      setInstalling(null);
    }
  };

  const getStatusBadge = (entry: SkillStatusEntry) => {
    if (entry.eligible) {
      return (
        <span className="settings-badge settings-badge--success">
          {t("settings.extensions.skillHub.badge.ready")}
        </span>
      );
    }
    if (entry.disabled) {
      return (
        <span className="settings-badge settings-badge--warning">
          {t("settings.extensions.common.disabled")}
        </span>
      );
    }
    if (entry.blockedByAllowlist) {
      return (
        <span className="settings-badge settings-badge--error">
          {t("settings.extensions.skillHub.badge.blocked")}
        </span>
      );
    }
    return (
      <span className="settings-badge settings-badge--neutral">
        {t("settings.extensions.skillHub.badge.missingRequirements")}
      </span>
    );
  };

  // Managed skills that override a built-in skill of the same id (the user's own copies).
  const overridesBuiltInIds = new Set(
    (skillStatus?.shadowedSkills || [])
      .filter((entry) => entry.reason === "overridden_by_managed")
      .map((entry) => entry.id),
  );

  const getOverrideBadge = (entry: SkillStatusEntry) =>
    entry.source === "managed" && overridesBuiltInIds.has(entry.id) ? (
      <span
        className="settings-badge settings-badge--outline"
        title={t("settings.extensions.skillHub.badge.overridesBuiltInTitle")}
      >
        {t("settings.extensions.skillHub.badge.overridesBuiltIn")}
      </span>
    ) : null;

  const renderSearchResults = (
    results: SkillRegistryEntry[],
    onInstall: (skillId: string) => void,
  ) => (
    <div className="skillhub-list">
      {results.map((skill) => (
        <div
          key={`${skill.source || "cowork"}:${skill.id}`}
          className={`settings-card skillhub-card ${selectedSkill?.id === skill.id ? "is-selected" : ""}`}
          onClick={() => setSelectedSkill(skill)}
        >
          <div className="skillhub-card-header">
            <div className="skillhub-card-info">
              <span className="skillhub-icon">{skill.icon || "📦"}</span>
              <div>
                <div className="skillhub-title-row">
                  <h4 className="skillhub-title">{skill.name}</h4>
                  {skill.source === "clawhub" && (
                    <span className="settings-badge settings-badge--outline">ClawHub</span>
                  )}
                </div>
                <p className="settings-description skillhub-description">{skill.description}</p>
                {(skill.author || skill.version) && (
                  <p className="skillhub-meta">
                    {skill.author ? `${skill.author} · ` : ""}v{skill.version}
                  </p>
                )}
                {renderStatsLine(skill)}
              </div>
            </div>
            <div className="skillhub-card-actions">
              {installedSkills.has(skill.id) ? (
                <span className="settings-badge settings-badge--success">
                  {t("settings.extensions.skillHub.badge.installed")}
                </span>
              ) : (
                <button
                  className="button-primary button-small"
                  onClick={(e) => {
                    e.stopPropagation();
                    onInstall(skill.id);
                  }}
                  disabled={
                    installing === skill.id ||
                    !hasHostMethod(
                      skill.source === "clawhub"
                        ? "installSkillFromClawHub"
                        : "installSkillFromRegistry",
                    )
                  }
                  title={
                    !hasHostMethod(
                      skill.source === "clawhub"
                        ? "installSkillFromClawHub"
                        : "installSkillFromRegistry",
                    )
                      ? t("settings.extensions.skillHub.actions.installSkillsDesktop")
                      : undefined
                  }
                >
                  {installing === skill.id
                    ? t("settings.extensions.common.installing")
                    : t("settings.extensions.common.install")}
                </button>
              )}
            </div>
          </div>
          {skill.tags && skill.tags.length > 0 && (
            <div className="skillhub-tags">
              {skill.tags.map((tag) => (
                <span key={tag} className="settings-badge settings-badge--outline">
                  {tag}
                </span>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );

  const renderExternalImportCard = () => (
    <div className="settings-card">
      <div className="settings-section-header">
        <div>
          <h4>{t("settings.extensions.skillHub.externalImport.heading")}</h4>
          <p className="settings-description">
            {t("settings.extensions.skillHub.externalImport.descriptionBefore")}{" "}
            <code>SKILL.md</code>{" "}
            {t("settings.extensions.skillHub.externalImport.descriptionAfter")}
          </p>
        </div>
      </div>
      <div className="input-with-button">
        <input
          type="text"
          placeholder={t("settings.extensions.skillHub.externalImport.placeholder")}
          className="settings-input"
          value={externalSource}
          disabled={
            !hasHostMethods("installSkillFromClawHub", "installSkillFromGit", "installSkillFromUrl")
          }
          onChange={(e) => setExternalSource(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && handleExternalInstall()}
        />
        <button
          className="button-primary button-small"
          onClick={handleExternalInstall}
          disabled={
            installing === "__external__" ||
            !hasHostMethods("installSkillFromClawHub", "installSkillFromGit", "installSkillFromUrl")
          }
          title={
            !hasHostMethods("installSkillFromClawHub", "installSkillFromGit", "installSkillFromUrl")
              ? t("settings.extensions.skillHub.actions.importSkillsDesktop")
              : undefined
          }
        >
          {installing === "__external__"
            ? t("settings.extensions.common.installing")
            : t("settings.extensions.skillHub.actions.import")}
        </button>
      </div>
    </div>
  );

  const renderBrowseTab = () => (
    <div className="skillhub-tab">
      {renderExternalImportCard()}

      <form
        className="input-with-button"
        onSubmit={(event) => {
          event.preventDefault();
          void searchCatalog("browse", searchQuery);
        }}
      >
        <input
          type="text"
          placeholder={t("settings.extensions.skillHub.browse.placeholder")}
          aria-label={t("settings.extensions.skillHub.browse.aria")}
          className="settings-input"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
        <button
          type="submit"
          className="button-secondary button-small"
          disabled={!searchQuery.trim() || isSearching}
        >
          {isSearching
            ? t("settings.extensions.common.searching")
            : t("settings.extensions.skillHub.actions.search")}
        </button>
      </form>

      {registrySearch?.status === "done" ? (
        registrySearch.results.length > 0 ? (
          renderSearchResults(registrySearch.results, handleInstall)
        ) : (
          <div className="settings-empty">{t("settings.extensions.skillHub.browse.empty")}</div>
        )
      ) : registrySearch?.status === "error" ? (
        <div className="settings-alert settings-alert-error" role="alert">
          {registrySearch.message}
        </div>
      ) : isSearching ? (
        <div className="settings-empty">{t("settings.extensions.skillHub.browse.searching")}</div>
      ) : (
        <div className="settings-empty">{t("settings.extensions.skillHub.browse.hint")}</div>
      )}
    </div>
  );

  const renderClawHubTab = () => (
    <div className="skillhub-tab">
      {renderExternalImportCard()}

      <div className="settings-card">
        <div className="settings-section-header">
          <div>
            <h4>{t("settings.extensions.skillHub.clawHub.heading")}</h4>
            <p className="settings-description">
              {t("settings.extensions.skillHub.clawHub.description")}
            </p>
          </div>
        </div>
      </div>

      <form
        className="input-with-button"
        onSubmit={(event) => {
          event.preventDefault();
          void searchCatalog("clawhub", clawHubQuery);
        }}
      >
        <input
          type="text"
          placeholder={t("settings.extensions.skillHub.clawHub.placeholder")}
          aria-label={t("settings.extensions.skillHub.clawHub.aria")}
          className="settings-input"
          value={clawHubQuery}
          onChange={(e) => setClawHubQuery(e.target.value)}
        />
        <button
          type="submit"
          className="button-secondary button-small"
          disabled={isSearchingClawHub}
        >
          {isSearchingClawHub
            ? t("settings.extensions.common.searching")
            : t("settings.extensions.skillHub.actions.search")}
        </button>
      </form>

      {clawHubSearch?.status === "done" &&
        !clawHubSearch.query &&
        clawHubSearch.results.length > 0 && (
          <div className="settings-section-header">
            <div>
              <h4>{t("settings.extensions.skillHub.clawHub.topDownloads")}</h4>
              <p className="settings-description">
                {t("settings.extensions.skillHub.clawHub.topDownloadsDescription")}
              </p>
            </div>
          </div>
        )}

      {clawHubSearch?.status === "done" && clawHubSearch.results.length > 0 ? (
        renderSearchResults(clawHubSearch.results, handleClawHubInstall)
      ) : clawHubSearch?.status === "error" ? (
        <div className="settings-alert settings-alert-error" role="alert">
          {clawHubSearch.message}
        </div>
      ) : clawHubSearch?.status === "done" && clawHubSearch.query ? (
        <div className="settings-empty">{t("settings.extensions.skillHub.clawHub.empty")}</div>
      ) : isSearchingClawHub ? (
        <div className="settings-empty">
          {trimmedClawHubQuery
            ? t("settings.extensions.skillHub.clawHub.searching")
            : t("settings.extensions.skillHub.clawHub.loadingPopular")}
        </div>
      ) : (
        <div className="settings-empty">{t("settings.extensions.skillHub.clawHub.hint")}</div>
      )}
    </div>
  );

  const renderInstalledTab = () => {
    const managedSkills = skillStatus?.skills.filter((s) => s.source === "managed") || [];

    return (
      <div className="skillhub-tab">
        <div className="settings-section-header">
          <h3>{t("settings.extensions.skillHub.installed.heading")}</h3>
          <div className="settings-section-actions">
            <button
              className="button-secondary button-small"
              onClick={handleOpenFolder}
              disabled={!hasHostMethod("openCustomSkillsFolder")}
              title={
                !hasHostMethod("openCustomSkillsFolder")
                  ? t("settings.extensions.skillHub.installed.openFolderDesktop")
                  : undefined
              }
            >
              {t("settings.extensions.common.openFolder")}
            </button>
          </div>
        </div>

        {quarantinedSkills.length > 0 && (
          <div className="settings-card skillhub-quarantine-card">
            <div className="settings-section-header">
              <div>
                <h4>{t("settings.extensions.common.quarantinedImports")}</h4>
                <p className="settings-description">
                  {t("settings.extensions.skillHub.installed.quarantineDescription")}
                </p>
              </div>
            </div>
            <div className="skillhub-quarantine-list">
              {quarantinedSkills.map((record) => (
                <div key={record.id} className="skillhub-quarantine-item">
                  <div>
                    <div className="skillhub-title-row">
                      <strong>{record.displayName || record.bundleId}</strong>
                      <span className="settings-badge settings-badge--error">
                        {t("settings.extensions.common.quarantined")}
                      </span>
                    </div>
                    <p className="settings-description skillhub-description">{record.summary}</p>
                  </div>
                  <div className="skillhub-quarantine-actions">
                    <button
                      className="button-secondary button-small"
                      onClick={() =>
                        setExpandedReportId((current) => (current === record.id ? null : record.id))
                      }
                    >
                      {expandedReportId === record.id
                        ? t("settings.extensions.common.hideReport")
                        : t("settings.extensions.common.viewReport")}
                    </button>
                    <button
                      className="button-secondary button-small"
                      onClick={() => handleRetryQuarantined(record.id)}
                      disabled={
                        installing === record.id || !hasHostMethod("retryQuarantinedImport")
                      }
                      title={
                        !hasHostMethod("retryQuarantinedImport")
                          ? t("settings.extensions.skillHub.installed.retryDesktop")
                          : undefined
                      }
                    >
                      {installing === record.id
                        ? t("settings.extensions.common.scanning")
                        : t("settings.extensions.common.retryScan")}
                    </button>
                    <button
                      className="button-danger button-small"
                      onClick={() => handleRemoveQuarantined(record.id)}
                      disabled={
                        installing === record.id || !hasHostMethod("removeQuarantinedImport")
                      }
                      title={
                        !hasHostMethod("removeQuarantinedImport")
                          ? t("settings.extensions.skillHub.installed.removeQuarantinedDesktop")
                          : undefined
                      }
                    >
                      {t("settings.extensions.common.remove")}
                    </button>
                  </div>
                  {expandedReportId === record.id && (
                    <div className="skillhub-report">
                      {record.report.findings.map((finding, index) => (
                        <p key={`${record.id}-${index}`}>
                          <strong>{finding.severity}</strong>: {finding.message}
                          {finding.path ? ` (${finding.path})` : ""}
                        </p>
                      ))}
                      {record.report.findings.length === 0 && (
                        <p>{t("settings.extensions.skillHub.installed.noFindings")}</p>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {managedSkills.length > 0 ? (
          <div className="skillhub-list">
            {managedSkills.map((skill) => (
              <div key={skill.id} className="settings-card skillhub-card">
                <div className="skillhub-card-header">
                  <div className="skillhub-card-info">
                    <span className="skillhub-icon">{skill.icon || "📦"}</span>
                    <div>
                      <div className="skillhub-title-row">
                        <h4 className="skillhub-title">{skill.name}</h4>
                        {getStatusBadge(skill)}
                        {getSecurityBadge(skill.securityReport)}
                        {getOverrideBadge(skill)}
                        {skill.category === "ClawHub" && (
                          <span className="settings-badge settings-badge--outline">ClawHub</span>
                        )}
                      </div>
                      <p className="settings-description skillhub-description">
                        {skill.description}
                      </p>
                      {skill.metadata?.version && (
                        <p className="skillhub-meta">v{skill.metadata.version}</p>
                      )}
                    </div>
                  </div>
                  <button
                    className="button-danger button-small"
                    onClick={() => handleUninstall(skill.id)}
                    disabled={installing === skill.id || !hasHostMethod("uninstallSkill")}
                    title={
                      !hasHostMethod("uninstallSkill")
                        ? t("settings.extensions.skillHub.installed.uninstallDesktop")
                        : undefined
                    }
                  >
                    {installing === skill.id
                      ? t("settings.extensions.common.uninstalling")
                      : t("settings.extensions.common.uninstall")}
                  </button>
                </div>

                {!skill.eligible && (
                  <div className="skillhub-warnings">
                    {skill.missing.bins.length > 0 && (
                      <p>
                        {t("settings.extensions.skillHub.installed.missingBinaries", {
                          items: skill.missing.bins.join(", "),
                        })}
                      </p>
                    )}
                    {skill.missing.env.length > 0 && (
                      <p>
                        {t("settings.extensions.skillHub.installed.missingEnv", {
                          items: skill.missing.env.join(", "),
                        })}
                      </p>
                    )}
                  </div>
                )}
                {skill.securityReport?.verdict === "warning" && (
                  <div className="skillhub-warnings">
                    <p>{skill.securityReport.summary}</p>
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="settings-empty">
            {t("settings.extensions.skillHub.installed.emptyTitle")}
            <br />
            {t("settings.extensions.skillHub.installed.emptyHint")}
          </div>
        )}
      </div>
    );
  };

  const renderStatusTab = () => {
    if (!skillStatus) {
      return (
        <div className="settings-empty">{t("settings.extensions.skillHub.status.loading")}</div>
      );
    }
    const staleCopies = (skillStatus.shadowedSkills || []).filter(
      (entry) => entry.reason === "stale_bundled_copy",
    );

    return (
      <div className="skillhub-tab">
        <div className="stats-grid">
          <div className="stat-card">
            <div className="stat-label">{t("settings.extensions.skillHub.status.totalSkills")}</div>
            <div className="stat-value">{skillStatus.summary.total}</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">{t("settings.extensions.skillHub.status.ready")}</div>
            <div className="stat-value stat-value--success">{skillStatus.summary.eligible}</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">{t("settings.extensions.common.disabled")}</div>
            <div className="stat-value stat-value--warning">{skillStatus.summary.disabled}</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">{t("settings.extensions.skillHub.status.missingDeps")}</div>
            <div className="stat-value stat-value--error">
              {skillStatus.summary.missingRequirements}
            </div>
          </div>
        </div>

        {staleCopies.length > 0 && (
          <div className="settings-card skillhub-shadowed">
            <p className="settings-description">
              {staleCopies.length === 1
                ? t("settings.extensions.skillHub.status.staleCopy.one", {
                    names: staleCopies.map((entry) => entry.name).join(", "),
                  })
                : t("settings.extensions.skillHub.status.staleCopy.many", {
                    count: staleCopies.length,
                    names: staleCopies.map((entry) => entry.name).join(", "),
                  })}
            </p>
          </div>
        )}

        {["bundled", "managed", "workspace"].map((source) => {
          const skills = skillStatus.skills.filter((s) => s.source === source);
          if (skills.length === 0) return null;

          return (
            <details
              key={source}
              className="skillhub-group"
              open={source !== "bundled" || initialSelection?.source.toLowerCase().includes(source)}
            >
              <summary>
                <span className="skillhub-group-title">
                  {source === "bundled"
                    ? t("settings.extensions.skillHub.status.group.bundled")
                    : source === "managed"
                      ? t("settings.extensions.skillHub.status.group.managed")
                      : t("settings.extensions.skillHub.status.group.workspace")}
                </span>
                <span className="settings-badge settings-badge--neutral">{skills.length}</span>
              </summary>
              <div className="skillhub-group-content">
                {skills.map((skill) => (
                  <div key={skill.id} className="skillhub-group-item" data-skill-id={skill.id}>
                    <div className="skillhub-group-info">
                      <span>{skill.icon || "📦"}</span>
                      <span>{skill.name}</span>
                    </div>
                    <div className="skillhub-group-badges">
                      {getStatusBadge(skill)}
                      {getSecurityBadge(skill.securityReport)}
                      {getOverrideBadge(skill)}
                    </div>
                  </div>
                ))}
              </div>
            </details>
          );
        })}
      </div>
    );
  };

  if (isLoadingStatus) {
    return (
      <div className="settings-loading" lang={language}>
        {t("settings.extensions.skills.loading")}
      </div>
    );
  }

  return (
    <div className="skillhub-settings" lang={language}>
      <div className="settings-section">
        <div className="settings-section-header">
          <div>
            <h3>{t("settings.channels.panel.skillStore")}</h3>
            <p className="settings-description">
              {t("settings.extensions.skillHub.header.description")}
            </p>
          </div>
          <div className="settings-section-actions">
            <button
              className="button-secondary button-small"
              onClick={handleRefresh}
              disabled={isRefreshing}
            >
              {isRefreshing
                ? t("settings.extensions.common.refreshing")
                : t("settings.extensions.common.refresh")}
            </button>
            {onClose && (
              <button className="button-secondary button-small" onClick={onClose}>
                {t("settings.extensions.common.close")}
              </button>
            )}
          </div>
        </div>
      </div>

      {!hasHostMethods("installSkillFromRegistry", "uninstallSkill") && (
        <p className="settings-description" role="status">
          {t("settings.extensions.skillHub.header.browserNotice")}
        </p>
      )}

      {error && (
        <div className="settings-alert settings-alert-error">
          <span>{error}</span>
          <button className="button-secondary button-small" onClick={() => setError(null)}>
            {t("settings.extensions.skillHub.actions.dismiss")}
          </button>
        </div>
      )}

      {installing && installProgress && (
        <div className="settings-card" role="status" aria-live="polite">
          <div className="settings-section-header">
            <strong>{installProgress.message}</strong>
            <span>{installProgress.progress}%</span>
          </div>
          <progress max={100} value={Math.max(0, Math.min(100, installProgress.progress))} />
        </div>
      )}

      <div className="settings-tabs">
        <button
          className={`settings-tab ${activeTab === "installed" ? "active" : ""}`}
          onClick={() => setActiveTab("installed")}
        >
          {t("settings.extensions.skillHub.tabs.installed")}
        </button>
        <button
          className={`settings-tab ${activeTab === "browse" ? "active" : ""}`}
          onClick={() => setActiveTab("browse")}
        >
          {t("settings.extensions.skillHub.tabs.registry")}
        </button>
        <button
          className={`settings-tab ${activeTab === "clawhub" ? "active" : ""}`}
          onClick={() => setActiveTab("clawhub")}
        >
          ClawHub
        </button>
        <button
          className={`settings-tab ${activeTab === "status" ? "active" : ""}`}
          onClick={() => setActiveTab("status")}
        >
          {t("settings.extensions.skillHub.tabs.status")}
        </button>
      </div>

      <div className="skillhub-tab-content">
        {activeTab === "browse" && renderBrowseTab()}
        {activeTab === "clawhub" && renderClawHubTab()}
        {activeTab === "installed" && renderInstalledTab()}
        {activeTab === "status" && renderStatusTab()}
      </div>
    </div>
  );
}
