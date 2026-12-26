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
import { PictureConsentRefusedError } from "../sub-agent-picture-question";
import { OrchestrationGraphEngine } from "../orchestration/OrchestrationGraphEngine";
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
let cards: Array<{
  resolve: (value: Any) => void;
  reject: (error: Error) => void;
  taskId: string;
  request: Any;
}>;
let abortParent: AbortController;
let childId: string;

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
  childId = "child";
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
      create: (task: Any) =>
        (tasks[childId] = { id: childId, createdAt: Date.now(), ...task, status: "executing" }),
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
    requestUserInput: (taskId: string, request: Any) =>
      new Promise((resolve, reject) => cards.push({ resolve, reject, taskId, request })),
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
  id = "child",
) {
  childId = id;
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
    daemon.getEffectiveWorkspaceForTask(id),
    daemon,
    id,
    child.agentConfig.gatewayContext,
    child.agentConfig.toolRestrictions,
  );
  await registry.refreshUnreachableTools();
  const abort = new AbortController();
  const emitEvent = vi.fn();
  const executor = Object.assign(Object.create(TaskExecutor.prototype), {
    task: tasks[id],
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
    try {
      return (await registry.executeToolWithRuntime(name, input, { signal: abort.signal })).result;
    } catch (error) {
      // What the executor tells the model when the call's own card brought no consent.
      if (error instanceof PictureConsentRefusedError) return { refused: error.message };
      throw error;
    }
  };
  const offers = () => new Set(registry.getTools().map((tool) => tool.name));
  return { registry, executor, turn, offers, abort, emitEvent };
}

/** Waits for the card with this number and answers it. */
async function nextCard(count: number) {
  await vi.waitFor(() => expect(cards).toHaveLength(count));
  return { ...cards[count - 1], ...answers(cards[count - 1]) };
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
  return { approval, ...answers(cards[shown]) };
}

