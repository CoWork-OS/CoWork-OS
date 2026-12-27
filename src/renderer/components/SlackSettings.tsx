import { ChannelDecisionSettings } from "./ChannelDecisionSettings";
import { useTranslation } from "../i18n/useTranslation";
import { renderRichTemplate } from "../i18n/renderRichTemplate";
import { channelStatusLabel } from "./channel-status-copy";
import { useState, useEffect, useCallback, useMemo } from "react";
import { ChannelOwnerSettings } from "./ChannelOwnerSettings";
import { ChannelData, ChannelUserData, SecurityMode } from "../../shared/types";
import { ChannelSpecializationSettings } from "./ChannelSpecializationSettings";

interface SlackSettingsProps {
  onStatusChange?: (connected: boolean) => void;
}

export function SlackSettings({ onStatusChange }: SlackSettingsProps) {
  const { t, language } = useTranslation();
  const [channels, setChannels] = useState<ChannelData[]>([]);
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(null);
  const [users, setUsers] = useState<ChannelUserData[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    error?: string;
    botUsername?: string;
  } | null>(null);

  const [botToken, setBotToken] = useState("");
  const [appToken, setAppToken] = useState("");
  const [signingSecret, setSigningSecret] = useState("");
  const [channelName, setChannelName] = useState("Slack Workspace");
  const [securityMode, setSecurityMode] = useState<SecurityMode>("pairing");
  const [progressRelayMode, setProgressRelayMode] = useState<"minimal" | "curated">("minimal");
  const [pairingCode, setPairingCode] = useState<string | null>(null);

  const selectedChannel = useMemo(
    () => channels.find((entry) => entry.id === selectedChannelId) || null,
    [channels, selectedChannelId],
  );

  const loadChannels = useCallback(
    async (preferredChannelId?: string) => {
      try {
        setLoading(true);
        const gatewayChannels = await window.electronAPI.getGatewayChannels();
        const slackChannels = gatewayChannels.filter((c: ChannelData) => c.type === "slack");
        setChannels(slackChannels);
        onStatusChange?.(slackChannels.some((entry: ChannelData) => entry.status === "connected"));

        const nextSelectedId =
          preferredChannelId &&
          slackChannels.some((entry: ChannelData) => entry.id === preferredChannelId)
            ? preferredChannelId
            : selectedChannelId &&
                slackChannels.some((entry: ChannelData) => entry.id === selectedChannelId)
              ? selectedChannelId
              : slackChannels[0]?.id || null;
        setSelectedChannelId(nextSelectedId);
      } catch (error) {
        console.error("Failed to load Slack channels:", error);
      } finally {
        setLoading(false);
      }
    },
    [onStatusChange, selectedChannelId],
  );

  useEffect(() => {
    void loadChannels();
  }, [loadChannels]);

  useEffect(() => {
    const unsubscribe = window.electronAPI?.onGatewayUsersUpdated?.((data) => {
      if (data?.channelType !== "slack") return;
      if (selectedChannelId && data?.channelId && data.channelId !== selectedChannelId) return;
      void loadChannels(selectedChannelId || undefined);
    });
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [loadChannels, selectedChannelId]);

  useEffect(() => {
    const loadUsers = async () => {
      if (!selectedChannel) {
        setUsers([]);
        return;
      }
      try {
        const channelUsers = await window.electronAPI.getGatewayUsers(selectedChannel.id);
        setUsers(channelUsers);
      } catch (error) {
        console.error("Failed to load Slack users:", error);
      }
    };
    void loadUsers();
  }, [selectedChannel]);

  const handleAddChannel = async () => {
    if (!botToken.trim() || !appToken.trim()) return;

    try {
      setSaving(true);
      setTestResult(null);
      const created = await window.electronAPI.addGatewayChannel({
        type: "slack",
        name: channelName.trim() || "Slack Workspace",
        botToken: botToken.trim(),
        appToken: appToken.trim(),
        signingSecret: signingSecret.trim() || undefined,
        progressRelayMode,
        securityMode,
      });

      setBotToken("");
      setAppToken("");
      setSigningSecret("");
      setChannelName("Slack Workspace");
      setProgressRelayMode("minimal");
      await loadChannels(created.id);
    } catch (error: Any) {
      setTestResult({ success: false, error: error.message });
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    if (!selectedChannel) return;
    try {
      setTesting(true);
      setTestResult(null);
      const result = await window.electronAPI.testGatewayChannel(selectedChannel.id);
      setTestResult(result);
    } catch (error: Any) {
      setTestResult({ success: false, error: error.message });
    } finally {
      setTesting(false);
    }
  };

  const handleToggleEnabled = async () => {
    if (!selectedChannel) return;
    try {
      setSaving(true);
      if (selectedChannel.enabled) {
        await window.electronAPI.disableGatewayChannel(selectedChannel.id);
      } else {
        await window.electronAPI.enableGatewayChannel(selectedChannel.id);
      }
      await loadChannels(selectedChannel.id);
    } catch (error: Any) {
      setTestResult({ success: false, error: error.message });
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveChannel = async () => {
    if (!selectedChannel) return;
    if (!confirm(t("settings.channels.slack.confirmRemove", { name: selectedChannel.name })))
      return;

    try {
      setSaving(true);
      await window.electronAPI.removeGatewayChannel(selectedChannel.id);
      setPairingCode(null);
      await loadChannels();
    } catch (error: Any) {
      setTestResult({ success: false, error: error.message });
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateSecurityMode = async (mode: SecurityMode) => {
    if (!selectedChannel) return;
    try {
      await window.electronAPI.updateGatewayChannel({
        id: selectedChannel.id,
        securityMode: mode,
      });
      setChannels((prev) =>
        prev.map((entry) =>
          entry.id === selectedChannel.id ? { ...entry, securityMode: mode } : entry,
        ),
      );
    } catch (error) {
      console.error("Failed to update Slack security mode:", error);
    }
  };

  const handleUpdateProgressRelayMode = async (mode: "minimal" | "curated") => {
    if (!selectedChannel) return;
    try {
      await window.electronAPI.updateGatewayChannel({
        id: selectedChannel.id,
        config: {
          ...selectedChannel.config,
          progressRelayMode: mode,
        },
      });
      setChannels((prev) =>
        prev.map((entry) =>
          entry.id === selectedChannel.id
            ? {
                ...entry,
                config: {
                  ...entry.config,
                  progressRelayMode: mode,
                },
              }
            : entry,
        ),
      );
    } catch (error) {
      console.error("Failed to update Slack progress relay mode:", error);
    }
  };

  const handleGeneratePairingCode = async () => {
    if (!selectedChannel) return;
    try {
      const code = await window.electronAPI.generateGatewayPairing(selectedChannel.id, "");
      setPairingCode(code);
    } catch (error) {
      console.error("Failed to generate Slack pairing code:", error);
    }
  };

  const handleRevokeAccess = async (userId: string) => {
    if (!selectedChannel) return;
    try {
      await window.electronAPI.revokeGatewayAccess(selectedChannel.id, userId);
      const channelUsers = await window.electronAPI.getGatewayUsers(selectedChannel.id);
      setUsers(channelUsers);
    } catch (error) {
      console.error("Failed to revoke Slack access:", error);
    }
  };

  if (loading) {
    return (
      <div className="settings-loading" lang={language}>
        {t("settings.channels.slack.loadingSettings")}
      </div>
    );
  }

  return (
    <div className="slack-settings" lang={language}>
      <div className="settings-section">
        <h3>{t("settings.channels.slack.addWorkspace")}</h3>
        <p className="settings-description">{t("settings.channels.slack.description")}</p>

        <div className="settings-field">
          <label>{t("settings.channels.slack.workspaceLabel")}</label>
          <input
            type="text"
            className="settings-input"
            placeholder={t("settings.channels.slack.workspaceLabelPlaceholder")}
            value={channelName}
            onChange={(e) => setChannelName(e.target.value)}
          />
        </div>

        <div className="settings-field">
          <label>{t("settings.channels.slack.botToken")}</label>
          <input
            type="password"
            className="settings-input"
            placeholder="xoxb-..."
            value={botToken}
            onChange={(e) => setBotToken(e.target.value)}
          />
        </div>

        <div className="settings-field">
          <label>{t("settings.channels.slack.appLevelToken")}</label>
          <input
            type="password"
            className="settings-input"
            placeholder="xapp-..."
            value={appToken}
            onChange={(e) => setAppToken(e.target.value)}
          />
        </div>

        <div className="settings-field">
          <label>{t("settings.channels.slack.signingSecret")}</label>
          <input
            type="password"
            className="settings-input"
            placeholder="abc123..."
            value={signingSecret}
            onChange={(e) => setSigningSecret(e.target.value)}
          />
        </div>

        <div className="settings-field">
          <label>{t("settings.channels.slack.securityMode")}</label>
          <select
            className="settings-select"
            value={securityMode}
            onChange={(e) => setSecurityMode(e.target.value as SecurityMode)}
          >
            <option value="pairing">
              {t("settings.channels.common.securityPairingRecommended")}
            </option>
            <option value="allowlist">{t("settings.channels.common.securityAllowlistOnly")}</option>
            <option value="open">{t("settings.channels.common.dmOpen")}</option>
          </select>
        </div>

        <div className="settings-field">
          <label>{t("settings.channels.slack.progressUpdates")}</label>
          <select
            className="settings-select"
            value={progressRelayMode}
            onChange={(e) => setProgressRelayMode(e.target.value as "minimal" | "curated")}
          >
            <option value="minimal">{t("settings.channels.slack.progressMinimal")}</option>
            <option value="curated">{t("settings.channels.slack.progressCurated")}</option>
          </select>
        </div>

        <button
          className="button-primary"
          onClick={handleAddChannel}
          disabled={saving || !botToken.trim() || !appToken.trim()}
        >
          {saving
            ? t("settings.channels.common.adding")
            : t("settings.channels.slack.addWorkspace")}
        </button>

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
      </div>

      {channels.length > 0 && (
        <div className="settings-section">
          <h4>{t("settings.channels.slack.connectedWorkspaces")}</h4>
          <div className="users-list">
            {channels.map((entry) => (
              <button
                key={entry.id}
                className={`user-item ${selectedChannel?.id === entry.id ? "selected" : ""}`}
                onClick={() => {
                  setSelectedChannelId(entry.id);
                  setPairingCode(null);
                }}
              >
                <div className="user-info">
                  <span className="user-name">{entry.name}</span>
                  {entry.botUsername && <span className="user-username">@{entry.botUsername}</span>}
                  <span
                    className={`user-status ${entry.status === "connected" ? "allowed" : "pending"}`}
                  >
                    {channelStatusLabel(t, entry.status)}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {selectedChannel && (
        <>
          <div className="settings-section">
            <div className="channel-header">
              <div className="channel-info">
                <h3>
                  {selectedChannel.name}
                  {selectedChannel.botUsername && (
                    <span className="bot-username">@{selectedChannel.botUsername}</span>
                  )}
                </h3>
                <div className={`channel-status ${selectedChannel.status}`}>
                  {selectedChannel.status === "connected" &&
                    t("settings.channels.common.connected")}
                  {selectedChannel.status === "connecting" &&
                    t("settings.channels.common.connecting")}
                  {selectedChannel.status === "disconnected" &&
                    t("settings.channels.common.disconnected")}
                  {selectedChannel.status === "error" && t("settings.channels.common.error")}
                </div>
              </div>
              <div className="channel-actions">
                <button
                  className={selectedChannel.enabled ? "button-secondary" : "button-primary"}
                  onClick={handleToggleEnabled}
                  disabled={saving}
                >
                  {selectedChannel.enabled
                    ? t("settings.channels.common.disable")
                    : t("settings.channels.common.enable")}
                </button>
                <button
                  className="button-secondary"
                  onClick={handleTestConnection}
                  disabled={testing || !selectedChannel.enabled}
                >
                  {testing
                    ? t("settings.channels.common.testing")
                    : t("settings.channels.common.test")}
                </button>
                <button className="button-danger" onClick={handleRemoveChannel} disabled={saving}>
                  {t("settings.channels.common.remove")}
                </button>
              </div>
            </div>
          </div>

          <div className="settings-section">
            <h4>{t("settings.channels.slack.securityMode")}</h4>
            <select
              className="settings-select"
              value={selectedChannel.securityMode}
              onChange={(e) => handleUpdateSecurityMode(e.target.value as SecurityMode)}
            >
              <option value="pairing">{t("settings.channels.common.dmPairingDefault")}</option>
              <option value="allowlist">
                {t("settings.channels.common.securityAllowlistOnly")}
              </option>
              <option value="open">{t("settings.channels.common.dmOpen")}</option>
            </select>
          </div>

          <div className="settings-section">
            <h4>{t("settings.channels.slack.progressUpdates")}</h4>
            <select
              className="settings-select"
              value={
                (selectedChannel.config?.progressRelayMode as "minimal" | "curated") || "minimal"
              }
              onChange={(e) =>
                handleUpdateProgressRelayMode(e.target.value as "minimal" | "curated")
              }
            >
              <option value="minimal">{t("settings.channels.slack.progressMinimal")}</option>
              <option value="curated">{t("settings.channels.slack.progressCurated")}</option>
            </select>
            <p className="settings-description">{t("settings.channels.slack.curatedHint")}</p>
          </div>

          <ChannelSpecializationSettings channelId={selectedChannel.id} />

          {selectedChannel.securityMode === "pairing" && (
            <div className="settings-section">
              <h4>{t("settings.channels.slack.generatePairingCode")}</h4>
              <button className="button-secondary" onClick={handleGeneratePairingCode}>
                {t("settings.channels.common.generateDmCode")}
              </button>
              {pairingCode && (
                <div className="pairing-code-display">
                  <span className="pairing-code">{pairingCode}</span>
                  <p className="settings-hint">{t("settings.channels.slack.pairingHint")}</p>
                </div>
              )}
            </div>
          )}

          <ChannelOwnerSettings
            channel={selectedChannel}
            users={users}
            onSaved={(config) =>
              setChannels((prev) =>
                prev.map((entry) =>
                  entry.id === selectedChannel.id
                    ? { ...entry, config: { ...entry.config, ownerUserIds: config.ownerUserIds } }
                    : entry,
                ),
              )
            }
          />

          <ChannelDecisionSettings
            key={selectedChannel.id}
            channel={selectedChannel}
            onSaved={(enabled) =>
              setChannels((prev) =>
                prev.map((entry) =>
                  entry.id === selectedChannel.id
                    ? { ...entry, config: { ...entry.config, decisionMessagesEnabled: enabled } }
                    : entry,
                ),
              )
            }
          />

          <div className="settings-section">
            <h4>{t("settings.channels.slack.authorizedUsers")}</h4>
            {users.length === 0 ? (
              <p className="settings-description">
                {t("settings.channels.slack.noUsersConnected")}
              </p>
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
        </>
      )}

      <div className="settings-section">
        <h4>{t("settings.channels.slack.setupInstructions")}</h4>
        <ol className="setup-instructions">
          <li>
            {renderRichTemplate(t("settings.channels.common.goToPortal"), {
              portal: (
                <a href="https://api.slack.com/apps" target="_blank" rel="noopener noreferrer">
                  Slack API Apps
                </a>
              ),
            })}
          </li>
          <li>{t("settings.channels.slack.stepNewApp")}</li>
          <li>{t("settings.channels.slack.stepSocketMode")}</li>
          <li>{t("settings.channels.slack.stepBotScopes")}</li>
          <li>{t("settings.channels.slack.stepSubscribe")}</li>
        </ol>
      </div>
    </div>
  );
}
