import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CLAUDE_CODE_RUNTIME_CONFIG } from "../../../shared/claude-code-runtime";
import type { ConnectedAgentKind } from "../../../shared/connected-agents";
import { ONBOARDING_FIRST_TASK_OPTIONS } from "../../../shared/onboarding";
import type { Task } from "../../../shared/types";
import { TaskQueueManager } from "../../agent/queue-manager";
import { AgentDaemon } from "../../agent/daemon";
import { DatabaseManager } from "../../database/schema";
import { TaskStore, WorkspaceStore, TaskEventRepository } from "../../database/repositories";
import { TaskRepository } from "../../database/repository-facades";
import { TaskCreateSchema } from "../../utils/validation";
import { admitFirstTask } from "../first-task-admission";

vi.mock("../../utils/safe-storage", () => ({
  getSafeStorage: () => ({
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value, "utf8"),
    decryptString: (value: Buffer) => value.toString("utf8"),
  }),
}));

const route = { currentProvider: "openai" as const, currentModel: "configured-model" };
const config = {
  ...ONBOARDING_FIRST_TASK_OPTIONS.agentConfig,
  accessProfileId: ONBOARDING_FIRST_TASK_OPTIONS.accessProfileId,
  providerType: route.currentProvider,
  modelKey: route.currentModel,
};
const request = (workspaceId: string) => ({
  title: "Write report",
  prompt: "Write report",
  workspaceId,
  status: "pending" as const,
  agentConfig: config,
});

