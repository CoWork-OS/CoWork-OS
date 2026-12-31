import { describe, expect, it, vi } from "vitest";
import type { Task } from "../../../shared/types";
import { CLAUDE_CODE_RUNTIME_CONFIG } from "../../../shared/claude-code-runtime";
import { ONBOARDING_FIRST_TASK_OPTIONS } from "../../../shared/onboarding";
import { claudeCodeTurnPermits } from "../../agent/claude-code/provenance";
import { USER_TYPED_TASK_PROMPT } from "../../agent/task-prompt-provenance";
import { TaskCreateSchema } from "../../utils/validation";
import { createPersonTaskStarter } from "../start-person-task";

const WORKSPACE = "11111111-1111-4111-8111-111111111111";
const AGENT = "22222222-2222-4222-8222-222222222222";

vi.mock("../../agent/llm/provider-factory", () => ({
  LLMProviderFactory: {
    getAvailableProviders: () => [{ type: "openai", configured: true }],
    loadSettings: () => ({ providerType: "openai" }),
    getProviderModelStatus: () => ({ models: [{ key: "chosen" }] }),
    getConfigStatus: () => ({ currentProvider: "openai", currentModel: "chosen" }),
  },
}));
vi.mock("../../security/permission-settings-manager", () => ({
  PermissionSettingsManager: { loadSettings: () => ({ defaultAccessProfileId: "full_access" }) },
}));
vi.mock("../../agent/connected-agents/settings", () => ({
  connectedAgentRuntime: (agentId: string, options?: Record<string, string>) => ({
    kind: "agent",
    agentId,
    name: "Name from Settings",
    ...(options ? { options } : {}),
  }),
}));

function setup(overrides: { startTask?: () => Promise<void> } = {}) {
  const order: string[] = [];
  let created = 0;
  const tasks = {
    create: vi.fn(async (input: Partial<Task>) => {
      order.push("create");
      created += 1;
      return { ...input, id: `task-${created}`, createdAt: 1, updatedAt: 1 } as Task;
    }),
    createOnce: vi.fn(),
  };
  const daemon = {
    startTask: vi.fn(async () => {
      order.push("start");
      await overrides.startTask?.();
    }),
    failTask: vi.fn(),
  };
  const deps = {
    tasks,
    daemon,
    workspaces: {
      findById: vi.fn(async () => ({ id: WORKSPACE })),
      updateLastUsedAt: vi.fn(async () => undefined),
    },
    roles: { findAll: vi.fn(async () => []) },
    ensureWorkContext: vi.fn(async () => undefined),
    scheduleTitle: vi.fn(),
  };
  const start = createPersonTaskStarter(deps as never);
  return { start, deps, tasks, daemon, order };
}
const request = (extra: Record<string, unknown> = {}) =>
  TaskCreateSchema.parse({ title: "A", prompt: "Do it", workspaceId: WORKSPACE, ...extra });
const window = { fromMainWindow: true, provenance: USER_TYPED_TASK_PROMPT };

