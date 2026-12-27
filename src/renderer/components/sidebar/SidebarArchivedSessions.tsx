import { useTranslation } from "../../i18n/useTranslation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArchiveRestore, ChevronLeft } from "lucide-react";
import type { Task, Workspace } from "../../../shared/types";
import { isTempWorkspaceId } from "../../../shared/types";
import { sidebarCopy, type SidebarCopy } from "../../i18n/sidebar";

import "./sidebar-archived.css";

/** Number of archive task rows revealed at a time. */
export const ARCHIVED_SESSION_LOAD = 200;

// Same exclusions as the main session list: side chats and managed-agent
// panels are not sessions there, so they are not sessions here either.
const ARCHIVED_EXCLUDED_SOURCES: Array<NonNullable<Task["source"]>> = [
  "managed_agent_panel",
  "side_chat",
];

/**
 * One row per archived session. A continued session has several top-level
 * tasks; the newest stands for it, since unarchiving restores all of them.
 */
export function collapseArchivedSessions(tasks: readonly Task[]): Task[] {
  const bySession = new Map<string, Task>();
  for (const task of tasks) {
    if (task.parentTaskId || task.sessionArchived !== true) continue;
    const sessionId = task.sessionId || task.id;
    const current = bySession.get(sessionId);
    const taskTime = task.updatedAt || task.createdAt;
    if (!current || taskTime > (current.updatedAt || current.createdAt)) {
      bySession.set(sessionId, task);
    }
  }
  return Array.from(bySession.values()).sort(
    (a, b) =>
      (b.sessionArchivedAt ?? 0) - (a.sessionArchivedAt ?? 0) ||
      (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt),
  );
}

/** When a session was archived, short enough for the row's second line. */
export function formatArchivedAt(
  archivedAt: number | undefined,
  now = Date.now(),
  copy: SidebarCopy["archived"] = sidebarCopy.en.archived,
): string {
  return createArchiveFormatter(now, copy)(archivedAt);
}

// All rows share a clock and at most two locale formatters per render.
function createArchiveFormatter(now: number, copy: SidebarCopy["archived"]) {
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  const year = new Date(now).getFullYear();
  let short: Intl.DateTimeFormat | undefined;
  let withYear: Intl.DateTimeFormat | undefined;
  return (archivedAt: number | undefined): string => {
    if (!archivedAt) return "";
    const elapsed = Math.max(0, now - archivedAt);
    if (elapsed < minute) return copy.justNow;
    if (elapsed < hour) return copy.minAgo(Math.floor(elapsed / minute));
    if (elapsed < day) return copy.hourAgo(Math.floor(elapsed / hour));
    const date = new Date(archivedAt);
    try {
      if (date.getFullYear() === year) {
        short ??= new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
        return short.format(date);
      }
      withYear ??= new Intl.DateTimeFormat(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      });
      return withYear.format(date);
    } catch {
      return "";
    }
  };
}

function matchesArchivedSearch(task: Task, title: string, normalizedSearch: string): boolean {
  if (!normalizedSearch) return true;
  return [title, task.title, task.sidebarPromptPreview, task.id]
    .filter((value): value is string => typeof value === "string" && value.length > 0)
    .join(" ")
    .toLocaleLowerCase()
    .replace(/\s+/g, " ")
    .includes(normalizedSearch);
}

export interface SidebarArchivedSessionsViewProps {
  sessions: Task[];
  loading: boolean;
  loadingMore: boolean;
  loadError: string | null;
  hasMore: boolean;
  normalizedSearch: string;
  workspaces: readonly Workspace[];
  restoringTaskId: string | null;
  restored: { taskId: string; title: string } | null;
  actionError: string | null;
  titleFor: (task: Task) => string;
  onClose: () => void;
  onLoadMore: () => void;
  onUnarchive: (task: Task) => void;
  onOpenRestored: (taskId: string) => void;
}

