import {
  classifyTaskActivity,
  sessionWaitReason,
  type AttentionItem,
} from "../../shared/attention";
import { hasWaitingForReplyError } from "../../shared/bot-lifecycle";
import type { Task } from "../../shared/types";
import { getSidebarSessionTitle } from "../components/Sidebar";

/**
 * "In flight": every session that is running, waiting on the user, or blocked, grouped by
 * who is doing it. Status comes from the same rules as the sidebar and the shared queue
 * (classifyTaskActivity and the attention items), so this list never disagrees with them.
 */

/**
 * What a waiting item is waiting for, in the words the bot work view uses. That view reads
 * these too, so both surfaces say the same thing.
 */
export const WAITING_COPY = {
  approval: "Waiting for your approval",
  question: "Has a question for you",
  teammate: "Waiting on a teammate",
  dependency: "Waiting on a dependency",
  reconnect: "Waiting to reconnect",
  paused: "Paused — waiting for you",
  interrupted: "Interrupted — needs a decision to continue",
} as const;

/** `needs-you` waits on the user; `blocked` waits on someone or something else. */
export type InFlightState = "needs-you" | "blocked" | "running";

export interface InFlightItem {
  taskId: string;
  title: string;
  state: InFlightState;
  /** What it waits for; set only when it is not simply running. */
  detail?: string;
  /** In-flight sub-agents this session started, at any depth. */
  children: InFlightItem[];
  /** This item or one of its sub-agents needs the user. */
  needsYou: boolean;
  /** Latest activity, for ordering. */
  at: number;
}

export interface InFlightGroup {
  /** "you" for the user's own sessions, else the agent role id. */
  id: string;
  kind: "you" | "agent";
  name: string;
  /** The agent's icon value, for its avatar. */
  icon?: string;
  items: InFlightItem[];
  /** Sessions in the group, not counting sub-agent rows. */
  count: number;
  /** Sessions in the group that need the user. */
  needsYou: number;
}

export interface InFlightModel {
  /** Sessions in flight, not counting sub-agent rows. */
  total: number;
  groups: InFlightGroup[];
}

export interface InFlightAgent {
  name: string;
  icon?: string;
}

export const EMPTY_IN_FLIGHT: InFlightModel = { total: 0, groups: [] };

export const YOU_GROUP_ID = "you";

const STATE_RANK: Record<InFlightState, number> = { "needs-you": 0, blocked: 1, running: 2 };

/** Sessions shown by another surface: side chats and agent panel turns. */
function isOwnSurface(task: Task): boolean {
  return task.source === "side_chat" || task.source === "managed_agent_panel";
}

/** The first queue item per task: an approval or question outranks a plain waiting session. */
function decisionsByTask(attention: readonly AttentionItem[]): Map<string, AttentionItem> {
  const byTask = new Map<string, AttentionItem>();
  for (const item of attention) {
    if (!item.taskId) continue;
    if (item.kind !== "approval" && item.kind !== "question" && item.kind !== "session") continue;
    const existing = byTask.get(item.taskId);
    if (!existing || (existing.kind === "session" && item.kind !== "session")) {
      byTask.set(item.taskId, item);
    }
  }
  return byTask;
}

/** The line for a "needs you" label from classifyTaskActivity. */
function needsYouLine(label: string, task: Task): string {
  switch (label) {
    case "Approval needed":
      return WAITING_COPY.approval;
    case "Response needed":
      return sessionWaitReason(task) ?? label;
    case "Resume available":
      return WAITING_COPY.interrupted;
    case "Paused":
      return WAITING_COPY.paused;
    default:
      return label;
  }
}

function decisionLine(decision: AttentionItem, task: Task): string {
  if (decision.kind === "approval") return WAITING_COPY.approval;
  if (decision.kind === "question") {
    return decision.approvalDecision ? WAITING_COPY.approval : WAITING_COPY.question;
  }
  return decision.detail || needsYouLine(decision.state, task);
}

/** A bot conversation that handed the next turn to a teammate and waits for its reply. */
function waitsOnTeammate(task: Task): boolean {
  if (!task.agentConfig?.botConversation) return false;
  if (task.status !== "paused" && task.status !== "blocked" && task.status !== "interrupted") {
    return false;
  }
  return hasWaitingForReplyError(task.error);
}

/** The task's own state, or null when it is not in flight. */
export function inFlightStateOf(
  task: Task,
  decision: AttentionItem | undefined,
): Pick<InFlightItem, "state" | "detail"> | null {
  if (task.sessionArchived) return null;
  const activity = classifyTaskActivity(task);
  // Finished, queued and not-yet-started work is not in flight.
  if (!activity?.category) return null;
  if (decision) return { state: "needs-you", detail: decisionLine(decision, task) };
  if (waitsOnTeammate(task)) return { state: "blocked", detail: WAITING_COPY.teammate };
  if (activity.category === "needs-you") {
    return { state: "needs-you", detail: needsYouLine(activity.label, task) };
  }
  return { state: "running" };
}

