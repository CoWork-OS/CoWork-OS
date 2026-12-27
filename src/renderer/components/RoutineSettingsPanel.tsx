import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { Link2, Pencil, Play, Plus, Save, Trash2 } from "lucide-react";
import { hasHostMethod, hasHostMethods } from "../host/browser-capabilities";
import { validateCronExpression } from "../../electron/cron/schedule";
import {
  getRoutineApiBaseUrl,
  loadRoutineHookMetadata,
  type RoutineHookSettings,
  type RoutineHookStatus,
} from "./routine-hook-metadata";
import { getRoutineListDisplayState } from "./routine-list-state";
import { loadRoutineSettingsData } from "./routine-settings-load";
import { invokeMcpApi } from "../host/browser-mcp-bridge";
import type { MailboxAccount } from "../../shared/mailbox";
import { translate, type CatalogStringKey, type Translator } from "../i18n/catalog";
import { getLanguage } from "../i18n/index";
import { useTranslation } from "../i18n/useTranslation";

/**
 * Stable routine identifiers mapped to the catalog key holding each language's label.
 * The English catalog keeps the raw identifier (the old fallback behavior); the consumer
 * humanizes it (underscores to spaces) only in the chip contexts where the old copy did.
 */
const ROUTINE_LABEL_KEYS: Record<string, CatalogStringKey> = {
  schedule: "settings.routines.label.schedule",
  api: "settings.routines.label.api",
  connector_event: "settings.routines.label.connector_event",
  channel_event: "settings.routines.label.channel_event",
  mailbox_event: "settings.routines.label.mailbox_event",
  github_event: "settings.routines.label.github_event",
  manual: "settings.routines.label.manual",
  task_only: "settings.routines.label.task_only",
  channel_message: "settings.routines.label.channel_message",
  webhook_response: "settings.routines.label.webhook_response",
  email: "settings.routines.label.email",
  github_comment: "settings.routines.label.github_comment",
  issue_or_pr: "settings.routines.label.issue_or_pr",
  queued: "settings.routines.label.queued",
  running: "settings.routines.label.running",
  completed: "settings.routines.label.completed",
  partial_success: "settings.routines.label.partial_success",
  needs_user_action: "settings.routines.label.needs_user_action",
  failed: "settings.routines.label.failed",
  none: "settings.routines.label.none",
  sent: "settings.routines.label.sent",
  responded: "settings.routines.label.responded",
  connected: "settings.routines.label.connected",
  degraded: "settings.routines.label.degraded",
  disconnected: "settings.routines.label.disconnected",
};

/** Catalog label for a known routine identifier, or null when the identifier is unmapped. */
function routineLabel(t: Translator, value: string): string | null {
  const key = ROUTINE_LABEL_KEYS[value];
  return key === undefined ? null : t(key);
}

/** Trigger/output-kind chip label: known identifiers humanized like the old copy did. */
function triggerChipLabel(t: Translator, type: string): string {
  return (routineLabel(t, type) ?? type).replace(/_/g, " ");
}

/** Status chip label: known identifiers translated; unknown ones kept verbatim (raw). */
function statusChipLabel(t: Translator, status: string): string {
  return routineLabel(t, status) ?? status;
}

type CronSchedule =
  | { kind: "cron"; expr: string; tz?: string }
  | { kind: "every"; everyMs: number; anchorMs?: number }
  | { kind: "at"; atMs: number };

type RoutineTrigger =
  | {
      id: string;
      type: "schedule";
      enabled: boolean;
      schedule: CronSchedule;
      managedCronJobId?: string;
    }
  | {
      id: string;
      type: "api";
      enabled: boolean;
      path?: string;
      token?: string;
      managedHookMappingId?: string;
    }
  | {
      id: string;
      type: "connector_event";
      enabled: boolean;
      connectorId: string;
      changeType?: string;
      resourceUriContains?: string;
      cooldownMs?: number;
      managedEventTriggerId?: string;
    }
  | {
      id: string;
      type: "channel_event";
      enabled: boolean;
      channelType?: string;
      chatId?: string;
      textContains?: string;
      senderContains?: string;
      cooldownMs?: number;
      managedEventTriggerId?: string;
    }
  | {
      id: string;
      type: "mailbox_event";
      enabled: boolean;
      accountId?: string;
      eventType?: string;
      subjectContains?: string;
      provider?: string;
      labelContains?: string;
      cooldownMs?: number;
      managedEventTriggerId?: string;
    }
  | {
      id: string;
      type: "github_event";
      enabled: boolean;
      eventName?: string;
      repository?: string;
      action?: string;
      ref?: string;
      cooldownMs?: number;
      managedEventTriggerId?: string;
    }
  | {
      id: string;
      type: "manual";
      enabled: boolean;
    };

type RoutineOutput =
  | { kind: "task_only" }
  | {
      kind: "channel_message";
      channelType?: string;
      channelDbId?: string;
      channelId?: string;
      summaryOnly?: boolean;
      deliverOnSuccess?: boolean;
      deliverOnError?: boolean;
    }
  | {
      kind: "webhook_response";
      statusCode?: number;
      message?: string;
      includeTaskId?: boolean;
    };

type RoutineRun = {
  id: string;
  routineId: string;
  triggerType: RoutineTrigger["type"];
  status: string;
  outputStatus: string;
  startedAt: number;
  finishedAt?: number;
  sourceEventSummary?: string;
  backingTaskId?: string;
  backingManagedSessionId?: string;
  errorSummary?: string;
  artifactsSummary?: string;
};

type Routine = {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  workspaceId: string;
  instructions: string;
  prompt: string;
  executionTarget: {
    kind: "workspace" | "worktree" | "device" | "managed_environment";
    deviceId?: string;
    managedEnvironmentId?: string;
  };
  connectorPolicy: {
    mode: "prefer" | "allowlist";
    connectorIds: string[];
  };
  approvalPolicy: {
    mode: "inherit" | "auto_safe" | "confirm_external" | "strict_confirm";
  };
  outputs: RoutineOutput[];
  triggers: RoutineTrigger[];
  createdAt: number;
  updatedAt: number;
};

type Workspace = {
  id: string;
  name: string;
  path: string;
};

type MCPServerStatus = {
  id: string;
  name: string;
  status: string;
};

type RoutineFormState = {
  enabled: boolean;
  name: string;
  description: string;
  workspaceId: string;
  instructions: string;
  executionTargetKind: Routine["executionTarget"]["kind"];
  deviceId: string;
  managedEnvironmentId: string;
  connectorPolicyMode: Routine["connectorPolicy"]["mode"];
  connectorIds: string[];
  approvalMode: Routine["approvalPolicy"]["mode"];
  outputTaskOnly: boolean;
  outputChannelMessage: boolean;
  outputChannelType: string;
  outputChannelId: string;
  outputSummaryOnly: boolean;
  outputDeliverOnSuccess: boolean;
  outputDeliverOnError: boolean;
  outputWebhookResponse: boolean;
  outputWebhookStatusCode: number;
  outputWebhookMessage: string;
  outputWebhookIncludeTaskId: boolean;
  scheduleEnabled: boolean;
  scheduleKind: CronSchedule["kind"];
  scheduleExpr: string;
  scheduleTz: string;
  scheduleEveryMinutes: number;
  scheduleAt: string;
  apiEnabled: boolean;
  apiPath: string;
  connectorEventEnabled: boolean;
  connectorEventConnectorId: string;
  connectorEventChangeType: string;
  connectorEventResourceUriContains: string;
  channelEventEnabled: boolean;
  channelEventChannelType: string;
  channelEventChatId: string;
  channelEventTextContains: string;
  channelEventSenderContains: string;
  mailboxEventEnabled: boolean;
  mailboxEventAccountId: string;
  mailboxEventType: string;
  mailboxEventProvider: string;
  mailboxEventSubjectContains: string;
  mailboxEventLabelContains: string;
  githubEventEnabled: boolean;
  githubEventName: string;
  githubEventRepository: string;
  githubEventAction: string;
  githubEventRef: string;
  manualEnabled: boolean;
};

