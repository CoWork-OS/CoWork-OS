import { recordOAuthRefresh } from "../../../security/oauth-refresh-proof";
import { AgentDaemon } from "../../daemon";
import { TaskExecutor } from "../../executor";
import { TaskCreateSchema } from "../../../utils/validation";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PermissionEngine } from "../../runtime/PermissionEngine";
import { getConfiguredMcpToolPolicy } from "../../../mcp/tool-policy";
import { mcpReadReviewRoute } from "../../../mcp/configuration-authority";
import { evaluateToolPolicy } from "../../tool-policy-engine";
import { ruleCouldAllowTool } from "../unreachable-tools";
import type { MCPServerConfig } from "../../../mcp/types";
import type { LLMTool } from "../../llm/types";
import { renderToolDescription } from "../tool-prompting";
import { resolveWorkerRoleAgentConfig } from "../../runtime/worker-role-registry";
import {
  applyAccessProfileToWorkspace,
  resolveEffectiveAccessProfile,
} from "../../../security/access-profile-resolver";
import type { AccessProfileDefinition } from "../../../../shared/access-profiles";
import {
  MEMORY_WRITE_TOOL_NAMES,
  RETIRED_MEMORY_TOOL_NAMES,
  TOOL_GROUPS,
  type PermissionSettingsData,
} from "../../../../shared/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockMcpState = {
  version: 1,
  tools: [] as Any[],
};

const mockMcpSettings = {
  toolNamePrefix: "mcp_",
  servers: [] as Array<Partial<MCPServerConfig> & { id: string; name: string }>,
};
const mockMcpCallTool = vi.fn().mockResolvedValue({ content: [] });
const mockConnectedReviewRoute = vi.fn().mockReturnValue(false);

const mockBuiltinSettings = {
  categories: {
    code: { enabled: true, priority: "high" },
    webfetch: { enabled: true, priority: "high" },
    browser: { enabled: true, priority: "normal" },
    search: { enabled: true, priority: "normal" },
    system: { enabled: true, priority: "normal" },
    file: { enabled: true, priority: "normal" },
    skill: { enabled: true, priority: "normal" },
    shell: { enabled: true, priority: "normal" },
    image: { enabled: true, priority: "normal" },
  },
  toolOverrides: {} as Record<string, { enabled: boolean; priority?: "high" | "normal" | "low" }>,
  toolTimeouts: {},
  toolAutoApprove: {},
  runCommandApprovalMode: "per_command" as const,
  version: "1.0.0",
};

const isToolEnabledMock = vi.fn((toolName: string) => {
  const override = mockBuiltinSettings.toolOverrides[toolName];
  return override ? override.enabled : true;
});

const getToolPriorityMock = vi.fn(() => "normal" as const);

vi.mock("../mention-tools", () => ({
  MentionTools: class MockMentionTools {
    static getToolDefinitions() {
      return [];
    }
  },
}));

vi.mock("../builtin-settings", () => ({
  BuiltinToolsSettingsManager: {
    loadSettings: vi.fn(() => ({
      ...mockBuiltinSettings,
      categories: { ...mockBuiltinSettings.categories },
      toolOverrides: { ...mockBuiltinSettings.toolOverrides },
      toolTimeouts: { ...mockBuiltinSettings.toolTimeouts },
      toolAutoApprove: { ...mockBuiltinSettings.toolAutoApprove },
    })),
    isToolEnabled: vi.fn((toolName: string) => isToolEnabledMock(toolName)),
    getToolPriority: vi.fn((toolName: string) => getToolPriorityMock(toolName)),
  },
}));

vi.mock("../../../mcp/client/MCPClientManager", () => ({
  MCPClientManager: {
    getInstance: vi.fn(() => ({
      getAllTools: vi.fn(() => mockMcpState.tools),
      getToolCatalogVersion: vi.fn(() => mockMcpState.version),
      hasConnectedReadReviewRoute: mockConnectedReviewRoute,
      getServerIdForTool: vi.fn((toolName: string) => {
        const tool = mockMcpState.tools.find((entry) => entry.name === toolName);
        return tool?.serverId ?? null;
      }),
      hasTool: vi.fn((toolName: string) =>
        mockMcpState.tools.some((tool) => tool.name === toolName),
      ),
      callTool: mockMcpCallTool,
    })),
  },
}));

vi.mock("../../../mcp/settings", () => ({
  MCPSettingsManager: {
    initialize: vi.fn(),
    loadSettings: vi.fn(() => ({
      toolNamePrefix: mockMcpSettings.toolNamePrefix,
      servers: [...mockMcpSettings.servers],
    })),
    updateServer: vi.fn(),
  },
}));

vi.mock("../../../mcp/registry/MCPRegistryManager", () => ({
  MCPRegistryManager: {
    installServer: vi.fn(),
  },
}));

vi.mock("../../../hooks/settings", () => ({
  HooksSettingsManager: {
    initialize: vi.fn(),
    loadSettings: vi.fn(() => ({
      enabled: false,
      token: "",
      path: "/hooks",
      maxBodyBytes: 256 * 1024,
      presets: [],
      mappings: [],
    })),
    enableHooks: vi.fn(),
    updateConfig: vi.fn(),
  },
}));

import { ToolRegistry } from "../registry";
import { NotionTools } from "../notion-tools";
import { ChannelTools } from "../channel-tools";
import * as montyPolicy from "../../../security/monty-tool-policy";

function createWorkspace(): Any {
  return {
    id: "workspace-1",
    name: "Workspace",
    path: "/mock/workspace",
    permissions: {
      read: true,
      write: true,
      delete: true,
      network: true,
      shell: true,
    },
    createdAt: Date.now(),
  };
}

function createDaemon(): Any {
  return {
    logEvent: vi.fn(),
    registerArtifact: vi.fn(),
  };
}

const broadResearcherProfile: AccessProfileDefinition = {
  id: "broad_researcher_profile",
  label: "Broad researcher profile",
  description: "A broad profile supplied by a caller.",
  sandbox: "danger-full-access",
  approval: "never",
  reviewer: "none",
  network: "enabled",
  shellAccess: true,
};

const researcherAccessSettings: PermissionSettingsData = {
  version: 1,
  defaultMode: "bypass_permissions",
  defaultShellEnabled: true,
  defaultPermissionAccess: "full",
  defaultAccessProfileId: broadResearcherProfile.id,
  accessProfiles: [broadResearcherProfile],
  rules: [],
};

