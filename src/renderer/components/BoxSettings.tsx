import { useEffect, useState } from "react";
import type {
  BoxBrainSettings,
  BoxBrainStatus,
  BoxSettingsData,
  Workspace,
} from "../../shared/types";
import { isTempWorkspaceId } from "../../shared/types";
import { useTranslation } from "../i18n/useTranslation";
import { translate } from "../i18n/catalog";
import { getLanguage } from "../i18n";

const DEFAULT_BRAIN_SETTINGS: BoxBrainSettings = {
  enabled: false,
  rootFolderId: "0",
  syncIntervalMinutes: 60,
  maxItemsPerRun: 200,
  includeContent: true,
  useBoxAiSummaries: false,
  improvementEnabled: true,
  maxContentChars: 10000,
};

export function BoxSettings() {
  const { language, t } = useTranslation();
  const emit = (key: string, params?: Record<string, string | number>) =>
    (translate as (l: string, k: string, p?: Record<string, string | number>) => string)(
      getLanguage(),
      key,
      params,
    );
  const copy = {
    accessTokenHint: t("settings.storage.box.accessTokenHint"),
    accessTokenPlaceholder: t("settings.storage.box.accessTokenPlaceholder"),
    boxMcpConnected: t("settings.storage.box.boxMcpConnected"),
    boxMcpPrefix: t("settings.storage.box.boxMcpPrefix"),
    boxMcpSetup: t("settings.storage.box.boxMcpSetup"),
    boxOauthFailed: t("settings.storage.box.boxOauthFailed"),
    brainDeleted: t("settings.storage.box.brainDeleted"),
    brainDescription: t("settings.storage.box.brainDescription"),
    brainDreamingHint: t("settings.storage.box.brainDreamingHint"),
    brainDreamingLabel: t("settings.storage.box.brainDreamingLabel"),
    brainEnableSync: t("settings.storage.box.brainEnableSync"),
    brainEnableSyncHint: t("settings.storage.box.brainEnableSyncHint"),
    brainEnabled: t("settings.storage.box.brainEnabled"),
    brainErrorPrefix: t("settings.storage.box.brainErrorPrefix"),
    brainErrorSuffix: t("settings.storage.box.brainErrorSuffix"),
    brainFolderIdHintAfter: t("settings.storage.box.brainFolderIdHintAfter"),
    brainFolderIdHintBefore: t("settings.storage.box.brainFolderIdHintBefore"),
    brainFolderIdLabel: t("settings.storage.box.brainFolderIdLabel"),
    brainFolderIdPlaceholder: t("settings.storage.box.brainFolderIdPlaceholder"),
    brainHeading: t("settings.storage.box.brainHeading"),
    brainIndexContentHint: t("settings.storage.box.brainIndexContentHint"),
    brainIndexContentLabel: t("settings.storage.box.brainIndexContentLabel"),
    brainIndexed: t("settings.storage.box.brainIndexed"),
    brainLastRun: t("settings.storage.box.brainLastRun"),
    brainMaxCharsLabel: t("settings.storage.box.brainMaxCharsLabel"),
    brainMaxItemsLabel: t("settings.storage.box.brainMaxItemsLabel"),
    brainMcpNotConnectedHint: t("settings.storage.box.brainMcpNotConnectedHint"),
    brainNoWorkspace: t("settings.storage.box.brainNoWorkspace"),
    brainNoWorkspaceError: t("settings.storage.box.brainNoWorkspaceError"),
    brainOff: t("settings.storage.box.brainOff"),
    brainRefreshStatus: t("settings.storage.box.brainRefreshStatus"),
    brainSyncFailed: t("settings.storage.box.brainSyncFailed"),
    brainSyncIntervalHint: t("settings.storage.box.brainSyncIntervalHint"),
    brainSyncIntervalLabel: t("settings.storage.box.brainSyncIntervalLabel"),
    brainSyncNow: t("settings.storage.box.brainSyncNow"),
    brainSyncing: t("settings.storage.box.brainSyncing"),
    brainUnchanged: t("settings.storage.box.brainUnchanged"),
    brainUseAiSummariesHint: t("settings.storage.box.brainUseAiSummariesHint"),
    brainUseAiSummariesLabel: t("settings.storage.box.brainUseAiSummariesLabel"),
    brainWorkspaceHint: t("settings.storage.box.brainWorkspaceHint"),
    brainWorkspaceLabel: t("settings.storage.box.brainWorkspaceLabel"),
    connectHeading: t("settings.storage.box.connectHeading"),
    connectWithBoxOAuth: t("settings.storage.box.connectWithBoxOAuth"),
    description: t("settings.storage.box.description"),
    enableHostedBoxMcp: t("settings.storage.box.enableHostedBoxMcp"),
    hostedMcpHintAfter: t("settings.storage.box.hostedMcpHintAfter"),
    hostedMcpHintBefore: t("settings.storage.box.hostedMcpHintBefore"),
    loadingSettings: t("settings.storage.box.loadingSettings"),
    notRunYet: t("settings.storage.box.notRunYet"),
    oauthClientIdLabel: t("settings.storage.box.oauthClientIdLabel"),
    oauthClientIdPlaceholder: t("settings.storage.box.oauthClientIdPlaceholder"),
    oauthClientIdSecretFirst: t("settings.storage.box.oauthClientIdSecretFirst"),
    oauthClientSecretLabel: t("settings.storage.box.oauthClientSecretLabel"),
    oauthClientSecretPlaceholder: t("settings.storage.box.oauthClientSecretPlaceholder"),
    oauthRedirectHintAfter: t("settings.storage.box.oauthRedirectHintAfter"),
    oauthRedirectHintBefore: t("settings.storage.box.oauthRedirectHintBefore"),
    oauthScopesHintAfter: t("settings.storage.box.oauthScopesHintAfter"),
    oauthScopesHintBefore: t("settings.storage.box.oauthScopesHintBefore"),
    oauthScopesLabel: t("settings.storage.box.oauthScopesLabel"),
    openBoxConsole: t("settings.storage.box.openBoxConsole"),
    openingBox: t("settings.storage.box.openingBox"),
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
  const [settings, setSettings] = useState<BoxSettingsData | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [oauthBusy, setOauthBusy] = useState(false);
  const [oauthError, setOauthError] = useState<string | null>(null);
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
    mcpConfigured?: boolean;
    mcpConnected?: boolean;
    mcpError?: string;
  } | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [brainStatus, setBrainStatus] = useState<BoxBrainStatus | null>(null);
  const [brainSyncing, setBrainSyncing] = useState(false);
  const [brainError, setBrainError] = useState<string | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);

  useEffect(() => {
    loadSettings();
    loadWorkspaces();
    refreshStatus();
    refreshBrainStatus();
  }, []);

  const loadSettings = async () => {
    try {
      const loaded = await window.electronAPI.getBoxSettings();
      setSettings(loaded);
      await refreshBrainStatus(loaded.brain?.workspaceId);
    } catch (error) {
      console.error("Failed to load Box settings:", error);
    }
  };

  const loadWorkspaces = async () => {
    try {
      const loaded = await window.electronAPI.listWorkspaces();
      setWorkspaces(
        loaded.filter((workspace) => !workspace.isTemp && !isTempWorkspaceId(workspace.id)),
      );
    } catch (error) {
      console.error("Failed to load workspaces for Box Brain:", error);
    }
  };

  const updateSettings = (updates: Partial<BoxSettingsData>) => {
    if (!settings) return;
    setSettings({ ...settings, ...updates });
  };

  const brainSettings = settings?.brain || DEFAULT_BRAIN_SETTINGS;

  const updateBrainSettings = (updates: Partial<BoxBrainSettings>) => {
    updateSettings({ brain: { ...brainSettings, ...updates } });
  };

  const handleSave = async () => {
    if (!settings) return;
    setSaving(true);
    setTestResult(null);
    setOauthError(null);
    try {
      const payload: BoxSettingsData = { ...settings };
      await window.electronAPI.saveBoxSettings(payload);
      setSettings(payload);
      await refreshStatus();
      await refreshBrainStatus(payload.brain?.workspaceId);
    } catch (error) {
      console.error("Failed to save Box settings:", error);
    } finally {
      setSaving(false);
    }
  };

  const refreshBrainStatus = async (workspaceId?: string) => {
    try {
      const result = await window.electronAPI.getBoxBrainStatus(workspaceId);
      setBrainStatus(result);
    } catch (error) {
      console.error("Failed to load Box Brain status:", error);
    }
  };

  const handleBrainSync = async () => {
    const workspaceId = brainSettings.workspaceId || workspaces[0]?.id;
    if (!workspaceId) {
      setBrainError(emit("settings.storage.box.brainNoWorkspaceError"));
      return;
    }
    setBrainSyncing(true);
    setBrainError(null);
    try {
      const result = await window.electronAPI.syncBoxBrainNow(workspaceId);
      if (!result.success)
        setBrainError(result.error || emit("settings.storage.box.brainSyncFailed"));
      await refreshBrainStatus(workspaceId);
    } catch (error: unknown) {
      setBrainError(
        error instanceof Error ? error.message : emit("settings.storage.box.brainSyncFailed"),
      );
    } finally {
      setBrainSyncing(false);
    }
  };

  const formatTimestamp = (timestamp?: number) =>
    timestamp ? new Date(timestamp).toLocaleString() : copy.notRunYet;

  const refreshStatus = async () => {
    try {
      setStatusLoading(true);
      const result = await window.electronAPI.getBoxStatus();
      setStatus(result);
    } catch (error) {
      console.error("Failed to load Box status:", error);
    } finally {
      setStatusLoading(false);
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const result = await window.electronAPI.testBoxConnection();
      setTestResult(result);
      await refreshStatus();
    } catch (error: unknown) {
      setTestResult({
        success: false,
        error:
          error instanceof Error
            ? error.message
            : emit("settings.storage.common.failedToTestConnection"),
      });
    } finally {
      setTesting(false);
    }
  };

  const parseScopes = (value: string) =>
    value
      .split(/\s+/)
      .map((scope) => scope.trim())
      .filter(Boolean);

  const handleBoxOAuth = async () => {
    const currentSettings = settings;
    if (!currentSettings) return;

    if (!currentSettings.clientId || !currentSettings.clientSecret) {
      setOauthError(emit("settings.storage.box.oauthClientIdSecretFirst"));
      return;
    }

    setOauthBusy(true);
    setOauthError(null);
    try {
      const scopes = currentSettings.scopes?.length
        ? currentSettings.scopes
        : ["root_readwrite", "ai.readwrite"];
      const result = await window.electronAPI.startConnectorOAuth({
        provider: "box",
        clientId: currentSettings.clientId,
        clientSecret: currentSettings.clientSecret,
        scopes,
      });
      const payload: BoxSettingsData = {
        ...currentSettings,
        enabled: true,
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
        tokenExpiresAt: result.expiresIn ? Date.now() + result.expiresIn * 1000 : undefined,
        scopes: result.scopes || scopes,
        mcpEnabled: true,
      };
      const saveResult = await window.electronAPI.saveBoxSettings(payload);
      setSettings(payload);
      if (saveResult?.mcp?.error) {
        setOauthError(
          emit("settings.storage.box.boxConnectedMcpFailed", { error: saveResult.mcp.error }),
        );
      }
      await refreshStatus();
      await refreshBrainStatus(payload.brain?.workspaceId);
    } catch (error: unknown) {
      setOauthError(
        error instanceof Error ? error.message : emit("settings.storage.box.boxOauthFailed"),
      );
    } finally {
      setOauthBusy(false);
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
    <div className="box-settings" lang={language}>
      <div className="settings-section">
        <div className="settings-section-header">
          <div className="settings-title-with-badge">
            <h3>{copy.connectHeading}</h3>
            {status && (
              <span
                className={`box-status-badge ${statusClass}`}
                title={
                  !status.configured
                    ? storage.statusTokenNotConfigured
                    : status.connected
                      ? t("settings.storage.common.statusConnectedTo", { name: "Box" })
                      : storage.statusConfigured
                }
              >
                {statusLabel}
              </span>
            )}
            {statusLoading && !status && (
              <span className="box-status-badge configured">{storage.statusCheckingEllipsis}</span>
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
        {status?.mcpError && (
          <p className="settings-hint">
            {copy.boxMcpPrefix}
            {status.mcpError}
          </p>
        )}
        {status?.mcpConnected && <p className="settings-hint">{copy.boxMcpConnected}</p>}
        <div className="settings-actions">
          <button
            className="btn-secondary btn-sm"
            onClick={() =>
              window.electronAPI.openExternal("https://app.box.com/developers/console")
            }
          >
            {copy.openBoxConsole}
          </button>
          <button
            className="btn-secondary btn-sm"
            onClick={() =>
              window.electronAPI.openExternal("https://developer.box.com/guides/box-mcp")
            }
          >
            {copy.boxMcpSetup}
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
            onChange={(e) =>
              updateSettings({
                accessToken: e.target.value || undefined,
                refreshToken: undefined,
                tokenExpiresAt: undefined,
              })
            }
          />
          <p className="settings-hint">{copy.accessTokenHint}</p>
        </div>

        <div className="settings-field">
          <label>{copy.oauthClientIdLabel}</label>
          <input
            type="text"
            className="settings-input"
            placeholder={copy.oauthClientIdPlaceholder}
            value={settings.clientId || ""}
            onChange={(e) => updateSettings({ clientId: e.target.value || undefined })}
          />
        </div>

        <div className="settings-field">
          <label>{copy.oauthClientSecretLabel}</label>
          <input
            type="password"
            className="settings-input"
            placeholder={copy.oauthClientSecretPlaceholder}
            value={settings.clientSecret || ""}
            onChange={(e) => updateSettings({ clientSecret: e.target.value || undefined })}
          />
          <p className="settings-hint">
            {copy.oauthRedirectHintBefore}
            <code>http://127.0.0.1:18765/oauth/callback</code>
            {copy.oauthRedirectHintAfter}
          </p>
        </div>

        <div className="settings-field">
          <label>{copy.oauthScopesLabel}</label>
          <input
            type="text"
            className="settings-input"
            placeholder="root_readwrite ai.readwrite"
            value={(settings.scopes || ["root_readwrite", "ai.readwrite"]).join(" ")}
            onChange={(e) => updateSettings({ scopes: parseScopes(e.target.value) })}
          />
          <p className="settings-hint">
            {copy.oauthScopesHintBefore}
            <code>docgen.readwrite</code>
            {copy.oauthScopesHintAfter}
          </p>
        </div>

        <div className="settings-actions">
          <button
            className="btn-secondary btn-sm"
            onClick={handleBoxOAuth}
            disabled={oauthBusy || !settings.clientId || !settings.clientSecret}
          >
            {oauthBusy ? copy.openingBox : copy.connectWithBoxOAuth}
          </button>
        </div>
        {oauthError && <p className="settings-hint">{oauthError}</p>}

        <div className="settings-field">
          <label>{copy.enableHostedBoxMcp}</label>
          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={settings.mcpEnabled ?? false}
              onChange={(e) => updateSettings({ mcpEnabled: e.target.checked })}
            />
            <span className="toggle-slider" />
          </label>
          <p className="settings-hint">
            {copy.hostedMcpHintBefore}
            <code>https://mcp.box.com</code>
            {copy.hostedMcpHintAfter}
          </p>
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
        <div className="settings-section-header">
          <div>
            <h3>{copy.brainHeading}</h3>
            <p className="settings-description">{copy.brainDescription}</p>
          </div>
          <span className={`box-status-badge ${brainStatus?.enabled ? "connected" : "configured"}`}>
            {brainStatus?.enabled ? copy.brainEnabled : copy.brainOff}
          </span>
        </div>

        <div className="settings-field">
          <label>{copy.brainEnableSync}</label>
          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={brainSettings.enabled}
              onChange={(e) => updateBrainSettings({ enabled: e.target.checked })}
            />
            <span className="toggle-slider" />
          </label>
          <p className="settings-hint">{copy.brainEnableSyncHint}</p>
        </div>

        <div className="settings-field">
          <label htmlFor="box-brain-workspace">{copy.brainWorkspaceLabel}</label>
          <select
            id="box-brain-workspace"
            className="settings-input"
            value={brainSettings.workspaceId || workspaces[0]?.id || ""}
            onChange={(e) => updateBrainSettings({ workspaceId: e.target.value || undefined })}
            disabled={workspaces.length === 0}
          >
            {workspaces.length === 0 ? (
              <option value="">{copy.brainNoWorkspace}</option>
            ) : (
              workspaces.map((workspace) => (
                <option key={workspace.id} value={workspace.id}>
                  {workspace.name || workspace.path}
                </option>
              ))
            )}
          </select>
          <p className="settings-hint">{copy.brainWorkspaceHint}</p>
        </div>

        <div className="settings-field">
          <label htmlFor="box-brain-folder">{copy.brainFolderIdLabel}</label>
          <input
            id="box-brain-folder"
            type="text"
            className="settings-input"
            placeholder={copy.brainFolderIdPlaceholder}
            value={brainSettings.rootFolderId}
            onChange={(e) => updateBrainSettings({ rootFolderId: e.target.value })}
          />
          <p className="settings-hint">
            {copy.brainFolderIdHintBefore}
            <code>0</code>
            {copy.brainFolderIdHintAfter}
          </p>
        </div>

        <div className="settings-field">
          <label htmlFor="box-brain-interval">{copy.brainSyncIntervalLabel}</label>
          <input
            id="box-brain-interval"
            type="number"
            className="settings-input"
            min={5}
            max={10080}
            value={brainSettings.syncIntervalMinutes}
            onChange={(e) => updateBrainSettings({ syncIntervalMinutes: Number(e.target.value) })}
          />
          <p className="settings-hint">{copy.brainSyncIntervalHint}</p>
        </div>

        <div className="settings-field">
          <label htmlFor="box-brain-max-items">{copy.brainMaxItemsLabel}</label>
          <input
            id="box-brain-max-items"
            type="number"
            className="settings-input"
            min={1}
            max={1000}
            value={brainSettings.maxItemsPerRun}
            onChange={(e) => updateBrainSettings({ maxItemsPerRun: Number(e.target.value) })}
          />
        </div>

        <div className="settings-field">
          <label>{copy.brainIndexContentLabel}</label>
          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={brainSettings.includeContent}
              onChange={(e) => updateBrainSettings({ includeContent: e.target.checked })}
            />
            <span className="toggle-slider" />
          </label>
          <p className="settings-hint">{copy.brainIndexContentHint}</p>
        </div>

        <div className="settings-field">
          <label>{copy.brainUseAiSummariesLabel}</label>
          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={brainSettings.useBoxAiSummaries}
              onChange={(e) => updateBrainSettings({ useBoxAiSummaries: e.target.checked })}
            />
            <span className="toggle-slider" />
          </label>
          <p className="settings-hint">{copy.brainUseAiSummariesHint}</p>
        </div>

        <div className="settings-field">
          <label htmlFor="box-brain-max-chars">{copy.brainMaxCharsLabel}</label>
          <input
            id="box-brain-max-chars"
            type="number"
            className="settings-input"
            min={500}
            max={10000}
            value={brainSettings.maxContentChars}
            onChange={(e) => updateBrainSettings({ maxContentChars: Number(e.target.value) })}
          />
        </div>

        <div className="settings-field">
          <label>{copy.brainDreamingLabel}</label>
          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={brainSettings.improvementEnabled}
              onChange={(e) => updateBrainSettings({ improvementEnabled: e.target.checked })}
            />
            <span className="toggle-slider" />
          </label>
          <p className="settings-hint">{copy.brainDreamingHint}</p>
        </div>

        <div className="settings-actions">
          <button
            className="btn-secondary btn-sm"
            onClick={handleBrainSync}
            disabled={
              brainSyncing ||
              !brainSettings.enabled ||
              !status?.mcpConnected ||
              workspaces.length === 0
            }
          >
            {brainSyncing ? copy.brainSyncing : copy.brainSyncNow}
          </button>
          <button
            className="btn-secondary btn-sm"
            onClick={() => refreshBrainStatus(brainSettings.workspaceId || workspaces[0]?.id)}
            disabled={brainSyncing}
          >
            {copy.brainRefreshStatus}
          </button>
        </div>

        {brainError && (
          <p className="settings-hint warning">
            {copy.brainErrorPrefix}
            {brainError}
          </p>
        )}
        {brainStatus && (
          <p className="settings-hint">
            {copy.brainLastRun}
            {formatTimestamp(brainStatus.lastRunAt)}
            {copy.brainIndexed}
            {brainStatus.lastIndexedCount}
            {copy.brainUnchanged}
            {brainStatus.lastUnchangedCount}
            {copy.brainDeleted}
            {brainStatus.lastDeletedCount}
            {brainStatus.lastError ? `${copy.brainErrorSuffix}${brainStatus.lastError}` : ""}
          </p>
        )}
        {!status?.mcpConnected && <p className="settings-hint">{copy.brainMcpNotConnectedHint}</p>}
      </div>

      <div className="settings-section">
        <h4>{storage.quickUsage}</h4>
        <pre className="settings-info-box">{`// List root folder items
box_action({
  action: "list_folder_items",
  folder_id: "0",
  limit: 25
});

// Upload a file to root
box_action({
  action: "upload_file",
  file_path: "reports/summary.pdf",
  parent_id: "0"
});`}</pre>
      </div>
    </div>
  );
}