const DEFAULT_CRON = "0 9 * * 1-5";
const DEFAULT_SCHEDULE_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

const chipStyle = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  padding: "6px 10px",
  borderRadius: 999,
  border: "1px solid var(--color-border, rgba(127, 127, 127, 0.2))",
  background: "var(--color-surface-secondary, rgba(127, 127, 127, 0.08))",
  color: "var(--color-text-primary)",
  fontSize: 12,
} as const;

const checkboxRowStyle = {
  display: "inline-flex",
  alignItems: "flex-start",
  gap: 10,
  width: "fit-content",
  maxWidth: "100%",
  color: "var(--color-text-primary)",
  lineHeight: 1.35,
} satisfies CSSProperties;

const checkboxInputStyle = {
  flex: "0 0 auto",
  width: 18,
  height: 18,
  marginTop: 1,
  accentColor: "var(--color-accent)",
} satisfies CSSProperties;

const nestedOptionsStyle = {
  display: "grid",
  gap: 12,
  marginLeft: 28,
  paddingLeft: 14,
  borderLeft: "1px solid var(--color-border, rgba(127, 127, 127, 0.2))",
} satisfies CSSProperties;

const compactInputGridStyle = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(180px, 240px))",
  gap: 12,
  alignItems: "center",
} satisfies CSSProperties;

const compactCheckboxGroupStyle = {
  display: "flex",
  gap: 16,
  flexWrap: "wrap",
  alignItems: "center",
} satisfies CSSProperties;

function createDefaultFormState(
  workspaceId: string,
  defaultWebhookMessage: string,
): RoutineFormState {
  return {
    enabled: true,
    name: "",
    description: "",
    workspaceId,
    instructions: "",
    executionTargetKind: "workspace",
    deviceId: "",
    managedEnvironmentId: "",
    connectorPolicyMode: "prefer",
    connectorIds: [],
    approvalMode: "inherit",
    outputTaskOnly: true,
    outputChannelMessage: false,
    outputChannelType: "",
    outputChannelId: "",
    outputSummaryOnly: true,
    outputDeliverOnSuccess: true,
    outputDeliverOnError: true,
    outputWebhookResponse: false,
    outputWebhookStatusCode: 202,
    outputWebhookMessage: defaultWebhookMessage,
    outputWebhookIncludeTaskId: true,
    scheduleEnabled: false,
    scheduleKind: "cron",
    scheduleExpr: DEFAULT_CRON,
    scheduleTz: DEFAULT_SCHEDULE_TZ,
    scheduleEveryMinutes: 60,
    scheduleAt: "",
    apiEnabled: false,
    apiPath: "",
    connectorEventEnabled: false,
    connectorEventConnectorId: "",
    connectorEventChangeType: "",
    connectorEventResourceUriContains: "",
    channelEventEnabled: false,
    channelEventChannelType: "",
    channelEventChatId: "",
    channelEventTextContains: "",
    channelEventSenderContains: "",
    mailboxEventEnabled: false,
    mailboxEventAccountId: "",
    mailboxEventType: "",
    mailboxEventProvider: "",
    mailboxEventSubjectContains: "",
    mailboxEventLabelContains: "",
    githubEventEnabled: false,
    githubEventName: "",
    githubEventRepository: "",
    githubEventAction: "",
    githubEventRef: "",
    manualEnabled: true,
  };
}

