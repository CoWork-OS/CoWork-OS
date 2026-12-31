import {
  SIDEBAR_PROJECTS_EVENT,
  SIDEBAR_WORKSPACE_SETTINGS_KEY,
} from "../utils/sidebar-shown-projects";
import { hasHostMethod, hasHostMethods } from "../host/browser-capabilities";
import { canContinueChats, requestContinueChat } from "./ContinueChat/open-continue-chat";
import { SessionWindowMenuItem } from "./SessionWindowMenuItem";
import { SnoozeMenuItems } from "./sidebar/SnoozeMenuItems";
import { useSnoozedSessions } from "../state/session-snooze-store";
import { withSnooze } from "../utils/session-snooze";
import { SessionSectionMenuItems, SidebarSectionHeader } from "./sidebar/SidebarSectionHeader";
import {
  addSidebarSection,
  assignSessionToSection,
  moveSidebarSection,
  normalizeSidebarSections,
  removeSidebarSection,
  renameSidebarSection,
  sectionOfSession,
  splitBySections,
  toggleSidebarSectionCollapsed,
  type SidebarSectionsState,
} from "../utils/sidebar-sections";
import {
  chooseBrowserHostFolderWorkspace,
  hasBrowserHostFolderPicker,
} from "../host/browser-host-folders";
import { SidebarNotices } from "./sidebar/SidebarNotices";
import { SidebarArchivedSessions } from "./sidebar/SidebarArchivedSessions";
import { groupSessionsByActivity, sidebarResultSnippet } from "./sidebar/sidebar-activity";
import {
  NEEDS_YOU_GROUP_LABEL,
  splitNeedsYouSessions,
  trackWaitingSince,
} from "./sidebar/sidebar-needs-you";
import {
  SESSION_ARCHIVED_EVENT,
  type SessionArchivedDetail,
} from "../utils/session-archive-events";
import {
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useMemo,
  useCallback,
  useDeferredValue,
  memo,
} from "react";
import { createPortal } from "react-dom";
import {
  ChevronDown,
  ChevronRight,
  EyeOff,
  AppWindow,
  Bell,
  FlaskConical,
  Archive,
  Folder,
  CodeXml,
  FolderOpen,
  GitBranch,
  HardDrive,
  History,
  Layers,
  ListChecks,
  PanelsTopLeft,
  ListTree,
  Pencil,
  Pin,
  PinOff,
  Rows3,
  Search,
  Server,
  Workflow,
  ListFilter,
  EllipsisVertical,
  Ellipsis,
  SlidersHorizontal,
  Hourglass,
  MessageSquare,
  SquarePen,
  Plus,
  Repeat2,
  Users,
  X,
} from "lucide-react";
import { describeUsageLimit } from "../../shared/usage-limit-text";
import { useUsageLimits } from "../state/usage-limit-store";
import { openInCodeEditor, useCodeEditors } from "../state/code-editor-store";
import { showInFileManagerLabel } from "../utils/file-manager-label";
import { resolveTwinIcon } from "../utils/twin-icons";
import { stripAllEmojis } from "../utils/emoji-replacer";
import { Task, Workspace, UiDensity, isTempWorkspaceId } from "../../shared/types";
import { isActiveTaskStatus, isIdleFork } from "../../shared/task-status";
import { formatCount } from "../utils/plural";
import { sessionOrderFromSidebarRows } from "../utils/session-navigation";
import { ipcErrorMessage } from "../utils/ipc-error-message";
import { promptForText } from "./TextPromptDialog";
import { titleBeforeAttachedFiles } from "../../shared/attachment-summary";
import { plainTitle, sessionTitle } from "../../shared/session-title";
import { isAutomatedTaskLike, isSpeculativeTask } from "../../shared/automated-task-detection";
import { startedFromOf } from "../../shared/child-sessions";
import { nestChildSessions } from "../utils/child-session-tree";
import { VirtualList } from "./VirtualList";
import { capitalizeSidebarSessionTitle } from "../utils/sidebar-title";
import {
  countSidebarSessionStates,
  filterSidebarSessionsByState,
  getSidebarSessionRowHeight,
  sidebarSessionIdentity,
  showsActivityBesideTitle,
  sidebarSessionNeedsYou,
  withAttentionOverlay,
  type SidebarSessionFilter,
} from "../utils/sidebar-session-state";
import { deriveSlashCommandTaskTitle } from "../utils/slash-command-title";
import { computerOfSession, hiddenComputers, THIS_COMPUTER } from "../utils/paired-sessions";
import type { PairedComputer } from "../../shared/remote-sessions";
import { BotsPane, type BotRole } from "./BotsPane";
import { useIsCalmTheme } from "../hooks/useIsCalmTheme";
import { BUILD_FOCUS_COMPOSER_EVENT } from "./calm/build-events";
import { bindMenuKeyboard, useMenuKeyboard } from "./calm/useMenuKeyboard";
import type { SidebarDestinationId, SidebarPanelTab } from "./sidebar/sidebar-destinations";
import { getProjectTints } from "./sidebar/sidebar-tints";
import { NextAttentionButton } from "./sidebar/NextAttentionButton";
import "./sidebar/sidebar-panel.css";
import { BOT_PROFILE_DELETED_EVENT, BOT_PROFILE_UPDATED_EVENT } from "./BotProfileDialog";
import type { BotConversationRosterProjection } from "../../shared/bot-lifecycle";

const SIDEBAR_ITEM_HEIGHT = 32;
const SESSION_STATE_FILTERS = [
  ["all", "All"],
  ["running", "Running"],
  ["needs-you", "Needs you"],
] as const satisfies ReadonlyArray<readonly [SidebarSessionFilter, string]>;
const SESSION_STATE_FILTER_LABELS: Record<SidebarSessionFilter, string> = Object.fromEntries(
  SESSION_STATE_FILTERS,
) as Record<SidebarSessionFilter, string>;
const SIDEBAR_DATE_HEADER_HEIGHT = 40;
// How long "Session archived · Undo" stays after archiving from the sidebar.
const ARCHIVE_UNDO_MS = 8000;
const SIDEBAR_FOCUSED_ITEM_HEIGHT = 32;
const SIDEBAR_FOCUSED_DATE_HEADER_HEIGHT = 40;
// Must match the .sidebar-navigation-section-header height in CSS: rows are absolutely
// positioned by these slot heights, so a taller header overlaps the row below it.
const SIDEBAR_SECTION_HEADER_HEIGHT = 40;
const SIDEBAR_WORKSPACE_EMPTY_HEIGHT = 32;
const SIDEBAR_WORKSPACE_HEADER_HEIGHT = 32;
const SIDEBAR_WORKSPACE_SESSION_ACTION_HEIGHT = 28;
const SIDEBAR_WORKSPACE_SESSION_PREVIEW_COUNT = 6;
const SIDEBAR_LOAD_MORE_HEIGHT = 32;
const SIDEBAR_WORK_LINK_HEIGHT = 44;
/** In Calm, sessions outside a project shown before "All work" hands over to Work. */
const CALM_RECENT_SESSION_LIMIT = 5;
/** The same with no project in the sidebar, where a short list would leave most of it empty. */
const CALM_RECENT_SESSION_LIMIT_WITHOUT_PROJECTS = 8;
const SIDEBAR_VIRTUALIZATION_MIN_ROWS = 30;
const SIDEBAR_LOAD_MORE_THRESHOLD_PX = 320;

type AgentRoleInfo = BotRole;

function getBotProjectionSignature(
  projections?: Readonly<Record<string, BotConversationRosterProjection>>,
): string {
  return Object.entries(projections || {})
    .sort(([left], [right]) => left.localeCompare(right))
    .map(
      ([roleId, projection]) =>
        `${roleId}:${projection.state}:${projection.activityLabel}:${projection.lastActivityAt}`,
    )
    .join("|");
}

interface SidebarProps {
  workspace: Workspace | null;
  tasks: Task[];
  /** Their sessions are in `tasks`, each with its computer's name. */
  pairedComputers?: readonly PairedComputer[];
  botTasks?: Task[];
  selectedTaskId: string | null;
  /**
   * Mark the selected session in the list. Off while another destination is in
   * view, where the session stays selected behind it but isn't what's shown.
   */
  highlightSelection?: boolean;
  selectedBotConversationProjection?: BotConversationRosterProjection | null;
  botConversationProjections?: Readonly<Record<string, BotConversationRosterProjection>>;
  /** Which list the panel shows. Owned by the app shell so the rail can switch it. */
  activeTab?: SidebarPanelTab;
  /** Rendered next to search in the panel header (the notifications bell). */
  headerAccessory?: React.ReactNode;
  /** The rail destination in view; drives Calm's Home / Build / Agents switch. */
  activeDestinationId?: SidebarDestinationId | null;
  pinnedPersonalApps?: readonly { id: string; name: string }[];
  onOpenPersonalApp?: (id: string) => void;
  onNavigate?: (id: SidebarDestinationId) => void;
  isLoadingSessions?: boolean;
  isLoadingMoreTasks?: boolean;
  completionAttentionTaskIds?: string[];
  /**
   * Sessions the shared needs-you queue says wait on you, by task id, with the reason.
   * Keeps the row labels, the Needs you filter and its count in line with Today and the bell.
   */
  attentionWaiting?: ReadonlyMap<string, string>;
  deferredQuestions?: ReadonlyMap<string, number>;
  onNextAttentionSession?: () => void;
  onSelectTask: (id: string | null) => void;
  /** Opens a session in a tab of its own: the row menu, Cmd/Ctrl-click and middle-click. */
  onOpenTaskInNewTab?: (id: string, options?: { activate?: boolean }) => void;
  onOpenAgents?: () => void;
  onOpenBot?: (bot: BotRole) => void | Promise<void>;
  onReopenBot?: (task: Task) => void | Promise<void>;
  onBotUpdated?: (bot: BotRole) => void | Promise<void>;
  onBotDeleted?: (botId: string) => void | Promise<void>;
  onNewSession?: () => void;
  onNewProjectSession?: (workspace: Workspace) => void;
  onOpenBotMemory?: (workspaceId: string, botName: string, botId?: string) => void;
  isDevicesActive?: boolean;

  onTasksChanged: () => void;
  onLoadMoreTasks?: () => void;
  /** Reports the sessions in the list, top to bottom, for keyboard navigation. */
  onSessionOrderChange?: (taskIds: readonly string[]) => void;
  /** Reports the folders shown as project groups so their sessions get loaded. */
  onProjectWorkspaceIdsChange?: (workspaceIds: string[]) => void;
  /** Opens the folder's project plan; the folder menu offers "Plan work" only when given. */
  onOpenWorkspaceStudio?: (workspace: Workspace) => void;
  onOpenWorkspacePlan?: (workspace: Workspace) => void;
  hasMoreTasks?: boolean;
  uiDensity?: UiDensity;
}

/** Visual session mode derived from task metadata */
export type SessionMode =
  | "standard"
  | "autonomous"
  | "collab"
  | "multitask"
  | "scheduled"
  | "think"
  | "video";

const SESSION_MODE_META: Record<SessionMode, { label: string; shortLabel: string; color: string }> =
  {
    standard: { label: "Standard", shortLabel: "STD", color: "standard" },
    autonomous: { label: "Autonomous", shortLabel: "AUTO", color: "autonomous" },
    collab: { label: "Collaborative", shortLabel: "COLLAB", color: "collab" },
    multitask: { label: "Multitask", shortLabel: "MULTI", color: "collab" },
    scheduled: { label: "Scheduled", shortLabel: "SCHED", color: "scheduled" },
    think: { label: "Think", shortLabel: "THINK", color: "think" },
    video: { label: "Video", shortLabel: "VID", color: "video" },
  };

/** Derive the primary session mode from task metadata */
export function getSessionMode(task: Task): SessionMode {
  if (task.agentConfig?.videoGenerationMode || task.agentConfig?.taskDomain === "media")
    return "video";
  if (task.agentConfig?.multitaskMode) return "multitask";
  if (task.agentConfig?.collaborativeMode) return "collab";
  if (task.agentConfig?.autonomousMode) return "autonomous";
  if (task.agentConfig?.conversationMode === "think") return "think";
  if (task.source === "cron" || task.title?.startsWith("Scheduled:")) return "scheduled";
  return "standard";
}

/** Returns true for sessions that were created automatically (not by the user
 *  directly). These are grouped into a collapsible "Automated" folder at the
 *  bottom of the sidebar so they don't push user sessions off screen. */
export function isAutomatedSession(task: Task): boolean {
  return isSpeculativeTask(task) || isAutomatedTaskLike(task);
}

const HIDDEN_FOCUSED_STATUSES: ReadonlySet<Task["status"]> = new Set(["failed", "cancelled"]);
const ACTIVE_SESSION_STATUSES: ReadonlySet<Task["status"]> = new Set([
  "executing",
  "planning",
  "interrupted",
]);
const AWAITING_SESSION_STATUSES: ReadonlySet<Task["status"]> = new Set(["paused", "blocked"]);
const ARCHIVE_RUNNING_HINT = "Stop this session or let it finish before archiving it.";

export function isActiveSessionStatus(status: Task["status"]): boolean {
  return ACTIVE_SESSION_STATUSES.has(status);
}

export function isAwaitingSessionStatus(status: Task["status"]): boolean {
  return AWAITING_SESSION_STATUSES.has(status);
}

export function shouldShowTaskInSidebarSessions(task: Task): boolean {
  if (task.source === "managed_agent_panel") return false;
  if (task.agentConfig?.botConversation === true) return false;
  // A project run's record only lists the run; its tasks are the sessions, and the run is
  // followed on the project's page.
  if (task.agentConfig?.workspaceProjectRun) return false;
  return !task.targetNodeId || Boolean(task.pairedComputer);
}

export function isUserCreatedBotRole(
  role: Pick<BotRole, "isActive" | "isSystem" | "roleKind" | "sourceTemplateId">,
): boolean {
  return (
    role.isActive !== false &&
    role.isSystem !== true &&
    role.roleKind !== "system" &&
    role.roleKind !== "persona_template" &&
    !role.sourceTemplateId
  );
}

export function compareTasksByPinAndRecency(a: Task, b: Task): number {
  const pinnedDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
  if (pinnedDiff !== 0) return pinnedDiff;
  const recencyDiff = (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt);
  if (recencyDiff !== 0) return recencyDiff;
  return b.createdAt - a.createdAt;
}

export function getSidebarDateGroup(
  task: Pick<Task, "createdAt" | "pinned">,
  now = new Date(),
): string {
  if (task.pinned) return "Pinned";

  const date = new Date(task.createdAt);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today.getTime() - 86400000);
  if (date >= today) return "Today";
  if (date >= yesterday) return "Yesterday";
  return "Earlier";
}

const SIDEBAR_DAY_MS = 86_400_000;

/** Day bucket for a Recents session, from the timestamp the list sorts by. */
export function getSidebarRecencyBucket(
  task: Pick<Task, "createdAt" | "updatedAt">,
  now = new Date(),
): string {
  const timestamp = task.updatedAt || task.createdAt;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (timestamp >= today) return "Today";
  if (timestamp >= today - SIDEBAR_DAY_MS) return "Yesterday";
  if (timestamp >= today - 6 * SIDEBAR_DAY_MS) return "Previous 7 days";
  return "Earlier";
}

function areStringSetsEqual(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left.size !== right.size) return false;
  for (const value of left) {
    if (!right.has(value)) return false;
  }
  return true;
}

export function shouldShowRootTaskInSidebar(
  task: Task,
  uiDensity: UiDensity,
  showFailedSessions: boolean,
  hasPinnedDescendant = false,
): boolean {
  if (uiDensity !== "focused") return true;
  if (showFailedSessions) return true;
  if (task.pinned) return true;
  if (hasPinnedDescendant) return true;
  return !HIDDEN_FOCUSED_STATUSES.has(task.status);
}

export function countHiddenFailedSessions(tasks: Task[], uiDensity: UiDensity): number {
  const cache = new Map<string, Task[]>();
  for (const task of tasks) {
    if (task.parentTaskId) {
      const siblings = cache.get(task.parentTaskId) || [];
      siblings.push(task);
      cache.set(task.parentTaskId, siblings);
    }
  }

  const hasPinnedDescendant = (taskId: string): boolean => {
    const stack = [...(cache.get(taskId) || [])];
    const seen = new Set<string>();

    while (stack.length > 0) {
      const task = stack.pop();
      if (!task || seen.has(task.id)) continue;
      seen.add(task.id);

      if (task.pinned) return true;

      const children = cache.get(task.id) || [];
      for (const child of children) {
        if (!seen.has(child.id)) {
          stack.push(child);
        }
      }
    }

    return false;
  };

  if (uiDensity !== "focused") return 0;
  return tasks.filter(
    (task) =>
      shouldShowTaskInSidebarSessions(task) &&
      !task.parentTaskId &&
      !task.pinned &&
      !hasPinnedDescendant(task.id) &&
      HIDDEN_FOCUSED_STATUSES.has(task.status),
  ).length;
}

// Tree node structure for hierarchical display
export interface TaskTreeNode {
  task: Task;
  children: TaskTreeNode[];
  synthetic?: boolean;
  displayTitle?: string;
}

function taskTreeContains(nodes: readonly TaskTreeNode[], taskId: string): boolean {
  return nodes.some((node) => node.task.id === taskId || taskTreeContains(node.children, taskId));
}

const GENERIC_SESSION_TITLES = new Set([
  "...",
  "new session",
  "new task",
  "run",
  "run...",
  "untitled",
  "untitled session",
  "untitled task",
]);

/** Titles cut by earlier versions end in "...". The "…" of a title that ends on a word stays. */
function stripCutMark(value: string): string {
  return value.replace(/(?:\s*\.{3})+\s*$|^…$/, "").trim();
}

function normalizeSidebarTitleCandidate(value?: string | null): string {
  if (typeof value !== "string") return "";
  // Before the line breaks go: the attachment block is found by its header line.
  const trimmed = titleBeforeAttachedFiles(value);
  if (!trimmed) return "";
  const userRequestMatch = trimmed.match(/(?:^|\n)User request:\s*([\s\S]+)/i);
  // Generated titles can end partway through a Markdown link destination.
  const label = stripCutMark(plainTitle(userRequestMatch?.[1] || trimmed));
  return stripCutMark(deriveSlashCommandTaskTitle(label) || label);
}

function isGenericSidebarTitle(value: string): boolean {
  return GENERIC_SESSION_TITLES.has(normalizeSidebarSessionSearch(value));
}

export function getSidebarSessionTitle(node: Pick<TaskTreeNode, "displayTitle" | "task">): string {
  const primaryCandidates = [node.displayTitle, sessionTitle(node.task)];
  for (const candidate of primaryCandidates) {
    const normalized = normalizeSidebarTitleCandidate(candidate);
    if (normalized && !isGenericSidebarTitle(normalized))
      return capitalizeSidebarSessionTitle(normalized);
  }

  const fallbackCandidates = [
    node.task.sidebarPromptPreview,
    node.task.userPrompt,
    node.task.rawPrompt,
    node.task.prompt,
    node.task.semanticSummary,
    node.task.resultSummary,
    node.task.bestKnownOutcome?.resultSummary,
    node.task.branchLabel,
    ...primaryCandidates,
  ];
  for (const candidate of fallbackCandidates) {
    const normalized = normalizeSidebarTitleCandidate(candidate);
    if (normalized) return capitalizeSidebarSessionTitle(normalized);
  }

  // Only an attachment block, with no words of the person's own.
  return node.task.title?.trim() ? "Attached files" : "Untitled session";
}

type TextMeasurer = (value: string) => number;

export function truncateSidebarTitleToFit(
  value: string,
  maxWidth: number,
  measureText: TextMeasurer,
): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized) return "";
  if (maxWidth <= 0) return normalized;
  if (measureText(normalized) <= maxWidth) return normalized;

  let low = 0;
  let high = normalized.length;
  let best = "";

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const prefix = normalized.slice(0, mid).trimEnd();
    if (measureText(prefix) <= maxWidth) {
      best = prefix;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return best;
}

let sidebarTitleMeasureCanvas: HTMLCanvasElement | null = null;

