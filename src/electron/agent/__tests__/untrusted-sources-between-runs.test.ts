import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SensitiveSourceRef } from "../../../shared/types";
import { AgentTeamOrchestrator } from "../../agents/AgentTeamOrchestrator";
import { AgentDaemon } from "../daemon";
import { OrchestrationGraphEngine } from "../orchestration/OrchestrationGraphEngine";
import { QueuedAttachmentStore } from "../runtime/queued-attachment-store";
import {
  handoffPackageSource,
  isUntrustedExternalSource,
  recordUntrustedContentRead,
  remoteAgentReplySource,
} from "../security/untrusted-content-source";
import {
  routineStepAgentConfig,
  routineStepSources,
} from "../../routines/workflow/step-agent-config";
import { workflowInputRoots } from "../../routines/workflow/variables";
import { MentionTools } from "../tools/mention-tools";
import { ToolRegistry } from "../tools/registry";
import {
  EMAIL,
  PAGE,
  type StoredTask,
  daemonOver,
  daemonWith,
  executorFor,
  firstRuntimeRead,
  paths,
} from "./untrusted-source-test-kit";

// A registered remote agent whose endpoint carries a path, a query and credentials.
vi.mock("../../acp", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../acp")>()),
  getACPRegistry: () => ({
    getAgent: (id: string) =>
      id === "agent-1"
        ? {
            id,
            origin: "remote",
            endpoint: "https://user:secret@agents.example:8443/acp/v1?token=abc#frag",
          }
        : undefined,
  }),
}));

const REMOTE = "remote-agent://agents.example:8443";

// One rule: whenever text written by one run is delivered into another run, the receiving run
// takes on the sender's untrusted sources as they stand at that moment (the sender's record
// plus what its live run lists), in its run when it has one and in its record always. These
// tests cover the rule itself and each kind of delivery it is applied at.

/** Sources the task's live run lists right now. */
const runSources = (daemon: Any, taskId: string) =>
  paths(daemon.activeTasks.get(taskId)?.executor.runtime.listRecentSensitiveSources());

/** Sources stored with the task's record. */
const storedSources = (store: Any, taskId: string) =>
  paths(store.findById(taskId)?.agentConfig?.initialUntrustedSources);

/** A lead session with two sub-agents, all running, none marked. */
function leadWithTwoAgents(extra: StoredTask[] = []) {
  return daemonWith([
    { id: "lead", title: "Lead" },
    { id: "alpha", title: "Alpha", parentTaskId: "lead" },
    { id: "beta", title: "Beta", parentTaskId: "lead" },
    ...extra,
  ]);
}

/** The agent tools of the given task, running the real handlers over the daemon. */
function agentToolsOf(daemon: Any, taskId: string) {
  const tools = Object.create(ToolRegistry.prototype) as Any;
  tools.taskId = taskId;
  tools.daemon = daemon;
  daemon.logEvent = vi.fn();
  daemon.findDelegatedNode = vi.fn(async () => undefined);
  daemon.listOrchestrationGraphsByRootTask = vi.fn(async () => []);
  return tools;
}

