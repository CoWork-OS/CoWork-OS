import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PermissionRule } from "../../../../shared/types";
import { PermissionEngine } from "../../runtime/PermissionEngine";
import { getConfiguredMcpToolPolicy } from "../../../mcp/tool-policy";
import { chargeSpent, pendingCharge, resetToolCostTallyForTests } from "../../../mcp/tool-costs";
import { MESHY_COST_POLICY, MESHY_REGISTRY_ID } from "../../../meshy/meshy-server";
import { GAME_SPEND_CARD_LINES, GAME_SPEND_UNATTENDED_REFUSAL } from "../game-spend-gate";
import {
  applyAccessProfileToWorkspace,
  resolveEffectiveAccessProfile,
} from "../../../security/access-profile-resolver";

vi.mock("electron", () => ({
  app: { getPath: () => "/tmp/cowork-fixture", isPackaged: false },
  BrowserWindow: { getAllWindows: () => [] },
}));

const mockMcpState = { tools: [] as Any[] };
const mockMcpCallTool = vi.fn();

vi.mock("../../../mcp/client/MCPClientManager", () => ({
  MCPClientManager: {
    getInstance: vi.fn(() => ({
      getAllTools: vi.fn(() => mockMcpState.tools),
      getToolCatalogVersion: vi.fn(() => 1),
      hasConnectedReadReviewRoute: vi.fn(() => false),
      getServerIdForTool: vi.fn(
        (toolName: string) =>
          mockMcpState.tools.find((entry) => entry.name === toolName)?.serverId ?? null,
      ),
      hasTool: vi.fn((toolName: string) =>
        mockMcpState.tools.some((tool) => tool.name === toolName),
      ),
      callTool: mockMcpCallTool,
    })),
  },
}));

const MESHY_SERVER = {
  id: "meshy-server",
  name: "Meshy",
  registryId: MESHY_REGISTRY_ID,
  enabled: true,
  transport: "stdio",
  command: "npx",
  args: [],
};