function getSidebarTitleMeasureContext(): CanvasRenderingContext2D | null {
  if (typeof document === "undefined") return null;
  sidebarTitleMeasureCanvas ||= document.createElement("canvas");
  return sidebarTitleMeasureCanvas.getContext("2d");
}

function getElementFont(element: HTMLElement): string {
  const style = window.getComputedStyle(element);
  if (style.font) return style.font;
  return [
    style.fontStyle,
    style.fontVariant,
    style.fontWeight,
    style.fontSize,
    style.fontFamily,
  ].join(" ");
}

function SidebarWordBoundaryTitle({
  text,
  className,
  title,
}: {
  text: string;
  className: string;
  title: string;
}) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const normalizedText = text.replace(/\s+/g, " ").trim();
  const [displayText, setDisplayText] = useState(normalizedText);
  const [isTruncated, setIsTruncated] = useState(false);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || typeof window === "undefined") {
      setDisplayText(normalizedText);
      setIsTruncated(false);
      return;
    }

    const update = () => {
      const width = Math.floor(element.getBoundingClientRect().width);
      if (width <= 0) return;

      const context = getSidebarTitleMeasureContext();
      if (!context) {
        setDisplayText(normalizedText);
        setIsTruncated(false);
        return;
      }

      context.font = getElementFont(element);
      const next = truncateSidebarTitleToFit(
        text,
        width,
        (candidate) => context.measureText(candidate).width,
      );
      setDisplayText((current) => (current === next ? current : next));
      setIsTruncated(next !== normalizedText);
    };

    update();

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", update);
      return () => window.removeEventListener("resize", update);
    }

    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [text, normalizedText]);

  return (
    <span
      ref={ref}
      className={`${className}${isTruncated ? " cli-task-title--faded" : ""}`}
      title={title}
    >
      {displayText}
    </span>
  );
}

export function normalizeSidebarSessionSearch(value: string): string {
  return stripAllEmojis(value).toLocaleLowerCase();
}

function getTaskTreeNodeSearchText(node: TaskTreeNode): string {
  return normalizeSidebarSessionSearch(
    [
      getSidebarSessionTitle(node),
      node.displayTitle,
      node.task.title,
      node.task.sidebarPromptPreview,
      node.task.userPrompt,
      node.task.rawPrompt,
      node.task.prompt,
      node.task.semanticSummary,
      node.task.resultSummary,
      node.task.branchLabel,
      sidebarSessionIdentity(node.task),
      node.task.id,
    ]
      .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
      .join(" "),
  );
}

function filterTaskTreeBySearchInternal(
  nodes: TaskTreeNode[],
  normalizedQuery: string,
  searchText: WeakMap<TaskTreeNode, string>,
): TaskTreeNode[] {
  return nodes.flatMap((node) => {
    let text = searchText.get(node);
    if (text === undefined) {
      text = getTaskTreeNodeSearchText(node);
      searchText.set(node, text);
    }
    if (text.includes(normalizedQuery)) {
      return [node];
    }

    const filteredChildren = filterTaskTreeBySearchInternal(
      node.children,
      normalizedQuery,
      searchText,
    );

    if (filteredChildren.length === 0) {
      return [];
    }

    return [{ ...node, children: filteredChildren }];
  });
}

/** One lazy search index per immutable tree. Rebuilding the tree drops old
 * previews, titles, and summaries, including those for an unchanged task ID. */
export function createTaskTreeSearch(nodes: TaskTreeNode[]) {
  const searchText = new WeakMap<TaskTreeNode, string>();
  return (query: string): TaskTreeNode[] => {
    const normalizedQuery = normalizeSidebarSessionSearch(query);
    if (!normalizedQuery) return nodes;
    return filterTaskTreeBySearchInternal(nodes, normalizedQuery, searchText);
  };
}

export function filterTaskTreeBySearch(nodes: TaskTreeNode[], query: string): TaskTreeNode[] {
  return createTaskTreeSearch(nodes)(query);
}

export interface SidebarVisibleRow {
  node: TaskTreeNode;
  depth: number;
  isLast: boolean;
  rootIndex: number;
}

export type SidebarVirtualRow =
  | {
      kind: "date-header";
      id: string;
      label: string;
      expanded?: boolean;
      count?: number;
    }
  | {
      kind: "section-header";
      id: string;
      label: string;
      action?: "add-workspace";
      /** A section the person made: its id and whether it's open. */
      userSectionId?: string;
      /** Sessions in the section, shown beside the label (their sections, and "Needs you"). */
      count?: number;
      expanded?: boolean;
    }
  | {
      kind: "workspace-empty";
      id: string;
    }
  | {
      kind: "workspace-session-action";
      id: string;
      workspaceId: string;
      expanded: boolean;
      remainingCount: number;
    }
  | {
      kind: "workspace-header";
      id: string;
      workspaceId: string;
      label: string;
      path?: string;
      pinned: boolean;
      recent: boolean;
      current: boolean;
      expanded: boolean;
    }
  | {
      kind: "task";
      row: SidebarVisibleRow;
      section?: "user" | "automated";
    }
  | {
      kind: "load-more";
      id: string;
      loading: boolean;
    }
  | {
      /** Calm: opens Work, which lists every session the short Recent list leaves out. */
      kind: "work-link";
      id: string;
      /** Sessions past the short Recent list: older recents and automated sessions. */
      hidden: number;
      /** Whether one of those waits on the user. */
      needsYou: boolean;
      /** Work is open. */
      active: boolean;
      /** Those sessions are listed under the link. */
      expanded: boolean;
    };

function TaskTitleSelect({
  synthetic,
  current,
  children,
}: {
  synthetic: boolean;
  current: boolean;
  children: React.ReactNode;
}) {
  if (synthetic) return <>{children}</>;
  return (
    <button
      type="button"
      className="cli-task-select-btn"
      aria-current={current ? "true" : undefined}
    >
      {children}
    </button>
  );
}

export function getSidebarProjectSessionPreview<T>(
  items: readonly T[],
  showAll: boolean,
): { visibleItems: T[]; hasMore: boolean; remainingCount: number } {
  const visibleItems = showAll
    ? [...items]
    : items.slice(0, SIDEBAR_WORKSPACE_SESSION_PREVIEW_COUNT);
  const remainingCount = Math.max(0, items.length - visibleItems.length);
  return {
    visibleItems,
    hasMore: remainingCount > 0,
    remainingCount,
  };
}

export function flattenVisibleTaskRows(
  nodes: TaskTreeNode[],
  collapsedTaskIds: ReadonlySet<string>,
): SidebarVisibleRow[] {
  const rows: SidebarVisibleRow[] = [];

  const visit = (siblings: TaskTreeNode[], depth: number, rootIndex: number) => {
    siblings.forEach((node, siblingIndex) => {
      const resolvedRootIndex = depth === 0 ? siblingIndex : rootIndex;
      rows.push({
        node,
        depth,
        isLast: siblingIndex === siblings.length - 1,
        rootIndex: resolvedRootIndex,
      });

      if (node.children.length > 0 && !collapsedTaskIds.has(node.task.id)) {
        visit(node.children, depth + 1, resolvedRootIndex);
      }
    });
  };

  visit(nodes, 0, 0);
  return rows;
}

export function buildSidebarVirtualRows(
  taskRows: SidebarVisibleRow[],
  options: { showDateHeaders: boolean; now?: Date },
): SidebarVirtualRow[] {
  if (!options.showDateHeaders) {
    return taskRows.map((row) => ({ kind: "task", row, section: "user" }));
  }

  const rows: SidebarVirtualRow[] = [];
  const now = options.now ?? new Date();
  let previousRootGroup = "";

  taskRows.forEach((row, index) => {
    if (row.depth === 0) {
      const group = getSidebarDateGroup(row.node.task, now);
      if (group !== previousRootGroup) {
        rows.push({
          kind: "date-header",
          id: `date:${group}:${row.node.task.id}:${index}`,
          label: group,
        });
        previousRootGroup = group;
      }
    }
    rows.push({ kind: "task", row, section: "user" });
  });

  return rows;
}

function compareTaskTreeNodes(a: TaskTreeNode, b: TaskTreeNode): number {
  return compareTasksByPinAndRecency(a.task, b.task);
}

function getSidebarTaskListSignature(tasks: Task[]): string {
  if (tasks.length === 0) return "";
  const parts: string[] = [];
  for (let i = 0; i < tasks.length; i++) {
    const t = tasks[i];
    parts.push(
      `${t.id}:${t.status}:${t.terminalStatus ?? ""}:${t.awaitingUserInputReasonCode ?? ""}:${t.stopReasons?.join(";") ?? ""}:${t.updatedAt ?? 0}:${t.assignedAgentRoleId ?? ""}:${t.agentConfig?.botConversation ? "bot" : ""}:${t.title}:${sidebarSessionIdentity(t)}`,
    );
  }
  return `${tasks.length}|${parts.join(",")}`;
}

export interface SidebarWorkspaceSettings {
  visibleWorkspaceIds: string[];
  pinnedWorkspaceIds: string[];
  expandedWorkspaceIds: string[];
  collapsedWorkspaceIds: string[];
  collapsedRecentGroups?: string[];
  /** List sessions by what needs you and by day, across projects, with result lines. */
  groupByActivity?: boolean;
  labels: Record<string, string>;
  /** The person's own sections, the session each holds, and which are folded. */
  sections?: SidebarSectionsState["sections"];
  taskSections?: SidebarSectionsState["taskSections"];
  collapsedSectionIds?: string[];
  /** Computers whose sessions the list leaves out. */
  hiddenComputerIds?: string[];
}

const EMPTY_SIDEBAR_WORKSPACE_SETTINGS: SidebarWorkspaceSettings = {
  visibleWorkspaceIds: [],
  pinnedWorkspaceIds: [],
  expandedWorkspaceIds: [],
  collapsedWorkspaceIds: [],
  collapsedRecentGroups: [],
  labels: {},
};

export function readSidebarWorkspaceSettings(): SidebarWorkspaceSettings {
  if (typeof window === "undefined" || !window.localStorage) {
    return EMPTY_SIDEBAR_WORKSPACE_SETTINGS;
  }

  try {
    const raw = window.localStorage.getItem(SIDEBAR_WORKSPACE_SETTINGS_KEY);
    if (!raw) return EMPTY_SIDEBAR_WORKSPACE_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<SidebarWorkspaceSettings>;
    const pinnedWorkspaceIds = Array.isArray(parsed.pinnedWorkspaceIds)
      ? parsed.pinnedWorkspaceIds.filter((value): value is string => typeof value === "string")
      : [];
    return {
      // Older versions only persisted hidden projects, so there was no safe
      // way to know which projects the user explicitly wanted in the sidebar.
      // Start those users with an empty project section and preserve any
      // projects they had explicitly pinned.
      visibleWorkspaceIds: Array.isArray(parsed.visibleWorkspaceIds)
        ? parsed.visibleWorkspaceIds.filter((value): value is string => typeof value === "string")
        : pinnedWorkspaceIds,
      pinnedWorkspaceIds,
      expandedWorkspaceIds: Array.isArray(parsed.expandedWorkspaceIds)
        ? parsed.expandedWorkspaceIds.filter((value): value is string => typeof value === "string")
        : [],
      collapsedWorkspaceIds: Array.isArray(parsed.collapsedWorkspaceIds)
        ? parsed.collapsedWorkspaceIds.filter((value): value is string => typeof value === "string")
        : [],
      collapsedRecentGroups: Array.isArray(parsed.collapsedRecentGroups)
        ? parsed.collapsedRecentGroups.filter((value): value is string => typeof value === "string")
        : [],
      groupByActivity: parsed.groupByActivity === true,
      hiddenComputerIds: Array.isArray(parsed.hiddenComputerIds)
        ? parsed.hiddenComputerIds.filter((value): value is string => typeof value === "string")
        : [],
      ...normalizeSidebarSections(parsed),
      labels:
        parsed.labels && typeof parsed.labels === "object"
          ? Object.fromEntries(
              Object.entries(parsed.labels).filter(
                ([key, value]) => typeof key === "string" && typeof value === "string",
              ),
            )
          : {},
    };
  } catch {
    return EMPTY_SIDEBAR_WORKSPACE_SETTINGS;
  }
}

export function getSidebarWorkspaceSelection(
  settings: Pick<SidebarWorkspaceSettings, "visibleWorkspaceIds" | "pinnedWorkspaceIds">,
): Set<string> {
  return new Set([...settings.visibleWorkspaceIds, ...settings.pinnedWorkspaceIds]);
}

function writeSidebarWorkspaceSettings(settings: SidebarWorkspaceSettings): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    window.localStorage.setItem(SIDEBAR_WORKSPACE_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Sidebar organization is a convenience preference. Keep the in-memory
    // state working if storage is unavailable or has been disabled.
  }
}

interface SidebarWorkspaceGroup {
  workspace?: Workspace;
  workspaceId: string;
  label: string;
  path?: string;
  nodes: TaskTreeNode[];
  pinned: boolean;
  recent: boolean;
  current: boolean;
}

/**
 * Workspaces created for short-lived sessions can be persisted in the
 * database without carrying the temp-workspace flag. Keep those folders out
 * of the durable Projects section as well.
 */
export function isSidebarRecentWorkspace(workspace: Workspace): boolean {
  if (workspace.isTemp || isTempWorkspaceId(workspace.id)) return true;

  const normalizedPath = workspace.path.replaceAll("\\", "/").replace(/\/+$/, "");
  return /(?:^|\/)tmp(?:\/|$)|(?:^|\/)temp(?:\/|$)|(?:^|\/)temporary(?:\/|$)|(?:^|\/)cowork-os-temp(?:\/|$)/i.test(
    normalizedPath,
  );
}

const sidebarWorkspaceCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

export function compareSidebarWorkspaceGroups(
  left: SidebarWorkspaceGroup,
  right: SidebarWorkspaceGroup,
): number {
  if (left.current !== right.current) return left.current ? -1 : 1;

  const labelComparison = sidebarWorkspaceCollator.compare(left.label, right.label);
  if (labelComparison !== 0) return labelComparison;

  const pathComparison = sidebarWorkspaceCollator.compare(left.path || "", right.path || "");
  if (pathComparison !== 0) return pathComparison;

  return sidebarWorkspaceCollator.compare(left.workspaceId, right.workspaceId);
}

export function areSidebarPropsEqual(prev: SidebarProps, next: SidebarProps): boolean {
  return (
    prev.workspace?.id === next.workspace?.id &&
    prev.selectedTaskId === next.selectedTaskId &&
    prev.highlightSelection === next.highlightSelection &&
    prev.selectedBotConversationProjection?.state ===
      next.selectedBotConversationProjection?.state &&
    prev.selectedBotConversationProjection?.activityLabel ===
      next.selectedBotConversationProjection?.activityLabel &&
    prev.selectedBotConversationProjection?.lastActivityAt ===
      next.selectedBotConversationProjection?.lastActivityAt &&
    (prev.botConversationProjections === next.botConversationProjections ||
      getBotProjectionSignature(prev.botConversationProjections) ===
        getBotProjectionSignature(next.botConversationProjections)) &&
    prev.activeTab === next.activeTab &&
    prev.headerAccessory === next.headerAccessory &&
    prev.activeDestinationId === next.activeDestinationId &&
    prev.onNavigate === next.onNavigate &&
    prev.pinnedPersonalApps === next.pinnedPersonalApps &&
    prev.onOpenPersonalApp === next.onOpenPersonalApp &&
    prev.isDevicesActive === next.isDevicesActive &&
    prev.isLoadingSessions === next.isLoadingSessions &&
    prev.isLoadingMoreTasks === next.isLoadingMoreTasks &&
    prev.hasMoreTasks === next.hasMoreTasks &&
    prev.uiDensity === next.uiDensity &&
    prev.pairedComputers === next.pairedComputers &&
    (prev.tasks === next.tasks ||
      getSidebarTaskListSignature(prev.tasks) === getSidebarTaskListSignature(next.tasks)) &&
    (prev.botTasks === next.botTasks ||
      getSidebarTaskListSignature(prev.botTasks || []) ===
        getSidebarTaskListSignature(next.botTasks || [])) &&
    (prev.completionAttentionTaskIds === next.completionAttentionTaskIds ||
      (prev.completionAttentionTaskIds || []).join(",") ===
        (next.completionAttentionTaskIds || []).join(",")) &&
    prev.onSelectTask === next.onSelectTask &&
    prev.onOpenTaskInNewTab === next.onOpenTaskInNewTab &&
    prev.onOpenBot === next.onOpenBot &&
    prev.onReopenBot === next.onReopenBot &&
    prev.onBotUpdated === next.onBotUpdated &&
    prev.onBotDeleted === next.onBotDeleted &&
    prev.onTasksChanged === next.onTasksChanged &&
    prev.onNewProjectSession === next.onNewProjectSession &&
    prev.onProjectWorkspaceIdsChange === next.onProjectWorkspaceIdsChange &&
    prev.onOpenWorkspaceStudio === next.onOpenWorkspaceStudio &&
    prev.onOpenWorkspacePlan === next.onOpenWorkspacePlan &&
    prev.onSessionOrderChange === next.onSessionOrderChange &&
    prev.onOpenBotMemory === next.onOpenBotMemory &&
    prev.deferredQuestions === next.deferredQuestions &&
    prev.onNextAttentionSession === next.onNextAttentionSession &&
    prev.attentionWaiting === next.attentionWaiting
  );
}

const NO_COMPUTERS: readonly PairedComputer[] = [];

