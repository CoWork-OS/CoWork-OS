import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Task, TaskEvent } from "../../../shared/types";
import { TaskStore, WorkspaceStore } from "../../database/repositories";
import { DatabaseManager } from "../../database/schema";
import {
  RemoteSessionSync,
  type RemoteSessionSyncDeps,
  type WaitingRemoteSession,
} from "../remote-session-sync";

const STUDIO = "studio";
const NODE = "remote-gateway:studio";

/** A paired computer with sessions of its own, as its gateway answers. */
class FakeComputer {
  sessions: Task[] = [];
  connected = true;
  calls: string[] = [];

  set(id: string, overrides: Partial<Task> = {}): Task {
    const before = this.sessions.find((task) => task.id === id);
    const next = {
      id,
      title: `Session ${id}`,
      prompt: `Do ${id}`,
      status: "completed",
      workspaceId: "their-folder",
      createdAt: 100,
      updatedAt: 100,
      ...before,
      ...overrides,
    } as Task;
    this.sessions = [next, ...this.sessions.filter((task) => task.id !== id)];
    return next;
  }

  request = async (_deviceId: string, method: string, params?: unknown): Promise<unknown> => {
    this.calls.push(method);
    if (method === "workspace.list")
      return { workspaces: [{ id: "their-folder", path: "/Shared/site/" }] };
    if (method === "task.list") {
      const { limit } = params as { limit: number };
      return { tasks: this.sessions.slice(0, limit).map((task) => ({ ...task })) };
    }
    const { taskId } = params as { taskId: string };
    const task = this.sessions.find((entry) => entry.id === taskId);
    if (!task) throw new Error(`Task not found: ${taskId}`);
    return { task: { ...task } };
  };
}

