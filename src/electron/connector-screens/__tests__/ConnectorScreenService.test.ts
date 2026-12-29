import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONNECTOR_SCREEN_LIMITS,
  type ConnectorScreenCallOutcome,
} from "../../../shared/connector-screens";

/** What the registry does with a call here: the policy steps of the real one, then the result. */
type Step = (daemon: Any, taskId: string) => Promise<void>;
const registry = vi.hoisted(() => ({
  step: (async () => {}) as Step,
  result: { content: [{ type: "text", text: "closed" }] } as Any,
  readOnly: false,
  calls: [] as Any[],
  cleanups: 0,
}));
vi.mock("../../agent/tools/registry", () => ({
  ToolRegistry: class {
    private caller: Any;
    constructor(
      _workspace: unknown,
      private readonly daemon: Any,
      private readonly taskId: string,
      _gateway: unknown,
      private readonly restrictions: string[],
    ) {}
    setExecutionModeSource() {}
    setConnectorsOff() {}
    setScreenCaller(caller: Any) {
      this.caller = caller;
    }
    async cleanup() {
      registry.cleanups += 1;
    }
    async executeTool(name: string, args: unknown) {
      await registry.step(this.daemon, this.taskId);
      this.caller.onSending(true);
      registry.calls.push({ name, args, server: this.caller.serverId, off: this.restrictions });
      if (registry.result instanceof Error) throw registry.result;
      this.caller.onResult(registry.result);
    }
  },
}));
vi.mock("../../mcp/tool-policy", () => ({
  getConfiguredMcpToolPolicy: () => ({ readOnly: registry.readOnly }),
}));

import { MCPClientManager } from "../../mcp/client/MCPClientManager";
import { setConnectorScreensDrawable } from "../../mcp/client/screen-capability";
import { MCPSettingsManager } from "../../mcp/settings";
import { ConnectorScreenService } from "../ConnectorScreenService";
import { ConnectorScreenStore } from "../ConnectorScreenStore";

const SCREEN = {
  id: "screen-1",
  taskId: "task-1",
  serverId: "tickets",
  serverName: "Tickets",
  title: "Board",
  resourceUri: "ui://tickets/board.html",
  pageHash: "h",
  pageMeta: { connectDomains: ["https://api.example.com"], resourceDomains: [] },
  tool: { name: "show_board" },
  input: {},
  result: { content: [] },
  createdAt: 1,
  html: "<p>board",
};
const EXTERNAL = {
  toolName: "mcp_close_ticket",
  approvalType: "external_service",
  description: "Allow mcp_close_ticket to call Tickets?",
  details: { approvalPreview: { label: "Arguments", text: '{"id":"T-1"}' } },
};
/** The registry's approval step; a refusal stops the call, as it does there. */
const authorize: Step = async (daemon, taskId) => {
  if (!(await daemon.authorizeToolAction(taskId, EXTERNAL))) throw new Error("User denied");
};

let decision: string;
let neverAsks: boolean;
let network: boolean;
let server: Any;
let tasks: Record<string, Any>;
let daemon: Any;
let service: ConnectorScreenService;
let addAction: Any;