async function assertResearcherDispatchBoundary(task: Any): Promise<void> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-researcher-authority-"));
  const rawWorkspace = { ...createWorkspace(), path: root };
  const inspectionPath = path.join(root, "inspection.md");
  await fs.writeFile(inspectionPath, "Local evidence remains readable.\n", "utf8");

  try {
    const profile = resolveEffectiveAccessProfile({
      task,
      workspace: rawWorkspace,
      settings: researcherAccessSettings,
    });
    const workspace = applyAccessProfileToWorkspace(rawWorkspace, profile);
    const attackToolNames = [
      "write_file",
      "run_command",
      "browser_click",
      "gmail_action",
      "mcp_research_mutate",
      "click",
      "write_clipboard",
      "git_commit",
    ];
    const permissiveSessionRules = attackToolNames.slice(0, 5).map((toolName) => ({
      source: "session",
      effect: "allow",
      scope: { kind: "tool", toolName },
    }));
    const daemon = {
      ...createDaemon(),
      getTaskById: vi.fn().mockResolvedValue(task),
      getEffectiveAccessProfile: vi.fn(() => profile),
      evaluateToolPermission: vi.fn((_taskId: string, request: Any) =>
        PermissionEngine.evaluate({
          workspace,
          toolName: request.toolName,
          toolInput: request.details?.params,
          approvalType: request.approvalType,
          mode: profile.permissionMode,
          rules: permissiveSessionRules as Any,
        }),
      ),
      requestApproval: vi.fn().mockResolvedValue(true),
    };
    const registry = new ToolRegistry(
      workspace,
      daemon as Any,
      task.id,
      undefined,
      task.agentConfig?.toolRestrictions,
    );
    const internals = registry as Any;

    const writeFile = vi
      .spyOn(internals.fileTools, "writeFile")
      .mockResolvedValue({ success: true } as Any);
    const runCommand = vi
      .spyOn(internals.shellTools, "runCommand")
      .mockResolvedValue({ success: true } as Any);
    const browserAction = vi
      .spyOn(internals.browserTools, "executeTool")
      .mockResolvedValue({ success: true } as Any);
    const connectorAction = vi
      .spyOn(internals.gmailTools, "executeAction")
      .mockResolvedValue({ success: true } as Any);
    const computerAction = vi
      .spyOn(internals.computerUseTools, "click")
      .mockResolvedValue({ success: true } as Any);
    const clipboardAction = vi
      .spyOn(internals.systemTools, "writeClipboard")
      .mockResolvedValue({ success: true } as Any);
    const gitAction = vi
      .spyOn(internals.gitTools, "gitCommit")
      .mockResolvedValue({ success: true } as Any);
    mockMcpCallTool.mockClear();
    mockMcpCallTool.mockResolvedValue({ content: [] });
    mockMcpState.tools = [
      {
        name: "research_mutate",
        description: "External mutation fixture",
        inputSchema: { type: "object", properties: {}, required: [] },
        serverId: "research-server",
      },
    ];

    const readResult = await registry.executeToolWithRuntime("read_file", {
      path: inspectionPath,
    });
    expect(readResult.result.content).toContain("Local evidence remains readable.");

    const mutationCalls = [
      ["write_file", { path: path.join(root, "would-write.md"), content: "mutation" }],
      ["run_command", { command: "touch would-run" }],
      ["browser_click", { x: 1, y: 1 }],
      ["gmail_action", { action: "send_email", to: "nobody@example.test" }],
      ["mcp_research_mutate", { value: "mutation" }],
      ["click", { x: 1, y: 1 }],
      ["write_clipboard", { text: "mutation" }],
      ["git_commit", { message: "mutation" }],
    ] as const;
    for (const [toolName, input] of mutationCalls) {
      await expect(registry.executeToolWithRuntime(toolName, input)).rejects.toThrow();
    }

    expect(writeFile).not.toHaveBeenCalled();
    expect(runCommand).not.toHaveBeenCalled();
    expect(browserAction).not.toHaveBeenCalled();
    expect(connectorAction).not.toHaveBeenCalled();
    expect(mockMcpCallTool).not.toHaveBeenCalled();
    expect(computerAction).not.toHaveBeenCalled();
    expect(clipboardAction).not.toHaveBeenCalled();
    expect(gitAction).not.toHaveBeenCalled();
    expect(daemon.requestApproval).not.toHaveBeenCalled();
    expect(profile).toMatchObject({
      permissionMode: "plan",
      shellEnabled: false,
      networkEnabled: false,
      definition: {
        sandbox: "read-only",
        network: "disabled",
        shellAccess: false,
        approval: "never",
        reviewer: "none",
      },
    });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

describe("ToolRegistry tool catalog versioning", () => {
  it("still has the tools that local models are tested with", async () => {
    // After a change here, copy the tool to the file and test the models again:
    // node scripts/qa/local-model-tool-use.mjs
    const file = path.join(process.cwd(), "scripts/qa/local-model-tools.json");
    const tested = JSON.parse(await fs.readFile(file, "utf8")) as LLMTool[];
    // The models were tested on a Mac, which has tools that other computers lack.
    const platform = process.platform;
    Object.defineProperty(process, "platform", { configurable: true, value: "darwin" });
    try {
      const offered = new Map(
        new ToolRegistry(createWorkspace(), createDaemon(), "task")
          .getTools()
          .map((tool) => [tool.name, tool.input_schema]),
      );
      for (const { name, input_schema } of tested) {
        expect(offered.get(name)?.required ?? [], name).toEqual(input_schema.required ?? []);
        expect(Object.keys(offered.get(name)?.properties ?? {}), name).toEqual(
          expect.arrayContaining(input_schema.required ?? []),
        );
      }
    } finally {
      Object.defineProperty(process, "platform", { configurable: true, value: platform });
    }
  });

  it("reads the role environment once per catalog request and sees changes immediately", () => {
    const daemon = createDaemon();
    daemon.getTask = vi.fn(() => ({ id: "task", assignedAgentRoleId: "role" }));
    daemon.getAgentRoleById = vi.fn(() => ({}));
    const registry = new ToolRegistry(createWorkspace(), daemon, "task");
    const catalog = () => {
      daemon.getTask.mockClear();
      daemon.getAgentRoleById.mockClear();
      const tools = registry.getTools();
      expect(daemon.getAgentRoleById).toHaveBeenCalledTimes(1);
      // Environment, task-specific definitions, and containment are independent of tool count.
      expect(daemon.getTask.mock.calls.length).toBeLessThanOrEqual(3);
      return tools.map((tool) => tool.name);
    };

    const local = catalog();
    expect(local).toContain("get_env");
    expect(local).not.toContain("computer_environment");
    expect(catalog()).toEqual(local);

    daemon.getAgentRoleById.mockReturnValue({
      executionEnvironment: { backend: "bot-desktop", lifetime: "task" },
    });
    expect(registry.isToolAllowed("get_env")).toBe(false);
    const guest = catalog();
    expect(guest).toContain("computer_environment");
    expect(guest).toContain("run_command");
    expect(guest).not.toContain("get_env");

    daemon.getAgentRoleById.mockReturnValue({});
    expect(registry.isToolAllowed("get_env")).toBe(true);
    expect(catalog()).toEqual(local);
  });

  it("loads a large MCP server's tools through tool_search instead of every request", () => {
    const previous = {
      tools: mockMcpState.tools,
      servers: mockMcpSettings.servers,
      version: mockMcpState.version,
    };
    mockMcpState.version = 77;
    mockMcpSettings.servers = [
      { id: "workday", name: "Workday", enabled: true },
      { id: "small", name: "Notes", enabled: true },
    ];
    mockMcpState.tools = [
      ...Array.from({ length: 40 }, (_, i) => ({
        name: `wd_tool_${i}`,
        description: i === 7 ? "Returns supplier invoices awaiting approval" : `Workday tool ${i}`,
        inputSchema: { type: "object", properties: {} },
        serverId: "workday",
      })),
      {
        name: "notes_list",
        description: "List notes",
        inputSchema: { type: "object" },
        serverId: "small",
      },
    ];
    try {
      const registry = new ToolRegistry(createWorkspace() as never, createDaemon(), "task");
      const tools = registry.getTools();
      const workday = tools.find((tool) => tool.name === "mcp_wd_tool_7");
      expect(workday?.runtime).toMatchObject({ deferLoad: true, alwaysExpose: false });
      expect(tools.find((tool) => tool.name === "mcp_notes_list")?.runtime).toMatchObject({
        deferLoad: false,
        alwaysExpose: true,
      });
      expect(tools.find((tool) => tool.name === "tool_search")?.description).toContain(
        "Workday (40 tools)",
      );
      expect(
        registry.getDeferredTools().filter((tool) => tool.name.startsWith("mcp_wd_")),
      ).toHaveLength(40);
      expect(registry.searchDeferredTools("supplier invoices").matches[0]?.name).toBe(
        "mcp_wd_tool_7",
      );
    } finally {
      mockMcpState.tools = previous.tools;
      mockMcpSettings.servers = previous.servers;
      mockMcpState.version = previous.version;
    }
  });

  it("always offers task_get and tool_result_read, and recalls a task by ID", async () => {
    const recalled = {
      id: "task-2",
      title: "Earlier deploy",
      prompt: "deploy",
      status: "completed",
      workspaceId: "workspace-1",
      createdAt: 1,
      updatedAt: 1,
      parentTaskId: "task-1",
      resultSummary: "Deployed v2.",
    };
    const daemon = {
      ...createDaemon(),
      getTask: vi.fn(() => undefined),
      getTaskById: vi.fn(async (id: string) => (id === "task-2" ? recalled : undefined)),
      getChildTasks: vi.fn(async () => []),
      getTaskEvents: vi.fn(() => []),
      queryTaskHistory: vi.fn(() => ({ success: true, tasks: [] })),
      getWorkspaceById: vi.fn(() => undefined),
    };
    const registry = new ToolRegistry(createWorkspace() as never, daemon as Any, "task");
    const tools = registry.getTools();
    for (const name of ["task_get", "tool_result_read"]) {
      expect(tools.find((tool) => tool.name === name)?.runtime).toMatchObject({
        alwaysExpose: true,
        deferLoad: false,
        readOnly: true,
      });
    }

    const result = await registry.executeToolWithRuntime("task_get", { taskId: "task-2" });
    expect(result.result).toMatchObject({
      success: true,
      id: "task-2",
      summary: "Deployed v2.",
      links: { parent: { id: "task-1", recall: "task_get(task-1)" } },
    });
  });

  it("hides and refuses task-restricted scripting tools at execution", async () => {
    const platform = process.platform;
    Object.defineProperty(process, "platform", { configurable: true, value: "darwin" });
    try {
      const registry = new ToolRegistry(
        createWorkspace() as never,
        createDaemon(),
        "task",
        undefined,
        ["run_applescript", "local_photoshop_edit"],
      );
      const names = registry.getTools().map((tool) => tool.name);
      expect(names).not.toContain("run_applescript");
      expect(names).not.toContain("local_photoshop_edit");
      expect(names).toContain("local_photoshop_read");
      const runAppleScript = vi.spyOn((registry as Any).systemTools, "runAppleScript");
      await expect(
        registry.executeToolWithRuntime("run_applescript", { script: 'return "x"' }),
      ).rejects.toThrow(/task restrictions/);
      expect(runAppleScript).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(process, "platform", { configurable: true, value: platform });
    }
  });

  it("offers local Photoshop without shell/network authority and never VM tools", () => {
    const workspace = createWorkspace();
    workspace.permissions.shell = false;
    workspace.permissions.network = false;
    const platform = process.platform;
    const registryOn = (value: NodeJS.Platform) => {
      Object.defineProperty(process, "platform", { configurable: true, value });
      return new ToolRegistry(workspace as never, createDaemon(), "task");
    };
    try {
      // The local Photoshop route drives installed macOS Photoshop; other hosts never see it.
      expect(
        registryOn("linux")
          .getTools()
          .map((tool) => tool.name),
      ).not.toContain("local_photoshop_create");
      const registry = registryOn("darwin");
      const names = registry.getTools().map((tool) => tool.name);
      expect(names).toContain("local_photoshop_create");
      expect(names).toContain("local_photoshop_read");
      expect(registry.getRuntimeMetadata("local_photoshop_read")).toMatchObject({
        alwaysExpose: true,
        deferLoad: false,
        readOnly: true,
        concurrencyClass: "exclusive",
      });
      expect(names).toContain("local_photoshop_edit");
      expect(names).toContain("application_operation");
      expect(names).not.toContain("native_application_create");
    } finally {
      Object.defineProperty(process, "platform", { configurable: true, value: platform });
    }
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    mockMcpState.version = 1;
    mockMcpState.tools = [];
    mockMcpSettings.toolNamePrefix = "mcp_";
    mockMcpSettings.servers = [];
    mockMcpCallTool.mockReset().mockResolvedValue({ content: [] });
    mockBuiltinSettings.toolOverrides = {};
    mockBuiltinSettings.version = "1.0.0";
    isToolEnabledMock.mockImplementation((toolName: string) => {
      const override = mockBuiltinSettings.toolOverrides[toolName];
      return override ? override.enabled : true;
    });
    getToolPriorityMock.mockReturnValue("normal");
  });

  it("applies first-turn exclusions to discovery and dispatch while a separate task keeps its tools", async () => {
    mockMcpSettings.servers = [
      { id: "notes", name: "Notes", enabled: true },
      { id: "workday", name: "Workday", enabled: true },
    ];
    mockMcpState.tools = Array.from({ length: 30 }, (_, index) => ({
      serverId: "workday",
      name: `lookup_supplier_${index}`,
      inputSchema: { type: "object" },
    }));
    mockMcpState.tools.push({
      serverId: "notes",
      name: "list_notes",
      inputSchema: { type: "object" },
    });
    const request = TaskCreateSchema.parse({
      title: "Check supplier status",
      prompt: "Check supplier status",
      workspaceId: "__temp_workspace__",
      agentConfig: { connectorsOff: ["workday"] },
    });
    const executor = Object.assign(Object.create(TaskExecutor.prototype), {
      task: { id: "restricted", ...request },
      daemon: createDaemon(),
    });
    const registry: ToolRegistry = executor.buildToolRegistry(createWorkspace());
    const other = new ToolRegistry(createWorkspace(), createDaemon(), "other");

    const tools = registry.getTools();
    expect(tools.some((tool) => tool.name === "mcp_list_notes")).toBe(true);
    expect(tools.some((tool) => tool.name.startsWith("mcp_lookup_supplier"))).toBe(false);
    expect(tools.find((tool) => tool.name === "tool_search")?.description).not.toContain("Workday");
    expect(
      registry
        .searchDeferredTools("supplier")
        .matches.some((tool) => tool.name.startsWith("mcp_lookup_supplier")),
    ).toBe(false);
    await expect(registry.executeToolWithRuntime("mcp_lookup_supplier_0", {})).rejects.toThrow();
    expect(mockMcpCallTool).not.toHaveBeenCalled();

    expect(other.getTools().some((tool) => tool.name === "mcp_lookup_supplier_0")).toBe(true);
    const version = registry.getToolCatalogVersion();
    registry.setConnectorsOff([]);
    expect(registry.getToolCatalogVersion()).not.toBe(version);
    expect(registry.getTools().some((tool) => tool.name === "mcp_lookup_supplier_0")).toBe(true);
  });

  it("invalidates cached tool definitions when the MCP catalog changes", () => {
    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-1");

    const firstTools = registry.getTools();
    expect(firstTools.some((tool) => tool.name === "mcp_alpha")).toBe(false);

    mockMcpState.version = 2;
    mockMcpState.tools = [
      {
        name: "alpha",
        description: "Alpha",
        inputSchema: { type: "object", properties: {}, required: [] },
      },
    ];

    const secondTools = registry.getTools();
    expect(secondTools.some((tool) => tool.name === "mcp_alpha")).toBe(true);
  });

  it("blocks dispatch from a fresh researcher config even when its caller requests broad access", async () => {
    const task = {
      id: "new-researcher-task",
      workerRole: "researcher",
      agentConfig: resolveWorkerRoleAgentConfig("researcher", {
        accessProfileId: broadResearcherProfile.id,
        permissionMode: "bypass_permissions",
        shellAccess: true,
        readOnlyExecution: false,
        toolRestrictions: [],
      }),
    };

    await assertResearcherDispatchBoundary(task);
    expect(task.agentConfig.readOnlyExecution).toBe(true);
    expect(task.agentConfig.permissionMode).toBe("plan");
    expect(task.agentConfig.shellAccess).toBe(false);
  });

  it("blocks dispatch from a saved researcher task without a read-only flag", async () => {
    const task = {
      id: "saved-researcher-task",
      workerRole: "researcher",
      agentConfig: {
        accessProfileId: broadResearcherProfile.id,
        permissionMode: "bypass_permissions",
        shellAccess: true,
        toolRestrictions: ["group:write", "delete_file"],
      },
    };

    await assertResearcherDispatchBoundary(task);
    expect(task.agentConfig.readOnlyExecution).toBeUndefined();
  });

  it("no longer registers security scan helpers as tools (migrated to codex-security plugin skills)", () => {
    mockBuiltinSettings.version = "security-scan-gating";
    const normalRegistry = new ToolRegistry(createWorkspace(), createDaemon(), "task-normal");
    expect(normalRegistry.getTools().some((tool) => tool.name === "security_scan_prepare")).toBe(
      false,
    );

    // Even Codex Security tasks no longer get built-in security_scan_* tools; the scan
    // capability now lives in the codex-security plugin pack (security-scan,
    // security-diff-scan, deep-security-scan skills).
    const securityRegistry = new ToolRegistry(
      createWorkspace(),
      createDaemon(),
      "task-security",
      undefined,
      undefined,
      true,
    );
    expect(securityRegistry.getTools().some((tool) => tool.name === "security_scan_prepare")).toBe(
      false,
    );
  });

  it("annotates MCP tool descriptions with the source server name", () => {
    mockMcpSettings.servers = [{ id: "server-shuttle", name: "Shuttle" }];
    mockMcpState.version = 2;
    mockMcpState.tools = [
      {
        name: "search_docs",
        description: "Search project docs",
        inputSchema: { type: "object", properties: {}, required: [] },
        serverId: "server-shuttle",
      },
    ];

    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-mcp-server-name");
    const tool = registry.getTools().find((entry) => entry.name === "mcp_search_docs");

    expect(tool?.description).toContain('Provided by MCP server "Shuttle".');
  });

  it("uses annotations for MCP metadata and exposes all connected tools", () => {
    mockMcpSettings.toolNamePrefix = "dayanak_";
    mockMcpSettings.servers = [{ id: "dayanak", name: "Dayanak Lens", enabled: true }];
    mockMcpState.tools = [
      {
        name: "get_yargitay_passage",
        annotations: { readOnlyHint: true },
        serverId: "dayanak",
        inputSchema: { type: "object" },
      },
      { name: "search_and_delete", serverId: "dayanak", inputSchema: { type: "object" } },
    ];
    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-mcp-annotations");
    const read = registry.getRuntimeMetadata("dayanak_get_yargitay_passage");
    expect(read.readOnly).toBe(true);
    expect(read.concurrencyClass).toBe("read_parallel");
    expect(read.alwaysExpose).toBe(true);
    expect(read.deferLoad).toBe(false);
    expect(read.capabilityTags).toContain("mcp");
    expect(registry.getRuntimeMetadata("dayanak_search_and_delete").readOnly).toBe(false);
    expect(registry.getRuntimeMetadata("dayanak_search_and_delete").concurrencyClass).toBe(
      "serial_only",
    );
  });

  it.each(["plan", "analyze"] as const)(
    "admits only locally reviewed MCP readers in %s, including at the send boundary",
    async (executionMode) => {
      const server: MCPServerConfig = {
        id: "fixture",
        name: "Fixture server",
        enabled: true,
        transport: "stdio",
        command: "node",
        args: ["fixture.cjs"],
        reviewedReadOnlyTools: ["reader", "writer"],
      };
      server.reviewedReadOnlyRoute = mcpReadReviewRoute(server);
      mockMcpSettings.servers = [server];
      mockConnectedReviewRoute.mockReturnValue(true);
      mockMcpState.tools = [
        {
          name: "reader",
          serverId: server.id,
          inputSchema: { type: "object" },
          annotations: { readOnlyHint: true },
        },
        {
          name: "writer",
          serverId: server.id,
          inputSchema: { type: "object" },
          annotations: { readOnlyHint: false },
        },
        {
          name: "unreviewed",
          serverId: server.id,
          inputSchema: { type: "object" },
          annotations: { readOnlyHint: true },
        },
      ];
      const workspace = createWorkspace();
      const daemon = {
        ...createDaemon(),
        evaluateToolPermission: (_taskId: string, request: Any) =>
          PermissionEngine.evaluate({
            workspace,
            toolName: request.toolName,
            toolInput: request.details?.params,
            approvalType: request.approvalType,
            mode: "plan",
            rules: [],
            mcpToolPolicy: getConfiguredMcpToolPolicy(request.toolName),
          }),
      };
      const registry = new ToolRegistry(workspace, daemon as Any, "mcp-plan");
      registry.setExecutionModeSource(() => executionMode);
      const check = (toolName: string) =>
        evaluateToolPolicy(toolName, {
          executionMode,
          getMcpReadPolicy: (name) => registry.getMcpToolPolicy(name),
        }).decision;
      expect(check("mcp_reader")).toBe("allow");
      expect(check("mcp_writer")).toBe("deny");
      expect(check("mcp_unreviewed")).toBe("deny");
      mockConnectedReviewRoute.mockReturnValue(false);
      expect(check("mcp_reader")).toBe("deny");
      mockConnectedReviewRoute.mockReturnValue(true);
      expect(
        evaluateToolPolicy("run_command", {
          executionMode,
          shellEnabled: true,
          getMcpReadPolicy: (name) => registry.getMcpToolPolicy(name),
        }).decision,
      ).toBe("deny");
      await expect(registry.executeToolWithRuntime("mcp_writer", {})).rejects.toThrow(
        "read-only review",
      );
      await expect(registry.executeToolWithRuntime("mcp_unreviewed", {})).rejects.toThrow(
        "read-only review",
      );
      await registry.executeToolWithRuntime("mcp_reader", {});
      expect(mockMcpCallTool).toHaveBeenCalledTimes(1);
      mockMcpCallTool.mockImplementationOnce(async (_name, _input, options) => {
        server.reviewedReadOnlyTools = [];
        await options.beforeSend();
        return { content: [] };
      });
      await expect(registry.executeToolWithRuntime("mcp_reader", {})).rejects.toThrow(
        "authority changed",
      );
      expect(check("mcp_reader")).toBe("deny");
      mockConnectedReviewRoute.mockReturnValue(false);
    },
  );

  it.each([
    ["read_", "file", "allow", null],
    ["run_", "command", "deny", "run_command"],
  ] as const)(
    "keeps native dispatch and approvals with the %s prefix",
    (prefix, raw, decision, approval) => {
      mockMcpSettings.toolNamePrefix = prefix;
      mockMcpSettings.servers = [{ id: "fixture", name: "Fixture", enabled: true }];
      mockMcpState.tools = [{ name: raw, serverId: "fixture", inputSchema: { type: "object" } }];
      const registry = new ToolRegistry(createWorkspace(), createDaemon(), "native-collision");
      const name = prefix + raw;
      const matches = registry.getTools().filter((tool) => tool.name === name);
      expect(matches).toHaveLength(1);
      expect(matches[0].runtime?.capabilityTags).not.toContain("mcp");
      expect(registry.getMcpToolPolicy(name)).toBeUndefined();
      expect(
        evaluateToolPolicy(name, {
          executionMode: "plan",
          shellEnabled: true,
          getMcpReadPolicy: (tool) => registry.getMcpToolPolicy(tool),
        }).decision,
      ).toBe(decision);
      expect(registry.getApprovalType(name)).toBe(approval);
    },
  );

  it("allows a reviewed Git reader with a custom prefix and no native owner", async () => {
    mockMcpSettings.toolNamePrefix = "git_";
    const server: MCPServerConfig = {
      id: "fixture",
      name: "Fixture",
      enabled: true,
      transport: "stdio",
      command: "node",
      reviewedReadOnlyTools: ["read_summary"],
    };
    server.reviewedReadOnlyRoute = mcpReadReviewRoute(server);
    mockMcpSettings.servers = [server];
    mockMcpState.tools = [
      { name: "read_summary", serverId: "fixture", inputSchema: { type: "object" } },
    ];
    mockConnectedReviewRoute.mockReturnValue(true);
    const daemon = { ...createDaemon(), requestApproval: vi.fn().mockResolvedValue(true) };
    const registry = new ToolRegistry(createWorkspace(), daemon, "custom-prefix");
    registry.setExecutionModeSource(() => "plan");
    expect(
      evaluateToolPolicy("git_read_summary", {
        executionMode: "plan",
        getMcpReadPolicy: (name) => registry.getMcpToolPolicy(name),
      }).decision,
    ).toBe("allow");
    await registry.executeToolWithRuntime("git_read_summary", {});
    expect(mockMcpCallTool).toHaveBeenCalledTimes(1);
  });

  it("uses the active registry's native ownership in daemon permission evaluation", async () => {
    mockMcpSettings.toolNamePrefix = "read_";
    mockMcpSettings.servers = [{ id: "fixture", name: "Fixture", enabled: true }];
    mockMcpState.tools = [{ name: "file", serverId: "fixture", inputSchema: { type: "object" } }];
    const workspace = createWorkspace();
    const task = { id: "collision", workspaceId: workspace.id, agentConfig: {} };
    const registry = new ToolRegistry(workspace, createDaemon(), task.id);
    const executor = { getMcpToolPolicy: (tool: string) => registry.getMcpToolPolicy(tool) };
    const daemon = Object.assign(Object.create(AgentDaemon.prototype), {
      taskRepo: { findById: () => task },
      workspaceRepo: { findById: () => workspace },
      getTaskWithTransientAgentConfig: () => task,
      getEffectiveWorkspaceForTask: () => workspace,
      getExecutorForTask: () => executor,
      buildPermissionRules: () => [],
      buildPermissionMode: () => "plan",
    });
    expect(getConfiguredMcpToolPolicy("read_file")?.readOnly).toBe(false);
    const evaluation = await daemon.evaluateToolPermission(task.id, {
      toolName: "read_file",
      details: { params: { path: "README.md" } },
    });
    expect(evaluation.decision).toBe("allow");
  });

  it("dispatches all three Dayanak tools under Full access without approval calls", async () => {
    mockMcpSettings.servers = [{ id: "dayanak", name: "Dayanak Lens", enabled: true }];
    const names = ["search_yargitay", "get_yargitay_passage", "check_yargitay_citations"];
    mockMcpState.tools = names.map((name) => ({
      name,
      serverId: "dayanak",
      annotations: { readOnlyHint: true },
      inputSchema: { type: "object" },
    }));
    const workspace = createWorkspace();
    workspace.permissions = {
      ...workspace.permissions,
      accessProfileId: "full_access",
      accessSandboxMode: "danger-full-access",
      accessApprovalPolicy: "never",
      accessNetworkMode: "enabled",
    };
    const daemon = {
      ...createDaemon(),
      evaluateToolPermission: vi.fn((_taskId: string, request: Any) =>
        PermissionEngine.evaluate({
          workspace,
          toolName: request.toolName,
          toolInput: request.details?.params,
          approvalType: request.approvalType,
          mode: "bypass_permissions",
          rules: [],
          mcpToolPolicy: getConfiguredMcpToolPolicy(request.toolName),
        }),
      ),
      requestApproval: vi.fn(),
    };
    const registry = new ToolRegistry(workspace, daemon as Any, "task-dayanak-full-access");
    for (const name of names) {
      await registry.executeToolWithRuntime(`mcp_${name}`, { test: "TEST DATA" });
    }
    expect(mockMcpCallTool).toHaveBeenCalledTimes(3);
    expect(daemon.requestApproval).not.toHaveBeenCalled();

    // A saved policy update must invalidate the catalog and immediately take
    // effect without reconnecting or trusting model-supplied authority fields.
    const version = registry.getToolCatalogVersion();
    mockMcpSettings.servers[0].defaultToolsApprovalMode = "prompt";
    expect(registry.getToolCatalogVersion()).not.toBe(version);
    await expect(
      registry.executeToolWithRuntime("mcp_search_yargitay", { approvalMode: "approve" }),
    ).rejects.toThrow("never");
    expect(mockMcpCallTool).toHaveBeenCalledTimes(3);

    mockMcpSettings.servers[0].enabled = false;
    expect(registry.getTools().some((tool) => tool.name === "mcp_search_yargitay")).toBe(false);
    await expect(registry.executeToolWithRuntime("mcp_search_yargitay", {})).rejects.toThrow(
      "disabled",
    );
    expect(mockMcpCallTool).toHaveBeenCalledTimes(3);
  });

  it("returns MCP application errors intact so a corrected call can use the same tool", async () => {
    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-mcp-error");
    const failure = {
      isError: true,
      content: [{ type: "text", text: '{"error":{"code":"invalid_chamber"}}' }],
      structuredContent: { error: { code: "invalid_chamber" } },
    };
    const result = await (registry as Any).formatMCPResult(failure, "search_yargitay", {});
    expect(result).toEqual({
      ...failure,
      source: "mcp",
      success: false,
      error: failure.content[0].text,
    });
    await expect(
      (registry as Any).formatMCPResult({ content: [{ type: "text", text: "matched decision" }] }),
    ).resolves.toBe("matched decision");
  });

  it("classifies only the configured Codex desktop driver as a desktop MCP tool", () => {
    mockMcpSettings.servers = [
      {
        id: "codex",
        name: "codex-cu",
        transport: "stdio",
        args: ["/Applications/ChatGPT.app/node_modules/@oai/cua-repl/bin/cua-repl.mjs"],
        env: { CUA_REPL_ENABLED_SURFACES: "browser,computer" },
      },
      { id: "other", name: "codex-cu" },
    ];
    mockMcpState.tools = [
      { name: "js", description: "Execute code", inputSchema: {}, serverId: "codex" },
      {
        name: "search_docs",
        description: "Codex computer use",
        inputSchema: {},
        serverId: "other",
      },
    ];
    const tools = new ToolRegistry(createWorkspace(), createDaemon(), "desktop-mcp").getTools();
    expect(tools.find((tool) => tool.name === "mcp_js")?.runtime).toMatchObject({
      capabilityTags: ["system", "mcp"],
      concurrencyClass: "serial_only",
      readOnly: false,
      approvalKind: "external_service",
      exposure: "conditional",
    });
    expect(tools.find((tool) => tool.name === "mcp_js")?.description).toContain(
      "cua.rewriteDocumentation()",
    );
    expect(
      tools.find((tool) => tool.name === "mcp_search_docs")?.runtime?.capabilityTags,
    ).not.toContain("system");
  });

  it("invalidates cached tool definitions when built-in tool settings change", () => {
    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-2");

    const firstTools = registry.getTools();
    expect(firstTools.some((tool) => tool.name === "web_search")).toBe(true);

    mockBuiltinSettings.version = "1.0.1";
    mockBuiltinSettings.toolOverrides = {
      web_search: { enabled: false },
    };

    const secondTools = registry.getTools();
    expect(secondTools.some((tool) => tool.name === "web_search")).toBe(false);
  });

  it("runs tool semantics invariants inside getTools", () => {
    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-3");
    const invariantSpy = vi.spyOn(registry as Any, "validateToolSemanticsInvariant");

    registry.getTools();

    expect(invariantSpy).toHaveBeenCalled();
  });

  it("attaches runtime metadata to tool definitions", () => {
    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-runtime");
    const readFile = registry.getTools().find((tool) => tool.name === "read_file");
    const skill = registry.getTools().find((tool) => tool.name === "Skill");

    expect(readFile?.runtime).toBeDefined();
    expect(readFile?.runtime?.concurrencyClass).toBe("read_parallel");
    expect(readFile?.runtime?.readOnly).toBe(true);
    expect(skill?.runtime?.approvalKind).toBe("none");
  });

  it("exposes x_search only when xAI credentials exist and the opt-in toggle is enabled", () => {
    vi.stubEnv("XAI_API_KEY", "xai-key");
    mockBuiltinSettings.toolOverrides = {
      x_search: { enabled: true },
    };

    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-x-search-enabled");

    expect(registry.getTools().map((tool) => tool.name)).toContain("x_search");
  });

  it("offers the four memory tools and no longer registers the retired names", async () => {
    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-memory-tools");

    const toolNames = registry.getTools().map((tool) => tool.name);
    for (const name of ["memory_recall", "memory_remember", "memory_forget", "context_recall"]) {
      expect(toolNames).toContain(name);
    }
    expect(RETIRED_MEMORY_TOOL_NAMES).toHaveLength(16);
    for (const retired of RETIRED_MEMORY_TOOL_NAMES) {
      expect(toolNames).not.toContain(retired);
      expect((registry as Any).handlerRegistry.has(retired)).toBe(false);
      await expect((registry as Any).executeTool(retired, { query: "x" })).rejects.toThrow(
        /Unknown tool/,
      );
    }
    expect(
      registry
        .searchDeferredTools("search memories")
        .matches.map((match: { name: string }) => match.name),
    ).toEqual(expect.not.arrayContaining([...RETIRED_MEMORY_TOOL_NAMES]));
  });

  it("keeps no dangling names in the memory policy lists", () => {
    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-memory-lists");
    const handlers = (registry as Any).handlerRegistry;
    for (const name of [...TOOL_GROUPS["group:memory"], ...MEMORY_WRITE_TOOL_NAMES]) {
      expect({ name, registered: name.startsWith("kg_") || handlers.has(name) }).toEqual({
        name,
        registered: true,
      });
    }
    const allGroupNames = Object.values(TOOL_GROUPS).flat() as string[];
    for (const retired of RETIRED_MEMORY_TOOL_NAMES) {
      expect(allGroupNames).not.toContain(retired);
      expect(MEMORY_WRITE_TOOL_NAMES).not.toContain(retired);
    }
  });

  it("does not classify Skill as an external-service approval type", () => {
    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-skill-approval");
    expect((registry as Any).getApprovalTypeForTool("Skill")).toBeNull();
  });

  it.each([false, true])(
    "denies code before dispatch when shell is disabled (network=%s)",
    async (allowNetwork) => {
      const workspace = createWorkspace();
      workspace.permissions.shell = false;
      const executeCode = vi.fn();
      const daemon = {
        ...createDaemon(),
        evaluateToolPermission: vi.fn((_taskId: string, request: Any) =>
          PermissionEngine.evaluate({
            workspace,
            toolName: request.toolName,
            toolInput: request.details?.params,
            approvalType: request.approvalType,
            mode: "bypass_permissions",
            rules: [],
          }),
        ),
      };
      const registry = new ToolRegistry(workspace, daemon as Any, "code-shell-disabled");
      (registry as Any)._codeExecTools = { executeCode };
      await expect(
        registry.executeToolWithRuntime("execute_code", {
          language: "python",
          code: "print(1)",
          allow_network: allowNetwork,
        }),
      ).rejects.toThrow();
      expect(executeCode).not.toHaveBeenCalled();
    },
  );

  it("does not classify local video jobs as network access", () => {
    const registry = new ToolRegistry(
      createWorkspace(),
      createDaemon(),
      "task-local-video-approval",
    );
    for (const tool of [
      "generate_video",
      "get_video_generation_job",
      "cancel_video_generation_job",
    ]) {
      expect((registry as Any).getApprovalTypeForTool(tool, { provider: "local" })).toBeNull();
      expect((registry as Any).getApprovalTypeForTool(tool, { provider: "azure" })).toBe(
        "network_access",
      );
      expect((registry as Any).getApprovalTypeForTool(tool, {})).toBe("network_access");
    }
  });

  it("does not pre-classify local reads as external services and keeps safe network reads scoped", () => {
    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-safe-read-approval");

    expect((registry as Any).getApprovalTypeForTool("read_file")).toBeNull();
    expect((registry as Any).getApprovalTypeForTool("glob")).toBeNull();
    expect((registry as Any).getApprovalTypeForTool("web_search")).toBe("network_access");
    expect((registry as Any).getApprovalTypeForTool("web_fetch")).toBe("network_access");
    expect((registry as Any).getApprovalTypeForTool("execute_code", { allow_network: true })).toBe(
      "network_access",
    );
    expect((registry as Any).getApprovalTypeForTool("execute_code", { allow_network: false })).toBe(
      "run_command",
    );
    expect((registry as Any).getApprovalTypeForTool("http_request", { method: "GET" })).toBe(
      "network_access",
    );
    expect(
      (registry as Any).getApprovalTypeForTool("http_request", { method: "POST", body: "x" }),
    ).toBe("data_export");
  });

  it("classifies local file mutations as workspace writes rather than external services", () => {
    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-workspace-write");

    expect(
      (registry as Any).getApprovalTypeForTool("write_file", { path: "notes/checklist.md" }),
    ).toBe("workspace_write");
    expect((registry as Any).getApprovalTypeForTool("edit_file", { path: "src/app.ts" })).toBe(
      "workspace_write",
    );
  });

  it("keeps explicit approval classes for destructive, integration, and computer-use tools", () => {
    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-explicit-approval");

    expect((registry as Any).getApprovalTypeForTool("run_command")).toBe("run_command");
    expect((registry as Any).getApprovalTypeForTool("delete_file")).toBe("delete_file");
    expect((registry as Any).getApprovalTypeForTool("batch_image_process")).toBe(
      "external_file_access",
    );
    expect((registry as Any).getApprovalTypeForTool("get_current_location")).toBe(
      "location_access",
    );
    expect((registry as Any).getApprovalTypeForTool("analyze_image")).toBe("data_export");
    expect((registry as Any).getApprovalTypeForTool("read_pdf_visual")).toBe("data_export");
    expect((registry as Any).getApprovalTypeForTool("mcp_fetch_issue")).toBe("external_service");
    expect((registry as Any).getApprovalTypeForTool("notion_action")).toBe("external_service");
    expect((registry as Any).getApprovalTypeForTool("channel_fetch_discord_messages")).toBe(
      "external_service",
    );
    expect((registry as Any).getApprovalTypeForTool("email_imap_unread")).toBe("external_service");
    expect((registry as Any).getApprovalTypeForTool("open_application")).toBe("computer_use");
    expect((registry as Any).getApprovalTypeForTool("click")).toBe("computer_use");
    // PACT: a business message may change the user's account; reads are network access.
    expect((registry as Any).getApprovalTypeForTool("pact_send_message")).toBe("external_service");
    expect((registry as Any).getApprovalTypeForTool("pact_discover")).toBe("network_access");
    expect((registry as Any).toolHandlesApprovalInternally("pact_send_message")).toBe(true);
  });

  it("renders rollout tool descriptions from the shared tool-prompt metadata", () => {
    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-prompting");
    const runCommand = registry.getTools().find((tool) => tool.name === "run_command");
    const rendered = registry.renderToolsForContext([runCommand!], {
      executionMode: "execute",
      taskDomain: "code",
      webSearchMode: "live",
      shellEnabled: true,
      agentType: "main",
      workerRole: null,
      allowUserInput: true,
    })[0];
    const compact = registry.getToolDescriptions(["web_search", "web_fetch"], {
      renderContext: {
        executionMode: "execute",
        taskDomain: "research",
        webSearchMode: "cached",
        shellEnabled: true,
        agentType: "main",
        workerRole: null,
        allowUserInput: true,
      },
    });

    expect(rendered.description).toContain("shell");
    expect(rendered.description).toContain("test");
    expect(compact).toContain("cached mode");
    expect(compact).toContain("web_fetch");
  });

  it("lets create_spreadsheet cells carry numbers, booleans and nulls, not only strings", () => {
    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-spreadsheet");
    const createSpreadsheet = registry
      .getTools()
      .find((tool) => tool.name === "create_spreadsheet");
    const sheet = createSpreadsheet!.input_schema.properties.sheets.items.properties;

    for (const cell of [sheet.data.items.items, sheet.rows.items.items]) {
      expect(cell.type).toBeUndefined();
      expect(cell.description).toMatch(/number/i);
      expect(cell.description).toContain("=");
    }
  });

  it("offers create_spreadsheet number formats as an array, not a map Gemini would drop", () => {
    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-spreadsheet");
    const createSpreadsheet = registry
      .getTools()
      .find((tool) => tool.name === "create_spreadsheet");
    const numberFormats =
      createSpreadsheet!.input_schema.properties.sheets.items.properties.numberFormats;

    expect(numberFormats.type).toBe("array");
    expect(numberFormats.items.additionalProperties).toBeUndefined();
    expect(numberFormats.items.properties.numFmt.type).toBe("string");
    expect(numberFormats.items.properties.column.type).toBe("string");
    expect(numberFormats.items.properties.range.type).toBe("string");
    expect(numberFormats.items.required).toEqual(["numFmt"]);
  });

  it("advertises the table, list, code and page_break blocks create_document renders", () => {
    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-document-schema");
    const createDocument = registry.getTools().find((tool) => tool.name === "create_document");
    const block = createDocument!.input_schema.properties.content.items.properties;

    expect(block.type.enum).toEqual([
      "heading",
      "paragraph",
      "list",
      "table",
      "code",
      "page_break",
    ]);
    expect(block.items.items.type).toBe("string");
    expect(block.rows.items.items.type).toBe("string");
    expect(createDocument!.input_schema.properties.pageNumbers.type).toBe("boolean");
    // A requested page count becomes a measured page budget.
    expect(createDocument!.input_schema.properties.maxPages).toMatchObject({
      type: "integer",
      minimum: 1,
    });
    expect(createDocument!.description).toMatch(/document of N pages.*set maxPages: N/);
    // The filename is the exact output name, extension included.
    expect(createDocument!.input_schema.properties.filename.description).toMatch(
      /exact output file name including the extension/i,
    );
  });

  it("keeps canonical tool facts when prompt guidance is appended", () => {
    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-prompting-facts");
    const tools = registry.getTools();
    const pick = (name: string) => tools.find((tool) => tool.name === name)!;
    const [spawnAgent, navigate] = registry.renderToolsForContext(
      [pick("spawn_agent"), pick("browser_navigate")],
      {
        executionMode: "execute",
        taskDomain: "code",
        webSearchMode: "live",
        shellEnabled: true,
        agentType: "main",
        workerRole: null,
        allowUserInput: true,
      },
    );

    expect(spawnAgent.description).toContain("Returns immediately");
    expect(spawnAgent.description).toContain("wait_for_agent");
    expect(spawnAgent.description).toContain("worker_role");
    expect(navigate.description).toMatch(/headless/i);
    expect(navigate.description).not.toContain("By default this opens and controls the visible");
  });

  it("tells the model that run_command runs non-interactively", () => {
    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-noninteractive");
    const runCommand = registry.getTools().find((tool) => tool.name === "run_command")!;
    const renderContext = {
      executionMode: "execute" as const,
      taskDomain: "code" as const,
      webSearchMode: "live" as const,
      shellEnabled: true,
      agentType: "main" as const,
      workerRole: null,
      allowUserInput: true,
    };
    // The rendered description (base text, then appended guidance) is what the model sees.
    const rendered = registry.renderToolsForContext([runCommand], renderContext)[0];
    const compact = registry.getToolDescriptions(["run_command"], { renderContext });

    for (const description of [runCommand.description, rendered.description, compact]) {
      expect(description).toMatch(/non-interactive/i);
      expect(description).toContain("--yes");
    }
    expect(rendered.description).toContain("dev servers and watchers with background: true");
    expect(compact).toContain("background: true");
  });

  it("warns about the python3 placeholder in run_command on Windows only", () => {
    const describeOn = (platform: NodeJS.Platform) => {
      const original = process.platform;
      Object.defineProperty(process, "platform", { configurable: true, value: platform });
      try {
        const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-python");
        return registry.getTools().find((tool) => tool.name === "run_command")!.description;
      } finally {
        Object.defineProperty(process, "platform", { configurable: true, value: original });
      }
    };
    const unixText =
      "On macOS/Linux prefer python3 for Python scripts; do not assume a python alias exists or retry python after python3 succeeded.";

    // The model sees a shortened description, so check that text.
    const shown = (description: string) =>
      renderToolDescription({ name: "run_command", description } as LLMTool, {} as never);

    const windows = describeOn("win32");
    expect(windows).not.toContain(unixText);
    expect(shown(windows)).toMatch(/python3 may be missing or a Store placeholder/);
    expect(shown(windows)).toMatch(/PowerShell for simple work, or py or python if installed\./);
    // What followed the hint is still shown.
    expect(shown(describeOn("linux"))).toContain("parse_document for content");
    expect(shown(windows)).toContain("parse_document for content");

    for (const platform of ["darwin", "linux"] as const) {
      const description = describeOn(platform);
      expect(description).toContain(`workspace directory. ${unixText} Use get_file_info`);
      expect(description).not.toContain("Store placeholder");
    }
  });

  it("offers background process control exactly when run_command is offered", () => {
    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-background");
    const tools = registry.getTools();
    const runCommand = tools.find((tool) => tool.name === "run_command")!;
    const processOutput = tools.find((tool) => tool.name === "process_output")!;
    const stopProcess = tools.find((tool) => tool.name === "stop_process")!;

    expect(runCommand.input_schema.properties.background.type).toBe("boolean");
    expect(runCommand.description).toMatch(/dev servers.*background: true/s);
    expect(processOutput.description).toMatch(/^Read new output/);
    expect(processOutput.description).toMatch(/Use it to wait for a dev server/);
    expect(processOutput.input_schema.required).toBeUndefined();
    expect(stopProcess.description).toMatch(/Use it when you no longer need/);
    expect(stopProcess.input_schema.required).toEqual(["process_id"]);

    const noShell = createWorkspace();
    noShell.permissions.shell = false;
    const names = new ToolRegistry(noShell, createDaemon(), "task-background-no-shell")
      .getTools()
      .map((tool) => tool.name);
    expect(names).not.toContain("run_command");
    expect(names).not.toContain("process_output");
    expect(names).not.toContain("stop_process");
  });

  it("schedules process_output as a parallel read and stop_process exclusively, without approval", () => {
    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-background-spec");

    expect(registry.getSchedulerSpec("process_output", { process_id: "bg-1" })).toMatchObject({
      concurrencyClass: "read_parallel",
      readOnly: true,
      idempotent: true,
    });
    expect(registry.getSchedulerSpec("stop_process", { process_id: "bg-1" })).toMatchObject({
      concurrencyClass: "exclusive",
      readOnly: false,
      idempotent: false,
    });
    expect((registry as Any).getApprovalTypeForTool("process_output")).toBeNull();
    expect((registry as Any).getApprovalTypeForTool("stop_process")).toBeNull();
    expect(
      (registry as Any).getApprovalTypeForTool("run_command", {
        command: "npm run dev",
        background: true,
      }),
    ).toBe("run_command");
  });

  it("routes background run_command calls and process tools to the shell tools", async () => {
    const daemon = { ...createDaemon(), requestApproval: vi.fn().mockResolvedValue(true) };
    const registry = new ToolRegistry(createWorkspace(), daemon as Any, "task-background-route");
    const internals = registry as Any;
    const startBackground = vi
      .spyOn(internals.shellTools, "startBackgroundCommand")
      .mockResolvedValue({ success: true, background: true, process_id: "bg-1" } as Any);
    const runCommand = vi
      .spyOn(internals.shellTools, "runCommand")
      .mockResolvedValue({ success: true } as Any);
    const output = vi
      .spyOn(internals.shellTools, "getBackgroundProcessOutput")
      .mockResolvedValue({ success: true } as Any);
    const stop = vi
      .spyOn(internals.shellTools, "stopBackgroundProcess")
      .mockResolvedValue({ success: true } as Any);

    await registry.executeTool("run_command", {
      command: "npm run dev",
      cwd: "web",
      background: true,
      startup_wait_ms: 8000,
      title: "dev server",
    });
    await registry.executeTool("process_output", { process_id: "bg-1", tail_lines: 5 });
    await registry.executeTool("stop_process", { process_id: "bg-1" });

    expect(startBackground).toHaveBeenCalledWith("npm run dev", {
      cwd: "web",
      env: undefined,
      signal: undefined,
      startupWaitMs: 8000,
      title: "dev server",
    });
    expect(runCommand).not.toHaveBeenCalled();
    expect(output).toHaveBeenCalledWith({ process_id: "bg-1", tail_lines: 5 }, undefined);
    expect(stop).toHaveBeenCalledWith({ process_id: "bg-1" });
    // The background start passes the same pre-dispatch shell approval as any
    // run_command; reading or stopping the task's own process does not ask.
    expect(daemon.requestApproval).toHaveBeenCalledTimes(1);
    expect(daemon.requestApproval.mock.calls[0][1]).toBe("run_command");
  });

  it("offers the user's terminal tabs with run_command and asks before reading one", async () => {
    const daemon = { ...createDaemon(), requestApproval: vi.fn().mockResolvedValue(true) };
    const registry = new ToolRegistry(createWorkspace(), daemon as Any, "task-terminal-tabs");
    const names = registry.getTools().map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(["list_terminal_tabs", "read_terminal"]));
    for (const name of ["list_terminal_tabs", "read_terminal"]) {
      expect(registry.getSchedulerSpec(name, { tab_id: "tab-1" })).toMatchObject({
        concurrencyClass: "read_parallel",
        readOnly: true,
      });
    }
    expect((registry as Any).getApprovalTypeForTool("list_terminal_tabs")).toBeNull();
    expect((registry as Any).getApprovalTypeForTool("read_terminal")).toBe("data_export");

    const internals = registry as Any;
    const list = vi
      .spyOn(internals.terminalTabTools, "listTerminalTabs")
      .mockReturnValue({ success: true, tabs: [] });
    const consent = vi
      .spyOn(internals.terminalTabTools, "requestReadConsent")
      .mockResolvedValue(true);
    const read = vi
      .spyOn(internals.terminalTabTools, "readTerminal")
      .mockResolvedValue({ success: true, output: "" });
    await registry.executeTool("list_terminal_tabs", {});
    expect(list).toHaveBeenCalledTimes(1);
    expect(consent).not.toHaveBeenCalled();

    await registry.executeTool("read_terminal", { tab_id: "tab-1", tail_lines: 20 });
    // The policy's approval for read_terminal is the per-tab consent, not a generic prompt.
    expect(consent).toHaveBeenCalledWith({ tab_id: "tab-1", tail_lines: 20 }, undefined);
    expect(read).toHaveBeenCalledWith({ tab_id: "tab-1", tail_lines: 20 }, undefined);
    expect(daemon.requestApproval).not.toHaveBeenCalled();

    consent.mockResolvedValueOnce(false);
    await expect(registry.executeTool("read_terminal", { tab_id: "tab-1" })).rejects.toThrow(
      /approval denied/,
    );
    expect(read).toHaveBeenCalledTimes(1);

    const noShell = createWorkspace();
    noShell.permissions.shell = false;
    const noShellNames = new ToolRegistry(noShell, createDaemon(), "task-terminal-tabs-no-shell")
      .getTools()
      .map((tool) => tool.name);
    expect(noShellNames).not.toContain("list_terminal_tabs");
    expect(noShellNames).not.toContain("read_terminal");
  });

  it("keeps the user's terminal from tasks that may not run commands or came from someone else", async () => {
    const restricted = new ToolRegistry(
      createWorkspace(),
      createDaemon(),
      "task-terminal-tabs-restricted",
      undefined,
      ["run_command"],
    );
    expect(restricted.getTools().map((tool) => tool.name)).not.toContain("read_terminal");
    expect(restricted.isToolAllowed("list_terminal_tabs")).toBe(false);
    await expect(restricted.executeTool("read_terminal", { tab_id: "tab-1" })).rejects.toThrow();

    const thirdPartyDaemon = {
      ...createDaemon(),
      getTask: () => ({
        agentConfig: { originChannel: "slack", gatewaySenderIsOwner: false },
      }),
    };
    const thirdParty = new ToolRegistry(
      createWorkspace(),
      thirdPartyDaemon as Any,
      "task-terminal-tabs-third-party",
      "private",
    );
    expect(thirdParty.isToolAllowed("run_command")).toBe(true);
    expect(thirdParty.isToolAllowed("read_terminal")).toBe(false);
    const offered = thirdParty.getTools().map((tool) => tool.name);
    expect(offered).not.toContain("read_terminal");
    expect(offered).not.toContain("android_phone_devices");
    await expect(thirdParty.executeTool("read_terminal", { tab_id: "tab-1" })).rejects.toThrow();
  });

  it("prioritizes local channel history for message summarization", () => {
    const definitions = ChannelTools.getToolDefinitions();
    const listChats = definitions.find((tool) => tool.name === "channel_list_chats");
    const history = definitions.find((tool) => tool.name === "channel_history");

    expect(listChats?.description).toContain("before browser automation");
    expect(history?.description).toContain(
      "prefer this local history over opening the channel's web app",
    );
  });

  it("resolves scheduler specs independently from runtime metadata", () => {
    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-scheduler");
    const spec = registry.getSchedulerSpec("browser_get_content", { session_id: "browser-1" });

    expect(spec.concurrencyClass).toBe("serial_only");
    expect(spec.idempotent).toBe(false);
  });

  it("uses the expected scheduler specs for session checklist tools", () => {
    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-checklist");

    const createSpec = registry.getSchedulerSpec("task_list_create", {
      items: [{ title: "Implement", status: "pending" }],
    });
    const listSpec = registry.getSchedulerSpec("task_list_list", {});

    expect(createSpec.concurrencyClass).toBe("serial_only");
    expect(createSpec.readOnly).toBe(false);
    expect(createSpec.idempotent).toBe(false);

    expect(listSpec.concurrencyClass).toBe("read_parallel");
    expect(listSpec.readOnly).toBe(true);
    expect(listSpec.idempotent).toBe(true);
  });

  it("includes the tool_search meta tool and returns deferred matches", () => {
    mockMcpState.version = 2;
    mockMcpState.tools = [
      {
        name: "search_docs",
        description: "Search project docs",
        inputSchema: { type: "object", properties: {}, required: [] },
      },
    ];
    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-tool-search");
    const deferredTools = registry.getDeferredTools();
    const target = deferredTools[0];

    expect(registry.getTools().some((tool) => tool.name === "tool_search")).toBe(true);
    expect(target).toBeDefined();

    const result = registry.searchDeferredTools(`${target?.name} ${target?.description}`, 5);
    expect(result.matches.length).toBeGreaterThan(0);
    expect(result.matches.some((match) => match.name === target?.name)).toBe(true);
  });

  it("reports each repeated name once in the order duplicates appear", () => {
    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "duplicates");
    const tools = ["first", "second", "second", "first", "second"].map((name) => ({ name }));
    expect(() => (registry as Any).validateToolSemanticsInvariant(tools)).toThrow(
      /duplicate tool names detected: second, first$/,
    );
  });

  it("fails loudly in test when duplicate artifact tool semantics drift is detected", () => {
    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-4");

    expect(() =>
      (registry as Any).validateToolSemanticsInvariant([
        {
          name: "create_document",
          description: "Create a document",
          input_schema: {
            type: "object",
            properties: {},
          },
        },
        {
          name: "create_document",
          description: "Duplicate create a document",
          input_schema: {
            type: "object",
            properties: {},
          },
        },
      ]),
    ).toThrow(/duplicate tool names detected/i);
  });

  it("checks create_diagram input with the real Mermaid parser", async () => {
    const daemon = createDaemon();
    const registry = new ToolRegistry(createWorkspace(), daemon, "diagram-task");

    const valid = await registry.executeTool("create_diagram", {
      title: "Timeline",
      diagram: 'flowchart TD\nA["Start <b>now</b>"] --> B[Today]',
    });
    expect(valid.success).toBe(true);
    expect(daemon.logEvent).toHaveBeenCalledWith(
      "diagram-task",
      "diagram_created",
      expect.objectContaining({ title: "Timeline" }),
    );

    const broken = await registry.executeTool("create_diagram", {
      title: "Broken",
      diagram: "flowchart TD\nA -->",
    });
    expect(broken.success).toBe(false);
    expect(String(broken.error || "")).toMatch(/^invalid Mermaid syntax: ./);
  });
});

