import { useCallback, useEffect, useState } from "react";
import { ChannelOwnerSettings } from "./ChannelOwnerSettings";
import {
  ChannelData,
  ChannelUserData,
  ContextPolicy,
  ContextType,
  SecurityMode,
} from "../../shared/types";
import { ContextPolicySettings } from "./ContextPolicySettings";
import { PairingCodeDisplay } from "./PairingCodeDisplay";
import { useTranslation } from "../i18n/useTranslation";
import { channelStatusLabel } from "./channel-status-copy";

interface FeishuSettingsProps {
  onStatusChange?: (connected: boolean) => void;
}

export function FeishuSettings({ onStatusChange }: FeishuSettingsProps) {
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
  const [channelName, setChannelName] = useState("Feishu / Lark Bot");
  const [appId, setAppId] = useState("");
  const [appSecret, setAppSecret] = useState("");
  const [verificationToken, setVerificationToken] = useState("");
  const [encryptKey, setEncryptKey] = useState("");
  const [webhookPort, setWebhookPort] = useState("3980");
  const [webhookPath, setWebhookPath] = useState("/feishu/webhook");
  const [securityMode, setSecurityMode] = useState<SecurityMode>("pairing");
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [pairingExpiresAt, setPairingExpiresAt] = useState<number>(0);
  const [generatingCode, setGeneratingCode] = useState(false);
  const [contextPolicies, setContextPolicies] = useState<Record<ContextType, ContextPolicy>>(
    {} as Record<ContextType, ContextPolicy>,
  );
  const [savingPolicy, setSavingPolicy] = useState(false);

  const loadChannel = useCallback(async () => {
    try {
      setLoading(true);
      const channels = await window.electronAPI.getGatewayChannels();
      const existing = channels.find((entry: ChannelData) => entry.type === "feishu");
      if (!existing) {
        setChannel(null);
        setUsers([]);
        onStatusChange?.(false);
        return;
      }

      setChannel(existing);
      setChannelName(existing.name);
      setSecurityMode(existing.securityMode);
      onStatusChange?.(existing.status === "connected");

      const [channelUsers, policies] = await Promise.all([
        window.electronAPI.getGatewayUsers(existing.id),
        window.electronAPI.listContextPolicies(existing.id),
      ]);
      setUsers(channelUsers);

      const policyMap: Record<ContextType, ContextPolicy> = {} as Record<
        ContextType,
        ContextPolicy
      >;
      for (const policy of policies) {
        policyMap[policy.contextType as ContextType] = policy;
      }
      setContextPolicies(policyMap);
    } catch (error) {
      console.error("Failed to load Feishu channel:", error);
    } finally {
      setLoading(false);
    }
  }, [onStatusChange]);

  useEffect(() => {
    loadChannel();
  }, [loadChannel]);

  useEffect(() => {
    const unsubscribe = window.electronAPI?.onGatewayUsersUpdated?.((data) => {
      if (data?.channelType !== "feishu") return;
      if (channel && data?.channelId && data.channelId !== channel.id) return;
      loadChannel();
    });
    return () => unsubscribe?.();
  }, [channel?.id, loadChannel]);

  const handleAddChannel = async () => {
    if (!appId.trim() || !appSecret.trim()) return;
    try {
      setSaving(true);
      setTestResult(null);
      await window.electronAPI.addGatewayChannel({
        type: "feishu",
        name: channelName,
        feishuAppId: appId.trim(),
        feishuAppSecret: appSecret.trim(),
        feishuVerificationToken: verificationToken.trim() || undefined,
        feishuEncryptKey: encryptKey.trim() || undefined,
        webhookPort: parseInt(webhookPort, 10) || 3980,
        webhookPath: webhookPath.trim() || "/feishu/webhook",
        securityMode,
      });
      setAppId("");
      setAppSecret("");
      setVerificationToken("");
      setEncryptKey("");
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
    if (!confirm(t("settings.channels.feishu.confirmRemove"))) return;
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
      await window.electronAPI.updateGatewayChannel({ id: channel.id, securityMode: mode });
      setSecurityMode(mode);
      setChannel({ ...channel, securityMode: mode });
    } catch (error) {
      console.error("Failed to update Feishu security mode:", error);
    }
  };

  const handleGeneratePairingCode = async () => {
    if (!channel) return;
    try {
      setGeneratingCode(true);
      const code = await window.electronAPI.generateGatewayPairing(channel.id, "");
      setPairingCode(code);
      setPairingExpiresAt(Date.now() + 5 * 60 * 1000);
    } catch (error) {
      console.error("Failed to generate Feishu pairing code:", error);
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
      setContextPolicies((prev) => ({ ...prev, [contextType]: updated }));
    } catch (error) {
      console.error("Failed to update Feishu context policy:", error);
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleRevokeAccess = async (userId: string) => {
    if (!channel) return;
    try {
      await window.electronAPI.revokeGatewayAccess(channel.id, userId);
      await loadChannel();
    } catch (error) {
      console.error("Failed to revoke Feishu access:", error);
    }
  };

  if (loading) {
    return (
      <div className="settings-loading" lang={language}>
        {t("settings.channels.feishu.loadingSettings")}
      </div>
    );
  }

  if (!channel) {
    return (
      <div className="googlechat-settings" lang={language}>
        <div className="settings-section">
          <h3>{t("settings.channels.feishu.connectHeading")}</h3>
          <p className="settings-description">{t("settings.channels.feishu.description")}</p>

          <div className="settings-field">
            <label>{t("settings.channels.common.botName")}</label>
            <input
              className="settings-input"
              value={channelName}
              onChange={(e) => setChannelName(e.target.value)}
            />
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.feishu.appId")}</label>
            <input
              className="settings-input"
              value={appId}
              onChange={(e) => setAppId(e.target.value)}
            />
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.feishu.appSecret")}</label>
            <input
              type="password"
              className="settings-input"
              value={appSecret}
              onChange={(e) => setAppSecret(e.target.value)}
            />
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.feishu.verificationTokenLabel")}</label>
            <input
              className="settings-input"
              value={verificationToken}
              onChange={(e) => setVerificationToken(e.target.value)}
            />
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.feishu.encryptKeyLabel")}</label>
            <input
              type="password"
              className="settings-input"
              value={encryptKey}
              onChange={(e) => setEncryptKey(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.feishu.encryptKeyHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.feishu.webhookPort")}</label>
            <input
              type="number"
              className="settings-input"
              value={webhookPort}
              onChange={(e) => setWebhookPort(e.target.value)}
            />
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.feishu.webhookPath")}</label>
            <input
              className="settings-input"
              value={webhookPath}
              onChange={(e) => setWebhookPath(e.target.value)}
            />
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.common.securityMode")}</label>
            <select
              className="settings-select"
              value={securityMode}
              onChange={(e) => setSecurityMode(e.target.value as SecurityMode)}
            >
              <option value="pairing">{t("settings.channels.feishu.pairingCodeRequired")}</option>
              <option value="allowlist">{t("settings.channels.feishu.allowlistOnly")}</option>
              <option value="open">{t("settings.channels.feishu.openAccess")}</option>
            </select>
          </div>

          <button
            className="settings-button settings-button-primary"
            onClick={handleAddChannel}
            disabled={saving}
          >
            {saving
              ? t("settings.channels.feishu.connecting")
              : t("settings.channels.feishu.addChannel")}
          </button>

          {testResult && (
            <div className={`settings-status ${testResult.success ? "success" : "error"}`}>
              {testResult.success
                ? t("settings.channels.feishu.connectedAs", {
                    name: testResult.botUsername || t("settings.channels.feishu.botFallback"),
                  })
                : testResult.error}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="googlechat-settings" lang={language}>
      <div className="settings-section">
        <h3>{t("settings.channels.feishu.channelHeading")}</h3>
        <div className="settings-status-row">
          <span className={`settings-badge status-${channel.status}`}>
            {channelStatusLabel(t, channel.status)}
          </span>
          <span className="settings-muted">{channel.name}</span>
        </div>
        <div className="settings-actions">
          <button className="settings-button" onClick={handleTestConnection} disabled={testing}>
            {testing
              ? t("settings.channels.common.testing")
              : t("settings.channels.feishu.testConnection")}
          </button>
          <button className="settings-button" onClick={handleToggleEnabled} disabled={saving}>
            {channel.enabled
              ? t("settings.channels.feishu.disable")
              : t("settings.channels.feishu.enable")}
          </button>
          <button
            className="settings-button settings-button-danger"
            onClick={handleRemoveChannel}
            disabled={saving}
          >
            {t("settings.channels.feishu.remove")}
          </button>
        </div>
        {testResult && (
          <div className={`settings-status ${testResult.success ? "success" : "error"}`}>
            {testResult.success
              ? t("settings.channels.feishu.connectedAs", {
                  name: testResult.botUsername || t("settings.channels.feishu.botFallback"),
                })
              : testResult.error}
          </div>
        )}
      </div>

      <div className="settings-section">
        <h3>{t("settings.channels.feishu.accessControl")}</h3>
        <div className="settings-field">
          <label>{t("settings.channels.common.securityMode")}</label>
          <select
            className="settings-select"
            value={securityMode}
            onChange={(e) => handleUpdateSecurityMode(e.target.value as SecurityMode)}
          >
            <option value="pairing">{t("settings.channels.feishu.pairingCodeRequired")}</option>
            <option value="allowlist">{t("settings.channels.feishu.allowlistOnly")}</option>
            <option value="open">{t("settings.channels.feishu.openAccess")}</option>
          </select>
        </div>

        {securityMode === "pairing" && (
          <div className="settings-field" lang={language}>
            <button
              className="settings-button"
              onClick={handleGeneratePairingCode}
              disabled={generatingCode}
            >
              {generatingCode
                ? t("settings.channels.feishu.generating")
                : t("settings.channels.feishu.generateDmPairingCode")}
            </button>
            {pairingCode && (
              <PairingCodeDisplay
                code={pairingCode}
                expiresAt={pairingExpiresAt}
                onRegenerate={handleGeneratePairingCode}
                isRegenerating={generatingCode}
              />
            )}
          </div>
        )}
      </div>

      <div className="settings-section">
        <h3>{t("settings.channels.common.contextPolicies")}</h3>
        <ContextPolicySettings
          channelId={channel.id}
          channelType="feishu"
          policies={{
            dm: contextPolicies.dm,
            group: contextPolicies.group,
          }}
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
        <h3>{t("settings.channels.common.authorizedUsers")}</h3>
        {users.length === 0 ? (
          <p className="settings-description">{t("settings.channels.feishu.noPairedUsers")}</p>
        ) : (
          <div className="settings-list">
            {users.map((user) => (
              <div key={user.id} className="settings-list-item">
                <div>
                  <strong>{user.displayName || user.channelUserId}</strong>
                  <div className="settings-hint">{user.channelUserId}</div>
                </div>
                <button
                  className="settings-button settings-button-danger"
                  onClick={() => handleRevokeAccess(user.channelUserId)}
                >
                  {t("settings.channels.feishu.revokeAllAccess")}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
