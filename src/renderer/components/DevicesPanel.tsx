import { classifyRunOutcome } from "../../shared/run-outcome";
import { describeOutcomeFollowUp } from "../../shared/run-outcome-presentation";
import { ModalDialog } from "./ModalDialog";
import { useState, useEffect, useCallback, useMemo, useRef, type ReactNode } from "react";
import { getLanguage, type SupportedLanguage } from "../i18n";
import { translate, type CatalogStringKey } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import { InteractionModePicker } from "./MainContent/InteractionModePicker";
import type { InteractionModeSelection } from "../../shared/interaction-mode";
import {
  Activity,
  AlertCircle,
  AppWindow,
  Bell,
  CheckCircle2,
  Circle,
  Clock,
  Clock3,
  Cpu,
  Hash,
  HardDrive,
  Laptop,
  MessageCircle,
  Mic,
  SlidersHorizontal,
  PauseCircle,
  Plus,
  Plug2,
  RefreshCw,
  Monitor,
  Send,
  Server,
  ShieldCheck,
  Unplug,
  Wifi,
  X,
  XCircle,
  Trash2,
  Zap,
} from "lucide-react";
import type {
  ControlPlaneSettingsData,
  ExecutionMode,
  ManagedDevice,
  ManagedDeviceSummary,
  ChannelData,
  RemoteGatewayConfig,
  RemoteGatewayStatus,
  SavedRemoteGatewayDevice,
  Task,
  TaskDomain,
  Workspace,
  PermissionSettingsData,
} from "../../shared/types";
import { isTempWorkspaceId, LOCAL_MANAGED_DEVICE_ID } from "../../shared/types";
import {
  BUILTIN_ACCESS_PROFILE_IDS,
  BUILTIN_ACCESS_PROFILES,
  type AccessProfileDefinition,
  type AccessProfileId,
} from "../../shared/access-profiles";
import {
  localizedAccessProfileDescription,
  localizedAccessProfileLabel,
  localizedAccessProfileOptionLabel,
} from "../utils/access-profile-label";
import { isActiveSessionStatus, isAwaitingSessionStatus } from "./Sidebar";
import { getPlatformVisualIcon } from "./DeviceIcons";
import { RemoteFilePicker } from "./RemoteFilePicker";
import { RemoteDeviceControlVisual } from "./RemoteDeviceControlVisual";
import { AlwaysOnDeviceBrowser } from "./AlwaysOnDeviceBrowser";
import { hasHostMethod, isBrowserHost } from "../host/browser-capabilities";
import { scrollBehavior } from "../utils/motion";
import { deviceMetricLabel } from "../utils/device-metrics";
import { localizeOutcomeFollowUp, localizeOutcomeLabel } from "../utils/localized-status";
import { remoteGatewayUrlProblem } from "../utils/remote-gateway-url";

type DeviceChannel = Pick<ChannelData, "id" | "name" | "type" | "enabled" | "status">;
interface DeviceAccount {
  id: string;
  label?: string;
  provider: string;
  status?: string;
}

export interface DeviceTaskOptions {
  interactionMode?: InteractionModeSelection;
  accessProfileId?: AccessProfileId;
  /** @deprecated Kept for older callers; new tasks use accessProfileId. */
  shellAccess?: boolean;
  autonomousMode?: boolean;
  collaborativeMode?: boolean;
  executionMode?: ExecutionMode;
  taskDomain?: TaskDomain;
  chronicleMode?: "inherit" | "enabled" | "disabled";
}

interface DevicesPanelProps {
  onOpenTask: (taskId: string, remote?: { deviceId: string; deviceName: string }) => void;
  onNewTaskForDevice?: (
    nodeId: string,
    prompt: string,
    options?: DeviceTaskOptions,
  ) => Promise<void>;
  onCreateTaskHere?: (prompt: string, options?: DeviceTaskOptions) => Promise<void>;
  workspace?: Workspace | null;
  onOpenSettings?: (tab?: string) => void;
  /** A remote device to select when the view opens (Team's device cards pass one). */
  initialDeviceId?: string;
  /** Start on the pairing step (Team's "Add a device" card). */
  openPairing?: boolean;
}

type TaskFilter = "selected" | "all" | "attention";
type PanelOverlay =
  | { type: "pairing" }
  | { type: "details"; deviceId: string }
  | { type: "apps"; deviceId: string }
  | { type: "storage"; deviceId: string }
  | { type: "observer"; deviceId: string }
  | null;

type TestResult = {
  success: boolean;
  message: string;
  latencyMs?: number;
};

