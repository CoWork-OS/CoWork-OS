import {
  SALESFORCE_OBJECTS,
  parseSalesforceMappings,
  salesforceOrigin,
  type SalesforceSetup,
} from "../../shared/salesforce";
import "./SalesforceSetup.css";
import { ModalDialog } from "./ModalDialog";
import { useMemo, useState } from "react";
import { invokeMcpApi } from "../host/browser-mcp-bridge";
import {
  GOOGLE_SCOPE_CONTACTS_READONLY,
  GOOGLE_SCOPE_MEET_READONLY,
} from "../../shared/google-workspace";
import { useTranslation } from "../i18n/useTranslation";
import { translate } from "../i18n/catalog";
import { getLanguage } from "../i18n";

export type ConnectorProvider = "salesforce" | "jira" | "hubspot" | "zendesk" | "google-workspace";

interface ConnectorSetupModalProps {
  provider: ConnectorProvider;
  serverId: string;
  serverName: string;
  initialEnv?: Record<string, string>;
  onClose: () => void;
  onSaved: () => void;
}

interface JiraResource {
  id: string;
  name: string;
  url: string;
  scopes?: string[];
}

export function ConnectorSetupModal({
  provider,
  serverId,
  serverName,
  initialEnv = {},
  onClose,
  onSaved,
}: ConnectorSetupModalProps) {
  const { language, t } = useTranslation();
  const emit = (key: string, params?: Record<string, string | number>) =>
    (translate as (l: string, k: string, p?: Record<string, string | number>) => string)(
      getLanguage(),
      key,
      params,
    );
  const [mode, setMode] = useState<"oauth" | "manual">(
    provider === "salesforce" &&
      (window.coworkBrowserHost ||
        (initialEnv.SALESFORCE_ACCESS_TOKEN && !initialEnv.SALESFORCE_REFRESH_TOKEN))
      ? "manual"
      : "oauth",
  );
  const [saving, setSaving] = useState(false);
  const [oauthBusy, setOauthBusy] = useState(false);
  const [oauthError, setOauthError] = useState<string | null>(null);

  const sfConfigured = Boolean(
    initialEnv.SALESFORCE_ACCESS_TOKEN || initialEnv.SALESFORCE_REFRESH_TOKEN,
  );
  const savedAccess = initialEnv.SALESFORCE_ACCESS_MODE ?? (sfConfigured ? "write" : "guided");
  const [sfAccess, setSfAccess] = useState<SalesforceSetup["accessMode"]>(
    savedAccess === "write" || savedAccess === "read" ? savedAccess : "guided",
  );
  const [sfObjects, setSfObjects] = useState(() => {
    const saved = initialEnv.SALESFORCE_GUIDED_OBJECTS?.split(",").map((key) => key.trim());
    return SALESFORCE_OBJECTS.filter((key) => !saved || saved.includes(key));
  });
  const [sfCustom, setSfCustom] = useState(initialEnv.SALESFORCE_CUSTOM_OBJECTS || "");
  let sfMappingError = "";
  try {
    parseSalesforceMappings(sfCustom);
  } catch (error) {
    sfMappingError = (error as Error).message;
  }
  const sfInvalid = sfAccess === "guided" && (!sfObjects.length || !!sfMappingError);

  // Salesforce fields
  const [sfClientId, setSfClientId] = useState(initialEnv.SALESFORCE_CLIENT_ID || "");
  const [sfClientSecret, setSfClientSecret] = useState(initialEnv.SALESFORCE_CLIENT_SECRET || "");
  const [sfLoginUrl, setSfLoginUrl] = useState(
    initialEnv.SALESFORCE_LOGIN_URL || "https://login.salesforce.com",
  );
  const [sfScopes, setSfScopes] = useState("api refresh_token");
  const [sfInstanceUrl, setSfInstanceUrl] = useState(initialEnv.SALESFORCE_INSTANCE_URL || "");
  const [sfAccessToken, setSfAccessToken] = useState(
    initialEnv.SALESFORCE_REFRESH_TOKEN ? "" : initialEnv.SALESFORCE_ACCESS_TOKEN || "",
  );

  // Jira fields
  const [jiraClientId, setJiraClientId] = useState(initialEnv.JIRA_CLIENT_ID || "");
  const [jiraClientSecret, setJiraClientSecret] = useState(initialEnv.JIRA_CLIENT_SECRET || "");
  const [jiraScopes, setJiraScopes] = useState(
    "read:jira-user read:jira-work write:jira-work offline_access",
  );
  const [jiraBaseUrl, setJiraBaseUrl] = useState(initialEnv.JIRA_BASE_URL || "");
  const [jiraEmail, setJiraEmail] = useState(initialEnv.JIRA_EMAIL || "");
  const [jiraApiToken, setJiraApiToken] = useState(initialEnv.JIRA_API_TOKEN || "");
  const [jiraResources, setJiraResources] = useState<JiraResource[]>([]);
  const [selectedJiraResourceId, setSelectedJiraResourceId] = useState("");
  const [jiraOauthTokens, setJiraOauthTokens] = useState<{
    accessToken: string;
    refreshToken?: string;
  } | null>(null);

  // HubSpot fields
  const [hubspotClientId, setHubspotClientId] = useState(initialEnv.HUBSPOT_CLIENT_ID || "");
  const [hubspotClientSecret, setHubspotClientSecret] = useState(
    initialEnv.HUBSPOT_CLIENT_SECRET || "",
  );
  const [hubspotScopes, setHubspotScopes] = useState(
    "crm.objects.contacts.read crm.objects.contacts.write crm.objects.companies.read crm.objects.companies.write crm.objects.deals.read crm.objects.deals.write",
  );
  const [hubspotAccessToken, setHubspotAccessToken] = useState(
    initialEnv.HUBSPOT_ACCESS_TOKEN || "",
  );

  // Zendesk fields
  const [zendeskSubdomain, setZendeskSubdomain] = useState(initialEnv.ZENDESK_SUBDOMAIN || "");
  const [zendeskClientId, setZendeskClientId] = useState(initialEnv.ZENDESK_CLIENT_ID || "");
  const [zendeskClientSecret, setZendeskClientSecret] = useState(
    initialEnv.ZENDESK_CLIENT_SECRET || "",
  );
  const [zendeskScopes, setZendeskScopes] = useState("read write");
  const [zendeskEmail, setZendeskEmail] = useState(initialEnv.ZENDESK_EMAIL || "");
  const [zendeskApiToken, setZendeskApiToken] = useState(initialEnv.ZENDESK_API_TOKEN || "");
  const [zendeskAccessToken, setZendeskAccessToken] = useState(
    initialEnv.ZENDESK_ACCESS_TOKEN || "",
  );

  // Google fields (single Google Workspace MCP connector)
  const [googleClientId, setGoogleClientId] = useState(initialEnv.GOOGLE_CLIENT_ID || "");
  const [googleClientSecret, setGoogleClientSecret] = useState(
    initialEnv.GOOGLE_CLIENT_SECRET || "",
  );
  const [googleAccessToken, setGoogleAccessToken] = useState(initialEnv.GOOGLE_ACCESS_TOKEN || "");
  const [googleRefreshToken, setGoogleRefreshToken] = useState(
    initialEnv.GOOGLE_REFRESH_TOKEN || "",
  );
  const [googleContactsEnabled, setGoogleContactsEnabled] = useState(
    (initialEnv.GOOGLE_SCOPES || "").split(/\s+/).includes(GOOGLE_SCOPE_CONTACTS_READONLY),
  );
  const [googleMeetEnabled, setGoogleMeetEnabled] = useState(
    (initialEnv.GOOGLE_SCOPES || "").split(/\s+/).includes(GOOGLE_SCOPE_MEET_READONLY),
  );

  const isSalesforce = provider === "salesforce";
  const isJira = provider === "jira";
  const isHubSpot = provider === "hubspot";
  const isZendesk = provider === "zendesk";
  const isGoogle = provider === "google-workspace";

  const selectedJiraResource = useMemo(() => {
    if (!selectedJiraResourceId) return null;
    return jiraResources.find((resource) => resource.id === selectedJiraResourceId) || null;
  }, [jiraResources, selectedJiraResourceId]);

  const parseScopes = (value: string) =>
    value
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

  const sanitizeEnv = (env: Record<string, string | undefined>): Record<string, string> => {
    const merged: Record<string, string> = { ...initialEnv };
    Object.entries(env).forEach(([key, value]) => {
      if (value === undefined || value === "") {
        delete merged[key];
        return;
      }
      merged[key] = value;
    });
    return merged;
  };

  const reconnectServer = async () => {
    try {
      await invokeMcpApi("disconnectMCPServer", serverId);
    } catch (error) {
      // Do not report a scope change as active if the old process may still be running.
      if (isSalesforce) throw error;
    }
    await invokeMcpApi("connectMCPServer", serverId);
  };

  const saveEnv = async (env: Record<string, string | undefined>) => {
    setSaving(true);
    try {
      const merged = sanitizeEnv(env);
      if (isSalesforce) {
        if (sfInvalid) throw new Error(sfMappingError || "Select at least one Salesforce object.");
        merged.SALESFORCE_INSTANCE_URL = salesforceOrigin(merged.SALESFORCE_INSTANCE_URL);
        merged.SALESFORCE_ACCESS_MODE = sfAccess;
        merged.SALESFORCE_CUSTOM_OBJECTS = sfMappingError ? "" : sfCustom.trim();
        if (sfObjects.length) merged.SALESFORCE_GUIDED_OBJECTS = sfObjects.join(",");
        else delete merged.SALESFORCE_GUIDED_OBJECTS;
      }
      await invokeMcpApi("updateMCPServer", serverId, {
        env: merged,
        ...(isSalesforce ? { enabled: true } : {}),
      });
      await reconnectServer();
      onSaved();
      onClose();
    } catch (error: Any) {
      setOauthError(
        error.message || emit("settings.connectors.components.modal.failedToSaveCredentials"),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSalesforceOAuth = async () => {
    setOauthBusy(true);
    setOauthError(null);
    try {
      await window.electronAPI.authorizeSalesforce({
        serverId,
        clientId: sfClientId,
        clientSecret: sfClientSecret,
        scopes: parseScopes(sfScopes),
        loginUrl: salesforceOrigin(sfLoginUrl),
        accessMode: sfAccess,
        objects: sfObjects,
        customObjects: sfMappingError ? "" : sfCustom.trim(),
      });
      await reconnectServer();
      onSaved();
      onClose();
    } catch (error: Any) {
      setOauthError(
        error.message || emit("settings.connectors.components.modal.salesforceOAuthFailed"),
      );
    } finally {
      setOauthBusy(false);
    }
  };

  const handleJiraOAuth = async () => {
    setOauthBusy(true);
    setOauthError(null);
    try {
      const result = await window.electronAPI.startConnectorOAuth({
        provider: "jira",
        clientId: jiraClientId,
        clientSecret: jiraClientSecret,
        scopes: parseScopes(jiraScopes),
      });

      const resources = result.resources || [];
      setJiraResources(resources);
      if (resources.length === 0) {
        setOauthError(emit("settings.connectors.components.modal.noJiraSites"));
        return;
      }
      if (resources.length === 1) {
        setSelectedJiraResourceId(resources[0].id);
      }
      setJiraOauthTokens({ accessToken: result.accessToken, refreshToken: result.refreshToken });
    } catch (error: Any) {
      setOauthError(error.message || emit("settings.connectors.components.modal.jiraOAuthFailed"));
    } finally {
      setOauthBusy(false);
    }
  };

  const handleHubSpotOAuth = async () => {
    setOauthBusy(true);
    setOauthError(null);
    try {
      const result = await window.electronAPI.startConnectorOAuth({
        provider: "hubspot",
        clientId: hubspotClientId,
        clientSecret: hubspotClientSecret,
        scopes: parseScopes(hubspotScopes),
      });

      await saveEnv({
        HUBSPOT_ACCESS_TOKEN: result.accessToken,
        HUBSPOT_REFRESH_TOKEN: result.refreshToken || "",
        HUBSPOT_CLIENT_ID: hubspotClientId,
        HUBSPOT_CLIENT_SECRET: hubspotClientSecret,
      });
    } catch (error: Any) {
      setOauthError(
        error.message || emit("settings.connectors.components.modal.hubspotOAuthFailed"),
      );
    } finally {
      setOauthBusy(false);
    }
  };

  const handleZendeskOAuth = async () => {
    setOauthBusy(true);
    setOauthError(null);
    try {
      const result = await window.electronAPI.startConnectorOAuth({
        provider: "zendesk",
        clientId: zendeskClientId,
        clientSecret: zendeskClientSecret,
        scopes: parseScopes(zendeskScopes),
        subdomain: zendeskSubdomain,
      });

      await saveEnv({
        ZENDESK_SUBDOMAIN: zendeskSubdomain,
        ZENDESK_ACCESS_TOKEN: result.accessToken,
        ZENDESK_REFRESH_TOKEN: result.refreshToken || "",
        ZENDESK_CLIENT_ID: zendeskClientId,
        ZENDESK_CLIENT_SECRET: zendeskClientSecret,
        ZENDESK_EMAIL: "",
        ZENDESK_API_TOKEN: "",
      });
    } catch (error: Any) {
      setOauthError(
        error.message || emit("settings.connectors.components.modal.zendeskOAuthFailed"),
      );
    } finally {
      setOauthBusy(false);
    }
  };

  const handleGoogleOAuth = async () => {
    setOauthBusy(true);
    setOauthError(null);
    try {
      const result = await window.electronAPI.startConnectorOAuth({
        provider: "google-workspace",
        clientId: googleClientId,
        clientSecret: googleClientSecret,
        scopes: [
          ...(googleContactsEnabled ? [GOOGLE_SCOPE_CONTACTS_READONLY] : []),
          ...(googleMeetEnabled ? [GOOGLE_SCOPE_MEET_READONLY] : []),
        ],
      });
      await saveEnv({
        GOOGLE_ACCESS_TOKEN: result.accessToken,
        GOOGLE_REFRESH_TOKEN: result.refreshToken || "",
        GOOGLE_CLIENT_ID: googleClientId,
        GOOGLE_CLIENT_SECRET: googleClientSecret,
        GOOGLE_SCOPES: result.scopes?.join(" ") || "",
      });
    } catch (error: Any) {
      setOauthError(
        error.message || emit("settings.connectors.components.modal.googleOAuthFailed"),
      );
    } finally {
      setOauthBusy(false);
    }
  };

  const handleManualSave = async () => {
    if (isSalesforce) {
      await saveEnv({
        SALESFORCE_INSTANCE_URL: sfInstanceUrl,
        SALESFORCE_ACCESS_TOKEN: sfAccessToken,
        SALESFORCE_REFRESH_TOKEN: "",
        SALESFORCE_CLIENT_ID: "",
        SALESFORCE_CLIENT_SECRET: "",
      });
    } else if (isJira) {
      await saveEnv({
        JIRA_BASE_URL: jiraBaseUrl,
        JIRA_EMAIL: jiraEmail,
        JIRA_API_TOKEN: jiraApiToken,
        JIRA_ACCESS_TOKEN: "",
        JIRA_REFRESH_TOKEN: "",
        JIRA_CLIENT_ID: "",
        JIRA_CLIENT_SECRET: "",
      });
    } else if (isHubSpot) {
      await saveEnv({
        HUBSPOT_ACCESS_TOKEN: hubspotAccessToken,
        HUBSPOT_REFRESH_TOKEN: "",
      });
    } else if (isZendesk) {
      await saveEnv({
        ZENDESK_SUBDOMAIN: zendeskSubdomain,
        ZENDESK_EMAIL: zendeskEmail,
        ZENDESK_API_TOKEN: zendeskApiToken,
        ZENDESK_ACCESS_TOKEN: zendeskAccessToken,
        ZENDESK_REFRESH_TOKEN: "",
        ZENDESK_CLIENT_ID: "",
        ZENDESK_CLIENT_SECRET: "",
      });
    } else if (isGoogle) {
      await saveEnv({
        GOOGLE_ACCESS_TOKEN: googleAccessToken,
        GOOGLE_REFRESH_TOKEN: googleRefreshToken,
      });
    }
  };

  const handleJiraOauthSave = async () => {
    if (!jiraOauthTokens || !selectedJiraResource) {
      setOauthError(emit("settings.connectors.components.modal.selectJiraSiteFirst"));
      return;
    }
    const cloudBase = `https://api.atlassian.com/ex/jira/${selectedJiraResource.id}`;
    await saveEnv({
      JIRA_BASE_URL: cloudBase,
      JIRA_ACCESS_TOKEN: jiraOauthTokens.accessToken,
      JIRA_REFRESH_TOKEN: jiraOauthTokens.refreshToken || "",
      JIRA_CLIENT_ID: jiraClientId,
      JIRA_CLIENT_SECRET: jiraClientSecret,
      JIRA_EMAIL: "",
      JIRA_API_TOKEN: "",
    });
  };

  return (
    <div className="mcp-modal-overlay" onClick={onClose} lang={language}>
      <ModalDialog
        onClose={onClose}
        aria-label={t("settings.connectors.components.modal.setupAria", { serverName })}
        className={
          isSalesforce
            ? "mcp-modal connector-setup-modal salesforce-setup"
            : "mcp-modal connector-setup-modal"
        }
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mcp-modal-header">
          <div className="registry-details-title">
            <h3>{t("settings.connectors.components.modal.setupHeading", { serverName })}</h3>
          </div>
          <button className="mcp-modal-close" onClick={onClose}>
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
          {isSalesforce && (
            <fieldset className="settings-field salesforce-access" disabled={saving || oauthBusy}>
              <label htmlFor="salesforce-access">CRM access</label>
              <select
                id="salesforce-access"
                className="settings-input"
                value={sfAccess}
                onChange={(event) =>
                  setSfAccess(event.target.value as SalesforceSetup["accessMode"])
                }
              >
                <option value="guided">Guided reads</option>
                <option value="read">All reads, including SOQL</option>
                <option value="write">All reads, create and update</option>
              </select>
              {sfAccess === "guided" ? (
                <>
                  <p className="settings-hint">
                    Choose objects for lookups, account briefs and work queues. Custom queries and
                    writes are off.
                  </p>
                  <div className="salesforce-objects">
                    {SALESFORCE_OBJECTS.map((object) => (
                      <label key={object}>
                        <input
                          type="checkbox"
                          checked={sfObjects.includes(object)}
                          onChange={(event) =>
                            setSfObjects(
                              event.target.checked
                                ? [...sfObjects, object]
                                : sfObjects.filter((item) => item !== object),
                            )
                          }
                        />
                        {object}
                      </label>
                    ))}
                  </div>
                  {!sfObjects.length && <p role="alert">Select at least one object.</p>}
                  <details open={sfCustom.length > 0 || undefined}>
                    <summary>Custom objects for search</summary>
                    <p className="settings-hint">
                      Enter one object per line. Search includes its ID, name and the fields you
                      list.
                    </p>
                    <textarea
                      aria-label="Custom Salesforce objects and fields"
                      rows={3}
                      maxLength={500}
                      placeholder="Subscription__c: Status__c, RenewalDate__c"
                      value={sfCustom}
                      onChange={(event) => setSfCustom(event.target.value)}
                    />
                    {sfMappingError && <p role="alert">{sfMappingError}</p>}
                  </details>
                </>
              ) : (
                <p className="settings-hint">
                  Queries can read any object and field available to the connected Salesforce user.{" "}
                  {sfAccess === "write"
                    ? "Record changes follow CoWork approval rules."
                    : "Writes are off."}
                </p>
              )}
              {sfConfigured && (
                <button
                  className="button-secondary button-small"
                  disabled={sfInvalid}
                  onClick={() => saveEnv({})}
                >
                  Save access and reconnect
                </button>
              )}
            </fieldset>
          )}
          <div className="settings-field">
            <label>{t("settings.connectors.components.modal.setupMethod")}</label>
            <div className="connector-mode-toggle">
              <button
                className={`button-small ${mode === "oauth" ? "button-primary" : "button-secondary"}`}
                disabled={isSalesforce && window.coworkBrowserHost === true}
                onClick={() => setMode("oauth")}
              >
                OAuth
              </button>
              <button
                className={`button-small ${mode === "manual" ? "button-primary" : "button-secondary"}`}
                onClick={() => setMode("manual")}
              >
                {t("settings.connectors.components.modal.manualToken")}
              </button>
            </div>
          </div>

          {isSalesforce && window.coworkBrowserHost && (
            <p className="settings-hint">
              Open the desktop app to authorize with Salesforce OAuth.
            </p>
          )}
          {mode === "oauth" && isSalesforce && (
            <>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.clientId")}</label>
                <input
                  className="settings-input"
                  value={sfClientId}
                  onChange={(e) => setSfClientId(e.target.value)}
                />
              </div>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.clientSecret")}</label>
                <input
                  className="settings-input"
                  type="password"
                  value={sfClientSecret}
                  onChange={(e) => setSfClientSecret(e.target.value)}
                />
                <p className="settings-hint">
                  CoWork uses PKCE (S256). Leave this blank only if your Salesforce app allows
                  sign-in and token refresh without a secret.
                </p>
              </div>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.loginUrl")}</label>
                <input
                  className="settings-input"
                  value={sfLoginUrl}
                  onChange={(e) => setSfLoginUrl(e.target.value)}
                />
                <p className="settings-hint">
                  Use https://login.salesforce.com for Developer Edition and production, or
                  https://test.salesforce.com for a sandbox.
                </p>
              </div>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.scopes")}</label>
                <input
                  className="settings-input"
                  value={sfScopes}
                  onChange={(e) => setSfScopes(e.target.value)}
                />
              </div>
              <p className="settings-hint">Redirect URI: http://localhost:18765/oauth/callback</p>
              <div className="connector-setup-actions">
                <button
                  className="button-primary"
                  onClick={handleSalesforceOAuth}
                  disabled={saving || sfInvalid || oauthBusy || !sfClientId.trim()}
                >
                  {oauthBusy
                    ? t("settings.connectors.components.modal.authorizing")
                    : t("settings.connectors.components.modal.authorizeNamed", {
                        name: "Salesforce",
                      })}
                </button>
              </div>
            </>
          )}

          {mode === "oauth" && isJira && (
            <>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.clientId")}</label>
                <input
                  className="settings-input"
                  value={jiraClientId}
                  onChange={(e) => setJiraClientId(e.target.value)}
                />
              </div>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.clientSecret")}</label>
                <input
                  className="settings-input"
                  type="password"
                  value={jiraClientSecret}
                  onChange={(e) => setJiraClientSecret(e.target.value)}
                />
              </div>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.scopes")}</label>
                <input
                  className="settings-input"
                  value={jiraScopes}
                  onChange={(e) => setJiraScopes(e.target.value)}
                />
              </div>
              <p className="settings-hint">
                {t("settings.connectors.components.modal.redirectUri")}
              </p>
              <div className="connector-setup-actions">
                <button
                  className="button-primary"
                  onClick={handleJiraOAuth}
                  disabled={oauthBusy || !jiraClientId || !jiraClientSecret}
                >
                  {oauthBusy
                    ? t("settings.connectors.components.modal.authorizing")
                    : t("settings.connectors.components.modal.authorizeNamed", { name: "Jira" })}
                </button>
              </div>

              {jiraResources.length > 0 && (
                <div className="settings-field">
                  <label>{t("settings.connectors.components.modal.selectJiraSite")}</label>
                  <select
                    className="settings-input"
                    value={selectedJiraResourceId}
                    onChange={(e) => setSelectedJiraResourceId(e.target.value)}
                  >
                    <option value="">{t("settings.connectors.components.modal.chooseSite")}</option>
                    {jiraResources.map((resource) => (
                      <option key={resource.id} value={resource.id}>
                        {resource.name} ({resource.url})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {jiraOauthTokens && (
                <div className="connector-setup-actions">
                  <button
                    className="button-primary"
                    onClick={handleJiraOauthSave}
                    disabled={!selectedJiraResourceId || saving}
                  >
                    {saving
                      ? t("settings.connectors.components.modal.saving")
                      : t("settings.connectors.components.modal.saveJiraConnection")}
                  </button>
                </div>
              )}
            </>
          )}

          {mode === "oauth" && isHubSpot && (
            <>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.clientId")}</label>
                <input
                  className="settings-input"
                  value={hubspotClientId}
                  onChange={(e) => setHubspotClientId(e.target.value)}
                />
              </div>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.clientSecret")}</label>
                <input
                  className="settings-input"
                  type="password"
                  value={hubspotClientSecret}
                  onChange={(e) => setHubspotClientSecret(e.target.value)}
                />
              </div>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.scopes")}</label>
                <input
                  className="settings-input"
                  value={hubspotScopes}
                  onChange={(e) => setHubspotScopes(e.target.value)}
                />
              </div>
              <p className="settings-hint">
                {t("settings.connectors.components.modal.redirectUri")}
              </p>
              <div className="connector-setup-actions">
                <button
                  className="button-primary"
                  onClick={handleHubSpotOAuth}
                  disabled={oauthBusy || !hubspotClientId || !hubspotClientSecret}
                >
                  {oauthBusy
                    ? t("settings.connectors.components.modal.authorizing")
                    : t("settings.connectors.components.modal.authorizeNamed", { name: "HubSpot" })}
                </button>
              </div>
            </>
          )}

          {mode === "oauth" && isZendesk && (
            <>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.subdomain")}</label>
                <input
                  className="settings-input"
                  value={zendeskSubdomain}
                  onChange={(e) => setZendeskSubdomain(e.target.value)}
                  placeholder={t("settings.connectors.components.modal.subdomainPlaceholder")}
                />
              </div>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.clientId")}</label>
                <input
                  className="settings-input"
                  value={zendeskClientId}
                  onChange={(e) => setZendeskClientId(e.target.value)}
                />
              </div>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.clientSecret")}</label>
                <input
                  className="settings-input"
                  type="password"
                  value={zendeskClientSecret}
                  onChange={(e) => setZendeskClientSecret(e.target.value)}
                />
              </div>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.scopes")}</label>
                <input
                  className="settings-input"
                  value={zendeskScopes}
                  onChange={(e) => setZendeskScopes(e.target.value)}
                />
              </div>
              <p className="settings-hint">
                {t("settings.connectors.components.modal.redirectUri")}
              </p>
              <div className="connector-setup-actions">
                <button
                  className="button-primary"
                  onClick={handleZendeskOAuth}
                  disabled={
                    oauthBusy || !zendeskClientId || !zendeskClientSecret || !zendeskSubdomain
                  }
                >
                  {oauthBusy
                    ? t("settings.connectors.components.modal.authorizing")
                    : t("settings.connectors.components.modal.authorizeNamed", { name: "Zendesk" })}
                </button>
              </div>
            </>
          )}

          {mode === "oauth" && isGoogle && (
            <>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.clientId")}</label>
                <input
                  className="settings-input"
                  value={googleClientId}
                  onChange={(e) => setGoogleClientId(e.target.value)}
                />
              </div>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.clientSecret")}</label>
                <input
                  className="settings-input"
                  type="password"
                  value={googleClientSecret}
                  onChange={(e) => setGoogleClientSecret(e.target.value)}
                />
              </div>
              <p className="settings-hint">
                {t("settings.connectors.components.modal.googleConsoleHint")}
              </p>
              <label className="settings-field connector-setup-checkbox">
                <input
                  type="checkbox"
                  checked={googleContactsEnabled}
                  onChange={(e) => setGoogleContactsEnabled(e.target.checked)}
                />
                <span>{t("settings.connectors.components.modal.googleContactsAccess")}</span>
              </label>
              <label className="settings-field connector-setup-checkbox">
                <input
                  type="checkbox"
                  checked={googleMeetEnabled}
                  onChange={(e) => setGoogleMeetEnabled(e.target.checked)}
                />
                <span>{t("settings.connectors.components.modal.googleMeetAccess")}</span>
              </label>
              <div className="connector-setup-actions">
                <button
                  className="button-primary"
                  onClick={handleGoogleOAuth}
                  disabled={oauthBusy || !googleClientId || !googleClientSecret}
                >
                  {oauthBusy
                    ? t("settings.connectors.components.modal.authorizing")
                    : t("settings.connectors.components.modal.authorizeNamed", {
                        name: serverName,
                      })}
                </button>
              </div>
            </>
          )}

          {mode === "manual" && isSalesforce && (
            <>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.instanceUrl")}</label>
                <input
                  className="settings-input"
                  value={sfInstanceUrl}
                  onChange={(e) => setSfInstanceUrl(e.target.value)}
                />
              </div>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.accessToken")}</label>
                <textarea
                  className="settings-textarea"
                  rows={3}
                  value={sfAccessToken}
                  onChange={(e) => setSfAccessToken(e.target.value)}
                />
              </div>
              <div className="connector-setup-actions">
                <button
                  className="button-primary"
                  onClick={handleManualSave}
                  disabled={sfInvalid || !sfInstanceUrl || !sfAccessToken || saving}
                >
                  {saving
                    ? t("settings.connectors.components.modal.saving")
                    : t("settings.connectors.components.modal.saveSalesforceCredentials")}
                </button>
              </div>
            </>
          )}

          {mode === "manual" && isJira && (
            <>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.baseUrl")}</label>
                <input
                  className="settings-input"
                  value={jiraBaseUrl}
                  onChange={(e) => setJiraBaseUrl(e.target.value)}
                />
              </div>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.email")}</label>
                <input
                  className="settings-input"
                  value={jiraEmail}
                  onChange={(e) => setJiraEmail(e.target.value)}
                />
              </div>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.apiToken")}</label>
                <textarea
                  className="settings-textarea"
                  rows={3}
                  value={jiraApiToken}
                  onChange={(e) => setJiraApiToken(e.target.value)}
                />
              </div>
              <div className="connector-setup-actions">
                <button
                  className="button-primary"
                  onClick={handleManualSave}
                  disabled={!jiraBaseUrl || !jiraEmail || !jiraApiToken || saving}
                >
                  {saving
                    ? t("settings.connectors.components.modal.saving")
                    : t("settings.connectors.components.modal.saveJiraCredentials")}
                </button>
              </div>
            </>
          )}

          {mode === "manual" && isHubSpot && (
            <>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.accessToken")}</label>
                <textarea
                  className="settings-textarea"
                  rows={3}
                  value={hubspotAccessToken}
                  onChange={(e) => setHubspotAccessToken(e.target.value)}
                />
              </div>
              <div className="connector-setup-actions">
                <button
                  className="button-primary"
                  onClick={handleManualSave}
                  disabled={!hubspotAccessToken || saving}
                >
                  {saving
                    ? t("settings.connectors.components.modal.saving")
                    : t("settings.connectors.components.modal.saveHubSpotCredentials")}
                </button>
              </div>
            </>
          )}

          {mode === "manual" && isZendesk && (
            <>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.subdomain")}</label>
                <input
                  className="settings-input"
                  value={zendeskSubdomain}
                  onChange={(e) => setZendeskSubdomain(e.target.value)}
                  placeholder={t("settings.connectors.components.modal.subdomainPlaceholder")}
                />
              </div>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.email")}</label>
                <input
                  className="settings-input"
                  value={zendeskEmail}
                  onChange={(e) => setZendeskEmail(e.target.value)}
                />
              </div>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.apiToken")}</label>
                <textarea
                  className="settings-textarea"
                  rows={3}
                  value={zendeskApiToken}
                  onChange={(e) => setZendeskApiToken(e.target.value)}
                />
              </div>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.accessTokenOptional")}</label>
                <textarea
                  className="settings-textarea"
                  rows={3}
                  value={zendeskAccessToken}
                  onChange={(e) => setZendeskAccessToken(e.target.value)}
                />
              </div>
              <div className="connector-setup-actions">
                <button
                  className="button-primary"
                  onClick={handleManualSave}
                  disabled={!zendeskSubdomain || !zendeskEmail || !zendeskApiToken || saving}
                >
                  {saving
                    ? t("settings.connectors.components.modal.saving")
                    : t("settings.connectors.components.modal.saveZendeskCredentials")}
                </button>
              </div>
            </>
          )}

          {mode === "manual" && isGoogle && (
            <>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.accessToken")}</label>
                <textarea
                  className="settings-textarea"
                  rows={3}
                  value={googleAccessToken}
                  onChange={(e) => setGoogleAccessToken(e.target.value)}
                />
              </div>
              <div className="settings-field">
                <label>{t("settings.connectors.components.modal.refreshTokenOptional")}</label>
                <textarea
                  className="settings-textarea"
                  rows={3}
                  value={googleRefreshToken}
                  onChange={(e) => setGoogleRefreshToken(e.target.value)}
                />
              </div>
              <div className="connector-setup-actions">
                <button
                  className="button-primary"
                  onClick={handleManualSave}
                  disabled={!googleAccessToken || saving}
                >
                  {saving
                    ? t("settings.connectors.components.modal.saving")
                    : t("settings.connectors.components.modal.saveNamedCredentials", {
                        name: serverName,
                      })}
                </button>
              </div>
            </>
          )}

          {oauthError && (
            <div className="mcp-server-error">
              <span className="mcp-error-icon">⚠</span>
              {oauthError}
            </div>
          )}
        </div>
      </ModalDialog>
    </div>
  );
}
