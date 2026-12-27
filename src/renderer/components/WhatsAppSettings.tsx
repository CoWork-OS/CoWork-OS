import { useState, useEffect, useCallback } from "react";
import { useTranslation } from "../i18n/useTranslation";
import { getLanguage } from "../i18n";
import { translate } from "../i18n/catalog";
import { ChannelOwnerSettings } from "./ChannelOwnerSettings";
import { Lightbulb } from "lucide-react";
import { ChannelData, ChannelUserData, SecurityMode } from "../../shared/types";
import { ResearchChannelsSettings } from "./ResearchChannelsSettings";
import { ChannelSpecializationSettings } from "./ChannelSpecializationSettings";
import QRCode from "qrcode";

interface WhatsAppSettingsProps {
  onStatusChange?: (connected: boolean) => void;
}

export function WhatsAppSettings({ onStatusChange }: WhatsAppSettingsProps) {
  const { t, language } = useTranslation();
  const [channel, setChannel] = useState<ChannelData | null>(null);
  const [users, setUsers] = useState<ChannelUserData[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    error?: string;
    phoneNumber?: string;
  } | null>(null);

  // Form state
  const [channelName, setChannelName] = useState("WhatsApp");
  const [securityMode, setSecurityMode] = useState<SecurityMode>("pairing");
  const [allowedNumbers, setAllowedNumbers] = useState("");
  const [selfChatMode, setSelfChatMode] = useState(true);
  const [responsePrefix, setResponsePrefix] = useState("🤖");
  const [ingestNonSelfChatsInSelfChatMode, setIngestNonSelfChatsInSelfChatMode] = useState(false);

  // QR code state
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrLoading, setQrLoading] = useState(false);

  // Pairing code state
  const [pairingCode, setPairingCode] = useState<string | null>(null);

  const loadChannel = useCallback(async () => {
    try {
      setLoading(true);
      const channels = await window.electronAPI.getGatewayChannels();
      const whatsappChannel = channels.find((c: ChannelData) => c.type === "whatsapp");

      if (whatsappChannel) {
        setChannel(whatsappChannel);
        setChannelName(whatsappChannel.name);
        setSecurityMode(whatsappChannel.securityMode);
        onStatusChange?.(whatsappChannel.status === "connected");

        // Load self-chat mode settings from config
        if (whatsappChannel.config) {
          setSelfChatMode(whatsappChannel.config.selfChatMode ?? true);
          setResponsePrefix(whatsappChannel.config.responsePrefix ?? "🤖");
          setIngestNonSelfChatsInSelfChatMode(
            whatsappChannel.config.ingestNonSelfChatsInSelfChatMode ?? false,
          );
        }

        // Load users for this channel
        const channelUsers = await window.electronAPI.getGatewayUsers(whatsappChannel.id);
        setUsers(channelUsers);

        // Check for QR code
        const info = await window.electronAPI.getWhatsAppInfo?.();
        if (info?.qrCode) {
          setQrCode(info.qrCode);
        }
      }
    } catch (error) {
      console.error("Failed to load WhatsApp channel:", error);
    } finally {
      setLoading(false);
    }
  }, [onStatusChange]);

  useEffect(() => {
    loadChannel();

    // Listen for QR code updates
    const handleQrCode = (_event: Any, qr: string) => {
      setQrCode(qr);
      setQrLoading(false);
    };

    const handleWhatsAppConnected = () => {
      setQrCode(null);
      setQrLoading(false);
      loadChannel();
    };

    const eventApi = window.electronAPI as unknown as {
      onWhatsAppQRCode?: (callback: (event: unknown, qr: string) => void) => unknown;
      onWhatsAppConnected?: (callback: () => void) => unknown;
      onWhatsAppStatus?: (callback: (event: unknown, data: { status: string }) => void) => unknown;
    };
    const unsubscribeQrCode = eventApi.onWhatsAppQRCode?.(handleQrCode);
    const unsubscribeConnected = eventApi.onWhatsAppConnected?.(handleWhatsAppConnected);
    const unsubscribeStatus = eventApi.onWhatsAppStatus?.((_event, data) => {
      if (data?.status === "connected") {
        handleWhatsAppConnected();
      } else if (data?.status === "error" || data?.status === "disconnected") {
        setQrLoading(false);
        setTestResult({
          success: false,
          error: translate(getLanguage(), "settings.channels.whatsapp.connectionNeedsAttention"),
        });
        void loadChannel();
      }
    });

    return () => {
      for (const unsubscribe of [unsubscribeQrCode, unsubscribeConnected, unsubscribeStatus]) {
        if (typeof unsubscribe === "function") unsubscribe();
      }
    };
  }, [loadChannel]);

  useEffect(() => {
    const unsubscribe = window.electronAPI?.onGatewayUsersUpdated?.((data) => {
      if (data?.channelType !== "whatsapp") return;
      if (channel && data?.channelId && data.channelId !== channel.id) return;
      loadChannel();
    });
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [channel?.id, loadChannel]);

  // Render QR code when it changes
  useEffect(() => {
    if (qrCode) {
      renderQRCode(qrCode);
    }
  }, [qrCode]);

  const renderQRCode = async (qr: string) => {
    try {
      const dataUrl = await QRCode.toDataURL(qr, {
        width: 256,
        margin: 2,
        color: {
          dark: "#000000",
          light: "#ffffff",
        },
      });
      setQrDataUrl(dataUrl);
    } catch (error) {
      console.error("Failed to render QR code:", error);
    }
  };

  const handleAddChannel = async () => {
    try {
      setSaving(true);
      setTestResult(null);
      setQrLoading(true);

      await window.electronAPI.addGatewayChannel({
        type: "whatsapp",
        name: channelName,
        securityMode,
        allowedNumbers: allowedNumbers
          .split(",")
          .map((n) => n.trim().replace(/[^0-9]/g, ""))
          .filter(Boolean),
        selfChatMode,
        responsePrefix,
        ingestNonSelfChatsInSelfChatMode,
      });

      await loadChannel();
    } catch (error: Any) {
      setTestResult({ success: false, error: error.message });
      setQrLoading(false);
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

    if (!confirm(t("settings.channels.whatsapp.confirmRemove"))) {
      return;
    }

    try {
      setSaving(true);
      await window.electronAPI.removeGatewayChannel(channel.id);
      setChannel(null);
      setUsers([]);
      setQrCode(null);
      onStatusChange?.(false);
    } catch (error: Any) {
      setTestResult({ success: false, error: error.message });
    } finally {
      setSaving(false);
    }
  };

  const handleLogout = async () => {
    if (!channel) return;

    if (!confirm(t("settings.channels.whatsapp.confirmLogout"))) {
      return;
    }

    try {
      setSaving(true);
      await window.electronAPI.whatsAppLogout?.();
      setQrCode(null);
      await loadChannel();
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

  const handleUpdateSelfChatMode = async (enabled: boolean) => {
    if (!channel) return;

    try {
      await window.electronAPI.updateGatewayChannel({
        id: channel.id,
        config: {
          ...channel.config,
          selfChatMode: enabled,
        },
      });
      setSelfChatMode(enabled);
      setChannel({
        ...channel,
        config: { ...channel.config, selfChatMode: enabled },
      });
    } catch (error: Any) {
      console.error("Failed to update self-chat mode:", error);
    }
  };

  const handleUpdateResponsePrefix = async () => {
    if (!channel) return;

    try {
      await window.electronAPI.updateGatewayChannel({
        id: channel.id,
        config: {
          ...channel.config,
          responsePrefix,
        },
      });
      setChannel({
        ...channel,
        config: { ...channel.config, responsePrefix },
      });
    } catch (error: Any) {
      console.error("Failed to update response prefix:", error);
    }
  };

  const handleUpdateIngestNonSelfChats = async (enabled: boolean) => {
    if (!channel) return;

    try {
      await window.electronAPI.updateGatewayChannel({
        id: channel.id,
        config: {
          ...channel.config,
          ingestNonSelfChatsInSelfChatMode: enabled,
        },
      });
      setIngestNonSelfChatsInSelfChatMode(enabled);
      setChannel({
        ...channel,
        config: { ...channel.config, ingestNonSelfChatsInSelfChatMode: enabled },
      });
    } catch (error: Any) {
      console.error("Failed to update ingest setting:", error);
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
        {t("settings.channels.whatsapp.loadingSettings")}
      </div>
    );
  }

  // No channel configured yet
  if (!channel) {
    return (
      <div className="whatsapp-settings" lang={language}>
        <div className="settings-section">
          <h3>{t("settings.channels.whatsapp.connectHeading")}</h3>
          <p className="settings-description">{t("settings.channels.whatsapp.description")}</p>

          <div className="settings-field">
            <label>{t("settings.channels.whatsapp.channelName")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder={t("settings.channels.whatsapp.channelNamePlaceholder")}
              value={channelName}
              onChange={(e) => setChannelName(e.target.value)}
            />
          </div>

          <div className="settings-field">
            <label>{t("settings.channels.whatsapp.securityMode")}</label>
            <select
              className="settings-select"
              value={securityMode}
              onChange={(e) => setSecurityMode(e.target.value as SecurityMode)}
            >
              <option value="open">{t("settings.channels.common.securityOpen")}</option>
              <option value="allowlist">{t("settings.channels.common.securityAllowlist")}</option>
              <option value="pairing">{t("settings.channels.common.securityPairing")}</option>
            </select>
            <p className="settings-hint">{t("settings.channels.whatsapp.securityModeHint")}</p>
          </div>

          {securityMode === "allowlist" && (
            <div className="settings-field">
              <label>{t("settings.channels.whatsapp.allowedPhoneNumbers")}</label>
              <input
                type="text"
                className="settings-input"
                placeholder="14155551234, 14155555678"
                value={allowedNumbers}
                onChange={(e) => setAllowedNumbers(e.target.value)}
              />
              <p className="settings-hint">{t("settings.channels.whatsapp.phoneNumbersHint")}</p>
            </div>
          )}

          <div className="settings-field">
            <div className="settings-checkbox-label">
              <span>{t("settings.channels.whatsapp.selfChatMode")}</span>
              <label className="settings-toggle">
                <input
                  type="checkbox"
                  checked={selfChatMode}
                  onChange={(e) => setSelfChatMode(e.target.checked)}
                />
                <span className="toggle-slider" />
              </label>
            </div>
            <p className="settings-hint">{t("settings.channels.whatsapp.selfChatSetupHint")}</p>
          </div>

          {selfChatMode && (
            <div className="settings-field">
              <label>{t("settings.channels.whatsapp.responsePrefix")}</label>
              <input
                type="text"
                className="settings-input settings-input--narrow"
                placeholder="🤖"
                value={responsePrefix}
                onChange={(e) => setResponsePrefix(e.target.value)}
              />
              <p className="settings-hint">{t("settings.channels.whatsapp.responsePrefixHint")}</p>
            </div>
          )}

          {selfChatMode && (
            <div className="settings-field">
              <div className="settings-checkbox-label">
                <span>{t("settings.channels.whatsapp.ingestOtherChats")}</span>
                <label className="settings-toggle">
                  <input
                    type="checkbox"
                    checked={ingestNonSelfChatsInSelfChatMode}
                    onChange={(e) => setIngestNonSelfChatsInSelfChatMode(e.target.checked)}
                  />
                  <span className="toggle-slider" />
                </label>
              </div>
              <p className="settings-hint">{t("settings.channels.whatsapp.ingestSetupHint")}</p>
            </div>
          )}

          <div className="settings-info-box">
            <strong>
              <Lightbulb
                size={13}
                strokeWidth={2}
                style={{ display: "inline", verticalAlign: "text-bottom" }}
              />{" "}
              {t("settings.channels.whatsapp.tipLabel")}
            </strong>{" "}
            {t("settings.channels.whatsapp.setupTip")}
          </div>

          {testResult && (
            <div className={`test-result ${testResult.success ? "success" : "error"}`}>
              {testResult.success ? (
                <>
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path d="M22 11.08V12a10 10 0 11-5.93-9.14" />
                    <path d="M22 4L12 14.01l-3-3" />
                  </svg>
                  {t("settings.channels.common.connectedAs", {
                    username: testResult.phoneNumber ?? "",
                  })}
                </>
              ) : (
                <>
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <circle cx="12" cy="12" r="10" />
                    <line x1="15" y1="9" x2="9" y2="15" />
                    <line x1="9" y1="9" x2="15" y2="15" />
                  </svg>
                  {testResult.error || "Connection failed"}
                </>
              )}
            </div>
          )}

          <div className="settings-actions">
            <button className="button-primary" onClick={handleAddChannel} disabled={saving}>
              {saving
                ? t("settings.channels.common.connecting")
                : t("settings.channels.whatsapp.connectHeading")}
            </button>
          </div>
        </div>

        <div className="settings-section settings-info">
          <h4>{t("settings.channels.whatsapp.howItWorks")}</h4>
          <ol className="settings-steps">
            <li>{t("settings.channels.whatsapp.stepConnect")}</li>
            <li>{t("settings.channels.whatsapp.stepQr")}</li>
            <li>{t("settings.channels.whatsapp.stepOpen")}</li>
            <li>{t("settings.channels.whatsapp.stepSettings")}</li>
            <li>{t("settings.channels.whatsapp.stepScan")}</li>
          </ol>
          <p className="settings-warning">
            <strong>{t("settings.channels.whatsapp.noteLabel")}</strong>{" "}
            {t("settings.channels.whatsapp.sessionNote")}
          </p>
        </div>
      </div>
    );
  }

  // Show QR code if waiting for authentication
  if (qrCode || qrLoading) {
    return (
      <div className="whatsapp-settings" lang={language}>
        <div className="settings-section">
          <h3>{t("settings.channels.whatsapp.scanQrCode")}</h3>
          <p className="settings-description">{t("settings.channels.whatsapp.scanInstructions")}</p>

          <div className="qr-code-container">
            {qrLoading && !qrDataUrl ? (
              <div className="qr-loading">
                <svg
                  className="spinner"
                  width="48"
                  height="48"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M21 12a9 9 0 11-6.219-8.56" />
                </svg>
                <span>{t("settings.channels.whatsapp.generatingQr")}</span>
              </div>
            ) : qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={t("settings.channels.whatsapp.qrAlt")}
                className="qr-image"
                style={{ width: 256, height: 256 }}
              />
            ) : (
              <div className="qr-loading">
                <span>{t("settings.channels.whatsapp.waitingForQr")}</span>
              </div>
            )}
          </div>

          {qrCode && (
            <p className="settings-hint qr-hint">{t("settings.channels.whatsapp.qrRefresh")}</p>
          )}

          <div className="settings-actions">
            <button className="button-secondary" onClick={handleRemoveChannel} disabled={saving}>
              {t("settings.channels.common.cancel")}
            </button>
          </div>
        </div>

        <div className="settings-section">
          <h3>{t("settings.channels.whatsapp.selfChatMode")}</h3>
          <p className="settings-description">
            {t("settings.channels.whatsapp.selfChatDescription")}
          </p>

          <div className="settings-field">
            <div className="settings-checkbox-label">
              <span>{t("settings.channels.whatsapp.selfChatModeEnabled")}</span>
              <label className="settings-toggle">
                <input
                  type="checkbox"
                  checked={selfChatMode}
                  onChange={(e) => {
                    setSelfChatMode(e.target.checked);
                    if (channel) {
                      handleUpdateSelfChatMode(e.target.checked);
                    }
                  }}
                />
                <span className="toggle-slider" />
              </label>
            </div>
            <p className="settings-hint">{t("settings.channels.whatsapp.selfChatHint")}</p>
          </div>

          {selfChatMode && (
            <div className="settings-field">
              <label>{t("settings.channels.whatsapp.responsePrefix")}</label>
              <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                <input
                  type="text"
                  className="settings-input settings-input--narrow"
                  placeholder="🤖"
                  value={responsePrefix}
                  onChange={(e) => setResponsePrefix(e.target.value)}
                />
                {channel && (
                  <button
                    className="button-small button-secondary"
                    onClick={handleUpdateResponsePrefix}
                  >
                    {t("settings.channels.common.save")}
                  </button>
                )}
              </div>
              <p className="settings-hint">{t("settings.channels.whatsapp.responsePrefixHint")}</p>
            </div>
          )}

          {selfChatMode && (
            <div className="settings-field">
              <div className="settings-checkbox-label">
                <span>{t("settings.channels.whatsapp.ingestOtherChats")}</span>
                <label className="settings-toggle">
                  <input
                    type="checkbox"
                    checked={ingestNonSelfChatsInSelfChatMode}
                    onChange={(e) => {
                      setIngestNonSelfChatsInSelfChatMode(e.target.checked);
                      if (channel) {
                        handleUpdateIngestNonSelfChats(e.target.checked);
                      }
                    }}
                  />
                  <span className="toggle-slider" />
                </label>
              </div>
              <p className="settings-hint">{t("settings.channels.whatsapp.ingestHint")}</p>
            </div>
          )}

          <div className="settings-info-box">
            <strong>
              <Lightbulb
                size={13}
                strokeWidth={2}
                style={{ display: "inline", verticalAlign: "text-bottom" }}
              />{" "}
              {t("settings.channels.whatsapp.tipLabel")}
            </strong>{" "}
            {t("settings.channels.whatsapp.connectedTip")}
          </div>
        </div>
      </div>
    );
  }

  // Channel is configured and connected
  return (
    <div className="whatsapp-settings" lang={language}>
      <div className="settings-section">
        <div className="channel-header">
          <div className="channel-info">
            <h3>
              {channel.name}
              {channel.botUsername && <span className="bot-username">+{channel.botUsername}</span>}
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
            <button className="button-secondary" onClick={handleLogout} disabled={saving}>
              {t("settings.channels.whatsapp.logout")}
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
              <>✗ {testResult.error || "Connection failed"}</>
            )}
          </div>
        )}
      </div>

      <ResearchChannelsSettings
        channelId={channel.id}
        channelConfig={(channel.config || {}) as Record<string, unknown>}
        onConfigChange={async (config) => {
          await window.electronAPI.updateGatewayChannel({
            id: channel.id,
            config: { ...channel.config, ...config },
          });
          setChannel({
            ...channel,
            config: { ...channel.config, ...config },
          });
        }}
        channelType="whatsapp"
      />

      <ChannelSpecializationSettings channelId={channel.id} />

      <div className="settings-section">
        <h4>{t("settings.channels.whatsapp.securityMode")}</h4>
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
          <h4>{t("settings.channels.whatsapp.generatePairingCode")}</h4>
          <p className="settings-description">
            {t("settings.channels.whatsapp.pairingDescription")}
          </p>
          <button className="button-secondary" onClick={handleGeneratePairingCode}>
            {t("settings.channels.common.generateDmCode")}
          </button>
          {pairingCode && (
            <div className="pairing-code-display">
              <span className="pairing-code">{pairingCode}</span>
              <p className="settings-hint">{t("settings.channels.whatsapp.pairingHint")}</p>
            </div>
          )}
        </div>
      )}

      <div className="settings-section">
        <h4>{t("settings.channels.whatsapp.selfChatMode")}</h4>
        <p className="settings-description">
          {t("settings.channels.whatsapp.selfChatDescription")}
        </p>

        <div className="settings-field">
          <div className="settings-checkbox-label">
            <span>{t("settings.channels.whatsapp.selfChatModeEnabled")}</span>
            <label className="settings-toggle">
              <input
                type="checkbox"
                checked={selfChatMode}
                onChange={(e) => handleUpdateSelfChatMode(e.target.checked)}
              />
              <span className="toggle-slider" />
            </label>
          </div>
          <p className="settings-hint">{t("settings.channels.whatsapp.selfChatHint")}</p>
        </div>

        {selfChatMode && (
          <div className="settings-field">
            <label>{t("settings.channels.whatsapp.responsePrefix")}</label>
            <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
              <input
                type="text"
                className="settings-input settings-input--narrow"
                placeholder="🤖"
                value={responsePrefix}
                onChange={(e) => setResponsePrefix(e.target.value)}
              />
              <button className="button-secondary" onClick={handleUpdateResponsePrefix}>
                {t("settings.channels.common.save")}
              </button>
            </div>
            <p className="settings-hint">{t("settings.channels.whatsapp.responsePrefixHint")}</p>
          </div>
        )}

        {selfChatMode && (
          <div className="settings-field">
            <div className="settings-checkbox-label">
              <span>{t("settings.channels.whatsapp.ingestOtherChats")}</span>
              <label className="settings-toggle">
                <input
                  type="checkbox"
                  checked={ingestNonSelfChatsInSelfChatMode}
                  onChange={(e) => handleUpdateIngestNonSelfChats(e.target.checked)}
                />
                <span className="toggle-slider" />
              </label>
            </div>
            <p className="settings-hint">{t("settings.channels.whatsapp.ambientHint")}</p>
          </div>
        )}

        <div className="settings-info-box">
          <strong>
            <Lightbulb
              size={13}
              strokeWidth={2}
              style={{ display: "inline", verticalAlign: "text-bottom" }}
            />{" "}
            {t("settings.channels.whatsapp.tipLabel")}
          </strong>{" "}
          {t("settings.channels.whatsapp.connectedTip")}
        </div>
      </div>

      <ChannelOwnerSettings
        channel={channel}
        users={users}
        onSaved={(config) => setChannel((prev) => (prev ? { ...prev, config } : prev))}
      />

      <div className="settings-section">
        <h4>{t("settings.channels.whatsapp.authorizedUsers")}</h4>
        {users.length === 0 ? (
          <p className="settings-description">{t("settings.channels.whatsapp.noUsersConnected")}</p>
        ) : (
          <div className="users-list">
            {users.map((user) => (
              <div key={user.id} className="user-item">
                <div className="user-info">
                  <span className="user-name">{user.displayName || user.channelUserId}</span>
                  <span className="user-username">+{user.channelUserId}</span>
                  <span className={`user-status ${user.allowed ? "allowed" : "pending"}`}>
                    {user.allowed ? "✓ Allowed" : "○ Pending"}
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
