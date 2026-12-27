import { classifyRunOutcome } from "../../../shared/run-outcome";
import { describeOutcomeFollowUp } from "../../../shared/run-outcome-presentation";
import { useEffect, useMemo, useState } from "react";
import { FileText, Repeat, Search } from "lucide-react";
import {
  indexDevicesByNode,
  type AttentionDeviceRef,
  type AttentionTaskContext,
} from "../../../shared/attention";
import type { Task, Workspace } from "../../../shared/types";
import { useAttentionSnapshot } from "../../hooks/useAttentionSnapshot";
import { hasHostMethod } from "../../host/browser-capabilities";
import { formatHomeSessionTime } from "../../utils/home-sessions";
import { localizeOutcomeFollowUp } from "../../utils/localized-status";
import { getFileName, resolveTaskOutputSummaryFromTask } from "../../utils/task-outputs";
import {
  DEFAULT_WORK_FILTERS,
  actorInitials,
  actorLabelFor,
  buildWorkModel,
  originChipLabelFor,
  originFactLabel,
  placeLabelFor,
  workGroupSummary,
  type WorkFilters,
  type WorkOriginFilter,
  type WorkRow,
  type WorkStatusFilter,
} from "../../utils/work-view";
import type { CatalogStringKey } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";
import { WorkResultMarkdown } from "./WorkResultMarkdown";
import "./work-view.css";

/** Rows shown per project before "Show all". */
const GROUP_PREVIEW_ROWS = 8;
const MAX_OUTPUTS = 6;
const IS_MAC = navigator.userAgent.includes("Mac");
const LOCAL_LABEL = IS_MAC ? "This Mac" : "This computer";

const STATUS_TAB_IDS: WorkStatusFilter[] = [
  "all",
  "needs",
  "running",
  "done",
  "partial",
  "review",
  "cancelled",
  "failed",
];
const STATUS_TAB_LABELS: Record<WorkStatusFilter, CatalogStringKey> = {
  all: "work.tabs.all",
  needs: "work.tabs.needsYou",
  running: "work.tabs.running",
  done: "work.tabs.done",
  partial: "work.tabs.partlyDone",
  review: "work.tabs.review",
  cancelled: "work.tabs.cancelled",
  failed: "work.tabs.failed",
};

/**
 * The origin filter options the toolbar offers. Memory and flow origins exist in the model
 * but the select has never offered them, so they stay out of the option list.
 */
type DisplayedOriginFilter = Exclude<WorkOriginFilter, "memory" | "flow">;
const ORIGIN_OPTION_IDS: DisplayedOriginFilter[] = [
  "any",
  "you",
  "schedule",
  "event",
  "agent",
  "background",
  "api",
];
const ORIGIN_OPTION_LABELS: Record<DisplayedOriginFilter, CatalogStringKey> = {
  any: "work.filters.anyone",
  you: "work.filters.you",
  schedule: "work.filters.schedule",
  event: "work.filters.event",
  agent: "work.filters.agent",
  background: "work.filters.background",
  api: "work.filters.api",
};

interface WorkViewProps {
  tasks: Task[];
  onOpenTask: (taskId: string) => void;
  /** Reloads the app's task lists after sessions were archived here. */
  onTasksChanged: () => void | Promise<void>;
  hasMoreTasks?: boolean;
  onLoadMoreTasks?: () => void;
}

type ArchiveErrorKey = "work.archive.someFailed" | "work.archive.refreshFailed";

