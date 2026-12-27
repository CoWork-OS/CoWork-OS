import { useState, useEffect, useCallback } from "react";
import { ChannelOwnerSettings } from "./ChannelOwnerSettings";
import {
  ChannelData,
  ChannelUserData,
  SecurityMode,
  ContextType,
  ContextPolicy,
} from "../../shared/types";
import { PairingCodeDisplay } from "./PairingCodeDisplay";
import { ContextPolicySettings } from "./ContextPolicySettings";
import { useTranslation } from "../i18n/useTranslation";

interface GoogleChatSettingsProps {
  onStatusChange?: (connected: boolean) => void;
}

export function GoogleChatSettings({ onStatusChange }: GoogleChatSettingsProps) {
  const { t, language } = useTranslation();
  const [channel, setChannel] = useState<ChannelData | null>(null);
  const [users, setUsers] = useState<ChannelUserData[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    error?: string;
    botUsername?: string;
  } | null>(null);

  // Form state
  const [serviceAccountKeyPath, setServiceAccountKeyPath] = useState("");
  const [projectId, setProjectId] = useState("");
  const [webhookPort, setWebhookPort] = useState("3979");
  const [webhookPath, setWebhookPath] = useState("/googlechat/webhook");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [channelName, setChannelName] = useState("Google Chat Bot");
  const [securityMode, setSecurityMode] = useState<SecurityMode>("pairing");

  // Pairing code state
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [pairingExpiresAt, setPairingExpiresAt] = useState<number>(0);
  const [generatingCode, setGeneratingCode] = useState(false);

  // Context policy state
  const [contextPolicies, setContextPolicies] = useState<Record<ContextType, ContextPolicy>>(
    {} as Record<ContextType, ContextPolicy>,
  );
  const [savingPolicy, setSavingPolicy] = useState(false);

  const loadChannel = useCallback(async () => {
    try {
      setLoading(true);
      const channels = await window.electronAPI.getGatewayChannels();
      const googleChatChannel = channels.find((c: ChannelData) => c.type === "googlechat");

      if (googleChatChannel) {
        setChannel(googleChatChannel);
        setChannelName(googleChatChannel.name);
        setSecurityMode(googleChatChannel.securityMode);
        onStatusChange?.(googleChatChannel.status === "connected");

        // Load users for this channel
        const channelUsers = await window.electronAPI.getGatewayUsers(googleChatChannel.id);
        setUsers(channelUsers);

        // Load context policies
        const policies = await window.electronAPI.listContextPolicies(googleChatChannel.id);
        const policyMap: Record<ContextType, ContextPolicy> = {} as Record<
          ContextType,
          ContextPolicy
        >;
        for (const policy of policies) {
          policyMap[policy.contextType as ContextType] = policy;
        }
        setContextPolicies(policyMap);
      }
    } catch (error) {
      console.error("Failed to load Google Chat channel:", error);
    } finally {
      setLoading(false);
    }
  }, [onStatusChange]);

  useEffect(() => {
    loadChannel();
  }, [loadChannel]);

  useEffect(() => {
    const unsubscribe = window.electronAPI?.onGatewayUsersUpdated?.((data) => {
      if (data?.channelType !== "googlechat") return;
      if (channel && data?.channelId && data.channelId !== channel.id) return;
      loadChannel();
    });
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [channel?.id, loadChannel]);

  const handleAddChannel = async () => {
    if (!serviceAccountKeyPath.trim() || !webhookSecret.trim()) return;

    try {
      setSaving(true);
      setTestResult(null);

      await window.electronAPI.addGatewayChannel({
        type: "googlechat",
        name: channelName,
        serviceAccountKeyPath: serviceAccountKeyPath.trim(),
        projectId: projectId.trim() || undefined,
        webhookPort: parseInt(webhookPort) || 3979,
        webhookPath: webhookPath.trim() || "/googlechat/webhook",
        webhookSecret: webhookSecret.trim(),
        securityMode,
      });

      setServiceAccountKeyPath("");
      setProjectId("");
      setWebhookSecret("");
      await loadChannel();
    } catch (error: Any) {
      setTestResult({ success: false, error: error.message });
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    if (!channel) return;

    try {
      setTesting(true);
      setTestResult(null);

      const result = await window.electronAPI.testGatewayChannel(channel.id);
      setTestResult(result);
    } catch (error: Any) {
      setTestResult({ success: false, error: error.message });
    } finally {
      setTesting(false);
    }
  };

  const handleToggleEnabled = async () => {
    if (!channel) return;

    try {
      setSaving(true);
      if (channel.enabled) {
        await window.electronAPI.disableGatewayChannel(channel.id);
      } else {
        await window.electronAPI.enableGatewayChannel(channel.id);
      }
      await loadChannel();
    } catch (error: Any) {
      setTestResult({ success: false, error: error.message });
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveChannel = async () => {
    if (!channel) return;

    if (!confirm(t("settings.channels.googlechat.confirmRemove"))) {
      return;
    }

    try {
      setSaving(true);
      await window.electronAPI.removeGatewayChannel(channel.id);
      setChannel(null);
      setUsers([]);
      onStatusChange?.(false);
    } catch (error: Any) {
      setTestResult({ success: false, error: error.message });
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateSecurityMode = async (mode: SecurityMode) => {
    if (!channel) return;

    try {
      await window.electronAPI.updateGatewayChannel({
        id: channel.id,
        securityMode: mode,
      });
      setSecurityMode(mode);
      setChannel({ ...channel, securityMode: mode });
    } catch (error: Any) {
      console.error("Failed to update security mode:", error);
    }
  };

  const handleGeneratePairingCode = async () => {
    if (!channel) return;

    try {
      setGeneratingCode(true);
      const code = await window.electronAPI.generateGatewayPairing(channel.id, "");
      setPairingCode(code);
      // Default TTL is 5 minutes (300 seconds)
      setPairingExpiresAt(Date.now() + 5 * 60 * 1000);
    } catch (error: Any) {
      console.error("Failed to generate pairing code:", error);
    } finally {
      setGeneratingCode(false);
    }
  };

  const handlePolicyChange = async (contextType: ContextType, updates: Partial<ContextPolicy>) => {
    if (!channel) return;

    try {
      setSavingPolicy(true);
      const updated = await window.electronAPI.updateContextPolicy(channel.id, contextType, {
        securityMode: updates.securityMode,
        toolRestrictions: updates.toolRestrictions,
      });
      setContextPolicies((prev) => ({
        ...prev,
        [contextType]: updated,
      }));
    } catch (error: Any) {
      console.error("Failed to update context policy:", error);
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleRevokeAccess = async (userId: string) => {
    if (!channel) return;

    try {
      await window.electronAPI.revokeGatewayAccess(channel.id, userId);
      await loadChannel();
    } catch (error: Any) {
      console.error("Failed to revoke access:", error);
    }
  };

  if (loading) {
    return (
      <div className="settings-loading" lang={language}>
        {t("settings.channels.googlechat.loadingSettings")}
      </div>
    );
  }

  // No channel configured yet
  if (!channel) {
    return (
      <div className="googlechat-settings" lang={language}>
        <div className="settings-section">
          <h3>{t("settings.channels.googlechat.connectHeading")}</h3>
          <p className="settings-description">
            {t("settings.channels.googlechat.connectDescription")}
          </p>

          <div className="settings-field">
            <label>{t("settings.channels.common.botName")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder={t("settings.channels.googlechat.botNamePlaceholder")}
              value={channelName}
              onChange={(e) => setChannelName(e.target.value)}
            />
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.googlechat.serviceAccountKeyPath")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder="/path/to/service-account-key.json"
              value={serviceAccountKeyPath}
              onChange={(e) => setServiceAccountKeyPath(e.target.value)}
            />
            <p className="settings-hint">
              {t("settings.channels.googlechat.serviceAccountKeyPathHint")}
            </p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.googlechat.projectIdLabel")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder="my-project-id"
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.googlechat.projectIdHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.googlechat.webhookPort")}</label>
            <input
              type="number"
              className="settings-input"
              placeholder="3979"
              value={webhookPort}
              onChange={(e) => setWebhookPort(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.googlechat.webhookPortHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.googlechat.webhookPath")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder="/googlechat/webhook"
              value={webhookPath}
              onChange={(e) => setWebhookPath(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.googlechat.webhookPathHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.googlechat.webhookSecret")}</label>
            <input
              type="password"
              className="settings-input"
              placeholder={t("settings.channels.googlechat.webhookSecretPlaceholder")}
              value={webhookSecret}
              onChange={(e) => setWebhookSecret(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.googlechat.webhookSecretHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.common.securityMode")}</label>
            <select
              className="settings-select"
              value={securityMode}
              onChange={(e) => setSecurityMode(e.target.value as SecurityMode)}
            >
              <option value="pairing">
                {t("settings.channels.common.securityPairingRecommended")}
              </option>
              <option value="allowlist">
                {t("settings.channels.common.securityAllowlistOnly")}
              </option>
              <option value="open">{t("settings.channels.common.securityOpenAnyone")}</option>
            </select>
            <p className="settings-hint">
              {securityMode === "pairing" && t("settings.channels.googlechat.securityPairingHint")}
              {securityMode === "allowlist" &&
                t("settings.channels.googlechat.securityAllowlistHint")}
              {securityMode === "open" && t("settings.channels.googlechat.securityOpenHint")}
            </p>
          </div>

          {testResult && (
            <div className={`test-result ${testResult.success ? "success" : "error"}`}>
              {testResult.success ? (
                <>
                  {t("settings.channels.googlechat.connectedAs", {
                    botUsername: testResult.botUsername || "",
                  })}
                </>
              ) : (
                <>✗ {testResult.error}</>
              )}
            </div>
          )}

          <button
            className="button-primary"
            onClick={handleAddChannel}
            disabled={saving || !serviceAccountKeyPath.trim() || !webhookSecret.trim()}
          >
            {saving
              ? t("settings.channels.googlechat.adding")
              : t("settings.channels.googlechat.addChannel")}
          </button>
        </div>

        <div className="settings-section">
          <h4>{t("settings.channels.common.setupInstructions")}</h4>
          <ol className="setup-instructions">
            <li>
              {t("settings.channels.googlechat.goTo")}{" "}
              <a
                href="https://console.cloud.google.com/apis/library/chat.googleapis.com"
                target="_blank"
                rel="noopener noreferrer"
              >
                Google Cloud Console
              </a>{" "}
              {t("settings.channels.googlechat.enableChatApiAfter")}
            </li>
            <li>
              {t("settings.channels.googlechat.createServiceAccount")}
              <ul>
                <li>
                  {t("settings.channels.googlechat.goTo")}{" "}
                  <strong>IAM & Admin &gt; Service Accounts</strong>
                </li>
                <li>
                  Click <strong>Create Service Account</strong>
                </li>
                <li>{t("settings.channels.googlechat.createJsonKey")}</li>
              </ul>
            </li>
            <li>
              {t("settings.channels.googlechat.configureChatApp")}
              <ul>
                <li>
                  {t("settings.channels.googlechat.goTo")}{" "}
                  <a
                    href="https://console.cloud.google.com/apis/api/chat.googleapis.com/hangouts-chat"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Chat API Configuration
                  </a>
                </li>
                <li>
                  {t("settings.channels.googlechat.setAppStatusBefore")} <strong>App Status</strong>{" "}
                  {t("settings.channels.googlechat.setAppStatusAfter")}
                </li>
                <li>
                  {t("settings.channels.googlechat.connectionSettingsBefore")}{" "}
                  <strong>Connection settings</strong>
                  {t("settings.channels.googlechat.connectionSettingsAfter")}
                </li>
                <li>{t("settings.channels.googlechat.enterPublicWebhook")}</li>
              </ul>
            </li>
            <li>
              {t("settings.channels.googlechat.exposeWebhook")}
              <ul>
                <li>
                  <code>ngrok http 3979</code>
                </li>
                <li>{t("settings.channels.googlechat.useHttpsUrl")}</li>
              </ul>
            </li>
            <li>{t("settings.channels.googlechat.approveApp")}</li>
          </ol>
        </div>

        <div className="settings-section">
          <h4>{t("settings.channels.googlechat.requiredApisHeading")}</h4>
          <p className="settings-description">
            {t("settings.channels.googlechat.requiredApisDescription")}
          </p>
          <ul className="permissions-list">
            <li>
              <code>Google Chat API</code> - {t("settings.channels.googlechat.coreMessaging")}
            </li>
            <li>
              <code>Cloud Pub/Sub API</code> - {t("settings.channels.googlechat.optionalPubSub")}
            </li>
          </ul>
          <p className="settings-description" style={{ marginTop: "12px" }}>
            {t("settings.channels.googlechat.serviceAccountRoles")}
          </p>
          <ul className="permissions-list">
            <li>
              <code>Chat Bots Viewer</code> - {t("settings.channels.googlechat.readChatSpaces")}
            </li>
            <li>
              <code>Chat Bots Admin</code> - {t("settings.channels.googlechat.sendMessages")}
            </li>
          </ul>
        </div>
      </div>
    );
  }

  // Channel is configured
  return (
    <div className="googlechat-settings" lang={language}>
      <div className="settings-section">
        <div className="channel-header">
          <div className="channel-info">
            <h3>
              {channel.name}
              {channel.botUsername && <span className="bot-username">@{channel.botUsername}</span>}
            </h3>
            <div className={`channel-status ${channel.status}`}>
              {channel.status === "connected" && t("settings.channels.googlechat.statusConnected")}
              {channel.status === "connecting" &&
                t("settings.channels.googlechat.statusConnecting")}
              {channel.status === "disconnected" &&
                t("settings.channels.googlechat.statusDisconnected")}
              {channel.status === "error" && t("settings.channels.googlechat.statusError")}
            </div>
          </div>
          <div className="channel-actions">
            <button
              className={channel.enabled ? "button-secondary" : "button-primary"}
              onClick={handleToggleEnabled}
              disabled={saving}
            >
              {channel.enabled
                ? t("settings.channels.googlechat.disable")
                : t("settings.channels.googlechat.enable")}
            </button>
            <button
              className="button-secondary"
              onClick={handleTestConnection}
              disabled={testing || !channel.enabled}
            >
              {testing
                ? t("settings.channels.common.testing")
                : t("settings.channels.googlechat.test")}
            </button>
            <button className="button-danger" onClick={handleRemoveChannel} disabled={saving}>
              {t("settings.channels.googlechat.remove")}
            </button>
          </div>
        </div>

        {testResult && (
          <div className={`test-result ${testResult.success ? "success" : "error"}`}>
            {testResult.success ? (
              <>✓ {t("settings.channels.common.connectionSuccessful")}</>
            ) : (
              <>✗ {testResult.error}</>
            )}
          </div>
        )}
      </div>

      <div className="settings-section">
        <h4>{t("settings.channels.common.securityMode")}</h4>
        <select
          className="settings-select"
          value={securityMode}
          onChange={(e) => handleUpdateSecurityMode(e.target.value as SecurityMode)}
        >
          <option value="pairing">{t("settings.channels.common.dmPairingDefault")}</option>
          <option value="allowlist">{t("settings.channels.common.securityAllowlistOnly")}</option>
          <option value="open">{t("settings.channels.common.dmOpen")}</option>
        </select>
      </div>

      {securityMode === "pairing" && (
        <div className="settings-section" lang={language}>
          <h4>{t("settings.channels.common.generatePairingCode")}</h4>
          <p className="settings-description">
            {t("settings.channels.googlechat.generatePairingDescription")}
          </p>
          {pairingCode && pairingExpiresAt > 0 ? (
            <PairingCodeDisplay
              code={pairingCode}
              expiresAt={pairingExpiresAt}
              onRegenerate={handleGeneratePairingCode}
              isRegenerating={generatingCode}
            />
          ) : (
            <button
              className="button-secondary"
              onClick={handleGeneratePairingCode}
              disabled={generatingCode}
            >
              {generatingCode
                ? t("settings.channels.googlechat.generating")
                : t("settings.channels.googlechat.generateDmCode")}
            </button>
          )}
        </div>
      )}

      {/* Per-Context Security Policies (DM vs Space) */}
      <div className="settings-section">
        <h4>{t("settings.channels.common.contextPolicies")}</h4>
        <p className="settings-description">
          {t("settings.channels.googlechat.contextPoliciesDescription")}
        </p>
        <ContextPolicySettings
          channelId={channel.id}
          channelType="googlechat"
          policies={contextPolicies}
          onPolicyChange={handlePolicyChange}
          isSaving={savingPolicy}
        />
      </div>

      <ChannelOwnerSettings
        channel={channel}
        users={users}
        onSaved={(config) => setChannel((prev) => (prev ? { ...prev, config } : prev))}
      />

      <div className="settings-section">
        <h4>{t("settings.channels.common.authorizedUsers")}</h4>
        {users.length === 0 ? (
          <p className="settings-description">{t("settings.channels.common.noUsersConnected")}</p>
        ) : (
          <div className="users-list">
            {users.map((user) => (
              <div key={user.id} className="user-item">
                <div className="user-info">
                  <span className="user-name">{user.displayName}</span>
                  {user.username && <span className="user-username">@{user.username}</span>}
                  <span className={`user-status ${user.allowed ? "allowed" : "pending"}`}>
                    {user.allowed
                      ? t("settings.channels.googlechat.allowed")
                      : t("settings.channels.googlechat.pending")}
                  </span>
                </div>
                {user.allowed && (
                  <button
                    className="button-small button-danger"
                    onClick={() => handleRevokeAccess(user.channelUserId)}
                  >
                    {t("settings.channels.googlechat.revokeAllAccess")}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="settings-section">
        <h4>{t("settings.channels.googlechat.howToUse")}</h4>
        <div className="commands-list">
          <p className="settings-description">
            {t("settings.channels.googlechat.howToUseDescription")}
          </p>
          <div className="command-item">
            <code>/start</code> - {t("settings.channels.googlechat.commandStart")}
          </div>
          <div className="command-item">
            <code>/help</code> - {t("settings.channels.googlechat.commandHelp")}
          </div>
          <div className="command-item">
            <code>/workspaces</code> - {t("settings.channels.googlechat.commandWorkspaces")}
          </div>
          <div className="command-item">
            <code>/workspace</code> - {t("settings.channels.googlechat.commandWorkspace")}
          </div>
          <div className="command-item">
            <code>/newtask</code> - {t("settings.channels.googlechat.commandNewTask")}
          </div>
          <div className="command-item">
            <code>/status</code> - {t("settings.channels.googlechat.commandStatus")}
          </div>
          <div className="command-item">
            <code>/cancel</code> - {t("settings.channels.googlechat.commandCancel")}
          </div>
          <div className="command-item">
            <code>/pair</code> - {t("settings.channels.googlechat.commandPair")}
          </div>
        </div>
      </div>
    </div>
  );
}
