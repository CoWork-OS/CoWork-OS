import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONNECTOR_CONNECT_QUESTION_ID,
  readConnectorConnectTarget,
  type ConnectorConnectTarget,
} from "../../../shared/connector-connect";

const manager = Object.assign(new EventEmitter(), {
  status: "error" as string,
  getServerStatus: vi.fn(() => ({ status: manager.status })),
});
vi.mock("../../mcp/client/MCPClientManager", () => ({
  MCPClientManager: { getInstance: () => manager },
}));

let credential = "token-a";
vi.mock("../../mcp/settings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../mcp/settings")>();
  return {
    ...actual,
    MCPSettingsManager: Object.assign(Object.create(actual.MCPSettingsManager), {
      getServer: () => ({ id: "srv-1", auth: { type: "bearer", token: credential } }),
    }),
  };
});

const { AgentDaemon } = await import("../daemon");

function createRepo() {
  const store = new Map<string, Any>();
  let next = 0;
  return {
    create: vi.fn(async (request: Any) => {
      const created = { id: `req-${++next}`, ...request };
      store.set(created.id, created);
      return created;
    }),
    findPendingByTaskId: vi.fn(async (taskId: string) =>
      [...store.values()].filter((item) => item.taskId === taskId && item.status === "pending"),
    ),
    findAllPending: vi.fn(async () =>
      [...store.values()].filter((item) => item.status === "pending"),
    ),
    findById: vi.fn(async (id: string) => store.get(id)),
    resolve: vi.fn(async (id: string, status: "submitted" | "dismissed", answers?: Any) => {
      const existing = store.get(id);
      if (!existing || existing.status !== "pending") return false;
      store.set(id, { ...existing, status, answers });
      return true;
    }),
    __store: store,
  };
}

const target: ConnectorConnectTarget = {
  serverId: "srv-1",
  serverName: "Linear",
  signIn: "oauth",
  reason: "requested",
};