describe("starting a session for the person", () => {
  it("stores what the message box asked for, with the default access, then starts it once", async () => {
    const { start, tasks, daemon, order, deps } = setup();
    const images = [{ data: "aGk=", mimeType: "image/png" as const, sizeBytes: 2 }];
    const task = await start(
      request({
        agentConfig: { providerType: "openai", modelKey: "chosen", modelPinned: true },
        images,
      }),
      window,
    );
    expect(tasks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "A",
        prompt: "Do it",
        status: "pending",
        workspaceId: WORKSPACE,
        promptProvenance: "user_typed",
        agentConfig: expect.objectContaining({
          modelKey: "chosen",
          accessProfileId: "full_access",
        }),
      }),
    );
    expect(order).toEqual(["create", "start"]);
    expect(daemon.startTask).toHaveBeenCalledWith(task, images);
    expect(deps.workspaces.updateLastUsedAt).toHaveBeenCalledWith(WORKSPACE);
    expect(deps.scheduleTitle).not.toHaveBeenCalled();
  });

  it("gives the start permit only to a request from the app's own window", async () => {
    const { start } = setup();
    const config = { agentConfig: { externalRuntime: CLAUDE_CODE_RUNTIME_CONFIG } };
    const local = await start(request(config), window);
    const remote = await start(request(config), { ...window, fromMainWindow: false });
    expect(claudeCodeTurnPermits.takeTask(local)).toBe(true);
    expect(claudeCodeTurnPermits.takeTask(remote)).toBe(false);
  });

  it("takes an added agent's name from Settings and never titles its prompt elsewhere", async () => {
    const { start, tasks, deps } = setup();
    await start(
      request({
        generateTitle: true,
        agentConfig: { externalRuntime: { kind: "agent", agentId: AGENT, name: "Forged" } },
      }),
      window,
    );
    expect(tasks.create.mock.calls[0][0].agentConfig?.externalRuntime).toMatchObject({
      name: "Name from Settings",
    });
    expect(deps.scheduleTitle).not.toHaveBeenCalled();
    await start(request({ generateTitle: true }), window);
    expect(deps.scheduleTitle).toHaveBeenCalledOnce();
  });

  it("refuses a model that is gone before anything is stored", async () => {
    const { start, tasks } = setup();
    await expect(
      start(
        request({ agentConfig: { providerType: "openai", modelKey: "old", modelPinned: true } }),
        window,
      ),
    ).rejects.toThrow("no longer available");
    expect(tasks.create).not.toHaveBeenCalled();
  });

  it("lets the caller link the session before its first turn, and starts none without that", async () => {
    const { start, order, daemon } = setup();
    await start(request(), { ...window, onCreated: async (task) => void order.push(task.id) });
    expect(order).toEqual(["create", "task-1", "start"]);
    await expect(
      start(request(), {
        ...window,
        onCreated: async () => {
          throw new Error("No longer in the crew");
        },
      }),
    ).rejects.toThrow("No longer in the crew");
    expect(daemon.startTask).toHaveBeenCalledOnce();
    expect(daemon.failTask).toHaveBeenCalledWith("task-2", "No longer in the crew", {
      expectedRunId: "task-2",
    });
  });

  it("marks the session failed when it can't start, and says why", async () => {
    const { start, daemon } = setup({
      startTask: async () => {
        throw new Error("No free place");
      },
    });
    await expect(start(request(), window)).rejects.toThrow("No free place");
    expect(daemon.failTask).toHaveBeenCalledWith("task-1", "No free place", {
      expectedRunId: "task-1",
    });
  });

  it("lets the caller note the session before it starts, and starts nothing when that fails", async () => {
    const { start, daemon, order } = setup();
    const onCreated = vi.fn(async () => void order.push("noted"));
    const task = await start(request(), { ...window, onCreated });
    expect(onCreated).toHaveBeenCalledWith(task);
    expect(order).toEqual(["create", "noted", "start"]);
    onCreated.mockRejectedValueOnce(new Error("Stopped"));
    await expect(start(request(), { ...window, onCreated })).rejects.toThrow("Stopped");
    expect(daemon.startTask).toHaveBeenCalledOnce();
    expect(daemon.failTask).toHaveBeenCalledWith("task-2", "Stopped", { expectedRunId: "task-2" });
  });

  it("does not start the same first task twice", async () => {
    const { start, tasks, daemon } = setup();
    tasks.createOnce.mockResolvedValue({ task: { id: "earlier" }, created: false });
    const again = await start(
      request({
        submissionId: AGENT,
        agentConfig: {
          ...ONBOARDING_FIRST_TASK_OPTIONS.agentConfig,
          accessProfileId: ONBOARDING_FIRST_TASK_OPTIONS.accessProfileId,
          providerType: "openai",
          modelKey: "chosen",
        },
      }),
      window,
    );
    expect(again.id).toBe("earlier");
    expect(daemon.startTask).not.toHaveBeenCalled();
  });
});
