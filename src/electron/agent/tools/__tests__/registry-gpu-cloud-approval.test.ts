/**
 * A GPU cloud's own MCP server can rent and erase machines. These tests run the real registry
 * middleware and PermissionEngine: no saved answer and no approval mode may make it quiet.
 * The same holds for a metered Automatio tool, whose price is known only after the call.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PermissionRule } from "../../../../shared/types";
import { getConfiguredMcpToolPolicy } from "../../../mcp/tool-policy";
import { resetToolCostTallyForTests } from "../../../mcp/tool-costs";
import { PermissionEngine } from "../../runtime/PermissionEngine";
import {
  applyAccessProfileToWorkspace,
  resolveEffectiveAccessProfile,
} from "../../../security/access-profile-resolver";

vi.mock("electron", () => ({
  app: { getPath: () => "/tmp/cowork-fixture", isPackaged: false },
  BrowserWindow: { getAllWindows: () => [] },
}));

const callTool = vi.fn();
const SERVER = {
  id: "runpod-server",
  name: "Runpod",
  registryId: "runpod",
  enabled: true,
  transport: "streamable-http",
  url: "https://mcp.runpod.io/",
  defaultToolsApprovalMode: "writes",
};
const TOOLS = [
  { name: "create-pod", readOnlyHint: false },
  { name: "delete-pod", readOnlyHint: false },
  { name: "list-pods", readOnlyHint: true },
  { name: "apify_run_actor", readOnlyHint: false },
  { name: "web_read_url", readOnlyHint: false },
].map(({ name, readOnlyHint }) => ({
  name,
  serverToolName: name,
  description: `${name} fixture`,
  annotations: { readOnlyHint },
  inputSchema: { type: "object", properties: {}, required: [] },
}));

vi.mock("../../../mcp/client/MCPClientManager", () => ({
  MCPClientManager: {
    getInstance: () => ({
      getAllTools: () => TOOLS,
      getToolCatalogVersion: () => 1,
      hasConnectedReadReviewRoute: () => false,
      getServerIdForTool: (name: string) =>
        TOOLS.some((tool) => tool.name === name) ? SERVER.id : null,
      hasTool: (name: string) => TOOLS.some((tool) => tool.name === name),
      callTool,
    }),
  },
}));

vi.mock("../../../mcp/settings", () => ({
  MCPSettingsManager: {
    initialize: vi.fn(),
    loadSettings: () => ({ toolNamePrefix: "mcp_", servers: [SERVER] }),
    getServer: (id: string) => (id === SERVER.id ? SERVER : undefined),
    updateServer: vi.fn(),
  },
}));

vi.mock("../mention-tools", () => ({
  MentionTools: class MockMentionTools {
    static getToolDefinitions() {
      return [];
    }
  },
}));

import { ToolRegistry } from "../registry";

const dirs: string[] = [];

function setup(
  opts: { answer?: boolean; rules?: PermissionRule[]; accessProfileId?: string } = {},
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "registry-gpu-cloud-"));
  dirs.push(dir);
  const task = {
    id: "task-gpu",
    source: "manual",
    agentConfig: opts.accessProfileId ? { accessProfileId: opts.accessProfileId } : {},
  };
  const source = {
    id: "workspace-1",
    name: "Workspace",
    path: dir,
    permissions: { read: true, write: true, delete: true, network: true, shell: true },
    createdAt: Date.now(),
  } as Any;
  const profile = opts.accessProfileId
    ? resolveEffectiveAccessProfile({ workspace: source, task: task as Any })
    : undefined;
  const workspace = profile ? applyAccessProfileToWorkspace(source, profile) : source;
  const ask = vi.fn(async (_taskId: string, _request: Any) => opts.answer ?? true);
  const daemon = {
    logEvent: vi.fn(),
    registerArtifact: vi.fn(),
    getTaskById: vi.fn().mockResolvedValue(task),
    ...(profile ? { getEffectiveAccessProfile: () => profile } : {}),
    evaluateToolPermission: (_taskId: string, request: Any) =>
      PermissionEngine.evaluate({
        workspace,
        toolName: request.toolName,
        toolInput: request.details?.params,
        approvalType: request.approvalType,
        mcpToolPolicy: getConfiguredMcpToolPolicy(request.toolName),
        mode: profile?.permissionMode ?? "default",
        rules: opts.rules ?? [],
      }),
    authorizeToolAction: ask,
    requestApproval: vi.fn(async () => opts.answer ?? true),
  } as Any;
  const registry = new ToolRegistry(workspace, daemon, "task-gpu");
  const run = (name: string) =>
    registry.executeToolWithRuntime(name, {}).then(
      () => null,
      (error: unknown) => error as Error,
    );
  return { ask, run };
}

const alwaysAllow = (toolName: string) =>
  [
    { source: "workspace_db", effect: "allow", scope: { kind: "tool", toolName } },
  ] as PermissionRule[];

beforeEach(() => {
  resetToolCostTallyForTests();
  SERVER.defaultToolsApprovalMode = "writes";
  callTool.mockReset().mockResolvedValue({ content: [{ type: "text", text: "ok" }] });
});

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("a GPU cloud's own MCP server", () => {
  it.each(["create-pod", "delete-pod"])(
    "asks for every %s, also after Always allow",
    async (tool) => {
      const { ask, run } = setup({ rules: alwaysAllow(`mcp_${tool}`) });

      expect(await run(`mcp_${tool}`)).toBeNull();
      expect(await run(`mcp_${tool}`)).toBeNull();

      expect(ask).toHaveBeenCalledTimes(2);
      for (const [, request] of ask.mock.calls) {
        expect(request).toMatchObject({
          requireExplicitApproval: true,
          allowAutoApprove: false,
          noStandingApproval: true,
        });
        expect(request.details.approvalPreview.text).toContain("sets no budget here");
      }
    },
  );

  it("asks when the connector is set to Allow without asking", async () => {
    SERVER.defaultToolsApprovalMode = "approve";
    const { ask, run } = setup();

    expect(await run("mcp_create-pod")).toBeNull();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("sends nothing when the answer is no", async () => {
    const { run } = setup({ answer: false });

    expect((await run("mcp_create-pod"))?.message).toMatch(/approval denied/);
    expect(callTool).not.toHaveBeenCalled();
  });

  it("is refused under Full access, which has no one to ask", async () => {
    const { ask, run } = setup({ accessProfileId: "full_access" });

    expect((await run("mcp_create-pod"))?.message).toMatch(/blocked by policy/);
    expect(ask).not.toHaveBeenCalled();
    expect(callTool).not.toHaveBeenCalled();
  });

  it("reads without a question", async () => {
    const { ask, run } = setup();

    expect(await run("mcp_list-pods")).toBeNull();
    expect(ask).not.toHaveBeenCalled();
    expect(callTool).toHaveBeenCalledTimes(1);
  });
});

describe("Automatio's MCP server", () => {
  const runpod = { ...SERVER };
  beforeEach(() => {
    Object.assign(SERVER, {
      name: "Automatio",
      registryId: "automatio",
      url: "https://automatio.ai/api/v1/mcp",
    });
  });
  afterEach(() => {
    Object.assign(SERVER, runpod);
  });

  it("keeps no answer for a tool without a fixed price", async () => {
    const { ask, run } = setup({ rules: alwaysAllow("mcp_apify_run_actor") });

    expect(await run("mcp_apify_run_actor")).toBeNull();
    expect(await run("mcp_apify_run_actor")).toBeNull();

    expect(ask).toHaveBeenCalledTimes(2);
    for (const [, request] of ask.mock.calls)
      expect(request).toMatchObject({ requireExplicitApproval: true, noStandingApproval: true });
  });

  it("lets the answer for a tool with a fixed price be kept", async () => {
    const { ask, run } = setup();

    expect(await run("mcp_web_read_url")).toBeNull();

    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][1].details.approvalPreview.text).toContain("Costs about 1 credit.");
    expect(ask.mock.calls[0][1]).not.toHaveProperty("noStandingApproval");
  });
});
