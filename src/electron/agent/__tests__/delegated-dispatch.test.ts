import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentConfig, Task, Workspace } from "../../../shared/types";
import { AgentDaemon } from "../daemon";
import { PermissionEngine } from "../runtime/PermissionEngine";
import * as userData from "../../utils/user-data-dir";
import { TaskExecutor } from "../executor";
import { LLMProviderFactory, type LLMSettings } from "../llm/provider-factory";
import { ANTHROPIC_HEALTHCHECK_MODEL_ID } from "../llm/types";
import { ToolRegistry } from "../tools/registry";

// The unrelated mention directory is initialized by the desktop database at startup.
vi.mock("../tools/mention-tools", () => ({
  MentionTools: class {
    static getToolDefinitions() {
      return [];
    }
  },
}));
const settings: LLMSettings = {
  providerType: "anthropic",
  modelKey: "sonnet-5-5",
  anthropic: { apiKey: "test-key" },
  openai: {
    apiKey: "test-key",
    model: "gpt-4.1",
    cheapModelKey: "gpt-4.1-mini",
    strongModelKey: "gpt-4.1",
  },
  fallbackProviders: [{ providerType: "openai", modelKey: "gpt-4.1-mini" }],
};

// Keep task storage, scheduling and paid transports outside the fixture. The registry,
// child admission, model resolution and final request dispatch are the production paths.
async function delegated(
  parentConfig: AgentConfig,
  options: Record<string, unknown>,
  path = tmpdir(),
) {
  const workspace: Workspace = {
    id: "ws",
    name: "Fixture",
    path,
    createdAt: 1,
    permissions: { read: true, write: true, delete: false, network: false, shell: true },
  };
  const parent = {
    id: "parent",
    workspaceId: "ws",
    title: "Parent",
    prompt: "Fixture",
    status: "executing",
    agentConfig: parentConfig,
  };
  let child: Task | undefined;
  const daemon = {
    getTaskById: (id: string) => (id === parent.id ? parent : child),
    getChildTasks: () => [],
    getTask: (id: string) => (id === parent.id ? parent : child),
    taskRepo: {
      findById: () => parent,
      create: (data: Task) => (child = { ...data, id: "child" }),
      update: vi.fn(),
    },
    ensureCollaborativeRunForParentTask: vi.fn(),
    startTask: vi.fn(),
    logEvent: vi.fn(),
    workSessionContractService: { ensureChildSession: vi.fn() },
    requestApproval: vi.fn(async () => true),
    createChildTask: AgentDaemon.prototype.createChildTask,
  } as Any;
  const parentTools = new ToolRegistry(workspace, daemon, parent.id);
  const result = await parentTools.executeTool("spawn_agent", {
    prompt: "Fix the parser",
    ...options,
  });
  expect(result.success).toBe(true);
  expect(child).toBeDefined();
  return { child: child!, workspace, daemon };
}

function dispatchFixture(task: Task) {
  const calls: string[] = [];
  vi.spyOn(LLMProviderFactory, "createProvider").mockImplementation(
    (config) =>
      ({
        type: config!.type,
        createMessage: async (req: Any) => {
          calls.push(config!.type + "/" + req.model);
          return {
            content: [],
            stopReason: "end_turn",
            usage: { inputTokens: 1, outputTokens: 1 },
          };
        },
      }) as Any,
  );
  const executor = Object.assign(Object.create(TaskExecutor.prototype), {
    task,
    daemon: {},
    abortController: new AbortController(),
    emitEvent: vi.fn(),
    providerFailoverIndex: 0,
    isVerificationTaskRoute: () => false,
  });
  const primary = LLMProviderFactory.resolveTaskModelSelection(task.agentConfig);
  executor.applyResolvedProviderSelection(primary);
  executor.rebuildProviderFailoverSelections(primary);
  const send = async (phase?: string) => {
    await executor.createMessageWithTimeout(
      { model: "unused", maxTokens: 8, messages: [] },
      1000,
      "fixture",
      phase ? executor.resolveResearchPhaseProvider(phase) : undefined,
    );
    return calls.at(-1);
  };
  return { executor, send };
}

afterEach(() => vi.restoreAllMocks());