function formatDateTime(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "";
  return new Date(timestamp).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Names the queue items use for agents and remote devices, loaded once per visit. */
function useWorkContext(): { context: AttentionTaskContext; workspaces: Workspace[] } {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [agentNames, setAgentNames] = useState<ReadonlyMap<string, string>>(new Map());
  const [devicesByNode, setDevicesByNode] = useState<ReadonlyMap<string, AttentionDeviceRef>>(
    new Map(),
  );

  useEffect(() => {
    let cancelled = false;
    const api = window.electronAPI;
    void api
      .listWorkspaces()
      .then((list) => !cancelled && setWorkspaces(Array.isArray(list) ? list : []))
      .catch(() => undefined);
    void api
      .getAgentRoles(true)
      .then(
        (roles) =>
          !cancelled &&
          setAgentNames(
            new Map(
              (Array.isArray(roles) ? roles : []).map((role) => [
                role.id,
                role.displayName || role.name,
              ]),
            ),
          ),
      )
      .catch(() => undefined);
    if (typeof api.listManagedDevices === "function") {
      void api
        .listManagedDevices()
        .then(
          (result) =>
            !cancelled &&
            setDevicesByNode(
              indexDevicesByNode(
                (result?.devices ?? []).filter((device) => device.role === "remote"),
              ),
            ),
        )
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, []);

  const context = useMemo(
    () => ({ agentNames, devicesByNode, localLabel: LOCAL_LABEL }),
    [agentNames, devicesByNode],
  );
  return { context, workspaces };
}

/**
 * Work: every session you or your agents started, grouped by project, with repeated runs
 * collapsed. Pick a row to see who owns it, what started it, where it runs, its next
 * decision, outputs and runs.
 */
export function WorkView({
  tasks,
  onOpenTask,
  onTasksChanged,
  hasMoreTasks,
  onLoadMoreTasks,
}: WorkViewProps) {
  const [filters, setFilters] = useState<WorkFilters>(DEFAULT_WORK_FILTERS);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(() => new Set());
  const [archiveConfirmation, setArchiveConfirmation] = useState<string | null>(null);
  const [archivingRowId, setArchivingRowId] = useState<string | null>(null);
  const [archiveError, setArchiveError] = useState<{ rowId: string; key: ArchiveErrorKey } | null>(
    null,
  );
  const attention = useAttentionSnapshot(true);
  const { context, workspaces } = useWorkContext();
  const { t, language } = useTranslation();
  const now = Date.now();

  const model = useMemo(
    () =>
      buildWorkModel({
        tasks,
        workspaces,
        attention: attention.items,
        context,
        filters,
        language,
      }),
    [tasks, workspaces, attention.items, context, filters, language],
  );

  const visibleGroups = useMemo(
    () =>
      model.groups.map((group) => {
        const expanded = expandedGroups.has(group.id);
        return {
          group,
          expanded,
          rows: expanded ? group.rows : group.rows.slice(0, GROUP_PREVIEW_ROWS),
        };
      }),
    [expandedGroups, model.groups],
  );
  const selectedGroup =
    visibleGroups.find(({ group }) => group.rows.some((row) => row.id === selectedId)) ??
    visibleGroups[0];
  const selected =
    selectedGroup?.rows.find((row) => row.id === selectedId) ?? selectedGroup?.rows[0];
  const archiveMethod = window.electronAPI?.archiveTask;
  const canArchive = hasHostMethod("archiveTask") && typeof archiveMethod === "function";
  const archiveBatch =
    canArchive && selected?.archivableTaskIds.length
      ? JSON.stringify([
          selected.id,
          selected.task.sessionId || selected.task.id,
          selected.archivableTaskIds,
        ])
      : null;
  const confirmArchive = archiveBatch !== null && archiveConfirmation === archiveBatch;

  useEffect(() => {
    setArchiveConfirmation(null);
  }, [archiveBatch]);

  const setFilter = <K extends keyof WorkFilters>(key: K, value: WorkFilters[K]) =>
    setFilters((current) => ({ ...current, [key]: value }));

  const archiveOtherSessions = async (row: WorkRow) => {
    if (!confirmArchive || !archiveMethod || archivingRowId !== null) return;
    setArchivingRowId(row.id);
    setArchiveError(null);
    try {
      const results = await Promise.allSettled(
        row.archivableTaskIds.map(async (taskId) => archiveMethod(taskId)),
      );
      if (results.some((result) => result.status === "rejected")) {
        setArchiveError({ rowId: row.id, key: "work.archive.someFailed" });
      }
      await onTasksChanged();
    } catch {
      setArchiveError({ rowId: row.id, key: "work.archive.refreshFailed" });
    } finally {
      setArchiveConfirmation(null);
      setArchivingRowId(null);
    }
  };

  const isFiltered =
    filters.query.trim() !== "" ||
    filters.origin !== "any" ||
    filters.actor !== "anyone" ||
    filters.status !== "all";
  const namedOwners = new Set(
    model.actors.filter(({ actor }) => !actor.systemId).map(({ actor }) => actor.name),
  );

  return (
    <main className="main-content calm-view work-view" lang={language}>
      <div className="calm-view-inner work-view-inner">
        <header className="calm-view-header">
          <h1 className="calm-view-title">{t("work.title")}</h1>
          <p className="calm-view-subtitle">{t("work.subtitle")}</p>
        </header>

        <div className="work-view-toolbar">
          <div className="work-view-tabs" role="group" aria-label={t("work.tabs.ariaLabel")}>
            {STATUS_TAB_IDS.map((tabId) => (
              <button
                key={tabId}
                type="button"
                className={`work-view-tab${filters.status === tabId ? " active" : ""}`}
                aria-pressed={filters.status === tabId}
                onClick={() => setFilter("status", tabId)}
              >
                {t(STATUS_TAB_LABELS[tabId])}
                <span className="work-view-tab-count">{model.counts[tabId]}</span>
              </button>
            ))}
          </div>
          <div className="work-view-filters">
            <label className="work-view-search">
              <Search size={15} aria-hidden="true" />
              <input
                type="search"
                placeholder={t("work.search")}
                aria-label={t("work.search")}
                value={filters.query}
                onChange={(event) => setFilter("query", event.target.value)}
              />
            </label>
            <label className="work-view-select">
              <span>{t("work.filters.startedBy")}</span>
              <select
                value={filters.origin}
                onChange={(event) => setFilter("origin", event.target.value as WorkOriginFilter)}
              >
                {ORIGIN_OPTION_IDS.map((optionId) => (
                  <option key={optionId} value={optionId}>
                    {t(ORIGIN_OPTION_LABELS[optionId])}
                  </option>
                ))}
              </select>
            </label>
            <label className="work-view-select">
              <span>{t("work.filters.owner")}</span>
              <select
                value={filters.actor}
                onChange={(event) => setFilter("actor", event.target.value as WorkFilters["actor"])}
              >
                <option value="anyone">{t("work.filters.everyone")}</option>
                {model.actors.map(({ value, actor }) => {
                  const label = actorLabelFor(actor, language);
                  return (
                    <option key={value} value={value}>
                      {actor.systemId && namedOwners.has(label)
                        ? t("work.filters.builtInOwner", { name: label })
                        : label}
                    </option>
                  );
                })}
              </select>
            </label>
          </div>
        </div>

        <div className="work-view-body">
          <div className="work-view-list">
            {model.groups.length === 0 && (
              <p className="work-view-empty">
                {isFiltered ? t("work.empty.filtered") : t("work.empty.nothing")}
              </p>
            )}
            {visibleGroups.map(({ group, expanded, rows }) => {
              const canExpand = group.rows.length > GROUP_PREVIEW_ROWS;
              return (
                <section key={group.id} className="work-view-group" aria-label={group.label}>
                  <div className="work-view-group-header">
                    <h2>{group.label}</h2>
                    <span>{workGroupSummary(group, language)}</span>
                    {canExpand && (
                      <button
                        type="button"
                        className="work-view-more"
                        aria-expanded={expanded}
                        aria-label={
                          expanded
                            ? t("work.group.showFewerAria", { label: group.label })
                            : t("work.group.showAllAria", {
                                count: group.rows.length,
                                label: group.label,
                              })
                        }
                        onClick={() =>
                          setExpandedGroups((current) => {
                            const next = new Set(current);
                            if (expanded) next.delete(group.id);
                            else next.add(group.id);
                            return next;
                          })
                        }
                      >
                        {expanded
                          ? t("work.group.showFewer")
                          : t("work.group.showAll", { count: group.rows.length })}
                      </button>
                    )}
                  </div>
                  <ul className="work-view-rows">
                    {rows.map((row) => (
                      <li key={row.id}>
                        <button
                          type="button"
                          className={`work-view-row${selected?.id === row.id ? " selected" : ""}`}
                          aria-pressed={selected?.id === row.id}
                          onClick={() => setSelectedId(row.id)}
                        >
                          <span className={`work-view-status status-${row.status}`}>
                            {row.statusLabel}
                          </span>
                          <span className="work-view-row-title">
                            <span>{row.title}</span>
                            {row.runs.length > 1 && (
                              <span className="work-view-runs" title={t("work.runs.repeatedTitle")}>
                                <Repeat size={11} aria-hidden="true" />
                                {t("work.runs.count", { count: row.runs.length })}
                              </span>
                            )}
                          </span>
                          <span className="work-view-actor">
                            <span
                              className={`work-view-avatar actor-${row.actor.kind}`}
                              aria-hidden="true"
                            >
                              {actorInitials(row.actor.name)}
                            </span>
                            {actorLabelFor(row.actor, language)}
                          </span>
                          {row.origin.kind !== "you" && (
                            <span className="work-view-chip">
                              {originChipLabelFor(row.origin.label, language)}
                            </span>
                          )}
                          {row.place.kind === "remote" && (
                            <span className="work-view-chip">
                              {placeLabelFor(row.place, language, IS_MAC)}
                            </span>
                          )}
                          <span className="work-view-time">
                            {formatHomeSessionTime(row.at, now, language)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
            {hasMoreTasks && onLoadMoreTasks && (
              <button type="button" className="work-view-more" onClick={onLoadMoreTasks}>
                {t("work.loadOlder")}
              </button>
            )}
          </div>

          {selected && (
            <WorkDetail
              row={selected}
              projectLabel={selectedGroup.group.label}
              now={now}
              confirmArchive={confirmArchive}
              archiveCount={canArchive ? selected.archivableTaskIds.length : 0}
              archivePending={archivingRowId !== null}
              archiveError={archiveError?.rowId === selected.id ? archiveError.key : null}
              onOpenTask={onOpenTask}
              onAskArchive={() => setArchiveConfirmation(archiveBatch)}
              onCancelArchive={() => setArchiveConfirmation(null)}
              onArchive={() => void archiveOtherSessions(selected)}
            />
          )}
        </div>
      </div>
    </main>
  );
}

interface WorkDetailProps {
  row: WorkRow;
  projectLabel: string;
  now: number;
  confirmArchive: boolean;
  archiveCount: number;
  archivePending: boolean;
  archiveError: ArchiveErrorKey | null;
  onOpenTask: (taskId: string) => void;
  onAskArchive: () => void;
  onCancelArchive: () => void;
  onArchive: () => void;
}

/** Exported for the detail-panel localization tests. */
export function WorkDetail({
  row,
  projectLabel,
  now,
  confirmArchive,
  archiveCount,
  archivePending,
  archiveError,
  onOpenTask,
  onAskArchive,
  onCancelArchive,
  onArchive,
}: WorkDetailProps) {
  const task = row.task;
  const outputs = resolveTaskOutputSummaryFromTask(task);
  const outputPaths = outputs ? [...new Set(outputs.created)].slice(0, MAX_OUTPUTS) : [];
  const result = (task.resultSummary || "").trim();
  const outcome = classifyRunOutcome(task);
  const { t, language } = useTranslation();
  const guidance =
    outcome.exitCode !== null
      ? localizeOutcomeFollowUp(language, describeOutcomeFollowUp(task, outcome))
      : "";

  return (
    <aside className="work-view-detail" aria-label={t("work.detail.ariaLabel")} lang={language}>
      <div className="work-view-detail-head">
        <span className={`work-view-status status-${row.status}`}>{row.statusLabel}</span>
        <h2>{row.title}</h2>
        <span className="work-view-detail-project">{projectLabel}</span>
      </div>

      {guidance && (
        <div className="work-view-decision">
          <span className="work-view-decision-label">{t("work.detail.nextStep")}</span>
          <p>{guidance}</p>
          <button type="button" onClick={() => onOpenTask(task.id)}>
            {t("work.detail.reviewSession")}
          </button>
        </div>
      )}
      {row.decision && (
        <div className="work-view-decision">
          <span className="work-view-decision-label">{t("work.detail.nextDecision")}</span>
          <p>{row.decision.title}</p>
          <button type="button" onClick={() => onOpenTask(task.id)}>
            {t("work.detail.decideInSession")}
          </button>
        </div>
      )}

      <dl className="work-view-facts">
        <div>
          <dt>{t("work.filters.owner")}</dt>
          <dd>{actorLabelFor(row.actor, language)}</dd>
        </div>
        <div>
          <dt>{t("work.filters.startedBy")}</dt>
          <dd>{originFactLabel(row.origin, language)}</dd>
        </div>
        <div>
          <dt>{t("work.facts.runsOn")}</dt>
          <dd>{placeLabelFor(row.place, language, IS_MAC)}</dd>
        </div>
        <div>
          <dt>{t("work.facts.lastActivity")}</dt>
          <dd>{formatDateTime(row.at)}</dd>
        </div>
      </dl>

      {result && (
        <section className="work-view-section">
          <h3>{t("work.detail.result")}</h3>
          <WorkResultMarkdown className="work-view-result" text={result} />
        </section>
      )}

      {outputPaths.length > 0 && (
        <section className="work-view-section">
          <h3>{t("work.detail.outputs")}</h3>
          <ul className="work-view-outputs">
            {outputPaths.map((path) => (
              <li key={path} title={path}>
                <FileText size={14} aria-hidden="true" />
                {getFileName(path)}
              </li>
            ))}
          </ul>
          {outputs && outputs.outputCount > outputPaths.length && (
            <span className="work-view-note">
              {t("work.detail.more", { count: outputs.outputCount - outputPaths.length })}
            </span>
          )}
        </section>
      )}

      {row.runs.length > 1 && (
        <section className="work-view-section">
          <h3>{t("work.runs.count", { count: row.runs.length })}</h3>
          <ul className="work-view-run-list">
            {row.runs.map((run) => (
              <li key={run.task.id}>
                <button type="button" onClick={() => onOpenTask(run.task.id)}>
                  <span className={`work-view-status status-${run.status}`}>{run.statusLabel}</span>
                  <span className="work-view-run-time">
                    {formatHomeSessionTime(run.at, now, language)}
                  </span>
                  {run.task.id === task.id && (
                    <span className="work-view-note">{t("work.runs.shown")}</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {archiveError && (
        <p className="work-view-error" role="alert">
          {t(archiveError)}
        </p>
      )}
      <div className="work-view-actions">
        <button type="button" className="primary" onClick={() => onOpenTask(task.id)}>
          {t("work.detail.openSession")}
        </button>
        {archiveCount > 0 && !confirmArchive && (
          <button type="button" disabled={archivePending} onClick={onAskArchive}>
            {archiveCount === 1
              ? t("work.archive.action.one", { count: archiveCount })
              : t("work.archive.action.many", { count: archiveCount })}
          </button>
        )}
        {archiveCount > 0 && confirmArchive && (
          <span className="work-view-confirm">
            <span>
              {archiveCount === 1
                ? t("work.archive.confirm.one", { count: archiveCount })
                : t("work.archive.confirm.many", { count: archiveCount })}
            </span>
            <button type="button" className="danger" disabled={archivePending} onClick={onArchive}>
              {archivePending ? t("work.archive.archiving") : t("work.archive.archive")}
            </button>
            <button type="button" disabled={archivePending} onClick={onCancelArchive}>
              {t("work.archive.cancel")}
            </button>
          </span>
        )}
      </div>
    </aside>
  );
}