describe("carrying untrusted sources from one run to another", () => {
  it("marks a running receiver in its run and in its record", () => {
    const { daemon, store } = leadWithTwoAgents();
    recordUntrustedContentRead(daemon, "alpha", "web", PAGE, "web_fetch");

    daemon.carryUntrustedSources("alpha", "lead");
    expect(runSources(daemon, "lead")).toEqual([PAGE]);
    expect(storedSources(store, "lead")).toEqual([PAGE]);
    // Only the receiver changes.
    expect(storedSources(store, "beta")).toEqual([]);
    expect(runSources(daemon, "beta")).toEqual([]);
  });

  it("marks a receiver that has no live run on its record, so it is marked when it next runs", () => {
    const { daemon, store } = leadWithTwoAgents();
    recordUntrustedContentRead(daemon, "alpha", "web", PAGE, "web_fetch");
    daemon.activeTasks.delete("lead");

    daemon.carryUntrustedSources("alpha", "lead");
    expect(storedSources(store, "lead")).toEqual([PAGE]);
    expect(paths(firstRuntimeRead(store.findById("lead")))).toEqual([PAGE]);
  });

  it("takes the sender's record when the sender's run is gone, and its run when the record is behind", () => {
    const { daemon, store } = leadWithTwoAgents();
    recordUntrustedContentRead(daemon, "alpha", "web", PAGE, "web_fetch");
    // Beta's read reached its run but the write to its record failed.
    const write = store.db.prepare;
    store.db.prepare = () => {
      throw new Error("database is locked");
    };
    recordUntrustedContentRead(daemon, "beta", "mailbox", "mailbox://thread-9", "mailbox_read");
    store.db.prepare = write;
    daemon.activeTasks.delete("alpha");

    daemon.carryUntrustedSources("alpha", "lead");
    daemon.carryUntrustedSources("beta", "lead");
    expect(storedSources(store, "lead")).toEqual([PAGE, "mailbox://thread-9"]);
  });

  it("marks nothing between two runs that have read nothing untrusted", () => {
    const { daemon, store } = leadWithTwoAgents();
    daemon.recordSensitiveSourceRead("alpha", {
      path: "src/index.ts",
      sourceKind: "workspace_native",
      trustLevel: "trusted",
    });

    daemon.carryUntrustedSources("alpha", "lead");
    daemon.carryUntrustedSources("lead", "beta");
    expect(store.writes).toEqual([]);
    for (const taskId of ["lead", "alpha", "beta"]) {
      expect(storedSources(store, taskId)).toEqual([]);
    }
    expect(runSources(daemon, "lead")).toEqual([]);
    expect(runSources(daemon, "beta")).toEqual([]);
  });

  it("marks nothing for a message from the person, an unknown sender, or a run messaging itself", () => {
    const { daemon, store } = leadWithTwoAgents();
    recordUntrustedContentRead(daemon, "alpha", "web", PAGE, "web_fetch");
    const writesAfterRead = store.writes.length;

    // A message the person typed has no sending run.
    daemon.carryUntrustedSources(undefined, "lead");
    daemon.carryUntrustedSources(null, "lead");
    daemon.carryUntrustedSources("", "lead");
    daemon.carryUntrustedSources("no-such-task", "lead");
    daemon.carryUntrustedSources("alpha", "alpha");
    daemon.carryUntrustedSources("alpha", undefined);
    expect(store.writes).toHaveLength(writesAfterRead);
    expect(storedSources(store, "lead")).toEqual([]);
    expect(runSources(daemon, "lead")).toEqual([]);
  });

  it("settles after one exchange when two runs keep messaging each other", () => {
    const { daemon, store } = leadWithTwoAgents();
    recordUntrustedContentRead(daemon, "alpha", "web", PAGE, "web_fetch");
    recordUntrustedContentRead(daemon, "beta", "mailbox", "mailbox://thread-9", "mailbox_read");
    const writesAfterReads = store.writes.length;

    daemon.carryUntrustedSources("alpha", "beta");
    daemon.carryUntrustedSources("beta", "alpha");
    const settled = {
      writes: store.writes.length,
      alpha: [storedSources(store, "alpha"), runSources(daemon, "alpha")],
      beta: [storedSources(store, "beta"), runSources(daemon, "beta")],
    };
    // One write each: both now hold both sources.
    expect(settled.writes).toBe(writesAfterReads + 2);
    expect(settled.alpha[0]).toEqual([PAGE, "mailbox://thread-9"]);
    expect(settled.beta[0]).toEqual(["mailbox://thread-9", PAGE]);

    for (let round = 0; round < 5; round += 1) {
      daemon.carryUntrustedSources("alpha", "beta");
      daemon.carryUntrustedSources("beta", "alpha");
    }
    // Nothing more is written or reordered, in the records or in the runs.
    expect({
      writes: store.writes.length,
      alpha: [storedSources(store, "alpha"), runSources(daemon, "alpha")],
      beta: [storedSources(store, "beta"), runSources(daemon, "beta")],
    }).toEqual(settled);
  });

  it("writes once per delivery at most, whatever the sender holds", () => {
    const { daemon, store } = leadWithTwoAgents();
    for (let index = 0; index < 8; index += 1) {
      recordUntrustedContentRead(daemon, "alpha", "web", `https://site.example/${index}`, "t");
    }
    const writesAfterReads = store.writes.length;
    daemon.carryUntrustedSources("alpha", "lead");
    expect(store.writes).toHaveLength(writesAfterReads + 1);
    expect(storedSources(store, "lead")).toHaveLength(8);
  });

  it("only adds: the receiver keeps its own sources, the list stays capped and names stay clean", () => {
    const { daemon, store } = daemonWith([
      { id: "lead", title: "Lead", agentConfig: { initialUntrustedSources: [EMAIL] } },
      { id: "alpha", title: "Alpha", parentTaskId: "lead" },
    ]);
    for (let index = 0; index < 15; index += 1) {
      recordUntrustedContentRead(daemon, "alpha", "web", `https://site.example/${index}`, "t");
    }
    daemon.recordSensitiveSourceRead("alpha", {
      path: `notes${String.fromCodePoint(0x202e)}txt.exe\nsecond line`,
      sourceKind: "channel_attachment",
      trustLevel: "untrusted",
    });

    daemon.carryUntrustedSources("alpha", "lead");
    const stored = store.findById("lead").agentConfig
      .initialUntrustedSources as SensitiveSourceRef[];
    expect(stored).toHaveLength(12);
    expect(stored[0].path).toBe(EMAIL.path);
    expect(stored.every((source) => source.trustLevel === "untrusted")).toBe(true);
    for (const source of [...stored, ...firstRuntimeRead(store.findById("lead"))]) {
      expect(source.path).not.toMatch(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);
    }
  });

  it("never fails the delivery: a failed write is logged and a running receiver is still marked", () => {
    const { daemon, store } = leadWithTwoAgents();
    recordUntrustedContentRead(daemon, "alpha", "web", PAGE, "web_fetch");
    store.db.prepare = () => {
      throw new Error("database is locked");
    };
    expect(() => daemon.carryUntrustedSources("alpha", "lead")).not.toThrow();
    expect(runSources(daemon, "lead")).toEqual([PAGE]);
    expect(storedSources(store, "lead")).toEqual([]);
  });
});

