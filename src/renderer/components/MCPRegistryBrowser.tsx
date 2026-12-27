import { ModalDialog } from "./ModalDialog";
import { useState, useEffect, useMemo, useRef } from "react";
import { invokeMcpApi } from "../host/browser-mcp-bridge";
import { MCPLaunchPlanReview } from "./MCPLaunchPlanReview";
import type { CatalogStringKey, Translator } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import { mcpRegistryInstallFailedNotice, mcpRegistryPrepareFailedNotice } from "./mcp-notices";

// Types (matching electron mcp types)
type MCPInstallMethod = "npm" | "pip" | "binary" | "docker" | "manual";
type MCPTransportType = "stdio" | "sse" | "websocket" | "streamable-http";

interface MCPRegistryEntry {
  id: string;
  name: string;
  description: string;
  version: string;
  author: string;
  homepage?: string;
  repository?: string;
  license?: string;
  installMethod: MCPInstallMethod;
  installCommand?: string;
  packageName?: string;
  transport: MCPTransportType;
  defaultCommand?: string;
  defaultUrl?: string;
  defaultArgs?: string[];
  defaultEnv?: Record<string, string>;
  tools: Array<{ name: string; description: string }>;
  tags: string[];
  category?: string;
  verified: boolean;
  featured?: boolean;
  downloads?: number;
}

interface MCPInstallPreview {
  approvalToken: string;
  expiresAt: number;
  plan: {
    entryId: string;
    name: string;
    publisher?: string;
    transport: MCPTransportType;
    command?: string;
    args: string[];
    envKeys: string[];
    url?: string;
  };
}

interface MCPRegistryBrowserProps {
  onInstall?: (serverId: string) => void;
  installedServerIds?: string[];
  installDisabled?: boolean;
  initialServerId?: string;
  initialServerName?: string;
}

interface RegistryResults {
  servers: MCPRegistryEntry[];
  failed?: true;
}

interface RegistrySearch {
  query: string;
  tag: string | null;
}

/**
 * Catalog keys for the MCP registry's known categories. The identifiers stay the source of
 * truth for filtering; only the rendered label is localized. Unknown categories fall back
 * to their literal identifier instead of throwing an unknown-catalog-key error.
 */
const REGISTRY_CATEGORY_LABEL_KEYS: Record<string, CatalogStringKey> = {
  communication: "settings.mcp.registryBrowser.categories.communication",
  creative: "settings.mcp.registryBrowser.categories.creative",
  crm: "settings.mcp.registryBrowser.categories.crm",
  database: "settings.mcp.registryBrowser.categories.database",
  devtools: "settings.mcp.registryBrowser.categories.devtools",
  enterprise: "settings.mcp.registryBrowser.categories.enterprise",
  finance: "settings.mcp.registryBrowser.categories.finance",
  legal: "settings.mcp.registryBrowser.categories.legal",
  productivity: "settings.mcp.registryBrowser.categories.productivity",
  reasoning: "settings.mcp.registryBrowser.categories.reasoning",
  testing: "settings.mcp.registryBrowser.categories.testing",
};

function registryCategoryLabel(t: Translator, category: string): string {
  return Object.hasOwn(REGISTRY_CATEGORY_LABEL_KEYS, category)
    ? t(REGISTRY_CATEGORY_LABEL_KEYS[category])
    : category;
}

