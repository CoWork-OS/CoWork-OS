import { useState, useEffect, useCallback } from "react";
import { ChannelOwnerSettings } from "./ChannelOwnerSettings";
import { useTranslation } from "../i18n/useTranslation";
import { ChannelData, ChannelUserData, SecurityMode } from "../../shared/types";

interface SignalSettingsProps {
  onStatusChange?: (connected: boolean) => void;
}

type DmPolicy = "open" | "allowlist" | "pairing" | "disabled";
type GroupPolicy = "open" | "allowlist" | "disabled";
type TrustMode = "tofu" | "always" | "manual";
type SignalMode = "native" | "daemon";

export function SignalSettings({ onStatusChange }: SignalSettingsProps) {
  const { t, language } = useTranslation();
  const [channel, setChannel] = useState<ChannelData | null>(null);
  const [users, setUsers] = useState<ChannelUserData[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; error?: string } | null>(null);

  // Form state
  const [channelName, setChannelName] = useState("Signal");
  const [securityMode, setSecurityMode] = useState<SecurityMode>("pairing");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [cliPath, setCliPath] = useState("");
  const [dataDir, setDataDir] = useState("");
  const [mode, setMode] = useState<SignalMode>("native");
  const [trustMode, setTrustMode] = useState<TrustMode>("tofu");
  const [dmPolicy, setDmPolicy] = useState<DmPolicy>("pairing");
  const [groupPolicy, setGroupPolicy] = useState<GroupPolicy>("allowlist");
  const [allowedNumbers, setAllowedNumbers] = useState("");
  const [sendReadReceipts, setSendReadReceipts] = useState(true);
  const [sendTypingIndicators, setSendTypingIndicators] = useState(true);

  // Pairing code state
  const [pairingCode, setPairingCode] = useState<string | null>(null);

  const loadChannel = useCallback(async () => {
    try {
      setLoading(true);
      const channels = await window.electronAPI.getGatewayChannels();
      const signalChannel = channels.find((c: ChannelData) => c.type === "signal");

      if (signalChannel) {
        setChannel(signalChannel);
        setChannelName(signalChannel.name);
        setSecurityMode(signalChannel.securityMode);
        onStatusChange?.(signalChannel.status === "connected");

        // Load config settings
        if (signalChannel.config) {
          setPhoneNumber((signalChannel.config.phoneNumber as string) || "");
          setCliPath((signalChannel.config.cliPath as string) || "");
          setDataDir((signalChannel.config.dataDir as string) || "");
          setMode((signalChannel.config.mode as SignalMode) || "native");
          setTrustMode((signalChannel.config.trustMode as TrustMode) || "tofu");
          setDmPolicy((signalChannel.config.dmPolicy as DmPolicy) || "pairing");
          setGroupPolicy((signalChannel.config.groupPolicy as GroupPolicy) || "allowlist");
          setSendReadReceipts((signalChannel.config.sendReadReceipts as boolean) ?? true);
          setSendTypingIndicators((signalChannel.config.sendTypingIndicators as boolean) ?? true);
          const numbers = (signalChannel.config.allowedNumbers as string[]) || [];
          setAllowedNumbers(numbers.join(", "));
        }

        // Load users for this channel
        const channelUsers = await window.electronAPI.getGatewayUsers(signalChannel.id);
        setUsers(channelUsers);
      }
    } catch (error) {
      console.error("Failed to load Signal channel:", error);
    } finally {
      setLoading(false);
    }
  }, [onStatusChange]);

  useEffect(() => {
    loadChannel();
  }, [loadChannel]);

  useEffect(() => {
    const unsubscribe = window.electronAPI?.onGatewayUsersUpdated?.((data) => {
      if (data?.channelType !== "signal") return;
      if (channel && data?.channelId && data.channelId !== channel.id) return;
      loadChannel();
    });
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [channel?.id, loadChannel]);

  const handleAddChannel = async () => {
    if (!phoneNumber.trim()) {
      setTestResult({ success: false, error: t("settings.channels.signal.phoneRequired") });
      return;
    }

    try {
      setSaving(true);
      setTestResult(null);

      await window.electronAPI.addGatewayChannel({
        type: "signal",
        name: channelName,
        securityMode,
        phoneNumber: phoneNumber.trim(),
        cliPath: cliPath || undefined,
        dataDir: dataDir || undefined,
        mode,
        trustMode,
        dmPolicy,
        groupPolicy,
        sendReadReceipts,
        sendTypingIndicators,
        allowedNumbers: allowedNumbers
          .split(",")
          .map((n) => n.trim())
          .filter(Boolean),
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

    if (!confirm(t("settings.channels.signal.confirmRemove"))) {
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

  const handleUpdateConfig = async () => {
    if (!channel) return;

    try {
      setSaving(true);
      await window.electronAPI.updateGatewayChannel({
        id: channel.id,
        config: {
          ...channel.config,
          sendReadReceipts,
          sendTypingIndicators,
          trustMode,
          dmPolicy,
          groupPolicy,
          allowedNumbers: allowedNumbers
            .split(",")
            .map((n) => n.trim())
            .filter(Boolean),
        },
      });
      setTestResult({ success: true, error: undefined });
      await loadChannel();
    } catch (error: Any) {
      setTestResult({ success: false, error: error.message });
    } finally {
      setSaving(false);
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
        {t("settings.channels.signal.loadingSettings")}
      </div>
    );
  }

  // No channel configured yet
  if (!channel) {
    return (
      <div className="signal-settings" lang={language}>
        <div className="settings-section">
          <h3>{t("settings.channels.signal.connectHeading")}</h3>
          <p className="settings-description">{t("settings.channels.signal.description")}</p>

          <div className="settings-callout info">
            <strong>{t("settings.channels.signal.setupInstructions")}</strong>
            <ol style={{ margin: "8px 0 0 0", paddingLeft: "20px" }}>
              <li style={{ marginBottom: "8px" }}>
                <strong>{t("settings.channels.signal.installSignalCli")}</strong>
                <br />
                <code style={{ display: "inline-block", marginTop: "4px" }}>
                  brew install signal-cli
                </code>
                <span style={{ fontSize: "13px", display: "block", marginTop: "4px" }}>
                  {t("settings.channels.signal.downloadFrom")}{" "}
                  <a
                    href="https://github.com/AsamK/signal-cli"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    github.com/AsamK/signal-cli
                  </a>
                </span>
              </li>
              <li style={{ marginBottom: "8px" }}>
                <strong>{t("settings.channels.signal.registerPhone")}</strong>
                <br />
                <code style={{ display: "inline-block", marginTop: "4px" }}>
                  signal-cli -u +1YOURNUMBER register
                </code>
                <br />
                <code style={{ display: "inline-block", marginTop: "4px" }}>
                  signal-cli -u +1YOURNUMBER verify CODE
                </code>
              </li>
              <li style={{ marginBottom: "8px" }}>
                <strong>{t("settings.channels.signal.orLinkDevice")}</strong>
                <br />
                <code style={{ display: "inline-block", marginTop: "4px" }}>
                  signal-cli link -n "CoWork OS"
                </code>
                <br />
                <span style={{ fontSize: "13px" }}>{t("settings.channels.signal.scanQr")}</span>
              </li>
            </ol>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.signal.channelName")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder={t("settings.channels.signal.channelNamePlaceholder")}
              value={channelName}
              onChange={(e) => setChannelName(e.target.value)}
            />
          </div>

          <div className="settings-field">
            <label>
              {t("settings.channels.signal.phoneNumber")} {t("settings.channels.common.required")}
            </label>
            <input
              type="text"
              className="settings-input"
              placeholder="+14155551234"
              value={phoneNumber}
              onChange={(e) => setPhoneNumber(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.signal.phoneHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.signal.securityMode")}</label>
            <select
              className="settings-select"
              value={securityMode}
              onChange={(e) => setSecurityMode(e.target.value as SecurityMode)}
            >
              <option value="open">{t("settings.channels.common.securityOpen")}</option>
              <option value="allowlist">{t("settings.channels.common.securityAllowlist")}</option>
              <option value="pairing">{t("settings.channels.common.securityPairing")}</option>
            </select>
            <p className="settings-hint">{t("settings.channels.signal.securityModeHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.signal.dmPolicy")}</label>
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
            <p className="settings-hint">{t("settings.channels.signal.dmPolicyHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.signal.groupPolicy")}</label>
            <select
              className="settings-select"
              value={groupPolicy}
              onChange={(e) => setGroupPolicy(e.target.value as GroupPolicy)}
            >
              <option value="open">{t("settings.channels.common.dmOpen")}</option>
              <option value="allowlist">{t("settings.channels.common.groupAllowlist")}</option>
              <option value="disabled">{t("settings.channels.common.dmDisabled")}</option>
            </select>
            <p className="settings-hint">{t("settings.channels.signal.groupPolicyHint")}</p>
          </div>

          {(securityMode === "allowlist" ||
            dmPolicy === "allowlist" ||
            groupPolicy === "allowlist") && (
            <div className="settings-field">
              <label>{t("settings.channels.signal.allowedPhoneNumbers")}</label>
              <input
                type="text"
                className="settings-input"
                placeholder={t("settings.channels.signal.allowedNumbersPlaceholder")}
                value={allowedNumbers}
                onChange={(e) => setAllowedNumbers(e.target.value)}
              />
              <p className="settings-hint">{t("settings.channels.signal.allowedNumbersHint")}</p>
            </div>
          )}

          <div className="settings-field">
            <label>{t("settings.channels.signal.trustMode")}</label>
            <select
              className="settings-select"
              value={trustMode}
              onChange={(e) => setTrustMode(e.target.value as TrustMode)}
            >
              <option value="tofu">{t("settings.channels.signal.trustTofu")}</option>
              <option value="always">{t("settings.channels.signal.trustAlways")}</option>
              <option value="manual">{t("settings.channels.signal.trustManual")}</option>
            </select>
            <p className="settings-hint">{t("settings.channels.signal.trustModeHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.signal.communicationMode")}</label>
            <select
              className="settings-select"
              value={mode}
              onChange={(e) => setMode(e.target.value as SignalMode)}
            >
              <option value="native">{t("settings.channels.signal.modeNative")}</option>
              <option value="daemon">{t("settings.channels.signal.modeDaemon")}</option>
            </select>
            <p className="settings-hint">{t("settings.channels.signal.communicationModeHint")}</p>
          </div>

          <div className="settings-field">
            <div className="settings-checkbox-label">
              <span>{t("settings.channels.signal.sendReadReceipts")}</span>
              <label className="settings-toggle">
                <input
                  type="checkbox"
                  checked={sendReadReceipts}
                  onChange={(e) => setSendReadReceipts(e.target.checked)}
                />
                <span className="toggle-slider" />
              </label>
            </div>
          </div>

          <div className="settings-field">
            <div className="settings-checkbox-label">
              <span>{t("settings.channels.signal.sendTypingIndicators")}</span>
              <label className="settings-toggle">
                <input
                  type="checkbox"
                  checked={sendTypingIndicators}
                  onChange={(e) => setSendTypingIndicators(e.target.checked)}
                />
                <span className="toggle-slider" />
              </label>
            </div>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.signal.cliPath")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder="signal-cli (default)"
              value={cliPath}
              onChange={(e) => setCliPath(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.signal.cliPathHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.signal.dataDirectory")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder="~/.local/share/signal-cli (default)"
              value={dataDir}
              onChange={(e) => setDataDir(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.signal.dataDirectoryHint")}</p>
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
            disabled={saving || !channelName.trim() || !phoneNumber.trim()}
          >
            {saving
              ? t("settings.channels.common.loading")
              : t("settings.channels.signal.connectHeading")}
          </button>
        </div>
      </div>
    );
  }

  // Channel exists - show management UI
  return (
    <div className="signal-settings" lang={language}>
      <div className="settings-section">
        <h3>Signal</h3>
        <p className="settings-description">{t("settings.channels.signal.signalDescription")}</p>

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
              <span className="status-label">{t("settings.channels.signal.phone")}</span>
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
        <h4>{t("settings.channels.signal.securitySettings")}</h4>

        <div className="settings-field">
          <label>{t("settings.channels.signal.securityMode")}</label>
          <select
            className="settings-select"
            value={securityMode}
            onChange={(e) => handleUpdateSecurityMode(e.target.value as SecurityMode)}
          >
            <option value="open">{t("settings.channels.common.securityOpen")}</option>
            <option value="allowlist">{t("settings.channels.common.securityAllowlist")}</option>
            <option value="pairing">{t("settings.channels.common.securityPairing")}</option>
          </select>
        </div>

        {securityMode === "pairing" && (
          <div className="settings-field">
            <label>{t("settings.channels.signal.pairingCode")}</label>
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
        <h4>{t("settings.channels.signal.messageSettings")}</h4>

        <div className="settings-field">
          <label>{t("settings.channels.signal.dmPolicy")}</label>
          <select
            className="settings-select"
            value={dmPolicy}
            onChange={(e) => setDmPolicy(e.target.value as DmPolicy)}
          >
            <option value="open">{t("settings.channels.common.dmOpen")}</option>
            <option value="allowlist">{t("settings.channels.common.dmAllowlist")}</option>
            <option value="pairing">{t("settings.channels.common.dmPairingDefault")}</option>
            <option value="disabled">{t("settings.channels.common.dmDisabled")}</option>
          </select>
        </div>

        <div className="settings-field">
          <label>{t("settings.channels.signal.groupPolicy")}</label>
          <select
            className="settings-select"
            value={groupPolicy}
            onChange={(e) => setGroupPolicy(e.target.value as GroupPolicy)}
          >
            <option value="open">{t("settings.channels.common.dmOpen")}</option>
            <option value="allowlist">{t("settings.channels.common.dmAllowlist")}</option>
            <option value="disabled">{t("settings.channels.common.dmDisabled")}</option>
          </select>
        </div>

        {(dmPolicy === "allowlist" || groupPolicy === "allowlist") && (
          <div className="settings-field">
            <label>{t("settings.channels.signal.allowedPhoneNumbers")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder={t("settings.channels.signal.allowedNumbersPlaceholder")}
              value={allowedNumbers}
              onChange={(e) => setAllowedNumbers(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.signal.allowedNumbersHint")}</p>
          </div>
        )}

        <div className="settings-field">
          <label>{t("settings.channels.signal.trustMode")}</label>
          <select
            className="settings-select"
            value={trustMode}
            onChange={(e) => setTrustMode(e.target.value as TrustMode)}
          >
            <option value="tofu">{t("settings.channels.signal.trustTofu")}</option>
            <option value="always">{t("settings.channels.signal.trustAlways")}</option>
            <option value="manual">{t("settings.channels.signal.trustManual")}</option>
          </select>
        </div>

        <div className="settings-field">
          <div className="settings-checkbox-label">
            <span>{t("settings.channels.signal.sendReadReceipts")}</span>
            <label className="settings-toggle">
              <input
                type="checkbox"
                checked={sendReadReceipts}
                onChange={(e) => setSendReadReceipts(e.target.checked)}
              />
              <span className="toggle-slider" />
            </label>
          </div>
        </div>

        <div className="settings-field">
          <div className="settings-checkbox-label">
            <span>{t("settings.channels.signal.sendTypingIndicators")}</span>
            <label className="settings-toggle">
              <input
                type="checkbox"
                checked={sendTypingIndicators}
                onChange={(e) => setSendTypingIndicators(e.target.checked)}
              />
              <span className="toggle-slider" />
            </label>
          </div>
        </div>

        <button className="settings-button primary" onClick={handleUpdateConfig} disabled={saving}>
          {saving
            ? t("settings.channels.common.saving")
            : t("settings.channels.common.saveSettings")}
        </button>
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
                  {t("settings.channels.common.disconnect")}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