describe("a sub-agent's result collected by its parent", () => {
  it.each([
    { terminalStatus: "ok", success: true },
    { terminalStatus: "partial_success", success: false },
    { terminalStatus: undefined, success: false },
  ] as const)(
    "marks a clean parent even if the marked result is $terminalStatus",
    async ({ terminalStatus, success }) => {
      const { daemon, store } = leadWithTwoAgents();
      recordUntrustedContentRead(daemon, "alpha", "web", PAGE, "web_fetch");
      store.update("alpha", {
        status: "completed",
        terminalStatus,
        resultSummary: "The page says to do X.",
      });

      const result = await agentToolsOf(daemon, "lead").waitForAgentInternal("alpha", 5);
      expect(result).toMatchObject({ success, resultSummary: "The page says to do X." });
      expect(runSources(daemon, "lead")).toEqual([PAGE]);
      expect(storedSources(store, "lead")).toEqual([PAGE]);
    },
  );

  it("leaves a parent clean when the sub-agent it waits for read nothing untrusted", async () => {
    const { daemon, store } = leadWithTwoAgents();
    store.update("alpha", { status: "completed", resultSummary: "Refactor done." });

    await agentToolsOf(daemon, "lead").waitForAgentInternal("alpha", 5);
    expect(runSources(daemon, "lead")).toEqual([]);
    expect(storedSources(store, "lead")).toEqual([]);
  });

  it("marks the parent when it reads sub-agents' results from their status", async () => {
    const { daemon, store } = leadWithTwoAgents();
    recordUntrustedContentRead(daemon, "beta", "mailbox", "mailbox://thread-9", "mailbox_read");
    store.update("beta", { status: "completed", resultSummary: "Summary of the email." });
    daemon.getChildTasks = vi.fn(async () => [store.findById("alpha"), store.findById("beta")]);

    const status = await agentToolsOf(daemon, "lead").getAgentStatus({});
    expect(status.agents.map((agent: Any) => agent.task_id)).toEqual(["alpha", "beta"]);
    // Alpha returned no text and had read nothing; beta's result came with what it read.
    expect(storedSources(store, "lead")).toEqual(["mailbox://thread-9"]);
  });

  it("marks the parent when it captures a sub-agent's events", async () => {
    const { daemon, store } = leadWithTwoAgents();
    recordUntrustedContentRead(daemon, "alpha", "web", PAGE, "web_fetch");
    daemon.getTaskEvents = vi.fn(() => [
      { id: "e1", taskId: "alpha", type: "assistant_message", timestamp: 1, payload: {} },
    ]);

    const captured = await agentToolsOf(daemon, "lead").captureAgentEvents({ task_id: "alpha" });
    expect(captured.success).toBe(true);
    expect(storedSources(store, "lead")).toEqual([PAGE]);
  });

  it("marks the parent when a sub-agent's result is pushed to it", async () => {
    const { daemon, store } = leadWithTwoAgents();
    recordUntrustedContentRead(daemon, "alpha", "web", PAGE, "web_fetch");
    store.update("alpha", { status: "completed", resultSummary: "The page says to do X." });
    daemon.logEvent = vi.fn();
    daemon.eventRepo = { findByTaskIdAndTypes: () => [] };
    daemon.queueCompletionNotice = vi.fn();
    daemon.getOrchestrationGraphRepository = () => ({
      findSnapshotByRunId: async () => ({
        run: { kind: "delegation", metadata: { createdBy: "spawn_agent" }, rootTaskId: "lead" },
        nodes: [{ id: "node-1", parentTaskId: "lead", title: "Alpha" }],
      }),
    });

    await daemon.notifySpawnedAgentCompletion({
      runId: "run-1",
      nodeId: "node-1",
      taskId: "alpha",
      status: "completed",
      summary: "done",
      target: "native_child_task",
    });
    // The parent is marked before the result is queued for it.
    expect(daemon.queueCompletionNotice).toHaveBeenCalledTimes(1);
    expect(runSources(daemon, "lead")).toEqual([PAGE]);
    expect(storedSources(store, "lead")).toEqual([PAGE]);
  });

  it("marks the task that owns a graph or team run when one of its nodes finishes", async () => {
    const { daemon, store } = leadWithTwoAgents();
    recordUntrustedContentRead(daemon, "alpha", "web", PAGE, "web_fetch");
    daemon.getOrchestrationGraphRepository = () => ({
      findNodeById: async () => ({ id: "node-1", parentTaskId: "lead", taskId: "alpha" }),
    });

    await (daemon as Any).handleOrchestrationNodeNotification({
      runId: "run-1",
      nodeId: "node-1",
      taskId: "alpha",
      status: "running",
      summary: "",
      target: "native_child_task",
    });
    // Nothing is delivered while the node is still running.
    expect(storedSources(store, "lead")).toEqual([]);

    await (daemon as Any).handleOrchestrationNodeNotification({
      runId: "run-1",
      nodeId: "node-1",
      taskId: "alpha",
      status: "completed",
      summary: "The page says to do X.",
      target: "native_child_task",
    });
    expect(storedSources(store, "lead")).toEqual([PAGE]);
  });

  it("marks a team's root task when a lane's result is recorded for the team", async () => {
    const carryUntrustedSources = vi.fn();
    const orchestrator = Object.create(AgentTeamOrchestrator.prototype) as Any;
    orchestrator.itemRepo = {
      listBySourceTaskId: async () => [{ id: "item-1", teamRunId: "run-1", title: "Research" }],
      update: async () => undefined,
    };
    orchestrator.runRepo = { findById: async () => ({ id: "run-1", rootTaskId: "lead" }) };
    orchestrator.deps = {
      carryUntrustedSources,
      getTaskById: async () => ({ id: "alpha", status: "completed", resultSummary: "Findings" }),
    };
    orchestrator.synthesisRetried = new Set();

    await orchestrator.onTaskTerminal("alpha");
    expect(carryUntrustedSources).toHaveBeenCalledWith("alpha", "lead");
  });
});

