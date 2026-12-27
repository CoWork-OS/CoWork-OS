import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ChannelOwnerSettings } from "./ChannelOwnerSettings";
import {
  AddChannelRequest,
  ChannelData,
  ChannelType,
  ChannelUserData,
  SecurityMode,
  WebhookChannelHealth,
} from "../../shared/types";
import { PairingCodeDisplay } from "./PairingCodeDisplay";
import { useTranslation } from "../i18n/useTranslation";
import { channelStatusLabel } from "./channel-status-copy";

export interface WebhookChannelField {
  /** Field name in the add-channel request */
  key: keyof AddChannelRequest;
  /** Field name in the stored channel config, used when editing */
  configKey: string;
  label: string;
  type?: "text" | "password" | "number";
  placeholder?: string;
  hint?: string;
  required?: boolean;
  defaultValue?: string;
}

interface WebhookChannelSettingsProps {
  channelType: Extract<ChannelType, "whatsapp_cloud" | "twilio_sms">;
  title: string;
  description: ReactNode;
  defaultName: string;
  fields: WebhookChannelField[];
  /** Explains how to expose the local listener; shown once the channel exists. */
  endpointHint?: (config: Record<string, unknown>) => ReactNode;
  validate?: (values: Record<string, string>) => string | null;
  onStatusChange?: (connected: boolean) => void;
}

const HEALTH_REFRESH_MS = 15_000;

function toRequestValue(field: WebhookChannelField, raw: string): string | number {
  return field.type === "number" ? Number.parseInt(raw, 10) : raw;
}

