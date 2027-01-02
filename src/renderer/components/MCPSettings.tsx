import { ModalDialog } from "./ModalDialog";
import { useState, useEffect, useRef } from "react";
import { AlertTriangle } from "lucide-react";
import { MCPRegistryBrowser } from "./MCPRegistryBrowser";
import { MCPLaunchPlanReview } from "./MCPLaunchPlanReview";
import type { MCPLaunchPlanPreview } from "./MCPLaunchPlanReview";
import { ConnectorSetupModal, ConnectorProvider } from "./ConnectorSetupModal";
import { useAgentContext } from "../hooks/useAgentContext";
import { invokeMcpApi } from "../host/browser-mcp-bridge";
import { formatCommandArgs, parseCommandArgs } from "../utils/command-args";
import { formatCount } from "../utils/plural";
import type { AddToolsSelection } from "./AddToolsPanel";
import type { RemoteOAuthAuthorizeResult } from "../../shared/types";
import {
  EMPTY_REMOTE_OAUTH_FORM,
  mcpErrorMessage,
  remoteOAuthFormFromServer,
  remoteOAuthFormReady,
  remoteOAuthRequest,
  type RemoteOAuthForm,
  type StoredRemoteSecrets,
} from "./mcp-remote-oauth-form";
import { McpApiKeyField, mcpApiKeyUpdate } from "./McpApiKeyField";
import { WorkdayAgentSetupModal } from "./WorkdayAgentSetupModal";
import type { WorkdayAdminDisplay } from "./workday-agent-setup-model";
import { McpServerToolsList, nextDisabledTools } from "./McpServerTools/McpServerToolsList";
import { ConnectorRulesField } from "./McpServerTools/ConnectorRulesField";
import { ConnectorScreensToggle } from "./McpServerTools/ConnectorScreensToggle";

// Types (matching preload types)
type MCPTransportType = "stdio" | "sse" | "websocket" | "streamable-http";
type MCPConnectionStatus = "disconnected" | "connecting" | "connected" | "reconnecting" | "error";
type MCPToolApprovalMode = "auto" | "prompt" | "writes" | "approve";

interface MCPServerConfig {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  transport: MCPTransportType;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  url?: string;
  headers?: Record<string, string>;
  registryId?: string;
  auth?: {
    type: "none" | "bearer" | "api-key" | "basic";
    token?: string;
    apiKey?: string;
    username?: string;
    password?: string;
    headerName?: string;
    refreshToken?: string;
    clientId?: string;
    clientSecret?: string;
    privateKey?: string;
    tokenUrl?: string;
    expiresAt?: number;
    oauth?: {
      grant: "authorization_code" | "jwt_bearer";
      authorizationUrl?: string;
      redirectUri?: string;
      scopes?: string[];
      jwt?: { subject?: string };
      preset?: { kind: "workday"; region?: string; tenant?: string };
      dynamicClientRegistration?: boolean;
    };
  };
  /** Workday preset servers: the admin client for agent setup (secret masked). */
  workdayAdmin?: WorkdayAdminDisplay;
  connectionTimeout?: number;
  requestTimeout?: number;
  defaultToolsApprovalMode?: MCPToolApprovalMode;
  toolApprovals?: Record<string, MCPToolApprovalMode>;
  reviewedReadOnlyTools?: string[];
  readReviewVersion?: string;
  /** Tools the person turned off (server tool names). */
  disabledTools?: string[];
  /** The person's own rules for this connector. */
  rules?: string;
  /** False when the person turned its interactive screens off. */
  showScreens?: boolean;
}

interface MCPTool {
  name: string;
  description?: string;
  inputSchema: {
    type: "object";
    properties?: Record<string, Any>;
    required?: string[];
  };
  _meta?: Record<string, unknown>;
}

interface MCPServerStatus {
  id: string;
  name: string;
  status: MCPConnectionStatus;
  error?: string;
  tools: MCPTool[];
  lastPing?: number;
  /** Admin policy blocks this connector; `error` carries the reason. */
  blockedByPolicy?: boolean;
}

type ServerToolsDialog = { server: Pick<MCPServerStatus, "id" | "name"> } & (
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; tools: MCPTool[] }
);

interface MCPSettingsData {
  servers: MCPServerConfig[];
  storageStatus?:
    | "success"
    | "not_found"
    | "decryption_failed"
    | "checksum_mismatch"
    | "os_encryption_unavailable";
  autoConnect: boolean;
  toolNamePrefix: string;
  maxReconnectAttempts: number;
  reconnectDelayMs: number;
  registryEnabled: boolean;
  registryUrl?: string;
  hostEnabled?: boolean;
  hostPort?: number;
}

interface MCPUpdateInfo {
  serverId: string;
  currentVersion: string;
  latestVersion: string;
}

type SecureMcpTunnelTargetType = "cowork-host" | "http";
type SecureMcpTunnelState = "stopped" | "connecting" | "connected" | "reconnecting" | "error";

interface SecureMcpTunnelPolicy {
  allowedTools: string[];
  readOnly: boolean;
  maxRequestBytes: number;
  maxResponseBytes: number;
  requestTimeoutMs: number;
}

interface SecureMcpTunnelConfig {
  id: string;
  name: string;
  enabled: boolean;
  relayUrl: string;
  targetType: SecureMcpTunnelTargetType;
  targetUrl?: string;
  coworkHostPort?: number;
  policy: SecureMcpTunnelPolicy;
  hasClientToken: boolean;
  hasCallerToken: boolean;
  lastConnectedAt?: number;
  lastError?: string;
}

interface SecureMcpTunnelStatus {
  tunnelId: string;
  name: string;
  state: SecureMcpTunnelState;
  relayUrl: string;
  targetUrl: string;
  connectedAt?: number;
  lastConnectedAt?: number;
  lastError?: string;
  reconnectAttempts: number;
  lastRequestAt?: number;
}

interface SecureMcpTunnelAuditEvent {
  id: string;
  tunnelId: string;
  timestamp: number;
  caller?: string;
  method: string;
  toolName?: string;
  approved: boolean;
  status: "success" | "blocked" | "error";
  durationMs?: number;
  error?: string;
}

