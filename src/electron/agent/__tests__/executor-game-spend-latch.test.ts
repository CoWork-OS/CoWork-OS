import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { getPath: () => "/tmp/cowork-fixture", isPackaged: false },
  BrowserWindow: { getAllWindows: () => [] },
}));

vi.mock("../tools/mention-tools", () => ({
  MentionTools: class MockMentionTools {
    static getToolDefinitions() {
      return [];
    }
  },
}));

import { AgentDaemon } from "../daemon";
import { TaskExecutor } from "../executor";
import { ToolRegistry } from "../tools/registry";
import { daemonWith } from "./untrusted-source-test-kit";

// The game spend gate (paid generation in a game context) must hold for the whole task:
// across a registry rebuild (a workspace or permission update), into sub-agent tasks, and
// its receipts must reach the user when the task fails or is cancelled.

const dirs: string[] = [];

function tempWorkspace(): Any {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "game-latch-")));
  dirs.push(dir);
  return {
    id: "ws-game",
    name: "Workspace",
    path: dir,
    permissions: { read: true, write: true, delete: false, network: true, shell: false },
    createdAt: Date.now(),
  };
}

const ACTIVE_GAME = {
  active: true,
  tier: "full",
  surface: "web",
  briefPresent: false,
  reasons: ["text:strong"],
};

function makeExecutor(workspace: Any, agentConfig: Record<string, unknown> = {}): Any {
  const executor = Object.create(TaskExecutor.prototype) as Any;
  executor.task = { id: "task-game", title: "Fix the chart", prompt: "Fix the chart", agentConfig };
  executor.workspace = workspace;
  executor.daemon = { logEvent: vi.fn() };
  executor.getEffectiveWorkspacePathAliasPolicy = () => undefined;
  executor.getEffectiveConnectorsOff = () => [];
  executor.emitEvent = vi.fn();
  return executor;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("game spend latch across a registry rebuild", () => {
  it("keeps a latched gate and unreported receipts when the registry is rebuilt", () => {
    const workspace = tempWorkspace();
    const executor = makeExecutor(workspace);
    const first: ToolRegistry = executor.buildToolRegistry(workspace);
    expect(first.isGameSpendGuardActive()).toBe(false);
    first.latchGameSpendGuard("text:strong");
    (first as Any).paidReceipts.record("generate_image", "image", "ran");
    executor.toolRegistry = first;

    const rebuilt: ToolRegistry = executor.buildToolRegistry(workspace);
    expect(rebuilt).not.toBe(first);
    expect(rebuilt.isGameSpendGuardActive()).toBe(true);
    expect(rebuilt.takePaidGenerationFooter()).toContain(
      "- generate_image (image): ran after your approval.",
    );
  });

  it("keeps the crew seat and the swarm membership when the registry is rebuilt", () => {
    const workspace = tempWorkspace();
    const executor = makeExecutor(workspace);
    const first: ToolRegistry = executor.buildToolRegistry(workspace);
    (first as Any).studioSeat = "film";
    first.setSwarmToolsAvailable(true);
    executor.toolRegistry = first;

    const rebuilt: ToolRegistry = executor.buildToolRegistry(workspace);
    expect(rebuilt.hasFilmSeat()).toBe(true);
    const names = rebuilt.getTools().map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(["studio_wait", "gemini_create_media"]));
    expect((rebuilt as Any).swarmToolsAvailable).toBe(true);
  });

  it("re-latches a rebuilt registry from the task's game activation", () => {
    const workspace = tempWorkspace();
    const executor = makeExecutor(workspace);
    executor.gameActivationState = ACTIVE_GAME;
    const registry: ToolRegistry = executor.buildToolRegistry(workspace);
    expect(registry.isGameSpendGuardActive()).toBe(true);
  });

  it("leaves a non-game task's registry off", () => {
    const workspace = tempWorkspace();
    const executor = makeExecutor(workspace);
    executor.toolRegistry = executor.buildToolRegistry(workspace);
    const rebuilt: ToolRegistry = executor.buildToolRegistry(workspace);
    expect(rebuilt.isGameSpendGuardActive()).toBe(false);
    expect(executor.isGameSpendLatched()).toBe(false);
  });

  it("starts a child task's registry latched when its parent was", () => {
    const workspace = tempWorkspace();
    const executor = makeExecutor(workspace, { gameSpendLatched: true });
    const registry: ToolRegistry = executor.buildToolRegistry(workspace);
    expect(registry.isGameSpendGuardActive()).toBe(true);
    expect(executor.isGameSpendLatched()).toBe(true);
  });
});

