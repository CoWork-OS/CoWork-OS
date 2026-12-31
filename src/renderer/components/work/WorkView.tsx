import { sessionBranchName } from "../../../shared/message-rerun";
import { classifyRunOutcome } from "../../../shared/run-outcome";
import {
  NO_OUTCOME_DETAIL,
  describeOutcomeFollowUp,
} from "../../../shared/run-outcome-presentation";
import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ArrowRight, FileText, GitBranch, Repeat, Search } from "lucide-react";
import { createPortal } from "react-dom";
import { mayRestoreFocus } from "../../hooks/usePaneNavigation";
import {
  indexDevicesByNode,
  type AttentionDeviceRef,
  type AttentionTaskContext,
} from "../../../shared/attention";
import type { Task, TaskTimelinePageResult, Workspace } from "../../../shared/types";
import { taskAgentLabel } from "../../../shared/task-agent-label";
import { SessionHandoffExport } from "../session-handoff/SessionHandoffExport";
import { SessionHandoffReceive } from "../session-handoff/SessionHandoffReceive";
import { useAttentionSnapshot } from "../../hooks/useAttentionSnapshot";
import type { SessionTabsStore } from "../../hooks/useSessionTabs";
import { DEFER_MINUTES, type WorkQuestionPreferences } from "../../hooks/useDeferredQuestions";
import { hasHostMethod } from "../../host/browser-capabilities";
import { formatHomeSessionTime } from "../../utils/home-sessions";
import { getFileName } from "../../utils/task-outputs";
import {
  DEFAULT_WORK_FILTERS,
  buildWorkModel,
  originFactLabel,
  workFailureReason,
  workRowLabel,
  workGroupSummary,
  workReviewDetail,
  type WorkFilters,
  type WorkOriginFilter,
  type WorkRow,
  type WorkStatusFilter,
} from "../../utils/work-view";
import { WorkResultMarkdown } from "./WorkResultMarkdown";
import { NextAttentionButton } from "../sidebar/NextAttentionButton";
import { workActivity } from "./work-activity";
import { useWorkReviews } from "./useWorkReviews";
import type { OpenReview } from "../BranchReview/open-review";
import { reviewDestination, workReviewKey } from "../../utils/work-review-navigation";
import { useWorkReviewNavigation } from "./useWorkReviewNavigation";
import { usePullRequestWatches } from "../../state/pull-request-watch-store";
import { useUsageLimits } from "../../state/usage-limit-store";
import { planName } from "../../../shared/usage-limit-text";
import { hostNames, onSameHost, repositoryKey } from "../../../shared/code-host";
import { gitHubItemKey, type GitHubItem, type GitHubProject } from "../../../shared/github-work";
import type { PullRequestPage, PullRequestTarget } from "../../../shared/pull-request-review";
import { preloadableLazy } from "../../utils/preloadable-lazy";
import {
  canReviewPullRequests,
  listenForPullRequest,
  takeRequestedPullRequest,
} from "../PullRequestReview/open-pull-request";
import { useGitHubWork } from "../../state/github-work-store";
import {
  GitHubWorkFilters,
  GitHubWorkList,
  NO_GITHUB_FILTERS,
  gitHubSections,
  type GitHubFilters,
} from "./GitHubWorkList";
import "./work-view.css";

const PullRequestReviewPage = preloadableLazy(() =>
  import("../PullRequestReview/PullRequestReviewPage").then(
    (module) => module.PullRequestReviewPage,
  ),
);

/** Rows shown per project before "Show all". */
const GROUP_PREVIEW_ROWS = 8;
const MAX_OUTPUTS = 6;
const LOCAL_LABEL = navigator.userAgent.includes("Mac") ? "This Mac" : "This computer";

const STATUS_TABS: Array<{ id: WorkStatusFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "needs", label: "Needs you" },
  { id: "running", label: "Running" },
  { id: "later", label: "Later" },
];

/** How finished work ended. A menu, so the tabs stay the few that say what to do now. */
const RESULT_OPTIONS: Array<{ id: WorkStatusFilter; label: string }> = [
  { id: "done", label: "Done" },
  { id: "partial", label: "Partly done" },
  { id: "review", label: "Review" },
  { id: "cancelled", label: "Cancelled" },
  { id: "failed", label: "Failed" },
];

const ORIGIN_OPTIONS: Array<{ id: WorkOriginFilter; label: string }> = [
  { id: "any", label: "Anyone" },
  { id: "you", label: "You" },
  { id: "person", label: "Someone in a chat" },
  { id: "schedule", label: "A schedule" },
  { id: "event", label: "An event" },
  { id: "agent", label: "Another agent" },
  { id: "background", label: "Background work" },
  { id: "api", label: "The API" },
];

interface WorkViewProps {
  tabs: SessionTabsStore;
  paneStates: Map<string, WorkPaneState>;
  tasks: Task[];
  questions: WorkQuestionPreferences;
  onNextAttentionSession: () => void;
  onOpenTask: (taskId: string) => void;
  /** Writes the request for a pull request or issue in a new session of its project. */
  onStartGitHubItem: (project: GitHubProject, item: GitHubItem) => void;
  /** Reloads the app's task lists after sessions were archived here. */
  onTasksChanged: () => void | Promise<void>;
  hasMoreTasks?: boolean;
  onLoadMoreTasks?: () => void;
}