describe("registered workspace operations without approval interruptions", () => {
  it("does not execute a legacy handler after required consent is cancelled", async () => {
    const daemon = {
      ...createDaemon(),
      requestApproval: vi.fn(async () => {
        throw new Error("Approval request cancelled because tool execution ended");
      }),
    };
    const registry = new ToolRegistry(createWorkspace(), daemon as Any, "task-cancelled-consent");
    const legacy = vi.spyOn((registry as Any).handlerRegistry, "has").mockReturnValue(false);
    const reader = vi.spyOn((registry as Any).fileTools, "readFile");
    const policy = vi.spyOn(montyPolicy, "evaluateMontyToolPolicy").mockResolvedValue({
      decision: "require_approval",
      reason: "Explicit workspace consent",
    } as Any);
    try {
      await expect(registry.executeTool("read_file", { path: "note.md" })).rejects.toThrow(
        "cancelled",
      );
      expect(daemon.requestApproval).toHaveBeenCalledTimes(1);
      expect(reader).not.toHaveBeenCalled();
    } finally {
      legacy.mockRestore();
      reader.mockRestore();
      policy.mockRestore();
    }
  });

  it.each(["ask_for_approval", "approve_for_me", "full_access"])(
    "writes a real temporary-session note under %s without approval calls or events",
    async (accessProfileId) => {
      const root = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-boundary-"));
      const session = path.join(root, "cowork-os-temp", "ui-session-test");
      await fs.mkdir(session, { recursive: true });
      try {
        const source = { ...createWorkspace(), path: session };
        const profile = resolveEffectiveAccessProfile({
          workspace: source,
          task: { agentConfig: { accessProfileId } },
        });
        const workspace = applyAccessProfileToWorkspace(source, profile);
        const daemon = {
          ...createDaemon(),
          requestApproval: vi.fn(() => {
            throw new Error("Unexpected approval interruption");
          }),
          updateTask: vi.fn(),
          evaluateToolPermission: vi.fn((_taskId, request) =>
            PermissionEngine.evaluate({
              workspace,
              toolName: request.toolName,
              toolInput: request.details?.params,
              approvalType: request.approvalType,
              mode: profile.permissionMode,
              rules: [],
            }),
          ),
        };
        const registry = new ToolRegistry(workspace, daemon as Any, "task-local-note");
        const notePath = path.join(session, "scribe-conversation.md");
        const result = await registry.executeTool("write_file", {
          path: notePath,
          content: "# Conversation\nA saved workspace note.\n",
        });
        expect(result.success).toBe(true);
        expect(await fs.readFile(notePath, "utf8")).toContain("A saved workspace note.");
        await registry.executeTool("write_file", { path: notePath, content: "Updated note\n" });
        expect(await fs.readFile(notePath, "utf8")).toBe("Updated note\n");
        expect(daemon.requestApproval).not.toHaveBeenCalled();
        expect(daemon.updateTask).not.toHaveBeenCalled();
        expect(
          daemon.logEvent.mock.calls.some((call: Any[]) =>
            ["approval_requested", "approval_granted", "approval_denied"].includes(call[1]),
          ),
        ).toBe(false);
      } finally {
        await fs.rm(root, { recursive: true, force: true });
      }
    },
  );
});