describe("first task IPC owner", () => {
  it.each([false, true])(
    "with collaboration %s recovers the committed queue item after process loss before dispatch and never starts a duplicate",
    async (collaborativeMode) => {
      const directory = mkdtempSync(join(tmpdir(), "cowork-onboarding-"));
      const previous = process.env.COWORK_USER_DATA_DIR;
      process.env.COWORK_USER_DATA_DIR = directory;
      const reopen = () => new DatabaseManager({ dbPath: join(directory, "onboarding.db") });
      let manager: DatabaseManager | undefined;
      let queue: TaskQueueManager | undefined;
      try {
        manager = reopen();
        const id = new WorkspaceStore(manager.getDatabase()).create("Local", directory, {
          read: true,
          write: true,
          delete: false,
          network: false,
          shell: false,
        }).id;
        const requestId = randomUUID();
        const submission = {
          ...request(id),
          agentConfig: {
            ...config,
            ...(collaborativeMode ? { collaborativeMode: true, multitaskMode: true } : {}),
          },
        };
        const first = await admitFirstTask(
          new TaskRepository(manager.getDatabase()),
          requestId,
          submission,
          route,
        );
        expect(first.created).toBe(true);
        expect(first.task.status).toBe("queued");
        manager.close();
        manager = reopen();
        const tasks = new TaskStore(manager.getDatabase());
        const daemon = Object.assign(Object.create(AgentDaemon.prototype), {
          taskRepo: tasks,
          eventRepo: new TaskEventRepository(manager.getDatabase()),
          options: {},
          completionTelemetryBackfilledTaskIds: new Set(),
          getApplicationExecutionService: vi.fn(),
          configureTimelineProjection: vi.fn(),
          backfillTaskCompletionTelemetry: vi.fn(),
          workSessionContractService: { ensureForTask: vi.fn() },
          recoverInterruptedToolAttempts: async () => [],
          reconcileDurableWaitsOnStartup: vi.fn(),
          reconcilePactOnStartup: vi.fn(),
          retireConnectorConnectWaitsOnStartup: vi.fn(),
          retireCredentialCardWaitsOnStartup: vi.fn(),
          scanUnstartedUserFollowUps: vi.fn(),
          recoverQueuedBotMessagesOnStartup: vi.fn(),
          rehydrateBotHandoffTimeoutsOnStartup: vi.fn(),
          resumeTasksAfterStartup: vi.fn(async () => {}),
          orchestrationGraphEngine: { start: vi.fn(), resumeRunningRuns: vi.fn() },
          ensureTaskSessionProjections: vi.fn(),
          nextEventSeq: () => 1,
          logEventWithinTaskRowReadScope: vi.fn(),
        });
        const run = vi.fn(async (task: Task) => {
          daemon.commitRunTransition(task, { status: "executing" }, "task_status", {
            status: "executing",
          });
        });
        const callbacks = {
          startTaskImmediate: run,
          getTaskById: (id: string) => tasks.findById(id),
          emitQueueUpdate: vi.fn(),
          updateTaskStatus: vi.fn(),
          onTaskTimeout: vi.fn(),
        };
        queue = new TaskQueueManager(callbacks);
        daemon.queueManager = queue;
        const repo = new TaskRepository(manager.getDatabase());
        const retry = await admitFirstTask(repo, requestId, submission, route);
        expect(retry.created).toBe(false);
        expect(retry.task.id).toBe(first.task.id);
        vi.useFakeTimers({ toFake: ["setTimeout"] });
        await daemon.initialize();
        await vi.advanceTimersByTimeAsync(2_000);
        vi.useRealTimers();
        expect(daemon.ensureTaskSessionProjections).toHaveBeenCalledWith(
          expect.objectContaining({ id: first.task.id }),
        );
        expect(daemon.resumeTasksAfterStartup).toHaveBeenCalledOnce();
        expect(tasks.findById(first.task.id)?.status).toBe("executing");
        expect(daemon.logEventWithinTaskRowReadScope).toHaveBeenCalledOnce();
        await queue.enqueue(first.task);
        expect(run).toHaveBeenCalledTimes(1);
        expect(run.mock.calls[0][0].id).toBe(first.task.id);
        expect((await admitFirstTask(repo, requestId, submission, route)).created).toBe(false);
        await expect(
          admitFirstTask(repo, requestId, { ...submission, prompt: "Changed" }, route),
        ).rejects.toThrow("different request");
        queue.destroy();
        manager.close();
        manager = reopen();
        const recovered = new TaskStore(manager.getDatabase());
        queue = new TaskQueueManager({ ...callbacks, getTaskById: (id) => recovered.findById(id) });
        await queue.initialize(recovered.findByStatus("queued"), []);
        expect(run).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
        queue?.destroy();
        manager?.close();
        if (previous === undefined) delete process.env.COWORK_USER_DATA_DIR;
        else process.env.COWORK_USER_DATA_DIR = previous;
        rmSync(directory, { recursive: true, force: true });
      }
    },
  );

  it("refuses stale routes and authority before queue admission, including explicit collaboration", () => {
    const repo = { createOnce: vi.fn() };
    const id = randomUUID();
    const task = request(randomUUID());
    expect(() => admitFirstTask(repo, id, task, { ...route, currentModel: "replacement" })).toThrow(
      "model changed",
    );
    expect(() =>
      admitFirstTask(repo, id, task, { ...route, currentProvider: "anthropic" }),
    ).toThrow("model changed");
    for (const patch of [
      { botConversation: true },
      { temporary: true },
      { accessProfileId: "full_access" },
      { autonomousMode: true },
      { shellAccess: true },
      { llmProfileForced: true },
      { multitaskMode: true },
      { interactionMode: { mode: "smart", executionOverride: "plan" } as const },
    ]) {
      expect(() =>
        admitFirstTask(repo, id, { ...task, agentConfig: { ...config, ...patch } }, route),
      ).toThrow("access settings");
    }
    expect(repo.createOnce).not.toHaveBeenCalled();
    admitFirstTask(
      repo,
      id,
      { ...task, agentConfig: { ...config, collaborativeMode: true } },
      route,
    );
    expect(repo.createOnce).toHaveBeenCalledExactlyOnceWith(
      id,
      expect.objectContaining({ status: "queued" }),
    );
  });

  it("admits the person's own Claude Code, with nothing else about it changed", () => {
    const repo = { createOnce: vi.fn() };
    const { providerType: _provider, modelKey: _model, ...access } = config;
    const admit = (patch: object) =>
      admitFirstTask(
        repo,
        randomUUID(),
        { ...request(randomUUID()), agentConfig: { ...access, ...patch } },
        route,
      );
    const claude = { ...CLAUDE_CODE_RUNTIME_CONFIG, model: "opus" as const };
    admit({ externalRuntime: claude });
    expect(repo.createOnce).toHaveBeenCalledOnce();
    for (const externalRuntime of [
      { ...claude, agent: "codex" },
      { ...claude, permissionMode: "approve-all" },
      { ...claude, ttlSeconds: 60 },
    ]) {
      expect(() => admit({ externalRuntime })).toThrow("access settings");
    }
    expect(() => admit({ externalRuntime: claude, modelKey: "x" })).toThrow("access settings");
    expect(() => admit({ externalRuntime: claude, collaborativeMode: true })).toThrow("team");
    expect(repo.createOnce).toHaveBeenCalledOnce();
  });

  it("admits an added agent only when it can keep to Ask for approval", () => {
    const repo = { createOnce: vi.fn() };
    const { providerType: _provider, modelKey: _model, ...access } = config;
    const externalRuntime = { kind: "agent" as const, agentId: randomUUID(), name: "Added" };
    const admit = (program: ConnectedAgentKind | undefined, patch: object = {}) =>
      admitFirstTask(
        repo,
        randomUUID(),
        { ...request(randomUUID()), agentConfig: { ...access, externalRuntime, ...patch } },
        route,
        (agentId) => (agentId === externalRuntime.agentId ? program : undefined),
      );
    for (const program of ["codex-acp", "registry", undefined] as const) {
      expect(() => admit(program)).toThrow("access settings");
    }
    expect(() => admit("opencode", { modelKey: "x" })).toThrow("access settings");
    expect(() => admit("opencode", { accessProfileId: "full_access" })).toThrow("access settings");
    expect(() => admit("opencode", { collaborativeMode: true })).toThrow("Added can't run a team");
    expect(repo.createOnce).not.toHaveBeenCalled();
    admit("opencode");
    admit("codex");
    expect(repo.createOnce).toHaveBeenCalledTimes(2);
  });

  it("admits only text onboarding submissions from the renderer", () => {
    const submission = { ...request(randomUUID()), submissionId: randomUUID() };
    expect(TaskCreateSchema.safeParse(submission).success).toBe(true);
    for (const patch of [
      { agentConfig: { botConversation: true } },
      { agentConfig: { temporary: true } },
      { assignedAgentRoleId: randomUUID() },
    ]) {
      expect(TaskCreateSchema.safeParse({ ...submission, ...patch }).success).toBe(false);
    }
  });
});