export function RoutineSettingsPanel({
  onOpenTask,
  focusRoutineId,
}: {
  onOpenTask?: (taskId: string) => void;
  focusRoutineId?: string;
}) {
  const { t, language } = useTranslation();
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [runs, setRuns] = useState<RoutineRun[]>([]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [mailboxAccounts, setMailboxAccounts] = useState<MailboxAccount[]>([]);
  const [mcpServers, setMcpServers] = useState<MCPServerStatus[]>([]);
  const [hooksStatus, setHooksStatus] = useState<RoutineHookStatus | null>(null);
  const [hooksSettings, setHooksSettings] = useState<RoutineHookSettings | null>(null);
  const [cronStatus, setCronStatus] = useState<Awaited<
    ReturnType<typeof window.electronAPI.getCronStatus>
  > | null>(null);
  const [loading, setLoading] = useState(true);
  const [routinesLoaded, setRoutinesLoaded] = useState(false);
  const [runsLoaded, setRunsLoaded] = useState(false);
  const [workspacesLoaded, setWorkspacesLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingRoutineId, setEditingRoutineId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<RoutineFormState>(() =>
    createDefaultFormState("", t("routines.defaultWebhookMessage")),
  );

  useEffect(() => {
    void loadAll();
  }, []);
  const appliedFocusRoutineId = useRef<string | null>(null);

  const runsByRoutine = useMemo(() => {
    const grouped = new Map<string, RoutineRun[]>();
    for (const run of runs) {
      const entries = grouped.get(run.routineId) || [];
      entries.push(run);
      grouped.set(run.routineId, entries);
    }
    return grouped;
  }, [runs]);

  const workspaceMap = useMemo(
    () => new Map(workspaces.map((workspace) => [workspace.id, workspace])),
    [workspaces],
  );

  const hookMetadataAvailable = hasHostMethods("getHooksStatus", "getHooksSettings");
  const canManageApiHooks = hookMetadataAvailable;
  const apiBaseUrl = getRoutineApiBaseUrl({
    isBrowserHost: window.coworkBrowserHost === true,
    hookMetadataAvailable,
    status: hooksStatus,
    settings: hooksSettings,
  });
  const routineListDisplayState = getRoutineListDisplayState(routinesLoaded, routines.length);

  async function loadAll() {
    setLoading(true);
    setError(null);
    try {
      const data = await loadRoutineSettingsData({
        routines: () => window.electronAPI.listRoutines(),
        runs: () => window.electronAPI.listRoutineRuns?.(undefined, 200) || Promise.resolve([]),
        workspaces: () => window.electronAPI.listWorkspaces(),
        hooks: () =>
          loadRoutineHookMetadata(
            hasHostMethods,
            () => window.electronAPI.getHooksStatus(),
            () => window.electronAPI.getHooksSettings(),
          ),
        servers: () =>
          hasHostMethod("getMCPStatus") ? invokeMcpApi("getMCPStatus") : Promise.resolve([]),
        cron: () =>
          hasHostMethod("getCronStatus")
            ? window.electronAPI.getCronStatus()
            : Promise.resolve(null),
        mailboxes: () =>
          hasHostMethod("getMailboxSyncStatus")
            ? window.electronAPI.getMailboxSyncStatus()
            : Promise.resolve({ accounts: [] as MailboxAccount[] }),
      });
      const errors: string[] = [];
      function apply<T>(
        labelKey: CatalogStringKey,
        result: PromiseSettledResult<T>,
        accept: (value: T) => void,
      ) {
        if (result.status === "fulfilled") accept(result.value);
        else {
          const reason =
            result.reason instanceof Error ? result.reason.message : String(result.reason);
          // Resolve the language when the error is emitted, not when the load started.
          const emitLanguage = getLanguage();
          errors.push(
            translate(emitLanguage, "settings.routines.loadSectionFailed", {
              label: translate(emitLanguage, labelKey),
              reason,
            }),
          );
        }
      }
      apply("settings.routines.loadLabelRoutines", data.routines, (value) => {
        setRoutines((value || []) as Routine[]);
        setRoutinesLoaded(true);
      });
      apply("settings.routines.loadLabelRecentRuns", data.runs, (value) => {
        setRuns((value || []) as RoutineRun[]);
        setRunsLoaded(true);
      });
      setWorkspacesLoaded(data.workspaces.status === "fulfilled");
      apply("settings.routines.loadLabelWorkspaces", data.workspaces, (value) => {
        setWorkspaces(value || []);
        if (value?.length) {
          setForm((current) =>
            current.workspaceId ? current : { ...current, workspaceId: value[0].id },
          );
        }
      });
      apply("settings.routines.loadLabelWebhookSettings", data.hooks, (value) => {
        setHooksStatus(value.status);
        setHooksSettings(value.settings);
      });
      apply("settings.routines.loadLabelConnectors", data.servers, (value) =>
        setMcpServers(Array.isArray(value) ? value : []),
      );
      apply("settings.routines.loadLabelSchedulerStatus", data.cron, setCronStatus);
      apply("settings.routines.loadLabelMailboxAccounts", data.mailboxes, (value) =>
        setMailboxAccounts(value?.accounts || []),
      );
      setError(errors.length ? errors.join("\n") : null);
    } catch (err: Any) {
      setError(err.message || translate(getLanguage(), "settings.routines.loadFailed"));
    } finally {
      setLoading(false);
    }
  }

  function resetForm() {
    setEditingRoutineId(null);
    setShowForm(false);
    setForm(createDefaultFormState(workspaces[0]?.id || "", t("routines.defaultWebhookMessage")));
  }

  useEffect(() => {
    if (!focusRoutineId || loading || appliedFocusRoutineId.current === focusRoutineId) return;
    appliedFocusRoutineId.current = focusRoutineId;
    const routine = routines.find((entry) => entry.id === focusRoutineId);
    if (routine) startEdit(routine);
    else setError(translate(getLanguage(), "settings.routines.focusUnavailable"));
  }, [focusRoutineId, loading, routines]);

  function startCreate() {
    setEditingRoutineId(null);
    setShowForm(true);
    setForm(createDefaultFormState(workspaces[0]?.id || "", t("routines.defaultWebhookMessage")));
  }

  function startEdit(routine: Routine) {
    const scheduleTrigger = routine.triggers.find((trigger) => trigger.type === "schedule");
    const apiTrigger = routine.triggers.find((trigger) => trigger.type === "api");
    const connectorTrigger = routine.triggers.find((trigger) => trigger.type === "connector_event");
    const channelTrigger = routine.triggers.find((trigger) => trigger.type === "channel_event");
    const mailboxTrigger = routine.triggers.find((trigger) => trigger.type === "mailbox_event");
    const githubTrigger = routine.triggers.find((trigger) => trigger.type === "github_event");
    const manualTrigger = routine.triggers.find((trigger) => trigger.type === "manual");
    const channelOutput = routine.outputs.find((output) => output.kind === "channel_message");
    const webhookOutput = routine.outputs.find((output) => output.kind === "webhook_response");
    const hasTaskOnly =
      routine.outputs.some((output) => output.kind === "task_only") || routine.outputs.length === 0;

    setEditingRoutineId(routine.id);
    setShowForm(true);
    setForm({
      enabled: routine.enabled,
      name: routine.name,
      description: routine.description || "",
      workspaceId: routine.workspaceId,
      instructions: routine.instructions || routine.prompt,
      executionTargetKind: routine.executionTarget?.kind || "workspace",
      deviceId: routine.executionTarget?.deviceId || "",
      managedEnvironmentId: routine.executionTarget?.managedEnvironmentId || "",
      connectorPolicyMode: routine.connectorPolicy?.mode || "prefer",
      connectorIds: routine.connectorPolicy?.connectorIds || [],
      approvalMode: routine.approvalPolicy?.mode || "inherit",
      outputTaskOnly: hasTaskOnly,
      outputChannelMessage: Boolean(channelOutput),
      outputChannelType:
        channelOutput?.kind === "channel_message" ? channelOutput.channelType || "" : "",
      outputChannelId:
        channelOutput?.kind === "channel_message" ? channelOutput.channelId || "" : "",
      outputSummaryOnly:
        channelOutput?.kind === "channel_message" ? (channelOutput.summaryOnly ?? true) : true,
      outputDeliverOnSuccess:
        channelOutput?.kind === "channel_message" ? (channelOutput.deliverOnSuccess ?? true) : true,
      outputDeliverOnError:
        channelOutput?.kind === "channel_message" ? (channelOutput.deliverOnError ?? true) : true,
      outputWebhookResponse: Boolean(webhookOutput),
      outputWebhookStatusCode:
        webhookOutput?.kind === "webhook_response" ? (webhookOutput.statusCode ?? 202) : 202,
      outputWebhookMessage:
        webhookOutput?.kind === "webhook_response"
          ? webhookOutput.message || ""
          : t("routines.defaultWebhookMessage"),
      outputWebhookIncludeTaskId:
        webhookOutput?.kind === "webhook_response" ? (webhookOutput.includeTaskId ?? true) : true,
      scheduleEnabled: Boolean(scheduleTrigger),
      scheduleKind: scheduleTrigger?.type === "schedule" ? scheduleTrigger.schedule.kind : "cron",
      scheduleExpr:
        scheduleTrigger?.type === "schedule" && scheduleTrigger.schedule.kind === "cron"
          ? scheduleTrigger.schedule.expr
          : DEFAULT_CRON,
      scheduleTz:
        scheduleTrigger?.type === "schedule" && scheduleTrigger.schedule.kind === "cron"
          ? scheduleTrigger.schedule.tz || DEFAULT_SCHEDULE_TZ
          : DEFAULT_SCHEDULE_TZ,
      scheduleEveryMinutes:
        scheduleTrigger?.type === "schedule" && scheduleTrigger.schedule.kind === "every"
          ? Math.max(1, Math.floor(scheduleTrigger.schedule.everyMs / 60000))
          : 60,
      scheduleAt:
        scheduleTrigger?.type === "schedule" && scheduleTrigger.schedule.kind === "at"
          ? toDateTimeLocal(scheduleTrigger.schedule.atMs)
          : "",
      apiEnabled: Boolean(apiTrigger),
      apiPath: apiTrigger?.type === "api" ? apiTrigger.path || "" : "",
      connectorEventEnabled: Boolean(connectorTrigger),
      connectorEventConnectorId:
        connectorTrigger?.type === "connector_event" ? connectorTrigger.connectorId : "",
      connectorEventChangeType:
        connectorTrigger?.type === "connector_event" ? connectorTrigger.changeType || "" : "",
      connectorEventResourceUriContains:
        connectorTrigger?.type === "connector_event"
          ? connectorTrigger.resourceUriContains || ""
          : "",
      channelEventEnabled: Boolean(channelTrigger),
      channelEventChannelType:
        channelTrigger?.type === "channel_event" ? channelTrigger.channelType || "" : "",
      channelEventChatId:
        channelTrigger?.type === "channel_event" ? channelTrigger.chatId || "" : "",
      channelEventTextContains:
        channelTrigger?.type === "channel_event" ? channelTrigger.textContains || "" : "",
      channelEventSenderContains:
        channelTrigger?.type === "channel_event" ? channelTrigger.senderContains || "" : "",
      mailboxEventEnabled: Boolean(mailboxTrigger),
      mailboxEventAccountId:
        mailboxTrigger?.type === "mailbox_event" ? mailboxTrigger.accountId || "" : "",
      mailboxEventType:
        mailboxTrigger?.type === "mailbox_event" ? mailboxTrigger.eventType || "" : "",
      mailboxEventProvider:
        mailboxTrigger?.type === "mailbox_event" ? mailboxTrigger.provider || "" : "",
      mailboxEventSubjectContains:
        mailboxTrigger?.type === "mailbox_event" ? mailboxTrigger.subjectContains || "" : "",
      mailboxEventLabelContains:
        mailboxTrigger?.type === "mailbox_event" ? mailboxTrigger.labelContains || "" : "",
      githubEventEnabled: Boolean(githubTrigger),
      githubEventName: githubTrigger?.type === "github_event" ? githubTrigger.eventName || "" : "",
      githubEventRepository:
        githubTrigger?.type === "github_event" ? githubTrigger.repository || "" : "",
      githubEventAction: githubTrigger?.type === "github_event" ? githubTrigger.action || "" : "",
      githubEventRef: githubTrigger?.type === "github_event" ? githubTrigger.ref || "" : "",
      manualEnabled: manualTrigger?.type === "manual" ? manualTrigger.enabled : true,
    });
  }

  function toggleConnector(connectorId: string) {
    setForm((current) => ({
      ...current,
      connectorIds: current.connectorIds.includes(connectorId)
        ? current.connectorIds.filter((item) => item !== connectorId)
        : [...current.connectorIds, connectorId],
    }));
  }

  async function saveRoutine() {
    if (!form.name.trim()) {
      setError(t("settings.routines.routineNameRequired"));
      return;
    }
    if (!form.workspaceId) {
      setError(t("settings.routines.workspaceRequired"));
      return;
    }
    if (!form.instructions.trim()) {
      setError(t("settings.routines.instructionsRequired"));
      return;
    }
    if (form.executionTargetKind === "device" && !form.deviceId.trim()) {
      setError(t("settings.routines.deviceIdRequired"));
      return;
    }
    if (form.executionTargetKind === "managed_environment" && !form.managedEnvironmentId.trim()) {
      setError(t("settings.routines.managedEnvironmentIdRequired"));
      return;
    }
    if (form.scheduleEnabled && form.scheduleKind === "cron" && !form.scheduleExpr.trim()) {
      setError(t("settings.routines.cronExpressionRequired"));
      return;
    }
    if (
      form.scheduleEnabled &&
      form.scheduleKind === "cron" &&
      !validateCronExpression(form.scheduleExpr)
    ) {
      setError(t("settings.routines.invalidCronExpression"));
      return;
    }
    if (form.scheduleEnabled && form.scheduleKind === "cron" && form.scheduleTz.trim()) {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: form.scheduleTz.trim() }).format(new Date());
      } catch {
        setError(t("settings.routines.invalidTimezone"));
        return;
      }
    }
    if (form.scheduleEnabled && form.scheduleKind === "at" && !form.scheduleAt) {
      setError(t("settings.routines.oneShotTimeRequired"));
      return;
    }
    if (form.connectorEventEnabled && !form.connectorEventConnectorId.trim()) {
      setError(t("settings.routines.connectorRequired"));
      return;
    }
    if (
      form.outputChannelMessage &&
      (!form.outputChannelType.trim() || !form.outputChannelId.trim())
    ) {
      setError(t("settings.routines.channelOutputRequired"));
      return;
    }

    const existing = editingRoutineId
      ? routines.find((routine) => routine.id === editingRoutineId) || null
      : null;
    const triggers = buildTriggers(form, existing);
    const outputs = buildOutputs(form);

    const payload = {
      enabled: form.enabled,
      name: form.name.trim(),
      description: form.description.trim() || undefined,
      workspaceId: form.workspaceId,
      instructions: form.instructions.trim(),
      executionTarget: {
        kind: form.executionTargetKind,
        deviceId: form.deviceId.trim() || undefined,
        managedEnvironmentId: form.managedEnvironmentId.trim() || undefined,
      },
      connectorPolicy: {
        mode: form.connectorPolicyMode,
        connectorIds: form.connectorIds,
      },
      connectors: form.connectorIds,
      approvalPolicy: { mode: form.approvalMode },
      outputs,
      triggers,
    };

    setSaving(true);
    setError(null);
    try {
      if (existing) {
        await window.electronAPI.updateRoutine(existing.id, payload);
      } else {
        await window.electronAPI.createRoutine(payload);
      }
      await loadAll();
      resetForm();
    } catch (err: Any) {
      setError(err.message || translate(getLanguage(), "settings.routines.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function deleteRoutine(routineId: string) {
    if (!confirm(t("settings.routines.deleteConfirm"))) {
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await window.electronAPI.removeRoutine(routineId);
      await loadAll();
      if (editingRoutineId === routineId) {
        resetForm();
      }
    } catch (err: Any) {
      setError(err.message || translate(getLanguage(), "settings.routines.deleteFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function runRoutineNow(routineId: string) {
    setSaving(true);
    setError(null);
    try {
      const run = (await window.electronAPI.runRoutineNow?.(routineId)) as
        | RoutineRun
        | null
        | undefined;
      if (!run)
        throw new Error("The routine did not start. Check that it is enabled, then try again.");
      if (run.backingTaskId && onOpenTask) {
        setSaving(false);
        onOpenTask(run.backingTaskId);
        return;
      }
      await loadAll();
    } catch (err: Any) {
      setError(err.message || translate(getLanguage(), "settings.routines.runFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function regenerateApiToken(routine: Routine, triggerId: string) {
    setSaving(true);
    setError(null);
    try {
      await window.electronAPI.regenerateRoutineApiToken(routine.id, triggerId);
      await loadAll();
    } catch (err: Any) {
      setError(err.message || translate(getLanguage(), "settings.routines.regenerateTokenFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function copyText(text: string) {
    await navigator.clipboard.writeText(text);
  }

  if (loading) {
    return (
      <div className="settings-loading" lang={language}>
        {t("settings.routines.loading")}
      </div>
    );
  }

  return (
    <div className="settings-subsection" lang={language}>
      <div className="settings-section">
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            gap: 16,
            alignItems: "flex-start",
          }}
        >
          <div>
            <h3>{t("settings.routines.heading")}</h3>
            <p className="settings-description">{t("settings.routines.description")}</p>
          </div>
          <button
            className="settings-button primary"
            onClick={startCreate}
            disabled={!routinesLoaded || !workspacesLoaded}
            title={
              !routinesLoaded || !workspacesLoaded
                ? t("settings.routines.newRoutineDisabledTitle")
                : undefined
            }
          >
            <Plus size={16} />
            {t("settings.routines.newRoutine")}
          </button>
        </div>

        {error && (
          <div className="settings-error" style={{ marginTop: 12 }}>
            <div style={{ whiteSpace: "pre-line" }}>{error}</div>
            <button className="settings-button" onClick={() => void loadAll()}>
              {t("settings.routines.retryLoading")}
            </button>
          </div>
        )}
      </div>

      {showForm && (
        <div className="settings-section" style={{ display: "grid", gap: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h4 style={{ margin: 0 }}>
              {editingRoutineId
                ? t("settings.routines.editRoutine")
                : t("settings.routines.createRoutine")}
            </h4>
            <button className="settings-button" onClick={resetForm}>
              {t("settings.routines.cancel")}
            </button>
          </div>

          <label className="settings-field">
            <span>{t("settings.routines.nameLabel")}</span>
            <input
              className="settings-input"
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              placeholder={t("settings.routines.namePlaceholder")}
            />
          </label>

          <label className="settings-field">
            <span>{t("settings.routines.descriptionLabel")}</span>
            <input
              className="settings-input"
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
              placeholder={t("settings.routines.descriptionPlaceholder")}
            />
          </label>

          <label className="settings-field">
            <span>{t("settings.routines.workspaceLabel")}</span>
            <select
              className="settings-select"
              value={form.workspaceId}
              onChange={(event) => setForm({ ...form, workspaceId: event.target.value })}
            >
              {workspaces.map((workspace) => (
                <option key={workspace.id} value={workspace.id}>
                  {workspace.name}
                </option>
              ))}
            </select>
          </label>

          <label className="settings-field">
            <span>{t("settings.routines.instructionsLabel")}</span>
            <textarea
              className="settings-textarea"
              rows={7}
              value={form.instructions}
              onChange={(event) => setForm({ ...form, instructions: event.target.value })}
              placeholder={t("settings.routines.instructionsPlaceholder")}
            />
          </label>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
              gap: 16,
            }}
          >
            <label className="settings-field">
              <span>{t("settings.routines.executionTargetLabel")}</span>
              <select
                className="settings-select"
                value={form.executionTargetKind}
                onChange={(event) =>
                  setForm({
                    ...form,
                    executionTargetKind: event.target
                      .value as RoutineFormState["executionTargetKind"],
                  })
                }
              >
                <option value="workspace">{t("settings.routines.executionTargetWorkspace")}</option>
                <option value="worktree">{t("settings.routines.executionTargetWorktree")}</option>
                <option value="device">{t("settings.routines.executionTargetDevice")}</option>
                <option value="managed_environment">
                  {t("settings.routines.executionTargetManagedEnvironment")}
                </option>
              </select>
            </label>

            {form.executionTargetKind === "device" && (
              <label className="settings-field">
                <span>{t("settings.routines.deviceIdLabel")}</span>
                <input
                  className="settings-input"
                  value={form.deviceId}
                  onChange={(event) => setForm({ ...form, deviceId: event.target.value })}
                  placeholder={t("settings.routines.deviceIdPlaceholder")}
                />
              </label>
            )}

            {form.executionTargetKind === "managed_environment" && (
              <label className="settings-field">
                <span>{t("settings.routines.managedEnvironmentIdLabel")}</span>
                <input
                  className="settings-input"
                  value={form.managedEnvironmentId}
                  onChange={(event) =>
                    setForm({ ...form, managedEnvironmentId: event.target.value })
                  }
                  placeholder={t("settings.routines.managedEnvironmentIdPlaceholder")}
                />
              </label>
            )}

            <label className="settings-field">
              <span>{t("settings.routines.approvalPolicyLabel")}</span>
              <select
                className="settings-select"
                value={form.approvalMode}
                onChange={(event) =>
                  setForm({
                    ...form,
                    approvalMode: event.target.value as RoutineFormState["approvalMode"],
                  })
                }
              >
                <option value="inherit">{t("settings.routines.approvalInherit")}</option>
                <option value="auto_safe">{t("settings.routines.approvalAutoSafe")}</option>
                <option value="confirm_external">
                  {t("settings.routines.approvalConfirmExternal")}
                </option>
                <option value="strict_confirm">
                  {t("settings.routines.approvalStrictConfirm")}
                </option>
              </select>
            </label>
          </div>

          <div className="settings-field">
            <span>{t("settings.routines.connectorPolicyLabel")}</span>
            <div style={{ display: "grid", gap: 12 }}>
              <select
                className="settings-select"
                value={form.connectorPolicyMode}
                onChange={(event) =>
                  setForm({
                    ...form,
                    connectorPolicyMode: event.target
                      .value as RoutineFormState["connectorPolicyMode"],
                  })
                }
              >
                <option value="prefer">{t("settings.routines.connectorPolicyPrefer")}</option>
                <option value="allowlist">{t("settings.routines.connectorPolicyAllowlist")}</option>
              </select>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {mcpServers.map((server) => {
                  const active = form.connectorIds.includes(server.id);
                  return (
                    <button
                      key={server.id}
                      type="button"
                      className={`settings-chip ${active ? "active" : ""}`}
                      onClick={() => toggleConnector(server.id)}
                    >
                      {server.name}
                    </button>
                  );
                })}
                {mcpServers.length === 0 && (
                  <div className="settings-help">{t("settings.routines.noMcpConnectors")}</div>
                )}
              </div>
            </div>
          </div>

          <div className="settings-field">
            <span>{t("settings.routines.outputsLabel")}</span>
            <div style={{ display: "grid", gap: 12 }}>
              <RoutineCheckbox
                checked={form.outputTaskOnly}
                label={t("settings.routines.outputTaskOnly")}
                onChange={(checked) => setForm({ ...form, outputTaskOnly: checked })}
              />
              <RoutineCheckbox
                checked={form.outputChannelMessage}
                label={t("settings.routines.outputChannelSummary")}
                onChange={(checked) => setForm({ ...form, outputChannelMessage: checked })}
              />
              {form.outputChannelMessage && (
                <div style={nestedOptionsStyle}>
                  <div style={compactInputGridStyle}>
                    <input
                      className="settings-input"
                      value={form.outputChannelType}
                      onChange={(event) =>
                        setForm({ ...form, outputChannelType: event.target.value })
                      }
                      placeholder={t("settings.routines.channelTypePlaceholder")}
                    />
                    <input
                      className="settings-input"
                      value={form.outputChannelId}
                      onChange={(event) =>
                        setForm({ ...form, outputChannelId: event.target.value })
                      }
                      placeholder={t("settings.routines.channelIdPlaceholder")}
                    />
                  </div>
                  <div style={compactCheckboxGroupStyle}>
                    <RoutineCheckbox
                      checked={form.outputSummaryOnly}
                      label={t("settings.routines.outputSummaryOnly")}
                      onChange={(checked) => setForm({ ...form, outputSummaryOnly: checked })}
                    />
                    <RoutineCheckbox
                      checked={form.outputDeliverOnSuccess}
                      label={t("settings.routines.outputSendOnSuccess")}
                      onChange={(checked) => setForm({ ...form, outputDeliverOnSuccess: checked })}
                    />
                    <RoutineCheckbox
                      checked={form.outputDeliverOnError}
                      label={t("settings.routines.outputSendOnError")}
                      onChange={(checked) => setForm({ ...form, outputDeliverOnError: checked })}
                    />
                  </div>
                </div>
              )}

              {canManageApiHooks ? (
                <RoutineCheckbox
                  checked={form.outputWebhookResponse}
                  label={t("settings.routines.outputWebhookResponse")}
                  onChange={(checked) => setForm({ ...form, outputWebhookResponse: checked })}
                />
              ) : (
                <p className="settings-help" role="status">
                  {t("settings.routines.webhookResponseUnavailable")}
                </p>
              )}
              {canManageApiHooks && form.outputWebhookResponse && (
                <div style={nestedOptionsStyle}>
                  <div
                    style={{
                      ...compactInputGridStyle,
                      gridTemplateColumns: "140px minmax(220px, 360px)",
                    }}
                  >
                    <input
                      className="settings-input"
                      type="number"
                      min={100}
                      max={599}
                      value={form.outputWebhookStatusCode}
                      onChange={(event) =>
                        setForm({
                          ...form,
                          outputWebhookStatusCode: Number(event.target.value || 202),
                        })
                      }
                    />
                    <input
                      className="settings-input"
                      value={form.outputWebhookMessage}
                      onChange={(event) =>
                        setForm({ ...form, outputWebhookMessage: event.target.value })
                      }
                      placeholder={t("settings.routines.outputWebhookMessagePlaceholder")}
                    />
                  </div>
                  <RoutineCheckbox
                    checked={form.outputWebhookIncludeTaskId}
                    label={t("settings.routines.outputIncludeTaskId")}
                    onChange={(checked) =>
                      setForm({ ...form, outputWebhookIncludeTaskId: checked })
                    }
                  />
                </div>
              )}
            </div>
          </div>

          <div className="settings-field">
            <span>{t("settings.routines.triggersLabel")}</span>
            <div style={{ display: "grid", gap: 14 }}>
              <TriggerToggle
                checked={form.scheduleEnabled}
                label={t("settings.routines.triggerScheduleLabel")}
                description={t("settings.routines.triggerScheduleDescription")}
                onChange={(checked) => setForm({ ...form, scheduleEnabled: checked })}
              />
              {form.scheduleEnabled && (
                <div style={{ display: "grid", gap: 12 }}>
                  <select
                    className="settings-select"
                    value={form.scheduleKind}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        scheduleKind: event.target.value as RoutineFormState["scheduleKind"],
                      })
                    }
                  >
                    <option value="cron">{t("settings.routines.scheduleKindCron")}</option>
                    <option value="every">{t("settings.routines.scheduleKindEvery")}</option>
                    <option value="at">{t("settings.routines.scheduleKindAt")}</option>
                  </select>
                  {form.scheduleKind === "cron" && (
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 220px", gap: 12 }}>
                      <input
                        className="settings-input"
                        value={form.scheduleExpr}
                        onChange={(event) => setForm({ ...form, scheduleExpr: event.target.value })}
                        placeholder={t("settings.routines.scheduleCronPlaceholder")}
                      />
                      <input
                        className="settings-input"
                        value={form.scheduleTz}
                        onChange={(event) => setForm({ ...form, scheduleTz: event.target.value })}
                        placeholder={t("settings.routines.scheduleTzPlaceholder")}
                      />
                    </div>
                  )}
                  {form.scheduleKind === "every" && (
                    <input
                      className="settings-input"
                      type="number"
                      min={1}
                      value={form.scheduleEveryMinutes}
                      onChange={(event) =>
                        setForm({
                          ...form,
                          scheduleEveryMinutes: Math.max(1, Number(event.target.value || 1)),
                        })
                      }
                    />
                  )}
                  {form.scheduleKind === "at" && (
                    <input
                      className="settings-input"
                      type="datetime-local"
                      value={form.scheduleAt}
                      onChange={(event) => setForm({ ...form, scheduleAt: event.target.value })}
                    />
                  )}
                </div>
              )}

              {canManageApiHooks ? (
                <TriggerToggle
                  checked={form.apiEnabled}
                  label={t("settings.routines.triggerApiLabel")}
                  description={t("settings.routines.triggerApiDescription")}
                  onChange={(checked) => setForm({ ...form, apiEnabled: checked })}
                />
              ) : (
                <p className="settings-help" role="status">
                  {t("settings.routines.apiHooksUnavailable")}
                </p>
              )}
              {canManageApiHooks && form.apiEnabled && (
                <input
                  className="settings-input"
                  value={form.apiPath}
                  onChange={(event) => setForm({ ...form, apiPath: event.target.value })}
                  placeholder={t("settings.routines.apiPathPlaceholder")}
                />
              )}

              <TriggerToggle
                checked={form.connectorEventEnabled}
                label={t("settings.routines.triggerConnectorEventLabel")}
                description={t("settings.routines.triggerConnectorEventDescription")}
                onChange={(checked) => setForm({ ...form, connectorEventEnabled: checked })}
              />
              {form.connectorEventEnabled && (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                    gap: 12,
                  }}
                >
                  <input
                    className="settings-input"
                    value={form.connectorEventConnectorId}
                    onChange={(event) =>
                      setForm({ ...form, connectorEventConnectorId: event.target.value })
                    }
                    placeholder={t("settings.routines.connectorIdPlaceholder")}
                  />
                  <input
                    className="settings-input"
                    value={form.connectorEventChangeType}
                    onChange={(event) =>
                      setForm({ ...form, connectorEventChangeType: event.target.value })
                    }
                    placeholder={t("settings.routines.connectorChangeTypePlaceholder")}
                  />
                  <input
                    className="settings-input"
                    value={form.connectorEventResourceUriContains}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        connectorEventResourceUriContains: event.target.value,
                      })
                    }
                    placeholder={t("settings.routines.connectorResourceUriPlaceholder")}
                  />
                </div>
              )}

              <TriggerToggle
                checked={form.channelEventEnabled}
                label={t("settings.routines.triggerChannelEventLabel")}
                description={t("settings.routines.triggerChannelEventDescription")}
                onChange={(checked) => setForm({ ...form, channelEventEnabled: checked })}
              />
              {form.channelEventEnabled && (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                    gap: 12,
                  }}
                >
                  <input
                    className="settings-input"
                    value={form.channelEventChannelType}
                    onChange={(event) =>
                      setForm({ ...form, channelEventChannelType: event.target.value })
                    }
                    placeholder={t("settings.routines.channelTypePlaceholder")}
                  />
                  <input
                    className="settings-input"
                    value={form.channelEventChatId}
                    onChange={(event) =>
                      setForm({ ...form, channelEventChatId: event.target.value })
                    }
                    placeholder={t("settings.routines.channelIdPlaceholder")}
                  />
                  <input
                    className="settings-input"
                    value={form.channelEventTextContains}
                    onChange={(event) =>
                      setForm({ ...form, channelEventTextContains: event.target.value })
                    }
                    placeholder={t("settings.routines.channelTextContainsPlaceholder")}
                  />
                  <input
                    className="settings-input"
                    value={form.channelEventSenderContains}
                    onChange={(event) =>
                      setForm({ ...form, channelEventSenderContains: event.target.value })
                    }
                    placeholder={t("settings.routines.channelSenderContainsPlaceholder")}
                  />
                </div>
              )}

              <TriggerToggle
                checked={form.mailboxEventEnabled}
                label={t("settings.routines.triggerMailboxEventLabel")}
                description={t("settings.routines.triggerMailboxEventDescription")}
                onChange={(checked) => setForm({ ...form, mailboxEventEnabled: checked })}
              />
              {form.mailboxEventEnabled && (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                    gap: 12,
                  }}
                >
                  <label className="settings-field">
                    <span>{t("settings.routines.mailboxAccountLabel")}</span>
                    <select
                      className="settings-input"
                      value={form.mailboxEventAccountId}
                      onChange={(event) =>
                        setForm({ ...form, mailboxEventAccountId: event.target.value })
                      }
                    >
                      <option value="">{t("settings.routines.mailboxAccountSelect")}</option>
                      {form.mailboxEventAccountId &&
                        !mailboxAccounts.some(
                          (account) => account.id === form.mailboxEventAccountId,
                        ) && (
                          <option value={form.mailboxEventAccountId}>
                            {t("settings.routines.mailboxAccountUnavailable")}
                          </option>
                        )}
                      {mailboxAccounts.map((account) => (
                        <option key={account.id} value={account.id}>
                          {account.address} · {account.provider} ·{" "}
                          {statusChipLabel(t, account.status)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <input
                    className="settings-input"
                    value={form.mailboxEventType}
                    onChange={(event) => setForm({ ...form, mailboxEventType: event.target.value })}
                    placeholder={t("settings.routines.mailboxEventTypePlaceholder")}
                  />
                  <input
                    className="settings-input"
                    value={form.mailboxEventProvider}
                    onChange={(event) =>
                      setForm({ ...form, mailboxEventProvider: event.target.value })
                    }
                    placeholder={t("settings.routines.mailboxProviderPlaceholder")}
                  />
                  <input
                    className="settings-input"
                    value={form.mailboxEventSubjectContains}
                    onChange={(event) =>
                      setForm({ ...form, mailboxEventSubjectContains: event.target.value })
                    }
                    placeholder={t("settings.routines.mailboxSubjectContainsPlaceholder")}
                  />
                  <input
                    className="settings-input"
                    value={form.mailboxEventLabelContains}
                    onChange={(event) =>
                      setForm({ ...form, mailboxEventLabelContains: event.target.value })
                    }
                    placeholder={t("settings.routines.mailboxLabelContainsPlaceholder")}
                  />
                </div>
              )}

              <TriggerToggle
                checked={form.githubEventEnabled}
                label={t("settings.routines.triggerGithubEventLabel")}
                description={t("settings.routines.triggerGithubEventDescription")}
                onChange={(checked) => setForm({ ...form, githubEventEnabled: checked })}
              />
              {form.githubEventEnabled && (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                    gap: 12,
                  }}
                >
                  <input
                    className="settings-input"
                    value={form.githubEventName}
                    onChange={(event) => setForm({ ...form, githubEventName: event.target.value })}
                    placeholder={t("settings.routines.githubEventNamePlaceholder")}
                  />
                  <input
                    className="settings-input"
                    value={form.githubEventRepository}
                    onChange={(event) =>
                      setForm({ ...form, githubEventRepository: event.target.value })
                    }
                    placeholder={t("settings.routines.githubRepositoryPlaceholder")}
                  />
                  <input
                    className="settings-input"
                    value={form.githubEventAction}
                    onChange={(event) =>
                      setForm({ ...form, githubEventAction: event.target.value })
                    }
                    placeholder={t("settings.routines.githubActionPlaceholder")}
                  />
                  <input
                    className="settings-input"
                    value={form.githubEventRef}
                    onChange={(event) => setForm({ ...form, githubEventRef: event.target.value })}
                    placeholder={t("settings.routines.githubRefPlaceholder")}
                  />
                </div>
              )}

              <TriggerToggle
                checked={form.manualEnabled}
                label={t("settings.routines.triggerManualLabel")}
                description={t("settings.routines.triggerManualDescription")}
                onChange={(checked) => setForm({ ...form, manualEnabled: checked })}
              />
            </div>
          </div>

          <div
            role="note"
            style={{
              display: "grid",
              gap: 8,
              padding: 14,
              border: "1px solid var(--color-border, rgba(127, 127, 127, 0.2))",
              borderRadius: "var(--radius-md)",
              fontSize: 13,
              lineHeight: 1.5,
            }}
          >
            <strong>{t("settings.routines.noteTitle")}</strong>
            <span>
              {t("settings.routines.noteDefinition", {
                target: form.executionTargetKind.replace(/_/g, " "),
              })}
            </span>
            <span>
              {cronStatus?.scheduler
                ? t("settings.routines.noteSchedulerReported", {
                    runner:
                      cronStatus.scheduler.runnerKind === "daemon"
                        ? t("settings.routines.noteSchedulerRunnerDaemon")
                        : cronStatus.scheduler.runnerKind === "desktop"
                          ? t("settings.routines.noteSchedulerRunnerDesktop")
                          : t("settings.routines.noteSchedulerRunnerProcess"),
                    hostSuffix: cronStatus.scheduler.runnerHost
                      ? t("settings.routines.noteSchedulerHostSuffix", {
                          host: cronStatus.scheduler.runnerHost,
                        })
                      : "",
                    state:
                      cronStatus.scheduler.state === "running"
                        ? t("settings.routines.noteSchedulerStateRunning")
                        : cronStatus.scheduler.state === "disabled"
                          ? t("settings.routines.noteSchedulerStateDisabled")
                          : cronStatus.scheduler.state === "not_started"
                            ? t("settings.routines.noteSchedulerStateNotStarted")
                            : t("settings.routines.noteSchedulerStateUnavailable"),
                    observedAt: new Date(cronStatus.scheduler.observedAtMs).toLocaleTimeString(),
                    timeZone: cronStatus.scheduler.timeZone,
                  })
                : t("settings.routines.noteSchedulerUnavailable")}{" "}
              {t("settings.routines.noteSchedulerCaveat")}
            </span>
            {form.scheduleEnabled && (
              <span>
                {form.scheduleKind === "cron"
                  ? t("settings.routines.scheduleCalendar", {
                      expr: form.scheduleExpr || t("settings.routines.cronExpressionNotSet"),
                      timezone: form.scheduleTz.trim()
                        ? t("settings.routines.scheduleTimezone", {
                            timezone: form.scheduleTz.trim(),
                          })
                        : t("settings.routines.scheduleProcessTimezone", {
                            timezone:
                              cronStatus?.scheduler?.timeZone ||
                              t("settings.routines.unknownTimezone"),
                          }),
                    })
                  : form.scheduleKind === "every"
                    ? t("settings.routines.scheduleInterval", {
                        minutes: form.scheduleEveryMinutes,
                      })
                    : form.scheduleAt
                      ? t("settings.routines.scheduleOneShot", {
                          time: new Date(form.scheduleAt).toLocaleString(),
                        })
                      : t("settings.routines.scheduleOneShotEmpty")}{" "}
                {t("settings.routines.scheduleOverdueCaveat")}
              </span>
            )}
            <span>
              {t("settings.routines.approvalNote", {
                mode: form.approvalMode.replace(/_/g, " "),
              })}
            </span>
          </div>

          <div style={{ display: "flex", gap: 12, justifyContent: "flex-end" }}>
            <button
              className="settings-button primary"
              onClick={saveRoutine}
              disabled={saving || !workspacesLoaded}
            >
              <Save size={16} />
              {saving ? t("settings.routines.saving") : t("settings.routines.saveRoutine")}
            </button>
          </div>
        </div>
      )}

      <div className="settings-section" style={{ display: "grid", gap: 16 }}>
        {routineListDisplayState === "unavailable" ? (
          <div className="settings-empty-state" role="status">
            {t("settings.routines.routineListUnavailable")}
          </div>
        ) : routineListDisplayState === "empty" ? (
          <div className="settings-empty-state">{t("settings.routines.noRoutines")}</div>
        ) : (
          routines.map((routine) => {
            const routineRuns = (runsByRoutine.get(routine.id) || []).slice(0, 5);
            const apiTrigger = routine.triggers.find((trigger) => trigger.type === "api");
            const workspace = workspaceMap.get(routine.workspaceId);
            return (
              <div
                key={routine.id}
                style={{
                  border: "1px solid var(--color-border, rgba(127, 127, 127, 0.2))",
                  borderRadius: "var(--radius-md)",
                  padding: 16,
                  display: "grid",
                  gap: 14,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: 16,
                    alignItems: "flex-start",
                  }}
                >
                  <div>
                    <div
                      style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}
                    >
                      <strong>{routine.name}</strong>
                      <span style={chipStyle}>
                        {routine.enabled
                          ? t("settings.routines.enabledChip")
                          : t("settings.routines.disabledChip")}
                      </span>
                      <span style={chipStyle}>
                        {routine.executionTarget.kind.replace(/_/g, " ")}
                      </span>
                      <span style={chipStyle}>{workspace?.name || routine.workspaceId}</span>
                    </div>
                    {routine.description && (
                      <div className="settings-description" style={{ marginTop: 8 }}>
                        {routine.description}
                      </div>
                    )}
                  </div>

                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button
                      className="settings-button"
                      onClick={() => runRoutineNow(routine.id)}
                      disabled={saving || !routine.enabled}
                      title={routine.enabled ? undefined : "Enable this routine to run it."}
                    >
                      <Play size={16} />
                      {t("settings.routines.runNow")}
                    </button>
                    <button className="settings-button" onClick={() => startEdit(routine)}>
                      <Pencil size={16} />
                      {t("settings.routines.edit")}
                    </button>
                    <button
                      className="settings-button danger"
                      onClick={() => deleteRoutine(routine.id)}
                      disabled={saving}
                    >
                      <Trash2 size={16} />
                      {t("settings.routines.delete")}
                    </button>
                  </div>
                </div>

                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {routine.triggers.map((trigger) => (
                    <span key={trigger.id} style={chipStyle}>
                      {triggerChipLabel(t, trigger.type)}
                    </span>
                  ))}
                  {routine.outputs.map((output, index) => (
                    <span key={`${routine.id}-output-${index}`} style={chipStyle}>
                      {t("settings.routines.outputChip", {
                        kind: triggerChipLabel(t, output.kind),
                      })}
                    </span>
                  ))}
                  {routine.connectorPolicy.connectorIds.map((connectorId) => (
                    <span key={`${routine.id}-${connectorId}`} style={chipStyle}>
                      {t("settings.routines.connectorChip", { connectorId })}
                    </span>
                  ))}
                </div>

                {apiTrigger?.type === "api" && apiBaseUrl && (
                  <div
                    style={{
                      border: "1px solid var(--color-border, rgba(127, 127, 127, 0.2))",
                      borderRadius: "var(--radius-md)",
                      padding: 12,
                      display: "grid",
                      gap: 8,
                    }}
                  >
                    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      <Link2 size={16} />
                      <strong>{t("settings.routines.apiTriggerLabel")}</strong>
                    </div>
                    <code style={{ wordBreak: "break-all" }}>
                      {apiBaseUrl}/{apiTrigger.path || `routines/${routine.id}/${apiTrigger.id}`}
                    </code>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <button
                        className="settings-button"
                        onClick={() =>
                          copyText(
                            `${apiBaseUrl}/${apiTrigger.path || `routines/${routine.id}/${apiTrigger.id}`}`,
                          )
                        }
                      >
                        {t("settings.routines.copyUrl")}
                      </button>
                      {apiTrigger.token && window.coworkBrowserHost !== true && (
                        <>
                          <button
                            className="settings-button"
                            onClick={() => copyText(apiTrigger.token || "")}
                          >
                            {t("settings.routines.copyToken")}
                          </button>
                          {hasHostMethod("regenerateRoutineApiToken") && (
                            <button
                              className="settings-button"
                              onClick={() => regenerateApiToken(routine, apiTrigger.id)}
                              disabled={saving}
                            >
                              {t("settings.routines.rotateToken")}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                )}
                {apiTrigger?.type === "api" && !apiBaseUrl && (
                  <p className="settings-help" role="status">
                    {t("settings.routines.apiEndpointUnavailable")}
                  </p>
                )}

                <div style={{ display: "grid", gap: 8 }}>
                  <strong>{t("settings.routines.recentRuns")}</strong>
                  {!runsLoaded ? (
                    <div className="settings-help">
                      {t("settings.routines.recentRunsUnavailable")}
                    </div>
                  ) : routineRuns.length === 0 ? (
                    <div className="settings-help">{t("settings.routines.noRunsRecorded")}</div>
                  ) : (
                    routineRuns.map((run) => (
                      <div
                        key={run.id}
                        style={{
                          border: "1px solid var(--color-border, rgba(127, 127, 127, 0.16))",
                          borderRadius: "var(--radius-md)",
                          padding: 10,
                          display: "grid",
                          gap: 6,
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            gap: 8,
                            flexWrap: "wrap",
                            alignItems: "center",
                          }}
                        >
                          <span style={chipStyle}>{triggerChipLabel(t, run.triggerType)}</span>
                          <span style={chipStyle}>{statusChipLabel(t, run.status)}</span>
                          <span style={chipStyle}>
                            {t("settings.routines.outputStatusChip", {
                              status: statusChipLabel(t, run.outputStatus),
                            })}
                          </span>
                          <span style={chipStyle}>{formatTime(run.startedAt)}</span>
                        </div>
                        {run.sourceEventSummary && <div>{run.sourceEventSummary}</div>}
                        {run.errorSummary && (
                          <div className="settings-error" style={{ margin: 0 }}>
                            {run.errorSummary}
                          </div>
                        )}
                        {run.artifactsSummary && (
                          <div className="settings-help">{run.artifactsSummary}</div>
                        )}
                        {(run.backingTaskId || run.backingManagedSessionId) && (
                          <div className="settings-help">
                            {run.backingTaskId
                              ? t("settings.routines.taskRef", { taskId: run.backingTaskId })
                              : ""}
                            {run.backingTaskId && run.backingManagedSessionId ? " · " : ""}
                            {run.backingManagedSessionId
                              ? t("settings.routines.sessionRef", {
                                  sessionId: run.backingManagedSessionId,
                                })
                              : ""}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

function TriggerToggle(props: {
  checked: boolean;
  label: string;
  description: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="settings-checkbox" style={{ display: "grid", gap: 4 }}>
      <span style={checkboxRowStyle}>
        <input
          type="checkbox"
          checked={props.checked}
          onChange={(event) => props.onChange(event.target.checked)}
          style={checkboxInputStyle}
        />
        <span>{props.label}</span>
      </span>
      <span className="settings-help" style={{ marginLeft: 28 }}>
        {props.description}
      </span>
    </label>
  );
}

function RoutineCheckbox(props: {
  checked: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="settings-checkbox" style={checkboxRowStyle}>
      <input
        type="checkbox"
        checked={props.checked}
        onChange={(event) => props.onChange(event.target.checked)}
        style={checkboxInputStyle}
      />
      <span style={{ minWidth: 0 }}>{props.label}</span>
    </label>
  );
}

function buildTriggers(form: RoutineFormState, existing: Routine | null): RoutineTrigger[] {
  const findExisting = <T extends RoutineTrigger["type"]>(type: T) =>
    existing?.triggers.find(
      (trigger): trigger is Extract<RoutineTrigger, { type: T }> => trigger.type === type,
    );

  const triggers: RoutineTrigger[] = [];
  const scheduleExisting = findExisting("schedule");
  const apiExisting = findExisting("api");
  const connectorExisting = findExisting("connector_event");
  const channelExisting = findExisting("channel_event");
  const mailboxExisting = findExisting("mailbox_event");
  const githubExisting = findExisting("github_event");
  const manualExisting = findExisting("manual");

  if (form.scheduleEnabled) {
    const previousSchedule = scheduleExisting?.schedule;
    const schedule: CronSchedule =
      form.scheduleKind === "every"
        ? {
            kind: "every",
            everyMs: form.scheduleEveryMinutes * 60_000,
            anchorMs:
              previousSchedule?.kind === "every" && previousSchedule.anchorMs !== undefined
                ? previousSchedule.anchorMs
                : Date.now(),
          }
        : form.scheduleKind === "at"
          ? { kind: "at", atMs: new Date(form.scheduleAt).getTime() }
          : {
              kind: "cron",
              expr: form.scheduleExpr.trim(),
              tz: form.scheduleTz.trim() || undefined,
            };
    triggers.push({
      ...(scheduleExisting || { id: window.crypto.randomUUID() }),
      type: "schedule",
      enabled: true,
      schedule,
    });
  }

  if (form.apiEnabled) {
    triggers.push({
      ...(apiExisting || { id: window.crypto.randomUUID() }),
      type: "api",
      enabled: true,
      path: form.apiPath.trim() || undefined,
    });
  }

  if (form.connectorEventEnabled) {
    triggers.push({
      ...(connectorExisting || { id: window.crypto.randomUUID() }),
      type: "connector_event",
      enabled: true,
      connectorId: form.connectorEventConnectorId.trim(),
      changeType: form.connectorEventChangeType.trim() || undefined,
      resourceUriContains: form.connectorEventResourceUriContains.trim() || undefined,
    });
  }

  if (form.channelEventEnabled) {
    triggers.push({
      ...(channelExisting || { id: window.crypto.randomUUID() }),
      type: "channel_event",
      enabled: true,
      channelType: form.channelEventChannelType.trim() || undefined,
      chatId: form.channelEventChatId.trim() || undefined,
      textContains: form.channelEventTextContains.trim() || undefined,
      senderContains: form.channelEventSenderContains.trim() || undefined,
    });
  }

  if (form.mailboxEventEnabled) {
    triggers.push({
      ...(mailboxExisting || { id: window.crypto.randomUUID() }),
      type: "mailbox_event",
      enabled: true,
      accountId: form.mailboxEventAccountId.trim() || undefined,
      eventType: form.mailboxEventType.trim() || undefined,
      provider: form.mailboxEventProvider.trim() || undefined,
      subjectContains: form.mailboxEventSubjectContains.trim() || undefined,
      labelContains: form.mailboxEventLabelContains.trim() || undefined,
    });
  }

  if (form.githubEventEnabled) {
    triggers.push({
      ...(githubExisting || { id: window.crypto.randomUUID() }),
      type: "github_event",
      enabled: true,
      eventName: form.githubEventName.trim() || undefined,
      repository: form.githubEventRepository.trim() || undefined,
      action: form.githubEventAction.trim() || undefined,
      ref: form.githubEventRef.trim() || undefined,
    });
  }

  if (form.manualEnabled) {
    triggers.push({
      ...(manualExisting || { id: window.crypto.randomUUID() }),
      type: "manual",
      enabled: true,
    });
  }

  return triggers;
}

function buildOutputs(form: RoutineFormState): RoutineOutput[] {
  const outputs: RoutineOutput[] = [];
  if (form.outputTaskOnly || (!form.outputChannelMessage && !form.outputWebhookResponse)) {
    outputs.push({ kind: "task_only" });
  }
  if (form.outputChannelMessage) {
    outputs.push({
      kind: "channel_message",
      channelType: form.outputChannelType.trim() || undefined,
      channelId: form.outputChannelId.trim() || undefined,
      summaryOnly: form.outputSummaryOnly,
      deliverOnSuccess: form.outputDeliverOnSuccess,
      deliverOnError: form.outputDeliverOnError,
    });
  }
  if (form.outputWebhookResponse) {
    outputs.push({
      kind: "webhook_response",
      statusCode: form.outputWebhookStatusCode,
      message: form.outputWebhookMessage.trim() || undefined,
      includeTaskId: form.outputWebhookIncludeTaskId,
    });
  }
  return outputs;
}

function toDateTimeLocal(timestampMs: number): string {
  const date = new Date(timestampMs);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatTime(timestampMs: number): string {
  return new Date(timestampMs).toLocaleString();
}
