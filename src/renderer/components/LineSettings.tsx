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

interface LineSettingsProps {
  onStatusChange?: (connected: boolean) => void;
}

export function LineSettings({ onStatusChange }: LineSettingsProps) {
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
  const [channelName, setChannelName] = useState("LINE");
  const [securityMode, setSecurityMode] = useState<SecurityMode>("pairing");
  const [channelAccessToken, setChannelAccessToken] = useState("");
  const [channelSecret, setChannelSecret] = useState("");
  const [webhookPort, setWebhookPort] = useState(3100);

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
      const lineChannel = channels.find((c: ChannelData) => c.type === "line");

      if (lineChannel) {
        setChannel(lineChannel);
        setChannelName(lineChannel.name);
        setSecurityMode(lineChannel.securityMode);
        onStatusChange?.(lineChannel.status === "connected");

        // Load config settings
        if (lineChannel.config) {
          setChannelAccessToken((lineChannel.config.channelAccessToken as string) || "");
          setChannelSecret((lineChannel.config.channelSecret as string) || "");
          setWebhookPort((lineChannel.config.webhookPort as number) || 3100);
        }

        // Load users for this channel
        const channelUsers = await window.electronAPI.getGatewayUsers(lineChannel.id);
        setUsers(channelUsers);

        // Load context policies
        const policies = await window.electronAPI.listContextPolicies(lineChannel.id);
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
      console.error("Failed to load LINE channel:", error);
    } finally {
      setLoading(false);
    }
  }, [onStatusChange]);

  useEffect(() => {
    loadChannel();
  }, [loadChannel]);

  useEffect(() => {
    const unsubscribe = window.electronAPI?.onGatewayUsersUpdated?.((data) => {
      if (data?.channelType !== "line") return;
      if (channel && data?.channelId && data.channelId !== channel.id) return;
      loadChannel();
    });
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [channel?.id, loadChannel]);

  const handleAddChannel = async () => {
    if (!channelAccessToken.trim() || !channelSecret.trim()) {
      setTestResult({
        success: false,
        error: t("settings.channels.line.credentialsRequired"),
      });
      return;
    }

    try {
      setSaving(true);
      setTestResult(null);

      await window.electronAPI.addGatewayChannel({
        type: "line",
        name: channelName,
        securityMode,
        lineChannelAccessToken: channelAccessToken.trim(),
        lineChannelSecret: channelSecret.trim(),
        lineWebhookPort: webhookPort,
      });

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

    if (!confirm(t("settings.channels.line.confirmRemove"))) {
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

  const handleUpdateSecurityMode = async (newMode: SecurityMode) => {
    if (!channel) return;

    try {
      await window.electronAPI.updateGatewayChannel({
        id: channel.id,
        securityMode: newMode,
      });
      setSecurityMode(newMode);
      setChannel({ ...channel, securityMode: newMode });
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

  const handleRevokeAccess = async (channelUserId: string) => {
    if (!channel) return;

    try {
      await window.electronAPI.revokeGatewayAccess(channel.id, channelUserId);
      await loadChannel();
    } catch (error: Any) {
      console.error("Failed to revoke access:", error);
    }
  };

  if (loading) {
    return (
      <div className="settings-loading" lang={language}>
        {t("settings.channels.line.loadingSettings")}
      </div>
    );
  }

  // No channel configured yet
  if (!channel) {
    return (
      <div className="line-settings" lang={language}>
        <div className="settings-section">
          <h3>{t("settings.channels.line.connectHeading")}</h3>
          <p className="settings-description">{t("settings.channels.line.description")}</p>

          <div className="settings-field">
            <label>{t("settings.channels.common.channelName")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder={t("settings.channels.line.channelNamePlaceholder")}
              value={channelName}
              onChange={(e) => setChannelName(e.target.value)}
            />
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.line.channelAccessToken")}</label>
            <input
              type="password"
              className="settings-input"
              placeholder={t("settings.channels.line.channelAccessTokenPlaceholder")}
              value={channelAccessToken}
              onChange={(e) => setChannelAccessToken(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.line.channelAccessTokenHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.line.channelSecret")}</label>
            <input
              type="password"
              className="settings-input"
              placeholder={t("settings.channels.line.channelSecretPlaceholder")}
              value={channelSecret}
              onChange={(e) => setChannelSecret(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.line.channelSecretHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.line.webhookPort")}</label>
            <input
              type="number"
              className="settings-input"
              placeholder="3100"
              value={webhookPort}
              onChange={(e) => setWebhookPort(parseInt(e.target.value) || 3100)}
            />
            <p className="settings-hint">{t("settings.channels.line.webhookPortHint")}</p>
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
              {securityMode === "pairing" && t("settings.channels.line.securityPairingHint")}
              {securityMode === "allowlist" && t("settings.channels.line.securityAllowlistHint")}
              {securityMode === "open" && t("settings.channels.line.securityOpenHint")}
            </p>
          </div>

          {testResult && (
            <div className={`test-result ${testResult.success ? "success" : "error"}`}>
              {testResult.success ? (
                <>
                  ✓ {t("settings.channels.line.connectedAs")} {testResult.botUsername}
                </>
              ) : (
                <>✗ {testResult.error}</>
              )}
            </div>
          )}

          <button
            className="button-primary"
            onClick={handleAddChannel}
            disabled={saving || !channelAccessToken.trim() || !channelSecret.trim()}
          >
            {saving ? t("settings.channels.line.adding") : t("settings.channels.line.addLine")}
          </button>
        </div>

        <div className="settings-section">
          <h4>{t("settings.channels.common.setupInstructions")}</h4>
          <ol className="setup-instructions">
            <li>
              {t("settings.channels.line.goTo")}{" "}
              <a href="https://developers.line.biz/" target="_blank" rel="noopener noreferrer">
                LINE Developers Console
              </a>
            </li>
            <li>{t("settings.channels.line.setupStep2")}</li>
            <li>{t("settings.channels.line.setupStep3")}</li>
            <li>{t("settings.channels.line.setupStep4")}</li>
            <li>
              {t("settings.channels.line.setupStep5")} <code>ngrok http 3100</code>
            </li>
          </ol>
        </div>

        <div className="settings-section">
          <h4>{t("settings.channels.line.featuresHeading")}</h4>
          <ul className="setup-instructions">
            <li>{t("settings.channels.line.featureRealtime")}</li>
            <li>{t("settings.channels.line.featureMessages")}</li>
            <li>{t("settings.channels.line.featureReplyTokens")}</li>
            <li>{t("settings.channels.line.featureGroups")}</li>
          </ul>
        </div>
      </div>
    );
  }

  // Channel is configured
  return (
    <div className="line-settings" lang={language}>
      <div className="settings-section">
        <div className="channel-header">
          <div className="channel-info">
            <h3>
              {channel.name}
              {channel.botUsername && <span className="bot-username">{channel.botUsername}</span>}
            </h3>
            <div className={`channel-status ${channel.status}`}>
              {channel.status === "connected" && `● ${t("settings.channels.common.connected")}`}
              {channel.status === "connecting" &&
                `○ ${t("settings.channels.line.statusConnecting")}`}
              {channel.status === "disconnected" &&
                `○ ${t("settings.channels.common.disconnected")}`}
              {channel.status === "error" && `● ${t("settings.channels.line.statusError")}`}
            </div>
          </div>
          <div className="channel-actions">
            <button
              className={channel.enabled ? "button-secondary" : "button-primary"}
              onClick={handleToggleEnabled}
              disabled={saving}
            >
              {channel.enabled
                ? t("settings.channels.line.disable")
                : t("settings.channels.line.enable")}
            </button>
            <button
              className="button-secondary"
              onClick={handleTestConnection}
              disabled={testing || !channel.enabled}
            >
              {testing ? t("settings.channels.common.testing") : t("settings.channels.line.test")}
            </button>
            <button className="button-danger" onClick={handleRemoveChannel} disabled={saving}>
              {t("settings.channels.line.remove")}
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
          <option value="pairing">{t("settings.channels.common.pairingCode")}</option>
          <option value="allowlist">{t("settings.channels.common.securityAllowlistOnly")}</option>
          <option value="open">{t("settings.channels.common.dmOpen")}</option>
        </select>
      </div>

      {securityMode === "pairing" && (
        <div className="settings-section" lang={language}>
          <h4>{t("settings.channels.common.generatePairingCode")}</h4>
          <p className="settings-description">
            {t("settings.channels.line.generatePairingDescription")}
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
                ? t("settings.channels.line.generating")
                : t("settings.channels.line.generateDmCode")}
            </button>
          )}
        </div>
      )}

      {/* Per-Context Security Policies (DM vs Group) */}
      <div className="settings-section">
        <h4>{t("settings.channels.common.contextPolicies")}</h4>
        <p className="settings-description">
          {t("settings.channels.line.contextPoliciesDescription")}
        </p>
        <ContextPolicySettings
          channelId={channel.id}
          channelType="line"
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
                  {user.username && <span className="user-username">{user.username}</span>}
                  <span className={`user-status ${user.allowed ? "allowed" : "pending"}`}>
                    {user.allowed
                      ? `✓ ${t("settings.channels.line.userAllowed")}`
                      : `○ ${t("settings.channels.line.userPending")}`}
                  </span>
                </div>
                {user.allowed && (
                  <button
                    className="button-small button-danger"
                    onClick={() => handleRevokeAccess(user.channelUserId)}
                  >
                    {t("settings.channels.line.revokeAllAccess")}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