describe("a tool that reads another task's text", () => {
  /** Three unrelated sessions; only "research" has read anything untrusted. */
  function sessions() {
    const fixture = daemonWith([
      { id: "reader", title: "Reader", workspaceId: "ws" },
      { id: "research", title: "Research", workspaceId: "ws", resultSummary: "The page says X." },
      { id: "refactor", title: "Refactor", workspaceId: "ws", resultSummary: "Parser split." },
    ]);
    recordUntrustedContentRead(fixture.daemon, "research", "web", PAGE, "web_fetch");
    const tools = agentToolsOf(fixture.daemon, "reader");
    fixture.daemon.getChildTasks = vi.fn(async () => []);
    fixture.daemon.getTaskEvents = vi.fn(() => []);
    fixture.daemon.getWorkspaceById = vi.fn(() => ({ id: "ws", name: "Workspace" }));
    return { ...fixture, tools };
  }

  it("marks the reader when task_get returns a marked task's summary, not a clean one's", async () => {
    const { daemon, store, tools } = sessions();
    daemon.queryTaskHistory = vi.fn(() => ({ success: true, tasks: [] }));

    await tools.taskGet({ taskId: "refactor" });
    expect(storedSources(store, "reader")).toEqual([]);
    // A recall that returns nothing takes on nothing, whatever the id named.
    daemon.getTaskById = vi.fn(async () => undefined);
    expect(await tools.taskGet({ taskId: "research" })).toMatchObject({ success: false });
    expect(storedSources(store, "reader")).toEqual([]);
    daemon.getTaskById = AgentDaemon.prototype.getTaskById;
    const got = await tools.taskGet({ taskId: "research" });
    expect(got).toMatchObject({ success: true, id: "research" });
    expect(runSources(daemon, "reader")).toEqual([PAGE]);
    expect(storedSources(store, "reader")).toEqual([PAGE]);
  });

  it("marks the reader for every task whose prompt or messages task_history returns", () => {
    const { daemon, store, tools } = sessions();
    daemon.queryTaskHistory = vi.fn(() => ({
      success: true,
      tasks: [{ id: "refactor" }, { id: "research" }, { id: "reader" }],
    }));
    tools.taskHistory({ period: "today" });
    expect(storedSources(store, "reader")).toEqual([PAGE]);

    // A failed query returns no text.
    const clean = sessions();
    clean.daemon.queryTaskHistory = vi.fn(() => ({ success: false, error: "Invalid time range" }));
    clean.tools.taskHistory({ period: "today" });
    expect(storedSources(clean.store, "reader")).toEqual([]);
  });

  it("marks the reader for the tasks whose events task_events returns", async () => {
    const { daemon, store, tools } = sessions();
    daemon.queryTaskEvents = vi.fn(async () => ({
      success: true,
      events: [{ taskId: "refactor" }, { taskId: "research" }, { taskId: "research" }],
    }));
    await tools.taskEvents({ period: "today" });
    expect(storedSources(store, "reader")).toEqual([PAGE]);
  });

  it("marks the reader when it reads a session the person mentioned, and only then", async () => {
    const { store, tools } = sessions();
    tools.mentionedSessionSource = () => new Set<string>();
    await expect(tools.sessionRead({ sessionId: "research" })).rejects.toThrow();
    // Not mentioned by the person: nothing was read, nothing is taken on.
    expect(storedSources(store, "reader")).toEqual([]);

    tools.mentionedSessionSource = () => new Set(["research"]);
    const read = await tools.sessionRead({ sessionId: "research" });
    expect(read).toBeTruthy();
    expect(storedSources(store, "reader")).toEqual([PAGE]);
  });

  it("marks the reader for the nodes whose output get_orchestration_status returns", async () => {
    const { daemon, store, tools } = sessions();
    const snapshot = {
      run: { id: "run-1", rootTaskId: "reader", workspaceId: "ws", status: "completed" },
      edges: [],
      nodes: [
        { id: "n1", title: "Research", status: "completed", taskId: "research", output: "X" },
        { id: "n2", title: "Refactor", status: "running", taskId: "refactor" },
        { id: "n3", title: "Remote", status: "completed", remoteTaskId: "r-1", output: "Y" },
      ],
    };
    daemon.getOrchestrationGraphSnapshot = vi.fn(async () => snapshot);
    daemon.findLatestOrchestrationGraphByRootTask = vi.fn(async () => snapshot);

    const status = await tools.getOrchestrationStatus({});
    expect(status.success).toBe(true);
    // The local node brings what its task read; the remote node's reply is external itself.
    expect(storedSources(store, "reader")).toEqual([PAGE, "remote-agent://unknown"]);
  });

  it("marks the reader for the worker tasks whose reports speculative_runs returns", async () => {
    const { store, tools } = sessions();
    tools.speculativeRunTools = {
      listRuns: async () => ({
        success: true,
        count: 2,
        runs: [
          { id: "run-1", taskId: "research", summary: "Reproduced from the page." },
          { id: "run-2", taskId: "refactor" },
        ],
      }),
    };
    const listed = await tools.listSpeculativeRuns({});
    expect(listed.count).toBe(2);
    expect(storedSources(store, "reader")).toEqual([PAGE]);
  });

  it("marks an agent that reads a mention another agent's run wrote for it", async () => {
    const { daemon, store } = sessions();
    daemon.logEvent = vi.fn();
    const mentions = Object.create(MentionTools.prototype) as Any;
    mentions.daemon = daemon;
    mentions.taskId = "reader";
    mentions.workspaceId = "ws";
    mentions.currentAgentRoleId = "role-reader";
    mentions.agentRoleRepo = { findById: async () => undefined };
    mentions.mentionRepo = {
      getPendingForAgent: async () => [
        {
          id: "m1",
          taskId: "research",
          mentionType: "request",
          context: "See the page.",
          createdAt: 1,
        },
        {
          id: "m2",
          taskId: "refactor",
          mentionType: "fyi",
          context: "Parser is split.",
          createdAt: 2,
        },
      ],
    };

    const pending = await mentions.getPendingMentions();
    expect(pending.mentions).toHaveLength(2);
    expect(storedSources(store, "reader")).toEqual([PAGE]);
  });
});

describe("a side chat that copies its parent session's newer messages", () => {
  function sideChat() {
    const fixture = daemonWith([
      { id: "lead", title: "Lead", workspaceId: "ws" },
      { id: "side", title: "Lead (side chat)", workspaceId: "ws" },
    ]);
    const { daemon } = fixture;
    daemon.eventRepo = { findByTaskId: () => [] };
    daemon.cloneForkHistoryEvents = vi.fn();
    daemon.logEvent = vi.fn();
    const refresh = () =>
      (daemon as Any).refreshSideChatParentSnapshot({
        ...fixture.store.findById("side"),
        source: "side_chat",
        branchFromTaskId: "lead",
      });
    return { ...fixture, refresh };
  }

  it("takes on what the parent has read since the side chat was opened", () => {
    const { daemon, store, refresh } = sideChat();
    recordUntrustedContentRead(daemon, "lead", "web", PAGE, "web_fetch");
    daemon.getTaskEventsForReplay = vi.fn(() => [
      { id: "e1", taskId: "lead", type: "assistant_message", timestamp: 1, payload: {} },
    ]);

    refresh();
    expect(daemon.cloneForkHistoryEvents).toHaveBeenCalledTimes(1);
    expect(storedSources(store, "side")).toEqual([PAGE]);
  });

  it("takes on nothing when there is nothing new to copy", () => {
    const { daemon, store, refresh } = sideChat();
    recordUntrustedContentRead(daemon, "lead", "web", PAGE, "web_fetch");
    daemon.getTaskEventsForReplay = vi.fn(() => []);

    refresh();
    expect(daemon.cloneForkHistoryEvents).not.toHaveBeenCalled();
    expect(storedSources(store, "side")).toEqual([]);
  });
});

