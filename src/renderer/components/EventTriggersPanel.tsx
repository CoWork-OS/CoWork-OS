import React, { useState, useEffect, useCallback, useRef } from "react";
import { Zap, Plus, Trash2, ToggleLeft, ToggleRight, History, ChevronDown } from "lucide-react";
import { invokeMcpApi } from "../host/browser-mcp-bridge";
import { EventGateSettings } from "./EventGate/EventGateSettings";
import { formatCount } from "../utils/plural";
import { ipcErrorMessage } from "../utils/ipc-error-message";
import { settingsChannelsCommonCopy } from "../i18n/settings/channels-common";
import { useTranslation } from "../i18n/useTranslation";
import { translate, type CatalogStringKey, type Translator } from "../i18n/catalog";
import { getLanguage } from "../i18n";

interface TriggerCondition {
  field: string;
  operator: string;
  value: string;
}

interface TriggerAction {
  type: string;
  config: Record<string, Any>;
}

interface EventTrigger {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  source: string;
  conditions: TriggerCondition[];
  conditionLogic?: string;
  action: TriggerAction;
  workspaceId: string;
  cooldownMs?: number;
  lastFiredAt?: number;
  fireCount: number;
  createdAt: number;
  updatedAt: number;
}

interface TriggerHistoryEntry {
  id: string;
  triggerId: string;
  firedAt: number;
  eventData: Record<string, unknown>;
  actionResult?: string;
  taskId?: string;
  gateDecision?: "act" | "ignore";
  gateReason?: string;
}

interface MCPServerOption {
  id: string;
  name: string;
  status: string;
}
interface MCPEventOption {
  name: string;
  description?: string;
  delivery: Array<"webhook" | "poll" | "push">;
  inputSchema: Record<string, Any>;
}

const SOURCES = [
  "mailbox_event",
  "channel_message",
  "email",
  "webhook",
  "connector_event",
  "mcp_event",
] as const;

const OPERATORS = [
  "contains",
  "equals",
  "matches",
  "starts_with",
  "ends_with",
  "not_contains",
  "not_equals",
] as const;

const FIELDS_BY_SOURCE: Record<string, string[]> = {
  channel_message: ["text", "senderName", "chatId", "channelType"],
  mailbox_event: [
    "eventType",
    "subject",
    "summary",
    "workspaceId",
    "accountId",
    "provider",
    "threadId",
    "evidenceCount",
    "needsReply",
    "staleFollowup",
    "cleanupCandidate",
    "commitmentCount",
    "confidence",
    "primaryContactEmail",
    "primaryContactName",
    "company",
    "domain",
    "projectHint",
    "actionType",
    "draftId",
    "tone",
    "commitmentId",
    "dueAt",
    "ownerEmail",
  ],
  email: [
    "eventType",
    "subject",
    "summary",
    "workspaceId",
    "accountId",
    "provider",
    "threadId",
    "evidenceCount",
    "needsReply",
    "staleFollowup",
    "cleanupCandidate",
    "commitmentCount",
    "confidence",
    "primaryContactEmail",
    "primaryContactName",
    "company",
    "domain",
    "projectHint",
    "actionType",
    "draftId",
    "tone",
    "commitmentId",
    "dueAt",
    "ownerEmail",
  ],
  webhook: ["path", "method", "body"],
  connector_event: ["changeType", "serverId", "connectorId", "resourceUri", "data"],
  mcp_event: ["data", "eventId", "eventName"],
};

/** Maps a stable source identifier to its catalog label key (source picker). */
const SOURCE_LABEL_KEYS: Record<string, CatalogStringKey> = {
  mailbox_event: "settings.eventTriggers.sources.mailbox_event",
  channel_message: "settings.eventTriggers.sources.channel_message",
  email: "settings.eventTriggers.sources.email",
  webhook: "settings.eventTriggers.sources.webhook",
  connector_event: "settings.eventTriggers.sources.connector_event",
  mcp_event: "settings.eventTriggers.sources.mcp_event",
};

/** Maps a stable source identifier to its catalog key for summary lines. */
const SOURCE_SUMMARY_KEYS: Record<string, CatalogStringKey> = {
  mailbox_event: "settings.eventTriggers.sourceSummary.mailbox_event",
  channel_message: "settings.eventTriggers.sourceSummary.channel_message",
  email: "settings.eventTriggers.sourceSummary.email",
  webhook: "settings.eventTriggers.sourceSummary.webhook",
  connector_event: "settings.eventTriggers.sourceSummary.connector_event",
  mcp_event: "settings.eventTriggers.sourceSummary.mcp_event",
};

/** Maps a stable condition operator to its catalog label key. */
const OPERATOR_LABEL_KEYS: Record<string, CatalogStringKey> = {
  contains: "settings.eventTriggers.operators.contains",
  equals: "settings.eventTriggers.operators.equals",
  matches: "settings.eventTriggers.operators.matches",
  starts_with: "settings.eventTriggers.operators.starts_with",
  ends_with: "settings.eventTriggers.operators.ends_with",
  not_contains: "settings.eventTriggers.operators.not_contains",
  not_equals: "settings.eventTriggers.operators.not_equals",
};

