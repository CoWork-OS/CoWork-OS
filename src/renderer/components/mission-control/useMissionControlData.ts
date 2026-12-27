import { canRespondToTaskRequest } from "../../../shared/run-outcome-presentation";
import { classifyRunOutcome, type RunSnapshot } from "../../../shared/run-outcome";
import { projectTaskRunEvent, isStaleTaskRunEvent } from "../../utils/task-run-update";
import { hasHostMethod } from "../../host/browser-capabilities";
import { translate, type CatalogStringKey } from "../../i18n/catalog";
import { DEFAULT_LANGUAGE, type SupportedLanguage } from "../../i18n";
import { useLanguage } from "../../i18n/useLanguage";
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import type {
  AgentRoleData,
  HeartbeatStatus,
  ActivityData,
  MentionData,
  TaskLabelData,
  TaskBoardEvent,
} from "../../../electron/preload";
import type {
  Company,
  CompanyCommandCenterSummary,
  CoreEvalCase,
  CoreFailureCluster,
  CoreFailureRecord,
  CoreHarnessExperiment,
  CoreLearningsEntry,
  Goal,
  HeartbeatEvent,
  HeartbeatRun,
  HeartbeatRunEvent,
  Issue,
  IssueComment,
  MissionControlBrief,
  MissionControlCategory,
  MissionControlItem,
  MissionControlItemEvidence,
  MissionControlSeverity,
  Project,
  QueueStatus,
  StrategicPlannerConfig,
  StrategicPlannerRun,
  Task,
  TaskEvent,
  Workspace,
} from "../../../shared/types";
import { getTaskEventStatus } from "../../../shared/task-event-status-map";
import { useAgentContext } from "../../hooks/useAgentContext";
import { getEffectiveTaskEventType } from "../../utils/task-event-compat";
import { createRendererLogger } from "../../utils/logger";
import { useAttentionSnapshot } from "../../hooks/useAttentionSnapshot";
import { attentionWaitingByTask } from "../../../shared/attention";
import { attentionInScope } from "../../utils/attention-scope";

type AgentRole = AgentRoleData;
const logger = createRendererLogger("MissionControlData");

export const ALL_WORKSPACES_ID = "__all__";

type IssueContext = {
  companyId: string;
  issueId: string;
  comments: IssueComment[];
  runs: HeartbeatRun[];
  status: "ready" | "error";
};

type IssueRunTimeline = {
  companyId: string;
  issueId: string;
  runId: string;
  events: HeartbeatRunEvent[];
  status: "ready" | "error";
};

export type MissionColumn = {
  id: string;
  /** English source label, kept for data comparisons and legacy consumers. */
  label: string;
  /** Catalog key for the user-visible label; components render `t(labelKey)`. */
  labelKey: CatalogStringKey;
  color: string;
  boardColumn: NonNullable<Task["boardColumn"]>;
};

export type TaskPriorityMeta = {
  value: number;
  /** English source label, kept for data comparisons and legacy consumers. */
  label: string;
  /** Catalog key for the user-visible label; components render `t(labelKey)`. */
  labelKey: CatalogStringKey;
  color: string;
  shortLabel: string;
};

export type TaskDueInfo = {
  label: string;
  tone: "muted" | "soon" | "overdue";
  isOverdue: boolean;
  isDueSoon: boolean;
};

export interface HeartbeatStatusInfo {
  agentRoleId: string;
  agentName: string;
  heartbeatEnabled: boolean;
  heartbeatStatus: HeartbeatStatus;
  lastHeartbeatAt?: number;
  nextHeartbeatAt?: number;
  lastPulseResult?: import("../../../shared/types").HeartbeatPulseResultKind;
  lastDispatchKind?: string;
  deferred?: import("../../../shared/types").HeartbeatDeferredState;
  compressedSignalCount?: number;
  dueProactiveCount?: number;
  checklistDueCount?: number;
  dispatchCooldownUntil?: number;
  dispatchesToday?: number;
  maxDispatchesPerDay?: number;
}

export const BOARD_COLUMNS: MissionColumn[] = [
  {
    id: "inbox",
    label: "Not started",
    labelKey: "missionControl.board.columnNotStarted",
    color: "#91918e",
    boardColumn: "backlog",
  },
  {
    id: "assigned",
    label: "Ready to start",
    labelKey: "missionControl.state.readyToStart",
    color: "#f7b955",
    boardColumn: "todo",
  },
  {
    id: "in_progress",
    label: "Working",
    labelKey: "conversationFlow.activityLabels.working",
    color: "#529cca",
    boardColumn: "in_progress",
  },
  {
    id: "review",
    label: "Needs review",
    labelKey: "missionControl.state.needsReview",
    color: "#b07cd8",
    boardColumn: "review",
  },
  {
    id: "done",
    label: "Done",
    labelKey: "missionControl.board.columnDone",
    color: "#4db076",
    boardColumn: "done",
  },
];

export const TERMINAL_TASK_STATUSES = new Set<Task["status"]>([
  "completed",
  "failed",
  "cancelled",
  "interrupted",
]);

export const TASK_PRIORITY_OPTIONS: TaskPriorityMeta[] = [
  {
    value: 0,
    label: "None",
    labelKey: "missionControl.priority.none",
    color: "#6b7280",
    shortLabel: "P0",
  },
  {
    value: 1,
    label: "Low",
    labelKey: "missionControl.priority.low",
    color: "#22c55e",
    shortLabel: "P1",
  },
  {
    value: 2,
    label: "Medium",
    labelKey: "missionControl.priority.medium",
    color: "#f59e0b",
    shortLabel: "P2",
  },
  {
    value: 3,
    label: "High",
    labelKey: "missionControl.priority.high",
    color: "#ef4444",
    shortLabel: "P3",
  },
  {
    value: 4,
    label: "Urgent",
    labelKey: "missionControl.priority.urgent",
    color: "#b91c1c",
    shortLabel: "P4",
  },
];

const STALE_TASK_AGE_MS = 6 * 60 * 60 * 1000;

export type FeedItem = {
  id: string;
  type: "comments" | "tasks" | "status" | MissionControlCategory;
  agentId?: string;
  agentName: string;
  content: string;
  taskId?: string;
  workspaceId?: string;
  workspaceName?: string;
  timestamp: number;
};

type MissionControlHeartbeatEvent = HeartbeatEvent & {
  rendererEventId: string;
};

type RuntimeQueueStatusState = "loading" | "ready" | "unavailable" | "error";

export type MissionControlCategoryFilter = "all" | MissionControlCategory;
export type MissionControlSeverityFilter = "all" | MissionControlSeverity;
export type MCTab = "overview" | "board" | "intelligence" | "feed" | "ops";
export type OpsSubTab =
  | "overview"
  | "operators"
  | "outputs"
  | "execution"
  | "planner"
  | "harness"
  | "automation"
  | "hygiene";
export type DetailPanelView =
  | { kind: "task"; taskId: string }
  | { kind: "issue"; issueId: string }
  | null;

const DISPLAY_NAME_ALIASES: Record<string, string> = {
  "QA / System Test Engineer Twin": "System QA Twin",
};

export function normalizeMissionControlAgentDisplayName(displayName: string): string {
  // Own-property check only: names such as "constructor" or "toString" must stay literal
  // instead of resolving to inherited Object.prototype members.
  return Object.hasOwn(DISPLAY_NAME_ALIASES, displayName)
    ? DISPLAY_NAME_ALIASES[displayName]
    : displayName;
}

function normalizeMissionControlAgent(agent: AgentRole): AgentRole {
  return {
    ...agent,
    displayName: normalizeMissionControlAgentDisplayName(agent.displayName),
  };
}

export function getTaskPriorityMeta(priority?: number): TaskPriorityMeta {
  return (
    TASK_PRIORITY_OPTIONS.find((option) => option.value === (priority ?? 0)) ||
    TASK_PRIORITY_OPTIONS[0]
  );
}

