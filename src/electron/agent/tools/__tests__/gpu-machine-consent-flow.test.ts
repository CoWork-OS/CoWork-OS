/**
 * The question for a GPU machine, from the tool call to the answer, in every kind of task. It runs
 * the real registry, policy pipeline, permission engine and daemon approval code, with the approval
 * settings of the shipped app: under the test defaults (approval prompts on), a task that cannot
 * ask looks as if it could, which hid these cases before.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AccessApprovalPolicy,
  AccessNetworkMode,
  AccessProfileDefinition,
  AccessReviewer,
  AccessSandboxMode,
} from "../../../../shared/access-profiles";
import { GPU_TOOL_NAMES, type GpuMachine } from "../../../../shared/gpu-machines";
import { clearGpuMachineConsentsForTesting } from "../../../gpu-machines/consent";
import { GpuMachineSettingsManager } from "../../../gpu-machines/settings";
import { PermissionSettingsManager } from "../../../security/permission-settings-manager";
import { AgentDaemon } from "../../daemon";
import { GpuMachineTools } from "../gpu-machine-tools";
import { ToolRegistry } from "../registry";

vi.mock("electron", () => ({
  app: { getPath: () => "/tmp", getVersion: () => "0.0.0", isPackaged: false, on: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  shell: {},
}));

// It opens the database as soon as a registry exists, and has nothing to do with this.
vi.mock("../mention-tools", () => ({
  MentionTools: class {
    static getToolDefinitions() {
      return [];
    }
  },
}));

const machine: GpuMachine = { id: "m1", name: "render-box", host: "203.0.113.5", user: "ubuntu" };

const customProfile = (
  sandbox: AccessSandboxMode,
  approval: AccessApprovalPolicy,
  network: AccessNetworkMode,
  reviewer: AccessReviewer = "user",
): AccessProfileDefinition => ({
  id: `${sandbox}_${approval}_${network}_${reviewer}`.replace(/-/g, "_"),
  label: `${sandbox}, ${approval}, network ${network}, ${reviewer}`,
  description: "",
  sandbox,
  approval,
  reviewer,
  network,
  shellAccess: true,
});

const customProfiles = (["workspace-write", "danger-full-access"] as const).flatMap((sandbox) =>
  (["untrusted", "on-request", "never"] as const).flatMap((approval) =>
    (["on-request", "enabled"] as const).flatMap((network) =>
      (["user", "auto-review"] as const).map((reviewer) =>
        customProfile(sandbox, approval, network, reviewer),
      ),
    ),
  ),
);
const offlineProfile = customProfile("workspace-write", "on-request", "disabled");

const ENV_KEYS = ["NODE_ENV", "VITEST", "COWORK_APPROVAL_PROMPTS", "COWORK_HEADLESS"];
const savedEnv: Record<string, string | undefined> = {};

function setup(tasks: Record<string, Any>, answer: boolean | (() => boolean) = true) {
  const rows: Record<string, Any> = Object.fromEntries(
    Object.entries(tasks).map(([id, task]) => [
      id,
      { id, title: "Render a clip", status: "executing", workspaceId: "ws", ...task },
    ]),
  );
  const workspace = {
    id: "ws",
    name: "Workspace",
    path: "/mock/workspace",
    createdAt: 0,
    permissions: { read: true, write: true, delete: true, network: true, shell: true },
  };
  const rules: Any[] = [];
  const asked = vi.fn();
  const daemon = Object.assign(Object.create(AgentDaemon.prototype), {
    activeTasks: new Map(),
    pendingApprovals: new Map(),
    sessionAutoApproveAll: false,
    transientTaskAgentConfigs: new Map(),
    taskRepo: { findById: (id: string) => rows[id] },
    workspaceRepo: { findById: () => workspace },
    workspacePermissionRuleRepo: { listByWorkspaceId: async () => rules.slice() },
    approvalRepo: {
      create: async (row: Any) => ({ id: `approval-${asked.mock.calls.length}`, ...row }),
      resolvePending: async () => true,
      approvedRevisionCurrent: async () => true,
    },
    logEvent: vi.fn(),
    updateTask: vi.fn(),
    getTaskById: async (id: string) => rows[id],
    getTask: (id: string) => rows[id],
    getDatabase: undefined,
    // The card in the chat. The daemon checks the decision again before it counts.
    requestAssistantApproval: async (...args: Any[]) => {
      asked(args[0], args[2]);
      const allowed = typeof answer === "function" ? answer() : answer;
      return args[7](allowed, allowed ? "allow_once" : "deny_once");
    },
  }) as Any;
  const registryFor = (taskId: string) =>
    new ToolRegistry(daemon.getEffectiveWorkspaceForTask(taskId), daemon, taskId);
  const call = (taskId: string, tool: string = "gpu_run_command") =>
    registryFor(taskId).executeTool(tool, { machine: machine.name, command: "nvidia-smi" });
  return { call, asked, rows, rules, registryFor };
}

const started = (agentConfig: Any = {}) => ({ source: "manual", agentConfig });
const subAgent = (agentConfig: Any = {}) => ({ ...started(agentConfig), parentTaskId: "root" });
const ran = () => vi.mocked(GpuMachineTools.prototype.execute).mock.calls.length;

beforeEach(() => {
  clearGpuMachineConsentsForTesting();
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  process.env.NODE_ENV = "production";
  for (const key of ENV_KEYS.slice(1)) delete process.env[key];
  vi.spyOn(GpuMachineSettingsManager, "list").mockReturnValue([machine]);
  vi.spyOn(GpuMachineTools.prototype, "execute").mockResolvedValue({ success: true });
  vi.spyOn(PermissionSettingsManager, "loadSettings").mockReturnValue({
    version: 1,
    defaultMode: "default",
    defaultShellEnabled: true,
    accessProfiles: [...customProfiles, offlineProfile],
    rules: [],
  } as Any);
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

describe("using a GPU machine", () => {
  const profileIds = [
    "ask_for_approval",
    "approve_for_me",
    "full_access",
    ...customProfiles.map((profile) => profile.id),
  ];

  it.each(profileIds)("asks once and then runs under %s", async (accessProfileId) => {
    const { call, asked } = setup({ root: started({ accessProfileId }) });
    for (const tool of GPU_TOOL_NAMES) await call("root", tool);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(asked.mock.calls[0][1]).toContain("Let this task use the GPU machine render-box");
    expect(ran()).toBe(GPU_TOOL_NAMES.length);
  });

  it.each(["default", "accept_edits", "dangerous_only", "dont_ask", "bypass_permissions"])(
    "asks once in an older task without an access profile, in %s mode",
    async (permissionMode) => {
      const { call, asked } = setup({ root: started({ permissionMode }) });
      await call("root");
      await call("root", "gpu_job_start");
      expect(asked).toHaveBeenCalledTimes(1);
      expect(ran()).toBe(2);
    },
  );

  it("runs nothing when the person says no, and may ask again later", async () => {
    let allowed = false;
    const { call, asked } = setup(
      { root: started({ accessProfileId: "full_access" }) },
      () => allowed,
    );
    await expect(call("root")).rejects.toThrow("approval denied");
    expect(ran()).toBe(0);
    allowed = true;
    await call("root");
    expect(asked).toHaveBeenCalledTimes(2);
    expect(ran()).toBe(1);
  });

  it("goes on after the access profile or a saved rule changes in the middle of a task", async () => {
    const { call, asked, rows, rules } = setup({
      root: started({ accessProfileId: "ask_for_approval" }),
      child: subAgent({ accessProfileId: "ask_for_approval" }),
    });
    await call("root");
    await call("child");
    expect(asked).toHaveBeenCalledTimes(1);

    rows.root.agentConfig = { accessProfileId: "full_access" };
    rows.child.agentConfig = { accessProfileId: "full_access" };
    await call("root");
    await call("child");
    expect(asked).toHaveBeenCalledTimes(2);

    rules.push({
      source: "workspace_db",
      effect: "allow",
      scope: { kind: "command_prefix", prefix: "npm test" },
    });
    await call("root");
    await call("child");
    await call("root");
    expect(asked).toHaveBeenCalledTimes(3);
    expect(ran()).toBe(7);
  });

  it("is not offered where the access profile turns the network off, and never asks", async () => {
    const { call, asked, registryFor } = setup({
      root: started({ accessProfileId: offlineProfile.id }),
      online: started({ accessProfileId: "full_access" }),
    });
    const offered = (taskId: string) =>
      registryFor(taskId)
        .getTools()
        .some((tool) => tool.name === "gpu_run_command");
    expect([offered("root"), offered("online")]).toEqual([false, true]);
    await expect(call("root")).rejects.toThrow("blocked by policy");
    expect(asked).not.toHaveBeenCalled();
    expect(ran()).toBe(0);
  });
});

describe("a sub-agent using a GPU machine", () => {
  it.each(["ask_for_approval", "approve_for_me", "full_access"])(
    "works with the answer given to its main task under %s",
    async (accessProfileId) => {
      const { call, asked } = setup({
        root: started({ accessProfileId }),
        child: subAgent({ accessProfileId }),
        grandchild: { ...subAgent({ accessProfileId }), parentTaskId: "child" },
        stranger: started({ accessProfileId }),
      });
      await call("root", "gpu_machines");
      for (const tool of GPU_TOOL_NAMES) await call("child", tool);
      await call("grandchild");
      expect(asked).toHaveBeenCalledTimes(1);
      expect(ran()).toBe(GPU_TOOL_NAMES.length + 2);
      // Another task has its own question.
      await call("stranger");
      expect(asked).toHaveBeenCalledTimes(2);
    },
  );

  it("is told what helps when its main task has not asked yet", async () => {
    const { call, asked } = setup({
      root: started({ accessProfileId: "full_access" }),
      child: subAgent({ accessProfileId: "full_access" }),
    });
    await expect(call("child")).rejects.toThrow(/main task must call gpu_machines/);
    expect(asked).not.toHaveBeenCalled();
    await call("root", "gpu_machines");
    await call("child");
    expect(ran()).toBe(2);
  });

  it("loses the permission when the machine now points somewhere else", async () => {
    const { call } = setup({ root: started(), child: subAgent() });
    await call("root");
    vi.mocked(GpuMachineSettingsManager.list).mockReturnValue([
      { ...machine, host: "203.0.113.9" },
    ]);
    await expect(call("child")).rejects.toThrow(/main task must call gpu_machines/);
  });
});

describe("a task that cannot ask", () => {
  const unattended: Array<[string, Any]> = [
    ["a scheduled task", { source: "cron" }],
    ["an Autonomous task", { agentConfig: { autonomousMode: true, allowUserInput: false } }],
    ["a cowork run", { agentConfig: { cli: { owner: "cowork-run" } } }],
    ["a task from a channel", { agentConfig: { gatewayContext: "private" } }],
    ["a heartbeat", { source: "api", heartbeatRunId: "run" }],
  ];

  it.each(
    unattended.flatMap(([label, task]) =>
      ["ask_for_approval", "full_access"].map((id) => [label, id, task] as const),
    ),
  )("refuses %s under %s at once and says what to do", async (_label, accessProfileId, task) => {
    const { call, asked } = setup({
      root: { ...started(), ...task, agentConfig: { ...task.agentConfig, accessProfileId } },
      child: subAgent({ ...task.agentConfig, accessProfileId }),
    });
    await expect(call("root")).rejects.toThrow(/start it as a normal session in the app/);
    await expect(call("child")).rejects.toThrow(/start it as a normal session in the app/);
    expect(asked).not.toHaveBeenCalled();
    expect(ran()).toBe(0);
  });

  it("refuses in a headless app", async () => {
    process.env.COWORK_HEADLESS = "1";
    const { call, asked } = setup({ root: started({ accessProfileId: "full_access" }) });
    await expect(call("root")).rejects.toThrow(/start it as a normal session in the app/);
    expect(asked).not.toHaveBeenCalled();
  });
});