/** Maps a stable MCP subscription status to its catalog label key. */
const SUBSCRIPTION_STATUS_KEYS: Record<string, CatalogStringKey> = {
  pending: "settings.eventTriggers.subscriptionStatus.pending",
  active: "settings.eventTriggers.subscriptionStatus.active",
  gap: "settings.eventTriggers.subscriptionStatus.gap",
  error: "settings.eventTriggers.subscriptionStatus.error",
  removing: "settings.eventTriggers.subscriptionStatus.removing",
  terminated: "settings.eventTriggers.subscriptionStatus.terminated",
};

function sourceLabel(t: Translator, source: string): string {
  const key = SOURCE_LABEL_KEYS[source];
  return key ? t(key) : source;
}

/**
 * Localized source name for summary lines. Unknown sources keep the legacy
 * fallback: the identifier with its first underscore replaced by a space.
 */
function sourceSummary(t: Translator, source: string): string {
  const key = SOURCE_SUMMARY_KEYS[source];
  return key ? t(key) : source.replace("_", " ");
}

function operatorLabel(t: Translator, operator: string): string {
  const key = OPERATOR_LABEL_KEYS[operator];
  return key ? t(key) : operator;
}

/** Localized subscription status; unknown statuses stay verbatim. */
function subscriptionStatusText(t: Translator, status: string): string {
  const key = SUBSCRIPTION_STATUS_KEYS[status];
  return key ? t(key) : status;
}

function gateDecisionText(t: Translator, decision: "act" | "ignore"): string {
  return decision === "act"
    ? t("settings.eventTriggers.gateDecision.act")
    : t("settings.eventTriggers.gateDecision.ignore");
}

function firedCountText(t: Translator, count: number): string {
  return count === 1
    ? t("settings.eventTriggers.firedCount.one", { count })
    : t("settings.eventTriggers.firedCount.many", { count });
}

/** Example triggers shown when empty; clicking one populates the form */
type ExampleTrigger = {
  name: string;
  source: string;
  conditions: TriggerCondition[];
  actionTitle?: string;
  actionPrompt: string;
  actionType?: "create_task" | "wake_agent";
  agentRoleId?: string;
};

/**
 * Stable example definitions. Localized name/title/prompt live in the catalog
 * under settings.eventTriggers.examples.*; identifiers and values stay here.
 */
const EXAMPLE_TRIGGERS: Array<{
  nameKey: CatalogStringKey;
  actionTitleKey?: CatalogStringKey;
  actionPromptKey: CatalogStringKey;
  source: string;
  conditions: TriggerCondition[];
  actionType?: "create_task" | "wake_agent";
  agentRoleId?: string;
}> = [
  {
    nameKey: "settings.eventTriggers.examples.urgentDeployAlert.name",
    actionTitleKey: "settings.eventTriggers.examples.urgentDeployAlert.actionTitle",
    actionPromptKey: "settings.eventTriggers.examples.urgentDeployAlert.actionPrompt",
    source: "channel_message",
    conditions: [{ field: "text", operator: "contains", value: "urgent" }],
  },
  {
    nameKey: "settings.eventTriggers.examples.bugReportTriage.name",
    actionTitleKey: "settings.eventTriggers.examples.bugReportTriage.actionTitle",
    actionPromptKey: "settings.eventTriggers.examples.bugReportTriage.actionPrompt",
    source: "channel_message",
    conditions: [{ field: "text", operator: "contains", value: "bug" }],
  },
  {
    nameKey: "settings.eventTriggers.examples.urgentReplyNeeded.name",
    actionTitleKey: "settings.eventTriggers.examples.urgentReplyNeeded.actionTitle",
    actionPromptKey: "settings.eventTriggers.examples.urgentReplyNeeded.actionPrompt",
    source: "mailbox_event",
    conditions: [
      { field: "eventType", operator: "equals", value: "thread_classified" },
      { field: "needsReply", operator: "equals", value: "true" },
      { field: "subject", operator: "contains", value: "urgent" },
    ],
  },
  {
    nameKey: "settings.eventTriggers.examples.commitmentFollowUp.name",
    actionTitleKey: "settings.eventTriggers.examples.commitmentFollowUp.actionTitle",
    actionPromptKey: "settings.eventTriggers.examples.commitmentFollowUp.actionPrompt",
    source: "mailbox_event",
    conditions: [
      { field: "eventType", operator: "equals", value: "commitments_extracted" },
      { field: "commitmentCount", operator: "gt", value: "0" },
    ],
  },
  {
    nameKey: "settings.eventTriggers.examples.staleFollowUpWake.name",
    actionPromptKey: "settings.eventTriggers.examples.staleFollowUpWake.actionPrompt",
    source: "mailbox_event",
    conditions: [
      { field: "eventType", operator: "equals", value: "thread_classified" },
      { field: "staleFollowup", operator: "equals", value: "true" },
    ],
    actionType: "wake_agent",
    agentRoleId: "agent-founder",
  },
  {
    nameKey: "settings.eventTriggers.examples.webhookDeploy.name",
    actionTitleKey: "settings.eventTriggers.examples.webhookDeploy.actionTitle",
    actionPromptKey: "settings.eventTriggers.examples.webhookDeploy.actionPrompt",
    source: "webhook",
    conditions: [{ field: "path", operator: "equals", value: "/deploy" }],
  },
  {
    nameKey: "settings.eventTriggers.examples.jiraIssueChanged.name",
    actionTitleKey: "settings.eventTriggers.examples.jiraIssueChanged.actionTitle",
    actionPromptKey: "settings.eventTriggers.examples.jiraIssueChanged.actionPrompt",
    source: "connector_event",
    conditions: [
      { field: "connectorId", operator: "equals", value: "jira" },
      { field: "changeType", operator: "equals", value: "resource_updated" },
    ],
  },
  {
    nameKey: "settings.eventTriggers.examples.googleDocChanged.name",
    actionTitleKey: "settings.eventTriggers.examples.googleDocChanged.actionTitle",
    actionPromptKey: "settings.eventTriggers.examples.googleDocChanged.actionPrompt",
    source: "connector_event",
    conditions: [
      { field: "connectorId", operator: "equals", value: "google-workspace" },
      { field: "changeType", operator: "equals", value: "resource_updated" },
      { field: "resourceUri", operator: "contains", value: "docs.google.com" },
    ],
  },
];

