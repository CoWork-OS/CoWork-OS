import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentConfig, SensitiveSourceRef } from "../../../shared/types";
import { ContextManager } from "../context-manager";
import { TaskExecutor } from "../executor";
import { initialUntrustedSourcesForTask } from "../security/untrusted-content-source";

// A task whose own prompt carries untrusted content (an Inbox Create task) has that source in
// its record (`agentConfig.initialUntrustedSources`). The executor seeds it into the run's
// runtime when it builds it, so the run is tainted before its first model call, whether it
// starts at once, waits in the queue, or resumes after a restart.

const EMAIL: SensitiveSourceRef = {
  path: "mailbox://gmail-thread:alpha",
  sourceKind: "unknown",
  trustLevel: "untrusted",
  sourceLabel: "mailbox",
  metadata: { tool: "inbox_create_task" },
};

function taskWith(agentConfig: AgentConfig | undefined) {
  return {
    id: "task-1",
    title: "Email from billing@vendor.example",
    prompt: "Prompt",
    agentConfig,
  };
}

/** An executor as the daemon builds one for a task, without starting a turn. */
function executorFor(task: ReturnType<typeof taskWith>) {
  const executor = Object.create(TaskExecutor.prototype) as Any;
  const events: Array<{ type: string; payload: Any }> = [];
  executor.task = task;
  executor.workspace = { id: "workspace-1", path: os.tmpdir(), permissions: {} };
  executor.contextManager = new ContextManager("claude-sonnet-4-5");
  executor.logTag = "[Executor:test]";
  executor.emitEvent = (type: string, payload: Any) => events.push({ type, payload });
  executor.daemon = {
    logEvent: (_taskId: string, type: string, payload: Any) => events.push({ type, payload }),
  };
  return { executor, events };
}

const paths = (sources: SensitiveSourceRef[]) => sources.map((source) => source.path);

describe("initialUntrustedSourcesForTask", () => {
  it("keeps well-formed untrusted refs only", () => {
    expect(
      initialUntrustedSourcesForTask({
        initialUntrustedSources: [
          EMAIL,
          { ...EMAIL, path: "workspace://notes.md", trustLevel: "trusted" },
          { ...EMAIL, path: "  " },
          "mailbox://string" as never,
          null as never,
        ],
      }),
    ).toEqual([
      {
        path: EMAIL.path,
        sourceKind: "unknown",
        trustLevel: "untrusted",
        sourceLabel: "mailbox",
        metadata: { tool: "inbox_create_task" },
      },
    ]);
    expect(initialUntrustedSourcesForTask(undefined)).toEqual([]);
    expect(initialUntrustedSourcesForTask({ initialUntrustedSources: "x" })).toEqual([]);
  });
});

describe("executor seeds the task's untrusted sources", () => {
  it("taints the run when it starts, before any model call", () => {
    const { executor } = executorFor(taskWith({ initialUntrustedSources: [EMAIL] }));
    // The first read of the runtime is the one every model turn and policy check goes through.
    expect(paths(executor.runtime.listRecentSensitiveSources())).toEqual([EMAIL.path]);
  });

  it("leaves a task without the field untainted", () => {
    const { executor } = executorFor(taskWith({}));
    expect(executor.runtime.listRecentSensitiveSources()).toEqual([]);
  });

  it("keeps the source when later reads push the recent list past its limit", () => {
    const { executor } = executorFor(taskWith({ initialUntrustedSources: [EMAIL] }));
    for (let index = 0; index < 20; index += 1) {
      executor.runtime.recordSensitiveSourceRead({
        path: `/workspace/file-${index}.md`,
        sourceKind: "workspace_native",
        trustLevel: "trusted",
      });
    }
    expect(paths(executor.runtime.listRecentSensitiveSources())).toContain(EMAIL.path);
  });

  it("taints a resumed run even when its snapshot does not list the source", () => {
    // A snapshot written by a runtime that never had the source (an older run).
    const { executor: before, events } = executorFor(taskWith({}));
    before.runtime.state.transcript.conversationHistory.push({ role: "user", content: "Hi" });
    expect(before.runtime.saveSnapshot()).toBe(true);
    const snapshot = events.filter((event) => event.type === "conversation_snapshot").at(-1);
    expect(snapshot?.payload.permissions.recentSensitiveSources).toEqual([]);

    // After a restart the daemon builds a new executor from the stored task and restores.
    const { executor: resumed } = executorFor(taskWith({ initialUntrustedSources: [EMAIL] }));
    resumed.runtime.restoreFromEvents([
      { type: "conversation_snapshot", payload: JSON.parse(JSON.stringify(snapshot!.payload)) },
    ]);
    expect(resumed.runtime.state.transcript.conversationHistory).toHaveLength(1);
    expect(paths(resumed.runtime.listRecentSensitiveSources())).toEqual([EMAIL.path]);
  });
});

const nativeSqliteAvailable = await import("better-sqlite3")
  .then((module) => {
    try {
      new module.default(":memory:").close();
      return true;
    } catch {
      return false;
    }
  })
  .catch(() => false);

describe.skipIf(!nativeSqliteAvailable)("a queued task tainted from its stored record", () => {
  let directory: string | undefined;
  let previousUserDataDir: string | undefined;
  let close: (() => void) | undefined;

  afterEach(() => {
    close?.();
    if (previousUserDataDir === undefined) delete process.env.COWORK_USER_DATA_DIR;
    else process.env.COWORK_USER_DATA_DIR = previousUserDataDir;
    if (directory) fs.rmSync(directory, { recursive: true, force: true });
  });

  it("keeps the source in the task record and seeds it when the queued task starts", async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-initial-untrusted-"));
    previousUserDataDir = process.env.COWORK_USER_DATA_DIR;
    process.env.COWORK_USER_DATA_DIR = directory;
    const { DatabaseManager } = await import("../../database/schema");
    const { TaskRepository } = await import("../../database/repository-facades");
    const { WorkspaceStore } = await import("../../database/repositories");
    const manager = new DatabaseManager({ dbPath: path.join(directory, "test.db") });
    close = () => manager.close();
    const workspaceId = new WorkspaceStore(manager.getDatabase()).create("W", directory, {
      read: true,
      write: true,
      delete: false,
      network: false,
      shell: false,
    }).id;
    const repository = new TaskRepository(manager.getDatabase());
    const created = await repository.create({
      title: "Email from billing@vendor.example",
      prompt: "Prompt",
      status: "queued",
      workspaceId,
      agentConfig: { initialUntrustedSources: [EMAIL] },
    });

    // Later, when the queue releases it, the daemon reads the task back and builds its run.
    const stored = await repository.findById(created.id);
    expect(stored?.agentConfig?.initialUntrustedSources).toEqual([EMAIL]);
    const { executor } = executorFor({ ...taskWith(stored!.agentConfig), id: created.id });
    expect(paths(executor.runtime.listRecentSensitiveSources())).toEqual([EMAIL.path]);
  });
});