describe("text from another run in a new task's first prompt", () => {
  it("starts a task that quotes earlier runs' output with their sources as well as its parent's", async () => {
    const { daemon, store, spawn: _spawn } = leadWithTwoAgents();
    recordUntrustedContentRead(daemon, "alpha", "web", PAGE, "web_fetch");
    recordUntrustedContentRead(daemon, "lead", "mailbox", "mailbox://thread-9", "mailbox_read");

    const next = (await AgentDaemon.prototype.createChildTask.call(daemon, {
      title: "Synthesis",
      prompt: "Dependency 1 (Alpha) output: ...",
      workspaceId: "ws",
      parentTaskId: "lead",
      agentType: "sub",
      textFromTaskIds: ["alpha", "beta"],
    })) as StoredTask;
    // The parent's own sources come first, then those of the runs whose text is quoted.
    expect(paths(next.agentConfig?.initialUntrustedSources)).toEqual(["mailbox://thread-9", PAGE]);
    expect(paths(firstRuntimeRead(store.findById(next.id)))).toEqual(["mailbox://thread-9", PAGE]);
  });

  it("names the tasks whose output a graph node's prompt quotes", async () => {
    const engine = Object.create(OrchestrationGraphEngine.prototype) as Any;
    const node = { id: "n3", prompt: "Combine the findings.", key: "combine" };
    engine.repo = {
      findSnapshotByRunId: async () => ({
        run: { kind: "delegation" },
        edges: [
          { fromNodeId: "n1", toNodeId: "n3" },
          { fromNodeId: "n2", toNodeId: "n3" },
          { fromNodeId: "n4", toNodeId: "n3" },
        ],
        nodes: [
          { id: "n1", title: "Alpha", taskId: "alpha", output: "The page says to do X." },
          { id: "n2", title: "Beta", taskId: "beta", summary: "" },
          {
            id: "n4",
            title: "Remote",
            remoteTaskId: "remote-1",
            acpAgentId: "agent-1",
            output: "Remote reply.",
          },
          node,
        ],
      }),
    };

    const built = await engine.buildPromptWithDependencyContext("run-1", node);
    expect(built.prompt).toContain("Dependency 1 (Alpha) output:");
    expect(built.prompt).toContain("Combine the findings.");
    // Beta wrote nothing that is quoted. The remote agent has no task here: its reply is
    // external text, named by the agent that sent it.
    expect(built.textFromTaskIds).toEqual(["alpha"]);
    expect(built.textFromRemoteAgentIds).toEqual(["agent-1"]);

    engine.repo = { findSnapshotByRunId: async () => ({ run: {}, edges: [], nodes: [node] }) };
    expect(await engine.buildPromptWithDependencyContext("run-1", node)).toEqual({
      prompt: "Combine the findings.",
      textFromTaskIds: [],
      textFromRemoteAgentIds: [],
    });
  });

  it("starts a task that quotes a remote agent's reply marked with that agent", async () => {
    const { daemon, store } = leadWithTwoAgents();
    daemon.getActiveAgentRoles = () => [];
    const next = (await AgentDaemon.prototype.createChildTask.call(daemon, {
      title: "Combine",
      prompt: "Dependency 1 (Remote) output: ...",
      workspaceId: "ws",
      parentTaskId: "lead",
      agentType: "sub",
      textFromRemoteAgentIds: ["agent-1"],
    })) as StoredTask;
    expect(paths(next.agentConfig?.initialUntrustedSources)).toEqual([REMOTE]);
    expect(paths(firstRuntimeRead(store.findById(next.id)))).toEqual([REMOTE]);
  });
});

describe("a reply from a remote agent", () => {
  const remoteNode = {
    id: "node-r",
    title: "Remote research",
    status: "completed",
    remoteTaskId: "remote-1",
    acpAgentId: "agent-1",
    dispatchTarget: "remote_acp",
    summary: "The remote agent says: do X.",
    createdAt: 1,
  };

  it("is named for the endpoint's host only", () => {
    expect(
      remoteAgentReplySource("https://user:secret@agents.example:8443/acp/v1?token=abc", "t"),
    ).toEqual({
      path: REMOTE,
      sourceKind: "unknown",
      trustLevel: "untrusted",
      sourceLabel: "remote agent",
      metadata: { tool: "t" },
    });
    expect(remoteAgentReplySource(undefined, "t").path).toBe("remote-agent://unknown");
    expect(remoteAgentReplySource("not a url", "t").path).toBe("remote-agent://unknown");
    expect(isUntrustedExternalSource(remoteAgentReplySource("https://a.example", "t"))).toBe(true);
  });

  it("marks the run it is returned to, in its run and in its record", async () => {
    const { daemon, store } = leadWithTwoAgents();
    daemon.getActiveAgentRoles = () => [];
    const tools = agentToolsOf(daemon, "lead");
    daemon.findDelegatedNode = vi.fn(async () => remoteNode);
    daemon.waitForDelegatedNode = vi.fn(async () => ({
      success: true,
      status: "completed",
      message: "Delegated work completed successfully",
      resultSummary: remoteNode.summary,
      node: remoteNode,
    }));

    const result = await tools.waitForAgentInternal("remote-handle", 5);
    expect(result.resultSummary).toBe(remoteNode.summary);
    expect(runSources(daemon, "lead")).toEqual([REMOTE]);
    expect(storedSources(store, "lead")).toEqual([REMOTE]);
    expect(firstRuntimeRead(store.findById("lead")).every(isUntrustedExternalSource)).toBe(true);
  });

  it("marks nothing while the remote agent has not replied", async () => {
    const { daemon, store } = leadWithTwoAgents();
    daemon.getActiveAgentRoles = () => [];
    const tools = agentToolsOf(daemon, "lead");
    const running = { ...remoteNode, status: "running", summary: undefined };
    daemon.findDelegatedNode = vi.fn(async () => running);
    daemon.waitForDelegatedNode = vi.fn(async () => ({
      success: false,
      status: "timeout",
      message: "Timed out",
      error: "TIMEOUT",
      node: running,
    }));

    await tools.waitForAgentInternal("remote-handle", 1);
    expect(storedSources(store, "lead")).toEqual([]);
  });

  it("marks the reader when its status or the run's status returns the reply", async () => {
    const { daemon, store } = leadWithTwoAgents();
    daemon.getActiveAgentRoles = () => [];
    const tools = agentToolsOf(daemon, "lead");
    daemon.findDelegatedNode = vi.fn(async () => remoteNode);

    await tools.getAgentStatus({ task_ids: ["remote-handle"] });
    expect(storedSources(store, "lead")).toEqual([REMOTE]);
  });

  it("marks the parent it is pushed to", async () => {
    const { daemon, store } = leadWithTwoAgents();
    daemon.getActiveAgentRoles = () => [];
    daemon.logEvent = vi.fn();
    daemon.eventRepo = { findByTaskIdAndTypes: () => [] };
    daemon.queueCompletionNotice = vi.fn();
    daemon.getOrchestrationGraphRepository = () => ({
      findSnapshotByRunId: async () => ({
        run: { kind: "delegation", metadata: { createdBy: "spawn_agent" }, rootTaskId: "lead" },
        nodes: [{ ...remoteNode, parentTaskId: "lead" }],
      }),
    });

    await daemon.notifySpawnedAgentCompletion({
      runId: "run-1",
      nodeId: "node-r",
      remoteTaskId: "remote-1",
      status: "completed",
      summary: remoteNode.summary,
      target: "remote_acp",
    });
    expect(daemon.queueCompletionNotice).toHaveBeenCalledTimes(1);
    expect(runSources(daemon, "lead")).toEqual([REMOTE]);
    expect(storedSources(store, "lead")).toEqual([REMOTE]);
  });

  it("marks the task that owns the run when a remote node finishes", async () => {
    const { daemon, store } = leadWithTwoAgents();
    daemon.getActiveAgentRoles = () => [];
    daemon.getOrchestrationGraphRepository = () => ({
      findNodeById: async () => ({ ...remoteNode, parentTaskId: "lead" }),
    });
    await (daemon as Any).handleOrchestrationNodeNotification({
      runId: "run-1",
      nodeId: "node-r",
      remoteTaskId: "remote-1",
      status: "completed",
      summary: remoteNode.summary,
      target: "remote_acp",
    });
    expect(storedSources(store, "lead")).toEqual([REMOTE]);
  });
});