export const EventTriggersPanel: React.FC<{
  workspaceId?: string;
  focusTriggerId?: string;
}> = ({ workspaceId, focusTriggerId }) => {
  const { t, language } = useTranslation();
  const common = settingsChannelsCommonCopy[language];
  const [triggers, setTriggers] = useState<EventTrigger[]>([]);
  const [triggersLoaded, setTriggersLoaded] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [expandedHistory, setExpandedHistory] = useState<string | null>(null);
  const [history, setHistory] = useState<TriggerHistoryEntry[]>([]);
  const [mcpServers, setMcpServers] = useState<MCPServerOption[]>([]);
  const [mcpEvents, setMcpEvents] = useState<MCPEventOption[]>([]);
  const [mcpServerId, setMcpServerId] = useState("");
  const [mcpEventName, setMcpEventName] = useState("");
  const [mcpArgsJson, setMcpArgsJson] = useState("{}");
  const [mcpMode, setMcpMode] = useState<"webhook" | "poll">("webhook");
  const [mcpCallbackUrl, setMcpCallbackUrl] = useState("");
  const [mcpReceiverPort, setMcpReceiverPort] = useState<number | null>(null);
  const [formError, setFormError] = useState("");
  const [subscriptionStatuses, setSubscriptionStatuses] = useState<
    Array<{
      triggerId: string;
      status: string;
      error?: string;
    }>
  >([]);
  const appliedFocusTriggerId = useRef<string | null>(null);

  // Form state
  const [name, setName] = useState("");
  const [source, setSource] = useState("mailbox_event");
  const [conditions, setConditions] = useState<TriggerCondition[]>([
    { field: "eventType", operator: "equals", value: "thread_classified" },
  ]);
  const [actionType, setActionType] = useState<"create_task" | "wake_agent">("create_task");
  const [actionPrompt, setActionPrompt] = useState("");
  const [actionTitle, setActionTitle] = useState("");
  const [actionAgentRoleId, setActionAgentRoleId] = useState("");
  const [runMode, setRunMode] = useState<"new_task" | "thread_follow_up">("new_task");
  const [targetTaskId, setTargetTaskId] = useState("");

  const examples: ExampleTrigger[] = EXAMPLE_TRIGGERS.map((ex) => ({
    name: t(ex.nameKey),
    source: ex.source,
    conditions: ex.conditions,
    actionTitle: ex.actionTitleKey ? t(ex.actionTitleKey) : "",
    actionPrompt: t(ex.actionPromptKey),
    actionType: ex.actionType,
    agentRoleId: ex.agentRoleId,
  }));

  const loadTriggers = useCallback(async () => {
    try {
      const result = await (window as Any).electronAPI.listTriggers(workspaceId || "");
      setTriggers(result || []);
    } catch {
      // API not available yet
    } finally {
      setTriggersLoaded(true);
    }
  }, [workspaceId]);

  useEffect(() => {
    loadTriggers();
  }, [loadTriggers]);

  useEffect(() => {
    if (!mcpServerId) {
      setMcpEvents([]);
      return;
    }
    let current = true;
    void (window as Any).electronAPI
      .listMcpEvents(mcpServerId)
      .then((events: MCPEventOption[]) => {
        if (current) setMcpEvents(Array.isArray(events) ? events : []);
      })
      .catch((error: Error) => {
        if (!current) return;
        setMcpEvents([]);
        setFormError(ipcErrorMessage(error));
      });
    return () => {
      current = false;
    };
  }, [mcpServerId]);

  useEffect(() => {
    const loadStatuses = () => {
      void (window as Any).electronAPI
        .getMcpEventsStatus?.()
        .then((statuses: typeof subscriptionStatuses) => setSubscriptionStatuses(statuses || []))
        .catch(() => undefined);
      void window.electronAPI
        .getMcpEventsReceiverPort?.()
        .then((port: number | null) => setMcpReceiverPort(port))
        .catch(() => setMcpReceiverPort(null));
    };
    loadStatuses();
    const interval = setInterval(loadStatuses, 15_000);
    return () => clearInterval(interval);
  }, [triggers]);

  useEffect(() => {
    const loadMcpServers = async () => {
      try {
        const statuses =
          await invokeMcpApi<Array<{ id: string; name: string; status: string }>>("getMCPStatus");
        if (Array.isArray(statuses)) {
          setMcpServers(
            statuses.map((status) => ({
              id: status.id,
              name: status.name,
              status: status.status,
            })),
          );
        }
      } catch {
        // API not available yet
      }
    };
    void loadMcpServers();
  }, []);

  const getConditionValue = useCallback(
    (field: string) => conditions.find((condition) => condition.field === field)?.value || "",
    [conditions],
  );

  const upsertCondition = useCallback((field: string, value: string, operator = "equals") => {
    setConditions((prev) => {
      const existing = prev.findIndex((condition) => condition.field === field);
      if (!value.trim()) {
        return existing >= 0 ? prev.filter((condition) => condition.field !== field) : prev;
      }
      if (existing >= 0) {
        return prev.map((condition, idx) =>
          idx === existing ? { ...condition, operator, value } : condition,
        );
      }
      return [...prev, { field, operator, value }];
    });
  }, []);

  const addCondition = () => {
    const fields = FIELDS_BY_SOURCE[source] || ["text"];
    setConditions([...conditions, { field: fields[0], operator: "contains", value: "" }]);
  };

  const removeCondition = (idx: number) => {
    setConditions(conditions.filter((_, i) => i !== idx));
  };

  const updateCondition = (idx: number, updates: Partial<TriggerCondition>) => {
    setConditions(conditions.map((c, i) => (i === idx ? { ...c, ...updates } : c)));
  };

  const handleAdd = async () => {
    if (!name.trim()) return;
    setFormError("");
    try {
      // The evaluator treats a pattern it cannot compile as "no match", so a typo saved a
      // trigger that could never fire.
      if (source !== "mcp_event") {
        for (const condition of conditions) {
          if (condition.operator !== "matches") continue;
          try {
            new RegExp(condition.value, "i");
          } catch {
            throw new Error(
              t("settings.eventTriggers.invalidRegexError", {
                value: String(condition.value).slice(0, 80),
              }),
            );
          }
        }
      }
      let mcpEvent: Record<string, Any> | undefined;
      if (source === "mcp_event") {
        const selected = mcpEvents.find((event) => event.name === mcpEventName);
        if (!mcpServerId || !selected || !selected.delivery.includes(mcpMode)) {
          throw new Error(t("settings.eventTriggers.selectMcpEventError"));
        }
        const args = JSON.parse(mcpArgsJson);
        if (!args || typeof args !== "object" || Array.isArray(args)) {
          throw new Error(t("settings.eventTriggers.invalidSubscriptionArgsError"));
        }
        if (mcpMode === "webhook" && !mcpCallbackUrl.trim()) {
          throw new Error(t("settings.eventTriggers.callbackUrlRequiredError"));
        }
        mcpEvent = {
          serverId: mcpServerId,
          name: mcpEventName,
          arguments: args,
          delivery: mcpMode,
          ...(mcpMode === "webhook" ? { callbackUrl: mcpCallbackUrl.trim() } : {}),
        };
        if (runMode === "thread_follow_up" && !targetTaskId.trim()) {
          throw new Error(t("settings.eventTriggers.targetTaskIdRequiredError"));
        }
      }
      await (window as Any).electronAPI.addTrigger({
        name: name.trim(),
        enabled: true,
        source,
        conditions: source === "mcp_event" ? [] : conditions,
        conditionLogic: "all",
        action: {
          type: actionType,
          config:
            actionType === "wake_agent"
              ? {
                  prompt: actionPrompt,
                  agentRoleId: actionAgentRoleId.trim(),
                  ...(mcpEvent ? { mcpEvent } : {}),
                }
              : {
                  prompt: actionPrompt,
                  title:
                    actionTitle || t("automation.triggers.defaultTaskTitle", { name: name.trim() }),
                  workspaceId,
                  ...(mcpEvent ? { mcpEvent } : {}),
                  ...(source === "mcp_event" ? { runMode, targetTaskId: targetTaskId.trim() } : {}),
                },
        },
        workspaceId: workspaceId || "",
        ...(source === "mcp_event" ? { cooldownMs: 0 } : {}),
      });
      setShowForm(false);
      setName("");
      setConditions([{ field: "text", operator: "contains", value: "" }]);
      setActionType("create_task");
      setActionPrompt("");
      setActionTitle("");
      setActionAgentRoleId("");
      setRunMode("new_task");
      setTargetTaskId("");
      loadTriggers();
    } catch (err) {
      setFormError(
        err instanceof Error
          ? ipcErrorMessage(err)
          : translate(getLanguage(), "settings.eventTriggers.createTriggerFailed"),
      );
    }
  };

  const toggleTrigger = async (id: string, enabled: boolean) => {
    try {
      await (window as Any).electronAPI.updateTrigger(id, { enabled });
      loadTriggers();
    } catch {
      // ignore
    }
  };

  const deleteTrigger = async (id: string) => {
    try {
      await (window as Any).electronAPI.removeTrigger(id);
      loadTriggers();
    } catch {
      // ignore
    }
  };

  const applyExample = (ex: ExampleTrigger) => {
    setName(ex.name);
    setSource(ex.source);
    setConditions(ex.conditions.map((c) => ({ ...c })));
    setActionType(ex.actionType || "create_task");
    setActionTitle(ex.actionTitle || "");
    setActionPrompt(ex.actionPrompt);
    setActionAgentRoleId(ex.agentRoleId || "");
    setShowForm(true);
  };

  const loadHistory = async (triggerId: string) => {
    if (expandedHistory === triggerId) {
      setExpandedHistory(null);
      return;
    }
    try {
      const result = await (window as Any).electronAPI.getTriggerHistory(triggerId);
      setHistory(result || []);
      setExpandedHistory(triggerId);
    } catch {
      setExpandedHistory(triggerId);
    }
  };

  useEffect(() => {
    if (!focusTriggerId || !triggersLoaded || appliedFocusTriggerId.current === focusTriggerId)
      return;
    appliedFocusTriggerId.current = focusTriggerId;
    if (triggers.some((trigger) => trigger.id === focusTriggerId)) {
      void loadHistory(focusTriggerId);
    }
  }, [focusTriggerId, loadHistory, triggers, triggersLoaded]);

  const fields = FIELDS_BY_SOURCE[source] || ["text"];

  return (
    <div style={{ padding: 16 }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 16,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }} lang={language}>
          <Zap size={18} style={{ color: "var(--color-accent)" }} />
          <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: "var(--color-text)" }}>
            {t("settings.eventTriggers.heading")}
          </h3>
          <span style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
            {formatCount(
              triggers.length,
              t("settings.eventTriggers.triggerCount.one"),
              t("settings.eventTriggers.triggerCount.many"),
            )}
          </span>
        </div>
        <button
          onClick={() => setShowForm(!showForm)}
          className="settings-button small"
          lang={language}
        >
          <Plus size={14} /> {t("settings.eventTriggers.addTrigger")}
        </button>
      </div>

      {showForm && (
        <div
          className="event-triggers-form"
          lang={language}
          style={{
            border: "1px solid var(--color-border)",
            borderRadius: 8,
            padding: 16,
            marginBottom: 16,
            background: "var(--color-bg-elevated)",
          }}
        >
          <div style={{ marginBottom: 12 }}>
            <label
              style={{
                fontSize: 12,
                color: "var(--color-text-secondary)",
                display: "block",
                marginBottom: 4,
              }}
            >
              {t("settings.eventTriggers.nameLabel")}
            </label>
            <input
              type="text"
              className="settings-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("settings.eventTriggers.namePlaceholder")}
              style={{ marginBottom: 0 }}
            />
          </div>

          <div style={{ marginBottom: 12 }}>
            <label
              style={{
                fontSize: 12,
                color: "var(--color-text-secondary)",
                display: "block",
                marginBottom: 4,
              }}
            >
              {t("settings.eventTriggers.sourceLabel")}
            </label>
            <select
              aria-label={t("settings.eventTriggers.sourceLabel")}
              value={source}
              onChange={(e) => {
                setSource(e.target.value);
                if (e.target.value === "mcp_event" && !actionPrompt) {
                  setActionPrompt(t("settings.eventTriggers.mcpDefaultPrompt"));
                }
                setConditions([
                  {
                    field: FIELDS_BY_SOURCE[e.target.value]?.[0] || "text",
                    operator: "contains",
                    value: "",
                  },
                ]);
              }}
              className="settings-select event-triggers-select"
            >
              {SOURCES.map((sourceValue) => (
                <option key={sourceValue} value={sourceValue}>
                  {sourceLabel(t, sourceValue)}
                </option>
              ))}
            </select>
          </div>

          {source === "connector_event" && (
            <div
              style={{
                display: "grid",
                gap: 8,
                gridTemplateColumns: "1fr 1fr",
                marginBottom: 12,
              }}
            >
              <div>
                <label
                  style={{
                    fontSize: 12,
                    color: "var(--color-text-secondary)",
                    display: "block",
                    marginBottom: 4,
                  }}
                >
                  {t("settings.eventTriggers.mcpServerLabel")}
                </label>
                <select
                  value={getConditionValue("serverId")}
                  onChange={(e) => upsertCondition("serverId", e.target.value)}
                  className="settings-select event-triggers-select"
                >
                  <option value="">{t("settings.eventTriggers.anyConnectedServer")}</option>
                  {mcpServers.map((server) => (
                    <option key={server.id} value={server.id}>
                      {server.name} ({server.status})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  style={{
                    fontSize: 12,
                    color: "var(--color-text-secondary)",
                    display: "block",
                    marginBottom: 4,
                  }}
                >
                  {t("settings.eventTriggers.resourceUriFilterLabel")}
                </label>
                <input
                  type="text"
                  className="settings-input"
                  value={getConditionValue("resourceUri")}
                  onChange={(e) => upsertCondition("resourceUri", e.target.value, "contains")}
                  placeholder={t("settings.eventTriggers.resourceUriPlaceholder")}
                  style={{ marginBottom: 0 }}
                />
              </div>
            </div>
          )}

          {source === "mcp_event" && (
            <div style={{ display: "grid", gap: 10, marginBottom: 12 }}>
              <label style={{ fontSize: 12 }}>
                {t("settings.eventTriggers.mcpServerLabel")}
                <select
                  className="settings-select event-triggers-select"
                  value={mcpServerId}
                  onChange={(e) => {
                    setMcpServerId(e.target.value);
                    setMcpEventName("");
                  }}
                >
                  <option value="">{t("settings.eventTriggers.selectConnectedServer")}</option>
                  {mcpServers
                    .filter((server) => server.status === "connected")
                    .map((server) => (
                      <option key={server.id} value={server.id}>
                        {server.name}
                      </option>
                    ))}
                </select>
              </label>
              <label style={{ fontSize: 12 }}>
                {t("settings.eventTriggers.eventLabel")}
                <select
                  className="settings-select event-triggers-select"
                  value={mcpEventName}
                  onChange={(e) => {
                    const event = mcpEvents.find((item) => item.name === e.target.value);
                    setMcpEventName(e.target.value);
                    setMcpMode(event?.delivery.includes("poll") ? "poll" : "webhook");
                  }}
                >
                  <option value="">{t("settings.eventTriggers.selectEvent")}</option>
                  {mcpEvents
                    .filter(
                      (event) =>
                        event.delivery.includes("webhook") || event.delivery.includes("poll"),
                    )
                    .map((event) => (
                      <option key={event.name} value={event.name}>
                        {event.name}
                      </option>
                    ))}
                </select>
              </label>
              {mcpEventName && (
                <p style={{ margin: 0, fontSize: 12, color: "var(--color-text-muted)" }}>
                  {mcpEvents.find((event) => event.name === mcpEventName)?.description}
                </p>
              )}
              <label style={{ fontSize: 12 }}>
                {t("settings.eventTriggers.subscriptionFiltersLabel")}
                <textarea
                  className="settings-input"
                  value={mcpArgsJson}
                  rows={3}
                  onChange={(e) => setMcpArgsJson(e.target.value)}
                />
              </label>
              <label style={{ fontSize: 12 }}>
                {t("settings.eventTriggers.deliveryLabel")}
                <select
                  className="settings-select event-triggers-select"
                  value={mcpMode}
                  onChange={(e) => setMcpMode(e.target.value as "webhook" | "poll")}
                >
                  {mcpEvents
                    .find((event) => event.name === mcpEventName)
                    ?.delivery.filter((mode) => mode === "webhook" || mode === "poll")
                    .map((mode) => (
                      <option key={mode} value={mode}>
                        {mode}
                      </option>
                    ))}
                </select>
              </label>
              {mcpMode === "webhook" && (
                <label style={{ fontSize: 12 }}>
                  {t("settings.eventTriggers.callbackUrlLabel")}
                  <input
                    className="settings-input"
                    value={mcpCallbackUrl}
                    onChange={(e) => setMcpCallbackUrl(e.target.value)}
                    placeholder={t("settings.eventTriggers.callbackUrlPlaceholder")}
                  />
                  <span style={{ color: "var(--color-text-muted)" }}>
                    {mcpReceiverPort
                      ? t("settings.eventTriggers.callbackForwardHint", { port: mcpReceiverPort })
                      : t("settings.eventTriggers.callbackReceiverUnavailable")}
                  </span>
                </label>
              )}
            </div>
          )}

          {source !== "mcp_event" && (
            <div style={{ marginBottom: 12 }}>
              <label
                style={{
                  fontSize: 12,
                  color: "var(--color-text-secondary)",
                  display: "block",
                  marginBottom: 4,
                }}
              >
                {t("settings.eventTriggers.conditionsLabel")}
              </label>
              {conditions.map((c, i) => (
                <div
                  key={i}
                  style={{ display: "flex", gap: 6, marginBottom: 6, alignItems: "center" }}
                >
                  <select
                    value={c.field}
                    onChange={(e) => updateCondition(i, { field: e.target.value })}
                    className="settings-select event-triggers-select"
                    style={{ flex: 1 }}
                  >
                    {fields.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                  <select
                    value={c.operator}
                    onChange={(e) => updateCondition(i, { operator: e.target.value })}
                    className="settings-select event-triggers-select"
                    style={{ flex: 1 }}
                  >
                    {OPERATORS.map((operator) => (
                      <option key={operator} value={operator}>
                        {operatorLabel(t, operator)}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    className="settings-input"
                    value={c.value}
                    onChange={(e) => updateCondition(i, { value: e.target.value })}
                    placeholder={t("settings.eventTriggers.valuePlaceholder")}
                    style={{ flex: 2, marginBottom: 0 }}
                  />
                  {conditions.length > 1 && (
                    <button
                      onClick={() => removeCondition(i)}
                      aria-label={t("settings.eventTriggers.removeCondition")}
                      title={t("settings.eventTriggers.removeCondition")}
                      style={{
                        background: "none",
                        border: "none",
                        cursor: "pointer",
                        color: "var(--color-text-muted)",
                        padding: 2,
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              ))}
              <button
                onClick={addCondition}
                style={{
                  fontSize: 11,
                  color: "var(--color-accent)",
                  background: "none",
                  border: "none",
                  cursor: "pointer",
                  padding: "2px 0",
                }}
              >
                {t("settings.eventTriggers.addCondition")}
              </button>
            </div>
          )}

          <div style={{ marginBottom: 12 }}>
            <label
              style={{
                fontSize: 12,
                color: "var(--color-text-secondary)",
                display: "block",
                marginBottom: 4,
              }}
            >
              {t("settings.eventTriggers.actionLabel")}
            </label>
            <select
              aria-label={t("settings.eventTriggers.actionLabel")}
              value={actionType}
              onChange={(e) =>
                setActionType(e.target.value === "wake_agent" ? "wake_agent" : "create_task")
              }
              className="settings-select event-triggers-select"
              style={{ marginBottom: 6 }}
            >
              <option value="create_task">{t("settings.eventTriggers.createTask")}</option>
              <option value="wake_agent">{t("settings.eventTriggers.wakeAgent")}</option>
            </select>
            {source === "mcp_event" && actionType === "create_task" && (
              <div style={{ display: "grid", gap: 6, marginBottom: 8 }}>
                <select
                  className="settings-select event-triggers-select"
                  value={runMode}
                  onChange={(e) => setRunMode(e.target.value as "new_task" | "thread_follow_up")}
                >
                  <option value="new_task">{t("settings.eventTriggers.startNewTask")}</option>
                  <option value="thread_follow_up">
                    {t("settings.eventTriggers.continueExistingTask")}
                  </option>
                </select>
                {runMode === "thread_follow_up" && (
                  <input
                    className="settings-input"
                    value={targetTaskId}
                    onChange={(e) => setTargetTaskId(e.target.value)}
                    placeholder={t("settings.eventTriggers.taskIdPlaceholder")}
                  />
                )}
              </div>
            )}
            <input
              type="text"
              className="settings-input"
              value={actionTitle}
              onChange={(e) => setActionTitle(e.target.value)}
              placeholder={t("settings.eventTriggers.taskTitlePlaceholder")}
              style={{ marginBottom: 6 }}
              disabled={actionType === "wake_agent"}
            />
            {actionType === "wake_agent" && (
              <input
                type="text"
                className="settings-input"
                value={actionAgentRoleId}
                onChange={(e) => setActionAgentRoleId(e.target.value)}
                placeholder={t("settings.eventTriggers.agentRoleIdPlaceholder")}
                style={{ marginBottom: 6 }}
              />
            )}
            <textarea
              className="settings-input"
              value={actionPrompt}
              onChange={(e) => setActionPrompt(e.target.value)}
              placeholder={t("settings.eventTriggers.actionPromptPlaceholder")}
              rows={3}
              style={{
                resize: "vertical",
                minHeight: 72,
              }}
            />
          </div>

          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            {formError && (
              <span role="alert" style={{ color: "var(--color-danger)", fontSize: 12 }}>
                {formError}
              </span>
            )}
            <button className="settings-button" onClick={() => setShowForm(false)}>
              {t("settings.eventTriggers.cancel")}
            </button>
            <button
              onClick={handleAdd}
              disabled={!name.trim() || (actionType === "wake_agent" && !actionAgentRoleId.trim())}
              className="settings-button primary"
            >
              {t("settings.eventTriggers.createTrigger")}
            </button>
          </div>
        </div>
      )}

      {triggers.length === 0 && !showForm && (
        <div style={{ marginBottom: 24 }} lang={language}>
          <p
            style={{
              fontSize: 13,
              color: "var(--color-text-secondary)",
              marginBottom: 16,
            }}
          >
            {t("settings.eventTriggers.emptyStateDescription")}
          </p>
          <div
            style={{
              display: "grid",
              gap: 10,
              gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))",
            }}
          >
            {examples.map((ex, i) => (
              <button
                key={i}
                type="button"
                onClick={() => applyExample(ex)}
                style={{
                  textAlign: "left",
                  padding: 12,
                  borderRadius: 8,
                  border: "1px solid var(--color-border)",
                  background: "var(--color-bg-elevated)",
                  color: "var(--color-text)",
                  cursor: "pointer",
                  fontSize: 13,
                  transition: "border-color 0.2s, background 0.2s",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.borderColor = "var(--color-accent)";
                  e.currentTarget.style.background = "var(--color-bg-hover)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.borderColor = "var(--color-border)";
                  e.currentTarget.style.background = "var(--color-bg-elevated)";
                }}
              >
                <div style={{ fontWeight: 600, marginBottom: 4 }}>{ex.name}</div>
                <div
                  style={{
                    fontSize: 11,
                    color: "var(--color-text-muted)",
                  }}
                >
                  {sourceSummary(t, ex.source)} · {ex.conditions[0].field}{" "}
                  {ex.conditions[0].operator} "{ex.conditions[0].value}"
                </div>
                <div
                  style={{
                    fontSize: 11,
                    color: "var(--color-accent)",
                    marginTop: 6,
                  }}
                >
                  {t("settings.eventTriggers.useAsTemplate")}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {triggers.map((trigger) => (
        <div
          key={trigger.id}
          lang={language}
          style={{
            border:
              focusTriggerId === trigger.id
                ? "1px solid var(--color-accent, var(--color-primary))"
                : "1px solid var(--color-border)",
            borderRadius: 8,
            marginBottom: 8,
            overflow: "hidden",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 12px" }}>
            <button
              onClick={() => toggleTrigger(trigger.id, !trigger.enabled)}
              role="switch"
              aria-checked={trigger.enabled}
              aria-label={t("settings.eventTriggers.toggleAriaLabel", { name: trigger.name })}
              title={
                trigger.enabled
                  ? t("settings.eventTriggers.turnOff")
                  : t("settings.eventTriggers.turnOn")
              }
              style={{ background: "none", border: "none", cursor: "pointer", padding: 0 }}
            >
              {trigger.enabled ? (
                <ToggleRight size={20} style={{ color: "var(--color-success)" }} />
              ) : (
                <ToggleLeft size={20} style={{ color: "var(--color-text-muted)" }} />
              )}
            </button>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div
                style={{
                  fontSize: 13,
                  fontWeight: 500,
                  color: trigger.enabled ? "var(--color-text)" : "var(--color-text-muted)",
                }}
              >
                {trigger.name}
              </div>
              <div style={{ fontSize: 11, color: "var(--color-text-muted)", marginTop: 2 }}>
                {trigger.source === "mcp_event"
                  ? t("settings.eventTriggers.mcpEventSummary", {
                      name:
                        trigger.action.config.mcpEvent?.name ||
                        t("settings.eventTriggers.unknownMcpEvent"),
                    })
                  : `${sourceSummary(t, trigger.source)} · ${formatCount(
                      trigger.conditions.length,
                      t("settings.eventTriggers.conditionCount.one"),
                      t("settings.eventTriggers.conditionCount.many"),
                    )}`}
                {` · ${firedCountText(t, trigger.fireCount)}`}
              </div>
              {trigger.source === "mcp_event" &&
                (() => {
                  const status = subscriptionStatuses.find((item) => item.triggerId === trigger.id);
                  return (
                    status && (
                      <div
                        style={{
                          fontSize: 11,
                          color: status.error ? "var(--color-danger)" : "var(--color-text-muted)",
                        }}
                      >
                        {t("settings.eventTriggers.subscriptionLabel")}
                        {subscriptionStatusText(t, status.status)}
                        {status.error ? ` — ${status.error}` : ""}
                      </div>
                    )
                  );
                })()}
            </div>
            <button
              onClick={() => loadHistory(trigger.id)}
              aria-expanded={expandedHistory === trigger.id}
              aria-label={t("settings.eventTriggers.historyAriaLabel", { name: trigger.name })}
              title={t("settings.eventTriggers.history")}
              style={{
                background: "none",
                border: "none",
                cursor: "pointer",
                color: "var(--color-text-muted)",
                padding: 4,
              }}
            >
              {expandedHistory === trigger.id ? <ChevronDown size={14} /> : <History size={14} />}
            </button>
            <button
              onClick={() => deleteTrigger(trigger.id)}
              aria-label={t("settings.eventTriggers.deleteAriaLabel", { name: trigger.name })}
              title={common.delete}
              style={{
                background: "none",
                border: "none",
                cursor: "pointer",
                color: "var(--color-text-muted)",
                padding: 4,
              }}
            >
              <Trash2 size={14} />
            </button>
          </div>

          {expandedHistory === trigger.id && (
            <div
              style={{
                borderTop: "1px solid var(--color-border)",
                padding: "8px 12px",
                background: "var(--color-bg-darker)",
              }}
            >
              {history.length === 0 ? (
                <div style={{ fontSize: 11, color: "var(--color-text-muted)" }}>
                  {t("settings.eventTriggers.noHistoryYet")}
                </div>
              ) : (
                history.slice(0, 10).map((h) => (
                  <div
                    key={h.id}
                    style={{
                      fontSize: 11,
                      color: "var(--color-text-secondary)",
                      padding: "3px 0",
                      display: "flex",
                      gap: 8,
                    }}
                  >
                    <span style={{ color: "var(--color-text-muted)" }}>
                      {new Date(h.firedAt).toLocaleString()}
                    </span>
                    <span>{h.actionResult || t("settings.eventTriggers.firedFallback")}</span>
                    {h.taskId && (
                      <span style={{ color: "var(--color-accent)" }}>
                        {t("settings.eventTriggers.taskLink")}
                      </span>
                    )}
                    {h.gateDecision && (
                      <span className="event-trigger-gate-note">
                        {t("settings.eventTriggers.gateLabel")}
                        {gateDecisionText(t, h.gateDecision)}
                        {h.gateReason ? ` — ${h.gateReason}` : ""}
                      </span>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      ))}

      <EventGateSettings />
    </div>
  );
};