/** The list itself, without data loading, so it renders in tests. */
export function SidebarArchivedSessionsView({
  sessions,
  loading,
  loadingMore,
  loadError,
  hasMore,
  normalizedSearch,
  workspaces,
  restoringTaskId,
  restored,
  actionError,
  titleFor,
  onClose,
  onLoadMore,
  onUnarchive,
  onOpenRestored,
}: SidebarArchivedSessionsViewProps) {
  const workspaceNames = useMemo(
    () => new Map(workspaces.map((workspace) => [workspace.id, workspace.name])),
    [workspaces],
  );
  const { language, t } = useTranslation();
  const copy = sidebarCopy[language].archived;
  const rows = sessions
    .map((task) => ({ task, title: titleFor(task) }))
    .filter(({ task, title }) => matchesArchivedSearch(task, title, normalizedSearch));
  const archivedAtLabel = createArchiveFormatter(Date.now(), copy);

  return (
    <section className="sidebar-archived" aria-label={t("sidebar.archived.label")} lang={language}>
      <div className="sidebar-archived-header">
        <button
          type="button"
          className="sidebar-archived-back"
          onClick={onClose}
          aria-label={t("sidebar.archived.backToSessions")}
          title={t("sidebar.archived.backToSessions")}
        >
          <ChevronLeft size={16} strokeWidth={2} aria-hidden="true" />
        </button>
        <h2 className="sidebar-archived-title">{t("sidebar.archived.title")}</h2>
        {!loading && sessions.length > 0 && (
          <span className="sidebar-archived-count">
            {sessions.length}
            {hasMore ? "+" : ""}
          </span>
        )}
      </div>

      {restored && (
        <div className="sidebar-archived-status" role="status">
          <span>{t("sidebar.archived.restoredMessage", { title: restored.title })}</span>
          <button type="button" onClick={() => onOpenRestored(restored.taskId)}>
            {t("sidebar.archived.open")}
          </button>
        </div>
      )}
      {(actionError || loadError) && (
        <div className="sidebar-archived-status sidebar-archived-status-error" role="alert">
          <span>{actionError || loadError}</span>
        </div>
      )}

      {loading ? (
        <div className="sidebar-session-skeleton" aria-label={t("sidebar.archived.loadingLabel")}>
          <span className="sidebar-session-skeleton-line" />
          <span className="sidebar-session-skeleton-line" />
          <span className="sidebar-session-skeleton-line" />
        </div>
      ) : rows.length === 0 ? (
        loadError ? null : (
          <div className="sidebar-session-filter-empty" role="status">
            <p>
              {normalizedSearch && sessions.length > 0
                ? t("sidebar.archived.noMatching")
                : t("sidebar.archived.noArchived")}
            </p>
            <span>
              {hasMore
                ? t("sidebar.archived.loadOlderHint")
                : normalizedSearch && sessions.length > 0
                  ? t("sidebar.archived.tryDifferent")
                  : t("sidebar.archived.stayHere")}
            </span>
          </div>
        )
      ) : (
        <ul className="sidebar-archived-list">
          {rows.map(({ task, title }) => {
            const workspaceName =
              task.workspaceId && !isTempWorkspaceId(task.workspaceId)
                ? workspaceNames.get(task.workspaceId)
                : undefined;
            const restoring = restoringTaskId === task.id;
            const archivedWhen = archivedAtLabel(task.sessionArchivedAt);
            const meta = [workspaceName, archivedWhen].filter(Boolean).join(" · ");
            return (
              <li key={task.sessionId || task.id} className="sidebar-archived-row">
                <div className="sidebar-archived-row-copy">
                  <span className="sidebar-archived-row-title" title={title}>
                    {title}
                  </span>
                  {meta && (
                    <span
                      className="sidebar-archived-row-meta"
                      title={
                        archivedWhen
                          ? t("sidebar.archived.archivedAtTitle", { when: archivedWhen })
                          : undefined
                      }
                    >
                      {meta}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  className="sidebar-archived-row-action"
                  onClick={() => onUnarchive(task)}
                  disabled={restoringTaskId !== null || loadingMore}
                  aria-label={t("sidebar.archived.unarchiveLabel", { title })}
                  aria-busy={restoring || undefined}
                  title={
                    restoring ? t("sidebar.archived.restoring") : t("sidebar.archived.unarchive")
                  }
                >
                  <ArchiveRestore size={16} strokeWidth={1.9} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {hasMore && (
        <button
          type="button"
          className="sidebar-archived-more"
          disabled={loadingMore || restoringTaskId !== null}
          onClick={onLoadMore}
        >
          {loadingMore ? t("sidebar.archived.loadingMore") : t("sidebar.archived.loadMore")}
        </button>
      )}
    </section>
  );
}

export interface SidebarArchivedSessionsProps {
  normalizedSearch: string;
  workspaces: readonly Workspace[];
  titleFor: (task: Task) => string;
  onClose: () => void;
  /** Called after a session is unarchived, so the main list can reload. */
  onUnarchived: (taskId: string) => void;
  onOpenRestored: (taskId: string) => void;
}

export function SidebarArchivedSessions({
  normalizedSearch,
  workspaces,
  titleFor,
  onClose,
  onUnarchived,
  onOpenRestored,
}: SidebarArchivedSessionsProps) {
  const [sessions, setSessions] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadedLimit, setLoadedLimit] = useState(ARCHIVED_SESSION_LOAD);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [restoringTaskId, setRestoringTaskId] = useState<string | null>(null);
  const [restored, setRestored] = useState<{ taskId: string; title: string } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const { language, t } = useTranslation();
  const copy = sidebarCopy[language].archived;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(
    async (limit = ARCHIVED_SESSION_LOAD) => {
      const listSidebarTasks = window.electronAPI?.listSidebarTasks;
      if (!listSidebarTasks) {
        setLoading(false);
        setLoadError(t("sidebar.archived.notAvailable"));
        return;
      }
      const setPending = limit === ARCHIVED_SESSION_LOAD ? setLoading : setLoadingMore;
      setPending(true);
      setLoadError(null);
      try {
        const page = (await listSidebarTasks({
          // Re-read the visible prefix so a session restored between requests cannot shift the next page.
          limit: limit + 1,
          offset: 0,
          archivedSessionsOnly: true,
          excludeBotConversations: true,
          excludeSources: ARCHIVED_EXCLUDED_SOURCES,
        })) as Task[];
        if (!mountedRef.current) return;
        setLoadedLimit(limit);
        setHasMore(page.length > limit);
        setSessions(collapseArchivedSessions(page.slice(0, limit)));
      } catch (error) {
        console.error("Failed to load archived sessions:", error);
        if (mountedRef.current) setLoadError(t("sidebar.archived.loadError"));
      } finally {
        if (mountedRef.current) setPending(false);
      }
    },
    [copy],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const handleUnarchive = useCallback(
    async (task: Task) => {
      const unarchiveTask = window.electronAPI?.unarchiveTask;
      if (!unarchiveTask || restoringTaskId) return;
      setRestoringTaskId(task.id);
      setActionError(null);
      setRestored(null);
      try {
        await unarchiveTask(task.id);
        if (!mountedRef.current) return;
        const sessionId = task.sessionId || task.id;
        setSessions((current) =>
          current.filter((candidate) => (candidate.sessionId || candidate.id) !== sessionId),
        );
        setRestored({ taskId: task.id, title: titleFor(task) });
        onUnarchived(task.id);
      } catch (error) {
        console.error("Failed to unarchive session:", error);
        if (mountedRef.current) {
          setActionError(
            error instanceof Error && error.message
              ? t("sidebar.archived.unarchiveErrorWithMessage", { message: error.message })
              : t("sidebar.archived.unarchiveError"),
          );
        }
      } finally {
        if (mountedRef.current) setRestoringTaskId(null);
      }
    },
    [onUnarchived, restoringTaskId, titleFor, copy],
  );

  return (
    <SidebarArchivedSessionsView
      sessions={sessions}
      loading={loading}
      loadingMore={loadingMore}
      loadError={loadError}
      hasMore={hasMore}
      normalizedSearch={normalizedSearch}
      workspaces={workspaces}
      restoringTaskId={restoringTaskId}
      restored={restored}
      actionError={actionError}
      titleFor={titleFor}
      onClose={onClose}
      onLoadMore={() => void load(loadedLimit + ARCHIVED_SESSION_LOAD)}
      onUnarchive={(task) => void handleUnarchive(task)}
      onOpenRestored={onOpenRestored}
    />
  );
}