describe("RemoteSessionSync", () => {
  let dir: string;
  let manager: DatabaseManager;
  let tasks: TaskStore;
  let computer: FakeComputer;
  let sync: RemoteSessionSync;
  let changes: Array<{ tasks?: Task[]; removedTaskIds?: string[] }>;
  let waiting: WaitingRemoteSession[];
  let settled: string[];
  let folders: { main: string; site: string };
  const previousDir = process.env.COWORK_USER_DATA_DIR;

  const newSync = (overrides: Partial<RemoteSessionSyncDeps> = {}) =>
    new RemoteSessionSync({
      getDatabase: () => manager.getDatabase(),
      findComputer: async (id) =>
        id === STUDIO
          ? { id, name: "Studio", nodeId: NODE, aliases: [NODE, "studio-client", STUDIO] }
          : {
              id,
              name: "Laptop",
              nodeId: `remote-gateway:${id}`,
              aliases: [`remote-gateway:${id}`],
            },
      isConnected: () => computer.connected,
      request: computer.request,
      onChanged: (change) => changes.push(change),
      onWaiting: (session) => waiting.push(session),
      onSettled: (taskId) => settled.push(taskId),
      ...overrides,
    });

  const event = (taskId: string, type: string, payload: unknown = {}): TaskEvent =>
    ({
      id: `${taskId}-${type}`,
      taskId,
      type,
      timestamp: 1,
      schemaVersion: 2,
      payload,
    }) as TaskEvent;
  const rows = () => new Map(tasks.findAll(1000).map((task) => [task.id, task] as const));

  beforeEach(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cowork-remote-sessions-")));
    process.env.COWORK_USER_DATA_DIR = dir;
    manager = new DatabaseManager();
    const db = manager.getDatabase();
    tasks = new TaskStore(db);
    const permissions = { read: true, write: true, delete: false, network: false, shell: false };
    const add = (name: string, folder: string) =>
      new WorkspaceStore(db).create(name, folder, permissions).id;
    folders = { main: add("Main", path.join(dir, "main")), site: add("Site", "/Shared/site") };
    computer = new FakeComputer();
    changes = [];
    waiting = [];
    settled = [];
    sync = newSync();
  });

  afterEach(() => {
    vi.useRealTimers();
    sync.stopAll();
    manager.close();
    fs.rmSync(dir, { recursive: true, force: true });
    if (previousDir === undefined) delete process.env.COWORK_USER_DATA_DIR;
    else process.env.COWORK_USER_DATA_DIR = previousDir;
  });

  it("lists that computer's own sessions, in the folder with the same path here", async () => {
    computer.set("one");
    computer.set("elsewhere", { workspaceId: "unknown" });
    computer.set("child", { parentTaskId: "one" });
    computer.set("archived", { sessionArchived: true });
    computer.set("temporary", { agentConfig: { temporary: true } });
    computer.set("of-temporary", { parentTaskId: "temporary" });
    computer.set("of-a-third", { targetNodeId: "remote-gateway:third" });
    await sync.sync(STUDIO);

    expect([...rows().keys()].sort()).toEqual(["child", "elsewhere", "one"]);
    expect(rows().get("one")).toMatchObject({ workspaceId: folders.site, targetNodeId: NODE });
    expect(rows().get("child")).toMatchObject({ parentTaskId: "one" });
    expect([folders.main, folders.site]).toContain(rows().get("elsewhere")?.workspaceId);
    // The window gets the opening words, not whole prompts.
    expect(changes).toHaveLength(1);
    expect(changes[0].tasks?.find((task) => task.id === "one")).toMatchObject({
      prompt: "",
      sidebarPromptPreview: "Do one",
    });
  });

  it("stores and sends only what changed when the list is read again", async () => {
    for (let index = 0; index < 150; index += 1) computer.set(`s${index}`);
    await sync.sync(STUDIO);
    expect(changes[0].tasks).toHaveLength(150);
    await sync.sync(STUDIO);
    expect(changes).toHaveLength(1);
    computer.set("s7", { title: "Renamed", updatedAt: 200 });
    await sync.sync(STUDIO);
    expect(changes).toHaveLength(2);
    expect(changes[1].tasks?.map((task) => task.title)).toEqual(["Renamed"]);
    // The list and the folders, never one call per session.
    expect(computer.calls).toHaveLength(6);
  });

  it("removes what was archived or deleted there, and keeps older history", async () => {
    computer.set("old", { updatedAt: 5 });
    await sync.sync(STUDIO);
    // More than one page, so what isn't on it may simply be older.
    for (let index = 0; index < 210; index += 1)
      computer.set(`s${index}`, { updatedAt: 1000 + index });
    await sync.sync(STUDIO);
    expect(rows().has("old")).toBe(true);
    computer.set("s203", { sessionArchived: true });
    computer.sessions = computer.sessions.filter((task) => task.id !== "s204");
    await sync.sync(STUDIO);
    expect(changes.at(-1)?.removedTaskIds?.sort()).toEqual(["s203", "s204"]);
    expect(rows().has("s203")).toBe(false);
    expect(rows().has("old")).toBe(true);
  });

  it("removes the sub-agents of a session that was archived there with it", async () => {
    computer.set("root");
    computer.set("child", { parentTaskId: "root" });
    computer.set("grandchild", { parentTaskId: "child" });
    computer.set("kept");
    await sync.sync(STUDIO);
    expect(rows().size).toBe(4);
    // The list leaves out the archived session, but not what worked for it.
    const [root] = computer.sessions.filter((task) => task.id === "root");
    computer.sessions = computer.sessions.filter((task) => task !== root);
    await sync.sync(STUDIO);
    expect([...rows().keys()]).toEqual(["kept"]);

    computer.sessions.push(root);
    await sync.sync(STUDIO);
    expect(rows().get("grandchild")?.parentTaskId).toBe("child");
    computer.set("root", { sessionArchived: true });
    await sync.refresh(STUDIO, "root");
    expect([...rows().keys()]).toEqual(["kept"]);
  });

  it("doesn't list a sub-agent of a session that isn't stored here as a session", async () => {
    computer.set("lost", { parentTaskId: "nowhere", status: "executing" });
    computer.set("one");
    await sync.sync(STUDIO);
    expect([...rows().keys()]).toEqual(["one"]);
  });

  it("looks up older sessions that still look unfinished here", async () => {
    computer.set("long", { status: "executing", updatedAt: 5 });
    await sync.sync(STUDIO);
    computer.set("long", { status: "failed", updatedAt: 6 });
    // These push it off the page that is read.
    for (let index = 0; index < 200; index += 1)
      computer.set(`s${index}`, { updatedAt: 1000 + index });
    await sync.sync(STUDIO);
    expect(rows().get("long")?.status).toBe("failed");
  });

  it("keeps two computers and this one apart when their sessions have the same id", async () => {
    const here = tasks.create({
      title: "Here",
      prompt: "Here",
      status: "completed",
      workspaceId: folders.main,
    });
    computer.set(here.id, { title: "There" });
    await sync.sync(STUDIO);
    await sync.sync("laptop");
    expect(rows().get(here.id)?.title).toBe("Here");
    expect(rows().get(`${NODE}/${here.id}`)?.title).toBe("There");
    expect(rows().get(`remote-gateway:laptop/${here.id}`)?.title).toBe("There");

    computer.set(here.id, { title: "Renamed there", updatedAt: 300 });
    await sync.readEvent(STUDIO, event(here.id, "task_title_updated"));
    await vi.waitFor(() => expect(rows().get(`${NODE}/${here.id}`)?.title).toBe("Renamed there"));
    expect(rows().get(`remote-gateway:laptop/${here.id}`)?.title).toBe("There");
    await sync.forget({ id: STUDIO, nodeId: NODE });
    expect(rows().get(here.id)?.title).toBe("Here");
    expect(rows().size).toBe(2);
  });

  it("reads a burst of events at most twice", async () => {
    computer.set("one", { status: "executing" });
    await sync.sync(STUDIO);
    computer.calls = [];
    computer.set("one", { status: "completed", updatedAt: 200 });
    const read = await Promise.all(
      Array.from({ length: 40 }, () => sync.readEvent(STUDIO, event("one", "task_completed"))),
    );
    expect(computer.calls).toEqual(["task.get", "task.get"]);
    expect(read[0]).toMatchObject({ type: "task_completed", payload: { status: "completed" } });
    // What happens inside a session is passed on without reading anything.
    computer.calls = [];
    const step = event("one", "tool_call");
    await expect(sync.readEvent(STUDIO, step)).resolves.toEqual(step);
    expect(computer.calls).toEqual([]);
  });

  it("gives an event the id it lost on the way, because the chat sorts by it", async () => {
    computer.set("one", { status: "executing" });
    await sync.sync(STUDIO);
    const { id: _lost, ...sent } = event("one", "tool_call");
    const named = { ...sent, eventId: "step-7" } as unknown as TaskEvent;
    await expect(sync.readEvent(STUDIO, named)).resolves.toMatchObject({ id: "step-7" });
    const bare = await sync.readEvent(STUDIO, sent as unknown as TaskEvent);
    expect(bare?.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("asks once about a session that isn't listed", async () => {
    computer.set("hidden", { agentConfig: { temporary: true } });
    for (let index = 0; index < 5; index += 1)
      await expect(sync.readEvent(STUDIO, event("hidden", "tool_call"))).resolves.toBeUndefined();
    expect(computer.calls).toEqual(["task.get"]);
    expect(rows().size).toBe(0);
  });

  it("tells once when a session begins to wait, and when it was answered on either computer", async () => {
    computer.set("one", { status: "executing" });
    await sync.sync(STUDIO);
    computer.set("one", {
      status: "blocked",
      terminalStatus: "awaiting_approval",
      updatedAt: 200,
    });
    await sync.readEvent(STUDIO, event("one", "approval_requested"));
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    expect(waiting[0]).toMatchObject({
      taskId: "one",
      title: "Session one",
      kind: "approval",
      computer: { name: "Studio" },
    });
    expect(sync.isWaiting(STUDIO, "one")).toBe(true);
    // A short drop and a new start of this app are no news.
    await sync.sync(STUDIO);
    sync.stopAll();
    sync = newSync();
    await sync.sync(STUDIO);
    expect(waiting).toHaveLength(1);

    computer.set("one", { status: "executing", terminalStatus: undefined, updatedAt: 300 });
    await sync.readEvent(STUDIO, event("one", "task_status"));
    expect(settled).toEqual(["one"]);
    expect(sync.isWaiting(STUDIO, "one")).toBe(false);
  });

  it("counts a waiting sub-agent as the session it works for", async () => {
    computer.set("one", { status: "executing" });
    computer.set("child", { parentTaskId: "one", status: "executing", createdAt: 150 });
    await sync.sync(STUDIO);
    computer.set("child", {
      status: "paused",
      terminalStatus: "needs_user_action",
      updatedAt: 200,
    });
    await sync.readEvent(STUDIO, event("child", "task_paused"));
    expect(waiting.map(({ taskId, title }) => [taskId, title])).toEqual([["one", "Session one"]]);
    expect(sync.waitingSubAgents(STUDIO, "one")).toEqual(["child"]);
  });

  it("doesn't announce what waited before the computer was paired", async () => {
    computer.set("one", { status: "blocked", terminalStatus: "awaiting_approval" });
    await sync.sync(STUDIO);
    expect(sync.isWaiting(STUDIO, "one")).toBe(true);
    expect(waiting).toEqual([]);
  });

  it("keeps its sessions while it can't be reached, and lets go of them when it is removed", async () => {
    computer.set("one", { status: "blocked", terminalStatus: "awaiting_approval" });
    await sync.sync(STUDIO);
    computer.connected = false;
    computer.sessions = [];
    await sync.sync(STUDIO);
    expect(rows().has("one")).toBe(true);
    await sync.forget({ id: STUDIO, nodeId: NODE });
    expect(rows().size).toBe(0);
    expect(settled).toEqual(["one"]);
    expect(changes.at(-1)).toEqual({ removedTaskIds: ["one"] });
  });

  it("stores nothing of a computer that was removed while its list was being read", async () => {
    computer.set("one");
    let answer = () => {};
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    sync = newSync({
      request: async (...args) => {
        await held;
        return computer.request(...args);
      },
    });
    const reading = sync.sync(STUDIO);
    await sync.forget({ id: STUDIO, nodeId: NODE });
    answer();
    await reading;
    expect(rows().size).toBe(0);
    expect(changes).toEqual([]);
  });

  it("stores under this computer's present name what an older version kept under another", async () => {
    computer.set("one", { title: "New title" });
    tasks.create({
      title: "x",
      prompt: "x",
      status: "completed",
      workspaceId: folders.main,
      targetNodeId: "studio-client",
    });
    manager.getDatabase().prepare("UPDATE tasks SET id = 'one'").run();
    await sync.sync(STUDIO);
    expect(rows().size).toBe(1);
    expect(rows().get("one")).toMatchObject({ title: "New title", targetNodeId: NODE });
  });

  it("reads the list again every five minutes while connected, and not after", async () => {
    vi.useFakeTimers();
    const list = vi.spyOn(sync, "sync").mockResolvedValue();
    await sync.start(STUDIO);
    await sync.start(STUDIO);
    vi.advanceTimersByTime(15 * 60 * 1000);
    expect(list).toHaveBeenCalledTimes(2 + 3);
    sync.stop(STUDIO);
    vi.advanceTimersByTime(60 * 60 * 1000);
    expect(list).toHaveBeenCalledTimes(5);
  });
});
