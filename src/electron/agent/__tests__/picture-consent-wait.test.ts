import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentConfig, PermissionRule } from "../../../shared/types";
import { BuiltinToolsSettingsManager } from "../tools/builtin-settings";
import { AgentDaemon } from "../daemon";
import { TaskExecutor } from "../executor";
import { LLMProviderFactory } from "../llm/provider-factory";
import { PictureConsentCards, startTimerWithoutWaits } from "../picture-consent-cards";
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

/** Real child creation, card, rules, permission engine and registry; the provider is faked. */
let root: string;
let rules: Array<PermissionRule & { workspaceId: string }>;
let tasks: Record<string, Any>;
let daemon: Any;
let provider: ReturnType<typeof vi.spyOn>;
let cards: Array<{ resolve: (value: Any) => void; reject: (error: Error) => void }>;
let abortParent: AbortController;

beforeEach(() => {
  vi.stubEnv("COWORK_APPROVAL_PROMPTS", "off");
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cowork-picture-wait-")));
  for (const dir of ["home", "other"]) {
    fs.mkdirSync(path.join(root, dir));
    fs.writeFileSync(path.join(root, dir, "test.png"), "png");
  }
  rules = [];
  cards = [];
  abortParent = new AbortController();
  const settings = BuiltinToolsSettingsManager.getDefaultSettings();
  vi.spyOn(BuiltinToolsSettingsManager, "loadSettings").mockImplementation(() => settings);
  vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
    providerType: "openai",
    openai: { apiKey: "test-key" },
  } as Any);
  provider = vi.spyOn(VisionTools.prototype as Any, "analyzeWithOpenAI").mockResolvedValue("A cat");
  const permissions = { read: true, write: true, delete: true, network: true, shell: true };
  const workspace = (id: string) => ({
    id,
    name: id,
    path: path.join(root, id),
    permissions,
    createdAt: 0,
  });
  const workspaces: Record<string, Any> = { home: workspace("home"), other: workspace("other") };
  const main = (id: string, workspaceId: string) => ({
    id,
    workspaceId,
    source: "manual",
    status: "executing",
    agentConfig: { accessProfileId: "ask_for_approval" },
  });
  tasks = {
    parent: main("parent", "home"),
    unrelated: main("unrelated", "home"),
    stranger: main("stranger", "other"),
  };
  daemon = Object.assign(Object.create(AgentDaemon.prototype), {
    taskRepo: {
      findById: (id: string) => tasks[id],
      update: vi.fn(),
      create: (task: Any) => (tasks.child = { id: "child", ...task, status: "executing" }),
    },
    approvalRepo: {
      create: async (approval: Any) => ({ id: `approval-${cards.length}`, ...approval }),
      resolvePending: vi.fn().mockResolvedValue(true),
      approvedRevisionCurrent: vi.fn().mockResolvedValue(true),
    },
    workspaceRepo: { findById: (id: string) => workspaces[id] },
    workspacePermissionRuleRepo: {
      listByWorkspaceId: (id: string) => rules.filter((rule) => rule.workspaceId === id),
      create: vi.fn((rule: Any) => void rules.push({ source: "workspace_db", ...rule })),
    },
    warnedUntrustedManifestWorkspaces: new Set(),
    pictureConsentCards: new PictureConsentCards(),
    pendingApprovals: new Map(),
    pendingInputRequests: new Map(),
    pendingDurableApprovalGrants: new Map(),
    transientAgentConfigOverrides: new Map(),
    activeTasks: new Map(),
    getExecutorForTask: () => null,
    getDatabase: undefined,
    startTask: vi.fn(),
    logEvent: vi.fn(),
    updateTask: vi.fn(),
    ensureCollaborativeRunForParentTask: vi.fn(),
    workSessionContractService: { ensureChildSession: vi.fn() },
    requestUserInput: () => new Promise((resolve, reject) => cards.push({ resolve, reject })),
    dismissPendingAssistantApproval: vi.fn().mockResolvedValue(undefined),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});

