import { useState, useEffect } from "react";
import { SearchProviderType, SearchConfigStatus, type SearchType } from "../../shared/types";
import { SEARCH_SETTINGS_CHANGED } from "../hooks/useRetiredSearchSwitch";
import { useTranslation } from "../i18n/useTranslation";
import {
  resolvePrimarySearchProvider,
  supportsSearchFallback,
} from "../utils/search-provider-selection";

interface SearchSettingsProps {
  onStatusChange?: (configured: boolean) => void;
}

export function SearchSettings({ onStatusChange }: SearchSettingsProps) {
  const { t, language } = useTranslation();
  const providerDescriptions: Partial<Record<SearchProviderType, string>> = {
    tavily: t("settings.search.providerTavilyDescription"),
    exa: t("settings.search.providerExaDescription"),
    brave: t("settings.search.providerBraveDescription"),
    serpapi: t("settings.search.providerSerpapiDescription"),
    searxng: t("settings.search.providerSearxngDescription"),
    keenable: t("settings.search.providerKeenableDescription"),
    duckduckgo: t("settings.search.providerDuckduckgoDescription"),
  };
  const searchTypeLabels: Record<SearchType, string> = {
    web: t("settings.search.searchTypeWeb"),
    news: t("settings.search.searchTypeNews"),
    images: t("settings.search.searchTypeImages"),
  };
  const formatSearchTypes = (types: SearchType[]) =>
    types.map((type) => searchTypeLabels[type] ?? type).join(", ");
  const [configStatus, setConfigStatus] = useState<SearchConfigStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingProvider, setTestingProvider] = useState<SearchProviderType | null>(null);
  const [testResult, setTestResult] = useState<{
    provider: SearchProviderType;
    success: boolean;
    error?: string;
  } | null>(null);

  // Form state
  const [primaryProvider, setPrimaryProvider] = useState<SearchProviderType | null>(null);
  const [fallbackProvider, setFallbackProvider] = useState<SearchProviderType | null>(null);

  // API Key form state
  const [tavilyApiKey, setTavilyApiKey] = useState("");
  const [exaApiKey, setExaApiKey] = useState("");
  const [braveApiKey, setBraveApiKey] = useState("");
  const [serpapiApiKey, setSerpapiApiKey] = useState("");
  const [searxngBaseUrl, setSearxngBaseUrl] = useState("");
  const [searxngAllowPrivate, setSearxngAllowPrivate] = useState(false);
  const [keenableEnabled, setKeenableEnabled] = useState(false);
  const [keenableApiKey, setKeenableApiKey] = useState("");

  // Track which provider is active in the tab view
  const [activeProvider, setActiveProvider] = useState<SearchProviderType | null>(null);

  useEffect(() => {
    loadConfig();
  }, []);

  const loadConfig = async () => {
    try {
      setLoading(true);
      const status = await window.electronAPI.getSearchConfigStatus();
      setConfigStatus(status);
      setPrimaryProvider(status.primaryProvider);
      setFallbackProvider(status.fallbackProvider);
      setSearxngBaseUrl(status.searxng.baseUrl || "");
      setSearxngAllowPrivate(status.searxng.allowPrivate);
      setKeenableEnabled(status.keenable?.enabled === true);
      const providers = status.providers;
      setActiveProvider((prev) => {
        if (prev && providers.some((provider) => provider.type === prev)) {
          return prev;
        }
        return (
          providers.find((provider) => provider.type === status.primaryProvider)?.type ??
          providers[0]?.type ??
          null
        );
      });
      onStatusChange?.(status.isConfigured);
    } catch (error) {
      console.error("Failed to load search config:", error);
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    try {
      setSaving(true);
      setTestResult(null);
      await window.electronAPI.saveSearchSettings({
        primaryProvider,
        fallbackProvider,
        tavily: tavilyApiKey ? { apiKey: tavilyApiKey } : undefined,
        exa: exaApiKey ? { apiKey: exaApiKey } : undefined,
        brave: braveApiKey ? { apiKey: braveApiKey } : undefined,
        serpapi: serpapiApiKey ? { apiKey: serpapiApiKey } : undefined,
        searxng: {
          baseUrl: searxngBaseUrl.trim() || undefined,
          allowPrivate: searxngAllowPrivate,
        },
        keenable: {
          enabled: keenableEnabled,
          apiKey: keenableApiKey.trim() || undefined,
        },
      });
      // Clear the input fields after saving
      setTavilyApiKey("");
      setExaApiKey("");
      setBraveApiKey("");
      setSerpapiApiKey("");
      setKeenableApiKey("");
      await loadConfig();
      window.dispatchEvent(new Event(SEARCH_SETTINGS_CHANGED));
    } catch (error: Any) {
      console.error("Failed to save search settings:", error);
    } finally {
      setSaving(false);
    }
  };

  const handleTestProvider = async (providerType: SearchProviderType) => {
    try {
      setTestingProvider(providerType);
      setTestResult(null);
      const result = await window.electronAPI.testSearchProvider(providerType);
      setTestResult({ provider: providerType, ...result });
    } catch (error: Any) {
      setTestResult({ provider: providerType, success: false, error: error.message });
    } finally {
      setTestingProvider(null);
    }
  };

  const allProviders = configStatus?.providers || [];
  const configuredProviders = allProviders.filter((provider) => provider.configured);
  const selectedPrimary =
    resolvePrimarySearchProvider(configuredProviders, primaryProvider)?.type ?? null;
  const fallbackOptions = configuredProviders.filter(
    (provider) => provider.type !== selectedPrimary && provider.type !== "duckduckgo",
  );
  const activeProviderConfig = allProviders.find((p) => p.type === activeProvider) || null;

  if (loading) {
    return (
      <div className="settings-loading" lang={language}>
        {t("settings.search.loading")}
      </div>
    );
  }

  return (
    <div className="search-settings" lang={language}>
      <div className="settings-section">
        <h3>{t("settings.search.heading")}</h3>
        <p className="settings-description">{t("settings.search.description")}</p>

        <div className="llm-provider-tabs">
          {allProviders.map((provider) => (
            <button
              key={provider.type}
              className={`llm-provider-tab ${activeProvider === provider.type ? "active" : ""}`}
              onClick={() => {
                setActiveProvider(provider.type);
                setTestResult(null);
              }}
            >
              <span className="llm-provider-tab-label">{provider.name}</span>
              {provider.configured && <span className="llm-provider-tab-status" />}
            </button>
          ))}
        </div>

        {activeProviderConfig ? (
          <div className="settings-card provider-config-panel">
            <div className="provider-config-form">
              <p
                className="provider-description"
                lang={providerDescriptions[activeProviderConfig.type] ? language : "en"}
              >
                {providerDescriptions[activeProviderConfig.type] ??
                  activeProviderConfig.description}
              </p>
              <p className="provider-types">
                {t("settings.search.supports")}{" "}
                {formatSearchTypes(activeProviderConfig.supportedTypes)}
              </p>

              {activeProviderConfig.type === "tavily" && (
                <div className="settings-field">
                  <label>{t("settings.search.tavilyApiKeyLabel")}</label>
                  <input
                    type="password"
                    className="settings-input"
                    placeholder={activeProviderConfig.configured ? "••••••••••••••••" : "tvly-..."}
                    value={tavilyApiKey}
                    onChange={(e) => setTavilyApiKey(e.target.value)}
                  />
                  <p className="settings-hint">
                    {t("settings.search.getApiKeyLead")}{" "}
                    <a href="https://tavily.com/" target="_blank" rel="noopener noreferrer">
                      tavily.com
                    </a>
                  </p>
                </div>
              )}

              {activeProviderConfig.type === "exa" && (
                <div className="settings-field">
                  <label>{t("settings.search.exaApiKeyLabel")}</label>
                  <input
                    type="password"
                    className="settings-input"
                    placeholder={activeProviderConfig.configured ? "••••••••••••••••" : "exa_..."}
                    value={exaApiKey}
                    onChange={(e) => setExaApiKey(e.target.value)}
                  />
                  <p className="settings-hint">
                    {t("settings.search.getApiKeyLead")}{" "}
                    <a href="https://exa.ai/" target="_blank" rel="noopener noreferrer">
                      exa.ai
                    </a>
                  </p>
                </div>
              )}

              {activeProviderConfig.type === "brave" && (
                <div className="settings-field">
                  <label>{t("settings.search.braveApiKeyLabel")}</label>
                  <input
                    type="password"
                    className="settings-input"
                    placeholder={activeProviderConfig.configured ? "••••••••••••••••" : "BSA..."}
                    value={braveApiKey}
                    onChange={(e) => setBraveApiKey(e.target.value)}
                  />
                  <p className="settings-hint">
                    {t("settings.search.getApiKeyLead")}{" "}
                    <a
                      href="https://brave.com/search/api/"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      brave.com/search/api
                    </a>
                  </p>
                </div>
              )}

              {activeProviderConfig.type === "serpapi" && (
                <div className="settings-field">
                  <label>{t("settings.search.serpapiApiKeyLabel")}</label>
                  <input
                    type="password"
                    className="settings-input"
                    placeholder={
                      activeProviderConfig.configured
                        ? "••••••••••••••••"
                        : t("settings.search.enterApiKeyPlaceholder")
                    }
                    value={serpapiApiKey}
                    onChange={(e) => setSerpapiApiKey(e.target.value)}
                  />
                  <p className="settings-hint">
                    {t("settings.search.getApiKeyLead")}{" "}
                    <a href="https://serpapi.com/" target="_blank" rel="noopener noreferrer">
                      serpapi.com
                    </a>
                  </p>
                </div>
              )}

              {activeProviderConfig.type === "searxng" && (
                <>
                  <div className="settings-field">
                    <label>{t("settings.search.searxngInstanceUrl")}</label>
                    <input
                      type="url"
                      className="settings-input"
                      placeholder={
                        activeProviderConfig.configured
                          ? t("settings.search.configuredSearxngUrlPlaceholder")
                          : "https://search.example.com"
                      }
                      value={searxngBaseUrl}
                      onChange={(e) => setSearxngBaseUrl(e.target.value)}
                    />
                    <p className="settings-hint">
                      {t("settings.search.searxngHintLead")} <code>search.formats</code>
                      {t("settings.search.searxngHintRemainder")}{" "}
                      <a
                        href="https://docs.searxng.org/dev/search_api.html"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {t("settings.search.searxngGuideLink")}
                      </a>
                    </p>
                  </div>
                  <label className="settings-checkbox">
                    <input
                      type="checkbox"
                      checked={searxngAllowPrivate}
                      onChange={(e) => setSearxngAllowPrivate(e.target.checked)}
                    />
                    <span>{t("settings.search.searxngAllowPrivate")}</span>
                  </label>
                </>
              )}

              {activeProviderConfig.type === "keenable" && (
                <>
                  <label className="settings-checkbox">
                    <input
                      type="checkbox"
                      checked={keenableEnabled}
                      onChange={(e) => setKeenableEnabled(e.target.checked)}
                    />
                    <span>{t("settings.search.useKeenable")}</span>
                  </label>
                  <div className="settings-field">
                    <label>{t("settings.search.keenableApiKeyLabel")}</label>
                    <input
                      type="password"
                      className="settings-input"
                      placeholder={
                        configStatus?.keenable?.hasApiKey ? "••••••••••••••••" : "keen_..."
                      }
                      value={keenableApiKey}
                      onChange={(e) => setKeenableApiKey(e.target.value)}
                    />
                    <p className="settings-hint">
                      {t("settings.search.keenableHint")}{" "}
                      <a
                        href="https://docs.keenable.ai/api-keys"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {t("settings.search.keenableKeyLink")}
                      </a>
                    </p>
                  </div>
                </>
              )}

              {activeProviderConfig.type === "duckduckgo" && (
                <div className="ddg-free-badge" style={{ margin: "8px 0" }}>
                  <span
                    style={{
                      display: "inline-block",
                      padding: "2px 8px",
                      borderRadius: "4px",
                      background: "var(--color-success, #22c55e)",
                      color: "#fff",
                      fontSize: "12px",
                      fontWeight: 600,
                    }}
                  >
                    {t("settings.search.builtInFree")}
                  </span>
                  <p className="settings-hint" style={{ marginTop: "6px" }}>
                    {t("settings.search.duckduckgoHint")}
                  </p>
                </div>
              )}

              {activeProviderConfig.configured && (
                <button
                  className="button-small button-secondary"
                  onClick={() => handleTestProvider(activeProviderConfig.type)}
                  disabled={testingProvider === activeProviderConfig.type}
                >
                  {testingProvider === activeProviderConfig.type
                    ? t("settings.common.testing")
                    : t("settings.common.testConnection")}
                </button>
              )}

              {testResult?.provider === activeProviderConfig.type && (
                <div
                  className={`test-result-inline ${testResult.success ? "success" : "error"}`}
                  lang={testResult.success ? language : "en"}
                >
                  {testResult.success
                    ? t("settings.search.connectionSuccessful")
                    : `✗ ${testResult.error}`}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="settings-empty">{t("settings.search.selectProvider")}</div>
        )}
      </div>

      {configuredProviders.length > 1 && (
        <>
          <div className="settings-section">
            <h3>{t("settings.search.primaryHeading")}</h3>
            <p className="settings-description">{t("settings.search.primaryDescription")}</p>

            <div className="provider-options">
              {configuredProviders.map((provider) => (
                <label
                  key={provider.type}
                  className={`provider-option ${selectedPrimary === provider.type ? "selected" : ""}`}
                >
                  <input
                    type="radio"
                    name="primaryProvider"
                    checked={selectedPrimary === provider.type}
                    onChange={() => {
                      setPrimaryProvider(provider.type);
                      if (
                        !supportsSearchFallback(provider.type) ||
                        fallbackProvider === provider.type
                      ) {
                        setFallbackProvider(null);
                      }
                    }}
                  />
                  <div className="provider-option-content">
                    <span className="provider-name">{provider.name}</span>
                    <span className="provider-types">
                      {t("settings.search.supports")} {formatSearchTypes(provider.supportedTypes)}
                    </span>
                  </div>
                </label>
              ))}
            </div>
          </div>

          {fallbackOptions.length > 0 && supportsSearchFallback(selectedPrimary) && (
            <div className="settings-section">
              <h3>{t("settings.search.fallbackHeading")}</h3>
              <p className="settings-description">{t("settings.search.fallbackDescription")}</p>

              <div className="provider-options">
                <label className={`provider-option ${fallbackProvider === null ? "selected" : ""}`}>
                  <input
                    type="radio"
                    name="fallbackProvider"
                    checked={fallbackProvider === null}
                    onChange={() => setFallbackProvider(null)}
                  />
                  <div className="provider-option-content">
                    <span className="provider-name">{t("settings.common.none")}</span>
                    <span className="provider-description">
                      {t("settings.search.strictNoFallback")}
                    </span>
                  </div>
                </label>

                {fallbackOptions.map((provider) => (
                  <label
                    key={provider.type}
                    className={`provider-option ${fallbackProvider === provider.type ? "selected" : ""}`}
                  >
                    <input
                      type="radio"
                      name="fallbackProvider"
                      checked={fallbackProvider === provider.type}
                      onChange={() => setFallbackProvider(provider.type)}
                    />
                    <div className="provider-option-content">
                      <span className="provider-name">{provider.name}</span>
                      <span className="provider-types">
                        {t("settings.search.supports")} {formatSearchTypes(provider.supportedTypes)}
                      </span>
                    </div>
                  </label>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      <div className="settings-actions">
        <button className="button-primary" onClick={handleSave} disabled={saving}>
          {saving ? t("settings.common.saving") : t("settings.common.saveSettings")}
        </button>
      </div>
    </div>
  );
}
