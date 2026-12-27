import { useState, useEffect, useCallback } from "react";
import { useTranslation } from "../i18n/useTranslation";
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
import { ResearchChannelsSettings } from "./ResearchChannelsSettings";
import { ChannelSpecializationSettings } from "./ChannelSpecializationSettings";

interface TelegramSettingsProps {
  onStatusChange?: (connected: boolean) => void;
}

export function TelegramSettings({ onStatusChange }: TelegramSettingsProps) {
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
  const [botToken, setBotToken] = useState("");
  const [channelName, setChannelName] = useState("Telegram Bot");
  const [securityMode, setSecurityMode] = useState<SecurityMode>("pairing");
  const [groupRoutingMode, setGroupRoutingMode] = useState<
    "all" | "mentionsOnly" | "mentionsOrCommands" | "commandsOnly"
  >("mentionsOrCommands");
  const [allowedGroupChatIds, setAllowedGroupChatIds] = useState("");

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
      const telegramChannel = channels.find((c: ChannelData) => c.type === "telegram");

      if (telegramChannel) {
        setChannel(telegramChannel);
        setChannelName(telegramChannel.name);
        setSecurityMode(telegramChannel.securityMode);
        setGroupRoutingMode(
          ((telegramChannel.config.groupRoutingMode as
            | "all"
            | "mentionsOnly"
            | "mentionsOrCommands"
            | "commandsOnly") || "mentionsOrCommands") as
            | "all"
            | "mentionsOnly"
            | "mentionsOrCommands"
            | "commandsOnly",
        );
        setAllowedGroupChatIds(
          Array.isArray(telegramChannel.config.allowedGroupChatIds)
            ? (telegramChannel.config.allowedGroupChatIds as string[]).join(", ")
            : "",
        );
        onStatusChange?.(telegramChannel.status === "connected");

        // Load users for this channel
        const channelUsers = await window.electronAPI.getGatewayUsers(telegramChannel.id);
        setUsers(channelUsers);

        // Load context policies
        const policies = await window.electronAPI.listContextPolicies(telegramChannel.id);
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
      console.error("Failed to load Telegram channel:", error);
    } finally {
      setLoading(false);
    }
  }, [onStatusChange]);

  useEffect(() => {
    loadChannel();
  }, [loadChannel]);

  useEffect(() => {
    const unsubscribe = window.electronAPI?.onGatewayUsersUpdated?.((data) => {
      if (data?.channelType !== "telegram") return;
      if (channel && data?.channelId && data.channelId !== channel.id) return;
      loadChannel();
    });
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [channel?.id, loadChannel]);

  const handleAddChannel = async () => {
    if (!botToken.trim()) return;

    try {
      setSaving(true);
      setTestResult(null);

      await window.electronAPI.addGatewayChannel({
        type: "telegram",
        name: channelName,
        botToken: botToken.trim(),
        groupRoutingMode,
        telegramAllowedGroupChatIds: allowedGroupChatIds
          .split(",")
          .map((value) => value.trim())
          .filter(Boolean),
        securityMode,
      });

      setBotToken("");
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

    if (!confirm(t("settings.channels.telegram.confirmRemove"))) {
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

  const handleUpdateRoutingSettings = async () => {
    if (!channel) return;
    try {
      setSaving(true);
      const nextConfig = {
        ...channel.config,
        groupRoutingMode,
        allowedGroupChatIds: allowedGroupChatIds
          .split(",")
          .map((value) => value.trim())
          .filter(Boolean),
      };
      await window.electronAPI.updateGatewayChannel({
        id: channel.id,
        config: nextConfig,
      });
      setChannel({ ...channel, config: nextConfig });
    } catch (error: Any) {
      setTestResult({ success: false, error: error.message });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="settings-loading" lang={language}>
        {t("settings.channels.telegram.loadingSettings")}
      </div>
    );
  }

  // No channel configured yet
  if (!channel) {
    return (
      <div className="telegram-settings" lang={language}>
        <div className="settings-section">
          <h3>{t("settings.channels.telegram.connectHeading")}</h3>
          <p className="settings-description">{t("settings.channels.telegram.description")}</p>

          <div className="settings-field">
            <label>{t("settings.channels.telegram.botName")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder={t("settings.channels.telegram.botNamePlaceholder")}
              value={channelName}
              onChange={(e) => setChannelName(e.target.value)}
            />
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.telegram.botToken")}</label>
            <input
              type="password"
              className="settings-input"
              placeholder="1234567890:ABCdefGHI..."
              value={botToken}
              onChange={(e) => setBotToken(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.telegram.botTokenHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.telegram.securityMode")}</label>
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
              {securityMode === "pairing" && t("settings.channels.common.pairingModeHint")}
              {securityMode === "allowlist" && t("settings.channels.telegram.allowlistHint")}
              {securityMode === "open" && t("settings.channels.common.openModeHint")}
            </p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.telegram.groupRouting")}</label>
            <select
              className="settings-select"
              value={groupRoutingMode}
              onChange={(e) =>
                setGroupRoutingMode(
                  e.target.value as "all" | "mentionsOnly" | "mentionsOrCommands" | "commandsOnly",
                )
              }
            >
              <option value="mentionsOrCommands">
                {t("settings.channels.telegram.mentionsOrCommands")}
              </option>
              <option value="mentionsOnly">{t("settings.channels.telegram.mentionsOnly")}</option>
              <option value="commandsOnly">{t("settings.channels.telegram.commandsOnly")}</option>
              <option value="all">{t("settings.channels.telegram.allMessages")}</option>
            </select>
            <p className="settings-hint">{t("settings.channels.telegram.groupRoutingHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.telegram.allowedGroupIds")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder="-10012345, -10067890"
              value={allowedGroupChatIds}
              onChange={(e) => setAllowedGroupChatIds(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.telegram.allowedGroupIdsHint")}</p>
          </div>

          {testResult && (
            <div className={`test-result ${testResult.success ? "success" : "error"}`}>
              {testResult.success ? (
                <>
                  {t("settings.channels.telegram.connectedAs", {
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
            disabled={saving || !botToken.trim()}
          >
            {saving ? t("settings.channels.common.adding") : t("settings.channels.telegram.addBot")}
          </button>
        </div>
      </div>
    );
  }

  // Channel is configured
  return (
    <div className="telegram-settings" lang={language}>
      <div className="settings-section">
        <div className="channel-header">
          <div className="channel-info">
            <h3>
              {channel.name}
              {channel.botUsername && <span className="bot-username">@{channel.botUsername}</span>}
            </h3>
            <div className={`channel-status ${channel.status}`}>
              {channel.status === "connected" &&
                t("settings.channels.common.statusConnectedMarked")}
              {channel.status === "connecting" &&
                t("settings.channels.common.statusConnectingMarked")}
              {channel.status === "disconnected" &&
                t("settings.channels.common.statusDisconnectedMarked")}
              {channel.status === "error" && t("settings.channels.common.statusErrorMarked")}
            </div>
          </div>
          <div className="channel-actions">
            <button
              className={channel.enabled ? "button-secondary" : "button-primary"}
              onClick={handleToggleEnabled}
              disabled={saving}
            >
              {channel.enabled
                ? t("settings.channels.common.disable")
                : t("settings.channels.common.enable")}
            </button>
            <button
              className="button-secondary"
              onClick={handleTestConnection}
              disabled={testing || !channel.enabled}
            >
              {testing ? t("settings.channels.common.testing") : t("settings.channels.common.test")}
            </button>
            <button className="button-danger" onClick={handleRemoveChannel} disabled={saving}>
              {t("settings.channels.common.remove")}
            </button>
          </div>
        </div>

        {testResult && (
          <div className={`test-result ${testResult.success ? "success" : "error"}`}>
            {testResult.success ? (
              <>{t("settings.channels.common.connectionSuccessfulChecked")}</>
            ) : (
              <>✗ {testResult.error}</>
            )}
          </div>
        )}
      </div>

      <div className="settings-section">
        <h4>{t("settings.channels.telegram.securityModeHeading")}</h4>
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

      <div className="settings-section">
        <h4>{t("settings.channels.telegram.groupRoutingHeading")}</h4>
        <div className="settings-field">
          <label>{t("settings.channels.telegram.routingRule")}</label>
          <select
            className="settings-select"
            value={groupRoutingMode}
            onChange={(e) =>
              setGroupRoutingMode(
                e.target.value as "all" | "mentionsOnly" | "mentionsOrCommands" | "commandsOnly",
              )
            }
          >
            <option value="mentionsOrCommands">
              {t("settings.channels.telegram.mentionsOrCommands")}
            </option>
            <option value="mentionsOnly">{t("settings.channels.telegram.mentionsOnly")}</option>
            <option value="commandsOnly">{t("settings.channels.telegram.commandsOnly")}</option>
            <option value="all">{t("settings.channels.telegram.allMessages")}</option>
          </select>
        </div>
        <div className="settings-field">
          <label>{t("settings.channels.telegram.allowedGroupIdsLabel")}</label>
          <input
            type="text"
            className="settings-input"
            placeholder="-10012345, -10067890"
            value={allowedGroupChatIds}
            onChange={(e) => setAllowedGroupChatIds(e.target.value)}
          />
          <p className="settings-hint">{t("settings.channels.telegram.restrictRouting")}</p>
        </div>
        <button
          className="button-secondary"
          onClick={handleUpdateRoutingSettings}
          disabled={saving}
        >
          {saving
            ? t("settings.channels.common.saving")
            : t("settings.channels.telegram.saveRouting")}
        </button>
      </div>

      {securityMode === "pairing" && (
        <div className="settings-section" lang={language}>
          <h4>{t("settings.channels.telegram.generatePairingCode")}</h4>
          <p className="settings-description">
            {t("settings.channels.telegram.pairingDescription")}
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
                ? t("settings.channels.telegram.generating")
                : t("settings.channels.telegram.generateDmCode")}
            </button>
          )}
        </div>
      )}

      <ResearchChannelsSettings
        channelId={channel.id}
        channelConfig={(channel.config || {}) as Record<string, unknown>}
        onConfigChange={async (config) => {
          await window.electronAPI.updateGatewayChannel({
            id: channel.id,
            config: { ...channel.config, ...config },
          });
          setChannel({ ...channel, config: { ...channel.config, ...config } });
        }}
        channelType="telegram"
      />

      <ChannelSpecializationSettings channelId={channel.id} />

      {/* Per-Context Security Policies (DM vs Group) */}
      <div className="settings-section">
        <h4>{t("settings.channels.telegram.contextPolicies")}</h4>
        <p className="settings-description">{t("settings.channels.common.restrictedSecurity")}</p>
        <ContextPolicySettings
          channelId={channel.id}
          channelType="telegram"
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
        <h4>{t("settings.channels.telegram.authorizedUsers")}</h4>
        {users.length === 0 ? (
          <p className="settings-description">{t("settings.channels.telegram.noUsersConnected")}</p>
        ) : (
          <div className="users-list">
            {users.map((user) => (
              <div key={user.id} className="user-item">
                <div className="user-info">
                  <span className="user-name">{user.displayName}</span>
                  {user.username && <span className="user-username">@{user.username}</span>}
                  <span className={`user-status ${user.allowed ? "allowed" : "pending"}`}>
                    {user.allowed
                      ? t("settings.channels.telegram.userAllowed")
                      : t("settings.channels.telegram.userPending")}
                  </span>
                </div>
                {user.allowed && (
                  <button
                    className="button-small button-danger"
                    onClick={() => handleRevokeAccess(user.channelUserId)}
                  >
                    {t("settings.channels.common.revokeAllAccess")}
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
