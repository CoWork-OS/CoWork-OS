import {
  startTransition,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import "./task-trace-debugger.css";
import ReactMarkdown, { type Components } from "react-markdown";
import { Copy, ExternalLink, RefreshCw, Search } from "lucide-react";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import type {
  ListTaskTraceRunsRequest,
  TaskTraceRunDetail,
  TaskTraceRunSummary,
  TaskTraceRow,
  TaskTraceRowActor,
  TaskTraceTab,
  TaskStatus,
  Workspace,
} from "../../shared/types";
import {
  buildTaskTraceDebugRows,
  buildTaskTraceTranscriptRows,
  filterTaskTraceRows,
  serializeTaskTraceRows,
  normalizeTaskTraceMarkdownDisplay,
  resolveTaskTraceWorkspaceFilter,
  TASK_TRACE_ALL_WORKSPACES,
} from "../utils/task-trace-debugger";
import { markdownTableComponents } from "./MarkdownTable";
import { remarkOrdinalSentences } from "../utils/remark-ordinal-sentences";
import { createRendererLogger } from "../utils/logger";
import {
  resolveRef,
  type CatalogRef,
  type CatalogStringKey,
  type Translator,
} from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";

interface TaskTraceDebuggerPanelProps {
  workspaceId?: string;
  onOpenTask?: (taskId: string) => void;
}

const ALL_WORKSPACES = TASK_TRACE_ALL_WORKSPACES;
const STATUS_OPTIONS = [
  "all",
  "pending",
  "executing",
  "interrupted",
  "completed",
  "failed",
  "cancelled",
] as const;
const STATUS_LABEL_KEYS = {
  all: "settings.traces.statusAll",
  pending: "settings.traces.statusPending",
  queued: "settings.traces.statusQueued",
  planning: "settings.traces.statusPlanning",
  executing: "settings.traces.statusExecuting",
  paused: "settings.traces.statusPaused",
  blocked: "settings.traces.statusBlocked",
  interrupted: "settings.traces.statusInterrupted",
  completed: "settings.traces.statusCompleted",
  failed: "settings.traces.statusFailed",
  cancelled: "settings.traces.statusCancelled",
} as const satisfies Record<TaskStatus | "all", CatalogStringKey>;

const ACTOR_LABEL_KEYS: Record<TaskTraceRowActor, CatalogStringKey> = {
  user: "settings.traces.actorUser",
  agent: "settings.traces.actorAgent",
  tool: "settings.traces.actorTool",
  model: "settings.traces.actorModel",
  result: "settings.traces.actorResult",
  system: "settings.traces.actorSystem",
};

const ACTOR_FILTERS: Array<{
  value: TaskTraceRowActor | "all";
  labelKey: CatalogStringKey;
}> = [
  { value: "all", labelKey: "settings.traces.allEvents" },
  { value: "user", labelKey: "settings.traces.actorUser" },
  { value: "agent", labelKey: "settings.traces.actorAgent" },
  { value: "tool", labelKey: "settings.traces.actorTool" },
  { value: "model", labelKey: "settings.traces.actorModel" },
  { value: "result", labelKey: "settings.traces.actorResult" },
  { value: "system", labelKey: "settings.traces.actorSystem" },
];
const INSPECTOR_FIELD_LABEL_KEYS: Record<string, CatalogStringKey> = {
  Phase: "settings.traces.fieldPhase",
  Status: "settings.traces.fieldStatus",
  Action: "settings.traces.fieldAction",
  Duration: "settings.traces.fieldDuration",
  Evidence: "settings.traces.fieldEvidence",
  Type: "settings.traces.fieldType",
  "Legacy type": "settings.traces.fieldLegacyType",
  Actor: "settings.traces.fieldActor",
  Timestamp: "settings.traces.fieldTimestamp",
  Sequence: "settings.traces.fieldSequence",
  "Event ID": "settings.traces.fieldEventId",
  "Step ID": "settings.traces.fieldStepId",
  "Group ID": "settings.traces.fieldGroupId",
  Badges: "settings.traces.fieldBadges",
};

/** Unknown statuses remain literal identifiers instead of being guessed or translated. */
export function taskTraceStatusLabel(status: string, t: Translator): string {
  if (!Object.hasOwn(STATUS_LABEL_KEYS, status)) return status;
  return t(STATUS_LABEL_KEYS[status as keyof typeof STATUS_LABEL_KEYS]);
}

export function taskTraceActorLabel(actor: string, t: Translator): string {
  if (!Object.hasOwn(ACTOR_LABEL_KEYS, actor)) return actor;
  return t(ACTOR_LABEL_KEYS[actor as TaskTraceRowActor]);
}

export function taskTraceSessionCount(count: number, t: Translator): string {
  return count === 1
    ? t("settings.traces.sessions.one")
    : t("settings.traces.sessions.many", { count });
}

export function taskTraceRunCount(count: number, t: Translator): string {
  return count === 1
    ? t("settings.traces.runCount.one")
    : t("settings.traces.runCount.many", { count });
}

export function taskTraceInspectorFieldLabel(label: string, t: Translator): string {
  if (!Object.hasOwn(INSPECTOR_FIELD_LABEL_KEYS, label)) return label;
  return t(INSPECTOR_FIELD_LABEL_KEYS[label]);
}
const markdownPlugins = [remarkGfm, remarkBreaks, remarkOrdinalSentences];
const logger = createRendererLogger("TaskTraceDebugger");
const inlineMarkdownComponents: Components = {
  p: ({ children }) => <span>{children}</span>,
};

function MarkdownInline({ text }: { text: string }) {
  return (
    <div className="task-trace-markdown-inline">
      <ReactMarkdown remarkPlugins={markdownPlugins} components={inlineMarkdownComponents}>
        {normalizeTaskTraceMarkdownDisplay(text)}
      </ReactMarkdown>
    </div>
  );
}

function MarkdownBlock({ text }: { text: string }) {
  return (
    <div className="markdown-content task-trace-markdown-block">
      <ReactMarkdown remarkPlugins={markdownPlugins} components={markdownTableComponents}>
        {normalizeTaskTraceMarkdownDisplay(text)}
      </ReactMarkdown>
    </div>
  );
}

function formatRelativeTime(timestamp: number, t: Translator): string {
  const diffMs = Date.now() - timestamp;
  const diffMinutes = Math.floor(diffMs / 60_000);
  if (diffMinutes < 1) return t("settings.traces.justNow");
  if (diffMinutes < 60) return t("settings.traces.minutesAgo", { count: diffMinutes });
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return t("settings.traces.hoursAgo", { count: diffHours });
  const diffDays = Math.floor(diffHours / 24);
  return t("settings.traces.daysAgo", { count: diffDays });
}

function formatMetricNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(value);
}