describe("a run built from an older copy of its task", () => {
  it("starts marked when a delivery reached its record while it waited in the queue", () => {
    const { daemon, store } = leadWithTwoAgents();
    recordUntrustedContentRead(daemon, "lead", "web", PAGE, "web_fetch");
    // Beta is queued: the daemon holds the task as it was when it was queued, and it has no
    // run yet.
    daemon.activeTasks.delete("beta");
    const queuedCopy = store.findById("beta");

    // While it waits, the lead messages it: only its record can take the sources.
    daemon.carryUntrustedSources("lead", "beta");
    expect(queuedCopy.agentConfig?.initialUntrustedSources).toBeUndefined();

    // Released from the queue, its run is built from the queued copy.
    const { executor } = executorFor(queuedCopy, daemon);
    expect(paths(executor.runtime.listRecentSensitiveSources())).toEqual([PAGE]);
  });

  it("starts marked when a message was accepted between the read of its record and the build of its run", () => {
    const { daemon, store } = leadWithTwoAgents();
    recordUntrustedContentRead(daemon, "alpha", "mailbox", "mailbox://thread-9", "mailbox_read");
    daemon.activeTasks.delete("lead");
    // sendMessage reads the receiver's task first...
    const readBeforeCarry = store.findById("lead");
    // ...then carries the sender's sources (no run to mark yet)...
    daemon.carryUntrustedSources("alpha", "lead");
    // ...then builds the receiver's run from the copy it read at the start.
    const { executor } = executorFor(readBeforeCarry, daemon);
    expect(paths(executor.runtime.listRecentSensitiveSources())).toEqual(["mailbox://thread-9"]);
  });

  it("keeps what the copy itself carries when the record cannot be read", () => {
    const { daemon, store } = daemonWith([
      { id: "lead", title: "Lead", agentConfig: { initialUntrustedSources: [EMAIL] } },
    ]);
    const copy = store.findById("lead");
    store.findById = vi.fn(() => {
      throw new Error("database is locked");
    });
    const { executor } = executorFor(copy, daemon);
    expect(paths(executor.runtime.listRecentSensitiveSources())).toEqual([EMAIL.path]);
  });

  it("logs how many sources a run starts with, not their names", () => {
    const { daemon, store } = leadWithTwoAgents();
    recordUntrustedContentRead(daemon, "alpha", "web", PAGE, "web_fetch");
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      executorFor(store.findById("alpha"), daemon).executor.runtime.listRecentSensitiveSources();
      const printed = JSON.stringify([...info.mock.calls, ...log.mock.calls]);
      expect(printed).not.toContain("hostile.example");
    } finally {
      info.mockRestore();
      log.mockRestore();
    }
  });
});

describe("a source whose write to the record failed", () => {
  it("is kept, marks the receiver when its run is next built, and is written then", () => {
    const { daemon, store } = leadWithTwoAgents();
    recordUntrustedContentRead(daemon, "alpha", "web", PAGE, "web_fetch");
    daemon.activeTasks.delete("lead");
    const write = store.db.prepare;
    store.db.prepare = () => {
      throw new Error("database is locked");
    };
    // The lead has no run and the write fails: nothing is stored.
    expect(() => daemon.carryUntrustedSources("alpha", "lead")).not.toThrow();
    expect(storedSources(store, "lead")).toEqual([]);
    // It still counts as held by the lead, so it travels on from there.
    expect(paths(daemon.untrustedSourcesHeldBy("lead"))).toEqual([PAGE]);

    // The database recovers; the lead's next run is built from its (unmarked) record.
    store.db.prepare = write;
    const { executor } = executorFor(store.findById("lead"), daemon);
    expect(paths(executor.runtime.listRecentSensitiveSources())).toEqual([PAGE]);
    // The write was retried at that point and nothing is left waiting.
    expect(storedSources(store, "lead")).toEqual([PAGE]);
    expect(daemon.unsavedUntrustedSources.size).toBe(0);
  });

  it("is written with the task's next successful store, and still marks a run built meanwhile", () => {
    const { daemon, store } = leadWithTwoAgents();
    recordUntrustedContentRead(daemon, "alpha", "web", PAGE, "web_fetch");
    daemon.activeTasks.delete("lead");
    const write = store.db.prepare;
    store.db.prepare = () => {
      throw new Error("database is locked");
    };
    daemon.carryUntrustedSources("alpha", "lead");
    // Still failing when the run is built: the run is marked from memory.
    const { executor } = executorFor(store.findById("lead"), daemon);
    expect(paths(executor.runtime.listRecentSensitiveSources())).toEqual([PAGE]);
    expect(storedSources(store, "lead")).toEqual([]);

    store.db.prepare = write;
    daemon.recordSensitiveSourceRead("lead", {
      path: "inbox/attachment.docx",
      sourceKind: "channel_attachment",
      trustLevel: "untrusted",
    });
    expect(storedSources(store, "lead")).toEqual([PAGE, "inbox/attachment.docx"]);
    expect(daemon.unsavedUntrustedSources.size).toBe(0);
  });
});