export function MCPRegistryBrowser({
  onInstall,
  installedServerIds = [],
  installDisabled = false,
  initialServerId,
  initialServerName,
}: MCPRegistryBrowserProps) {
  const { language, t } = useTranslation();
  const [registry, setRegistry] = useState<RegistryResults | null>(null);
  const [searchResult, setSearchResult] = useState<
    (RegistryResults & { request: RegistrySearch }) | null
  >(null);
  const [revision, setRevision] = useState(0);
  const [searchQuery, setSearchQuery] = useState(initialServerName || "");
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [pendingInstall, setPendingInstall] = useState<{
    entry: MCPRegistryEntry;
    preview: MCPInstallPreview;
  } | null>(null);
  const [viewingDetails, setViewingDetails] = useState<MCPRegistryEntry | null>(null);
  const focusedServerId = useRef<string | null>(null);

  const query = searchQuery.trim();
  const request = useMemo(
    () => (query || selectedTag ? { query, tag: selectedTag, revision } : null),
    [query, selectedTag, revision],
  );
  const results = request ? (searchResult?.request === request ? searchResult : null) : registry;
  const servers = (results?.servers ?? []).filter(
    (server) =>
      (!selectedCategory || server.category === selectedCategory) &&
      (!verifiedOnly || server.verified),
  );
  const categories = Array.from(
    new Set(registry?.servers.flatMap((server) => (server.category ? [server.category] : []))),
  ).sort();

  useEffect(() => {
    let cancelled = false;
    void invokeMcpApi<{ servers: MCPRegistryEntry[] }>("fetchMCPRegistry").then(
      (data) => {
        if (!cancelled) setRegistry({ servers: data.servers ?? [] });
      },
      () => {
        if (!cancelled) setRegistry({ servers: [], failed: true });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [revision]);

  useEffect(() => {
    if (!request) return;
    let cancelled = false;
    void invokeMcpApi<MCPRegistryEntry[]>(
      "searchMCPRegistry",
      request.query,
      request.tag ? [request.tag] : [],
    ).then(
      (matches) => {
        if (!cancelled) setSearchResult({ request, servers: matches });
      },
      () => {
        if (!cancelled) setSearchResult({ request, servers: [], failed: true });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [request]);

  useEffect(() => {
    if (!initialServerId || focusedServerId.current === initialServerId) return;
    const selected =
      registry?.servers.find((server) => server.id === initialServerId) ??
      results?.servers.find((server) => server.id === initialServerId);
    if (!selected) return;
    focusedServerId.current = initialServerId;
    setViewingDetails(selected);
  }, [initialServerId, registry, results]);

  const handleInstall = async (entry: MCPRegistryEntry) => {
    if (installDisabled) return;

    try {
      setInstallingId(entry.id);
      if (window.coworkBrowserHost === true) {
        const preview = await invokeMcpApi<MCPInstallPreview>("previewMCPServerInstall", entry.id);
        setPendingInstall({ entry, preview });
        return;
      }
      await invokeMcpApi("installMCPServer", entry.id);
      onInstall?.(entry.id);
      setRevision((current) => current + 1);
    } catch (error) {
      // Resolved in the language current when the request fails (it can change while awaiting).
      alert(mcpRegistryPrepareFailedNotice(error, entry.name));
    } finally {
      setInstallingId(null);
    }
  };

  const confirmInstall = async () => {
    if (!pendingInstall || installDisabled) return;
    const { entry, preview } = pendingInstall;
    try {
      setInstallingId(entry.id);
      await invokeMcpApi("installMCPServer", entry.id, preview.approvalToken);
      setPendingInstall(null);
      onInstall?.(entry.id);
      setRevision((current) => current + 1);
    } catch (error) {
      setPendingInstall(null);
      alert(mcpRegistryInstallFailedNotice(error, entry.name));
    } finally {
      setInstallingId(null);
    }
  };

  const isInstalled = (entry: MCPRegistryEntry): boolean => {
    // Check both id and name (case-insensitive) since installed servers use name
    return installedServerIds.some(
      (installedName) =>
        installedName.toLowerCase() === entry.id.toLowerCase() ||
        installedName.toLowerCase() === entry.name.toLowerCase(),
    );
  };

  const normalizeAuthor = (author?: string): string => {
    const trimmed = typeof author === "string" ? author.trim() : "";
    if (!trimmed) return t("settings.mcp.registryBrowser.authorUnknown");
    return /^cowork-oss$/i.test(trimmed) ? "CoWork OS" : trimmed;
  };

  return (
    <div className="mcp-registry-browser" lang={language}>
      {/* Search and filters */}
      <div className="registry-filters">
        <div className="registry-search">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <circle cx="11" cy="11" r="8" />
            <path d="M21 21l-4.35-4.35" />
          </svg>
          <input
            type="search"
            aria-label={t("settings.mcp.registryBrowser.searchAria")}
            placeholder={t("settings.mcp.registryBrowser.searchPlaceholder")}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        <div className="registry-filter-row">
          <select
            className="registry-category-select"
            aria-label={t("settings.mcp.registryBrowser.categoryAria")}
            value={selectedCategory || ""}
            onChange={(e) => setSelectedCategory(e.target.value || null)}
          >
            <option value="">{t("settings.mcp.registryBrowser.allCategories")}</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {registryCategoryLabel(t, cat)}
              </option>
            ))}
          </select>

          <label className="registry-verified-checkbox">
            <input
              type="checkbox"
              checked={verifiedOnly}
              onChange={(e) => setVerifiedOnly(e.target.checked)}
            />
            <span>{t("settings.mcp.registryBrowser.verifiedOnly")}</span>
          </label>
          {selectedTag && (
            <button
              type="button"
              className="registry-tag"
              aria-label={t("settings.mcp.registryBrowser.clearTagFilter", { tag: selectedTag })}
              onClick={() => setSelectedTag(null)}
            >
              {selectedTag} <span aria-hidden="true">×</span>
            </button>
          )}
        </div>
      </div>

      {/* Server list */}
      {!results ? (
        <div className="registry-loading" role="status">
          {request
            ? t("settings.mcp.registryBrowser.searching")
            : t("settings.mcp.registryBrowser.loading")}
        </div>
      ) : results.failed ? (
        <div className="registry-empty">
          <p role="alert">
            {request
              ? t("settings.mcp.registryBrowser.searchFailed")
              : t("settings.mcp.registryBrowser.loadFailed")}
          </p>
          <button
            type="button"
            className="button-secondary"
            onClick={() => {
              if (!request) setRegistry(null);
              setRevision((current) => current + 1);
            }}
          >
            {t("settings.mcp.registryBrowser.tryAgain")}
          </button>
        </div>
      ) : servers.length === 0 ? (
        <div className="registry-empty">
          <p>{t("settings.mcp.registryBrowser.noMatches")}</p>
          <button
            className="button-secondary"
            onClick={() => {
              setSearchQuery("");
              setSelectedCategory(null);
              setSelectedTag(null);
              setVerifiedOnly(false);
            }}
          >
            {t("settings.mcp.registryBrowser.clearFilters")}
          </button>
        </div>
      ) : (
        <div className="registry-server-list">
          {servers.map((entry) => (
            <div key={entry.id} className="registry-server-card">
              <div className="registry-server-header">
                <div className="registry-server-title">
                  <span className="registry-server-name">{entry.name}</span>
                  {entry.verified && (
                    <span
                      className="registry-verified-badge"
                      title={t("settings.mcp.registryBrowser.verifiedTitle")}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                        <path d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                    </span>
                  )}
                  {entry.featured && (
                    <span className="registry-featured-badge">
                      {t("settings.mcp.registryBrowser.featured")}
                    </span>
                  )}
                </div>
                <span className="registry-server-version">v{entry.version}</span>
              </div>

              <p className="registry-server-description">{entry.description}</p>

              <div className="registry-server-meta">
                <span className="registry-author">
                  {t("settings.mcp.registryBrowser.byAuthor", {
                    author: normalizeAuthor(entry.author),
                  })}
                </span>
                {/* Hosted servers list their tools only after sign-in. */}
                {entry.tools.length > 0 && (
                  <span className="registry-tools-count">
                    {entry.tools.length === 1
                      ? t("settings.mcp.registryBrowser.toolOne", { count: entry.tools.length })
                      : t("settings.mcp.registryBrowser.toolsMany", { count: entry.tools.length })}
                  </span>
                )}
                {entry.category && (
                  <span className="registry-category">
                    {registryCategoryLabel(t, entry.category)}
                  </span>
                )}
              </div>

              <div className="registry-server-tags">
                {entry.tags.slice(0, 5).map((tag) => (
                  <button
                    type="button"
                    key={tag}
                    className="registry-tag"
                    aria-pressed={selectedTag === tag}
                    onClick={() => setSelectedTag(tag === selectedTag ? null : tag)}
                  >
                    {tag}
                  </button>
                ))}
              </div>

              <div className="registry-server-actions">
                {isInstalled(entry) ? (
                  <span className="registry-installed-badge">
                    {t("settings.mcp.registryBrowser.installed")}
                  </span>
                ) : (
                  <button
                    className="button-primary"
                    onClick={() => handleInstall(entry)}
                    disabled={installDisabled || installingId === entry.id}
                  >
                    {installingId === entry.id
                      ? t("settings.mcp.registryBrowser.installing")
                      : t("settings.mcp.registryBrowser.install")}
                  </button>
                )}
                <button className="button-secondary" onClick={() => setViewingDetails(entry)}>
                  {t("settings.mcp.registryBrowser.details")}
                </button>
                {entry.homepage && (
                  <a
                    href={entry.homepage}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="registry-link"
                    aria-label={t("settings.mcp.registryBrowser.openHomepage", {
                      name: entry.name,
                    })}
                    onClick={(e) => {
                      e.preventDefault();
                      window.electronAPI.openExternal(entry.homepage!);
                    }}
                  >
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                      <polyline points="15 3 21 3 21 9" />
                      <line x1="10" y1="14" x2="21" y2="3" />
                    </svg>
                  </a>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Details modal */}
      {viewingDetails && (
        <div className="mcp-modal-overlay" onClick={() => setViewingDetails(null)}>
          <ModalDialog
            onClose={() => setViewingDetails(null)}
            aria-label={t("settings.mcp.registryBrowser.detailsAria")}
            className="mcp-modal registry-details-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mcp-modal-header">
              <div className="registry-details-title">
                <h3>{viewingDetails.name}</h3>
                {viewingDetails.verified && (
                  <span className="registry-verified-badge">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    {t("settings.mcp.registryBrowser.verified")}
                  </span>
                )}
              </div>
              <button
                type="button"
                className="mcp-modal-close"
                aria-label={t("settings.mcp.registryBrowser.closeDetails")}
                onClick={() => setViewingDetails(null)}
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M18 6L6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
            <div className="mcp-modal-content">
              <div className="registry-details-section">
                <p className="registry-details-description">{viewingDetails.description}</p>

                <div className="registry-details-info">
                  <div className="registry-detail-row">
                    <span className="registry-detail-label">
                      {t("settings.mcp.registryBrowser.versionLabel")}
                    </span>
                    <span className="registry-detail-value">{viewingDetails.version}</span>
                  </div>
                  <div className="registry-detail-row">
                    <span className="registry-detail-label">
                      {t("settings.mcp.registryBrowser.authorLabel")}
                    </span>
                    <span className="registry-detail-value">
                      {normalizeAuthor(viewingDetails.author)}
                    </span>
                  </div>
                  <div className="registry-detail-row">
                    <span className="registry-detail-label">
                      {t("settings.mcp.registryBrowser.licenseLabel")}
                    </span>
                    <span className="registry-detail-value">
                      {viewingDetails.license ||
                        t("settings.mcp.registryBrowser.licenseNotSpecified")}
                    </span>
                  </div>
                  <div className="registry-detail-row">
                    <span className="registry-detail-label">
                      {t("settings.mcp.registryBrowser.transportLabel")}
                    </span>
                    <span className="registry-detail-value">{viewingDetails.transport}</span>
                  </div>
                  <div className="registry-detail-row">
                    <span className="registry-detail-label">
                      {t("settings.mcp.registryBrowser.installMethodLabel")}
                    </span>
                    <span className="registry-detail-value">{viewingDetails.installMethod}</span>
                  </div>
                </div>

                {viewingDetails.defaultCommand && (
                  <div className="registry-details-command">
                    <span className="registry-detail-label">
                      {t("settings.mcp.registryBrowser.commandLabel")}
                    </span>
                    <code>
                      {viewingDetails.defaultCommand} {viewingDetails.defaultArgs?.join(" ")}
                    </code>
                  </div>
                )}

                {viewingDetails.defaultEnv && Object.keys(viewingDetails.defaultEnv).length > 0 && (
                  <div className="registry-details-env">
                    <span className="registry-detail-label">
                      {t("settings.mcp.registryBrowser.requiredEnvLabel")}
                    </span>
                    <ul>
                      {Object.entries(viewingDetails.defaultEnv).map(([key, value]) => (
                        <li key={key}>
                          <code>{key}</code>
                          {value && (
                            <span> {t("settings.mcp.registryBrowser.envDefault", { value })}</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {viewingDetails.tools.length > 0 && (
                <div className="registry-details-section">
                  <h4>
                    {t("settings.mcp.registryBrowser.availableTools", {
                      count: viewingDetails.tools.length,
                    })}
                  </h4>
                  <div className="registry-tools-list">
                    {viewingDetails.tools.map((tool) => (
                      <div key={tool.name} className="registry-tool-item">
                        <span className="registry-tool-name">{tool.name}</span>
                        <span className="registry-tool-desc">{tool.description}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="registry-details-section">
                <div className="registry-server-tags">
                  {viewingDetails.tags.map((tag) => (
                    <span key={tag} className="registry-tag">
                      {tag}
                    </span>
                  ))}
                </div>
              </div>

              <div className="registry-details-actions">
                {isInstalled(viewingDetails) ? (
                  <span className="registry-installed-badge">
                    {t("settings.mcp.registryBrowser.alreadyInstalled")}
                  </span>
                ) : (
                  <button
                    className="button-primary"
                    onClick={() => {
                      handleInstall(viewingDetails);
                      setViewingDetails(null);
                    }}
                    disabled={installDisabled || installingId === viewingDetails.id}
                  >
                    {installingId === viewingDetails.id
                      ? t("settings.mcp.registryBrowser.installing")
                      : t("settings.mcp.registryBrowser.installServer")}
                  </button>
                )}
                {viewingDetails.repository && (
                  <button
                    className="button-secondary"
                    onClick={() => window.electronAPI.openExternal(viewingDetails.repository!)}
                  >
                    {t("settings.mcp.registryBrowser.viewSource")}
                  </button>
                )}
              </div>
            </div>
          </ModalDialog>
        </div>
      )}

      {pendingInstall && (
        <MCPLaunchPlanReview
          plan={pendingInstall.preview.plan}
          expiresAt={pendingInstall.preview.expiresAt}
          action="install"
          busy={installingId === pendingInstall.entry.id}
          disabled={installDisabled}
          onApprove={confirmInstall}
          onCancel={() => setPendingInstall(null)}
        />
      )}
    </div>
  );
}
