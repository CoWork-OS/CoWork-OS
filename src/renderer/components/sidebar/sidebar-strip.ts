import { isSpeculativeTask } from "../../../shared/automated-task-detection";
import type { SidebarIconId } from "../../../shared/sidebar-icons";
import type { PairedComputer } from "../../../shared/remote-sessions";
import type { Task, Workspace } from "../../../shared/types";
import { computerOfSession, hiddenComputers } from "../../utils/paired-sessions";
import { withAttentionOverlay } from "../../utils/sidebar-session-state";
import {
  getSidebarSessionTitle,
  getSidebarWorkspaceSelection,
  isAutomatedSession,
  isSidebarRecentWorkspace,
  shouldShowTaskInSidebarSessions,
  type SidebarWorkspaceSettings,
} from "../Sidebar";
import { getStandInIcon } from "./sidebar-strip-icons";
import { getProjectTints, getSessionTints } from "./sidebar-tints";

/**
 * What the icon strip lists while the sidebar panel is hidden: the panel's projects, then the
 * sessions outside them that matter now.
 */

export type StripState = "needs-you" | "running" | "unread";

export interface StripSession {
  id: string;
  title: string;
  /** Shown until the model has picked an icon for the title. */
  standInIcon: SidebarIconId;
  tint: number;
  state: StripState | null;
  /** In words, for the tooltip and screen readers: "Response needed", "Running", "New result". */
  stateLabel: string | null;
  /** The open session, or the parent of an open sub-agent session. */
  current: boolean;
}

export interface StripProject {
  workspace: Workspace;
  label: string;
  tint: number;
  state: StripState | null;
  stateLabel: string | null;
  /** Holds the open session. */
  current: boolean;
  /** Newest first, at most STRIP_PROJECT_SESSION_LIMIT. */
  sessions: StripSession[];
}

export interface SidebarStrip {
  projects: StripProject[];
  sessions: StripSession[];
}

/** Finished sessions that keep an icon; pinned, waiting, running and unread ones always do. */
export const STRIP_RECENT_SESSION_LIMIT = 5;
export const STRIP_PROJECT_SESSION_LIMIT = 8;

const STATE_RANK: Record<StripState, number> = { "needs-you": 0, running: 1, unread: 2 };
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

const lastActivity = (task: Task) => task.updatedAt || task.createdAt;

/** The folders the panel lists as projects. */
export function getStripWorkspaces(
  workspaces: readonly Workspace[],
  settings: SidebarWorkspaceSettings,
): Workspace[] {
  const selected = getSidebarWorkspaceSelection(settings);
  return workspaces.filter(
    (workspace) => selected.has(workspace.id) && !isSidebarRecentWorkspace(workspace),
  );
}

