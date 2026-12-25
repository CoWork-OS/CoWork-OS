import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  TOOL_GROUPS,
  type AgentConfig,
  type PermissionRule,
  type PermissionSettingsData,
} from "../../../shared/types";
import { PermissionSettingsManager } from "../../security/permission-settings-manager";
import { AgentDaemon } from "../daemon";
import { LLMProviderFactory } from "../llm/provider-factory";
import { pictureToolForDelegation } from "../runtime/picture-check-role";
import { visualConsentScopes } from "../runtime/visual-standing-consent";
import { getReadOnlyExecutionToolRestrictions } from "../runtime/worker-role-registry";
import { BuiltinToolsSettingsManager } from "../tools/builtin-settings";
import { ToolRegistry } from "../tools/registry";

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

const VISUAL = ["analyze_image", "read_pdf_visual"];
const LIVE_PROMPT =
  "Look at kontrol-kare-024.png and kontrol-kare-120.png with analyze_image independently, " +
  "or else use run_command with Python or ffmpeg. Say whether the hand looks real.";

describe("pictureToolForDelegation", () => {
  it.each<[string, string, string?]>([
    [LIVE_PROMPT, "analyze_image", "vision"],
    [LIVE_PROMPT, "analyze_image"],
    ["Judge the two rendered frames in shots/.", "analyze_image", "vision"],
    ["Use analyze_image on every frame in shots/", "analyze_image"],
    ["Inspect shots/frame-012.png for artifacts", "analyze_image"],
    ["Files:\n\n- a.png\n- b.jpg\n\nLook at them and compare the light.", "analyze_image"],
    ["Check that a.png exists. Then look at a.png closely.", "analyze_image"],
    ["Look at frame.png. Do not modify files or browse the web.", "analyze_image"],
    ["kare-024.png ve kare-120.png dosyalarına bak, el gerçek mi?", "analyze_image"],
    ["İNCELE: kareler/kare-024.png", "analyze_image"],
    ["Kare-024.png ile kare-120.png'yi karşılaştır, internet kullanma", "analyze_image"],
    ["Kareleri analyze_image ile değerlendir", "analyze_image"],
    ["Look at pages 1-3 of report.pdf", "read_pdf_visual"],
    ["Review the layout of out/report.pdf", "read_pdf_visual"],
    ["rapor.pdf sayfalarına bak", "read_pdf_visual"],
    ["Check the slides in deck.pdf", "read_pdf_visual", "vision"],
  ])("sees a picture check in %j", (prompt, tool, hint) => {
    expect(pictureToolForDelegation(prompt, hint)).toBe(tool);
  });

  it.each<[string, string?]>([
    ["Find pictures of snow leopards"],
    ["Research image formats and compare PNG with WebP"],
    ["Summarize docs/pictures.md"],
    ["Summarize pages 3-5 of report.pdf"],
    ["Find where logo.png is referenced in src/"],
    ["Inspect the renderer and list where logo.png is used"],
    ["Check that kontrol-kare-024.png exists"],
    ["Check the file size of frame.png"],
    ["Investigate how analyze_image is implemented in the codebase"],
    ["Find the tests that use analyze_image in the repo"],
    ["Inspect frame.png's file header. Do not use analyze_image."],
    ["Look at frame.png and search the web for similar pictures", "vision"],
    ["Compare frame.png with https://example.com/original", "vision"],
    ["frame.png dosyasına bak ve internette benzerlerini ara", "vision"],
    ["Kontrol listesini araştır"],
    ["Investigate the parser", "research"],
    [""],
  ])("leaves %j alone", (prompt, hint) => {
    expect(pictureToolForDelegation(prompt, hint)).toBeUndefined();
  });

  it("stays fast on a long unbroken prompt", () => {
    const started = performance.now();
    pictureToolForDelegation(`look at ${"a.".repeat(100_000)} ${"no web ".repeat(20_000)}`);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

/** Real spawn_agent, child creation, access profile and tool registry. */
let root: string;
let rules: PermissionRule[];
let tasks: Record<string, Any>;
let daemon: Any;
let permissionSettings: PermissionSettingsData;

const alwaysAllow = (): PermissionRule[] =>
  visualConsentScopes().map((scope) => ({ source: "workspace_db", effect: "allow", scope }));

beforeEach(() => {
  vi.stubEnv("COWORK_APPROVAL_PROMPTS", "off");
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cowork-picture-role-")));
  rules = [];
  tasks = {};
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
    ],
    rules: [],
  };
  const builtin = BuiltinToolsSettingsManager.getDefaultSettings();
  vi.spyOn(BuiltinToolsSettingsManager, "loadSettings").mockImplementation(() => builtin);
  vi.spyOn(PermissionSettingsManager, "loadSettings").mockImplementation(() => permissionSettings);
  vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
    providerType: "openai",
    openai: { apiKey: "test-key" },
  } as Any);
  const workspace = {
    id: "home",
    name: "Home",
    path: root,
    permissions: { read: true, write: true, delete: true, network: true, shell: true },
    createdAt: 0,
  };
  daemon = Object.assign(Object.create(AgentDaemon.prototype), {
    taskRepo: {
      findById: (id: string) => tasks[id],
      update: vi.fn(),
      create: (task: Any) => (tasks.child = { id: "child", ...task, status: "executing" }),
    },
    getTask: (id: string) => tasks[id],
    getTaskById: (id: string) => tasks[id],
    getChildTasks: () => [],
    getTaskEvents: () => [],
    createOrchestrationGraphRun: undefined,
    listOrchestrationGraphsByRootTask: () => [],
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

const registryFor = (id: string) =>
  new ToolRegistry(
    daemon.getEffectiveWorkspaceForTask(id),
    daemon,
    id,
    tasks[id].agentConfig.gatewayContext,
    tasks[id].agentConfig.toolRestrictions,
  );
const startParent = (config: AgentConfig = {}) => {
  tasks.parent = {
    id: "parent",
    title: "Render",
    prompt: "Render the shot",
    workspaceId: "home",
    source: "manual",
    status: "executing",
    agentConfig: { accessProfileId: "ask_for_approval", ...config },
  };
  return registryFor("parent");
};
const spawn = async (input: Record<string, unknown>, config?: AgentConfig) => {
  // The registry method itself: whether the parent may call spawn_agent is tested elsewhere.
  const result = await (startParent(config) as Any).spawnAgent(input);
  expect(result, result.message).toMatchObject({ success: true });
  const registry = registryFor("child");
  await registry.refreshUnreachableTools();
  const offered = registry.getTools().map((tool) => tool.name);
  return {
    result,
    registry,
    offered,
    role: tasks.child.workerRole,
    visual: offered.filter((name) => VISUAL.includes(name)).sort(),
    restrictions: tasks.child.agentConfig.toolRestrictions as string[],
  };
};
const LIVE_CALL = { worker_role: "researcher", capability_hint: "vision", prompt: LIVE_PROMPT };

describe("spawn_agent for a picture check", () => {
  it("starts a verifier that is offered the picture tools under saved consent", async () => {
    rules = alwaysAllow();
    const { result, role, visual } = await spawn(LIVE_CALL);
    expect(role).toBe("verifier");
    expect(visual).toEqual(VISUAL);
    expect(result.message).toContain('worker_role "verifier", not "researcher"');
    expect(tasks.child.prompt).toContain("Resolved worker role: Verifier (verifier)");
  });

  it("does the same for an inferred researcher", async () => {
    rules = alwaysAllow();
    const { result, role, visual } = await spawn({ prompt: "Inspect frame-012.png" });
    expect(role).toBe("verifier");
    expect(visual).toEqual(VISUAL);
    // Nothing was asked for, so there is nothing to correct.
    expect(result.message).not.toContain("worker_role");
  });

  it("gives no consent", async () => {
    const { role, visual, registry } = await spawn(LIVE_CALL);
    expect(role).toBe("verifier");
    expect(visual).toEqual([]);
    await expect(
      registry.executeTool("analyze_image", { path: "a.png", prompt: "What is it?" }),
    ).rejects.toThrow(/blocked by policy/);
  });

  it("gives exactly what an explicit verifier gets, and otherwise what a researcher gets", async () => {
    rules = alwaysAllow();
    const switched = await spawn(LIVE_CALL);
    const switchedConfig = tasks.child.agentConfig;
    const asked = await spawn({ ...LIVE_CALL, worker_role: "verifier" });
    expect(switched.offered).toEqual(asked.offered);
    expect(switchedConfig).toEqual(tasks.child.agentConfig);
    expect(asked.result.message).not.toContain("worker_role");

    const verifier = new Set(getReadOnlyExecutionToolRestrictions("verifier"));
    const researcher = getReadOnlyExecutionToolRestrictions("researcher");
    const missing = researcher.filter((entry) => !verifier.has(entry));
    expect(missing).toEqual(["group:memory"]);
    expect(TOOL_GROUPS["group:memory"].filter((tool) => !verifier.has(tool)).sort()).toEqual(
      VISUAL,
    );
    const research = await spawn({ worker_role: "researcher", prompt: "Investigate the parser" });
    expect(switched.offered.filter((tool) => !VISUAL.includes(tool))).toEqual(research.offered);
  });

  it.each<[string, Record<string, unknown>, string]>([
    [
      "web work",
      { ...LIVE_CALL, prompt: "Look at a.png and search the web for the original" },
      "researcher",
    ],
    [
      "ordinary research",
      { worker_role: "researcher", prompt: "Research image formats" },
      "researcher",
    ],
    ["an implementer", { ...LIVE_CALL, worker_role: "implementer" }, "implementer"],
    ["a synthesizer", { ...LIVE_CALL, worker_role: "synthesizer" }, "synthesizer"],
    ["a web researcher", { ...LIVE_CALL, worker_role: "web_researcher" }, "web_researcher"],
  ])("keeps the role for %s", async (_name, input, expected) => {
    rules = alwaysAllow();
    const { role, result, visual } = await spawn(input);
    expect(role).toBe(expected);
    expect(result.message).not.toContain("It runs as");
    if (expected === "researcher") expect(visual).toEqual([]);
  });

  it.each<[string, AgentConfig]>([
    ["denies the tools", { toolRestrictions: [...VISUAL] }],
    ["denies the memory group", { toolRestrictions: ["group:memory"] }],
    ["is a shared chat", { gatewayContext: "group" }],
  ])("stays a researcher when its parent %s", async (_name, config) => {
    rules = alwaysAllow();
    const { role, visual, restrictions } = await spawn(LIVE_CALL, config);
    expect(role).toBe("researcher");
    expect(visual).toEqual([]);
    expect(restrictions).toEqual(expect.arrayContaining(config.toolRestrictions ?? []));
  });

  it("keeps the parent's other limits", async () => {
    rules = alwaysAllow();
    const limited = await spawn(LIVE_CALL, { toolRestrictions: ["grep"] });
    expect(limited.role).toBe("verifier");
    expect(limited.restrictions).toContain("grep");
    expect(limited.offered).not.toContain("grep");
    const offline = await spawn(LIVE_CALL, { accessProfileId: "offline" });
    expect(offline.visual).toEqual([]);
  });

  it("covers orchestrate_agents and names the changed role there", async () => {
    let nodes: Any[] = [];
    daemon.createOrchestrationGraphRun = vi.fn(async (input: Any) => {
      nodes = input.nodes;
      return { run: { id: "run" }, nodes: input.nodes };
    });
    const registry = startParent() as Any;
    registry.countReservedChildAgentSlots = async () => 0;
    registry.waitForOrchestrationNode = async (_run: string, node: Any) => ({
      task_id: "child",
      title: node.title,
      status: "completed",
    });
    const result = await registry.orchestrateAgents({
      tasks: [
        { ...LIVE_CALL, title: "Frames" },
        { worker_role: "researcher", prompt: "Research image formats", title: "Formats" },
      ],
    });
    expect(nodes.map((node) => node.workerRole)).toEqual(["verifier", "researcher"]);
    expect(result.message).toContain('Frames: It runs as worker_role "verifier"');
    expect(result.message).not.toContain("Formats:");
  });

  it("tells the caller which role can see pictures", () => {
    const tool = startParent()
      .getTools()
      .find((candidate) => candidate.name === "spawn_agent") as Any;
    expect(tool.input_schema.properties.worker_role.description).toMatch(
      /pictures or PDF pages choose verifier, or implementer/,
    );
  });
});
