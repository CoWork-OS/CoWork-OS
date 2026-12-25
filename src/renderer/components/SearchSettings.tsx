import { useState, useEffect } from "react";
import { SearchProviderType, SearchConfigStatus } from "../../shared/types";
import { WEBROUTER_SEARCH_SERVICES, WEBROUTER_VERSION } from "../../shared/webrouter-services";
import { SEARCH_SETTINGS_CHANGED } from "../hooks/useRetiredSearchSwitch";
import {
  resolvePrimarySearchProvider,
  supportsSearchFallback,
} from "../utils/search-provider-selection";

interface SearchSettingsProps {
  onStatusChange?: (configured: boolean) => void;
}

export function SearchSettings({ onStatusChange }: SearchSettingsProps) {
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
  const [webrouterEnabled, setWebrouterEnabled] = useState(false);
  const [webrouterSetup, setWebrouterSetup] = useState<{
    running: boolean;
    success?: boolean;
    error?: string;
  } | null>(null);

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
      setWebrouterEnabled(
        status.webrouter?.enabled === true && status.webrouter.consentCurrent === true,
      );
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

  // Fetches WebRouter's pinned packages once, so searches can run offline.
  const handleSetupWebRouter = async () => {
    setWebrouterSetup({ running: true });
    try {
      const result = await window.electronAPI.setupWebRouter();
      setWebrouterSetup({ running: false, ...result });
    } catch (error: Any) {
      setWebrouterSetup({ running: false, success: false, error: error.message });
    }
  };

  const handleSave = async () => {
    const turningOnWebRouter =
      webrouterEnabled &&
      !(configStatus?.webrouter?.enabled === true && configStatus.webrouter.consentCurrent);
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
        webrouter: webrouterEnabled
          ? {
              enabled: true,
              acceptedServices: WEBROUTER_SEARCH_SERVICES.map((service) => service.id),
            }
          : { enabled: false },
      });
      // Clear the input fields after saving
      setTavilyApiKey("");
      setExaApiKey("");
      setBraveApiKey("");
      setSerpapiApiKey("");
      setKeenableApiKey("");
      await loadConfig();
      window.dispatchEvent(new Event(SEARCH_SETTINGS_CHANGED));
      if (turningOnWebRouter) await handleSetupWebRouter();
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
    return <div className="settings-loading">Loading search settings...</div>;
  }

  return (
    <div className="search-settings">
      <div className="settings-section">
        <h3>Configure Search Providers</h3>
        <p className="settings-description">
          Configure API-backed or self-hosted web search. You can add multiple providers and set a
          primary and fallback.
        </p>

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
              <p className="provider-description">{activeProviderConfig.description}</p>
              <p className="provider-types">
                Supports: {activeProviderConfig.supportedTypes.join(", ")}
              </p>

              {activeProviderConfig.type === "tavily" && (
                <div className="settings-field">
                  <label>Tavily API Key</label>
                  <input
                    type="password"
                    className="settings-input"
                    placeholder={activeProviderConfig.configured ? "••••••••••••••••" : "tvly-..."}
                    value={tavilyApiKey}
                    onChange={(e) => setTavilyApiKey(e.target.value)}
                  />
                  <p className="settings-hint">
                    Get your API key from{" "}
                    <a href="https://tavily.com/" target="_blank" rel="noopener noreferrer">
                      tavily.com
                    </a>
                  </p>
                </div>
              )}

              {activeProviderConfig.type === "exa" && (
                <div className="settings-field">
                  <label>Exa API Key</label>
                  <input
                    type="password"
                    className="settings-input"
                    placeholder={activeProviderConfig.configured ? "••••••••••••••••" : "exa_..."}
                    value={exaApiKey}
                    onChange={(e) => setExaApiKey(e.target.value)}
                  />
                  <p className="settings-hint">
                    Get your API key from{" "}
                    <a href="https://exa.ai/" target="_blank" rel="noopener noreferrer">
                      exa.ai
                    </a>
                  </p>
                </div>
              )}

              {activeProviderConfig.type === "brave" && (
                <div className="settings-field">
                  <label>Brave Search API Key</label>
                  <input
                    type="password"
                    className="settings-input"
                    placeholder={activeProviderConfig.configured ? "••••••••••••••••" : "BSA..."}
                    value={braveApiKey}
                    onChange={(e) => setBraveApiKey(e.target.value)}
                  />
                  <p className="settings-hint">
                    Get your API key from{" "}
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
                  <label>SerpAPI Key</label>
                  <input
                    type="password"
                    className="settings-input"
                    placeholder={
                      activeProviderConfig.configured ? "••••••••••••••••" : "Enter API key"
                    }
                    value={serpapiApiKey}
                    onChange={(e) => setSerpapiApiKey(e.target.value)}
                  />
                  <p className="settings-hint">
                    Get your API key from{" "}
                    <a href="https://serpapi.com/" target="_blank" rel="noopener noreferrer">
                      serpapi.com
                    </a>
                  </p>
                </div>
              )}

              {activeProviderConfig.type === "searxng" && (
                <>
                  <div className="settings-field">
                    <label>SearXNG Instance URL</label>
                    <input
                      type="url"
                      className="settings-input"
                      placeholder={
                        activeProviderConfig.configured
                          ? "Configured SearXNG URL"
                          : "https://search.example.com"
                      }
                      value={searxngBaseUrl}
                      onChange={(e) => setSearxngBaseUrl(e.target.value)}
                    />
                    <p className="settings-hint">
                      JSON output must be enabled in the instance&apos;s <code>search.formats</code>
                      . No commercial API key is required. Clearing this URL and saving removes the
                      provider. SearXNG queries never fall through to another provider.{" "}
                      <a
                        href="https://docs.searxng.org/dev/search_api.html"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        SearXNG API guide
                      </a>
                    </p>
                  </div>
                  <label className="settings-checkbox">
                    <input
                      type="checkbox"
                      checked={searxngAllowPrivate}
                      onChange={(e) => setSearxngAllowPrivate(e.target.checked)}
                    />
                    <span>
                      Allow a private or local instance (for example localhost or a home/server LAN)
                    </span>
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
                    <span>Use Keenable for web search</span>
                  </label>
                  <div className="settings-field">
                    <label>Keenable API Key (optional)</label>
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
                      Works without a key, limited to 1,000 searches an hour per IP address. A key
                      removes that limit. Keenable logs and stores search queries for keyless use
                      and on its default data policy.{" "}
                      <a
                        href="https://docs.keenable.ai/api-keys"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Get a Keenable API key
                      </a>
                    </p>
                  </div>
                </>
              )}

              {activeProviderConfig.type === "webrouter" && (
                <>
                  <p className="settings-hint">
                    WebRouter sends each search to these services in this order, and stops at the
                    first one that answers. No API keys are passed to it. Each result says which
                    service answered.
                  </p>
                  <ol className="settings-hint">
                    {WEBROUTER_SEARCH_SERVICES.map((service) => (
                      <li key={service.id}>
                        {service.name} (<code>{service.host}</code>)
                      </li>
                    ))}
                  </ol>
                  {configStatus?.webrouter?.enabled && !configStatus.webrouter.consentCurrent && (
                    <p className="settings-hint">
                      This list changed since you turned WebRouter on. Searches through it stop
                      until you turn it on again.
                    </p>
                  )}
                  <label className="settings-checkbox">
                    <input
                      type="checkbox"
                      checked={webrouterEnabled}
                      onChange={(e) => setWebrouterEnabled(e.target.checked)}
                    />
                    <span>Use WebRouter for web search with the services listed above</span>
                  </label>
                  <p className="settings-hint">
                    This alone sends no searches to WebRouter. After saving, choose it as the
                    Primary or Fallback Provider below and save again.
                  </p>
                  <p className="settings-hint">
                    Needs uv. Saving with this on downloads WebRouter {WEBROUTER_VERSION} and its
                    pinned dependencies from PyPI once (and Python 3.12 if uv has none). Searches
                    then run offline from that copy.{" "}
                    <a
                      href="https://github.com/Nimbleway/webrouter"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      WebRouter on GitHub
                    </a>
                  </p>
                  {configStatus?.webrouter?.enabled && configStatus.webrouter.consentCurrent && (
                    <button
                      className="button-small button-secondary"
                      onClick={handleSetupWebRouter}
                      disabled={webrouterSetup?.running === true}
                    >
                      {webrouterSetup?.running ? "Setting up..." : "Set up WebRouter"}
                    </button>
                  )}
                  {webrouterSetup && !webrouterSetup.running && (
                    <div
                      className={`test-result-inline ${webrouterSetup.success ? "success" : "error"}`}
                    >
                      {webrouterSetup.success
                        ? "✓ WebRouter is set up"
                        : `✗ ${webrouterSetup.error || "WebRouter setup failed"}`}
                    </div>
                  )}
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
                    Built-in (Free)
                  </span>
                  <p className="settings-hint" style={{ marginTop: "6px" }}>
                    DuckDuckGo search works out of the box with no configuration needed. It is used
                    only when no configured provider is available or it is explicitly selected.
                  </p>
                </div>
              )}

              {activeProviderConfig.configured && (
                <button
                  className="button-small button-secondary"
                  onClick={() => handleTestProvider(activeProviderConfig.type)}
                  disabled={testingProvider === activeProviderConfig.type}
                >
                  {testingProvider === activeProviderConfig.type ? "Testing..." : "Test Connection"}
                </button>
              )}

              {testResult?.provider === activeProviderConfig.type && (
                <div className={`test-result-inline ${testResult.success ? "success" : "error"}`}>
                  {testResult.success ? "✓ Connection successful" : `✗ ${testResult.error}`}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="settings-empty">Select a provider to configure.</div>
        )}
      </div>

      {configuredProviders.length > 1 && (
        <>
          <div className="settings-section">
            <h3>Primary Provider</h3>
            <p className="settings-description">Select which search provider to use by default.</p>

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
                      Supports: {provider.supportedTypes.join(", ")}
                    </span>
                  </div>
                </label>
              ))}
            </div>
          </div>

          {fallbackOptions.length > 0 && supportsSearchFallback(selectedPrimary) && (
            <div className="settings-section">
              <h3>Fallback Provider</h3>
              <p className="settings-description">
                If the primary provider fails, the fallback will be used automatically.
              </p>

              <div className="provider-options">
                <label className={`provider-option ${fallbackProvider === null ? "selected" : ""}`}>
                  <input
                    type="radio"
                    name="fallbackProvider"
                    checked={fallbackProvider === null}
                    onChange={() => setFallbackProvider(null)}
                  />
                  <div className="provider-option-content">
                    <span className="provider-name">None</span>
                    <span className="provider-description">
                      Strict: do not send the query to any other provider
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
                        Supports: {provider.supportedTypes.join(", ")}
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
          {saving ? "Saving..." : "Save Settings"}
        </button>
      </div>
    </div>
  );
}
