import { useState, useEffect, useCallback } from "react";
import { useTranslation } from "../i18n/useTranslation";
import { renderRichTemplate } from "../i18n/renderRichTemplate";
import { ChannelOwnerSettings } from "./ChannelOwnerSettings";
import { ChannelData, ChannelUserData, SecurityMode } from "../../shared/types";
import { ChannelSpecializationSettings } from "./ChannelSpecializationSettings";

interface DiscordSettingsProps {
  onStatusChange?: (connected: boolean) => void;
}

export function DiscordSettings({ onStatusChange }: DiscordSettingsProps) {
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
  const [applicationId, setApplicationId] = useState("");
  const [guildIds, setGuildIds] = useState("");
  const [channelName, setChannelName] = useState("Discord Bot");
  const [securityMode, setSecurityMode] = useState<SecurityMode>("pairing");
  // Pairing code state
  const [pairingCode, setPairingCode] = useState<string | null>(null);

  const loadChannel = useCallback(async () => {
    try {
      setLoading(true);
      const channels = await window.electronAPI.getGatewayChannels();
      const discordChannel = channels.find((c: ChannelData) => c.type === "discord");

      if (discordChannel) {
        setChannel(discordChannel);
        setChannelName(discordChannel.name);
        setSecurityMode(discordChannel.securityMode);
        onStatusChange?.(discordChannel.status === "connected");

        // Load users for this channel
        const channelUsers = await window.electronAPI.getGatewayUsers(discordChannel.id);
        setUsers(channelUsers);
      }
    } catch (error) {
      console.error("Failed to load Discord channel:", error);
    } finally {
      setLoading(false);
    }
  }, [onStatusChange]);

  useEffect(() => {
    loadChannel();
  }, [loadChannel]);

  useEffect(() => {
    const unsubscribe = window.electronAPI?.onGatewayUsersUpdated?.((data) => {
      if (data?.channelType !== "discord") return;
      if (channel && data?.channelId && data.channelId !== channel.id) return;
      loadChannel();
    });
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [channel?.id, loadChannel]);

  const handleAddChannel = async () => {
    if (!botToken.trim() || !applicationId.trim()) return;

    try {
      setSaving(true);
      setTestResult(null);

      // Parse guild IDs (comma-separated, optional)
      const parsedGuildIds = guildIds.trim()
        ? guildIds
            .split(",")
            .map((id) => id.trim())
            .filter((id) => id)
        : undefined;

      await window.electronAPI.addGatewayChannel({
        type: "discord",
        name: channelName,
        botToken: botToken.trim(),
        applicationId: applicationId.trim(),
        guildIds: parsedGuildIds,
        securityMode,
      });

      setBotToken("");
      setApplicationId("");
      setGuildIds("");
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

    if (!confirm(t("settings.channels.discord.confirmRemove"))) {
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
      const code = await window.electronAPI.generateGatewayPairing(channel.id, "");
      setPairingCode(code);
    } catch (error: Any) {
      console.error("Failed to generate pairing code:", error);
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
        {t("settings.channels.discord.loadingSettings")}
      </div>
    );
  }

  // No channel configured yet
  if (!channel) {
    return (
      <div className="discord-settings" lang={language}>
        <div className="settings-section">
          <h3>{t("settings.channels.discord.connectHeading")}</h3>
          <p className="settings-description">{t("settings.channels.discord.description")}</p>

          <div className="settings-field">
            <label>{t("settings.channels.discord.botName")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder={t("settings.channels.discord.botNamePlaceholder")}
              value={channelName}
              onChange={(e) => setChannelName(e.target.value)}
            />
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.discord.applicationId")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder="123456789012345678"
              value={applicationId}
              onChange={(e) => setApplicationId(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.discord.applicationIdHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.discord.botToken")}</label>
            <input
              type="password"
              className="settings-input"
              placeholder={t("settings.channels.discord.botTokenPlaceholder")}
              value={botToken}
              onChange={(e) => setBotToken(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.discord.tokenHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.discord.guildIds")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder="123456789012345678, 987654321098765432"
              value={guildIds}
              onChange={(e) => setGuildIds(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.discord.guildIdsHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.discord.securityMode")}</label>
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
              {securityMode === "allowlist" && t("settings.channels.discord.allowlistHint")}
              {securityMode === "open" && t("settings.channels.common.openModeHint")}
            </p>
          </div>

          {testResult && (
            <div className={`test-result ${testResult.success ? "success" : "error"}`}>
              {testResult.success ? (
                <>
                  {t("settings.channels.common.connectedAs", {
                    username: testResult.botUsername ?? "",
                  })}
                </>
              ) : (
                <>{testResult.error}</>
              )}
            </div>
          )}

          <button
            className="button-primary"
            onClick={handleAddChannel}
            disabled={saving || !botToken.trim() || !applicationId.trim()}
          >
            {saving ? t("settings.channels.common.adding") : t("settings.channels.discord.addBot")}
          </button>
        </div>

        <div className="settings-section">
          <h4>{t("settings.channels.discord.setupInstructions")}</h4>
          <ol className="setup-instructions">
            <li>
              {renderRichTemplate(t("settings.channels.common.goToPortal"), {
                portal: (
                  <a
                    href="https://discord.com/developers/applications"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Discord Developer Portal
                  </a>
                ),
              })}
            </li>
            <li>{t("settings.channels.discord.stepNewApp")}</li>
            <li>{t("settings.channels.discord.stepAppId")}</li>
            <li>{t("settings.channels.discord.stepAddBot")}</li>
            <li>{t("settings.channels.discord.stepResetToken")}</li>
            <li>{t("settings.channels.discord.stepEnableIntent")}</li>
            <li>{t("settings.channels.discord.stepOAuth")}</li>
            <li>{t("settings.channels.discord.stepPermissions")}</li>
            <li>{t("settings.channels.discord.stepOpenUrl")}</li>
          </ol>
        </div>
      </div>
    );
  }

  // Channel is configured
  return (
    <div className="discord-settings" lang={language}>
      <div className="settings-section">
        <div className="channel-header">
          <div className="channel-info">
            <h3>
              {channel.name}
              {channel.botUsername && <span className="bot-username">{channel.botUsername}</span>}
            </h3>
            <div className={`channel-status ${channel.status}`}>
              {channel.status === "connected" && t("settings.channels.common.connected")}
              {channel.status === "connecting" && t("settings.channels.common.connecting")}
              {channel.status === "disconnected" && t("settings.channels.common.disconnected")}
              {channel.status === "error" && t("settings.channels.common.error")}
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
              <>{t("settings.channels.common.connectionSuccessful")}</>
            ) : (
              <>{testResult.error}</>
            )}
          </div>
        )}
      </div>

      <div className="settings-section">
        <h4>{t("settings.channels.discord.securityModeHeading")}</h4>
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
        <div className="settings-section">
          <h4>{t("settings.channels.discord.generatePairingCode")}</h4>
          <p className="settings-description">
            {t("settings.channels.discord.pairingDescription")}
          </p>
          <button className="button-secondary" onClick={handleGeneratePairingCode}>
            {t("settings.channels.common.generateDmCode")}
          </button>
          {pairingCode && (
            <div className="pairing-code-display">
              <span className="pairing-code">{pairingCode}</span>
              <p className="settings-hint">{t("settings.channels.discord.pairingHint")}</p>
            </div>
          )}
        </div>
      )}

      <ChannelSpecializationSettings channelId={channel.id} />

      <ChannelOwnerSettings
        channel={channel}
        users={users}
        onSaved={(config) => setChannel((prev) => (prev ? { ...prev, config } : prev))}
      />

      <div className="settings-section">
        <h4>{t("settings.channels.discord.authorizedUsers")}</h4>
        {users.length === 0 ? (
          <p className="settings-description">{t("settings.channels.discord.noUsersConnected")}</p>
        ) : (
          <div className="users-list">
            {users.map((user) => (
              <div key={user.id} className="user-item">
                <div className="user-info">
                  <span className="user-name">{user.displayName}</span>
                  {user.username && <span className="user-username">@{user.username}</span>}
                  <span className={`user-status ${user.allowed ? "allowed" : "pending"}`}>
                    {user.allowed
                      ? t("settings.channels.common.allowed")
                      : t("settings.channels.common.pending")}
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

      <div className="settings-section">
        <h4>{t("settings.channels.discord.availableCommands")}</h4>
        <div className="commands-list">
          <div className="command-item">
            <code>/start</code> {t("settings.channels.common.commandStart")}
          </div>
          <div className="command-item">
            <code>/help</code> {t("settings.channels.common.commandHelp")}
          </div>
          <div className="command-item">
            <code>/workspaces</code> {t("settings.channels.common.commandWorkspaces")}
          </div>
          <div className="command-item">
            <code>/workspace</code> {t("settings.channels.common.commandWorkspace")}
          </div>
          <div className="command-item">
            <code>/addworkspace</code> {t("settings.channels.common.commandAddWorkspace")}
          </div>
          <div className="command-item">
            <code>/newtask</code> {t("settings.channels.common.commandNewTask")}
          </div>
          <div className="command-item">
            <code>/provider</code> {t("settings.channels.common.commandProvider")}
          </div>
          <div className="command-item">
            <code>/models</code> {t("settings.channels.common.commandModels")}
          </div>
          <div className="command-item">
            <code>/model</code> {t("settings.channels.common.commandModel")}
          </div>
          <div className="command-item">
            <code>/status</code> {t("settings.channels.common.commandStatus")}
          </div>
          <div className="command-item">
            <code>/cancel</code> {t("settings.channels.common.commandCancel")}
          </div>
          <div className="command-item">
            <code>/task</code> {t("settings.channels.common.commandTask")}
          </div>
          <div className="command-item">
            <code>/pair</code> {t("settings.channels.common.commandPair")}
          </div>
        </div>
      </div>
    </div>
  );
}