export function getTaskDueInfo(
  dueDate?: number,
  now = Date.now(),
  language: SupportedLanguage = DEFAULT_LANGUAGE,
): TaskDueInfo | null {
  if (!dueDate) return null;
  const diffMs = dueDate - now;
  const diffMinutes = Math.ceil(diffMs / 60000);
  const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
  if (diffMinutes < 0) {
    if (Math.abs(diffMinutes) < 60) {
      return {
        label: translate(language, "missionControl.due.minutesOverdue", {
          count: Math.abs(diffMinutes),
        }),
        tone: "overdue",
        isOverdue: true,
        isDueSoon: false,
      };
    }
    if (Math.abs(diffMinutes) < 24 * 60) {
      return {
        label: translate(language, "missionControl.due.hoursOverdue", {
          count: Math.ceil(Math.abs(diffMinutes) / 60),
        }),
        tone: "overdue",
        isOverdue: true,
        isDueSoon: false,
      };
    }
    return {
      label: translate(language, "missionControl.due.daysOverdue", { count: Math.abs(diffDays) }),
      tone: "overdue",
      isOverdue: true,
      isDueSoon: false,
    };
  }
  if (diffMinutes <= 24 * 60) {
    if (diffMinutes <= 60) {
      return {
        label: translate(language, "missionControl.due.dueInMinutes", {
          count: Math.max(diffMinutes, 1),
        }),
        tone: "soon",
        isOverdue: false,
        isDueSoon: true,
      };
    }
    return {
      label: translate(language, "missionControl.due.dueInHours", {
        count: Math.ceil(diffMinutes / 60),
      }),
      tone: "soon",
      isOverdue: false,
      isDueSoon: true,
    };
  }
  if (diffDays <= 7) {
    return {
      label: translate(language, "missionControl.due.dueInDays", { count: diffDays }),
      tone: "muted",
      isOverdue: false,
      isDueSoon: false,
    };
  }
  return {
    label: new Date(dueDate).toLocaleDateString(),
    tone: "muted",
    isOverdue: false,
    isDueSoon: false,
  };
}