function SidebarComponent({
  workspace,
  tasks,
  pairedComputers = NO_COMPUTERS,
  botTasks: botTasksOverride,
  selectedTaskId,
  highlightSelection = true,
  selectedBotConversationProjection,
  botConversationProjections,
  activeTab = "sessions",
  headerAccessory,
  pinnedPersonalApps,
  onOpenPersonalApp,
  activeDestinationId = null,
  onNavigate,
  isLoadingSessions = false,
  completionAttentionTaskIds = [],
  attentionWaiting,
  deferredQuestions,
  onNextAttentionSession,
  onSelectTask,
  onOpenTaskInNewTab,
  onOpenAgents,
  onOpenBot,
  onReopenBot,
  onNewSession,
  onNewProjectSession,
  onOpenBotMemory,
  isDevicesActive = false,
  isLoadingMoreTasks = false,

  onTasksChanged,
  onLoadMoreTasks,
  onProjectWorkspaceIdsChange,
  onOpenWorkspacePlan,
  onOpenWorkspaceStudio,
  onSessionOrderChange,
  hasMoreTasks = false,
  uiDensity = "focused",
  onBotUpdated,
  onBotDeleted,
}: SidebarProps) {
  const isBrowserHost = typeof window !== "undefined" && window.coworkBrowserHost === true;
  const [browserNotice, setBrowserNotice] = useState<string | null>(null);
  const [newWorkspaceName, setNewWorkspaceName] = useState<string | null>(null);
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);
  const browserAction = (methods: string[], action: (() => void) | undefined, label: string) =>
    hasHostMethods(...methods) && action
      ? action
      : () =>
          setBrowserNotice(`${label} requires a host service that is unavailable in this session.`);
  const isCalm = useIsCalmTheme();
  const [menuOpenTaskId, setMenuOpenTaskId] = useState<string | null>(null);
  const [taskMenuPosition, setTaskMenuPosition] = useState({ top: 0, left: 0 });
  const [renameTaskId, setRenameTaskId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [collapsedTasks, setCollapsedTasks] = useState<Set<string>>(new Set());
  const [agentRoles, setAgentRoles] = useState<Map<string, AgentRoleInfo>>(new Map());
  const sidebarTab = activeTab;
  const [isLoadingBots, setIsLoadingBots] = useState(false);
  const [botsError, setBotsError] = useState<string | null>(null);
  // Keep the full session history visible by default. Users can still hide
  // failed/cancelled roots from the optional session filter panel.
  const [showFailedSessions, setShowFailedSessions] = useState(true);
  const { waits: usageLimitWaits } = useUsageLimits();
  const limitWaits = useMemo(
    () => new Map(usageLimitWaits.map((wait) => [wait.taskId, wait])),
    [usageLimitWaits],
  );
  const [showSessionFilters, setShowSessionFilters] = useState(false);
  const [sessionStateFilter, setSessionStateFilter] = useState<SidebarSessionFilter>("all");
  const [pinActionError, setPinActionError] = useState<string | null>(null);
  const [archiveActionError, setArchiveActionError] = useState<string | null>(null);
  // Archived sessions leave every list; this view is how they come back.
  const canShowArchivedSessions =
    typeof window !== "undefined" &&
    hasHostMethod("unarchiveTask") &&
    typeof window.electronAPI?.unarchiveTask === "function";
  const sessionFilterPanelAvailable =
    uiDensity === "focused" || isCalm || canShowArchivedSessions || pairedComputers.length > 0;
  const [showArchivedSessions, setShowArchivedSessions] = useState(false);
  const [archiveUndo, setArchiveUndo] = useState<{ taskId: string; wasSelected: boolean } | null>(
    null,
  );
  const [undoingArchive, setUndoingArchive] = useState(false);
  const archiveUndoTimeoutRef = useRef<number | null>(null);
  const [sessionSearch, setSessionSearch] = useState("");
  const [sidebarWorkspaces, setSidebarWorkspaces] = useState<Workspace[]>([]);
  const [workspaceNavSettings, setWorkspaceNavSettings] = useState<SidebarWorkspaceSettings>(() =>
    readSidebarWorkspaceSettings(),
  );
  const [workspaceMenuOpenId, setWorkspaceMenuOpenId] = useState<string | null>(null);
  const [workspaceSessionListsExpanded, setWorkspaceSessionListsExpanded] = useState<Set<string>>(
    new Set(),
  );
  const [workspaceSectionMenuOpen, setWorkspaceSectionMenuOpen] = useState(false);
  const [workspaceActionError, setWorkspaceActionError] = useState<string | null>(null);
  // Automated sessions folder is collapsed by default to keep the sidebar clean
  const [automatedFolderCollapsed, setAutomatedFolderCollapsed] = useState(true);
  const pinActionErrorTimeoutRef = useRef<number | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const workspaceMenuRef = useRef<HTMLDivElement>(null);
  const workspaceSectionMenuRef = useRef<HTMLDivElement>(null);
  const closeWorkspaceMenu = useCallback(() => {
    setWorkspaceMenuOpenId((current) => (current === workspaceMenuOpenId ? null : current));
  }, [workspaceMenuOpenId]);
  const closeWorkspaceSectionMenu = useCallback(() => setWorkspaceSectionMenuOpen(false), []);
  useMenuKeyboard(workspaceMenuRef, workspaceMenuOpenId !== null, closeWorkspaceMenu);
  useMenuKeyboard(workspaceSectionMenuRef, workspaceSectionMenuOpen, closeWorkspaceSectionMenu);
  const menuButtonRef = useRef<Map<string, HTMLButtonElement>>(new Map());
  const renameInputRef = useRef<HTMLInputElement>(null);
  const sessionSearchInputRef = useRef<HTMLInputElement>(null);
  const taskListRef = useRef<HTMLDivElement>(null);
  const snoozed = useSnoozedSessions();
  const activityOf = useMemo(
    () => withSnooze(withAttentionOverlay(attentionWaiting, deferredQuestions), snoozed),
    [attentionWaiting, deferredQuestions, snoozed],
  );
  const completionAttentionSet = useMemo(
    () => new Set(completionAttentionTaskIds),
    [completionAttentionTaskIds],
  );
  // A finished session not opened since: an unread dot, and "Needs you" in the activity view.
  const isCompletionUnread = useCallback(
    (task: Task) =>
      task.status === "completed" &&
      !(
        task.agentConfig?.executionMode === "chat" &&
        task.agentConfig?.executionModeSource === "user"
      ) &&
      !isSpeculativeTask(task) &&
      selectedTaskId !== task.id &&
      completionAttentionSet.has(task.id),
    [completionAttentionSet, selectedTaskId],
  );
  const deferredSessionSearch = useDeferredValue(sessionSearch);
  const normalizedSessionSearch = useMemo(
    () => normalizeSidebarSessionSearch(deferredSessionSearch),
    [deferredSessionSearch],
  );
  const hasSessionSearch = normalizedSessionSearch.length > 0;
  const hasSessionStateFilter = sessionStateFilter !== "all";

  const loadSidebarWorkspaces = useCallback(async () => {
    if (!window.electronAPI?.listWorkspaces) return;
    try {
      const loaded = await window.electronAPI.listWorkspaces();
      setSidebarWorkspaces(Array.isArray(loaded) ? loaded : []);
    } catch (error) {
      console.error("Failed to load sidebar workspaces:", error);
    }
  }, []);

  useEffect(() => {
    void loadSidebarWorkspaces();
  }, [loadSidebarWorkspaces, workspace?.id]);

  useEffect(() => {
    const update = () => {
      setWorkspaceNavSettings(readSidebarWorkspaceSettings());
      void loadSidebarWorkspaces();
    };
    window.addEventListener(SIDEBAR_PROJECTS_EVENT, update);
    return () => window.removeEventListener(SIDEBAR_PROJECTS_EVENT, update);
  }, [loadSidebarWorkspaces]);

  const updateWorkspaceNavSettings = useCallback(
    (update: (current: SidebarWorkspaceSettings) => SidebarWorkspaceSettings) => {
      setWorkspaceNavSettings((current) => {
        const next = update(current);
        writeSidebarWorkspaceSettings(next);
        return next;
      });
    },
    [],
  );

  const knownSidebarWorkspaces = useMemo(() => {
    const byId = new Map(sidebarWorkspaces.map((candidate) => [candidate.id, candidate]));
    if (workspace && !workspace.isTemp && !isTempWorkspaceId(workspace.id)) {
      byId.set(workspace.id, workspace);
    }
    return Array.from(byId.values()).filter(
      (candidate) => !candidate.isTemp && !isTempWorkspaceId(candidate.id),
    );
  }, [sidebarWorkspaces, workspace]);

  const workspaceById = useMemo(
    () => new Map(knownSidebarWorkspaces.map((candidate) => [candidate.id, candidate])),
    [knownSidebarWorkspaces],
  );
  const projectTints = useMemo(
    () => getProjectTints(knownSidebarWorkspaces.filter((item) => !isSidebarRecentWorkspace(item))),
    [knownSidebarWorkspaces],
  );

  const sidebarWorkspaceIds = useMemo(
    () => getSidebarWorkspaceSelection(workspaceNavSettings),
    [workspaceNavSettings],
  );

  const projectWorkspaceIdsKey = useMemo(
    () =>
      knownSidebarWorkspaces
        .filter(
          (candidate) =>
            sidebarWorkspaceIds.has(candidate.id) && !isSidebarRecentWorkspace(candidate),
        )
        .map((candidate) => candidate.id)
        .sort()
        .join(","),
    [knownSidebarWorkspaces, sidebarWorkspaceIds],
  );

  useEffect(() => {
    onProjectWorkspaceIdsChange?.(projectWorkspaceIdsKey ? projectWorkspaceIdsKey.split(",") : []);
  }, [onProjectWorkspaceIdsChange, projectWorkspaceIdsKey]);

  const isWorkspaceExpanded = useCallback(
    (workspaceId: string) => {
      if (workspaceNavSettings.expandedWorkspaceIds.includes(workspaceId)) return true;
      if (workspaceNavSettings.collapsedWorkspaceIds.includes(workspaceId)) return false;
      return workspace?.id === workspaceId;
    },
    [
      workspace?.id,
      workspaceNavSettings.collapsedWorkspaceIds,
      workspaceNavSettings.expandedWorkspaceIds,
    ],
  );

  const getWorkspaceLabel = useCallback(
    (candidate: Workspace) => workspaceNavSettings.labels[candidate.id]?.trim() || candidate.name,
    [workspaceNavSettings.labels],
  );

  const handleAddWorkspace = useCallback(async () => {
    const api = window.electronAPI;
    if (!api?.listWorkspaces || !api?.createWorkspace) return;
    if (isBrowserHost) {
      setNewWorkspaceName("");
      return;
    }

    try {
      const folderPath = await api.selectFolder();
      if (!folderPath) return;

      const existingWorkspaces = await api.listWorkspaces();
      let addedWorkspace = existingWorkspaces.find((candidate) => candidate.path === folderPath);
      if (!addedWorkspace) {
        const folderName = folderPath.split(/[\\/]/).filter(Boolean).pop() || "Workspace";
        addedWorkspace = await api.createWorkspace({
          name: folderName,
          path: folderPath,
          permissions: {
            read: true,
            write: true,
            delete: true,
            network: true,
            shell: false,
          },
        });
      }

      setSidebarWorkspaces((current) => {
        const next = current.filter((candidate) => candidate.id !== addedWorkspace!.id);
        return [addedWorkspace!, ...next];
      });
      updateWorkspaceNavSettings((current) => ({
        ...current,
        visibleWorkspaceIds: Array.from(
          new Set([...current.visibleWorkspaceIds, addedWorkspace!.id]),
        ),
        collapsedWorkspaceIds: current.collapsedWorkspaceIds.filter(
          (workspaceId) => workspaceId !== addedWorkspace!.id,
        ),
        expandedWorkspaceIds: Array.from(
          new Set([...current.expandedWorkspaceIds, addedWorkspace!.id]),
        ),
      }));
      setWorkspaceActionError(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not add that folder.";
      console.error("Failed to add sidebar workspace:", error);
      setWorkspaceActionError(message);
    }
  }, [updateWorkspaceNavSettings, isBrowserHost]);

  // A browser session picks an existing host folder through the host folder
  // picker, which returns that folder's workspace (added when it is new).
  const handleChooseHostFolder = useCallback(async () => {
    setNewWorkspaceName(null);
    try {
      const added = await chooseBrowserHostFolderWorkspace();
      if (!added) return;
      setSidebarWorkspaces((current) => [
        added,
        ...current.filter((candidate) => candidate.id !== added.id),
      ]);
      updateWorkspaceNavSettings((current) => ({
        ...current,
        visibleWorkspaceIds: [...new Set([...current.visibleWorkspaceIds, added.id])],
        collapsedWorkspaceIds: current.collapsedWorkspaceIds.filter(
          (workspaceId) => workspaceId !== added.id,
        ),
        expandedWorkspaceIds: [...new Set([...current.expandedWorkspaceIds, added.id])],
      }));
      window.dispatchEvent(new CustomEvent("cowork-browser-workspace-selected", { detail: added }));
      setWorkspaceActionError(null);
    } catch (error) {
      setWorkspaceActionError(
        error instanceof Error ? error.message : "Could not add that folder.",
      );
    }
  }, [updateWorkspaceNavSettings]);

  const handleAddAllWorkspaces = useCallback(() => {
    const workspaceIds = knownSidebarWorkspaces
      .filter((candidate) => !isSidebarRecentWorkspace(candidate))
      .map((candidate) => candidate.id);
    updateWorkspaceNavSettings((current) => ({
      ...current,
      visibleWorkspaceIds: Array.from(new Set([...current.visibleWorkspaceIds, ...workspaceIds])),
    }));
    setWorkspaceSectionMenuOpen(false);
    setWorkspaceActionError(null);
  }, [knownSidebarWorkspaces, updateWorkspaceNavSettings]);

  const handleRemoveAllWorkspaces = useCallback(() => {
    updateWorkspaceNavSettings((current) => ({
      ...current,
      visibleWorkspaceIds: [],
      pinnedWorkspaceIds: [],
      expandedWorkspaceIds: [],
      collapsedWorkspaceIds: [],
    }));
    setWorkspaceSessionListsExpanded(new Set());
    setWorkspaceSectionMenuOpen(false);
    setWorkspaceMenuOpenId(null);
    setWorkspaceActionError(null);
  }, [updateWorkspaceNavSettings]);

  const handleToggleWorkspacePin = useCallback(
    (workspaceId: string) => {
      updateWorkspaceNavSettings((current) => {
        const pinned = new Set(current.pinnedWorkspaceIds);
        if (pinned.has(workspaceId)) {
          pinned.delete(workspaceId);
        } else {
          pinned.add(workspaceId);
        }
        return { ...current, pinnedWorkspaceIds: Array.from(pinned) };
      });
      setWorkspaceMenuOpenId(null);
    },
    [updateWorkspaceNavSettings],
  );

  const handleToggleWorkspaceExpanded = useCallback(
    (workspaceId: string) => {
      const currentlyExpanded = isWorkspaceExpanded(workspaceId);
      updateWorkspaceNavSettings((current) => {
        const expanded = new Set(current.expandedWorkspaceIds);
        const collapsed = new Set(current.collapsedWorkspaceIds);
        expanded.delete(workspaceId);
        collapsed.delete(workspaceId);
        (currentlyExpanded ? collapsed : expanded).add(workspaceId);
        return {
          ...current,
          expandedWorkspaceIds: Array.from(expanded),
          collapsedWorkspaceIds: Array.from(collapsed),
        };
      });
    },
    [isWorkspaceExpanded, updateWorkspaceNavSettings],
  );

  const handleToggleWorkspaceSessionList = useCallback((workspaceId: string) => {
    setWorkspaceSessionListsExpanded((current) => {
      const next = new Set(current);
      if (next.has(workspaceId)) {
        next.delete(workspaceId);
      } else {
        next.add(workspaceId);
      }
      return next;
    });
  }, []);

  const groupByActivity = workspaceNavSettings.groupByActivity === true;
  const handleToggleGroupByActivity = useCallback(() => {
    updateWorkspaceNavSettings((current) => ({
      ...current,
      groupByActivity: current.groupByActivity !== true,
    }));
  }, [updateWorkspaceNavSettings]);

  const handleToggleRecentGroup = useCallback(
    (label: string) => {
      updateWorkspaceNavSettings((current) => {
        const collapsed = new Set(current.collapsedRecentGroups);
        if (collapsed.has(label)) collapsed.delete(label);
        else collapsed.add(label);
        return { ...current, collapsedRecentGroups: [...collapsed] };
      });
    },
    [updateWorkspaceNavSettings],
  );

  const handleEditWorkspace = useCallback(
    async (candidate: Workspace) => {
      setWorkspaceMenuOpenId(null);
      const currentLabel = getWorkspaceLabel(candidate);
      const nextLabel = (
        await promptForText({
          title: "Rename project",
          defaultValue: currentLabel,
          confirmLabel: "Rename",
        })
      )?.trim();
      if (!nextLabel || nextLabel === currentLabel) return;
      updateWorkspaceNavSettings((current) => ({
        ...current,
        labels: { ...current.labels, [candidate.id]: nextLabel },
      }));
    },
    [getWorkspaceLabel, updateWorkspaceNavSettings],
  );

  const { current: codeEditor } = useCodeEditors();
  const handleRevealWorkspace = useCallback(async (candidate: Workspace) => {
    setWorkspaceMenuOpenId(null);
    if (!window.electronAPI?.showInFinder) return;
    try {
      await window.electronAPI.showInFinder(".", candidate.path);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not reveal that folder.";
      console.error("Failed to reveal sidebar workspace:", error);
      setWorkspaceActionError(message);
    }
  }, []);

  const handleArchiveWorkspace = useCallback(
    async (workspaceId: string) => {
      setWorkspaceMenuOpenId(null);
      setWorkspaceActionError(null);
      // The sidebar holds only a page of the project's sessions; archive the
      // whole project in the main process when it can.
      if (window.electronAPI?.archiveWorkspaceSessions) {
        try {
          const result = await window.electronAPI.archiveWorkspaceSessions(workspaceId);
          const skipped = result?.skippedRunning ?? 0;
          if (skipped > 0) {
            setWorkspaceActionError(
              `${formatCount(skipped, "running session")} stayed in the list. Archive ${skipped === 1 ? "it" : "them"} when finished.`,
            );
          }
        } catch (error) {
          console.error("Failed to archive project sessions:", error);
          setWorkspaceActionError("Project sessions could not be archived.");
        }
      } else {
        const taskIds = tasks
          .filter((task) => task.workspaceId === workspaceId && !task.parentTaskId)
          .map((task) => task.id);
        if (taskIds.length === 0 || !window.electronAPI?.archiveTask) return;

        const results = await Promise.allSettled(
          taskIds.map((taskId) => window.electronAPI.archiveTask(taskId)),
        );
        if (results.some((result) => result.status === "rejected")) {
          setWorkspaceActionError("Some project sessions could not be archived.");
        }
      }
      if (tasks.some((task) => task.workspaceId === workspaceId && task.id === selectedTaskId)) {
        onSelectTask(null);
      }
      onTasksChanged();
    },
    [onSelectTask, onTasksChanged, selectedTaskId, tasks],
  );

  const handleRemoveWorkspace = useCallback(
    (workspaceId: string) => {
      updateWorkspaceNavSettings((current) => ({
        ...current,
        visibleWorkspaceIds: current.visibleWorkspaceIds.filter((id) => id !== workspaceId),
        pinnedWorkspaceIds: current.pinnedWorkspaceIds.filter((id) => id !== workspaceId),
        expandedWorkspaceIds: current.expandedWorkspaceIds.filter((id) => id !== workspaceId),
        collapsedWorkspaceIds: current.collapsedWorkspaceIds.filter((id) => id !== workspaceId),
      }));
      setWorkspaceSessionListsExpanded((current) => {
        if (!current.has(workspaceId)) return current;
        const next = new Set(current);
        next.delete(workspaceId);
        return next;
      });
      setWorkspaceMenuOpenId(null);
    },
    [updateWorkspaceNavSettings],
  );

  const loadAgentRoles = useCallback(async () => {
    if (!window.electronAPI?.getAgentRoles) return;
    setIsLoadingBots(true);
    setBotsError(null);
    try {
      const roles = (await window.electronAPI.getAgentRoles(false)) as Array<
        BotRole & { roleKind?: string }
      >;
      const map = new Map<string, AgentRoleInfo>();
      for (const role of roles || []) {
        map.set(role.id, {
          id: role.id,
          name: role.name,
          roleKind: role.roleKind,
          sourceTemplateId: role.sourceTemplateId,
          displayName: role.displayName,
          description: role.description,
          color: role.color || "#6366f1",
          icon: role.icon,
          isActive: role.isActive,
          isSystem: role.isSystem,
          sortOrder: role.sortOrder,
          updatedAt: role.updatedAt,
        });
      }
      setAgentRoles(map);
    } catch (error) {
      setBotsError(error instanceof Error ? error.message : "Could not load bots.");
    } finally {
      setIsLoadingBots(false);
    }
  }, []);

  // Keep role labels available for existing Sessions rows immediately on
  // startup, then refresh again when the Bots surface is opened.
  useEffect(() => {
    void loadAgentRoles();
  }, [loadAgentRoles]);

  useEffect(() => {
    const refreshRoles = () => void loadAgentRoles();
    window.addEventListener(BOT_PROFILE_UPDATED_EVENT, refreshRoles);
    window.addEventListener(BOT_PROFILE_DELETED_EVENT, refreshRoles);
    return () => {
      window.removeEventListener(BOT_PROFILE_UPDATED_EVENT, refreshRoles);
      window.removeEventListener(BOT_PROFILE_DELETED_EVENT, refreshRoles);
    };
  }, [loadAgentRoles]);

  useEffect(() => {
    if (sidebarTab !== "bots") return;
    void loadAgentRoles();
  }, [loadAgentRoles, sidebarTab]);

  const botRoles = useMemo(
    () => Array.from(agentRoles.values()).filter(isUserCreatedBotRole),
    [agentRoles],
  );
  const botTasks = useMemo(
    () =>
      botTasksOverride ??
      tasks.filter(
        (task) =>
          task.workspaceId === workspace?.id &&
          task.agentConfig?.botConversation === true &&
          task.source !== "side_chat",
      ),
    [botTasksOverride, tasks, workspace?.id],
  );
  const visibleSidebarTab = sidebarTab;
  // The roster's create dialog, opened by the panel's New bot.
  const [botCreateOpen, setBotCreateOpen] = useState(false);

  const handleBotCreated = useCallback((bot: BotRole) => {
    if (bot.isSystem) return;
    setAgentRoles((current) => {
      const next = new Map(current);
      next.set(bot.id, {
        ...bot,
        color: bot.color || "#6366f1",
      });
      return next;
    });
  }, []);

  const sidebarSections = useMemo(
    () => normalizeSidebarSections(workspaceNavSettings),
    [workspaceNavSettings],
  );

  const hiddenComputerIds = useMemo(
    () => hiddenComputers(workspaceNavSettings.hiddenComputerIds, pairedComputers),
    [pairedComputers, workspaceNavSettings.hiddenComputerIds],
  );
  const listsComputerOf = useCallback(
    (task: Task) => !hiddenComputerIds.has(computerOfSession(task)),
    [hiddenComputerIds],
  );
  const handleToggleComputer = (id: string) =>
    updateWorkspaceNavSettings((current) => {
      const hidden = new Set(hiddenComputers(current.hiddenComputerIds, pairedComputers));
      if (!hidden.delete(id)) hidden.add(id);
      return { ...current, hiddenComputerIds: [...hidden] };
    });

  // Build task tree from flat list
  const taskTree = useMemo(() => {
    const childrenMap = new Map<string, Task[]>();

    // Index all tasks
    for (const task of tasks) {
      if (task.parentTaskId) {
        const siblings = childrenMap.get(task.parentTaskId) || [];
        siblings.push(task);
        childrenMap.set(task.parentTaskId, siblings);
      }
    }

    const hasPinnedDescendant = (taskId: string): boolean => {
      const stack = [...(childrenMap.get(taskId) || [])];
      const seen = new Set<string>();

      while (stack.length > 0) {
        const task = stack.pop();
        if (!task || seen.has(task.id)) continue;
        seen.add(task.id);

        if (task.pinned) return true;

        const children = childrenMap.get(task.id) || [];
        for (const child of children) {
          if (!seen.has(child.id)) {
            stack.push(child);
          }
        }
      }

      return false;
    };

    // Build tree nodes recursively
    const buildNode = (task: Task): TaskTreeNode => {
      const children = childrenMap.get(task.id) || [];
      // Sort children: pinned sessions first, then newest first
      children.sort(compareTasksByPinAndRecency);
      return {
        task,
        children: children.map(buildNode),
      };
    };

    // Get root tasks (no parent) and sort by creation time (newest first)
    let rootTasks = tasks
      .filter((t) => !t.parentTaskId && shouldShowTaskInSidebarSessions(t) && listsComputerOf(t))
      .filter(
        (t) =>
          // Stopped at a usage limit, it still goes on, so it stays in view.
          limitWaits.has(t.id) ||
          shouldShowRootTaskInSidebar(t, uiDensity, showFailedSessions, hasPinnedDescendant(t.id)),
      )
      .sort(compareTasksByPinAndRecency);

    const groupedNodes: TaskTreeNode[] = [];
    const consumed = new Set<string>();
    const improvementRoots = rootTasks.filter(
      (task) => task.source === "improvement" || task.source === "subconscious",
    );

    for (const task of improvementRoots) {
      if (consumed.has(task.id)) continue;
      const match = task.title.match(/^Improve \(([^)]+)\):\s*(.+)$/);
      if (!match) continue;
      const suffix = match[2].trim();
      const siblings = improvementRoots.filter((candidate) => {
        if (consumed.has(candidate.id)) return false;
        const candidateMatch = candidate.title.match(/^Improve \(([^)]+)\):\s*(.+)$/);
        if (!candidateMatch) return false;
        if (candidateMatch[2].trim() !== suffix) return false;
        if (candidate.targetNodeId !== task.targetNodeId) return false;
        return Math.abs(candidate.createdAt - task.createdAt) <= 60_000;
      });
      if (siblings.length < 2) continue;

      siblings.sort(compareTasksByPinAndRecency);
      for (const sibling of siblings) consumed.add(sibling.id);

      const syntheticTask: Task = {
        ...siblings[0],
        id: `improvement-group:${suffix}:${task.createdAt}`,
        title: `Improve campaign: ${suffix}`,
        status: siblings.some((item) => isActiveSessionStatus(item.status))
          ? "executing"
          : siblings.some((item) => isAwaitingSessionStatus(item.status))
            ? "paused"
            : siblings.every((item) => item.status === "completed")
              ? "completed"
              : siblings.every((item) => item.status === "failed" || item.status === "cancelled")
                ? "failed"
                : siblings[0].status,
        createdAt: Math.min(...siblings.map((item) => item.createdAt)),
        updatedAt: Math.max(...siblings.map((item) => item.updatedAt)),
      };

      groupedNodes.push({
        task: syntheticTask,
        synthetic: true,
        displayTitle: syntheticTask.title,
        children: siblings.map((child) => buildNode(child)),
      });
    }

    const remainingNodes = rootTasks.filter((task) => !consumed.has(task.id)).map(buildNode);
    const nested = nestChildSessions([...groupedNodes, ...remainingNodes], {
      staysApart: (task) =>
        Boolean(
          task.pinned || snoozed.asleep.has(task.id) || sectionOfSession(sidebarSections, task.id),
        ),
      canHold: (task) => !snoozed.asleep.has(task.id) && !isAutomatedSession(task),
    });
    return nested.sort(compareTaskTreeNodes);
  }, [tasks, uiDensity, showFailedSessions, limitWaits, snoozed, sidebarSections, listsComputerOf]);

  // Split root tasks into user-created vs automated sessions.
  // Automated sessions (improvement, cron, hook, api, heartbeat) are rendered
  // in a separate collapsible folder so they don't crowd out user sessions.
  const { searchUserTasks, searchAutomatedTasks } = useMemo(() => {
    const user: TaskTreeNode[] = [];
    const automated: TaskTreeNode[] = [];
    for (const node of taskTree) {
      if (isAutomatedSession(node.task)) {
        automated.push(node);
      } else {
        user.push(node);
      }
    }
    return {
      searchUserTasks: createTaskTreeSearch(user),
      searchAutomatedTasks: createTaskTreeSearch(automated),
    };
  }, [taskTree]);

  // Count hidden failed sessions for the toggle label
  const failedSessionCount = useMemo(() => {
    return countHiddenFailedSessions(
      tasks.filter((task) => !limitWaits.has(task.id) && listsComputerOf(task)),
      uiDensity,
    );
  }, [tasks, uiDensity, limitWaits, listsComputerOf]);

  const searchedTaskTree = useMemo(
    () => searchUserTasks(normalizedSessionSearch),
    [searchUserTasks, normalizedSessionSearch],
  );

  const searchedAutomatedTaskTree = useMemo(
    () => searchAutomatedTasks(normalizedSessionSearch),
    [searchAutomatedTasks, normalizedSessionSearch],
  );
  const sessionStateCounts = useMemo(
    () =>
      countSidebarSessionStates([...searchedTaskTree, ...searchedAutomatedTaskTree], activityOf),
    [searchedTaskTree, searchedAutomatedTaskTree, activityOf],
  );
  // A snoozed session leaves every list for one group at the end, unless it needs you. A search
  // or a filter still finds it in its usual place.
  const isAsleep = useCallback(
    (node: TaskTreeNode) =>
      snoozed.asleep.has(node.task.id) &&
      !hasSessionSearch &&
      !hasSessionStateFilter &&
      !sidebarSessionNeedsYou(node, activityOf),
    [activityOf, hasSessionSearch, hasSessionStateFilter, snoozed],
  );
  const filteredTaskTree = useMemo(
    () =>
      filterSidebarSessionsByState(searchedTaskTree, sessionStateFilter, activityOf).filter(
        (node) => !isAsleep(node),
      ),
    [searchedTaskTree, sessionStateFilter, activityOf, isAsleep],
  );
  const filteredAutomatedTaskTree = useMemo(
    () =>
      filterSidebarSessionsByState(
        searchedAutomatedTaskTree,
        sessionStateFilter,
        activityOf,
      ).filter((node) => !isAsleep(node)),
    [searchedAutomatedTaskTree, sessionStateFilter, activityOf, isAsleep],
  );
  const snoozedTaskTree = useMemo(
    () =>
      [...searchedTaskTree, ...searchedAutomatedTaskTree]
        .filter(isAsleep)
        .sort(
          (a, b) => (snoozed.asleep.get(a.task.id) ?? 0) - (snoozed.asleep.get(b.task.id) ?? 0),
        ),
    [isAsleep, searchedAutomatedTaskTree, searchedTaskTree, snoozed],
  );

  // What lifts a session into the "Needs you" group: the rule behind the Needs you count.
  const needsYouForGroup = useCallback(
    (node: TaskTreeNode) => sidebarSessionNeedsYou(node, activityOf),
    [activityOf],
  );
  // When each session started waiting, tracked over every session (not just the ones a search
  // shows), so the group keeps its order while the person reads it.
  const waitingSinceRef = useRef<ReadonlyMap<string, number>>(new Map());
  const waitingSince = useMemo(() => {
    const next = trackWaitingSince(
      waitingSinceRef.current,
      taskTree.filter(needsYouForGroup).map((node) => node.task.id),
      Date.now(),
    );
    waitingSinceRef.current = next;
    return next;
  }, [taskTree, needsYouForGroup]);
  // Sessions that need you rise into one group above Pinned, out of pinned items, projects,
  // recents and the automated drawer, so each is listed once. Only for the full list: the Needs
  // you filter already lists just them, and the Running filter is about something else. The
  // "Group by activity" view keeps its own Needs you group, which it can collapse.
  const needsYouSplit = useMemo(
    () =>
      sessionStateFilter === "all" && !groupByActivity
        ? splitNeedsYouSessions([...filteredTaskTree, ...filteredAutomatedTaskTree], {
            needsYou: needsYouForGroup,
            waitingSince: (taskId) => waitingSince.get(taskId),
          })
        : null,
    [
      filteredAutomatedTaskTree,
      filteredTaskTree,
      groupByActivity,
      needsYouForGroup,
      sessionStateFilter,
      waitingSince,
    ],
  );
  const needsYouGroupIds = useMemo(
    () => new Set(needsYouSplit?.group.map((node) => node.task.id) ?? []),
    [needsYouSplit],
  );

  const effectiveCollapsedTasks = useMemo(
    () => (hasSessionSearch || hasSessionStateFilter ? new Set<string>() : collapsedTasks),
    [collapsedTasks, hasSessionSearch, hasSessionStateFilter],
  );

  // Open the automated folder while a search or status filter is active so
  // matches are visible, then restore the user's choice once it is cleared.
  const automatedFolderCollapsedRef = useRef(automatedFolderCollapsed);
  automatedFolderCollapsedRef.current = automatedFolderCollapsed;
  const automatedFolderCollapsedBeforeFilterRef = useRef<boolean | null>(null);
  const isSessionListFiltered = hasSessionSearch || hasSessionStateFilter;
  useEffect(() => {
    if (isSessionListFiltered) {
      if (automatedFolderCollapsedBeforeFilterRef.current === null) {
        automatedFolderCollapsedBeforeFilterRef.current = automatedFolderCollapsedRef.current;
      }
      setAutomatedFolderCollapsed(false);
    } else if (automatedFolderCollapsedBeforeFilterRef.current !== null) {
      setAutomatedFolderCollapsed(automatedFolderCollapsedBeforeFilterRef.current);
      automatedFolderCollapsedBeforeFilterRef.current = null;
    }
  }, [isSessionListFiltered]);

  useEffect(() => {
    return () => {
      if (pinActionErrorTimeoutRef.current !== null) {
        window.clearTimeout(pinActionErrorTimeoutRef.current);
      }
    };
  }, []);

  const pinnedTaskTree = useMemo(
    () =>
      [...filteredTaskTree, ...filteredAutomatedTaskTree]
        .filter((node) => node.task.pinned && !needsYouGroupIds.has(node.task.id))
        .sort(compareTaskTreeNodes),
    [filteredAutomatedTaskTree, filteredTaskTree, needsYouGroupIds],
  );
  // The person's own sections take their sessions out of the day and project lists. A session
  // that needs you has already left for the group on top, and comes back to its section after.
  const sectionSplit = useMemo(
    () =>
      splitBySections(
        filteredTaskTree.filter((node) => !node.task.pinned && !needsYouGroupIds.has(node.task.id)),
        sidebarSections,
      ),
    [filteredTaskTree, needsYouGroupIds, sidebarSections],
  );
  const unpinnedTaskTree = sectionSplit.rest;
  const updateSidebarSections = useCallback(
    (update: (current: SidebarSectionsState) => SidebarSectionsState) =>
      updateWorkspaceNavSettings((current) => ({
        ...current,
        ...update(normalizeSidebarSections(current)),
      })),
    [updateWorkspaceNavSettings],
  );
  const unpinnedAutomatedTaskTree = useMemo(
    () =>
      filteredAutomatedTaskTree.filter(
        (node) => !node.task.pinned && !needsYouGroupIds.has(node.task.id),
      ),
    [filteredAutomatedTaskTree, needsYouGroupIds],
  );
  const automatedStateCounts = useMemo(
    () => countSidebarSessionStates(unpinnedAutomatedTaskTree, activityOf),
    [unpinnedAutomatedTaskTree, activityOf],
  );
  const automatedTaskRows = useMemo(
    () => flattenVisibleTaskRows(unpinnedAutomatedTaskTree, effectiveCollapsedTasks),
    [unpinnedAutomatedTaskTree, effectiveCollapsedTasks],
  );
  const automatedListHeight = useMemo(
    () =>
      Math.min(
        220,
        automatedTaskRows.reduce(
          (height, row) =>
            height + getSidebarSessionRowHeight(row.node.task, activityOf, false, groupByActivity),
          0,
        ),
      ),
    [automatedTaskRows, activityOf, groupByActivity],
  );

  const workspaceGroups = useMemo(() => {
    const nodesByWorkspaceId = new Map<string, TaskTreeNode[]>();
    const recentNodes: TaskTreeNode[] = [];

    for (const node of unpinnedTaskTree) {
      const workspaceId = node.task.workspaceId;
      const knownWorkspace = workspaceById.get(workspaceId);
      if (
        !knownWorkspace ||
        // A project is a folder of this computer.
        node.task.pairedComputer ||
        isSidebarRecentWorkspace(knownWorkspace) ||
        !sidebarWorkspaceIds.has(workspaceId)
      ) {
        recentNodes.push(node);
        continue;
      }
      const nodes = nodesByWorkspaceId.get(workspaceId) || [];
      nodes.push(node);
      nodesByWorkspaceId.set(workspaceId, nodes);
    }

    const shouldHideEmptyGroups = hasSessionSearch || hasSessionStateFilter;
    const pinnedWorkspaceOrder = new Map(
      workspaceNavSettings.pinnedWorkspaceIds.map((workspaceId, index) => [workspaceId, index]),
    );
    const groups: SidebarWorkspaceGroup[] = knownSidebarWorkspaces
      .filter(
        (candidate) =>
          sidebarWorkspaceIds.has(candidate.id) && !isSidebarRecentWorkspace(candidate),
      )
      .map((candidate) => {
        const nodes = nodesByWorkspaceId.get(candidate.id) || [];
        return {
          workspace: candidate,
          workspaceId: candidate.id,
          label: getWorkspaceLabel(candidate),
          path: candidate.path,
          nodes,
          pinned: workspaceNavSettings.pinnedWorkspaceIds.includes(candidate.id),
          recent: false,
          current: candidate.id === workspace?.id,
        };
      })
      .filter((group) => !shouldHideEmptyGroups || group.nodes.length > 0)
      .sort((left, right) => {
        if (left.pinned !== right.pinned) return left.pinned ? -1 : 1;
        if (left.pinned && right.pinned) {
          const leftOrder = pinnedWorkspaceOrder.get(left.workspaceId) ?? Number.MAX_SAFE_INTEGER;
          const rightOrder = pinnedWorkspaceOrder.get(right.workspaceId) ?? Number.MAX_SAFE_INTEGER;
          if (leftOrder !== rightOrder) return leftOrder - rightOrder;
        }
        return compareSidebarWorkspaceGroups(left, right);
      });

    return {
      groups,
      recentNodes: recentNodes.sort((a, b) => compareTaskTreeNodes(a, b)),
    };
  }, [
    getWorkspaceLabel,
    hasSessionSearch,
    hasSessionStateFilter,
    knownSidebarWorkspaces,
    sidebarWorkspaceIds,
    unpinnedTaskTree,
    workspace,
    workspaceById,
    workspaceNavSettings.pinnedWorkspaceIds,
  ]);

  const pinnedWorkspaceGroups = useMemo(
    () => workspaceGroups.groups.filter((group) => group.pinned),
    [workspaceGroups.groups],
  );
  const regularWorkspaceGroups = useMemo(
    () => workspaceGroups.groups.filter((group) => !group.pinned),
    [workspaceGroups.groups],
  );
  const workTakesOverSessions =
    isCalm && Boolean(onNavigate) && !hasSessionSearch && !hasSessionStateFilter;
  const calmRecentLimit =
    workspaceGroups.groups.length > 0
      ? CALM_RECENT_SESSION_LIMIT
      : CALM_RECENT_SESSION_LIMIT_WITHOUT_PROJECTS;
  // With Work open, "All work" also lists the rest of the sessions here. It stays open while
  // one of them is the open session, so the row the user picked doesn't vanish.
  const allWorkExpanded = useMemo(() => {
    if (!workTakesOverSessions) return false;
    if (activeDestinationId === "work") return true;
    if (!highlightSelection || !selectedTaskId) return false;
    return taskTreeContains(
      [...workspaceGroups.recentNodes.slice(calmRecentLimit), ...unpinnedAutomatedTaskTree],
      selectedTaskId,
    );
  }, [
    activeDestinationId,
    calmRecentLimit,
    highlightSelection,
    selectedTaskId,
    unpinnedAutomatedTaskTree,
    workTakesOverSessions,
    workspaceGroups.recentNodes,
  ]);
  const showAutomatedDrawer =
    unpinnedAutomatedTaskTree.length > 0 && (!workTakesOverSessions || allWorkExpanded);
  const sidebarVirtualRows = useMemo(() => {
    const rows: SidebarVirtualRow[] = [];

    const appendTaskRows = (
      nodes: TaskTreeNode[],
      section: "user" | "automated",
      maxRows?: number,
    ): number => {
      const taskRows = flattenVisibleTaskRows(nodes, effectiveCollapsedTasks);
      const visibleTaskRows = maxRows === undefined ? taskRows : taskRows.slice(0, maxRows);
      rows.push(
        ...visibleTaskRows.map((row): SidebarVirtualRow => ({
          kind: "task",
          row,
          section,
        })),
      );
      return taskRows.length;
    };

    // Recents read as a timeline: one label per day bucket.
    const appendRecentTimeline = (nodes: TaskTreeNode[]) => {
      const now = new Date();
      let bucket = "";
      let bucketNodes: TaskTreeNode[] = [];
      const flushBucket = () => {
        if (bucketNodes.length === 0) return;
        const expanded =
          hasSessionSearch ||
          hasSessionStateFilter ||
          !workspaceNavSettings.collapsedRecentGroups?.includes(bucket);
        rows.push({ kind: "date-header", id: `recents:${bucket}`, label: bucket, expanded });
        if (expanded) appendTaskRows(bucketNodes, "user");
        bucketNodes = [];
      };
      for (const node of nodes) {
        const nodeBucket = getSidebarRecencyBucket(node.task, now);
        if (nodeBucket !== bucket) {
          flushBucket();
          bucket = nodeBucket;
        }
        bucketNodes.push(node);
      }
      flushBucket();
    };

    const appendWorkspaceGroup = (group: SidebarWorkspaceGroup) => {
      const expanded =
        hasSessionSearch || hasSessionStateFilter || isWorkspaceExpanded(group.workspaceId);
      const showAllSessions =
        hasSessionSearch ||
        hasSessionStateFilter ||
        workspaceSessionListsExpanded.has(group.workspaceId);
      rows.push({
        kind: "workspace-header",
        id: `workspace:${group.workspaceId}`,
        workspaceId: group.workspaceId,
        label: group.label,
        path: group.path,
        pinned: group.pinned,
        recent: group.recent,
        current: group.current,
        expanded,
      });
      if (!expanded) return;

      const totalTaskRows = appendTaskRows(
        group.nodes,
        "user",
        showAllSessions ? undefined : SIDEBAR_WORKSPACE_SESSION_PREVIEW_COUNT,
      );
      if (!isSessionListFiltered && totalTaskRows > SIDEBAR_WORKSPACE_SESSION_PREVIEW_COUNT) {
        rows.push({
          kind: "workspace-session-action",
          id: `workspace-session-action:${group.workspaceId}`,
          workspaceId: group.workspaceId,
          expanded: showAllSessions,
          remainingCount: Math.max(0, totalTaskRows - SIDEBAR_WORKSPACE_SESSION_PREVIEW_COUNT),
        });
      }
    };

    // Closed until the person opens it: the names kept for the other groups are the closed ones.
    const appendSnoozed = () => {
      if (snoozedTaskTree.length === 0) return;
      const expanded = workspaceNavSettings.collapsedRecentGroups?.includes("Snoozed") === true;
      rows.push({
        kind: "date-header",
        id: "snoozed",
        label: "Snoozed",
        expanded,
        count: snoozedTaskTree.length,
      });
      if (expanded) appendTaskRows(snoozedTaskTree, "user");
    };

    // What needs you sits above everything else, with its count. No header when it's empty.
    if (needsYouSplit && needsYouSplit.group.length > 0) {
      rows.push({
        kind: "section-header",
        id: "section:needs-you",
        label: NEEDS_YOU_GROUP_LABEL,
        count: needsYouSplit.group.length,
      });
      appendTaskRows(needsYouSplit.group, "user");
    }

    const pinnedGroups = groupByActivity ? [] : pinnedWorkspaceGroups;
    if (pinnedTaskTree.length > 0 || pinnedGroups.length > 0) {
      rows.push({ kind: "section-header", id: "section:pinned", label: "Pinned" });
      appendTaskRows(pinnedTaskTree, "user");
      for (const group of pinnedGroups) appendWorkspaceGroup(group);
    }

    // The person's own sections, in their order; an empty one still shows, to move sessions in.
    for (const section of sidebarSections.sections) {
      const nodes = [...(sectionSplit.bySection.get(section.id) ?? [])].sort(compareTaskTreeNodes);
      if (isSessionListFiltered && nodes.length === 0) continue;
      const expanded =
        isSessionListFiltered || !sidebarSections.collapsedSectionIds.includes(section.id);
      rows.push({
        kind: "section-header",
        id: `user-section:${section.id}`,
        label: section.name,
        userSectionId: section.id,
        count: nodes.length,
        expanded,
      });
      if (expanded) appendTaskRows(nodes, "user");
    }

    // Group by activity: what needs you first, then every other session by day, across
    // projects. Projects and the Calm short list step aside; automated sessions keep their drawer.
    if (groupByActivity) {
      const now = new Date();
      const groups = groupSessionsByActivity([...unpinnedTaskTree].sort(compareTaskTreeNodes), {
        needsYou: needsYouForGroup,
        dayBucket: (task) => getSidebarRecencyBucket(task, now),
      });
      for (const group of groups) {
        const expanded =
          hasSessionSearch ||
          hasSessionStateFilter ||
          !workspaceNavSettings.collapsedRecentGroups?.includes(group.label);
        rows.push({
          kind: "date-header",
          id: `activity:${group.label}`,
          label: group.label,
          expanded,
        });
        if (expanded) appendTaskRows(group.nodes, "user");
      }
      appendSnoozed();
      if (hasMoreTasks) {
        rows.push({ kind: "load-more", id: "load-more", loading: isLoadingMoreTasks });
      }
      return rows;
    }

    const shouldShowProjectsSection = regularWorkspaceGroups.length > 0 || !isSessionListFiltered;

    if (shouldShowProjectsSection) {
      rows.push({
        kind: "section-header",
        id: "section:projects",
        label: "Projects",
        action: "add-workspace",
      });
      for (const group of regularWorkspaceGroups) appendWorkspaceGroup(group);
      if (regularWorkspaceGroups.length === 0) {
        rows.push({ kind: "workspace-empty", id: "workspace-empty" });
      }
    }

    // In Calm, Work is where every session lives: the sidebar keeps pinned items, projects and
    // a short Recent list, then hands over to Work. Opening All work also lists the rest here,
    // under the link. Searching or filtering still lists everything, so nothing is out of reach.
    if (workTakesOverSessions) {
      const recentNodes = workspaceGroups.recentNodes;
      if (recentNodes.length > 0) {
        rows.push({ kind: "date-header", id: "recents:Recent", label: "Recent" });
        appendTaskRows(recentNodes.slice(0, calmRecentLimit), "user");
      }
      const olderNodes = recentNodes.slice(calmRecentLimit);
      const hiddenNodes = [...olderNodes, ...unpinnedAutomatedTaskTree];
      rows.push({
        kind: "work-link",
        id: "work-link",
        hidden: hiddenNodes.length,
        needsYou: hiddenNodes.some((node) => activityOf(node.task)?.category === "needs-you"),
        active: activeDestinationId === "work",
        expanded: allWorkExpanded,
      });
      // Automated sessions keep their own drawer below the list.
      if (!allWorkExpanded) {
        appendSnoozed();
        return rows;
      }
      appendRecentTimeline(olderNodes);
    } else {
      appendRecentTimeline(workspaceGroups.recentNodes);
    }
    appendSnoozed();

    if (hasMoreTasks) {
      rows.push({ kind: "load-more", id: "load-more", loading: isLoadingMoreTasks });
    }
    return rows;
  }, [
    activeDestinationId,
    allWorkExpanded,
    calmRecentLimit,
    effectiveCollapsedTasks,
    hasMoreTasks,
    hasSessionSearch,
    hasSessionStateFilter,
    isLoadingMoreTasks,
    isWorkspaceExpanded,
    needsYouSplit,
    pinnedTaskTree,
    pinnedWorkspaceGroups,
    regularWorkspaceGroups,
    workspaceSessionListsExpanded,
    isSessionListFiltered,
    workspaceNavSettings.collapsedRecentGroups,
    workspaceGroups.recentNodes,
    workTakesOverSessions,
    unpinnedAutomatedTaskTree,
    activityOf,
    groupByActivity,
    needsYouForGroup,
    unpinnedTaskTree,
    sidebarSections,
    sectionSplit,
    snoozedTaskTree,
  ]);

  const useVirtualizedTaskRows = sidebarVirtualRows.length > SIDEBAR_VIRTUALIZATION_MIN_ROWS;
  const sessionOrderSignature = useMemo(
    () => sessionOrderFromSidebarRows(sidebarVirtualRows).join("\n"),
    [sidebarVirtualRows],
  );
  useEffect(() => {
    onSessionOrderChange?.(sessionOrderSignature ? sessionOrderSignature.split("\n") : []);
  }, [onSessionOrderChange, sessionOrderSignature]);
  const hasSessionResults =
    filteredTaskTree.length > 0 ||
    filteredAutomatedTaskTree.length > 0 ||
    snoozedTaskTree.length > 0;

  // Multi-agent sessions start collapsed: a parent is collapsed the first time it is
  // seen with sub-agents, and the user's expand/collapse choice is kept after that.
  // Ancestors of pinned or selected sessions stay open so those rows remain visible.
  // Child sessions are the person's own, so they start in view, and a new one opens its parent.
  const seenParentTaskIds = useRef(new Set<string>());
  const seenChildSessionIds = useRef(new Set<string>());
  const previousSelectedTaskId = useRef<string | null>(null);
  useEffect(() => {
    const parentByTaskId = new Map<string, string>();
    const newParents = new Set<string>();
    const sessionParents = new Set<string>();
    const newSessionParents = new Set<string>();

    for (const task of tasks) {
      const startedFrom = startedFromOf(task)?.taskId;
      if (startedFrom) {
        parentByTaskId.set(task.id, startedFrom);
        sessionParents.add(startedFrom);
        if (!seenChildSessionIds.current.has(task.id)) newSessionParents.add(startedFrom);
        seenChildSessionIds.current.add(task.id);
      }
      if (task.parentTaskId) {
        parentByTaskId.set(task.id, task.parentTaskId);
        if (!seenParentTaskIds.current.has(task.parentTaskId)) {
          newParents.add(task.parentTaskId);
        }
      }
    }

    const collectAncestors = (task: Task, into: Set<string>): void => {
      let currentParent = parentByTaskId.get(task.id);
      while (currentParent && !into.has(currentParent)) {
        into.add(currentParent);
        currentParent = parentByTaskId.get(currentParent);
      }
    };
    const pinnedAncestors = new Set<string>();
    const selectedAncestors = new Set<string>();
    // Open the selected session's ancestors only when the selection changes, so a
    // parent the user collapses stays collapsed while its sub-agent is open.
    const selectionChanged = previousSelectedTaskId.current !== selectedTaskId;
    previousSelectedTaskId.current = selectedTaskId;
    for (const task of tasks) {
      if (task.pinned) collectAncestors(task, pinnedAncestors);
      if (selectionChanged && task.id === selectedTaskId) collectAncestors(task, selectedAncestors);
    }

    for (const parentId of newParents) seenParentTaskIds.current.add(parentId);

    setCollapsedTasks((prev) => {
      const next = new Set(prev);
      for (const parentId of newParents) {
        if (!pinnedAncestors.has(parentId) && !sessionParents.has(parentId)) next.add(parentId);
      }
      for (const parentId of newSessionParents) next.delete(parentId);
      for (const parentId of selectedAncestors) next.delete(parentId);
      return areStringSetsEqual(prev, next) ? prev : next;
    });
  }, [tasks, selectedTaskId]);

  // Infinite scroll — load the next page when the user scrolls near the bottom
  useEffect(() => {
    if (useVirtualizedTaskRows || hasSessionSearch || hasSessionStateFilter) return;
    const el = taskListRef.current;
    if (!el || !onLoadMoreTasks) return;

    const handleScroll = () => {
      const { scrollTop, scrollHeight, clientHeight } = el;
      if (scrollHeight - scrollTop - clientHeight < SIDEBAR_LOAD_MORE_THRESHOLD_PX) {
        onLoadMoreTasks();
      }
    };

    el.addEventListener("scroll", handleScroll, { passive: true });
    return () => el.removeEventListener("scroll", handleScroll);
  }, [onLoadMoreTasks, useVirtualizedTaskRows, hasSessionSearch, hasSessionStateFilter]);

  // If the first page does not fill the scroll container (for example because
  // focused mode hides failed sessions), keep paging until the list can scroll.
  useEffect(() => {
    if (
      useVirtualizedTaskRows ||
      hasSessionSearch ||
      hasSessionStateFilter ||
      !hasMoreTasks ||
      !onLoadMoreTasks
    )
      return;

    const frame = window.requestAnimationFrame(() => {
      const el = taskListRef.current;
      if (!el) return;
      if (el.scrollHeight <= el.clientHeight + SIDEBAR_LOAD_MORE_THRESHOLD_PX) {
        onLoadMoreTasks();
      }
    });

    return () => window.cancelAnimationFrame(frame);
  }, [
    filteredTaskTree.length,
    hasMoreTasks,
    hasSessionSearch,
    hasSessionStateFilter,
    onLoadMoreTasks,
    useVirtualizedTaskRows,
    filteredAutomatedTaskTree.length,
  ]);

  // Close menu when clicking outside (use 'click' not 'mousedown' so moving from outside to menu still allows selection)
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      const isMenuButton = target instanceof Element && target.closest(".cli-more-btn");
      if (!menuRef.current?.contains(target) && !isMenuButton) {
        setMenuOpenTaskId(null);
      }
      if (!workspaceMenuRef.current?.contains(target)) {
        setWorkspaceMenuOpenId(null);
      }
      if (!workspaceSectionMenuRef.current?.contains(target)) {
        setWorkspaceSectionMenuOpen(false);
      }
    };
    document.addEventListener("click", handleClickOutside);
    return () => document.removeEventListener("click", handleClickOutside);
  }, []);

  // A portalled menu stays usable at the bottom of either scrollable list.
  useLayoutEffect(() => {
    if (!menuOpenTaskId) return;
    const button = menuButtonRef.current.get(menuOpenTaskId);
    const menu = menuRef.current;
    if (!button || !menu) return;
    const anchor = button.getBoundingClientRect();
    const place = () => {
      const bounds = menu.getBoundingClientRect();
      const fitsBelow = anchor.bottom + bounds.height + 8 <= window.innerHeight;
      setTaskMenuPosition({
        top: Math.max(8, fitsBelow ? anchor.bottom + 4 : anchor.top - bounds.height - 4),
        left: Math.max(
          8,
          Math.min(anchor.right - bounds.width, window.innerWidth - bounds.width - 8),
        ),
      });
    };
    place();
    // The snooze times open inside the menu and make it longer. It only moves up for them.
    let height = menu.offsetHeight;
    const grown = new ResizeObserver(() => {
      if (menu.offsetHeight === height) return;
      height = menu.offsetHeight;
      setTaskMenuPosition((at) => ({
        ...at,
        top: Math.max(8, Math.min(at.top, window.innerHeight - height - 8)),
      }));
    });
    grown.observe(menu);
    const closeOnMove = (event?: Event) => {
      // The menu itself scrolls in a low window.
      if (event?.type === "scroll" && event.target === menu) return;
      setMenuOpenTaskId(null);
    };
    const unbindKeyboard = bindMenuKeyboard(menu, button, closeOnMove, true);
    window.addEventListener("scroll", closeOnMove, true);
    window.addEventListener("resize", closeOnMove);
    return () => {
      grown.disconnect();
      unbindKeyboard();
      window.removeEventListener("scroll", closeOnMove, true);
      window.removeEventListener("resize", closeOnMove);
    };
  }, [menuOpenTaskId]);

  // Focus rename input when entering rename mode
  useEffect(() => {
    if (renameTaskId && renameInputRef.current) {
      renameInputRef.current.focus();
      renameInputRef.current.select();
    }
  }, [renameTaskId]);

  const handleMenuToggle = (e: React.MouseEvent, taskId: string) => {
    e.stopPropagation();
    setWorkspaceMenuOpenId(null);
    setMenuOpenTaskId(menuOpenTaskId === taskId ? null : taskId);
  };

  const handleRenameClick = (e: React.MouseEvent, task: Task) => {
    e.stopPropagation();
    e.preventDefault();
    setMenuOpenTaskId(null);
    setRenameTaskId(task.id);
    setRenameValue(task.title);
  };

  const handleRenameSubmit = async (taskId: string) => {
    if (renameValue.trim()) {
      await window.electronAPI.renameTask(taskId, renameValue.trim());
      onTasksChanged();
    }
    setRenameTaskId(null);
    setRenameValue("");
  };

  const handlePinClick = async (e: React.MouseEvent, task: Task) => {
    e.stopPropagation();
    e.preventDefault();
    setMenuOpenTaskId(null);
    setPinActionError(null);
    try {
      await window.electronAPI.toggleTaskPin(task.id);
      onTasksChanged();
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unable to update pin state. Please try again.";
      console.error("Failed to toggle pin:", error);
      setPinActionError(message);
      if (pinActionErrorTimeoutRef.current !== null) {
        window.clearTimeout(pinActionErrorTimeoutRef.current);
      }
      pinActionErrorTimeoutRef.current = window.setTimeout(() => {
        setPinActionError(null);
      }, 2500);
    }
  };

  const handleRenameKeyDown = (e: React.KeyboardEvent, taskId: string) => {
    if (e.key === "Enter") {
      handleRenameSubmit(taskId);
    } else if (e.key === "Escape") {
      setRenameTaskId(null);
      setRenameValue("");
    }
  };

  const showArchiveUndo = useCallback(
    (taskId: string, wasSelected: boolean) => {
      if (!canShowArchivedSessions) return;
      setArchiveUndo({ taskId, wasSelected });
      if (archiveUndoTimeoutRef.current !== null) {
        window.clearTimeout(archiveUndoTimeoutRef.current);
      }
      archiveUndoTimeoutRef.current = window.setTimeout(() => {
        archiveUndoTimeoutRef.current = null;
        setArchiveUndo(null);
      }, ARCHIVE_UNDO_MS);
    },
    [canShowArchivedSessions],
  );

  // Archiving from the task header's actions menu gets the same notice and Undo.
  useEffect(() => {
    const onArchived = (event: Event) => {
      const detail = (event as CustomEvent<SessionArchivedDetail>).detail;
      if (detail?.taskId) showArchiveUndo(detail.taskId, detail.wasSelected === true);
    };
    window.addEventListener(SESSION_ARCHIVED_EVENT, onArchived);
    return () => window.removeEventListener(SESSION_ARCHIVED_EVENT, onArchived);
  }, [showArchiveUndo]);

  const handleArchiveClick = async (e: React.MouseEvent, taskId: string) => {
    e.stopPropagation();
    e.preventDefault();
    setMenuOpenTaskId(null);
    setArchiveActionError(null);
    try {
      await window.electronAPI.archiveTask(taskId);
      const wasSelected = selectedTaskId === taskId;
      if (wasSelected) {
        onSelectTask(null);
      }
      onTasksChanged();
      showArchiveUndo(taskId, wasSelected);
    } catch (error) {
      const message =
        error instanceof Error
          ? ipcErrorMessage(error)
          : "Unable to archive session. Please try again.";
      console.error("Failed to archive task:", error);
      setArchiveActionError(message);
      if (pinActionErrorTimeoutRef.current !== null) {
        window.clearTimeout(pinActionErrorTimeoutRef.current);
      }
      pinActionErrorTimeoutRef.current = window.setTimeout(() => {
        setArchiveActionError(null);
      }, 2500);
    }
  };

  const handleUndoArchive = async () => {
    const undo = archiveUndo;
    const unarchiveTask = window.electronAPI?.unarchiveTask;
    if (!undo || !unarchiveTask || undoingArchive) return;
    setUndoingArchive(true);
    try {
      await unarchiveTask(undo.taskId);
      if (archiveUndoTimeoutRef.current !== null) {
        window.clearTimeout(archiveUndoTimeoutRef.current);
        archiveUndoTimeoutRef.current = null;
      }
      setArchiveUndo(null);
      onTasksChanged();
      if (undo.wasSelected) onSelectTask(undo.taskId);
    } catch (error) {
      console.error("Failed to undo archive:", error);
      setArchiveUndo(null);
      setArchiveActionError("Could not undo. Find the session under Archived sessions.");
      if (pinActionErrorTimeoutRef.current !== null) {
        window.clearTimeout(pinActionErrorTimeoutRef.current);
      }
      pinActionErrorTimeoutRef.current = window.setTimeout(() => {
        setArchiveActionError(null);
      }, 4000);
    } finally {
      setUndoingArchive(false);
    }
  };

  useEffect(
    () => () => {
      if (archiveUndoTimeoutRef.current !== null) {
        window.clearTimeout(archiveUndoTimeoutRef.current);
      }
    },
    [],
  );

  const archivedSessionTitle = useCallback((task: Task) => getSidebarSessionTitle({ task }), []);
  const handleOpenRestoredSession = useCallback(
    (taskId: string) => {
      setShowArchivedSessions(false);
      onSelectTask(taskId);
    },
    [onSelectTask],
  );

  const toggleCollapse = (e: React.MouseEvent, taskId: string) => {
    e.stopPropagation();
    setCollapsedTasks((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) {
        next.delete(taskId);
      } else {
        next.add(taskId);
      }
      return next;
    });
  };

  const getStatusIndicator = (status: Task["status"], showCompletionAttention = false) => {
    if (isActiveSessionStatus(status)) {
      // A running session reads through its title's shimmer (task-item-running), not a spinner.
      return <span className="terminal-only">[~]</span>;
    }

    if (isAwaitingSessionStatus(status)) {
      return (
        <>
          <span className="terminal-only">[?]</span>
          <span className="modern-only">
            <span
              className="cli-session-indicator cli-session-indicator-awaiting"
              aria-hidden="true"
            />
          </span>
        </>
      );
    }

    switch (status) {
      case "completed":
        if (isCalm && !showCompletionAttention) {
          return (
            <MessageSquare
              className="calm-session-icon"
              size={14}
              strokeWidth={1.65}
              aria-hidden="true"
            />
          );
        }
        if (!showCompletionAttention) {
          return (
            <>
              <span className="terminal-only">[ ]</span>
              <span className="modern-only">
                <span
                  className="cli-session-indicator cli-session-indicator-invisible"
                  aria-hidden="true"
                />
              </span>
            </>
          );
        }
        return (
          <>
            <span className="terminal-only">[•]</span>
            <span className="modern-only">
              <span
                className="cli-session-indicator cli-session-indicator-completed"
                aria-hidden="true"
              />
            </span>
          </>
        );
      case "failed":
      case "cancelled":
        return null;
      default:
        return (
          <>
            <span className="terminal-only">[ ]</span>
            <span className="modern-only">
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="10" opacity="0.3"></circle>
              </svg>
            </span>
          </>
        );
    }
  };

  const getStatusClass = (status: Task["status"], showCompletionAttention = false) => {
    if (isActiveSessionStatus(status)) return "active";
    if (isAwaitingSessionStatus(status)) return "awaiting";
    if (status === "completed" && showCompletionAttention) return "completed";

    switch (status) {
      case "failed":
      case "cancelled":
        return "failed";
      default:
        return "";
    }
  };

  const getSubagentIcon = (task: Task) => {
    if (!task.parentTaskId) return null;
    const role = task.assignedAgentRoleId ? agentRoles.get(task.assignedAgentRoleId) : undefined;
    if (role?.icon) {
      const Icon = resolveTwinIcon(role.icon);
      return (
        <span title={role.displayName}>
          {/* The role's colour marks its icon; the name reads like any other row. */}
          <Icon
            className="cli-subagent-icon"
            size={14}
            strokeWidth={2}
            style={role.color ? { color: role.color } : undefined}
          />
        </span>
      );
    }
    if (task.agentType === "parallel") {
      return (
        <span title="Parallel agent">
          <Workflow
            className="cli-subagent-icon cli-subagent-icon-parallel"
            size={14}
            strokeWidth={2}
          />
        </span>
      );
    }
    return null;
  };

  const handleNewTask = () => {
    if (onNewSession) {
      onNewSession();
      return;
    }
    // Fallback: deselect current task to show the welcome/new task screen
    onSelectTask(null);
  };

  // The panel's primary button creates whatever the panel is showing: a bot on
  // the roster, a build on Build, otherwise a session.
  const primaryAction: { kind: "session" | "build" | "bot"; label: string; onClick: () => void } =
    !isDevicesActive && visibleSidebarTab === "bots"
      ? { kind: "bot", label: "New bot", onClick: () => setBotCreateOpen(true) }
      : activeDestinationId === "build"
        ? {
            kind: "build",
            label: "New build",
            onClick: () => window.dispatchEvent(new Event(BUILD_FOCUS_COMPOSER_EVENT)),
          }
        : { kind: "session", label: "New session", onClick: handleNewTask };

  const navigateDevicesSection = useCallback(
    (section: "overview" | "tasks" | "devices" | "apps" | "storage" | "alerts") => {
      window.dispatchEvent(new CustomEvent("devices:navigate", { detail: { section } }));
    },
    [],
  );

  const triggerDevicesAction = useCallback((action: "pairing") => {
    window.dispatchEvent(new CustomEvent("devices:action", { detail: { action } }));
  }, []);

  const remoteTasks = useMemo(() => tasks.filter((task) => !!task.targetNodeId), [tasks]);

  const remoteDeviceIds = useMemo(() => {
    const ids = new Set<string>();
    for (const task of remoteTasks) {
      if (task.targetNodeId) ids.add(task.targetNodeId);
    }
    return ids;
  }, [remoteTasks]);

  const remoteAttentionCount = useMemo(
    () =>
      remoteTasks.filter((task) => !task.parentTaskId && activityOf(task)?.category === "needs-you")
        .length,
    [activityOf, remoteTasks],
  );

  // Render a task node and its children recursively
  const renderTaskRow = (
    node: TaskTreeNode,
    rootIndex: number,
    depth: number = 0,
    isLast: boolean = true,
  ): React.ReactNode => {
    const { task, children } = node;
    const hasChildren = children.length > 0;
    const isCollapsed = effectiveCollapsedTasks.has(task.id);
    const isSubAgent = !!task.parentTaskId;

    // Tree connector prefix based on depth
    const treePrefix = depth > 0 ? (isLast ? "└─" : "├─") : "";
    const taskMode = depth === 0 ? getSessionMode(task) : null;
    const modeClass = taskMode && taskMode !== "standard" ? `session-mode-${taskMode}` : "";
    // Chat sessions and speculative workers (which report through their delivery gate) never
    // get an unread dot.
    const isSpeculative = isSpeculativeTask(task);
    const showCompletionAttention = isCompletionUnread(task);
    const activity = activityOf(task);
    const activityBesideTitle = showsActivityBesideTitle(activity, groupByActivity);
    const compactRunning =
      isCalm &&
      activityBesideTitle &&
      activity?.category === "running" &&
      activity.label === "Running";
    const resultSnippet =
      groupByActivity && !activity && !isSubAgent ? sidebarResultSnippet(task) : null;
    const identity = sidebarSessionIdentity(task);
    const detailLine = [activity && !activityBesideTitle && activity.label, identity, resultSnippet]
      .filter(Boolean)
      .join(" · ");
    // Rename, archive, tabs and windows belong to sessions of this computer.
    const onPairedComputer = Boolean(task.pairedComputer);
    const lastKnownStatus =
      task.pairedComputer?.online === false &&
      (isActiveSessionStatus(task.status) || isAwaitingSessionStatus(task.status))
        ? "completed"
        : task.status;
    const rowStatus =
      activity?.category === "needs-you"
        ? "paused"
        : activity?.category === "running"
          ? "executing"
          : lastKnownStatus;
    const limitWait = rowStatus === "failed" ? limitWaits.get(task.id) : undefined;
    // The main process refuses to archive a session with running work (it would keep going unseen).
    const archiveBlockedByRunningWork =
      (isActiveTaskStatus(task.status) && !isIdleFork(task)) || activity?.category === "running";
    const isAutomatedTask = isAutomatedSession(task);
    const sessionTitle = getSidebarSessionTitle(node);
    const sessionActions = !node.synthetic ? (
      <div className="task-item-actions cli-task-actions">
        <button
          type="button"
          className="task-item-more cli-more-btn"
          aria-haspopup="menu"
          aria-expanded={menuOpenTaskId === task.id}
          aria-controls={`task-menu-${task.id}`}
          aria-label={`Session actions for ${sessionTitle}`}
          onClick={(e) => handleMenuToggle(e, task.id)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" && menuOpenTaskId !== task.id) {
              event.preventDefault();
              setWorkspaceMenuOpenId(null);
              setMenuOpenTaskId(task.id);
            }
          }}
          ref={(el) => {
            if (el) {
              menuButtonRef.current.set(task.id, el);
            } else {
              menuButtonRef.current.delete(task.id);
            }
          }}
        >
          <EllipsisVertical size={16} strokeWidth={2.2} aria-hidden="true" />
        </button>
        {menuOpenTaskId === task.id &&
          createPortal(
            <div
              id={`task-menu-${task.id}`}
              className="task-item-menu sidebar-workspace-menu sidebar-session-menu"
              ref={menuRef}
              style={taskMenuPosition}
              role="menu"
              aria-label="Session actions"
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
            >
              {onOpenTaskInNewTab && !onPairedComputer && (
                <button
                  type="button"
                  className="sidebar-workspace-menu-option"
                  role="menuitem"
                  data-menu-option="open-in-new-tab"
                  onClick={(event) => {
                    event.stopPropagation();
                    setMenuOpenTaskId(null);
                    onOpenTaskInNewTab(task.id);
                  }}
                >
                  <AppWindow size={16} />
                  <span>Open in new tab</span>
                </button>
              )}
              {!task.parentTaskId && !task.agentConfig?.temporary && !onPairedComputer && (
                <SessionWindowMenuItem
                  taskId={task.id}
                  itemClassName="sidebar-workspace-menu-option"
                  iconSize={16}
                  onDone={() => setMenuOpenTaskId(null)}
                />
              )}
              {!onPairedComputer && (
                <button
                  type="button"
                  className="sidebar-workspace-menu-option"
                  role="menuitem"
                  data-menu-option="rename"
                  disabled={!hasHostMethod("renameTask")}
                  onClick={(event) => handleRenameClick(event, task)}
                >
                  <Pencil size={16} />
                  <span>Rename</span>
                </button>
              )}
              <button
                type="button"
                className="sidebar-workspace-menu-option"
                role="menuitem"
                data-menu-option="pin"
                disabled={!hasHostMethod("toggleTaskPin")}
                onClick={(event) => void handlePinClick(event, task)}
              >
                {task.pinned ? <PinOff size={16} /> : <Pin size={16} />}
                <span>{task.pinned ? "Unpin" : "Pin"}</span>
              </button>
              {!task.parentTaskId && (
                <SnoozeMenuItems
                  taskId={task.id}
                  itemClassName="sidebar-workspace-menu-option"
                  iconSize={16}
                  waiting={!snoozed.back.has(task.id) && sidebarSessionNeedsYou(node, activityOf)}
                  onDone={() => setMenuOpenTaskId(null)}
                />
              )}
              {!task.pinned && !task.parentTaskId && (
                <SessionSectionMenuItems
                  sections={sidebarSections.sections}
                  currentSectionId={sectionOfSession(sidebarSections, task.id)}
                  onMove={(sectionId) => {
                    setMenuOpenTaskId(null);
                    updateSidebarSections((current) =>
                      assignSessionToSection(current, task.id, sectionId),
                    );
                  }}
                  onCreate={(name) => {
                    setMenuOpenTaskId(null);
                    updateSidebarSections((current) => {
                      const added = addSidebarSection(current, name);
                      return added.id
                        ? assignSessionToSection(added.state, task.id, added.id)
                        : added.state;
                    });
                  }}
                />
              )}
              {!onPairedComputer && (
                <>
                  <div className="sidebar-workspace-menu-separator" role="separator" />
                  <button
                    type="button"
                    className="sidebar-workspace-menu-option sidebar-workspace-menu-option-danger"
                    role="menuitem"
                    data-menu-option="archive"
                    disabled={!hasHostMethod("archiveTask") || archiveBlockedByRunningWork}
                    title={archiveBlockedByRunningWork ? ARCHIVE_RUNNING_HINT : undefined}
                    onClick={(event) => void handleArchiveClick(event, task.id)}
                  >
                    <Archive size={16} />
                    <span>Archive</span>
                  </button>
                </>
              )}
            </div>,
            document.body,
          )}
      </div>
    ) : null;

    return (
      <div
        className={`task-item cli-task-item ${detailLine ? "cli-task-item-with-activity" : ""} ${highlightSelection && selectedTaskId === task.id ? "task-item-selected" : ""} ${isSubAgent ? "task-item-subagent" : ""} ${node.synthetic ? "task-item-group-root" : ""} ${modeClass} ${hasChildren ? "task-item-has-children" : ""} ${showCompletionAttention ? "task-completion-unread" : ""} ${isActiveSessionStatus(rowStatus) ? "task-item-running" : ""}`}
        data-task-id={node.synthetic ? undefined : task.id}
        onClick={(event) => {
          if (node.synthetic) return;
          if (renameTaskId === task.id) return;
          // Cmd/Ctrl-click opens the session in a tab behind this one; add Shift to switch to it.
          if (onOpenTaskInNewTab && (event.metaKey || event.ctrlKey)) {
            onOpenTaskInNewTab(task.id, { activate: event.shiftKey });
            return;
          }
          onSelectTask(task.id);
        }}
        onAuxClick={(event) => {
          if (event.button !== 1 || node.synthetic || !onOpenTaskInNewTab) return;
          event.preventDefault();
          onOpenTaskInNewTab(task.id);
        }}
        style={
          {
            "--cli-task-padding-left": `${8 + depth * 16}px`,
            // The sidebar panel indents by its own grid step (sidebar-panel.css).
            "--cli-task-depth": depth,
          } as React.CSSProperties
        }
        title={taskMode && taskMode !== "standard" ? SESSION_MODE_META[taskMode].label : undefined}
      >
        {/* Tree connector for sub-agents */}
        {depth > 0 && <span className="cli-tree-prefix">{treePrefix}</span>}

        <span className="cli-task-num">
          {depth === 0 ? String(rootIndex + 1).padStart(2, "0") : "··"}
        </span>

        <span
          className={`cli-task-status ${limitWait ? "" : getStatusClass(rowStatus, showCompletionAttention)}`}
          title={
            compactRunning
              ? "Running"
              : limitWait
                ? describeUsageLimit(limitWait)
                : rowStatus === "failed"
                  ? "Failed"
                  : rowStatus === "cancelled"
                    ? "Cancelled"
                    : undefined
          }
          aria-hidden={compactRunning || limitWait ? undefined : true}
          role={compactRunning || limitWait ? "img" : undefined}
          aria-label={
            compactRunning ? "Running" : limitWait ? describeUsageLimit(limitWait) : undefined
          }
        >
          {compactRunning ? (
            <span className="cli-session-indicator calm-running-ring" />
          ) : limitWait ? (
            <Hourglass className="calm-session-icon" size={14} strokeWidth={1.65} />
          ) : (
            getStatusIndicator(rowStatus, false)
          )}
        </span>

        {task.pinned && (
          <span className="cli-task-pinned" title="Pinned">
            📌
          </span>
        )}

        {/* Lucide icon for sub-agents */}
        {getSubagentIcon(task)}

        {/* Speculative reproduce-and-fix worker: background run, not a user session */}
        {isSpeculative && (
          <span
            className="cli-task-speculative-badge"
            role="img"
            aria-label="Speculative fix"
            title="Speculative fix: a background run that stays silent unless it confirms a small fix"
          >
            <FlaskConical size={11} strokeWidth={2.2} aria-hidden="true" />
          </span>
        )}

        {/* Git branch indicator for worktree-isolated tasks */}
        {task.worktreeBranch && (
          <span
            className="cli-task-branch"
            title={task.worktreeBranch}
            style={{
              display: "inline-flex",
              alignItems: "center",
              marginRight: "4px",
              color: "var(--color-accent)",
              opacity: 0.7,
              flexShrink: 0,
            }}
          >
            <svg
              width="10"
              height="10"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
            >
              <line x1="6" y1="3" x2="6" y2="15" />
              <circle cx="18" cy="6" r="3" />
              <circle cx="6" cy="18" r="3" />
              <path d="M18 9a9 9 0 0 1-9 9" />
            </svg>
          </span>
        )}

        <div className="task-item-content cli-task-content">
          {renameTaskId === task.id ? (
            <input
              ref={renameInputRef}
              type="text"
              className="task-item-rename-input cli-rename-input"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => handleRenameKeyDown(e, task.id)}
              onBlur={() => handleRenameSubmit(task.id)}
              onClick={(e) => e.stopPropagation()}
            />
          ) : (
            <div className="cli-task-title-row">
              {/* The title is the keyboard/screen-reader target for selecting the
                  session; the row's click handler (via bubbling) does the selection, and
                  sibling controls stay outside this button so nothing interactive nests. */}
              <TaskTitleSelect
                synthetic={Boolean(node.synthetic)}
                current={highlightSelection && selectedTaskId === task.id}
              >
                {isSubAgent && task.assignedAgentRoleId ? (
                  <span
                    className="cli-task-title cli-task-title-with-agent cli-task-title-subagent-role"
                    title={sessionTitle}
                  >
                    {(() => {
                      const role = agentRoles.get(task.assignedAgentRoleId!);
                      const label = role
                        ? stripAllEmojis(role.displayName)
                        : stripAllEmojis(sessionTitle);
                      return <span className="cli-task-agent-name">{label}</span>;
                    })()}
                  </span>
                ) : isCalm ? (
                  <span className="cli-task-title" title={sessionTitle}>
                    {sessionTitle}
                  </span>
                ) : (
                  <SidebarWordBoundaryTitle
                    text={sessionTitle}
                    className="cli-task-title"
                    title={sessionTitle}
                  />
                )}
              </TaskTitleSelect>
              {activity && activityBesideTitle && !compactRunning && (
                <span className={`cli-task-activity beside-title ${activity.category ?? "queued"}`}>
                  {activity.label}
                </span>
              )}
              {hasChildren &&
                (() => {
                  const sessionCount = children.filter(
                    (child) => startedFromOf(child.task)?.taskId === task.id,
                  ).length;
                  const subagentCount = children.length - sessionCount;
                  const subagentLabel = `Multi-agent session with ${subagentCount} sub-agent${
                    subagentCount === 1 ? "" : "s"
                  }`;
                  const sessionLabel = `${sessionCount} session${
                    sessionCount === 1 ? "" : "s"
                  } started from here`;
                  const label = [sessionCount && sessionLabel, subagentCount && subagentLabel]
                    .filter(Boolean)
                    .join(". ");
                  // Child sessions read as rows of their own; only sub-agents are counted.
                  const subagentMark = subagentCount > 0 && (
                    <>
                      <Users size={12} strokeWidth={2} aria-hidden="true" />
                      {subagentCount}
                    </>
                  );
                  // One compact control marks the session as multi-agent and
                  // expands it; while a search or filter forces the tree open
                  // it is a plain marker.
                  if (hasSessionSearch || hasSessionStateFilter) {
                    return (
                      subagentMark && (
                        <span className="cli-task-subagent-count" title={subagentLabel}>
                          {subagentMark}
                        </span>
                      )
                    );
                  }
                  return (
                    <button
                      type="button"
                      className={`cli-task-subagent-count cli-subagent-toggle${
                        subagentMark ? "" : " sessions-only"
                      }`}
                      onClick={(e) => toggleCollapse(e, task.id)}
                      aria-expanded={!isCollapsed}
                      aria-label={`${isCollapsed ? "Show" : "Hide"} ${
                        sessionCount ? "sessions" : "subagents"
                      }. ${label}`}
                      title={`${label}. ${isCollapsed ? "Expand" : "Collapse"}`}
                    >
                      {subagentMark}
                      <ChevronRight
                        className="cli-subagent-toggle-chevron"
                        size={11}
                        strokeWidth={2.4}
                        aria-hidden="true"
                      />
                    </button>
                  );
                })()}
              <span className="cli-task-time-wrap">
                {showCompletionAttention && (
                  <span className="task-completion-unread-dot" aria-hidden="true" />
                )}
                {isAutomatedTask && (
                  <span
                    className="cli-task-automation-icon"
                    title="Automated task"
                    aria-label="Automated task"
                  >
                    <Repeat2 size={13} strokeWidth={2} />
                  </span>
                )}
                {sessionActions}
              </span>
            </div>
          )}
          {detailLine && renameTaskId !== task.id && (
            <div
              className={`cli-task-activity ${activity && !activityBesideTitle ? (activity.category ?? "queued") : "result"}`}
              title={identity || resultSnippet ? detailLine : undefined}
            >
              {detailLine}
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderWorkspaceMenu = (workspaceId: string): React.ReactNode => {
    const candidate = workspaceById.get(workspaceId);
    if (!candidate || workspaceMenuOpenId !== workspaceId) return null;
    const isPinned = workspaceNavSettings.pinnedWorkspaceIds.includes(workspaceId);

    return (
      <div
        className="task-item-menu sidebar-workspace-menu"
        role="menu"
        aria-label={`${getWorkspaceLabel(candidate)} project actions`}
        onClick={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
      >
        {isCalm && onNewProjectSession && (
          <button
            type="button"
            className="sidebar-workspace-menu-option"
            role="menuitem"
            data-menu-option="new-session"
            onClick={() => {
              setWorkspaceMenuOpenId(null);
              onNewProjectSession(candidate);
            }}
          >
            <SquarePen size={16} aria-hidden="true" />
            <span>New session</span>
          </button>
        )}
        {canContinueChats() && (
          <button
            type="button"
            className="sidebar-workspace-menu-option"
            role="menuitem"
            data-menu-option="continue-chat"
            onClick={() => {
              setWorkspaceMenuOpenId(null);
              requestContinueChat({
                project: { id: candidate.id, name: getWorkspaceLabel(candidate) },
              });
            }}
          >
            <History size={16} aria-hidden="true" />
            <span>Continue a chat…</span>
          </button>
        )}
        {((isCalm && onNewProjectSession) || canContinueChats()) && (
          <div className="sidebar-workspace-menu-separator" role="separator" />
        )}
        <button
          type="button"
          className="sidebar-workspace-menu-option"
          role="menuitem"
          data-menu-option="pin"
          disabled={!hasHostMethod("toggleTaskPin")}
          onClick={() => handleToggleWorkspacePin(workspaceId)}
        >
          {isPinned ? <PinOff size={16} /> : <Pin size={16} />}
          <span>{isPinned ? "Unpin" : "Pin"}</span>
        </button>
        <button
          type="button"
          className="sidebar-workspace-menu-option"
          role="menuitem"
          data-menu-option="edit"
          onClick={() => void handleEditWorkspace(candidate)}
        >
          <Pencil size={16} />
          <span>Edit</span>
        </button>
        {onOpenWorkspaceStudio && !candidate.isTemp && !isTempWorkspaceId(candidate.id) && (
          <button
            type="button"
            className="sidebar-workspace-menu-option"
            role="menuitem"
            data-menu-option="studio"
            onClick={() => {
              setWorkspaceMenuOpenId(null);
              onOpenWorkspaceStudio(candidate);
            }}
          >
            <PanelsTopLeft size={16} />
            <span>Open in Studio</span>
          </button>
        )}
        {onOpenWorkspacePlan && !candidate.isTemp && !isTempWorkspaceId(candidate.id) && (
          <button
            type="button"
            className="sidebar-workspace-menu-option"
            role="menuitem"
            data-menu-option="plan"
            onClick={() => {
              setWorkspaceMenuOpenId(null);
              onOpenWorkspacePlan(candidate);
            }}
          >
            <ListChecks size={16} />
            <span>Plan work</span>
          </button>
        )}
        <div className="sidebar-workspace-menu-separator" role="separator" />
        <button
          type="button"
          className="sidebar-workspace-menu-option sidebar-workspace-menu-option-disabled"
          role="menuitem"
          data-menu-option="section"
          disabled
          title="Sections are not available for folders yet"
        >
          <ListTree size={16} />
          <span>Section</span>
          <ChevronRight size={15} className="sidebar-workspace-menu-chevron" />
        </button>
        <button
          type="button"
          className="sidebar-workspace-menu-option"
          role="menuitem"
          data-menu-option="reveal"
          disabled={isBrowserHost}
          title={isBrowserHost ? "Open host folders from the desktop app" : undefined}
          onClick={() => void handleRevealWorkspace(candidate)}
        >
          <FolderOpen size={16} />
          <span>{showInFileManagerLabel()}</span>
        </button>
        {codeEditor && (
          <button
            type="button"
            className="sidebar-workspace-menu-option"
            role="menuitem"
            data-menu-option="editor"
            onClick={() => {
              setWorkspaceMenuOpenId(null);
              void openInCodeEditor({ workspacePath: candidate.path });
            }}
          >
            <CodeXml size={16} aria-hidden="true" />
            <span>Open in {codeEditor.name}</span>
          </button>
        )}
        <button
          type="button"
          className="sidebar-workspace-menu-option sidebar-workspace-menu-option-disabled"
          role="menuitem"
          data-menu-option="worktree"
          disabled
          title="Permanent worktrees are created from a session's worktree controls"
        >
          <GitBranch size={16} />
          <span>Create permanent worktree</span>
        </button>
        <div className="sidebar-workspace-menu-separator" role="separator" />
        <button
          type="button"
          className="sidebar-workspace-menu-option"
          role="menuitem"
          data-menu-option="archive"
          disabled={!hasHostMethod("archiveTask")}
          onClick={() => void handleArchiveWorkspace(workspaceId)}
        >
          <Archive size={16} />
          <span>Archive chats</span>
        </button>
        <div className="sidebar-workspace-menu-separator" role="separator" />
        <button
          type="button"
          className="sidebar-workspace-menu-option sidebar-workspace-menu-option-danger"
          role="menuitem"
          data-menu-option="remove"
          onClick={() => handleRemoveWorkspace(workspaceId)}
        >
          <X size={16} />
          <span>Remove project</span>
        </button>
      </div>
    );
  };

  // A result line under a finished session takes the same second line as an activity label.
  const sessionRowHeight = (row: SidebarVisibleRow): number =>
    getSidebarSessionRowHeight(
      row.node.task,
      activityOf,
      groupByActivity &&
        !row.node.task.parentTaskId &&
        sidebarResultSnippet(row.node.task) !== null,
      groupByActivity,
    );

  const renderSidebarVirtualRow = (row: SidebarVirtualRow): React.ReactNode => {
    if (row.kind === "date-header") {
      if (row.expanded === undefined) {
        return <div className="sidebar-date-group">{row.label}</div>;
      }
      const filtering = hasSessionSearch || hasSessionStateFilter;
      const toggle = (
        <button
          type="button"
          className="sidebar-date-group sidebar-date-group-toggle"
          aria-label={`${row.label} sessions`}
          aria-expanded={row.expanded}
          disabled={filtering}
          title={
            filtering
              ? "Groups stay open while searching or filtering sessions"
              : `${row.expanded ? "Collapse" : "Expand"} ${row.label} sessions`
          }
          onClick={() => handleToggleRecentGroup(row.label)}
        >
          <span>
            {row.label}
            {row.count !== undefined && ` ${row.count}`}
          </span>
          {row.expanded ? (
            <ChevronDown size={12} aria-hidden="true" />
          ) : (
            <ChevronRight size={12} aria-hidden="true" />
          )}
        </button>
      );
      if (row.label === NEEDS_YOU_GROUP_LABEL && onNextAttentionSession) {
        return (
          <div className="sidebar-attention-group">
            {toggle}
            <NextAttentionButton compact onNext={onNextAttentionSession} />
          </div>
        );
      }
      return toggle;
    }
    if (row.kind === "section-header" && row.userSectionId) {
      const sectionId = row.userSectionId;
      const index = sidebarSections.sections.findIndex((section) => section.id === sectionId);
      return (
        <SidebarSectionHeader
          name={row.label}
          filtering={isSessionListFiltered}
          count={row.count ?? 0}
          expanded={row.expanded !== false}
          first={index <= 0}
          last={index === sidebarSections.sections.length - 1}
          onToggle={() =>
            updateSidebarSections((current) => toggleSidebarSectionCollapsed(current, sectionId))
          }
          onRename={(name) =>
            updateSidebarSections((current) => renameSidebarSection(current, sectionId, name))
          }
          onMove={(delta) =>
            updateSidebarSections((current) => moveSidebarSection(current, sectionId, delta))
          }
          onRemove={() =>
            updateSidebarSections((current) => removeSidebarSection(current, sectionId))
          }
        />
      );
    }
    if (row.kind === "section-header") {
      return (
        <div
          ref={row.action === "add-workspace" ? workspaceSectionMenuRef : undefined}
          className="sidebar-navigation-section-header"
        >
          <span>{row.label}</span>
          {row.count !== undefined && (
            <span className="sidebar-navigation-section-count">{row.count}</span>
          )}
          {row.id === "section:needs-you" && onNextAttentionSession && (
            <NextAttentionButton compact onNext={onNextAttentionSession} />
          )}
          {row.action === "add-workspace" && (
            <>
              <button
                type="button"
                className={`sidebar-navigation-section-action ${workspaceSectionMenuOpen ? "active" : ""}`}
                onClick={(event) => {
                  event.stopPropagation();
                  setWorkspaceMenuOpenId(null);
                  setWorkspaceSectionMenuOpen((current) => !current);
                }}
                title="Organize projects"
                aria-label="Organize projects"
                aria-haspopup="menu"
                aria-expanded={workspaceSectionMenuOpen}
              >
                {isCalm ? (
                  <SlidersHorizontal size={14} aria-hidden="true" />
                ) : (
                  <EllipsisVertical size={16} strokeWidth={2.2} aria-hidden="true" />
                )}
              </button>
              {workspaceSectionMenuOpen && (
                <div
                  className="task-item-menu sidebar-workspace-section-menu"
                  role="menu"
                  aria-label="Project sidebar actions"
                  onClick={(event) => event.stopPropagation()}
                  onMouseDown={(event) => event.stopPropagation()}
                >
                  <button
                    type="button"
                    className="sidebar-workspace-menu-option"
                    role="menuitem"
                    data-menu-option="add-folder"
                    disabled={!hasHostMethod("createWorkspace")}
                    onClick={() => {
                      setWorkspaceSectionMenuOpen(false);
                      void handleAddWorkspace();
                    }}
                  >
                    <Folder size={16} />
                    <span>New project</span>
                  </button>
                  <button
                    type="button"
                    className="sidebar-workspace-menu-option"
                    role="menuitem"
                    data-menu-option="add-all"
                    onClick={handleAddAllWorkspaces}
                  >
                    <ListTree size={16} />
                    <span>Add all worked-on projects</span>
                  </button>
                  <div className="sidebar-workspace-menu-separator" role="separator" />
                  <button
                    type="button"
                    className="sidebar-workspace-menu-option sidebar-workspace-menu-option-danger"
                    role="menuitem"
                    data-menu-option="remove-all"
                    onClick={handleRemoveAllWorkspaces}
                    disabled={sidebarWorkspaceIds.size === 0}
                  >
                    <X size={16} />
                    <span>Remove all projects from sidebar</span>
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      );
    }
    if (row.kind === "workspace-empty") {
      return (
        <button
          type="button"
          className="sidebar-panel-row sidebar-add-folder"
          disabled={!hasHostMethods("createWorkspace", "listWorkspaces")}
          onClick={() => void handleAddWorkspace()}
        >
          <Folder size={16} aria-hidden="true" />
          {isBrowserHost ? "Add project" : "Add folder"}
        </button>
      );
    }
    if (row.kind === "workspace-session-action") {
      const label = row.expanded
        ? "Show less"
        : row.remainingCount > 0
          ? `Show more (${row.remainingCount})`
          : "Show more";
      return (
        <button
          type="button"
          className="sidebar-workspace-session-action"
          onClick={() => handleToggleWorkspaceSessionList(row.workspaceId)}
          aria-expanded={row.expanded}
          aria-label={`${label} sessions`}
        >
          <span>{label}</span>
        </button>
      );
    }
    if (row.kind === "workspace-header") {
      const workspaceMenuOpen = workspaceMenuOpenId === row.workspaceId;
      const project = workspaceById.get(row.workspaceId);
      return (
        <div
          className={`sidebar-workspace-node ${workspaceMenuOpen ? "sidebar-workspace-menu-open" : ""} ${row.current ? "current" : ""}`}
        >
          <div className="sidebar-workspace-row">
            <button
              type="button"
              className="sidebar-workspace-toggle"
              disabled={isSessionListFiltered}
              onClick={() => handleToggleWorkspaceExpanded(row.workspaceId)}
              aria-expanded={row.expanded}
              title={row.path || row.label}
            >
              <span className="sidebar-workspace-chevron" aria-hidden="true">
                {row.expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              </span>
              <span
                className={`sidebar-workspace-icon sidebar-tint-${projectTints.get(row.workspaceId) ?? 0}`}
                aria-hidden="true"
              >
                {row.expanded ? <FolderOpen size={16} /> : <Folder size={16} />}
              </span>
              <span className="sidebar-workspace-label">{row.label}</span>
              {row.current && (
                <span className="sidebar-workspace-current-dot" aria-label="Current project" />
              )}
            </button>
            <div
              className="sidebar-workspace-actions"
              ref={workspaceMenuOpen ? workspaceMenuRef : undefined}
            >
              {!isCalm && project && onNewProjectSession && (
                <button
                  type="button"
                  className="sidebar-project-new"
                  title={`New session in ${row.label}`}
                  aria-label={`New session in ${row.label}`}
                  onClick={() => {
                    setWorkspaceMenuOpenId(null);
                    onNewProjectSession(project);
                  }}
                >
                  <Plus size={16} aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                className="sidebar-workspace-more"
                aria-haspopup="menu"
                aria-expanded={workspaceMenuOpen}
                aria-label={`Project actions for ${row.label}`}
                onClick={(event) => {
                  event.stopPropagation();
                  setMenuOpenTaskId(null);
                  setWorkspaceMenuOpenId((current) =>
                    current === row.workspaceId ? null : row.workspaceId,
                  );
                }}
              >
                {isCalm ? (
                  <Ellipsis size={16} aria-hidden="true" />
                ) : (
                  <EllipsisVertical size={16} strokeWidth={2.2} />
                )}
              </button>
              {renderWorkspaceMenu(row.workspaceId)}
            </div>
          </div>
        </div>
      );
    }
    if (row.kind === "work-link") {
      const more = `${row.hidden.toLocaleString("en-US")} more ${row.hidden === 1 ? "session" : "sessions"}`;
      return (
        <button
          type="button"
          className={`sidebar-work-link${row.active ? " active" : ""}`}
          onClick={() => onNavigate?.("work")}
          aria-current={row.active ? "page" : undefined}
          aria-label={`All work${row.hidden > 0 ? `, ${more}` : ""}${row.needsYou ? ", some need you" : ""}`}
        >
          <Layers size={15} aria-hidden="true" />
          <span className="sidebar-work-link-copy">
            <span className="sidebar-work-link-label">All work</span>
            {row.hidden > 0 && <span className="sidebar-work-link-summary">{more}</span>}
          </span>
          {row.needsYou && (
            <span
              className="cli-session-indicator cli-session-indicator-awaiting"
              aria-hidden="true"
            />
          )}
          {row.expanded ? (
            <ChevronDown size={13} aria-hidden="true" />
          ) : (
            <ChevronRight size={13} aria-hidden="true" />
          )}
        </button>
      );
    }
    if (row.kind === "load-more") {
      return (
        <button
          type="button"
          className={`task-list-load-more ${row.loading ? "loading" : "idle"}`}
          onClick={row.loading ? undefined : onLoadMoreTasks}
          disabled={row.loading || !onLoadMoreTasks}
          aria-busy={row.loading}
        >
          <span className="terminal-only">
            {row.loading ? "loading more..." : "load more sessions"}
          </span>
          <span className="modern-only">
            {row.loading ? "Loading more sessions..." : "Load more sessions"}
          </span>
        </button>
      );
    }

    return (
      <div
        className={`task-tree-node ${row.row.depth > 0 ? "task-tree-node-child" : ""} ${row.section === "automated" ? "task-tree-node-automated" : ""} ${menuOpenTaskId === row.row.node.task.id ? "task-item-menu-open" : ""}`}
      >
        {renderTaskRow(row.row.node, row.row.rootIndex, row.row.depth, row.row.isLast)}
      </div>
    );
  };

  return (
    <div className={`sidebar cli-sidebar sidebar-panel${isCalm ? " calm-sidebar" : ""}`}>
      {browserNotice && (
        <div className="sidebar-browser-host-notice" role="status">
          <span>{browserNotice}</span>
          <button type="button" aria-label="Dismiss notice" onClick={() => setBrowserNotice(null)}>
            <X size={14} />
          </button>
        </div>
      )}
      {newWorkspaceName !== null && (
        <div
          className="modal-overlay"
          onClick={() => !creatingWorkspace && setNewWorkspaceName(null)}
        >
          <form
            className="modal-content"
            role="dialog"
            aria-modal="true"
            aria-label="Create project"
            onClick={(event) => event.stopPropagation()}
            onSubmit={async (event) => {
              event.preventDefault();
              if (!newWorkspaceName.trim() || creatingWorkspace) return;
              setCreatingWorkspace(true);
              try {
                const added = await window.electronAPI.createWorkspace({
                  name: newWorkspaceName.trim(),
                  path: "",
                  permissions: {
                    read: true,
                    write: true,
                    delete: true,
                    network: true,
                    shell: false,
                  },
                });
                setSidebarWorkspaces((current) => [
                  added,
                  ...current.filter((item) => item.id !== added.id),
                ]);
                updateWorkspaceNavSettings((current) => ({
                  ...current,
                  visibleWorkspaceIds: [...new Set([...current.visibleWorkspaceIds, added.id])],
                  expandedWorkspaceIds: [...new Set([...current.expandedWorkspaceIds, added.id])],
                }));
                window.dispatchEvent(
                  new CustomEvent("cowork-browser-workspace-selected", { detail: added }),
                );
                setWorkspaceActionError(null);
                setNewWorkspaceName(null);
              } catch (error) {
                setWorkspaceActionError(
                  error instanceof Error ? error.message : "Could not create project",
                );
              } finally {
                setCreatingWorkspace(false);
              }
            }}
          >
            <h2>Create project</h2>
            <p>Your host will create a folder for this project.</p>
            <label>
              Project name
              <input
                autoFocus
                required
                maxLength={100}
                value={newWorkspaceName}
                onChange={(event) => setNewWorkspaceName(event.target.value)}
              />
            </label>
            {workspaceActionError && <p role="alert">{workspaceActionError}</p>}
            <div className="modal-actions">
              {hasBrowserHostFolderPicker() && (
                <button
                  type="button"
                  disabled={creatingWorkspace}
                  onClick={() => void handleChooseHostFolder()}
                >
                  Choose existing folder…
                </button>
              )}
              <button
                type="button"
                disabled={creatingWorkspace}
                onClick={() => setNewWorkspaceName(null)}
              >
                Cancel
              </button>
              <button type="submit" disabled={creatingWorkspace || !newWorkspaceName.trim()}>
                {creatingWorkspace ? "Creating…" : "Create project"}
              </button>
            </div>
          </form>
        </div>
      )}
      <div className="sidebar-panel-header">
        <div className="sidebar-panel-identity">
          <span className="sidebar-panel-mark" aria-hidden="true" />
          <span className="sidebar-panel-title">CoWork OS</span>
        </div>
        <div className="sidebar-panel-header-actions">{headerAccessory}</div>
      </div>
      {Boolean(pinnedPersonalApps?.length) && (
        <nav className="sidebar-app-pins" aria-label="Pinned personal apps">
          {pinnedPersonalApps?.map((app) => (
            <button
              type="button"
              className="sidebar-panel-row"
              key={app.id}
              onClick={() => onOpenPersonalApp?.(app.id)}
            >
              <AppWindow size={15} aria-hidden="true" />
              <span>{app.name}</span>
            </button>
          ))}
        </nav>
      )}
      <div className="sidebar-panel-primary">
        <button
          type="button"
          className="sidebar-panel-row sidebar-panel-new"
          onClick={primaryAction.onClick}
          data-action={primaryAction.kind}
          aria-label={primaryAction.kind === "session" ? "New session" : primaryAction.label}
        >
          <span className="sidebar-panel-new-badge" aria-hidden="true">
            {isCalm && primaryAction.kind === "session" ? (
              <SquarePen size={16} strokeWidth={1.85} />
            ) : (
              <Plus className="sidebar-panel-new-icon" size={14} strokeWidth={2.4} />
            )}
          </span>
          <span className="sidebar-panel-new-label">{primaryAction.label}</span>
        </button>
      </div>

      {isDevicesActive ? (
        <div className="devices-sidebar-panel">
          <div className="devices-sidebar-header">
            <div className="devices-sidebar-home">
              <button
                type="button"
                className="devices-sidebar-home-btn active"
                onClick={() => navigateDevicesSection("overview")}
              >
                <span className="devices-sidebar-home-icon">
                  <Server size={14} />
                </span>
                <span>Fleet Home</span>
                <span className="devices-sidebar-home-count">{remoteDeviceIds.size}</span>
              </button>
            </div>
            <div className="devices-sidebar-grid">
              <button
                type="button"
                className="devices-sidebar-link"
                onClick={() => triggerDevicesAction("pairing")}
              >
                <Server size={14} />
                <span>Pair remote</span>
                <strong>+</strong>
              </button>
              <button
                type="button"
                className="devices-sidebar-link"
                onClick={() => navigateDevicesSection("alerts")}
              >
                <Bell size={14} />
                <span>Attention queue</span>
                <strong>{remoteAttentionCount}</strong>
              </button>
              <button
                type="button"
                className="devices-sidebar-link"
                onClick={() => navigateDevicesSection("apps")}
              >
                <AppWindow size={14} />
                <span>Setup inbox</span>
              </button>
              <button
                type="button"
                className="devices-sidebar-link"
                onClick={() => navigateDevicesSection("storage")}
              >
                <HardDrive size={14} />
                <span>Isolation check</span>
              </button>
            </div>
          </div>

          <div className="devices-sidebar-subhead">
            <span>Observer</span>
            <button
              type="button"
              className="devices-sidebar-sort"
              onClick={() => navigateDevicesSection("alerts")}
            >
              Attention {remoteAttentionCount > 0 ? `(${remoteAttentionCount})` : ""}
            </button>
          </div>

          {/* Each observer reads as a roster row: what it watches, then its state.
              The longer explanation is the tooltip. */}
          <div className="devices-sidebar-list">
            <button
              type="button"
              className="devices-sidebar-item"
              onClick={() => navigateDevicesSection("tasks")}
              title="Launch and supervise work happening on paired remotes."
            >
              <span className="devices-sidebar-item-icon" aria-hidden="true">
                <Rows3 size={15} />
              </span>
              <span className="devices-sidebar-item-copy">
                <span className="devices-sidebar-item-label">Execution lane</span>
                <span className="devices-sidebar-item-status">
                  {remoteTasks.length > 0
                    ? `${remoteTasks.length} remote ${remoteTasks.length === 1 ? "run" : "runs"} in view`
                    : "No remote runs yet"}
                </span>
              </span>
            </button>
            <button
              type="button"
              className="devices-sidebar-item"
              onClick={() => triggerDevicesAction("pairing")}
              title="Separate work, personal, archive, or automation machines without mixing disks."
            >
              <span className="devices-sidebar-item-icon" aria-hidden="true">
                <Server size={15} />
              </span>
              <span className="devices-sidebar-item-copy">
                <span className="devices-sidebar-item-label">Fleet shape</span>
                <span className="devices-sidebar-item-status">
                  {remoteDeviceIds.size > 0
                    ? `${remoteDeviceIds.size} ${remoteDeviceIds.size === 1 ? "remote" : "remotes"} paired or active`
                    : "Start with your first remote"}
                </span>
              </span>
            </button>
            <button
              type="button"
              className="devices-sidebar-item"
              onClick={() => navigateDevicesSection("alerts")}
              title="Approvals, failed app connections, and offline remotes surface here."
            >
              <span className="devices-sidebar-item-icon" aria-hidden="true">
                <Bell size={15} />
              </span>
              <span className="devices-sidebar-item-copy">
                <span className="devices-sidebar-item-label">Observer feed</span>
                <span className="devices-sidebar-item-status">
                  {remoteAttentionCount > 0
                    ? `${remoteAttentionCount} ${remoteAttentionCount === 1 ? "issue" : "issues"} waiting`
                    : "Observer is quiet"}
                </span>
              </span>
              {remoteAttentionCount > 0 && (
                <span className="devices-sidebar-item-attention" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      ) : (
        <>
          {visibleSidebarTab === "bots" ? (
            <BotsPane
              workspaceId={workspace?.id}
              roles={botRoles}
              tasks={botTasks}
              selectedTaskId={highlightSelection ? selectedTaskId : null}
              selectedConversationProjection={selectedBotConversationProjection}
              conversationProjections={botConversationProjections}
              isLoading={isLoadingBots}
              error={botsError}
              onRetry={() => void loadAgentRoles()}
              onSelectTask={onSelectTask}
              onOpenBot={onOpenBot}
              onOpenBotMemory={
                hasHostMethods(
                  "listMemoryItems",
                  "getMemorySettings",
                  "getMemoryFeaturesSettings",
                  "getRecentMemories",
                )
                  ? onOpenBotMemory
                  : undefined
              }
              onReopenBot={onReopenBot}
              onOpenAgents={browserAction(
                ["listManagedAgents", "listManagedSessions"],
                onOpenAgents,
                "Agents",
              )}
              onBotCreated={handleBotCreated}
              createOpen={botCreateOpen}
              onCreateOpenChange={setBotCreateOpen}
              onBotUpdated={async (bot) => {
                setAgentRoles((current) => {
                  const next = new Map(current);
                  next.set(bot.id, { ...bot, color: bot.color || "#6366f1" });
                  return next;
                });
                await onBotUpdated?.(bot);
              }}
              onBotDeleted={async (botId) => {
                setAgentRoles((current) => {
                  const next = new Map(current);
                  next.delete(botId);
                  return next;
                });
                await onBotDeleted?.(botId);
              }}
            />
          ) : (
            <>
              {/* Sessions List Header */}
              <div className="sidebar-header-sessions">
                {(pinActionError || archiveActionError || workspaceActionError) && (
                  <div
                    className="cli-sidebar-error"
                    role="alert"
                    style={{ marginTop: "4px", marginLeft: "4px", marginRight: "4px" }}
                  >
                    {pinActionError || archiveActionError || workspaceActionError}
                  </div>
                )}
                {archiveUndo && (
                  <div className="sidebar-archive-undo" role="status">
                    <span>Session archived</span>
                    <button
                      type="button"
                      onClick={() => void handleUndoArchive()}
                      disabled={undoingArchive}
                    >
                      Undo
                    </button>
                  </div>
                )}

                <div className="sidebar-panel-search">
                  <label className="sidebar-sessions-search">
                    <span className="sidebar-search-icon-slot" aria-hidden="true">
                      <Search size={16} strokeWidth={1.75} />
                    </span>
                    <input
                      ref={sessionSearchInputRef}
                      type="search"
                      aria-label="Search sessions"
                      placeholder={
                        showArchivedSessions
                          ? "Search archived"
                          : isCalm
                            ? "Search sessions"
                            : "Filter sessions"
                      }
                      title={
                        hasMoreTasks
                          ? "Search loaded sessions by title, prompt, or ID. Load older sessions to search more history."
                          : "Search sessions by title, prompt, or ID"
                      }
                      value={sessionSearch}
                      onChange={(event) => setSessionSearch(event.target.value)}
                      onKeyDown={(event) => {
                        // In an empty field Escape is free to close the sidebar drawer.
                        if (event.key === "Escape" && sessionSearch) {
                          event.preventDefault();
                          setSessionSearch("");
                        }
                      }}
                    />
                    {isCalm && hasSessionStateFilter && (
                      <button
                        type="button"
                        className="sidebar-search-state-chip"
                        onClick={() => setSessionStateFilter("all")}
                        aria-label={`Clear filter: ${SESSION_STATE_FILTER_LABELS[sessionStateFilter]}`}
                        title="Show all sessions"
                      >
                        <span>{SESSION_STATE_FILTER_LABELS[sessionStateFilter]}</span>
                        <X size={11} strokeWidth={2.4} aria-hidden="true" />
                      </button>
                    )}
                    {sessionFilterPanelAvailable && (
                      <button
                        type="button"
                        className={`sidebar-panel-icon-btn sidebar-search-filter-btn${showSessionFilters || showArchivedSessions || hiddenComputerIds.size > 0 ? " active" : ""}`}
                        onClick={() => setShowSessionFilters((value) => !value)}
                        aria-pressed={showSessionFilters}
                        aria-label="Filter sessions"
                        title="Filter sessions"
                      >
                        <ListFilter size={16} strokeWidth={1.9} />
                      </button>
                    )}
                  </label>
                </div>

                {/* Focused mode keeps status filters visible while in use. */}
                <div
                  className="sidebar-session-state-filters"
                  role="group"
                  aria-label="Session status"
                  hidden={
                    isCalm ||
                    showArchivedSessions ||
                    (uiDensity === "focused" &&
                      !showSessionFilters &&
                      !hasSessionStateFilter &&
                      !hasSessionSearch)
                  }
                >
                  {SESSION_STATE_FILTERS.map(([filter, label]) => (
                    <button
                      key={filter}
                      type="button"
                      className={`sidebar-session-state-filter ${filter} ${sessionStateFilter === filter ? "active" : ""}`}
                      aria-pressed={sessionStateFilter === filter}
                      onClick={() => setSessionStateFilter(filter)}
                      title={
                        hasSessionSearch && filter !== "all"
                          ? `${label} sessions matching "${sessionSearch.trim()}"`
                          : undefined
                      }
                    >
                      <span>{label}</span>
                      {filter !== "all" && (
                        <span
                          className={`sidebar-session-state-count${sessionStateCounts[filter] === 0 ? " is-zero" : ""}`}
                        >
                          {sessionStateCounts[filter]}
                        </span>
                      )}
                    </button>
                  ))}
                </div>

                {/* The counts and list above are scoped to the search. Say so,
                    or a running session hidden by an old query reads as
                    "Running 0". */}
                {hasSessionSearch && (
                  <div className="sidebar-session-search-scope" role="status">
                    <span>Showing matches for “{sessionSearch.trim()}”</span>
                    <button
                      type="button"
                      aria-label="Clear session search"
                      onClick={() => {
                        setSessionSearch("");
                        sessionSearchInputRef.current?.focus();
                      }}
                    >
                      Clear
                    </button>
                  </div>
                )}

                {/* Stopped sessions are only hidden in focused density; every
                    density can open the archived sessions. */}
                {sessionFilterPanelAvailable && showSessionFilters && (
                  <div className="sidebar-session-filter-panel">
                    {isCalm && (
                      <div
                        className="sidebar-session-filter-status"
                        role="group"
                        aria-label="Session status"
                      >
                        {SESSION_STATE_FILTERS.map(([filter, label]) => (
                          <button
                            key={filter}
                            type="button"
                            className={`sidebar-session-filter-option ${filter} ${sessionStateFilter === filter ? "active" : ""}`}
                            aria-pressed={sessionStateFilter === filter}
                            onClick={() => {
                              setSessionStateFilter(filter);
                              setShowSessionFilters(false);
                            }}
                          >
                            <span>{label}</span>
                            {filter !== "all" && sessionStateCounts[filter] > 0 && (
                              <span className="sidebar-session-state-count">
                                {sessionStateCounts[filter]}
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                    {uiDensity === "focused" && (
                      <button
                        type="button"
                        className={`sidebar-session-filter-option ${showFailedSessions ? "active" : ""}`}
                        onClick={() => setShowFailedSessions((value) => !value)}
                        aria-pressed={showFailedSessions}
                        disabled={failedSessionCount === 0}
                      >
                        <span>Show stopped sessions</span>
                        {failedSessionCount > 0 && <span>{failedSessionCount}</span>}
                      </button>
                    )}
                    <button
                      type="button"
                      className={`sidebar-session-filter-option ${groupByActivity ? "active" : ""}`}
                      onClick={() => {
                        handleToggleGroupByActivity();
                        setShowSessionFilters(false);
                      }}
                      aria-pressed={groupByActivity}
                      title="Sessions that need you first, then by day across projects, with each result"
                    >
                      <span>Group by activity</span>
                    </button>
                    {pairedComputers.length > 0 &&
                      [
                        { id: THIS_COMPUTER, name: "this computer" },
                        ...pairedComputers.map(({ id, name }) => ({ id, name })),
                      ].map(({ id, name }) => {
                        const shown = !hiddenComputerIds.has(id);
                        return (
                          <button
                            key={id}
                            type="button"
                            className={`sidebar-session-filter-option ${shown ? "active" : ""}`}
                            aria-pressed={shown}
                            // One computer's sessions always stay listed.
                            disabled={shown && hiddenComputerIds.size === pairedComputers.length}
                            onClick={() => handleToggleComputer(id)}
                            title={`Show the sessions on ${name}`}
                          >
                            <span className="sidebar-session-filter-computer">On {name}</span>
                          </button>
                        );
                      })}
                    {canShowArchivedSessions && (
                      <button
                        type="button"
                        className={`sidebar-session-filter-option sidebar-session-filter-archived ${showArchivedSessions ? "active" : ""}`}
                        onClick={() => {
                          setShowArchivedSessions((value) => !value);
                          setShowSessionFilters(false);
                        }}
                        aria-pressed={showArchivedSessions}
                      >
                        <span>Archived</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* The session list stays mounted underneath, so closing the
                  archived view returns to the same scroll position. */}
              {showArchivedSessions && (
                <div className="task-list cli-task-list">
                  <SidebarArchivedSessions
                    normalizedSearch={normalizedSessionSearch}
                    workspaces={sidebarWorkspaces}
                    titleFor={archivedSessionTitle}
                    onClose={() => setShowArchivedSessions(false)}
                    onUnarchived={onTasksChanged}
                    onOpenRestored={handleOpenRestoredSession}
                  />
                </div>
              )}

              {/* Sessions Scrollable List */}
              <div
                className={`task-list cli-task-list ${useVirtualizedTaskRows ? "task-list-virtualized" : ""}`}
                ref={taskListRef}
                hidden={showArchivedSessions}
              >
                <>
                  {!hasSessionResults && (hasSessionSearch || hasSessionStateFilter) && (
                    <div className="sidebar-session-filter-empty" role="status">
                      <p>
                        {hasSessionSearch
                          ? "No matching sessions"
                          : sessionStateFilter === "running"
                            ? "No running sessions"
                            : "No sessions need you"}
                      </p>
                      <span>
                        {hasMoreTasks
                          ? "Load older sessions to search more history."
                          : hasSessionSearch
                            ? "Try a different title, prompt, or session ID."
                            : "Choose All to see your other sessions."}
                      </span>
                    </div>
                  )}
                  {sidebarVirtualRows.length === 0 ? (
                    isLoadingSessions && !hasSessionSearch && !hasSessionStateFilter ? (
                      <div className="sidebar-session-skeleton" aria-label="Loading sessions">
                        <span className="sidebar-session-skeleton-line" />
                        <span className="sidebar-session-skeleton-line" />
                        <span className="sidebar-session-skeleton-line" />
                      </div>
                    ) : hasSessionSearch || hasSessionStateFilter || hasSessionResults ? null : (
                      <div
                        className={`sidebar-empty cli-empty ${uiDensity === "focused" ? "sidebar-empty-focused" : ""}`}
                      >
                        <pre className="cli-tree terminal-only">{`├── (no sessions yet)
└── ...`}</pre>
                        {uiDensity === "focused" ? (
                          <div className="sidebar-empty-message">
                            <EyeOff size={32} style={{ opacity: 0.3 }} />
                            <p>Your conversations will appear here</p>
                            <span>Start a new session to get going</span>
                          </div>
                        ) : (
                          <p className="cli-hint">
                            <span className="terminal-only"># start a new session above</span>
                            <span className="modern-only">Start a new session to begin</span>
                          </p>
                        )}
                      </div>
                    )
                  ) : useVirtualizedTaskRows ? (
                    <VirtualList
                      items={sidebarVirtualRows}
                      getItemKey={(row) => {
                        if (row.kind === "task")
                          return `${row.section ?? "user"}:${row.row.node.task.id}`;
                        return row.id;
                      }}
                      getItemHeight={(row) =>
                        row.kind === "section-header"
                          ? SIDEBAR_SECTION_HEADER_HEIGHT
                          : row.kind === "workspace-empty"
                            ? SIDEBAR_WORKSPACE_EMPTY_HEIGHT
                            : row.kind === "workspace-session-action"
                              ? SIDEBAR_WORKSPACE_SESSION_ACTION_HEIGHT
                              : row.kind === "workspace-header"
                                ? SIDEBAR_WORKSPACE_HEADER_HEIGHT
                                : row.kind === "date-header"
                                  ? uiDensity === "focused"
                                    ? SIDEBAR_FOCUSED_DATE_HEADER_HEIGHT
                                    : SIDEBAR_DATE_HEADER_HEIGHT
                                  : row.kind === "load-more"
                                    ? SIDEBAR_LOAD_MORE_HEIGHT
                                    : row.kind === "work-link"
                                      ? SIDEBAR_WORK_LINK_HEIGHT
                                      : sessionRowHeight(row.row)
                      }
                      renderItem={(row) => renderSidebarVirtualRow(row)}
                      estimatedItemHeight={
                        uiDensity === "focused" ? SIDEBAR_FOCUSED_ITEM_HEIGHT : SIDEBAR_ITEM_HEIGHT
                      }
                      overscan={10}
                      enabled
                      suppressAutoScrollOnItemsChange
                      className="sidebar-virtual-list"
                      style={{ height: "100%" }}
                      role="list"
                      onScrollNearEnd={
                        hasSessionSearch || hasSessionStateFilter ? undefined : onLoadMoreTasks
                      }
                    />
                  ) : (
                    sidebarVirtualRows.map((row) => (
                      <div
                        key={
                          row.kind === "task"
                            ? `${row.section ?? "user"}:${row.row.node.task.id}`
                            : row.id
                        }
                      >
                        {renderSidebarVirtualRow(row)}
                      </div>
                    ))
                  )}
                </>
              </div>

              {/* Sidebar notification area: add new notices in sidebar/SidebarNotices.tsx. */}
              <SidebarNotices onStartNewSession={handleNewTask} workspaceId={workspace?.id} />

              {showAutomatedDrawer && (
                <section className="sidebar-automated-section" aria-label="Automated sessions">
                  <button
                    type="button"
                    className="automated-folder-header"
                    onClick={() => setAutomatedFolderCollapsed((value) => !value)}
                    aria-expanded={!automatedFolderCollapsed}
                    aria-controls="sidebar-automated-sessions"
                  >
                    <Workflow className="automated-folder-icon" size={16} aria-hidden="true" />
                    <span className="automated-folder-copy">
                      <span className="automated-folder-label">Automated sessions</span>
                      <span className="automated-folder-summary">
                        {automatedStateCounts.running > 0 || automatedStateCounts["needs-you"] > 0
                          ? [
                              automatedStateCounts.running > 0
                                ? `${automatedStateCounts.running} running`
                                : "",
                              automatedStateCounts["needs-you"] > 0
                                ? `${automatedStateCounts["needs-you"]} needs you`
                                : "",
                            ]
                              .filter(Boolean)
                              .join(" · ")
                          : `${automatedStateCounts.all} ${automatedStateCounts.all === 1 ? "session" : "sessions"}`}
                      </span>
                    </span>
                    {automatedStateCounts["needs-you"] > 0 && (
                      <span
                        className="cli-session-indicator cli-session-indicator-awaiting"
                        aria-hidden="true"
                      />
                    )}
                    <ChevronRight
                      className="automated-folder-chevron"
                      size={13}
                      aria-hidden="true"
                    />
                  </button>
                  {!automatedFolderCollapsed && (
                    <div
                      id="sidebar-automated-sessions"
                      className="sidebar-automated-list"
                      style={{ height: `min(32vh, ${automatedListHeight}px)` }}
                    >
                      {automatedTaskRows.length > SIDEBAR_VIRTUALIZATION_MIN_ROWS ? (
                        <VirtualList
                          items={automatedTaskRows}
                          getItemKey={(row) => row.node.task.id}
                          getItemHeight={(row) =>
                            getSidebarSessionRowHeight(
                              row.node.task,
                              activityOf,
                              false,
                              groupByActivity,
                            )
                          }
                          renderItem={(row) =>
                            renderTaskRow(row.node, row.rootIndex, row.depth, row.isLast)
                          }
                          estimatedItemHeight={SIDEBAR_FOCUSED_ITEM_HEIGHT}
                          overscan={5}
                          enabled
                          suppressAutoScrollOnItemsChange
                          className="sidebar-virtual-list"
                          style={{ height: "100%" }}
                          role="list"
                        />
                      ) : (
                        automatedTaskRows.map((row) => (
                          <div
                            key={row.node.task.id}
                            className={`task-tree-node ${menuOpenTaskId === row.node.task.id ? "task-item-menu-open" : ""}`}
                          >
                            {renderTaskRow(row.node, row.rootIndex, row.depth, row.isLast)}
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

export const Sidebar = memo(SidebarComponent, areSidebarPropsEqual);