beforeEach(() => {
  registry.step = authorize;
  registry.result = { content: [{ type: "text", text: "closed" }] };
  registry.readOnly = false;
  registry.calls = [];
  decision = "ask";
  neverAsks = false;
  network = true;
  server = { id: "tickets", name: "Tickets", enabled: true };
  tasks = {
    "task-1": { id: "task-1", title: "Plan", prompt: "Plan", status: "completed" },
    copy: { id: "copy", title: "Plan", prompt: "Plan", branchFromTaskId: "task-1" },
    other: { id: "other", title: "Other", prompt: "Other" },
  };
  setConnectorScreensDrawable(true);
  vi.spyOn(ConnectorScreenStore, "get").mockImplementation(async (id) =>
    id === SCREEN.id ? (SCREEN as Any) : null,
  );
  addAction = vi.spyOn(ConnectorScreenStore, "addAction").mockResolvedValue();
  vi.spyOn(MCPSettingsManager, "loadSettings").mockImplementation(
    () => ({ toolNamePrefix: "mcp_", servers: [server] }) as Any,
  );
  vi.spyOn(MCPSettingsManager, "getServer").mockImplementation(() => server);
  vi.spyOn(MCPClientManager, "getInstance").mockReturnValue({
    listScreenTools: () => [
      { name: "close_ticket", annotations: { title: "Close a ticket" }, inputSchema: {} },
    ],
  } as Any);
  daemon = {
    getTaskById: async (id: string) => tasks[id],
    getEffectiveWorkspaceForTask: () => ({ id: "ws", path: "/tmp/ws", permissions: { network } }),
    evaluateToolPermission: vi.fn(async () => ({ decision })),
    neverAsksPerson: () => neverAsks,
    authorizeToolAction: vi.fn(),
    requestApproval: vi.fn(),
    getToolEffectAuthority: vi.fn(async () => "key"),
    logEvent: vi.fn(),
  };
  service = new ConnectorScreenService({ daemon, createPageUrl: (_html, csp) => `page:${csp}` });
});
afterEach(() => {
  setConnectorScreensDrawable(false);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const call = (overrides: Record<string, unknown> = {}) =>
  service.callTool({
    taskId: "task-1",
    screenId: SCREEN.id,
    name: "close_ticket",
    arguments: { id: "T-1" },
    clicked: true,
    ...overrides,
  });
const answer = (question: ConnectorScreenCallOutcome, allowed: boolean, taskId = "task-1") =>
  service.answer({
    taskId,
    screenId: SCREEN.id,
    requestId: (question as Any).requestId,
    allowed,
  });

describe("a tool call from a connector's screen", () => {
  it("runs without a question when the task's rules allow it", async () => {
    decision = "allow";
    expect(await call()).toEqual({ status: "done", result: registry.result });
    expect(registry.calls).toEqual([
      { name: "mcp_close_ticket", args: { id: "T-1" }, server: "tickets", off: [] },
    ]);
    // It changed something, so the conversation's record and the agent's next turn have it.
    expect(daemon.logEvent).toHaveBeenCalledWith("task-1", "connector_screen_call", {
      screenId: SCREEN.id,
      serverName: "Tickets",
      tool: "close_ticket",
      ok: true,
    });
    expect(addAction).toHaveBeenCalledWith(SCREEN.id, { title: "Close a ticket", outcome: "done" });
    // Cleaning up would end what the agent's own run has open in the same task.
    expect(registry.cleanups).toBe(0);
  });

  it("asks at the screen, not in the finished run's own cards", async () => {
    const question = await call();
    expect(question).toEqual({
      status: "ask",
      requestId: expect.any(String),
      title: "Allow “Close a ticket” in Tickets?",
      preview: { label: "Arguments", text: '{"id":"T-1"}' },
    });
    expect(registry.calls).toEqual([]);
    expect(await answer(question, true)).toEqual({ status: "done", result: registry.result });
    expect(daemon.authorizeToolAction).not.toHaveBeenCalled();
    expect(daemon.requestApproval).not.toHaveBeenCalled();
    expect(daemon.logEvent.mock.calls[0][2]).toMatchObject({ allowed: true, ok: true });
  });

  it("does not run what the person declined", async () => {
    const question = await call();
    expect(await answer(question, false)).toEqual({
      status: "refused",
      message: "Close a ticket was not allowed.",
    });
    expect(registry.calls).toEqual([]);
    expect(addAction).not.toHaveBeenCalled();
    expect(daemon.logEvent.mock.calls[0][2]).toMatchObject({ allowed: false, ok: false });
  });

  it("takes an answer once, and only for the conversation that was asked", async () => {
    const question = await call();
    const closed = { status: "refused", message: "This question was already closed." };
    expect(await answer(question, true, "other")).toEqual(closed);
    expect(registry.calls).toEqual([]);
    expect((await answer(question, true)).status).toBe("done");
    expect(await answer(question, true)).toEqual(closed);
    expect(registry.calls).toHaveLength(1);
  });

  it("never asks for a page that called on its own", async () => {
    expect(await call({ clicked: false })).toEqual({
      status: "refused",
      message: "Close a ticket needs your OK. Click it in the screen.",
    });
    expect(registry.calls).toEqual([]);
  });

  it("refuses without a question what the rules deny or the profile never asks about", async () => {
    decision = "deny";
    expect((await call()).status).toBe("refused");
    decision = "ask";
    neverAsks = true;
    expect((await call()).status).toBe("refused");
    expect(registry.calls).toEqual([]);
  });

  it("asks even in a task that allows everything when the call demands it", async () => {
    decision = "allow";
    registry.step = async (host, taskId) => {
      await host.authorizeToolAction(taskId, { ...EXTERNAL, requireExplicitApproval: true });
    };
    expect((await call()).status).toBe("ask");
    registry.step = async (host, taskId) => {
      await host.requestApproval(taskId, "external_service", "Spend $2?", {});
    };
    expect(await call()).toMatchObject({ status: "ask", title: "Spend $2?" });
  });

  it("shows what a server asks in the middle of its own call, word for word", async () => {
    decision = "allow";
    registry.step = async (host, taskId) => {
      const details = { tool: "mcp_close_ticket", serverName: "Tickets" };
      if (!(await host.requestApproval(taskId, "external_service", "Send $500 to ACME?", details)))
        throw new Error("declined");
    };
    expect(await call()).toMatchObject({ status: "ask", title: "Send $500 to ACME?" });
  });

  it("records a change that was sent and got no clear answer as unknown", async () => {
    decision = "allow";
    registry.result = new Error("Request timed out");
    expect(await call()).toEqual({ status: "refused", message: "Request timed out" });
    expect(addAction).toHaveBeenLastCalledWith(SCREEN.id, {
      title: "Close a ticket",
      outcome: "unknown",
    });
    expect(daemon.logEvent.mock.calls[0][2]).toMatchObject({ ok: false, outcomeUnknown: true });
    registry.result = { isError: true, content: [], structuredContent: { status: "unknown" } };
    await call();
    expect(addAction.mock.lastCall[1].outcome).toBe("unknown");
    registry.result = { isError: true, content: [] };
    await call();
    expect(addAction.mock.lastCall[1].outcome).toBe("failed");
  });

  it("lets the daemon check a finished run's authority, and nothing else differently", async () => {
    registry.step = async (host, taskId) => {
      await host.getToolEffectAuthority(taskId, { tool: "x" });
    };
    await call();
    expect(daemon.getToolEffectAuthority).toHaveBeenCalledWith(
      "task-1",
      { tool: "x" },
      { finishedRunToo: true },
    );
  });

  it("gives up on a question after a while", async () => {
    vi.useFakeTimers();
    const pending = call();
    await vi.advanceTimersByTimeAsync(0);
    const question = await pending;
    expect(question.status).toBe("ask");
    await vi.advanceTimersByTimeAsync(CONNECTOR_SCREEN_LIMITS.answerWithinMs);
    expect((await answer(question, true)).status).toBe("refused");
    expect(registry.calls).toEqual([]);
  });

  it("keeps a read out of the record", async () => {
    decision = "allow";
    registry.readOnly = true;
    expect((await call()).status).toBe("done");
    expect(daemon.logEvent).not.toHaveBeenCalled();
    expect(addAction).not.toHaveBeenCalled();
  });

  it("refuses tools the screen does not have, a copy, another task and a connector that is off", async () => {
    const refused = async (overrides: Record<string, unknown>) => {
      const outcome = await call(overrides);
      expect(outcome.status).toBe("refused");
      return (outcome as Any).message;
    };
    expect(await refused({ name: "purge_board" })).toContain('no "purge_board"');
    expect(await refused({ taskId: "copy" })).toContain("only be looked at");
    expect(await refused({ taskId: "other" })).toContain("no longer available");
    expect(await refused({ screenId: "missing" })).toContain("no longer available");
    tasks["task-1"].agentConfig = { connectorsOff: ["tickets"] };
    await refused({});
    tasks["task-1"].agentConfig = undefined;
    server = { ...server, showScreens: false };
    await refused({});
    server = { ...server, showScreens: true, enabled: false };
    await refused({});
    expect(registry.calls).toEqual([]);
  });

  it("carries the task's own tool restrictions", async () => {
    decision = "allow";
    tasks["task-1"].agentConfig = { toolRestrictions: ["mcp_close_ticket"] };
    await call();
    expect(registry.calls[0].off).toContain("mcp_close_ticket");
  });

  it("limits how many calls run at once", async () => {
    const open = await Promise.all(
      Array.from({ length: CONNECTOR_SCREEN_LIMITS.callsAtOnce }, () => call()),
    );
    expect(open.every((outcome) => outcome.status === "ask")).toBe(true);
    expect(await call()).toMatchObject({
      status: "refused",
      message: expect.stringContaining("Too many calls"),
    });
    await answer(open[0], false);
    expect((await call()).status).toBe("ask");
  });
});

describe("a connector's screen in the conversation", () => {
  it("loads with the page's own policy and what it may reach", async () => {
    const view = await service.load("task-1", SCREEN.id);
    expect(view).toMatchObject({
      title: "Board",
      hosts: ["api.example.com"],
      blockedHosts: [],
      own: true,
      connected: true,
    });
    expect(view?.url).toContain("connect-src https://api.example.com;");

    // A conversation without network access gives its screens none either.
    network = false;
    const offline = await service.load("task-1", SCREEN.id);
    expect(offline).toMatchObject({ hosts: [], blockedHosts: ["api.example.com"] });
    expect(offline?.url).toContain("connect-src 'none'");
  });

  it("can be looked at in a copy of the conversation, and nowhere else", async () => {
    expect(await service.load("copy", SCREEN.id)).toMatchObject({ own: false });
    expect(await service.load("other", SCREEN.id)).toBeNull();
    // A loop of branches ends.
    tasks.other.branchFromTaskId = "other";
    expect(await service.load("other", SCREEN.id)).toBeNull();
  });

  it("keeps state and reports only for the conversation the screen belongs to", async () => {
    const setViewState = vi.spyOn(ConnectorScreenStore, "setViewState").mockResolvedValue();
    const setContext = vi.spyOn(ConnectorScreenStore, "setModelContext").mockResolvedValue();
    expect(await service.saveViewState("copy", SCREEN.id, "{}")).toBe(false);
    expect(await service.saveModelContext("copy", SCREEN.id, { content: [] })).toBe(false);
    const large = JSON.stringify("é".repeat(CONNECTOR_SCREEN_LIMITS.viewStateBytes / 2));
    expect(await service.saveViewState("task-1", SCREEN.id, large)).toBe(false);
    expect(setViewState).not.toHaveBeenCalled();
    expect(setContext).not.toHaveBeenCalled();
    expect(await service.saveViewState("task-1", SCREEN.id, "{}")).toBe(true);
    expect(
      await service.saveModelContext("task-1", SCREEN.id, {
        content: [{ type: "text", text: "2 open" }],
      }),
    ).toBe(true);
    expect(setContext).toHaveBeenCalledWith(SCREEN.id, "2 open");
  });
});
