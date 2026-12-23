import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { botWorkspaceId, type BotFileAccess } from "../../../shared/bot-containment";
import type { Task } from "../../../shared/types";
import { AgentRoleStore } from "../../agents/AgentRoleRepository";
import { BotResponsibilityService } from "../../automation/BotResponsibilityService";
import {
  assertResponsibilityTaskPolicy,
  fileResponsibilityOperation,
} from "../../automation/responsibility-task-policy";
import { SchedulerLeaseStore } from "../../automation/scheduler-lease-store";
import { TaskStore, WorkspaceStore } from "../../database/repositories";
import { DatabaseManager } from "../../database/schema";
import { SecureSettingsRepository } from "../../database/SecureSettingsRepository";
import { RoutineService } from "../../routines/service";
import { AgentDaemon } from "../daemon";
import { TaskExecutor } from "../executor";
import { LLMProviderFactory } from "../llm/provider-factory";

vi.mock("electron", () => ({
  app: { getPath: () => process.env.COWORK_USER_DATA_DIR, isPackaged: false },
}));

describe("starting unattended bot runs on a disposable SQLite profile", () => {
  let directory: string;
  let projectId: string;
  let manager: DatabaseManager;
  let daemon: AgentDaemon;
  const execute = vi.fn<() => Promise<void>>();

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-bot-start-"));
    vi.stubEnv("COWORK_USER_DATA_DIR", directory);
    vi.stubEnv("COWORK_DB_WORKER", "0");
    manager = new DatabaseManager({ dbPath: path.join(directory, "state.db") });
    // The settings store is a singleton: point it at this test's database.
    new SecureSettingsRepository(manager.getDatabase());
    daemon = new AgentDaemon(manager, { startupRecovery: false });
    vi.spyOn(LLMProviderFactory, "createProvider").mockReturnValue(
      {} as ReturnType<typeof LLMProviderFactory.createProvider>,
    );
    execute.mockReset().mockResolvedValue(undefined);
    vi.spyOn(TaskExecutor.prototype, "execute").mockImplementation(execute);
    projectId = new WorkspaceStore(manager.getDatabase()).create("Project", directory, {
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

  const read = (id: string) => new TaskStore(manager.getDatabase()).findById(id)!;
  const createBot = (fileAccess?: BotFileAccess) =>
    new AgentRoleStore(manager.getDatabase()).create({
      name: "scout",
      displayName: "Scout",
      description: "Custom",
      systemPrompt: "Summarise what you find.",
      capabilities: [],
      fileAccess,
    });
  const createRun = (botId: string, source: Task["source"]) =>
    daemon.createTask({
      title: "Check notes",
      prompt: "Summarise the notes",
      workspaceId: projectId,
      source,
      taskOverrides: { assignedAgentRoleId: botId },
    });

  it.each(["cron", "hook", "manual"] as const)(
    "starts a %s run in the bot's own folder and counts it as running",
    async (source) => {
      const bot = createBot();
      const { id } = await createRun(bot.id, source);

      expect(execute).toHaveBeenCalledOnce();
      expect(read(id)).toMatchObject({
        status: "planning",
        workspaceId: botWorkspaceId(bot.id),
        agentConfig: { botContained: true },
      });
      expect(daemon.getQueueStatus().runningTaskIds).toEqual([id]);
    },
  );

  it("starts a run that waited for a free slot", async () => {
    const bot = createBot();
    daemon.saveQueueSettings({ maxConcurrentTasks: 1 });
    const first = await createRun(bot.id, "cron");
    const second = await createRun(bot.id, "cron");
    expect(read(second.id).status).toBe("queued");
    expect(execute).toHaveBeenCalledOnce();

    await daemon.cancelTask(first.id);

    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
    expect(read(second.id)).toMatchObject({
      status: "planning",
      workspaceId: botWorkspaceId(bot.id),
    });
    expect(daemon.getQueueStatus().runningTaskIds).toEqual([second.id]);
  });

  it("accepts a follow-up that moves an earlier run into the bot's folder", async () => {
    const bot = createBot("workspace");
    const { id } = await createRun(bot.id, "cron");
    expect(read(id).workspaceId).toBe(projectId);
    new AgentRoleStore(manager.getDatabase()).update({ id: bot.id, fileAccess: "own_folder" });
    const send = vi.spyOn(TaskExecutor.prototype, "sendMessage").mockResolvedValue(undefined);

    await daemon.sendMessage(id, "Also check the archive.");

    expect(send).toHaveBeenCalledOnce();
    expect(read(id).workspaceId).toBe(botWorkspaceId(bot.id));
  });

  it("runs a responsibility in its project, where its approved file is", async () => {
    const db = manager.getDatabase();
    const bot = createBot();
    const routines = new RoutineService({
      db,
      getCronService: () => null,
      getEventTriggerService: () => null,
      loadHooksSettings: () => ({
        enabled: false,
        token: "fixture",
        path: "/hooks",
        maxBodyBytes: 1024,
        presets: [],
        mappings: [],
      }),
      saveHooksSettings: vi.fn(),
      createTask: async () => {
        throw new Error("A responsibility run uses the idempotent admission");
      },
      createTaskIdempotent: async ({ assignedAgentRoleId, ...params }) =>
        (
          await daemon.createTaskIdempotent({
            ...params,
            taskOverrides: { assignedAgentRoleId },
          })
        ).task,
    });
    try {
      const engine = await routines.create({
        name: "Weekly check",
        enabled: false,
        workspaceId: projectId,
        prompt: "Read the evidence",
        connectors: [],
        triggers: [{ id: "manual", type: "manual", enabled: true }],
      });
      const fence = new SchedulerLeaseStore(db).acquire({
        owner: "fixture",
        now: Date.now(),
        leaseMs: 300_000,
      })!;
      const service = new BotResponsibilityService(db, {
        runtime: () => "node",
        getRoutineService: () => routines,
        assertOwnership: async () => {},
        getSchedulerFence: () => fence,
      });
      const scope = { workspaceId: projectId, agentRoleId: bot.id };
      const saved = await service.create({
        scope,
        definition: {
          objective: "Inspect selected evidence",
          engine: { kind: "routine", id: engine.id },
          mode: "observe",
          sources: [
            { connectorId: "workspace_files", method: "read_file", resourceId: "evidence.md" },
          ],
          permittedActions: [],
          expectedOutput: "Internal report",
          reviewBoundary: "all_effects",
          destination: { channel: "internal", id: "results" },
          backend: "node",
          budget: { maxTokens: 1000, maxCost: 0 },
        },
      });
      const control = (record: typeof saved) => ({
        scope,
        id: record.id,
        expectedRevision: record.revision,
        expectedControlVersion: record.controlVersion,
      });
      const active = await service.activate(control(saved));
      const run = await service.run({ ...control(active), requestId: "first" });

      const task = read(run!.backingTaskId!);
      expect(execute).toHaveBeenCalledOnce();
      expect(task).toMatchObject({ status: "planning", workspaceId: projectId });
      expect(task.agentConfig?.botContained).toBeUndefined();
      const mayRead = (file: string) =>
        assertResponsibilityTaskPolicy(
          db,
          task.id,
          task.workspaceId,
          fileResponsibilityOperation("read_file", { path: file }, directory),
        );
      expect(mayRead("evidence.md")).toBe(true);
      expect(() => mayRead("other.md")).toThrow();
    } finally {
      await routines.stopWorkflowRuntime();
    }
  });
});
