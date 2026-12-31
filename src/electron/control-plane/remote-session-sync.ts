import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { classifyTaskActivity, isLocalTaskNode } from "../../shared/attention";
import { remoteTaskId } from "../../shared/remote-sessions";
import { isActiveTaskStatus } from "../../shared/task-status";
import { isTempWorkspaceId, type Task, type TaskEvent } from "../../shared/types";
import { TaskRepository, WorkspaceRepository } from "../database/repository-facades";
import { createLogger } from "../utils/logger";
import type { RemoteShadowRow } from "./control-plane-sql";
import { controlPlaneStatements } from "./control-plane-statement-port";
import { Methods } from "./protocol";
import {
  isRemoteLifecycleEvent,
  remoteEventType,
  storeRemoteSessions,
  withCurrentRun,
} from "./remote-task-shadow";
import { localWorkspaceFor, type RemoteWorkspaceRef } from "./remote-workspace-match";

const log = createLogger("RemoteSessions");

/** The most a computer returns at once. Older sessions stay there and are not listed here. */
const PAGE = 200;
/** Events keep the list current; this only catches what no event told of. */
const RESYNC_MS = 5 * 60 * 1000;
/** Sessions older than the page that still look unfinished here, looked up one by one. */
const MAX_LOOKUPS = 25;
/** Up to this many changed sessions are read one by one, more in one go. */
const READ_ONE_BY_ONE = 8;
const MAX_WAITING_SUB_AGENTS = 10;

/** What changes how a session is listed besides its run: its name, or something it asks. */
const LISTING_EVENTS = new Set([
  "task_title_updated",
  "approval_requested",
  "approval_granted",
  "approval_denied",
  "input_request_created",
  "input_request_resolved",
  "input_request_dismissed",
]);

export interface RemoteComputer {
  id: string;
  name: string;
  /** The node id its sessions are stored under here. */
  nodeId: string;
  /** Every node id an older version could have stored them under, including `nodeId`. */
  aliases: string[];
}

/** A session that waits for the person, as an alert about it needs it. */
export interface WaitingRemoteSession {
  computer: RemoteComputer;
  /** Its row here. A waiting sub-agent counts as the session that started it. */
  taskId: string;
  title: string;
  kind: "approval" | "question";
}

export interface RemoteSessionSyncDeps {
  getDatabase(): Database.Database | null;
  findComputer(deviceId: string): Promise<RemoteComputer | null>;
  isConnected(deviceId: string): boolean;
  request(deviceId: string, method: string, params?: unknown, timeoutMs?: number): Promise<unknown>;
  onChanged(change: { tasks?: Task[]; removedTaskIds?: string[] }): void;
  onWaiting(session: WaitingRemoteSession): void;
  onSettled(taskId: string): void;
}

interface KnownSession {
  rowId: string;
  title: string;
  parentTaskId?: string;
  waiting?: "approval" | "question";
}

interface Lookup {
  running: Promise<StoredSession | undefined>;
  again?: Promise<StoredSession | undefined>;
}

interface StoredSession {
  task: Task;
  stored: boolean;
}

interface ComputerState {
  timer?: ReturnType<typeof setInterval>;
  syncing?: Promise<void>;
  loading?: Promise<void>;
  /** Its stored sessions by the id they have on that computer. */
  sessions: Map<string, KnownSession>;
  /** Rows here of sessions that wait for the person, already announced. */
  waiting: Set<string>;
  /** Sessions that don't belong in this list, until the next full sync. */
  leftOut: Set<string>;
  lookups: Map<string, Lookup>;
  workspaces: RemoteWorkspaceRef[];
}

const waitsFor = (task: Task): KnownSession["waiting"] => {
  if (classifyTaskActivity(task)?.category !== "needs-you") return undefined;
  return task.terminalStatus === "awaiting_approval" ? "approval" : "question";
};

const rowAsTask = (row: RemoteShadowRow): Task =>
  ({
    id: row.id,
    title: row.title,
    status: row.status,
    terminalStatus: row.terminal_status ?? undefined,
    outcomeReason: row.outcome_reason ?? undefined,
    awaitingUserInputReasonCode: row.awaiting_user_input_reason_code ?? undefined,
    targetNodeId: row.target_node_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }) as Task;

/**
 * Whether a session belongs in this computer's list: one of that computer's own, not archived
 * there, and not a temporary one, which leaves nothing behind anywhere.
 */
