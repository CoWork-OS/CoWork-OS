import { useState, useEffect, type ReactNode } from "react";
import { MessageCircle, Wrench, Plug, Package } from "lucide-react";
import { BotGlyph } from "./BotGlyph";
import { ExtensionData, ExtensionType, TunnelStatusData } from "../../shared/types";
import { useTranslation } from "../i18n/useTranslation";
import { renderRichTemplate } from "../i18n/renderRichTemplate";
import { translate } from "../i18n/catalog";
import { getLanguage } from "../i18n";

type ExtensionState = "loading" | "loaded" | "registered" | "active" | "error" | "disabled";

export function ExtensionsSettings() {
  const { language, t } = useTranslation();
  const emit = (key: string, params?: Record<string, string | number>) =>
    (translate as (l: string, k: string, p?: Record<string, string | number>) => string)(
      getLanguage(),
      key,
      params,
    );
  const copy = {
    byAuthor: t("settings.extensions.byAuthor"),
    disable: t("settings.extensions.disable"),
    enable: t("settings.extensions.enable"),
    error: t("settings.extensions.error"),
    errorLabel: t("settings.extensions.errorLabel"),
    extensionsCanBeInstalledIn: t("settings.extensions.extensionsCanBeInstalledIn"),
    extensionsDescription: t("settings.extensions.extensionsDescription"),
    extensionsDiscovered: t("settings.extensions.extensionsDiscovered"),
    extensionsHeading: t("settings.extensions.extensionsHeading"),
    failedToDisableExtension: t("settings.extensions.failedToDisableExtension"),
    failedToEnableExtension: t("settings.extensions.failedToEnableExtension"),
    failedToReloadExtension: t("settings.extensions.failedToReloadExtension"),
    failedToStartTunnel: t("settings.extensions.failedToStartTunnel"),
    failedToStopTunnel: t("settings.extensions.failedToStopTunnel"),
    getAuthTokenFrom: t("settings.extensions.getAuthTokenFrom"),
    loadingExtensions: t("settings.extensions.loadingExtensions"),
    localPortHint: t("settings.extensions.localPortHint"),
    localPortLabel: t("settings.extensions.localPortLabel"),
    ngrokAuthTokenLabel: t("settings.extensions.ngrokAuthTokenLabel"),
    ngrokAuthTokenPlaceholder: t("settings.extensions.ngrokAuthTokenPlaceholder"),
    ngrokDashboard: t("settings.extensions.ngrokDashboard"),
    noExtensionsInstalled: t("settings.extensions.noExtensionsInstalled"),
    providerLabel: t("settings.extensions.providerLabel"),
    reload: t("settings.extensions.reload"),
    running: t("settings.extensions.running"),
    scanForExtensions: t("settings.extensions.scanForExtensions"),
    scanHint: t("settings.extensions.scanHint"),
    scanning: t("settings.extensions.scanning"),
    startTunnel: t("settings.extensions.startTunnel"),
    starting: t("settings.extensions.starting"),
    stopTunnel: t("settings.extensions.stopTunnel"),
    stopped: t("settings.extensions.stopped"),
    stopping: t("settings.extensions.stopping"),
    tunnelProviderHint: t("settings.extensions.tunnelProviderHint"),
    tunnelProviderLabel: t("settings.extensions.tunnelProviderLabel"),
    tunnelStopped: t("settings.extensions.tunnelStopped"),
    urlLabel: t("settings.extensions.urlLabel"),
    webhookTunnelDescription: t("settings.extensions.webhookTunnelDescription"),
    webhookTunnelHeading: t("settings.extensions.webhookTunnelHeading"),
  };
  const common = {
    status: t("settings.extensions.warpStatusLabel"),
  };
  const [extensions, setExtensions] = useState<ExtensionData[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedExtension, setSelectedExtension] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Tunnel state
  const [tunnelStatus, setTunnelStatus] = useState<TunnelStatusData | null>(null);
  const [tunnelProvider, setTunnelProvider] = useState<"ngrok" | "localtunnel">("ngrok");
  const [tunnelPort, setTunnelPort] = useState(3000);
  const [ngrokAuthToken, setNgrokAuthToken] = useState("");

  useEffect(() => {
    loadExtensions();
    loadTunnelStatus();
  }, []);

  const loadExtensions = async () => {
    try {
      setLoading(true);
      const data = await window.electronAPI.getExtensions();
      setExtensions(data || []);
    } catch (error) {
      console.error("Failed to load extensions:", error);
    } finally {
      setLoading(false);
    }
  };

  const loadTunnelStatus = async () => {
    try {
      const status = await window.electronAPI.getTunnelStatus();
      setTunnelStatus(status);
    } catch (error) {
      console.error("Failed to load tunnel status:", error);
    }
  };

  const handleSelectExtension = (name: string) => {
    setSelectedExtension(selectedExtension === name ? null : name);
  };

  const handleEnableExtension = async (name: string) => {
    try {
      setSaving(true);
      const result = await window.electronAPI.enableExtension(name);
      if (result.success) {
        setMessage({
          type: "success",
          text: emit("settings.extensions.extensionEnabled", { name }),
        });
        await loadExtensions();
      } else {
        setMessage({
          type: "error",
          text: result.error || emit("settings.extensions.failedToEnableExtension"),
        });
      }
    } catch (error: Any) {
      setMessage({ type: "error", text: error.message });
    } finally {
      setSaving(false);
    }
  };

  const handleDisableExtension = async (name: string) => {
    try {
      setSaving(true);
      const result = await window.electronAPI.disableExtension(name);
      if (result.success) {
        setMessage({
          type: "success",
          text: emit("settings.extensions.extensionDisabled", { name }),
        });
        await loadExtensions();
      } else {
        setMessage({
          type: "error",
          text: result.error || emit("settings.extensions.failedToDisableExtension"),
        });
      }
    } catch (error: Any) {
      setMessage({ type: "error", text: error.message });
    } finally {
      setSaving(false);
    }
  };

  const handleReloadExtension = async (name: string) => {
    try {
      setSaving(true);
      const result = await window.electronAPI.reloadExtension(name);
      if (result.success) {
        setMessage({
          type: "success",
          text: emit("settings.extensions.extensionReloaded", { name }),
        });
        await loadExtensions();
      } else {
        setMessage({
          type: "error",
          text: result.error || emit("settings.extensions.failedToReloadExtension"),
        });
      }
    } catch (error: Any) {
      setMessage({ type: "error", text: error.message });
    } finally {
      setSaving(false);
    }
  };

  const handleDiscoverExtensions = async () => {
    try {
      setSaving(true);
      await window.electronAPI.discoverExtensions();
      setMessage({ type: "success", text: emit("settings.extensions.extensionsDiscovered") });
      await loadExtensions();
    } catch (error: Any) {
      setMessage({ type: "error", text: error.message });
    } finally {
      setSaving(false);
    }
  };

  const handleStartTunnel = async () => {
    try {
      setSaving(true);
      const result = await window.electronAPI.startTunnel({
        provider: tunnelProvider,
        port: tunnelPort,
        ngrokAuthToken: ngrokAuthToken || undefined,
      });
      if (result.success) {
        setMessage({
          type: "success",
          text: emit("settings.extensions.tunnelStarted", { url: result.url ?? "" }),
        });
        await loadTunnelStatus();
      } else {
        setMessage({
          type: "error",
          text: result.error || emit("settings.extensions.failedToStartTunnel"),
        });
      }
    } catch (error: Any) {
      setMessage({ type: "error", text: error.message });
    } finally {
      setSaving(false);
    }
  };

  const handleStopTunnel = async () => {
    try {
      setSaving(true);
      const result = await window.electronAPI.stopTunnel();
      if (result.success) {
        setMessage({ type: "success", text: emit("settings.extensions.tunnelStopped") });
        await loadTunnelStatus();
      } else {
        setMessage({
          type: "error",
          text: result.error || emit("settings.extensions.failedToStopTunnel"),
        });
      }
    } catch (error: Any) {
      setMessage({ type: "error", text: error.message });
    } finally {
      setSaving(false);
    }
  };

  const getStateColor = (state: ExtensionState): string => {
    switch (state) {
      case "active":
        return "var(--color-success)";
      case "registered":
      case "loaded":
        return "var(--color-warning)";
      case "error":
        return "var(--color-error)";
      case "disabled":
        return "var(--color-text-secondary)";
      default:
        return "var(--color-text-secondary)";
    }
  };

  const getTypeIcon = (type: ExtensionType): ReactNode => {
    const p = { size: 16, strokeWidth: 1.5 } as const;
    switch (type) {
      case "channel":
        return <MessageCircle {...p} />;
      case "tool":
        return <Wrench {...p} />;
      case "provider":
        return <BotGlyph {...p} />;
      case "integration":
        return <Plug {...p} />;
      default:
        return <Package {...p} />;
    }
  };

  const getStateLabel = (state: ExtensionState): string => {
    switch (state) {
      case "active":
        return t("settings.extensions.stateActive");
      case "registered":
        return t("settings.extensions.stateRegistered");
      case "loaded":
        return t("settings.extensions.stateLoaded");
      case "error":
        return t("settings.extensions.stateError");
      case "disabled":
        return t("settings.extensions.stateDisabled");
      default:
        return t("settings.extensions.stateLoading");
    }
  };

  const getTypeLabel = (type: ExtensionType): string => {
    switch (type) {
      case "channel":
        return t("settings.extensions.typeChannel");
      case "tool":
        return t("settings.extensions.typeTool");
      case "provider":
        return t("settings.extensions.typeProvider");
      case "integration":
        return t("settings.extensions.typeIntegration");
      case "pack":
        return t("settings.extensions.typePack");
      default:
        return type;
    }
  };

  const normalizeAuthor = (author?: string): string | undefined => {
    if (typeof author !== "string") return undefined;
    const trimmed = author.trim();
    if (!trimmed) return undefined;
    return /^cowork-oss$/i.test(trimmed) ? "CoWork OS" : trimmed;
  };

  if (loading) {
    return (
      <div className="settings-loading" lang={language}>
        {copy.loadingExtensions}
      </div>
    );
  }

  return (
    <div className="extensions-settings" lang={language}>
      <div className="settings-section">
        <h3>{copy.extensionsHeading}</h3>
        <p className="settings-description">{copy.extensionsDescription}</p>

        {message && <div className={`settings-callout ${message.type}`}>{message.text}</div>}

        <div className="settings-field">
          <button className="settings-button" onClick={handleDiscoverExtensions} disabled={saving}>
            {saving ? copy.scanning : copy.scanForExtensions}
          </button>
          <p className="settings-hint">{copy.scanHint}</p>
        </div>

        {extensions.length === 0 ? (
          <div className="settings-callout info">
            <strong>{copy.noExtensionsInstalled}</strong>
            <p style={{ marginTop: "8px" }}>{copy.extensionsCanBeInstalledIn}</p>
            <ul style={{ margin: "8px 0 0 20px", padding: 0 }}>
              <li>
                <code>~/.cowork/extensions/</code>
              </li>
              <li>
                <code>~/Library/Application Support/cowork-os/extensions/</code>
              </li>
            </ul>
            <p style={{ marginTop: "8px", fontSize: "13px" }}>
              {renderRichTemplate(t("settings.extensions.manifestHint"), {
                manifest: <code>cowork.plugin.json</code>,
              })}
            </p>
          </div>
        ) : (
          <div className="extensions-list">
            {extensions.map((ext) => {
              const normalizedAuthor = normalizeAuthor(ext.author);
              return (
                <div
                  key={ext.name}
                  className={`extension-item ${selectedExtension === ext.name ? "selected" : ""}`}
                  onClick={() => handleSelectExtension(ext.name)}
                >
                  <div className="extension-icon">{getTypeIcon(ext.type)}</div>
                  <div className="extension-info">
                    <div className="extension-name">
                      {ext.displayName || ext.name}
                      <span className="extension-version">v{ext.version}</span>
                    </div>
                    <div className="extension-description">{ext.description}</div>
                    <div className="extension-meta">
                      <span className="extension-state" style={{ color: getStateColor(ext.state) }}>
                        {getStateLabel(ext.state)}
                      </span>
                      <span className="extension-type">{getTypeLabel(ext.type)}</span>
                      {normalizedAuthor && (
                        <span className="extension-author">
                          {copy.byAuthor} {normalizedAuthor}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="extension-actions">
                    {ext.state === "active" || ext.state === "registered" ? (
                      <button
                        className="settings-button small"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDisableExtension(ext.name);
                        }}
                        disabled={saving}
                      >
                        {copy.disable}
                      </button>
                    ) : ext.state === "disabled" ? (
                      <button
                        className="settings-button small primary"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleEnableExtension(ext.name);
                        }}
                        disabled={saving}
                      >
                        {copy.enable}
                      </button>
                    ) : null}
                    <button
                      className="settings-button small"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleReloadExtension(ext.name);
                      }}
                      disabled={saving}
                    >
                      {copy.reload}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="settings-section">
        <h3>{copy.webhookTunnelHeading}</h3>
        <p className="settings-description">{copy.webhookTunnelDescription}</p>

        {tunnelStatus && tunnelStatus.status !== "stopped" && (
          <div className="settings-status">
            <div className="status-row">
              <span className="status-label">{common.status}</span>
              <span className={`status-value status-${tunnelStatus.status}`}>
                {tunnelStatus.status === "running"
                  ? copy.running
                  : tunnelStatus.status === "starting"
                    ? copy.starting
                    : tunnelStatus.status === "error"
                      ? copy.error
                      : copy.stopped}
              </span>
            </div>
            {tunnelStatus.url && (
              <div className="status-row">
                <span className="status-label">{copy.urlLabel}</span>
                <code className="status-value">{tunnelStatus.url}</code>
              </div>
            )}
            {tunnelStatus.provider && (
              <div className="status-row">
                <span className="status-label">{copy.providerLabel}</span>
                <span className="status-value">{tunnelStatus.provider}</span>
              </div>
            )}
            {tunnelStatus.error && (
              <div className="status-row">
                <span className="status-label">{copy.errorLabel}</span>
                <span className="status-value error">{tunnelStatus.error}</span>
              </div>
            )}
          </div>
        )}

        {(!tunnelStatus || tunnelStatus.status === "stopped") && (
          <>
            <div className="settings-field">
              <label>{copy.tunnelProviderLabel}</label>
              <select
                className="settings-select"
                value={tunnelProvider}
                onChange={(e) => setTunnelProvider(e.target.value as "ngrok" | "localtunnel")}
              >
                <option value="ngrok">ngrok</option>
                <option value="localtunnel">localtunnel</option>
              </select>
              <p className="settings-hint">{copy.tunnelProviderHint}</p>
            </div>

            <div className="settings-field">
              <label>{copy.localPortLabel}</label>
              <input
                type="number"
                className="settings-input"
                value={tunnelPort}
                onChange={(e) => setTunnelPort(parseInt(e.target.value) || 3000)}
              />
              <p className="settings-hint">{copy.localPortHint}</p>
            </div>

            {tunnelProvider === "ngrok" && (
              <div className="settings-field">
                <label>{copy.ngrokAuthTokenLabel}</label>
                <input
                  type="password"
                  className="settings-input"
                  value={ngrokAuthToken}
                  onChange={(e) => setNgrokAuthToken(e.target.value)}
                  placeholder={copy.ngrokAuthTokenPlaceholder}
                />
                <p className="settings-hint">
                  {copy.getAuthTokenFrom}{" "}
                  <a
                    href="https://dashboard.ngrok.com/get-started/your-authtoken"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {copy.ngrokDashboard}
                  </a>
                </p>
              </div>
            )}
          </>
        )}

        <div className="settings-actions">
          {tunnelStatus?.status === "running" ? (
            <button className="settings-button danger" onClick={handleStopTunnel} disabled={saving}>
              {saving ? copy.stopping : copy.stopTunnel}
            </button>
          ) : (
            <button
              className="settings-button primary"
              onClick={handleStartTunnel}
              disabled={saving}
            >
              {saving ? copy.starting : copy.startTunnel}
            </button>
          )}
        </div>
      </div>

      <style>{`
        .extensions-list {
          display: flex;
          flex-direction: column;
          gap: 12px;
          margin-top: 16px;
        }

        .extension-item {
          display: flex;
          align-items: flex-start;
          gap: 12px;
          padding: 16px;
          background: var(--color-bg-secondary);
          border-radius: 8px;
          cursor: pointer;
          transition: background 0.2s;
        }

        .extension-item:hover {
          background: var(--color-bg-tertiary);
        }

        .extension-item.selected {
          border: 1px solid var(--color-accent);
        }

        .extension-icon {
          font-size: 24px;
          line-height: 1;
        }

        .extension-info {
          flex: 1;
          min-width: 0;
        }

        .extension-name {
          font-weight: 600;
          display: flex;
          align-items: center;
          gap: 8px;
        }

        .extension-version {
          font-size: 12px;
          color: var(--color-text-secondary);
          font-weight: normal;
        }

        .extension-description {
          font-size: 13px;
          color: var(--color-text-secondary);
          margin-top: 4px;
        }

        .extension-meta {
          display: flex;
          gap: 12px;
          margin-top: 8px;
          font-size: 12px;
        }

        .extension-state {
          font-weight: 500;
          text-transform: capitalize;
        }

        .extension-type {
          color: var(--color-text-secondary);
          text-transform: capitalize;
        }

        .extension-author {
          color: var(--color-text-secondary);
        }

        .extension-actions {
          display: flex;
          gap: 8px;
          flex-shrink: 0;
        }

        .settings-button.small {
          padding: 4px 12px;
          font-size: 12px;
        }

        .settings-status {
          background: var(--color-bg-secondary);
          border-radius: 8px;
          padding: 16px;
          margin-bottom: 16px;
        }

        .status-row {
          display: flex;
          gap: 12px;
          margin-bottom: 8px;
        }

        .status-row:last-child {
          margin-bottom: 0;
        }

        .status-label {
          color: var(--color-text-secondary);
          min-width: 80px;
        }

        .status-value {
          font-weight: 500;
        }

        .status-value.status-running {
          color: var(--color-success);
        }

        .status-value.status-starting {
          color: var(--color-warning);
        }

        .status-value.status-error {
          color: var(--color-error);
        }

        .status-value.error {
          color: var(--color-error);
        }

        .settings-actions {
          display: flex;
          gap: 12px;
          margin-top: 16px;
        }
      `}</style>
    </div>
  );
}