export function buildSidebarStrip({
  tasks,
  workspaces,
  settings,
  selectedTaskId,
  attentionWaiting,
  unseenCompletedTaskIds,
  pairedComputers = [],
}: {
  tasks: readonly Task[];
  workspaces: readonly Workspace[];
  settings: SidebarWorkspaceSettings;
  /** The open session, or null while another view is shown. */
  selectedTaskId: string | null;
  attentionWaiting?: ReadonlyMap<string, string>;
  unseenCompletedTaskIds: readonly string[];
  pairedComputers?: readonly PairedComputer[];
}): SidebarStrip {
  const activityOf = withAttentionOverlay(attentionWaiting);
  const unseen = new Set(unseenCompletedTaskIds);
  const byId = new Map(tasks.map((task) => [task.id, task]));

  const rootOf = (task: Task): Task => {
    const seen = new Set<string>();
    let root = task;
    while (root.parentTaskId && !seen.has(root.id)) {
      seen.add(root.id);
      const parent = byId.get(root.parentTaskId);
      if (!parent) break;
      root = parent;
    }
    return root;
  };

  // A session waits or runs when it, or one of its sub-agents, does; waiting wins.
  const states = new Map<string, { state: StripState; label: string }>();
  for (const task of tasks) {
    const activity = activityOf(task);
    let own: { state: StripState; label: string } | null = null;
    if (activity?.category) own = { state: activity.category, label: activity.label };
    else if (
      // The panel's rule for its unread dot.
      !task.parentTaskId &&
      task.status === "completed" &&
      unseen.has(task.id) &&
      task.id !== selectedTaskId &&
      !isSpeculativeTask(task) &&
      !(
        task.agentConfig?.executionMode === "chat" &&
        task.agentConfig?.executionModeSource === "user"
      )
    ) {
      own = { state: "unread", label: "New result" };
    }
    if (!own) continue;
    const rootId = rootOf(task).id;
    const known = states.get(rootId);
    if (!known || STATE_RANK[own.state] < STATE_RANK[known.state]) states.set(rootId, own);
  }

  const openTask = selectedTaskId ? byId.get(selectedTaskId) : undefined;
  const openRootId = openTask ? rootOf(openTask).id : null;

  // A project's sessions are listed without icons, so theirs have no tint of their own.
  const toSession = (task: Task, tint = 0): StripSession => {
    const title = getSidebarSessionTitle({ task });
    const state = states.get(task.id);
    return {
      id: task.id,
      title,
      standInIcon: getStandInIcon(task),
      tint,
      state: state?.state ?? null,
      stateLabel: state?.label ?? null,
      current: task.id === openRootId,
    };
  };

  const hidden = hiddenComputers(settings.hiddenComputerIds, pairedComputers);
  const roots = tasks.filter(
    (task) =>
      !task.parentTaskId &&
      shouldShowTaskInSidebarSessions(task) &&
      !hidden.has(computerOfSession(task)),
  );

  const projectWorkspaces = getStripWorkspaces(workspaces, settings);
  const projectIds = new Set(projectWorkspaces.map((workspace) => workspace.id));
  const tints = getProjectTints(workspaces.filter((item) => !isSidebarRecentWorkspace(item)));
  const pinRank = (id: string) => {
    const index = settings.pinnedWorkspaceIds.indexOf(id);
    return index === -1 ? Number.MAX_SAFE_INTEGER : index;
  };
  // Pinned, then by name. The open project isn't moved first as in the panel: an icon is
  // found by where it sits.
  const projects = projectWorkspaces
    .map((workspace): StripProject => {
      const label = settings.labels[workspace.id]?.trim() || workspace.name;
      const own = roots
        .filter((task) => task.workspaceId === workspace.id && !task.pairedComputer)
        .sort((a, b) => lastActivity(b) - lastActivity(a));
      const top = own
        .map((task) => states.get(task.id))
        .filter((state) => state !== undefined)
        .sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state])[0];
      return {
        workspace,
        label,
        tint: tints.get(workspace.id) ?? 0,
        state: top?.state ?? null,
        stateLabel: top?.label ?? null,
        current: own.some((task) => task.id === openRootId),
        // Sessions that need something stay in reach even when many newer ones exist.
        sessions: [
          ...own.filter((task) => states.has(task.id)),
          ...own.filter((task) => !states.has(task.id)),
        ]
          .slice(0, STRIP_PROJECT_SESSION_LIMIT)
          .map((task) => toSession(task)),
      };
    })
    .sort(
      (a, b) =>
        pinRank(a.workspace.id) - pinRank(b.workspace.id) ||
        collator.compare(a.label, b.label) ||
        (a.workspace.id < b.workspace.id ? -1 : 1),
    );

  const loose = roots.filter(
    (task) => Boolean(task.pairedComputer) || !projectIds.has(task.workspaceId),
  );
  const always = loose.filter(
    (task) =>
      task.pinned ||
      task.id === openRootId ||
      states.get(task.id)?.state === "needs-you" ||
      (states.has(task.id) && !isAutomatedSession(task)),
  );
  const kept = new Set(always.map((task) => task.id));
  const recent = loose
    .filter(
      (task) =>
        !kept.has(task.id) &&
        !isAutomatedSession(task) &&
        task.status !== "failed" &&
        task.status !== "cancelled",
    )
    .sort((a, b) => lastActivity(b) - lastActivity(a))
    .slice(0, STRIP_RECENT_SESSION_LIMIT);
  // Ordered by creation, which never changes, so icons don't trade places while work runs.
  const listed = [...always, ...recent].sort(
    (a, b) =>
      Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) ||
      b.createdAt - a.createdAt ||
      (a.id < b.id ? -1 : 1),
  );
  const sessionTints = getSessionTints(listed.map((task) => task.id));
  const sessions = listed.map((task, index) => toSession(task, sessionTints[index]));

  return { projects, sessions };
}
