import { useEffect, useState } from "react";
import { AlertTriangle, ArrowLeft, Copy, ExternalLink } from "lucide-react";
import { getConnectorProfile, type ConnectorProfile } from "../../shared/connector-profiles";
import { SalesforceTaskActions } from "./SalesforceTaskActions";
import { ConnectorBrandIcon } from "./ConnectorBrandIcon";
import { invokeMcpApi } from "../host/browser-mcp-bridge";
import { MCPLaunchPlanReview } from "./MCPLaunchPlanReview";
import type { MCPLaunchPlanPreview } from "./MCPLaunchPlanReview";
import { ModalDialog } from "./ModalDialog";
import type { ConnectorProvider } from "./ConnectorSetupModal";
import type { ConnectorEnvField } from "./ConnectorEnvModal";
import { useTranslation } from "../i18n/useTranslation";
import { translate } from "../i18n/catalog";
import { getLanguage } from "../i18n";

type MCPConnectionStatus = "disconnected" | "connecting" | "connected" | "reconnecting" | "error";

type MCPServerConfig = {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  disabledTools?: string[];
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  version?: string;
  author?: string;
  homepage?: string;
  repository?: string;
};

type MCPServerStatus = {
  id: string;
  name: string;
  status: MCPConnectionStatus;
  error?: string;
  tools: Array<{ name: string }>;
  /** Admin policy blocks this connector; `error` carries the reason. */
  blockedByPolicy?: boolean;
};

interface ConnectorDefinition {
  key: string;
  name: string;
  registryId: string;
  description: string;
  supportsOAuth: boolean;
  provider?: ConnectorProvider;
  envFields?: ConnectorEnvField[];
}

function getStatusColor(status: MCPConnectionStatus): string {
  switch (status) {
    case "connected":
      return "var(--color-success)";
    case "connecting":
    case "reconnecting":
      return "var(--color-warning)";
    case "error":
      return "var(--color-error)";
    default:
      return "var(--color-text-tertiary)";
  }
}

function getStatusText(
  status: MCPConnectionStatus,
  copy: {
    connected: string;
    connecting: string;
    reconnecting: string;
    error: string;
    disconnected: string;
  },
): string {
  switch (status) {
    case "connected":
      return copy.connected;
    case "connecting":
      return copy.connecting;
    case "reconnecting":
      return copy.reconnecting;
    case "error":
      return copy.error;
    default:
      return copy.disconnected;
  }
}

type MCPRegistryEntry = {
  id: string;
  name: string;
  description: string;
  version: string;
  author: string;
  homepage?: string;
  repository?: string;
  license?: string;
  tools: Array<{ name: string; description?: string }>;
  tags: string[];
  category?: string;
  verified?: boolean;
  featured?: boolean;
};

type MCPUpdateInfo = {
  serverId: string;
  currentVersion: string;
  latestVersion: string;
  registryEntry: MCPRegistryEntry;
};

export interface ConnectorProfileViewProps {
  connector: ConnectorDefinition;
  config: MCPServerConfig | undefined;
  status: MCPServerStatus | undefined;
  installingId: string | null;
  connectingServer: string | null;
  connectionErrors: Record<string, string>;
  onClose: () => void;
  onInstall: (c: ConnectorDefinition, orgLabel?: string) => void;
  onStartTask?: (title: string, prompt: string) => void;
  onConnect: (id: string) => void;
  onDisconnect: (id: string) => void;
  onOpenSetup: (
    p: ConnectorProvider,
    id: string,
    name: string,
    env?: Record<string, string>,
  ) => void;
  onOpenEnvModal: (
    id: string,
    name: string,
    env: Record<string, string> | undefined,
    fields: ConnectorEnvField[],
  ) => void;
  onUpdate?: (serverId: string) => void | Promise<void>;
}