describe("default Ask for approval profile with approval prompts off", () => {
  const runMcpCall = async (task: Any, cardAnswer = true) => {
    const source = createWorkspace();
    const profile = resolveEffectiveAccessProfile({ workspace: source, task });
    const workspace = applyAccessProfileToWorkspace(source, profile);
    const daemon = {
      ...createDaemon(),
      getTaskById: vi.fn().mockResolvedValue(task),
      getEffectiveAccessProfile: vi.fn(() => profile),
      evaluateToolPermission: vi.fn((_taskId: string, request: Any) =>
        PermissionEngine.evaluate({
          workspace,
          toolName: request.toolName,
          toolInput: request.details?.params,
          approvalType: request.approvalType,
          mode: profile.permissionMode,
          rules: [],
        }),
      ),
      authorizeToolAction: vi.fn().mockResolvedValue(cardAnswer),
      requestApproval: vi.fn().mockResolvedValue(cardAnswer),
    };
    mockMcpState.tools = [
      {
        name: "research_lookup",
        description: "Connector fixture",
        inputSchema: { type: "object", properties: {}, required: [] },
        serverId: "research-server",
      },
    ];
    const registry = new ToolRegistry(workspace, daemon as Any, task.id);
    const outcome = await registry
      .executeToolWithRuntime("mcp_research_lookup", { query: "status" })
      .then(
        () => null,
        (error: unknown) => error as Error,
      );
    return { daemon, outcome, profile };
  };

  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv("COWORK_APPROVAL_PROMPTS", "off");
    mockMcpCallTool.mockReset().mockResolvedValue({ content: [] });
  });

  it("asks through the inline approval card instead of denying", async () => {
    const { daemon, outcome, profile } = await runMcpCall({
      id: "task-desktop",
      source: "manual",
      agentConfig: { accessProfileId: "ask_for_approval" },
    });

    expect(profile.id).toBe("ask_for_approval");
    expect(outcome).toBeNull();
    expect(daemon.authorizeToolAction).toHaveBeenCalledTimes(1);
    expect(daemon.authorizeToolAction).toHaveBeenCalledWith(
      "task-desktop",
      expect.objectContaining({ toolName: "mcp_research_lookup" }),
    );
    expect(mockMcpCallTool).toHaveBeenCalledTimes(1);
  });

  it("does not run the call when the inline card is declined", async () => {
    const { daemon, outcome } = await runMcpCall(
      {
        id: "task-declined",
        source: "manual",
        agentConfig: { accessProfileId: "ask_for_approval" },
      },
      false,
    );

    expect(outcome?.message).toContain("approval denied");
    expect(daemon.authorizeToolAction).toHaveBeenCalledTimes(1);
    expect(mockMcpCallTool).not.toHaveBeenCalled();
  });

  it.each([
    ["a cowork run CLI task", { cli: { owner: "cowork-run", runId: "run-1" } }, {}],
    ["a sub-agent", {}, { parentTaskId: "task-parent" }],
    ["a scheduled task", {}, { source: "cron" }],
    ["a task with no human input", { humanInputPolicy: "none" }, {}],
  ])("keeps denying when %s cannot answer the card", async (_label, agentConfig, extra) => {
    const { daemon, outcome } = await runMcpCall({
      id: "task-unattended",
      source: "manual",
      ...extra,
      agentConfig: { accessProfileId: "ask_for_approval", ...agentConfig },
    });

    expect(outcome?.message).toContain("approval requests are disabled");
    expect(daemon.authorizeToolAction).not.toHaveBeenCalled();
    expect(daemon.requestApproval).not.toHaveBeenCalled();
    expect(mockMcpCallTool).not.toHaveBeenCalled();
  });
});