function formatRelativeTime(timestamp?: number, language: SupportedLanguage = "en"): string {
  if (!timestamp) return translate(language, "devices.time.justNow");
  const diff = Date.now() - timestamp;
  const minutes = Math.max(1, Math.round(diff / 60000));
  if (minutes < 60) return translate(language, "devices.time.minutesAgo", { count: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return translate(language, "devices.time.hoursAgo", { count: hours });
  const days = Math.round(hours / 24);
  if (days < 7) return translate(language, "devices.time.daysAgo", { count: days });
  return new Date(timestamp).toLocaleDateString();
}

function formatBytes(value?: number, language: SupportedLanguage = "en"): string {
  if (!value || !Number.isFinite(value) || value <= 0) {
    return translate(language, "devices.bytes.unknown");
  }
  const units = ["B", "KB", "MB", "GB", "TB"];
  let next = value;
  let index = 0;
  while (next >= 1024 && index < units.length - 1) {
    next /= 1024;
    index += 1;
  }
  return `${next.toFixed(next >= 10 || index === 0 ? 0 : 1)} ${units[index]}`;
}

const PURPOSE_KEYS: Record<NonNullable<ManagedDevice["purpose"]>, CatalogStringKey> = {
  primary: "devices.purpose.primary",
  work: "devices.purpose.work",
  personal: "devices.purpose.personal",
  automation: "devices.purpose.automation",
  archive: "devices.purpose.archive",
  general: "devices.purpose.general",
};

function purposeLabel(
  purpose?: ManagedDevice["purpose"],
  language: SupportedLanguage = "en",
): string {
  return translate(language, PURPOSE_KEYS[purpose ?? "general"]);
}

function deviceConnectionLabel(device: ManagedDevice, language: SupportedLanguage = "en"): string {
  if (device.role === "local") return translate(language, "devices.connection.local");
  switch (device.status) {
    case "connected":
      return translate(language, "devices.connection.connected");
    case "connecting":
      return translate(language, "devices.connection.connecting");
    case "authenticating":
      return translate(language, "devices.connection.authenticating");
    case "reconnecting":
      return translate(language, "devices.connection.reconnecting");
    case "error":
      return translate(language, "devices.connection.needsAttention");
    default:
      return translate(language, "devices.connection.saved");
  }
}

function deviceAttentionLabel(
  level?: ManagedDevice["attentionState"],
  language: SupportedLanguage = "en",
): string | null {
  switch (level) {
    case "critical":
      return translate(language, "devices.attention.critical");
    case "warning":
      return translate(language, "devices.attention.warning");
    case "info":
      return translate(language, "devices.attention.info");
    default:
      return null;
  }
}

function inferTransport(config: RemoteGatewayConfig): ManagedDevice["transport"] {
  if (config.sshTunnel?.enabled) return "ssh";
  try {
    const url = new URL(config.url);
    if (url.hostname.endsWith(".ts.net")) return "tailscale";
    if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return "direct";
    return "direct";
  } catch {
    return "unknown";
  }
}

function normalizeGatewayUrl(url?: string): string {
  return (url || "").trim().replace(/\/+$/, "");
}

function reconcileRemoteDeviceNamesFromSettings(
  devices: ManagedDevice[],
  settingsData: ControlPlaneSettingsData | null | undefined,
): ManagedDevice[] {
  const remoteConfig = settingsData?.remote;
  const persistedName = remoteConfig?.deviceName?.trim();
  if (!remoteConfig?.url || !persistedName) return devices;

  const activeManagedDeviceId = settingsData?.activeManagedDeviceId;
  const activeRemoteDeviceId = settingsData?.activeRemoteDeviceId;
  const normalizedRemoteUrl = normalizeGatewayUrl(remoteConfig.url);

  return devices.map((device) => {
    if (device.role !== "remote") return device;
    const matchesActiveId =
      device.id === activeManagedDeviceId || device.id === activeRemoteDeviceId;
    const matchesUrl = normalizeGatewayUrl(device.config?.url) === normalizedRemoteUrl;
    if (!matchesActiveId && !matchesUrl) return device;

    return {
      ...device,
      name: persistedName,
      config: device.config
        ? {
            ...device.config,
            deviceName: persistedName,
          }
        : device.config,
    };
  });
}

function isTaskAttention(task: Task): boolean {
  const outcome = classifyRunOutcome(task);
  if (outcome.exitCode !== null) return outcome.nextAction !== "none";
  if (
    outcome.kind === "waiting" &&
    (task.terminalStatus === "awaiting_verification" || task.outcomeReason === "cancelling")
  )
    return false;
  return (
    task.status === "blocked" ||
    task.terminalStatus === "needs_user_action" ||
    task.terminalStatus === "awaiting_approval"
  );
}

function toSavedRemoteDevice(device: ManagedDevice): SavedRemoteGatewayDevice | null {
  if (device.role !== "remote" || !device.config) return null;
  return {
    id: device.id,
    name: device.name,
    config: device.config,
    clientId: device.clientId,
    connectedAt: device.connectedAt,
    lastActivityAt: device.lastSeenAt,
  };
}

function upsertManagedRemoteDevice(
  devices: ManagedDevice[],
  nextDevice: ManagedDevice,
): ManagedDevice[] {
  return [...devices.filter((device) => device.id !== nextDevice.id), nextDevice].sort((a, b) => {
    if (a.id === LOCAL_MANAGED_DEVICE_ID) return -1;
    if (b.id === LOCAL_MANAGED_DEVICE_ID) return 1;
    return (a.name || "").localeCompare(b.name || "");
  });
}

export function getTaskBadge(task: Task, language: SupportedLanguage = "en") {
  const outcome = classifyRunOutcome(task);
  const label = localizeOutcomeLabel(language, outcome.label);
  if (outcome.successful) return { className: "done", label, icon: <CheckCircle2 size={12} /> };
  if (
    outcome.kind === "failed" ||
    outcome.kind === "verification_failed" ||
    outcome.kind === "cancelled"
  )
    return { className: "failed", label, icon: <XCircle size={12} /> };
  if (outcome.exitCode !== null || isTaskAttention(task))
    return {
      className: "attention",
      label:
        outcome.exitCode !== null
          ? label
          : task.terminalStatus === "awaiting_approval"
            ? translate(language, "devices.taskBadge.approvalNeeded")
            : translate(language, "devices.taskBadge.needsInput"),
      icon: <AlertCircle size={12} />,
    };
  if (
    outcome.kind === "waiting" &&
    (task.terminalStatus === "awaiting_verification" || task.outcomeReason === "cancelling")
  )
    return { className: "running", label, icon: <Clock3 size={12} /> };
  if (task.status === "paused" || isAwaitingSessionStatus(task.status)) {
    return {
      className: "paused",
      label: translate(language, "devices.taskBadge.paused"),
      icon: <PauseCircle size={12} />,
    };
  }
  if (task.status === "queued" || task.status === "pending" || task.status === "planning") {
    return {
      className: "pending",
      label:
        task.status === "planning"
          ? translate(language, "devices.taskBadge.planning")
          : task.status === "queued"
            ? translate(language, "devices.taskBadge.queued")
            : translate(language, "devices.taskBadge.pending"),
      icon: <Clock3 size={12} />,
    };
  }
  if (isActiveSessionStatus(task.status)) {
    return {
      className: "running",
      label: translate(language, "devices.taskBadge.running"),
      icon: <Circle size={12} className="dp-pulse" />,
    };
  }
  return { className: "pending", label: task.status, icon: <Clock3 size={12} /> };
}

function isTerminalDeviceTask(task: Task): boolean {
  return classifyRunOutcome(task).exitCode !== null;
}

const TASK_DOMAIN_ORDER: TaskDomain[] = [
  "auto",
  "code",
  "research",
  "operations",
  "writing",
  "general",
];
const TASK_DOMAIN_LABEL_KEYS: Record<TaskDomain, CatalogStringKey> = {
  auto: "devices.taskDomain.auto",
  code: "devices.taskDomain.code",
  research: "devices.taskDomain.research",
  operations: "devices.taskDomain.operations",
  writing: "devices.taskDomain.writing",
  general: "devices.taskDomain.general",
  media: "devices.taskDomain.media",
};

const APP_NAME = "CoWork";

const DISPATCH_CHANNELS = [
  { type: "whatsapp" as const, label: "WhatsApp", icon: MessageCircle, settingsTab: "whatsapp" },
  { type: "telegram" as const, label: "Telegram", icon: Send, settingsTab: "telegram" },
  { type: "slack" as const, label: "Slack", icon: Hash, settingsTab: "slack" },
];

export function DevicesPanel({
  onOpenTask,
  onNewTaskForDevice,
  onCreateTaskHere,
  workspace,
  onOpenSettings,
  initialDeviceId,
  openPairing = false,
}: DevicesPanelProps) {
  const { t, language } = useTranslation();
  const overviewRef = useRef<HTMLDivElement | null>(null);
  const tasksRef = useRef<HTMLDivElement | null>(null);
  const devicesRef = useRef<HTMLDivElement | null>(null);
  const appsRef = useRef<HTMLElement | null>(null);
  const storageRef = useRef<HTMLElement | null>(null);
  const alertsRef = useRef<HTMLElement | null>(null);
  const [devices, setDevices] = useState<ManagedDevice[]>([]);
  const [summaries, setSummaries] = useState<Record<string, ManagedDeviceSummary>>({});
  const [deviceTasks, setDeviceTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  // Used once, on the first load that lists that device.
  const pendingInitialDeviceId = useRef(initialDeviceId);
  const [taskPrompt, setTaskPrompt] = useState("");
  const [submittingTask, setSubmittingTask] = useState(false);
  const [taskFilter, setTaskFilter] = useState<TaskFilter>("selected");
  const [overlay, setOverlay] = useState<PanelOverlay>(() =>
    openPairing ? { type: "pairing" } : null,
  );
  const [busyActionKey, setBusyActionKey] = useState<string | null>(null);
  const [showOverflowMenu, setShowOverflowMenu] = useState(false);
  const [overflowSubmenu, setOverflowSubmenu] = useState<"domain" | "profile" | null>(null);
  const overflowMenuRef = useRef<HTMLDivElement>(null);

  const [accessProfileId, setAccessProfileId] = useState<AccessProfileId | undefined>(undefined);
  const [defaultAccessProfileId, setDefaultAccessProfileId] = useState<AccessProfileId | undefined>(
    undefined,
  );
  const [accessProfiles, setAccessProfiles] = useState<AccessProfileDefinition[]>([]);
  const [autonomousModeEnabled, setAutonomousModeEnabled] = useState(false);
  const [collaborativeModeEnabled, setCollaborativeModeEnabled] = useState(false);
  const [chronicleEnabledForTask, setChronicleEnabledForTask] = useState(true);
  const [interactionMode, setInteractionMode] = useState<InteractionModeSelection>({
    mode: "smart",
  });
  const [showInteractionPicker, setShowInteractionPicker] = useState(false);
  const executionMode: ExecutionMode =
    interactionMode.mode === "chat" ? "chat" : (interactionMode.executionOverride ?? "execute");
  const [taskDomain, setTaskDomain] = useState<TaskDomain>("auto");
  const [pendingAttachments, setPendingAttachments] = useState<
    Array<{ path: string; name: string; source: "local" | "remote" }>
  >([]);
  const [showRemoteFilePicker, setShowRemoteFilePicker] = useState(false);
  const [remoteFilePickerContext, setRemoteFilePickerContext] = useState<{
    deviceName: string;
    workspaces: Array<{ id: string; name: string }>;
  } | null>(null);
  const [dispatchChannels, setDispatchChannels] = useState<
    { id: string; type: string; name: string; status: string }[]
  >([]);
  const [dispatchLoading, setDispatchLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const loadPermissionSettings = async () => {
      try {
        const settings =
          (await window.electronAPI.getPermissionSettings()) as PermissionSettingsData;
        if (cancelled) return;
        const configuredDefault =
          settings.defaultAccessProfileId ||
          (settings.defaultPermissionAccess === "full"
            ? BUILTIN_ACCESS_PROFILE_IDS.fullAccess
            : undefined);
        setDefaultAccessProfileId(configuredDefault);
        setAccessProfileId(configuredDefault);
        setAccessProfiles(Array.isArray(settings.accessProfiles) ? settings.accessProfiles : []);
      } catch (error) {
        console.error("Failed to load device access profiles:", error);
      }
    };
    void loadPermissionSettings();
    return () => {
      cancelled = true;
    };
  }, []);

  const setAutonomousModeSelection = useCallback((enabled: boolean) => {
    setAutonomousModeEnabled(enabled);
    if (enabled) {
      setCollaborativeModeEnabled(false);
    }
  }, []);
  const setCollaborativeModeSelection = useCallback((enabled: boolean) => {
    setCollaborativeModeEnabled(enabled);
    if (enabled) {
      setAutonomousModeEnabled(false);
    }
  }, []);

  const loadSummaries = useCallback(async (managedDevices: ManagedDevice[]) => {
    const results = await Promise.all(
      managedDevices.map(async (device) => {
        try {
          const result = await window.electronAPI?.getDeviceSummary?.(device.id);
          return result?.ok && result.summary ? [device.id, result.summary] : null;
        } catch (error) {
          console.error(`Failed to load summary for ${device.id}:`, error);
          return null;
        }
      }),
    );
    const nextEntries = results.filter((entry): entry is [string, ManagedDeviceSummary] => !!entry);
    if (nextEntries.length === 0) return;
    setSummaries((current) => {
      const next = { ...current };
      for (const [deviceId, summary] of nextEntries) {
        next[deviceId] = summary;
      }
      return next;
    });
    setDevices((current) =>
      current.map((device) => {
        const summary = nextEntries.find(([deviceId]) => deviceId === device.id)?.[1];
        return summary?.device || device;
      }),
    );
  }, []);

  const loadDevices = useCallback(async () => {
    try {
      const [devicesResult, settingsData] = await Promise.all([
        window.electronAPI?.listManagedDevices?.(),
        window.electronAPI?.getControlPlaneSettings?.(),
      ]);
      const listedDevices =
        devicesResult?.ok && Array.isArray(devicesResult.devices)
          ? (devicesResult.devices as ManagedDevice[])
          : [];
      const nextDevices = reconcileRemoteDeviceNamesFromSettings(
        listedDevices,
        settingsData as ControlPlaneSettingsData | null | undefined,
      );
      setDevices(nextDevices);
      const requested = pendingInitialDeviceId.current;
      const requestedDevice =
        requested &&
        nextDevices.some((device) => device.role === "remote" && device.id === requested)
          ? requested
          : null;
      if (requestedDevice) pendingInitialDeviceId.current = undefined;
      setSelectedDeviceId((current) => {
        if (requestedDevice) return requestedDevice;
        const nextRemoteDevices = nextDevices.filter((device) => device.role === "remote");
        if (current && nextRemoteDevices.some((device) => device.id === current)) return current;
        const preferredId =
          (settingsData as ControlPlaneSettingsData | null)?.activeManagedDeviceId || null;
        if (preferredId && nextRemoteDevices.some((device) => device.id === preferredId)) {
          return preferredId;
        }
        return nextRemoteDevices[0]?.id || null;
      });
      await loadSummaries(nextDevices);
    } catch (error) {
      console.error("Failed to load managed devices:", error);
      setDevices([]);
      setSummaries({});
    } finally {
      setLoading(false);
    }
  }, [loadSummaries]);

  useEffect(() => {
    void loadDevices();

    const unsubscribe = window.electronAPI?.onRemoteGatewayEvent?.((event) => {
      if (
        event.type === "stateChange" ||
        event.type === "event" ||
        event.type === "sshTunnelStateChange"
      ) {
        void loadDevices();
      }
    });

    const interval = window.setInterval(() => {
      void loadDevices();
    }, 12000);

    return () => {
      unsubscribe?.();
      window.clearInterval(interval);
    };
  }, [loadDevices]);

  useEffect(() => {
    if (!selectedDeviceId) return;
    window.electronAPI
      ?.saveControlPlaneSettings?.({ activeManagedDeviceId: selectedDeviceId })
      ?.catch((error) => {
        console.error("Failed to persist selected device:", error);
      });
  }, [selectedDeviceId]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        showOverflowMenu &&
        overflowMenuRef.current &&
        !overflowMenuRef.current.contains(e.target as Node)
      ) {
        setShowOverflowMenu(false);
        setOverflowSubmenu(null);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [showOverflowMenu]);

  useEffect(() => {
    const handleNavigate = (event: Event) => {
      const detail = (event as CustomEvent<{ section?: string }>).detail;
      const section = detail?.section;
      const refMap: Record<string, { current: HTMLElement | HTMLDivElement | null }> = {
        overview: overviewRef,
        tasks: tasksRef,
        devices: devicesRef,
        apps: appsRef,
        storage: storageRef,
        alerts: alertsRef,
      };
      const targetRef = section ? refMap[section] : null;
      targetRef?.current?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
    };

    window.addEventListener("devices:navigate", handleNavigate as EventListener);
    return () => window.removeEventListener("devices:navigate", handleNavigate as EventListener);
  }, []);

  useEffect(() => {
    const handleAction = (event: Event) => {
      const detail = (event as CustomEvent<{ action?: string }>).detail;
      if (detail?.action === "pairing") {
        setOverlay({ type: "pairing" });
      }
    };

    window.addEventListener("devices:action", handleAction as EventListener);
    return () => window.removeEventListener("devices:action", handleAction as EventListener);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function loadDispatchChannels() {
      try {
        const list = await window.electronAPI.getGatewayChannels();
        if (!cancelled) {
          setDispatchChannels(
            (list || []).map((c: { id: string; type: string; name: string; status: string }) => ({
              id: c.id,
              type: c.type,
              name: c.name,
              status: c.status || "disconnected",
            })),
          );
        }
      } catch {
        if (!cancelled) setDispatchChannels([]);
      } finally {
        if (!cancelled) setDispatchLoading(false);
      }
    }
    loadDispatchChannels();
    return () => {
      cancelled = true;
    };
  }, []);

  const deviceMap = useMemo(() => new Map(devices.map((device) => [device.id, device])), [devices]);

  const activeDevice = useMemo(
    () => (selectedDeviceId ? deviceMap.get(selectedDeviceId) || null : null),
    [deviceMap, selectedDeviceId],
  );
  const remoteDispatchUnavailable = Boolean(
    activeDevice && activeDevice.role !== "local" && !hasHostMethod("deviceAssignTask"),
  );

  const activeSummary = useMemo(
    () => (activeDevice ? summaries[activeDevice.id] || null : null),
    [activeDevice, summaries],
  );

  const remoteDevices = useMemo(
    () => devices.filter((device) => device.role === "remote"),
    [devices],
  );

  const loadTaskFeed = useCallback(async () => {
    if (remoteDevices.length === 0) {
      setDeviceTasks([]);
      return;
    }

    const targetDevices =
      taskFilter === "selected"
        ? activeDevice
          ? [activeDevice]
          : []
        : remoteDevices.filter((device) => !!device.taskNodeId);

    if (targetDevices.length === 0) {
      setDeviceTasks([]);
      return;
    }

    const results = await Promise.all(
      targetDevices.map(async (device) => {
        if (!device.taskNodeId) return [];
        try {
          const result = await window.electronAPI?.deviceListTasks?.(device.taskNodeId);
          return result?.ok && Array.isArray(result.tasks) ? (result.tasks as Task[]) : [];
        } catch (error) {
          console.error(`Failed to load tasks for ${device.id}:`, error);
          return [];
        }
      }),
    );

    const merged = new Map<string, Task>();
    for (const task of results.flat()) {
      const existing = merged.get(task.id);
      if (!existing || (task.updatedAt || 0) > (existing.updatedAt || 0)) {
        merged.set(task.id, task);
      }
    }

    const sorted = Array.from(merged.values()).sort(
      (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0),
    );
    const visible = sorted.filter((task) => {
      const taskNodeId = typeof task.targetNodeId === "string" ? task.targetNodeId : "";
      const taskDevice = remoteDevices.find((device) => device.taskNodeId === taskNodeId);
      if (!taskDevice || taskDevice.role !== "remote") return true;
      if (taskDevice.status === "connected") return true;
      return isTerminalDeviceTask(task);
    });
    setDeviceTasks(
      taskFilter === "attention" ? visible.filter((task) => isTaskAttention(task)) : visible,
    );
  }, [activeDevice, remoteDevices, taskFilter]);

  useEffect(() => {
    void loadTaskFeed();
    const interval = window.setInterval(() => {
      void loadTaskFeed();
    }, 4000);
    return () => window.clearInterval(interval);
  }, [loadTaskFeed]);

  const resolveTaskDevice = useCallback(
    (task: Task): ManagedDevice | null => {
      if (!task.targetNodeId) return null;
      for (const device of devices) {
        if (device.taskNodeId === task.targetNodeId) return device;
      }
      return null;
    },
    [devices],
  );

  const buildTaskOptions = useCallback((): DeviceTaskOptions => {
    const opts: DeviceTaskOptions = {
      interactionMode,
      executionMode,
      taskDomain,
      chronicleMode: chronicleEnabledForTask ? "inherit" : "disabled",
    };
    if (accessProfileId) opts.accessProfileId = accessProfileId;
    if (collaborativeModeEnabled) {
      opts.collaborativeMode = true;
    } else if (autonomousModeEnabled) {
      opts.autonomousMode = true;
    }
    return opts;
  }, [
    autonomousModeEnabled,
    chronicleEnabledForTask,
    collaborativeModeEnabled,
    interactionMode,
    executionMode,
    accessProfileId,
    taskDomain,
  ]);

  const buildPromptWithAttachments = useCallback(
    (basePrompt: string): string => {
      if (pendingAttachments.length === 0) return basePrompt;
      const lines = basePrompt.trim() ? [basePrompt.trim()] : [];
      lines.push("");
      lines.push("Please review these files:");
      for (const att of pendingAttachments) {
        lines.push(`- ${att.path} (${att.name})`);
      }
      return lines.join("\n");
    },
    [pendingAttachments],
  );

  const handleRunTask = useCallback(async () => {
    if (!activeDevice || !taskPrompt.trim() || submittingTask) return;
    if (activeDevice.role !== "local" && !hasHostMethod("deviceAssignTask")) return;
    setSubmittingTask(true);
    const options = buildTaskOptions();
    const prompt = buildPromptWithAttachments(taskPrompt.trim());
    try {
      if (activeDevice.role === "local") {
        await onCreateTaskHere?.(prompt, options);
      } else if (activeDevice.taskNodeId) {
        await onNewTaskForDevice?.(activeDevice.taskNodeId, prompt, options);
      }
      setTaskPrompt("");
      setPendingAttachments([]);
      setAccessProfileId(defaultAccessProfileId);
      setAutonomousModeEnabled(false);
      setCollaborativeModeEnabled(false);
      await loadDevices();
      await loadTaskFeed();
    } catch (error) {
      console.error("Failed to run task from devices panel:", error);
    } finally {
      setSubmittingTask(false);
    }
  }, [
    activeDevice,
    buildPromptWithAttachments,
    buildTaskOptions,
    loadDevices,
    loadTaskFeed,
    onCreateTaskHere,
    onNewTaskForDevice,
    pendingAttachments,
    defaultAccessProfileId,
    submittingTask,
    taskPrompt,
  ]);

  const handleAttachFiles = useCallback(async () => {
    if (!activeDevice) return;
    if (activeDevice.role === "local") {
      try {
        const files = await window.electronAPI?.selectFiles?.();
        if (files?.length) {
          const workspacePath = workspace?.path ? workspace.path.replace(/\/$/, "") + "/" : "";
          setPendingAttachments((prev) => {
            const next = [...prev];
            for (const f of files) {
              const relPath =
                workspacePath && f.path.startsWith(workspacePath)
                  ? f.path.slice(workspacePath.length).replace(/^\/+/, "")
                  : f.path;
              if (!next.some((a) => a.path === relPath)) {
                next.push({ path: relPath, name: f.name, source: "local" });
              }
            }
            return next.slice(0, 10);
          });
        }
      } catch (err) {
        console.error("Failed to select files:", err);
      }
    } else if (activeDevice.taskNodeId) {
      try {
        const res = await window.electronAPI?.deviceListRemoteWorkspaces?.(activeDevice.taskNodeId);
        if (res?.ok && res.workspaces?.length) {
          setRemoteFilePickerContext({
            deviceName: activeDevice.name || translate(getLanguage(), "devices.panel.remoteDevice"),
            workspaces: res.workspaces,
          });
          setShowRemoteFilePicker(true);
        }
      } catch (err) {
        console.error("Failed to fetch remote workspaces:", err);
      }
    }
  }, [activeDevice, workspace?.path]);

  const handleConnectDevice = useCallback(
    async (deviceId: string) => {
      setBusyActionKey(`connect:${deviceId}`);
      try {
        await window.electronAPI?.connectDevice?.(deviceId);
        await loadDevices();
      } catch (error) {
        console.error(`Failed to connect ${deviceId}:`, error);
      } finally {
        setBusyActionKey(null);
      }
    },
    [loadDevices],
  );

  const handleDisconnectDevice = useCallback(
    async (deviceId: string) => {
      setBusyActionKey(`disconnect:${deviceId}`);
      try {
        await window.electronAPI?.disconnectDevice?.(deviceId);
        await loadDevices();
      } catch (error) {
        console.error(`Failed to disconnect ${deviceId}:`, error);
      } finally {
        setBusyActionKey(null);
      }
    },
    [loadDevices],
  );

  const handleRemoveDevice = useCallback(
    async (deviceId: string) => {
      try {
        const settings =
          (await window.electronAPI?.getControlPlaneSettings?.()) as ControlPlaneSettingsData | null;
        const nextManagedDevices = (settings?.managedDevices || []).filter(
          (device) => device.id !== deviceId,
        );
        const nextSavedDevices = (settings?.savedRemoteDevices || []).filter(
          (device) => device.id !== deviceId,
        );
        await window.electronAPI?.disconnectDevice?.(deviceId);
        await window.electronAPI?.saveControlPlaneSettings?.({
          managedDevices: nextManagedDevices,
          savedRemoteDevices: nextSavedDevices,
          activeManagedDeviceId:
            selectedDeviceId === deviceId
              ? LOCAL_MANAGED_DEVICE_ID
              : settings?.activeManagedDeviceId,
          activeRemoteDeviceId:
            settings?.activeRemoteDeviceId === deviceId
              ? undefined
              : settings?.activeRemoteDeviceId,
        });
        if (selectedDeviceId === deviceId) {
          setSelectedDeviceId(LOCAL_MANAGED_DEVICE_ID);
        }
        await loadDevices();
      } catch (error) {
        console.error(`Failed to remove device ${deviceId}:`, error);
      }
    },
    [loadDevices, selectedDeviceId],
  );

  const taskCountLabel =
    taskFilter === "selected"
      ? activeDevice
        ? `${activeDevice.name}`
        : t("devices.panel.filter.selected")
      : taskFilter === "attention"
        ? t("devices.panel.filter.attention")
        : t("devices.panel.filter.all");

  const handleRemoteFilesSelected = useCallback((paths: string[]) => {
    setPendingAttachments((prev) => {
      const next = [...prev];
      for (const p of paths) {
        const name = p.split("/").pop() || p;
        if (!next.some((a) => a.path === p)) {
          next.push({ path: p, name, source: "remote" });
        }
      }
      return next.slice(0, 10);
    });
    setShowRemoteFilePicker(false);
    setRemoteFilePickerContext(null);
  }, []);

  if (loading) {
    return (
      <div className="devices-panel" lang={language}>
        <div className="devices-loading">{t("devices.panel.loading")}</div>
      </div>
    );
  }

  return (
    <div className="devices-panel" lang={language}>
      <div className="dp-header">
        <h1 className="dp-title">{t("devices.panel.title")}</h1>
      </div>

      <div
        ref={overviewRef}
        className={`dp-input-box${!activeDevice ? " disabled" : ""}${showOverflowMenu ? " dropdown-open" : ""}`}
      >
        <div className="dp-input-toolbar">
          <div className="dp-toolbar-primary">
            <span className="dp-device-pill">
              {activeDevice?.role === "local" ? <Laptop size={14} /> : <Server size={14} />}
              {activeDevice?.name || t("devices.panel.noDevice")}
            </span>
            <span className="dp-purpose-chip">{purposeLabel(activeDevice?.purpose, language)}</span>
            <span className="dp-run-chip">
              {activeDevice?.role === "local"
                ? t("devices.panel.runHere")
                : t("devices.panel.runOnRemote")}
            </span>
          </div>
          <select
            className="dp-device-switcher"
            value={activeDevice?.id || ""}
            onChange={(event) => setSelectedDeviceId(event.target.value)}
          >
            <option value="" disabled>
              {t("devices.panel.selectManagedDevice")}
            </option>
            {remoteDevices.map((device) => (
              <option key={device.id} value={device.id}>
                {device.name} ({purposeLabel(device.purpose, language)})
              </option>
            ))}
          </select>
        </div>

        {pendingAttachments.length > 0 && (
          <div className="dp-attachments-row">
            {pendingAttachments.map((att) => (
              <span key={att.path} className="dp-attachment-chip">
                {att.name}
                <button
                  type="button"
                  className="dp-attachment-remove"
                  onClick={() =>
                    setPendingAttachments((prev) => prev.filter((a) => a.path !== att.path))
                  }
                  aria-label={t("devices.panel.removeAttachment", { name: att.name })}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="dp-input-row">
          <Monitor size={20} className="dp-input-icon" />
          <input
            className="dp-input"
            placeholder={
              !activeDevice
                ? t("devices.panel.input.selectDevice")
                : submittingTask
                  ? t("devices.panel.input.starting")
                  : t("devices.panel.input.startOn", { name: activeDevice.name })
            }
            value={taskPrompt}
            disabled={submittingTask || !activeDevice}
            onChange={(event) => setTaskPrompt(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void handleRunTask();
              }
            }}
          />
        </div>

        <div className="dp-input-actions">
          <button
            className="dp-input-action-btn"
            onClick={() => void handleAttachFiles()}
            disabled={!activeDevice || submittingTask}
            aria-label={t("devices.panel.attachFilesAria")}
            title={t("devices.panel.attachFilesTitle")}
          >
            <Plus size={20} />
          </button>
          <div className="overflow-menu-container dp-overflow-menu" ref={overflowMenuRef}>
            <button
              type="button"
              className={`overflow-menu-btn dp-input-action-btn ${showOverflowMenu ? "active" : ""}`}
              onClick={() => setShowOverflowMenu((v) => !v)}
              disabled={!activeDevice}
              aria-haspopup="menu"
              aria-expanded={showOverflowMenu}
              aria-label={t("devices.panel.taskOptions")}
            >
              <SlidersHorizontal size={20} />
            </button>
            {showOverflowMenu && (
              <div
                className="overflow-menu-dropdown dp-overflow-dropdown dp-overflow-dropdown-solid"
                role="menu"
                aria-label={t("devices.panel.taskOptions")}
              >
                <div className="overflow-menu-item" role="none">
                  <button
                    className="folder-selector"
                    onClick={() => {
                      setOverflowSubmenu(null);
                      setShowOverflowMenu(false);
                      onOpenSettings?.("controlplane");
                    }}
                    role="menuitem"
                  >
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z" />
                    </svg>
                    <span>
                      {workspace?.isTemp || isTempWorkspaceId(workspace?.id)
                        ? t("devices.panel.workInFolder")
                        : workspace?.name || t("devices.panel.workInFolder")}
                    </span>
                  </button>
                </div>
                <div className="overflow-menu-item" role="none">
                  <button
                    className={`goal-mode-toggle overflow-submenu-trigger ${overflowSubmenu === "profile" ? "active" : ""}`}
                    onClick={() =>
                      setOverflowSubmenu((current) => (current === "profile" ? null : "profile"))
                    }
                    role="menuitem"
                    aria-haspopup="menu"
                    aria-expanded={overflowSubmenu === "profile"}
                  >
                    <span className="overflow-submenu-trigger-content">
                      <span className="goal-mode-toggle-text">
                        <span className="goal-mode-label">
                          {t("devices.panel.access", {
                            label: accessProfileId
                              ? localizedAccessProfileLabel(language, accessProfileId)
                              : t("devices.panel.default"),
                          })}
                        </span>
                      </span>
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        className="overflow-submenu-chevron"
                      >
                        <path d="M9 6l6 6-6 6" />
                      </svg>
                    </span>
                  </button>
                </div>
                <div className="overflow-menu-item" role="none">
                  <button
                    className="skills-menu-btn"
                    onClick={() => {
                      setOverflowSubmenu(null);
                      setShowOverflowMenu(false);
                      onOpenSettings?.("customize");
                    }}
                    role="menuitem"
                  >
                    <span>/</span>
                    <span>{t("devices.panel.skills")}</span>
                    <Zap size={14} className="dp-overflow-zap" />
                  </button>
                </div>
                <div className="overflow-menu-item" role="none">
                  <button
                    className="goal-mode-toggle goal-mode-toggle-switch-row"
                    onClick={() => setAutonomousModeSelection(!autonomousModeEnabled)}
                    role="menuitemcheckbox"
                    aria-checked={autonomousModeEnabled}
                  >
                    <span className="goal-mode-toggle-switch-content">
                      <span className="goal-mode-toggle-text">
                        <span className="goal-mode-label">{t("devices.panel.autonomous")}</span>
                      </span>
                      <span
                        className={`goal-mode-switch-track ${autonomousModeEnabled ? "on" : ""}`}
                        aria-hidden="true"
                      >
                        <span className="goal-mode-switch-thumb" />
                      </span>
                    </span>
                  </button>
                </div>
                <div className="overflow-menu-item" role="none">
                  <button
                    className="goal-mode-toggle goal-mode-toggle-switch-row"
                    onClick={() => setCollaborativeModeSelection(!collaborativeModeEnabled)}
                    role="menuitemcheckbox"
                    aria-checked={collaborativeModeEnabled}
                  >
                    <span className="goal-mode-toggle-switch-content">
                      <span className="goal-mode-toggle-text">
                        <span className="goal-mode-label">{t("devices.panel.collab")}</span>
                      </span>
                      <span
                        className={`goal-mode-switch-track ${collaborativeModeEnabled ? "on" : ""}`}
                        aria-hidden="true"
                      >
                        <span className="goal-mode-switch-thumb" />
                      </span>
                    </span>
                  </button>
                </div>
                <div className="overflow-menu-item" role="none">
                  <button
                    className="goal-mode-toggle goal-mode-toggle-switch-row"
                    onClick={() => setChronicleEnabledForTask(!chronicleEnabledForTask)}
                    role="menuitemcheckbox"
                    aria-checked={chronicleEnabledForTask}
                  >
                    <span className="goal-mode-toggle-switch-content">
                      <span className="goal-mode-toggle-text">
                        <span className="goal-mode-label">{t("devices.panel.chronicle")}</span>
                      </span>
                      <span
                        className={`goal-mode-switch-track ${chronicleEnabledForTask ? "on" : ""}`}
                        aria-hidden="true"
                      >
                        <span className="goal-mode-switch-thumb" />
                      </span>
                    </span>
                  </button>
                </div>
                <div className="overflow-menu-item" role="none">
                  <InteractionModePicker
                    selection={interactionMode}
                    open={showInteractionPicker}
                    onToggle={() => {
                      setOverflowSubmenu(null);
                      setShowInteractionPicker((value) => !value);
                    }}
                    onChange={(selection) => {
                      setInteractionMode(selection);
                      setShowInteractionPicker(false);
                    }}
                  />
                </div>
                <div className="overflow-menu-item" role="none">
                  <button
                    className={`goal-mode-toggle overflow-submenu-trigger ${overflowSubmenu === "domain" ? "active" : ""}`}
                    onClick={() => setOverflowSubmenu((c) => (c === "domain" ? null : "domain"))}
                    role="menuitem"
                    aria-haspopup="menu"
                    aria-expanded={overflowSubmenu === "domain"}
                  >
                    <span className="overflow-submenu-trigger-content">
                      <span className="goal-mode-toggle-text">
                        <span className="goal-mode-label">
                          {t("devices.panel.domain", {
                            domain: t(TASK_DOMAIN_LABEL_KEYS[taskDomain]),
                          })}
                        </span>
                      </span>
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        className="overflow-submenu-chevron"
                      >
                        <path d="M9 6l6 6-6 6" />
                      </svg>
                    </span>
                  </button>
                </div>
                {overflowSubmenu && (
                  <div
                    className="overflow-submenu-panel dp-overflow-submenu dp-overflow-dropdown-solid"
                    role="menu"
                  >
                    <div className="overflow-submenu-header">
                      <span className="overflow-submenu-title">
                        {overflowSubmenu === "domain"
                          ? t("devices.panel.domainHeading")
                          : t("devices.panel.accessProfile")}
                      </span>
                    </div>
                    {overflowSubmenu === "profile" ? (
                      <>
                        <button
                          type="button"
                          className={`overflow-submenu-option ${!accessProfileId ? "active" : ""}`}
                          onClick={() => {
                            setAccessProfileId(undefined);
                            setOverflowSubmenu(null);
                          }}
                          role="menuitemradio"
                          aria-checked={!accessProfileId}
                        >
                          <span>{t("devices.panel.configuredDefault")}</span>
                          {!accessProfileId && (
                            <svg
                              width="14"
                              height="14"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              className="check-icon"
                            >
                              <path d="M20 6L9 17l-5-5" />
                            </svg>
                          )}
                        </button>
                        {[...BUILTIN_ACCESS_PROFILES, ...accessProfiles].map((profile) => {
                          const selected = accessProfileId === profile.id;
                          return (
                            <button
                              key={profile.id}
                              type="button"
                              className={`overflow-submenu-option ${selected ? "active" : ""}`}
                              onClick={() => {
                                setAccessProfileId(profile.id);
                                setOverflowSubmenu(null);
                              }}
                              role="menuitemradio"
                              aria-checked={selected}
                              title={localizedAccessProfileDescription(language, profile)}
                            >
                              <span>{localizedAccessProfileOptionLabel(language, profile)}</span>
                              {selected && (
                                <svg
                                  width="14"
                                  height="14"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="2"
                                  className="check-icon"
                                >
                                  <path d="M20 6L9 17l-5-5" />
                                </svg>
                              )}
                            </button>
                          );
                        })}
                      </>
                    ) : (
                      TASK_DOMAIN_ORDER.map((value) => {
                        const label = t(TASK_DOMAIN_LABEL_KEYS[value]);
                        const selected = taskDomain === value;
                        return (
                          <button
                            key={value}
                            type="button"
                            className={`overflow-submenu-option ${selected ? "active" : ""}`}
                            onClick={() => {
                              setTaskDomain(value);
                              setOverflowSubmenu(null);
                            }}
                            role="menuitemradio"
                            aria-checked={selected}
                          >
                            <span>{label}</span>
                            {selected && (
                              <svg
                                width="14"
                                height="14"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                className="check-icon"
                              >
                                <path d="M20 6L9 17l-5-5" />
                              </svg>
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
          <span className="dp-input-spacer" />
          <button
            type="button"
            className="dp-input-action-btn"
            disabled
            aria-label={t("devices.panel.voiceInput")}
            title={t("devices.panel.voiceUnavailable")}
          >
            <Mic size={20} />
          </button>
          <button
            type="button"
            className="dp-input-action-btn"
            onClick={() => void handleRunTask()}
            disabled={
              !activeDevice || submittingTask || !taskPrompt.trim() || remoteDispatchUnavailable
            }
            aria-label={t("devices.panel.sendTask")}
            title={
              remoteDispatchUnavailable
                ? t("devices.panel.remoteDispatchUnavailable")
                : t("devices.panel.sendTask")
            }
          >
            <Send size={20} />
          </button>
        </div>
        {remoteDispatchUnavailable && (
          <div role="status" className="dp-browser-capability-note">
            {t("devices.panel.remoteDispatchUnavailable")}
          </div>
        )}
      </div>

      {showRemoteFilePicker && activeDevice?.taskNodeId && remoteFilePickerContext && (
        <RemoteFilePicker
          nodeId={activeDevice.taskNodeId}
          deviceName={remoteFilePickerContext.deviceName}
          workspaces={remoteFilePickerContext.workspaces}
          onSelect={handleRemoteFilesSelected}
          onCancel={() => {
            setShowRemoteFilePicker(false);
            setRemoteFilePickerContext(null);
          }}
        />
      )}

      <div ref={tasksRef} className="dp-section">
        <div className="dp-section-header">
          <span className="dp-section-label">{t("devices.panel.runningTasks")}</span>
          <div className="dp-filter-row">
            <button
              className={`dp-filter-chip${taskFilter === "selected" ? " active" : ""}`}
              onClick={() => setTaskFilter("selected")}
            >
              {t("devices.panel.filter.selected")}
            </button>
            <button
              className={`dp-filter-chip${taskFilter === "all" ? " active" : ""}`}
              onClick={() => setTaskFilter("all")}
            >
              {t("devices.panel.filter.all")}
            </button>
            <button
              className={`dp-filter-chip${taskFilter === "attention" ? " active" : ""}`}
              onClick={() => setTaskFilter("attention")}
            >
              {t("devices.panel.filter.attention")}
            </button>
          </div>
        </div>

        {deviceTasks.length > 0 ? (
          <div className="dp-tasks-container expanded">
            <div className="dp-task-feed-meta">
              {t("devices.panel.showing", { label: taskCountLabel })}
            </div>
            <div className="dp-tasks-grid">
              {deviceTasks.map((task) => {
                const badge = getTaskBadge(task, language);
                const taskDevice = resolveTaskDevice(task);
                return (
                  <button
                    key={task.id}
                    className="dp-task-card"
                    onClick={() =>
                      onOpenTask(
                        task.id,
                        taskDevice
                          ? { deviceId: taskDevice.id, deviceName: taskDevice.name }
                          : undefined,
                      )
                    }
                  >
                    <span className="dp-task-title">{task.title || task.prompt}</span>
                    <div className="dp-task-detail-row">
                      <span className="dp-task-device-badge">
                        {taskDevice?.name || t("devices.panel.thisDevice")}
                      </span>
                      {isTaskAttention(task) ? (
                        <span className="dp-task-inline-alert">
                          {localizeOutcomeFollowUp(
                            language,
                            describeOutcomeFollowUp(task, classifyRunOutcome(task)),
                          ) || t("devices.panel.waitingForInput")}
                        </span>
                      ) : null}
                    </div>
                    <div className="dp-task-meta">
                      <span className={`dp-task-badge ${badge.className}`}>
                        {badge.icon}
                        {badge.label}
                      </span>
                      <span className="dp-task-time">
                        {formatRelativeTime(task.updatedAt, language)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="dp-placeholder">
            {taskFilter === "attention"
              ? t("devices.panel.noAttentionTasks")
              : activeDevice
                ? t("devices.panel.noTasksForSelection")
                : t("devices.panel.selectDeviceForTasks")}
          </div>
        )}
      </div>

      <div ref={devicesRef} className="dp-section">
        <div className="dp-section-header">
          <span className="dp-section-label">{t("devices.panel.devicesSection")}</span>
          <button className="dp-section-link" onClick={() => setOverlay({ type: "pairing" })}>
            {t("devices.panel.addNewDevice")}
          </button>
        </div>
        {remoteDevices.length > 0 ? (
          <div className="dp-devices-list">
            {remoteDevices.map((device) => {
              const summary = summaries[device.id];
              const isActive = device.id === activeDevice?.id;
              const actionBusy = busyActionKey?.endsWith(device.id);
              const attentionLabel = deviceAttentionLabel(device.attentionState, language);
              return (
                <div
                  key={device.id}
                  className={`dp-device-card${isActive ? " active" : ""}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedDeviceId(device.id)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      setSelectedDeviceId(device.id);
                    }
                  }}
                >
                  <div className="dp-device-icon">
                    {getPlatformVisualIcon(
                      device.platform,
                      "dp-device-svg",
                      undefined,
                      device.name,
                    )}
                  </div>
                  <div className="dp-device-content">
                    <div className="dp-device-topline">
                      <div className="dp-device-heading">
                        <span className="dp-device-name">{device.name}</span>
                        <div className="dp-device-chip-row">
                          <span className="dp-purpose-chip subtle">
                            {purposeLabel(device.purpose, language)}
                          </span>
                          <span className="dp-device-chip">{device.transport}</span>
                          {attentionLabel ? (
                            <span className={`dp-device-chip attention-${device.attentionState}`}>
                              {attentionLabel}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <div className="dp-device-status-wrapper">
                        <span
                          className={`dp-status-dot ${device.status === "connected" || device.role === "local" ? "online" : "off"}`}
                        />
                        <span
                          className={`dp-device-status ${device.status === "connected" || device.role === "local" ? "online" : "off"}`}
                        >
                          {device.role === "local"
                            ? t("devices.panel.thisDevice")
                            : deviceConnectionLabel(device, language)}
                        </span>
                      </div>
                    </div>
                    <div className="dp-device-stats">
                      <div className="dp-device-stat">
                        <strong>{device.activeRunCount || 0}</strong>
                        <span>{t("devices.panel.activeRuns")}</span>
                      </div>
                      <div className="dp-device-stat">
                        <strong>{device.storageSummary?.workspaceCount || 0}</strong>
                        <span>{t("devices.panel.workspaces")}</span>
                      </div>
                      <div className="dp-device-stat">
                        <strong>{device.appsSummary?.channelsEnabled || 0}</strong>
                        <span>{t("devices.panel.appsOn")}</span>
                      </div>
                      <div className="dp-device-stat">
                        <strong>
                          {device.lastSeenAt
                            ? formatRelativeTime(device.lastSeenAt, language)
                            : t("devices.panel.noSync")}
                        </strong>
                        <span>{t("devices.panel.lastSeen")}</span>
                      </div>
                    </div>
                    <div className="dp-device-footer">
                      {summary?.alerts?.length ? (
                        <div className="dp-device-alert-strip">{summary.alerts[0].title}</div>
                      ) : (
                        <div className="dp-device-hint">{t("devices.panel.selectDeviceHint")}</div>
                      )}
                      <div className="dp-device-actions">
                        {device.role === "remote" ? (
                          device.status === "connected" ? (
                            <button
                              type="button"
                              className="dp-ghost-btn"
                              onClick={(event) => {
                                event.stopPropagation();
                                void handleDisconnectDevice(device.id);
                              }}
                              disabled={actionBusy}
                            >
                              <Unplug size={14} />
                              {t("devices.panel.disconnect")}
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="dp-ghost-btn"
                              onClick={(event) => {
                                event.stopPropagation();
                                void handleConnectDevice(device.id);
                              }}
                              disabled={actionBusy}
                            >
                              <Plug2 size={14} />
                              {t("devices.panel.connect")}
                            </button>
                          )
                        ) : null}
                        <button
                          type="button"
                          className="dp-ghost-btn"
                          onClick={(event) => {
                            event.stopPropagation();
                            setOverlay({ type: "apps", deviceId: device.id });
                          }}
                        >
                          <AppWindow size={14} />
                          {t("devices.panel.openApps")}
                        </button>
                        <button
                          type="button"
                          className="dp-ghost-btn"
                          onClick={(event) => {
                            event.stopPropagation();
                            setOverlay({ type: "storage", deviceId: device.id });
                          }}
                        >
                          <HardDrive size={14} />
                          {t("devices.panel.storage")}
                        </button>
                        <button
                          type="button"
                          className="dp-ghost-btn"
                          onClick={(event) => {
                            event.stopPropagation();
                            setOverlay({ type: "details", deviceId: device.id });
                          }}
                        >
                          <Activity size={14} />
                          {t("devices.panel.details")}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="dp-placeholder">{t("devices.panel.noDevices")}</div>
        )}
      </div>

      {!isBrowserHost() &&
        activeDevice?.role === "remote" &&
        activeDevice.status === "connected" && (
          <AlwaysOnDeviceBrowser key={activeDevice.id} device={activeDevice} />
        )}

      <div className="dp-support-grid">
        <section ref={appsRef} className="dp-support-card">
          <div className="dp-support-header">
            <div>
              <span className="dp-support-eyebrow">{t("devices.panel.appsAccounts")}</span>
              <h3>{activeDevice?.name || t("devices.panel.selectDevice")}</h3>
            </div>
            <button
              className="dp-section-link"
              disabled={!activeDevice}
              onClick={() =>
                activeDevice && setOverlay({ type: "apps", deviceId: activeDevice.id })
              }
            >
              {t("devices.panel.manage")}
            </button>
          </div>
          {activeSummary ? (
            <>
              <div className="dp-support-stats">
                <div>
                  <strong>{activeSummary.apps.channelsEnabled}</strong>
                  <span>{t("devices.panel.enabledApps")}</span>
                </div>
                <div>
                  <strong>{activeSummary.apps.channelsTotal}</strong>
                  <span>{t("devices.panel.totalApps")}</span>
                </div>
                <div>
                  <strong>{activeSummary.apps.accounts?.length || 0}</strong>
                  <span>{t("devices.panel.accounts")}</span>
                </div>
              </div>
              <div className="dp-support-list">
                {(activeSummary.apps.channels || []).slice(0, 3).map((channel: DeviceChannel) => (
                  <div key={channel.id} className="dp-support-row">
                    <div>
                      <strong>{channel.name}</strong>
                      <span>{channel.type}</span>
                    </div>
                    <span className={`dp-inline-status ${channel.enabled ? "ok" : "muted"}`}>
                      {channel.status ||
                        (channel.enabled
                          ? t("devices.panel.enabled")
                          : t("devices.panel.disabled"))}
                    </span>
                  </div>
                ))}
                {(activeSummary.apps.channels || []).length === 0 ? (
                  <div className="dp-placeholder compact">{t("devices.panel.noApps")}</div>
                ) : null}
              </div>
            </>
          ) : (
            <div className="dp-placeholder compact">{t("devices.panel.loadSummaryApps")}</div>
          )}
        </section>

        <section ref={storageRef} className="dp-support-card">
          <div className="dp-support-header">
            <div>
              <span className="dp-support-eyebrow">{t("devices.panel.alertsUpdates")}</span>
              <h3>{activeDevice?.name || t("devices.panel.selectDevice")}</h3>
            </div>
            <button
              className="dp-section-link"
              disabled={!activeDevice}
              onClick={() =>
                activeDevice && setOverlay({ type: "observer", deviceId: activeDevice.id })
              }
            >
              {t("devices.panel.monitor")}
            </button>
          </div>
          {activeSummary ? (
            <div className="dp-support-list">
              {activeSummary.alerts.slice(0, 4).map((alert) => (
                <div key={alert.id} className="dp-support-row">
                  <div>
                    <strong>{alert.title}</strong>
                    <span>{alert.description || alert.kind}</span>
                  </div>
                  <span className={`dp-inline-status level-${alert.level}`}>{alert.level}</span>
                </div>
              ))}
              {activeSummary.alerts.length === 0 ? (
                <div className="dp-placeholder compact">{t("devices.panel.noDiagnostics")}</div>
              ) : null}
            </div>
          ) : (
            <div className="dp-placeholder compact">{t("devices.panel.loadSummaryAlerts")}</div>
          )}
        </section>

        <section ref={alertsRef} className="dp-support-card">
          <div className="dp-support-header">
            <div>
              <span className="dp-support-eyebrow">{t("devices.panel.storageFiles")}</span>
              <h3>{activeDevice?.name || t("devices.panel.selectDevice")}</h3>
            </div>
            <button
              className="dp-section-link"
              disabled={!activeDevice}
              onClick={() =>
                activeDevice && setOverlay({ type: "storage", deviceId: activeDevice.id })
              }
            >
              {t("devices.panel.inspect")}
            </button>
          </div>
          {activeSummary ? (
            <>
              <div className="dp-support-stats">
                <div>
                  <strong>{activeSummary.storage.workspaceCount}</strong>
                  <span>{t("devices.panel.workspaces")}</span>
                </div>
                <div>
                  <strong>{activeSummary.storage.artifactCount}</strong>
                  <span>{t("devices.panel.artifacts")}</span>
                </div>
                <div>
                  <strong>{formatBytes(activeSummary.storage.freeBytes, language)}</strong>
                  <span>{t("devices.panel.freeSpace")}</span>
                </div>
              </div>
              <div className="dp-support-list">
                {activeSummary.storage.workspaceRoots.slice(0, 3).map((root) => (
                  <div key={root.id} className="dp-support-row">
                    <div>
                      <strong>{root.name}</strong>
                      <span>{root.path}</span>
                    </div>
                  </div>
                ))}
                {activeSummary.storage.workspaceRoots.length === 0 ? (
                  <div className="dp-placeholder compact">
                    {t("devices.panel.noWorkspaceRoots")}
                  </div>
                ) : null}
              </div>
            </>
          ) : (
            <div className="dp-placeholder compact">{t("devices.panel.loadSummaryStorage")}</div>
          )}
        </section>

        <section className="dp-support-card">
          <div className="dp-support-header">
            <div>
              <span className="dp-support-eyebrow">{t("devices.panel.resourceHealth")}</span>
              <h3>{activeDevice?.name || t("devices.panel.selectDevice")}</h3>
            </div>
            <button
              className="dp-section-link"
              disabled={!activeDevice}
              onClick={() =>
                activeDevice && setOverlay({ type: "details", deviceId: activeDevice.id })
              }
            >
              {t("devices.panel.hardware")}
            </button>
          </div>
          {activeSummary ? (
            <div className="dp-support-stats">
              <div>
                <strong>{deviceMetricLabel(activeSummary.device, "cpuUsage")}</strong>
                <span>{t("devices.panel.cpuLoad")}</span>
              </div>
              <div>
                <strong>{deviceMetricLabel(activeSummary.device, "memoryUsage")}</strong>
                <span>{t("devices.panel.memory")}</span>
              </div>
              <div>
                <strong>{deviceMetricLabel(activeSummary.device, "loadAverage")}</strong>
                <span>{t("devices.panel.loadAvg")}</span>
              </div>
            </div>
          ) : (
            <div className="dp-placeholder compact">{t("devices.panel.loadSummaryResources")}</div>
          )}
        </section>
      </div>

      <div className="dp-section">
        <div className="dp-section-header">
          <span className="dp-section-label">{t("devices.dispatch.heading")}</span>
        </div>
        {dispatchLoading ? (
          <div className="dispatch-loading">{t("bots.common.loading")}</div>
        ) : (
          (() => {
            const connectedChannels = dispatchChannels.filter((c) => c.status === "connected");
            const hasConnections = connectedChannels.length > 0;
            if (!hasConnections) {
              return (
                <div className="dispatch-onboarding">
                  <div className="dispatch-illustration">
                    <svg
                      width="160"
                      height="80"
                      viewBox="0 0 160 80"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden
                    >
                      <rect x="8" y="20" width="36" height="56" rx="4" />
                      <rect x="116" y="8" width="36" height="64" rx="4" />
                      <path
                        d="M44 48 Q80 24 116 48"
                        stroke="var(--color-error)"
                        strokeWidth="2"
                        strokeDasharray="4 3"
                      />
                    </svg>
                  </div>
                  <h2 className="dispatch-onboarding-title">
                    {t("devices.dispatch.title", { app: APP_NAME })}
                  </h2>
                  <p className="dispatch-onboarding-subtitle">
                    {t("devices.dispatch.subtitle", { app: APP_NAME })}
                  </p>
                  <div className="dispatch-feature-cards">
                    <div className="dispatch-feature-card">
                      <MessageCircle size={20} strokeWidth={2} className="dispatch-feature-icon" />
                      <p>{t("devices.dispatch.feature.walkie", { app: APP_NAME })}</p>
                    </div>
                    <div className="dispatch-feature-card">
                      <Send size={20} strokeWidth={2} className="dispatch-feature-icon" />
                      <p>{t("devices.dispatch.feature.send", { app: APP_NAME })}</p>
                    </div>
                    <div className="dispatch-feature-card">
                      <Clock size={20} strokeWidth={2} className="dispatch-feature-icon" />
                      <p>{t("devices.dispatch.feature.schedule", { app: APP_NAME })}</p>
                    </div>
                    <div className="dispatch-feature-card">
                      <Monitor size={20} strokeWidth={2} className="dispatch-feature-icon" />
                      <p>
                        {t("devices.dispatch.feature.awake", { app: APP_NAME })}{" "}
                        <button
                          type="button"
                          className="dispatch-link"
                          onClick={() => onOpenSettings?.("system")}
                        >
                          {t("devices.dispatch.learnMore")}
                        </button>
                      </p>
                    </div>
                  </div>
                  <span className="dispatch-section-label">
                    {t("devices.dispatch.connectChannel")}
                  </span>
                  <div className="dispatch-setup-cards">
                    {DISPATCH_CHANNELS.map(({ type, label, icon: Icon, settingsTab }) => {
                      const ch = dispatchChannels.find((c) => c.type === type);
                      const isConnected = ch?.status === "connected";
                      return (
                        <button
                          key={type}
                          type="button"
                          className="dispatch-setup-card"
                          onClick={() => onOpenSettings?.(settingsTab)}
                        >
                          <Icon size={20} strokeWidth={2} className="dispatch-setup-icon" />
                          <div className="dispatch-setup-card-content">
                            <strong>
                              {isConnected
                                ? t("devices.dispatch.connectedTo", { label })
                                : t("devices.dispatch.connectTo", { label })}
                            </strong>
                            <span>
                              {isConnected
                                ? t("devices.dispatch.sendTasksFrom", { label })
                                : t("devices.dispatch.linkAccount", { label })}
                            </span>
                          </div>
                          {isConnected ? (
                            <span className="dispatch-setup-badge connected">●</span>
                          ) : (
                            <span className="dispatch-setup-badge">+</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    className="dispatch-get-started-btn"
                    onClick={() => onOpenSettings?.("telegram")}
                  >
                    {t("devices.dispatch.getStarted")}
                  </button>
                  <p className="dispatch-disclaimer">
                    {t("devices.dispatch.disclaimer", { app: APP_NAME })}{" "}
                    <button
                      type="button"
                      className="dispatch-link"
                      onClick={() => onOpenSettings?.("system")}
                    >
                      {t("devices.dispatch.safeUse")}
                    </button>
                  </p>
                </div>
              );
            }
            return (
              <div className="dispatch-connected">
                <div className="dispatch-info-card">
                  <p>
                    <strong>{t("devices.dispatch.heading")}</strong>{" "}
                    {t("devices.dispatch.connectedInfo")}
                  </p>
                </div>
                <div className="dispatch-settings-list">
                  <div className="dispatch-settings-item">
                    <Monitor size={18} strokeWidth={2} />
                    <div>
                      <strong>{t("devices.dispatch.keepAwake")}</strong>
                      <span>{t("devices.dispatch.keepAwakeHint")}</span>
                    </div>
                    <label className="dispatch-toggle">
                      <input type="checkbox" defaultChecked={false} />
                      <span className="dispatch-toggle-slider" />
                    </label>
                  </div>
                </div>
                <div className="dp-section">
                  <span className="dp-section-label">{t("devices.dispatch.outputs")}</span>
                  <div className="dp-placeholder">
                    {t("devices.dispatch.outputsHint", { app: APP_NAME })}
                  </div>
                </div>
              </div>
            );
          })()
        )}
      </div>

      {overlay?.type === "pairing" ? (
        <DeviceConnectionOverlay onClose={() => setOverlay(null)} onRefresh={loadDevices} />
      ) : null}
      {overlay?.type === "details" && summaries[overlay.deviceId] ? (
        <DeviceDetailsDrawer
          summary={summaries[overlay.deviceId]}
          onClose={() => setOverlay(null)}
          onConnect={handleConnectDevice}
          onDisconnect={handleDisconnectDevice}
          onRemove={async (deviceId) => {
            await handleRemoveDevice(deviceId);
            setOverlay(null);
          }}
        />
      ) : null}
      {overlay?.type === "apps" && summaries[overlay.deviceId] ? (
        <AppsManagerModal
          summary={summaries[overlay.deviceId]}
          onClose={() => setOverlay(null)}
          onRefresh={loadDevices}
        />
      ) : null}
      {overlay?.type === "storage" && summaries[overlay.deviceId] ? (
        <StorageModal summary={summaries[overlay.deviceId]} onClose={() => setOverlay(null)} />
      ) : null}
      {overlay?.type === "observer" && summaries[overlay.deviceId] ? (
        <ObserverModal summary={summaries[overlay.deviceId]} onClose={() => setOverlay(null)} />
      ) : null}
    </div>
  );
}

function ModalShell({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="devices-onboarding-overlay" onClick={onClose}>
      <ModalDialog
        onClose={onClose}
        aria-label={title}
        className="devices-remote-modal"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="devices-remote-header">
          <div>
            <h2>{title}</h2>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          <button
            className="devices-remote-close"
            onClick={onClose}
            aria-label={t("devices.modal.close")}
          >
            <X size={18} />
          </button>
        </div>
        {children}
      </ModalDialog>
    </div>
  );
}

function DeviceConnectionOverlay({
  onClose,
  onRefresh,
}: {
  onClose: () => void;
  onRefresh: () => Promise<void>;
}) {
  const { t, language } = useTranslation();
  const [remoteDevices, setRemoteDevices] = useState<ManagedDevice[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [isCreatingNewDevice, setIsCreatingNewDevice] = useState(false);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [showToken, setShowToken] = useState(false);
  const [remoteUrl, setRemoteUrl] = useState("ws://127.0.0.1:18789");
  const [remoteToken, setRemoteToken] = useState("");
  const [remoteDeviceName, setRemoteDeviceName] = useState("CoWork Remote Client");
  const [purpose, setPurpose] = useState<ManagedDevice["purpose"]>("general");
  const [deviceStatus, setDeviceStatus] = useState<Record<string, RemoteGatewayStatus>>({});
  const [testResult, setTestResult] = useState<TestResult | null>(null);

  const populateForm = useCallback((device: ManagedDevice) => {
    setIsCreatingNewDevice(false);
    setSelectedDeviceId(device.id);
    setRemoteUrl(device.config?.url || "ws://127.0.0.1:18789");
    setRemoteToken(device.config?.token || "");
    setRemoteDeviceName(device.name || device.config?.deviceName || "CoWork Remote Client");
    setPurpose(device.purpose || "general");
    setTestResult(null);
  }, []);

  const loadRemoteDevices = useCallback(async () => {
    try {
      const [devicesResult, settingsData] = await Promise.all([
        window.electronAPI?.listManagedDevices?.(),
        window.electronAPI?.getControlPlaneSettings?.(),
      ]);
      const managedDevices =
        devicesResult?.ok && Array.isArray(devicesResult.devices)
          ? (devicesResult.devices as ManagedDevice[])
          : [];
      const remotes = reconcileRemoteDeviceNamesFromSettings(
        managedDevices,
        settingsData as ControlPlaneSettingsData | null | undefined,
      ).filter((device) => device.role === "remote");
      setRemoteDevices(remotes);
      setDeviceStatus(
        Object.fromEntries(
          remotes.map((device) => [
            device.id,
            { state: device.status as RemoteGatewayStatus["state"] },
          ]),
        ) as Record<string, RemoteGatewayStatus>,
      );
      // Show the first saved device by default, but not over a new device the user started.
      if (!selectedDeviceId && !isCreatingNewDevice && remotes[0]) {
        populateForm(remotes[0]);
      }
    } catch (error) {
      console.error("Failed to load managed remote devices:", error);
    } finally {
      setLoadingConfig(false);
    }
  }, [isCreatingNewDevice, populateForm, selectedDeviceId]);

  useEffect(() => {
    void loadRemoteDevices();
  }, [loadRemoteDevices]);

  const buildConfig = useCallback(
    (): RemoteGatewayConfig => ({
      url: remoteUrl.trim(),
      token: remoteToken.trim(),
      deviceName: remoteDeviceName.trim() || "CoWork Remote Client",
      autoReconnect: true,
      reconnectIntervalMs: 5000,
      maxReconnectAttempts: 10,
    }),
    [remoteDeviceName, remoteToken, remoteUrl],
  );

  const buildManagedDevice = useCallback(
    (id: string): ManagedDevice => ({
      id,
      name: remoteDeviceName.trim() || "CoWork Remote Client",
      role: "remote",
      purpose,
      transport: inferTransport(buildConfig()),
      status: deviceStatus[id]?.state || "disconnected",
      platform: "linux",
      taskNodeId: `remote-gateway:${id}`,
      config: buildConfig(),
      attentionState: "none",
      activeRunCount: 0,
      storageSummary: { workspaceCount: 0, artifactCount: 0 },
      appsSummary: {
        channelsTotal: 0,
        channelsEnabled: 0,
        workspacesTotal: 0,
        approvalsPending: 0,
        inputRequestsPending: 0,
      },
    }),
    [buildConfig, deviceStatus, purpose, remoteDeviceName],
  );

  const saveDevice = useCallback(
    async (connectAfterSave: boolean) => {
      const urlProblem = remoteGatewayUrlProblem(remoteUrl, getLanguage());
      if (urlProblem) {
        setTestResult({ success: false, message: urlProblem });
        return;
      }
      setSaving(true);
      setTestResult(null);
      try {
        const settings =
          (await window.electronAPI?.getControlPlaneSettings?.()) as ControlPlaneSettingsData | null;
        const nextId = selectedDeviceId || `remote-device:${Date.now()}`;
        const existingManaged = (settings?.managedDevices || []).filter(
          (device) => device.id !== LOCAL_MANAGED_DEVICE_ID,
        );
        const nextDevice = buildManagedDevice(nextId);
        const nextManagedDevices = upsertManagedRemoteDevice(existingManaged, nextDevice);
        const nextSavedDevices = nextManagedDevices
          .map((device) => toSavedRemoteDevice(device))
          .filter((device): device is SavedRemoteGatewayDevice => !!device);

        await window.electronAPI?.saveControlPlaneSettings?.({
          managedDevices: nextManagedDevices,
          savedRemoteDevices: nextSavedDevices,
          activeManagedDeviceId: nextId,
          activeRemoteDeviceId: nextId,
          remote: nextDevice.config,
        });
        // The device is saved now: if connecting fails, a retry updates it instead of adding
        // another copy. Selecting it also reloads the saved list.
        setSelectedDeviceId(nextId);
        setIsCreatingNewDevice(false);

        if (connectAfterSave) {
          const result = await window.electronAPI?.connectDevice?.(nextId);
          if (!result?.ok) {
            throw new Error(
              result?.error || translate(getLanguage(), "devices.remote.error.connectDevice"),
            );
          }
          await onRefresh();
          onClose();
          return;
        }

        await onRefresh();
        setSelectedDeviceId(nextId);
        setIsCreatingNewDevice(false);
        await loadRemoteDevices();
      } catch (error) {
        console.error("Failed to save remote device:", error);
        setTestResult({
          success: false,
          message:
            error instanceof Error
              ? error.message
              : translate(getLanguage(), "devices.remote.error.saveDevice"),
        });
      } finally {
        setSaving(false);
      }
    },
    [buildManagedDevice, loadRemoteDevices, onClose, onRefresh, remoteUrl, selectedDeviceId],
  );

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const result = await window.electronAPI?.testRemoteGatewayConnection?.(buildConfig());
      setTestResult(
        result?.ok
          ? {
              success: true,
              message: "",
              latencyMs: result.latencyMs,
            }
          : {
              success: false,
              message:
                result?.error || translate(getLanguage(), "devices.remote.test.unableConnect"),
            },
      );
    } catch (error) {
      console.error("Failed to test remote gateway connection:", error);
      setTestResult({
        success: false,
        message: translate(getLanguage(), "devices.remote.test.unableTest"),
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <ModalShell
      title={t("devices.remote.title")}
      subtitle={t("devices.remote.subtitle")}
      onClose={onClose}
    >
      {loadingConfig ? (
        <div className="devices-remote-loading">
          <RefreshCw size={18} className="dp-spin" />
          <span>{t("devices.remote.loading")}</span>
        </div>
      ) : (
        <>
          <RemoteDeviceControlVisual />

          {remoteDevices.length > 0 ? (
            <div className="devices-remote-saved">
              <div className="devices-remote-saved-header">
                <h3>{t("devices.remote.savedDevices")}</h3>
                <button
                  type="button"
                  className="devices-remote-link-btn"
                  onClick={() => {
                    setIsCreatingNewDevice(true);
                    setSelectedDeviceId(null);
                    setRemoteUrl("");
                    setRemoteToken("");
                    setRemoteDeviceName("");
                    setPurpose("general");
                    setTestResult(null);
                  }}
                >
                  {t("devices.remote.newDevice")}
                </button>
              </div>
              <div className="devices-remote-card-list">
                {remoteDevices.map((device) => (
                  <button
                    key={device.id}
                    type="button"
                    className={`devices-remote-card${device.id === selectedDeviceId ? " active" : ""}`}
                    onClick={() => populateForm(device)}
                  >
                    <div className="devices-remote-card-top">
                      <strong>{device.name}</strong>
                      <span
                        className={`devices-remote-card-badge ${
                          device.status === "connected" ? "connected" : "saved"
                        }`}
                      >
                        {deviceConnectionLabel(device, language)}
                      </span>
                    </div>
                    <span>{device.config?.url}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <div className="devices-remote-form-card">
            <div className="devices-remote-saved-header">
              <h3>
                {selectedDeviceId && !isCreatingNewDevice
                  ? t("devices.remote.deviceDetails")
                  : t("devices.remote.newDevice")}
              </h3>
            </div>

            <div className="devices-remote-field">
              <label htmlFor="devices-remote-name">{t("devices.remote.deviceName")}</label>
              <input
                id="devices-remote-name"
                type="text"
                value={remoteDeviceName}
                onChange={(event) => setRemoteDeviceName(event.target.value)}
                placeholder={t("devices.remote.deviceNamePlaceholder")}
              />
            </div>

            <div className="devices-remote-field">
              <label htmlFor="devices-purpose">{t("devices.remote.purpose")}</label>
              <select
                id="devices-purpose"
                value={purpose}
                onChange={(event) => setPurpose(event.target.value as ManagedDevice["purpose"])}
              >
                <option value="general">{t("devices.purpose.general")}</option>
                <option value="work">{t("devices.purpose.work")}</option>
                <option value="personal">{t("devices.purpose.personal")}</option>
                <option value="automation">{t("devices.purpose.automation")}</option>
                <option value="archive">{t("devices.purpose.archive")}</option>
                <option value="primary">{t("devices.purpose.primary")}</option>
              </select>
            </div>

            <div className="devices-remote-field">
              <label htmlFor="devices-remote-url">{t("devices.remote.gatewayUrl")}</label>
              <input
                id="devices-remote-url"
                type="text"
                value={remoteUrl}
                onChange={(event) => setRemoteUrl(event.target.value)}
                placeholder="wss://your-remote-host:18789"
              />
            </div>

            <div className="devices-remote-field">
              <label htmlFor="devices-remote-token">{t("devices.remote.token")}</label>
              <div className="devices-remote-token-row">
                <input
                  id="devices-remote-token"
                  type={showToken ? "text" : "password"}
                  value={remoteToken}
                  onChange={(event) => setRemoteToken(event.target.value)}
                  placeholder={t("devices.remote.tokenPlaceholder")}
                />
                <button
                  type="button"
                  className="devices-remote-inline-btn"
                  onClick={() => setShowToken((value) => !value)}
                >
                  {showToken ? t("devices.remote.hide") : t("devices.remote.show")}
                </button>
              </div>
            </div>

            {testResult ? (
              <div
                className={`devices-remote-feedback ${testResult.success ? "success" : "error"}`}
              >
                {testResult.success
                  ? testResult.latencyMs
                    ? t("devices.remote.test.successLatency", {
                        latency: testResult.latencyMs,
                      })
                    : t("devices.remote.test.success")
                  : testResult.message}
              </div>
            ) : null}

            <div className="devices-remote-actions">
              <button
                className="dp-secondary-btn"
                onClick={handleTestConnection}
                disabled={testing || !remoteUrl.trim() || !remoteToken.trim()}
              >
                {testing ? t("devices.remote.testing") : t("devices.remote.testConnection")}
              </button>
              <button
                className="dp-secondary-btn"
                onClick={() => void saveDevice(false)}
                disabled={saving || !remoteUrl.trim() || !remoteToken.trim()}
              >
                {saving
                  ? t("devices.remote.saving")
                  : selectedDeviceId
                    ? t("devices.remote.updateDevice")
                    : t("devices.remote.addDevice")}
              </button>
              <button
                className="dp-primary-btn"
                onClick={() => void saveDevice(true)}
                disabled={saving || !remoteUrl.trim() || !remoteToken.trim()}
              >
                {saving ? t("devices.remote.working") : t("devices.remote.connectDevice")}
              </button>
            </div>
          </div>
        </>
      )}
    </ModalShell>
  );
}

function DeviceDetailsDrawer({
  summary,
  onClose,
  onConnect,
  onDisconnect,
  onRemove,
}: {
  summary: ManagedDeviceSummary;
  onClose: () => void;
  onConnect: (deviceId: string) => Promise<void>;
  onDisconnect: (deviceId: string) => Promise<void>;
  onRemove: (deviceId: string) => Promise<void>;
}) {
  const { t, language } = useTranslation();
  const { device } = summary;
  return (
    <div className="dp-drawer-overlay" onClick={onClose}>
      <ModalDialog
        onClose={onClose}
        aria-label={t("devices.details.aria", { name: device.name })}
        className="dp-drawer"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="dp-drawer-header">
          <div>
            <span className="dp-support-eyebrow">{t("devices.details.eyebrow")}</span>
            <h2>{device.name}</h2>
          </div>
          <button
            className="devices-remote-close"
            onClick={onClose}
            aria-label={t("devices.details.closeDrawer")}
          >
            <X size={18} />
          </button>
        </div>

        <div className="dp-drawer-actions">
          {device.role === "remote" ? (
            device.status === "connected" ? (
              <button className="dp-secondary-btn" onClick={() => void onDisconnect(device.id)}>
                <Unplug size={14} />
                {t("devices.panel.disconnect")}
              </button>
            ) : (
              <button className="dp-primary-btn" onClick={() => void onConnect(device.id)}>
                <Plug2 size={14} />
                {t("devices.panel.connect")}
              </button>
            )
          ) : null}
          {device.role === "remote" ? (
            <button className="dp-secondary-btn danger" onClick={() => void onRemove(device.id)}>
              <Trash2 size={14} />
              {t("devices.details.removeDevice")}
            </button>
          ) : null}
        </div>

        <div className="dp-detail-grid">
          <DetailBlock
            icon={<Wifi size={14} />}
            label={t("devices.details.status")}
            value={deviceConnectionLabel(device, language)}
          />
          <DetailBlock
            icon={<ShieldCheck size={14} />}
            label={t("devices.details.purpose")}
            value={purposeLabel(device.purpose, language)}
          />
          <DetailBlock
            icon={<Server size={14} />}
            label={t("devices.details.transport")}
            value={device.transport}
          />
          <DetailBlock
            icon={<Activity size={14} />}
            label={t("devices.details.version")}
            value={device.version || t("devices.details.unknown")}
          />
          <DetailBlock
            icon={<Cpu size={14} />}
            label={t("devices.details.platform")}
            value={device.platform}
          />
          <DetailBlock
            icon={<Bell size={14} />}
            label={t("devices.details.lastSeen")}
            value={
              device.lastSeenAt
                ? formatRelativeTime(device.lastSeenAt, language)
                : t("devices.details.notYet")
            }
          />
        </div>

        <div className="dp-drawer-section">
          <h3>{t("devices.details.runtime")}</h3>
          <div className="dp-code-list">
            <code>{summary.runtime?.cwd || t("devices.details.noRuntimeSnapshot")}</code>
            <code>{summary.runtime?.userDataDir || t("devices.details.noUserDataPath")}</code>
            <code>{`profile:${summary.runtime?.activeProfileId || "default"}`}</code>
            <code>{device.config?.url || t("devices.details.localDevice")}</code>
          </div>
        </div>

        <div className="dp-drawer-section">
          <h3>{t("devices.details.diagnostics")}</h3>
          <div className="dp-support-list">
            <div className="dp-support-row">
              <div>
                <strong>{summary.tasks.active}</strong>
                <span>{t("devices.details.activeRuns")}</span>
              </div>
            </div>
            <div className="dp-support-row">
              <div>
                <strong>{summary.apps.approvalsPending}</strong>
                <span>{t("devices.details.approvalsPending")}</span>
              </div>
            </div>
            <div className="dp-support-row">
              <div>
                <strong>{summary.apps.inputRequestsPending}</strong>
                <span>{t("devices.details.inputRequestsPending")}</span>
              </div>
            </div>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}

function DetailBlock({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <div className="dp-detail-block">
      <span className="dp-detail-label">
        {icon}
        {label}
      </span>
      <strong>{value}</strong>
    </div>
  );
}

export type AppsChannelType = "whatsapp" | "telegram" | "slack" | "teams" | "email";
type SecurityModeOption = "pairing" | "allowlist" | "open";

type ChannelDraftState = {
  name: string;
  /** True while the field still shows the localized default offered for this channel type. */
  usesDefaultName: boolean;
  securityMode: SecurityModeOption;
  telegramBotToken: string;
  whatsappAllowedNumbers: string;
  whatsappSelfChatMode: boolean;
  whatsappResponsePrefix: string;
  slackBotToken: string;
  slackAppToken: string;
  slackSigningSecret: string;
  teamsAppId: string;
  teamsAppPassword: string;
  teamsTenantId: string;
  teamsWebhookPort: string;
  emailProtocol: "imap-smtp" | "loom";
  emailAddress: string;
  emailPassword: string;
  emailImapHost: string;
  emailImapPort: string;
  emailSmtpHost: string;
  emailSmtpPort: string;
  emailDisplayName: string;
  emailLoomBaseUrl: string;
  emailLoomAccessToken: string;
  emailLoomIdentity: string;
  emailLoomMailboxFolder: string;
};

const EMPTY_CHANNEL_DRAFT: ChannelDraftState = {
  name: "",
  usesDefaultName: false,
  securityMode: "pairing",
  telegramBotToken: "",
  whatsappAllowedNumbers: "",
  whatsappSelfChatMode: true,
  whatsappResponsePrefix: "🤖",
  slackBotToken: "",
  slackAppToken: "",
  slackSigningSecret: "",
  teamsAppId: "",
  teamsAppPassword: "",
  teamsTenantId: "",
  teamsWebhookPort: "3978",
  emailProtocol: "imap-smtp",
  emailAddress: "",
  emailPassword: "",
  emailImapHost: "",
  emailImapPort: "993",
  emailSmtpHost: "",
  emailSmtpPort: "587",
  emailDisplayName: "",
  emailLoomBaseUrl: "",
  emailLoomAccessToken: "",
  emailLoomIdentity: "",
  emailLoomMailboxFolder: "INBOX",
};

const BASE_CHANNEL_NAMES: Record<AppsChannelType, string> = {
  whatsapp: "WhatsApp",
  telegram: "Telegram",
  slack: "Slack Bot",
  teams: "Teams Bot",
  email: "Email",
};

function defaultChannelName(type: AppsChannelType, language: SupportedLanguage = "en"): string {
  return translate(language, `devices.apps.defaultName.${type}` as CatalogStringKey);
}

export function buildChannelDraft(
  type: AppsChannelType,
  language: SupportedLanguage = "en",
): ChannelDraftState {
  return {
    ...EMPTY_CHANNEL_DRAFT,
    name: defaultChannelName(type, language),
    usesDefaultName: true,
  };
}

function parseListInput(value: string): string[] | undefined {
  const values = value
    .split(/[\n,]/)
    .map((entry) => entry.trim())
    .filter(Boolean);
  return values.length > 0 ? values : undefined;
}

function toOptionalNumber(value: string): number | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function getChannelSetupHint(
  type: AppsChannelType,
  draft: ChannelDraftState,
  language: SupportedLanguage = "en",
): string {
  switch (type) {
    case "whatsapp":
      return translate(language, "devices.apps.hint.whatsapp");
    case "telegram":
      return translate(language, "devices.apps.hint.telegram");
    case "slack":
      return translate(language, "devices.apps.hint.slack");
    case "teams":
      return translate(language, "devices.apps.hint.teams");
    case "email":
      return translate(
        language,
        draft.emailProtocol === "loom"
          ? "devices.apps.hint.emailLoom"
          : "devices.apps.hint.emailImap",
      );
  }
}

function validateChannelDraft(
  type: AppsChannelType,
  draft: ChannelDraftState,
  language: SupportedLanguage = "en",
): string | null {
  if (!draft.name.trim()) return translate(language, "devices.apps.error.nameRequired");
  switch (type) {
    case "telegram":
      return draft.telegramBotToken.trim()
        ? null
        : translate(language, "devices.apps.error.telegramToken");
    case "slack":
      if (!draft.slackBotToken.trim()) {
        return translate(language, "devices.apps.error.slackBotToken");
      }
      if (!draft.slackAppToken.trim()) {
        return translate(language, "devices.apps.error.slackAppToken");
      }
      return null;
    case "teams":
      if (!draft.teamsAppId.trim()) {
        return translate(language, "devices.apps.error.teamsAppId");
      }
      if (!draft.teamsAppPassword.trim()) {
        return translate(language, "devices.apps.error.teamsAppPassword");
      }
      return null;
    case "email":
      if (draft.emailProtocol === "loom") {
        if (!draft.emailLoomBaseUrl.trim()) {
          return translate(language, "devices.apps.error.loomBaseUrl");
        }
        if (!draft.emailLoomAccessToken.trim()) {
          return translate(language, "devices.apps.error.loomAccessToken");
        }
        return null;
      }
      if (!draft.emailAddress.trim()) {
        return translate(language, "devices.apps.error.emailAddress");
      }
      if (!draft.emailPassword.trim()) {
        return translate(language, "devices.apps.error.emailPassword");
      }
      if (!draft.emailImapHost.trim()) {
        return translate(language, "devices.apps.error.imapHost");
      }
      if (!draft.emailSmtpHost.trim()) {
        return translate(language, "devices.apps.error.smtpHost");
      }
      return null;
    case "whatsapp":
    default:
      return null;
  }
}

export function buildChannelCreateParams(type: AppsChannelType, draft: ChannelDraftState) {
  const securityConfig = { mode: draft.securityMode };
  const name = draft.usesDefaultName ? BASE_CHANNEL_NAMES[type] : draft.name.trim();

  switch (type) {
    case "whatsapp":
      return {
        type,
        name,
        enabled: true,
        securityConfig,
        config: {
          allowedNumbers: parseListInput(draft.whatsappAllowedNumbers),
          selfChatMode: draft.whatsappSelfChatMode,
          responsePrefix: draft.whatsappResponsePrefix.trim() || "🤖",
        },
      };
    case "telegram":
      return {
        type,
        name,
        enabled: true,
        securityConfig,
        config: { botToken: draft.telegramBotToken.trim() },
      };
    case "slack":
      return {
        type,
        name,
        enabled: true,
        securityConfig,
        config: {
          botToken: draft.slackBotToken.trim(),
          appToken: draft.slackAppToken.trim(),
          ...(draft.slackSigningSecret.trim()
            ? { signingSecret: draft.slackSigningSecret.trim() }
            : {}),
        },
      };
    case "teams":
      return {
        type,
        name,
        enabled: true,
        securityConfig,
        config: {
          appId: draft.teamsAppId.trim(),
          appPassword: draft.teamsAppPassword.trim(),
          ...(draft.teamsTenantId.trim() ? { tenantId: draft.teamsTenantId.trim() } : {}),
          ...(toOptionalNumber(draft.teamsWebhookPort) !== undefined
            ? { webhookPort: toOptionalNumber(draft.teamsWebhookPort) }
            : {}),
        },
      };
    case "email":
      if (draft.emailProtocol === "loom") {
        return {
          type,
          name,
          enabled: true,
          securityConfig,
          config: {
            protocol: "loom",
            loomBaseUrl: draft.emailLoomBaseUrl.trim(),
            loomAccessToken: draft.emailLoomAccessToken.trim(),
            ...(draft.emailLoomIdentity.trim()
              ? { loomIdentity: draft.emailLoomIdentity.trim() }
              : {}),
            ...(draft.emailLoomMailboxFolder.trim()
              ? { mailbox: draft.emailLoomMailboxFolder.trim() }
              : {}),
            ...(draft.emailDisplayName.trim()
              ? { displayName: draft.emailDisplayName.trim() }
              : {}),
          },
        };
      }
      return {
        type,
        name,
        enabled: true,
        securityConfig,
        config: {
          protocol: "imap-smtp",
          email: draft.emailAddress.trim(),
          password: draft.emailPassword.trim(),
          imapHost: draft.emailImapHost.trim(),
          smtpHost: draft.emailSmtpHost.trim(),
          ...(toOptionalNumber(draft.emailImapPort) !== undefined
            ? { imapPort: toOptionalNumber(draft.emailImapPort) }
            : {}),
          ...(toOptionalNumber(draft.emailSmtpPort) !== undefined
            ? { smtpPort: toOptionalNumber(draft.emailSmtpPort) }
            : {}),
          ...(draft.emailDisplayName.trim() ? { displayName: draft.emailDisplayName.trim() } : {}),
        },
      };
  }
}

function AppsManagerModal({
  summary,
  onClose,
  onRefresh,
}: {
  summary: ManagedDeviceSummary;
  onClose: () => void;
  onRefresh: () => Promise<void>;
}) {
  const { t, language } = useTranslation();
  const { device } = summary;
  const [channels, setChannels] = useState<DeviceChannel[]>(summary.apps.channels || []);
  const [accounts, setAccounts] = useState<DeviceAccount[]>(summary.apps.accounts || []);
  const [loading, setLoading] = useState(false);
  const [workingKey, setWorkingKey] = useState<string | null>(null);
  const [newChannelType, setNewChannelType] = useState<AppsChannelType>("whatsapp");
  const [draft, setDraft] = useState<ChannelDraftState>(() =>
    buildChannelDraft("whatsapp", getLanguage()),
  );
  const [formError, setFormError] = useState<string | null>(null);

  const loadApps = useCallback(async () => {
    setLoading(true);
    try {
      const [channelsResult, accountsResult] = await Promise.all([
        window.electronAPI?.deviceProxyRequest?.({
          deviceId: device.id,
          method: "channel.list",
        }),
        window.electronAPI?.deviceProxyRequest?.({
          deviceId: device.id,
          method: "account.list",
          params: { includeSecrets: false },
        }),
      ]);
      if (channelsResult?.ok) {
        const payload = channelsResult.payload as { channels?: DeviceChannel[] } | undefined;
        setChannels(Array.isArray(payload?.channels) ? payload.channels : []);
      }
      if (accountsResult?.ok) {
        const payload = accountsResult.payload as { accounts?: DeviceAccount[] } | undefined;
        setAccounts(Array.isArray(payload?.accounts) ? payload.accounts : []);
      }
    } catch (error) {
      console.error(`Failed to load apps for ${device.id}:`, error);
    } finally {
      setLoading(false);
    }
  }, [device.id]);

  useEffect(() => {
    void loadApps();
  }, [loadApps]);

  const runChannelAction = useCallback(
    async (channelId: string, method: string, params?: unknown) => {
      setWorkingKey(`${method}:${channelId}`);
      try {
        await window.electronAPI?.deviceProxyRequest?.({
          deviceId: device.id,
          method,
          params: params || { channelId },
        });
        await loadApps();
        await onRefresh();
      } catch (error) {
        console.error(`Failed to run ${method} on ${channelId}:`, error);
      } finally {
        setWorkingKey(null);
      }
    },
    [device.id, loadApps, onRefresh],
  );

  const handleAddChannel = async () => {
    const validationError = validateChannelDraft(newChannelType, draft, getLanguage());
    if (validationError) {
      setFormError(validationError);
      return;
    }
    setWorkingKey("channel:create");
    setFormError(null);
    try {
      await window.electronAPI?.deviceProxyRequest?.({
        deviceId: device.id,
        method: "channel.create",
        params: buildChannelCreateParams(newChannelType, draft),
      });
      setDraft(buildChannelDraft(newChannelType, getLanguage()));
      await loadApps();
      await onRefresh();
    } catch (error) {
      console.error("Failed to add channel:", error);
      setFormError(
        error instanceof Error ? error.message : translate(getLanguage(), "devices.apps.failedAdd"),
      );
    } finally {
      setWorkingKey(null);
    }
  };

  return (
    <ModalShell
      title={t("devices.apps.title", { name: device.name })}
      subtitle={t("devices.apps.subtitle")}
      onClose={onClose}
    >
      <div className="dp-modal-section">
        <div className="devices-remote-saved-header">
          <h3>{t("devices.apps.connections")}</h3>
          <button className="devices-remote-link-btn" onClick={() => void loadApps()}>
            {loading ? t("devices.apps.refreshing") : t("devices.apps.refresh")}
          </button>
        </div>

        <div className="dp-channel-builder">
          <div className="dp-inline-form dp-channel-builder-top">
            <select
              value={newChannelType}
              onChange={(event) => {
                const nextType = event.target.value as AppsChannelType;
                setNewChannelType(nextType);
                setDraft(buildChannelDraft(nextType, getLanguage()));
                setFormError(null);
              }}
            >
              <option value="whatsapp">WhatsApp</option>
              <option value="telegram">Telegram</option>
              <option value="slack">Slack</option>
              <option value="teams">Teams</option>
              <option value="email">{t("devices.apps.channel.email")}</option>
            </select>
            <input
              type="text"
              value={draft.name}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  name: event.target.value,
                  usesDefaultName: false,
                }))
              }
              placeholder={t("devices.apps.connectionName")}
            />
            <select
              value={draft.securityMode}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  securityMode: event.target.value as SecurityModeOption,
                }))
              }
            >
              <option value="pairing">{t("devices.apps.pairingMode")}</option>
              <option value="allowlist">{t("devices.apps.allowlist")}</option>
              <option value="open">{t("devices.apps.open")}</option>
            </select>
          </div>

          <p className="dp-channel-builder-hint">
            {getChannelSetupHint(newChannelType, draft, language)}
          </p>

          {newChannelType === "whatsapp" ? (
            <div className="dp-channel-fields">
              <label className="devices-remote-field">
                <span>{t("devices.apps.allowedNumbers")}</span>
                <textarea
                  value={draft.whatsappAllowedNumbers}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      whatsappAllowedNumbers: event.target.value,
                    }))
                  }
                  placeholder="+15551234567, +905551112233"
                  rows={3}
                />
              </label>
              <label className="devices-remote-field">
                <span>{t("devices.apps.responsePrefix")}</span>
                <input
                  type="text"
                  value={draft.whatsappResponsePrefix}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      whatsappResponsePrefix: event.target.value,
                    }))
                  }
                  placeholder="🤖"
                />
              </label>
              <label className="dp-checkbox-row">
                <input
                  type="checkbox"
                  checked={draft.whatsappSelfChatMode}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      whatsappSelfChatMode: event.target.checked,
                    }))
                  }
                />
                <span>{t("devices.apps.selfChatMode")}</span>
              </label>
            </div>
          ) : null}

          {newChannelType === "telegram" ? (
            <div className="dp-channel-fields">
              <label className="devices-remote-field">
                <span>{t("devices.apps.botToken")}</span>
                <input
                  type="password"
                  value={draft.telegramBotToken}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      telegramBotToken: event.target.value,
                    }))
                  }
                  placeholder="123456:ABC..."
                />
              </label>
            </div>
          ) : null}

          {newChannelType === "slack" ? (
            <div className="dp-channel-fields">
              <label className="devices-remote-field">
                <span>{t("devices.apps.botToken")}</span>
                <input
                  type="password"
                  value={draft.slackBotToken}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, slackBotToken: event.target.value }))
                  }
                  placeholder="xoxb-..."
                />
              </label>
              <label className="devices-remote-field">
                <span>{t("devices.apps.appToken")}</span>
                <input
                  type="password"
                  value={draft.slackAppToken}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, slackAppToken: event.target.value }))
                  }
                  placeholder="xapp-..."
                />
              </label>
              <label className="devices-remote-field">
                <span>{t("devices.apps.signingSecret")}</span>
                <input
                  type="password"
                  value={draft.slackSigningSecret}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      slackSigningSecret: event.target.value,
                    }))
                  }
                  placeholder={t("devices.apps.optional")}
                />
              </label>
            </div>
          ) : null}

          {newChannelType === "teams" ? (
            <div className="dp-channel-fields">
              <label className="devices-remote-field">
                <span>{t("devices.apps.appId")}</span>
                <input
                  type="text"
                  value={draft.teamsAppId}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, teamsAppId: event.target.value }))
                  }
                  placeholder={t("devices.apps.microsoftAppId")}
                />
              </label>
              <label className="devices-remote-field">
                <span>{t("devices.apps.appPassword")}</span>
                <input
                  type="password"
                  value={draft.teamsAppPassword}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      teamsAppPassword: event.target.value,
                    }))
                  }
                  placeholder={t("devices.apps.microsoftAppPassword")}
                />
              </label>
              <label className="devices-remote-field">
                <span>{t("devices.apps.tenantId")}</span>
                <input
                  type="text"
                  value={draft.teamsTenantId}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, teamsTenantId: event.target.value }))
                  }
                  placeholder={t("devices.apps.optional")}
                />
              </label>
              <label className="devices-remote-field">
                <span>{t("devices.apps.webhookPort")}</span>
                <input
                  type="text"
                  value={draft.teamsWebhookPort}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, teamsWebhookPort: event.target.value }))
                  }
                  placeholder="3978"
                />
              </label>
            </div>
          ) : null}

          {newChannelType === "email" ? (
            <div className="dp-channel-fields">
              <label className="devices-remote-field">
                <span>{t("devices.apps.protocol")}</span>
                <select
                  value={draft.emailProtocol}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      emailProtocol: event.target.value as "imap-smtp" | "loom",
                    }))
                  }
                >
                  <option value="imap-smtp">IMAP / SMTP</option>
                  <option value="loom">Loom</option>
                </select>
              </label>
              <label className="devices-remote-field">
                <span>{t("devices.apps.displayName")}</span>
                <input
                  type="text"
                  value={draft.emailDisplayName}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, emailDisplayName: event.target.value }))
                  }
                  placeholder={t("devices.apps.optional")}
                />
              </label>

              {draft.emailProtocol === "imap-smtp" ? (
                <>
                  <label className="devices-remote-field">
                    <span>{t("devices.apps.emailAddress")}</span>
                    <input
                      type="text"
                      value={draft.emailAddress}
                      onChange={(event) =>
                        setDraft((current) => ({ ...current, emailAddress: event.target.value }))
                      }
                      placeholder="bot@example.com"
                    />
                  </label>
                  <label className="devices-remote-field">
                    <span>{t("devices.apps.password")}</span>
                    <input
                      type="password"
                      value={draft.emailPassword}
                      onChange={(event) =>
                        setDraft((current) => ({ ...current, emailPassword: event.target.value }))
                      }
                      placeholder={t("devices.apps.appPasswordPlaceholder")}
                    />
                  </label>
                  <label className="devices-remote-field">
                    <span>{t("devices.apps.imapHost")}</span>
                    <input
                      type="text"
                      value={draft.emailImapHost}
                      onChange={(event) =>
                        setDraft((current) => ({ ...current, emailImapHost: event.target.value }))
                      }
                      placeholder="imap.gmail.com"
                    />
                  </label>
                  <label className="devices-remote-field">
                    <span>{t("devices.apps.imapPort")}</span>
                    <input
                      type="text"
                      value={draft.emailImapPort}
                      onChange={(event) =>
                        setDraft((current) => ({ ...current, emailImapPort: event.target.value }))
                      }
                      placeholder="993"
                    />
                  </label>
                  <label className="devices-remote-field">
                    <span>{t("devices.apps.smtpHost")}</span>
                    <input
                      type="text"
                      value={draft.emailSmtpHost}
                      onChange={(event) =>
                        setDraft((current) => ({ ...current, emailSmtpHost: event.target.value }))
                      }
                      placeholder="smtp.gmail.com"
                    />
                  </label>
                  <label className="devices-remote-field">
                    <span>{t("devices.apps.smtpPort")}</span>
                    <input
                      type="text"
                      value={draft.emailSmtpPort}
                      onChange={(event) =>
                        setDraft((current) => ({ ...current, emailSmtpPort: event.target.value }))
                      }
                      placeholder="587"
                    />
                  </label>
                </>
              ) : (
                <>
                  <label className="devices-remote-field">
                    <span>{t("devices.apps.loomBaseUrl")}</span>
                    <input
                      type="text"
                      value={draft.emailLoomBaseUrl}
                      onChange={(event) =>
                        setDraft((current) => ({
                          ...current,
                          emailLoomBaseUrl: event.target.value,
                        }))
                      }
                      placeholder="https://loom.example.com"
                    />
                  </label>
                  <label className="devices-remote-field">
                    <span>{t("devices.apps.loomAccessToken")}</span>
                    <input
                      type="password"
                      value={draft.emailLoomAccessToken}
                      onChange={(event) =>
                        setDraft((current) => ({
                          ...current,
                          emailLoomAccessToken: event.target.value,
                        }))
                      }
                      placeholder={t("devices.apps.accessTokenPlaceholder")}
                    />
                  </label>
                  <label className="devices-remote-field">
                    <span>{t("devices.apps.loomIdentity")}</span>
                    <input
                      type="text"
                      value={draft.emailLoomIdentity}
                      onChange={(event) =>
                        setDraft((current) => ({
                          ...current,
                          emailLoomIdentity: event.target.value,
                        }))
                      }
                      placeholder={t("devices.apps.optional")}
                    />
                  </label>
                  <label className="devices-remote-field">
                    <span>{t("devices.apps.mailboxFolder")}</span>
                    <input
                      type="text"
                      value={draft.emailLoomMailboxFolder}
                      onChange={(event) =>
                        setDraft((current) => ({
                          ...current,
                          emailLoomMailboxFolder: event.target.value,
                        }))
                      }
                      placeholder="INBOX"
                    />
                  </label>
                </>
              )}
            </div>
          ) : null}

          {formError ? <div className="devices-remote-feedback error">{formError}</div> : null}

          <div className="devices-remote-actions">
            <button
              className="dp-primary-btn"
              onClick={() => void handleAddChannel()}
              disabled={workingKey === "channel:create"}
            >
              {workingKey === "channel:create"
                ? t("devices.apps.adding")
                : t("devices.apps.addConnection")}
            </button>
          </div>
        </div>

        <div className="dp-support-list">
          {channels.map((channel) => (
            <div key={channel.id} className="dp-channel-row">
              <div>
                <strong>{channel.name}</strong>
                <span>
                  {channel.type} • {channel.status || t("devices.apps.unknownStatus")}
                </span>
              </div>
              <div className="dp-channel-actions">
                <button
                  className="dp-ghost-btn"
                  onClick={() =>
                    void runChannelAction(
                      channel.id,
                      channel.enabled ? "channel.disable" : "channel.enable",
                    )
                  }
                  disabled={
                    workingKey === `channel.enable:${channel.id}` ||
                    workingKey === `channel.disable:${channel.id}`
                  }
                >
                  {channel.enabled ? t("devices.apps.disable") : t("devices.apps.enable")}
                </button>
                <button
                  className="dp-ghost-btn"
                  onClick={() => void runChannelAction(channel.id, "channel.test")}
                  disabled={workingKey === `channel.test:${channel.id}`}
                >
                  {t("devices.apps.test")}
                </button>
                <button
                  className="dp-ghost-btn danger"
                  onClick={() => void runChannelAction(channel.id, "channel.remove")}
                  disabled={workingKey === `channel.remove:${channel.id}`}
                >
                  {t("devices.apps.remove")}
                </button>
              </div>
            </div>
          ))}
          {channels.length === 0 ? (
            <div className="dp-placeholder compact">{t("devices.apps.noConnections")}</div>
          ) : null}
        </div>
      </div>

      <div className="dp-modal-section">
        <h3>{t("devices.apps.accounts")}</h3>
        <div className="dp-support-list">
          {accounts.map((account) => (
            <div key={account.id} className="dp-support-row">
              <div>
                <strong>{account.label || account.provider}</strong>
                <span>{account.provider}</span>
              </div>
              <span className={`dp-inline-status ${account.status === "active" ? "ok" : "muted"}`}>
                {account.status || t("devices.apps.draft")}
              </span>
            </div>
          ))}
          {accounts.length === 0 ? (
            <div className="dp-placeholder compact">{t("devices.apps.noAccounts")}</div>
          ) : null}
        </div>
      </div>
    </ModalShell>
  );
}

function StorageModal({
  summary,
  onClose,
}: {
  summary: ManagedDeviceSummary;
  onClose: () => void;
}) {
  const { t, language } = useTranslation();
  return (
    <ModalShell
      title={t("devices.storage.title", { name: summary.device.name })}
      subtitle={t("devices.storage.subtitle")}
      onClose={onClose}
    >
      <div className="dp-support-stats">
        <div>
          <strong>{summary.storage.workspaceCount}</strong>
          <span>{t("devices.storage.workspaceRoots")}</span>
        </div>
        <div>
          <strong>{summary.storage.artifactCount}</strong>
          <span>{t("devices.storage.artifacts")}</span>
        </div>
        <div>
          <strong>{formatBytes(summary.storage.freeBytes, language)}</strong>
          <span>{t("devices.storage.freeDisk")}</span>
        </div>
      </div>
      <div className="dp-support-list">
        {summary.storage.workspaceRoots.map((root) => (
          <div key={root.id} className="dp-support-row">
            <div>
              <strong>{root.name}</strong>
              <span>{root.path}</span>
            </div>
          </div>
        ))}
        {summary.storage.workspaceRoots.length === 0 ? (
          <div className="dp-placeholder compact">{t("devices.panel.noWorkspaceRoots")}</div>
        ) : null}
      </div>
    </ModalShell>
  );
}

function ObserverModal({
  summary,
  onClose,
}: {
  summary: ManagedDeviceSummary;
  onClose: () => void;
}) {
  const { t, language } = useTranslation();
  return (
    <ModalShell
      title={t("devices.observer.title", { name: summary.device.name })}
      subtitle={t("devices.observer.subtitle")}
      onClose={onClose}
    >
      <div className="dp-modal-section">
        <h3>{t("devices.observer.alerts")}</h3>
        <div className="dp-support-list">
          {summary.alerts.map((alert) => (
            <div key={alert.id} className="dp-support-row">
              <div>
                <strong>{alert.title}</strong>
                <span>{alert.description || alert.kind}</span>
              </div>
              <span className={`dp-inline-status level-${alert.level}`}>{alert.level}</span>
            </div>
          ))}
          {summary.alerts.length === 0 ? (
            <div className="dp-placeholder compact">{t("devices.observer.noActiveAlerts")}</div>
          ) : null}
        </div>
      </div>
      <div className="dp-modal-section">
        <h3>{t("devices.observer.feed")}</h3>
        <div className="dp-observer-list">
          {summary.observer.map((entry) => (
            <div key={entry.id} className="dp-observer-row">
              <div className={`dp-observer-dot level-${entry.level}`} />
              <div>
                <strong>{entry.title}</strong>
                <span>
                  {entry.detail || t("devices.observer.noDetail")} •{" "}
                  {formatRelativeTime(entry.timestamp, language)}
                </span>
              </div>
            </div>
          ))}
          {summary.observer.length === 0 ? (
            <div className="dp-placeholder compact">{t("devices.observer.noEvents")}</div>
          ) : null}
        </div>
      </div>
    </ModalShell>
  );
}