describe("delegated model dispatch", () => {
  it.each([
    ["same", undefined, "openai/gpt-4.1-mini"],
    ["cheaper", undefined, "anthropic/" + ANTHROPIC_HEALTHCHECK_MODEL_ID],
    ["smarter", undefined, "anthropic/claude-opus-4-6"],
    [undefined, "vision", "anthropic/claude-sonnet-4-6"],
    [undefined, "code", "anthropic/" + ANTHROPIC_HEALTHCHECK_MODEL_ID],
  ])("dispatches preference=%s capability=%s", async (pref, hint, expected) => {
    vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue(settings);
    const parent: AgentConfig =
      pref === "same"
        ? { modelPinned: true, providerType: "openai", modelKey: "gpt-4.1-mini" }
        : {};
    const { child } = await delegated(parent, { model_preference: pref, capability_hint: hint });
    expect(await dispatchFixture(child).send()).toBe(expected);
  });

  it("uses the pinned provider's own cheap model", async () => {
    vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue(settings);
    const { child } = await delegated(
      { modelPinned: true, providerType: "openai", modelKey: "gpt-4.1" },
      { model_preference: "cheaper" },
    );
    expect(await dispatchFixture(child).send()).toBe("openai/gpt-4.1-mini");
  });

  it("keeps failover when an unpinned parent has stale selection fields", async () => {
    vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue(settings);
    const { child } = await delegated(
      { providerType: "openai", modelKey: "gpt-4.1-mini" },
      { model_preference: "same" },
    );
    const { executor, send } = dispatchFixture(child);
    expect(await send()).toBe("anthropic/claude-sonnet-5-5");
    expect(
      executor.failoverToNextProvider("provider_outage", new Error("fixture provider outage")),
    ).toBe(true);
    expect(await send()).toBe("openai/gpt-4.1-mini");
    expect(executor.lastRoutingState.profileHint).toBe("cheap");
  });

  it("reports the active model's configured profile, regardless of the requested phase", async () => {
    vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue(settings);
    const { child } = await delegated(
      { modelPinned: true, providerType: "openai", modelKey: "gpt-4.1" },
      { model_preference: "same" },
    );
    const { executor, send } = dispatchFixture(child);
    expect(await send()).toBe("openai/gpt-4.1");
    executor.llmProfileUsed = "cheap";
    executor.emitRoutingState();
    expect(executor.lastRoutingState.profileHint).toBe("strong");
  });

  it.each([true, false])(
    "keeps critic/refiner overrides local to the quality call (parent pinned=%s)",
    async (pinned) => {
      vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue(settings);
      const { child } = await delegated({}, {});
      child.agentConfig = {
        modelPinned: pinned,
        providerType: "openai",
        modelKey: "gpt-4.1-mini",
        researchWorkflow: {
          enabled: true,
          critic: { providerType: "openai" },
          refiner: { providerType: "anthropic", modelKey: "opus-4-6" },
        },
      };
      const { send } = dispatchFixture(child);
      expect(await send("critic")).toBe("openai/gpt-4.1");
      expect(await send("refiner")).toBe("anthropic/claude-opus-4-6");
      expect(await send()).toBe(pinned ? "openai/gpt-4.1-mini" : "anthropic/claude-sonnet-5-5");
    },
  );
});

describe("test delegation permissions", () => {
  it.each([
    ["Review these test results: run tests failed in CI.", undefined, {}, "verifier", false],
    [
      "Read-only review: run tests is the failed step name. Explain the existing log.",
      undefined,
      {},
      "verifier",
      false,
    ],
    ["Review these test results", undefined, {}, "verifier", false],
    ["Run tests", "verifier", {}, "verifier", false],
    ["Run tests", undefined, { readOnlyExecution: true }, "implementer", false],
    ["Run tests", undefined, { toolRestrictions: ["run_command"] }, "implementer", false],
  ] as const)(
    "keeps %s within its explicit role and inherited limits",
    async (prompt, role, parent, expectedRole, canShell) => {
      vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue(settings);
      const { child, workspace, daemon } = await delegated(
        { ...parent, shellAccess: true } as AgentConfig,
        { prompt, worker_role: role },
      );
      const registry = new ToolRegistry(
        workspace,
        daemon,
        child.id,
        undefined,
        child.agentConfig?.toolRestrictions,
      );
      expect(child.workerRole).toBe(expectedRole);
      expect(registry.isToolAllowed("run_command")).toBe(canShell);
      await expect(
        registry.executeTool("run_command", { command: "node --version" }),
      ).rejects.toThrow(/blocked|denied|restricted/i);
    },
  );

  it("delegates a real test run to the shell-enabled child", async () => {
    vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue(settings);
    const root = await mkdtemp(join(tmpdir(), "cowork-delegated-test-"));
    try {
      vi.spyOn(userData, "getUserDataDir").mockReturnValue(root);
      await writeFile(
        join(root, "fixture.test.cjs"),
        'require("node:test")("delegated fixture", () => require("node:assert/strict").equal(2 + 2, 4));',
      );
      const { child, workspace, daemon } = await delegated(
        { shellAccess: true, accessProfileId: "full_access" },
        {
          prompt:
            "Before release: run the unit tests in the fixture workspace and report the result.",
        },
        root,
      );
      expect(child.workerRole).toBe("implementer");
      const effective = (AgentDaemon.prototype as Any).applyTaskWorkspaceOverrides.call(
        daemon,
        child,
        workspace,
      );
      daemon.evaluateToolPermission = (_id: string, request: Any) =>
        PermissionEngine.evaluate({
          workspace: effective,
          toolName: request.toolName,
          command: request.details?.command,
          toolInput: request.details,
          approvalType: request.approvalType,
          mode: "bypass_permissions",
          rules: [],
        });
      const registry = new ToolRegistry(
        effective,
        daemon,
        child.id,
        undefined,
        child.agentConfig?.toolRestrictions,
      );
      expect(registry.isToolAllowed("run_command")).toBe(true);
      const result = await registry.executeTool("run_command", {
        command: "node --test fixture.test.cjs && echo completed",
        cwd: root,
      });
      expect(result.success).toBe(true);
      expect(result.output ?? result.stdout).toContain("delegated fixture");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