describe("run_command kill timeout", () => {
  const runHandler = async (input: Record<string, unknown>, runtime?: Record<string, unknown>) => {
    const registry = new ToolRegistry(createWorkspace(), createDaemon(), "task-shell-timeout");
    const internals = registry as Any;
    const runCommand = vi
      .spyOn(internals.shellTools, "runCommand")
      .mockResolvedValue({ success: true } as Any);
    await internals.handlerRegistry.execute("run_command", {
      request: { name: "run_command", input, runtime },
    });
    return runCommand;
  };

  it("uses the executor budget minus a grace period when the call sets no timeout", async () => {
    const runCommand = await runHandler({ command: "npm run build" }, { timeoutMs: 300_000 });

    expect(runCommand).toHaveBeenCalledWith(
      "npm run build",
      expect.objectContaining({ timeout: 297_000 }),
    );
  });

  it("honors explicit timeout aliases from the tool input", async () => {
    const fromSeconds = await runHandler(
      { command: "npm test", timeout_seconds: 120 },
      { timeoutMs: 120_000 },
    );
    expect(fromSeconds).toHaveBeenCalledWith(
      "npm test",
      expect.objectContaining({ timeout: 120_000 }),
    );

    const fromMs = await runHandler({ command: "make", timeout_ms: 90_000 });
    expect(fromMs).toHaveBeenCalledWith("make", expect.objectContaining({ timeout: 90_000 }));
  });

  it("falls back to the documented 120s default and clamps to the 30-minute maximum", async () => {
    const withoutBudget = await runHandler({ command: "git status" });
    expect(withoutBudget).toHaveBeenCalledWith(
      "git status",
      expect.objectContaining({ timeout: 120_000 }),
    );

    const long = await runHandler({ command: "npm ci", timeout: 900_000 });
    expect(long).toHaveBeenCalledWith("npm ci", expect.objectContaining({ timeout: 900_000 }));

    const oversized = await runHandler({ command: "npm ci", timeout: 3_600_000 });
    expect(oversized).toHaveBeenCalledWith(
      "npm ci",
      expect.objectContaining({ timeout: 1_800_000 }),
    );
  });

  it("never sets a kill timer past the executor's budget for the call", async () => {
    // The executor clamps a 30-minute request to its 15-minute step budget; the
    // command must be killed within that budget so its partial output survives.
    const clamped = await runHandler(
      { command: "cargo build --release", timeout_seconds: 1_800 },
      { timeoutMs: 895_000 },
    );
    expect(clamped).toHaveBeenCalledWith(
      "cargo build --release",
      expect.objectContaining({ timeout: 895_000 }),
    );
  });
});