const isListed = (task: Task) =>
  isLocalTaskNode(task.targetNodeId) && !task.sessionArchived && !task.agentConfig?.temporary;

const readTasks = (response: unknown): Task[] => {
  const tasks = (response as { tasks?: unknown } | undefined)?.tasks;
  return Array.isArray(tasks)
    ? tasks.filter((task): task is Task => typeof task?.id === "string" && task.id.trim() !== "")
    : [];
};

/**
 * Keeps the sessions of paired computers in this computer's list. A computer's whole list is read
 * when it connects and every few minutes after that; in between, its events have single sessions
 * read again. While it can't be reached, its sessions stay as they were.
 */
export class RemoteSessionSync {
  private readonly states = new Map<string, ComputerState>();

  constructor(private readonly deps: RemoteSessionSyncDeps) {}

  /** The computer can be reached: read its sessions now, and keep doing so. */
  start(deviceId: string): Promise<void> {
    const state = this.state(deviceId);
    clearInterval(state.timer);
    state.timer = setInterval(() => void this.sync(deviceId), RESYNC_MS);
    state.timer.unref?.();
    return this.sync(deviceId);
  }

  stop(deviceId: string): void {
    const state = this.states.get(deviceId);
    if (state) clearInterval(state.timer);
  }

  stopAll(): void {
    for (const deviceId of this.states.keys()) this.stop(deviceId);
    this.states.clear();
  }

  /** Read the computer's whole list. Calls while one is running share it. */
  sync(deviceId: string): Promise<void> {
    const state = this.state(deviceId);
    state.syncing ??= this.readList(deviceId, state)
      .catch((error) => log.warn(`Could not read the sessions of ${deviceId}:`, error))
      .finally(() => {
        state.syncing = undefined;
      });
    return state.syncing;
  }

  /** The computer is no longer paired: its sessions stay there and leave this list. */
  async forget(device: Pick<RemoteComputer, "id" | "nodeId">): Promise<void> {
    this.stop(device.id);
    const waiting = this.states.get(device.id)?.waiting ?? [];
    this.states.delete(device.id);
    const db = this.deps.getDatabase();
    if (!db) return;
    const removed = await new TaskRepository(db).deleteByTargetNodeIds([device.nodeId]);
    for (const rowId of waiting) this.deps.onSettled(rowId);
    if (removed.length > 0) this.deps.onChanged({ removedTaskIds: removed });
  }

  /** Store a session that was just started there. Returns its row here, or undefined. */
  async add(
    deviceId: string,
    task: Partial<Task> & { id: string },
    workspaceId: string,
  ): Promise<string | undefined> {
    const context = await this.open(deviceId);
    if (!context) return undefined;
    const { state, computer, db } = context;
    const [result] = await storeRemoteSessions(db, computer.nodeId, [{ workspaceId, task }]);
    if (result.result === "unrelated") return undefined;
    state.leftOut.delete(task.id);
    if (!state.sessions.has(task.id))
      state.sessions.set(task.id, { rowId: result.id, title: task.title ?? "" });
    await this.publish(db, computer, [result.id], []);
    return result.id;
  }

  /**
   * Take in an event of the computer. Returns it for a view of that session, with the state the
   * session really has, or undefined when it is not one of the listed sessions.
   */
  async readEvent(deviceId: string, received: TaskEvent): Promise<TaskEvent | undefined> {
    if (typeof received?.taskId !== "string" || typeof received.type !== "string") return undefined;
    // Events on their way to other computers are named by their eventId alone.
    const event = { ...received, id: received.id || received.eventId || randomUUID() };
    const context = await this.open(deviceId);
    if (!context || context.state.leftOut.has(event.taskId)) return undefined;
    const known = context.state.sessions.has(event.taskId);
    if (known && !isRemoteLifecycleEvent(event)) {
      if (LISTING_EVENTS.has(remoteEventType(event))) void this.refresh(deviceId, event.taskId);
      return event;
    }
    const current = await this.refresh(deviceId, event.taskId);
    if (!current?.stored) return undefined;
    return isRemoteLifecycleEvent(event) ? withCurrentRun(event, current.task) : event;
  }