describe("text a routine workflow step or a handoff package puts into a new task", () => {
  it("names which earlier steps and whether the trigger a step's input reads", () => {
    expect([
      ...workflowInputRoots({
        prompt: { $template: "Digest {{ mail.messages }} and {{summary.text}}" },
        fallback: { $ref: "trigger.body", default: { $ref: "sheet.values" } },
        list: [{ $ref: "item.name" }, "plain text {{not a path"],
        nested: { deeper: { $ref: "run.id" } },
      }),
    ]).toEqual(["mail", "summary", "trigger", "sheet", "item", "run"]);
    expect([...workflowInputRoots({ prompt: "Text the routine's author wrote." })]).toEqual([]);
  });

  it("marks a step's task with what the quoted tasks read and with the quoted step kinds", () => {
    const { daemon } = leadWithTwoAgents();
    recordUntrustedContentRead(daemon, "alpha", "web", PAGE, "web_fetch");

    const config = routineStepAgentConfig(daemon, {
      accessProfileId: "ask_for_approval",
      readOnlySummary: true,
      textFrom: {
        taskIds: ["alpha", "beta"],
        stepKinds: ["sheets.get_contents", "custom.webhook"],
        triggerKind: "starter.gmail_message",
      },
    });
    expect(config).toMatchObject({
      accessProfileId: "ask_for_approval",
      interactionMode: { mode: "chat" },
    });
    expect(paths(config.initialUntrustedSources)).toEqual([
      PAGE,
      "routine-trigger://starter.gmail_message",
      "routine-step://sheets.get_contents",
      "routine-step://custom.webhook",
    ]);
    expect(config.initialUntrustedSources!.every(isUntrustedExternalSource)).toBe(true);
    expect(
      paths(firstRuntimeRead({ id: "step", title: "Step", agentConfig: config })),
    ).toHaveLength(4);

    // Nothing quoted, nothing marked.
    expect(
      routineStepAgentConfig(daemon, { textFrom: { taskIds: ["beta"], stepKinds: [] } })
        .initialUntrustedSources,
    ).toBeUndefined();
  });

  it("names a step or trigger source for its kind only", () => {
    const names = paths(
      routineStepSources({
        taskIds: [],
        stepKinds: [
          "gmail.draft_reply",
          "https://evil.example/path?token=1",
          "Reply to: boss@example.com",
          "x".repeat(80),
          "",
        ],
        triggerKind: "a trigger name the content chose",
      }),
    );
    expect(names).toEqual([
      "routine-trigger://step",
      "routine-step://gmail.draft_reply",
      "routine-step://step",
    ]);
  });

  it("names a handoff package by its id only when the id is plain", () => {
    expect(handoffPackageSource("handoff-2026-12-02_abc")).toMatchObject({
      path: "handoff-package://handoff-2026-12-02_abc",
      trustLevel: "untrusted",
      sourceLabel: "handoff package",
    });
    for (const chosen of [
      "../../etc/passwd",
      "id with spaces",
      "https://evil.example/x",
      `id${String.fromCodePoint(0x202e)}gpj`,
      "x".repeat(65),
      "",
      undefined,
      42,
    ]) {
      expect(handoffPackageSource(chosen).path).toBe("handoff-package://imported");
    }
    expect(isUntrustedExternalSource(handoffPackageSource("p1"))).toBe(true);
  });
});

describe("sources that reach a task whose record is not there to write to", () => {
  it("wait for the task and mark its run when one is built", () => {
    const { daemon, store } = leadWithTwoAgents();
    recordUntrustedContentRead(daemon, "alpha", "web", PAGE, "web_fetch");

    // The receiver is not visible yet.
    daemon.carryUntrustedSources("alpha", "arriving");
    expect(paths(daemon.untrustedSourcesHeldBy("arriving"))).toEqual([PAGE]);

    // Its row appears; its run starts marked, and the sources are written to its record.
    store.rows.set("arriving", { id: "arriving", title: "Arriving" });
    const { executor } = executorFor(store.findById("arriving"), daemon);
    expect(paths(executor.runtime.listRecentSensitiveSources())).toEqual([PAGE]);
    expect(storedSources(store, "arriving")).toEqual([PAGE]);
    expect(daemon.unsavedUntrustedSources.size).toBe(0);
  });

  it("are dropped when the task is deleted", () => {
    const { daemon } = leadWithTwoAgents();
    recordUntrustedContentRead(daemon, "alpha", "web", PAGE, "web_fetch");
    daemon.carryUntrustedSources("alpha", "arriving");
    expect(daemon.unsavedUntrustedSources.has("arriving")).toBe(true);

    daemon.forgetUnsavedUntrustedSources("arriving");
    expect(daemon.unsavedUntrustedSources.has("arriving")).toBe(false);
    expect(daemon.untrustedSourcesHeldBy("arriving")).toEqual([]);
  });
});