async function startChild(
  workerRole = "verifier",
  agentConfig?: AgentConfig,
  parentTaskId = "parent",
) {
  const child = await daemon.createChildTask({
    title: "Check the picture",
    prompt: "Look at test.png with analyze_image",
    workspaceId: "home",
    parentTaskId,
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
  const abort = new AbortController();
  const emitEvent = vi.fn();
  const executor = Object.assign(Object.create(TaskExecutor.prototype), {
    task: tasks.child,
    toolRegistry: registry,
    abortController: abort,
    emitEvent,
    getAvailableTools: () => registry.getTools(),
  });
  /** One model turn that calls a tool, from working out the offered tools to the result. */
  const turn = async (name = "analyze_image", input: Any = { path: "test.png", prompt: "?" }) => {
    await registry.refreshForPictureCards();
    const offered = offers();
    const refusal = await executor.waitForPictureConsent({ id: "call-1", name, input }, offered);
    if (refusal) return { refused: String(refusal.content) };
    if (!offered.has(name)) return { unavailable: true };
    return registry.executeTool(name, input);
  };
  const offers = () => new Set(registry.getTools().map((tool) => tool.name));
  return { registry, executor, turn, offers, abort, emitEvent };
}

/** The main task (or another one) calls analyze_image and its card appears. */
async function openCard(taskId = "parent", details: Any = {}, type = "data_export") {
  const shown = cards.length;
  const approval = daemon
    .requestApproval(
      taskId,
      type,
      "Allow CoWork OS to send this picture to your model provider?",
      { tool: "analyze_image", params: { path: "test.png" }, ...details },
      { signal: abortParent.signal },
    )
    .catch((error: Error) => error);
  await vi.waitFor(() => expect(cards).toHaveLength(shown + 1));
  const card = cards[shown];
  return {
    approval,
    dismiss: () => card.reject(new Error("Structured input request dismissed by user")),
    answer: (optionLabel: string) =>
      card.resolve({
        requestId: "input",
        status: "submitted",
        answers: { approval_decision: { optionLabel } },
      }),
  };
}

const waiting = () =>
  vi.waitFor(() => expect(daemon.pictureConsentCards.isWaiting("child")).toBe(true));
const isPending = async (promise: Promise<unknown>) => {
  const later = new Promise((resolve) => setTimeout(() => resolve("pending"), 20));
  return (await Promise.race([promise, later])) === "pending";
};

describe("a sub-agent that needs a picture while the consent card is open", () => {
  it.each(["verifier", "implementer"])(
    "waits for Always allow and then looks: %s, started before the card",
    async (role) => {
      const child = await startChild(role);
      expect(child.offers()).not.toContain("analyze_image");
      const card = await openCard();
      const result = child.turn();
      await waiting();
      expect(child.offers()).toContain("analyze_image");
      expect(await isPending(result)).toBe(true);
      expect(provider).not.toHaveBeenCalled();
      card.answer("Always allow");
      await expect(card.approval).resolves.toBe(true);
      await expect(result).resolves.toMatchObject({ success: true, text: "A cat" });
      expect(daemon.pictureConsentCards.isWaiting("child")).toBe(false);
      // The person was asked once, by the main task.
      expect(cards).toHaveLength(1);
      expect(child.emitEvent).toHaveBeenCalledTimes(1);
    },
  );

  it("waits when it starts after the card, and when the card opens during its model call", async () => {
    const child = await startChild();
    // The model was offered no picture tool, and names it anyway.
    const offered = child.offers();
    const card = await openCard();
    const call = { id: "call-1", name: "analyze_image", input: { path: "test.png" } };
    const refusal = child.executor.waitForPictureConsent(call, offered);
    await waiting();
    const late = await startChild();
    expect(late.offers()).toContain("analyze_image");
    card.answer("Always allow");
    await expect(refusal).resolves.toBeUndefined();
    expect(offered).toContain("analyze_image");
    await expect(late.turn()).resolves.toMatchObject({ success: true });
  });

  it.each<[string, (card: Awaited<ReturnType<typeof openCard>>) => void]>([
    ["Allow once", (card) => card.answer("Allow once")],
    ["Deny", (card) => card.answer("Deny")],
    ["a dismissed card", (card) => card.dismiss()],
    ["a cancelled main task", () => abortParent.abort()],
  ])("goes on without the tool after %s", async (_name, end) => {
    const child = await startChild();
    const card = await openCard();
    const result = child.turn();
    await waiting();
    end(card);
    await expect(result).resolves.toEqual({
      refused: expect.stringContaining("say plainly what you could not check"),
    });
    expect(child.offers()).not.toContain("analyze_image");
    await expect(child.turn()).resolves.toEqual({ unavailable: true });
    await expect(
      child.registry.executeTool("analyze_image", { path: "test.png", prompt: "?" }),
    ).rejects.toThrow(/blocked by policy/);
    expect(rules).toHaveLength(0);
    expect(provider).not.toHaveBeenCalled();
  });

  it("keeps waiting while a second card is open, and stops at the first that saves consent", async () => {
    const child = await startChild();
    const first = await openCard();
    const second = await openCard();
    const third = await openCard();
    const result = child.turn();
    await waiting();
    first.answer("Allow once");
    await first.approval;
    expect(await isPending(result)).toBe(true);
    second.answer("Always allow");
    await expect(result).resolves.toMatchObject({ success: true });
    third.answer("Deny");
    await third.approval;
  });

  it("notices the answer on a card that opened after the wait began", async () => {
    const older = await openCard();
    const child = await startChild();
    const result = child.turn();
    await waiting();
    const newer = await openCard();
    newer.answer("Always allow");
    await expect(result).resolves.toMatchObject({ success: true });
    older.answer("Deny");
    await older.approval;
  });

  it("stops waiting when it is cancelled or asked to wrap up", async () => {
    const child = await startChild();
    const card = await openCard();
    const result = child.turn();
    await waiting();
    child.abort.abort();
    await expect(result).resolves.toHaveProperty("refused");
    expect(daemon.pictureConsentCards.isWaiting("child")).toBe(false);
    card.answer("Deny");
    await card.approval;
  });

  it("lets the main task's card be answered while the main task waits for the child", async () => {
    const child = await startChild();
    const card = await openCard();
    const parentWaits = child.turn();
    const both = Promise.all([card.approval, parentWaits]);
    await waiting();
    card.answer("Always allow");
    await expect(both).resolves.toMatchObject([true, { success: true }]);
  });
});

describe("with a card of an unrelated task in the same workspace", () => {
  it("does not wait for it", async () => {
    const unrelated = await openCard("unrelated");
    const child = await startChild();
    expect(child.offers()).not.toContain("analyze_image");
    await expect(child.turn()).resolves.toEqual({ unavailable: true });
    expect(child.emitEvent).not.toHaveBeenCalled();
    expect(daemon.pictureConsentCards.isWaiting("child")).toBe(false);
    // Its Always allow is saved for the workspace, so the next request offers the tool.
    unrelated.answer("Always allow");
    await unrelated.approval;
    await expect(child.turn()).resolves.toMatchObject({ success: true });
  });

  it.each(["Allow once", "Deny"])("stops waiting when its own card gets %s", async (label) => {
    const unrelated = await openCard("unrelated");
    const own = await openCard();
    const child = await startChild();
    const result = child.turn();
    await waiting();
    own.answer(label);
    await expect(result).resolves.toHaveProperty("refused");
    expect(child.offers()).not.toContain("analyze_image");
    unrelated.answer("Deny");
    await unrelated.approval;
  });

  it("goes on when the unrelated card gets Always allow, not when it gets Deny", async () => {
    const own = await openCard();
    const child = await startChild();
    const result = child.turn();
    await waiting();
    const denied = await openCard("unrelated");
    denied.answer("Deny");
    await denied.approval;
    expect(await isPending(result)).toBe(true);
    const allowed = await openCard("unrelated");
    allowed.answer("Always allow");
    await expect(result).resolves.toMatchObject({ success: true });
    own.answer("Deny");
    await own.approval;
  });
});

it("waits for the main task's card in a sub-agent of a sub-agent", async () => {
  await startChild("implementer");
  tasks.middle = { ...tasks.child, id: "middle" };
  const card = await openCard();
  const nested = await startChild("implementer", undefined, "middle");
  expect(tasks.child.parentTaskId).toBe("middle");
  const result = nested.turn();
  await waiting();
  card.answer("Always allow");
  await expect(result).resolves.toMatchObject({ success: true });
});

describe("no waiting", () => {
  it("when the task it belongs to cannot be read", async () => {
    tasks.orphan = { id: "orphan", parentTaskId: "gone" };
    tasks.loop = { id: "loop", parentTaskId: "loop" };
    expect(daemon.getRootTaskId("orphan")).toBeUndefined();
    expect(daemon.getRootTaskId("loop")).toBeUndefined();
    const card = await openCard();
    daemon.getRootTaskId = () => undefined;
    const child = await startChild();
    await expect(child.turn()).resolves.toEqual({ unavailable: true });
    card.answer("Deny");
    await card.approval;
  });

  it("without a card", async () => {
    const child = await startChild();
    await expect(child.turn()).resolves.toEqual({ unavailable: true });
  });

  it.each<[string, () => ReturnType<typeof openCard>]>([
    ["another workspace's card", () => openCard("stranger")],
    [
      "a card about something else",
      () => openCard("parent", { tool: "http_request", params: { url: "https://example.com" } }),
    ],
  ])("for %s", async (_name, open) => {
    const child = await startChild();
    const card = await open();
    await expect(child.turn()).resolves.toEqual({ unavailable: true });
    card.answer("Deny");
    await card.approval;
  });

  it("for a card whose Always allow covers one file, or that offers none", () => {
    const pictures = new PictureConsentCards();
    for (const suggestedActions of [[{ action: "allow_workspace" }], [{ action: "allow_once" }]])
      pictures.open("home", () => "parent", "data_export", {
        tool: "analyze_image",
        permissionPrompt: { suggestedActions },
      });
    expect(pictures.hasOpen("home", "parent")).toBe(false);
  });

  it("for work that calls no picture tool", async () => {
    const child = await startChild();
    const card = await openCard();
    await expect(child.turn("read_file", { path: "missing.txt" })).rejects.toThrow();
    expect(daemon.pictureConsentCards.isWaiting("child")).toBe(false);
    expect(child.emitEvent).not.toHaveBeenCalled();
    card.answer("Deny");
    await card.approval;
  });

  it("for a researcher, a shared chat or a refused tool", async () => {
    const card = await openCard();
    for (const [role, config] of [
      ["researcher", undefined],
      ["implementer", { gatewayContext: "group" }],
      ["verifier", { toolRestrictions: ["analyze_image"] }],
    ] as Array<[string, AgentConfig | undefined]>) {
      const child = await startChild(role, config);
      await expect(child.turn(), role).resolves.toEqual({ unavailable: true });
    }
    card.answer("Deny");
    await card.approval;
  });

  it("for a file that a rule refuses", async () => {
    rules.push({
      workspaceId: "home",
      source: "workspace_db",
      effect: "deny",
      scope: { kind: "path", path: path.join(root, "home/test.png") },
    });
    const child = await startChild();
    fs.writeFileSync(path.join(root, "home/b.png"), "png");
    const card = await openCard("parent", { params: { path: "b.png" } });
    await expect(child.turn()).resolves.toHaveProperty("refused");
    expect(child.emitEvent).not.toHaveBeenCalled();
    card.answer("Always allow");
    await card.approval;
    await expect(child.turn()).rejects.toThrow(/blocked by policy/);
    expect(provider).not.toHaveBeenCalled();
  });

  it("for a main task without a person to ask", async () => {
    tasks.scheduled = { ...tasks.parent, id: "scheduled", source: "cron" };
    const card = await openCard();
    const registry = new ToolRegistry(
      daemon.getEffectiveWorkspaceForTask("scheduled"),
      daemon,
      "scheduled",
    );
    await registry.refreshUnreachableTools();
    expect(registry.isPictureToolHeld("analyze_image")).toBe(false);
    expect(registry.getTools().map((tool) => tool.name)).not.toContain("analyze_image");
    card.answer("Deny");
    await card.approval;
  });
});

describe("a step's time limit", () => {
  it("does not count the wait", async () => {
    vi.useFakeTimers();
    let waited = 0;
    const elapsed = vi.fn();
    startTimerWithoutWaits(elapsed, 60_000, () => waited);
    await vi.advanceTimersByTimeAsync(50_000);
    for (let minute = 0; minute < 30; minute += 1) {
      waited += 60_000;
      await vi.advanceTimersByTimeAsync(60_000);
    }
    expect(elapsed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(elapsed).toHaveBeenCalledOnce();
  });

  it("is unchanged without one, and can be stopped", async () => {
    vi.useFakeTimers();
    const elapsed = vi.fn();
    const stopped = vi.fn();
    startTimerWithoutWaits(elapsed, 60_000, () => 0);
    startTimerWithoutWaits(stopped, 60_000, () => 0)();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(elapsed).toHaveBeenCalledOnce();
    expect(stopped).not.toHaveBeenCalled();
  });
});