  /**
   * Read one session again. A burst of events reads it at most twice: once now, and once more
   * after that for everything that came in between.
   */
  refresh(deviceId: string, taskId: string): Promise<StoredSession | undefined> {
    const { lookups } = this.state(deviceId);
    const lookup = lookups.get(taskId);
    if (lookup) {
      lookup.again ??= lookup.running.then(() => this.refresh(deviceId, taskId));
      return lookup.again;
    }
    const running = this.readOne(deviceId, taskId)
      .catch((error) => {
        log.warn(`Could not read a session of ${deviceId}:`, error);
        return undefined;
      })
      .finally(() => lookups.delete(taskId));
    lookups.set(taskId, { running });
    return running;
  }

  /** Whether the session, or a sub-agent working for it, waits for the person. */
  isWaiting(deviceId: string, taskId: string): boolean {
    const state = this.states.get(deviceId);
    const session = state?.sessions.get(taskId);
    return Boolean(state && session && state.waiting.has(session.rowId));
  }

  /** Sub-agents of a session that wait for the person, by their ids on that computer. */
  waitingSubAgents(deviceId: string, taskId: string): string[] {
    const state = this.states.get(deviceId);
    if (!state) return [];
    const root = state.sessions.get(taskId);
    return [...state.sessions]
      .filter(([id, session]) => {
        return id !== taskId && session.waiting && this.rootOf(state, session) === root;
      })
      .map(([id]) => id)
      .slice(0, MAX_WAITING_SUB_AGENTS);
  }

  private rootOf(state: ComputerState, session: KnownSession): KnownSession {
    let root = session;
    for (let depth = 0; root.parentTaskId && depth < 10; depth += 1) {
      const parent = state.sessions.get(root.parentTaskId);
      if (!parent) break;
      root = parent;
    }
    return root;
  }

  private state(deviceId: string): ComputerState {
    let state = this.states.get(deviceId);
    if (!state) {
      state = {
        sessions: new Map(),
        waiting: new Set(),
        leftOut: new Set(),
        lookups: new Map(),
        workspaces: [],
      };
      this.states.set(deviceId, state);
    }
    return state;
  }

  /** The computer, the database and what is stored, which is read from it the first time. */
  private async open(deviceId: string) {
    const db = this.deps.getDatabase();
    const computer = db && (await this.deps.findComputer(deviceId));
    if (!db || !computer) return undefined;
    const state = this.state(deviceId);
    state.loading ??= this.storedRows(db, computer).then((rows) => {
      for (const row of rows) {
        if (row.target_node_id === computer.nodeId) this.remember(state, rowAsTask(row), row);
      }
      state.waiting = new Set(this.waitingSessions(state).keys());
    });
    await state.loading.catch((error) => {
      state.loading = undefined;
      throw error;
    });
    return { db, computer, state };
  }

  private async storedRows(
    db: Database.Database,
    computer: RemoteComputer,
  ): Promise<RemoteShadowRow[]> {
    return (await controlPlaneStatements(db).unit("controlPlane_listRemoteShadows", [
      computer.aliases,
    ])) as RemoteShadowRow[];
  }

  private remember(state: ComputerState, task: Task, row: RemoteShadowRow): void {
    const parent = row.parent_task_id;
    state.sessions.set(remoteTaskId(task), {
      rowId: row.id,
      title: row.title,
      ...(parent
        ? { parentTaskId: remoteTaskId({ id: parent, targetNodeId: row.target_node_id }) }
        : {}),
      waiting: waitsFor(task),
    });
  }