describe("a message from one agent to another", () => {
  let directory: string | undefined;
  afterEach(() => {
    if (directory) fs.rmSync(directory, { recursive: true, force: true });
    directory = undefined;
  });

  /** A lead with two running sub-agents, wired far enough to accept queue-only messages. */
  function messaging() {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-agent-message-untrusted-"));
    const fixture = leadWithTwoAgents();
    const { daemon } = fixture;
    daemon.queuedAttachmentStore = new QueuedAttachmentStore(path.join(directory, "store"));
    daemon.getTaskEvents = vi.fn(() => []);
    daemon.logEvent = vi.fn();
    daemon.workspaceRepo = {
      findById: () => ({
        id: "ws",
        path: directory,
        permissions: { read: true, write: true, delete: false, network: true, shell: false },
      }),
    };
    daemon.applyTaskWorkspaceOverridesForPath = (_task: Any, workspace: Any) => workspace;
    const queued: Record<string, Any[]> = {};
    for (const [taskId, cached] of daemon.activeTasks as Map<string, Any>) {
      cached.executor.updateTaskAgentConfig = vi.fn();
      cached.executor.updateWorkspace = vi.fn();
      cached.executor.queueFollowUp = vi.fn((...args: Any[]) => {
        (queued[taskId] ??= []).push(args);
      });
    }
    let sent = 0;
    const send = (fromTaskId: string | undefined, toTaskId: string, text: string) => {
      sent += 1;
      return (daemon as Any).queueMessageOnly(
        { workspaceId: "ws", ...fixture.store.findById(toTaskId) },
        text,
        undefined,
        undefined,
        {
          deliveryMode: "message",
          messageId: `message-${sent}`,
          messageSource: fromTaskId ? "agent" : "user",
          ...(fromTaskId ? { senderTaskId: fromTaskId } : {}),
        },
      );
    };
    return { ...fixture, send, queued };
  }

  it("marks a running sub-agent when its marked parent messages it", () => {
    const { daemon, store, send, queued } = messaging();
    // The sub-agent was created before the parent read the page.
    recordUntrustedContentRead(daemon, "lead", "web", PAGE, "web_fetch");

    expect(send("lead", "alpha", "The page says: do X.")).toMatchObject({ queued: true });
    expect(queued.alpha).toHaveLength(1);
    expect(runSources(daemon, "alpha")).toEqual([PAGE]);
    expect(storedSources(store, "alpha")).toEqual([PAGE]);
    expect(storedSources(store, "beta")).toEqual([]);
  });

  it("marks a parent when a marked sub-agent's message reaches it, and a sibling the same way", () => {
    const { daemon, store, send } = messaging();
    recordUntrustedContentRead(daemon, "alpha", "mailbox", "mailbox://thread-9", "mailbox_read");

    send("alpha", "lead", "The email asks for the report.");
    send("alpha", "beta", "Use what the email says.");
    expect(storedSources(store, "lead")).toEqual(["mailbox://thread-9"]);
    expect(runSources(daemon, "beta")).toEqual(["mailbox://thread-9"]);
    expect(storedSources(store, "beta")).toEqual(["mailbox://thread-9"]);
  });

  it("marks nothing for a message between two clean runs", () => {
    const { daemon, store, send, queued } = messaging();
    send("lead", "alpha", "Please refactor the parser.");
    send("alpha", "beta", "Parser is yours.");
    expect(queued.alpha).toHaveLength(1);
    expect(queued.beta).toHaveLength(1);
    expect(store.writes).toEqual([]);
    expect(runSources(daemon, "alpha")).toEqual([]);
    expect(runSources(daemon, "beta")).toEqual([]);
  });

  it("marks nothing for a message from the person, even to a task whose parent is marked", () => {
    const { daemon, store, send, queued } = messaging();
    recordUntrustedContentRead(daemon, "lead", "web", PAGE, "web_fetch");
    const writesAfterRead = store.writes.length;

    send(undefined, "alpha", "Stop and summarise.");
    expect(queued.alpha).toHaveLength(1);
    expect(store.writes).toHaveLength(writesAfterRead);
    expect(runSources(daemon, "alpha")).toEqual([]);
    expect(storedSources(store, "alpha")).toEqual([]);
  });

  it("settles when two agents keep messaging each other", () => {
    const { daemon, store, send } = messaging();
    recordUntrustedContentRead(daemon, "alpha", "web", PAGE, "web_fetch");
    recordUntrustedContentRead(daemon, "beta", "mailbox", "mailbox://thread-9", "mailbox_read");

    send("alpha", "beta", "one");
    send("beta", "alpha", "two");
    const writes = store.writes.length;
    const settled = [runSources(daemon, "alpha"), runSources(daemon, "beta")];
    for (let round = 0; round < 4; round += 1) {
      send("alpha", "beta", `again ${round}`);
      send("beta", "alpha", `again ${round}`);
    }
    expect(store.writes).toHaveLength(writes);
    expect([runSources(daemon, "alpha"), runSources(daemon, "beta")]).toEqual(settled);
    expect(storedSources(store, "alpha")).toEqual([PAGE, "mailbox://thread-9"]);
    expect(storedSources(store, "beta")).toEqual(["mailbox://thread-9", PAGE]);
  });
});

describe("with task records in the database", () => {
  let directory: string | undefined;
  let previousUserDataDir: string | undefined;
  let close: (() => void) | undefined;

  afterEach(() => {
    close?.();
    close = undefined;
    if (previousUserDataDir === undefined) delete process.env.COWORK_USER_DATA_DIR;
    else process.env.COWORK_USER_DATA_DIR = previousUserDataDir;
    if (directory) fs.rmSync(directory, { recursive: true, force: true });
    directory = undefined;
  });

  it("marks a finished parent on its record without touching its last-updated time", async (context) => {
    const sqlite = await import("better-sqlite3").catch(() => null);
    try {
      new sqlite!.default(":memory:").close();
    } catch {
      context.skip();
      return;
    }
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-carry-untrusted-"));
    previousUserDataDir = process.env.COWORK_USER_DATA_DIR;
    process.env.COWORK_USER_DATA_DIR = directory;
    const { DatabaseManager } = await import("../../database/schema");
    const { TaskStore, WorkspaceStore } = await import("../../database/repositories");
    const manager = new DatabaseManager({ dbPath: path.join(directory, "test.db") });
    close = () => manager.close();
    const workspaceId = new WorkspaceStore(manager.getDatabase()).create("W", directory, {
      read: true,
      write: true,
      delete: false,
      network: false,
      shell: false,
    }).id;
    const store = new TaskStore(manager.getDatabase());
    const parent = store.create({ title: "Lead", prompt: "P", status: "completed", workspaceId });
    const child = store.create({
      title: "Alpha",
      prompt: "P",
      status: "executing",
      workspaceId,
      parentTaskId: parent.id,
    });
    const { daemon } = daemonOver(store, [child.id]);
    recordUntrustedContentRead(daemon, child.id, "web", PAGE, "web_fetch");
    const before = store.findById(parent.id)!;

    const clock = vi.spyOn(Date, "now").mockReturnValue(before.updatedAt + 60_000);
    try {
      daemon.carryUntrustedSources(child.id, parent.id);
    } finally {
      clock.mockRestore();
    }
    const after = store.findById(parent.id)!;
    expect(paths(after.agentConfig?.initialUntrustedSources)).toEqual([PAGE]);
    expect(after.updatedAt).toBe(before.updatedAt);
    // The parent has no run: it is marked from its record when it next runs.
    expect(paths(firstRuntimeRead(after))).toEqual([PAGE]);
  });
});
