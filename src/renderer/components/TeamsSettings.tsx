import { ChannelDecisionSettings } from "./ChannelDecisionSettings";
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

interface TeamsSettingsProps {
  onStatusChange?: (connected: boolean) => void;
}

export function TeamsSettings({ onStatusChange }: TeamsSettingsProps) {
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
  const [appId, setAppId] = useState("");
  const [appPassword, setAppPassword] = useState("");
  const [tenantId, setTenantId] = useState("");
  const [webhookPort, setWebhookPort] = useState("3978");
  const [channelName, setChannelName] = useState("Teams Bot");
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
      const teamsChannel = channels.find((c: ChannelData) => c.type === "teams");

      if (teamsChannel) {
        setChannel(teamsChannel);
        setChannelName(teamsChannel.name);
        setSecurityMode(teamsChannel.securityMode);
        onStatusChange?.(teamsChannel.status === "connected");

        // Load users for this channel
        const channelUsers = await window.electronAPI.getGatewayUsers(teamsChannel.id);
        setUsers(channelUsers);

        // Load context policies
        const policies = await window.electronAPI.listContextPolicies(teamsChannel.id);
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
      console.error("Failed to load Teams channel:", error);
    } finally {
      setLoading(false);
    }
  }, [onStatusChange]);

  useEffect(() => {
    loadChannel();
  }, [loadChannel]);

  useEffect(() => {
    const unsubscribe = window.electronAPI?.onGatewayUsersUpdated?.((data) => {
      if (data?.channelType !== "teams") return;
      if (channel && data?.channelId && data.channelId !== channel.id) return;
      loadChannel();
    });
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [channel?.id, loadChannel]);

  const handleAddChannel = async () => {
    if (!appId.trim() || !appPassword.trim()) return;

    try {
      setSaving(true);
      setTestResult(null);

      await window.electronAPI.addGatewayChannel({
        type: "teams",
        name: channelName,
        appId: appId.trim(),
        appPassword: appPassword.trim(),
        tenantId: tenantId.trim() || undefined,
        webhookPort: parseInt(webhookPort) || 3978,
        securityMode,
      });

      setAppId("");
      setAppPassword("");
      setTenantId("");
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

    if (!confirm(t("settings.channels.teams.confirmRemove"))) {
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
        {t("settings.channels.teams.loadingSettings")}
      </div>
    );
  }

  // No channel configured yet
  if (!channel) {
    return (
      <div className="teams-settings" lang={language}>
        <div className="settings-section">
          <h3>{t("settings.channels.teams.connectHeading")}</h3>
          <p className="settings-description">{t("settings.channels.teams.connectDescription")}</p>

          <div className="settings-field">
            <label>{t("settings.channels.common.botName")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder={t("settings.channels.teams.botNamePlaceholder")}
              value={channelName}
              onChange={(e) => setChannelName(e.target.value)}
            />
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.teams.appId")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
              value={appId}
              onChange={(e) => setAppId(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.teams.appIdHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.teams.appPassword")}</label>
            <input
              type="password"
              className="settings-input"
              placeholder="Client Secret"
              value={appPassword}
              onChange={(e) => setAppPassword(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.teams.appPasswordHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.teams.tenantId")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder={t("settings.channels.teams.tenantIdPlaceholder")}
              value={tenantId}
              onChange={(e) => setTenantId(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.teams.tenantIdHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.teams.webhookPort")}</label>
            <input
              type="number"
              className="settings-input"
              placeholder="3978"
              value={webhookPort}
              onChange={(e) => setWebhookPort(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.teams.webhookPortHint")}</p>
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
              {securityMode === "pairing" && t("settings.channels.teams.securityPairingHint")}
              {securityMode === "allowlist" && t("settings.channels.teams.securityAllowlistHint")}
              {securityMode === "open" && t("settings.channels.teams.securityOpenHint")}
            </p>
          </div>

          {testResult && (
            <div className={`test-result ${testResult.success ? "success" : "error"}`}>
              {testResult.success ? (
                <>
                  {t("settings.channels.teams.connectedAs", {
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
            disabled={saving || !appId.trim() || !appPassword.trim()}
          >
            {saving ? t("settings.channels.teams.adding") : t("settings.channels.teams.addChannel")}
          </button>
        </div>

        <div className="settings-section">
          <h4>{t("settings.channels.common.setupInstructions")}</h4>
          <ol className="setup-instructions">
            <li>
              {t("settings.channels.teams.goTo")}{" "}
              <a
                href="https://portal.azure.com/#create/Microsoft.AzureBot"
                target="_blank"
                rel="noopener noreferrer"
              >
                Azure Portal - Create Bot
              </a>
            </li>
            <li>{t("settings.channels.teams.createBotResource")}</li>
            <li>
              {t("settings.channels.teams.configurationBefore")} <strong>Configuration</strong>{" "}
              {t("settings.channels.teams.configurationAfter")}
            </li>
            <li>{t("settings.channels.teams.managePassword")}</li>
            <li>
              {t("settings.channels.teams.channelsBefore")} <strong>Channels</strong>
              {t("settings.channels.teams.channelsAfter")}
            </li>
            <li>
              {t("settings.channels.teams.exposeWebhook")}
              <ul>
                <li>
                  <code>ngrok http 3978</code>
                </li>
                <li>
                  {t("settings.channels.teams.setMessagingEndpoint")}{" "}
                  <code>https://your-ngrok-url/api/messages</code>
                </li>
              </ul>
            </li>
            <li>
              {t("settings.channels.teams.messagingEndpointBefore")} <code>/api/messages</code>
            </li>
          </ol>
        </div>

        <div className="settings-section">
          <h4>{t("settings.channels.teams.requiredPermissions")}</h4>
          <p className="settings-description">
            {t("settings.channels.teams.requiredPermissionsDescription")}
          </p>
          <ul className="permissions-list">
            <li>
              <code>User.Read</code> - {t("settings.channels.teams.readUserProfile")}
            </li>
            <li>
              <code>ChannelMessage.Send</code> -{" "}
              {t("settings.channels.teams.sendMessagesInChannels")}
            </li>
            <li>
              <code>Chat.ReadWrite</code> - {t("settings.channels.teams.readWriteChats")}
            </li>
          </ul>
        </div>
      </div>
    );
  }

  // Channel is configured
  return (
    <div className="teams-settings" lang={language}>
      <div className="settings-section">
        <div className="channel-header">
          <div className="channel-info">
            <h3>
              {channel.name}
              {channel.botUsername && <span className="bot-username">@{channel.botUsername}</span>}
            </h3>
            <div className={`channel-status ${channel.status}`}>
              {channel.status === "connected" && t("settings.channels.teams.statusConnected")}
              {channel.status === "connecting" && t("settings.channels.teams.statusConnecting")}
              {channel.status === "disconnected" && t("settings.channels.teams.statusDisconnected")}
              {channel.status === "error" && t("settings.channels.teams.statusError")}
            </div>
          </div>
          <div className="channel-actions">
            <button
              className={channel.enabled ? "button-secondary" : "button-primary"}
              onClick={handleToggleEnabled}
              disabled={saving}
            >
              {channel.enabled
                ? t("settings.channels.teams.disable")
                : t("settings.channels.teams.enable")}
            </button>
            <button
              className="button-secondary"
              onClick={handleTestConnection}
              disabled={testing || !channel.enabled}
            >
              {testing ? t("settings.channels.common.testing") : t("settings.channels.teams.test")}
            </button>
            <button className="button-danger" onClick={handleRemoveChannel} disabled={saving}>
              {t("settings.channels.teams.remove")}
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
            {t("settings.channels.teams.generatePairingDescription")}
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
                ? t("settings.channels.teams.generating")
                : t("settings.channels.teams.generateDmCode")}
            </button>
          )}
        </div>
      )}

      {/* Per-Context Security Policies (DM vs Group) */}
      <div className="settings-section">
        <h4>{t("settings.channels.common.contextPolicies")}</h4>
        <p className="settings-description">
          {t("settings.channels.teams.contextPoliciesDescription")}
        </p>
        <ContextPolicySettings
          channelId={channel.id}
          channelType="teams"
          policies={contextPolicies}
          onPolicyChange={handlePolicyChange}
          isSaving={savingPolicy}
        />
      </div>

      <ChannelOwnerSettings
        channel={channel}
        users={users}
        onSaved={(config) =>
          setChannel((prev) =>
            prev && prev.id === channel.id
              ? { ...prev, config: { ...prev.config, ownerUserIds: config.ownerUserIds } }
              : prev,
          )
        }
      />

      <ChannelDecisionSettings
        key={channel.id}
        channel={channel}
        onSaved={(enabled) =>
          setChannel((prev) =>
            prev && prev.id === channel.id
              ? { ...prev, config: { ...prev.config, decisionMessagesEnabled: enabled } }
              : prev,
          )
        }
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
                      ? t("settings.channels.teams.allowed")
                      : t("settings.channels.teams.pending")}
                  </span>
                </div>
                {user.allowed && (
                  <button
                    className="button-small button-danger"
                    onClick={() => handleRevokeAccess(user.channelUserId)}
                  >
                    {t("settings.channels.teams.revokeAllAccess")}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="settings-section">
        <h4>{t("settings.channels.teams.howToUse")}</h4>
        <div className="commands-list">
          <p className="settings-description">{t("settings.channels.teams.howToUseDescription")}</p>
          <div className="command-item">
            <code>/start</code> - {t("settings.channels.teams.commandStart")}
          </div>
          <div className="command-item">
            <code>/help</code> - {t("settings.channels.teams.commandHelp")}
          </div>
          <div className="command-item">
            <code>/workspaces</code> - {t("settings.channels.teams.commandWorkspaces")}
          </div>
          <div className="command-item">
            <code>/workspace</code> - {t("settings.channels.teams.commandWorkspace")}
          </div>
          <div className="command-item">
            <code>/newtask</code> - {t("settings.channels.teams.commandNewTask")}
          </div>
          <div className="command-item">
            <code>/status</code> - {t("settings.channels.teams.commandStatus")}
          </div>
          <div className="command-item">
            <code>/cancel</code> - {t("settings.channels.teams.commandCancel")}
          </div>
          <div className="command-item">
            <code>/pair</code> - {t("settings.channels.teams.commandPair")}
          </div>
        </div>
      </div>
    </div>
  );
}