export function MCPSettings({
  initialSelection,
}: {
  initialSelection?: AddToolsSelection;
} = {}) {
  const isBrowserHost = window.coworkBrowserHost === true;
  const [settings, setSettings] = useState<MCPSettingsData | null>(null);
  const [serverStatuses, setServerStatuses] = useState<MCPServerStatus[]>([]);
  const [secureTunnels, setSecureTunnels] = useState<SecureMcpTunnelConfig[]>([]);
  const [secureTunnelStatuses, setSecureTunnelStatuses] = useState<SecureMcpTunnelStatus[]>([]);
  const [secureTunnelAudit, setSecureTunnelAudit] = useState<SecureMcpTunnelAuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [activeView, setActiveView] = useState<"servers" | "registry" | "tunnels" | "settings">(
    "servers",
  );

  // Add server form state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newServerName, setNewServerName] = useState("");
  const [newServerCommand, setNewServerCommand] = useState("");
  const [newServerArgs, setNewServerArgs] = useState("");
  const [newServerEnv, setNewServerEnv] = useState("");
  // Remote servers that sign in with OAuth 2.1 (Workday Agent-Ready Tools or any compliant server)
  const [addMode, setAddMode] = useState<"local" | "remote">("local");
  const [remote, setRemote] = useState<RemoteOAuthForm>(EMPTY_REMOTE_OAUTH_FORM);
  // Set while the form edits a saved Remote (OAuth) server instead of adding one.
  const [editingRemoteId, setEditingRemoteId] = useState<string | null>(null);
  const addFormRef = useRef<HTMLDivElement>(null);
  const [storedRemoteSecrets, setStoredRemoteSecrets] = useState<StoredRemoteSecrets>({
    clientSecret: false,
    privateKey: false,
  });
  const [authorizingServers, setAuthorizingServers] = useState<ReadonlySet<string>>(new Set());
  // Workday preset server whose agent setup panel is open.
  const [agentSetupFor, setAgentSetupFor] = useState<string | null>(null);
  const updateRemote = (patch: Partial<RemoteOAuthForm>) =>
    setRemote((prev) => ({ ...prev, ...patch }));
  const [showAddTunnelForm, setShowAddTunnelForm] = useState(false);
  const [newTunnelName, setNewTunnelName] = useState("CoWork OS tools");
  const [newTunnelRelayUrl, setNewTunnelRelayUrl] = useState("http://127.0.0.1:8787");
  const [newTunnelTargetType, setNewTunnelTargetType] =
    useState<SecureMcpTunnelTargetType>("cowork-host");
  const [newTunnelTargetUrl, setNewTunnelTargetUrl] = useState("http://127.0.0.1:3333/mcp");
  const [newTunnelClientToken, setNewTunnelClientToken] = useState("");
  const [newTunnelCallerToken, setNewTunnelCallerToken] = useState("");
  const [newTunnelAllowedTools, setNewTunnelAllowedTools] = useState("");
  const [newTunnelReadOnly, setNewTunnelReadOnly] = useState(false);

  // Tools modal state
  const [toolsDialog, setToolsDialog] = useState<ServerToolsDialog | null>(null);

  // Test result
  const [testingServer, setTestingServer] = useState<string | null>(null);
  const agentContext = useAgentContext();
  const [testResult, setTestResult] = useState<{
    serverId: string;
    success: boolean;
    error?: string;
    tools?: number;
  } | null>(null);

  // Connecting/disconnecting state
  const [connectingServer, setConnectingServer] = useState<string | null>(null);

  // Connection error state (shows errors inline instead of alerts)
  const [connectionErrors, setConnectionErrors] = useState<Record<string, string>>({});
  const focusedSelection = useRef<string | null>(null);

  // Update state
  const [availableUpdates, setAvailableUpdates] = useState<MCPUpdateInfo[]>([]);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updatingServer, setUpdatingServer] = useState<string | null>(null);
  const [pendingUpdate, setPendingUpdate] = useState<{
    serverId: string;
    preview: MCPLaunchPlanPreview;
  } | null>(null);

  // Connector setup modal state
  const [connectorSetup, setConnectorSetup] = useState<{
    provider: ConnectorProvider;
    serverId: string;
    serverName: string;
    env?: Record<string, string>;
  } | null>(null);

  const mcpSettingsUnreadable =
    settings?.storageStatus !== undefined &&
    settings.storageStatus !== "success" &&
    settings.storageStatus !== "not_found";

  // Edit server modal state
  const [editingServer, setEditingServer] = useState<string | null>(null);
  const [editServerArgs, setEditServerArgs] = useState("");
  const [editServerEnv, setEditServerEnv] = useState("");
  const [editApiKey, setEditApiKey] = useState("");
  const [editApprovalMode, setEditApprovalMode] = useState<MCPToolApprovalMode>("auto");
  const [editReviewedReadOnlyTools, setEditReviewedReadOnlyTools] = useState("");
  const [readReviewBaseline, setReadReviewBaseline] = useState({
    text: "",
    version: undefined as string | undefined,
  });
  const [editServerPaths, setEditServerPaths] = useState<string[]>([]);

  useEffect(() => {
    loadData();

    // Subscribe to status changes
    const unsubscribe = window.electronAPI.onMCPStatusChange((statuses) => {
      setServerStatuses(statuses);
    });
    const unsubscribeTunnels = isBrowserHost
      ? () => undefined
      : window.electronAPI.onSecureMcpTunnelStatusChange((statuses) => {
          setSecureTunnelStatuses(statuses);
        });

    return () => {
      unsubscribe();
      unsubscribeTunnels();
    };
  }, [isBrowserHost]);

  const loadData = async () => {
    try {
      setLoading(true);
      const [loadedSettings, statuses] = await Promise.all([
        invokeMcpApi<MCPSettingsData>("getMCPSettings"),
        invokeMcpApi<MCPServerStatus[]>("getMCPStatus"),
      ]);
      setSettings(loadedSettings);
      setServerStatuses(statuses);
      if (!isBrowserHost) {
        const [tunnelSettings, tunnelStatuses, tunnelAudit] = await Promise.all([
          window.electronAPI.getSecureMcpTunnelSettings(),
          window.electronAPI.getSecureMcpTunnelStatus(),
          window.electronAPI.getSecureMcpTunnelAudit(),
        ]);
        setSecureTunnels(tunnelSettings.tunnels || []);
        setSecureTunnelStatuses(tunnelStatuses || []);
        setSecureTunnelAudit(tunnelAudit || []);
      }
    } catch (error) {
      console.error("Failed to load MCP settings:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!initialSelection || focusedSelection.current === initialSelection.id) return;
    if (initialSelection.source === "MCP registry") {
      setActiveView("registry");
      focusedSelection.current = initialSelection.id;
      return;
    }
    setActiveView("servers");
    const serverId = initialSelection.targetId;
    if (!serverId || !serverStatuses.some((server) => server.id === serverId)) return;
    focusedSelection.current = initialSelection.id;
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(`[data-mcp-server-id="${CSS.escape(serverId)}"]`)
        ?.scrollIntoView({ block: "center" });
    });
  }, [initialSelection, serverStatuses]);

  const handleAddServer = async () => {
    if (!newServerName || !newServerCommand) return;

    try {
      setSaving(true);
      const args = parseCommandArgs(newServerArgs);
      const env: Record<string, string> = {};

      if (newServerEnv) {
        newServerEnv.split("\n").forEach((line) => {
          const [key, ...valueParts] = line.split("=");
          if (key && valueParts.length > 0) {
            env[key.trim()] = valueParts.join("=").trim();
          }
        });
      }

      await invokeMcpApi("addMCPServer", {
        name: newServerName,
        transport: "stdio" as MCPTransportType,
        command: newServerCommand,
        args: args.length > 0 ? args : undefined,
        env: Object.keys(env).length > 0 ? env : undefined,
        enabled: true,
      });

      // Reset form
      setNewServerName("");
      setNewServerCommand("");
      setNewServerArgs("");
      setNewServerEnv("");
      setShowAddForm(false);

      // Reload data
      await loadData();
    } catch (error: Any) {
      console.error("Failed to add server:", error);
      alert(`Failed to add server: ${error.message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleAddTunnel = async () => {
    if (!newTunnelName || !newTunnelRelayUrl) return;
    try {
      setSaving(true);
      const allowedTools = newTunnelAllowedTools
        .split("\n")
        .map((tool) => tool.trim())
        .filter(Boolean);
      await window.electronAPI.createSecureMcpTunnel({
        name: newTunnelName,
        relayUrl: newTunnelRelayUrl,
        targetType: newTunnelTargetType,
        targetUrl: newTunnelTargetType === "http" ? newTunnelTargetUrl : undefined,
        coworkHostPort: 3333,
        clientToken: newTunnelClientToken || undefined,
        callerToken: newTunnelCallerToken || undefined,
        enabled: false,
        policy: {
          allowedTools,
          readOnly: newTunnelReadOnly,
        },
      });
      setShowAddTunnelForm(false);
      setNewTunnelClientToken("");
      setNewTunnelCallerToken("");
      await loadData();
    } catch (error: Any) {
      alert(`Failed to add tunnel: ${error.message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleStartTunnel = async (tunnelId: string) => {
    try {
      setSaving(true);
      await window.electronAPI.startSecureMcpTunnel(tunnelId);
      await loadData();
    } catch (error: Any) {
      alert(`Failed to start tunnel: ${error.message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleStopTunnel = async (tunnelId: string) => {
    try {
      setSaving(true);
      await window.electronAPI.stopSecureMcpTunnel(tunnelId);
      await loadData();
    } catch (error: Any) {
      alert(`Failed to stop tunnel: ${error.message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveTunnel = async (tunnelId: string) => {
    if (!confirm("Remove this secure MCP tunnel?")) return;
    try {
      await window.electronAPI.deleteSecureMcpTunnel(tunnelId);
      await loadData();
    } catch (error: Any) {
      alert(`Failed to remove tunnel: ${error.message}`);
    }
  };

  const handleRemoveServer = async (serverId: string) => {
    if (!confirm("Are you sure you want to remove this server?")) return;

    try {
      await invokeMcpApi("removeMCPServer", serverId);
      await loadData();
    } catch (error: Any) {
      console.error("Failed to remove server:", error);
      alert(`Failed to remove server: ${error.message}`);
    }
  };

  const handleAuthorizeServer = async (serverId: string) => {
    try {
      setAuthorizingServers((prev) => new Set(prev).add(serverId));
      setConnectionErrors((prev) => {
        const { [serverId]: _, ...rest } = prev;
        return rest;
      });
      // A cancelled sign-in, or one replaced by a newer sign-in, ends quietly.
      await invokeMcpApi<RemoteOAuthAuthorizeResult>("authorizeMCPServer", serverId);
      await loadData();
    } catch (error: Any) {
      setConnectionErrors((prev) => ({
        ...prev,
        [serverId]: mcpErrorMessage(error, "Sign-in failed"),
      }));
    } finally {
      setAuthorizingServers((prev) => {
        const next = new Set(prev);
        next.delete(serverId);
        return next;
      });
    }
  };

  const handleCancelSignIn = async (serverId: string) => {
    try {
      await invokeMcpApi("cancelMCPOAuth", serverId);
    } catch (error: Any) {
      console.error("Failed to cancel sign-in:", error);
    }
  };

  const resetRemoteForm = () => {
    setRemote(EMPTY_REMOTE_OAUTH_FORM);
    setEditingRemoteId(null);
    setStoredRemoteSecrets({ clientSecret: false, privateKey: false });
  };

  const handleToggleAddForm = () => {
    if (showAddForm) {
      setShowAddForm(false);
      resetRemoteForm();
      return;
    }
    resetRemoteForm();
    setShowAddForm(true);
  };

  const handleOpenEditRemote = (serverId: string) => {
    const config = settings?.servers.find((server) => server.id === serverId);
    if (!config?.auth?.oauth) return;
    const { form, stored } = remoteOAuthFormFromServer(config);
    setRemote(form);
    setStoredRemoteSecrets(stored);
    setEditingRemoteId(serverId);
    setAddMode("remote");
    setShowAddForm(true);
    // The form sits above the server list; bring it into view.
    requestAnimationFrame(() => addFormRef.current?.scrollIntoView?.({ block: "nearest" }));
  };

  const remoteFormReady = remoteOAuthFormReady(
    remote,
    editingRemoteId ? storedRemoteSecrets : undefined,
  );

  /** Adds or saves the Remote (OAuth) server; the row then shows sign-in progress. */
  const handleSubmitRemoteServer = async (signIn: boolean) => {
    if (!remoteFormReady) return;
    const request = remoteOAuthRequest(remote);
    let serverId: string;
    try {
      setSaving(true);
      if (editingRemoteId) {
        await invokeMcpApi("updateRemoteOAuthMCPServer", {
          serverId: editingRemoteId,
          server: request,
        });
        serverId = editingRemoteId;
      } else {
        serverId = (await invokeMcpApi<{ id: string }>("addRemoteOAuthMCPServer", request)).id;
      }
    } catch (error: Any) {
      alert(`Failed to ${editingRemoteId ? "save" : "add"} server: ${error.message}`);
      return;
    } finally {
      setSaving(false);
    }
    setShowAddForm(false);
    resetRemoteForm();
    await loadData();
    if (signIn) await handleAuthorizeServer(serverId);
  };

  const handleConnectServer = async (serverId: string) => {
    try {
      setConnectingServer(serverId);
      // Clear any previous error for this server
      setConnectionErrors((prev) => {
        const { [serverId]: _, ...rest } = prev;
        return rest;
      });
      await invokeMcpApi("connectMCPServer", serverId);
      await loadData();
    } catch (error: Any) {
      console.error("Failed to connect server:", error);
      // Store error in state for inline display
      setConnectionErrors((prev) => ({
        ...prev,
        [serverId]: mcpErrorMessage(error, "Connection failed"),
      }));
    } finally {
      setConnectingServer(null);
    }
  };

  const handleDisconnectServer = async (serverId: string) => {
    try {
      setConnectingServer(serverId);
      // Clear any previous error for this server
      setConnectionErrors((prev) => {
        const { [serverId]: _, ...rest } = prev;
        return rest;
      });
      await invokeMcpApi("disconnectMCPServer", serverId);
      await loadData();
    } catch (error: Any) {
      console.error("Failed to disconnect server:", error);
      setConnectionErrors((prev) => ({
        ...prev,
        [serverId]: mcpErrorMessage(error, "Disconnect failed"),
      }));
    } finally {
      setConnectingServer(null);
    }
  };

  const handleTestServer = async (serverId: string) => {
    try {
      setTestingServer(serverId);
      setTestResult(null);
      const result = await invokeMcpApi<{ success: boolean; error?: string; tools?: number }>(
        "testMCPServer",
        serverId,
      );
      setTestResult({ serverId, ...result });
    } catch (error: Any) {
      setTestResult({ serverId, success: false, error: error.message });
    } finally {
      setTestingServer(null);
    }
  };

  const handleViewTools = async (server: Pick<MCPServerStatus, "id" | "name">) => {
    const request = { server, status: "loading" } as const;
    setToolsDialog(request);
    let result: ServerToolsDialog;
    try {
      const tools = await invokeMcpApi<MCPTool[]>("getMCPServerTools", server.id);
      result = { server, status: "ready", tools };
    } catch (error) {
      result = {
        server,
        status: "error",
        message: mcpErrorMessage(error, "Could not load tools for this server."),
      };
    }
    setToolsDialog((current) => (current === request ? result : current));
  };

  const [toolToggleBusy, setToolToggleBusy] = useState<string | null>(null);
  const [toolsNotice, setToolsNotice] = useState<string | null>(null);
  // Asking the server again needs the desktop app; the browser host has no such route.
  const canRefreshTools =
    window.coworkBrowserHost !== true &&
    typeof (window.electronAPI as unknown as Record<string, unknown>)?.refreshMCPServerTools ===
      "function";

  const handleToggleTool = async (serverId: string, toolName: string, offered: boolean) => {
    const config = settings?.servers.find((server) => server.id === serverId);
    if (!config) return;
    const disabledTools = nextDisabledTools(config.disabledTools, toolName, offered);
    setToolToggleBusy(toolName);
    setToolsNotice(null);
    try {
      await invokeMcpApi("updateMCPServer", serverId, { disabledTools });
      setSettings((current) =>
        current
          ? {
              ...current,
              servers: current.servers.map((server) =>
                server.id === serverId ? { ...server, disabledTools } : server,
              ),
            }
          : current,
      );
    } catch (error) {
      setToolsNotice(mcpErrorMessage(error, "Could not change that tool."));
    } finally {
      setToolToggleBusy(null);
    }
  };

  const [screensBusy, setScreensBusy] = useState(false);
  const handleShowScreens = async (serverId: string, showScreens: boolean) => {
    setToolsNotice(null);
    setScreensBusy(true);
    try {
      await invokeMcpApi("updateMCPServer", serverId, { showScreens });
      setSettings((current) =>
        current
          ? {
              ...current,
              servers: current.servers.map((server) =>
                server.id === serverId ? { ...server, showScreens } : server,
              ),
            }
          : current,
      );
    } catch (error) {
      setToolsNotice(mcpErrorMessage(error, "Could not change that."));
    } finally {
      setScreensBusy(false);
    }
  };

  const handleSaveRules = async (serverId: string, rules: string) => {
    setToolsNotice(null);
    try {
      await invokeMcpApi("updateMCPServer", serverId, { rules });
      setSettings((current) =>
        current
          ? {
              ...current,
              servers: current.servers.map((server) =>
                server.id === serverId ? { ...server, rules } : server,
              ),
            }
          : current,
      );
    } catch (error) {
      setToolsNotice(mcpErrorMessage(error, "Could not save the rules."));
    }
  };

  const handleRefreshTools = async (server: Pick<MCPServerStatus, "id" | "name">) => {
    setToolsNotice(null);
    try {
      const tools = await invokeMcpApi<MCPTool[]>("refreshMCPServerTools", server.id);
      setToolsDialog({ server, status: "ready", tools });
      setToolsNotice(`Asked ${server.name} again: ${formatCount(tools.length, "tool")}.`);
    } catch (error) {
      setToolsNotice(mcpErrorMessage(error, "Could not refresh the tools."));
    }
  };

  const handleToggleEnabled = async (serverId: string, enabled: boolean) => {
    try {
      await invokeMcpApi("updateMCPServer", serverId, { enabled });
      await loadData();
    } catch (error: Any) {
      console.error("Failed to update server:", error);
    }
  };

  const isFilesystemServer = (config: MCPServerConfig | undefined): boolean => {
    if (!config) return false;
    // Check if it's the filesystem server by command or name
    const commandMatch =
      config.command?.includes("server-filesystem") ||
      config.args?.some((arg) => arg.includes("server-filesystem"));
    const nameMatch = config.name?.toLowerCase() === "filesystem";
    return commandMatch || nameMatch;
  };

  const handleOpenEditServer = (serverId: string) => {
    if (isBrowserHost) return;
    const config = settings?.servers.find((s) => s.id === serverId);
    if (!config) return;

    // For Filesystem server, extract paths from args (after -y @modelcontextprotocol/server-filesystem)
    if (isFilesystemServer(config)) {
      const paths: string[] = [];
      const args = config.args || [];
      // Find paths - they come after the package name
      let foundPackage = false;
      for (const arg of args) {
        if (arg.includes("server-filesystem")) {
          foundPackage = true;
          continue;
        }
        if (foundPackage && arg.startsWith("/")) {
          paths.push(arg);
        }
      }
      setEditServerPaths(paths);
    } else {
      setEditServerPaths([]);
    }

    // Show args as editable text, quoting any with spaces (filesystem paths are edited separately)
    if (isFilesystemServer(config)) {
      // For filesystem server, only show non-path args
      const nonPathArgs = (config.args || []).filter(
        (arg) => !arg.startsWith("/") || arg.includes("server-filesystem"),
      );
      setEditServerArgs(formatCommandArgs(nonPathArgs));
    } else {
      setEditServerArgs(formatCommandArgs(config.args));
    }

    // Convert env object to KEY=VALUE format
    const envString = config.env
      ? Object.entries(config.env)
          .map(([k, v]) => `${k}=${v}`)
          .join("\n")
      : "";
    setEditServerEnv(envString);
    setEditApiKey("");
    setEditApprovalMode(config.defaultToolsApprovalMode || "auto");
    const reviewedTools = config.reviewedReadOnlyTools?.join("\n") ?? "";
    setEditReviewedReadOnlyTools(reviewedTools);
    setReadReviewBaseline({ text: reviewedTools, version: config.readReviewVersion });

    setEditingServer(serverId);
  };

  const handleSaveEditServer = async () => {
    if (!editingServer) return;

    try {
      const config = settings?.servers.find((s) => s.id === editingServer);

      // Parse args; quotes keep an argument with spaces whole
      let args = parseCommandArgs(editServerArgs);

      // For Filesystem server, append the paths to args
      if (isFilesystemServer(config)) {
        args = [...args, ...editServerPaths];
      }

      // Parse env from KEY=VALUE format
      const env: Record<string, string> = {};
      if (editServerEnv) {
        editServerEnv.split("\n").forEach((line) => {
          const trimmed = line.trim();
          if (trimmed) {
            const idx = trimmed.indexOf("=");
            if (idx > 0) {
              const key = trimmed.substring(0, idx).trim();
              const value = trimmed.substring(idx + 1).trim();
              env[key] = value;
            }
          }
        });
      }

      await invokeMcpApi("updateMCPServer", editingServer, {
        args: args.length > 0 ? args : undefined,
        env: Object.keys(env).length > 0 ? env : undefined,
        ...mcpApiKeyUpdate(config?.auth, editApiKey),
        defaultToolsApprovalMode: editApprovalMode,
        ...(editReviewedReadOnlyTools !== readReviewBaseline.text
          ? {
              reviewedReadOnlyTools: editReviewedReadOnlyTools
                .split("\n")
                .map((tool) => tool.trim())
                .filter(Boolean),
              expectedReadReviewVersion: readReviewBaseline.version,
            }
          : {}),
      });

      setEditingServer(null);
      await loadData();
    } catch (error: Any) {
      console.error("Failed to update server:", error);
      alert(`Failed to update server: ${error.message}`);
    }
  };

  const handleAddPath = async () => {
    try {
      const result = await window.electronAPI.selectFolder();
      if (result && !editServerPaths.includes(result)) {
        setEditServerPaths([...editServerPaths, result]);
      }
    } catch (error) {
      console.error("Failed to open folder picker:", error);
    }
  };

  const handleRemovePath = (pathToRemove: string) => {
    setEditServerPaths(editServerPaths.filter((p) => p !== pathToRemove));
  };

  const handleSaveSettings = async () => {
    if (!settings) return;

    try {
      setSaving(true);
      await invokeMcpApi("saveMCPSettings", settings);
    } catch (error: Any) {
      console.error("Failed to save settings:", error);
      alert(`Failed to save settings: ${error.message}`);
    } finally {
      setSaving(false);
    }
  };

  const getConnectorProvider = (name?: string): ConnectorProvider | null => {
    if (!name) return null;
    const normalized = name.toLowerCase();
    if (normalized.includes("salesforce")) return "salesforce";
    if (normalized.includes("jira")) return "jira";
    if (normalized.includes("hubspot")) return "hubspot";
    if (normalized.includes("zendesk")) return "zendesk";
    return null;
  };

  const handleOpenConnectorSetup = (
    provider: ConnectorProvider,
    serverId: string,
    serverName: string,
    env?: Record<string, string>,
  ) => {
    setConnectorSetup({ provider, serverId, serverName, env });
  };

  const handleCheckUpdates = async () => {
    try {
      setCheckingUpdates(true);
      const updates = await invokeMcpApi<MCPUpdateInfo[]>("checkMCPUpdates");
      setAvailableUpdates(updates);
      if (updates.length === 0) {
        alert("All MCP servers are up to date!");
      }
    } catch (error: Any) {
      console.error("Failed to check for updates:", error);
      alert(`Failed to check for updates: ${error.message}`);
    } finally {
      setCheckingUpdates(false);
    }
  };

  const handleUpdateServer = async (serverId: string) => {
    try {
      setUpdatingServer(serverId);
      if (isBrowserHost) {
        const preview = await invokeMcpApi<MCPLaunchPlanPreview>(
          "previewMCPServerUpdate",
          serverId,
        );
        setPendingUpdate({ serverId, preview });
        return;
      }
      await invokeMcpApi("updateMCPServerFromRegistry", serverId);
      // Remove from available updates
      setAvailableUpdates((prev) => prev.filter((u) => u.serverId !== serverId));
      // Reload data
      await loadData();
      alert("Server updated successfully!");
    } catch (error: Any) {
      console.error("Failed to update server:", error);
      alert(`Failed to update server: ${error.message}`);
    } finally {
      setUpdatingServer(null);
    }
  };

  const confirmUpdateServer = async () => {
    if (!pendingUpdate) return;
    const { serverId, preview } = pendingUpdate;
    try {
      setUpdatingServer(serverId);
      await invokeMcpApi("updateMCPServerFromRegistry", serverId, preview.approvalToken);
      setPendingUpdate(null);
      setAvailableUpdates((prev) => prev.filter((update) => update.serverId !== serverId));
      await loadData();
      alert("Server updated successfully!");
    } catch (error: Any) {
      setPendingUpdate(null);
      alert(`Failed to update server: ${error.message}`);
    } finally {
      setUpdatingServer(null);
    }
  };

  const getUpdateInfo = (serverId: string): MCPUpdateInfo | undefined => {
    return availableUpdates.find((u) => u.serverId === serverId);
  };

  const getStatusColor = (status: MCPConnectionStatus): string => {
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
  };

  const getStatusText = (status: MCPConnectionStatus): string => {
    switch (status) {
      case "connected":
        return "Connected";
      case "connecting":
        return "Connecting...";
      case "reconnecting":
        return "Reconnecting...";
      case "error":
        return "Error";
      default:
        return "Disconnected";
    }
  };

  const getTunnelStatus = (tunnelId: string): SecureMcpTunnelStatus | undefined => {
    return secureTunnelStatuses.find((status) => status.tunnelId === tunnelId);
  };

  const getTunnelStatusColor = (state: SecureMcpTunnelState): string => {
    switch (state) {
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
  };

  if (loading) {
    return <div className="settings-loading">Loading MCP settings...</div>;
  }

  const editedServer = settings?.servers.find((server) => server.id === editingServer);

  return (
    <div className="mcp-settings">
      {/* Sub-navigation */}
      <div className="mcp-settings-nav">
        <button
          className={`mcp-nav-button ${activeView === "servers" ? "active" : ""}`}
          onClick={() => setActiveView("servers")}
        >
          Installed
        </button>
        <button
          className={`mcp-nav-button ${activeView === "registry" ? "active" : ""}`}
          onClick={() => setActiveView("registry")}
        >
          Browse Registry
        </button>
        {!isBrowserHost && (
          <button
            className={`mcp-nav-button ${activeView === "tunnels" ? "active" : ""}`}
            onClick={() => setActiveView("tunnels")}
          >
            Secure Tunnels
          </button>
        )}
        <button
          className={`mcp-nav-button ${activeView === "settings" ? "active" : ""}`}
          onClick={() => setActiveView("settings")}
        >
          Settings
        </button>
      </div>

      {mcpSettingsUnreadable && (
        <p className="settings-hint warning" role="alert">
          MCP server settings could not be read safely. Existing encrypted data is preserved; server
          changes are paused until access is restored or settings are recovered.
        </p>
      )}

      {activeView === "servers" && (
        <>
          <div className="settings-section">
            <div className="settings-section-header">
              <h3>MCP Servers</h3>
              <div className="mcp-header-actions">
                <button
                  className="button-small button-secondary"
                  onClick={handleCheckUpdates}
                  disabled={checkingUpdates}
                >
                  {checkingUpdates ? "Checking..." : "Check for Updates"}
                </button>
                {!isBrowserHost && (
                  <button
                    className="button-small button-primary"
                    onClick={handleToggleAddForm}
                    disabled={mcpSettingsUnreadable}
                  >
                    {showAddForm ? "Cancel" : "+ Add Server"}
                  </button>
                )}
              </div>
            </div>
            <p className="settings-description">
              Connect to MCP servers to extend CoWork OS with additional tools. Tools from connected
              servers will be available to the AI agent.
            </p>

            {isBrowserHost && (
              <p className="settings-hint">
                Add custom local servers and configure their credentials in the desktop app. You can
                install servers here after reviewing their registry launch plan.
              </p>
            )}

            {!isBrowserHost && showAddForm && (
              <div className="mcp-add-form" ref={addFormRef}>
                <h4>
                  {editingRemoteId ? `Edit ${remote.name || "server"}` : "Add New MCP Server"}
                </h4>
                {!editingRemoteId && (
                  <div className="mcp-add-mode" role="radiogroup" aria-label="Server type">
                    {(["local", "remote"] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        role="radio"
                        aria-checked={addMode === mode}
                        className={`button-small ${addMode === mode ? "button-primary" : "button-secondary"}`}
                        onClick={() => setAddMode(mode)}
                      >
                        {mode === "local" ? "Local command" : "Remote (OAuth)"}
                      </button>
                    ))}
                  </div>
                )}
                {addMode === "remote" ? (
                  <>
                    <div className="settings-field">
                      <label>Provider</label>
                      <select
                        className="settings-select"
                        value={remote.kind}
                        onChange={(e) =>
                          updateRemote({
                            kind: e.target.value as "workday" | "custom",
                            name: e.target.value === "workday" ? "Workday" : remote.name,
                          })
                        }
                      >
                        <option value="workday">Workday Agent-Ready Tools</option>
                        <option value="custom">Other OAuth 2.1 MCP server</option>
                      </select>
                    </div>
                    <div className="settings-field">
                      <label>Server Name</label>
                      <input
                        type="text"
                        className="settings-input"
                        value={remote.name}
                        onChange={(e) => updateRemote({ name: e.target.value })}
                      />
                    </div>
                    {remote.kind === "workday" ? (
                      <>
                        <div className="settings-field">
                          <label>Agent gateway region</label>
                          <input
                            type="text"
                            className="settings-input"
                            placeholder="us"
                            value={remote.region}
                            onChange={(e) => updateRemote({ region: e.target.value })}
                          />
                          <p className="settings-hint">
                            The subdomain of your agent gateway, e.g. us for us.agent.workday.com.
                            Workday Developer tenants use odp.
                          </p>
                        </div>
                        <div className="settings-field">
                          <label>Tenant name</label>
                          <input
                            type="text"
                            className="settings-input"
                            placeholder="e.g. acme_dev1"
                            value={remote.tenant}
                            onChange={(e) => updateRemote({ tenant: e.target.value })}
                          />
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="settings-field">
                          <label>MCP URL</label>
                          <input
                            type="url"
                            className="settings-input"
                            placeholder="https://example.com/mcp"
                            value={remote.url}
                            onChange={(e) => updateRemote({ url: e.target.value })}
                          />
                          {remote.grant === "authorization_code" && (
                            <p className="settings-hint">
                              Often this is all you need: CoWork OS finds the sign-in page itself.
                              Fill in the rest only if the provider gave you a client ID.
                            </p>
                          )}
                        </div>
                        <div className="settings-field">
                          <label>Authorization URL</label>
                          <input
                            type="url"
                            className="settings-input"
                            value={remote.authorizationUrl}
                            onChange={(e) => updateRemote({ authorizationUrl: e.target.value })}
                          />
                        </div>
                        <div className="settings-field">
                          <label>Token URL</label>
                          <input
                            type="url"
                            className="settings-input"
                            value={remote.tokenUrl}
                            onChange={(e) => updateRemote({ tokenUrl: e.target.value })}
                          />
                          <button
                            type="button"
                            className="button-small button-secondary"
                            disabled={!remote.url.trim()}
                            onClick={async () => {
                              try {
                                const found = await invokeMcpApi<{
                                  authorizationUrl?: string;
                                  tokenUrl?: string;
                                  scopes?: string[];
                                }>("discoverMCPOAuth", remote.url.trim());
                                if (!found.tokenUrl)
                                  alert("The server publishes no OAuth metadata.");
                                updateRemote({
                                  authorizationUrl:
                                    found.authorizationUrl || remote.authorizationUrl,
                                  tokenUrl: found.tokenUrl || remote.tokenUrl,
                                  scopes: found.scopes?.join(" ") || remote.scopes,
                                });
                              } catch (error: Any) {
                                alert(`Discovery failed: ${error.message}`);
                              }
                            }}
                          >
                            Discover from server
                          </button>
                        </div>
                      </>
                    )}
                    <div className="settings-field">
                      <label>Identity</label>
                      <select
                        className="settings-select"
                        value={remote.grant}
                        onChange={(e) =>
                          updateRemote({
                            grant: e.target.value as "authorization_code" | "jwt_bearer",
                          })
                        }
                      >
                        <option value="authorization_code">
                          Sign in as a person (delegate; acts with that user's permissions)
                        </option>
                        <option value="jwt_bearer">
                          Agent key (ambient; JWT bearer, runs fully headless)
                        </option>
                      </select>
                    </div>
                    <div className="settings-field">
                      <label>
                        {remote.kind === "custom" && remote.grant === "authorization_code"
                          ? "Client ID (optional)"
                          : "Client ID"}
                      </label>
                      <input
                        type="text"
                        className="settings-input"
                        value={remote.clientId}
                        onChange={(e) => updateRemote({ clientId: e.target.value })}
                      />
                    </div>
                    <div className="settings-field">
                      <label>Client secret (optional for public clients)</label>
                      <input
                        type="password"
                        className="settings-input"
                        autoComplete="off"
                        placeholder={
                          editingRemoteId && storedRemoteSecrets.clientSecret
                            ? "Saved secret"
                            : undefined
                        }
                        value={remote.clientSecret}
                        onChange={(e) => updateRemote({ clientSecret: e.target.value })}
                      />
                      {editingRemoteId && storedRemoteSecrets.clientSecret && (
                        <p className="settings-hint">Leave blank to keep the saved secret.</p>
                      )}
                    </div>
                    {remote.grant === "authorization_code" ? (
                      <div className="settings-field">
                        <label>Redirect URI</label>
                        <input
                          type="url"
                          className="settings-input"
                          placeholder={`${remote.kind === "workday" ? "https" : "http"}://127.0.0.1:18768/oauth/callback`}
                          value={remote.redirectUri}
                          onChange={(e) => updateRemote({ redirectUri: e.target.value })}
                        />
                        <p className="settings-hint">
                          Register exactly this address with the provider. Leave empty for{" "}
                          {remote.kind === "workday" ? "https" : "http"}
                          ://127.0.0.1:18768/oauth/callback. An https loopback address is supported
                          and Workday requires it; your browser then shows a certificate warning for
                          127.0.0.1 once per sign-in, which you accept to finish signing in.
                        </p>
                      </div>
                    ) : (
                      <>
                        <div className="settings-field">
                          <label>Agent user (JWT subject)</label>
                          <input
                            type="text"
                            className="settings-input"
                            value={remote.jwtSubject}
                            onChange={(e) => updateRemote({ jwtSubject: e.target.value })}
                          />
                        </div>
                        <div className="settings-field">
                          <label>Private key (PEM)</label>
                          <textarea
                            className="settings-textarea"
                            rows={4}
                            spellCheck={false}
                            value={remote.privateKey}
                            onChange={(e) => updateRemote({ privateKey: e.target.value })}
                          />
                          <p className="settings-hint">
                            {editingRemoteId && storedRemoteSecrets.privateKey
                              ? "Leave blank to keep the saved key. Stored encrypted on this device."
                              : "Stored encrypted on this device."}
                          </p>
                        </div>
                      </>
                    )}
                    <div className="settings-field">
                      <label>Scopes (space-separated, optional)</label>
                      <input
                        type="text"
                        className="settings-input"
                        value={remote.scopes}
                        onChange={(e) => updateRemote({ scopes: e.target.value })}
                      />
                    </div>
                    {editingRemoteId && (
                      <p className="settings-hint">
                        Changing the identity, endpoints or client signs this server out; sign in
                        again to use the new settings.
                      </p>
                    )}
                    <div className="mcp-form-actions">
                      {editingRemoteId ? (
                        <>
                          <button
                            className="button-secondary"
                            onClick={() => handleSubmitRemoteServer(false)}
                            disabled={!remoteFormReady || saving || mcpSettingsUnreadable}
                          >
                            {saving ? "Saving..." : "Save"}
                          </button>
                          <button
                            className="button-primary"
                            onClick={() => handleSubmitRemoteServer(true)}
                            disabled={!remoteFormReady || saving || mcpSettingsUnreadable}
                          >
                            Save and sign in
                          </button>
                          <button className="button-secondary" onClick={handleToggleAddForm}>
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          className="button-primary"
                          onClick={() => handleSubmitRemoteServer(true)}
                          disabled={!remoteFormReady || saving || mcpSettingsUnreadable}
                        >
                          {saving ? "Adding..." : "Add and sign in"}
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="settings-field">
                      <label>Server Name</label>
                      <input
                        type="text"
                        className="settings-input"
                        placeholder="e.g., Filesystem Server"
                        value={newServerName}
                        onChange={(e) => setNewServerName(e.target.value)}
                      />
                    </div>
                    <div className="settings-field">
                      <label>Command</label>
                      <input
                        type="text"
                        className="settings-input"
                        placeholder="e.g., npx -y @modelcontextprotocol/server-filesystem"
                        value={newServerCommand}
                        onChange={(e) => setNewServerCommand(e.target.value)}
                      />
                      <p className="settings-hint">The command to start the MCP server</p>
                    </div>
                    <div className="settings-field">
                      <label>Arguments</label>
                      <input
                        type="text"
                        className="settings-input"
                        placeholder={'e.g., "/Users/me/My Documents"'}
                        value={newServerArgs}
                        onChange={(e) => setNewServerArgs(e.target.value)}
                      />
                      <p className="settings-hint">
                        Separate arguments with spaces. Put one that contains spaces in quotes.
                      </p>
                    </div>
                    <div className="settings-field">
                      <label>Environment Variables (KEY=value, one per line)</label>
                      <textarea
                        className="settings-textarea"
                        placeholder="API_KEY=xxx&#10;DEBUG=true"
                        value={newServerEnv}
                        onChange={(e) => setNewServerEnv(e.target.value)}
                        rows={3}
                      />
                    </div>
                    <div className="mcp-form-actions">
                      <button
                        className="button-primary"
                        onClick={handleAddServer}
                        disabled={
                          !newServerName || !newServerCommand || saving || mcpSettingsUnreadable
                        }
                      >
                        {saving ? "Adding..." : "Add Server"}
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {serverStatuses.length === 0 && !showAddForm ? (
              <div className="mcp-empty-state">
                <p>
                  {mcpSettingsUnreadable
                    ? "Saved MCP server list is unavailable."
                    : agentContext.getUiCopy("mcpEmptyTitle")}
                </p>
                <p className="settings-hint">
                  {mcpSettingsUnreadable
                    ? "The encrypted configuration is preserved but cannot be read in this app session."
                    : agentContext.getUiCopy("mcpEmptyHint")}
                </p>
              </div>
            ) : (
              <div className="mcp-server-list">
                {serverStatuses.map((serverStatus) => {
                  const config = settings?.servers.find((s) => s.id === serverStatus.id);
                  const isConnecting = connectingServer === serverStatus.id;
                  const isTesting = testingServer === serverStatus.id;
                  const updateInfo = getUpdateInfo(serverStatus.id);
                  const isUpdating = updatingServer === serverStatus.id;
                  const connectorProvider = getConnectorProvider(serverStatus.name);

                  return (
                    <div
                      key={serverStatus.id}
                      className="mcp-server-card"
                      data-mcp-server-id={serverStatus.id}
                    >
                      <div className="mcp-server-header">
                        <div className="mcp-server-info">
                          <div className="mcp-server-name-row">
                            <span className="mcp-server-name">{serverStatus.name}</span>
                            {updateInfo && (
                              <span
                                className="mcp-update-badge"
                                title={`Update available: ${updateInfo.currentVersion} → ${updateInfo.latestVersion}`}
                              >
                                Update
                              </span>
                            )}
                            <span
                              className="mcp-server-status"
                              style={{
                                color: getStatusColor(
                                  serverStatus.blockedByPolicy ? "error" : serverStatus.status,
                                ),
                              }}
                            >
                              <span
                                className="mcp-status-dot"
                                style={{
                                  backgroundColor: getStatusColor(
                                    serverStatus.blockedByPolicy ? "error" : serverStatus.status,
                                  ),
                                }}
                              />
                              {serverStatus.blockedByPolicy
                                ? "Blocked by administrator"
                                : getStatusText(serverStatus.status)}
                            </span>
                          </div>
                          {config?.command && (
                            <span className="mcp-server-command">
                              {config.command} {config.args?.join(" ")}
                            </span>
                          )}
                          {config?.url && (
                            <span className="mcp-server-command">
                              {config.url} · {config.transport}
                            </span>
                          )}
                        </div>
                        <div className="mcp-server-toggle">
                          <label className="toggle-switch">
                            <input
                              type="checkbox"
                              checked={config?.enabled ?? false}
                              disabled={serverStatus.blockedByPolicy === true && !config?.enabled}
                              onChange={(e) =>
                                handleToggleEnabled(serverStatus.id, e.target.checked)
                              }
                            />
                            <span className="toggle-slider" />
                          </label>
                        </div>
                      </div>

                      {(serverStatus.error || connectionErrors[serverStatus.id]) && (
                        <div className="mcp-server-error">
                          <span className="mcp-error-icon">
                            <AlertTriangle size={14} strokeWidth={2} />
                          </span>
                          {connectionErrors[serverStatus.id] || serverStatus.error}
                          {connectionErrors[serverStatus.id] && (
                            <button
                              className="mcp-error-dismiss"
                              onClick={() =>
                                setConnectionErrors((prev) => {
                                  const { [serverStatus.id]: _, ...rest } = prev;
                                  return rest;
                                })
                              }
                              title="Dismiss"
                            >
                              ×
                            </button>
                          )}
                        </div>
                      )}

                      <div className="mcp-server-tools-count">
                        {serverStatus.tools.length} tool{serverStatus.tools.length !== 1 ? "s" : ""}{" "}
                        available
                      </div>

                      <div className="mcp-server-actions">
                        {serverStatus.status === "connected" ? (
                          <button
                            className="button-small button-secondary"
                            onClick={() => handleDisconnectServer(serverStatus.id)}
                            disabled={isConnecting}
                          >
                            {isConnecting ? "Disconnecting..." : "Disconnect"}
                          </button>
                        ) : (
                          <button
                            className="button-small button-primary"
                            onClick={() => handleConnectServer(serverStatus.id)}
                            disabled={
                              isConnecting ||
                              !config?.enabled ||
                              serverStatus.blockedByPolicy === true
                            }
                          >
                            {isConnecting ? "Connecting..." : "Connect"}
                          </button>
                        )}

                        {config?.auth?.oauth && !isBrowserHost && (
                          <button
                            className={`button-small ${
                              serverStatus.status === "connected"
                                ? "button-secondary"
                                : "button-primary"
                            }`}
                            onClick={() => handleAuthorizeServer(serverStatus.id)}
                            disabled={authorizingServers.has(serverStatus.id) || !config?.enabled}
                            title={
                              serverStatus.status === "connected"
                                ? "Sign in again, for example after the server's tools change"
                                : undefined
                            }
                          >
                            {authorizingServers.has(serverStatus.id)
                              ? "Signing in..."
                              : serverStatus.status === "connected"
                                ? "Sign in again"
                                : "Sign in"}
                          </button>
                        )}

                        {config?.auth?.oauth &&
                          !isBrowserHost &&
                          authorizingServers.has(serverStatus.id) && (
                            <button
                              className="button-small button-secondary"
                              onClick={() => handleCancelSignIn(serverStatus.id)}
                            >
                              Cancel
                            </button>
                          )}

                        {/* A server that finds its own client has nothing to edit. */}
                        {config?.auth?.oauth &&
                          !config.auth.oauth.dynamicClientRegistration &&
                          !isBrowserHost && (
                            <button
                              className="button-small button-secondary"
                              onClick={() => handleOpenEditRemote(serverStatus.id)}
                              title="Edit the server's sign-in settings"
                            >
                              Edit
                            </button>
                          )}

                        {config?.auth?.oauth?.preset?.kind === "workday" && !isBrowserHost && (
                          <button
                            className="button-small button-secondary"
                            onClick={() => setAgentSetupFor(serverStatus.id)}
                            title="Manage the Workday agent's skills and tools"
                          >
                            Agent setup
                          </button>
                        )}

                        {connectorProvider && !isBrowserHost && (
                          <button
                            className="button-small button-primary"
                            onClick={() =>
                              handleOpenConnectorSetup(
                                connectorProvider,
                                serverStatus.id,
                                serverStatus.name,
                                config?.env,
                              )
                            }
                          >
                            Setup
                          </button>
                        )}

                        <button
                          className="button-small button-secondary"
                          onClick={() => void handleViewTools(serverStatus)}
                          disabled={serverStatus.status !== "connected"}
                        >
                          View Tools
                        </button>

                        {!isBrowserHost && (
                          <button
                            className="button-small button-secondary"
                            onClick={() => handleOpenEditServer(serverStatus.id)}
                            title="Configure tool approvals, arguments and environment variables"
                          >
                            Configure
                          </button>
                        )}

                        <button
                          className="button-small button-secondary"
                          onClick={() => handleTestServer(serverStatus.id)}
                          disabled={isTesting}
                        >
                          {isTesting ? "Testing..." : "Test"}
                        </button>

                        {updateInfo && (
                          <button
                            className="button-small button-success"
                            onClick={() => handleUpdateServer(serverStatus.id)}
                            disabled={isUpdating}
                            title={`Update from ${updateInfo.currentVersion} to ${updateInfo.latestVersion}`}
                          >
                            {isUpdating ? "Updating..." : `Update to ${updateInfo.latestVersion}`}
                          </button>
                        )}

                        <button
                          className="button-small button-danger"
                          onClick={() => handleRemoveServer(serverStatus.id)}
                        >
                          Remove
                        </button>
                      </div>

                      {testResult?.serverId === serverStatus.id && (
                        <div
                          className={`mcp-test-result ${testResult.success ? "success" : "error"}`}
                        >
                          {testResult.success
                            ? `✓ Connection successful (${testResult.tools} tools)`
                            : `✗ ${testResult.error}`}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}

      {activeView === "registry" && (
        <div className="settings-section">
          <h3>MCP Server Registry</h3>
          <p className="settings-description">
            Browse and install MCP servers from the official registry. Click on a server to see
            details and install with one click.
          </p>
          <MCPRegistryBrowser
            initialServerId={
              initialSelection?.source === "MCP registry" ? initialSelection.targetId : undefined
            }
            initialServerName={
              initialSelection?.source === "MCP registry" ? initialSelection.name : undefined
            }
            installDisabled={mcpSettingsUnreadable}
            onInstall={() => {
              loadData();
              setActiveView("servers");
            }}
            installedServerIds={
              settings?.servers.flatMap(
                (s) => [s.name, s.registryId].filter(Boolean) as string[],
              ) || []
            }
          />
        </div>
      )}

      {activeView === "tunnels" && (
        <div className="settings-section">
          <div className="settings-section-header">
            <h3>Secure MCP Tunnels</h3>
            <button
              className="button-small button-primary"
              onClick={() => setShowAddTunnelForm(!showAddTunnelForm)}
            >
              {showAddTunnelForm ? "Cancel" : "+ Add Tunnel"}
            </button>
          </div>
          <p className="settings-description">
            Expose selected local MCP tools through an outbound-only CoWork OS relay. No public port
            is opened on this machine.
          </p>

          {showAddTunnelForm && (
            <div className="mcp-add-form">
              <h4>Add Secure MCP Tunnel</h4>
              <div className="settings-field">
                <label>Tunnel Name</label>
                <input
                  className="settings-input"
                  value={newTunnelName}
                  onChange={(e) => setNewTunnelName(e.target.value)}
                />
              </div>
              <div className="settings-field">
                <label>Relay URL</label>
                <input
                  className="settings-input"
                  value={newTunnelRelayUrl}
                  onChange={(e) => setNewTunnelRelayUrl(e.target.value)}
                  placeholder="http://127.0.0.1:8787"
                />
              </div>
              <div className="settings-field">
                <label>Target</label>
                <select
                  className="settings-select"
                  value={newTunnelTargetType}
                  onChange={(e) =>
                    setNewTunnelTargetType(e.target.value as SecureMcpTunnelTargetType)
                  }
                >
                  <option value="cowork-host">CoWork OS MCP host</option>
                  <option value="http">Private HTTP MCP URL</option>
                </select>
              </div>
              {newTunnelTargetType === "http" && (
                <div className="settings-field">
                  <label>Target URL</label>
                  <input
                    className="settings-input"
                    value={newTunnelTargetUrl}
                    onChange={(e) => setNewTunnelTargetUrl(e.target.value)}
                    placeholder="http://127.0.0.1:3333/mcp"
                  />
                </div>
              )}
              <div className="settings-field">
                <label>Client Token</label>
                <input
                  type="password"
                  className="settings-input"
                  value={newTunnelClientToken}
                  onChange={(e) => setNewTunnelClientToken(e.target.value)}
                  placeholder="Paste the relay client token"
                />
              </div>
              <div className="settings-field">
                <label>Caller Token</label>
                <input
                  type="password"
                  className="settings-input"
                  value={newTunnelCallerToken}
                  onChange={(e) => setNewTunnelCallerToken(e.target.value)}
                  placeholder="Optional: paste the relay caller token for local reference"
                />
              </div>
              <div className="settings-field">
                <label>Allowed Tools</label>
                <textarea
                  className="settings-textarea"
                  rows={4}
                  value={newTunnelAllowedTools}
                  onChange={(e) => setNewTunnelAllowedTools(e.target.value)}
                  placeholder="One tool name per line. Leave empty to allow all."
                />
              </div>
              <div className="settings-field">
                <label className="settings-checkbox">
                  <input
                    type="checkbox"
                    checked={newTunnelReadOnly}
                    onChange={(e) => setNewTunnelReadOnly(e.target.checked)}
                  />
                  <span>Read-only mode</span>
                </label>
              </div>
              <div className="mcp-form-actions">
                <button
                  className="button-primary"
                  onClick={handleAddTunnel}
                  disabled={!newTunnelName || !newTunnelRelayUrl || !newTunnelClientToken || saving}
                >
                  {saving ? "Adding..." : "Add Tunnel"}
                </button>
              </div>
            </div>
          )}

          {secureTunnels.length === 0 ? (
            <div className="mcp-empty-state">
              <p>No secure MCP tunnels configured.</p>
            </div>
          ) : (
            <div className="mcp-server-list">
              {secureTunnels.map((tunnel) => {
                const status = getTunnelStatus(tunnel.id);
                const state = status?.state || "stopped";
                const recentAudit = secureTunnelAudit
                  .filter((event) => event.tunnelId === tunnel.id)
                  .slice(0, 3);
                return (
                  <div key={tunnel.id} className="mcp-server-card">
                    <div className="mcp-server-header">
                      <div className="mcp-server-info">
                        <div className="mcp-server-name-row">
                          <span className="mcp-server-name">{tunnel.name}</span>
                          <span
                            className="mcp-server-status"
                            style={{ color: getTunnelStatusColor(state) }}
                          >
                            <span
                              className="mcp-status-dot"
                              style={{ backgroundColor: getTunnelStatusColor(state) }}
                            />
                            {state}
                          </span>
                        </div>
                        <span className="mcp-server-command">
                          {tunnel.relayUrl} {"->"}{" "}
                          {status?.targetUrl ||
                            (tunnel.targetType === "cowork-host"
                              ? `http://127.0.0.1:${tunnel.coworkHostPort || 3333}/mcp`
                              : tunnel.targetUrl)}
                        </span>
                      </div>
                    </div>

                    {(status?.lastError || tunnel.lastError) && (
                      <div className="mcp-server-error">
                        <span className="mcp-error-icon">
                          <AlertTriangle size={14} strokeWidth={2} />
                        </span>
                        {status?.lastError || tunnel.lastError}
                      </div>
                    )}

                    <div className="mcp-server-tools-count">
                      {tunnel.policy.allowedTools.length > 0
                        ? `${tunnel.policy.allowedTools.length} allowed tools`
                        : "All MCP tools allowed"}
                      {tunnel.policy.readOnly ? " · read-only" : ""}
                    </div>

                    <div className="mcp-server-actions">
                      {state === "connected" ||
                      state === "connecting" ||
                      state === "reconnecting" ? (
                        <button
                          className="button-small button-secondary"
                          onClick={() => handleStopTunnel(tunnel.id)}
                          disabled={saving}
                        >
                          Stop
                        </button>
                      ) : (
                        <button
                          className="button-small button-primary"
                          onClick={() => handleStartTunnel(tunnel.id)}
                          disabled={saving || !tunnel.hasClientToken}
                        >
                          Start
                        </button>
                      )}
                      <button
                        className="button-small button-danger"
                        onClick={() => handleRemoveTunnel(tunnel.id)}
                      >
                        Remove
                      </button>
                    </div>

                    {recentAudit.length > 0 && (
                      <div className="mcp-tools-list">
                        {recentAudit.map((event) => (
                          <div key={event.id} className="mcp-tool-item">
                            <div className="mcp-tool-name">
                              {event.toolName || event.method} · {event.status}
                            </div>
                            {event.error && (
                              <div className="mcp-tool-description">{event.error}</div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {activeView === "settings" && settings && (
        <div className="settings-section">
          <h3>MCP Configuration</h3>

          <div className="settings-field">
            <label className="settings-checkbox">
              <input
                type="checkbox"
                checked={settings.autoConnect}
                onChange={(e) => setSettings({ ...settings, autoConnect: e.target.checked })}
                disabled={mcpSettingsUnreadable}
              />
              <span>Auto-connect to enabled servers on startup</span>
            </label>
          </div>

          <div className="settings-field">
            <label>Tool Name Prefix</label>
            <input
              type="text"
              className="settings-input"
              placeholder="mcp_"
              value={settings.toolNamePrefix}
              onChange={(e) => setSettings({ ...settings, toolNamePrefix: e.target.value })}
              disabled={mcpSettingsUnreadable}
            />
            <p className="settings-hint">
              Prefix added to MCP tool names to avoid conflicts with built-in tools. For example, a
              tool named "read_file" becomes "{settings.toolNamePrefix || "mcp_"}read_file".
            </p>
          </div>

          <div className="settings-field">
            <label>Max Reconnect Attempts</label>
            <input
              type="number"
              className="settings-input"
              min={0}
              max={20}
              value={settings.maxReconnectAttempts}
              disabled={mcpSettingsUnreadable}
              onChange={(e) =>
                setSettings({ ...settings, maxReconnectAttempts: parseInt(e.target.value) || 0 })
              }
            />
            <p className="settings-hint">
              Number of times to attempt reconnection if a server disconnects unexpectedly.
            </p>
          </div>

          <div className="settings-field">
            <label>Reconnect Delay (ms)</label>
            <input
              type="number"
              className="settings-input"
              min={100}
              max={60000}
              value={settings.reconnectDelayMs}
              disabled={mcpSettingsUnreadable}
              onChange={(e) =>
                setSettings({ ...settings, reconnectDelayMs: parseInt(e.target.value) || 1000 })
              }
            />
            <p className="settings-hint">
              Base delay between reconnection attempts (uses exponential backoff).
            </p>
          </div>

          <div className="settings-actions">
            <button
              className="button-primary"
              onClick={handleSaveSettings}
              disabled={saving || mcpSettingsUnreadable}
            >
              {saving ? "Saving..." : "Save Settings"}
            </button>
          </div>
        </div>
      )}

      {/* Tools Modal */}
      {toolsDialog && (
        <div className="mcp-modal-overlay" onClick={() => setToolsDialog(null)}>
          <ModalDialog
            onClose={() => setToolsDialog(null)}
            aria-labelledby="mcp-server-tools-title"
            className="mcp-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mcp-modal-header">
              <h3 id="mcp-server-tools-title">Tools from {toolsDialog.server.name}</h3>
              <button
                type="button"
                className="mcp-modal-close"
                aria-label="Close tools"
                onClick={() => setToolsDialog(null)}
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M18 6L6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
            <div className="mcp-modal-content">
              <ConnectorRulesField
                serverName={toolsDialog.server.name}
                rules={
                  settings?.servers.find((server) => server.id === toolsDialog.server.id)?.rules ??
                  ""
                }
                onSave={(rules) => void handleSaveRules(toolsDialog.server.id, rules)}
              />
              {toolsDialog.status === "ready" && (
                <ConnectorScreensToggle
                  serverName={toolsDialog.server.name}
                  tools={toolsDialog.tools}
                  on={
                    settings?.servers.find((server) => server.id === toolsDialog.server.id)
                      ?.showScreens !== false
                  }
                  busy={screensBusy}
                  onChange={(on) => void handleShowScreens(toolsDialog.server.id, on)}
                />
              )}
              {toolsDialog.status === "loading" ? (
                <p className="mcp-no-tools" role="status">
                  Loading tools…
                </p>
              ) : toolsDialog.status === "error" ? (
                <>
                  <p className="settings-alert settings-alert-error" role="alert">
                    {toolsDialog.message}
                  </p>
                  <button
                    type="button"
                    className="button-small button-secondary"
                    onClick={() => void handleViewTools(toolsDialog.server)}
                  >
                    Try again
                  </button>
                </>
              ) : toolsDialog.tools.length === 0 ? (
                <p className="mcp-no-tools">No tools available from this server.</p>
              ) : (
                <McpServerToolsList
                  tools={toolsDialog.tools}
                  disabled={
                    new Set(
                      settings?.servers.find((server) => server.id === toolsDialog.server.id)
                        ?.disabledTools ?? [],
                    )
                  }
                  busyTool={toolToggleBusy}
                  onToggle={(toolName, offered) =>
                    void handleToggleTool(toolsDialog.server.id, toolName, offered)
                  }
                />
              )}
              {toolsDialog.status !== "loading" && canRefreshTools && (
                <div className="mcp-tools-footer">
                  {toolsNotice && (
                    <span className="mcp-tools-notice" role="status">
                      {toolsNotice}
                    </span>
                  )}
                  <button
                    type="button"
                    className="button-small button-secondary"
                    onClick={() => void handleRefreshTools(toolsDialog.server)}
                  >
                    Refresh tools
                  </button>
                </div>
              )}
            </div>
          </ModalDialog>
        </div>
      )}

      {/* Edit Server Modal */}
      {editingServer && (
        <div className="mcp-modal-overlay" onClick={() => setEditingServer(null)}>
          <ModalDialog
            onClose={() => setEditingServer(null)}
            aria-label="Configure MCP server"
            className="mcp-modal mcp-modal-wide"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mcp-modal-header">
              <h3>Configure Server</h3>
              <button
                className="mcp-modal-close"
                aria-label="Close"
                onClick={() => setEditingServer(null)}
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M18 6L6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
            <div className="mcp-modal-content">
              <McpApiKeyField
                auth={editedServer?.auth}
                value={editApiKey}
                onChange={setEditApiKey}
              />
              <div className="settings-field">
                <label htmlFor="mcp-tool-approval-mode">Tool approvals</label>
                <select
                  id="mcp-tool-approval-mode"
                  className="settings-select"
                  value={editApprovalMode}
                  onChange={(event) =>
                    setEditApprovalMode(event.target.value as MCPToolApprovalMode)
                  }
                >
                  <option value="auto">Automatic</option>
                  <option value="writes">Ask before writes</option>
                  <option value="prompt">Ask before every call</option>
                  <option value="approve">Allow without asking</option>
                </select>
                <p className="settings-hint">
                  Automatic allows read-only tools and follows Full access for other calls.
                  Workspace rules and administrator restrictions still apply.
                </p>
              </div>
              <div className="settings-field">
                <label htmlFor="mcp-reviewed-read-only-tools">
                  Reviewed tools for Plan and Analyze
                </label>
                <textarea
                  id="mcp-reviewed-read-only-tools"
                  className="settings-input"
                  rows={3}
                  value={editReviewedReadOnlyTools}
                  onChange={(event) => setEditReviewedReadOnlyTools(event.target.value)}
                />
                <p className="settings-hint">
                  Enter one exact server tool name per line after verifying that it only reads data.
                  Existing tool approvals still apply. Changes to the server launch or destination
                  clear this list, so review the tools again after saving those changes.
                </p>
              </div>
              {/* Filesystem Server: Show Allowed Paths UI */}
              {isFilesystemServer(settings?.servers.find((s) => s.id === editingServer)) && (
                <div className="settings-field">
                  <label>Allowed Paths</label>
                  <p className="settings-description">
                    The Filesystem server can only access these directories. Add folders you want to
                    allow.
                  </p>
                  <div className="mcp-paths-list">
                    {editServerPaths.length === 0 ? (
                      <div className="mcp-paths-empty">
                        No paths configured. Add at least one folder.
                      </div>
                    ) : (
                      editServerPaths.map((path, index) => (
                        <div key={index} className="mcp-path-item">
                          <span className="mcp-path-icon">
                            <svg
                              width="16"
                              height="16"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                            >
                              <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                            </svg>
                          </span>
                          <span className="mcp-path-value">{path}</span>
                          <button
                            className="mcp-path-remove"
                            onClick={() => handleRemovePath(path)}
                            title="Remove path"
                          >
                            <svg
                              width="16"
                              height="16"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                            >
                              <path d="M18 6L6 18M6 6l12 12" />
                            </svg>
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                  <button
                    className="button-small button-secondary mcp-add-path-btn"
                    onClick={handleAddPath}
                  >
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <path d="M12 5v14M5 12h14" />
                    </svg>
                    Add Folder
                  </button>
                </div>
              )}

              {/* Non-Filesystem Server: Show generic args */}
              {!isFilesystemServer(settings?.servers.find((s) => s.id === editingServer)) && (
                <div className="settings-field">
                  <label>Command Arguments</label>
                  <input
                    type="text"
                    value={editServerArgs}
                    onChange={(e) => setEditServerArgs(e.target.value)}
                    placeholder="e.g., postgresql://user:pass@localhost/db"
                  />
                  <p className="settings-description">
                    Arguments passed to the server command, separated by spaces. Put one that
                    contains spaces in quotes. For PostgreSQL, enter the database URL here.
                  </p>
                </div>
              )}

              <div className="settings-field">
                <label>Environment Variables</label>
                <textarea
                  value={editServerEnv}
                  onChange={(e) => setEditServerEnv(e.target.value)}
                  placeholder="KEY=value&#10;ANOTHER_KEY=another_value"
                  rows={5}
                  className="mcp-env-textarea"
                />
                <p className="settings-description">
                  One variable per line in KEY=value format. Examples: BRAVE_API_KEY,
                  GITHUB_PERSONAL_ACCESS_TOKEN
                </p>
              </div>

              <div className="mcp-modal-actions">
                <button className="button-secondary" onClick={() => setEditingServer(null)}>
                  Cancel
                </button>
                <button className="button-primary" onClick={handleSaveEditServer}>
                  Save Configuration
                </button>
              </div>
            </div>
          </ModalDialog>
        </div>
      )}

      {agentSetupFor &&
        (() => {
          const config = settings?.servers.find((server) => server.id === agentSetupFor);
          if (!config) return null;
          return (
            <WorkdayAgentSetupModal
              serverId={agentSetupFor}
              serverName={config.name}
              tenant={config.auth?.oauth?.preset?.tenant}
              admin={config.workdayAdmin}
              onClose={() => setAgentSetupFor(null)}
              // Refreshes settings without the loading screen, which would close the panel.
              onConnectionSaved={() =>
                void invokeMcpApi<MCPSettingsData>("getMCPSettings")
                  .then(setSettings)
                  .catch(() => undefined)
              }
              onSignInServer={() => {
                const serverId = agentSetupFor;
                setAgentSetupFor(null);
                void handleAuthorizeServer(serverId);
              }}
            />
          );
        })()}

      {connectorSetup && (
        <ConnectorSetupModal
          provider={connectorSetup.provider}
          serverId={connectorSetup.serverId}
          serverName={connectorSetup.serverName}
          initialEnv={connectorSetup.env}
          onClose={() => setConnectorSetup(null)}
          onSaved={loadData}
        />
      )}
      {pendingUpdate && (
        <MCPLaunchPlanReview
          plan={pendingUpdate.preview.plan}
          expiresAt={pendingUpdate.preview.expiresAt}
          action="update"
          busy={updatingServer === pendingUpdate.serverId}
          onApprove={confirmUpdateServer}
          onCancel={() => setPendingUpdate(null)}
        />
      )}
    </div>
  );
}
