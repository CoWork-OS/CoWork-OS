import { useState, useEffect, useCallback } from "react";
import { ChannelOwnerSettings } from "./ChannelOwnerSettings";
import { useTranslation } from "../i18n/useTranslation";
import { renderRichTemplate } from "../i18n/renderRichTemplate";
import { ChannelData, ChannelUserData, SecurityMode } from "../../shared/types";

interface ImessageSettingsProps {
  onStatusChange?: (connected: boolean) => void;
}

type DmPolicy = "open" | "allowlist" | "pairing" | "disabled";
type GroupPolicy = "open" | "allowlist" | "disabled";

export function ImessageSettings({ onStatusChange }: ImessageSettingsProps) {
  const { t, language } = useTranslation();
  const [channel, setChannel] = useState<ChannelData | null>(null);
  const [users, setUsers] = useState<ChannelUserData[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; error?: string } | null>(null);

  // Form state
  const [channelName, setChannelName] = useState("iMessage");
  const [securityMode, setSecurityMode] = useState<SecurityMode>("pairing");
  const [cliPath, setCliPath] = useState("");
  const [dbPath, setDbPath] = useState("");
  const [allowedContacts, setAllowedContacts] = useState("");
  const [dmPolicy, setDmPolicy] = useState<DmPolicy>("pairing");
  const [groupPolicy, setGroupPolicy] = useState<GroupPolicy>("allowlist");
  const [ambientMode, setAmbientMode] = useState(false);
  const [silentUnauthorized, setSilentUnauthorized] = useState(false);
  const [captureSelfMessages, setCaptureSelfMessages] = useState(false);

  // Pairing code state
  const [pairingCode, setPairingCode] = useState<string | null>(null);

  // Check if we're on macOS
  const [isMacOS, setIsMacOS] = useState(true);

  const loadChannel = useCallback(async () => {
    try {
      setLoading(true);
      const channels = await window.electronAPI.getGatewayChannels();
      const imessageChannel = channels.find((c: ChannelData) => c.type === "imessage");

      if (imessageChannel) {
        setChannel(imessageChannel);
        setChannelName(imessageChannel.name);
        setSecurityMode(imessageChannel.securityMode);
        onStatusChange?.(imessageChannel.status === "connected");

        // Load config settings
        if (imessageChannel.config) {
          setCliPath((imessageChannel.config.cliPath as string) || "");
          setDbPath((imessageChannel.config.dbPath as string) || "");
          setDmPolicy((imessageChannel.config.dmPolicy as DmPolicy) || "pairing");
          setGroupPolicy((imessageChannel.config.groupPolicy as GroupPolicy) || "allowlist");
          const contacts = (imessageChannel.config.allowedContacts as string[]) || [];
          setAllowedContacts(contacts.join(", "));
          setAmbientMode(Boolean(imessageChannel.config.ambientMode));
          setSilentUnauthorized(Boolean(imessageChannel.config.silentUnauthorized));
          setCaptureSelfMessages(Boolean(imessageChannel.config.captureSelfMessages));
        }

        // Load users for this channel
        const channelUsers = await window.electronAPI.getGatewayUsers(imessageChannel.id);
        setUsers(channelUsers);
      }
    } catch (error) {
      console.error("Failed to load iMessage channel:", error);
    } finally {
      setLoading(false);
    }
  }, [onStatusChange]);

  useEffect(() => {
    // Check platform
    const platform = navigator.platform.toLowerCase();
    setIsMacOS(platform.includes("mac"));

    loadChannel();
  }, [loadChannel]);

  useEffect(() => {
    const unsubscribe = window.electronAPI?.onGatewayUsersUpdated?.((data) => {
      if (data?.channelType !== "imessage") return;
      if (channel && data?.channelId && data.channelId !== channel.id) return;
      loadChannel();
    });
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [channel?.id, loadChannel]);

  const handleAddChannel = async () => {
    try {
      setSaving(true);
      setTestResult(null);

      await window.electronAPI.addGatewayChannel({
        type: "imessage",
        name: channelName,
        securityMode,
        cliPath: cliPath || undefined,
        dbPath: dbPath || undefined,
        dmPolicy,
        groupPolicy,
        allowedContacts: allowedContacts
          .split(",")
          .map((c) => c.trim())
          .filter(Boolean),
        ambientMode,
        silentUnauthorized,
        captureSelfMessages,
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

    if (!confirm(t("settings.channels.imessage.confirmRemove"))) {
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

  const handleUpdateConfig = async (next: Record<string, unknown>) => {
    if (!channel) return;

    try {
      await window.electronAPI.updateGatewayChannel({
        id: channel.id,
        config: { ...channel.config, ...next },
      });
      setChannel({ ...channel, config: { ...channel.config, ...next } });
    } catch (error: Any) {
      console.error("Failed to update iMessage config:", error);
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

  if (!isMacOS) {
    return (
      <div className="imessage-settings" lang={language}>
        <div className="settings-section">
          <h3>iMessage</h3>
          <div className="settings-warning">{t("settings.channels.imessage.macOnly")}</div>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="settings-loading" lang={language}>
        {t("settings.channels.imessage.loadingSettings")}
      </div>
    );
  }

  // No channel configured yet
  if (!channel) {
    return (
      <div className="imessage-settings" lang={language}>
        <div className="settings-section">
          <h3>{t("settings.channels.imessage.connectHeading")}</h3>
          <p className="settings-description">{t("settings.channels.imessage.description")}</p>

          <div className="settings-callout info">
            <strong>{t("settings.channels.imessage.setupHeading")}</strong>
            <ol style={{ margin: "8px 0 0 0", paddingLeft: "20px" }}>
              <li style={{ marginBottom: "8px" }}>
                <strong>{t("settings.channels.imessage.installCli")}</strong>
                <br />
                <code style={{ display: "inline-block", marginTop: "4px" }}>
                  brew install steipete/tap/imsg
                </code>
              </li>
              <li style={{ marginBottom: "8px" }}>
                <strong>{t("settings.channels.imessage.grantDiskAccess")}</strong>
                <br />
                <span style={{ fontSize: "13px" }}>
                  {t("settings.channels.imessage.diskAccessHint")}
                  <br />
                  {renderRichTemplate(t("settings.channels.imessage.openDiskSettings"), {
                    path: <strong>{t("settings.channels.imessage.diskSettingsPath")}</strong>,
                  })}
                  <br />
                  {renderRichTemplate(t("settings.channels.imessage.enableDiskAccess"), {
                    terminal: <strong>Terminal</strong>,
                  })}
                </span>
              </li>
              <li style={{ marginBottom: "8px" }}>
                <strong>{t("settings.channels.imessage.signInHeading")}</strong>
                <br />
                <span style={{ fontSize: "13px" }}>
                  {t("settings.channels.imessage.signInHint")}
                </span>
              </li>
            </ol>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.imessage.channelName")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder={t("settings.channels.imessage.channelNamePlaceholder")}
              value={channelName}
              onChange={(e) => setChannelName(e.target.value)}
            />
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.imessage.securityMode")}</label>
            <select
              className="settings-select"
              value={securityMode}
              onChange={(e) => setSecurityMode(e.target.value as SecurityMode)}
            >
              <option value="open">{t("settings.channels.common.securityOpen")}</option>
              <option value="allowlist">{t("settings.channels.imessage.allowlist")}</option>
              <option value="pairing">{t("settings.channels.common.securityPairing")}</option>
            </select>
            <p className="settings-hint">{t("settings.channels.imessage.securityHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.imessage.dmPolicy")}</label>
            <select
              className="settings-select"
              value={dmPolicy}
              onChange={(e) => setDmPolicy(e.target.value as DmPolicy)}
            >
              <option value="open">{t("settings.channels.common.dmOpen")}</option>
              <option value="allowlist">{t("settings.channels.common.dmAllowlist")}</option>
              <option value="pairing">{t("settings.channels.common.dmPairing")}</option>
              <option value="disabled">{t("settings.channels.common.dmDisabled")}</option>
            </select>
            <p className="settings-hint">{t("settings.channels.common.dmPolicyHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.imessage.groupPolicy")}</label>
            <select
              className="settings-select"
              value={groupPolicy}
              onChange={(e) => setGroupPolicy(e.target.value as GroupPolicy)}
            >
              <option value="open">{t("settings.channels.common.dmOpen")}</option>
              <option value="allowlist">{t("settings.channels.common.groupAllowlist")}</option>
              <option value="disabled">{t("settings.channels.common.dmDisabled")}</option>
            </select>
            <p className="settings-hint">{t("settings.channels.common.groupPolicyHint")}</p>
          </div>

          {(securityMode === "allowlist" ||
            dmPolicy === "allowlist" ||
            groupPolicy === "allowlist") && (
            <div className="settings-field">
              <label>{t("settings.channels.imessage.allowedContacts")}</label>
              <input
                type="text"
                className="settings-input"
                placeholder="+15551234567, user@example.com"
                value={allowedContacts}
                onChange={(e) => setAllowedContacts(e.target.value)}
              />
              <p className="settings-hint">{t("settings.channels.imessage.contactsHint")}</p>
            </div>
          )}

          <div className="settings-field">
            <label>{t("settings.channels.imessage.cliPath")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder="imsg (default)"
              value={cliPath}
              onChange={(e) => setCliPath(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.imessage.cliPathHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.imessage.dbPath")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder="~/Library/Messages/chat.db (default)"
              value={dbPath}
              onChange={(e) => setDbPath(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.imessage.databasePathHint")}</p>
          </div>

          <div className="settings-field">
            <div className="settings-checkbox-label">
              <span>{t("settings.channels.imessage.ambientModeLogOnly")}</span>
              <label className="settings-toggle">
                <input
                  type="checkbox"
                  checked={ambientMode}
                  onChange={(e) => setAmbientMode(e.target.checked)}
                />
                <span className="toggle-slider" />
              </label>
            </div>
            <p className="settings-hint">{t("settings.channels.imessage.ambientHint")}</p>
          </div>

          <div className="settings-field">
            <div className="settings-checkbox-label">
              <span>{t("settings.channels.imessage.captureSelfMessages")}</span>
              <label className="settings-toggle">
                <input
                  type="checkbox"
                  checked={captureSelfMessages}
                  onChange={(e) => setCaptureSelfMessages(e.target.checked)}
                />
                <span className="toggle-slider" />
              </label>
            </div>
            <p className="settings-hint">{t("settings.channels.imessage.outgoingSetupHint")}</p>
          </div>

          <div className="settings-field">
            <div className="settings-checkbox-label">
              <span>{t("settings.channels.imessage.silentUnauthorized")}</span>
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

          {testResult && (
            <div className={`settings-callout ${testResult.success ? "success" : "error"}`}>
              {testResult.success
                ? t("settings.channels.common.connectionSuccessfulExclamation")
                : testResult.error}
            </div>
          )}

          <button
            className="settings-button primary"
            onClick={handleAddChannel}
            disabled={saving || !channelName.trim()}
          >
            {saving
              ? t("settings.channels.common.connecting")
              : t("settings.channels.imessage.connectHeading")}
          </button>
        </div>
      </div>
    );
  }

  // Channel exists - show management UI
  return (
    <div className="imessage-settings" lang={language}>
      <div className="settings-section">
        <h3>iMessage</h3>
        <p className="settings-description">
          {t("settings.channels.imessage.imessageDescription")}
        </p>

        <div className="settings-status">
          <div className="status-row">
            <span className="status-label">{t("settings.channels.common.status")}</span>
            <span className={`status-value status-${channel.status}`}>
              {channel.status === "connected"
                ? t("settings.channels.common.connected")
                : channel.status === "connecting"
                  ? t("settings.channels.common.connecting")
                  : channel.status === "error"
                    ? t("settings.channels.common.error")
                    : t("settings.channels.common.disconnected")}
            </span>
          </div>
          {channel.botUsername && (
            <div className="status-row">
              <span className="status-label">{t("settings.channels.imessage.accountLabel")}</span>
              <span className="status-value">{channel.botUsername}</span>
            </div>
          )}
        </div>

        <div className="settings-actions">
          <button
            className={`settings-button ${channel.enabled ? "danger" : "primary"}`}
            onClick={handleToggleEnabled}
            disabled={saving}
          >
            {saving
              ? t("settings.channels.common.updating")
              : channel.enabled
                ? t("settings.channels.common.disable")
                : t("settings.channels.common.enable")}
          </button>

          <button
            className="settings-button"
            onClick={handleTestConnection}
            disabled={testing || !channel.enabled}
          >
            {testing
              ? t("settings.channels.common.testing")
              : t("settings.channels.common.testConnection")}
          </button>

          <button
            className="settings-button danger"
            onClick={handleRemoveChannel}
            disabled={saving}
          >
            {t("settings.channels.common.removeChannel")}
          </button>
        </div>

        {testResult && (
          <div className={`settings-callout ${testResult.success ? "success" : "error"}`}>
            {testResult.success
              ? t("settings.channels.common.connectionTestSuccessful")
              : testResult.error}
          </div>
        )}
      </div>

      <div className="settings-section">
        <h4>{t("settings.channels.imessage.securitySettings")}</h4>

        <div className="settings-field">
          <label>{t("settings.channels.imessage.securityMode")}</label>
          <select
            className="settings-select"
            value={securityMode}
            onChange={(e) => handleUpdateSecurityMode(e.target.value as SecurityMode)}
          >
            <option value="open">{t("settings.channels.common.securityOpen")}</option>
            <option value="allowlist">{t("settings.channels.imessage.allowlist")}</option>
            <option value="pairing">{t("settings.channels.common.securityPairing")}</option>
          </select>
        </div>

        {securityMode === "pairing" && (
          <div className="settings-field">
            <label>{t("settings.channels.common.pairingCode")}</label>
            {pairingCode ? (
              <div className="pairing-code">
                <code>{pairingCode}</code>
                <p className="settings-hint">{t("settings.channels.common.pairingExpiry")}</p>
              </div>
            ) : (
              <button className="settings-button" onClick={handleGeneratePairingCode}>
                {t("settings.channels.common.generatePairingCode")}
              </button>
            )}
          </div>
        )}
      </div>

      <div className="settings-section">
        <h4>{t("settings.channels.imessage.ambientInbox")}</h4>

        <div className="settings-field">
          <div className="settings-checkbox-label">
            <span>{t("settings.channels.imessage.ambientMode")}</span>
            <label className="settings-toggle">
              <input
                type="checkbox"
                checked={ambientMode}
                onChange={(e) => {
                  setAmbientMode(e.target.checked);
                  handleUpdateConfig({ ambientMode: e.target.checked });
                }}
              />
              <span className="toggle-slider" />
            </label>
          </div>
          <p className="settings-hint">{t("settings.channels.imessage.ambientInboxHint")}</p>
        </div>

        <div className="settings-field">
          <div className="settings-checkbox-label">
            <span>{t("settings.channels.imessage.captureSelfMessages")}</span>
            <label className="settings-toggle">
              <input
                type="checkbox"
                checked={captureSelfMessages}
                onChange={(e) => {
                  setCaptureSelfMessages(e.target.checked);
                  handleUpdateConfig({ captureSelfMessages: e.target.checked });
                }}
              />
              <span className="toggle-slider" />
            </label>
          </div>
          <p className="settings-hint">{t("settings.channels.imessage.outgoingHint")}</p>
        </div>

        <div className="settings-field">
          <div className="settings-checkbox-label">
            <span>{t("settings.channels.imessage.silentUnauthorized")}</span>
            <label className="settings-toggle">
              <input
                type="checkbox"
                checked={silentUnauthorized}
                onChange={(e) => {
                  setSilentUnauthorized(e.target.checked);
                  handleUpdateConfig({ silentUnauthorized: e.target.checked });
                }}
              />
              <span className="toggle-slider" />
            </label>
          </div>
          <p className="settings-hint">{t("settings.channels.imessage.silentHint")}</p>
        </div>
      </div>

      <ChannelOwnerSettings
        channel={channel}
        users={users}
        onSaved={(config) => setChannel((prev) => (prev ? { ...prev, config } : prev))}
      />

      {users.length > 0 && (
        <div className="settings-section">
          <h4>{t("settings.channels.common.authorizedUsers")}</h4>
          <div className="users-list">
            {users.map((user) => (
              <div key={user.id} className="user-item">
                <div className="user-info">
                  <span className="user-name">{user.displayName}</span>
                  <span className="user-id">{user.channelUserId}</span>
                </div>
                <button
                  className="settings-button small danger"
                  onClick={() => handleRevokeAccess(user.channelUserId)}
                >
                  {t("settings.channels.common.revokeAllAccess")}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
