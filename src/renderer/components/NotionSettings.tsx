import { useEffect, useState } from "react";
import { NotionSettingsData } from "../../shared/types";
import { useTranslation } from "../i18n/useTranslation";
import { translate } from "../i18n/catalog";
import { getLanguage } from "../i18n";

export function NotionSettings() {
  const { language, t } = useTranslation();
  const emit = (key: string) => (translate as (l: string, k: string) => string)(getLanguage(), key);
  const copy = {
    apiKeyHintAfter: t("settings.storage.notion.apiKeyHintAfter"),
    apiKeyHintBefore: t("settings.storage.notion.apiKeyHintBefore"),
    apiKeyHintMiddle: t("settings.storage.notion.apiKeyHintMiddle"),
    connectHeading: t("settings.storage.notion.connectHeading"),
    description: t("settings.storage.notion.description"),
    loadingSettings: t("settings.storage.notion.loadingSettings"),
    notionVersionHint: t("settings.storage.notion.notionVersionHint"),
    notionVersionLabel: t("settings.storage.notion.notionVersionLabel"),
    openIntegrations: t("settings.storage.notion.openIntegrations"),
    setupTip1: t("settings.storage.notion.setupTip1"),
    setupTip2: t("settings.storage.notion.setupTip2"),
    setupTip3: t("settings.storage.notion.setupTip3"),
  };
  const storage = {
    apiKey: t("settings.storage.common.apiKey"),
    connectionFailedPrefix: t("settings.storage.common.connectionFailedPrefix"),
    enableIntegration: t("settings.storage.common.enableIntegration"),
    failedToTestConnection: t("settings.storage.common.failedToTestConnection"),
    quickUsage: t("settings.storage.common.quickUsage"),
    refreshStatus: t("settings.storage.common.refreshStatus"),
    setupTips: t("settings.storage.common.setupTips"),
    statusCheckPrefix: t("settings.storage.common.statusCheckPrefix"),
    statusChecking: t("settings.storage.common.statusChecking"),
    statusCheckingEllipsis: t("settings.storage.common.statusCheckingEllipsis"),
    statusConfigured: t("settings.storage.common.statusConfigured"),
    statusKeyNotConfigured: t("settings.storage.common.statusKeyNotConfigured"),
    statusMissingKey: t("settings.storage.common.statusMissingKey"),
    timeoutMs: t("settings.storage.common.timeoutMs"),
  };
  const common = {
    connected: t("settings.storage.common.connected"),
    testing: t("settings.mcp.actions.testing"),
    testConnection: t("settings.mcp.actions.testConnection"),
    saving: t("settings.mcp.actions.saving"),
    saveSettings: t("settings.mcp.actions.saveSettings"),
  };
  const [settings, setSettings] = useState<NotionSettingsData | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    error?: string;
    name?: string;
    userId?: string;
  } | null>(null);
  const [status, setStatus] = useState<{
    configured: boolean;
    connected: boolean;
    name?: string;
    error?: string;
  } | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);

  useEffect(() => {
    loadSettings();
    refreshStatus();
  }, []);

  const loadSettings = async () => {
    try {
      const loaded = await window.electronAPI.getNotionSettings();
      setSettings(loaded);
    } catch (error) {
      console.error("Failed to load Notion settings:", error);
    }
  };

  const updateSettings = (updates: Partial<NotionSettingsData>) => {
    if (!settings) return;
    setSettings({ ...settings, ...updates });
  };

  const handleSave = async () => {
    if (!settings) return;
    setSaving(true);
    setTestResult(null);
    try {
      const payload: NotionSettingsData = { ...settings };
      await window.electronAPI.saveNotionSettings(payload);
      setSettings(payload);
      await refreshStatus();
    } catch (error) {
      console.error("Failed to save Notion settings:", error);
    } finally {
      setSaving(false);
    }
  };

  const refreshStatus = async () => {
    try {
      setStatusLoading(true);
      const result = await window.electronAPI.getNotionStatus();
      setStatus(result);
    } catch (error) {
      console.error("Failed to load Notion status:", error);
    } finally {
      setStatusLoading(false);
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const result = await window.electronAPI.testNotionConnection();
      setTestResult(result);
      await refreshStatus();
    } catch (error: Any) {
      setTestResult({
        success: false,
        error: error.message || emit("settings.storage.common.failedToTestConnection"),
      });
    } finally {
      setTesting(false);
    }
  };

  if (!settings) {
    return (
      <div className="settings-loading" lang={language}>
        {copy.loadingSettings}
      </div>
    );
  }

  const statusLabel = !status?.configured
    ? storage.statusMissingKey
    : status.connected
      ? common.connected
      : storage.statusConfigured;

  const statusClass = !status?.configured
    ? "missing"
    : status.connected
      ? "connected"
      : "configured";

  return (
    <div className="notion-settings" lang={language}>
      <div className="settings-section">
        <div className="settings-section-header">
          <div className="settings-title-with-badge">
            <h3>{copy.connectHeading}</h3>
            {status && (
              <span
                className={`notion-status-badge ${statusClass}`}
                title={
                  !status.configured
                    ? storage.statusKeyNotConfigured
                    : status.connected
                      ? t("settings.storage.common.statusConnectedTo", { name: "Notion" })
                      : storage.statusConfigured
                }
              >
                {statusLabel}
              </span>
            )}
            {statusLoading && !status && (
              <span className="notion-status-badge configured">
                {storage.statusCheckingEllipsis}
              </span>
            )}
          </div>
          <button className="btn-secondary btn-sm" onClick={refreshStatus} disabled={statusLoading}>
            {statusLoading ? storage.statusChecking : storage.refreshStatus}
          </button>
        </div>
        <p className="settings-description">{copy.description}</p>
        {status?.error && (
          <p className="settings-hint">
            {storage.statusCheckPrefix}
            {status.error}
          </p>
        )}
        <div className="settings-actions">
          <button
            className="btn-secondary btn-sm"
            onClick={() => window.electronAPI.openExternal("https://notion.so/my-integrations")}
          >
            {copy.openIntegrations}
          </button>
        </div>
      </div>

      <div className="settings-section">
        <div className="settings-field">
          <label>{storage.enableIntegration}</label>
          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={settings.enabled}
              onChange={(e) => updateSettings({ enabled: e.target.checked })}
            />
            <span className="toggle-slider" />
          </label>
        </div>

        <div className="settings-field">
          <label>{storage.apiKey}</label>
          <input
            type="password"
            className="settings-input"
            placeholder="ntn_..."
            value={settings.apiKey || ""}
            onChange={(e) => updateSettings({ apiKey: e.target.value || undefined })}
          />
          <p className="settings-hint">
            {copy.apiKeyHintBefore} <code>ntn_</code> {copy.apiKeyHintMiddle} <code>secret_</code>
            {copy.apiKeyHintAfter}
          </p>
        </div>

        <div className="settings-field">
          <label>{copy.notionVersionLabel}</label>
          <input
            type="text"
            className="settings-input"
            placeholder="2025-09-03"
            value={settings.notionVersion || ""}
            onChange={(e) => updateSettings({ notionVersion: e.target.value || undefined })}
          />
          <p className="settings-hint">{copy.notionVersionHint}</p>
        </div>

        <div className="settings-field">
          <label>{storage.timeoutMs}</label>
          <input
            type="number"
            className="settings-input"
            min={1000}
            max={120000}
            value={settings.timeoutMs ?? 20000}
            onChange={(e) => updateSettings({ timeoutMs: Number(e.target.value) })}
          />
        </div>

        <div className="settings-actions">
          <button
            className="btn-secondary btn-sm"
            onClick={handleTestConnection}
            disabled={testing}
          >
            {testing ? common.testing : common.testConnection}
          </button>
          <button className="btn-primary btn-sm" onClick={handleSave} disabled={saving}>
            {saving ? common.saving : common.saveSettings}
          </button>
        </div>

        {testResult && (
          <div className={`test-result ${testResult.success ? "success" : "error"}`}>
            {testResult.success ? (
              <span>
                {t("settings.storage.common.connectedAs", { name: testResult.name || "" })}
              </span>
            ) : (
              <span>
                {storage.connectionFailedPrefix}
                {testResult.error}
              </span>
            )}
          </div>
        )}
      </div>

      <div className="settings-section">
        <h4>{storage.setupTips}</h4>
        <ol className="settings-hint">
          <li>{copy.setupTip1}</li>
          <li>{copy.setupTip2}</li>
          <li>{copy.setupTip3}</li>
        </ol>
      </div>

      <div className="settings-section">
        <h4>{storage.quickUsage}</h4>
        <pre className="settings-info-box">{`// Search for pages or data sources
notion_action({
  action: "search",
  query: "Roadmap"
});

// Read a page
notion_action({
  action: "get_page",
  page_id: "YOUR_PAGE_ID"
});

// Create a page in a database
notion_action({
  action: "create_page",
  database_id: "YOUR_DATABASE_ID",
  properties: {
    Name: { title: [{ text: { content: "New item" } }] }
  }
});`}</pre>
      </div>
    </div>
  );
}
