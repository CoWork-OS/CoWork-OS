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

interface BlueBubblesSettingsProps {
  onStatusChange?: (connected: boolean) => void;
}

export function BlueBubblesSettings({ onStatusChange }: BlueBubblesSettingsProps) {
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
  const [channelName, setChannelName] = useState("BlueBubbles");
  const [securityMode, setSecurityMode] = useState<SecurityMode>("pairing");
  const [serverUrl, setServerUrl] = useState("");
  const [password, setPassword] = useState("");
  const [webhookPort, setWebhookPort] = useState(3101);
  const [webhookSecret, setWebhookSecret] = useState("");
  const [allowedContacts, setAllowedContacts] = useState("");
  const [ambientMode, setAmbientMode] = useState(false);
  const [captureSelfMessages, setCaptureSelfMessages] = useState(false);
  const [silentUnauthorized, setSilentUnauthorized] = useState(false);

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
      const bbChannel = channels.find((c: ChannelData) => c.type === "bluebubbles");

      if (bbChannel) {
        setChannel(bbChannel);
        setChannelName(bbChannel.name);
        setSecurityMode(bbChannel.securityMode);
        onStatusChange?.(bbChannel.status === "connected");

        // Load config settings
        if (bbChannel.config) {
          setServerUrl((bbChannel.config.serverUrl as string) || "");
          setPassword((bbChannel.config.password as string) || "");
          setWebhookPort((bbChannel.config.webhookPort as number) || 3101);
          setWebhookSecret((bbChannel.config.webhookSecret as string) || "");
          const contacts = (bbChannel.config.allowedContacts as string[]) || [];
          setAllowedContacts(contacts.join(", "));
          setAmbientMode(Boolean(bbChannel.config.ambientMode));
          setCaptureSelfMessages(Boolean(bbChannel.config.captureSelfMessages));
          setSilentUnauthorized(Boolean(bbChannel.config.silentUnauthorized));
        }

        // Load users for this channel
        const channelUsers = await window.electronAPI.getGatewayUsers(bbChannel.id);
        setUsers(channelUsers);

        // Load context policies
        const policies = await window.electronAPI.listContextPolicies(bbChannel.id);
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
      console.error("Failed to load BlueBubbles channel:", error);
    } finally {
      setLoading(false);
    }
  }, [onStatusChange]);

  useEffect(() => {
    loadChannel();
  }, [loadChannel]);

  useEffect(() => {
    const unsubscribe = window.electronAPI?.onGatewayUsersUpdated?.((data) => {
      if (data?.channelType !== "bluebubbles") return;
      if (channel && data?.channelId && data.channelId !== channel.id) return;
      loadChannel();
    });
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [channel?.id, loadChannel]);

  const handleAddChannel = async () => {
    if (!serverUrl.trim() || !password.trim()) {
      setTestResult({
        success: false,
        error: t("settings.channels.bluebubbles.serverUrlPasswordRequired"),
      });
      return;
    }

    try {
      setSaving(true);
      setTestResult(null);

      const contactList = allowedContacts
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean);

      await window.electronAPI.addGatewayChannel({
        type: "bluebubbles",
        name: channelName,
        securityMode,
        ambientMode,
        silentUnauthorized,
        captureSelfMessages,
        blueBubblesServerUrl: serverUrl.trim(),
        blueBubblesPassword: password.trim(),
        blueBubblesWebhookPort: webhookPort,
        blueBubblesWebhookSecret: webhookSecret.trim() || undefined,
        blueBubblesAllowedContacts: contactList.length > 0 ? contactList : undefined,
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

    if (!confirm(t("settings.channels.bluebubbles.confirmRemove"))) {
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

  const handleUpdateConfig = async (updates: Record<string, unknown>) => {
    if (!channel) return;
    try {
      setSaving(true);
      await window.electronAPI.updateGatewayChannel({
        id: channel.id,
        config: {
          ...channel.config,
          ...updates,
        },
      });
      await loadChannel();
    } catch (error: Any) {
      console.error("Failed to update BlueBubbles config:", error);
      setTestResult({ success: false, error: error.message });
    } finally {
      setSaving(false);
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
        {t("settings.channels.bluebubbles.loadingSettings")}
      </div>
    );
  }

  // No channel configured yet
  if (!channel) {
    return (
      <div className="bluebubbles-settings" lang={language}>
        <div className="settings-section">
          <h3>{t("settings.channels.common.connectHeading", { channel: "BlueBubbles" })}</h3>
          <p className="settings-description">{t("settings.channels.bluebubbles.description")}</p>

          <div className="settings-field">
            <label>{t("settings.channels.common.channelName")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder={t("settings.channels.bluebubbles.channelNamePlaceholder")}
              value={channelName}
              onChange={(e) => setChannelName(e.target.value)}
            />
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.bluebubbles.serverUrl")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder="http://192.168.1.100:1234"
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.bluebubbles.serverUrlHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.bluebubbles.serverPassword")}</label>
            <input
              type="password"
              className="settings-input"
              placeholder={t("settings.channels.bluebubbles.serverPasswordPlaceholder")}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.bluebubbles.serverPasswordHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.bluebubbles.webhookPort")}</label>
            <input
              type="number"
              className="settings-input"
              placeholder="3101"
              value={webhookPort}
              onChange={(e) => setWebhookPort(parseInt(e.target.value) || 3101)}
            />
            <p className="settings-hint">{t("settings.channels.bluebubbles.webhookPortHint")}</p>
          </div>

          <div className="settings-field">
            <label>
              {t("settings.channels.bluebubbles.webhookSecret")}{" "}
              {t("settings.channels.common.optional")}
            </label>
            <input
              type="password"
              className="settings-input"
              placeholder={t("settings.channels.bluebubbles.webhookSecretPlaceholder")}
              value={webhookSecret}
              onChange={(e) => setWebhookSecret(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.bluebubbles.webhookSecretHint")}</p>
          </div>

          <div className="settings-field">
            <label>
              {t("settings.channels.bluebubbles.allowedContacts")}{" "}
              {t("settings.channels.common.optional")}
            </label>
            <input
              type="text"
              className="settings-input"
              placeholder="+1234567890, email@example.com"
              value={allowedContacts}
              onChange={(e) => setAllowedContacts(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.bluebubbles.contactsHint")}</p>
          </div>

          <div className="settings-field">
            <div className="settings-checkbox-label">
              <span>{t("settings.channels.bluebubbles.ambientMode")}</span>
              <label className="settings-toggle">
                <input
                  type="checkbox"
                  checked={ambientMode}
                  onChange={(e) => setAmbientMode(e.target.checked)}
                />
                <span className="toggle-slider" />
              </label>
            </div>
            <p className="settings-hint">{t("settings.channels.bluebubbles.ambientHint")}</p>
          </div>

          <div className="settings-field">
            <div className="settings-checkbox-label">
              <span>{t("settings.channels.bluebubbles.captureSelfMessages")}</span>
              <label className="settings-toggle">
                <input
                  type="checkbox"
                  checked={captureSelfMessages}
                  onChange={(e) => setCaptureSelfMessages(e.target.checked)}
                />
                <span className="toggle-slider" />
              </label>
            </div>
            <p className="settings-hint">{t("settings.channels.bluebubbles.outgoingHint")}</p>
          </div>

          <div className="settings-field">
            <div className="settings-checkbox-label">
              <span>{t("settings.channels.bluebubbles.silentUnauthorized")}</span>
              <label className="settings-toggle">
                <input
                  type="checkbox"
                  checked={silentUnauthorized}
                  onChange={(e) => setSilentUnauthorized(e.target.checked)}
                />
                <span className="toggle-slider" />
              </label>
            </div>
            <p className="settings-hint">{t("settings.channels.common.ambientSilentHint")}</p>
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
              {securityMode === "pairing" && t("settings.channels.bluebubbles.securityHintPairing")}
              {securityMode === "allowlist" && t("settings.channels.bluebubbles.allowlistHint")}
              {securityMode === "open" && t("settings.channels.bluebubbles.securityHintOpen")}
            </p>
          </div>

          {testResult && (
            <div className={`test-result ${testResult.success ? "success" : "error"}`}>
              {testResult.success ? (
                <>
                  {t("settings.channels.bluebubbles.connectedToChecked", {
                    username: testResult.botUsername ?? "",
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
            disabled={saving || !serverUrl.trim() || !password.trim()}
          >
            {saving
              ? t("settings.channels.bluebubbles.adding")
              : t("settings.channels.bluebubbles.addBlueBubbles")}
          </button>
        </div>

        <div className="settings-section">
          <h4>{t("settings.channels.bluebubbles.prerequisites")}</h4>
          <ol className="setup-instructions">
            <li>
              {t("settings.channels.bluebubbles.prerequisiteDownload")}{" "}
              <a href="https://bluebubbles.app/" target="_blank" rel="noopener noreferrer">
                {t("settings.channels.bluebubbles.serverFallback")}
              </a>{" "}
              {t("settings.channels.bluebubbles.prerequisiteOnMac")}
            </li>
            <li>{t("settings.channels.bluebubbles.prerequisiteConfigure")}</li>
            <li>{t("settings.channels.bluebubbles.prerequisiteAccessible")}</li>
          </ol>
        </div>

        <div className="settings-section">
          <h4>{t("settings.channels.bluebubbles.features")}</h4>
          <ul className="setup-instructions">
            <li>{t("settings.channels.bluebubbles.featureFullIntegration")}</li>
            <li>{t("settings.channels.bluebubbles.featureSendReceive")}</li>
            <li>{t("settings.channels.bluebubbles.featureWebhooks")}</li>
            <li>{t("settings.channels.bluebubbles.featureAnyPlatform")}</li>
            <li>{t("settings.channels.bluebubbles.featureGroupChat")}</li>
          </ul>
        </div>
      </div>
    );
  }

  // Channel is configured
  return (
    <div className="bluebubbles-settings" lang={language}>
      <div className="settings-section">
        <div className="channel-header">
          <div className="channel-info">
            <h3>
              {channel.name}
              {channel.botUsername && <span className="bot-username">{channel.botUsername}</span>}
            </h3>
            <div className={`channel-status ${channel.status}`}>
              {channel.status === "connected" && t("settings.channels.common.connected")}
              {channel.status === "connecting" &&
                t("settings.channels.bluebubbles.statusConnecting")}
              {channel.status === "disconnected" && t("settings.channels.common.disconnected")}
              {channel.status === "error" && t("settings.channels.bluebubbles.statusError")}
            </div>
          </div>
          <div className="channel-actions">
            <button
              className={channel.enabled ? "button-secondary" : "button-primary"}
              onClick={handleToggleEnabled}
              disabled={saving}
            >
              {channel.enabled
                ? t("settings.channels.bluebubbles.disable")
                : t("settings.channels.bluebubbles.enable")}
            </button>
            <button
              className="button-secondary"
              onClick={handleTestConnection}
              disabled={testing || !channel.enabled}
            >
              {testing
                ? t("settings.channels.common.testing")
                : t("settings.channels.bluebubbles.test")}
            </button>
            <button className="button-danger" onClick={handleRemoveChannel} disabled={saving}>
              {t("settings.channels.common.remove")}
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

      <div className="settings-section">
        <h4>{t("settings.channels.bluebubbles.ambientInbox")}</h4>
        <div className="settings-field">
          <div className="settings-checkbox-label">
            <span>{t("settings.channels.bluebubbles.ambientMode")}</span>
            <label className="settings-toggle">
              <input
                type="checkbox"
                checked={ambientMode}
                onChange={async (e) => {
                  const checked = e.target.checked;
                  setAmbientMode(checked);
                  await handleUpdateConfig({ ambientMode: checked });
                }}
                disabled={saving}
              />
              <span className="toggle-slider" />
            </label>
          </div>
          <p className="settings-hint">{t("settings.channels.bluebubbles.ambientHint")}</p>
        </div>

        <div className="settings-field">
          <div className="settings-checkbox-label">
            <span>{t("settings.channels.bluebubbles.captureSelfMessages")}</span>
            <label className="settings-toggle">
              <input
                type="checkbox"
                checked={captureSelfMessages}
                onChange={async (e) => {
                  const checked = e.target.checked;
                  setCaptureSelfMessages(checked);
                  await handleUpdateConfig({ captureSelfMessages: checked });
                }}
                disabled={saving}
              />
              <span className="toggle-slider" />
            </label>
          </div>
          <p className="settings-hint">{t("settings.channels.bluebubbles.outgoingHint")}</p>
        </div>

        <div className="settings-field">
          <div className="settings-checkbox-label">
            <span>{t("settings.channels.bluebubbles.silentUnauthorized")}</span>
            <label className="settings-toggle">
              <input
                type="checkbox"
                checked={silentUnauthorized}
                onChange={async (e) => {
                  const checked = e.target.checked;
                  setSilentUnauthorized(checked);
                  await handleUpdateConfig({ silentUnauthorized: checked });
                }}
                disabled={saving}
              />
              <span className="toggle-slider" />
            </label>
          </div>
          <p className="settings-hint">{t("settings.channels.common.ambientSilentHint")}</p>
        </div>
      </div>

      {securityMode === "pairing" && (
        <div className="settings-section" lang={language}>
          <h4>{t("settings.channels.common.generatePairingCode")}</h4>
          <p className="settings-description">
            {t("settings.channels.bluebubbles.pairingDescription")}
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
                ? t("settings.channels.bluebubbles.generating")
                : t("settings.channels.bluebubbles.generateDmCode")}
            </button>
          )}
        </div>
      )}

      {/* Per-Context Security Policies (DM vs Group) */}
      <div className="settings-section">
        <h4>{t("settings.channels.common.contextPolicies")}</h4>
        <p className="settings-description">{t("settings.channels.common.restrictedSecurity")}</p>
        <ContextPolicySettings
          channelId={channel.id}
          channelType="bluebubbles"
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
                      ? "✓ " + t("settings.channels.bluebubbles.userAllowed")
                      : "○ " + t("settings.channels.bluebubbles.userPending")}
                  </span>
                </div>
                {user.allowed && (
                  <button
                    className="button-small button-danger"
                    onClick={() => handleRevokeAccess(user.channelUserId)}
                  >
                    {t("settings.channels.bluebubbles.revokeAllAccess")}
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
