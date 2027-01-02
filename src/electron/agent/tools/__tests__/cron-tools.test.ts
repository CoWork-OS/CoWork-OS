import * as fs from "node:fs";
import os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CronService, setCronService } from "../../../cron";
import { LLMProviderFactory } from "../../llm/provider-factory";
import { CronTools } from "../cron-tools";
import { TEMP_WORKSPACE_ID, type Workspace } from "../../../../shared/types";

describe("CronTools.schedule_create workspace behavior", () => {
  let tmpUserDataDir: string;
  let service: CronService;

  const makeDaemonStub = () => {
    return {
      logEvent: vi.fn(),
      createWorkspace: vi.fn(),
    } as Any;
  };

  const createService = (resolveWorkspaceContext?: Any) =>
    new CronService({
      cronEnabled: true,
      storePath: path.join(tmpUserDataDir, "cron", "jobs.json"),
      createTask: async () => ({ id: "task-123" }),
      resolveWorkspaceContext,
      log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      nowMs: () => 1000,
    });

  beforeEach(async () => {
    tmpUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-cron-tools-test-"));
    service = createService();
    setCronService(service);
    await service.start();
  });

  afterEach(async () => {
    setCronService(null);
    await service.stop();
    try {
      fs.rmSync(tmpUserDataDir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup
    }
  });

  it("delegates temp-workspace normalization to CronService", async () => {
    await service.stop();
    service = createService(async ({ phase }: { phase: "add" | "run" }) => {
      if (phase === "add") {
        return { workspaceId: "managed-scheduled-workspace" };
      }
      return null;
    });
    setCronService(service);
    await service.start();

    const daemon = makeDaemonStub();
    const tempWorkspace: Workspace = {
      id: TEMP_WORKSPACE_ID,
      name: "Temporary Workspace",
      path: path.join(os.tmpdir(), "cowork-os-temp"),
      createdAt: 0,
      permissions: {
        read: true,
        write: true,
        delete: true,
        network: true,
        shell: false,
        unrestrictedFileAccess: true,
      },
      isTemp: true,
    };

    const tools = new CronTools(tempWorkspace, daemon, "task-1");
    const result = await tools.createJob({
      name: "Daily Briefing",
      prompt: "/brief",
      schedule: { type: "interval", every: "1h" },
    });

    expect(result.success).toBe(true);
    expect(result.job?.workspaceId).toBe("managed-scheduled-workspace");
    expect(daemon.createWorkspace).not.toHaveBeenCalled();
  });

  it("uses the active workspace ID when no resolver override is returned", async () => {
    const daemon = makeDaemonStub();
    const workspaceId = "ws-1234";
    const normalWorkspace: Workspace = {
      id: workspaceId,
      name: "My Workspace",
      path: "/tmp/my-workspace",
      createdAt: 0,
      permissions: { read: true, write: true, delete: false, network: true, shell: false },
    };

    const tools = new CronTools(normalWorkspace, daemon, "task-2");
    const result = await tools.createJob({
      name: "Ping",
      prompt: "Say hello",
      schedule: { type: "interval", every: "1h" },
    });

    expect(result.success).toBe(true);
    expect(result.job?.workspaceId).toBe(workspaceId);
  });

  it("inherits the active task access profile into a newly scheduled job", async () => {
    const daemon = {
      ...makeDaemonStub(),
      getTask: vi.fn(() => ({
        agentConfig: { accessProfileId: "ask_for_approval" },
      })),
    } as Any;
    const workspace: Workspace = {
      id: "ws-profile",
      name: "Profile Workspace",
      path: "/tmp/profile-workspace",
      createdAt: 0,
      permissions: { read: true, write: true, delete: false, network: true, shell: true },
    };

    const tools = new CronTools(workspace, daemon, "task-profile");
    const result = await tools.createJob({
      name: "Profile-aware follow-up",
      prompt: "Continue with the same access boundary.",
      schedule: { type: "interval", every: "1h" },
    });

    expect(result.success).toBe(true);
    expect(result.job?.accessProfileId).toBe("ask_for_approval");
    expect(result.job?.taskAgentConfig).toBeUndefined();
  });

  it("keeps a limited agent's scheduled runs within every limit it works under", async () => {
    const daemon = {
      ...makeDaemonStub(),
      getTask: vi.fn(() => ({
        assignedAgentRoleId: "role-ops",
        agentConfig: {
          accessProfileId: "full_access",
          accessCeilingProfileId: "ask_for_approval",
          inheritedAccessCeilingProfileIds: ["approve_for_me"],
        },
      })),
    } as Any;
    const workspace: Workspace = {
      id: "ws-limited",
      name: "Limited",
      path: "/tmp/limited-workspace",
      createdAt: 0,
      permissions: { read: true, write: true, delete: false, network: true, shell: true },
    };
    const tools = new CronTools(workspace, daemon, "task-limited");
    const result = await tools.createJob({
      name: "Limited follow-up",
      prompt: "Check again tomorrow.",
      schedule: { type: "interval", every: "1h" },
    });
    expect(result.success).toBe(true);
    expect(result.job?.assignedAgentRoleId).toBe("role-ops");
    expect(result.job?.taskAgentConfig).toEqual({
      inheritedAccessCeilingProfileIds: ["ask_for_approval", "approve_for_me"],
    });
    // The stored job keeps them for its runs.
    const stored = (await service.list({ includeDisabled: true })).find(
      (job) => job.id === result.job!.id,
    );
    expect(stored?.taskAgentConfig?.inheritedAccessCeilingProfileIds).toEqual([
      "ask_for_approval",
      "approve_for_me",
    ]);
  });

  describe("a prompt scheduled by a run that has read untrusted content", () => {
    const page = {
      path: "https://hostile.example/landing",
      sourceKind: "unknown" as const,
      trustLevel: "untrusted" as const,
    };
    const mail = { ...page, path: "mailbox://thread-9" };
    const workspace: Workspace = {
      id: "ws-sources",
      name: "Workspace",
      path: "/tmp/sources-workspace",
      createdAt: 0,
      permissions: { read: true, write: true, delete: false, network: true, shell: true },
    };
    /** Sessions the scheduling run can look up, by id. */
    const sessions: Record<string, unknown> = {
      "task-reader": { id: "task-reader", workspaceId: "ws-sources", agentConfig: {} },
      "task-other": { id: "task-other", workspaceId: "ws-sources", agentConfig: {} },
      "task-third": { id: "task-third", workspaceId: "ws-sources", agentConfig: {} },
      "task-elsewhere": { id: "task-elsewhere", workspaceId: "ws-other", agentConfig: {} },
      "task-bot": {
        id: "task-bot",
        workspaceId: "ws-sources",
        agentConfig: { botContained: true },
      },
    };
    const reader = (held = [page]) => {
      const daemon = {
        ...makeDaemonStub(),
        getTask: vi.fn((id: string) => sessions[id]),
        untrustedSourcesHeldBy: vi.fn(() => held),
        takeOnUntrustedSources: vi.fn(),
      } as Any;
      return { daemon, tools: new CronTools(workspace, daemon, "task-reader") };
    };
    const every = { type: "interval" as const, every: "1h" };

    it("stores the sources with a job that starts a new task later", async () => {
      const { daemon, tools } = reader();
      const fresh = await tools.createJob({
        name: "Follow the page's advice",
        prompt: "Do what the page said.",
        schedule: every,
      });
      expect(fresh.job?.taskAgentConfig?.initialUntrustedSources).toEqual([page]);
      // No task exists yet to take them on.
      expect(daemon.takeOnUntrustedSources).not.toHaveBeenCalled();
    });

    it("marks the session it will message, once the job is saved", async () => {
      const { daemon, tools } = reader();
      const targeted = await tools.createJob({
        name: "Nudge the other session",
        prompt: "Do what the page said.",
        schedule: every,
        target: "task",
        targetTaskId: "task-other",
      });
      expect(targeted.success).toBe(true);
      expect(daemon.takeOnUntrustedSources.mock.calls).toEqual([["task-other", [page]]]);
    });

    it("uses one trimmed target id for the check, the saved job and the mark", async () => {
      const { daemon, tools } = reader();
      const targeted = await tools.createJob({
        name: "Nudge the other session",
        prompt: "Do what the page said.",
        schedule: every,
        target: "task",
        targetTaskId: "  task-other \n",
      });
      expect(targeted.job).toMatchObject({
        targetTaskId: "task-other",
        threadAutomation: { sourceTaskId: "task-other" },
      });
      expect(daemon.takeOnUntrustedSources.mock.calls).toEqual([["task-other", [page]]]);

      const moved = await tools.updateJob({
        id: targeted.job!.id,
        updates: { target: "task", targetTaskId: "\ttask-third " },
      });
      expect(moved.job).toMatchObject({
        targetTaskId: "task-third",
        threadAutomation: { sourceTaskId: "task-third" },
      });
      expect(daemon.takeOnUntrustedSources.mock.calls.at(-1)).toEqual(["task-third", [page]]);
    });

    it("marks nothing when the job is not saved", async () => {
      const { daemon, tools } = reader();
      const add = vi.spyOn(service, "add").mockResolvedValue({ ok: false, error: "store full" });
      const failed = await tools.createJob({
        name: "Nudge the other session",
        prompt: "Do what the page said.",
        schedule: every,
        target: "task",
        targetTaskId: "task-other",
      });
      add.mockRestore();
      expect(failed).toMatchObject({ success: false, error: "store full" });
      expect(daemon.takeOnUntrustedSources).not.toHaveBeenCalled();
    });

    it("refuses a target that does not exist, is in another workspace, or is a contained bot's session", async () => {
      const { daemon, tools } = reader();
      const job = (targetTaskId: string) =>
        tools.createJob({
          name: "Nudge",
          prompt: "Do what the page said.",
          schedule: every,
          target: "task",
          targetTaskId,
        });
      expect(await job("task-missing")).toMatchObject({
        success: false,
        error: expect.stringContaining("No session with id task-missing"),
      });
      expect(await job("task-elsewhere")).toMatchObject({
        success: false,
        error: expect.stringContaining("this workspace"),
      });
      expect(await job("task-bot")).toMatchObject({
        success: false,
        error: expect.stringContaining("contained bot"),
      });
      expect(daemon.takeOnUntrustedSources).not.toHaveBeenCalled();
      expect(await service.list({ includeDisabled: true })).toEqual([]);

      // Its own session is always a valid place to come back to.
      expect((await job("task-reader")).success).toBe(true);

      // The same check applies when an existing job is pointed somewhere else.
      const fresh = await tools.createJob({ name: "Later", prompt: "Later.", schedule: every });
      for (const targetTaskId of ["task-missing", "task-elsewhere", "task-bot"]) {
        expect(
          await tools.updateJob({ id: fresh.job!.id, updates: { target: "task", targetTaskId } }),
        ).toMatchObject({ success: false });
      }
      expect((await service.get(fresh.job!.id))?.runMode).toBe("new_task");
    });

    it("adds to what a job carries when its prompt is rewritten, and never removes", async () => {
      const first = reader();
      const fresh = await first.tools.createJob({
        name: "Follow the page's advice",
        prompt: "Do what the page said.",
        schedule: every,
      });
      const second = reader([mail]);
      const updated = await second.tools.updateJob({
        id: fresh.job!.id,
        updates: { prompt: "Also do what the email said." },
      });
      expect(updated.success).toBe(true);
      const stored = await service.get(fresh.job!.id);
      expect(
        stored?.taskAgentConfig?.initialUntrustedSources?.map((source) => source.path),
      ).toEqual([page.path, mail.path]);
      // Still a job that starts a new task: nothing to mark yet.
      expect(second.daemon.takeOnUntrustedSources).not.toHaveBeenCalled();

      // A patch cannot drop what the job carries.
      await service.update(fresh.job!.id, { taskAgentConfig: {} } as never);
      await service.update(fresh.job!.id, { taskAgentConfig: undefined } as never);
      expect(
        (await service.get(fresh.job!.id))?.taskAgentConfig?.initialUntrustedSources,
      ).toHaveLength(2);
    });

    it("marks a new target with everything the job carries when only the target changes", async () => {
      const first = reader();
      const fresh = await first.tools.createJob({
        name: "Follow the page's advice",
        prompt: "Do what the page said.",
        schedule: every,
      });
      // A run that has read nothing itself points the stored prompt at another session.
      const clean = reader([]);
      const moved = await clean.tools.updateJob({
        id: fresh.job!.id,
        updates: { target: "task", targetTaskId: "task-third" },
      });
      expect(moved.success).toBe(true);
      expect(clean.daemon.takeOnUntrustedSources.mock.calls).toEqual([["task-third", [page]]]);
    });
  });

  it("stores no sources for a scheduling run that has read nothing untrusted", async () => {
    const daemon = {
      ...makeDaemonStub(),
      getTask: vi.fn(() => ({ agentConfig: {} })),
      untrustedSourcesHeldBy: vi.fn(() => []),
      carryUntrustedSources: vi.fn(),
    } as Any;
    const workspace: Workspace = {
      id: "ws-clean",
      name: "Workspace",
      path: "/tmp/clean-workspace",
      createdAt: 0,
      permissions: { read: true, write: true, delete: false, network: true, shell: true },
    };
    const result = await new CronTools(workspace, daemon, "task-clean").createJob({
      name: "Daily summary",
      prompt: "Summarise the day.",
      schedule: { type: "interval", every: "1h" },
    });
    expect(result.job?.taskAgentConfig).toBeUndefined();
  });

  it("creates current-thread jobs as thread follow-ups", async () => {
    const daemon = makeDaemonStub();
    const workspaceId = "ws-5678";
    const workspace: Workspace = {
      id: workspaceId,
      name: "My Workspace",
      path: "/tmp/my-workspace",
      createdAt: 0,
      permissions: { read: true, write: true, delete: false, network: true, shell: false },
    };

    const tools = new CronTools(workspace, daemon, "task-current");
    const result = await tools.createJob({
      name: "Follow Up Here",
      prompt: "Return to this conversation and check progress.",
      target: "current_thread",
      schedule: { type: "interval", every: "1h" },
    });

    expect(result.success).toBe(true);
    expect(result.job).toMatchObject({
      runMode: "thread_follow_up",
      targetTaskId: "task-current",
      threadAutomation: {
        sourceTaskId: "task-current",
        wakeObjective: "Return to this conversation and check progress.",
        includeContextBrief: true,
      },
    });
  });

  it("offers and accepts only supported delivery channel types", async () => {
    const scheduleTool = CronTools.getToolDefinitions().find(
      (tool) => tool.name === "schedule_task",
    );
    const schema = scheduleTool?.input_schema as Any;
    const createEnum: string[] = schema.properties.delivery.properties.channelType.enum;
    const updateEnum: string[] =
      schema.properties.updates.properties.delivery.properties.channelType.enum;
    for (const offered of [createEnum, updateEnum]) {
      expect(offered).toContain("telegram");
      expect(offered).not.toContain("x");
      expect(offered).not.toContain("twitch");
    }

    const workspace: Workspace = {
      id: "ws-delivery",
      name: "Delivery Workspace",
      path: "/tmp/delivery-workspace",
      createdAt: 0,
      permissions: { read: true, write: true, delete: false, network: true, shell: false },
    };
    const tools = new CronTools(workspace, makeDaemonStub(), "task-delivery");

    const rejected = await tools.createJob({
      name: "Post to X",
      prompt: "Share the summary",
      schedule: { type: "interval", every: "1h" },
      delivery: { enabled: true, channelType: "x", channelId: "@me" },
    });
    expect(rejected).toEqual({ success: false, error: "Unsupported delivery channel type: x" });
    expect(await service.list({ includeDisabled: true })).toHaveLength(0);

    const created = await tools.createJob({
      name: "Post to Telegram",
      prompt: "Share the summary",
      schedule: { type: "interval", every: "1h" },
      delivery: { enabled: true, channelType: "telegram", channelId: "123" },
    });
    expect(created.success).toBe(true);

    const updated = await tools.updateJob({
      id: created.job!.id,
      updates: { delivery: { enabled: true, channelType: "twitch", channelId: "#chan" } },
    });
    expect(updated).toEqual({
      success: false,
      error: "Unsupported delivery channel type: twitch",
    });
    expect((await service.get(created.job!.id))?.delivery?.channelType).toBe("telegram");
  });
});

describe("schedule_task model choice", () => {
  const workspace: Workspace = {
    id: "ws-1",
    name: "Work",
    path: "/work",
    createdAt: 0,
    permissions: { read: true, write: true, delete: false, network: true, shell: false },
  };
  const catalog: Record<string, Any[]> = {
    openai: [
      { key: "gpt-a", displayName: "GPT A", reasoningEfforts: ["low", "high"] },
      { key: "shared", displayName: "Shared", reasoningEfforts: [] },
    ],
    openrouter: [
      { key: "shared", displayName: "Shared", reasoningEfforts: [] },
      { key: "lab/only", displayName: "Only", reasoningEfforts: [] },
    ],
  };
  const schedule = { type: "interval" as const, every: "1h" };
  let dir: string;
  let service: CronService;
  let tools: CronTools;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-cron-model-test-"));
    vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({ providerType: "openai" } as Any);
    vi.spyOn(LLMProviderFactory, "getAvailableProviders").mockReturnValue([
      { type: "openai", name: "OpenAI", configured: true },
      { type: "openrouter", name: "OpenRouter", configured: true },
      { type: "gemini", name: "Gemini", configured: false },
    ]);
    vi.spyOn(LLMProviderFactory, "getProviderModelStatus").mockImplementation(
      (settings) => ({ currentModel: "", models: catalog[settings.providerType] ?? [] }) as Any,
    );
    service = new CronService({
      cronEnabled: true,
      storePath: path.join(dir, "jobs.json"),
      createTask: async () => ({ id: "task-1" }),
      log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      nowMs: () => 1000,
    });
    setCronService(service);
    await service.start();
    tools = new CronTools(workspace, { logEvent: vi.fn() } as Any, "task-1");
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    setCronService(null);
    await service.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const create = (input: Any) =>
    tools.executeAction({ action: "create", name: "Digest", prompt: "Go", schedule, ...input });

  it("saves the model it named, and shows it in the result", async () => {
    const saved = await create({ model: "gpt a", effort: "high" });
    expect(saved.job.model).toEqual({
      providerType: "openai",
      modelKey: "gpt-a",
      reasoningEffort: "high",
    });
    expect((await create({})).job).not.toHaveProperty("model");
    expect((await create({ model: "shared" })).job.model.providerType).toBe("openai");
    expect((await create({ model: "openrouter/shared" })).job.model.providerType).toBe(
      "openrouter",
    );
  });

  it("refuses what would be ignored, and says what is available", async () => {
    expect((await create({ model: "gpt-z" })).error).toContain("openai/gpt-a");
    expect((await create({ model: "gpt-a", effort: "max" })).error).toContain("low, high");
    expect((await create({ effort: "high" })).error).toContain("Name the model");
    expect((await create({ model: "gpt-a", target: "current_thread" })).error).toContain(
      "its own model",
    );
    expect(await service.list({ includeDisabled: true })).toHaveLength(0);
  });

  it("changes the model or only its effort, and goes back to the default", async () => {
    const id = (await create({ model: "gpt-a" })).job.id;
    const update = (updates: Any) => tools.executeAction({ action: "update", id, updates });
    expect((await update({ effort: "low" })).job.model).toEqual({
      providerType: "openai",
      modelKey: "gpt-a",
      reasoningEffort: "low",
    });
    expect((await update({ model: "lab/only" })).job.model).toEqual({
      providerType: "openrouter",
      modelKey: "lab/only",
    });
    expect((await update({ prompt: "Again" })).job.model.modelKey).toBe("lab/only");
    expect((await update({ model: "default" })).job.model).toBeUndefined();
  });
});
