import { useEffect, useState } from "react";
import { SharePointSettingsData } from "../../shared/types";
import { useTranslation } from "../i18n/useTranslation";
import { translate } from "../i18n/catalog";
import { getLanguage } from "../i18n";

export function SharePointSettings() {
  const { language, t } = useTranslation();
  const emit = (key: string) => (translate as (l: string, k: string) => string)(getLanguage(), key);
  const copy = {
    accessTokenHint: t("settings.storage.sharepoint.accessTokenHint"),
    accessTokenPlaceholder: t("settings.storage.sharepoint.accessTokenPlaceholder"),
    connectHeading: t("settings.storage.sharepoint.connectHeading"),
    description: t("settings.storage.sharepoint.description"),
    driveIdHint: t("settings.storage.sharepoint.driveIdHint"),
    driveIdLabel: t("settings.storage.sharepoint.driveIdLabel"),
    driveIdPlaceholder: t("settings.storage.sharepoint.driveIdPlaceholder"),
    loadingSettings: t("settings.storage.sharepoint.loadingSettings"),
    openAzurePortal: t("settings.storage.sharepoint.openAzurePortal"),
    siteIdLabel: t("settings.storage.sharepoint.siteIdLabel"),
    siteIdPlaceholder: t("settings.storage.sharepoint.siteIdPlaceholder"),
  };
  const storage = {
    accessToken: t("settings.storage.common.accessToken"),
    connectionFailedPrefix: t("settings.storage.common.connectionFailedPrefix"),
    enableIntegration: t("settings.storage.common.enableIntegration"),
    failedToTestConnection: t("settings.storage.common.failedToTestConnection"),
    quickUsage: t("settings.storage.common.quickUsage"),
    refreshStatus: t("settings.storage.common.refreshStatus"),
    statusCheckPrefix: t("settings.storage.common.statusCheckPrefix"),
    statusChecking: t("settings.storage.common.statusChecking"),
    statusCheckingEllipsis: t("settings.storage.common.statusCheckingEllipsis"),
    statusConfigured: t("settings.storage.common.statusConfigured"),
    statusMissingToken: t("settings.storage.common.statusMissingToken"),
    statusTokenNotConfigured: t("settings.storage.common.statusTokenNotConfigured"),
    timeoutMs: t("settings.storage.common.timeoutMs"),
  };
  const common = {
    connected: t("settings.storage.common.connected"),
    testing: t("settings.mcp.actions.testing"),
    testConnection: t("settings.mcp.actions.testConnection"),
    saving: t("settings.mcp.actions.saving"),
    saveSettings: t("settings.mcp.actions.saveSettings"),
  };
  const [settings, setSettings] = useState<SharePointSettingsData | null>(null);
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
      const loaded = await window.electronAPI.getSharePointSettings();
      setSettings(loaded);
    } catch (error) {
      console.error("Failed to load SharePoint settings:", error);
    }
  };

  const updateSettings = (updates: Partial<SharePointSettingsData>) => {
    if (!settings) return;
    setSettings({ ...settings, ...updates });
  };

  const handleSave = async () => {
    if (!settings) return;
    setSaving(true);
    setTestResult(null);
    try {
      const payload: SharePointSettingsData = { ...settings };
      await window.electronAPI.saveSharePointSettings(payload);
      setSettings(payload);
      await refreshStatus();
    } catch (error) {
      console.error("Failed to save SharePoint settings:", error);
    } finally {
      setSaving(false);
    }
  };

  const refreshStatus = async () => {
    try {
      setStatusLoading(true);
      const result = await window.electronAPI.getSharePointStatus();
      setStatus(result);
    } catch (error) {
      console.error("Failed to load SharePoint status:", error);
    } finally {
      setStatusLoading(false);
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const result = await window.electronAPI.testSharePointConnection();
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
    ? storage.statusMissingToken
    : status.connected
      ? common.connected
      : storage.statusConfigured;

  const statusClass = !status?.configured
    ? "missing"
    : status.connected
      ? "connected"
      : "configured";

  return (
    <div className="sharepoint-settings" lang={language}>
      <div className="settings-section">
        <div className="settings-section-header">
          <div className="settings-title-with-badge">
            <h3>{copy.connectHeading}</h3>
            {status && (
              <span
                className={`sharepoint-status-badge ${statusClass}`}
                title={
                  !status.configured
                    ? storage.statusTokenNotConfigured
                    : status.connected
                      ? t("settings.storage.common.statusConnectedTo", { name: "SharePoint" })
                      : storage.statusConfigured
                }
              >
                {statusLabel}
              </span>
            )}
            {statusLoading && !status && (
              <span className="sharepoint-status-badge configured">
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
            onClick={() => window.electronAPI.openExternal("https://portal.azure.com")}
          >
            {copy.openAzurePortal}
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
          <label>{storage.accessToken}</label>
          <input
            type="password"
            className="settings-input"
            placeholder={copy.accessTokenPlaceholder}
            value={settings.accessToken || ""}
            onChange={(e) => updateSettings({ accessToken: e.target.value || undefined })}
          />
          <p className="settings-hint">{copy.accessTokenHint}</p>
        </div>

        <div className="settings-field">
          <label>{copy.siteIdLabel}</label>
          <input
            type="text"
            className="settings-input"
            placeholder={copy.siteIdPlaceholder}
            value={settings.siteId || ""}
            onChange={(e) => updateSettings({ siteId: e.target.value || undefined })}
          />
        </div>

        <div className="settings-field">
          <label>{copy.driveIdLabel}</label>
          <input
            type="text"
            className="settings-input"
            placeholder={copy.driveIdPlaceholder}
            value={settings.driveId || ""}
            onChange={(e) => updateSettings({ driveId: e.target.value || undefined })}
          />
          <p className="settings-hint">{copy.driveIdHint}</p>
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
        <h4>{storage.quickUsage}</h4>
        <pre className="settings-info-box">{`// Search sites
sharepoint_action({
  action: "search_sites",
  query: "Marketing"
});

// Upload a file to the default drive
sharepoint_action({
  action: "upload_file",
  file_path: "reports/summary.pdf"
});`}</pre>
      </div>
    </div>
  );
}