export function WebhookChannelSettings({
  channelType,
  title,
  description,
  defaultName,
  fields,
  endpointHint,
  validate,
  onStatusChange,
}: WebhookChannelSettingsProps) {
  const { t, language } = useTranslation();
  const formatTime = (value?: number): string =>
    value ? new Date(value).toLocaleString() : t("settings.channels.webhook.never");
  const [channel, setChannel] = useState<ChannelData | null>(null);
  const [users, setUsers] = useState<ChannelUserData[]>([]);
  const [health, setHealth] = useState<WebhookChannelHealth | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    error?: string;
    botUsername?: string;
  } | null>(null);
  const [channelName, setChannelName] = useState(defaultName);
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((field) => [field.key, field.defaultValue ?? ""])),
  );
  const [editing, setEditing] = useState(false);
  const [editValues, setEditValues] = useState<Record<string, string>>({});
  const [securityMode, setSecurityMode] = useState<SecurityMode>("pairing");
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [pairingExpiresAt, setPairingExpiresAt] = useState<number>(0);
  const [generatingCode, setGeneratingCode] = useState(false);

  const loadHealth = useCallback(async (channelId: string) => {
    try {
      const result = await window.electronAPI.getGatewayChannelHealth(channelId);
      setHealth(result?.health ?? null);
    } catch {
      setHealth(null);
    }
  }, []);

  const loadChannel = useCallback(async () => {
    try {
      setLoading(true);
      const channels = await window.electronAPI.getGatewayChannels();
      const existing = channels.find((entry: ChannelData) => entry.type === channelType);
      if (!existing) {
        setChannel(null);
        setUsers([]);
        setHealth(null);
        onStatusChange?.(false);
        return;
      }
      setChannel(existing);
      setChannelName(existing.name);
      setSecurityMode(existing.securityMode);
      onStatusChange?.(existing.status === "connected");
      setUsers(await window.electronAPI.getGatewayUsers(existing.id));
      await loadHealth(existing.id);
    } catch (error) {
      console.error(`Failed to load ${channelType} channel:`, error);
    } finally {
      setLoading(false);
    }
  }, [channelType, loadHealth, onStatusChange]);

  useEffect(() => {
    loadChannel();
  }, [loadChannel]);

  useEffect(() => {
    if (!channel?.id) return;
    const timer = setInterval(() => void loadHealth(channel.id), HEALTH_REFRESH_MS);
    return () => clearInterval(timer);
  }, [channel?.id, loadHealth]);

  useEffect(() => {
    const unsubscribe = window.electronAPI?.onGatewayUsersUpdated?.((data) => {
      if (data?.channelType !== channelType) return;
      if (channel && data?.channelId && data.channelId !== channel.id) return;
      loadChannel();
    });
    return () => unsubscribe?.();
  }, [channel?.id, channelType, loadChannel]);

  const missingRequired = fields.some((field) => field.required && !values[field.key]?.trim());

  const handleAddChannel = async () => {
    const validationError = validate?.(values) ?? null;
    if (validationError) {
      setTestResult({ success: false, error: validationError });
      return;
    }
    try {
      setSaving(true);
      setTestResult(null);
      const request: Record<string, unknown> = {
        type: channelType,
        name: channelName,
        securityMode,
      };
      for (const field of fields) {
        const raw = values[field.key]?.trim();
        if (raw) request[field.key] = toRequestValue(field, raw);
      }
      await window.electronAPI.addGatewayChannel(request as unknown as AddChannelRequest);
      setValues(Object.fromEntries(fields.map((field) => [field.key, field.defaultValue ?? ""])));
      await loadChannel();
    } catch (error: Any) {
      setTestResult({ success: false, error: error.message });
    } finally {
      setSaving(false);
    }
  };

  const runChannelAction = async (action: () => Promise<unknown>) => {
    if (!channel) return;
    try {
      setSaving(true);
      await action();
      await loadChannel();
    } catch (error: Any) {
      setTestResult({ success: false, error: error.message });
    } finally {
      setSaving(false);
    }
  };

  const startEditing = () => {
    const config = channel?.config || {};
    setEditValues(
      Object.fromEntries(
        fields.map((field) => [
          field.key,
          field.type === "password" || config[field.configKey] === undefined
            ? ""
            : String(config[field.configKey]),
        ]),
      ),
    );
    setEditing(true);
    setTestResult(null);
  };

  const handleSaveEdits = async () => {
    if (!channel) return;
    const config: Record<string, unknown> = {};
    for (const field of fields) {
      const raw = editValues[field.key]?.trim();
      // Blank secret fields keep the stored value; they are never sent to the renderer.
      if (raw) config[field.configKey] = toRequestValue(field, raw);
    }
    if (Object.keys(config).length === 0) {
      setEditing(false);
      return;
    }
    await runChannelAction(async () => {
      await window.electronAPI.updateGatewayChannel({ id: channel.id, config });
      setEditing(false);
      setTestResult(await window.electronAPI.testGatewayChannel(channel.id));
    });
  };

  const handleTestConnection = async () => {
    if (!channel) return;
    try {
      setTesting(true);
      setTestResult(null);
      setTestResult(await window.electronAPI.testGatewayChannel(channel.id));
    } catch (error: Any) {
      setTestResult({ success: false, error: error.message });
    } finally {
      setTesting(false);
    }
  };

  const handleRemoveChannel = async () => {
    if (!channel) return;
    if (!confirm(t("settings.channels.webhook.confirmRemove", { title }))) return;
    await runChannelAction(async () => {
      await window.electronAPI.removeGatewayChannel(channel.id);
      setChannel(null);
      setUsers([]);
      onStatusChange?.(false);
    });
  };

  const handleUpdateSecurityMode = async (mode: SecurityMode) => {
    if (!channel) return;
    try {
      await window.electronAPI.updateGatewayChannel({ id: channel.id, securityMode: mode });
      setSecurityMode(mode);
      setChannel({ ...channel, securityMode: mode });
    } catch (error) {
      console.error(`Failed to update ${channelType} security mode:`, error);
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
      console.error(`Failed to generate ${channelType} pairing code:`, error);
    } finally {
      setGeneratingCode(false);
    }
  };

  const renderInput = (
    field: WebhookChannelField,
    current: Record<string, string>,
    update: (key: string, value: string) => void,
    placeholderOverride?: string,
  ) => (
    <input
      type={field.type === "password" ? "password" : field.type === "number" ? "number" : "text"}
      className="settings-input"
      placeholder={placeholderOverride ?? field.placeholder}
      value={current[field.key] ?? ""}
      onChange={(e) => update(field.key, e.target.value)}
    />
  );

  const testStatus = testResult && (
    <div className={`settings-status ${testResult.success ? "success" : "error"}`}>
      {testResult.success
        ? t("settings.channels.webhook.connectedAs", {
            username: testResult.botUsername || t("settings.channels.webhook.botFallback"),
          })
        : testResult.error}
    </div>
  );

  if (loading) {
    return (
      <div className="settings-loading" lang={language}>
        {t("settings.channels.webhook.loadingSettings", { title })}
      </div>
    );
  }

  if (!channel) {
    return (
      <div className="googlechat-settings" lang={language}>
        <div className="settings-section">
          <h3>{t("settings.channels.common.connectHeading", { channel: title })}</h3>
          <p className="settings-description">{description}</p>

          <div className="settings-field">
            <label>{t("settings.channels.common.channelName")}</label>
            <input
              className="settings-input"
              value={channelName}
              onChange={(e) => setChannelName(e.target.value)}
            />
          </div>

          {fields.map((field) => (
            <div className="settings-field" key={field.key}>
              <label>
                {field.label}
                {field.required ? "" : ` ${t("settings.channels.common.optional")}`}
              </label>
              {renderInput(field, values, (key, value) =>
                setValues((prev) => ({ ...prev, [key]: value })),
              )}
              {field.hint && <p className="settings-hint">{field.hint}</p>}
            </div>
          ))}

          <div className="settings-field">
            <label>{t("settings.channels.common.securityMode")}</label>
            <select
              className="settings-select"
              value={securityMode}
              onChange={(e) => setSecurityMode(e.target.value as SecurityMode)}
            >
              <option value="pairing">
                {t("settings.channels.webhook.securityPairingRequired")}
              </option>
              <option value="allowlist">
                {t("settings.channels.webhook.securityAllowlistOnly")}
              </option>
              <option value="open">{t("settings.channels.webhook.securityOpenAccess")}</option>
            </select>
            <p className="settings-hint">{t("settings.channels.webhook.securityHint")}</p>
          </div>

          <button
            className="settings-button settings-button-primary"
            onClick={handleAddChannel}
            disabled={saving || missingRequired}
          >
            {saving
              ? t("settings.channels.webhook.connecting")
              : t("settings.channels.webhook.addChannel", { title })}
          </button>
          {testStatus}
        </div>
      </div>
    );
  }

  const deliveryEntries = Object.entries(health?.deliveryCounts || {});

  return (
    <div className="googlechat-settings" lang={language}>
      <div className="settings-section">
        <h3>{t("settings.channels.webhook.channelHeading", { title })}</h3>
        <div className="settings-status-row">
          <span className={`settings-badge status-${channel.status}`}>
            {channelStatusLabel(t, channel.status)}
          </span>
          <span className="settings-muted">{channel.botUsername || channel.name}</span>
        </div>
        {endpointHint && channel.config && (
          <div className="settings-hint">{endpointHint(channel.config)}</div>
        )}
        <div className="settings-actions">
          <button className="settings-button" onClick={handleTestConnection} disabled={testing}>
            {testing
              ? t("settings.channels.webhook.testing")
              : t("settings.channels.webhook.testConnection")}
          </button>
          <button className="settings-button" onClick={startEditing} disabled={saving || editing}>
            {t("settings.channels.webhook.updateSettings")}
          </button>
          <button
            className="settings-button"
            onClick={() =>
              runChannelAction(() =>
                channel.enabled
                  ? window.electronAPI.disableGatewayChannel(channel.id)
                  : window.electronAPI.enableGatewayChannel(channel.id),
              )
            }
            disabled={saving}
          >
            {channel.enabled
              ? t("settings.channels.webhook.disable")
              : t("settings.channels.webhook.enable")}
          </button>
          <button
            className="settings-button settings-button-danger"
            onClick={handleRemoveChannel}
            disabled={saving}
          >
            {t("settings.channels.webhook.remove")}
          </button>
        </div>
        {testStatus}
      </div>

      {editing && (
        <div className="settings-section">
          <h3>{t("settings.channels.webhook.updateSettings")}</h3>
          <p className="settings-description">
            {t("settings.channels.webhook.updateSettingsDescription")}
          </p>
          {fields.map((field) => (
            <div className="settings-field" key={field.key}>
              <label>{field.label}</label>
              {renderInput(
                field,
                editValues,
                (key, value) => setEditValues((prev) => ({ ...prev, [key]: value })),
                field.type === "password"
                  ? t("settings.channels.webhook.unchanged")
                  : field.placeholder,
              )}
            </div>
          ))}
          <div className="settings-actions">
            <button
              className="settings-button settings-button-primary"
              onClick={handleSaveEdits}
              disabled={saving}
            >
              {saving
                ? t("settings.channels.common.saving")
                : t("settings.channels.webhook.saveAndTest")}
            </button>
            <button className="settings-button" onClick={() => setEditing(false)}>
              {t("settings.channels.webhook.cancel")}
            </button>
          </div>
        </div>
      )}

      {health && (
        <div className="settings-section">
          <h3>{t("settings.channels.webhook.webhookHealth")}</h3>
          <div className="settings-hint">
            {t("settings.channels.webhook.lastInboundMessage")} {formatTime(health.lastInboundAt)}
          </div>
          {health.rejectedWebhooks > 0 && (
            <div className="settings-status error">
              {t(
                health.rejectedWebhooks === 1
                  ? "settings.channels.webhook.rejectedWebhooks.one"
                  : "settings.channels.webhook.rejectedWebhooks.many",
                {
                  count: health.rejectedWebhooks,
                  time: formatTime(health.lastRejectedAt),
                  reason: health.lastRejectedReason ?? t("settings.channels.webhook.unknown"),
                },
              )}
            </div>
          )}
          {health.pendingInbound > 0 && (
            <div className="settings-hint">
              {t(
                health.pendingInbound === 1
                  ? "settings.channels.webhook.pendingInbound.one"
                  : "settings.channels.webhook.pendingInbound.many",
                { count: health.pendingInbound },
              )}
              {health.failedInbound.length > 0
                ? t("settings.channels.webhook.retrying", {
                    count: health.failedInbound.length,
                    error:
                      health.failedInbound[0].lastError || t("settings.channels.webhook.unknown"),
                  })
                : ""}
              .
            </div>
          )}
          {health.heldReplies.length > 0 && (
            <div className="settings-hint">
              {t("settings.channels.webhook.repliesHeld")}{" "}
              {health.heldReplies.map((entry) => `${entry.chatId} (${entry.count})`).join(", ")}
            </div>
          )}
          <div className="settings-hint">
            {t("settings.channels.webhook.deliveriesLast24h")}{" "}
            {deliveryEntries.length === 0
              ? t("settings.channels.webhook.noneReported")
              : deliveryEntries.map(([state, count]) => `${state} ${count}`).join(", ")}
          </div>
          {health.recentDeliveryFailures.length > 0 && (
            <div className="settings-list">
              {health.recentDeliveryFailures.map((failure) => (
                <div key={`${failure.messageId}-${failure.at}`} className="settings-list-item">
                  <div>
                    <strong>
                      {t("settings.channels.webhook.deliveryStateTo", {
                        state: failure.state,
                        chatId: failure.chatId,
                      })}
                    </strong>
                    <div className="settings-hint">
                      {formatTime(failure.at)}
                      {failure.errorCode
                        ? t("settings.channels.webhook.errorDetail", { code: failure.errorCode })
                        : ""}
                      {failure.errorMessage ? ` · ${failure.errorMessage}` : ""}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="settings-section">
        <h3>{t("settings.channels.webhook.accessControl")}</h3>
        <div className="settings-field">
          <label>{t("settings.channels.common.securityMode")}</label>
          <select
            className="settings-select"
            value={securityMode}
            onChange={(e) => handleUpdateSecurityMode(e.target.value as SecurityMode)}
          >
            <option value="pairing">
              {t("settings.channels.webhook.securityPairingRequired")}
            </option>
            <option value="allowlist">
              {t("settings.channels.webhook.securityAllowlistOnly")}
            </option>
            <option value="open">{t("settings.channels.webhook.securityOpenAccess")}</option>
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
                ? t("settings.channels.webhook.generating")
                : t("settings.channels.webhook.generatePairingCode")}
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

      <ChannelOwnerSettings
        channel={channel}
        users={users}
        onSaved={(config) => setChannel((prev) => (prev ? { ...prev, config } : prev))}
      />

      <div className="settings-section">
        <h3>{t("settings.channels.common.authorizedUsers")}</h3>
        {users.length === 0 ? (
          <p className="settings-description">{t("settings.channels.webhook.noPairedUsers")}</p>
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
                  onClick={() =>
                    runChannelAction(() =>
                      window.electronAPI.revokeGatewayAccess(channel.id, user.channelUserId),
                    )
                  }
                >
                  {t("settings.channels.webhook.revokeAllAccess")}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