function daemonLike(task: Any = { id: "task-1", status: "executing", source: "manual" }) {
  const daemon = {
    inputRequestRepo: createRepo(),
    taskRepo: { findById: vi.fn(() => task) },
    liveConnectorConnectWaits: new Map(),
    pendingInputRequests: new Map(),
    updateTask: vi.fn(),
    logEvent: vi.fn(),
  } as Any;
  daemon.settleConnectorConnect = AgentDaemon.prototype.settleConnectorConnect.bind(daemon);
  daemon.requestConnectorConnect = AgentDaemon.prototype.requestConnectorConnect.bind(daemon);
  return daemon;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const pendingId = async (daemon: Any) =>
  (await daemon.inputRequestRepo.findPendingByTaskId("task-1"))[0]?.id as string;

beforeEach(() => {
  credential = "token-a";
  manager.status = "error";
  manager.removeAllListeners();
});

describe("connect card on the daemon", () => {
  it("pauses the task on a card naming the integration, and continues once it connects", async () => {
    const daemon = daemonLike();
    const outcome = daemon.requestConnectorConnect("task-1", target);
    await flush();
    const id = await pendingId(daemon);
    const stored = daemon.inputRequestRepo.__store.get(id);
    expect(stored.questions[0].id).toBe(CONNECTOR_CONNECT_QUESTION_ID);
    expect(readConnectorConnectTarget(stored)).toEqual(target);
    expect(daemon.updateTask).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({ status: "paused", terminalStatus: "needs_user_action" }),
    );

    // Another server connecting does not answer it.
    manager.emit("event", { type: "server_connected", serverId: "other" });
    await flush();
    expect(daemon.inputRequestRepo.__store.get(id).status).toBe("pending");

    manager.status = "connected";
    manager.emit("event", { type: "server_connected", serverId: "srv-1" });
    await expect(outcome).resolves.toBe("connected");
    expect(daemon.inputRequestRepo.__store.get(id).status).toBe("submitted");
    expect(daemon.updateTask).toHaveBeenLastCalledWith(
      "task-1",
      expect.objectContaining({ status: "executing" }),
    );
    expect(manager.listenerCount("event")).toBe(0);
  });

  it("never takes a submitted answer from the renderer as a sign-in, but lets the person decline", async () => {
    const daemon = daemonLike();
    const outcome = daemon.requestConnectorConnect("task-1", target);
    await flush();
    const id = await pendingId(daemon);
    const submitted = await AgentDaemon.prototype.respondToInputRequest.call(daemon, {
      requestId: id,
      status: "submitted",
      answers: { [CONNECTOR_CONNECT_QUESTION_ID]: { optionLabel: "Connected" } },
    });
    expect(submitted.status).toBe("in_progress");
    expect(daemon.inputRequestRepo.__store.get(id).status).toBe("pending");

    const dismissed = await AgentDaemon.prototype.respondToInputRequest.call(daemon, {
      requestId: id,
      status: "dismissed",
    });
    expect(dismissed.status).toBe("handled");
    await expect(outcome).resolves.toBe("declined");
    expect(daemon.inputRequestRepo.__store.get(id).status).toBe("dismissed");
  });

  it("declines when the tool call ends, and answers at once when already connected", async () => {
    const daemon = daemonLike();
    const controller = new AbortController();
    const outcome = daemon.requestConnectorConnect("task-1", target, controller.signal);
    await flush();
    controller.abort();
    await expect(outcome).resolves.toBe("declined");

    manager.status = "connected";
    await expect(daemonLike().requestConnectorConnect("task-1", target)).resolves.toBe("connected");
  });

  it("after a failed call, waits for a connection with a new credential, not a reconnect", async () => {
    manager.status = "connected";
    const daemon = daemonLike();
    const outcome = daemon.requestConnectorConnect("task-1", { ...target, reason: "call_failed" });
    await flush();
    const id = await pendingId(daemon);
    expect(daemon.inputRequestRepo.__store.get(id).status).toBe("pending");
    // A reconnect with the same credential is not a sign-in.
    manager.emit("event", { type: "server_connected", serverId: "srv-1" });
    await flush();
    expect(daemon.inputRequestRepo.__store.get(id).status).toBe("pending");
    credential = "token-b";
    manager.emit("event", { type: "server_connected", serverId: "srv-1" });
    await expect(outcome).resolves.toBe("connected");
  });

  it("lets the waiting call go on when the card is closed another way", async () => {
    const daemon = daemonLike();
    const controller = new AbortController();
    const outcome = daemon.requestConnectorConnect("task-1", target, controller.signal);
    await flush();
    const id = await pendingId(daemon);
    // Stopping the task or accepting its progress dismisses pending requests directly.
    await daemon.inputRequestRepo.resolve(id, "dismissed");
    controller.abort();
    await expect(outcome).resolves.toBe("declined");
    expect(manager.listenerCount("event")).toBe(0);
  });

  it("shows no card where no one can answer it, or while another question is open", async () => {
    for (const task of [
      { id: "task-1", status: "executing", source: "cron" },
      { id: "task-1", status: "executing", source: "manual", parentTaskId: "p" },
      {
        id: "task-1",
        status: "executing",
        source: "manual",
        agentConfig: { botConversation: true },
      },
      { id: "task-1", status: "executing" },
    ]) {
      await expect(daemonLike(task).requestConnectorConnect("task-1", target)).resolves.toBe(
        "unavailable",
      );
    }
    const busy = daemonLike();
    await busy.inputRequestRepo.create({ taskId: "task-1", status: "pending", questions: [] });
    await expect(busy.requestConnectorConnect("task-1", target)).resolves.toBe("unavailable");
  });

  it("closes cards left open by a restart", async () => {
    const daemon = daemonLike();
    const card = await daemon.inputRequestRepo.create({
      taskId: "task-1",
      status: "pending",
      questions: [
        {
          id: CONNECTOR_CONNECT_QUESTION_ID,
          header: "Connect",
          question: "q",
          options: [],
          connector: target,
        },
      ],
    });
    const other = await daemon.inputRequestRepo.create({
      taskId: "task-2",
      status: "pending",
      questions: [{ id: "q1", header: "Q", question: "q", options: [] }],
    });
    await (AgentDaemon.prototype as Any).retireConnectorConnectWaitsOnStartup.call(daemon);
    expect(daemon.inputRequestRepo.__store.get(card.id).status).toBe("dismissed");
    expect(daemon.inputRequestRepo.__store.get(other.id).status).toBe("pending");
  });
});