export function ConnectorProfileView({
  connector,
  config,
  status,
  installingId,
  connectingServer,
  connectionErrors,
  onClose,
  onInstall,
  onStartTask,
  onConnect,
  onDisconnect,
  onOpenSetup,
  onOpenEnvModal,
  onUpdate,
}: ConnectorProfileViewProps) {
  const { language, t } = useTranslation();
  const emit = (key: string) => (translate as (l: string, k: string) => string)(getLanguage(), key);
  const profile = getConnectorProfile(connector.registryId) as ConnectorProfile | undefined;
  const isInstalled = Boolean(config);
  const serverStatus = status?.status || "disconnected";
  const isConnected = serverStatus === "connected";
  const isConnecting = connectingServer === config?.id;
  const isBlocked = status?.blockedByPolicy === true;
  const errorMsg = config ? connectionErrors[config.id] || status?.error : undefined;

  const [registryEntry, setRegistryEntry] = useState<MCPRegistryEntry | null>(null);
  const [updateInfo, setUpdateInfo] = useState<MCPUpdateInfo | null>(null);
  const [updating, setUpdating] = useState(false);
  const [pendingUpdate, setPendingUpdate] = useState<MCPLaunchPlanPreview | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const registry = await invokeMcpApi<{ servers: MCPRegistryEntry[] }>("fetchMCPRegistry");
        const entry = registry?.servers?.find((s: { id: string }) => s.id === connector.registryId);
        if (!cancelled && entry) setRegistryEntry(entry);
      } catch {
        // ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [connector.registryId]);

  useEffect(() => {
    if (!config?.id) return;
    let cancelled = false;
    (async () => {
      try {
        const updates = await invokeMcpApi<MCPUpdateInfo[]>("checkMCPUpdates");
        const info = updates?.find((u: MCPUpdateInfo) => u.serverId === config.id);
        if (!cancelled && info) setUpdateInfo(info);
      } catch {
        // ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [config?.id]);

  const tools = status?.tools ?? registryEntry?.tools ?? [];
  const toolNames = tools.map((t) => (typeof t === "string" ? t : t.name));
  const author = config?.author ?? registryEntry?.author ?? "";
  const homepage = config?.homepage ?? registryEntry?.homepage;
  const version = config?.version ?? registryEntry?.version ?? "";
  const connectorUrl = config?.url;

  const tagline = profile?.tagline ?? connector.description;
  const longDescription = profile?.longDescription ?? connector.description;
  const keyFeatures = profile?.keyFeatures ?? [];
  const examples = profile?.examples ?? [];
  const needsSalesforceSetup =
    connector.key === "salesforce" &&
    config &&
    !isConnected &&
    (!config.enabled ||
      !(config.env?.SALESFORCE_ACCESS_TOKEN || config.env?.SALESFORCE_REFRESH_TOKEN));
  const handleConnectClick = async () => {
    if (needsSalesforceSetup) {
      onOpenSetup("salesforce", config.id, config.name, config.env);
      return;
    }
    if (!isInstalled) {
      onInstall(connector);
      return;
    }
    if (isConnected) {
      onDisconnect(config!.id);
      return;
    }
    onConnect(config!.id);
  };

  const getConnectButtonLabel = () => {
    if (needsSalesforceSetup) return "Salesforce setup";
    if (!isInstalled) {
      return installingId === connector.registryId
        ? t("settings.connectors.components.profile.installing")
        : t("settings.connectors.components.profile.installAndConnect");
    }
    if (isConnected) {
      return isConnecting
        ? t("settings.connectors.components.profile.disconnecting")
        : t("settings.connectors.components.profile.disconnect");
    }
    return isConnecting
      ? t("settings.connectors.components.profile.connecting")
      : t("settings.connectors.components.profile.connect");
  };

  const handleUpdate = async () => {
    if (!config?.id || updating) return;
    try {
      setUpdating(true);
      if (window.coworkBrowserHost === true) {
        const preview = await invokeMcpApi<MCPLaunchPlanPreview>(
          "previewMCPServerUpdate",
          config.id,
        );
        setPendingUpdate(preview);
        return;
      }
      await invokeMcpApi("updateMCPServerFromRegistry", config.id);
      setUpdateInfo(null);
      onUpdate?.(config.id);
    } catch (error) {
      alert(
        error instanceof Error
          ? error.message
          : emit("settings.connectors.components.profile.updateFailed"),
      );
    } finally {
      setUpdating(false);
    }
  };

  const confirmUpdate = async () => {
    if (!config?.id || !pendingUpdate) return;
    try {
      setUpdating(true);
      await invokeMcpApi("updateMCPServerFromRegistry", config.id, pendingUpdate.approvalToken);
      setPendingUpdate(null);
      setUpdateInfo(null);
      await onUpdate?.(config.id);
    } catch (error) {
      setPendingUpdate(null);
      alert(
        error instanceof Error
          ? error.message
          : emit("settings.connectors.components.profile.updateFailed"),
      );
    } finally {
      setUpdating(false);
    }
  };

  const handleCopyUrl = () => {
    if (connectorUrl) navigator.clipboard.writeText(connectorUrl);
  };

  return (
    <div className="mcp-modal-overlay" onClick={onClose} lang={language}>
      <ModalDialog
        onClose={onClose}
        aria-label={connector.name}
        className="cm-profile-modal"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top nav: Back + Close */}
        <div className="cm-profile-nav">
          <button
            type="button"
            className="cm-profile-back"
            onClick={onClose}
            aria-label={t("settings.connectors.components.profile.back")}
          >
            <ArrowLeft size={18} strokeWidth={2} />
            <span>{t("settings.connectors.components.profile.back")}</span>
          </button>
          <button
            type="button"
            className="mcp-modal-close"
            onClick={onClose}
            aria-label={t("settings.connectors.components.profile.close")}
          >
            ×
          </button>
        </div>

        {/* Header: Icon, Title, Tagline, Connect */}
        <div className="cm-profile-header">
          <ConnectorBrandIcon
            connectorKey={connector.key}
            name={connector.name}
            className="cm-profile-icon"
          />
          <div className="cm-profile-header-content">
            <h1 className="cm-profile-title">{connector.name}</h1>
            <p className="cm-profile-tagline">{tagline}</p>
          </div>
          <div className="cm-profile-header-actions">
            {updateInfo && (
              <button
                type="button"
                className="cm-profile-update-btn"
                onClick={handleUpdate}
                disabled={updating}
              >
                {updating
                  ? t("settings.connectors.components.profile.updating")
                  : t("settings.connectors.components.profile.update")}
              </button>
            )}
            <button
              type="button"
              className={`cm-profile-connect-btn ${isConnected ? "connected" : ""}`}
              onClick={handleConnectClick}
              disabled={
                (isInstalled && isConnecting) ||
                (isInstalled && isBlocked && !isConnected) ||
                (!isInstalled && installingId === connector.registryId)
              }
            >
              {getConnectButtonLabel()}
            </button>
            {isInstalled &&
              !needsSalesforceSetup &&
              (!isConnected || connector.key === "salesforce") &&
              connector.supportsOAuth &&
              connector.provider && (
                <button
                  type="button"
                  className="button-secondary button-small"
                  onClick={() =>
                    onOpenSetup(connector.provider!, config!.id, config!.name, config!.env)
                  }
                >
                  {connector.key === "salesforce"
                    ? "Salesforce setup"
                    : t("settings.connectors.components.profile.oauthSetup")}
                </button>
              )}
            {isInstalled &&
              !isConnected &&
              connector.envFields &&
              connector.envFields.length > 0 && (
                <button
                  type="button"
                  className="button-secondary button-small"
                  onClick={() =>
                    onOpenEnvModal(config!.id, config!.name, config!.env, connector.envFields!)
                  }
                >
                  {t("settings.connectors.components.profile.configure")}
                </button>
              )}
          </div>
        </div>

        {errorMsg && (
          <div className="mcp-server-error cm-profile-error">
            <span className="mcp-error-icon">
              <AlertTriangle size={14} strokeWidth={2} />
            </span>
            {errorMsg}
          </div>
        )}

        <div className="cm-profile-body">
          {connector.key === "salesforce" && config && !isBlocked && (
            <SalesforceTaskActions
              key={config.id}
              config={config}
              tools={
                isConnected && config.enabled
                  ? (status?.tools ?? []).filter(
                      (tool) => !config.disabledTools?.includes(tool.name),
                    )
                  : []
              }
              onStart={onStartTask}
              busy={installingId === connector.registryId}
              onAdd={window.coworkBrowserHost ? undefined : (label) => onInstall(connector, label)}
            />
          )}
          {examples.length > 0 &&
            !(connector.key === "salesforce" && isConnected && onStartTask) && (
              <div className="cm-profile-examples">
                <h3 className="cm-profile-section-label">
                  {t("settings.connectors.components.profile.examples")}
                </h3>
                <div className="cm-profile-examples-grid">
                  {examples.map((ex, i) => (
                    <div key={i} className="cm-example-card">
                      <div className="cm-example-prompt">{ex.prompt}</div>
                      <div className="cm-example-result">
                        {ex.resultImageUrl ? (
                          <img
                            src={ex.resultImageUrl}
                            alt={
                              ex.resultLabel ??
                              t("settings.connectors.components.profile.exampleOutput")
                            }
                          />
                        ) : (
                          <div className="cm-example-placeholder">
                            {ex.resultLabel ??
                              t("settings.connectors.components.profile.exampleOutput")}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

          {/* Description */}
          <div className="cm-profile-description">
            <p>{longDescription}</p>
          </div>

          {/* Key features */}
          {keyFeatures.length > 0 && (
            <div className="cm-profile-features">
              <h3 className="cm-profile-section-label">
                {t("settings.connectors.components.profile.keyFeatures")}
              </h3>
              <ul className="cm-profile-features-list">
                {keyFeatures.map((f, i) => (
                  <li key={i}>
                    <strong>{f.title}</strong> — {f.description}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Developed by & Trust warning (for MCP connectors) */}
          {(author || registryEntry || toolNames.length > 0) && (
            <div className="cm-profile-developed-by">
              {author && (
                <p className="cm-profile-developed-by-text">
                  <span className="cm-profile-developed-by-label">
                    {t("settings.connectors.components.profile.developedBy")}
                  </span>{" "}
                  {homepage ? (
                    <a
                      href={homepage}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="cm-profile-author-link"
                    >
                      {author}
                      <ExternalLink size={12} strokeWidth={2} />
                    </a>
                  ) : (
                    author
                  )}
                </p>
              )}
              <p className="cm-profile-trust-warning">
                {t("settings.connectors.components.profile.trustWarning")}
              </p>
            </div>
          )}

          {/* Tools */}
          {toolNames.length > 0 && (
            <div className="cm-profile-tools">
              <h3 className="cm-profile-section-label">
                {t("settings.connectors.components.profile.tools")}{" "}
                <span className="cm-profile-tools-badge">{toolNames.length}</span>
              </h3>
              <div className="cm-profile-tools-pills">
                {toolNames.map((name) => (
                  <span key={name} className="cm-profile-tool-pill">
                    {name}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Details */}
          {(version || author || homepage || connectorUrl) && (
            <div className="cm-profile-details">
              <h3 className="cm-profile-section-label">
                {t("settings.connectors.components.profile.details")}
              </h3>
              <div className="cm-profile-details-grid">
                <div className="cm-profile-details-col">
                  {version && (
                    <div className="cm-profile-detail-row">
                      <span className="cm-profile-detail-label">
                        {t("settings.connectors.components.profile.version")}
                      </span>
                      <span className="cm-profile-detail-value">
                        {version}
                        {updateInfo && (
                          <span className="cm-profile-update-badge">
                            {t("settings.connectors.components.profile.updateAvailable")}
                          </span>
                        )}
                      </span>
                    </div>
                  )}
                  <div className="cm-profile-detail-row">
                    <span className="cm-profile-detail-label">
                      {t("settings.connectors.components.profile.capabilities")}
                    </span>
                    <span className="cm-profile-detail-value">
                      {t("settings.connectors.components.profile.capabilityInteractive")}
                    </span>
                  </div>
                  {(homepage || registryEntry?.repository) && (
                    <div className="cm-profile-detail-row">
                      <span className="cm-profile-detail-label">
                        {t("settings.connectors.components.profile.moreInfo")}
                      </span>
                      <span className="cm-profile-detail-links">
                        {homepage && (
                          <a
                            href={homepage}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="cm-profile-detail-link"
                          >
                            {t("settings.connectors.components.profile.documentation")}
                            <ExternalLink size={12} strokeWidth={2} />
                          </a>
                        )}
                        {registryEntry?.repository && (
                          <a
                            href={registryEntry.repository}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="cm-profile-detail-link"
                          >
                            {t("settings.connectors.components.profile.support")}
                            <ExternalLink size={12} strokeWidth={2} />
                          </a>
                        )}
                      </span>
                    </div>
                  )}
                </div>
                <div className="cm-profile-details-col">
                  {author && (
                    <div className="cm-profile-detail-row">
                      <span className="cm-profile-detail-label">
                        {t("settings.connectors.components.profile.author")}
                      </span>
                      <span className="cm-profile-detail-value">
                        {homepage ? (
                          <a
                            href={homepage}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="cm-profile-detail-link"
                          >
                            {author}
                            <ExternalLink size={12} strokeWidth={2} />
                          </a>
                        ) : (
                          author
                        )}
                      </span>
                    </div>
                  )}
                  {connectorUrl && (
                    <div className="cm-profile-detail-row">
                      <span className="cm-profile-detail-label">
                        {t("settings.connectors.components.profile.connectorUrl")}
                      </span>
                      <span className="cm-profile-detail-value cm-profile-detail-url">
                        <code>{connectorUrl}</code>
                        <button
                          type="button"
                          className="cm-profile-copy-btn"
                          onClick={handleCopyUrl}
                          aria-label={t("settings.connectors.components.profile.copyUrl")}
                        >
                          <Copy size={14} strokeWidth={2} />
                        </button>
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Connection status & tools (compact) */}
        {isInstalled && (
          <div className="cm-profile-footer">
            <span
              className="cm-profile-status"
              style={{ color: getStatusColor(isBlocked ? "error" : serverStatus) }}
            >
              <span
                className="mcp-status-dot"
                style={{ backgroundColor: getStatusColor(isBlocked ? "error" : serverStatus) }}
              />
              {isBlocked
                ? t("settings.connectors.blockedByAdministrator")
                : getStatusText(serverStatus, {
                    connected: t("settings.connectors.connected"),
                    connecting: t("settings.connectors.statusConnecting"),
                    reconnecting: t("settings.connectors.statusReconnecting"),
                    error: t("settings.connectors.statusError"),
                    disconnected: t("settings.connectors.disconnected"),
                  })}
            </span>
            {isConnected && status?.tools && status.tools.length > 0 && (
              <span className="cm-profile-tools-count">
                {status.tools.length === 1
                  ? t("settings.connectors.components.profile.toolsAvailableOne", {
                      count: status.tools.length,
                    })
                  : t("settings.connectors.components.profile.toolsAvailableMany", {
                      count: status.tools.length,
                    })}
              </span>
            )}
          </div>
        )}
      </ModalDialog>
      {pendingUpdate && (
        <MCPLaunchPlanReview
          plan={pendingUpdate.plan}
          expiresAt={pendingUpdate.expiresAt}
          action="update"
          busy={updating}
          onApprove={confirmUpdate}
          onCancel={() => setPendingUpdate(null)}
        />
      )}
    </div>
  );
}