function formatRuntime(ms: number, t: Translator): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  if (minutes <= 0) return t("settings.traces.runtimeSeconds", { count: seconds });
  return t("settings.traces.runtimeMinutes", {
    minutes,
    seconds: String(remainder).padStart(2, "0"),
  });
}

function shortenSessionId(sessionId: string): string {
  return sessionId.length > 18 ? `${sessionId.slice(0, 8)}…${sessionId.slice(-6)}` : sessionId;
}

function rowToneClass(row: TaskTraceRow): string {
  const actor = row.actor;
  const status = row.status || "";
  if (/failed|blocked|cancelled|error/i.test(status)) return "error";
  if (/completed|success/i.test(status)) return "success";
  if (/running|progress/i.test(status)) return "active";
  return actor;
}

function isTaskActive(status: string | undefined): boolean {
  return status === "pending" || status === "executing" || status === "interrupted";
}

export function TaskTraceDebuggerPanel({
  workspaceId: initialWorkspaceId,
  onOpenTask,
}: TaskTraceDebuggerPanelProps) {
  const { t, language } = useTranslation();
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string>(() =>
    resolveTaskTraceWorkspaceFilter(initialWorkspaceId, null),
  );
  const [statusFilter, setStatusFilter] = useState<(typeof STATUS_OPTIONS)[number]>("all");
  const [runSearch, setRunSearch] = useState("");
  const [actorFilter, setActorFilter] = useState<TaskTraceRowActor | "all">("all");
  const [rowSearch, setRowSearch] = useState("");
  const [activeTab, setActiveTab] = useState<TaskTraceTab>("transcript");
  const [runs, setRuns] = useState<TaskTraceRunSummary[]>([]);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [detail, setDetail] = useState<TaskTraceRunDetail | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState<string | CatalogRef | null>(null);
  const [selectedRowIds, setSelectedRowIds] = useState<Partial<Record<TaskTraceTab, string>>>({});
  const [copied, setCopied] = useState(false);
  const rowRefs = useRef(new Map<string, HTMLButtonElement>());
  const reloadTimerRef = useRef<number | null>(null);

  const deferredRunSearch = useDeferredValue(runSearch);
  const deferredRowSearch = useDeferredValue(rowSearch);

  const workspaceMap = useMemo(
    () => new Map(workspaces.map((workspace) => [workspace.id, workspace])),
    [workspaces],
  );

  const loadWorkspaces = useCallback(async () => {
    try {
      const loaded = await window.electronAPI.listWorkspaces();
      startTransition(() => {
        setWorkspaces(loaded || []);
        setSelectedWorkspaceId((current) => resolveTaskTraceWorkspaceFilter(current, loaded || []));
      });
    } catch (loadError) {
      logger.error("Failed to load workspaces for trace debugger:", loadError);
    }
  }, []);

  const loadRuns = useCallback(
    async (nextSelectedTaskId?: string | null) => {
      setListLoading(true);
      setError(null);
      try {
        const request: ListTaskTraceRunsRequest = {
          ...(selectedWorkspaceId !== ALL_WORKSPACES ? { workspaceId: selectedWorkspaceId } : {}),
          ...(statusFilter !== "all" ? { status: statusFilter } : {}),
          ...(deferredRunSearch.trim() ? { query: deferredRunSearch.trim() } : {}),
          limit: 80,
        };
        const loadedRuns = await window.electronAPI.listTaskTraceRuns(request);
        startTransition(() => {
          setRuns(loadedRuns || []);
          setSelectedTaskId((previous) => {
            const desired = nextSelectedTaskId ?? previous;
            if (desired && loadedRuns.some((item) => item.taskId === desired)) return desired;
            return loadedRuns[0]?.taskId || null;
          });
        });
      } catch (loadError) {
        logger.error("Failed to load task trace runs:", loadError);
        setError(
          loadError instanceof Error ? loadError.message : { key: "settings.traces.errorRuns" },
        );
        setRuns([]);
        setSelectedTaskId(null);
      } finally {
        setListLoading(false);
      }
    },
    [deferredRunSearch, selectedWorkspaceId, statusFilter],
  );

  const loadDetail = useCallback(async (taskId: string | null) => {
    if (!taskId) {
      setDetail(null);
      return;
    }

    setDetailLoading(true);
    setError(null);
    try {
      const loadedDetail = await window.electronAPI.getTaskTraceRun(taskId);
      startTransition(() => {
        setDetail(loadedDetail || null);
      });
    } catch (loadError) {
      logger.error("Failed to load task trace detail:", loadError);
      setError(
        loadError instanceof Error ? loadError.message : { key: "settings.traces.errorDetail" },
      );
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWorkspaces();
  }, [loadWorkspaces]);

  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  useEffect(() => {
    void loadDetail(selectedTaskId);
  }, [loadDetail, selectedTaskId]);

  const transcriptRows = useMemo(
    () =>
      detail
        ? buildTaskTraceTranscriptRows(detail.semanticTimeline || [], detail.rawEvents || [])
        : [],
    [detail],
  );
  const debugRows = useMemo(
    () => (detail ? buildTaskTraceDebugRows(detail.rawEvents || []) : []),
    [detail],
  );
  const currentRows = activeTab === "transcript" ? transcriptRows : debugRows;
  const visibleRows = useMemo(
    () => filterTaskTraceRows(currentRows, actorFilter, deferredRowSearch),
    [actorFilter, currentRows, deferredRowSearch],
  );

  useEffect(() => {
    if (visibleRows.length === 0) return;
    const selectedRowId = selectedRowIds[activeTab];
    if (selectedRowId && visibleRows.some((row) => row.id === selectedRowId)) return;
    setSelectedRowIds((previous) => ({ ...previous, [activeTab]: visibleRows[0]?.id }));
  }, [activeTab, selectedRowIds, visibleRows]);

  const selectedRow = useMemo(
    () => visibleRows.find((row) => row.id === selectedRowIds[activeTab]) || visibleRows[0] || null,
    [activeTab, selectedRowIds, visibleRows],
  );

  useEffect(() => {
    const targetId = selectedRow?.id;
    if (!targetId) return;
    const rowElement = rowRefs.current.get(targetId);
    if (!rowElement) return;
    rowElement.scrollIntoView({ block: "nearest" });
  }, [selectedRow?.id]);

  useEffect(() => {
    if (!detail || !isTaskActive(detail.task.status)) return;

    const unsubscribe = window.electronAPI.onTaskEvent((event) => {
      if (event?.taskId !== detail.task.id) return;
      if (reloadTimerRef.current !== null) {
        window.clearTimeout(reloadTimerRef.current);
      }
      reloadTimerRef.current = window.setTimeout(() => {
        void loadDetail(detail.task.id);
        void loadRuns(detail.task.id);
      }, 300);
    });

    return () => {
      if (reloadTimerRef.current !== null) {
        window.clearTimeout(reloadTimerRef.current);
        reloadTimerRef.current = null;
      }
      unsubscribe();
    };
  }, [detail, loadDetail, loadRuns]);

  const handleCopyAll = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(serializeTaskTraceRows(visibleRows, activeTab));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch (copyError) {
      logger.error("Failed to copy trace rows:", copyError);
      setError({ key: "settings.traces.clipboardError" });
    }
  }, [activeTab, visibleRows]);

  const errorText = error
    ? typeof error === "string"
      ? error
      : resolveRef(language, error)
    : null;

  return (
    <div className="task-trace-debugger" lang={language}>
      <div className="task-trace-debugger-toolbar">
        <div className="task-trace-debugger-toolbar-group task-trace-debugger-toolbar-group-wide">
          <label className="task-trace-debugger-search">
            <Search size={14} />
            <input
              type="search"
              placeholder={t("settings.traces.searchRunsPlaceholder")}
              value={runSearch}
              onChange={(event) => setRunSearch(event.target.value)}
            />
          </label>
          <select
            value={selectedWorkspaceId}
            onChange={(event) => setSelectedWorkspaceId(event.target.value)}
          >
            <option value={ALL_WORKSPACES}>{t("settings.traces.allWorkspaces")}</option>
            {workspaces.map((workspace) => (
              <option key={workspace.id} value={workspace.id}>
                {workspace.name}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(event) =>
              setStatusFilter(event.target.value as (typeof STATUS_OPTIONS)[number])
            }
          >
            {STATUS_OPTIONS.map((status) => (
              <option key={status} value={status}>
                {taskTraceStatusLabel(status, t)}
              </option>
            ))}
          </select>
        </div>
        <div className="task-trace-debugger-toolbar-group">
          <button
            type="button"
            className="task-trace-action-btn"
            onClick={() => void loadRuns(selectedTaskId)}
          >
            <RefreshCw size={14} />
            {t("settings.traces.refresh")}
          </button>
        </div>
      </div>

      <div className="task-trace-debugger-body">
        <aside className="task-trace-debugger-runs">
          <div className="task-trace-pane-header">
            <h3>{t("settings.traces.runs")}</h3>
            <span>
              {listLoading ? t("settings.traces.loading") : taskTraceSessionCount(runs.length, t)}
            </span>
          </div>
          <div className="task-trace-run-list">
            {runs.map((run) => {
              const workspace = workspaceMap.get(run.workspaceId);
              const isSelected = run.taskId === selectedTaskId;
              return (
                <button
                  key={run.sessionId}
                  type="button"
                  className={`task-trace-run-card ${isSelected ? "selected" : ""}`}
                  onClick={() => setSelectedTaskId(run.taskId)}
                >
                  <div className="task-trace-run-card-top">
                    <span className={`task-trace-run-status status-${run.status}`}>
                      {taskTraceStatusLabel(run.status, t)}
                    </span>
                    <span className="task-trace-run-updated">
                      {formatRelativeTime(run.updatedAt, t)}
                    </span>
                  </div>
                  <div className="task-trace-run-title">{run.title}</div>
                  <div className="task-trace-run-meta">
                    <span>{shortenSessionId(run.sessionId)}</span>
                    <span>{taskTraceRunCount(run.runCount, t)}</span>
                    {workspace && <span>{workspace.name}</span>}
                  </div>
                </button>
              );
            })}
            {!listLoading && runs.length === 0 && (
              <div className="task-trace-empty" lang={language}>
                {t("settings.traces.noRuns")}
              </div>
            )}
          </div>
        </aside>

        <section className="task-trace-debugger-main">
          {detail ? (
            <>
              <div className="task-trace-session-header">
                <div className="task-trace-session-header-top">
                  <div className="task-trace-breadcrumb">
                    <span>{t("settings.traces.sessions")}</span>
                    <span>/</span>
                    <span>{shortenSessionId(detail.sessionId)}</span>
                  </div>
                  <div className="task-trace-session-actions">
                    <button type="button" className="task-trace-action-btn" onClick={handleCopyAll}>
                      <Copy size={14} />
                      {copied ? t("settings.traces.copied") : t("settings.traces.copyAll")}
                    </button>
                    <button
                      type="button"
                      className="task-trace-action-btn"
                      onClick={() => onOpenTask?.(detail.task.id)}
                    >
                      <ExternalLink size={14} />
                      {t("settings.traces.openTask")}
                    </button>
                  </div>
                </div>
                <div className="task-trace-session-title-row">
                  <h2>{detail.task.title}</h2>
                  <span className={`task-trace-run-status status-${detail.task.status}`}>
                    {taskTraceStatusLabel(detail.task.status, t)}
                  </span>
                </div>
                <div className="task-trace-run-switcher">
                  {detail.siblingRuns.map((run) => (
                    <button
                      key={run.taskId}
                      type="button"
                      className={`task-trace-run-chip ${run.taskId === detail.task.id ? "active" : ""}`}
                      onClick={() => setSelectedTaskId(run.taskId)}
                    >
                      <span>
                        {run.continuationWindow
                          ? t("settings.traces.runNumber", { number: run.continuationWindow })
                          : t("settings.traces.run")}
                      </span>
                      {run.branchLabel && <span>{run.branchLabel}</span>}
                    </button>
                  ))}
                </div>
                <div className="task-trace-metrics">
                  <div className="task-trace-metric-chip">
                    <span>{t("settings.traces.runtime")}</span>
                    <strong>{formatRuntime(detail.metrics.runtimeMs, t)}</strong>
                  </div>
                  <div className="task-trace-metric-chip">
                    <span>{t("settings.traces.tokens")}</span>
                    <strong>
                      {formatMetricNumber(detail.metrics.inputTokens)} /{" "}
                      {formatMetricNumber(detail.metrics.outputTokens)}
                    </strong>
                  </div>
                  <div className="task-trace-metric-chip">
                    <span>{t("settings.traces.cached")}</span>
                    <strong>{formatMetricNumber(detail.metrics.cachedTokens)}</strong>
                  </div>
                  <div className="task-trace-metric-chip">
                    <span>{t("settings.traces.toolCalls")}</span>
                    <strong>{detail.metrics.toolCallCount}</strong>
                  </div>
                  <div className="task-trace-metric-chip">
                    <span>{t("settings.traces.events")}</span>
                    <strong>{detail.metrics.eventCount}</strong>
                  </div>
                  <div className="task-trace-metric-chip">
                    <span>{t("settings.traces.started")}</span>
                    <strong>{formatRelativeTime(detail.metrics.startedAt, t)}</strong>
                  </div>
                </div>
              </div>

              <div className="task-trace-tabs">
                <div className="task-trace-tab-buttons">
                  <button
                    type="button"
                    className={activeTab === "transcript" ? "active" : ""}
                    onClick={() => setActiveTab("transcript")}
                  >
                    {t("settings.traces.transcript")}
                  </button>
                  <button
                    type="button"
                    className={activeTab === "debug" ? "active" : ""}
                    onClick={() => setActiveTab("debug")}
                  >
                    {t("settings.traces.debug")}
                  </button>
                </div>
                <div className="task-trace-tab-controls">
                  <select
                    value={actorFilter}
                    onChange={(event) =>
                      setActorFilter(event.target.value as TaskTraceRowActor | "all")
                    }
                  >
                    {ACTOR_FILTERS.map((filter) => (
                      <option key={filter.value} value={filter.value}>
                        {t(filter.labelKey)}
                      </option>
                    ))}
                  </select>
                  <label className="task-trace-inline-search">
                    <Search size={14} />
                    <input
                      type="search"
                      placeholder={t("settings.traces.searchRowsPlaceholder")}
                      value={rowSearch}
                      onChange={(event) => setRowSearch(event.target.value)}
                    />
                  </label>
                </div>
              </div>

              <div className="task-trace-strip" aria-label={t("settings.traces.traceScrubberAria")}>
                {visibleRows.map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    className={`task-trace-strip-segment tone-${rowToneClass(row)} ${selectedRow?.id === row.id ? "selected" : ""}`}
                    onClick={() =>
                      setSelectedRowIds((previous) => ({ ...previous, [activeTab]: row.id }))
                    }
                    title={`${taskTraceActorLabel(row.actor, t)}: ${row.title}`}
                  />
                ))}
              </div>

              <div className="task-trace-content">
                <div className="task-trace-feed">
                  {detailLoading ? (
                    <div className="task-trace-empty" lang={language}>
                      {t("settings.traces.loadingDetail")}
                    </div>
                  ) : visibleRows.length === 0 ? (
                    <div className="task-trace-empty" lang={language}>
                      {t("settings.traces.noRows")}
                    </div>
                  ) : (
                    visibleRows.map((row) => (
                      <button
                        key={row.id}
                        type="button"
                        ref={(element) => {
                          if (element) {
                            rowRefs.current.set(row.id, element);
                          } else {
                            rowRefs.current.delete(row.id);
                          }
                        }}
                        className={`task-trace-feed-row ${selectedRow?.id === row.id ? "selected" : ""}`}
                        onClick={() =>
                          setSelectedRowIds((previous) => ({ ...previous, [activeTab]: row.id }))
                        }
                      >
                        <div className={`task-trace-feed-label tone-${rowToneClass(row)}`}>
                          {taskTraceActorLabel(row.actor, t)}
                        </div>
                        <div className="task-trace-feed-body">
                          <div className="task-trace-feed-title">
                            <MarkdownInline text={row.title} />
                          </div>
                          {row.body && (
                            <div className="task-trace-feed-text">
                              <MarkdownInline text={row.body} />
                            </div>
                          )}
                          <div className="task-trace-feed-meta">
                            <span>{new Date(row.timestamp).toLocaleTimeString(language)}</span>
                            {row.badges.map((badge) => (
                              <span
                                key={`${row.id}:${badge.label}`}
                                className={`task-trace-feed-badge tone-${badge.tone || "neutral"}`}
                              >
                                {badge.label}
                              </span>
                            ))}
                          </div>
                        </div>
                      </button>
                    ))
                  )}
                </div>

                <aside className="task-trace-inspector">
                  {selectedRow ? (
                    <>
                      <div className="task-trace-pane-header" lang={language}>
                        <h3>
                          {t("settings.traces.messageFrom", {
                            actor: taskTraceActorLabel(selectedRow.actor, t),
                          })}
                        </h3>
                        <span>{new Date(selectedRow.timestamp).toLocaleString(language)}</span>
                      </div>
                      <div className="task-trace-inspector-content">
                        <div className="task-trace-inspector-title">
                          <MarkdownInline text={selectedRow.inspector.title} />
                        </div>
                        {selectedRow.inspector.subtitle && (
                          <div className="task-trace-inspector-subtitle">
                            <MarkdownInline text={selectedRow.inspector.subtitle} />
                          </div>
                        )}
                        {selectedRow.inspector.content && (
                          <div className="task-trace-inspector-block">
                            <div className="task-trace-inspector-block-title">
                              {t("settings.traces.content")}
                            </div>
                            <MarkdownBlock text={selectedRow.inspector.content} />
                          </div>
                        )}
                        {selectedRow.inspector.fields.length > 0 && (
                          <div className="task-trace-inspector-grid">
                            {selectedRow.inspector.fields.map((field) => (
                              <div
                                key={`${selectedRow.id}:${field.label}`}
                                className="task-trace-inspector-field"
                              >
                                <span>{taskTraceInspectorFieldLabel(field.label, t)}</span>
                                <strong>{field.value}</strong>
                              </div>
                            ))}
                          </div>
                        )}
                        <div className="task-trace-inspector-block">
                          <div className="task-trace-inspector-block-title">
                            {t("settings.traces.rawEventIds")}
                          </div>
                          <pre>{selectedRow.inspector.rawEventIds.join("\n")}</pre>
                        </div>
                        {typeof selectedRow.inspector.json !== "undefined" && (
                          <div className="task-trace-inspector-block">
                            <div className="task-trace-inspector-block-title">
                              {t("settings.traces.payload")}
                            </div>
                            <pre>{JSON.stringify(selectedRow.inspector.json, null, 2)}</pre>
                          </div>
                        )}
                      </div>
                    </>
                  ) : (
                    <div className="task-trace-empty" lang={language}>
                      {t("settings.traces.selectRow")}
                    </div>
                  )}
                </aside>
              </div>
            </>
          ) : (
            <div className="task-trace-empty task-trace-empty-large" lang={language}>
              {errorText ||
                (listLoading
                  ? t("settings.traces.loadingDebugger")
                  : t("settings.traces.selectTask"))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
