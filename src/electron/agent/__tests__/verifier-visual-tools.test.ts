import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withVisualAnalysisAutoApprove } from "../../../shared/command-auto-approve";
import { GPU_CHANGE_TOOLS } from "../../../shared/gpu-machines";
import {
  TOOL_GROUPS,
  type AgentConfig,
  type PermissionRule,
  type PermissionSettingsData,
} from "../../../shared/types";
import { PermissionSettingsManager } from "../../security/permission-settings-manager";
import { AgentDaemon } from "../daemon";
import { LLMProviderFactory } from "../llm/provider-factory";
import { visualConsentScopes } from "../runtime/visual-standing-consent";
import { BuiltinToolsSettingsManager } from "../tools/builtin-settings";
import { GpuMachineTools } from "../tools/gpu-machine-tools";
import { ToolRegistry } from "../tools/registry";
import { VisionTools } from "../tools/vision-tools";

// Its constructor opens the app database, which this test has no use for.
vi.mock("../tools/mention-tools", () => ({
  MentionTools: class {
    static getToolDefinitions() {
      return [];
    }
    getTools() {
      return [];
    }
    setWorkspace() {}
  },
}));

/** Real child creation, access profile, permission engine and tool registry; only the provider is faked. */
const VISUAL = ["analyze_image", "read_pdf_visual"];
let root: string;
let rules: PermissionRule[];
let tasks: Record<string, Any>;
let builtin: ReturnType<typeof BuiltinToolsSettingsManager.getDefaultSettings>;
let permissionSettings: PermissionSettingsData;
let daemon: Any;
let provider: ReturnType<typeof vi.spyOn>;

const alwaysAllow = (): PermissionRule[] =>
  visualConsentScopes().map((scope) => ({ source: "workspace_db", effect: "allow", scope }));

beforeEach(() => {
  vi.stubEnv("COWORK_APPROVAL_PROMPTS", "off");
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cowork-verifier-visual-")));
  fs.mkdirSync(path.join(root, "home"));
  for (const file of ["home/frame.png", "outside.png"])
    fs.writeFileSync(path.join(root, file), file);
  rules = [];
  tasks = {};
  builtin = BuiltinToolsSettingsManager.getDefaultSettings();
  permissionSettings = {
    version: 1,
    defaultMode: "default",
    defaultShellEnabled: false,
    defaultPermissionAccess: "default",
    defaultAccessProfileId: "ask_for_approval",
    accessProfiles: [
      {
        id: "offline",
        label: "Offline",
        description: "No network.",
        sandbox: "workspace-write",
        approval: "on-request",
        reviewer: "user",
        network: "disabled",
      },
      {
        id: "other-sites",
        label: "Other sites",
        description: "One site only.",
        sandbox: "workspace-write",
        approval: "on-request",
        reviewer: "user",
        network: "enabled",
        domainRules: [{ pattern: "example.com", access: "allow" }],
      },
    ],
    rules: [],
  };
  vi.spyOn(BuiltinToolsSettingsManager, "loadSettings").mockImplementation(() => builtin);
  vi.spyOn(PermissionSettingsManager, "loadSettings").mockImplementation(() => permissionSettings);
  vi.spyOn(GpuMachineTools, "isConfigured").mockReturnValue(true);
  vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
    providerType: "openai",
    openai: { apiKey: "test-key" },
  } as Any);
  provider = vi.spyOn(VisionTools.prototype as Any, "analyzeWithOpenAI").mockResolvedValue("A cat");
  const workspace = {
    id: "home",
    name: "Home",
    path: path.join(root, "home"),
    permissions: { read: true, write: true, delete: true, network: true, shell: true },
    createdAt: 0,
  };
  daemon = Object.assign(Object.create(AgentDaemon.prototype), {
    taskRepo: {
      findById: (id: string) => tasks[id],
      update: vi.fn(),
      create: (task: Any) => (tasks.child = { id: "child", ...task, status: "executing" }),
    },
    workspaceRepo: { findById: () => workspace },
    workspacePermissionRuleRepo: { listByWorkspaceId: () => rules },
    warnedUntrustedManifestWorkspaces: new Set(),
    activeTasks: new Map(),
    getExecutorForTask: () => null,
    getDatabase: undefined,
    startTask: vi.fn(),
    logEvent: vi.fn(),
    ensureCollaborativeRunForParentTask: vi.fn(),
    workSessionContractService: { ensureChildSession: vi.fn() },
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});