  private async readList(deviceId: string, state: ComputerState): Promise<void> {
    if (!this.deps.isConnected(deviceId)) return;
    const context = await this.open(deviceId);
    if (!context) return;
    const { db, computer } = context;
    const before = await this.storedRows(db, computer);
    const [taskResponse, workspaceResponse] = await Promise.all([
      this.deps.request(deviceId, Methods.TASK_LIST, {
        limit: PAGE,
        offset: 0,
        includeArchived: false,
      }),
      this.deps.request(deviceId, Methods.WORKSPACE_LIST, undefined, 5000),
    ]);
    const page = readTasks(taskResponse);
    const workspaces = (workspaceResponse as { workspaces?: RemoteWorkspaceRef[] })?.workspaces;
    state.workspaces = Array.isArray(workspaces) ? workspaces : [];

    state.leftOut = new Set(page.filter((task) => !isListed(task)).map((task) => task.id));
    const pageIds = new Set(page.map((task) => task.id));
    const own = before.filter((row) => row.target_node_id === computer.nodeId);
    const byTaskId = new Map(own.map((row) => [remoteTaskId(rowAsTask(row)), row]));
    // Anything as recent as the page that is not on it was archived or deleted there.
    const oldest = page.length < PAGE ? 0 : Math.min(...page.map((task) => task.updatedAt || 0));
    for (const [taskId, row] of byTaskId)
      if (!pageIds.has(taskId) && row.updated_at >= oldest) state.leftOut.add(taskId);
    // The sessions it started go with it.
    const parents = new Map([...state.sessions].map(([id, known]) => [id, known.parentTaskId]));
    for (const task of page) parents.set(task.id, task.parentTaskId);
    for (const taskId of parents.keys())
      if (startedBy(parents, taskId, (id) => state.leftOut.has(id))) state.leftOut.add(taskId);

    const listed: Task[] = [];
    const lookUp: string[] = [];
    for (const task of page) {
      const parent = task.parentTaskId;
      if (state.leftOut.has(task.id)) continue;
      if (!parent || pageIds.has(parent) || state.sessions.has(parent)) listed.push(task);
      else if (isActiveTaskStatus(task.status) || waitsFor(task)) lookUp.push(task.id);
    }

    // An older version stored some under another name of this computer; they are stored anew.
    const listedIds = new Set(listed.map((task) => task.id));
    const renamed = before
      .filter((row) => row.target_node_id !== computer.nodeId && listedIds.has(row.id))
      .map((row) => row.id);

    const gone: string[] = [];
    for (const [taskId, row] of byTaskId) {
      if (listedIds.has(taskId)) continue;
      if (state.leftOut.has(taskId)) gone.push(taskId);
      else if (isActiveTaskStatus(row.status as Task["status"]) || waitsFor(rowAsTask(row)))
        lookUp.push(taskId);
    }
    if (renamed.length > 0) await this.remove(db, computer, renamed);
    const removed = await this.remove(
      db,
      computer,
      gone.map((taskId) => byTaskId.get(taskId)!.id),
    );
    for (const taskId of gone) state.sessions.delete(taskId);

    const changed = listed.filter((task) => isChanged(task, byTaskId.get(task.id)));
    const stored = await this.store(db, computer, state, changed);
    await this.publish(db, computer, stored, removed);
    this.announce(state, computer, own.length === 0);
    for (const taskId of lookUp.slice(0, MAX_LOOKUPS)) await this.refresh(deviceId, taskId);
  }

  private async readOne(deviceId: string, taskId: string): Promise<StoredSession | undefined> {
    const context = await this.open(deviceId);
    if (!context || !this.deps.isConnected(deviceId)) return undefined;
    const { db, computer, state } = context;
    let task: Task | undefined;
    try {
      const response = await this.deps.request(deviceId, Methods.TASK_GET, { taskId }, 10_000);
      task = (response as { task?: Task } | undefined)?.task;
    } catch (error) {
      if (!/task not found/i.test(error instanceof Error ? error.message : "")) throw error;
    }
    if (task && task.id !== taskId) return undefined;
    const parent = task?.parentTaskId;
    if (task && isListed(task) && parent && parent !== taskId && !state.sessions.has(parent))
      await this.refresh(deviceId, parent);
    if (!task || !isListed(task) || (parent && !state.sessions.has(parent))) {
      state.leftOut.add(taskId);
      if (!state.sessions.has(taskId)) return undefined;
      // The sessions it started go with it.
      const parents = new Map([...state.sessions].map(([id, known]) => [id, known.parentTaskId]));
      const gone = [...state.sessions].filter(([id]) =>
        startedBy(parents, id, (candidate) => candidate === taskId),
      );
      for (const [id] of gone) {
        state.sessions.delete(id);
        state.leftOut.add(id);
      }
      const rowIds = gone.map(([, known]) => known.rowId);
      await this.publish(db, computer, [], await this.remove(db, computer, rowIds));
      this.announce(state, computer);
      return undefined;
    }
    const stored = await this.store(db, computer, state, [task]);
    await this.publish(db, computer, stored, []);
    this.announce(state, computer);
    return { task, stored: stored.length > 0 };
  }

