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

interface MatrixSettingsProps {
  onStatusChange?: (connected: boolean) => void;
}

export function MatrixSettings({ onStatusChange }: MatrixSettingsProps) {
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
  const [channelName, setChannelName] = useState("Matrix");
  const [securityMode, setSecurityMode] = useState<SecurityMode>("pairing");
  const [homeserver, setHomeserver] = useState("");
  const [userId, setUserId] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [deviceId, setDeviceId] = useState("");
  const [roomIds, setRoomIds] = useState("");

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
      const matrixChannel = channels.find((c: ChannelData) => c.type === "matrix");

      if (matrixChannel) {
        setChannel(matrixChannel);
        setChannelName(matrixChannel.name);
        setSecurityMode(matrixChannel.securityMode);
        onStatusChange?.(matrixChannel.status === "connected");

        // Load config settings
        if (matrixChannel.config) {
          setHomeserver((matrixChannel.config.homeserver as string) || "");
          setUserId((matrixChannel.config.userId as string) || "");
          setAccessToken((matrixChannel.config.accessToken as string) || "");
          setDeviceId((matrixChannel.config.deviceId as string) || "");
          const rooms = (matrixChannel.config.roomIds as string[]) || [];
          setRoomIds(rooms.join(", "));
        }

        // Load users for this channel
        const channelUsers = await window.electronAPI.getGatewayUsers(matrixChannel.id);
        setUsers(channelUsers);

        // Load context policies
        const policies = await window.electronAPI.listContextPolicies(matrixChannel.id);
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
      console.error("Failed to load Matrix channel:", error);
    } finally {
      setLoading(false);
    }
  }, [onStatusChange]);

  useEffect(() => {
    loadChannel();
  }, [loadChannel]);

  useEffect(() => {
    const unsubscribe = window.electronAPI?.onGatewayUsersUpdated?.((data) => {
      if (data?.channelType !== "matrix") return;
      if (channel && data?.channelId && data.channelId !== channel.id) return;
      loadChannel();
    });
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [channel?.id, loadChannel]);

  const handleAddChannel = async () => {
    if (!homeserver.trim() || !userId.trim() || !accessToken.trim()) {
      setTestResult({
        success: false,
        error: t("settings.channels.matrix.requiredFields"),
      });
      return;
    }

    try {
      setSaving(true);
      setTestResult(null);

      const roomIdList = roomIds
        .split(",")
        .map((r) => r.trim())
        .filter(Boolean);

      await window.electronAPI.addGatewayChannel({
        type: "matrix",
        name: channelName,
        securityMode,
        matrixHomeserver: homeserver.trim(),
        matrixUserId: userId.trim(),
        matrixAccessToken: accessToken.trim(),
        matrixDeviceId: deviceId.trim() || undefined,
        matrixRoomIds: roomIdList.length > 0 ? roomIdList : undefined,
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

    if (!confirm(t("settings.channels.matrix.confirmRemove"))) {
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
        {t("settings.channels.matrix.loadingSettings")}
      </div>
    );
  }

  // No channel configured yet
  if (!channel) {
    return (
      <div className="matrix-settings" lang={language}>
        <div className="settings-section">
          <h3>{t("settings.channels.matrix.connectHeading")}</h3>
          <p className="settings-description">{t("settings.channels.matrix.connectDescription")}</p>

          <div className="settings-field">
            <label>{t("settings.channels.common.channelName")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder={t("settings.channels.matrix.channelNamePlaceholder")}
              value={channelName}
              onChange={(e) => setChannelName(e.target.value)}
            />
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.matrix.homeserverUrl")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder="https://matrix.org"
              value={homeserver}
              onChange={(e) => setHomeserver(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.matrix.homeserverHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.matrix.userIdLabel")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder="@yourname:matrix.org"
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.matrix.userIdHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.matrix.accessTokenLabel")}</label>
            <input
              type="password"
              className="settings-input"
              placeholder={t("settings.channels.matrix.accessTokenPlaceholder")}
              value={accessToken}
              onChange={(e) => setAccessToken(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.matrix.accessTokenHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.matrix.deviceId")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder={t("settings.channels.matrix.deviceIdPlaceholder")}
              value={deviceId}
              onChange={(e) => setDeviceId(e.target.value)}
            />
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.matrix.roomIds")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder="!roomid1:matrix.org, !roomid2:matrix.org"
              value={roomIds}
              onChange={(e) => setRoomIds(e.target.value)}
            />
            <p className="settings-hint">{t("settings.channels.matrix.roomIdsHint")}</p>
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
              {securityMode === "pairing" && t("settings.channels.matrix.securityPairingHint")}
              {securityMode === "allowlist" && t("settings.channels.matrix.securityAllowlistHint")}
              {securityMode === "open" && t("settings.channels.matrix.securityOpenHint")}
            </p>
          </div>

          {testResult && (
            <div className={`test-result ${testResult.success ? "success" : "error"}`}>
              {testResult.success ? (
                <>
                  {t("settings.channels.matrix.connectedAs", {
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
            disabled={saving || !homeserver.trim() || !userId.trim() || !accessToken.trim()}
          >
            {saving
              ? t("settings.channels.matrix.adding")
              : t("settings.channels.matrix.addChannel")}
          </button>
        </div>

        <div className="settings-section">
          <h4>{t("settings.channels.common.setupInstructions")}</h4>
          <ol className="setup-instructions">
            <li>{t("settings.channels.matrix.openClient")}</li>
            <li>{t("settings.channels.matrix.goToAdvanced")}</li>
            <li>{t("settings.channels.matrix.copyAccessToken")}</li>
            <li>{t("settings.channels.matrix.findUserId")}</li>
            <li>{t("settings.channels.matrix.enterCredentials")}</li>
          </ol>
        </div>
      </div>
    );
  }

  // Channel is configured
  return (
    <div className="matrix-settings" lang={language}>
      <div className="settings-section">
        <div className="channel-header">
          <div className="channel-info">
            <h3>
              {channel.name}
              {channel.botUsername && <span className="bot-username">{channel.botUsername}</span>}
            </h3>
            <div className={`channel-status ${channel.status}`}>
              {channel.status === "connected" && t("settings.channels.matrix.statusConnected")}
              {channel.status === "connecting" && t("settings.channels.matrix.statusConnecting")}
              {channel.status === "disconnected" &&
                t("settings.channels.matrix.statusDisconnected")}
              {channel.status === "error" && t("settings.channels.matrix.statusError")}
            </div>
          </div>
          <div className="channel-actions">
            <button
              className={channel.enabled ? "button-secondary" : "button-primary"}
              onClick={handleToggleEnabled}
              disabled={saving}
            >
              {channel.enabled
                ? t("settings.channels.matrix.disable")
                : t("settings.channels.matrix.enable")}
            </button>
            <button
              className="button-secondary"
              onClick={handleTestConnection}
              disabled={testing || !channel.enabled}
            >
              {testing ? t("settings.channels.common.testing") : t("settings.channels.matrix.test")}
            </button>
            <button className="button-danger" onClick={handleRemoveChannel} disabled={saving}>
              {t("settings.channels.matrix.remove")}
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
            {t("settings.channels.matrix.generatePairingDescription")}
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
                ? t("settings.channels.matrix.generating")
                : t("settings.channels.matrix.generateDmCode")}
            </button>
          )}
        </div>
      )}

      {/* Per-Context Security Policies (DM vs Group) */}
      <div className="settings-section">
        <h4>{t("settings.channels.common.contextPolicies")}</h4>
        <p className="settings-description">
          {t("settings.channels.matrix.contextPoliciesDescription")}
        </p>
        <ContextPolicySettings
          channelId={channel.id}
          channelType="matrix"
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
                      ? t("settings.channels.matrix.allowed")
                      : t("settings.channels.matrix.pending")}
                  </span>
                </div>
                {user.allowed && (
                  <button
                    className="button-small button-danger"
                    onClick={() => handleRevokeAccess(user.channelUserId)}
                  >
                    {t("settings.channels.matrix.revokeAllAccess")}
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
