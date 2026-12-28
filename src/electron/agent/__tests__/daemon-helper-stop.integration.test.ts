import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { classifyTaskActivity } from "../../../shared/attention";
import type { Task, TaskStatus } from "../../../shared/types";
import { TaskStore, WorkspaceStore } from "../../database/repositories";
import { DatabaseManager } from "../../database/schema";
import { describeAgentStatus } from "../../../renderer/utils/agent-lifecycle-rows";
import { attachCompletionAlerts } from "../../notifications/completion-alerts";
import { AgentDaemon } from "../daemon";
import { HELPER_LOST_ON_RESTART_MESSAGE, stopHelperTask } from "../helper-task-stop";

vi.mock("electron", () => ({
  app: { getPath: () => process.env.COWORK_USER_DATA_DIR, isPackaged: false },
}));

/** A check the app started and waited for must not outlive the wait. */
describe("a read-only helper whose wait ends without a result", () => {
  let directory: string;
  let workspaceId: string;
  let manager: DatabaseManager;
  let tasks: TaskStore;
  let daemon: AgentDaemon;
  let internals: Any;
  /** Aborted when the helper's executor is told to stop, as its model call would be. */
  let modelCall: AbortController;
  const executorCancel = vi.fn<(reason?: string) => Promise<void>>();

  function open(startupRecovery = false) {
    manager = new DatabaseManager({ dbPath: path.join(directory, "state.db") });
    tasks = new TaskStore(manager.getDatabase());
    daemon = new AgentDaemon(manager, { startupRecovery });
    internals = daemon;
    // Stands in for the executor: the helper is at work until something stops it.
    internals.startTaskImmediate = async (task: Task) => {
      tasks.update(task.id, { status: "executing" });
      internals.activeTasks.set(task.id, {
        executor: {
          cancel: executorCancel,
          waitForIdle: async () => {},
          saveConversationSnapshot: () => {},
        },
        status: "active",
        lastAccessed: Date.now(),
      });
    };
  }
  function createParent() {
    return tasks.create({
      title: "Make a report",
      prompt: "Make a report",
      workspaceId,
      status: "executing",
      agentConfig: { reviewPolicy: "off" },
    });
  }
  function runHelper(parentTask: Task, options: Record<string, unknown> = {}) {
    return daemon.runReadOnlyChildTaskAndWait({
      parentTask,
      title: "Verify: Make a report",
      prompt: "Check the report.",
      timeoutMs: 20,
      workerRole: "verifier",
      ...options,
    });
  }
  async function helperOf(parent: Task): Promise<Task> {
    await vi.waitFor(() => expect(tasks.findByParent(parent.id)).toHaveLength(1));
    return tasks.findByParent(parent.id)[0];
  }
  function events(taskId: string, legacy: string) {
    const rows = manager
      .getDatabase()
      .prepare("SELECT payload FROM task_events WHERE task_id=? AND legacy_type=? ORDER BY seq")
      .all(taskId, legacy) as { payload: string }[];
    return rows.map(({ payload }) => JSON.parse(payload));
  }

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-helper-stop-"));
    vi.stubEnv("COWORK_USER_DATA_DIR", directory);
    vi.stubEnv("COWORK_DB_WORKER", "0");
    modelCall = new AbortController();
    executorCancel.mockReset().mockImplementation(async () => modelCall.abort());
    open();
    workspaceId = new WorkspaceStore(manager.getDatabase()).create("Isolated", directory, {
      read: true,
      write: true,
      delete: false,
      network: false,
      shell: false,
    }).id;
  });
  afterEach(async () => {
    try {
      await daemon.shutdown();
      manager.close();
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it("stops the helper, frees its slot and says that the time ran out", async () => {
    const parent = createParent();
    const result = await runHelper(parent);

    expect(result).toEqual({ childTaskId: expect.any(String), status: "timeout", summary: "" });
    const helper = tasks.findById(result.childTaskId)!;
    expect(helper.status).toBe("cancelled");
    expect(modelCall.signal.aborted).toBe(true);
    // "timeout" would make the executor call the model again for a best-effort answer.
    expect(executorCancel).toHaveBeenCalledExactlyOnceWith("system");
    expect(internals.queueManager.isRunning(helper.id)).toBe(false);
    expect(internals.activeTasks.has(helper.id)).toBe(false);
    const [ended] = events(helper.id, "task_cancelled");
    expect(ended.message).toMatch(/time limit/i);
    expect(ended.message).not.toMatch(/user/i);
    expect(events(helper.id, "agent_interrupt_confirmed")).toMatchObject([{ actor: "system" }]);
    // The parent is told by the return value alone.
    expect(tasks.findById(parent.id)!.status).toBe("executing");
  });

  it("gives the parent one verdict when its final check runs out of time", async () => {
    const parent = tasks.create({
      title: "Make a report",
      prompt: "Make a report",
      workspaceId,
      status: "executing",
      promptProvenance: "user_typed",
      agentConfig: { reviewPolicy: "strict", verificationAgent: true },
    });
    const run = daemon.runReadOnlyChildTaskAndWait.bind(daemon);
    vi.spyOn(daemon, "runReadOnlyChildTaskAndWait").mockImplementation((params) =>
      run({ ...params, timeoutMs: 20 }),
    );
    const notify = vi.fn();
    attachCompletionAlerts({
      daemon: {
        on: (name, listener) => daemon.on(name, listener),
        getTask: (id) => tasks.findById(id),
      },
      getSettings: () => ({ showNotifications: true, completionNotifications: "always" }),
      isAppFocused: () => false,
      notify,
    });
    await daemon.completeTask(parent.id, "The report is ready.");

    const helper = await helperOf(parent);
    expect(helper.status).toBe("cancelled");
    expect(describeAgentStatus(helper).label).toBe("Cancelled");
    expect(tasks.findById(parent.id)).toMatchObject({
      status: "failed",
      failureClass: "required_verification",
      verificationVerdict: "PARTIAL",
    });
    expect(events(parent.id, "verification_failed")).toHaveLength(1);
    await vi.waitFor(() => expect(notify).toHaveBeenCalled());
    expect(notify.mock.calls.map(([alert]) => alert.taskId)).toEqual([parent.id]);
  });

  it("uses the result of a helper that finishes just before the time runs out", async () => {
    const parent = createParent();
    const pending = runHelper(parent);
    const helper = await helperOf(parent);
    tasks.update(helper.id, {
      status: "completed",
      terminalStatus: "ok",
      resultSummary: "VERDICT: PASS",
    });
    const carry = vi.spyOn(internals, "carryUntrustedSources");

    expect(await pending).toMatchObject({ status: "completed", summary: "VERDICT: PASS" });
    expect(carry).toHaveBeenCalledWith(helper.id, parent.id);
    expect(executorCancel).not.toHaveBeenCalled();
    expect(tasks.findById(helper.id)!.status).toBe("completed");
  });

  it("removes a helper that is still in the queue, so it never starts", async () => {
    const start = vi.spyOn(internals, "startTaskImmediate");
    internals.queueManager.settings.maxConcurrentTasks = 0;
    const result = await runHelper(createParent(), { agentConfig: { bypassQueue: false } });

    expect(result.status).toBe("timeout");
    expect(internals.queueManager.isQueued(result.childTaskId)).toBe(false);
    expect(tasks.findById(result.childTaskId)!.status).toBe("cancelled");
    expect(events(result.childTaskId, "task_cancelled")[0].message).toMatch(/time limit/i);
    expect(start).not.toHaveBeenCalled();
  });

  it.each<[TaskStatus, Task["terminalStatus"]]>([
    ["paused", "needs_user_action"],
    ["blocked", "awaiting_approval"],
  ])("stops a helper that is %s", async (status, terminalStatus) => {
    const parent = createParent();
    const pending = runHelper(parent);
    const helper = await helperOf(parent);
    await vi.waitFor(() => expect(tasks.findById(helper.id)!.status).toBe("executing"));
    tasks.update(helper.id, { status, terminalStatus });

    expect((await pending).status).toBe("timeout");
    const stopped = tasks.findById(helper.id)!;
    expect(stopped.status).toBe("cancelled");
    expect(classifyTaskActivity(stopped)).toBeNull();
  });

  it("returns the timeout when stopping the helper fails", async () => {
    vi.spyOn(internals, "cancelTask").mockRejectedValue(new Error("storage is busy"));
    expect((await runHelper(createParent())).status).toBe("timeout");
  });

  it("does not wait for ever for a stop that hangs", async () => {
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    await stopHelperTask("helper", cancel, 10);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("ends with its parent when the person stops the parent", async () => {
    const parent = createParent();
    const pending = runHelper(parent, { timeoutMs: 60_000 });
    const helper = await helperOf(parent);
    await vi.waitFor(() => expect(tasks.findById(helper.id)!.status).toBe("executing"));
    await daemon.cancelTask(parent.id);

    expect((await pending).status).toBe("cancelled");
    expect(modelCall.signal.aborted).toBe(true);
    expect(events(helper.id, "agent_interrupt_confirmed")).toMatchObject([{ actor: "user" }]);
  });

  it("leaves the helper to the shutdown when the app is closing", async () => {
    const parent = createParent();
    const pending = runHelper(parent);
    await helperOf(parent);
    const cancel = vi.spyOn(internals, "cancelTask");
    internals.shutdownRequested = true;
    expect((await pending).status).toBe("timeout");
    expect(cancel).not.toHaveBeenCalled();
  });

  it.each<TaskStatus>([
    "pending",
    "queued",
    "planning",
    "executing",
    "interrupted",
    "paused",
    "blocked",
  ])("does not run a helper left %s by the last run of the app", async (status) => {
    const parent = createParent();
    const { childTaskId } = await runHelper(parent);
    // The marker comes from the real start; only the state is what a crash would leave.
    const { agentConfig } = tasks.findById(childTaskId)!;
    expect(agentConfig?.awaitedHelper).toBe(true);
    const leave = (config: Task["agentConfig"]) =>
      tasks.create({
        title: "Left over",
        prompt: "Check the report.",
        workspaceId,
        status,
        parentTaskId: parent.id,
        agentType: "sub",
        agentConfig: config,
      });
    const helper = leave(agentConfig);
    const ordinary = leave({ ...agentConfig, awaitedHelper: undefined });
    tasks.update(parent.id, { status: "completed" });
    await daemon.shutdown();
    manager.close();

    open(true);
    const start = vi.spyOn(internals, "startTaskImmediate");
    await daemon.initialize();

    expect(tasks.findById(helper.id)!.status).toBe("cancelled");
    expect(events(helper.id, "task_cancelled")[0].message).toMatch(/app closed/i);
    expect(start.mock.calls.map(([task]) => (task as Task).id)).not.toContain(helper.id);
    // A sub-agent the parent started itself keeps its own recovery.
    expect(events(ordinary.id, "task_cancelled").map((event) => event.message)).not.toContain(
      HELPER_LOST_ON_RESTART_MESSAGE,
    );
  });
});