function answers(card: (typeof cards)[number]) {
  return {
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
    ["Deny", (card) => card.answer("Deny")],
    ["a dismissed card", (card) => card.dismiss()],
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
    ).rejects.toThrow(/no saved permission/);
    expect(rules).toHaveLength(0);
    expect(cards).toHaveLength(1);
    expect(provider).not.toHaveBeenCalled();
  });

  it.each<[string, (card: Awaited<ReturnType<typeof openCard>>) => void]>([
    ["Allow once", (card) => card.answer("Allow once")],
    ["a cancelled call of the main task", () => abortParent.abort()],
  ])("asks for its own picture after %s, which says nothing about it", async (_name, end) => {
    const child = await startChild();
    const card = await openCard();
    const result = child.turn();
    await waiting();
    end(card);
    const own = await nextCard(2);
    expect(own.taskId).toBe("child");
    expect(provider).not.toHaveBeenCalled();
    own.answer("Deny");
    await expect(result).resolves.toHaveProperty("refused");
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
    expect(cards).toHaveLength(3);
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
  it("does not wait for it, and asks by itself", async () => {
    const unrelated = await openCard("unrelated");
    const child = await startChild();
    const result = child.turn();
    const own = await nextCard(2);
    expect(own.taskId).toBe("child");
    expect(child.emitEvent).not.toHaveBeenCalled();
    expect(daemon.pictureConsentCards.isWaiting("child")).toBe(false);
    own.answer("Deny");
    await expect(result).resolves.toHaveProperty("refused");
    // Its Always allow is saved for the workspace, so the next request offers the tool.
    unrelated.answer("Always allow");
    await unrelated.approval;
    await expect(child.turn()).resolves.toMatchObject({ success: true });
  });

  it("stops waiting when its main task's card gets Deny", async () => {
    const unrelated = await openCard("unrelated");
    const own = await openCard();
    const child = await startChild();
    const result = child.turn();
    await waiting();
    own.answer("Deny");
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

  it.each<[string, () => ReturnType<typeof openCard>]>([
    ["another workspace's card", () => openCard("stranger")],
    [
      "a card about something else",
      () => openCard("parent", { tool: "http_request", params: { url: "https://example.com" } }),
    ],
  ])("for %s", async (_name, open) => {
    const child = await startChild();
    const card = await open();
    const result = child.turn();
    const own = await nextCard(2);
    expect(daemon.pictureConsentCards.isWaiting("child")).toBe(false);
    own.answer("Deny");
    await expect(result).resolves.toHaveProperty("refused");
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
    // Recorded as a refused look, with no word about waiting for an answer.
    expect(child.emitEvent.mock.calls).toEqual([
      ["tool_blocked", expect.objectContaining({ reason: "picture_look_refused" })],
    ]);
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

describe("a sub-agent that needs a picture while no card is open", () => {
  const image = (file: string) => ({ path: file, prompt: "?" });
  beforeEach(() => {
    for (const file of ["b.png", "c.png"]) fs.writeFileSync(path.join(root, "home", file), "png");
  });

  it.each(["verifier", "implementer"])("asks on its main task's card: %s", async (role) => {
    const child = await startChild(role);
    expect(child.offers()).toContain("analyze_image");
    expect(child.offers()).toContain("read_pdf_visual");
    const result = child.turn();
    const card = await nextCard(1);
    // The request stays the sub-agent's own, for the file it named.
    expect(card.taskId).toBe("child");
    const [question] = card.request.questions;
    expect(question.question).toMatch(
      /^Allow a sub-agent to send this picture to your model provider\?/,
    );
    expect(question.options.map((option: Any) => option.label)).toEqual([
      "Deny",
      "Always allow",
      "Allow once",
    ]);
    const approval = daemon.approvalRepo.resolvePending;
    expect(provider).not.toHaveBeenCalled();
    card.answer("Allow once");
    await expect(result).resolves.toMatchObject({ success: true, text: "A cat" });
    expect(approval.mock.calls[0][2]).toMatchObject({
      taskId: "child",
      details: { tool: "analyze_image", params: { path: "test.png" } },
    });
    expect(rules).toHaveLength(0);
  });

  it("works under Full access, where nothing else asks", async () => {
    tasks.parent.agentConfig = { accessProfileId: "full_access" };
    const child = await startChild("implementer");
    const result = child.turn();
    (await nextCard(1)).answer("Allow once");
    await expect(result).resolves.toMatchObject({ success: true });
  });

  it("does not use Allow once for another file, the same file again, a sibling or the main task", async () => {
    const child = await startChild();
    const first = child.turn();
    (await nextCard(1)).answer("Allow once");
    await first;
    const sibling = await startChild("verifier", undefined, "parent", "sibling");
    const asked: Array<[() => Promise<Any>, string]> = [
      [() => child.turn("analyze_image", image("b.png")), "child"],
      [() => child.turn(), "child"],
      [() => sibling.turn(), "sibling"],
    ];
    for (const [index, [turn, taskId]] of asked.entries()) {
      const result = turn();
      const card = await nextCard(index + 2);
      expect(card.taskId).toBe(taskId);
      expect(await isPending(result)).toBe(true);
      card.answer("Allow once");
      await expect(result).resolves.toMatchObject({ success: true });
    }
    const main = await openCard();
    main.answer("Deny");
    await expect(main.approval).resolves.toBe(false);
  });

  it("asks once for three frames of one turn when the answer is Always allow", async () => {
    const child = await startChild();
    const files = ["test.png", "b.png", "c.png"];
    const results = Promise.all(files.map((file) => child.turn("analyze_image", image(file))));
    const card = await nextCard(1);
    expect(await isPending(results)).toBe(true);
    expect(cards).toHaveLength(1);
    card.answer("Always allow");
    await expect(results).resolves.toMatchObject(files.map(() => ({ success: true })));
    expect(cards).toHaveLength(1);
    expect(rules).toHaveLength(2);
    expect(child.registry.pictureConsentWaitMs()).toBeLessThan(5_000);
  });

  it("shows the three frames one after another for Allow once", async () => {
    const child = await startChild();
    const results = Promise.all(
      ["test.png", "b.png", "c.png"].map((file) => child.turn("analyze_image", image(file))),
    );
    for (const count of [1, 2, 3]) {
      const card = await nextCard(count);
      // The next card opens on the answer, while the allowed frame may still be read from disk.
      await vi.waitFor(() => expect(provider).toHaveBeenCalledTimes(count - 1));
      expect(await isPending(results)).toBe(true);
      expect(cards).toHaveLength(count);
      expect(provider).toHaveBeenCalledTimes(count - 1);
      card.answer("Allow once");
    }
    await expect(results).resolves.toHaveLength(3);
  });

  it.each<[string, (card: Any) => void]>([
    ["Deny", (card) => card.answer("Deny")],
    ["a dismissed card", (card) => card.dismiss()],
  ])("asks nothing more after %s, also for the sub-agents beside it", async (_name, end) => {
    const child = await startChild();
    const sibling = await startChild("verifier", undefined, "parent", "sibling");
    const results = [
      child.turn(),
      child.turn("analyze_image", image("b.png")),
      sibling.turn("analyze_image", image("c.png")),
    ];
    end(await nextCard(1));
    for (const result of results)
      await expect(result).resolves.toEqual({ refused: expect.stringContaining("say plainly") });
    await expect(child.turn()).resolves.toEqual({ unavailable: true });
    expect(child.offers()).not.toContain("analyze_image");
    await expect(sibling.turn()).resolves.toHaveProperty("unavailable");
    expect(cards).toHaveLength(1);
    expect(provider).not.toHaveBeenCalled();
    // One started later, for new work, may ask again.
    await new Promise((resolve) => setTimeout(resolve, 5));
    const later = await startChild("verifier", undefined, "parent", "later");
    const result = later.turn();
    (await nextCard(2)).answer("Allow once");
    await expect(result).resolves.toMatchObject({ success: true });
  });

  it("asks one question at a time for two sub-agents, and again when the first is stopped", async () => {
    const child = await startChild();
    const sibling = await startChild("implementer", undefined, "parent", "sibling");
    const stopped = child.turn().catch((error: Error) => error.message);
    await nextCard(1);
    const result = sibling.turn("analyze_image", image("b.png"));
    await vi.waitFor(() => expect(daemon.pictureConsentCards.isWaiting("sibling")).toBe(true));
    expect(cards).toHaveLength(1);
    child.abort.abort();
    await expect(stopped).resolves.toMatch(/cancelled/);
    // Its card is taken away, and nobody said no.
    expect(daemon.dismissPendingAssistantApproval).toHaveBeenCalledWith(
      "child",
      expect.anything(),
      "tool_execution_cancelled",
    );
    const card = await nextCard(2);
    expect(card.taskId).toBe("sibling");
    card.answer("Always allow");
    await expect(result).resolves.toMatchObject({ success: true });
  });

  it("asks for a sub-agent of a sub-agent", async () => {
    await startChild("implementer", undefined, "parent", "middle");
    const nested = await startChild("verifier", undefined, "middle");
    const result = nested.turn();
    (await nextCard(1)).answer("Allow once");
    await expect(result).resolves.toMatchObject({ success: true });
  });

  it("refuses an answer when a deny rule arrived meanwhile", async () => {
    const child = await startChild();
    const result = child.turn().catch((error: Error) => error.message);
    const card = await nextCard(1);
    rules.push({
      workspaceId: "home",
      source: "workspace_db",
      effect: "deny",
      scope: { kind: "tool", toolName: "analyze_image" },
    });
    card.answer("Allow once");
    await expect(result).resolves.toMatch(/rules changed while .* open/);
    expect(provider).not.toHaveBeenCalled();
  });

  it.each(["Allow once", "Always allow"])(
    "asks again after %s for a file that changed while the card was open",
    async (label) => {
      const child = await startChild();
      const result = child.turn().catch((error: Error) => error);
      const card = await nextCard(1);
      daemon.approvalRepo.approvedRevisionCurrent.mockResolvedValueOnce(false);
      card.answer(label);
      const error = await result;
      // The person agreed, so this is no refusal: the call may be made again.
      expect(error).not.toBeInstanceOf(PictureConsentRefusedError);
      expect(error.message).toMatch(/file or .* changed while .* make this call again/i);
      expect(rules).toHaveLength(0);
      expect(provider).not.toHaveBeenCalled();
      expect(child.offers()).toContain("analyze_image");
      const again = child.turn();
      (await nextCard(2)).answer(label);
      await expect(again).resolves.toMatchObject({ success: true });
    },
  );

  it.each<[string, () => Any]>([
    ["missing", () => "frame-9.png"],
    ["not a file", () => "."],
    ["outside its access", () => path.join(root, "other/test.png")],
    ["not given", () => undefined],
  ])(
    "names a path that is %s without asking, and still looks at the next one",
    async (_n, file) => {
      const child = await startChild();
      const error = await child.turn("analyze_image", image(file())).catch((e: Error) => e);
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(PictureConsentRefusedError);
      expect(error.message).toMatch(/path/);
      expect(cards).toHaveLength(0);
      expect(child.offers()).toContain("analyze_image");
      const next = child.turn();
      (await nextCard(1)).answer("Allow once");
      await expect(next).resolves.toMatchObject({ success: true });
    },
  );

  it("is not offered the tool when approvals are queued and the policy never asks", async () => {
    vi.stubEnv("COWORK_APPROVAL_PROMPTS", "on");
    tasks.parent.agentConfig = { accessProfileId: "full_access" };
    const child = await startChild("implementer");
    expect(child.offers()).not.toContain("analyze_image");
    await expect(child.turn()).resolves.toEqual({ unavailable: true });
  });

  it("runs again after its card is dismissed, but leaves a team lane's state alone", async () => {
    const child = await startChild();
    const result = child.turn();
    (await nextCard(1)).dismiss();
    await result;
    expect(daemon.updateTask).toHaveBeenCalledWith(
      "child",
      expect.objectContaining({ status: "executing" }),
    );
    daemon.updateTask.mockClear();
    tasks.lane = {
      ...tasks.parent,
      id: "lane",
      parentTaskId: "parent",
      agentConfig: { ...tasks.parent.agentConfig, teamWorkItemLane: true },
    };
    const lane = await openCard("lane");
    lane.dismiss();
    await lane.approval;
    expect(daemon.updateTask).not.toHaveBeenCalled();
  });

  it("does not ask what a sub-agent may not do anyway", async () => {
    const deny = (scope: Any) =>
      rules.splice(0, rules.length, {
        workspaceId: "home",
        source: "workspace_db",
        effect: "deny",
        scope,
      });
    for (const [role, config] of [
      ["researcher", undefined],
      ["verifier", { toolRestrictions: ["analyze_image"] }],
    ] as Array<[string, AgentConfig | undefined]>) {
      const child = await startChild(role, config);
      await expect(child.turn(), role).resolves.toEqual({ unavailable: true });
    }
    deny({ kind: "tool", toolName: "analyze_image" });
    const denied = await startChild();
    await expect(denied.turn()).resolves.toEqual({ unavailable: true });
    deny({ kind: "path", path: path.join(root, "home/test.png") });
    const file = await startChild();
    await expect(file.turn()).resolves.toHaveProperty("refused");
    rules.length = 0;
    const outside = await startChild();
    await expect(
      outside.turn("analyze_image", image(path.join(root, "other/test.png"))),
    ).rejects.toThrow(/path/);
    tasks.parent.agentConfig = { ...tasks.parent.agentConfig, toolRestrictions: ["analyze_image"] };
    const restricted = await startChild("implementer");
    await expect(restricted.turn()).resolves.toEqual({ unavailable: true });
    expect(cards).toHaveLength(0);
    expect(provider).not.toHaveBeenCalled();
  });

  it.each<[string, Any, Any?]>([
    ["scheduled", { source: "cron" }],
    ["started on the command line", { agentConfig: { cli: { owner: "cowork-run" } } }],
    ["a shared chat", { agentConfig: { gatewayContext: "group" } }],
    ["a private channel chat", { agentConfig: { gatewayContext: "private" } }],
    ["without human input", { agentConfig: { humanInputPolicy: "none" } }],
    ["not allowed to ask", { agentConfig: { allowUserInput: false } }],
    ["Autonomous", { agentConfig: { autonomousMode: true } }],
    ["a live session", { agentConfig: { liveSession: true } }],
    ["asked by an Autonomous helper", {}, { autonomousMode: true, allowUserInput: false }],
  ])("asks nobody when the main task is %s", async (_name, change, childConfig) => {
    tasks.parent = {
      ...tasks.parent,
      ...change,
      agentConfig: { ...tasks.parent.agentConfig, ...change.agentConfig },
    };
    const child = await startChild("implementer", childConfig);
    expect(child.offers()).not.toContain("analyze_image");
    await expect(child.turn()).resolves.toEqual({ unavailable: true });
    await expect(child.registry.executeTool("analyze_image", image("test.png"))).rejects.toThrow(
      /blocked by policy/,
    );
    expect(cards).toHaveLength(0);
  });

  it("asks nobody on a headless runtime", async () => {
    vi.stubEnv("COWORK_HEADLESS", "1");
    const child = await startChild();
    expect(child.offers()).not.toContain("analyze_image");
    await expect(child.turn()).resolves.toEqual({ unavailable: true });
  });

  it("still refuses every other question of a sub-agent", async () => {
    await startChild("implementer");
    for (const [type, details] of [
      ["external_file_access", { tool: "analyze_image", path: path.join(root, "other/test.png") }],
      ["data_export", { tool: "read_terminal", params: {} }],
      ["network_access", { tool: "web_fetch", params: { url: "https://example.com" } }],
    ] as Array<[string, Any]>)
      await expect(daemon.requestApproval("child", type, "?", details), type).resolves.toBe(false);
    expect(cards).toHaveLength(0);
  });
});

describe("a main task that waits for the sub-agent", () => {
  const MINUTE = 60_000;
  let status: string;
  let parent: Any;
  beforeEach(() => {
    status = "running";
    const node = () => ({
      id: "node",
      runId: "run",
      taskId: "child",
      publicHandle: "child",
      status,
    });
    const run = { id: "run", status: "completed", maxParallel: 1 };
    Object.assign(daemon, {
      orchestrationGraphEngine: Object.assign(Object.create(OrchestrationGraphEngine.prototype), {
        repo: {
          findNodeByHandle: async () => node(),
          listSnapshotsByRootTaskId: async () => [],
          findSnapshotByRunId: async () => ({ run, nodes: [node()] }),
        },
      }),
      createOrchestrationGraphRun: async () => ({ run, nodes: [node()] }),
      queueManager: { isQueued: () => false },
      pendingRetries: new Map(),
      getChildTasks: async () => [],
      eventRepo: { findByTaskId: async () => [], findRecentByTaskId: async () => [] },
    });
    parent = new ToolRegistry(daemon.getEffectiveWorkspaceForTask("parent"), daemon, "parent");
  });
  const waits: Array<[string, () => Promise<Any>]> = [
    [
      "an agent without a delegated node",
      () => {
        daemon.findDelegatedNode = undefined;
        return parent.executeTool("wait_for_agent", { task_id: "child", timeout_seconds: 10 });
      },
    ],
    [
      "wait_for_agent",
      () => parent.executeTool("wait_for_agent", { task_id: "child", timeout_seconds: 10 }),
    ],
    [
      "orchestrate_agents",
      () =>
        parent.executeTool("orchestrate_agents", {
          tasks: [{ prompt: "Look at the frame", title: "Look" }],
          timeout_seconds: 10,
        }),
    ],
  ];
  /** The first call loads modules, which fake timers do not wait for. */
  const parentWaits = () =>
    vi.waitFor(() => expect(daemon.pictureConsentCards.isWaiting("parent")).toBe(true));
  const finish = (to: string) => {
    status = to;
    tasks.child.status = to;
  };

  it.each(waits)("does not count the open question: %s", async (_name, wait) => {
    const child = await startChild();
    const look = child.turn();
    const card = await nextCard(1);
    vi.useFakeTimers();
    let ended: Any;
    const result = wait().then((value) => (ended = value));
    await parentWaits();
    await vi.advanceTimersByTimeAsync(6 * MINUTE);
    expect(ended).toBeUndefined();
    // Its own limits stand still too: the step's timers, the tool's, the queue's, the watchdog.
    expect(parent.pictureConsentWaitMs()).toBeGreaterThan(5.9 * MINUTE);
    expect(daemon.pictureConsentCards.isWaiting("parent")).toBe(true);
    expect(daemon.getWatchdogTaskRuntime("parent").waitingForUser).toBe(true);
    card.answer("Allow once");
    await vi.advanceTimersByTimeAsync(3_000);
    await expect(look).resolves.toMatchObject({ success: true });
    expect(ended).toBeUndefined();
    expect(daemon.pictureConsentCards.isWaiting("parent")).toBe(false);
    finish("completed");
    await vi.advanceTimersByTimeAsync(1_500);
    await result;
    expect(JSON.stringify(ended)).not.toMatch(/"(timeout|running)"/);
    expect(parent.pictureConsentWaitMs()).toBeLessThan(6.1 * MINUTE);
  });

  it.each(waits)("still ends in time when the sub-agent works on: %s", async (_name, wait) => {
    const child = await startChild();
    const look = child.turn();
    const card = await nextCard(1);
    vi.useFakeTimers();
    let ended: Any;
    void wait().then((value) => (ended = value));
    await parentWaits();
    await vi.advanceTimersByTimeAsync(MINUTE);
    card.answer("Allow once");
    await vi.advanceTimersByTimeAsync(5_000);
    await look;
    expect(ended).toBeUndefined();
    await vi.advanceTimersByTimeAsync(8_000);
    expect(ended).toBeDefined();
    expect(JSON.stringify(ended)).toMatch(/"(timeout|running)"/);
  });

  // The real daemon and graph engine: the open question must not stretch a look at the sub-agent.
  it("lets a message and another sub-agent's result reach a waiting plan step", async () => {
    let sibling = "running";
    const nodes = () => [
      { id: "node", runId: "run", taskId: "child", publicHandle: "child", status },
      {
        id: "node-2",
        runId: "run",
        taskId: "sibling",
        publicHandle: "sibling",
        status: sibling,
        title: "Count frames",
        summary: "There are 96 frames.",
      },
    ];
    const run = {
      id: "run",
      kind: "delegation",
      status: "completed",
      maxParallel: 1,
      metadata: { createdBy: "spawn_agent" },
    };
    daemon.orchestrationGraphEngine.repo = {
      findNodeByHandle: async (_root: string, handle: string) =>
        nodes().find((node) => node.publicHandle === handle),
      findSnapshotByRunId: async () => ({ run, nodes: nodes() }),
    };
    daemon.getOrchestrationGraphSnapshot = async () => ({ run, nodes: nodes() });

    const child = await startChild();
    const look = child.turn();
    const card = await nextCard(1);
    vi.useFakeTimers();
    let news = false;
    const delivered: string[] = [];
    const wait = (limitMs: number) => {
      const state: { end?: Any } = {};
      news = false;
      void parent
        .waitForStepAgents(["child", "sibling"], {
          signal: new AbortController().signal,
          limitMs,
          hasNews: () => news,
          deliver: (notice: Any) => {
            delivered.push(notice.message);
            news = true;
          },
        })
        .then((end: Any) => (state.end = end));
      return state;
    };

    // Six minutes with the card open, against a limit of one.
    const first = wait(MINUTE);
    await vi.advanceTimersByTimeAsync(6 * MINUTE);
    expect(first.end).toBeUndefined();
    news = true;
    await vi.advanceTimersByTimeAsync(2_500);
    expect(first.end?.reason).toBe("news");
    expect(first.end.countedMs).toBeLessThan(5_000);

    const second = wait(MINUTE);
    await vi.advanceTimersByTimeAsync(3_000);
    sibling = "completed";
    await vi.advanceTimersByTimeAsync(9_000);
    expect(second.end?.reason).toBe("news");
    expect(delivered).toEqual([expect.stringContaining("There are 96 frames.")]);

    card.answer("Allow once");
    await vi.advanceTimersByTimeAsync(3_000);
    await look;
  });

  it("does not count it for spawn_agent with wait, which waits five minutes", async () => {
    const child = await startChild();
    void child.turn();
    const card = await nextCard(1);
    vi.useFakeTimers();
    let ended: Any;
    const input = {
      prompt: "Look at the frame",
      title: "Look",
      worker_role: "verifier",
      wait: true,
    };
    const result = parent.executeTool("spawn_agent", input).then((value: Any) => (ended = value));
    await parentWaits();
    await vi.advanceTimersByTimeAsync(20 * MINUTE);
    expect(ended).toBeUndefined();
    expect(parent.pictureConsentWaitMs()).toBeGreaterThan(19 * MINUTE);
    card.answer("Deny");
    await vi.advanceTimersByTimeAsync(5_000);
    finish("completed");
    await vi.advanceTimersByTimeAsync(1_500);
    await result;
    expect(ended).toMatchObject({ success: true });
  });

  const look = { prompt: "Look at the frame", title: "Look", worker_role: "verifier" };
  const queued = { id: "later", runId: "run", title: "Later", status: "pending" };
  const stopped = { success: false, status: "cancelled" };
  const stoppedCalls: Array<[string, string, Any, Any, Any[]?]> = [
    ["wait_for_agent", "wait_for_agent", { task_id: "child" }, stopped],
    ["spawn_agent with wait", "spawn_agent", { ...look, wait: true }, stopped],
    [
      "orchestrate_agents",
      "orchestrate_agents",
      { tasks: [look] },
      { ...stopped, failed: 0, results: [{ task_id: "child", status: "running" }] },
    ],
    [
      "orchestrate_agents with a task that has not started",
      "orchestrate_agents",
      { tasks: [look] },
      { ...stopped, failed: 0, queued: 1, results: [{ task_id: "later", status: "queued" }] },
      [queued],
    ],
  ];
  it.each([
    ...stoppedCalls,
    ["wait_for_agent without a delegated node", "wait_for_agent", { task_id: "child" }, stopped],
  ] as typeof stoppedCalls)(
    "ends at once on Wrap up, and leaves the sub-agent and its card: %s",
    async (name, tool, input, expected, nodes) => {
      if (name.endsWith("without a delegated node")) daemon.findDelegatedNode = undefined;
      if (nodes) {
        const snapshot = { run: { id: "run", status: "running", maxParallel: 1 }, nodes };
        daemon.createOrchestrationGraphRun = async () => snapshot;
        daemon.getOrchestrationGraphSnapshot = async () => snapshot;
      }
      const child = await startChild();
      const turn = child.turn();
      const card = await nextCard(1);
      vi.useFakeTimers();
      const wrapUp = new AbortController();
      let ended: Any;
      void parent
        .executeToolWithRuntime(tool, input, { signal: wrapUp.signal })
        .then(({ result }: Any) => (ended = result));
      await parentWaits();
      await vi.advanceTimersByTimeAsync(6 * MINUTE + 300);
      expect(ended).toBeUndefined();
      wrapUp.abort();
      await vi.advanceTimersByTimeAsync(0);
      expect(ended).toMatchObject(expected);
      expect(daemon.logEvent).not.toHaveBeenCalledWith("parent", "agent_failed", expect.anything());
      expect(daemon.pictureConsentCards.isWaiting("parent")).toBe(false);
      card.answer("Allow once");
      await vi.advanceTimersByTimeAsync(1_000);
      await expect(turn).resolves.toMatchObject({ success: true });
    },
  );

  it("still reports a sub-agent that had finished when Wrap up came", async () => {
    await startChild();
    finish("completed");
    const { result } = await parent.executeToolWithRuntime(
      "orchestrate_agents",
      { tasks: [look] },
      { signal: AbortSignal.abort() },
    );
    expect(result).toMatchObject({ success: true, completed: 1, failed: 0 });
  });

  it("ends when the main task and with it the sub-agent is cancelled", async () => {
    const child = await startChild();
    const look = child.turn().catch(() => undefined);
    await nextCard(1);
    vi.useFakeTimers();
    let ended: Any;
    void parent.waitForAgentInternal("child", 300).then((value: Any) => (ended = value));
    await vi.advanceTimersByTimeAsync(MINUTE);
    child.abort.abort();
    finish("cancelled");
    await vi.advanceTimersByTimeAsync(1_000);
    await look;
    expect(ended).toMatchObject({ success: false, status: "cancelled" });
    expect(daemon.pictureConsentCards.isWaiting("parent")).toBe(false);
  });

  it("counts its time as usual while it does not wait, or waits for another agent", async () => {
    tasks.other = { ...tasks.parent, id: "other", parentTaskId: "parent" };
    const child = await startChild();
    void child.turn();
    await nextCard(1);
    vi.useFakeTimers();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(parent.pictureConsentWaitMs()).toBe(0);
    expect(daemon.pictureConsentCards.isWaiting("parent")).toBe(false);
    daemon.findDelegatedNode = undefined;
    let ended: Any;
    void parent.waitForAgentInternal("other", 10).then((value: Any) => (ended = value));
    await vi.advanceTimersByTimeAsync(11_000);
    expect(ended).toMatchObject({ status: "timeout" });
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
