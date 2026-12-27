import { useEffect, useMemo, useRef, useState } from "react";
import { GoogleWorkspaceSettingsData } from "../../shared/types";
import {
  GMAIL_DEFAULT_SCOPES,
  GOOGLE_WORKSPACE_DEFAULT_SCOPES,
  inferGoogleWorkspaceConnectionMode,
  mergeGoogleScopesForMode,
  normalizeGoogleAccountEmail,
  removeGoogleWorkspaceAccount,
  upsertGoogleWorkspaceAccount,
  type GoogleWorkspaceConnectionMode,
} from "../../shared/google-workspace";
import { createRendererLogger } from "../utils/logger";
import { useTranslation } from "../i18n/useTranslation";
import { translate } from "../i18n/catalog";
import { getLanguage } from "../i18n";

const DEFAULT_TIMEOUT_MS = 20000;
const logger = createRendererLogger("GoogleWorkspaceSettings");

const textToScopes = (value: string) =>
  value
    .split(/\s+/)
    .map((scope) => scope.trim())
    .filter(Boolean);

const modeLabel = (mode: GoogleWorkspaceConnectionMode) =>
  mode === "workspace" ? "Google Workspace" : "Gmail";

export function GoogleWorkspaceSettings() {
  const { language, t } = useTranslation();
  const emit = (key: string, params?: Record<string, string | number>) =>
    (translate as (l: string, k: string, p?: Record<string, string | number>) => string)(
      getLanguage(),
      key,
      params,
    );
  const copy = {
    accessTokenPlaceholder: t("settings.storage.googleWorkspace.accessTokenPlaceholder"),
    activeAccount: t("settings.storage.googleWorkspace.activeAccount"),
    advancedDescriptionNoOfficial: t(
      "settings.storage.googleWorkspace.advancedDescriptionNoOfficial",
    ),
    advancedDescriptionOfficial: t("settings.storage.googleWorkspace.advancedDescriptionOfficial"),
    advancedOAuthSetup: t("settings.storage.googleWorkspace.advancedOAuthSetup"),
    clientIdLabel: t("settings.storage.googleWorkspace.clientIdLabel"),
    clientIdPlaceholder: t("settings.storage.googleWorkspace.clientIdPlaceholder"),
    clientSecretLabel: t("settings.storage.googleWorkspace.clientSecretLabel"),
    clientSecretPlaceholder: t("settings.storage.googleWorkspace.clientSecretPlaceholder"),
    connectHeading: t("settings.storage.googleWorkspace.connectHeading"),
    connectedAccount: t("settings.storage.googleWorkspace.connectedAccount"),
    connecting: t("settings.storage.googleWorkspace.connecting"),
    connectionTypeHintNoClient: t("settings.storage.googleWorkspace.connectionTypeHintNoClient"),
    connectionTypeHintWithClient: t(
      "settings.storage.googleWorkspace.connectionTypeHintWithClient",
    ),
    connectionTypeLabel: t("settings.storage.googleWorkspace.connectionTypeLabel"),
    copyAuthLink: t("settings.storage.googleWorkspace.copyAuthLink"),
    copyAuthLinkTitle: t("settings.storage.googleWorkspace.copyAuthLinkTitle"),
    description: t("settings.storage.googleWorkspace.description"),
    failedToGenerateOAuthLink: t("settings.storage.googleWorkspace.failedToGenerateOAuthLink"),
    failedToTestConnection: t("settings.storage.googleWorkspace.failedToTestConnection"),
    fullWorkspace: t("settings.storage.googleWorkspace.fullWorkspace"),
    generating: t("settings.storage.googleWorkspace.generating"),
    gmailAccountsLabel: t("settings.storage.googleWorkspace.gmailAccountsLabel"),
    gmailNotConnected: t("settings.storage.googleWorkspace.gmailNotConnected"),
    gmailOnly: t("settings.storage.googleWorkspace.gmailOnly"),
    gmailOnlyRequiresOAuthClient: t(
      "settings.storage.googleWorkspace.gmailOnlyRequiresOAuthClient",
    ),
    googleAccountEmailHint: t("settings.storage.googleWorkspace.googleAccountEmailHint"),
    googleAccountEmailLabel: t("settings.storage.googleWorkspace.googleAccountEmailLabel"),
    googleAccountEmailPlaceholder: t(
      "settings.storage.googleWorkspace.googleAccountEmailPlaceholder",
    ),
    linkCopied: t("settings.storage.googleWorkspace.linkCopied"),
    linkCopiedHint: t("settings.storage.googleWorkspace.linkCopiedHint"),
    loadingSettings: t("settings.storage.googleWorkspace.loadingSettings"),
    missingScopesPrefix: t("settings.storage.googleWorkspace.missingScopesPrefix"),
    oauthCredentialsSavedNotConnected: t(
      "settings.storage.googleWorkspace.oauthCredentialsSavedNotConnected",
    ),
    oauthErrorPrefix: t("settings.storage.googleWorkspace.oauthErrorPrefix"),
    openGoogleCloudConsole: t("settings.storage.googleWorkspace.openGoogleCloudConsole"),
    refreshTokenLabel: t("settings.storage.googleWorkspace.refreshTokenLabel"),
    removeAccount: t("settings.storage.googleWorkspace.removeAccount"),
    scopesHint: t("settings.storage.googleWorkspace.scopesHint"),
    scopesLabel: t("settings.storage.googleWorkspace.scopesLabel"),
    setupStep1: t("settings.storage.googleWorkspace.setupStep1"),
    setupStep2After: t("settings.storage.googleWorkspace.setupStep2After"),
    setupStep2Before: t("settings.storage.googleWorkspace.setupStep2Before"),
    setupStep2Gmail: t("settings.storage.googleWorkspace.setupStep2Gmail"),
    setupStep2Middle: t("settings.storage.googleWorkspace.setupStep2Middle"),
    setupStep3: t("settings.storage.googleWorkspace.setupStep3"),
    setupStep4Before: t("settings.storage.googleWorkspace.setupStep4Before"),
    setupStep4Desktop: t("settings.storage.googleWorkspace.setupStep4Desktop"),
    setupStep4Middle: t("settings.storage.googleWorkspace.setupStep4Middle"),
    setupStep5: t("settings.storage.googleWorkspace.setupStep5"),
    tokenExpiresAtLabel: t("settings.storage.googleWorkspace.tokenExpiresAtLabel"),
    useAccount: t("settings.storage.googleWorkspace.useAccount"),
  };
  const storage = {
    accessToken: t("settings.storage.common.accessToken"),
    connectionFailedPrefix: t("settings.storage.common.connectionFailedPrefix"),
    enableIntegration: t("settings.storage.common.enableIntegration"),
    quickUsage: t("settings.storage.common.quickUsage"),
    refreshStatus: t("settings.storage.common.refreshStatus"),
    statusCheckPrefix: t("settings.storage.common.statusCheckPrefix"),
    statusChecking: t("settings.storage.common.statusChecking"),
    statusConfigured: t("settings.storage.common.statusConfigured"),
    statusNotConnected: t("settings.storage.common.statusNotConnected"),
    timeoutMs: t("settings.storage.common.timeoutMs"),
  };
  const common = {
    connected: t("settings.storage.common.connected"),
    testing: t("settings.mcp.actions.testing"),
    testConnection: t("settings.mcp.actions.testConnection"),
    saving: t("settings.mcp.actions.saving"),
    saveSettings: t("settings.mcp.actions.saveSettings"),
  };
  const [settings, setSettings] = useState<GoogleWorkspaceSettingsData | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    error?: string;
    name?: string;
    userId?: string;
    email?: string;
    missingScopes?: string[];
  } | null>(null);
  const [status, setStatus] = useState<{
    configured: boolean;
    connected: boolean;
    name?: string;
    error?: string;
    missingScopes?: string[];
    connectionMode?: GoogleWorkspaceConnectionMode;
  } | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [oauthBusy, setOauthBusy] = useState(false);
  const [oauthError, setOauthError] = useState<string | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const [linkBusy, setLinkBusy] = useState(false);
  const linkPollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    loadSettings();
    refreshStatus();
    return () => {
      if (linkPollRef.current !== null) {
        clearInterval(linkPollRef.current);
      }
    };
  }, []);

  const currentMode = useMemo<GoogleWorkspaceConnectionMode>(() => {
    return inferGoogleWorkspaceConnectionMode(settings?.connectionMode, settings?.scopes);
  }, [settings?.connectionMode, settings?.scopes]);

  const effectiveScopes = useMemo(
    () => mergeGoogleScopesForMode(settings?.scopes, currentMode),
    [currentMode, settings?.scopes],
  );

  const loadSettings = async () => {
    try {
      const loaded = await window.electronAPI.getGoogleWorkspaceSettings();
      const inferred = inferGoogleWorkspaceConnectionMode(loaded.connectionMode, loaded.scopes);
      const mode =
        inferred === "gmail" && !loaded.builtinOAuthClientAvailable && !loaded.clientId
          ? "workspace"
          : inferred;
      setSettings({
        ...loaded,
        connectionMode: mode,
        scopes: mergeGoogleScopesForMode(loaded.scopes, mode),
      });
    } catch (error) {
      logger.error("Failed to load Google Workspace settings:", error);
    }
  };

  const updateSettings = (updates: Partial<GoogleWorkspaceSettingsData>) => {
    if (!settings) return;
    setSettings({ ...settings, ...updates });
  };

  const setConnectionMode = (connectionMode: GoogleWorkspaceConnectionMode) => {
    if (!settings) return;
    const activeEmail = normalizeGoogleAccountEmail(settings.activeAccountEmail);
    const accounts = (settings.accounts || []).map((account) =>
      normalizeGoogleAccountEmail(account.email) === activeEmail
        ? {
            ...account,
            connectionMode,
            scopes: mergeGoogleScopesForMode(
              connectionMode === "workspace"
                ? GOOGLE_WORKSPACE_DEFAULT_SCOPES
                : GMAIL_DEFAULT_SCOPES,
              connectionMode,
            ),
          }
        : account,
    );
    setSettings({
      ...settings,
      accounts,
      connectionMode,
      scopes: mergeGoogleScopesForMode(
        connectionMode === "workspace" ? GOOGLE_WORKSPACE_DEFAULT_SCOPES : GMAIL_DEFAULT_SCOPES,
        connectionMode,
      ),
    });
    setOauthError(null);
    setTestResult(null);
  };

  const buildPayload = (overrides: Partial<GoogleWorkspaceSettingsData> = {}) => {
    const mode = overrides.connectionMode ?? currentMode;
    return {
      ...settings!,
      ...overrides,
      enabled: overrides.enabled ?? true,
      connectionMode: mode,
      scopes: mergeGoogleScopesForMode(overrides.scopes ?? settings?.scopes, mode),
    };
  };

  const handleSelectAccount = async (email: string) => {
    if (!settings) return;
    const account = (settings.accounts || []).find(
      (item) => normalizeGoogleAccountEmail(item.email) === normalizeGoogleAccountEmail(email),
    );
    if (!account) return;
    const mode = inferGoogleWorkspaceConnectionMode(account.connectionMode, account.scopes);
    const payload = {
      ...settings,
      activeAccountEmail: normalizeGoogleAccountEmail(account.email),
      connectionMode: mode,
      accessToken: account.accessToken,
      refreshToken: account.refreshToken,
      tokenExpiresAt: account.tokenExpiresAt,
      scopes: mergeGoogleScopesForMode(account.scopes, mode),
      loginHint: account.email,
    };
    setSettings(payload);
    await window.electronAPI.saveGoogleWorkspaceSettings(payload);
    await refreshStatus();
  };

  const handleRemoveAccount = async (email: string) => {
    if (!settings) return;
    const payload = removeGoogleWorkspaceAccount(settings, email);
    await window.electronAPI.saveGoogleWorkspaceSettings(payload);
    setSettings(payload);
    await refreshStatus();
  };

  const getLegacyConnectedAccountEmail = () =>
    normalizeGoogleAccountEmail(status?.name) ||
    normalizeGoogleAccountEmail(status?.connected ? settings?.loginHint : undefined);

  const materializeLegacyConnectedAccount = (
    baseSettings: GoogleWorkspaceSettingsData,
  ): GoogleWorkspaceSettingsData => {
    if (baseSettings.accounts?.length) return baseSettings;
    if (!baseSettings.accessToken && !baseSettings.refreshToken) return baseSettings;
    const email = getLegacyConnectedAccountEmail();
    if (!email) return baseSettings;
    return upsertGoogleWorkspaceAccount(baseSettings, {
      email,
      name: email,
      accessToken: baseSettings.accessToken,
      refreshToken: baseSettings.refreshToken,
      tokenExpiresAt: baseSettings.tokenExpiresAt,
      scopes: baseSettings.scopes,
      connectionMode: currentMode,
      connectedAt: Date.now(),
    });
  };

  const hasStoredOrLegacyConnection = () =>
    Boolean(settings?.accounts?.length || settings?.accessToken || settings?.refreshToken);

  const handleSave = async () => {
    if (!settings) return;
    setSaving(true);
    setTestResult(null);
    try {
      const payload = buildPayload({ enabled: settings.enabled });
      await window.electronAPI.saveGoogleWorkspaceSettings(payload);
      setSettings(payload);
      await refreshStatus();
    } catch (error) {
      logger.error("Failed to save Google Workspace settings:", error);
    } finally {
      setSaving(false);
    }
  };

  const refreshStatus = async () => {
    try {
      setStatusLoading(true);
      const result = await window.electronAPI.getGoogleWorkspaceStatus();
      setStatus(result);
    } catch (error) {
      logger.error("Failed to load Google Workspace status:", error);
    } finally {
      setStatusLoading(false);
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const result = await window.electronAPI.testGoogleWorkspaceConnection();
      setTestResult(result);
      await refreshStatus();
    } catch (error: Any) {
      setTestResult({
        success: false,
        error: error.message || emit("settings.storage.googleWorkspace.failedToTestConnection"),
      });
    } finally {
      setTesting(false);
    }
  };

  const hasOAuthClient = () => Boolean(settings?.builtinOAuthClientAvailable || settings?.clientId);

  const ensureOAuthClient = (action: string) => {
    if (hasOAuthClient()) return true;
    setOauthError(emit("settings.storage.googleWorkspace.ensureOAuthClientMessage", { action }));
    return false;
  };

  const handleOAuthConnect = async () => {
    if (
      !settings ||
      !ensureOAuthClient(
        emit("settings.storage.googleWorkspace.connectAction", { mode: modeLabel(currentMode) }),
      )
    )
      return;

    setOauthBusy(true);
    setOauthError(null);

    try {
      const scopes = mergeGoogleScopesForMode(settings.scopes, currentMode);
      const result = await window.electronAPI.startGoogleWorkspaceOAuth({
        clientId: settings.clientId || undefined,
        clientSecret: settings.clientId ? settings.clientSecret || undefined : undefined,
        scopes,
        connectionMode: currentMode,
        loginHint: hasStoredOrLegacyConnection() ? undefined : settings.loginHint || undefined,
      });

      const tokenExpiresAt = result.expiresIn ? Date.now() + result.expiresIn * 1000 : undefined;
      const baseSettings = materializeLegacyConnectedAccount(settings);
      const email =
        normalizeGoogleAccountEmail(result.email) ||
        normalizeGoogleAccountEmail(settings.loginHint);
      const payload = email
        ? upsertGoogleWorkspaceAccount(baseSettings, {
            email,
            name: result.email,
            accessToken: result.accessToken,
            refreshToken: result.refreshToken,
            tokenExpiresAt,
            scopes: result.scopes || scopes,
            connectionMode: currentMode,
            connectedAt: Date.now(),
          })
        : {
            ...baseSettings,
            enabled: true,
            accessToken: result.accessToken,
            refreshToken: result.refreshToken || settings.refreshToken,
            tokenExpiresAt,
            scopes: result.scopes || scopes,
          };

      await window.electronAPI.saveGoogleWorkspaceSettings(payload);
      setSettings(payload);
      await refreshStatus();
    } catch (error: Any) {
      setOauthError(
        error.message ||
          emit("settings.storage.googleWorkspace.oauthFailed", { mode: modeLabel(currentMode) }),
      );
    } finally {
      setOauthBusy(false);
    }
  };

  const handleCopyLink = async () => {
    if (
      !settings ||
      !ensureOAuthClient(
        emit("settings.storage.googleWorkspace.copyAuthLinkAction", {
          mode: modeLabel(currentMode),
        }),
      )
    )
      return;

    setLinkBusy(true);
    setLinkCopied(false);
    setOauthError(null);

    try {
      const scopes = mergeGoogleScopesForMode(settings.scopes, currentMode);
      const { url } = await window.electronAPI.getGoogleWorkspaceOAuthLink({
        clientId: settings.clientId || undefined,
        clientSecret: settings.clientId ? settings.clientSecret || undefined : undefined,
        scopes,
        connectionMode: currentMode,
        loginHint: hasStoredOrLegacyConnection() ? undefined : settings.loginHint || undefined,
      });
      await navigator.clipboard.writeText(url);
      setLinkCopied(true);
      if (linkPollRef.current !== null) {
        clearInterval(linkPollRef.current);
      }
      linkPollRef.current = setInterval(async () => {
        const nextStatus = await window.electronAPI.getGoogleWorkspaceStatus();
        if (nextStatus?.connected) {
          if (linkPollRef.current !== null) {
            clearInterval(linkPollRef.current);
            linkPollRef.current = null;
          }
          setStatus(nextStatus);
          await loadSettings();
        }
      }, 2000);
      setTimeout(
        () => {
          if (linkPollRef.current !== null) {
            clearInterval(linkPollRef.current);
            linkPollRef.current = null;
          }
        },
        5 * 60 * 1000,
      );
    } catch (error: Any) {
      setOauthError(
        error.message || emit("settings.storage.googleWorkspace.failedToGenerateOAuthLink"),
      );
    } finally {
      setLinkBusy(false);
    }
  };

  if (!settings) {
    return (
      <div className="settings-loading" lang={language}>
        {copy.loadingSettings}
      </div>
    );
  }

  const connectedLabel = status?.connected
    ? t("settings.storage.common.connectedAs", { name: status.name || "" })
    : "";
  const accounts = settings.accounts || [];
  const activeAccountEmail = normalizeGoogleAccountEmail(settings.activeAccountEmail);
  const legacyConnectedEmail = accounts.length === 0 ? getLegacyConnectedAccountEmail() : undefined;
  const hasConnectedAccount = accounts.length > 0 || Boolean(legacyConnectedEmail);
  const hasOfficialOAuthClient = Boolean(settings.builtinOAuthClientAvailable);
  const statusLabel = !status?.configured
    ? storage.statusNotConnected
    : status.connected
      ? common.connected
      : storage.statusConfigured;

  const statusClass = !status?.configured
    ? "missing"
    : status.connected
      ? "connected"
      : "configured";

  return (
    <div className="google-workspace-settings" lang={language}>
      <div className="settings-section">
        <div className="settings-section-header">
          <div className="settings-title-with-badge">
            <h3>{copy.connectHeading}</h3>
            {status && (
              <span
                className={`google-workspace-status-badge ${statusClass}`}
                title={
                  !status.configured
                    ? copy.gmailNotConnected
                    : status.connected
                      ? connectedLabel || common.connected
                      : copy.oauthCredentialsSavedNotConnected
                }
              >
                {statusLabel}
              </span>
            )}
            {statusLoading && !status && (
              <span className="google-workspace-status-badge configured">
                {storage.statusChecking}
              </span>
            )}
          </div>
          <button className="btn-secondary btn-sm" onClick={refreshStatus} disabled={statusLoading}>
            {statusLoading ? storage.statusChecking : storage.refreshStatus}
          </button>
        </div>

        <p className="settings-description">{copy.description}</p>

        {hasConnectedAccount && (
          <div className="settings-field">
            <label>{copy.gmailAccountsLabel}</label>
            <div className="google-workspace-account-list">
              {legacyConnectedEmail && (
                <div className="google-workspace-account-row">
                  <div>
                    <strong>{legacyConnectedEmail}</strong>
                    <p className="settings-hint">{copy.activeAccount}</p>
                  </div>
                </div>
              )}
              {accounts.map((account) => {
                const email = normalizeGoogleAccountEmail(account.email) || account.email;
                const isActive = email === activeAccountEmail;
                return (
                  <div className="google-workspace-account-row" key={email}>
                    <div>
                      <strong>{account.email}</strong>
                      <p className="settings-hint">
                        {isActive ? copy.activeAccount : copy.connectedAccount}
                      </p>
                    </div>
                    <div className="settings-actions">
                      {!isActive && (
                        <button
                          className="btn-secondary btn-sm"
                          type="button"
                          onClick={() => handleSelectAccount(account.email)}
                        >
                          {copy.useAccount}
                        </button>
                      )}
                      <button
                        className="btn-secondary btn-sm"
                        type="button"
                        onClick={() => handleRemoveAccount(account.email)}
                      >
                        {copy.removeAccount}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="settings-field">
          <label>{copy.connectionTypeLabel}</label>
          <div className="settings-actions">
            <button
              className={currentMode === "gmail" ? "btn-primary btn-sm" : "btn-secondary btn-sm"}
              onClick={() => setConnectionMode("gmail")}
              type="button"
              disabled={!settings?.builtinOAuthClientAvailable && !settings?.clientId}
              title={
                !settings?.builtinOAuthClientAvailable && !settings?.clientId
                  ? copy.gmailOnlyRequiresOAuthClient
                  : undefined
              }
            >
              {copy.gmailOnly}
            </button>
            <button
              className={
                currentMode === "workspace" ? "btn-primary btn-sm" : "btn-secondary btn-sm"
              }
              onClick={() => setConnectionMode("workspace")}
              type="button"
            >
              {copy.fullWorkspace}
            </button>
          </div>
          <p className="settings-hint">
            {!settings?.clientId
              ? copy.connectionTypeHintNoClient
              : copy.connectionTypeHintWithClient}
          </p>
        </div>

        {status?.error && (
          <p className="settings-hint">
            {storage.statusCheckPrefix}
            {status.error}
          </p>
        )}
        {status?.missingScopes?.length ? (
          <p className="settings-hint">
            {copy.missingScopesPrefix}
            {status.missingScopes.join(", ")}
          </p>
        ) : null}
        {oauthError && (
          <p className="settings-hint">
            {copy.oauthErrorPrefix}
            {oauthError}
          </p>
        )}
        {linkCopied && <p className="settings-hint">{copy.linkCopiedHint}</p>}

        <div className="settings-actions">
          <button
            className="btn-secondary btn-sm"
            onClick={handleCopyLink}
            disabled={linkBusy || oauthBusy}
            title={copy.copyAuthLinkTitle}
          >
            {linkBusy ? copy.generating : linkCopied ? copy.linkCopied : copy.copyAuthLink}
          </button>
          <button
            className="btn-primary btn-sm"
            onClick={handleOAuthConnect}
            disabled={oauthBusy || linkBusy}
          >
            {oauthBusy
              ? copy.connecting
              : hasConnectedAccount
                ? t("settings.storage.googleWorkspace.addAccount", { mode: modeLabel(currentMode) })
                : t("settings.storage.googleWorkspace.connectMode", {
                    mode: modeLabel(currentMode),
                  })}
          </button>
        </div>
      </div>

      <details className="settings-section" open={!hasOAuthClient()}>
        <summary>
          <h4>{copy.advancedOAuthSetup}</h4>
        </summary>

        <p className="settings-description">
          {hasOfficialOAuthClient
            ? copy.advancedDescriptionOfficial
            : copy.advancedDescriptionNoOfficial}
        </p>

        <div className="settings-actions">
          <button
            className="btn-secondary btn-sm"
            onClick={() =>
              window.electronAPI.openExternal("https://console.cloud.google.com/apis/credentials")
            }
          >
            {copy.openGoogleCloudConsole}
          </button>
        </div>

        <ol className="settings-setup-steps">
          <li>{copy.setupStep1}</li>
          <li>
            {copy.setupStep2Before}
            <strong>{copy.setupStep2Gmail}</strong>
            {copy.setupStep2Middle}
            {copy.setupStep2After}
          </li>
          <li>{copy.setupStep3}</li>
          <li>
            {copy.setupStep4Before}
            <strong>{copy.setupStep4Desktop}</strong>
            {copy.setupStep4Middle}
            <br />
            <code>http://127.0.0.1:18766/oauth/callback</code>
          </li>
          <li>{copy.setupStep5}</li>
        </ol>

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
          <label>{copy.clientIdLabel}</label>
          <input
            type="text"
            className="settings-input"
            placeholder={copy.clientIdPlaceholder}
            value={settings.clientId || ""}
            onChange={(e) => updateSettings({ clientId: e.target.value || undefined })}
          />
        </div>

        <div className="settings-field">
          <label>{copy.clientSecretLabel}</label>
          <input
            type="password"
            className="settings-input"
            placeholder={copy.clientSecretPlaceholder}
            value={settings.clientSecret || ""}
            onChange={(e) => updateSettings({ clientSecret: e.target.value || undefined })}
          />
        </div>

        <div className="settings-field">
          <label>{copy.googleAccountEmailLabel}</label>
          <input
            type="email"
            className="settings-input"
            placeholder={copy.googleAccountEmailPlaceholder}
            value={settings.loginHint || ""}
            onChange={(e) => updateSettings({ loginHint: e.target.value || undefined })}
          />
          <p className="settings-hint">{copy.googleAccountEmailHint}</p>
        </div>

        <div className="settings-field">
          <label>{copy.scopesLabel}</label>
          <textarea
            className="settings-input"
            rows={4}
            value={effectiveScopes.join(" ")}
            onChange={(e) => updateSettings({ scopes: textToScopes(e.target.value) })}
          />
          <p className="settings-hint">{copy.scopesHint}</p>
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
        </div>

        <div className="settings-field">
          <label>{copy.refreshTokenLabel}</label>
          <input
            type="password"
            className="settings-input"
            placeholder={copy.accessTokenPlaceholder}
            value={settings.refreshToken || ""}
            onChange={(e) => updateSettings({ refreshToken: e.target.value || undefined })}
          />
        </div>

        <div className="settings-field">
          <label>{copy.tokenExpiresAtLabel}</label>
          <input
            type="number"
            className="settings-input"
            min={0}
            value={settings.tokenExpiresAt ?? ""}
            onChange={(e) =>
              updateSettings({ tokenExpiresAt: Number(e.target.value) || undefined })
            }
          />
        </div>

        <div className="settings-field">
          <label>{storage.timeoutMs}</label>
          <input
            type="number"
            className="settings-input"
            min={1000}
            max={120000}
            value={settings.timeoutMs ?? DEFAULT_TIMEOUT_MS}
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
      </details>

      <div className="settings-section">
        <h4>{storage.quickUsage}</h4>
        <pre className="settings-info-box">{`// Find the latest received Gmail message
gmail_action({
  action: "list_messages",
  query: "in:inbox -in:trash",
  label_ids: ["INBOX"],
  page_size: 1
});

// Read a shortlisted message
gmail_action({
  action: "get_message",
  message_id: "<message id>"
});

// Full Workspace mode also enables:
google_drive_action({ action: "list_files", page_size: 10 });
calendar_action({ action: "list_events", max_results: 10 });`}</pre>
      </div>
    </div>
  );
}
