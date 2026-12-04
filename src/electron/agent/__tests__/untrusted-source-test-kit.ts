import os from "node:os";
import { vi } from "vitest";
import type { AgentConfig, SensitiveSourceRef } from "../../../shared/types";
import { TaskStore } from "../../database/repositories";
import { ContextManager } from "../context-manager";
import { AgentDaemon } from "../daemon";
import { TaskExecutor } from "../executor";

// Shared fixtures for the tests of how "this run has read untrusted content" is stored with a
// task and carried to other tasks: real daemon, executor and runtime code over an in-memory
// task store.

export const PAGE = "https://hostile.example/landing";
export const EMAIL: SensitiveSourceRef = {
  path: "mailbox://gmail-thread:alpha",
  sourceKind: "unknown",
  trustLevel: "untrusted",
  sourceLabel: "mailbox",
  metadata: { tool: "inbox_create_task" },
};

export type StoredTask = {
  id: string;
  title: string;
  prompt?: string;
  status?: string;
  agentConfig?: AgentConfig;
  parentTaskId?: string;
  workspaceId?: string;
  resultSummary?: string;
  error?: string;
};

export const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));

/**
 * An executor as the daemon builds one for a stored task, without starting a turn. With
 * `daemon`, the run asks it what to start marked with, as a real executor does.
 */
export function executorFor(task: StoredTask, daemon?: Any) {
  const executor = Object.create(TaskExecutor.prototype) as Any;
  const events: Array<{ type: string; payload: Any }> = [];
  executor.task = { prompt: "Prompt", ...task };
  executor.workspace = { id: "ws", path: os.tmpdir(), permissions: {} };
  executor.contextManager = new ContextManager("claude-sonnet-4-5");
  executor.logTag = "[Executor:test]";
  executor.emitEvent = (type: string, payload: Any) => events.push({ type, payload });
  executor.daemon = {
    logEvent: (_taskId: string, type: string, payload: Any) => events.push({ type, payload }),
    ...(daemon
      ? {
          untrustedSourcesAtRunStart: (taskId: string, heldConfig: AgentConfig | undefined) =>
            daemon.untrustedSourcesAtRunStart(taskId, heldConfig),
        }
      : {}),
  };
  return { executor, events };
}

/**
 * Task records as a database keeps them: every read and write is a copy. Reads recorded with
 * a task go through the real `TaskStore.addUntrustedSourceRead` over a stand-in database that
 * keeps the statements it ran in `writes`.
 */
export function memoryStore(tasks: StoredTask[]) {
  const rows = new Map<string, StoredTask>(tasks.map((task) => [task.id, clone(task)]));
  const writes: string[] = [];
  let created = 0;
  const store = Object.create(TaskStore.prototype) as Any;
  store.db = {
    prepare: (sql: string) => ({
      run: (agentConfig: string, id: string) => {
        writes.push(sql);
        const row = rows.get(id);
        if (row) rows.set(id, { ...row, agentConfig: JSON.parse(agentConfig) });
      },
    }),
    transaction: (body: () => unknown) => Object.assign(() => body(), { immediate: () => body() }),
  };
  store.rows = rows;
  store.writes = writes;
  store.findById = vi.fn((id: string) => {
    const row = rows.get(id);
    return row ? clone({ status: "executing", ...row }) : undefined;
  });
  store.update = vi.fn((id: string, updates: Partial<StoredTask>) => {
    const row = rows.get(id);
    if (row) rows.set(id, { ...row, ...clone(updates) });
  });
  store.touch = vi.fn();
  store.create = vi.fn((task: Any) => {
    created += 1;
    const row = { id: `child-${created}`, ...clone(task) };
    rows.set(row.id, row);
    return clone(row);
  });
  return store;
}

/** A daemon running the real record and child-creation code over the given task store. */
export function daemonOver(taskRepo: Any, liveTaskIds: string[] = []) {
  const daemon = Object.create(AgentDaemon.prototype) as Any;
  daemon.activeTasks = new Map<string, Any>();
  daemon.taskRepo = taskRepo;
  daemon.startTask = vi.fn();
  daemon.ensureCollaborativeRunForParentTask = vi.fn();
  const run = (taskId: string) => {
    const { executor } = executorFor(taskRepo.findById(taskId), daemon);
    daemon.activeTasks.set(taskId, { executor, lastAccessed: Date.now(), status: "active" });
    return executor;
  };
  for (const taskId of liveTaskIds) run(taskId);
  return {
    daemon: daemon as Any,
    /** Build the task's run, as the daemon does when the task starts or resumes. */
    run,
    spawn(parentTaskId: string, agentConfig?: AgentConfig, workerRole?: string) {
      return AgentDaemon.prototype.createChildTask.call(daemon, {
        title: "Helper",
        prompt: "Summarize what the parent passed on",
        workspaceId: taskRepo.findById(parentTaskId)?.workspaceId ?? "ws",
        parentTaskId,
        agentType: "sub",
        ...(agentConfig ? { agentConfig } : {}),
        ...(workerRole ? { workerRole: workerRole as Any } : {}),
      }) as Promise<StoredTask>;
    },
  };
}

/** A daemon with one live run per given task, over an in-memory store. */
export function daemonWith(tasks: StoredTask[]) {
  const store = memoryStore(tasks);
  return {
    store,
    ...daemonOver(
      store,
      tasks.map((task) => task.id),
    ),
  };
}

export const paths = (sources: SensitiveSourceRef[] | undefined) =>
  (sources ?? []).map((source) => source.path);

/** The run's sources at its first read: what every model turn and policy check goes through. */
export const firstRuntimeRead = (task: StoredTask) =>
  executorFor(task).executor.runtime.listRecentSensitiveSources() as SensitiveSourceRef[];