/** Only this open window keeps the selection and query. Never persist search terms. */
export interface WorkPaneState {
  filters: WorkFilters;
  selectedId: string | null;
  reviewKey?: string;
  expandedGroups: ReadonlySet<string>;
  returnTo?: { rowId: string; taskId: string; variant: boolean; historyOpen: boolean };
  /** Set while the pull requests and issues are showing instead of the sessions. */
  github?: GitHubFilters;
  /** Their sections that show all rows. */
  gitHubExpanded?: ReadonlySet<string>;
  /** The pull request that shows in place of the list. */
  pullRequest?: PullRequestTarget;
  /** Where the list was when it opened, for the way back. */
  gitHubReturn?: { scrollTop: number; row?: string };
}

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
export function WorkView({ tabs, paneStates, ...props }: WorkViewProps) {
  const { activeId, tabs: openTabs } = useSyncExternalStore(tabs.subscribe, tabs.getState);
  useEffect(() => {
    const active = new Set(openTabs.map((tab) => tab.id));
    for (const id of paneStates.keys()) if (!active.has(id)) paneStates.delete(id);
  }, [openTabs, paneStates]);
  return <WorkPane key={activeId} {...props} paneStates={paneStates} paneId={activeId} />;
}

function WorkPane({
  paneId,
  paneStates,
  tasks,
  questions,
  onNextAttentionSession,
  onOpenTask,
  onStartGitHubItem,
  onTasksChanged,
  hasMoreTasks,
  onLoadMoreTasks,
}: Omit<WorkViewProps, "tabs"> & { paneId: string }) {
  const [saved] = useState(() => paneStates.get(paneId));
  const returnTo = useRef(saved?.returnTo);
  const [filters, setFilters] = useState<WorkFilters>(saved?.filters ?? DEFAULT_WORK_FILTERS);
  const [selectedId, setSelectedId] = useState<string | null>(saved?.selectedId ?? null);
  const { watches } = usePullRequestWatches();
  const { projects: gitHubProjects, work: gitHubWork } = useGitHubWork();
  const [github, setGithub] = useState(saved?.github);
  const [gitHubExpanded, setGitHubExpanded] = useState<ReadonlySet<string>>(
    () => saved?.gitHubExpanded ?? new Set(),
  );
  const [pullRequest, setPullRequest] = useState(saved?.pullRequest);
  const gitHubReturn = useRef(saved?.gitHubReturn);
  const mainRef = useRef<HTMLElement>(null);
  /** Shows a pull request in place of the list. `row` gets the focus again on the way back. */
  const openPullRequest = useCallback((target: PullRequestTarget, row?: string) => {
    gitHubReturn.current = { scrollTop: row ? (mainRef.current?.scrollTop ?? 0) : 0, row };
    setGithub((current) => current ?? NO_GITHUB_FILTERS);
    setPullRequest(target);
  }, []);
  useLayoutEffect(() => {
    const show = () => {
      const target = takeRequestedPullRequest();
      if (target) openPullRequest(target);
    };
    show();
    return listenForPullRequest(show);
  }, [openPullRequest]);
  useEffect(() => {
    if (github && canReviewPullRequests())
      void PullRequestReviewPage.preload().catch(() => undefined);
  }, [github]);
  const wasReading = useRef(!!pullRequest);
  useLayoutEffect(() => {
    const back = wasReading.current && !pullRequest;
    wasReading.current = !!pullRequest;
    if (!back || !mainRef.current) return;
    const { scrollTop = 0, row } = gitHubReturn.current ?? {};
    mainRef.current.scrollTop = scrollTop;
    const title =
      row && mainRef.current.querySelector<HTMLElement>(`[data-row="${CSS.escape(row)}"]`);
    // The row can be gone by now, for example after a merge.
    (title || mainRef.current.querySelector<HTMLElement>(".work-view-tab.active"))?.focus({
      preventScroll: !!title,
    });
  }, [pullRequest]);
  const waiting = useMemo(
    () =>
      watches.length +
      (gitHubSections(gitHubWork?.projects ?? [], watches, NO_GITHUB_FILTERS).find(
        (section) => section.id === "for_you",
      )?.items.length ?? 0),
    [gitHubWork, watches],
  );
  const [compact, setCompact] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (!saved?.returnTo && !saved?.reviewKey && mayRestoreFocus()) searchRef.current?.focus();
  }, [saved]);
  // Keep the detail subtree mounted when its column moves below a row. Remounting
  // discards disclosure, file and modal state and unmounts the focused control.
  const [detailHost] = useState(() => {
    const host = document.createElement("div");
    host.className = "work-view-detail-host";
    return host;
  });
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const resize = new ResizeObserver(([entry]) => {
      const narrow = entry.contentRect.width < 700;
      if (narrow && detailHost.contains(document.activeElement)) {
        const row = body.querySelector<HTMLElement>(".work-view-row.selected");
        if (row?.dataset.rowId) setSelectedId(row.dataset.rowId);
      }
      setCompact(narrow);
    });
    resize.observe(body);
    return () => resize.disconnect();
  }, [detailHost]);
  useLayoutEffect(() => {
    const body = bodyRef.current;
    const target = compact ? body?.querySelector(".work-view-row.selected")?.parentElement : body;
    if (!detailHost.childElementCount || !target) {
      detailHost.remove();
      return;
    }
    if (target === detailHost.parentNode) return;
    const active = document.activeElement;
    if (detailHost.isConnected && "moveBefore" in target) {
      (
        target as HTMLElement & { moveBefore: (node: Node, before: Node | null) => void }
      ).moveBefore(detailHost, null);
    } else {
      target.appendChild(detailHost);
    }
    if (active instanceof HTMLElement && detailHost.contains(active)) {
      if (document.activeElement === document.body) active.focus({ preventScroll: true });
      active.scrollIntoView({ block: "nearest" });
    }
  });
  useLayoutEffect(() => () => detailHost.remove(), [detailHost]);
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(
    () => saved?.expandedGroups ?? new Set(),
  );
  const [archiveConfirmation, setArchiveConfirmation] = useState<string | null>(null);
  const [archivingRowId, setArchivingRowId] = useState<string | null>(null);
  const [archiveError, setArchiveError] = useState<{ rowId: string; message: string } | null>(null);
  const attention = useAttentionSnapshot(true);
  const { context, workspaces } = useWorkContext();
  const {
    reviews,
    failed: reviewError,
    retry,
    coverage,
  } = useWorkReviews(tasks, selectedId, filters.query);
  const coverageRef = useRef<HTMLDivElement>(null);
  const pageRequested = useRef(false);
  useEffect(() => {
    if (!pageRequested.current || coverage?.loading) return;
    pageRequested.current = false;
    if (document.activeElement === document.body) coverageRef.current?.focus();
  }, [coverage?.loading]);
  const now = Date.now();

  const { waits: limits } = useUsageLimits();
  const model = useMemo(
    () =>
      buildWorkModel({
        tasks,
        workspaces,
        attention: attention.items,
        deferred: questions.deferred,
        reviews,
        limits,
        context,
        filters,
      }),
    [tasks, workspaces, attention.items, questions.deferred, reviews, limits, context, filters],
  );

  const reveal = useCallback(
    ({ rowId, groupId, index }: { rowId: string; groupId: string; index: number }) => {
      setSelectedId(rowId);
      if (index >= GROUP_PREVIEW_ROWS)
        setExpandedGroups((current) =>
          current.has(groupId) ? current : new Set(current).add(groupId),
        );
    },
    [],
  );
  const {
    key: reviewKey,
    inspect,
    clear: clearReview,
  } = useWorkReviewNavigation(
    bodyRef,
    model.groups,
    reviews,
    reviewError,
    saved?.reviewKey,
    reveal,
  );
  useLayoutEffect(() => {
    paneStates.set(paneId, {
      filters,
      selectedId,
      reviewKey,
      expandedGroups,
      returnTo: returnTo.current,
      github,
      gitHubExpanded,
      pullRequest,
      gitHubReturn: gitHubReturn.current,
    });
  }, [
    filters,
    selectedId,
    reviewKey,
    expandedGroups,
    github,
    gitHubExpanded,
    pullRequest,
    paneId,
    paneStates,
  ]);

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
    visibleGroups.find(({ rows }) => rows.some((row) => row.id === selectedId)) ?? visibleGroups[0];
  const lead =
    selectedGroup?.rows.find((row) => row.id === selectedId) ??
    (compact ? undefined : selectedGroup?.rows[0]);
  const selected = lead && workReviewDetail(lead, reviewKey, context);
  const focusRow = () =>
    bodyRef.current?.querySelector<HTMLButtonElement>(".work-view-row.selected")?.focus();
  const focusDetail = () =>
    bodyRef.current?.querySelector<HTMLButtonElement>(".work-view-actions .primary")?.focus();
  useEffect(() => {
    const target = returnTo.current;
    if (!target || target.rowId !== selected?.id) return;
    if (reviewKey && !reviews.size && !reviewError) return;
    const frame = requestAnimationFrame(() => {
      returnTo.current = undefined;
      const state = paneStates.get(paneId);
      if (state) state.returnTo = undefined;
      if (!mayRestoreFocus()) return;
      const buttons = bodyRef.current?.querySelectorAll<HTMLButtonElement>(
        ".work-view-run-list button",
      );
      const variant =
        target.variant &&
        Array.from(buttons ?? []).find((button) => button.dataset.runId === target.taskId);
      if (variant) variant.focus();
      else if (target.taskId === selected.task.id) {
        const session =
          bodyRef.current?.querySelector<HTMLButtonElement>(".work-view-open-session");
        if (session) session.focus();
        else focusDetail();
      } else focusRow();
    });
    return () => cancelAnimationFrame(frame);
  }, [
    compact,
    paneId,
    paneStates,
    selected?.id,
    selected?.task.id,
    reviewKey,
    reviews.size,
    reviewError,
  ]);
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

  const setFilter = <K extends keyof WorkFilters>(key: K, value: WorkFilters[K]) => {
    clearReview();
    setFilters((current) => ({ ...current, [key]: value }));
  };

  const archiveOtherSessions = async (row: WorkRow) => {
    if (!confirmArchive || !archiveMethod || archivingRowId !== null) return;
    setArchivingRowId(row.id);
    setArchiveError(null);
    try {
      const results = await Promise.allSettled(
        row.archivableTaskIds.map(async (taskId) => archiveMethod(taskId)),
      );
      if (results.some((result) => result.status === "rejected")) {
        setArchiveError({ rowId: row.id, message: "Some sessions could not be archived." });
      }
      await onTasksChanged();
    } catch {
      setArchiveError({ rowId: row.id, message: "The session list could not be refreshed." });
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

  const detail = selected && (
    <WorkDetail
      key={`${selected.task.id}:${selected.task.runId ?? ""}`}
      row={selected}
      questions={questions}
      projectLabel={selectedGroup.group.label}
      now={now}
      confirmArchive={confirmArchive}
      archiveCount={canArchive ? selected.archivableTaskIds.length : 0}
      archivePending={archivingRowId !== null}
      archiveError={archiveError?.rowId === selected.id ? archiveError.message : null}
      initialHistoryOpen={saved?.returnTo?.rowId === selected.id && saved.returnTo.historyOpen}
      onInspect={(target) => inspect(target, true)}
      onOpenTask={(taskId, variant = false) => {
        returnTo.current = {
          rowId: selected.id,
          taskId,
          variant,
          historyOpen: Boolean(bodyRef.current?.querySelector(".work-view-history[open]")),
        };
        paneStates.set(paneId, {
          filters,
          selectedId: selected.id,
          reviewKey,
          expandedGroups,
          returnTo: returnTo.current,
          gitHubExpanded,
        });
        onOpenTask(taskId);
      }}
      onAskArchive={() => setArchiveConfirmation(archiveBatch)}
      onCancelArchive={() => setArchiveConfirmation(null)}
      onArchive={() => void archiveOtherSessions(selected)}
    />
  );

  const gitHubProjectOf = (item: Pick<GitHubItem, "owner" | "repo" | "host">) =>
    gitHubProjects.find((project) => repositoryKey(project) === repositoryKey(item));
  /** The pull request as the list has it, or as the page read it when the list doesn't. */
  const gitHubItemOf = ({ status, author, mine, headOwner }: PullRequestPage): GitHubItem => {
    const { owner, repo, number, url, title, headBranch } = status;
    const key = gitHubItemKey(status);
    const listed = (gitHubWork?.projects ?? [])
      .flatMap((project) => project.items)
      .find((item) => gitHubItemKey(item) === key);
    return (
      listed ?? {
        kind: "pull_request",
        ...onSameHost(status),
        owner,
        repo,
        number,
        url,
        title,
        author,
        updatedAt: status.fetchedAt,
        ...(mine ? { mine } : {}),
        ...(headOwner ? {} : { branch: headBranch }),
      }
    );
  };
  const sessionOn = (page: PullRequestPage) =>
    pullRequest?.taskId ?? gitHubItemOf(page).session?.taskId;
  const reader = pullRequest && canReviewPullRequests() && (
    <Suspense
      fallback={
        <p role="status" className="work-view-empty">
          Opening the pull request…
        </p>
      }
    >
      <PullRequestReviewPage
        key={pullRequest.url}
        target={pullRequest}
        scroller={mainRef}
        sessionLabel={(page) => {
          if (sessionOn(page)) return "Open session";
          const { state } = page.status;
          if (state === "merged" || state === "closed" || !gitHubProjectOf(page.status)) return "";
          return page.mine ? "Continue in a session" : "Review in a session";
        }}
        onSession={(page) => {
          const taskId = sessionOn(page);
          const project = gitHubProjectOf(page.status);
          if (taskId) onOpenTask(taskId);
          else if (project) onStartGitHubItem(project, gitHubItemOf(page));
        }}
        onBack={() => setPullRequest(undefined)}
      />
    </Suspense>
  );

  return (
    <main ref={mainRef} className="main-content calm-view work-view">
      <div className="calm-view-inner work-view-inner">
        {reader}
        <header className="calm-view-header work-view-header" hidden={!!reader}>
          <h1 className="calm-view-title">Work</h1>
          <div className="work-handoff-actions">
            <SessionHandoffReceive onOpenTask={onOpenTask} />
            <NextAttentionButton onNext={onNextAttentionSession} />
          </div>
        </header>

        <div className="work-view-toolbar" hidden={!!reader}>
          <div className="work-view-tabs" role="group" aria-label="Status">
            {STATUS_TABS.filter(
              (tab) => tab.id !== "later" || filters.status === "later" || model.counts.later > 0,
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`work-view-tab${!github && filters.status === tab.id ? " active" : ""}`}
                aria-pressed={!github && filters.status === tab.id}
                onClick={() => {
                  setGithub(undefined);
                  setFilter("status", tab.id);
                }}
              >
                {tab.label}
                <span className="work-view-tab-count">
                  {model.counts[tab.id]}
                  {tab.id === "needs" && coverage?.next ? " so far" : ""}
                </span>
              </button>
            ))}
            {(watches.length > 0 || gitHubProjects.length > 0 || github) && (
              <button
                type="button"
                className={`work-view-tab${github ? " active" : ""}`}
                aria-pressed={!!github}
                onClick={() => setGithub((current) => current ?? NO_GITHUB_FILTERS)}
              >
                {hostNames([...gitHubProjects, ...watches.map(({ pr }) => pr)])}
                {waiting > 0 && <span className="work-view-tab-count">{waiting}</span>}
              </button>
            )}
          </div>
          {github && <GitHubWorkFilters filters={github} onChange={setGithub} />}
          <div className="work-view-filters" hidden={!!github}>
            <label className="work-view-search">
              <Search size={15} aria-hidden="true" />
              <input
                ref={searchRef}
                type="search"
                placeholder="Session, branch or agent"
                aria-label="Search work"
                aria-keyshortcuts="ArrowDown"
                onKeyDown={(event) => {
                  if (event.key !== "ArrowDown") return;
                  event.preventDefault();
                  const first =
                    bodyRef.current?.querySelector<HTMLButtonElement>(".work-view-row.selected") ??
                    bodyRef.current?.querySelector<HTMLButtonElement>(".work-view-row");
                  (first ?? coverageRef.current?.querySelector("button"))?.focus();
                }}
                value={filters.query}
                onChange={(event) => setFilter("query", event.target.value)}
              />
            </label>
            <label className="work-view-select">
              <span>Result</span>
              <select
                value={
                  RESULT_OPTIONS.some((option) => option.id === filters.status)
                    ? filters.status
                    : "all"
                }
                onChange={(event) => setFilter("status", event.target.value as WorkStatusFilter)}
              >
                <option value="all">Any</option>
                {RESULT_OPTIONS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label} ({model.counts[option.id]})
                  </option>
                ))}
              </select>
            </label>
            <label className="work-view-select">
              <span>Started by</span>
              <select
                value={filters.origin}
                onChange={(event) => setFilter("origin", event.target.value as WorkOriginFilter)}
              >
                {ORIGIN_OPTIONS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="work-view-select">
              <span>Owner</span>
              <select
                value={filters.actor}
                onChange={(event) => setFilter("actor", event.target.value)}
              >
                <option value="anyone">Everyone</option>
                {model.actors.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {github && !reader && (
          <GitHubWorkList
            filters={github}
            expanded={gitHubExpanded}
            onExpand={setGitHubExpanded}
            watches={watches}
            tasks={tasks}
            onOpenTask={onOpenTask}
            onOpenPullRequest={canReviewPullRequests() ? openPullRequest : undefined}
            onStart={onStartGitHubItem}
          />
        )}

        {/* Kept mounted behind GitHub: the list measures itself and holds the detail. */}
        <div
          ref={bodyRef}
          hidden={!!github || !!reader}
          className={`work-view-body${compact ? " compact" : ""}`}
          onKeyDown={(event) => {
            if (
              event.altKey ||
              event.ctrlKey ||
              event.metaKey ||
              event.shiftKey ||
              (event.target as Element).closest('dialog,[role="dialog"]')
            )
              return;
            if (event.key !== "ArrowLeft" && event.key !== "Escape") return;
            if (!(event.target as Element).closest(".work-view-detail")) return;
            event.preventDefault();
            event.stopPropagation();
            focusRow();
          }}
        >
          <div className="work-view-list">
            {coverage && (
              <div className="work-view-coverage" ref={coverageRef} tabIndex={-1}>
                <span role="status">
                  {coverage.loading && !coverage.scanned
                    ? `Looking for decisions in ${coverage.next} of ${coverage.total} loaded branch sessions…`
                    : `Scanned ${coverage.scanned} of ${coverage.total} loaded branch sessions for decisions.`}
                </span>
                {coverage.next > 0 && !reviewError && (
                  <button
                    type="button"
                    className="work-view-more"
                    aria-disabled={coverage.loading}
                    onClick={() => {
                      if (coverage.loading) return;
                      pageRequested.current = true;
                      coverage.scanNext();
                    }}
                  >
                    {coverage.loading ? "Scanning…" : `Scan next ${coverage.next}`}
                  </button>
                )}
              </div>
            )}
            {reviewError && (
              <div role="status" className="work-view-error">
                Review updates are unavailable.
                <button type="button" className="work-view-more" onClick={retry}>
                  Try again
                </button>
              </div>
            )}
            {model.groups.length === 0 && (
              <div className="work-view-empty">
                {isFiltered ? (
                  <>
                    {coverage?.next
                      ? "No matches in the scanned work yet."
                      : "No work matches these filters."}
                    <button
                      className="work-view-more"
                      type="button"
                      onClick={() => setFilters(DEFAULT_WORK_FILTERS)}
                    >
                      Clear filters
                    </button>
                  </>
                ) : (
                  "Nothing here yet. Sessions you or your agents start show up here."
                )}
              </div>
            )}
            {visibleGroups.map(({ group, expanded, rows }) => {
              const canExpand = group.rows.length > GROUP_PREVIEW_ROWS;
              return (
                <section key={group.id} className="work-view-group" aria-label={group.label}>
                  <div className="work-view-group-header">
                    <h2>{group.label}</h2>
                    <span>{workGroupSummary(group)}</span>
                    {canExpand && (
                      <button
                        type="button"
                        className="work-view-more"
                        aria-expanded={expanded}
                        aria-label={
                          expanded
                            ? `Show fewer sessions in ${group.label}`
                            : `Show all ${group.rows.length} sessions in ${group.label}`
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
                        {expanded ? "Show fewer" : `Show all ${group.rows.length}`}
                      </button>
                    )}
                  </div>
                  <ul className="work-view-rows">
                    {rows.map((row) => (
                      <li key={row.id}>
                        <button
                          type="button"
                          className={`work-view-row${selected?.id === row.id ? " selected" : ""}`}
                          data-row-id={row.id}
                          aria-keyshortcuts="ArrowUp ArrowDown ArrowRight"
                          title="Use ↑ and ↓ to browse, → to inspect, ← to return"
                          aria-pressed={compact ? undefined : selected?.id === row.id}
                          aria-expanded={compact ? selected?.id === row.id : undefined}
                          onClick={() => {
                            clearReview();
                            setSelectedId(compact && selectedId === row.id ? null : row.id);
                          }}
                          onKeyDown={(event) => {
                            if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
                              return;
                            if (event.key === "Escape") {
                              event.preventDefault();
                              searchRef.current?.focus();
                              return;
                            }
                            if (event.key === "ArrowRight") {
                              event.preventDefault();
                              if (selectedId !== row.id) clearReview();
                              setSelectedId(row.id);
                              requestAnimationFrame(focusDetail);
                              return;
                            }
                            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                            event.preventDefault();
                            const buttons = Array.from(
                              bodyRef.current?.querySelectorAll<HTMLButtonElement>(
                                ".work-view-row",
                              ) ?? [],
                            );
                            const index = buttons.indexOf(event.currentTarget);
                            const target = buttons[index + (event.key === "ArrowDown" ? 1 : -1)];
                            if (!target && event.key === "ArrowUp") searchRef.current?.focus();
                            target?.focus();
                            if (!compact) target?.click();
                          }}
                        >
                          <span className="work-view-row-title">
                            <span title={row.title}>{row.title}</span>
                            {row.runs.length > 1 && (
                              <span className="work-view-runs">
                                <Repeat size={11} aria-hidden="true" />
                                {row.variantCount > 1
                                  ? `${row.variantCount} variants`
                                  : `${row.runs.length} runs`}
                              </span>
                            )}
                          </span>
                          <span className="work-view-row-end">
                            {workRowLabel(row) && (
                              <span className={`work-view-status status-${row.status}`}>
                                {workRowLabel(row)}
                              </span>
                            )}
                            <span className="work-view-time">
                              {formatHomeSessionTime(row.at, now)}
                            </span>
                          </span>
                          <span className="work-view-row-meta">
                            <RunIdentity task={row.task} owner={row.actor.name} />
                            {row.place.kind === "remote" && <span>{row.place.label}</span>}
                          </span>
                          {row.decision &&
                            !row.review &&
                            row.decision.kind !== "session" &&
                            row.decision.title !== row.title && (
                              <span className="work-view-preview">{row.decision.title}</span>
                            )}
                        </button>
                        {row.reviews.length > 0 && (
                          <div
                            className={`work-view-reviews${selected?.id === row.id ? " selected" : ""}`}
                          >
                            {row.reviews.map(({ task, item }) => {
                              const branch = task.worktreeBranch || task.branchLabel || row.title;
                              const key = workReviewKey(item);
                              return (
                                <button
                                  type="button"
                                  key={key}
                                  className="work-view-review-link"
                                  data-kind={item.kind}
                                  data-section={item.section}
                                  data-review-id={item.reviewId}
                                  data-review-key={key}
                                  aria-current={key === reviewKey ? "true" : undefined}
                                  aria-label={`${item.action} on ${branch}. ${item.summary}`}
                                  title={formatDateTime(item.at)}
                                  onClick={() => inspect(reviewDestination(task, item))}
                                >
                                  <span>
                                    {task.id !== row.task.id && <code>{branch} · </code>}
                                    {item.summary}
                                  </span>
                                  <span>
                                    {item.action} <ArrowRight size={13} aria-hidden="true" />
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
            {hasMoreTasks && onLoadMoreTasks && (
              <button type="button" className="work-view-more" onClick={onLoadMoreTasks}>
                Load older sessions
              </button>
            )}
          </div>

          {detail && createPortal(detail, detailHost)}
        </div>
      </div>
    </main>
  );
}

function RunIdentity({ task, owner }: { task: Task; owner?: string }) {
  const branch = sessionBranchName(task);
  const agent = taskAgentLabel(task);
  const variant = task.agentConfig?.compareVariant;
  return (
    <>
      {variant && <span>#{variant}</span>}
      {branch && (
        <span className="work-view-branch" title={branch}>
          <GitBranch size={13} aria-hidden="true" />
          <span>{branch}</span>
        </span>
      )}
      {agent && <span title={agent}>{agent}</span>}
      {owner && owner !== agent && owner !== "You" && <span>{owner}</span>}
    </>
  );
}

interface WorkDetailProps {
  row: WorkRow;
  questions: WorkQuestionPreferences;
  projectLabel: string;
  now: number;
  confirmArchive: boolean;
  archiveCount: number;
  archivePending: boolean;
  archiveError: string | null;
  initialHistoryOpen: boolean;
  onOpenTask: (taskId: string, variant?: boolean) => void;
  onInspect: (destination: OpenReview) => void;
  onAskArchive: () => void;
  onCancelArchive: () => void;
  onArchive: () => void;
}

function WorkDetail({
  row,
  questions,
  projectLabel,
  now,
  confirmArchive,
  archiveCount,
  archivePending,
  archiveError,
  onOpenTask,
  onInspect,
  initialHistoryOpen,
  onAskArchive,
  onCancelArchive,
  onArchive,
}: WorkDetailProps) {
  const task = row.task;
  const [page, setPage] = useState<TaskTimelinePageResult | null>();
  const [allFiles, setAllFiles] = useState(false);
  const [showResult, setShowResult] = useState(false);
  useEffect(() => {
    let active = true;
    if (!hasHostMethod("getTaskTimelinePage") || !window.electronAPI.getTaskTimelinePage) {
      setPage(null);
      return;
    }
    // Load only the selected run. Arrowing through the list never fetches a whole transcript.
    const timer = window.setTimeout(() => {
      void window.electronAPI
        .getTaskTimelinePage({
          taskId: task.id,
          limit: 64,
          byteLimit: 160 * 1024,
          singleEventByteLimit: 12 * 1024,
        })
        .then((result) => {
          if (active) setPage(result.taskId === task.id ? result : null);
        })
        .catch(() => {
          if (active) setPage(null);
        });
    }, 140);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [task.id, task.updatedAt, task.status]);
  const { paths, steps } = useMemo(() => workActivity(task, page?.events ?? []), [task, page]);
  const outputPaths = allFiles ? paths : paths.slice(0, MAX_OUTPUTS);
  const fileNames = new Set<string>();
  const repeatedNames = new Set<string>();
  for (const path of paths) {
    const name = getFileName(path);
    if (fileNames.has(name)) repeatedNames.add(name);
    fileNames.add(name);
  }
  const result = row.status === "running" ? "" : (task.resultSummary || "").trim();
  const outcome = classifyRunOutcome(task);
  const followUp = describeOutcomeFollowUp(task, outcome);
  const guidance =
    row.review?.summary ??
    (row.limit &&
      `The ${planName(row.limit.provider)} usage limit is reached. ${
        row.limit.next?.how === "continue"
          ? "The session goes on by itself while CoWork OS is open."
          : "Open the session to go on after the reset."
      }`) ??
    (row.decision?.kind === "session"
      ? row.decision.detail
      : row.decision?.title || (followUp === NO_OUTCOME_DETAIL ? "" : followUp));
  const reason =
    row.status === "failed" && !row.review && !row.decision ? workFailureReason(task.error) : "";
  const questionId = questions.questions.get(task.id);
  const canDefer =
    questionId && row.decision?.id === questionId && task.terminalStatus !== "awaiting_approval";
  const otherSessions = `${archiveCount} other ${archiveCount === 1 ? "session" : "sessions"}`;

  return (
    <aside className="work-view-detail" aria-label="Selected work">
      <div className="work-view-detail-head">
        <span className={`work-view-status status-${row.status}`}>{row.statusLabel}</span>
        <h2>{row.title}</h2>
        <span className="work-view-detail-project">{projectLabel}</span>
      </div>

      {reason && (
        <div className="work-view-decision">
          <span className="work-view-decision-label">What went wrong</span>
          <p>{reason}</p>
        </div>
      )}
      {guidance && guidance !== row.title && (
        <div className="work-view-decision" data-review={row.review?.kind}>
          <span className="work-view-decision-label">
            {row.review?.kind === "changed" || row.review?.kind === "ready"
              ? "Last check"
              : row.review
                ? "Review"
                : row.decision
                  ? "Next decision"
                  : "Next step"}
            {row.review?.at ? ` · ${formatDateTime(row.review.at)}` : ""}
          </span>
          <p>{guidance}</p>
        </div>
      )}
      <div className="work-view-actions">
        <button
          type="button"
          className="primary"
          onClick={() =>
            row.review ? onInspect(reviewDestination(task, row.review)) : onOpenTask(task.id)
          }
        >
          {row.nextAction}
        </button>
        {row.review && (
          <button
            type="button"
            className="work-view-open-session"
            onClick={() => onOpenTask(task.id)}
          >
            Open session
          </button>
        )}
        {canDefer && (
          <button
            type="button"
            onClick={() => questions.setDeferred(task.id, questionId, !row.deferredUntil)}
          >
            {row.deferredUntil ? "Bring back now" : `Snooze ${DEFER_MINUTES} min`}
          </button>
        )}
        {canDefer && (
          <span className="work-view-note">
            {row.deferredUntil
              ? `Question returns at ${formatDateTime(row.deferredUntil)}. A new request appears immediately.`
              : "Snoozing moves this question out of Needs you in Work and the sidebar. The session keeps waiting."}
          </span>
        )}
      </div>

      {steps.length > 0 && (
        <details className="work-view-history" open={initialHistoryOpen}>
          <summary>
            <span className="work-view-history-heading">
              {row.review ? "Earlier session activity" : "Recent activity"}
            </span>
            {!row.review && <span>{steps[0].label}</span>}
          </summary>
          <ol>
            {steps.map((step) => (
              <li key={step.id}>
                <time dateTime={new Date(step.at).toISOString()}>{formatDateTime(step.at)}</time>
                <span>{step.label}</span>
              </li>
            ))}
          </ol>
          {(page?.hasMoreHistory || Boolean(page?.summary.truncatedEventCount)) && (
            <span className="work-view-note">Open the session for the full history.</span>
          )}
        </details>
      )}
      {page === null && (
        <span className="work-view-note">
          Recent activity is unavailable. Open the session to check it.
        </span>
      )}

      <dl className="work-view-facts">
        <div>
          <dt>Owner</dt>
          <dd>{row.actor.name}</dd>
        </div>
        {taskAgentLabel(task) && (
          <div>
            <dt>Agent or model</dt>
            <dd>{taskAgentLabel(task)}</dd>
          </div>
        )}
        {task.worktreeBranch && (
          <div>
            <dt>Session branch</dt>
            <dd>{task.worktreeBranch}</dd>
          </div>
        )}
        {originFactLabel(row.origin) !== row.actor.name && (
          <div>
            <dt>Started by</dt>
            <dd>{originFactLabel(row.origin)}</dd>
          </div>
        )}
        <div>
          <dt>Runs on</dt>
          <dd>{row.place.label}</dd>
        </div>
        <div>
          <dt>Last activity</dt>
          <dd>{formatDateTime(task.updatedAt || task.createdAt)}</dd>
        </div>
      </dl>

      {result && (
        <section className={`work-view-section${showResult ? " expanded" : ""}`}>
          <h3>
            {row.review?.kind === "changed"
              ? "Earlier session result"
              : row.review
                ? "Session result"
                : "Result"}
          </h3>
          <WorkResultMarkdown className="work-view-result" text={result} />
          {(result.length > 160 || result.split("\n").length > 5) && (
            <button
              type="button"
              className="work-view-more"
              aria-expanded={showResult}
              onClick={() => setShowResult(!showResult)}
            >
              {showResult ? "Show less" : "Expand summary"}
            </button>
          )}
        </section>
      )}

      {outputPaths.length > 0 && (
        <section className="work-view-section">
          <h3>Files from this run · {paths.length}</h3>
          <ul className="work-view-outputs">
            {outputPaths.map((path) => (
              <li key={path} title={path}>
                <FileText size={14} aria-hidden="true" />
                {repeatedNames.has(getFileName(path)) ? path : getFileName(path)}
              </li>
            ))}
          </ul>
          {paths.length > MAX_OUTPUTS && (
            <button
              type="button"
              className="work-view-more"
              aria-expanded={allFiles}
              onClick={() => setAllFiles(!allFiles)}
            >
              {allFiles ? "Show fewer files" : `Show all ${paths.length} files`}
            </button>
          )}
        </section>
      )}

      {row.runs.length > 1 && (
        <section className="work-view-section">
          <h3>
            {row.variantCount > 1 ? `${row.variantCount} variants` : `${row.runs.length} runs`}
            {row.variantCount > 1 &&
              row.runs.length > row.variantCount &&
              ` · ${row.runs.length} runs`}
          </h3>
          <ul className="work-view-run-list">
            {row.runs.map((run) => (
              <li key={run.task.id}>
                <button
                  type="button"
                  data-run-id={run.task.id}
                  onClick={() => onOpenTask(run.task.id, true)}
                >
                  <span className="work-view-run-identity">
                    <RunIdentity task={run.task} />
                    <span className="work-view-run-time">{formatHomeSessionTime(run.at, now)}</span>
                  </span>
                  <span className={`work-view-status status-${run.status}`}>{run.statusLabel}</span>
                  {run.task.id === task.id && <span className="work-view-note">Shown</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {row.place.kind === "local" && (
        <SessionHandoffExport
          taskId={task.id}
          title={row.title}
          className="work-view-more work-handoff"
        />
      )}
      {archiveError && (
        <p className="work-view-error" role="alert">
          {archiveError}
        </p>
      )}
      {archiveCount > 0 && (
        <div className="work-view-actions">
          {archiveCount > 0 && !confirmArchive && (
            <button type="button" disabled={archivePending} onClick={onAskArchive}>
              Archive {otherSessions}
            </button>
          )}
          {archiveCount > 0 && confirmArchive && (
            <span className="work-view-confirm">
              <span>Keep the shown session and archive {otherSessions}?</span>
              <button
                type="button"
                className="danger"
                disabled={archivePending}
                onClick={onArchive}
              >
                {archivePending ? "Archiving…" : "Archive"}
              </button>
              <button type="button" disabled={archivePending} onClick={onCancelArchive}>
                Cancel
              </button>
            </span>
          )}
        </div>
      )}
    </aside>
  );
}