  /** Store what the computer reported. Returns the rows that changed. */
  private async store(
    db: Database.Database,
    computer: RemoteComputer,
    state: ComputerState,
    tasks: Task[],
  ): Promise<string[]> {
    if (tasks.length === 0) return [];
    const local = (await new WorkspaceRepository(db).findAll()).filter(
      (workspace) => !workspace.isTemp && !isTempWorkspaceId(workspace.id),
    );
    // Nothing can be listed before the first folder is added here.
    if (local.length === 0) return [];
    // The computer was removed while its sessions were being read.
    if (this.states.get(computer.id) !== state) return [];
    const sessions = tasks.map((task) => ({
      task,
      workspaceId: localWorkspaceFor(task.workspaceId, state.workspaces, local) ?? local[0].id,
    }));
    const results = await storeRemoteSessions(db, computer.nodeId, sessions);
    return results.flatMap(({ id, result }, index) => {
      if (result !== "stored") return [];
      const { task } = sessions[index];
      state.sessions.set(task.id, {
        rowId: id,
        title: task.title,
        parentTaskId: task.parentTaskId,
        waiting: waitsFor(task),
      });
      return [id];
    });
  }

  private async remove(
    db: Database.Database,
    computer: RemoteComputer,
    rowIds: string[],
  ): Promise<string[]> {
    if (rowIds.length === 0) return [];
    return new TaskRepository(db).deleteByTargetNodeIds(computer.aliases, rowIds);
  }

  private async publish(
    db: Database.Database,
    computer: RemoteComputer,
    storedIds: string[],
    removedTaskIds: string[],
  ): Promise<void> {
    const repo = new TaskRepository(db);
    const wanted = new Set(storedIds);
    const rows =
      storedIds.length > READ_ONE_BY_ONE
        ? (await repo.findByTargetNodeIds([computer.nodeId], PAGE)).filter((t) => wanted.has(t.id))
        : (await Promise.all(storedIds.map((id) => repo.findById(id)))).filter((task) => !!task);
    if (rows.length === 0 && removedTaskIds.length === 0) return;
    this.deps.onChanged({
      ...(rows.length > 0 ? { tasks: rows.map(withoutBody) } : {}),
      ...(removedTaskIds.length > 0 ? { removedTaskIds } : {}),
    });
  }

  /** Sessions that wait for the person by their row here, sub-agents as the one they belong to. */
  private waitingSessions(
    state: ComputerState,
  ): Map<string, Pick<KnownSession, "title" | "waiting">> {
    const waiting = new Map<string, Pick<KnownSession, "title" | "waiting">>();
    for (const session of state.sessions.values()) {
      if (!session.waiting) continue;
      const root = this.rootOf(state, session);
      if (!waiting.has(root.rowId))
        waiting.set(root.rowId, { title: root.title, waiting: session.waiting });
    }
    return waiting;
  }

  /** Tell once about each session that began to wait or was answered, on whichever computer. */
  private announce(state: ComputerState, computer: RemoteComputer, quietly = false): void {
    const now = this.waitingSessions(state);
    const before = state.waiting;
    state.waiting = new Set(now.keys());
    for (const rowId of before) if (!now.has(rowId)) this.deps.onSettled(rowId);
    // What waited before the computer was paired is counted, but is no news.
    if (quietly) return;
    for (const [taskId, { title, waiting }] of now) {
      if (!before.has(taskId))
        this.deps.onWaiting({ computer, taskId, title, kind: waiting ?? "question" });
    }
  }
}

/** Whether a session, or one it was started by, directly or not, matches. */
function startedBy(
  parents: ReadonlyMap<string, string | undefined>,
  taskId: string,
  matches: (taskId: string) => boolean,
): boolean {
  let id: string | undefined = taskId;
  for (let depth = 0; id && depth < 10; depth += 1) {
    if (matches(id)) return true;
    id = parents.get(id);
  }
  return false;
}

/** Whether what a computer reports differs from what is stored of it. */
function isChanged(task: Task, row: RemoteShadowRow | undefined): boolean {
  if (!row) return true;
  return (
    task.updatedAt !== row.updated_at ||
    (task.runRevision ?? 0) !== row.run_revision ||
    task.status !== row.status ||
    task.title !== row.title ||
    (task.terminalStatus ?? null) !== row.terminal_status ||
    (task.source ?? null) !== row.source ||
    Boolean(task.parentTaskId) !== Boolean(row.parent_task_id)
  );
}

/** As the sidebar lists a session: the opening words of its prompt instead of all of it. */
const withoutBody = (task: Task): Task => ({
  ...task,
  prompt: "",
  sidebarPromptPreview: task.prompt.slice(0, 160),
});