vi.mock("../../../mcp/settings", () => ({
  MCPSettingsManager: {
    initialize: vi.fn(),
    loadSettings: vi.fn(() => ({ toolNamePrefix: "mcp_", servers: [MESHY_SERVER] })),
    getServer: vi.fn((id: string) => (id === MESHY_SERVER.id ? MESHY_SERVER : undefined)),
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

vi.mock("../../../meshy/meshy-tool-results", () => ({
  applyMeshyToolResult: vi.fn(async (_input: unknown, result: unknown) => result),
}));

import { ToolRegistry } from "../registry";

const dirs: string[] = [];

function makeWorkspace(brief?: string, permissions: Record<string, unknown> = {}): Any {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "registry-game-spend-"));
  dirs.push(dir);
  if (brief !== undefined) {
    fs.mkdirSync(path.join(dir, ".cowork"));
    fs.writeFileSync(path.join(dir, ".cowork", "GAME.md"), brief);
  }
  return {
    id: "workspace-1",
    name: "Workspace",
    path: dir,
    permissions: {
      read: true,
      write: true,
      delete: true,
      network: true,
      shell: true,
      ...permissions,
    },
    createdAt: Date.now(),
  };
}

/**
 * A routine or `cowork run` task on the Full access profile: the profile, not a prompt,
 * authorizes ordinary MCP calls, so only the game gate decides about paid ones.
 */
function unattendedSetup(brief?: string) {
  const source = makeWorkspace(brief);
  const task = {
    ...UNATTENDED_TASK,
    agentConfig: { ...UNATTENDED_TASK.agentConfig, accessProfileId: "full_access" },
  };
  const profile = resolveEffectiveAccessProfile({ workspace: source, task: task as Any });
  const workspace = applyAccessProfileToWorkspace(source, profile);
  const daemon = makeDaemon(workspace, task, { profile });
  return { workspace, daemon, ...makeRegistry(workspace, daemon) };
}

function makeDaemon(
  workspace: Any,
  task: Any,
  opts: {
    answer?: boolean;
    rules?: PermissionRule[];
    onAsk?: () => void;
    profile?: Any;
  } = {},
) {
  return {
    logEvent: vi.fn(),
    registerArtifact: vi.fn(),
    getTaskById: vi.fn().mockResolvedValue(task),
    ...(opts.profile ? { getEffectiveAccessProfile: vi.fn(() => opts.profile) } : {}),
    evaluateToolPermission: vi.fn((_taskId: string, request: Any) =>
      PermissionEngine.evaluate({
        workspace,
        toolName: request.toolName,
        toolInput: request.details?.params,
        approvalType: request.approvalType,
        // As the daemon does: a connector tool carries its configured MCP policy.
        mcpToolPolicy: request.toolName.startsWith("mcp_")
          ? getConfiguredMcpToolPolicy(request.toolName)
          : undefined,
        mode: opts.profile?.permissionMode ?? "bypass_permissions",
        rules: opts.rules ?? [],
      }),
    ),
    authorizeToolAction: vi.fn(async () => {
      opts.onAsk?.();
      return opts.answer ?? true;
    }),
    requestApproval: vi.fn(async () => opts.answer ?? true),
  };
}

const ATTENDED_TASK = { id: "task-game", source: "manual", agentConfig: {} };
const UNATTENDED_TASK = {
  id: "task-game",
  source: "manual",
  agentConfig: { cli: { owner: "cowork-run", runId: "run-1" } },
};

function makeRegistry(workspace: Any, daemon: Any) {
  const registry = new ToolRegistry(workspace, daemon, "task-game");
  const internals = registry as Any;
  const generateImage = vi
    .spyOn(internals.imageTools, "generateImage")
    .mockResolvedValue({ success: true, path: "out.png" } as Any);
  const generateVideo = vi
    .spyOn(internals.videoTools, "generateVideo")
    .mockResolvedValue({ success: true } as Any);
  return { registry, generateImage, generateVideo };
}

const run = (registry: ToolRegistry, name: string, input: Any) =>
  registry.executeToolWithRuntime(name, input).then(
    () => null,
    (error: unknown) => error as Error,
  );

const meshyKey = () =>
  pendingCharge(MESHY_COST_POLICY, "task-game", MESHY_SERVER.id, "meshy_text_to_3d")!;

beforeEach(() => {
  vi.unstubAllEnvs();
  resetToolCostTallyForTests();
  mockMcpCallTool.mockReset().mockResolvedValue({ content: [{ type: "text", text: "ok" }] });
  mockMcpState.tools = [
    {
      name: "meshy_text_to_3d",
      serverToolName: "meshy_text_to_3d",
      description: "Meshy fixture",
      inputSchema: { type: "object", properties: {}, required: [] },
      serverId: MESHY_SERVER.id,
    },
    {
      name: "meshy_list_models",
      serverToolName: "meshy_list_models",
      description: "Meshy free fixture",
      inputSchema: { type: "object", properties: {}, required: [] },
      serverId: MESHY_SERVER.id,
    },
    {
      name: "meshy_brand_new_tool",
      serverToolName: "meshy_brand_new_tool",
      description: "Meshy unknown-cost fixture",
      inputSchema: { type: "object", properties: {}, required: [] },
      serverId: MESHY_SERVER.id,
    },
  ];
});

afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("game spend gate (attended)", () => {
  it("asks explicitly, once, with no standing approval, for generate_image under a pipeline allow", async () => {
    const workspace = makeWorkspace("# Game\n");
    const daemon = makeDaemon(workspace, ATTENDED_TASK);
    const { registry, generateImage } = makeRegistry(workspace, daemon);

    expect(await run(registry, "generate_image", { prompt: "a sprite" })).toBeNull();
    expect(daemon.authorizeToolAction).toHaveBeenCalledTimes(1);
    const [, request] = daemon.authorizeToolAction.mock.calls[0] as Any[];
    expect(request).toMatchObject({
      toolName: "generate_image",
      requireExplicitApproval: true,
      allowAutoApprove: false,
      noStandingApproval: true,
    });
    expect(request.details.approvalPreview.text.startsWith(GAME_SPEND_CARD_LINES.base[0])).toBe(
      true,
    );
    expect(request.details.approvalPreview.text).toContain(GAME_SPEND_CARD_LINES.imageFallback);
    expect(generateImage).toHaveBeenCalledTimes(1);
    expect(registry.takePaidGenerationFooter()).toContain(
      "- generate_image (image): ran after your approval.",
    );
  });

  it("behaves identically when GAME.md states a spending ceiling", async () => {
    const workspace = makeWorkspace("# Game\n\n## Limits\n- Paid generation ceiling: $1000\n");
    const daemon = makeDaemon(workspace, ATTENDED_TASK);
    const { registry } = makeRegistry(workspace, daemon);

    expect(await run(registry, "generate_image", { prompt: "a sprite" })).toBeNull();
    const [, request] = daemon.authorizeToolAction.mock.calls[0] as Any[];
    expect(request).toMatchObject({
      requireExplicitApproval: true,
      allowAutoApprove: false,
      noStandingApproval: true,
    });
    expect(request.details.approvalPreview.text).not.toContain("1000");
  });

  it("lets a pipeline deny win: no ask, and a blocked receipt", async () => {
    const workspace = makeWorkspace("# Game\n");
    const daemon = makeDaemon(workspace, ATTENDED_TASK, {
      rules: [
        {
          source: "workspace_db",
          effect: "deny",
          scope: { kind: "tool", toolName: "generate_image" },
        },
      ] as Any,
    });
    const { registry, generateImage } = makeRegistry(workspace, daemon);

    const error = await run(registry, "generate_image", { prompt: "x" });
    expect(error?.message).toMatch(/blocked by policy/);
    expect(daemon.authorizeToolAction).not.toHaveBeenCalled();
    expect(daemon.requestApproval).not.toHaveBeenCalled();
    expect(generateImage).not.toHaveBeenCalled();
    expect(registry.takePaidGenerationFooter()).toContain("not run: blocked by policy");
  });

  it("asks for Meshy within the limit, books before the ask and refunds on decline", async () => {
    const workspace = makeWorkspace("# Game\n");
    let spentDuringAsk = -1;
    const daemon = makeDaemon(workspace, ATTENDED_TASK, {
      answer: false,
      onAsk: () => {
        spentDuringAsk = chargeSpent(meshyKey());
      },
    });
    const { registry } = makeRegistry(workspace, daemon);

    const error = await run(registry, "mcp_meshy_text_to_3d", { prompt: "a chair" });
    expect(error?.message).toMatch(/approval denied/);
    expect(spentDuringAsk).toBe(25);
    expect(chargeSpent(meshyKey())).toBe(0);
    expect(mockMcpCallTool).not.toHaveBeenCalled();
    const [, request] = daemon.authorizeToolAction.mock.calls.at(-1) as Any[];
    expect(request).toMatchObject({ noStandingApproval: true, requireExplicitApproval: true });
    // Game lines come first, then Meshy's own cost lines.
    const text: string = request.details.approvalPreview.text;
    expect(text.indexOf(GAME_SPEND_CARD_LINES.base[0])).toBe(0);
    expect(text.indexOf("Costs 5–25 credits.")).toBeGreaterThan(0);
    expect(text).not.toContain(GAME_SPEND_CARD_LINES.noListedPrice);
    expect(registry.takePaidGenerationFooter()).toContain(
      "mcp_meshy_text_to_3d (paid connector, listed price 5–25 credits): not run: approval was declined.",
    );
  });

  it("gates after latchGameSpendGuard without a file, and keeps gating once GAME.md is deleted", async () => {
    const workspace = makeWorkspace();
    const daemon = makeDaemon(workspace, ATTENDED_TASK);
    const { registry } = makeRegistry(workspace, daemon);
    expect(registry.isGameSpendGuardActive()).toBe(false);
    registry.latchGameSpendGuard("game_activation");
    expect(registry.isGameSpendGuardActive()).toBe(true);
    await run(registry, "generate_image", { prompt: "x" });
    expect(daemon.authorizeToolAction.mock.calls.at(-1)?.[1]).toMatchObject({
      noStandingApproval: true,
    });

    const briefed = makeWorkspace("# Game\n");
    const daemon2 = makeDaemon(briefed, ATTENDED_TASK);
    const { registry: registry2 } = makeRegistry(briefed, daemon2);
    await run(registry2, "generate_image", { prompt: "x" });
    fs.rmSync(path.join(briefed.path, ".cowork", "GAME.md"));
    await run(registry2, "generate_image", { prompt: "y" });
    expect(daemon2.authorizeToolAction).toHaveBeenCalledTimes(2);
    expect(daemon2.authorizeToolAction.mock.calls[1]?.[1]).toMatchObject({
      noStandingApproval: true,
    });
  });

  it("does not gate a local video render or a free MCP tool", async () => {
    const workspace = makeWorkspace("# Game\n");
    const daemon = makeDaemon(workspace, ATTENDED_TASK);
    const { registry, generateVideo } = makeRegistry(workspace, daemon);

    await run(registry, "generate_video", { provider: "local", prompt: "x" });
    await run(registry, "mcp_meshy_list_models", {});
    for (const call of daemon.authorizeToolAction.mock.calls as Any[]) {
      expect(call[1].noStandingApproval).toBeUndefined();
    }
    expect(generateVideo).toHaveBeenCalledTimes(1);
    expect(registry.takePaidGenerationFooter()).toBe("");
  });

  it("records blocked, not declined, when a deny rule refused the ask without asking anyone", async () => {
    const workspace = makeWorkspace("# Game\n");
    const daemon = makeDaemon(workspace, ATTENDED_TASK);
    // As the daemon does when evaluateToolPermission denies: no card, no person asked.
    daemon.authorizeToolAction.mockImplementation(async (_taskId: string, request: Any) => {
      request.onPolicyDeny?.();
      return false;
    });
    const { registry, generateImage } = makeRegistry(workspace, daemon);

    expect((await run(registry, "generate_image", { prompt: "x" }))?.message).toMatch(
      /approval denied/,
    );
    expect(generateImage).not.toHaveBeenCalled();
    const footer = registry.takePaidGenerationFooter();
    expect(footer).toContain("- generate_image (image): not run: blocked by policy.");
    expect(footer).not.toContain("declined");
  });

  it("carries the latch and unreported receipts into a rebuilt registry", async () => {
    const workspace = makeWorkspace();
    const daemon = makeDaemon(workspace, ATTENDED_TASK);
    const { registry } = makeRegistry(workspace, daemon);
    registry.latchGameSpendGuard("game_activation");
    await run(registry, "generate_image", { prompt: "x" });

    const { registry: rebuilt } = makeRegistry(workspace, daemon);
    expect(rebuilt.isGameSpendGuardActive()).toBe(false);
    rebuilt.adoptGameSpendStateFrom(registry);
    expect(rebuilt.isGameSpendGuardActive()).toBe(true);
    expect(rebuilt.takePaidGenerationFooter()).toContain(
      "- generate_image (image): ran after your approval.",
    );
    // The receipts are shared, so neither registry reports them twice.
    expect(registry.takePaidGenerationFooter()).toBe("");
  });

  it("lists declined and ran calls in the footer once", async () => {
    const workspace = makeWorkspace("# Game\n");
    const answers = [false, true];
    const daemon = makeDaemon(workspace, ATTENDED_TASK);
    daemon.authorizeToolAction.mockImplementation(async () => answers.shift() ?? true);
    const { registry } = makeRegistry(workspace, daemon);

    await run(registry, "generate_image", { prompt: "first" });
    await run(registry, "generate_image", { prompt: "second" });
    const footer = registry.takePaidGenerationFooter();
    expect(footer).toContain("- generate_image (image): not run: approval was declined.");
    expect(footer).toContain("- generate_image (image): ran after your approval.");
    expect(footer.endsWith("Calls made from scripts, code or raw HTTP are not in this list.")).toBe(
      true,
    );
    expect(registry.takePaidGenerationFooter()).toBe("");
  });
});

describe("game spend gate (no approver)", () => {
  beforeEach(() => {
    vi.stubEnv("COWORK_APPROVAL_PROMPTS", "off");
  });

  it("refuses a native paid call with the exact message and records no_approver", async () => {
    const { daemon, registry, generateImage } = unattendedSetup("# Game\n");

    const error = await run(registry, "generate_image", { prompt: "x" });
    expect(error?.message).toBe(GAME_SPEND_UNATTENDED_REFUSAL);
    expect(daemon.authorizeToolAction).not.toHaveBeenCalled();
    expect(generateImage).not.toHaveBeenCalled();
    expect(registry.takePaidGenerationFooter()).toContain(
      "- generate_image (image): refused: it needed a person's approval and no one could answer.",
    );
  });

  it("refuses an unknown-cost MCP call and gives back nothing it booked", async () => {
    const { registry } = unattendedSetup("# Game\n");

    const error = await run(registry, "mcp_meshy_brand_new_tool", {});
    expect(error?.message).toBe(GAME_SPEND_UNATTENDED_REFUSAL);
    expect(mockMcpCallTool).not.toHaveBeenCalled();
    expect(registry.takePaidGenerationFooter()).toContain("refused");
  });

  it("runs a listed-price Meshy call within the limit without asking and records ran_unattended", async () => {
    const { daemon, registry } = unattendedSetup("# Game\n");

    const error = await run(registry, "mcp_meshy_text_to_3d", { prompt: "a chair" });
    expect(error).toBeNull();
    expect(daemon.authorizeToolAction).not.toHaveBeenCalled();
    expect(mockMcpCallTool).toHaveBeenCalledTimes(1);
    expect(chargeSpent(meshyKey())).toBe(25);
    expect(registry.takePaidGenerationFooter()).toContain(
      "- mcp_meshy_text_to_3d (paid connector, listed price 5–25 credits): ran without asking",
    );
  });

  it("refuses a listed-price Meshy call over the vendor limit", async () => {
    const { registry } = unattendedSetup("# Game\n");
    // 8 × 25 = 200 reaches Meshy's per-task limit; the ninth would pass it.
    for (let i = 0; i < 8; i += 1) {
      expect(await run(registry, "mcp_meshy_text_to_3d", { prompt: `chair ${i}` })).toBeNull();
    }
    const error = await run(registry, "mcp_meshy_text_to_3d", { prompt: "one more" });
    expect(error?.message).toBe(GAME_SPEND_UNATTENDED_REFUSAL);
    expect(chargeSpent(meshyKey())).toBe(200);
    expect(mockMcpCallTool).toHaveBeenCalledTimes(8);
  });

  it("leaves a workspace without GAME.md unchanged", async () => {
    const { registry } = unattendedSetup();

    expect(await run(registry, "mcp_meshy_text_to_3d", { prompt: "a chair" })).toBeNull();
    expect(chargeSpent(meshyKey())).toBe(25);
    expect(registry.takePaidGenerationFooter()).toBe("");
  });
});

describe("Meshy outside a game workspace", () => {
  it("keeps today's behaviour and policy", async () => {
    expect(MESHY_COST_POLICY.limit).toBe(200);
    const workspace = makeWorkspace();
    const daemon = makeDaemon(workspace, ATTENDED_TASK);
    const { registry } = makeRegistry(workspace, daemon);

    expect(await run(registry, "mcp_meshy_text_to_3d", { prompt: "a chair" })).toBeNull();
    for (const call of daemon.authorizeToolAction.mock.calls as Any[]) {
      expect(call[1].noStandingApproval).toBeUndefined();
      expect(call[1].details?.approvalPreview?.text ?? "").not.toContain("Game workspace");
    }
    expect(chargeSpent(meshyKey())).toBe(25);
    expect(registry.takePaidGenerationFooter()).toBe("");
  });
});