export function formatTaskEstimate(minutes?: number): string | null {
  if (!minutes || minutes <= 0) return null;
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)}h`;
  return `${Math.round(minutes / (60 * 24))}d`;
}

export function isTerminalTaskStatus(status: Task["status"]): boolean {
  return TERMINAL_TASK_STATUSES.has(status);
}

export function resolveMissionColumnForTask(
  task: RunSnapshot & Pick<Task, "status" | "boardColumn" | "assignedAgentRoleId">,
): MissionColumn["id"] {
  const outcome = classifyRunOutcome(task);
  if (outcome.successful) return "done";
  if (outcome.exitCode !== null) return "review";
  if (task.terminalStatus === "awaiting_verification") return "in_progress";
  const col: Task["boardColumn"] | undefined = task.boardColumn;
  const isTerminalBoardColumn = col === "done" || col === "review";
  if (col === "done") return "done";
  if (col === "review") return "review";
  if ((task.status === "planning" || task.status === "executing") && !isTerminalBoardColumn) {
    return "in_progress";
  }
  if (col === "in_progress") return "in_progress";
  if (col === "todo") return "assigned";
  if (col === "backlog") return task.assignedAgentRoleId ? "assigned" : "inbox";
  if (col === "assigned" || col === "inbox") return col;
  return task.assignedAgentRoleId ? "assigned" : "inbox";
}

export function isTaskStaleForUi(
  task: Pick<Task, "status" | "updatedAt" | "createdAt">,
  now = Date.now(),
): boolean {
  if (isTerminalTaskStatus(task.status)) return false;
  const lastTouchedAt = task.updatedAt || task.createdAt;
  return now - lastTouchedAt >= STALE_TASK_AGE_MS;
}

/** Only a verified result or an explicit cancellation closes the deadline. */
function isFinishedTask(task: RunSnapshot): boolean {
  const outcome = classifyRunOutcome(task);
  return outcome.successful || outcome.kind === "cancelled";
}

/**
 * User-visible labels for known run outcomes, keyed by the English label `classifyRunOutcome`
 * produces. Known identifiers are localized in both languages; unknown ones pass through raw
 * (base behavior). Tone and CSS classes always stay identifier-based.
 */
const OUTCOME_LABEL_KEYS: Record<string, CatalogStringKey> = {
  Stopping: "sidebar.activityLabels.Stopping",
  Cancelled: "conversationFlow.activityLabels.cancelled",
  Failed: "conversationFlow.activityLabels.failed",
  Interrupted: "missionControl.status.interrupted",
  "Needs attention": "sidebar.activityLabels.NeedsAttention",
  Verifying: "sidebar.activityLabels.Verifying",
  Waiting: "sidebar.activityLabels.Waiting",
  "In progress": "conversationFlow.inProgress",
  "Verification failed": "conversationFlow.activityLabels.verificationFailed",
  "Verification unavailable": "missionControl.status.verificationUnavailable",
  "Partly done": "missionControl.status.partlyDone",
  Completed: "conversationFlow.activityLabels.completed",
  Unverified: "missionControl.status.unverified",
  "Unknown outcome": "missionControl.status.unknownOutcome",
};

/** User-visible labels for known TaskStatus identifiers, shown when a task request can be answered. */
const TASK_STATUS_LABEL_KEYS: Record<string, CatalogStringKey> = {
  pending: "conversationPanel.goalEvidence.pending",
  queued: "sidebar.activityLabels.Queued",
  planning: "sidebar.activityLabels.Planning",
  executing: "sidebar.activityLabels.Running",
  paused: "sidebar.activityLabels.Paused",
  blocked: "conversationFlow.activityLabels.blocked",
  completed: "conversationFlow.activityLabels.completed",
  failed: "conversationFlow.activityLabels.failed",
  cancelled: "conversationFlow.activityLabels.cancelled",
  interrupted: "missionControl.status.interrupted",
};

function localizeStateLabel(
  label: string,
  keys: Record<string, CatalogStringKey>,
  language: SupportedLanguage,
): string {
  // Own-property check only: inherited names such as "constructor" or "__proto__" must never
  // resolve to Object.prototype members. Unknown states render their identifier literally.
  const key = Object.hasOwn(keys, label) ? keys[label] : undefined;
  return key ? translate(language, key) : label;
}

export function missionTaskStatus(
  task: Task,
  language: SupportedLanguage = DEFAULT_LANGUAGE,
): { id: string; label: string; tone: string } {
  const outcome = classifyRunOutcome(task);
  if (canRespondToTaskRequest(task))
    return {
      // `id` is the stable, language-independent key the board filter stores and compares; the
      // label is only the visible text, so switching language keeps the selection matching the
      // same tasks. It is the raw identifier the label derives from, like the pre-i18n filter.
      id: task.status,
      label: localizeStateLabel(task.status, TASK_STATUS_LABEL_KEYS, language),
      tone: task.status,
    };
  return {
    id: outcome.label,
    label: localizeStateLabel(outcome.label, OUTCOME_LABEL_KEYS, language),
    tone: outcome.successful
      ? "completed"
      : outcome.kind === "failed" || outcome.kind === "verification_failed"
        ? "failed"
        : outcome.kind === "cancelled"
          ? "cancelled"
          : "paused",
  };
}

/**
 * A task's due date as the board shows it. Finished work has no deadline left to meet, so it
 * shows the plain date and never counts as overdue or due soon.
 */
export function resolveTaskDueInfo(
  task: RunSnapshot & Pick<Task, "status" | "dueDate">,
  now = Date.now(),
  language: SupportedLanguage = DEFAULT_LANGUAGE,
): TaskDueInfo | null {
  if (!task.dueDate) return null;
  if (isFinishedTask(task)) {
    return {
      label: new Date(task.dueDate).toLocaleDateString(),
      tone: "muted",
      isOverdue: false,
      isDueSoon: false,
    };
  }
  return getTaskDueInfo(task.dueDate, now, language);
}

/**
 * Why a task needs attention on the board, or null when it doesn't. `waitingReason` is what
 * the attention queue says waits on the task (a pending approval or question), and it wins.
 */
export function resolveTaskAttentionReason(
  task: Pick<
    Task,
    | "status"
    | "terminalStatus"
    | "verificationVerdict"
    | "outcomeReason"
    | "awaitingUserInputReasonCode"
    | "failureClass"
    | "assignedAgentRoleId"
    | "dueDate"
    | "boardColumn"
    | "updatedAt"
    | "createdAt"
  >,
  waitingReason?: string | null,
  now = Date.now(),
  language: SupportedLanguage = DEFAULT_LANGUAGE,
): string | null {
  // A queue snapshot can be older than the final result. Closed approvals cannot be answered.
  const outcome = classifyRunOutcome(task);
  if (isFinishedTask(task)) return null;
  if (outcome.exitCode !== null)
    return outcome.kind === "failed"
      ? translate(language, "missionControl.state.runFailed")
      : localizeStateLabel(outcome.label, OUTCOME_LABEL_KEYS, language);
  if (task.terminalStatus === "awaiting_verification") return null;
  // The queue's own waiting reason is data from the attention queue; it passes through raw.
  if (waitingReason) return waitingReason;
  if (task.terminalStatus === "awaiting_approval")
    return translate(language, "missionControl.state.awaitingApproval");
  if (task.terminalStatus === "needs_user_action" || task.awaitingUserInputReasonCode)
    return translate(language, "missionControl.state.waitingOnYou");
  if (task.status === "blocked")
    return translate(language, "conversationFlow.activityLabels.blocked");
  if (task.status === "paused") return translate(language, "sidebar.activityLabels.Paused");
  if (task.failureClass === "dependency_unavailable")
    return translate(language, "missionControl.state.dependencyUnavailable");
  if (task.failureClass === "provider_quota")
    return translate(language, "missionControl.state.providerQuota");
  if (task.failureClass === "user_blocker")
    return translate(language, "missionControl.state.needsDecision");
  if (!task.assignedAgentRoleId) return translate(language, "missionControl.state.needsOwner");
  if (resolveTaskDueInfo(task, now, language)?.isOverdue)
    return translate(language, "missionControl.state.overdue");
  if (resolveMissionColumnForTask(task) === "review")
    return translate(language, "missionControl.state.needsReview");
  if (isTaskStaleForUi(task, now)) return translate(language, "missionControl.state.stale");
  return null;
}

export function useMissionControlData(
  initialCompanyId: string | null = null,
  initialIssueId: string | null = null,
) {
  // ── Core state ──
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string | null>(ALL_WORKSPACES_ID);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState<string | null>(null);
  const [agents, setAgents] = useState<AgentRole[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [taskLabels, setTaskLabels] = useState<TaskLabelData[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [activities, setActivities] = useState<ActivityData[]>([]);
  const [mentions, setMentions] = useState<MentionData[]>([]);
  const [heartbeatStatuses, setHeartbeatStatuses] = useState<HeartbeatStatusInfo[]>([]);
  const [events, setEvents] = useState<MissionControlHeartbeatEvent[]>([]);
  const [queueStatus, setQueueStatus] = useState<QueueStatus | null>(null);
  const [queueStatusState, setQueueStatusState] = useState<RuntimeQueueStatusState>("loading");
  const heartbeatEventSequenceRef = useRef(0);

  // ── Issue context ──
  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(null);
  const [issueContext, setIssueContext] = useState<IssueContext | null>(null);
  const [issueRunTimeline, setIssueRunTimeline] = useState<IssueRunTimeline | null>(null);
  const [runSelection, setRunSelection] = useState<{
    companyId: string;
    issueId: string;
    runId: string;
  } | null>(null);
  const selectedIssue =
    issues.find((issue) => issue.id === selectedIssueId && issue.companyId === selectedCompanyId) ??
    null;
  const activeIssueId = selectedIssue?.id ?? null;
  const currentIssueContext =
    issueContext?.companyId === selectedCompanyId && issueContext?.issueId === activeIssueId
      ? issueContext
      : null;
  const issueComments = currentIssueContext?.comments ?? [];
  const issueRuns = currentIssueContext?.runs ?? [];
  const selectedRunId =
    runSelection?.companyId === selectedCompanyId && runSelection?.issueId === activeIssueId
      ? runSelection.runId
      : null;
  const selectedIssueRun =
    issueRuns.find((run) => run.id === selectedRunId) ?? issueRuns[0] ?? null;
  const selectedIssueRunId = selectedIssueRun?.id ?? null;
  const currentTimeline =
    issueRunTimeline?.companyId === selectedCompanyId &&
    issueRunTimeline?.issueId === activeIssueId &&
    issueRunTimeline?.runId === selectedIssueRunId
      ? issueRunTimeline
      : null;
  const runEvents = currentTimeline?.events ?? [];
  const setSelectedIssueRunId = (runId: string) => {
    if (selectedCompanyId && activeIssueId) {
      setRunSelection({ companyId: selectedCompanyId, issueId: activeIssueId, runId });
    }
  };
  const [selectedGoalFilter, setSelectedGoalFilter] = useState<string>("all");
  const [selectedProjectFilter, setSelectedProjectFilter] = useState<string>("all");

  // ── Planner ──
  const [plannerConfig, setPlannerConfig] = useState<StrategicPlannerConfig | null>(null);
  const [plannerRuns, setPlannerRuns] = useState<StrategicPlannerRun[]>([]);
  const [selectedPlannerRunId, setSelectedPlannerRunId] = useState<string | null>(null);
  const [commandCenterSummary, setCommandCenterSummary] =
    useState<CompanyCommandCenterSummary | null>(null);
  const [missionControlBrief, setMissionControlBrief] = useState<MissionControlBrief | null>(null);
  const [missionControlItems, setMissionControlItems] = useState<MissionControlItem[]>([]);
  const [missionControlEvidence, setMissionControlEvidence] = useState<
    Record<string, MissionControlItemEvidence[]>
  >({});
  const [expandedMissionControlItems, setExpandedMissionControlItems] = useState<
    Record<string, boolean>
  >({});
  const [coreFailureRecords, setCoreFailureRecords] = useState<CoreFailureRecord[]>([]);
  const [coreFailureClusters, setCoreFailureClusters] = useState<CoreFailureCluster[]>([]);
  const [coreEvalCases, setCoreEvalCases] = useState<CoreEvalCase[]>([]);
  const [coreExperiments, setCoreExperiments] = useState<CoreHarnessExperiment[]>([]);
  const [coreLearnings, setCoreLearnings] = useState<CoreLearningsEntry[]>([]);
  const [plannerLoading, setPlannerLoading] = useState(false);
  const [plannerSaving, setPlannerSaving] = useState(false);
  const [plannerRunning, setPlannerRunning] = useState(false);

  // ── UI state ──
  const [loading, setLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [activeTab, setActiveTab] = useState<MCTab>("overview");
  const [opsSubTab, setOpsSubTab] = useState<OpsSubTab>("overview");
  const [detailPanel, setDetailPanel] = useState<DetailPanelView>(null);
  const [selectedAgent, setSelectedAgent] = useState<string | null>(null);
  const [feedFilter, setFeedFilter] = useState<MissionControlCategoryFilter>("all");
  const [feedSeverityFilter, setFeedSeverityFilter] = useState<MissionControlSeverityFilter>("all");
  const [dragOverColumn, setDragOverColumn] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(new Date());

  // ── Agent editor ──

  // ── Comment ──
  const [commentText, setCommentText] = useState("");
  const [postingComment, setPostingComment] = useState(false);

  // ── Modals ──
  const [teamsOpen, setTeamsOpen] = useState(false);

  // ── Refs for stable subscriptions ──
  const tasksRef = useRef<Task[]>([]);
  const workspaceIdRef = useRef<string | null>(null);
  const selectedCompanyIdRef = useRef<string | null>(null);
  const selectedAgentRef = useRef<string | null>(null);
  const feedFilterRef = useRef<MissionControlCategoryFilter>("all");
  const feedSeverityFilterRef = useRef<MissionControlSeverityFilter>("all");
  const hasLoadedInitialDataRef = useRef(false);
  const visibleWorkspaceIdsRef = useRef<Set<string>>(new Set());
  const agentContext = useAgentContext();
  // Current UI language; helpers and formatters re-resolve strings when it changes.
  const language = useLanguage();

  useEffect(() => {
    tasksRef.current = tasks;
  }, [tasks]);
  useEffect(() => {
    workspaceIdRef.current = selectedWorkspaceId;
  }, [selectedWorkspaceId]);
  useEffect(() => {
    selectedCompanyIdRef.current = selectedCompanyId;
  }, [selectedCompanyId]);
  useEffect(() => {
    selectedAgentRef.current = selectedAgent;
  }, [selectedAgent]);
  useEffect(() => {
    feedFilterRef.current = feedFilter;
  }, [feedFilter]);
  useEffect(() => {
    feedSeverityFilterRef.current = feedSeverityFilter;
  }, [feedSeverityFilter]);
  useEffect(() => {
    setCommentText("");
  }, [detailPanel]);
  useEffect(() => {
    if (selectedWorkspaceId === ALL_WORKSPACES_ID) {
      setTeamsOpen(false);
    }
  }, [selectedWorkspaceId]);
  useEffect(() => {
    visibleWorkspaceIdsRef.current =
      selectedWorkspaceId === ALL_WORKSPACES_ID
        ? new Set(workspaces.map((workspace) => workspace.id))
        : new Set(selectedWorkspaceId ? [selectedWorkspaceId] : []);
  }, [workspaces, selectedWorkspaceId]);

  // Clock
  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // ── Data loading ──
  const loadWorkspaces = useCallback(async () => {
    try {
      const loaded = await window.electronAPI.listWorkspaces();
      let tempWorkspace: Workspace | null = null;
      try {
        tempWorkspace = await window.electronAPI.getTempWorkspace();
      } catch {
        tempWorkspace = null;
      }
      const combined = [
        ...(tempWorkspace ? [tempWorkspace] : []),
        ...loaded.filter((w) => w.id !== tempWorkspace?.id),
      ];
      setWorkspaces(combined);
      setSelectedWorkspaceId((prev) => {
        if (prev === ALL_WORKSPACES_ID) return ALL_WORKSPACES_ID;
        if (prev && combined.some((workspace) => workspace.id === prev)) return prev;
        return combined[0]?.id || null;
      });
    } catch (err) {
      logger.error("Failed to load workspaces:", err);
    }
  }, [selectedWorkspaceId]);

  const loadCompanies = useCallback(async () => {
    try {
      const loaded = await window.electronAPI.listCompanies();
      setCompanies(loaded);
      setSelectedCompanyId((prev) => {
        if (prev && loaded.some((c) => c.id === prev)) return prev;
        if (initialCompanyId && loaded.some((c) => c.id === initialCompanyId))
          return initialCompanyId;
        return loaded[0]?.id || null;
      });
    } catch (err) {
      logger.error("Failed to load companies:", err);
    }
  }, [initialCompanyId]);

  const loadPlannerData = useCallback(async (companyId: string) => {
    try {
      setPlannerLoading(true);
      const [config, runs] = await Promise.all([
        hasHostMethod("getPlannerConfig")
          ? window.electronAPI.getPlannerConfig(companyId)
          : Promise.resolve(null),
        hasHostMethod("listPlannerRuns")
          ? window.electronAPI.listPlannerRuns(companyId, 6)
          : Promise.resolve([]),
      ]);
      setPlannerConfig(config);
      setPlannerRuns(runs);
      setSelectedPlannerRunId((prev) =>
        prev && runs.some((r) => r.id === prev) ? prev : runs[0]?.id || null,
      );
    } catch (err) {
      logger.error("Failed to load planner data:", err);
      setPlannerConfig(null);
      setPlannerRuns([]);
      setSelectedPlannerRunId(null);
    } finally {
      setPlannerLoading(false);
    }
  }, []);

  const loadCompanyOps = useCallback(async (companyId: string) => {
    try {
      const [g, p, i] = await Promise.all([
        window.electronAPI.listCompanyGoals(companyId),
        window.electronAPI.listCompanyProjects(companyId),
        window.electronAPI.listCompanyIssues(companyId, 100),
      ]);
      setGoals(g);
      setProjects(p);
      setIssues(i);
      setSelectedIssueId((prev) =>
        prev && i.some((x) => x.id === prev) ? prev : i[0]?.id || null,
      );
    } catch (err) {
      logger.error("Failed to load company ops:", err);
      setGoals([]);
      setProjects([]);
      setIssues([]);
      setSelectedIssueId(null);
    }
  }, []);

  const loadCommandCenterSummary = useCallback(async (companyId: string) => {
    if (!hasHostMethod("getCommandCenterSummary")) {
      setCommandCenterSummary(null);
      return;
    }
    try {
      const summary = await window.electronAPI.getCommandCenterSummary(companyId);
      setCommandCenterSummary(summary);
    } catch (err) {
      logger.error("Failed to load command center summary:", err);
      setCommandCenterSummary(null);
    }
  }, []);

  const retryAutomationOutcome = useCallback(
    async (outcomeId: string) => {
      await window.electronAPI.retryAutomationOutcomeNotification(outcomeId);
      const companyId = selectedCompanyIdRef.current;
      if (companyId) await loadCommandCenterSummary(companyId);
    },
    [loadCommandCenterSummary],
  );

  const buildMissionControlScope = useCallback(
    (workspaceId?: string | null) => ({
      workspaceId: workspaceId && workspaceId !== ALL_WORKSPACES_ID ? workspaceId : null,
      companyId: selectedCompanyIdRef.current || null,
      agentRoleId: selectedAgentRef.current || null,
    }),
    [],
  );

  const loadMissionControlIntelligence = useCallback(
    async (workspaceId?: string | null) => {
      try {
        const scope = buildMissionControlScope(workspaceId ?? workspaceIdRef.current);
        const categoryFilter = feedFilterRef.current;
        const severityFilter = feedSeverityFilterRef.current;
        const brief = await window.electronAPI.refreshMissionControl(scope);
        const items = await window.electronAPI.listMissionControlItems({
          ...scope,
          categories: categoryFilter === "all" ? undefined : [categoryFilter],
          severities: severityFilter === "all" ? undefined : [severityFilter],
          limit: 100,
        });
        setMissionControlBrief(brief);
        setMissionControlItems(items);
      } catch (err) {
        logger.error("Failed to load Mission Control intelligence:", err);
        setMissionControlBrief(null);
        setMissionControlItems([]);
      }
    },
    [buildMissionControlScope],
  );

  const loadMissionControlEvidence = useCallback(async (itemId: string) => {
    try {
      const evidence = await window.electronAPI.getMissionControlItemEvidence(itemId);
      setMissionControlEvidence((prev) => ({ ...prev, [itemId]: evidence }));
    } catch (err) {
      logger.error("Failed to load Mission Control evidence:", err);
      setMissionControlEvidence((prev) => ({ ...prev, [itemId]: [] }));
    }
  }, []);

  const toggleMissionControlEvidence = useCallback(
    (itemId: string) => {
      setExpandedMissionControlItems((prev) => {
        const nextExpanded = !prev[itemId];
        if (nextExpanded && !missionControlEvidence[itemId]) {
          void loadMissionControlEvidence(itemId);
        }
        return { ...prev, [itemId]: nextExpanded };
      });
    },
    [loadMissionControlEvidence, missionControlEvidence],
  );

  const loadCoreHarnessData = useCallback(async (workspaceId: string | null) => {
    try {
      const workspaceScope =
        workspaceId && workspaceId !== ALL_WORKSPACES_ID ? { workspaceId } : undefined;
      const [failures, clusters, evals, experiments, learnings] = await Promise.all([
        hasHostMethod("listCoreFailureRecords")
          ? window.electronAPI.listCoreFailureRecords({
              ...workspaceScope,
              limit: 20,
            })
          : Promise.resolve([]),
        hasHostMethod("listCoreFailureClusters")
          ? window.electronAPI.listCoreFailureClusters({
              ...workspaceScope,
              limit: 20,
            })
          : Promise.resolve([]),
        hasHostMethod("listCoreEvalCases")
          ? window.electronAPI.listCoreEvalCases({
              ...workspaceScope,
              limit: 20,
            })
          : Promise.resolve([]),
        hasHostMethod("listCoreExperiments")
          ? window.electronAPI.listCoreExperiments({
              ...workspaceScope,
              limit: 20,
            })
          : Promise.resolve([]),
        hasHostMethod("listCoreLearnings")
          ? window.electronAPI.listCoreLearnings({
              ...workspaceScope,
              limit: 25,
            })
          : Promise.resolve([]),
      ]);
      setCoreFailureRecords(failures);
      setCoreFailureClusters(clusters);
      setCoreEvalCases(evals);
      setCoreExperiments(experiments);
      setCoreLearnings(learnings);
    } catch (err) {
      logger.error("Failed to load core harness data:", err);
      setCoreFailureRecords([]);
      setCoreFailureClusters([]);
      setCoreEvalCases([]);
      setCoreExperiments([]);
      setCoreLearnings([]);
    }
  }, []);

  const loadWorkspaceScopedData = useCallback(
    async (workspaceId: string, workspaceList: Workspace[]) => {
      const [loadedAgents, statuses, loadedTasks] = await Promise.all([
        window.electronAPI.getAgentRoles(true),
        hasHostMethod("getAllHeartbeatStatus")
          ? window.electronAPI.getAllHeartbeatStatus()
          : Promise.resolve([]),
        window.electronAPI.listTasks().catch(() => []),
      ]);
      const normalizedAgents = loadedAgents.map(normalizeMissionControlAgent);

      if (workspaceId === ALL_WORKSPACES_ID) {
        const workspaceIds = workspaceList.map((workspace) => workspace.id);
        const workspaceIdSet = new Set(workspaceIds);
        const [activityGroups, mentionGroups] = await Promise.all([
          Promise.all(
            workspaceIds.map((id) =>
              window.electronAPI.listActivities({ workspaceId: id, limit: 200 }).catch(() => []),
            ),
          ),
          Promise.all(
            workspaceIds.map((id) =>
              window.electronAPI.listMentions({ workspaceId: id, limit: 200 }).catch(() => []),
            ),
          ),
        ]);
        return {
          loadedAgents: normalizedAgents,
          statuses,
          loadedTasks: loadedTasks.filter((task: Task) => workspaceIdSet.has(task.workspaceId)),
          loadedTaskLabels: (
            await Promise.all(
              workspaceIds.map((id) =>
                window.electronAPI.listTaskLabels({ workspaceId: id }).catch(() => []),
              ),
            )
          )
            .flat()
            .filter(
              (label, index, array) => array.findIndex((item) => item.id === label.id) === index,
            ),
          loadedActivities: activityGroups
            .flat()
            .sort((a, b) => b.createdAt - a.createdAt)
            .slice(0, 200),
          loadedMentions: mentionGroups
            .flat()
            .sort((a, b) => b.createdAt - a.createdAt)
            .slice(0, 200),
        };
      }

      const [loadedActivities, loadedMentions] = await Promise.all([
        window.electronAPI.listActivities({ workspaceId, limit: 200 }).catch(() => []),
        window.electronAPI.listMentions({ workspaceId, limit: 200 }).catch(() => []),
      ]);
      return {
        loadedAgents: normalizedAgents,
        statuses,
        loadedTasks: loadedTasks.filter((task: Task) => task.workspaceId === workspaceId),
        loadedTaskLabels: await window.electronAPI.listTaskLabels({ workspaceId }).catch(() => []),
        loadedActivities,
        loadedMentions,
      };
    },
    [],
  );

  const loadData = useCallback(
    async (workspaceId: string) => {
      const showBlockingLoader = !hasLoadedInitialDataRef.current;
      try {
        if (showBlockingLoader) setLoading(true);
        const [result] = await Promise.all([
          loadWorkspaceScopedData(workspaceId, workspaces),
          loadCoreHarnessData(workspaceId),
          loadMissionControlIntelligence(workspaceId),
        ]);
        setAgents(result.loadedAgents);
        setHeartbeatStatuses(result.statuses);
        setTasks(result.loadedTasks);
        setTaskLabels(result.loadedTaskLabels);
        setActivities(result.loadedActivities);
        setMentions(result.loadedMentions);
      } catch (err) {
        logger.error("Failed to load mission control data:", err);
      } finally {
        hasLoadedInitialDataRef.current = true;
        if (showBlockingLoader) setLoading(false);
      }
    },
    [loadCoreHarnessData, loadMissionControlIntelligence, loadWorkspaceScopedData, workspaces],
  );

  const handleManualRefresh = useCallback(async () => {
    if (!selectedWorkspaceId && !selectedCompanyId) return;
    try {
      setIsRefreshing(true);
      if (selectedWorkspaceId) {
        const [result] = await Promise.all([
          loadWorkspaceScopedData(selectedWorkspaceId, workspaces),
          loadCoreHarnessData(selectedWorkspaceId),
          loadMissionControlIntelligence(selectedWorkspaceId),
        ]);
        setHeartbeatStatuses(result.statuses);
        setTasks(result.loadedTasks);
        setTaskLabels(result.loadedTaskLabels);
        setActivities(result.loadedActivities);
        setMentions(result.loadedMentions);
      }
      if (selectedCompanyId) {
        await loadPlannerData(selectedCompanyId);
        await loadCompanyOps(selectedCompanyId);
        await loadCommandCenterSummary(selectedCompanyId);
        await loadMissionControlIntelligence(selectedWorkspaceId);
      }
    } catch (err) {
      logger.error("Failed to refresh:", err);
    } finally {
      setIsRefreshing(false);
    }
  }, [
    loadCommandCenterSummary,
    loadCompanyOps,
    loadCoreHarnessData,
    loadMissionControlIntelligence,
    loadPlannerData,
    loadWorkspaceScopedData,
    selectedCompanyId,
    selectedWorkspaceId,
    workspaces,
  ]);

  const refreshRuntimeQueueTaskSnapshot = useCallback(async () => {
    if (!window.electronAPI?.listTasks) return;
    try {
      const loadedTasks = await window.electronAPI.listTasks();
      const workspaceId = workspaceIdRef.current;
      const visibleWorkspaceIds = visibleWorkspaceIdsRef.current;
      const scopedTasks =
        workspaceId === ALL_WORKSPACES_ID
          ? visibleWorkspaceIds.size > 0
            ? loadedTasks.filter((task: Task) => visibleWorkspaceIds.has(task.workspaceId))
            : loadedTasks
          : workspaceId
            ? loadedTasks.filter((task: Task) => task.workspaceId === workspaceId)
            : loadedTasks;
      setTasks(scopedTasks);
    } catch (err) {
      logger.error("Failed to refresh runtime queue task snapshot:", err);
    }
  }, []);

  // ── Effects: Load on selection change ──
  useEffect(() => {
    loadWorkspaces();
  }, [loadWorkspaces]);
  useEffect(() => {
    loadCompanies();
  }, [loadCompanies]);
  useEffect(() => {
    if (selectedWorkspaceId) loadData(selectedWorkspaceId);
  }, [selectedWorkspaceId, loadData]);

  useEffect(() => {
    if (!window.electronAPI?.getQueueStatus) {
      setQueueStatusState("unavailable");
      return;
    }
    let mounted = true;

    void window.electronAPI
      .getQueueStatus()
      .then((status) => {
        if (!mounted) return;
        setQueueStatus(status);
        setQueueStatusState("ready");
        void refreshRuntimeQueueTaskSnapshot();
      })
      .catch((err) => {
        logger.error("Failed to load runtime queue status:", err);
        if (!mounted) return;
        setQueueStatus(null);
        setQueueStatusState("error");
      });

    const unsubscribe = window.electronAPI.onQueueUpdate?.((status) => {
      setQueueStatus(status);
      setQueueStatusState("ready");
      void refreshRuntimeQueueTaskSnapshot();
    });

    return () => {
      mounted = false;
      if (typeof unsubscribe === "function") unsubscribe();
    };
  }, [refreshRuntimeQueueTaskSnapshot]);

  useEffect(() => {
    if (selectedCompanyId) {
      void loadPlannerData(selectedCompanyId);
      void loadCompanyOps(selectedCompanyId);
      void loadCommandCenterSummary(selectedCompanyId);
      void loadMissionControlIntelligence(selectedWorkspaceId);
    } else {
      setPlannerConfig(null);
      setPlannerRuns([]);
      setCommandCenterSummary(null);
      setGoals([]);
      setProjects([]);
      setIssues([]);
      setSelectedPlannerRunId(null);
      setSelectedIssueId(null);
      setRunSelection(null);
      setIssueContext(null);
      setIssueRunTimeline(null);
    }
    setSelectedGoalFilter("all");
    setSelectedProjectFilter("all");
  }, [
    selectedCompanyId,
    selectedWorkspaceId,
    loadCommandCenterSummary,
    loadCompanyOps,
    loadMissionControlIntelligence,
    loadPlannerData,
  ]);

  useEffect(() => {
    if (selectedWorkspaceId) void loadMissionControlIntelligence(selectedWorkspaceId);
  }, [
    feedFilter,
    feedSeverityFilter,
    selectedAgent,
    selectedWorkspaceId,
    loadMissionControlIntelligence,
  ]);

  useEffect(() => {
    if (!initialCompanyId) return;
    if (companies.some((c) => c.id === initialCompanyId)) setSelectedCompanyId(initialCompanyId);
  }, [companies, initialCompanyId]);

  useEffect(() => {
    if (!selectedCompanyId || !activeIssueId) return;
    const key = { companyId: selectedCompanyId, issueId: activeIssueId };
    let current = true;
    void (async () => {
      try {
        const [comments, runs] = await Promise.all([
          window.electronAPI.listIssueComments(key.issueId),
          window.electronAPI.listCompanyRuns(key.companyId, key.issueId, 20),
        ]);
        if (current) setIssueContext({ ...key, comments, runs, status: "ready" });
      } catch (err) {
        if (!current) return;
        logger.error("Failed to load issue context:", err);
        setIssueContext({ ...key, comments: [], runs: [], status: "error" });
      }
    })();
    return () => {
      current = false;
    };
  }, [selectedCompanyId, activeIssueId]);

  useEffect(() => {
    if (!selectedCompanyId || !activeIssueId || !selectedIssueRunId) return;
    const key = {
      companyId: selectedCompanyId,
      issueId: activeIssueId,
      runId: selectedIssueRunId,
    };
    let current = true;
    void (async () => {
      try {
        const events = await window.electronAPI.listRunEvents(key.runId);
        if (current) setIssueRunTimeline({ ...key, events, status: "ready" });
      } catch (err) {
        if (!current) return;
        logger.error("Failed to load issue run events:", err);
        setIssueRunTimeline({ ...key, events: [], status: "error" });
      }
    })();
    return () => {
      current = false;
    };
  }, [selectedCompanyId, activeIssueId, selectedIssueRunId]);

  // ── Event subscriptions (stable, empty deps) ──
  useEffect(() => {
    const refreshMissionControlSnapshot = () => {
      const workspaceId =
        workspaceIdRef.current && workspaceIdRef.current !== ALL_WORKSPACES_ID
          ? workspaceIdRef.current
          : null;
      const companyId = selectedCompanyIdRef.current || null;
      void window.electronAPI
        .refreshMissionControl({ workspaceId, companyId })
        .then(async (brief) => {
          const items = await window.electronAPI.listMissionControlItems({
            workspaceId,
            companyId,
            limit: 100,
          });
          setMissionControlBrief(brief);
          setMissionControlItems(items);
        })
        .catch(() => {});
    };

    const isWorkspaceVisible = (workspaceId?: string | null) => {
      if (!workspaceId) return false;
      if (workspaceIdRef.current === ALL_WORKSPACES_ID) {
        return visibleWorkspaceIdsRef.current.has(workspaceId);
      }
      return workspaceIdRef.current === workspaceId;
    };

    const unsubHeartbeat = window.electronAPI.onHeartbeatEvent((event: HeartbeatEvent) => {
      const sequence = heartbeatEventSequenceRef.current++;
      const rendererEventId = [
        "heartbeat",
        event.runId || "no-run",
        event.agentRoleId,
        event.type,
        event.timestamp,
        sequence,
      ].join("-");

      setEvents((prev) => [{ ...event, rendererEventId }, ...prev].slice(0, 100));
      setHeartbeatStatuses((prev) =>
        prev.map((s) => {
          if (s.agentRoleId !== event.agentRoleId) return s;
          return {
            ...s,
            heartbeatStatus:
              event.type === "started"
                ? "running"
                : ["work_found", "no_work", "completed"].includes(event.type)
                  ? "sleeping"
                  : event.type === "error"
                    ? "error"
                    : s.heartbeatStatus,
            lastHeartbeatAt: ["completed", "no_work", "work_found"].includes(event.type)
              ? event.timestamp
              : s.lastHeartbeatAt,
          };
        }),
      );
      refreshMissionControlSnapshot();
    });

    const unsubActivities = window.electronAPI.onActivityEvent((event) => {
      switch (event.type) {
        case "created":
          if (isWorkspaceVisible(event.activity?.workspaceId)) {
            setActivities((prev) => [event.activity!, ...prev].slice(0, 200));
            refreshMissionControlSnapshot();
          }
          break;
        case "read":
          setActivities((prev) =>
            prev.map((a) => (a.id === event.id ? { ...a, isRead: true } : a)),
          );
          break;
        case "all_read":
          if (isWorkspaceVisible(event.workspaceId)) {
            setActivities((prev) =>
              prev.map((activity) =>
                activity.workspaceId === event.workspaceId
                  ? { ...activity, isRead: true }
                  : activity,
              ),
            );
          }
          break;
        case "pinned":
          if (event.activity)
            setActivities((prev) =>
              prev.map((a) => (a.id === event.activity!.id ? event.activity! : a)),
            );
          break;
        case "deleted":
          setActivities((prev) => prev.filter((a) => a.id !== event.id));
          break;
      }
    });

    const unsubMentions = window.electronAPI.onMentionEvent((event) => {
      if (!event.mention || !isWorkspaceVisible(event.mention.workspaceId)) return;
      switch (event.type) {
        case "created":
          setMentions((prev) => [event.mention!, ...prev]);
          refreshMissionControlSnapshot();
          break;
        case "acknowledged":
        case "completed":
        case "dismissed":
          setMentions((prev) => prev.map((m) => (m.id === event.mention!.id ? event.mention! : m)));
          break;
      }
    });

    const unsubTaskEvents = window.electronAPI.onTaskEvent((event: TaskEvent) => {
      const effectiveType = getEffectiveTaskEventType(event);
      if (event.payload?.missionBoardChanged === true) {
        const status = getTaskEventStatus(effectiveType, event.payload);
        if (status) {
          setTasks((previous) =>
            previous.map((task) =>
              task.id === event.taskId &&
              task.agentConfig?.missionBoardWorkflow &&
              !isStaleTaskRunEvent(task, event)
                ? {
                    ...projectTaskRunEvent(
                      task,
                      { ...event, type: effectiveType } as TaskEvent,
                      status,
                    ),
                    boardColumn: event.payload.boardColumn,
                  }
                : task,
            ),
          );
        }
        return;
      }
      const isAutoApproval =
        effectiveType === "approval_requested" && event.payload?.autoApproved === true;
      if (effectiveType === "task_created") {
        const isNew = !tasksRef.current.some((t) => t.id === event.taskId);
        if (isNew && workspaceIdRef.current) {
          window.electronAPI
            .getTask(event.taskId)
            .then((incoming) => {
              if (!incoming || !isWorkspaceVisible(incoming.workspaceId)) return;
              setTasks((prev) =>
                prev.some((t) => t.id === incoming.id) ? prev : [incoming, ...prev],
              );
            })
            .catch(() => {});
        }
        return;
      }
      const newStatus = getTaskEventStatus(effectiveType, event.payload);
      if (newStatus && !isAutoApproval) {
        setTasks((prev) =>
          prev.map((t) => {
            if (t.id !== event.taskId) return t;
            return projectTaskRunEvent(
              t,
              { ...event, type: effectiveType } as TaskEvent,
              newStatus,
            );
          }),
        );
      }
    });

    const unsubBoard = window.electronAPI.onTaskBoardEvent((event: TaskBoardEvent) => {
      setTasks((prev) =>
        prev.map((task) => {
          if (task.id !== event.taskId) return task;
          switch (event.type) {
            case "moved":
              return { ...task, boardColumn: event.data?.column };
            case "priorityChanged":
              return { ...task, priority: event.data?.priority };
            case "labelAdded":
              return {
                ...task,
                labels: [...(task.labels || []), event.data?.labelId].filter((l): l is string =>
                  Boolean(l),
                ),
              };
            case "labelRemoved":
              return {
                ...task,
                labels: (task.labels || []).filter((l) => l !== event.data?.labelId),
              };
            case "dueDateChanged":
              return { ...task, dueDate: event.data?.dueDate ?? undefined };
            case "estimateChanged":
              return { ...task, estimatedMinutes: event.data?.estimatedMinutes ?? undefined };
            default:
              return task;
          }
        }),
      );
    });

    return () => {
      unsubHeartbeat();
      unsubActivities();
      unsubMentions();
      unsubTaskEvents();
      unsubBoard();
    };
  }, []);

  // ── Task actions ──
  const openCreatedBoardWorkflow = useCallback((task: Task) => {
    setTasks((previous) =>
      previous.some((current) => current.id === task.id) ? previous : [task, ...previous],
    );
    setDetailPanel({ kind: "task", taskId: task.id });
    if (
      workspaceIdRef.current !== ALL_WORKSPACES_ID &&
      workspaceIdRef.current !== task.workspaceId
    ) {
      setSelectedWorkspaceId(task.workspaceId);
    }
  }, []);

  const getMissionColumnForTask = useCallback((task: Task) => {
    return resolveMissionColumnForTask(task);
  }, []);

  const getBoardColumnForMission = useCallback(
    (missionColumnId: string): NonNullable<Task["boardColumn"]> => {
      const column = BOARD_COLUMNS.find((col) => col.id === missionColumnId);
      return column?.boardColumn ?? "backlog";
    },
    [],
  );

  const handleMoveTask = useCallback(
    async (taskId: string, missionColumnId: string) => {
      try {
        const boardColumn = getBoardColumnForMission(missionColumnId);
        await window.electronAPI.moveTaskToColumn(taskId, boardColumn);
        setTasks((prev) =>
          prev.map((t) => (t.id === taskId ? { ...t, boardColumn, updatedAt: Date.now() } : t)),
        );
      } catch (err) {
        logger.error("Failed to move task:", err);
      }
    },
    [getBoardColumnForMission],
  );

  const handleAssignTask = useCallback(async (taskId: string, agentRoleId: string | null) => {
    try {
      await window.electronAPI.assignAgentRoleToTask(taskId, agentRoleId);
      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId
            ? { ...t, assignedAgentRoleId: agentRoleId ?? undefined, updatedAt: Date.now() }
            : t,
        ),
      );
    } catch (err) {
      logger.error("Failed to assign agent:", err);
    }
  }, []);

  const handleSetTaskPriority = useCallback(async (taskId: string, priority: number) => {
    try {
      await window.electronAPI.setTaskPriority(taskId, priority);
      setTasks((prev) =>
        prev.map((t) => (t.id === taskId ? { ...t, priority, updatedAt: Date.now() } : t)),
      );
    } catch (err) {
      logger.error("Failed to set task priority:", err);
    }
  }, []);

  const handleSetTaskDueDate = useCallback(async (taskId: string, dueDate: number | null) => {
    try {
      await window.electronAPI.setTaskDueDate(taskId, dueDate);
      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId ? { ...t, dueDate: dueDate ?? undefined, updatedAt: Date.now() } : t,
        ),
      );
    } catch (err) {
      logger.error("Failed to set task due date:", err);
    }
  }, []);

  const handleSetTaskEstimate = useCallback(
    async (taskId: string, estimatedMinutes: number | null) => {
      try {
        await window.electronAPI.setTaskEstimate(taskId, estimatedMinutes);
        setTasks((prev) =>
          prev.map((t) =>
            t.id === taskId
              ? { ...t, estimatedMinutes: estimatedMinutes ?? undefined, updatedAt: Date.now() }
              : t,
          ),
        );
      } catch (err) {
        logger.error("Failed to set task estimate:", err);
      }
    },
    [],
  );

  const handleAddTaskLabel = useCallback(async (taskId: string, labelId: string) => {
    try {
      await window.electronAPI.addTaskLabel(taskId, labelId);
      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId
            ? { ...t, labels: [...new Set([...(t.labels || []), labelId])], updatedAt: Date.now() }
            : t,
        ),
      );
    } catch (err) {
      logger.error("Failed to add task label:", err);
    }
  }, []);

  const handleRemoveTaskLabel = useCallback(async (taskId: string, labelId: string) => {
    try {
      await window.electronAPI.removeTaskLabel(taskId, labelId);
      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId
            ? {
                ...t,
                labels: (t.labels || []).filter((current) => current !== labelId),
                updatedAt: Date.now(),
              }
            : t,
        ),
      );
    } catch (err) {
      logger.error("Failed to remove task label:", err);
    }
  }, []);

  const getTaskLabels = useCallback(
    (task: Task) => {
      if (!task.labels?.length) return [];
      const labelIdSet = new Set(task.labels);
      return taskLabels.filter((label) => labelIdSet.has(label.id));
    },
    [taskLabels],
  );

  const isTaskTerminal = useCallback((task: Task) => isTerminalTaskStatus(task.status), []);

  const isTaskStale = useCallback((task: Task) => {
    return isTaskStaleForUi(task);
  }, []);

  // Decisions waiting on the user come from the shared queue, so Mission Control counts them
  // as Today, Bots and the bell do. Hosts without the queue keep the brief's own count.
  const attentionSnapshot = useAttentionSnapshot(true);
  const needsYouItems = useMemo(
    () =>
      attentionSnapshot.fromQueue
        ? attentionInScope(attentionSnapshot.items, {
            workspaceId: selectedWorkspaceId === ALL_WORKSPACES_ID ? null : selectedWorkspaceId,
            agentRoleId: selectedAgent,
          })
        : null,
    [attentionSnapshot, selectedAgent, selectedWorkspaceId],
  );
  const attentionWaiting = useMemo(
    () => (attentionSnapshot.fromQueue ? attentionWaitingByTask(attentionSnapshot.items) : null),
    [attentionSnapshot],
  );

  const getTaskAttentionReason = useCallback(
    (task: Task) =>
      resolveTaskAttentionReason(task, attentionWaiting?.get(task.id), Date.now(), language),
    [attentionWaiting, language],
  );

  const isTaskAttentionRequired = useCallback(
    (task: Task) => Boolean(getTaskAttentionReason(task)),
    [getTaskAttentionReason],
  );

  const getTaskNextMissionColumn = useCallback(
    (task: Task): MissionColumn["id"] => {
      const columnOrder: MissionColumn["id"][] = [
        "inbox",
        "assigned",
        "in_progress",
        "review",
        "done",
      ];
      const currentColumn = getMissionColumnForTask(task);
      const currentIndex = columnOrder.indexOf(currentColumn);
      if (currentIndex === -1 || currentIndex === columnOrder.length - 1) return "done";
      return columnOrder[currentIndex + 1];
    },
    [getMissionColumnForTask],
  );

  // Language-bound view of resolveTaskDueInfo for consumers that receive it through `data`.
  const getTaskDueInfoLocalized = useCallback(
    (task: Parameters<typeof resolveTaskDueInfo>[0]) =>
      resolveTaskDueInfo(task, Date.now(), language),
    [language],
  );

  const handleTriggerHeartbeat = useCallback(async (agentRoleId: string) => {
    try {
      await window.electronAPI.triggerHeartbeat(agentRoleId);
    } catch (err) {
      logger.error("Failed to trigger background review:", err);
    }
  }, []);

  // ── Planner actions ──
  const handlePlannerConfigChange = useCallback(
    async (
      updates: Partial<{
        enabled: boolean;
        intervalMinutes: number;
        planningWorkspaceId: string | null;
        plannerAgentRoleId: string | null;
        autoDispatch: boolean;
        approvalPreset: "manual" | "safe_autonomy" | "founder_edge";
        maxIssuesPerRun: number;
        staleIssueDays: number;
      }>,
    ) => {
      if (!selectedCompanyId || !hasHostMethod("updatePlannerConfig")) return;
      try {
        setPlannerSaving(true);
        const next = await window.electronAPI.updatePlannerConfig({
          companyId: selectedCompanyId,
          ...updates,
        });
        setPlannerConfig(next);
      } catch (err) {
        logger.error("Failed to update planner config:", err);
      } finally {
        setPlannerSaving(false);
      }
    },
    [selectedCompanyId],
  );

  const handleRunPlanner = useCallback(async () => {
    if (!selectedCompanyId || !hasHostMethod("runPlanner")) return;
    try {
      setPlannerRunning(true);
      const run = await window.electronAPI.runPlanner(selectedCompanyId);
      setPlannerRuns((prev) => [run, ...prev].slice(0, 6));
      setSelectedPlannerRunId(run.id);
      await loadPlannerData(selectedCompanyId);
      await loadCompanyOps(selectedCompanyId);
      if (selectedWorkspaceId) await handleManualRefresh();
    } catch (err) {
      logger.error("Failed to run planner:", err);
    } finally {
      setPlannerRunning(false);
    }
  }, [
    handleManualRefresh,
    loadCompanyOps,
    loadPlannerData,
    selectedCompanyId,
    selectedWorkspaceId,
  ]);

  // ── Comment action ──
  const handlePostComment = useCallback(async () => {
    if (!detailPanel || detailPanel.kind !== "task") return;
    const text = commentText.trim();
    if (!text) return;
    const task = tasks.find((t) => t.id === detailPanel.taskId);
    if (!task) return;
    try {
      setPostingComment(true);
      await window.electronAPI.createActivity({
        workspaceId: task.workspaceId,
        taskId: task.id,
        actorType: "user",
        activityType: "comment",
        title: "Comment",
        description: text,
      });
      setCommentText("");
    } catch (err) {
      logger.error("Failed to post comment:", err);
    } finally {
      setPostingComment(false);
    }
  }, [commentText, detailPanel, tasks]);

  // ── Computed values ──
  const activeAgentsCount = useMemo(
    () =>
      agents.filter(
        (a) =>
          a.isActive && heartbeatStatuses.some((s) => s.agentRoleId === a.id && s.heartbeatEnabled),
      ).length,
    [agents, heartbeatStatuses],
  );

  const totalTasksInQueue = useMemo(
    () => tasks.filter((t) => getMissionColumnForTask(t) !== "done").length,
    [tasks, getMissionColumnForTask],
  );

  const runtimeRunningTaskIds = queueStatus?.runningTaskIds || [];
  const runtimeQueuedTaskIds = queueStatus?.queuedTaskIds || [];
  const runtimeRunningCount = queueStatus?.runningCount || 0;
  const runtimeQueuedCount = queueStatus?.queuedCount || 0;
  const runtimeQueueTotal = runtimeRunningCount + runtimeQueuedCount;
  const runtimeMaxConcurrent = queueStatus?.maxConcurrent || 0;

  const runtimeRunningTasks = useMemo(
    () =>
      runtimeRunningTaskIds
        .map((taskId) => tasks.find((task) => task.id === taskId))
        .filter((task): task is Task => Boolean(task)),
    [runtimeRunningTaskIds, tasks],
  );

  const runtimeQueuedTasks = useMemo(
    () =>
      runtimeQueuedTaskIds
        .map((taskId) => tasks.find((task) => task.id === taskId))
        .filter((task): task is Task => Boolean(task)),
    [runtimeQueuedTaskIds, tasks],
  );

  const workspaceNameById = useMemo(
    () => new Map(workspaces.map((workspace) => [workspace.id, workspace.name] as const)),
    [workspaces],
  );

  const isAllWorkspacesSelected = selectedWorkspaceId === ALL_WORKSPACES_ID;

  const getWorkspaceName = useCallback(
    (workspaceId?: string | null) => {
      if (!workspaceId) return translate(language, "missionControl.common.unknownWorkspace");
      return workspaceNameById.get(workspaceId) || workspaceId;
    },
    [workspaceNameById, language],
  );

  const pendingMentionsCount = useMemo(
    () => mentions.filter((m) => m.status === "pending").length,
    [mentions],
  );

  const selectedWorkspace = useMemo(
    () => workspaces.find((w) => w.id === selectedWorkspaceId) || null,
    [workspaces, selectedWorkspaceId],
  );

  const selectedCompany = useMemo(
    () => companies.find((c) => c.id === selectedCompanyId) || null,
    [companies, selectedCompanyId],
  );

  const selectedTask = useMemo(() => {
    if (!detailPanel || detailPanel.kind !== "task") return null;
    return tasks.find((t) => t.id === detailPanel.taskId) || null;
  }, [tasks, detailPanel]);

  const tasksByAgent = useMemo(() => {
    const map = new Map<string, Task[]>();
    tasks.forEach((t) => {
      if (!t.assignedAgentRoleId) return;
      const list = map.get(t.assignedAgentRoleId) || [];
      list.push(t);
      map.set(t.assignedAgentRoleId, list);
    });
    map.forEach((list) =>
      list.sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt)),
    );
    return map;
  }, [tasks]);

  const getTasksByColumn = useCallback(
    (columnId: string) => tasks.filter((t) => getMissionColumnForTask(t) === columnId),
    [tasks, getMissionColumnForTask],
  );

  const getAgent = useCallback(
    (agentId?: string) => {
      if (!agentId) return null;
      return agents.find((a) => a.id === agentId);
    },
    [agents],
  );

  const getAgentStatus = useCallback(
    (agentId: string): "working" | "idle" | "offline" => {
      const status = heartbeatStatuses.find((s) => s.agentRoleId === agentId);
      if (!status?.heartbeatEnabled) return "offline";
      if (status.heartbeatStatus === "running") return "working";
      return "idle";
    },
    [heartbeatStatuses],
  );

  const commandCenterOutputs = commandCenterSummary?.outputs || [];
  const commandCenterReviewQueue = commandCenterSummary?.reviewQueue || [];
  const commandCenterOperators = commandCenterSummary?.operators || [];
  const commandCenterExecutionMap = commandCenterSummary?.executionMap || [];
  const automationOutcomes = commandCenterSummary?.automationOutcomes || [];
  const automationOutcomeSummary = commandCenterSummary?.automationOutcomeSummary || null;

  const selectedPlannerRun = useMemo(
    () => plannerRuns.find((r) => r.id === selectedPlannerRunId) || null,
    [plannerRuns, selectedPlannerRunId],
  );

  const plannerManagedIssues = useMemo(
    () => issues.filter((i) => i.metadata?.plannerManaged === true),
    [issues],
  );

  const filteredIssues = useMemo(
    () =>
      plannerManagedIssues.filter((i) => {
        if (selectedGoalFilter !== "all" && i.goalId !== selectedGoalFilter) return false;
        if (selectedProjectFilter !== "all" && i.projectId !== selectedProjectFilter) return false;
        return true;
      }),
    [plannerManagedIssues, selectedGoalFilter, selectedProjectFilter],
  );

  useEffect(() => {
    setSelectedIssueId((prev) => {
      if (prev && issues.some((i) => i.id === prev)) return prev;
      return filteredIssues[0]?.id || null;
    });
  }, [filteredIssues, issues]);

  const lastAppliedInitialIssueIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!initialIssueId) {
      lastAppliedInitialIssueIdRef.current = null;
      return;
    }
    if (lastAppliedInitialIssueIdRef.current === initialIssueId) return;
    const match = issues.find((i) => i.id === initialIssueId);
    if (match) {
      lastAppliedInitialIssueIdRef.current = initialIssueId;
      setSelectedIssueId(initialIssueId);
      setDetailPanel({ kind: "issue", issueId: initialIssueId });
      setActiveTab("ops");
      setOpsSubTab("overview");
    }
  }, [initialIssueId, issues]);

  const plannerRunIssueIds = useMemo(() => {
    const metadata = selectedPlannerRun?.metadata as
      | { createdIssueIds?: string[]; updatedIssueIds?: string[] }
      | undefined;
    return new Set([...(metadata?.createdIssueIds || []), ...(metadata?.updatedIssueIds || [])]);
  }, [selectedPlannerRun]);

  const plannerRunIssues = useMemo(
    () => issues.filter((i) => plannerRunIssueIds.has(i.id)),
    [issues, plannerRunIssueIds],
  );

  // ── Feed items ──
  const feedItems = useMemo(() => {
    return missionControlItems.map<FeedItem>((item) => ({
      id: item.id,
      type: item.category,
      agentId: item.agentRoleId,
      agentName: item.agentName || translate(language, "missionControl.feed.systemActor"),
      content: item.decision
        ? `${item.title} — ${item.summary} ${translate(language, "missionControl.feed.decision")}: ${item.decision}`
        : `${item.title} — ${item.summary}`,
      taskId: item.taskId,
      workspaceId: item.workspaceId,
      workspaceName: item.workspaceName,
      timestamp: item.timestamp,
    }));
  }, [language, missionControlItems]);

  // ── Utilities ──
  const formatRelativeTime = useCallback(
    (timestamp?: number) => {
      if (!timestamp) return "";
      const now = Date.now();
      const diff = now - timestamp;
      const abs = Math.abs(diff);
      const fmt = (v: number, u: string, future: boolean) =>
        translate(language, future ? "missionControl.time.fromNow" : "missionControl.time.ago", {
          value: v,
          unit: u,
        });
      if (abs < 60000)
        return diff < 0
          ? translate(language, "missionControl.time.inLessThanMinute")
          : translate(language, "missionControl.time.justNow");
      if (abs < 3600000) {
        const m = Math.floor(abs / 60000);
        return diff < 0 ? fmt(m, "m", true) : fmt(m, "m", false);
      }
      if (abs < 86400000) {
        const h = Math.floor(abs / 3600000);
        return diff < 0 ? fmt(h, "h", true) : fmt(h, "h", false);
      }
      const d = Math.floor(abs / 86400000);
      return diff < 0 ? fmt(d, "d", true) : fmt(d, "d", false);
    },
    [language],
  );

  return {
    // Core data
    workspaces,
    /** Decisions waiting on the user in this scope, from the shared queue; null without it. */
    needsYouItems,
    selectedWorkspaceId,
    setSelectedWorkspaceId,
    companies,
    selectedCompanyId,
    setSelectedCompanyId,
    agents,
    tasks,
    goals,
    projects,
    issues,
    activities,
    mentions,
    heartbeatStatuses,
    events,

    // Issue context
    selectedIssueId,
    setSelectedIssueId,
    selectedIssueRunId,
    setSelectedIssueRunId,
    issueComments,
    issueRuns,
    issueContextStatus: currentIssueContext?.status ?? "loading",
    runEvents,
    runTimelineStatus: currentTimeline?.status ?? "loading",
    selectedGoalFilter,
    setSelectedGoalFilter,
    selectedProjectFilter,
    setSelectedProjectFilter,

    // Planner
    plannerConfig,
    plannerRuns,
    selectedPlannerRunId,
    setSelectedPlannerRunId,
    commandCenterSummary,
    plannerLoading,
    plannerSaving,
    plannerRunning,
    missionControlBrief,
    missionControlItems,
    missionControlEvidence,
    expandedMissionControlItems,
    coreFailureRecords,
    coreFailureClusters,
    coreEvalCases,
    coreExperiments,
    coreLearnings,

    // UI state
    loading,
    isRefreshing,
    activeTab,
    setActiveTab,
    opsSubTab,
    setOpsSubTab,
    detailPanel,
    setDetailPanel,
    selectedAgent,
    setSelectedAgent,
    feedFilter,
    setFeedFilter,
    feedSeverityFilter,
    setFeedSeverityFilter,
    dragOverColumn,
    setDragOverColumn,
    currentTime,

    // Agent editor

    // Comment
    commentText,
    setCommentText,
    postingComment,

    // Modals
    teamsOpen,
    setTeamsOpen,

    // Computed
    activeAgentsCount,
    totalTasksInQueue,
    pendingMentionsCount,
    selectedWorkspace,
    selectedCompany,
    selectedTask,
    isAllWorkspacesSelected,
    getWorkspaceName,
    tasksByAgent,
    feedItems,
    taskLabels,
    commandCenterOutputs,
    commandCenterReviewQueue,
    commandCenterOperators,
    commandCenterExecutionMap,
    automationOutcomes,
    automationOutcomeSummary,
    retryAutomationOutcome,
    selectedPlannerRun,
    plannerManagedIssues,
    selectedIssue,
    selectedIssueRun,
    filteredIssues,
    plannerRunIssueIds,
    plannerRunIssues,
    queueStatus,
    queueStatusState,
    runtimeRunningCount,
    runtimeQueuedCount,
    runtimeQueueTotal,
    runtimeMaxConcurrent,
    runtimeRunningTaskIds,
    runtimeQueuedTaskIds,
    runtimeRunningTasks,
    runtimeQueuedTasks,

    // Callbacks
    getTasksByColumn,
    openCreatedBoardWorkflow,
    getAgent,
    getAgentStatus,
    getMissionColumnForTask,
    getTaskLabels,
    getTaskAttentionReason,
    getTaskNextMissionColumn,
    isTaskTerminal,
    isTaskStale,
    isTaskAttentionRequired,
    handleManualRefresh,
    handleMoveTask,
    handleAssignTask,
    handleTriggerHeartbeat,
    handleSetTaskPriority,
    handleSetTaskDueDate,
    handleSetTaskEstimate,
    handleAddTaskLabel,
    handleRemoveTaskLabel,
    handlePlannerConfigChange,
    handleRunPlanner,
    handlePostComment,
    loadMissionControlIntelligence,
    loadMissionControlEvidence,
    toggleMissionControlEvidence,
    formatRelativeTime,
    formatTaskEstimate,
    getTaskDueInfo: getTaskDueInfoLocalized,
    getTaskPriorityMeta,
    agentContext,
  };
}

export type MissionControlData = ReturnType<typeof useMissionControlData>;