function compareItems(a: InFlightItem, b: InFlightItem): number {
  if (a.needsYou !== b.needsYou) return a.needsYou ? -1 : 1;
  const byState = STATE_RANK[a.state] - STATE_RANK[b.state];
  if (byState !== 0) return byState;
  return b.at - a.at || a.taskId.localeCompare(b.taskId);
}

export function buildInFlight(input: {
  tasks: readonly Task[];
  attention: readonly AttentionItem[];
  agents: ReadonlyMap<string, InFlightAgent>;
}): InFlightModel {
  const byId = new Map(input.tasks.map((task) => [task.id, task]));
  const decisions = decisionsByTask(input.attention);

  // The top-level session a task belongs to: its furthest known ancestor.
  const rootOf = (task: Task): Task => {
    let current = task;
    const seen = new Set([current.id]);
    while (current.parentTaskId) {
      const parent = byId.get(current.parentTaskId);
      if (!parent || seen.has(parent.id)) break;
      seen.add(parent.id);
      current = parent;
    }
    return current;
  };

  const roots = new Map<string, InFlightItem>();
  const children = new Map<string, InFlightItem[]>();
  for (const task of input.tasks) {
    if (isOwnSurface(task)) continue;
    const state = inFlightStateOf(task, decisions.get(task.id));
    if (!state) continue;
    const item: InFlightItem = {
      taskId: task.id,
      title: getSidebarSessionTitle({ task, displayTitle: undefined }),
      ...state,
      children: [],
      needsYou: state.state === "needs-you",
      at: task.updatedAt || task.createdAt,
    };
    const root = rootOf(task);
    if (root.id === task.id) roots.set(task.id, item);
    else children.set(root.id, [...(children.get(root.id) ?? []), item]);
  }

  // Sub-agents still working keep their session in flight, even after its own turn ended.
  // The session row then says nothing of its own; its sub-agent rows say what they wait for.
  for (const [rootId, list] of children) {
    const root = byId.get(rootId);
    if (!root || roots.has(rootId) || root.sessionArchived || isOwnSurface(root)) continue;
    roots.set(rootId, {
      taskId: rootId,
      title: getSidebarSessionTitle({ task: root, displayTitle: undefined }),
      state: "running",
      children: [],
      needsYou: false,
      at: Math.max(...list.map((child) => child.at)),
    });
  }

  const groups = new Map<string, InFlightGroup>();
  for (const item of roots.values()) {
    const subAgents = (children.get(item.taskId) ?? []).sort(compareItems);
    const full: InFlightItem = {
      ...item,
      children: subAgents,
      needsYou: item.needsYou || subAgents.some((child) => child.needsYou),
      at: Math.max(item.at, ...subAgents.map((child) => child.at)),
    };
    const roleId = byId.get(item.taskId)?.assignedAgentRoleId;
    const agent = roleId ? input.agents.get(roleId) : undefined;
    const groupId = roleId && agent ? roleId : YOU_GROUP_ID;
    let group = groups.get(groupId);
    if (!group) {
      group =
        groupId === YOU_GROUP_ID || !agent
          ? { id: YOU_GROUP_ID, kind: "you", name: "You", items: [], count: 0, needsYou: 0 }
          : {
              id: groupId,
              kind: "agent",
              name: agent.name,
              ...(agent.icon ? { icon: agent.icon } : {}),
              items: [],
              count: 0,
              needsYou: 0,
            };
      groups.set(groupId, group);
    }
    group.items.push(full);
    group.count += 1;
    if (full.needsYou) group.needsYou += 1;
  }

  const ordered = [...groups.values()];
  for (const group of ordered) group.items.sort(compareItems);
  ordered.sort((a, b) => {
    if (a.needsYou > 0 !== b.needsYou > 0) return a.needsYou > 0 ? -1 : 1;
    if (a.kind !== b.kind) return a.kind === "you" ? -1 : 1;
    return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
  });
  const total = ordered.reduce((sum, group) => sum + group.count, 0);
  return total === 0 ? EMPTY_IN_FLIGHT : { total, groups: ordered };
}

function sameItem(a: InFlightItem, b: InFlightItem): boolean {
  return (
    a.taskId === b.taskId &&
    a.title === b.title &&
    a.state === b.state &&
    a.detail === b.detail &&
    a.needsYou === b.needsYou &&
    a.children.length === b.children.length &&
    a.children.every((child, index) => sameItem(child, b.children[index]))
  );
}

/**
 * Value equality for what the list draws (ignores `at`), so callers can keep one reference
 * while task updates change nothing visible.
 */
export function sameInFlight(a: InFlightModel, b: InFlightModel): boolean {
  if (a === b) return true;
  return (
    a.total === b.total &&
    a.groups.length === b.groups.length &&
    a.groups.every((group, index) => {
      const other = b.groups[index];
      return (
        group.id === other.id &&
        group.name === other.name &&
        group.icon === other.icon &&
        group.count === other.count &&
        group.needsYou === other.needsYou &&
        group.items.length === other.items.length &&
        group.items.every((item, itemIndex) => sameItem(item, other.items[itemIndex]))
      );
    })
  );
}