describe("game spend latch in child tasks", () => {
  it("latches a sub-agent of a parent whose live run turned game activation on", async () => {
    const { daemon, spawn } = daemonWith([{ id: "parent", title: "Build a platformer" }]);
    daemon.activeTasks.get("parent").executor.gameActivationState = ACTIVE_GAME;

    const child = await spawn("parent");
    expect(child.agentConfig?.gameSpendLatched).toBe(true);
  });

  it("latches a sub-agent from the parent's stored record when its run is gone", async () => {
    const { daemon, spawn } = daemonWith([
      { id: "parent", title: "Build", agentConfig: { gameSpendLatched: true } } as Any,
    ]);
    daemon.activeTasks.delete("parent");

    const child = await spawn("parent");
    expect(child.agentConfig?.gameSpendLatched).toBe(true);
  });

  it("does not let the caller clear an inherited latch, and passes it to grandchildren", async () => {
    const { daemon, spawn, run } = daemonWith([
      { id: "parent", title: "Build", agentConfig: { gameSpendLatched: true } } as Any,
    ]);
    daemon.activeTasks.delete("parent");

    const child = await spawn("parent", { gameSpendLatched: false } as Any);
    expect(child.agentConfig?.gameSpendLatched).toBe(true);
    run(child.id);
    const grandchild = await spawn(child.id);
    expect(grandchild.agentConfig?.gameSpendLatched).toBe(true);
  });

  it("leaves a sub-agent of a non-game parent unlatched", async () => {
    const { spawn } = daemonWith([{ id: "parent", title: "Fix the chart" }]);
    const child = await spawn("parent");
    expect(child.agentConfig?.gameSpendLatched).toBeUndefined();
  });
});

describe("paid generation receipts on failure and cancellation", () => {
  const FOOTER =
    "Paid generation in this task (recorded by CoWork OS):\n- generate_image (image): ran.";

  function stopExecutor(): Any {
    const executor = makeExecutor(tempWorkspace());
    let footer = FOOTER;
    executor.toolRegistry = {
      takePaidGenerationFooter: vi.fn(() => {
        const text = footer;
        footer = "";
        return text;
      }),
      cancelShellSession: vi.fn(async () => undefined),
      stopBackgroundProcesses: vi.fn(async () => undefined),
    };
    return executor;
  }

  const receiptMessages = (executor: Any) =>
    executor.emitEvent.mock.calls.filter(
      ([type, payload]: [string, Any]) =>
        type === "assistant_message" && payload.message === FOOTER,
    );

  it("posts the receipts once when the task fails", () => {
    const executor = stopExecutor();
    executor.lastTerminalFailureFingerprint = "";
    executor.lastTerminalFailureAt = 0;
    executor.terminalFailureDedupWindowMs = 10_000;

    executor.emitTerminalFailureOnce({ message: "provider error" });
    executor.emitTerminalFailureOnce({ message: "provider error again" });
    expect(receiptMessages(executor)).toHaveLength(1);
    const types = executor.emitEvent.mock.calls.map(([type]: [string]) => type);
    expect(types.indexOf("assistant_message")).toBeLessThan(types.indexOf("error"));
  });

  it("posts the receipts when a follow-up fails", () => {
    const executor = stopExecutor();
    executor.task.runId = "run-1";
    executor.isCurrentProviderRun = () => true;
    executor.deferFollowUpCompletionToCollaborativeRun = () => false;
    executor.applyRuntimeTaskProjectionToTask = () => ({});
    executor.getCompletionProjectionFields = () => ({});
    executor.applyGoalTerminalState = () => undefined;
    executor.daemon = { getTask: () => ({ status: "executing" }), failTask: vi.fn(() => true) };

    expect(executor.finalizeFollowUpFailure(new Error("boom"), "run-1")).toBe(true);
    expect(receiptMessages(executor)).toHaveLength(1);
  });

  it("posts the receipts when the task is cancelled", async () => {
    const executor = stopExecutor();
    executor.endDebugRuntimeSessionIfNeeded = vi.fn();
    executor.stopProgressJournal = vi.fn();
    executor.abortController = new AbortController();
    executor.killShellProcess = vi.fn();
    executor.isAcpxExternalRuntimeTask = () => false;
    executor.sandboxRunner = { cleanup: vi.fn() };

    await executor.cancel("user");
    expect(receiptMessages(executor)).toHaveLength(1);
  });
});

describe("authorizeToolAction reports a refusal no one was asked about", () => {
  function daemonDeciding(decision: "deny" | "ask") {
    const daemon = Object.create(AgentDaemon.prototype) as Any;
    daemon.evaluateToolPermission = vi.fn(async () => ({ decision }));
    daemon.requestApproval = vi.fn(async () => false);
    return daemon;
  }

  it("calls onPolicyDeny when a rule denies without asking", async () => {
    const daemon = daemonDeciding("deny");
    const onPolicyDeny = vi.fn();
    const approved = await AgentDaemon.prototype.authorizeToolAction.call(daemon, "task-game", {
      toolName: "generate_image",
      approvalType: "external_service",
      onPolicyDeny,
    });
    expect(approved).toBe(false);
    expect(onPolicyDeny).toHaveBeenCalledTimes(1);
    expect(daemon.requestApproval).not.toHaveBeenCalled();
  });

  it("does not call onPolicyDeny when a person was asked and declined", async () => {
    const daemon = daemonDeciding("ask");
    const onPolicyDeny = vi.fn();
    const approved = await AgentDaemon.prototype.authorizeToolAction.call(daemon, "task-game", {
      toolName: "generate_image",
      approvalType: "external_service",
      onPolicyDeny,
    });
    expect(approved).toBe(false);
    expect(onPolicyDeny).not.toHaveBeenCalled();
    expect(daemon.requestApproval).toHaveBeenCalledTimes(1);
  });
});