const startChild = async (
  workerRole: string,
  parentConfig: AgentConfig = { accessProfileId: "ask_for_approval" },
  agentConfig?: AgentConfig,
) => {
  tasks.parent = {
    id: "parent",
    workspaceId: "home",
    source: "manual",
    status: "executing",
    agentConfig: parentConfig,
  };
  const child = await daemon.createChildTask({
    title: "Check the frame",
    prompt: "Look at frame.png",
    workspaceId: "home",
    parentTaskId: "parent",
    agentType: "sub",
    workerRole,
    agentConfig,
  });
  const registry = new ToolRegistry(
    daemon.getEffectiveWorkspaceForTask("child"),
    daemon,
    "child",
    child.agentConfig.gatewayContext,
    child.agentConfig.toolRestrictions,
  );
  await registry.refreshUnreachableTools();
  const offered = registry.getTools().map((tool) => tool.name);
  return { registry, offered, visual: offered.filter((name) => VISUAL.includes(name)), child };
};
const look = (registry: ToolRegistry, file = "frame.png") =>
  registry.executeTool("analyze_image", { path: file, prompt: "What is it?" });

describe("a verifier looking at pictures", () => {
  it.each<[string, AgentConfig]>([
    ["a named profile", { accessProfileId: "ask_for_approval" }],
    ["Full access", { accessProfileId: "full_access" }],
    ["an older task without a profile", { permissionMode: "bypass_permissions" }],
  ])(
    "is offered the tools and may call them with Always allow, under %s",
    async (_name, config) => {
      rules = alwaysAllow();
      const { registry, visual } = await startChild("verifier", config);
      expect(visual.sort()).toEqual(VISUAL);
      await expect(look(registry)).resolves.toMatchObject({ success: true, text: "A cat" });
      const pdf = { path: "a.pdf" };
      const answer = await daemon.evaluateToolPermission("child", {
        toolName: "read_pdf_visual",
        approvalType: "data_export",
        details: { params: pdf },
      });
      expect(answer.decision).toBe("allow");
    },
  );

  it("may use the setting that covers every workspace", async () => {
    builtin = {
      ...builtin,
      toolAutoApprove: withVisualAnalysisAutoApprove(builtin.toolAutoApprove, true),
    };
    const { registry, visual } = await startChild("verifier");
    expect(visual.sort()).toEqual(VISUAL);
    await expect(look(registry)).resolves.toMatchObject({ success: true });
  });

  it.each<[string, AgentConfig]>([
    ["a named profile", { accessProfileId: "ask_for_approval" }],
    ["Full access", { accessProfileId: "full_access" }],
  ])("without consent is refused like an implementer, under %s", async (_name, config) => {
    for (const role of ["implementer", "verifier"]) {
      const { registry, visual } = await startChild(role, config);
      expect(visual, role).toEqual([]);
      await expect(look(registry), role).rejects.toThrow(/blocked by policy/);
    }
    expect(provider).not.toHaveBeenCalled();
  });

  it("keeps everything else denied", async () => {
    rules = alwaysAllow();
    const { registry, offered } = await startChild("verifier", { accessProfileId: "full_access" });
    const denied = [
      ...TOOL_GROUPS["group:memory"].filter((tool) => !VISUAL.includes(tool)),
      ...TOOL_GROUPS["group:write"],
      ...TOOL_GROUPS["group:destructive"],
      ...TOOL_GROUPS["group:image"],
      ...GPU_CHANGE_TOOLS,
      "gmail_action",
    ];
    expect(offered).toContain("read_file");
    for (const tool of denied) {
      expect(offered, tool).not.toContain(tool);
      expect(registry.isToolAllowed(tool), tool).toBe(false);
    }
    await expect(registry.executeTool("run_command", { command: "ls" })).rejects.toThrow(
      /blocked by policy/,
    );
    await expect(registry.executeTool("web_fetch", { url: "https://example.com" })).rejects.toThrow(
      /blocked by policy/,
    );
    // The consent answers one question: a file outside the workspace stays out of reach.
    await expect(look(registry, path.join(root, "outside.png"))).resolves.toMatchObject({
      success: false,
    });
    expect(provider).not.toHaveBeenCalled();
  });

  it.each<[string, AgentConfig]>([
    ["denies the memory group", { toolRestrictions: ["group:memory"] }],
    ["denies the tools", { toolRestrictions: [...VISUAL] }],
    ["has a tool list without them", { allowedTools: ["read_file"] }],
    ["is a shared chat", { gatewayContext: "group" }],
    ["has no network", { accessProfileId: "offline" }],
    ["is limited to no network", { accessCeilingProfileId: "offline" }],
    ["is itself read-only", { readOnlyExecution: true }],
    ["is in Plan mode", { permissionMode: "plan", accessProfileId: undefined }],
  ])("is refused when its parent %s", async (_name, config) => {
    rules = alwaysAllow();
    const { registry, visual, child } = await startChild(
      "verifier",
      { accessProfileId: "ask_for_approval", ...config },
      // A caller cannot claim the network for it.
      { visualAnalysisAllowed: true },
    );
    if (config.allowedTools) {
      // The executor applies the inherited list; the child must have inherited it.
      expect(child.agentConfig.allowedTools).toEqual(["read_file"]);
      return;
    }
    expect(visual).toEqual([]);
    await expect(look(registry)).rejects.toThrow(/blocked by policy/);
    expect(provider).not.toHaveBeenCalled();
  });

  it.each<[string, AgentConfig]>([
    ["no network", { accessProfileId: "offline" }],
    ["other site rules", { accessProfileId: "other-sites" }],
    ["Plan mode", { executionMode: "plan" }],
  ])("is refused when only this turn of its parent has %s", async (_name, turn) => {
    rules = alwaysAllow();
    daemon.transientAgentConfigOverrides = new Map([["parent", turn]]);
    const stored: AgentConfig = turn.executionMode ? {} : { accessProfileId: "ask_for_approval" };
    const { registry, visual } = await startChild("verifier", stored);
    expect(visual).toEqual([]);
    await expect(look(registry)).rejects.toThrow(/blocked by policy/);
    expect(provider).not.toHaveBeenCalled();
  });

  it("still follows deny rules and site rules", async () => {
    rules = [
      ...alwaysAllow(),
      {
        source: "workspace_db",
        effect: "deny",
        scope: { kind: "path", path: path.join(root, "home/frame.png") },
      },
    ];
    const denied = await startChild("verifier");
    await expect(look(denied.registry)).rejects.toThrow(/blocked by policy/);

    rules = alwaysAllow();
    const { registry } = await startChild("verifier", { accessProfileId: "other-sites" });
    await expect(look(registry)).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining("profile_domain_not_allowed"),
    });
    expect(provider).not.toHaveBeenCalled();
  });

  it("is refused when it lost the site rules of its parent's profile", async () => {
    rules = alwaysAllow();
    // Asking for more than the parent has drops the profile, and its site rules with it.
    const { registry, visual, child } = await startChild(
      "verifier",
      { accessProfileId: "other-sites" },
      { accessProfileId: "full_access" },
    );
    expect(child.agentConfig.accessProfileId).toBeUndefined();
    expect(visual).toEqual([]);
    await expect(look(registry)).rejects.toThrow(/blocked by policy/);
  });

  it("does not extend to researchers", async () => {
    rules = alwaysAllow();
    const { registry, visual, child } = await startChild("researcher", undefined, {
      visualAnalysisAllowed: true,
    });
    expect(visual).toEqual([]);
    expect(child.agentConfig.visualAnalysisAllowed).toBeUndefined();
    expect(child.agentConfig.toolRestrictions).toContain("group:memory");
    await expect(look(registry)).rejects.toThrow(/blocked by policy/);
  });
});