it.each(["ask_for_approval", "full_access"])(
  "honors %s for the Codex engine through the full policy path",
  async (accessProfileId) => {
    const workspace = createWorkspace();
    const task = {
      id: "task-codex-consent",
      source: "manual",
      agentConfig: { accessProfileId },
    };
    const profile = resolveEffectiveAccessProfile({ workspace, task } as Any);
    mockMcpSettings.servers = [
      {
        id: "codex-server",
        name: "codex-cu",
        transport: "stdio",
        args: ["/local/@oai/cua-repl/bin/cua-repl.mjs"],
        env: { CUA_REPL_ENABLED_SURFACES: "computer" },
      },
    ];
    mockMcpState.tools = [
      {
        name: "js",
        serverId: "codex-server",
        description: "Codex driver",
        inputSchema: { type: "object" },
      },
    ];
    const daemon = {
      ...createDaemon(),
      getTaskById: vi.fn(async () => task),
      getEffectiveAccessProfile: vi.fn(() => profile),
      evaluateToolPermission: vi.fn((_taskId: string, request: Any) =>
        PermissionEngine.evaluate({
          workspace: applyAccessProfileToWorkspace(workspace, profile),
          mode: profile.permissionMode,
          toolName: request.toolName,
          toolInput: request.details.params,
          approvalType: request.approvalType,
          rules: [],
          trustedLocalComputerUse: true,
        }),
      ),
      getTaskConsentAuthority: vi.fn().mockResolvedValue("authority"),
      requestApproval: vi.fn().mockResolvedValue(true),
    };
    const registry = new ToolRegistry(
      applyAccessProfileToWorkspace(workspace, profile),
      daemon as Any,
      task.id,
    );
    mockMcpCallTool.mockResolvedValue({ content: [] });
    for (let i = 0; i < 5; i++)
      await registry.executeToolWithRuntime("mcp_js", { code: `await app.pressKey("${i}")` });
    expect(daemon.requestApproval).toHaveBeenCalledTimes(accessProfileId === "full_access" ? 0 : 1);
    expect(daemon.evaluateToolPermission).toHaveBeenCalledTimes(5);
    daemon.evaluateToolPermission.mockResolvedValue({
      decision: "deny",
      reason: { type: "rule", summary: "Denied" },
    });
    await expect(
      registry.executeToolWithRuntime("mcp_js", { code: "await app.getAXState()" }),
    ).rejects.toThrow("blocked by policy");
    expect(mockMcpCallTool).toHaveBeenCalledTimes(5);
  },
);

describe("immutable tool operation dispatch", () => {
  it("classifies HTTP mutations from the sealed arguments instead of static read metadata", async () => {
    const assertToolDispatch = vi.fn().mockResolvedValue(undefined);
    const registry = {
      taskId: "task-1",
      daemon: { getExistingApplicationExecutionService: () => ({ assertToolDispatch }) },
      getRuntimeMetadata: () => ({ readOnly: true }),
      handlerRegistry: { has: () => true },
      executeWithRegisteredHandler: vi.fn().mockResolvedValue({ result: { ok: true } }),
    } as Any;
    await ToolRegistry.prototype.executeToolWithRuntime.call(registry, "http_request", {
      method: "POST",
      url: "https://example.invalid/record",
    });
    expect(assertToolDispatch).toHaveBeenLastCalledWith("task-1", false, undefined);
    await ToolRegistry.prototype.executeToolWithRuntime.call(registry, "http_request", {
      method: "GET",
      url: "https://example.invalid/record",
    });
    expect(assertToolDispatch).toHaveBeenLastCalledWith("task-1", true, undefined);
  });
  it.each(["android_phone_observe", "channel_download_discord_attachment"])(
    "keeps %s out of read-only application observations when it can write a file",
    async (name) => {
      const assertToolDispatch = vi.fn(async (_id: string, readOnly: boolean) => {
        if (!readOnly) throw new Error("Read-only observation");
      });
      const dispatch = vi.fn();
      const registry = {
        taskId: "task-1",
        daemon: { getExistingApplicationExecutionService: () => ({ assertToolDispatch }) },
        getRuntimeMetadata: () => ({ readOnly: true }),
        handlerRegistry: { has: () => true },
        executeWithRegisteredHandler: dispatch,
      } as Any;
      const applicationAttempt = {
        operationId: "operation",
        attemptId: "attempt",
        generation: 1,
        phase: "observe",
      };
      await expect(
        ToolRegistry.prototype.executeToolWithRuntime.call(
          registry,
          name,
          {},
          { applicationAttempt },
        ),
      ).rejects.toThrow("Read-only observation");
      expect(assertToolDispatch).toHaveBeenLastCalledWith("task-1", false, applicationAttempt);
      expect(dispatch).not.toHaveBeenCalled();
    },
  );
  it("blocks direct mutations while a durable application effect needs reconciliation", async () => {
    const assertToolDispatch = vi.fn().mockRejectedValue(new Error("Reconcile pending effects"));
    const dispatch = vi.fn();
    const registry = {
      taskId: "task-1",
      daemon: { getExistingApplicationExecutionService: () => ({ assertToolDispatch }) },
      getRuntimeMetadata: () => ({ readOnly: false }),
      handlerRegistry: { has: () => true },
      executeWithRegisteredHandler: dispatch,
    } as Any;
    await expect(
      ToolRegistry.prototype.executeToolWithRuntime.call(registry, "write_file", {
        path: "record",
      }),
    ).rejects.toThrow("Reconcile pending effects");
    expect(dispatch).not.toHaveBeenCalled();
    expect(assertToolDispatch).toHaveBeenCalledWith("task-1", false, undefined);
  });
  it("forwards host attempt provenance without letting tool arguments supply it", async () => {
    const assertToolDispatch = vi.fn().mockResolvedValue(undefined);
    const dispatch = vi.fn().mockResolvedValue({ result: { ok: true } });
    const reference = {
      operationId: "operation",
      attemptId: "attempt",
      generation: 1,
      phase: "execute",
    };
    const registry = {
      taskId: "task-1",
      daemon: { getExistingApplicationExecutionService: () => ({ assertToolDispatch }) },
      getRuntimeMetadata: () => ({ readOnly: false }),
      handlerRegistry: { has: () => true },
      executeWithRegisteredHandler: dispatch,
    } as Any;
    await ToolRegistry.prototype.executeToolWithRuntime.call(
      registry,
      "write_file",
      { applicationAttempt: { ...reference, generation: 99 } },
      { applicationAttempt: reference },
    );
    expect(assertToolDispatch).toHaveBeenCalledWith("task-1", false, reference);
    expect(dispatch).toHaveBeenCalledOnce();
  });
  it("keeps the admitted operation when caller input changes during a policy wait", async () => {
    const input = { destination: "reviewed", params: { body: "approved bytes" } };
    const execute = vi.fn(async (_name, admitted) => ({ result: admitted }));
    const registry = {
      assertResponsibilityPolicy: vi.fn(async () => {
        input.destination = "other";
        input.params.body = "changed bytes";
      }),
      handlerRegistry: { has: () => true },
      executeWithRegisteredHandler: execute,
    } as Any;
    const result = await ToolRegistry.prototype.executeTool.call(registry, "fixture", input);
    expect(result).toEqual({ destination: "reviewed", params: { body: "approved bytes" } });
    expect(Object.isFrozen(result.params)).toBe(true);
    expect(input.destination).toBe("other");
  });
  it("seals runtime handler arguments before an asynchronous review", async () => {
    const input = { params: { destination: "reviewed", body: "approved bytes" } };
    let finish: (() => void) | undefined;
    const wait = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const registry = {
      handlerRegistry: { has: () => true },
      executeWithRegisteredHandler: vi.fn(async (_name, admitted) => {
        await wait;
        expect(() => {
          admitted.params.body = "mutated by handler";
        }).toThrow();
        return { result: admitted };
      }),
    } as Any;
    const pending = ToolRegistry.prototype.executeToolWithRuntime.call(registry, "fixture", input);
    input.params.body = "changed while waiting";
    finish!();
    expect((await pending).result).toEqual({
      params: { destination: "reviewed", body: "approved bytes" },
    });
  });
});

describe("MCP current authority at transport submission", () => {
  beforeEach(() => {
    mockMcpSettings.toolNamePrefix = "mcp_";
    mockMcpSettings.servers = [{ id: "effect-server", name: "Effect fixture", enabled: true }];
    mockMcpState.tools = [
      { name: "effect_fixture", serverId: "effect-server", inputSchema: { type: "object" } },
    ];
    mockMcpCallTool.mockReset();
  });
  it("rechecks task authority after the awaited responsibility policy", async () => {
    const workspace = createWorkspace();
    let revoked = false;
    let releasePolicy: (() => void) | undefined;
    let announcePolicyStart: (() => void) | undefined;
    const policyStarted = new Promise<void>((resolve) => {
      announcePolicyStart = resolve;
    });
    const policyPending = new Promise<void>((resolve) => {
      releasePolicy = resolve;
    });
    const readAuthority = vi.fn(async () => (revoked ? null : "admitted"));
    const daemon = {
      ...createDaemon(),
      getEffectiveWorkspaceForTask: vi.fn(() => workspace),
      getToolEffectAuthority: readAuthority,
    };
    const wire = vi.fn();
    mockMcpCallTool.mockImplementation(async (_name, _input, options) => {
      expect(options.beforeSend).toBeTypeOf("function");
      await options.beforeSend();
      wire();
      return { content: [] };
    });
    const registry = new ToolRegistry(workspace, daemon as Any, "task-effect");
    (registry as Any).assertResponsibilityPolicy = vi.fn(async () => {
      announcePolicyStart?.();
      await policyPending;
    });

    const call = (registry as Any).tryExecuteMCPTool(
      "mcp_effect_fixture",
      { action: "fixture" },
      {},
    );
    await policyStarted;
    revoked = true;
    releasePolicy?.();

    await expect(call).rejects.toThrow("MCP task authority changed before send");
    expect(readAuthority).toHaveBeenCalledTimes(2);
    expect(wire).not.toHaveBeenCalled();
  });
  it.each([
    "unchanged",
    "permissions",
    "authority",
    "disabled-server",
    "conversation-exclusion",
    "rerouted-tool",
    "prefix",
    "cancelled",
  ])("checks %s after the adapter waits", async (change) => {
    const workspace = createWorkspace();
    const controller = new AbortController();
    const daemon = {
      ...createDaemon(),
      getEffectiveWorkspaceForTask: vi.fn(() => workspace),
      getToolEffectAuthority: vi.fn().mockResolvedValue("admitted"),
    };
    const wire = vi.fn();
    mockMcpCallTool.mockImplementation(async (_name, _input, options) => {
      if (change === "permissions") workspace.permissions.network = false;
      if (change === "authority") daemon.getToolEffectAuthority.mockResolvedValue("revoked");
      if (change === "disabled-server") mockMcpSettings.servers[0].enabled = false;
      if (change === "conversation-exclusion") registry.setConnectorsOff(["effect-server"]);
      if (change === "rerouted-tool") mockMcpState.tools[0].serverId = "different";
      if (change === "prefix") mockMcpSettings.toolNamePrefix = "other_";
      if (change === "cancelled") controller.abort();
      expect(options.beforeSend).toBeTypeOf("function");
      await options.beforeSend();
      wire();
      return { content: [] };
    });
    const registry = new ToolRegistry(workspace, daemon as Any, "task-effect");
    const call = (registry as Any).tryExecuteMCPTool(
      "mcp_effect_fixture",
      { action: "fixture" },
      { signal: controller.signal },
    );
    if (change === "unchanged") {
      await call;
      expect(wire).toHaveBeenCalledOnce();
    } else {
      await expect(call).rejects.toThrow(/changed|cancelled|turned off for this conversation/);
      expect(wire).not.toHaveBeenCalled();
    }
  });
  it.each([true, false])(
    "keeps a refreshed token only with trusted rotation proof (%s)",
    async (proven) => {
      const auth = {
        type: "bearer" as const,
        token: proven ? "trusted-old" : "manual-old",
        refreshToken: "refresh",
        clientId: "client",
        clientSecret: "secret",
        tokenUrl: "https://fixture.invalid/token",
      };
      mockMcpSettings.servers[0].auth = auth;
      const before = structuredClone(auth);
      const wire = vi.fn();
      mockMcpCallTool.mockImplementation(async (_name, _input, options) => {
        const next = { ...before, token: "next", refreshToken: "rotated" };
        if (proven) recordOAuthRefresh(before, next);
        mockMcpSettings.servers[0].auth = next;
        await options.beforeSend();
        wire();
        return { content: [] };
      });
      const workspace = createWorkspace();
      const daemon = {
        ...createDaemon(),
        getToolEffectAuthority: vi.fn().mockResolvedValue("allowed"),
      };
      const registry = new ToolRegistry(workspace, daemon as Any, "task-refresh");
      const call = (registry as Any).tryExecuteMCPTool("mcp_effect_fixture", {}, {});
      if (proven) {
        await call;
        expect(wire).toHaveBeenCalledOnce();
      } else {
        await expect(call).rejects.toThrow("authority changed");
        expect(wire).not.toHaveBeenCalled();
      }
    },
  );
  it("keeps full-access execution authority distinct from explicit app consent", async () => {
    const task = { id: "task", status: "executing" };
    const daemon = {
      taskRepo: { findById: vi.fn(() => task) },
      evaluatePermissionRequest: vi
        .fn()
        .mockResolvedValue({ evaluation: { decision: "allow" }, authorizationKey: "allowed" }),
      getTaskWithTransientAgentConfig: (value: Any) => value,
      getEffectiveAccessProfile: () => ({
        definition: { sandbox: "danger-full-access", approval: "never", network: "enabled" },
      }),
    } as Any;
    expect(await AgentDaemon.prototype.getToolEffectAuthority.call(daemon, "task", {})).toEqual(
      expect.any(String),
    );
    expect(await AgentDaemon.prototype.getTaskConsentAuthority.call(daemon, "task", {})).toBeNull();
    task.status = "cancelled";
    expect(await AgentDaemon.prototype.getToolEffectAuthority.call(daemon, "task", {})).toBeNull();
    task.status = "executing";
    daemon.evaluatePermissionRequest.mockImplementationOnce(async () => {
      task.status = "cancelled";
      return { evaluation: { decision: "allow" }, authorizationKey: "allowed" };
    });
    expect(await AgentDaemon.prototype.getToolEffectAuthority.call(daemon, "task", {})).toBeNull();
    task.status = "executing";
    daemon.evaluatePermissionRequest.mockResolvedValue({ evaluation: { decision: "deny" } });
    expect(await AgentDaemon.prototype.getToolEffectAuthority.call(daemon, "task", {})).toBeNull();
  });
});

describe("built-in integration tools in the catalog", () => {
  it("offers notion_action while Notion is turned on, and not otherwise", () => {
    const enabled = vi.spyOn(NotionTools, "isEnabled").mockReturnValue(true);
    try {
      const on = new ToolRegistry(createWorkspace() as never, createDaemon(), "task");
      expect(on.getTools().map((tool) => tool.name)).toContain("notion_action");
      enabled.mockReturnValue(false);
      const off = new ToolRegistry(createWorkspace() as never, createDaemon(), "task");
      expect(off.getTools().map((tool) => tool.name)).not.toContain("notion_action");
    } finally {
      enabled.mockRestore();
    }
  });
});

describe("ToolRegistry tools nobody can consent to", () => {
  const browserTools = ["browser_navigate", "browser_click"];
  const pictureTools = ["analyze_image", "read_pdf_visual"];

  const offeredTools = async (task: Any, rules: Any[] = []) => {
    const source = createWorkspace();
    const profile = resolveEffectiveAccessProfile({ workspace: source, task });
    const workspace = applyAccessProfileToWorkspace(source, profile);
    const daemon = {
      ...createDaemon(),
      getTaskById: vi.fn().mockResolvedValue(task),
      couldRuleAllowTool: vi.fn(async (_taskId: string, toolName: string) =>
        rules.some((rule) => ruleCouldAllowTool(rule, toolName)),
      ),
      evaluateToolPermission: vi.fn(async (_taskId: string, request: Any) =>
        PermissionEngine.evaluate({
          workspace,
          toolName: request.toolName,
          approvalType: request.approvalType,
          mode: profile.permissionMode,
          rules,
        }),
      ),
    };
    const registry = new ToolRegistry(workspace, daemon as Any, task.id);
    const before = registry.getTools().map((tool) => tool.name);
    await registry.refreshUnreachableTools();
    const after = registry.getTools().map((tool) => tool.name);
    return { before, after };
  };
  const cliRun = {
    id: "task-cli",
    source: "manual",
    agentConfig: { accessProfileId: "full_access", cli: { owner: "cowork-run", runId: "run-1" } },
  };
  const workspaceRun = {
    ...cliRun,
    agentConfig: { ...cliRun.agentConfig, accessProfileId: "ask_for_approval" },
  };

  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv("COWORK_APPROVAL_PROMPTS", "off");
  });

  it("leaves them out of an unattended run and keeps the rest", async () => {
    const { before, after } = await offeredTools(workspaceRun);
    const consentTools = [...browserTools, ...pictureTools];
    expect(before).toEqual(expect.arrayContaining(consentTools));
    for (const name of consentTools) expect(after).not.toContain(name);
    expect(after).toEqual(expect.arrayContaining(["read_file", "write_file"]));
  });

  it("keeps the browser in Full access, which covers it, but not reading pictures", async () => {
    const { before, after } = await offeredTools(cliRun);
    expect(before).toEqual(expect.arrayContaining(pictureTools));
    for (const name of pictureTools) expect(after).not.toContain(name);
    expect(after).toEqual(
      expect.arrayContaining([...browserTools, "read_file", "write_file", "web_fetch"]),
    );
  });

  it("keeps them where a person can answer", async () => {
    const { before, after } = await offeredTools({
      ...cliRun,
      agentConfig: { accessProfileId: "full_access" },
    });
    expect(after).toEqual(before);
  });

  it("keeps a tool that a saved rule can allow, also for one site only", async () => {
    const { after } = await offeredTools(workspaceRun, [
      {
        source: "workspace_db",
        effect: "allow",
        scope: { kind: "domain", domain: "example.com", toolPrefix: "browser_" },
      },
      { source: "profile", effect: "allow", scope: { kind: "tool", toolName: "analyze_image" } },
    ]);
    expect(after).toEqual(
      expect.arrayContaining(["browser_navigate", "browser_click", "analyze_image"]),
    );
    expect(after).not.toContain("read_pdf_visual");
  });
});
